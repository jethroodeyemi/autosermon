/**
 * The command palette, used the way an operator uses it.
 *
 * Mod+K, a few letters, an arrow or the mouse, Enter or Shift+Enter. Each test
 * ends on what the result did: the screen and the open item in the store, the
 * schedule the Timer loaded, the content on the program output, the settings
 * page. Before this spec only "a hit is visible and the palette closes" was
 * checked, which let two real faults through: a schedule item's hit started
 * nothing (its id was the schedule's), and a playlist's Shift+Enter went live
 * on a heading.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, storeState, type Harness } from './helpers'
import { refuseSaves } from './saving'
import { textSlide } from '../../src/shared/defaults'
import type { Playlist, ProgramState, Schedule, ServiceItem, TextTemplate, Theme, TimerState } from '../../src/shared/types'

let h: Harness
let page: Page
let userData: string

const stamp = Date.now()
const id = (prefix: string): string => `${prefix}-${stamp}-${Math.floor(Math.random() * 1e6)}`

const SONG = id('song')
const HEADING = id('head')
const LIST = id('list')
const THEME = id('theme')
const TEMPLATE = id('tpl')
const SPARE_TEMPLATE = id('tpl')
const ORDER = id('order')
const OTHER = id('other')
const PRAYER = id('prayer')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-119p-'))
  h = await launch({ userData, env: NO_AI_KEYS })
  page = h.page

  const now = Date.now()
  const song: ServiceItem = {
    id: SONG,
    kind: 'song',
    name: 'Zephyrwind Anthem',
    color: '#4f46e5',
    folderId: null,
    tags: [],
    slides: [
      textSlide('Zephyrwind rising over the hills', { id: id('s'), group: 'Verse 1' }),
      textSlide('Quillfeather bright morning', { id: id('s'), group: 'Chorus' }),
      textSlide('Marrowbone harvest song', { id: id('s') })
    ],
    createdAt: now,
    updatedAt: now
  }
  await invoke(page, 'library:saveItem', song)

  // A heading first, then the song: the order a church builds.
  const list: Playlist = {
    id: LIST,
    name: 'Zephyrwind Morning',
    itemIds: [HEADING, SONG],
    separators: [{ id: HEADING, name: 'Praise' }],
    createdAt: now,
    updatedAt: now
  }
  await invoke(page, 'library:savePlaylist', list)

  const snap = await invoke<{ themes: Theme[]; templates: TextTemplate[] }>(page, 'library:snapshot')
  await invoke(page, 'library:saveTheme', { ...snap.themes[0], id: THEME, name: 'Zephyrwind Theme', system: false })
  await invoke(page, 'library:saveTemplate', { ...snap.templates[0], id: TEMPLATE, name: 'Zephyrwind Template' })
  await invoke(page, 'library:saveTemplate', { ...snap.templates[0], id: SPARE_TEMPLATE, name: 'Brindlecove Template' })

  const order: Schedule = {
    id: ORDER,
    name: 'Zephyrwind Order',
    sessions: [
      { id: id('sess'), name: 'Zephyrwind Welcome', start: '10:00', duration: 300, triggered: false },
      { id: PRAYER, name: 'Zephyrwind Prayer', start: '10:05', duration: 600, triggered: false }
    ],
    createdAt: now,
    updatedAt: now
  }
  const other: Schedule = {
    id: OTHER,
    name: 'Another Order',
    sessions: [{ id: id('sess'), name: 'Another Welcome', start: '09:00', duration: 300, triggered: false }],
    createdAt: now,
    updatedAt: now
  }
  await invoke(page, 'library:saveSchedule', order)
  await invoke(page, 'library:saveSchedule', other)
  await page.reload()
  await expect(page.getByRole('banner')).toBeVisible()
})

test.afterAll(async () => {
  await h?.close()
  rmSync(userData, { recursive: true, force: true })
})

/* ---------------------------------------------------------------- helpers */

const SEARCH_BOX = /Search title, artist, lyric/i

const box = (): Locator => page.getByPlaceholder(SEARCH_BOX)

/** The result rows only: the sidebar behind the backdrop holds the same names. */
const rows = (): Locator => page.locator('#palette-results [role="option"]')
const rowTitled = (title: string): Locator => page.locator(`#palette-results [role="option"][title="${title}"]`)

const state = <T,>(path: string): Promise<T> => storeState<T>(page, path)
const program = (): Promise<ProgramState> => invoke<ProgramState>(page, 'program:state')

async function openPalette(query = ''): Promise<void> {
  await page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__.getState().closeOverlays()
  )
  await page.keyboard.press('ControlOrMeta+k')
  await expect(box()).toBeVisible()
  if (query) await box().fill(query)
}

/** Opens the palette on `query` and waits for the row titled `title`. */
async function find(query: string, title: string): Promise<Locator> {
  await openPalette(query)
  const row = rowTitled(title)
  await expect(row.first()).toBeVisible()
  return row.first()
}

/** Puts the keyboard highlight on a row, the way the mouse does, without clicking. */
async function highlight(row: Locator): Promise<void> {
  await row.hover()
  await expect(row).toHaveAttribute('aria-selected', 'true')
}

const resetApp = async (): Promise<void> => {
  await invoke(page, 'program:clear').catch(() => undefined)
  await page.evaluate(() => {
    const s = (window as unknown as { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }).__STORE__.getState()
    s.closeOverlays()
    s.setScreen('service')
  })
}

test.beforeEach(async () => {
  await resetApp()
})

/* ------------------------------------------------------------------ tests */

test('Backdrop click closes the palette; a click inside does not', async () => {
  await openPalette('Zephyrwind')
  await page.locator('#palette-results').click({ position: { x: 4, y: 4 } })
  await expect(box()).toBeVisible()
  // Away from the title bar, whose drag area takes real clicks.
  const size = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })))
  await page.mouse.click(12, size.height - 12)
  await expect(box()).toBeHidden()
  expect(await state<boolean>('searchOpen')).toBe(false)
})

test('Enter on a song opens it on the service screen, at its first slide', async () => {
  await goTo(page, 'timer')
  const row = await find('Zephyrwind Anthem', 'Zephyrwind Anthem')
  await highlight(row)
  await page.keyboard.press('Enter')
  await expect(box()).toBeHidden()
  expect(await state<string>('screen')).toBe('service')
  expect(await state<string>('activeItemId')).toBe(SONG)
  expect(await state<number>('selectedSlideIndex')).toBe(0)
  expect((await program()).content, 'Enter must only open, not send it live').toBeNull()
})

test('a song found by its words opens on the slide they are on, by click or by Enter', async () => {
  const row = await find('Quillfeather', 'Zephyrwind Anthem')
  await expect(row).toContainText('“Quillfeather bright morning”')
  await expect(row).toContainText('slide 2')
  await row.click()
  expect(await state<string>('activeItemId')).toBe(SONG)
  expect(await state<number>('selectedSlideIndex')).toBe(1)

  await resetApp()
  await page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { selectSlide: (n: number) => void } } }).__STORE__.getState().selectSlide(0)
  )
  const again = await find('Marrowbone', 'Zephyrwind Anthem')
  await highlight(again)
  await page.keyboard.press('Enter')
  expect(await state<number>('selectedSlideIndex')).toBe(2)
})

test('Shift+Enter on a song, and Shift+click on one found by its words, send them to the program output', async () => {
  const song = await find('Zephyrwind Anthem', 'Zephyrwind Anthem')
  await highlight(song)
  await page.keyboard.press('Shift+Enter')
  await expect(box()).toBeHidden()
  await expect.poll(async () => (await program()).content).toMatchObject({ type: 'slide', itemId: SONG, slideIndex: 0 })

  const slide = await find('Marrowbone', 'Zephyrwind Anthem')
  await slide.click({ modifiers: ['Shift'] })
  await expect(box()).toBeHidden()
  await expect.poll(async () => (await program()).content).toMatchObject({ type: 'slide', itemId: SONG, slideIndex: 2 })
})

test('a playlist hit opens the playlist; Shift+Enter goes live on its first song, not its heading', async () => {
  const row = await find('Zephyrwind Morning', 'Zephyrwind Morning')
  await highlight(row)
  await page.keyboard.press('Enter')
  expect(await state<string>('activePlaylistId')).toBe(LIST)
  expect(await state<string>('screen')).toBe('service')
  expect((await program()).content).toBeNull()

  await resetApp()
  const again = await find('Zephyrwind Morning', 'Zephyrwind Morning')
  await highlight(again)
  await page.keyboard.press('Shift+Enter')
  await expect(box()).toBeHidden()
  await expect
    .poll(async () => (await program()).content, { message: 'nothing went live: the heading was taken for the first item' })
    .toMatchObject({ type: 'slide', itemId: SONG, slideIndex: 0 })
  expect(await state<string>('activePlaylistId')).toBe(LIST)
})

test('a theme hit opens that theme in the editor; Shift+Enter never puts its sample text on the screens', async () => {
  const row = await find('Zephyrwind Theme', 'Zephyrwind Theme')
  await highlight(row)
  await page.keyboard.press('Enter')
  await expect(box()).toBeHidden()
  // The theme chosen, not the list it is in.
  await expect.poll(() => state<string | null>('editorThemeId')).toBe(THEME)
  expect(await state<boolean>('editorOpen')).toBe(true)

  await resetApp()
  const again = await find('Zephyrwind Theme', 'Zephyrwind Theme')
  await highlight(again)
  await page.keyboard.press('Shift+Enter')
  await expect(box()).toBeHidden()
  await expect.poll(() => state<string | null>('editorThemeId')).toBe(THEME)
  const out = await program()
  expect(out.content, 'a theme search put something on the program output').toBeNull()
  expect(out.messages, 'a theme search put a message up').toEqual([])
})

/** The name the open template editor shows in its header, and its unsaved marker. */
const editingName = (name: string): Locator => page.getByText(`· ${name}`, { exact: true })
const unsaved = (): Locator => page.getByText('Unsaved changes', { exact: true }).filter({ visible: true })

test('a template hit opens it in the template editor', async () => {
  const row = await find('Zephyrwind Template', 'Zephyrwind Template')
  await highlight(row)
  await page.keyboard.press('Enter')
  expect(await state<string>('screen')).toBe('settings')
  expect(await state<string>('settingsPage')).toBe('templates')
  await expect(page.getByRole('heading', { name: 'Edit template', exact: true })).toBeVisible()
  await expect(editingName('Zephyrwind Template')).toBeVisible()
  await expect.poll(() => state<string | null>('templateEditId')).toBeNull()
})

test('picking another template saves the open one’s edits and goes there; edits that could not be saved ask first', async () => {
  const name = (): Locator => page.getByLabel('Name', { exact: true }).filter({ visible: true })
  const pick = async (template: string): Promise<void> => {
    await highlight(await find(template, template))
    await page.keyboard.press('Enter')
    await expect(box()).toBeHidden()
  }
  const savedName = async (): Promise<string | undefined> =>
    (await state<TextTemplate[]>('templates')).find((t) => t.id === TEMPLATE)?.name

  await pick('Zephyrwind Template')
  await expect(editingName('Zephyrwind Template')).toBeVisible()
  await name().fill('Zephyrwind Template edited')
  await pick('Brindlecove Template')
  await expect(editingName('Brindlecove Template')).toBeVisible()
  await expect.poll(savedName, 'going to another template lost the edit').toBe('Zephyrwind Template edited')

  // Cancel keeps the edits and the template they belong to.
  await pick('Zephyrwind Template edited')
  await expect(editingName('Zephyrwind Template edited')).toBeVisible()
  await refuseSaves(h, true, ['library:saveTemplate'])
  await name().fill('Zephyrwind Template lost')
  await expect(unsaved()).toBeVisible()
  await pick('Brindlecove Template')
  const discard = page.getByRole('dialog', { name: 'Discard changes?' })
  await expect(discard, 'edits that could not be saved were dropped without asking').toBeVisible()
  await discard.getByRole('button', { name: 'Cancel' }).click()
  await expect(discard).toBeHidden()
  await expect(name()).toHaveValue('Zephyrwind Template lost')
  await expect(unsaved()).toBeVisible()

  // Discard goes to the one picked, and nothing of the edit is saved.
  await pick('Brindlecove Template')
  await discard.getByRole('button', { name: 'Discard' }).click()
  await expect(editingName('Brindlecove Template')).toBeVisible()
  await expect(unsaved()).toBeHidden()
  await refuseSaves(h, false)
  expect(await savedName()).toBe('Zephyrwind Template edited')
})

test('a schedule item hit loads its schedule on the Timer; Shift+Enter starts that item', async () => {
  // The Timer is on a different schedule.
  await page.evaluate(
    async (other) => {
      const s = (window as unknown as { __STORE__: { getState: () => { schedules: Schedule[]; saveSchedule: (x: Schedule) => Promise<void> } } }).__STORE__.getState()
      await s.saveSchedule(s.schedules.find((x) => x.id === other)!)
    },
    OTHER
  )
  expect(await state<string>('schedule.id')).toBe(OTHER)

  const row = await find('Zephyrwind Prayer', 'Zephyrwind Prayer')
  await highlight(row)
  await page.keyboard.press('Enter')
  await expect(box()).toBeHidden()
  expect(await state<string>('screen')).toBe('timer')
  expect(await state<string>('schedule.id'), 'the Timer kept the other schedule').toBe(ORDER)
  expect((await invoke<TimerState>(page, 'timer:state')).running, 'Enter alone started the clock').toBe(false)

  await page.evaluate(
    async (other) => {
      const s = (window as unknown as { __STORE__: { getState: () => { schedules: Schedule[]; saveSchedule: (x: Schedule) => Promise<void> } } }).__STORE__.getState()
      await s.saveSchedule(s.schedules.find((x) => x.id === other)!)
    },
    OTHER
  )
  const again = await find('Zephyrwind Prayer', 'Zephyrwind Prayer')
  await highlight(again)
  await page.keyboard.press('Shift+Enter')
  await expect(box()).toBeHidden()
  await expect
    .poll(async () => (await invoke<TimerState>(page, 'timer:state')).currentSessionId, {
      message: 'the schedule item never started: its hit carried the schedule id'
    })
    .toBe(PRAYER)
  const timer = await invoke<TimerState>(page, 'timer:state')
  expect(timer.running).toBe(true)
  expect(timer.duration).toBe(600)
  expect(await state<string>('schedule.id')).toBe(ORDER)
  expect(
    await page.locator('[role="status"]', { hasText: 'no longer exists' }).count(),
    'the app said the session was gone'
  ).toBe(0)
  await invoke(page, 'timer:reset')
})

test('a scripture reference gives verse rows: Enter loads the chapter, Shift+Enter shows the verse', async () => {
  await openPalette('John 3:16')
  const verse = page.locator('#palette-results [role="group"]', { hasText: 'Scripture' }).locator('[role="option"]').first()
  await expect(verse).toBeVisible()
  await expect(verse).toHaveAttribute('title', /John 3:16/)
  await highlight(verse)
  await page.keyboard.press('Enter')
  await expect(box()).toBeHidden()
  expect(await state<string>('screen')).toBe('verses')
  expect(await state<string>('verseTab')).toBe('bible')
  expect(await state<string>('bibleRef')).toMatch(/John 3:16/)
  await expect.poll(async () => (await state<unknown[]>('chapterVerses')).length).toBeGreaterThan(20)

  await resetApp()
  await openPalette('John 3:16')
  const again = page.locator('#palette-results [role="group"]', { hasText: 'Scripture' }).locator('[role="option"]').first()
  await expect(again).toBeVisible()
  await highlight(again)
  await page.keyboard.press('Shift+Enter')
  await expect(box()).toBeHidden()
  await expect.poll(async () => (await program()).content).toMatchObject({ type: 'scripture', ref: expect.stringMatching(/John 3:16/) })
})

test('the arrow keys move the highlight and wrap; hovering moves it too; Enter opens the highlighted row', async () => {
  await openPalette('Zephyrwind')
  await expect(rows().nth(1)).toBeVisible()
  const count = await rows().count()
  expect(count).toBeGreaterThan(3)

  await expect(rows().nth(0)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(rows().nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(rows().nth(0)).toHaveAttribute('aria-selected', 'false')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(rows().nth(count - 1), 'ArrowUp from the top did not wrap to the last row').toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(rows().nth(0), 'ArrowDown from the bottom did not wrap to the first row').toHaveAttribute('aria-selected', 'true')
  await expect(box()).toHaveAttribute('aria-activedescendant', 'palette-option-0')

  await rows().nth(2).hover()
  await expect(rows().nth(2)).toHaveAttribute('aria-selected', 'true')
  await expect(box()).toHaveAttribute('aria-activedescendant', 'palette-option-2')
  const title = await rows().nth(2).getAttribute('title')
  await page.keyboard.press('Enter')
  await expect(box()).toBeHidden()
  // Whatever it was, the palette acted on that row and not the first.
  const recents = await page.evaluate(() => JSON.parse(localStorage.getItem('autosermon.palette.recents') ?? '[]') as Array<{ title: string }>)
  expect(recents[0].title).toBe(title)
})

test('with no query the palette lists recent picks, and a click on one opens it', async () => {
  const song = await find('Zephyrwind Anthem', 'Zephyrwind Anthem')
  await song.click()
  await expect(box()).toBeHidden()

  await resetApp()
  await openPalette()
  const group = page.locator('#palette-results [role="group"]', { hasText: 'Recent' })
  await expect(group).toBeVisible()
  const recent = group.locator('[role="option"][title="Zephyrwind Anthem"]')
  await expect(recent).toBeVisible()
  await recent.click()
  expect(await state<string>('activeItemId')).toBe(SONG)

  // Typing one letter is not enough to search: the list stays on recents.
  await openPalette('z')
  await expect(page.locator('#palette-results [role="group"]', { hasText: 'Recent' })).toBeVisible()
})

test('"Title and slide content" off drops matches in the words, and the choice is kept', async () => {
  const check = (): Locator => page.getByLabel('Title and slide content')
  await openPalette('Quillfeather')
  await expect(rowTitled('Zephyrwind Anthem')).toBeVisible()
  await expect(check()).toBeChecked()

  await check().uncheck()
  await expect(rowTitled('Zephyrwind Anthem'), 'a match in the words stayed with content search off').toHaveCount(0)
  await expect(page.getByText('No results for “Quillfeather”')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('autosermon.palette.scope'))).toBe('title')

  // A song's title still matches.
  await box().fill('Zephyrwind Anthem')
  await expect(rowTitled('Zephyrwind Anthem')).toBeVisible()

  // Kept for the next time the palette opens.
  await page.keyboard.press('Escape')
  await openPalette()
  await expect(check()).not.toBeChecked()
  await check().check()
  expect(await page.evaluate(() => localStorage.getItem('autosermon.palette.scope'))).toBe('content')
  await box().fill('Quillfeather')
  await expect(rowTitled('Zephyrwind Anthem')).toBeVisible()
})

/*
 * Asked from the desk (7 Oct): a song came up once per list it was sung in
 * and once per slide its words were on. Each item is one row now, and the
 * highlighted row's words or slides show beside the list, as ProPresenter's
 * search shows them.
 */
test('an item is one row, however many of its slides match', async () => {
  // Its name and its first slide both say Zephyrwind.
  await openPalette('Zephyrwind')
  await expect(rowTitled('Zephyrwind Morning')).toHaveCount(1)
  await expect(rowTitled('Zephyrwind Anthem')).toHaveCount(1)
  await expect(rowTitled('Zephyrwind rising over the hills'), 'a slide came up as a row of its own').toHaveCount(0)
  // Found by its name, it says what it is.
  await expect(rowTitled('Zephyrwind Anthem')).toContainText('presentation')
})

test('the preview shows the highlighted song’s words, marks the line found, and its slides open where clicked', async () => {
  const row = await find('Quillfeather', 'Zephyrwind Anthem')
  await highlight(row)
  const preview = page.locator(`[data-palette-preview="${SONG}"]`)
  await expect(preview).toBeVisible()
  await expect(preview).toContainText('Zephyrwind rising over the hills')
  await expect(preview).toContainText('Marrowbone harvest song')
  await expect(preview.locator('[data-preview-match]')).toHaveText('Quillfeather bright morning')

  await preview.getByRole('tab', { name: 'Slides' }).click()
  await expect(preview.locator('button[data-preview-slide]')).toHaveCount(3)
  expect(await page.evaluate(() => localStorage.getItem('autosermon.palette.view'))).toBe('slides')
  await preview.locator('button[data-preview-slide="2"]').click()
  await expect(box()).toBeHidden()
  expect(await state<string>('activeItemId')).toBe(SONG)
  expect(await state<number>('selectedSlideIndex')).toBe(2)
  expect((await program()).content, 'opening from the preview must not send it live').toBeNull()

  // The view is kept; Open goes to the line found.
  const again = await find('Quillfeather', 'Zephyrwind Anthem')
  await highlight(again)
  await expect(preview.locator('button[data-preview-slide]')).toHaveCount(3)
  await preview.getByRole('tab', { name: 'Words' }).click()
  await preview.getByRole('button', { name: 'Open', exact: true }).click()
  expect(await state<number>('selectedSlideIndex')).toBe(1)
})

test('a playlist’s preview is its running order', async () => {
  const row = await find('Zephyrwind Morning', 'Zephyrwind Morning')
  await highlight(row)
  const preview = page.locator(`[data-palette-preview="${LIST}"]`)
  await expect(preview).toContainText('Zephyrwind Anthem')
  await page.keyboard.press('Escape')
})

test('a search with no match offers to search scripture for it', async () => {
  await openPalette('qzxvplm')
  await expect(page.getByText('No results for “qzxvplm”')).toBeVisible()
  await page.getByRole('button', { name: /Search scripture for “qzxvplm”/ }).click()
  await expect(box()).toBeHidden()
  expect(await state<string>('screen')).toBe('verses')
  expect(await state<string>('verseTab')).toBe('chat')
  const entries = await state<Array<{ query: string }>>('chatEntries')
  expect(entries[entries.length - 1].query).toBe('qzxvplm')
})

test('when the library search fails the palette says so, and Retry runs it again', async () => {
  const fail = (on: boolean): Promise<void> =>
    h.app.evaluate(({ ipcMain }, flag) => {
      const registry = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
      const g = globalThis as unknown as { __realInvoke?: (...a: unknown[]) => unknown }
      if (flag) {
        const real = registry.get('autosermon:invoke')!
        g.__realInvoke = real
        registry.set('autosermon:invoke', (event: unknown, key: unknown, ...args: unknown[]) => {
          if (key === 'library:search') throw new Error('the index is offline')
          return real(event, key, ...args)
        })
      } else if (g.__realInvoke) {
        registry.set('autosermon:invoke', g.__realInvoke)
        g.__realInvoke = undefined
      }
    }, on)

  await fail(true)
  try {
    await openPalette('Zephyrwind')
    await expect(page.getByText(/Search is unavailable\./)).toBeVisible()
    await expect(page.getByText(/the index is offline/)).toBeVisible()
    await fail(false)
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText(/Search is unavailable\./)).toHaveCount(0)
    await expect(rowTitled('Zephyrwind Anthem')).toBeVisible()
  } finally {
    await fail(false)
  }
})
