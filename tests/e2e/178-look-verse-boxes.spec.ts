/**
 * A look maps the verse and its reference to a scripture theme's boxes, per
 * screen, as ProPresenter's Bible mapping does.
 *
 * Asked from the desk (19 Dec): the scripture and AI notes themes had an
 * editor of their own, one too many. They are themes now, made in the theme
 * editor like any other, and the Looks table says per screen which theme
 * sets the verses, picked from its category, and which of that theme's text
 * boxes take the verse and its reference: each box shown on a picture of the
 * theme, Reference also None. AI notes the same: the note and its label.
 *
 * Driven through the Looks table, with the words read back from a real
 * output window: in the box chosen, at that box's place on the screen.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { categoriesIn, invoke, launch, pickBox, pickTheme, themesIn, type Harness } from './helpers'
import { CANVAS, defaultTextStyle } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { AiNote, Output, ProgramState, Rect, Theme, ThemeTextSlot } from '../../src/shared/types'

let h: Harness
let userData = ''
/** The screen this spec maps: a window of its own. */
let screen: Output
let win: Page
let verseTheme: Theme
let noteTheme: Theme

const P = '178'

/** Where each box of the spec's scripture theme sits, far enough apart to tell which one the words are in. */
const TEXT_RECT: Rect = { x: 96, y: 160, w: 1200, h: 360 }
const REFERENCE_RECT: Rect = { x: 96, y: 860, w: 900, h: 120 }
const SIDE_RECT: Rect = { x: 1400, y: 560, w: 440, h: 420 }
const CORNER_RECT: Rect = { x: 1300, y: 60, w: 560, h: 220 }

const slot = (id: string, name: string, rect: Rect): ThemeTextSlot => ({
  id,
  name,
  style: defaultTextStyle({ color: '#ffffff' }),
  rect,
  sampleText: name
})

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const shown = async (): Promise<Output | undefined> => (await program()).outputs.find((o) => o.id === screen.id)

const matrix = (): Locator => h.page.locator('[data-layers-matrix]')
const themeField = (key: 'scriptureLayoutId' | 'notesLayoutId'): Locator =>
  matrix().locator(`[data-look-theme="${key}"][data-screen="${screen.id}"]`)
const boxField = (key: 'verse' | 'reference' | 'note' | 'label'): Locator =>
  matrix().locator(`[data-look-box="${key}"][data-screen="${screen.id}"]`)

/** The window an output paints in, once it has loaded. */
async function windowFor(id: string): Promise<Page> {
  const needle = `output=${encodeURIComponent(id)}`
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const found = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle))
    if (found) {
      await found.waitForLoadState('domcontentloaded')
      await found.waitForSelector('body', { timeout: 10_000 })
      return found
    }
    await h.page.waitForTimeout(150)
  }
  throw new Error('the screen’s window never opened')
}

interface Painted {
  text: string
  /** Its place as a share of the screen's canvas. */
  x: number
  y: number
}

/** A box of the slide on the screen, by its layer's id prefix: its words and where it is, or null when it is not up. */
const painted = (prefix: string): Promise<Painted | null> =>
  win.evaluate((p) => {
    const frame = document.querySelector('[data-program-content]')?.parentElement
    const el = document.querySelector<HTMLElement>(`[data-program-content] [data-slide-layer^="${p}"]`)
    if (!frame || !el) return null
    const f = frame.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return { text: el.innerText.replace(/\s+/g, ' ').trim(), x: (r.x - f.x) / f.width, y: (r.y - f.y) / f.height }
  }, prefix)

/** Whether a painted box sits at a theme box's place, to within a percent of the screen. */
const at = (box: Painted | null, rect: Rect): boolean =>
  !!box && Math.abs(box.x - rect.x / CANVAS.width) < 0.01 && Math.abs(box.y - rect.y / CANVAS.height) < 0.01

const VERSE = `${P} For God so loved the world`

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-178-'))
  h = await launch({ userData })
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const now = Date.now()

  // A scripture theme as a church makes one in the theme editor: its Text box, a Reference box, and one beside the camera.
  const fullScreen = snap.themes.find((t) => t.id === 'layout-scripture')!
  verseTheme = {
    ...fullScreen,
    id: `${P}-verses`,
    name: `${P} Beside the camera`,
    system: false,
    categoryId: 'category-scripture',
    textRect: TEXT_RECT,
    textSlots: [slot(`${P}-reference`, 'Reference', REFERENCE_RECT), slot(`${P}-side`, 'Side', SIDE_RECT)],
    createdAt: now,
    updatedAt: now
  }
  // And an AI notes theme with a Title box for what the note is, and a box in the corner.
  const bar = snap.themes.find((t) => t.id === 'layout-notes')!
  noteTheme = {
    ...bar,
    id: `${P}-notes`,
    name: `${P} Notes with a title`,
    system: false,
    categoryId: 'category-notes',
    textRect: TEXT_RECT,
    textSlots: [slot(`${P}-title`, 'Title', REFERENCE_RECT), slot(`${P}-corner`, 'Corner', CORNER_RECT)],
    createdAt: now,
    updatedAt: now
  }
  await invoke(h.page, 'library:saveTheme', verseTheme)
  await invoke(h.page, 'library:saveTheme', noteTheme)

  screen = await invoke<Output>(h.page, 'program:addOutput', `${P} Livestream`, null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  win = await windowFor(screen.id)

  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
      .getState()
      .setSettingsPage('display')
  )
  await expect(matrix()).toBeVisible()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
  }
  await h?.close()
})

test('a screen’s scripture theme is picked from its category, and the verse goes in the box chosen for it', async () => {
  // Nothing chosen: the default scripture theme, its Text box and its Reference box.
  await expect(themeField('scriptureLayoutId')).toHaveAttribute('data-value', '')
  await expect(themeField('scriptureLayoutId')).toContainText('Default')

  await themeField('scriptureLayoutId').click()
  const offered = await categoriesIn(h.page)
  expect(offered).toEqual(expect.arrayContaining(['Scripture', 'AI notes']))
  expect(await themesIn(h.page, 'Scripture')).toContain(verseTheme.name)
  await h.page.keyboard.press('Escape')
  await pickTheme(h.page, themeField('scriptureLayoutId'), 'Scripture', verseTheme.name)
  await expect.poll(async () => (await shown())?.scriptureLayoutId).toBe(verseTheme.id)
  await expect(themeField('scriptureLayoutId')).toContainText(verseTheme.name)
  await expect(boxField('verse')).toHaveAttribute('data-value', 'main')
  await expect(boxField('verse')).toContainText('Text')
  await expect(boxField('reference')).toHaveAttribute('data-value', `${P}-reference`)

  // Every box of the theme, each on a picture of it, as ProPresenter's mapping shows them.
  await boxField('verse').click()
  const entries = h.page.locator('[role="menu"] button[role^="menuitem"]:has([data-box])')
  await expect(entries).toHaveCount(3)
  expect(await entries.locator('[data-box]').evaluateAll((els) => els.map((e) => e.getAttribute('data-box')))).toEqual([
    'main',
    `${P}-reference`,
    `${P}-side`
  ])
  for (const box of await entries.locator('[data-box] > span:first-child').all()) {
    const size = await box.boundingBox()
    expect(size?.width ?? 0, 'a picture of the theme').toBeGreaterThan(40)
  }
  await h.page.keyboard.press('Escape')

  await pickBox(h.page, boxField('verse'), `${P}-side`)
  await expect.poll(async () => (await shown())?.scriptureBoxes?.verse).toBe(`${P}-side`)
  await expect(boxField('verse')).toContainText('Side')

  await invoke(h.page, 'program:show', {
    type: 'scripture',
    verses: [{ book: 'John', chapter: 3, verse: 16, text: VERSE }],
    ref: 'John 3:16',
    translation: 'KJV'
  })
  // The verse in the box beside the camera, numbered; the reference in its own box.
  await expect.poll(async () => at(await painted('scripture:text:'), SIDE_RECT), { timeout: 10_000 }).toBe(true)
  expect((await painted('scripture:text:'))!.text).toMatch(new RegExp(`¹⁶\\s*${VERSE}$`))
  const reference = await painted('scripture:reference:')
  expect(reference?.text).toBe('John 3:16 (KJV)')
  expect(at(reference, REFERENCE_RECT), 'the reference in the Reference box').toBe(true)
})

test('the reference goes in another box, under the verse, or nowhere', async () => {
  // Into the Text box, which the verse has left.
  await pickBox(h.page, boxField('reference'), 'main')
  await expect.poll(async () => (await shown())?.scriptureBoxes?.reference).toBe('main')
  await expect.poll(async () => at(await painted('scripture:reference:'), TEXT_RECT)).toBe(true)
  expect(at(await painted('scripture:text:'), SIDE_RECT)).toBe(true)

  // Into the verse's own box: under the words.
  await pickBox(h.page, boxField('reference'), `${P}-side`)
  await expect.poll(async () => await painted('scripture:reference:')).toBeNull()
  await expect.poll(async () => (await painted('scripture:text:'))?.text).toMatch(/— John 3:16 \(KJV\)$/)

  // None: the verse alone.
  await pickBox(h.page, boxField('reference'), null)
  await expect.poll(async () => (await shown())?.scriptureBoxes?.reference).toBeNull()
  await expect(boxField('reference')).toContainText('None')
  await expect.poll(async () => (await painted('scripture:text:'))?.text).toMatch(new RegExp(`${VERSE}$`))
  expect(await painted('scripture:reference:')).toBeNull()

  // Kept with the look.
  const { looks, liveLookId } = await invoke<{ looks: Array<{ id: string; screens: Record<string, { scriptureBoxes?: unknown }> }>; liveLookId: string }>(
    h.page,
    'program:looks'
  )
  expect(looks.find((l) => l.id === liveLookId)?.screens[screen.id]?.scriptureBoxes).toEqual({ verse: `${P}-side`, reference: null })
})

test('another scripture theme maps its own boxes afresh', async () => {
  await pickTheme(h.page, themeField('scriptureLayoutId'), 'Scripture', 'Full screen')
  await expect.poll(async () => (await shown())?.scriptureLayoutId).toBe('layout-scripture')
  await expect.poll(async () => (await shown())?.scriptureBoxes ?? null).toBeNull()
  await expect(boxField('verse')).toContainText('Text')
  await expect(boxField('reference')).toContainText('Reference')
  await expect.poll(async () => (await painted('scripture:reference:'))?.text).toBe('John 3:16 (KJV)')
  expect(at(await painted('scripture:text:'), SIDE_RECT), 'the verse left the last theme’s box').toBe(false)
})

test('an AI note goes in the box chosen, under the label chosen, or with none', async () => {
  await pickTheme(h.page, themeField('notesLayoutId'), 'AI notes', noteTheme.name)
  await expect.poll(async () => (await shown())?.notesLayoutId).toBe(noteTheme.id)
  // The note in the Text box, what it is in the box called Title.
  await expect(boxField('note')).toContainText('Text')
  await expect(boxField('label')).toContainText('Title')

  const note: AiNote = { id: `${P}-note`, text: `${P} Grace is received`, type: 'point', at: Date.now(), starred: false, shared: false }
  await invoke(h.page, 'program:show', { type: 'note', note })
  await expect.poll(async () => (await painted('note:text:'))?.text, { timeout: 10_000 }).toBe(note.text)
  expect(at(await painted('note:text:'), TEXT_RECT)).toBe(true)
  const label = await painted('note:label:')
  expect(label?.text).toMatch(/^key point$/i)
  expect(at(label, REFERENCE_RECT), 'the label in the Title box').toBe(true)

  // The note in the corner; its label cannot go in the note's own box.
  await pickBox(h.page, boxField('note'), `${P}-corner`)
  await expect.poll(async () => at(await painted('note:text:'), CORNER_RECT)).toBe(true)
  await boxField('label').click()
  const boxes = await h.page.locator('[role="menu"] [data-box]').evaluateAll((els) => els.map((e) => e.getAttribute('data-box')))
  expect(boxes).not.toContain(`${P}-corner`)
  expect(boxes).toContain(`${P}-title`)
  await h.page.keyboard.press('Escape')

  // No label at all.
  await pickBox(h.page, boxField('label'), null)
  await expect.poll(async () => (await shown())?.notesBoxes?.label).toBeNull()
  await expect.poll(async () => await painted('note:label:')).toBeNull()
  expect((await painted('note:text:'))?.text).toBe(note.text)
})
