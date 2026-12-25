/**
 * The props, message theme and slide theme editors list every entry of their
 * kind, and move between them without closing.
 *
 * Asked for from the desk: the Props editor's rail showed the one prop it was
 * opened on, so changing three props meant opening and closing the editor
 * three times. Now the rail lists them all, the one opened is marked and in
 * view, and a click moves the canvas, inspectors and layers to another. Each
 * keeps its own draft, marked with a dot, until Save or Close writes every one
 * that changed; Discard changes lets them all go; and undo belongs to the entry
 * in view, never another.
 *
 * The editors' keys are driven too, with real key presses: a layer cut from
 * one prop and pasted into another, undone and redone per entry, and moved
 * forward and back with Ctrl+] and Ctrl+[. And each rail entry's right-click
 * menu, with what the Props pane and Settings › Themes offer on it.
 *
 * Driven through the real controls, and asserted against the library.
 */
import { expect, test, type Locator } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import { doneButton, moreButton, refuseSaves, saveNow } from './saving'
import { PRESET_BACKGROUNDS, defaultTextStyle } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Background, Layer, MessageTheme, ProgramState, Prop, Slide, Theme, ThemeCategory } from '../../src/shared/types'
import { themesByCategory } from '../../src/shared/theme-categories'

let h: Harness

/** Everything this spec writes carries this prefix. */
const P = '105'
const BOX = `${P} box`

/* ------------------------------------------------------------ records */

const text = (id: string, name: string, words: string): Layer => ({
  id,
  kind: 'text',
  name,
  rect: { x: 160, y: 700, w: 1600, h: 200 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text: words,
  style: defaultTextStyle({ fontSize: 72 }),
  highlights: [],
  linkedKey: null
})

const shape = (id: string, name: string, fill: string): Layer => ({
  id,
  kind: 'shape',
  name,
  rect: { x: 0, y: 840, w: 1920, h: 240 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  shape: 'rectangle',
  fill,
  stroke: null,
  radius: 0
})

const slideOf = (id: string, layers: Layer[]): Slide => ({
  id: `${id}-slide`,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'fade', duration: 600 },
  layers
})

/** Two of a kind for the keys: X has the box that is cut, Y two layers it is pasted among. */
const xLayers = (k: string): Layer[] => [shape(`${P}-${k}x-box`, BOX, '#123456'), text(`${P}-${k}x-words`, `${P} x words`, 'X')]
const yLayers = (k: string): Layer[] => [
  shape(`${P}-${k}y-back`, `${P} y back`, '#654321'),
  text(`${P}-${k}y-words`, `${P} y words`, 'Y')
]

const prop = (id: string, name: string, layers: Layer[]): Prop => {
  const now = Date.now()
  return { id, name, slide: slideOf(id, layers), createdAt: now, updatedAt: now }
}

const messageTheme = (id: string, name: string, layers: Layer[]): MessageTheme => {
  const now = Date.now()
  return { id, name, slide: slideOf(id, layers), textLayerId: null, createdAt: now, updatedAt: now }
}

/** A slide theme: its words are the editor's "Text" box, and these layers go above them. */
const slideTheme = (id: string, name: string, layers: Layer[]): Theme => {
  const now = Date.now()
  return {
    id,
    name,
    system: false,
    active: true,
    background: { type: 'solid', value: '#202020' },
    textStyle: defaultTextStyle(),
    layers,
    sampleText: name,
    createdAt: now,
    updatedAt: now
  }
}

/* -------------------------------------------------------------- store */

/*
 * The store, reached the way the other specs reach it. Each call is its own
 * evaluate: the renderer's CSP forbids eval, so a function cannot be shipped
 * across as source and rebuilt there.
 */
interface StoreApi {
  openOverlayEditor: (kind: 'prop' | 'messageTheme', id: string) => void
  closeOverlayEditor: () => void
  openThemeEditor: (id: string) => void
  closeOverlays: () => void
  saveTheme: (t: Theme) => Promise<void>
}
type Win = { __STORE__: { getState: () => StoreApi } }

const openOverlay = (kind: 'prop' | 'messageTheme', id: string): Promise<void> =>
  h.page.evaluate(([k, i]) => (window as unknown as Win).__STORE__.getState().openOverlayEditor(k, i), [kind, id] as const)

const openTheme = (id: string): Promise<void> =>
  h.page.evaluate((i) => (window as unknown as Win).__STORE__.getState().openThemeEditor(i), id)

const closeOverlayEditor = (): Promise<void> =>
  h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().closeOverlayEditor())

const closeOverlays = (): Promise<void> =>
  h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().closeOverlays())

const saveThemes = (themes: Theme[]): Promise<void> =>
  h.page.evaluate(async (list) => {
    const s = (window as unknown as Win).__STORE__.getState()
    for (const t of list) await s.saveTheme(t)
  }, themes)

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

/* -------------------------------------------------------------- modes */

interface Saved {
  name: string
  background: Background
  /** Layer names, back to front; a slide theme's words box is not one of its layers. */
  layers: string[]
}

interface Mode {
  title: string
  /** The editor's data-screen-label. */
  label: string
  heading: string
  plural: string
  add: string
  /** The call that saves one of them. */
  save: string
  /** Ids in the order the app lists them, which is the rail's. */
  ids: () => Promise<string[]>
  open: (id: string) => Promise<void>
  close: () => Promise<void>
  nameField: (editor: Locator) => Locator
  saved: (id: string) => Promise<Saved | undefined>
  x: string
  y: string
  /** The words box a slide theme has in the editor and not among its saved layers. */
  words?: string
}

const fromSlide = (r: { name: string; slide: Slide } | undefined): Saved | undefined =>
  r && { name: r.name, background: r.slide.background, layers: r.slide.layers.map((l) => l.name) }

const MODES: Mode[] = [
  {
    title: 'props',
    label: 'Props editor',
    heading: 'Props',
    plural: 'props',
    add: 'New prop',
    save: 'props:save',
    ids: async () => (await storeState<Prop[]>(h.page, 'props')).map((p) => p.id),
    open: (id) => openOverlay('prop', id),
    close: closeOverlayEditor,
    nameField: (editor) => editor.locator('input[aria-label="Prop name"]'),
    saved: async (id) => fromSlide((await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === id)),
    x: `${P}-px`,
    y: `${P}-py`
  },
  {
    title: 'message themes',
    label: 'Message theme editor',
    heading: 'Messages',
    plural: 'message themes',
    add: 'New message theme',
    save: 'messages:saveTheme',
    ids: async () => (await storeState<MessageTheme[]>(h.page, 'messageThemes')).map((t) => t.id),
    open: (id) => openOverlay('messageTheme', id),
    close: closeOverlayEditor,
    nameField: (editor) => editor.locator('input[aria-label="Theme name"]'),
    saved: async (id) => fromSlide((await snapshot()).messageThemes.find((t) => t.id === id)),
    x: `${P}-mx`,
    y: `${P}-my`
  },
  {
    title: 'slide themes',
    label: 'Slide editor',
    heading: 'Themes',
    plural: 'themes',
    add: 'New theme',
    save: 'library:saveTheme',
    // Filed under their categories, as every theme menu lists them, in the app's order within each.
    ids: async () =>
      themesByCategory(await storeState<Theme[]>(h.page, 'themes'), await storeState<ThemeCategory[]>(h.page, 'themeCategories')).flatMap(
        (g) => g.themes.map((t) => t.id)
      ),
    open: openTheme,
    close: closeOverlays,
    nameField: (editor) => editor.getByLabel('Theme name', { exact: true }),
    saved: async (id) => {
      const t = (await snapshot()).themes.find((x) => x.id === id)
      return t && { name: t.name, background: t.background, layers: t.layers.map((l) => l.name) }
    },
    x: `${P}-tx`,
    y: `${P}-ty`,
    words: 'Text'
  }
]

/* ------------------------------------------------------------ helpers */

const editorOf = (mode: Mode): Locator => h.page.locator(`[data-screen-label="${mode.label}"]`)
const row = (editor: Locator, id: string): Locator => editor.locator(`[data-editor-entry="${id}"]`)
const rowIds = (editor: Locator): Promise<string[]> =>
  editor.locator('[data-editor-entry]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-entry') ?? ''))

/** Whether a row is wholly inside the rail's visible part. */
const inView = (editor: Locator, id: string): Promise<boolean> =>
  editor.locator('[data-editor-entries]').evaluate((box, rowId) => {
    const el = box.querySelector(`[data-editor-entry="${rowId}"]`)
    if (!el) return false
    const b = box.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return r.height > 0 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1
  }, id)

/** The Layers list, back to front, by name. */
const layerNames = (editor: Locator): Promise<string[]> =>
  editor
    .locator('[data-editor-layer]')
    .evaluateAll((els) => els.map((el) => el.querySelector('button[class*="layerMain"]')?.getAttribute('title') ?? ''))

const selectLayer = (editor: Locator, name: string): Promise<void> =>
  editor.locator(`[data-editor-layers] button[title="${name}"]`).click()

const slidePanel = (editor: Locator): Promise<void> => editor.getByRole('button', { name: 'Slide', exact: true }).click()

/** Opens the editor on an entry and waits for its rail to mark it. */
async function openOn(mode: Mode, id: string): Promise<Locator> {
  await mode.open(id)
  const editor = editorOf(mode)
  await expect(editor).toBeVisible()
  await expect(row(editor, id)).toHaveAttribute('aria-current', 'true')
  return editor
}

/** Closes the editor from its own Close button, which saves whatever is unsaved. */
async function closeEditor(mode: Mode): Promise<void> {
  const editor = editorOf(mode)
  if ((await editor.count()) === 0) return
  await doneButton(editor).click()
  await expect(editor).toHaveCount(0)
}

/* -------------------------------------------------------------- setup */

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  // Enough props that the rail scrolls, and two of each kind for the keys.
  await invoke(h.page, 'props:save', prop(`${P}-px`, `${P} Prop X`, xLayers('p')))
  await invoke(h.page, 'props:save', prop(`${P}-py`, `${P} Prop Y`, yLayers('p')))
  for (let i = 1; i <= 8; i++) {
    await invoke(h.page, 'props:save', prop(`${P}-fill-${i}`, `${P} Filler ${i}`, [text(`${P}-fill-${i}-t`, 'Words', `${P} ${i}`)]))
  }
  await invoke(h.page, 'messages:saveTheme', messageTheme(`${P}-mx`, `${P} Message X`, xLayers('m')))
  await invoke(h.page, 'messages:saveTheme', messageTheme(`${P}-my`, `${P} Message Y`, yLayers('m')))
  await saveThemes([
    slideTheme(`${P}-tx`, `${P} Theme X`, [shape(`${P}-tx-box`, BOX, '#123456')]),
    slideTheme(`${P}-ty`, `${P} Theme Y`, [shape(`${P}-ty-back`, `${P} y back`, '#654321')])
  ])
  // The renderer's lists, which the rails read, have them all.
  await expect.poll(async () => (await storeState<Prop[]>(h.page, 'props')).some((p) => p.id === `${P}-fill-8`)).toBe(true)
  await expect.poll(async () => (await storeState<MessageTheme[]>(h.page, 'messageThemes')).some((t) => t.id === `${P}-my`)).toBe(true)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
  }
  await h?.close()
})

test.afterEach(async () => {
  // A failed test leaves no editor over the next.
  await closeOverlayEditor().catch(() => undefined)
  await closeOverlays().catch(() => undefined)
})

/* -------------------------------------------------------------- tests */

for (const mode of MODES) {
  test.describe(mode.title, () => {
    test('the rail lists every one, with the one opened marked and in view', async () => {
      const ids = await mode.ids()
      expect(ids.length).toBeGreaterThanOrEqual(3)
      const editor = await openOn(mode, ids[1])

      expect(await rowIds(editor), 'the rail lists them all, in the app’s order').toEqual(ids)
      await expect(editor.locator('[data-editor-entry][aria-current]')).toHaveCount(1)
      await expect(editor.getByText(`${mode.heading} (${ids.length})`, { exact: true })).toBeVisible()
      await expect.poll(() => inView(editor, ids[1])).toBe(true)
      await expect(editor.locator('[data-editor-entry][data-dirty]')).toHaveCount(0)

      // The last one, opened, is scrolled to.
      await closeEditor(mode)
      const last = ids[ids.length - 1]
      const again = await openOn(mode, last)
      await expect.poll(() => inView(again, last)).toBe(true)
      if (mode.title === 'props') {
        // There are enough props that the rail had to scroll to show it.
        expect(await again.locator('[data-editor-entries]').evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      }

      // + makes a new one, saved as Settings makes it, and opens it.
      await again.getByRole('button', { name: mode.add, exact: true }).click()
      await expect.poll(async () => (await mode.ids()).length).toBe(ids.length + 1)
      const made = (await mode.ids()).find((id) => !ids.includes(id))!
      await expect(row(again, made)).toHaveAttribute('aria-current', 'true')
      await expect.poll(() => inView(again, made)).toBe(true)
      await expect(again.locator('[data-editor-entry]')).toHaveCount(ids.length + 1)
      expect((await mode.saved(made))?.name).toBe(mode.add)
      await closeEditor(mode)
    })

    test('a click moves to another, each keeps its edits, and Save writes both', async () => {
      const ids = await mode.ids()
      const [aId, bId] = ids
      const before = { a: (await mode.saved(aId))!, b: (await mode.saved(bId))! }
      const named = { a: `${P} ${mode.title} A`, b: `${P} ${mode.title} B` }

      // A prop that is up takes its saved look on the screens.
      if (mode.title === 'props') {
        await invoke(h.page, 'program:setLive', true)
        await invoke(h.page, 'program:showProp', aId)
      }

      const editor = await openOn(mode, bId)
      await slidePanel(editor)
      await expect(mode.nameField(editor)).toHaveValue(before.b.name)
      await mode.nameField(editor).fill(named.b)
      await expect(row(editor, bId)).toHaveAttribute('data-dirty', 'true')
      await expect(row(editor, bId)).toHaveAttribute('aria-label', named.b)

      // To A through the rail: its own name and fields, in the header too.
      await row(editor, aId).click()
      await expect(row(editor, aId)).toHaveAttribute('aria-current', 'true')
      await expect(row(editor, bId)).not.toHaveAttribute('aria-current', 'true')
      await expect(mode.nameField(editor)).toHaveValue(before.a.name)
      await expect(editor.locator('header')).toContainText(before.a.name)
      await mode.nameField(editor).fill(named.a)
      await editor.getByRole('button', { name: 'Apply preset background' }).nth(2).click()
      await expect(row(editor, aId)).toHaveAttribute('data-dirty', 'true')

      // Back to B: its edit is still there, and A's is still waiting.
      await row(editor, bId).click()
      await expect(mode.nameField(editor)).toHaveValue(named.b)
      await expect(editor.locator('header')).toContainText(named.b)
      await expect(row(editor, aId)).toHaveAttribute('data-dirty', 'true')
      await expect(row(editor, aId)).toHaveAttribute('aria-label', named.a)
      await expect(editor.getByText('Unsaved changes', { exact: true })).toBeVisible()

      // One Save writes both, and says so.
      await saveNow(h.page)
      await expect(h.page.getByRole('status').filter({ hasText: `Saved 2 ${mode.plural}` })).toBeVisible()
      await expect.poll(async () => (await mode.saved(aId))?.name).toBe(named.a)
      await expect.poll(async () => (await mode.saved(bId))?.name).toBe(named.b)
      const a = (await mode.saved(aId))!
      expect(a.background).toMatchObject({ type: 'gradient', value: PRESET_BACKGROUNDS[2] })
      expect((await mode.saved(bId))!.background, 'A’s background went onto B').toMatchObject({ type: before.b.background.type, value: before.b.background.value })
      await expect(editor.locator('[data-editor-entry][data-dirty]')).toHaveCount(0)
      await expect(editor.getByText('Unsaved changes', { exact: true })).toHaveCount(0)

      if (mode.title === 'props') {
        await expect
          .poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).props.find((p) => p.id === aId)?.name)
          .toBe(named.a)
        await invoke(h.page, 'program:clear')
        await invoke(h.page, 'program:setLive', false)
      }

      // Nothing unsaved: Close closes without asking.
      await doneButton(editor).click()
      await expect(editor).toHaveCount(0)
    })

    test('undo belongs to the entry in view, Discard changes lets every draft go, and Close saves them', async () => {
      const ids = await mode.ids()
      const [, bId, cId] = ids
      const before = { b: (await mode.saved(bId))!, c: (await mode.saved(cId))! }
      const named = { b: `${P} ${mode.title} B undo`, c: `${P} ${mode.title} C temp` }

      const editor = await openOn(mode, bId)
      await slidePanel(editor)
      await mode.nameField(editor).fill(named.b)
      await expect(row(editor, bId)).toHaveAttribute('data-dirty', 'true')

      // C has no history of its own: undo there is off, and Ctrl+Z leaves B alone.
      await row(editor, cId).click()
      await expect(mode.nameField(editor)).toHaveValue(before.c.name)
      const undo = editor.getByRole('button', { name: 'Undo', exact: true })
      await expect(undo).toBeDisabled()
      await row(editor, cId).focus()
      await h.page.keyboard.press('ControlOrMeta+z')
      await expect(mode.nameField(editor)).toHaveValue(before.c.name)
      await expect(row(editor, bId)).toHaveAttribute('aria-label', named.b)

      // C's own edit, undone, takes C back and only C.
      await mode.nameField(editor).fill(named.c)
      await expect(row(editor, cId)).toHaveAttribute('data-dirty', 'true')
      await undo.click()
      await expect(mode.nameField(editor)).toHaveValue(before.c.name)
      await expect(row(editor, cId)).not.toHaveAttribute('data-dirty', 'true')
      await expect(row(editor, bId)).toHaveAttribute('data-dirty', 'true')
      await expect(row(editor, bId)).toHaveAttribute('aria-label', named.b)

      // With the library refusing them, Close asks, naming what would be lost; Cancel keeps it all.
      await refuseSaves(h, true, [mode.save])
      await doneButton(editor).click()
      const prompt = h.page.getByRole('dialog', { name: 'Discard changes?' })
      await expect(prompt).toBeVisible()
      await expect(prompt).toContainText(named.b)
      await prompt.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(prompt).toHaveCount(0)
      await expect(editor).toBeVisible()
      await expect(row(editor, bId)).toHaveAttribute('data-dirty', 'true')
      await refuseSaves(h, false)

      // Back on B, undo is B's.
      await row(editor, bId).click()
      await expect(mode.nameField(editor)).toHaveValue(named.b)
      await undo.click()
      await expect(mode.nameField(editor)).toHaveValue(before.b.name)
      await expect(row(editor, bId)).not.toHaveAttribute('data-dirty', 'true')
      await editor.getByRole('button', { name: 'Redo', exact: true }).click()
      await expect(mode.nameField(editor)).toHaveValue(named.b)

      // Discard changes leaves the library as it was: nothing here was written.
      await moreButton(editor).click()
      await h.page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
      await h.page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard', exact: true }).click()
      await expect(mode.nameField(editor)).toHaveValue(before.b.name)
      await expect(editor.locator('[data-editor-entry][data-dirty]')).toHaveCount(0)
      expect((await mode.saved(bId))?.name).toBe(before.b.name)
      expect((await mode.saved(cId))?.name).toBe(before.c.name)

      // Close saves both, the one in view and the one left, without a question.
      await mode.nameField(editor).fill(named.b)
      await row(editor, cId).click()
      await mode.nameField(editor).fill(named.c)
      await expect(row(editor, cId)).toHaveAttribute('data-dirty', 'true')
      await closeEditor(mode)
      await expect(prompt).toHaveCount(0)
      expect((await mode.saved(bId))?.name).toBe(named.b)
      expect((await mode.saved(cId))?.name).toBe(named.c)

      // Their own names again, for the tests that follow.
      const again = await openOn(mode, bId)
      await slidePanel(again)
      await mode.nameField(again).fill(before.b.name)
      await row(again, cId).click()
      await mode.nameField(again).fill(before.c.name)
      await closeEditor(mode)
      expect((await mode.saved(bId))?.name).toBe(before.b.name)
    })

    test('a layer cut from one goes into another; undo, redo and Ctrl+] and Ctrl+[ act on the one in view', async () => {
      const editor = await openOn(mode, mode.x)
      const xBefore = await layerNames(editor)
      expect(xBefore).toContain(BOX)

      // Cut: gone from X, as one step.
      await selectLayer(editor, BOX)
      await h.page.keyboard.press('ControlOrMeta+x')
      await expect.poll(() => layerNames(editor)).toEqual(xBefore.filter((n) => n !== BOX))
      await expect(row(editor, mode.x)).toHaveAttribute('data-dirty', 'true')

      // Paste into Y, on top, selected.
      await row(editor, mode.y).click()
      const yBefore = await layerNames(editor)
      expect(yBefore).toHaveLength(2)
      await h.page.keyboard.press('ControlOrMeta+v')
      await expect.poll(() => layerNames(editor)).toEqual([...yBefore, BOX])
      await expect(editor.locator('[data-editor-layer][data-selected]')).toHaveCount(1)

      // Undo and both redos, on Y.
      await h.page.keyboard.press('ControlOrMeta+z')
      await expect.poll(() => layerNames(editor)).toEqual(yBefore)
      await h.page.keyboard.press('ControlOrMeta+y')
      await expect.poll(() => layerNames(editor)).toEqual([...yBefore, BOX])
      await h.page.keyboard.press('ControlOrMeta+z')
      await expect.poll(() => layerNames(editor)).toEqual(yBefore)
      await h.page.keyboard.press('ControlOrMeta+Shift+z')
      await expect.poll(() => layerNames(editor)).toEqual([...yBefore, BOX])

      // Back and forward a step, and all the way, with the Layers list following.
      const [b0, b1] = yBefore
      await h.page.keyboard.press('ControlOrMeta+BracketLeft')
      await expect.poll(() => layerNames(editor)).toEqual([b0, BOX, b1])
      await h.page.keyboard.press('ControlOrMeta+Shift+BracketLeft')
      await expect.poll(() => layerNames(editor)).toEqual([BOX, b0, b1])
      await h.page.keyboard.press('ControlOrMeta+BracketRight')
      await expect.poll(() => layerNames(editor)).toEqual([b0, BOX, b1])
      await h.page.keyboard.press('ControlOrMeta+Shift+BracketRight')
      await expect.poll(() => layerNames(editor)).toEqual([b0, b1, BOX])
      await h.page.keyboard.press('ControlOrMeta+Shift+BracketLeft')
      await expect.poll(() => layerNames(editor)).toEqual([BOX, b0, b1])

      // On X, undo brings the box back to X and leaves Y's copy where it is.
      await row(editor, mode.x).click()
      await h.page.keyboard.press('ControlOrMeta+z')
      await expect.poll(() => layerNames(editor)).toEqual(xBefore)
      await expect(row(editor, mode.x)).not.toHaveAttribute('data-dirty', 'true')
      await row(editor, mode.y).click()
      await expect.poll(() => layerNames(editor)).toEqual([BOX, b0, b1])
      await expect(row(editor, mode.y)).toHaveAttribute('data-dirty', 'true')

      // Save writes Y alone, as it stands.
      await saveNow(h.page)
      const words = (names: string[]): string[] => names.filter((n) => n !== mode.words)
      await expect.poll(async () => (await mode.saved(mode.y))?.layers).toEqual(words([BOX, b0, b1]))
      expect((await mode.saved(mode.x))?.layers).toEqual(words(xBefore))
      await expect(editor.locator('[data-editor-entry][data-dirty]')).toHaveCount(0)
      await closeEditor(mode)
    })
  })
}

/* ------------------------------------------------------- rail menus */

const menuItem = (name: string): Locator => h.page.getByRole('menuitem', { name, exact: true })

test.describe('the rail’s right-click menu', () => {
  const props = MODES[0]
  const themes = MODES[2]

  test('props: show and hide, duplicate as it stands, rename, and delete the open one and one with a draft', async () => {
    const editor = await openOn(props, `${P}-fill-2`)
    const upIds = async (): Promise<string[]> => (await invoke<ProgramState>(h.page, 'program:state')).props.map((p) => p.id)

    // Show and Hide, as the Props pane has them, on one that is not open.
    await row(editor, `${P}-fill-1`).click({ button: 'right' })
    await menuItem('Show').click()
    await expect.poll(upIds).toContain(`${P}-fill-1`)
    // The menu reads the window's copy of the program, so wait for it to hear.
    await expect
      .poll(async () => ((await storeState<ProgramState['props']>(h.page, 'program.props')) ?? []).map((p) => p.id))
      .toContain(`${P}-fill-1`)
    await row(editor, `${P}-fill-1`).click({ button: 'right' })
    await menuItem('Hide').click()
    await expect.poll(upIds).not.toContain(`${P}-fill-1`)
    await expect(row(editor, `${P}-fill-2`), 'the menu moved the editor').toHaveAttribute('aria-current', 'true')

    // Duplicate copies it as it stands here, unsaved name and all, and opens the copy.
    await slidePanel(editor)
    await props.nameField(editor).fill(`${P} Draft name`)
    const before = await props.ids()
    await row(editor, `${P}-fill-2`).click({ button: 'right' })
    await menuItem('Duplicate').click()
    await expect.poll(async () => (await props.ids()).length).toBe(before.length + 1)
    const copy = (await props.ids()).find((id) => !before.includes(id))!
    await expect(row(editor, copy)).toHaveAttribute('aria-current', 'true')
    expect((await props.saved(copy))?.name).toBe(`${P} Draft name copy`)
    await expect(row(editor, `${P}-fill-2`), 'the original keeps its unsaved draft').toHaveAttribute('data-dirty', 'true')
    expect((await props.saved(`${P}-fill-2`))?.name, 'Duplicate saved the original').toBe(`${P} Filler 2`)

    // Rename one that is not open: the library has it at once, and the rail shows it.
    const beforeRename = (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === `${P}-fill-3`)?.updatedAt ?? 0
    await row(editor, `${P}-fill-3`).click({ button: 'right' })
    await menuItem('Rename').click()
    const rename = h.page.getByRole('dialog', { name: 'Rename prop' })
    await rename.locator('input').fill(`${P} Renamed`)
    await rename.getByRole('button', { name: 'Rename', exact: true }).click()
    await expect.poll(async () => (await props.saved(`${P}-fill-3`))?.name).toBe(`${P} Renamed`)
    await expect(row(editor, `${P}-fill-3`)).toHaveAttribute('aria-label', `${P} Renamed`)
    await expect(row(editor, `${P}-fill-3`)).not.toHaveAttribute('data-dirty', 'true')
    const afterRename = (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === `${P}-fill-3`)?.updatedAt ?? 0
    expect(afterRename, 'a rename did not touch updatedAt').toBeGreaterThan(beforeRename)

    // Delete the open one, the copy: asked first, then the editor moves to its neighbour.
    const ids = await props.ids()
    const neighbour = ids[ids.indexOf(copy) + 1] ?? ids[ids.indexOf(copy) - 1]
    await row(editor, copy).click({ button: 'right' })
    await menuItem('Delete').click()
    const confirm = h.page.getByRole('dialog', { name: `Delete “${P} Draft name copy”?` })
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(props.ids).not.toContain(copy)
    await expect(row(editor, copy)).toHaveCount(0)
    await expect(row(editor, neighbour)).toHaveAttribute('aria-current', 'true')

    // Delete the one with the draft: its unsaved changes go with it, so Close asks nothing.
    await row(editor, `${P}-fill-2`).click({ button: 'right' })
    await menuItem('Delete').click()
    await h.page.getByRole('dialog', { name: `Delete “${P} Draft name”?` }).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(props.ids).not.toContain(`${P}-fill-2`)
    await expect(editor.locator('[data-editor-entry][data-dirty]')).toHaveCount(0)
    await doneButton(editor).click()
    await expect(editor).toHaveCount(0)
  })

  test('slide themes: Show in menus and Rename on one that is not open, and a shipped theme can be renamed and deleted too', async () => {
    const editor = await openOn(themes, `${P}-tx`)

    await row(editor, `${P}-ty`).click({ button: 'right' })
    const shown = h.page.getByRole('menuitemcheckbox').filter({ hasText: 'Show in menus' })
    await expect(shown).toHaveAttribute('aria-checked', 'true')
    await shown.click()
    await expect
      .poll(async () => (await snapshot()).themes.find((t) => t.id === `${P}-ty`)?.active)
      .toBe(false)

    await row(editor, `${P}-ty`).click({ button: 'right' })
    await menuItem('Rename').click()
    const rename = h.page.getByRole('dialog', { name: 'Rename theme' })
    await rename.locator('input').fill(`${P} Theme renamed`)
    await rename.locator('input').press('Enter')
    await expect.poll(async () => (await themes.saved(`${P}-ty`))?.name).toBe(`${P} Theme renamed`)
    await expect(row(editor, `${P}-ty`)).toHaveAttribute('aria-label', `${P} Theme renamed`)
    await expect(row(editor, `${P}-tx`)).toHaveAttribute('aria-current', 'true')

    const shipped = (await storeState<Theme[]>(h.page, 'themes')).find((t) => t.system)
    if (shipped) {
      // A church sets the app up as it likes (7 Oct): what ships goes like its own.
      await row(editor, shipped.id).click({ button: 'right' })
      await expect(menuItem('Rename')).toBeEnabled()
      await expect(menuItem('Delete')).toBeEnabled()
      await expect(menuItem('Duplicate')).toBeEnabled()
      await h.page.keyboard.press('Escape')
      await expect(menuItem('Duplicate')).toHaveCount(0)
    }
    await expect(editor).toBeVisible()
    await closeEditor(themes)
  })

  test('the Layers section is as tall as it is dragged, in every editor', async () => {
    const { page } = h
    const layers = '[data-panel-group="editorLeft"] > [data-panel="layers"]'
    const height = async (editor: Locator): Promise<number> => Math.round((await editor.locator(layers).boundingBox())!.height)

    let editor = await openOn(props, `${P}-fill-4`)
    // Room for ten layers before it scrolls; it held six.
    expect(await height(editor)).toBeGreaterThanOrEqual(330)

    const edge = (await editor.locator('[data-panel-group="editorLeft"] > [role="separator"]').boundingBox())!
    const x = edge.x + edge.width / 2
    const y = edge.y + edge.height / 2
    const before = await height(editor)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 60, { steps: 4 })
    await page.mouse.move(x, y + 120, { steps: 4 })
    await page.mouse.up()
    await expect.poll(() => height(editor)).toBe(before - 120)
    await closeEditor(props)

    // The same height in another editor, and in settings for the next start.
    editor = await openOn(themes, `${P}-tx`)
    await expect.poll(() => height(editor)).toBe(before - 120)
    const saved = (await invoke<{ panels: Record<string, number[]> }>(page, 'settings:get')).panels
    expect(Math.round(saved.editorLeft[0])).toBe(before - 120)

    // A double-click on the divider puts it back.
    await editor.locator('[data-panel-group="editorLeft"] > [role="separator"]').dblclick()
    await expect.poll(() => height(editor)).toBe(before)
    await closeEditor(themes)
  })
})
