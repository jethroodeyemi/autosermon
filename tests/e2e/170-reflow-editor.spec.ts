/**
 * The reflow editor, as ProPresenter's Reflow: an item's words, slide by
 * slide, in one list, with the slides they make beside it.
 *
 * Driven the way an operator does it: opened from the deck's Reflow button,
 * the slide's menu, the item's menu and Ctrl+R; words typed into a slide's
 * field; a group picked from its bar; a slide broken in two with Insert slide
 * break and Alt+Enter, and joined back with Backspace at its start; ↑ and ↓
 * across slides; Ctrl+Z and Ctrl+Shift+Z; saved by itself as it is typed, on
 * leaving, and asked about only when it cannot be.
 * What it did is read back from the saved item (its slides, their looks and
 * the song's order) and from the thumbnails, never from the editor's code.
 *
 * A three-hundred-slide item opens at slide 200 in well under a second, with
 * only the rows and thumbnails near the view drawn, and a keystroke costs
 * next to nothing.
 *
 * Everything this spec writes carries the prefix 170. Words are made up.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { allSaved, doneButton, edited, refuseSaves } from './saving'
import { MOD, nativeKey } from './keys'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, ServiceItem, Settings, Slide, TextLayer } from '../../src/shared/types'

let h: Harness

const P = '170'
const SONG = `${P}-song`
const LONG = `${P}-long`
const COUNT = 300

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }

/* ------------------------------------------------------------ fixtures */

const words = (id: string, text: string): TextLayer => ({
  id,
  kind: 'text',
  name: 'Text',
  rect: { x: 160, y: 240, w: 1600, h: 600 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle({ fontSize: 96, color: '#ffdd88', autofit: 'off' }),
  highlights: [],
  linkedKey: null
})

const bar = (id: string): Layer => ({
  id,
  kind: 'shape',
  name: 'Bar',
  rect: { x: 0, y: 960, w: 1920, h: 60 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  shape: 'rectangle',
  fill: '#335577',
  stroke: null,
  radius: 0
})

const slideOf = (id: string, layers: Layer[], over: Partial<Slide> = {}): Slide => ({
  id,
  kind: 'text',
  background: { type: 'solid', value: '#1a2b3c' },
  layers,
  transition: { kind: 'fade', duration: 220 },
  ...over
})

const S0 = `${P}-s0`
const S1 = `${P}-s1`
const S2 = `${P}-s2`

const song = (): ServiceItem => {
  const now = Date.now()
  return {
    id: SONG,
    kind: 'song',
    name: `${P} Reflow song`,
    color: '#e0407a',
    tags: [],
    themeId: null,
    folderId: null,
    slides: [
      slideOf(S0, [bar(`${P}-bar0`), words(`${P}-w0`, 'zim zam first\nzim zam second')], { group: 'Verse 1' }),
      slideOf(S1, [words(`${P}-w1`, 'florp chorus line')], { group: 'Chorus' }),
      slideOf(S2, [words(`${P}-w2`, 'quill tag words')])
    ],
    arrangement: [S0, S1, S0, S1],
    createdAt: now,
    updatedAt: now
  }
}

const longItem = (): ServiceItem => {
  const now = Date.now()
  const slides: Slide[] = Array.from({ length: COUNT }, (_, i) => ({
    ...textSlide(''),
    id: `${P}-l${i}`,
    layers: [words(`${P}-lw${i}`, `${P} made-up sermon line ${i + 1}\nand a second line for slide ${i + 1}`)]
  }))
  return { id: LONG, kind: 'presentation', name: `${P} Long sermon`, color: '#8b9cf5', tags: [], slides, createdAt: now, updatedAt: now }
}

/* -------------------------------------------------------------- reading */

const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(
    async ([name, rest]) => await (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])),
    [fn, args] as const
  )

const saved = async (id = SONG): Promise<ServiceItem> => {
  const found = (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => i.id === id)
  if (!found) throw new Error(`${id} is not in the library`)
  return found
}
const savedWords = async (id = SONG): Promise<string[]> =>
  (await saved(id)).slides.map((sl) => (sl.layers.find((l) => l.kind === 'text') as TextLayer | undefined)?.text ?? '')

const editor = (): Locator => h.page.locator('[data-screen-label="Reflow editor"]')
const rows = (): Locator => editor().locator('[data-reflow-slide]')
const field = (i: number): Locator => editor().locator(`[data-reflow-slide][data-index="${i}"] textarea`)
const thumbs = (): Locator => editor().locator('[data-reflow-thumb]')
const groupBar = (i: number): Locator => editor().getByRole('button', { name: `Group of slide ${i + 1}` })
const deck = (): Locator => h.page.getByRole('region', { name: 'Slide deck' })
const card = (i: number): Locator => h.page.locator(`[data-tour="slides"] [data-slide-index="${i}"]`).first()

const mac = process.platform === 'darwin'
/** Keys as this computer's text fields take them: the start of the words, the end of a line, and Ctrl or ⌘. */
const START = mac ? 'Meta+ArrowUp' : 'Control+Home'
const LINE_END = mac ? 'Meta+ArrowRight' : 'End'
const MODK = mac ? 'Meta' : 'Control'

/** The field with the keyboard, by its slide's id. */
const focused = (): Promise<string | null> =>
  h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset?.reflowField ?? null)
const caretAt = (): Promise<number> =>
  h.page.evaluate(() => (document.activeElement as HTMLTextAreaElement | null)?.selectionStart ?? -1)

/** The song as the fixture has it, the reflow editor closed, and the deck on the song. */
async function freshSong(): Promise<void> {
  await store('closeOverlays')
  await expect(editor()).toHaveCount(0)
  await invoke(h.page, 'library:saveItem', song())
  await store('refreshLibrary', ['items'], [SONG])
  await goTo(h.page, 'service')
  await store('setSlideFilter', '')
  await store('setActiveItem', SONG)
  await expect(card(2)).toBeVisible()
}

async function openFromDeck(): Promise<void> {
  await deck().getByRole('button', { name: 'Reflow', exact: true }).click()
  await expect(editor()).toBeVisible()
  await expect(rows()).toHaveCount(3)
}

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'library:saveItem', longItem())
  await store('refreshLibrary', ['items'], [LONG])
})

test.afterAll(async () => {
  await h?.close()
})

/* ---------------------------------------------------------------- tests */

test('Reflow on the deck lists every slide’s words under its number and group, beside its thumbnail', async () => {
  await freshSong()
  await openFromDeck()
  await expect(field(0)).toHaveValue('zim zam first\nzim zam second')
  await expect(field(1)).toHaveValue('florp chorus line')
  await expect(field(2)).toHaveValue('quill tag words')
  await expect(groupBar(0)).toContainText('Verse 1')
  await expect(groupBar(1)).toContainText('Chorus')
  await expect(groupBar(2)).toContainText('No group')
  await expect(editor().locator('[data-reflow-slide][data-index="1"]')).toContainText('2.')
  await expect(thumbs()).toHaveCount(3)
  await expect(thumbs().nth(0)).toContainText('zim zam first')
  await expect(thumbs().nth(1)).toContainText('Chorus')
  // Nothing changed yet: Escape leaves at once.
  await h.page.keyboard.press('Escape')
  await expect(editor()).toHaveCount(0)
})

test('typing changes the draft and its thumbnail, and is saved by itself', async () => {
  await freshSong()
  await openFromDeck()
  await field(2).click()
  await h.page.keyboard.press(LINE_END)
  await h.page.keyboard.type(' plonk')
  await expect(field(2)).toHaveValue('quill tag words plonk')
  await expect(thumbs().nth(2)).toContainText('quill tag words plonk')
  await expect(edited(editor())).toBeVisible()
  await expect.poll(async () => (await savedWords())[2], 'the words were not saved by themselves').toBe('quill tag words plonk')
  await expect(allSaved(editor())).toBeVisible()
  // The same box, with its style: only its words changed.
  const box = (await saved()).slides[2].layers.find((l) => l.kind === 'text') as TextLayer
  expect(box.id).toBe(`${P}-w2`)
  expect(box.style.color).toBe('#ffdd88')
  expect(box.style.fontSize).toBe(96)
})

test('a slide’s bar sets its group, from the item’s groups, the church’s, or a new one', async () => {
  await freshSong()
  await openFromDeck()
  await groupBar(2).click()
  // The item's own groups, then the church's (Settings → Songs).
  await expect(h.page.getByRole('menuitemcheckbox', { name: 'Chorus', exact: true })).toBeVisible()
  await h.page.getByRole('menuitemcheckbox', { name: 'Bridge', exact: true }).click()
  await expect(groupBar(2)).toContainText('Bridge')
  await expect(thumbs().nth(2)).toContainText('Bridge')

  await groupBar(0).click()
  await h.page.getByRole('menuitem', { name: 'New group…' }).click()
  const prompt = h.page.getByRole('dialog', { name: 'New group' })
  await expect(prompt).toBeVisible()
  await prompt.getByRole('textbox').fill(`${P} Altar call`)
  await prompt.getByRole('button', { name: 'Set group' }).click()
  await expect(groupBar(0)).toContainText(`${P} Altar call`)

  await groupBar(1).click()
  await h.page.getByRole('menuitemcheckbox', { name: 'No group', exact: true }).click()
  await expect(groupBar(1)).toContainText('No group')

  await doneButton(editor()).click()
  await expect(editor()).toHaveCount(0)
  await expect.poll(async () => (await saved()).slides.map((sl) => sl.group ?? null)).toEqual([`${P} Altar call`, null, 'Bridge'])
})

test('Insert slide break splits at the caret: the same look, the rest of the words, next in the song’s order', async () => {
  await freshSong()
  await openFromDeck()
  await field(0).click()
  await h.page.keyboard.press(START)
  await h.page.keyboard.press(LINE_END)
  await editor().getByRole('button', { name: 'Insert slide break' }).click()
  await expect(rows()).toHaveCount(4)
  await expect(field(0)).toHaveValue('zim zam first')
  await expect(field(1)).toHaveValue('zim zam second')
  await expect(thumbs()).toHaveCount(4)
  await expect(thumbs().nth(1)).toContainText('zim zam second')
  // The new slide's words have the keyboard, at their start.
  const made = await editor().locator('[data-reflow-slide][data-index="1"]').getAttribute('data-reflow-slide')
  await expect.poll(focused).toBe(made)
  expect(await caretAt()).toBe(0)

  await h.page.keyboard.press(`${MODK}+S`)
  await expect.poll(async () => (await saved()).slides.length).toBe(4)
  const item = await saved()
  const [first, second] = item.slides
  expect(second.id).toBe(made)
  expect(second.background).toEqual(first.background)
  expect(second.group).toBe('Verse 1')
  expect(second.layers.map((l) => l.kind)).toEqual(['shape', 'text'])
  expect((second.layers[1] as TextLayer).style.color).toBe('#ffdd88')
  expect(item.arrangement).toEqual([S0, made, S1, S0, made, S1])
})

test('Backspace at a slide’s start joins it to the one before; Ctrl+Z and Ctrl+Shift+Z take it back and forth', async () => {
  await freshSong()
  await openFromDeck()
  await field(1).click()
  await h.page.keyboard.press(START)
  await h.page.keyboard.press('Backspace')
  await expect(rows()).toHaveCount(2)
  await expect(field(0)).toHaveValue('zim zam first\nzim zam second\nflorp chorus line')
  await expect.poll(focused).toBe(S0)
  expect(await caretAt()).toBe('zim zam first\nzim zam second\n'.length)

  await h.page.keyboard.press(`${MODK}+Z`)
  await expect(rows()).toHaveCount(3)
  await expect(field(1)).toHaveValue('florp chorus line')
  await h.page.keyboard.press(`${MODK}+Shift+Z`)
  await expect(rows()).toHaveCount(2)
  await h.page.keyboard.press(`${MODK}+Z`)
  await expect(rows()).toHaveCount(3)

  // Typing is undone a pause at a time, not a letter at a time.
  await field(2).click()
  await h.page.keyboard.press(LINE_END)
  await h.page.keyboard.type(' wub')
  await expect(field(2)).toHaveValue('quill tag words wub')
  await expect.poll(async () => (await savedWords())[2]).toBe('quill tag words wub')
  await h.page.keyboard.press(`${MODK}+Z`)
  await expect(field(2)).toHaveValue('quill tag words')
  await expect.poll(async () => (await savedWords())[2], 'the undo was not saved').toBe('quill tag words')
  await expect(editor().getByRole('button', { name: 'Undo' })).toBeDisabled()
})

test('Alt+Enter breaks a slide too, and ↑ and ↓ cross into the slides before and after', async () => {
  await freshSong()
  await openFromDeck()
  await field(1).click()
  await h.page.keyboard.press(START)
  for (let i = 0; i < 'florp'.length; i++) await h.page.keyboard.press('ArrowRight')
  await h.page.keyboard.press('Alt+Enter')
  await expect(rows()).toHaveCount(4)
  await expect(field(1)).toHaveValue('florp')
  await expect(field(2)).toHaveValue(' chorus line')

  // ↓ walks the lines of a slide, then into the next one.
  await field(0).click()
  await h.page.keyboard.press(START)
  await h.page.keyboard.press('ArrowDown')
  await expect.poll(focused).toBe(S0)
  await h.page.keyboard.press('ArrowDown')
  await expect.poll(focused).toBe(S1)
  expect(await caretAt()).toBe(0)
  // ↑ on a slide's first line goes back, to the end of the words.
  await h.page.keyboard.press('ArrowUp')
  await expect.poll(focused).toBe(S0)
  expect(await caretAt()).toBe('zim zam first\nzim zam second'.length)
})

test('↑ at the very start of words that begin with a line break goes to the slide before', async () => {
  await freshSong()
  await openFromDeck()
  await field(1).click()
  await h.page.keyboard.press(START)
  await h.page.keyboard.press('Enter')
  await expect(field(1)).toHaveValue('\nflorp chorus line')
  await h.page.keyboard.press(START)
  expect(await caretAt()).toBe(0)
  await h.page.keyboard.press('ArrowUp')
  await expect.poll(focused).toBe(S0)
  await h.page.keyboard.press('Escape')
  await expect(editor()).toHaveCount(0)
})

test('a slide the song also plays somewhere else is not joined, and says why', async () => {
  await freshSong()
  // The chorus after verse 1, and again after the tag: joined into verse 1, the second would show verse 1's words.
  await invoke(h.page, 'library:saveItem', { ...song(), arrangement: [S0, S1, S2, S1] })
  await store('refreshLibrary', ['items'], [SONG])
  await openFromDeck()
  await field(1).click()
  await h.page.keyboard.press(START)
  await h.page.keyboard.press('Backspace')
  await expect(h.page.locator('[data-toast-stack] [role="status"]').filter({ hasText: 'also plays elsewhere in the presentation' })).toBeVisible()
  await expect(rows()).toHaveCount(3)
  await expect(field(1)).toHaveValue('florp chorus line')
  await expect(edited(editor())).toHaveCount(0)

  // The tag only ever plays after the chorus: it joins, and leaves the order.
  await field(2).click()
  await h.page.keyboard.press(START)
  await h.page.keyboard.press('Backspace')
  await expect(rows()).toHaveCount(2)
  await expect(field(1)).toHaveValue('florp chorus line\nquill tag words')
  await h.page.keyboard.press(`${MODK}+S`)
  await expect.poll(async () => (await saved()).arrangement).toEqual([S0, S1, S1])
})

test('Escape and Done each save what was just typed, and ask nothing', async () => {
  for (const how of ['Escape', 'Done']) {
    await freshSong()
    await openFromDeck()
    await field(1).click()
    await h.page.keyboard.press(LINE_END)
    await h.page.keyboard.type(` ${how}`)
    if (how === 'Escape') await h.page.keyboard.press('Escape')
    else await doneButton(editor()).click()
    await expect(editor(), how).toHaveCount(0)
    await expect(h.page.getByRole('dialog', { name: 'Discard changes?' }), how).toHaveCount(0)
    expect((await savedWords())[1], `${how} lost the words`).toBe(`florp chorus line ${how}`)
  }
})

test('leaving with edits the library cannot take asks “Discard changes?”, and Escape closes the question alone', async () => {
  await freshSong()
  await refuseSaves(h, true)
  await openFromDeck()
  await field(1).click()
  await h.page.keyboard.press(LINE_END)
  await h.page.keyboard.type(' snork')
  await expect.poll(() => storeState<string[]>(h.page, 'unsavedWork')).toContain('reflow-editor')

  await doneButton(editor()).click()
  const ask = h.page.getByRole('dialog', { name: 'Discard changes?' })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  await expect(field(1)).toHaveValue('florp chorus line snork')

  await field(1).click()
  await h.page.keyboard.press('Escape')
  await expect(ask).toBeVisible()
  await h.page.keyboard.press('Escape')
  await expect(ask, 'Escape did not close the question').toHaveCount(0)
  await expect(editor(), 'Escape for the question closed the editor').toBeVisible()

  await doneButton(editor()).click()
  await ask.getByRole('button', { name: 'Discard and close' }).click()
  await expect(editor()).toHaveCount(0)
  expect((await savedWords())[1]).toBe('florp chorus line')
  // And the deck shows what the library has, not the words it could not take.
  await expect(card(1)).not.toContainText('snork')
  await expect.poll(() => storeState<string[]>(h.page, 'unsavedWork')).not.toContain('reflow-editor')
  await refuseSaves(h, false)
})

test('the presentation’s menu opens it, and Ctrl+R on a slide opens it at that slide', async () => {
  await freshSong()
  const folder = { id: `${P}-folder`, name: `${P} Folder`, parentId: null, createdAt: Date.now() }
  await invoke(h.page, 'library:saveFolder', folder)
  await invoke(h.page, 'library:saveItem', { ...(await saved()), folderId: folder.id })
  await store('refreshLibrary', ['folders', 'items'])
  await store('setLibraryView', { kind: 'folder', id: folder.id })
  await h.page.locator(`[data-lib-item="${SONG}"]:visible`).first().click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Reflow', exact: true }).click()
  await expect(editor()).toBeVisible()
  await expect.poll(focused).toBe(S0)
  await h.page.keyboard.press('Escape')
  await expect(editor()).toHaveCount(0)

  // Above the slides and on a slide it is not on the menu: the button is beside it.
  await deck().getByRole('button', { name: 'Presentation options' }).click()
  await expect(h.page.getByRole('menuitem', { name: 'Copy slides' })).toBeVisible()
  await expect(h.page.getByRole('menuitem', { name: /^(Reflow|Edit slide|Theme)/ })).toHaveCount(0)
  await h.page.keyboard.press('Escape')

  // Pressed as a keyboard does, so the window's own Reload (a development build's) would see it if the deck let it go.
  await h.page.evaluate(() => ((window as unknown as { __mark170?: number }).__mark170 = 1))
  await card(2).focus()
  await nativeKey(h, 'R', [MOD])
  await expect(editor()).toBeVisible()
  await expect.poll(focused).toBe(S2)
  expect(await h.page.evaluate(() => (window as unknown as { __mark170?: number }).__mark170), 'the window reloaded').toBe(1)
  await h.page.keyboard.press('Escape')
  await expect(editor()).toHaveCount(0)
})

test('the sizes follow their sliders and are kept in the settings, as the deck’s Size is', async () => {
  await freshSong()
  await openFromDeck()
  const textSize = editor().getByRole('slider', { name: 'Text size' })
  await textSize.focus()
  await h.page.keyboard.press('End')
  await expect(textSize).toHaveValue('36')
  await expect.poll(() => field(0).evaluate((el) => getComputedStyle(el).fontSize)).toBe('36px')

  const thumbSize = editor().getByRole('slider', { name: 'Thumbnail size' })
  await thumbSize.focus()
  await h.page.keyboard.press('Home')
  await expect(thumbSize).toHaveValue('120')
  await expect.poll(() => thumbs().nth(0).evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(120)
  await expect
    .poll(async () => {
      const { ui } = await invoke<Settings>(h.page, 'settings:get')
      return [ui.reflowTextSize, ui.reflowThumbWidth]
    })
    .toEqual([36, 120])

  await h.page.keyboard.press('Escape')
  await expect(editor()).toHaveCount(0)
  await openFromDeck()
  await expect(editor().getByRole('slider', { name: 'Text size' })).toHaveValue('36')
  await expect(editor().getByRole('slider', { name: 'Thumbnail size' })).toHaveValue('120')

  // Set from outside (the assistant's set_setting does the same), the open editor follows.
  await invoke(h.page, 'settings:patch', { ui: { reflowTextSize: 20 } })
  await expect(editor().getByRole('slider', { name: 'Text size' })).toHaveValue('20')
  await expect.poll(() => field(0).evaluate((el) => getComputedStyle(el).fontSize)).toBe('20px')

  // Back as they were, for whoever opens it next.
  await invoke(h.page, 'settings:patch', { ui: { reflowTextSize: 16, reflowThumbWidth: 200 } })
  await h.page.keyboard.press('Escape')
  await expect(editor()).toHaveCount(0)
})

test('a 300-slide item opens at slide 200 in well under a second, drawing only what is near the view', async () => {
  await store('closeOverlays')
  await goTo(h.page, 'service')
  const opened = await h.page.evaluate(
    async ([id, want]) => {
      const t0 = performance.now()
      ;(window as unknown as Win).__STORE__.getState().openReflowEditor!(id, 200)
      for (;;) {
        if ((document.activeElement as HTMLElement | null)?.dataset?.reflowField === want) return performance.now() - t0
        if (performance.now() - t0 > 10_000) return Infinity
        await new Promise((r) => setTimeout(r, 5))
      }
    },
    [LONG, `${P}-l200`] as const
  )
  expect(opened, `opened in ${Math.round(opened)} ms`).toBeLessThan(1000)
  await expect(rows()).toHaveCount(COUNT)
  await expect(thumbs()).toHaveCount(COUNT)
  // Only the rows near the view are fields, and only the thumbnails near it are drawn.
  expect(await editor().locator('textarea[data-reflow-field]').count()).toBeLessThan(80)
  expect(await editor().locator('[data-reflow-thumb]:has([data-slide-auto])').count()).toBeLessThan(120)
  await expect(thumbs().nth(200)).toHaveAttribute('data-selected', 'true')

  // A keystroke is the field's and its thumbnail's work, not three hundred rows'.
  const times = await h.page.evaluate(async () => {
    const out: number[] = []
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now()
      document.execCommand('insertText', false, 'x')
      await new Promise((r) => setTimeout(r, 0))
      out.push(performance.now() - t0)
    }
    return out.sort((a, b) => a - b)
  })
  const median = times[Math.floor(times.length / 2)]!
  expect(median, `a keystroke took ${median.toFixed(1)} ms`).toBeLessThan(40)
  await expect(field(200)).toHaveValue(/x{20}$/)

  // A thumbnail clicked far up takes the words there.
  await editor().locator('[data-reflow-thumbs]').evaluate((el) => (el.scrollTop = 0))
  await thumbs().nth(3).click()
  await expect.poll(focused).toBe(`${P}-l3`)
  const inView = await editor()
    .locator('[data-reflow-list]')
    .evaluate((list) => {
      const row = list.querySelector('[data-reflow-slide="170-l3"]')!.getBoundingClientRect()
      const box = list.getBoundingClientRect()
      return row.top >= box.top - 1 && row.top < box.bottom
    })
  expect(inView, 'the list did not go to the slide clicked').toBe(true)

  await store('closeOverlays')
  await expect(editor()).toHaveCount(0)
  expect((await savedWords(LONG))[200], 'what was typed was not saved').toMatch(/[^x]x{20}$/)
})
