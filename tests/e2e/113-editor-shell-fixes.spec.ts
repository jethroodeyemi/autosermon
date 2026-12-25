/**
 * The slide editor's shell, where it did the wrong thing.
 *
 * Found by an audit of every control in the editor outside its inspectors, and
 * each fix is proved here the way an operator meets it: a picture chosen in the
 * Props editor lands in the prop and not in the service, Save does not claim the
 * item changed elsewhere, a click does not make unsaved work, the layer menu
 * acts on what the selection promises, the title bar's open menus keep their
 * keys, Enter on a focused button presses it, an edit made while a save is under
 * way is saved too, and the service's hotkeys stay out of a dialog the editor has
 * open.
 *
 * Everything this spec writes carries the prefix 113.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import { allSaved, asked, doneButton, edited, moreButton, refuseSaves, saveNow, sentToSave, slowSaves, unsaved } from './saving'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, MediaAsset, Prop, ServiceItem, Slide, Theme } from '../../src/shared/types'

let h: Harness
let asset: MediaAsset

const P = '113'
const ITEM = `${P}-item`
const PROP = `${P}-prop`

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/* ------------------------------------------------------------ records */

const textLayer = (id: string, name: string, words: string, x = 160, y = 200): Layer => ({
  id,
  kind: 'text',
  name,
  rect: { x, y, w: 800, h: 200 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text: words,
  style: defaultTextStyle({ fontSize: 72 }),
  highlights: [],
  linkedKey: null
})

const boxLayer = (id: string, name: string, x: number, y: number, over: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'shape',
    name,
    rect: { x, y, w: 300, h: 200 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill: '#336699',
    stroke: null,
    radius: 0,
    ...over
  }) as Layer

const slideOf = (id: string, layers: Layer[]): Slide => ({ ...textSlide(''), id, layers })

/** Two slides: the first with three layers to work on, the second with one. */
const seedItem = (): ServiceItem => {
  const now = Date.now()
  return {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Shell`,
    color: '#8b9cf5',
    tags: [],
    slides: [
      slideOf(`${P}-s0`, [
        textLayer(`${P}-words`, `${P} words`, `${P} first`),
        boxLayer(`${P}-a`, `${P} A`, 100, 500),
        boxLayer(`${P}-b`, `${P} B`, 700, 500)
      ]),
      slideOf(`${P}-s1`, [textLayer(`${P}-words2`, `${P} second words`, `${P} second`)])
    ],
    createdAt: now,
    updatedAt: now
  }
}

const THEME = `${P}-theme`

/** A slide theme with a box and a second text layer above its sample words. */
const seedTheme = (): Theme => {
  const now = Date.now()
  return {
    id: THEME,
    name: `${P} Theme`,
    system: false,
    active: true,
    background: { type: 'solid', value: '#202020' },
    textStyle: defaultTextStyle({ fontSize: 90 }),
    layers: [boxLayer(`${P}-t-box`, `${P} Theme box`, 100, 100), textLayer(`${P}-t-text`, `${P} Lower third`, 'Lower', 200, 700)],
    sampleText: `${P} sample`,
    createdAt: now,
    updatedAt: now
  }
}

const seedProp = (): Prop => {
  const now = Date.now()
  return { id: PROP, name: `${P} Prop`, slide: slideOf(`${P}-prop-slide`, [textLayer(`${P}-prop-words`, `${P} prop words`, 'Prop')]), createdAt: now, updatedAt: now }
}

/* ------------------------------------------------------------ driving */

interface StoreApi {
  openEditor: (itemId?: string, slideIndex?: number) => void
  openOverlayEditor: (kind: 'prop' | 'messageTheme', id: string) => void
  openThemeEditor: (id: string) => void
  closeOverlayEditor: () => void
  closeOverlays: () => void
  refreshLibrary: (names?: string[], itemIds?: string[]) => Promise<void>
  setActiveItem: (id: string) => void
  setScreen: (screen: string) => void
  clearLive: () => Promise<void>
  setOverlay: (patch: { mediaModal: 'media' | null }) => void
}
type Win = { __STORE__: { getState: () => StoreApi } }
/** What the window holds, to watch it change and to put the library's answer in it. */
type Held = { mediaModal: string | null; items: ServiceItem[] }
type Watched = { __STORE__: { setState: (patch: Partial<Held>) => void; subscribe: (fn: (now: Held, was: Held) => void) => () => void } }

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const savedItem = async (): Promise<ServiceItem> => {
  const item = (await snapshot()).items.find((i) => i.id === ITEM)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}

/** The item and the prop back as seeded, and no editor open. */
async function reset(): Promise<void> {
  await refuseSaves(h, false)
  await h.page.evaluate(() => {
    const s = (window as unknown as Win).__STORE__.getState()
    s.closeOverlayEditor()
    s.closeOverlays()
  })
  await invoke(h.page, 'program:blackout', false)
  await invoke(h.page, 'library:saveItem', seedItem())
  await invoke(h.page, 'props:save', seedProp())
  await h.page.evaluate(async (id) => {
    const s = (window as unknown as Win).__STORE__.getState()
    await s.refreshLibrary()
    s.setActiveItem(id)
    s.setScreen('service')
    await s.clearLive()
    // The canvas size the last test chose is remembered by the editor.
    window.localStorage.removeItem('autosermon.editor.prefs')
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }, ITEM)
  await expect.poll(async () => (await storeState<Prop[]>(h.page, 'props')).some((p) => p.id === PROP)).toBe(true)
}

const editor = (): Locator => h.page.locator('[data-screen-label="Slide editor"]')
const propEditor = (): Locator => h.page.locator('[data-screen-label="Props editor"]')

async function openItemEditor(slideIndex = 0): Promise<Locator> {
  await h.page.evaluate(([id, i]) => (window as unknown as Win).__STORE__.getState().openEditor(id as string, i as number), [ITEM, slideIndex] as const)
  await expect(editor()).toBeVisible()
  return editor()
}

async function openPropEditor(): Promise<Locator> {
  await h.page.evaluate((id) => (window as unknown as Win).__STORE__.getState().openOverlayEditor('prop', id), PROP)
  await expect(propEditor()).toBeVisible()
  return propEditor()
}

const tool = (scope: Locator, title: string): Locator => scope.locator(`[class*="toolGroup"] button[aria-label="${title}"]`)
const layerRows = (scope: Locator): Locator => scope.locator('[data-editor-layer]')
const layerIds = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))
/** The newest toast with this text: the one a test just caused, not one left by the test before. */
const toast = (text: string | RegExp): Locator => h.page.locator('.pretty').filter({ hasText: text }).last()
const menuItem = (label: string | RegExp): Locator => h.page.getByRole('menuitem', { name: label }).first()

async function contextMenu(target: Locator): Promise<void> {
  await target.click({ button: 'right' })
  await expect(h.page.locator('[role="menu"]').first()).toBeVisible()
}

interface ProgramState {
  blackout: boolean
  content: { type: string; itemId?: string; slideIndex?: number } | null
}
/** The slide on the wall as `item:index`, or '' when no slide is up. */
const wall = async (): Promise<string> => {
  const c = (await storeState<ProgramState>(h.page, 'program')).content
  return c?.type === 'slide' ? `${c.itemId}:${c.slideIndex}` : ''
}

/* -------------------------------------------------------------- setup */

test.beforeAll(async () => {
  h = await launch()
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-113-media-'))
  const file = join(dir, '113-picture.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('113')]))
  ;[asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(asset, 'the fixture media did not import').toBeTruthy()
})

test.afterAll(async () => {
  await h?.close()
})

test.beforeEach(reset)

/* -------------------------------------------------------------- tests */

test('a picture chosen in the Props editor lands in the prop, not in the service', async () => {
  const scope = await openPropEditor()
  const before = await layerIds(scope)
  const itemBefore = await savedItem()
  const itemsBefore = (await snapshot()).items.length

  await tool(scope, 'Media').click()
  const modal = h.page.getByRole('dialog', { name: 'Choose media' })
  await expect(modal).toBeVisible()
  await modal.getByRole('button', { name: 'Media library' }).click()
  await modal.locator(`button[title^="${asset.name} ·"]`).click()
  await modal.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(modal).toHaveCount(0)

  await expect.poll(() => layerIds(scope), 'the prop took no picture').toHaveLength(before.length + 1)
  await expect(edited(scope)).toBeVisible()
  // The service is as it was: no slide in the item, and no Media item made.
  const itemAfter = await savedItem()
  expect(itemAfter.slides.length, 'the picture was added to the presentation').toBe(itemBefore.slides.length)
  expect((await snapshot()).items.length, 'a Media item was made').toBe(itemsBefore)

  await saveNow(h.page)
  await expect
    .poll(async () => (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === PROP)?.slide.layers.length)
    .toBe(before.length + 1)
})

test('Save does not warn that the item changed elsewhere', async () => {
  const scope = await openItemEditor()
  await tool(scope, 'Text box').click()
  await expect(edited(scope)).toBeVisible()
  await saveNow(h.page)
  await expect(toast('Saved 2 slides')).toBeVisible()
  await expect(unsaved(scope)).toHaveCount(0)
  // Counted now, not awaited: a toast that is there goes away on its own in a few seconds.
  expect(await h.page.getByText(/Changed elsewhere/).count(), "Save warned that the item changed elsewhere").toBe(0)
  expect((await savedItem()).slides[0].layers).toHaveLength(4)
})

test('a change made elsewhere is taken in when the editor is clean and warned about when it is not', async () => {
  const scope = await openItemEditor()
  const elsewhere = async (name: string): Promise<void> => {
    const current = await savedItem()
    await invoke(h.page, 'library:saveItem', {
      ...current,
      slides: [...current.slides, slideOf(`${P}-${name}`, [textLayer(`${P}-${name}-t`, name, name)])]
    })
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())
  }

  await elsewhere('extra-one')
  await expect(scope.getByText('Slides (3)', { exact: true })).toBeVisible()
  expect(await h.page.getByText(/Changed elsewhere/).count(), 'a clean editor was warned about a change it took in').toBe(0)

  /*
   * An edit here and a change elsewhere in the same breath: the edit is not
   * saved yet when the change arrives.
   */
  const current = await savedItem()
  await h.page.evaluate(
    async (item) => {
      document.querySelector<HTMLButtonElement>('[data-screen-label="Slide editor"] [class*="toolGroup"] button[aria-label="Text box"]')!.click()
      await (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon['library:saveItem'](item)
      await (window as unknown as Win).__STORE__.getState().refreshLibrary()
    },
    { ...current, slides: [...current.slides, slideOf(`${P}-extra-two`, [textLayer(`${P}-extra-two-t`, 'extra-two', 'extra-two')])] }
  )
  await expect(h.page.getByText('Changed elsewhere. Your edits will replace those changes.').first()).toBeVisible()
  // The edits here are kept, and are what the library ends up with.
  await expect(scope.getByText('Slides (3)', { exact: true })).toBeVisible()
  await expect(layerRows(scope)).toHaveCount(4)
  await expect.poll(async () => (await savedItem()).slides.map((s) => s.layers.length)).toEqual([4, 1, 1])
})

test('a picture that finishes uploading as a change made elsewhere arrives is kept', async () => {
  const scope = await openItemEditor()
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-113-upload-')), '113-upload.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('113 upload')]))
  await h.app.evaluate((_, paths) => void (process.env.AUTOSERMON_E2E_OPEN_PATHS = paths), JSON.stringify([file]))
  try {
    /*
     * The library's copy, with a slide added on another computer, comes in as
     * the media window closes: the picture is in the editor by then, and the
     * window has not drawn it.
     */
    await h.page.evaluate((id) => {
      const store = (window as unknown as Watched).__STORE__
      const stop = store.subscribe((now, was) => {
        if (!was.mediaModal || now.mediaModal) return
        stop()
        const withOneMore = (item: ServiceItem): ServiceItem => ({ ...item, slides: [...item.slides, { ...item.slides[1]!, id: '113-elsewhere' }] })
        store.setState({ items: now.items.map((item) => (item.id === id ? withOneMore(item) : item)) })
      })
      ;(window as unknown as Win).__STORE__.getState().setOverlay({ mediaModal: 'media' })
    }, ITEM)
    await h.page.locator('button').filter({ hasText: 'Upload' }).first().click()
    await expect(layerRows(scope), 'the picture was dropped').toHaveCount(4)
    await expect.poll(async () => (await savedItem()).slides.map((s) => s.layers.length)).toEqual([4, 1])
  } finally {
    await h.app.evaluate(() => void delete process.env.AUTOSERMON_E2E_OPEN_PATHS)
  }
})

test('an edit made while a save is under way is saved after it, and Done waits for both', async () => {
  const scope = await openItemEditor()
  await slowSaves(h, 700)
  await tool(scope, 'Text box').click()
  await saveNow(h.page)
  const sent = async (): Promise<number[]> => (await sentToSave(h, ITEM)).map((it) => it.slides[0].layers.length)
  await expect.poll(sent, 'Save sent nothing').toEqual([4])

  // The library has not answered yet: a timer, and Done.
  await tool(scope, 'Timer').click()
  await doneButton(scope).click()
  await expect(editor()).toHaveCount(0)
  await expect(h.page.getByRole('dialog', { name: 'Discard changes?' })).toHaveCount(0)
  expect((await savedItem()).slides[0].layers, 'the timer added during the save was lost').toHaveLength(5)
  expect(await sent(), 'the timer was marked saved with the copy sent before it').toEqual([4, 5])
})

test('the library read while a save is under way does not bring the old slides back', async () => {
  const scope = await openItemEditor()
  await slowSaves(h, 700)
  await contextMenu(slideRows(scope).nth(1))
  await menuItem('Delete slide').click()
  await saveNow(h.page)
  await expect.poll(async () => (await sentToSave(h, ITEM)).map((it) => it.slides.length), 'Save sent nothing').toEqual([1])

  // What the window does when it hears of an earlier change: the library still has both slides.
  await h.page.evaluate((id) => (window as unknown as Win).__STORE__.getState().refreshLibrary(['items'], [id]), ITEM)
  await expect(allSaved(scope)).toBeVisible()
  await expect(scope.getByText('Slides (1)', { exact: true }), 'the deleted slide came back').toBeVisible()

  await slowSaves(h, 0)
  const undo = scope.getByRole('button', { name: 'Undo' })
  await expect(undo, 'the edit could not be undone').toBeEnabled()
  await undo.click()
  await expect(scope.getByText('Slides (2)', { exact: true })).toBeVisible()
  await expect.poll(async () => (await savedItem()).slides.map((s) => s.id), 'the undo was not saved').toEqual([`${P}-s0`, `${P}-s1`])
})

/* ------------------------------------------- dialogs own the keyboard */

/** What the service answers to: the next slide (twice over) and Import text. */
const SERVICE_KEYS = ['ArrowRight', 'PageDown', 'Shift+I']

interface DialogCase {
  name: string
  title: string | RegExp
  /** Opens it from the item editor, or from the Props editor when `props`. */
  open: (scope: Locator) => Promise<void>
  props?: boolean
}

const saveMenu = async (scope: Locator, label: string | RegExp): Promise<void> => {
  await moreButton(scope).click()
  await menuItem(label).click()
}

const DIALOGS: DialogCase[] = [
  {
    name: 'Done over changes that cannot be saved',
    title: 'Discard changes?',
    open: async (scope) => {
      await refuseSaves(h, true)
      await tool(scope, 'Text box').click()
      await doneButton(scope).click()
    }
  },
  {
    name: 'Discard changes',
    title: 'Discard changes?',
    open: async (scope) => {
      await tool(scope, 'Text box').click()
      await saveMenu(scope, 'Discard changes')
    }
  },
  {
    name: 'Rename layer',
    title: 'Rename layer',
    open: async (scope) => {
      await contextMenu(layerRows(scope).first())
      await menuItem('Rename').click()
    }
  },
  {
    name: 'Save as theme',
    title: 'Save as theme',
    open: (scope) => saveMenu(scope, /^Save as theme/)
  },
  {
    name: 'Choose media',
    title: 'Choose media',
    open: async (scope) => {
      await tool(scope, 'Media').click()
    }
  },
  {
    name: 'Rename prop',
    title: 'Rename prop',
    props: true,
    open: async (scope) => {
      await contextMenu(scope.locator(`[data-editor-entry="${PROP}"]`))
      await menuItem('Rename').click()
    }
  },
  {
    name: 'Delete prop',
    title: new RegExp(`^Delete .*${P} Prop`),
    props: true,
    open: async (scope) => {
      await contextMenu(scope.locator(`[data-editor-entry="${PROP}"]`))
      await menuItem('Delete').click()
    }
  }
]

for (const c of DIALOGS) {
  test(`with "${c.name}" open, the service's keys do not reach the live deck`, async () => {
    const scope = await (c.props ? openPropEditor() : openItemEditor())
    await c.open(scope)
    const dialog = h.page.getByRole('dialog', { name: c.title })
    await expect(dialog).toBeVisible()

    // Focus off the dialog's own field, where a hotkey is not typing.
    await h.page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
    for (const key of SERVICE_KEYS) await h.page.keyboard.press(key)
    await h.page.waitForTimeout(500) // an absence has to be waited for
    expect(await wall(), 'a next-slide key moved the live slide').toBe('')
    expect(await storeState<boolean>(h.page, 'quickImportOpen'), 'Shift+I opened Import text').toBe(false)
    await expect(dialog).toBeVisible()

    // The same key with nothing open does move the deck, so the check above is not blind.
    await h.page.evaluate(() => {
      const s = (window as unknown as Win).__STORE__.getState()
      s.closeOverlayEditor()
      s.closeOverlays()
    })
    await expect(dialog).toHaveCount(0)
    await h.page.keyboard.press('ArrowRight')
    // The item was just opened with nothing up, so Next puts its selected (first) slide up, as in ProPresenter.
    await expect.poll(wall, 'the control key did not move the deck either').toBe(`${ITEM}:0`)
  })
}

/* --------------------------------------------------------------- align */

/** Picks layers from the list the way a user does: a click, then Ctrl-clicks. */
async function pickRows(scope: Locator, ids: string[]): Promise<void> {
  for (const [n, id] of ids.entries()) {
    await scope.locator(`[data-editor-layer="${id}"] button[class*="layerMain"]`).click({ modifiers: n === 0 ? [] : ['ControlOrMeta'] })
  }
}

test('Align puts a layer against the slide', async () => {
  // B is locked, so the pair aligns A alone: against the slide, not against B.
  const item = seedItem()
  item.slides[0].layers = item.slides[0].layers.map((l) => (l.id === `${P}-b` ? ({ ...l, locked: true } as Layer) : l))
  await invoke(h.page, 'library:saveItem', item)
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())

  const scope = await openItemEditor()
  await pickRows(scope, [`${P}-a`, `${P}-b`])
  await expect(scope.getByText('2 layers selected')).toBeVisible()
  await scope.getByRole('button', { name: 'Align right' }).click()
  await saveNow(h.page)
  await expect(toast('Saved 2 slides')).toBeVisible()

  const saved = (await savedItem()).slides[0].layers
  expect(saved.find((l) => l.id === `${P}-a`)?.rect.x, 'A is not against the right edge of the 1920 wide slide').toBe(1920 - 300)
  expect(saved.find((l) => l.id === `${P}-b`)?.rect.x, 'the locked layer moved').toBe(700)
})

/* -------------------------------------------------------------- canvas */

/** Where a point of the 1920 by 1080 slide is on the screen (the default canvas size draws it at the frame's size). */
async function onScreen(x: number, y: number): Promise<{ x: number; y: number }> {
  const box = await h.page.locator('[class*="frameClip"]').first().boundingBox()
  if (!box) throw new Error('the canvas is not on screen')
  const k = box.width / 1920
  return { x: box.x + x * k, y: box.y + y * k }
}

const pickedRows = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer][data-selected]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))

// Layer A sits at 100,500 and is 300 by 200; B is 700,500, same size.
const INSIDE_A = [250, 600] as const
const INSIDE_B = [850, 600] as const

test('a click on a layer, with the hand not quite still, does not make unsaved work', async () => {
  const scope = await openItemEditor()
  const at = await onScreen(...INSIDE_A)
  await h.page.mouse.move(at.x, at.y)
  await h.page.mouse.down()
  await h.page.mouse.move(at.x + 1, at.y + 1)
  await h.page.mouse.move(at.x + 2, at.y)
  await h.page.mouse.up()

  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-a`])
  expect(await edited(scope).count(), 'a click marked the slide unsaved').toBe(0)
  expect(await scope.getByRole('button', { name: 'Undo' }).isDisabled(), 'a click made an undo step').toBe(true)

  // A drag that goes somewhere still moves the layer.
  await h.page.mouse.move(at.x, at.y)
  await h.page.mouse.down()
  await h.page.mouse.move(at.x + 40, at.y + 10, { steps: 6 })
  await h.page.mouse.move(at.x + 120, at.y + 10, { steps: 6 })
  await h.page.mouse.up()
  await expect(edited(scope)).toBeVisible()
  await saveNow(h.page)
  await expect(toast('Saved 2 slides')).toBeVisible()
  const moved = (await savedItem()).slides[0].layers.find((l) => l.id === `${P}-a`)
  expect(moved?.rect.x, 'the drag did not move the layer to the right').toBeGreaterThan(100)
})

test('Ctrl-clicking a picked layer on the canvas takes it out of the selection', async () => {
  const scope = await openItemEditor()
  await pickRows(scope, [`${P}-a`, `${P}-b`])
  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-a`, `${P}-b`])

  const a = await onScreen(...INSIDE_A)
  await h.page.keyboard.down('ControlOrMeta')
  await h.page.mouse.click(a.x, a.y)
  await h.page.keyboard.up('ControlOrMeta')
  await expect.poll(() => pickedRows(scope), 'A was not taken out of the selection').toEqual([`${P}-b`])

  // And Ctrl-clicking one that is not picked adds it.
  await h.page.keyboard.down('ControlOrMeta')
  await h.page.mouse.click(a.x, a.y)
  await h.page.keyboard.up('ControlOrMeta')
  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-a`, `${P}-b`])
  expect(await edited(scope).count(), 'picking layers marked the slide unsaved').toBe(0)
})

/* ------------------------------------------------------ edits that do nothing */

const slideRows = (scope: Locator): Locator => scope.locator('[data-editor-slide]')

test('Split on blank lines splits the text box that has them, whichever box comes first', async () => {
  const item = seedItem()
  item.slides[1].layers = [
    textLayer(`${P}-plain`, `${P} plain`, 'one paragraph only', 160, 100),
    textLayer(`${P}-verse`, `${P} verse`, 'first part\n\nsecond part\n\nthird part', 160, 500)
  ]
  await invoke(h.page, 'library:saveItem', item)
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())

  const scope = await openItemEditor()
  await expect(slideRows(scope)).toHaveCount(2)
  await contextMenu(slideRows(scope).nth(1))
  await expect(menuItem('Split on blank lines')).toBeEnabled()
  await menuItem('Split on blank lines').click()

  await expect(slideRows(scope), 'Split on blank lines did nothing').toHaveCount(4)
  await saveNow(h.page)
  await expect(toast('Saved 4 slides')).toBeVisible()
  const words = (await savedItem()).slides.map((sl) => sl.layers.filter((l) => l.kind === 'text').map((l) => (l as { text: string }).text))
  expect(words.slice(1)).toEqual([
    ['one paragraph only', 'first part'],
    ['one paragraph only', 'second part'],
    ['one paragraph only', 'third part']
  ])
})

test('an arrow on a locked layer, and an Align that moves nothing, are not unsaved work', async () => {
  const item = seedItem()
  item.slides[0].layers = item.slides[0].layers.map((l) => (l.id === `${P}-words` ? ({ ...l, locked: true } as Layer) : l))
  await invoke(h.page, 'library:saveItem', item)
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())

  const scope = await openItemEditor()
  const undo = scope.getByRole('button', { name: 'Undo' })

  await row(scope, `${P}-words`).locator('button[class*="layerMain"]').click()
  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-words`])
  await h.page.keyboard.press('ArrowRight')
  await h.page.waitForTimeout(500)
  expect(await edited(scope).count(), 'a locked layer was nudged, or called nudged').toBe(0)
  expect(await undo.isDisabled(), 'the arrow made an undo step').toBe(true)

  // A and B sit at the same height, so Align top has nothing to do, and Align left has.
  await pickRows(scope, [`${P}-a`, `${P}-b`])
  await expect(scope.getByText('2 layers selected')).toBeVisible()
  await scope.getByRole('button', { name: 'Align top' }).click()
  await h.page.waitForTimeout(500)
  expect(await edited(scope).count(), 'an Align that moved nothing made unsaved work').toBe(0)
  expect(await undo.isDisabled(), 'an Align that moved nothing made an undo step').toBe(true)
  await scope.getByRole('button', { name: 'Align left' }).click()
  await expect(edited(scope), 'Align left, which moves a layer, is not an edit').toBeVisible()
})

/* ---------------------------------------------------------- layer menu */

const row = (scope: Locator, id: string): Locator => scope.locator(`[data-editor-layer="${id}"]`)
const hiddenIds = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer]:has(button[aria-pressed="true"])').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))

test('the layer menu acts on every layer picked, as its shortcuts do', async () => {
  const scope = await openItemEditor()
  await pickRows(scope, [`${P}-a`, `${P}-b`])
  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-a`, `${P}-b`])

  // Hide covers both, and Show brings both back.
  await contextMenu(row(scope, `${P}-a`))
  await menuItem('Hide').click()
  await expect.poll(() => hiddenIds(scope), 'Hide left one of the picked layers showing').toEqual([`${P}-a`, `${P}-b`])
  await contextMenu(row(scope, `${P}-a`))
  await menuItem('Show').click()
  await expect.poll(() => hiddenIds(scope)).toEqual([])

  // One name cannot be given to two layers.
  await contextMenu(row(scope, `${P}-b`))
  await expect(menuItem('Rename')).toBeDisabled()
  await h.page.keyboard.press('Escape')

  // Send to back moves both, keeping their order: [a, b, words].
  await contextMenu(row(scope, `${P}-b`))
  await menuItem('Send to back').click()
  await expect.poll(() => layerIds(scope), 'Send to back moved only the layer clicked').toEqual([`${P}-a`, `${P}-b`, `${P}-words`])

  // Duplicate copies both, on top, picked: the same as Ctrl+D.
  await contextMenu(row(scope, `${P}-a`))
  await menuItem('Duplicate').click()
  await expect.poll(() => layerIds(scope), 'Duplicate copied only the layer clicked').toHaveLength(5)
  expect(await scope.locator('[data-editor-layer] [class*="layerName"]').allTextContents()).toEqual([
    `${P} A`,
    `${P} B`,
    `${P} words`,
    `${P} A copy`,
    `${P} B copy`
  ])
  expect(await pickedRows(scope)).toHaveLength(2)
  await h.page.keyboard.press('ControlOrMeta+d')
  await expect.poll(() => layerIds(scope), 'Ctrl+D and Duplicate disagree about the copies').toHaveLength(7)
  expect(await scope.locator('[data-editor-layer] [class*="layerName"]').allTextContents()).toEqual([
    `${P} A`,
    `${P} B`,
    `${P} words`,
    `${P} A copy`,
    `${P} B copy`,
    `${P} A copy 2`,
    `${P} B copy 2`
  ])

  // Delete takes both of the picked copies and nothing else.
  await contextMenu(row(scope, (await layerIds(scope))[5]))
  await menuItem('Delete').click()
  await expect.poll(() => layerIds(scope), 'Delete took only the layer clicked').toHaveLength(5)
  expect(await scope.locator('[data-editor-layer] [class*="layerName"]').allTextContents()).toEqual([
    `${P} A`,
    `${P} B`,
    `${P} words`,
    `${P} A copy`,
    `${P} B copy`
  ])
})

test('a layer clicked in the menu that is not picked is the only one acted on', async () => {
  const scope = await openItemEditor()
  await pickRows(scope, [`${P}-a`, `${P}-b`])
  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-a`, `${P}-b`])

  await contextMenu(row(scope, `${P}-words`))
  await menuItem('Hide').click()
  await expect.poll(() => hiddenIds(scope)).toEqual([`${P}-words`])
  expect(await pickedRows(scope), 'the right-click did not pick the layer under it').toEqual([`${P}-words`])
})

test('a copy of a linked text box is not linked, so the other slides are not overwritten by it', async () => {
  const item = seedItem()
  for (const sl of item.slides) sl.layers = sl.layers.map((l) => (l.kind === 'text' ? ({ ...l, linkedKey: 'main' } as Layer) : l))
  await invoke(h.page, 'library:saveItem', item)
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())

  const scope = await openItemEditor()
  const linked = scope.getByRole('checkbox', { name: 'Linked text (shared across slides)' })
  await row(scope, `${P}-words`).locator('button[class*="layerMain"]').click()
  await expect(linked).toBeChecked()

  await contextMenu(row(scope, `${P}-words`))
  await menuItem('Duplicate').click()
  await expect.poll(() => layerIds(scope)).toHaveLength(4)
  await expect(linked, 'the copy of a linked box is linked too').not.toBeChecked()
  await row(scope, `${P}-words`).locator('button[class*="layerMain"]').click()
  await expect(linked, 'the original lost its link').toBeChecked()

  // Ctrl+D copies the same way.
  await h.page.keyboard.press('ControlOrMeta+d')
  await expect.poll(() => layerIds(scope)).toHaveLength(5)
  await expect(linked).not.toBeChecked()
})

/* ----------------------------------------------------------- Enter */

/** Focus on the button, reached the way a keyboard user reaches it. */
async function tabTo(button: Locator): Promise<void> {
  await button.focus()
  await h.page.keyboard.press('Shift+Tab')
  await h.page.keyboard.press('Tab')
  await expect(button).toBeFocused()
}

test('Enter on a button the keyboard has reached presses it, and after a click it still starts typing', async () => {
  const scope = await openItemEditor()
  await tool(scope, 'Text box').click()
  await expect(edited(scope)).toBeVisible()
  const editing = h.page.locator('[data-editing-text]')

  // The click left focus on the tool; Enter is the editor's, and opens the new box for typing.
  await h.page.keyboard.press('Enter')
  await expect(editing, 'Enter after a click no longer starts typing').toHaveCount(1)
  await h.page.keyboard.press('Escape')
  await expect(editing).toHaveCount(0)

  // Tabbed to the ⋯ button, Enter is the button's.
  await tabTo(moreButton(scope))
  await h.page.keyboard.press('Enter')
  await expect(menuItem('Discard changes'), 'Enter on ⋯ did not open its menu').toBeVisible()
  expect(await editing.count(), 'Enter on ⋯ started text editing instead').toBe(0)
  await h.page.keyboard.press('Escape')
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)
})

test('Shift+Enter on a button the keyboard has reached presses it and does not send the slide live', async () => {
  const scope = await openItemEditor()
  await tool(scope, 'Text box').click()
  await expect(edited(scope)).toBeVisible()

  await tabTo(moreButton(scope))
  await h.page.keyboard.press('Shift+Enter')
  await expect(menuItem('Discard changes'), 'Shift+Enter on ⋯ did not open its menu').toBeVisible()
  expect(await wall(), 'Shift+Enter on ⋯ sent the slide live').toBe('')
  await h.page.keyboard.press('Escape')
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)

  // Away from any button it is still the editor's: the slide goes live.
  await scope.locator('[class*="frameClip"]').click({ position: { x: 5, y: 5 } })
  await h.page.keyboard.press('Shift+Enter')
  await expect.poll(wall, 'Shift+Enter from the canvas no longer goes live').toBe(`${ITEM}:0`)
})

/* -------------------------------------------------------------- export */

test('Export images stops when the save before it fails, and goes on when it works', async () => {
  const scope = await openItemEditor()
  const exportButton = scope.getByRole('button', { name: 'Export slide images' })

  await refuseSaves(h, true)
  try {
    await tool(scope, 'Text box').click()
    await expect(edited(scope)).toBeVisible()
    await exportButton.click()
    await expect(toast(/Could not save/)).toBeVisible()
    await h.page.waitForTimeout(500)
    const calls = (await asked(h)).map((c) => c.key)
    expect(calls, 'the save was not attempted').toContain('library:saveItem')
    expect(calls, 'the old copy was exported after the save failed').not.toContain('doc:exportSlideImages')
    await expect(scope.getByText('Unsaved changes', { exact: true }), 'a save that failed cleared the unsaved mark').toBeVisible()
    await expect(exportButton, 'the export button is stuck busy').toBeEnabled()
  } finally {
    await refuseSaves(h, false)
  }

  // The same click once the library takes the save: saved, then exported.
  await exportButton.click()
  await expect(toast(/^Exported \d+ slide images? to /)).toBeVisible()
  await expect(unsaved(scope)).toHaveCount(0)
  expect((await savedItem()).slides[0].layers).toHaveLength(4)
})

/* ------------------------------------------------------ typing in a box */

test('picking another layer ends typing in a box, on the canvas and in the list', async () => {
  const scope = await openItemEditor()
  const editing = h.page.locator('[data-editing-text]')
  const handles = scope.locator('[data-editor-handle]')
  const words = await onScreen(400, 300)

  await h.page.mouse.dblclick(words.x, words.y)
  await expect(editing, 'a double-click did not open the box for typing').toHaveCount(1)
  expect(await pickedRows(scope)).toEqual([`${P}-words`])
  expect(await handles.count(), 'a box being typed in has no handles').toBe(0)

  // Another layer on the canvas: typing ends, and the new layer can be resized.
  const b = await onScreen(...INSIDE_B)
  await h.page.mouse.click(b.x, b.y)
  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-b`])
  await expect(editing, 'typing went on in the box after another layer was picked').toHaveCount(0)
  await expect(handles, 'the layer picked while typing has no resize handles').toHaveCount(8)

  // The same from the list.
  await h.page.mouse.dblclick(words.x, words.y)
  await expect(editing).toHaveCount(1)
  await row(scope, `${P}-a`).locator('button[class*="layerMain"]').click()
  await expect.poll(() => pickedRows(scope)).toEqual([`${P}-a`])
  await expect(editing, 'typing went on in the box after a layer was picked in the list').toHaveCount(0)
  await expect(handles).toHaveCount(8)
})

/* ----------------------------------------------------------- title bar */

test.describe('the title bar’s menus', () => {
  test.skip(process.platform === 'darwin', 'A Mac keeps its menus at the top of the screen.')

  const bar = (): Locator => h.page.getByRole('menubar', { name: 'Application menu' })
  const menuButton = (name: string): Locator => bar().getByRole('menuitem', { name, exact: true })
  const dropdown = (name: string): Locator => h.page.getByRole('menu', { name, exact: true })

  test('an open menu reads its arrows and Escape, and the editor behind it keeps its layer and its place', async () => {
    const scope = await openItemEditor()
    await pickRows(scope, [`${P}-a`])
    await expect.poll(() => pickedRows(scope)).toEqual([`${P}-a`])

    await menuButton('File').click()
    await expect(dropdown('File')).toBeVisible()
    await h.page.keyboard.press('ArrowDown')
    await expect(dropdown('File').locator('[class*="menuItemActive"]'), 'the arrow did not move down the menu').toHaveCount(1)
    await h.page.waitForTimeout(300)
    expect(await edited(scope).count(), 'the arrow that was for the menu nudged the layer').toBe(0)

    // Escape closes the menu and goes no further: the editor is still open, on the same layer.
    await h.page.keyboard.press('Escape')
    await expect(dropdown('File')).toBeHidden()
    await h.page.waitForTimeout(300)
    await expect(editor(), 'Escape for the menu closed the editor').toBeVisible()
    expect(await pickedRows(scope)).toEqual([`${P}-a`])

    // With the menu shut the same arrow is the editor's again.
    await h.page.keyboard.press('ArrowDown')
    await expect(edited(scope)).toBeVisible()
  })

  test('Alt and H opens Help and leaves the Hand tool as it was', async () => {
    const scope = await openItemEditor()
    const hand = scope.getByRole('button', { name: 'Hand', exact: true })
    await expect(hand).toHaveAttribute('aria-pressed', 'false')

    // Once a menu has been opened and shut the bar listens again, behind the editor.
    await menuButton('File').click()
    await expect(dropdown('File')).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect(dropdown('File')).toBeHidden()

    await h.page.keyboard.press('Alt+h')
    await expect(dropdown('Help'), 'Alt+H did not open the Help menu').toBeVisible()
    await expect(hand, 'Alt+H switched the Hand tool').toHaveAttribute('aria-pressed', 'false')

    await h.page.keyboard.press('Escape')
    await expect(dropdown('Help')).toBeHidden()
    // With no menu open, H alone is still the Hand tool.
    await h.page.keyboard.press('h')
    await expect(hand).toHaveAttribute('aria-pressed', 'true')
  })
})

/* -------------------------------------------------------------- themes */

test.describe('the theme editor keeps only what a theme can store', () => {
  const SAMPLE = `theme:${THEME}:text`
  const main = (scope: Locator, id: string): Locator => row(scope, id).locator('button[class*="layerMain"]')

  async function openThemeDoc(): Promise<Locator> {
    await invoke(h.page, 'library:saveTheme', seedTheme())
    await h.page.evaluate(async (id) => {
      const s = (window as unknown as Win).__STORE__.getState()
      await s.refreshLibrary()
      s.openThemeEditor(id)
    }, THEME)
    await expect(editor()).toBeVisible()
    await expect(row(editor(), SAMPLE)).toBeVisible()
    return editor()
  }
  const savedTheme = async (): Promise<Theme> => {
    const t = (await snapshot()).themes.find((x) => x.id === THEME)
    if (!t) throw new Error('the spec theme is not in the library')
    return t
  }

  test('the main text box is a layer like the rest: hidden, locked, renamed, deleted and undone; and a theme has no transition', async () => {
    const scope = await openThemeDoc()
    // The theme's own layers under its words, as the screens draw them.
    expect(await layerIds(scope)).toEqual([`${P}-t-box`, `${P}-t-text`, SAMPLE])

    // An item has a slide transition to set; a theme has nothing to keep one in.
    await scope.getByRole('button', { name: 'Animations', exact: true }).click()
    await expect(scope.getByText('Layer animations', { exact: true })).toBeVisible()
    await expect(scope.getByText('Slide transition', { exact: true }), 'a theme offered a transition it cannot save').toHaveCount(0)
    await scope.getByRole('button', { name: 'Animations', exact: true }).click()
    await expect(scope.getByText('Layer animations', { exact: true })).toBeHidden()

    // Every entry of the main text box's menu can be used.
    const sample = row(scope, SAMPLE)
    await contextMenu(sample)
    for (const name of ['Rename', 'Hide', 'Lock', 'Delete']) await expect(menuItem(name), `${name} is off`).toBeEnabled()
    await menuItem('Hide').click()
    await expect(sample.getByRole('button', { name: 'Show Text', exact: true })).toBeVisible()
    await sample.getByRole('button', { name: 'Show Text', exact: true }).click()
    await sample.getByRole('button', { name: 'Lock Text', exact: true }).click()
    await sample.getByRole('button', { name: 'Unlock Text', exact: true }).click()

    // Deleted, and back with Undo.
    await main(scope, SAMPLE).click()
    await h.page.keyboard.press('Delete')
    await expect(sample).toHaveCount(0)
    await h.page.keyboard.press('ControlOrMeta+z')
    await expect(sample).toHaveCount(1)

    // The same key takes an ordinary layer, so the check above is not blind.
    await main(scope, `${P}-t-box`).click()
    await h.page.keyboard.press('Delete')
    await expect(row(scope, `${P}-t-box`)).toHaveCount(0)
    await expect(edited(scope)).toBeVisible()
  })

  test('linking the words across slides is not offered in a theme, which has one slide and cannot keep it', async () => {
    const scope = await openThemeDoc()
    await main(scope, SAMPLE).click()
    // The Text inspector is up for the words, without the box it cannot keep.
    await expect(scope.getByRole('combobox', { name: 'Font family' })).toBeVisible()
    await expect(scope.getByLabel('Linked text (shared across slides)'), 'a theme offered a link it cannot save').toHaveCount(0)
    await expect(unsaved(scope)).toHaveCount(0)

    // An item's text layer has it, and the click takes, so the check above is not blind.
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().closeOverlayEditor())
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().closeOverlays())
    const item = await openItemEditor()
    await main(item, `${P}-words`).click()
    const itemLinked = item.getByLabel('Linked text (shared across slides)')
    await itemLinked.click({ force: true })
    await expect(itemLinked).toBeChecked()
    await expect(edited(item)).toBeVisible()
  })

  test('the words sent to the back are still the words when it is saved', async () => {
    const scope = await openThemeDoc()

    // The words start in front of the theme's own layers; sent behind them, they are still the theme's words.
    await contextMenu(row(scope, SAMPLE))
    await menuItem('Send to back').click()
    await expect.poll(() => layerIds(scope)).toEqual([SAMPLE, `${P}-t-box`, `${P}-t-text`])
    await saveNow(h.page)
    await expect(unsaved(scope)).toHaveCount(0)

    const saved = await savedTheme()
    // And the order is kept: the words under the theme's layers.
    expect(saved.stack).toEqual(['text:main', `layer:${P}-t-box`, `layer:${P}-t-text`])
    expect(saved.sampleText, 'another text box was taken for the sample words').toBe(`${P} sample`)
    expect(saved.layers.map((l) => l.name), 'the sample, or another layer, was written into the layers').toEqual([`${P} Theme box`, `${P} Lower third`])
    expect((saved.layers[1] as { text: string }).text).toBe('Lower')
    expect(saved.textStyle.fontSize).toBe(90)
  })
})
