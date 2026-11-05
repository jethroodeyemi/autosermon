/**
 * The slide editor's canvas, its view controls and its keyboard, driven with a
 * real mouse and real key presses.
 *
 * The audit of the editor outside its inspectors listed the stage (picking,
 * dragging, the eight resize handles, the box that sweeps up layers, the menus
 * on the canvas), the footer (zoom, rulers, the hand), the panel tabs and the
 * keyboard as controls with no test, or one that only looked. Each test here
 * presses the control and reads what it did: the box the Layer tab shows, which
 * rows are picked, what the saved item holds, what the store says. The controls
 * that sit in the rails and menus are in 113-editor-shell-controls.spec.ts.
 *
 * Everything this spec writes carries the prefix 114c.
 */
import { expect, test, type Locator } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, Message, MessageTheme, Prop, ServiceItem, Slide, Theme } from '../../src/shared/types'

let h: Harness

const P = '114c'
const ITEM = `${P}-item`
const PROP = `${P}-prop`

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

const WORDS = `${P}-words`
const A = `${P}-a`
const B = `${P}-b`

interface Variant {
  /** The first box is hidden. */
  hideA?: boolean
  /** The second box is locked. */
  lockB?: boolean
  /** The only layer of the second slide is locked. */
  lockSecond?: boolean
}

/**
 * Two slides. The first: a text box at (160,200) 800x200, a box A at (100,500)
 * 300x200 and a box B at (700,560) 400x120, so A and B together span x 100..1100
 * and y 500..700. The second: one text box.
 */
const seedItem = (v: Variant = {}): ServiceItem => {
  const now = Date.now()
  return {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Shell`,
    color: '#8b9cf5',
    tags: [],
    slides: [
      slideOf(`${P}-s0`, [
        textLayer(WORDS, `${P} words`, `${P} first`),
        boxLayer(A, `${P} A`, 100, 500, { visible: !v.hideA }),
        boxLayer(B, `${P} B`, 700, 560, { rect: { x: 700, y: 560, w: 400, h: 120 }, locked: !!v.lockB })
      ]),
      slideOf(`${P}-s1`, [{ ...textLayer(`${P}-words2`, `${P} second words`, `${P} second`), locked: !!v.lockSecond }])
    ],
    createdAt: now,
    updatedAt: now
  }
}

const seedProp = (): Prop => {
  const now = Date.now()
  return { id: PROP, name: `${P} Prop`, slide: slideOf(`${P}-prop-slide`, [textLayer(`${P}-prop-words`, `${P} prop words`, 'Prop')]), createdAt: now, updatedAt: now }
}

const THEME_A = `${P}-theme-a`
const THEME_B = `${P}-theme-b`
const seedTheme = (id: string, name: string): Theme => {
  const now = Date.now()
  return {
    id,
    name,
    system: false,
    active: true,
    background: { type: 'solid', value: '#202020' },
    textStyle: defaultTextStyle({ fontSize: 90 }),
    layers: [boxLayer(`${id}-box`, `${name} box`, 100, 100)],
    sampleText: `${name} sample`,
    createdAt: now,
    updatedAt: now
  }
}

const MTHEME_A = `${P}-mtheme-a`
const MTHEME_B = `${P}-mtheme-b`
const MESSAGE = `${P}-message`
const seedMessageTheme = (id: string, name: string): MessageTheme => {
  const now = Date.now()
  return { id, name, slide: slideOf(`${id}-slide`, [textLayer(`${id}-words`, `${name} words`, 'Message')]), textLayerId: null, createdAt: now, updatedAt: now }
}
const seedMessage = (): Message => {
  const now = Date.now()
  return { id: MESSAGE, name: `${P} Message`, text: 'Welcome', themeId: MTHEME_A, dismiss: 'manual', values: {}, createdAt: now, updatedAt: now }
}

/* ------------------------------------------------------------ driving */

interface StoreApi {
  openEditor: (itemId?: string, slideIndex?: number) => void
  openOverlayEditor: (kind: 'prop' | 'messageTheme', id: string) => void
  openThemeEditor: (id: string) => void
  closeOverlayEditor: () => void
  closeOverlays: () => void
  refreshLibrary: () => Promise<void>
  setActiveItem: (id: string) => void
  setScreen: (screen: string) => void
  clearLive: () => Promise<void>
  setOverlay: (patch: Record<string, unknown>) => void
}
type Win = { __STORE__: { getState: () => StoreApi } }

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const savedItem = async (): Promise<ServiceItem> => {
  const item = (await snapshot()).items.find((i) => i.id === ITEM)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}
const refresh = (): Promise<void> => h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())

/** The item written as this variant, the library reloaded: the next editor opened shows it. */
async function seedAs(variant: Variant): Promise<void> {
  await invoke(h.page, 'library:saveItem', seedItem(variant))
  await refresh()
}

/** The item, the prop, two themes and two message themes back as seeded, no editor open, and nothing else of this spec's left. */
async function reset(): Promise<void> {
  await h.page.evaluate(() => {
    const s = (window as unknown as Win).__STORE__.getState()
    s.closeOverlayEditor()
    s.closeOverlays()
    s.setOverlay({ searchOpen: false, shortcutsOpen: false })
  })
  await invoke(h.page, 'program:blackout', false)
  const before = await snapshot()
  const mine = (name: string): boolean => name.startsWith(`${P} `)
  for (const m of before.messages.filter((x) => mine(x.name))) await invoke(h.page, 'messages:delete', m.id)
  for (const t of before.messageThemes.filter((x) => mine(x.name))) await invoke(h.page, 'messages:deleteTheme', t.id)
  for (const t of before.themes.filter((x) => !x.system && mine(x.name))) await invoke(h.page, 'library:deleteTheme', t.id)
  for (const p of (await invoke<Prop[]>(h.page, 'props:list')).filter((x) => mine(x.name))) await invoke(h.page, 'props:delete', p.id)
  for (const i of before.items.filter((x) => mine(x.name) && x.id !== ITEM)) await invoke(h.page, 'library:deleteItem', i.id)
  await invoke(h.page, 'library:saveItem', seedItem())
  await invoke(h.page, 'props:save', seedProp())
  await invoke(h.page, 'library:saveTheme', seedTheme(THEME_A, `${P} Theme A`))
  await invoke(h.page, 'library:saveTheme', seedTheme(THEME_B, `${P} Theme B`))
  await invoke(h.page, 'messages:saveTheme', seedMessageTheme(MTHEME_A, `${P} Message A`))
  await invoke(h.page, 'messages:saveTheme', seedMessageTheme(MTHEME_B, `${P} Message B`))
  await invoke(h.page, 'messages:save', seedMessage())
  await h.page.evaluate(async (id) => {
    const s = (window as unknown as Win).__STORE__.getState()
    await s.refreshLibrary()
    s.setActiveItem(id)
    s.setScreen('service')
    await s.clearLive()
    // The canvas size, zoom, rulers and notes height the last test chose are remembered by the editor.
    window.localStorage.removeItem('autosermon.editor.prefs')
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }, ITEM)
  await expect.poll(async () => (await storeState<Prop[]>(h.page, 'props')).some((p) => p.id === PROP)).toBe(true)
  await expect.poll(async () => (await storeState<Theme[]>(h.page, 'themes')).some((t) => t.id === THEME_B)).toBe(true)
  await expect.poll(async () => (await storeState<MessageTheme[]>(h.page, 'messageThemes')).some((t) => t.id === MTHEME_B)).toBe(true)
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

async function openThemeEditor(id = THEME_A): Promise<Locator> {
  await h.page.evaluate((i) => (window as unknown as Win).__STORE__.getState().openThemeEditor(i), id)
  await expect(editor()).toBeVisible()
  await expect(editor().locator(`[data-editor-entry="${id}"]`)).toBeVisible()
  return editor()
}

const tool = (scope: Locator, title: string): Locator => scope.locator(`[class*="toolGroup"] button[aria-label="${title}"]`)
const layerRows = (scope: Locator): Locator => scope.locator('[data-editor-layer]')
const layerIds = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))
const unsaved = (scope: Locator): Locator => scope.getByText('Unsaved changes', { exact: true })
/** The newest toast with this text: the one a test just caused, not one left by the test before. */
const toast = (text: string | RegExp): Locator => h.page.locator('.pretty').filter({ hasText: text }).last()
/** How many times these words were toasted: the same words said again count up on one toast (data-count). */
const toastCount = (text: string | RegExp): Promise<number> =>
  h.page
    .locator('[data-toast-stack] [role="status"]')
    .filter({ hasText: text })
    .evaluateAll((els) => els.reduce((n, el) => n + Number(el.getAttribute('data-count') ?? 1), 0))
const menuItem = (label: string | RegExp): Locator => h.page.getByRole('menuitem', { name: label }).first()
const anyMenu = (): Locator => h.page.locator('[role="menu"]').first()

async function contextMenu(target: Locator | { x: number; y: number }): Promise<void> {
  if ('click' in target) await target.click({ button: 'right' })
  else await h.page.mouse.click(target.x, target.y, { button: 'right' })
  await expect(anyMenu()).toBeVisible()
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

const saveButton = (scope: Locator): Locator => scope.getByRole('button', { name: 'Save', exact: true })
const slideRows = (scope: Locator): Locator => scope.locator('[data-editor-slide]')
const slideIds = (scope: Locator): Promise<string[]> =>
  slideRows(scope).evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-slide') ?? ''))
const row = (scope: Locator, id: string): Locator => scope.locator(`[data-editor-layer="${id}"]`)
const pickedRows = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer][data-selected]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))
const pick = (scope: Locator, id: string, modifiers: Array<'Shift' | 'ControlOrMeta'> = []): Promise<void> =>
  row(scope, id).locator('button[class*="layerMain"]').click({ modifiers })
const rightPane = (scope: Locator): Locator => scope.locator('[class*="rightPane"]')
const panelTab = (scope: Locator, label: string): Locator => rightPane(scope).getByRole('button', { name: label, exact: true })

/** Where a point of the 1920 by 1080 slide is on the screen (the default canvas size draws it at the frame's size). */
async function onScreen(x: number, y: number): Promise<{ x: number; y: number }> {
  // The canvas fits itself to the pane as the editor opens: measured once it has stopped moving.
  let box: { x: number; y: number; width: number; height: number } | null = null
  let last = ''
  for (let n = 0; n < 40; n++) {
    box = await h.page.locator('[class*="frameClip"]').first().boundingBox()
    const now = box ? [box.x, box.y, box.width].join(',') : ''
    if (box && now === last) break
    last = now
    await h.page.waitForTimeout(50)
  }
  if (!box) throw new Error('the canvas is not on screen')
  const k = box.width / 1920
  return { x: box.x + x * k, y: box.y + y * k }
}

/** Screen pixels to one unit of the slide. */
async function pixelsPerUnit(): Promise<number> {
  const box = await h.page.locator('[class*="frameClip"]').first().boundingBox()
  if (!box) throw new Error('the canvas is not on screen')
  return box.width / 1920
}

/** A press on one point of the slide, a drag to another, and the release unless the test wants to look first. */
async function dragDoc(from: { x: number; y: number }, to: { x: number; y: number }, hold = false): Promise<void> {
  const a = await onScreen(from.x, from.y)
  const b = await onScreen(to.x, to.y)
  await h.page.mouse.move(a.x, a.y)
  await h.page.mouse.down()
  await h.page.mouse.move(b.x, b.y, { steps: 8 })
  if (!hold) await h.page.mouse.up()
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** The picked layer's box as its Layer tab shows it. */
async function boxOf(scope: Locator): Promise<Box> {
  await panelTab(scope, 'Layer').click()
  const pane = rightPane(scope)
  const num = async (label: string): Promise<number> => Number(await pane.getByLabel(label, { exact: true }).inputValue())
  return { x: await num('X'), y: await num('Y'), w: await num('Width'), h: await num('Height') }
}

/** The spot on the stage with no layer on it. */
const EMPTY = { x: 1700, y: 900 }
/** A click on the middle of a layer of the first slide, on the stage. */
const CENTRE: Record<string, { x: number; y: number }> = {
  [WORDS]: { x: 560, y: 300 },
  [A]: { x: 250, y: 600 },
  [B]: { x: 900, y: 620 }
}
async function clickLayer(id: string, modifiers: Array<'Shift' | 'ControlOrMeta'> = []): Promise<void> {
  const at = await onScreen(CENTRE[id].x, CENTRE[id].y)
  await h.page.mouse.move(at.x, at.y)
  for (const m of modifiers) await h.page.keyboard.down(m)
  await h.page.mouse.down()
  await h.page.mouse.up()
  for (const m of modifiers) await h.page.keyboard.up(m)
}

async function setPrefs(patch: Record<string, unknown>): Promise<void> {
  await h.page.evaluate((p) => {
    const key = 'autosermon.editor.prefs'
    const now = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<string, unknown>
    window.localStorage.setItem(key, JSON.stringify({ ...now, ...p }))
  }, patch)
}

/* -------------------------------------------------------------- setup */

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

test.beforeEach(reset)

/* -------------------------------------------------------------- tests */

/* ------------------------------------------------------------ Picking */

test.describe('Picking on the stage', () => {
  test('a click on a layer picks it and opens its panel; a click on the empty stage lets it go', async () => {
    const scope = await openItemEditor()
    expect(await pickedRows(scope), 'something is picked on opening').toEqual([])

    await clickLayer(A)
    expect(await pickedRows(scope)).toEqual([A])
    await expect(panelTab(scope, 'Layer'), 'a box opens the Layer tab').toHaveAttribute('aria-pressed', 'true')
    await expect(scope.locator('[data-editor-handle]'), 'the picked layer has its eight handles').toHaveCount(8)

    await clickLayer(WORDS)
    expect(await pickedRows(scope), 'the click took the new layer, not both').toEqual([WORDS])
    await expect(panelTab(scope, 'Text'), 'a text box opens the Text tab').toHaveAttribute('aria-pressed', 'true')

    const empty = await onScreen(EMPTY.x, EMPTY.y)
    await h.page.mouse.click(empty.x, empty.y)
    expect(await pickedRows(scope), 'the empty stage kept the pick').toEqual([])
    await expect(scope.locator('[data-editor-handle]')).toHaveCount(0)
    expect(await unsaved(scope).count(), 'picking is not an edit').toBe(0)
  })

  test('a Ctrl click adds a layer to the pick, and on a layer already picked takes it out', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    await clickLayer(B, ['ControlOrMeta'])
    expect((await pickedRows(scope)).sort()).toEqual([A, B])
    await expect(scope.locator('[data-editor-picked]'), 'each picked layer has its own outline').toHaveCount(2)
    await expect(scope.locator('[data-editor-handle]'), 'a group has no handles').toHaveCount(0)

    await clickLayer(A, ['ControlOrMeta'])
    expect(await pickedRows(scope)).toEqual([B])
    expect(await unsaved(scope).count()).toBe(0)
  })
})

/* ------------------------------------------------------------ Moving */

test.describe('Moving a layer', () => {
  test('a drag moves the layer and snaps its corner to the grid, as one undo step', async () => {
    const scope = await openItemEditor()
    // The grid alone: on a small canvas (the Mac runner's window) six pixels reach the words' left edge, 20 units from 140.
    await panelTab(scope, 'Canvas').click()
    await rightPane(scope).getByLabel('Snap to slide and objects').click({ force: true })
    await clickLayer(A)
    expect(await boxOf(scope)).toEqual({ x: 100, y: 500, w: 300, h: 200 })

    await dragDoc(CENTRE[A], { x: CENTRE[A].x + 37, y: CENTRE[A].y + 23 })
    expect(await boxOf(scope), '137,523 should snap to the 10 unit grid').toEqual({ x: 140, y: 520, w: 300, h: 200 })
    await expect(unsaved(scope)).toBeVisible()
    expect(await pickedRows(scope)).toEqual([A])

    await h.page.keyboard.press('ControlOrMeta+z')
    expect(await boxOf(scope), 'one undo should put it back').toEqual({ x: 100, y: 500, w: 300, h: 200 })
    await expect(unsaved(scope)).toHaveCount(0)
  })

  test('with Snap to grid off the layer lands where it was dropped', async () => {
    const scope = await openItemEditor()
    await expect(scope.locator('[data-editor-grid]'), 'the grid is drawn while snapping').toHaveCount(1)
    await panelTab(scope, 'Canvas').click()
    await rightPane(scope).getByLabel('Snap to grid').click({ force: true })
    await expect(scope.locator('[data-editor-grid]'), 'the grid stays drawn with snapping off').toHaveCount(0)
    // A's middle would otherwise line up with B's, 3 units away.
    await rightPane(scope).getByLabel('Snap to slide and objects').click({ force: true })

    await clickLayer(A)
    const k = await pixelsPerUnit()
    // Whole screen pixels, so the distance in slide units is known to within one.
    const dx = Math.round(37 * k)
    const dy = Math.round(23 * k)
    const from = await onScreen(CENTRE[A].x, CENTRE[A].y)
    await h.page.mouse.move(from.x, from.y)
    await h.page.mouse.down()
    await h.page.mouse.move(from.x + dx, from.y + dy, { steps: 6 })
    await h.page.mouse.up()
    const box = await boxOf(scope)
    expect(Math.abs(box.x - (100 + dx / k)), `x ${box.x}`).toBeLessThanOrEqual(1.5)
    expect(Math.abs(box.y - (500 + dy / k)), `y ${box.y}`).toBeLessThanOrEqual(1.5)
    expect(box.x % 10 === 0 && box.y % 10 === 0, `${box.x},${box.y} sits on the grid by chance`).toBe(false)
  })

  test('a layer close to the middle shows the centre guides and settles on the middle', async () => {
    const scope = await openItemEditor()
    await panelTab(scope, 'Canvas').click()
    await rightPane(scope).getByLabel('Snap to grid').click({ force: true })
    await clickLayer(A)
    await expect(scope.locator('[data-editor-guide]')).toHaveCount(0)

    // Box A is 300 by 200: its centre is on the vertical axis at x 810, on the horizontal at y 440.
    // Only the slide's own centre lines are looked for: on a small canvas A's middle also reaches B's, 20 units off.
    const middleV = scope.locator('[data-editor-guide="v"][data-at="960"]')
    const middleH = scope.locator('[data-editor-guide="h"][data-at="540"]')
    await dragDoc(CENTRE[A], { x: CENTRE[A].x + 715, y: CENTRE[A].y }, true)
    await expect(middleV, 'no vertical guide near the middle').toBeVisible()
    await expect(middleH, 'a horizontal guide on the middle with the box far from it').toHaveCount(0)
    const to = await onScreen(CENTRE[A].x + 715, CENTRE[A].y - 57)
    await h.page.mouse.move(to.x, to.y, { steps: 6 })
    await expect(middleH, 'no horizontal guide near the middle').toBeVisible()
    await expect(middleV).toBeVisible()
    await h.page.mouse.up()
    await expect(scope.locator('[data-editor-guide]'), 'the guides stayed after the drop').toHaveCount(0)

    const box = await boxOf(scope)
    expect({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, 'the box did not settle on the middle of the slide').toEqual({ x: 960, y: 540 })
  })

  /*
   * Moving a layer gave no help lining it up with anything but the middle
   * (user, Nov 2026): its edges and centre now meet the slide's and the other
   * layers', with a guide drawn where they meet.
   */
  test('a layer lines up with another layer and shows the guide where they meet', async () => {
    const scope = await openItemEditor()
    await panelTab(scope, 'Canvas').click()
    await rightPane(scope).getByLabel('Snap to grid').click({ force: true })
    await clickLayer(A)
    // A's left edge to 4 units right of B's (700); its middle stays 20 above B's.
    await dragDoc(CENTRE[A], { x: CENTRE[A].x + 604, y: CENTRE[A].y }, true)
    await expect(scope.locator('[data-editor-guide="v"][data-at="700"]'), 'no guide on the edge A met').toBeVisible()
    await h.page.mouse.up()
    await expect(scope.locator('[data-editor-guide]')).toHaveCount(0)
    expect((await boxOf(scope)).x, 'A did not land on B\'s left edge').toBe(700)
  })

  test('a layer meets the edge of the slide', async () => {
    const scope = await openItemEditor()
    await panelTab(scope, 'Canvas').click()
    await rightPane(scope).getByLabel('Snap to grid').click({ force: true })
    await clickLayer(A)
    // A's left edge to 4 units inside the slide's.
    await dragDoc(CENTRE[A], { x: CENTRE[A].x - 96, y: CENTRE[A].y })
    expect((await boxOf(scope)).x).toBe(0)
  })

  test('a layer dragged off the slide keeps part of itself on it', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    // 800 up would put A's bottom 100 above the slide.
    await dragDoc(CENTRE[A], { x: CENTRE[A].x, y: CENTRE[A].y - 800 })
    expect((await boxOf(scope)).y, 'A went off the top of the slide').toBe(40 - 200)
  })

  test('Alt held moves the layer freely: no grid and no guides', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    const k = await pixelsPerUnit()
    const dx = Math.round(37 * k)
    const dy = Math.round(23 * k)
    const from = await onScreen(CENTRE[A].x, CENTRE[A].y)
    await h.page.mouse.move(from.x, from.y)
    await h.page.keyboard.down('Alt')
    await h.page.mouse.down()
    await h.page.mouse.move(from.x + dx, from.y + dy, { steps: 6 })
    await expect(scope.locator('[data-editor-guide]'), 'a guide while Alt is held').toHaveCount(0)
    await h.page.mouse.up()
    await h.page.keyboard.up('Alt')
    const box = await boxOf(scope)
    expect(Math.abs(box.x - (100 + dx / k)), `x ${box.x}`).toBeLessThanOrEqual(1.5)
    expect(Math.abs(box.y - (500 + dy / k)), `y ${box.y}`).toBeLessThanOrEqual(1.5)
  })

  test('a layer that is locked does not move, and the press does not pick it', async () => {
    await seedAs({ lockB: true })
    const scope = await openItemEditor()
    await dragDoc(CENTRE[B], { x: CENTRE[B].x + 100, y: CENTRE[B].y + 100 })
    expect(await pickedRows(scope), 'a locked layer was picked by the press').toEqual([])
    await expect(unsaved(scope), 'a locked layer was moved').toHaveCount(0)
    await pick(scope, B)
    expect(await boxOf(scope)).toEqual({ x: 700, y: 560, w: 400, h: 120 })
    await expect(scope.locator('[data-editor-handle]'), 'a locked layer offers handles').toHaveCount(0)
  })
})

/* ---------------------------------------------------------- Resizing */

test.describe('Resizing with the handles', () => {
  async function dragHandle(scope: Locator, handle: string, dx: number, dy: number): Promise<void> {
    const box = await scope.locator(`[data-editor-handle="${handle}"]`).boundingBox()
    if (!box) throw new Error(`no ${handle} handle`)
    const k = await pixelsPerUnit()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await h.page.mouse.move(x, y)
    await h.page.mouse.down()
    await h.page.mouse.move(x + dx * k, y + dy * k, { steps: 8 })
    await h.page.mouse.up()
  }

  test('each of the eight handles moves its own edges and keeps the opposite ones', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    const start = { x: 100, y: 500, w: 300, h: 200 }
    expect(await boxOf(scope)).toEqual(start)

    // A pull of 60 across and 40 down, on a box at 100,500 of 300 by 200: the grid takes the pointer to the nearest 10.
    const expected: Record<string, Box> = {
      nw: { x: 160, y: 540, w: 240, h: 160 },
      n: { x: 100, y: 540, w: 300, h: 160 },
      ne: { x: 100, y: 540, w: 360, h: 160 },
      e: { x: 100, y: 500, w: 360, h: 200 },
      se: { x: 100, y: 500, w: 360, h: 240 },
      s: { x: 100, y: 500, w: 300, h: 240 },
      sw: { x: 160, y: 500, w: 240, h: 240 },
      w: { x: 160, y: 500, w: 240, h: 200 }
    }
    for (const [handle, want] of Object.entries(expected)) {
      await dragHandle(scope, handle, 60, 40)
      expect(await boxOf(scope), `the ${handle} handle`).toEqual(want)
      await h.page.keyboard.press('ControlOrMeta+z')
      expect(await boxOf(scope), `undo after the ${handle} handle`).toEqual(start)
    }
  })

  test('a handle will not squeeze a layer below 24 or turn it inside out', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    // The south-east corner dragged to the top left of the box, well past its own north-west corner.
    await dragHandle(scope, 'se', -350, -350)
    expect(await boxOf(scope), 'the box got smaller than 24').toEqual({ x: 100, y: 500, w: 24, h: 24 })
    await h.page.keyboard.press('ControlOrMeta+z')

    // The north-west corner dragged beyond the south-east one.
    await dragHandle(scope, 'nw', 500, 400)
    const box = await boxOf(scope)
    expect(box.w, 'the width went below 24').toBe(24)
    expect(box.h, 'the height went below 24').toBe(24)
    expect(box.x + box.w, 'the east edge moved').toBe(400)
    expect(box.y + box.h, 'the south edge moved').toBe(700)
  })
})

/* ----------------------------------------------------------- Marquee */

test.describe('The box that sweeps up layers', () => {
  test('dragging over the empty stage draws a box and picks the layers it touches', async () => {
    const scope = await openItemEditor()
    await clickLayer(WORDS)
    await dragDoc({ x: 50, y: 450 }, { x: 1150, y: 750 }, true)
    await expect(scope.locator('[data-editor-marquee]'), 'no box while dragging').toBeVisible()
    await h.page.mouse.up()
    await expect(scope.locator('[data-editor-marquee]'), 'the box stayed after the release').toHaveCount(0)
    expect((await pickedRows(scope)).sort(), 'the box picks what it touches and drops the earlier pick').toEqual([A, B])
    await expect(scope.getByText('2 layers selected')).toBeVisible()
    expect(await unsaved(scope).count()).toBe(0)
  })

  /*
   * The words' box covers most of a slide, so a box that has to start on bare
   * slide had nowhere to start (user, Nov 2026: "I cannot drag over multiple
   * objects"). It starts beside the slide as well.
   */
  test('a box started beside the slide picks the layers it touches', async () => {
    const scope = await openItemEditor()
    await clickLayer(WORDS)
    await dragDoc({ x: -40, y: 450 }, { x: 1150, y: 750 }, true)
    await expect(scope.locator('[data-editor-marquee]'), 'no box while dragging from beside the slide').toBeVisible()
    await h.page.mouse.up()
    expect((await pickedRows(scope)).sort()).toEqual([A, B])
  })

  test('a box that touches nothing picks nothing', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    await dragDoc({ x: 1300, y: 600 }, { x: 1800, y: 1000 })
    expect(await pickedRows(scope)).toEqual([])
  })

  test('Shift keeps the layers already picked and adds the ones the box touches', async () => {
    const scope = await openItemEditor()
    await clickLayer(WORDS)
    await h.page.keyboard.down('Shift')
    await dragDoc({ x: 50, y: 450 }, { x: 450, y: 750 })
    await h.page.keyboard.up('Shift')
    expect((await pickedRows(scope)).sort()).toEqual([A, WORDS])
  })

  test('a hidden layer and a locked layer are left out of the box', async () => {
    await seedAs({ hideA: true, lockB: true })
    const scope = await openItemEditor()
    await dragDoc({ x: 20, y: 150 }, { x: 1250, y: 760 })
    expect(await pickedRows(scope), 'the box took a hidden or a locked layer').toEqual([WORDS])
  })
})

/* ------------------------------------------------------ Right click */

test.describe('Right click on the stage', () => {
  test('on a layer it picks the layer and offers the layer menu', async () => {
    const scope = await openItemEditor()
    const at = await onScreen(CENTRE[A].x, CENTRE[A].y)
    await contextMenu(at)
    expect(await pickedRows(scope)).toEqual([A])
    await expect(menuItem('Rename')).toBeEnabled()
    await expect(menuItem('Duplicate')).toBeVisible()
    await expect(menuItem('Add timer'), 'the canvas menu opened over a layer').toHaveCount(0)
    await h.page.keyboard.press('Escape')
    await expect(anyMenu()).toHaveCount(0)
    expect(await pickedRows(scope), 'Escape that closed the menu also let the pick go').toEqual([A])
  })

  test('on a layer of a group it keeps the group, and Rename is not offered for several', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    await clickLayer(B, ['ControlOrMeta'])
    await contextMenu(await onScreen(CENTRE[A].x, CENTRE[A].y))
    expect((await pickedRows(scope)).sort(), 'the right click broke up the group').toEqual([A, B])
    await expect(menuItem('Rename'), 'Rename for two layers').toBeDisabled()
    await h.page.keyboard.press('Escape')
  })
})

/* ------------------------------------------------------- Canvas menu */

test.describe('The canvas menu', () => {
  test('Add text box, Add timer and Add HTML layer each add a layer, pick it, and save as that kind', async () => {
    const scope = await openItemEditor()
    const kinds = [
      ['Add text box', 'text'],
      ['Add timer', 'timer'],
      ['Add HTML layer', 'html']
    ] as const
    let count = 3
    for (const [label, kind] of kinds) {
      const before = await layerIds(scope)
      await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
      await menuItem(label).click()
      count += 1
      await expect(layerRows(scope), `${label} added no layer`).toHaveCount(count)
      const added = (await layerIds(scope)).filter((id) => !before.includes(id))
      expect(added, label).toHaveLength(1)
      expect(await pickedRows(scope), `${label} did not pick the new layer`).toEqual(added)
      await expect(scope.locator(`[data-editor-layer="${added[0]}"] [class*="layerGlyph"]`)).toHaveText({ text: 'T', timer: '◷', html: '</>' }[kind])
    }
    await saveButton(scope).click()
    await expect.poll(async () => (await savedItem()).slides[0].layers.map((l) => l.kind)).toEqual(['text', 'shape', 'shape', 'text', 'timer', 'html'])
  })

  test('Select all layers picks every layer that can move and opens the Layer tab; Deselect lets them go', async () => {
    await seedAs({ lockB: true })
    const scope = await openItemEditor()
    await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
    await expect(menuItem('Deselect'), 'Deselect is offered with nothing picked').toBeDisabled()
    await menuItem('Select all layers').click()
    expect((await pickedRows(scope)).sort(), 'a locked layer was swept up').toEqual([A, WORDS])
    await expect(panelTab(scope, 'Layer')).toHaveAttribute('aria-pressed', 'true')

    await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
    await expect(menuItem('Deselect')).toBeEnabled()
    await menuItem('Deselect').click()
    expect(await pickedRows(scope)).toEqual([])
  })

  test('Select all layers is not offered on a slide whose layers are all locked', async () => {
    await seedAs({ lockSecond: true })
    const scope = await openItemEditor(1)
    await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
    await expect(menuItem('Select all layers')).toBeDisabled()
    await h.page.keyboard.press('Escape')
    expect(await scope.locator('[data-editor-layer]').count()).toBe(1)
  })

  test('Paste slide waits for a copied slide, then adds a copy after this one', async () => {
    const scope = await openItemEditor()
    await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
    await expect(menuItem('Paste slide'), 'Paste is offered with nothing copied').toBeDisabled()
    await h.page.keyboard.press('Escape')

    const before = await toastCount('Slide copied')
    await h.page.keyboard.press('ControlOrMeta+c')
    await expect.poll(() => toastCount('Slide copied')).toBe(before + 1)

    await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
    await expect(menuItem('Paste slide')).toBeEnabled()
    await menuItem('Paste slide').click()
    await expect(slideRows(scope)).toHaveCount(3)
    await expect(slideRows(scope).nth(1), 'the copy is not the one being edited').toHaveAttribute('data-selected', 'true')
    await expect(layerRows(scope), 'the copy lost its layers').toHaveCount(3)
    const ids = await slideIds(scope)
    expect(new Set(ids).size, 'the copy has its original id').toBe(3)
    await expect(unsaved(scope)).toBeVisible()
  })

  test('Paste slide stays off in a prop, which is one slide', async () => {
    const scope = await openPropEditor()
    await h.page.keyboard.press('ControlOrMeta+c')
    await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
    await expect(menuItem('Paste slide')).toBeDisabled()
    await h.page.keyboard.press('Escape')
    await h.page.keyboard.press('ControlOrMeta+v')
    await expect(layerRows(scope), 'Ctrl+V pasted into a prop').toHaveCount(1)
    await expect(unsaved(scope)).toHaveCount(0)
  })

  test('Slide properties opens the Slide tab', async () => {
    const scope = await openItemEditor()
    await expect(panelTab(scope, 'Slide')).toHaveAttribute('aria-pressed', 'false')
    await contextMenu(await onScreen(EMPTY.x, EMPTY.y))
    await menuItem('Slide properties').click()
    await expect(panelTab(scope, 'Slide')).toHaveAttribute('aria-pressed', 'true')
  })
})

/* -------------------------------------------------------------- Footer */

const zoomButton = (scope: Locator, label: string): Locator => scope.getByRole('button', { name: label, exact: true })
const handButton = (scope: Locator): Locator => scope.getByRole('button', { name: 'Hand', exact: true })

test.describe('The footer', () => {
  test('Zoom sets the frame to a fixed size, and the pill reads the percentage', async () => {
    const scope = await openItemEditor()
    await expect(zoomButton(scope, 'Fit')).toHaveAttribute('aria-pressed', 'true')
    await expect(scope.getByText(/^Fit · \d+%$/)).toBeVisible()

    await zoomButton(scope, '100%').click()
    await expect(zoomButton(scope, '100%')).toHaveAttribute('aria-pressed', 'true')
    await expect(zoomButton(scope, 'Fit'), 'a manual zoom left Fit pressed too').toHaveAttribute('aria-pressed', 'false')
    await expect(scope.getByText('Manual · 100%')).toBeVisible()

    await zoomButton(scope, '50%').click()
    await expect(scope.getByText('Manual · 50%')).toBeVisible()

    await zoomButton(scope, '200%').click()
    await expect(scope.getByText('Manual · 200%')).toBeVisible()
  })

  test('Rulers draws the two ruler strips, and takes them away again', async () => {
    const scope = await openItemEditor()
    const rulersBtn = scope.getByRole('button', { name: 'Rulers', exact: true })
    await expect(rulersBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(scope.locator('[data-editor-ruler]')).toHaveCount(0)

    await rulersBtn.click()
    await expect(rulersBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(scope.locator('[data-editor-ruler]')).toHaveCount(2)

    await rulersBtn.click()
    await expect(rulersBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(scope.locator('[data-editor-ruler]')).toHaveCount(0)
  })

  test('Hand turns the stage into a pan tool, which drags the view when zoomed in', async () => {
    const scope = await openItemEditor()
    const hand = handButton(scope)
    await expect(hand).toHaveAttribute('aria-pressed', 'false')
    await zoomButton(scope, '200%').click()
    await hand.click()
    await expect(hand).toHaveAttribute('aria-pressed', 'true')

    const stage = scope.locator('[class*="stageScroll"]')
    const before = await stage.evaluate((el) => el.scrollLeft)
    const box = await stage.boundingBox()
    if (!box) throw new Error('the stage is not on screen')
    await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await h.page.mouse.down()
    await h.page.mouse.move(box.x + box.width / 2 - 150, box.y + box.height / 2, { steps: 6 })
    await h.page.mouse.up()
    const after = await stage.evaluate((el) => el.scrollLeft)
    expect(after, 'Hand did not pan the stage').not.toBe(before)
    expect(await pickedRows(scope), 'the pan picked a layer').toEqual([])
  })
})

/* ------------------------------------------------------------- Keyboard */

test.describe('The keyboard', () => {
  test('Ctrl/Cmd+A picks every layer that can move, and Delete or Backspace removes what is picked', async () => {
    const scope = await openItemEditor()
    await h.page.keyboard.press('ControlOrMeta+a')
    expect((await pickedRows(scope)).sort()).toEqual([A, B, WORDS])
    await expect(panelTab(scope, 'Layer')).toHaveAttribute('aria-pressed', 'true')

    await clickLayer(B)
    await h.page.keyboard.press('Delete')
    await expect.poll(() => layerIds(scope), 'Delete did not remove the layer').not.toContain(B)
    await expect(layerRows(scope)).toHaveCount(2)

    await clickLayer(A)
    await h.page.keyboard.press('Backspace')
    await expect.poll(() => layerIds(scope), 'Backspace did not remove the layer').not.toContain(A)
    await expect(layerRows(scope)).toHaveCount(1)
  })

  test('Ctrl/Cmd+D with no selection duplicates the slide, and Ctrl/Cmd+C with a selection copies the layers', async () => {
    const scope = await openItemEditor()
    await expect(slideRows(scope)).toHaveCount(2)
    const empty = await onScreen(EMPTY.x, EMPTY.y)
    await h.page.mouse.click(empty.x, empty.y)
    expect(await pickedRows(scope), 'nothing should be picked before Ctrl+D').toEqual([])

    await h.page.keyboard.press('ControlOrMeta+d')
    await expect(slideRows(scope)).toHaveCount(3)
    await expect(slideRows(scope).nth(1), 'the copy is not the slide now selected').toHaveAttribute('data-selected', 'true')
    await expect(layerRows(scope), 'the copy did not keep the slide’s layers').toHaveCount(3)

    await clickLayer(A)
    await h.page.keyboard.press('ControlOrMeta+c')
    await expect(toast('Layer copied')).toBeVisible()
  })

  test('the arrows nudge an unlocked layer by the grid step, ten times further with Shift', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    expect(await boxOf(scope)).toMatchObject({ x: 100, y: 500 })

    await h.page.keyboard.press('ArrowRight')
    expect((await boxOf(scope)).x, 'a plain arrow should move the grid step').toBe(110)

    await h.page.keyboard.press('Shift+ArrowRight')
    expect((await boxOf(scope)).x, 'Shift should move ten grid steps').toBe(210)
  })

  test('with no selection on an item, the arrows walk the slides', async () => {
    const scope = await openItemEditor()
    await expect(slideRows(scope).nth(0)).toHaveAttribute('data-selected', 'true')
    await h.page.keyboard.press('ArrowDown')
    await expect(slideRows(scope).nth(1)).toHaveAttribute('data-selected', 'true')
    await h.page.keyboard.press('ArrowUp')
    await expect(slideRows(scope).nth(0)).toHaveAttribute('data-selected', 'true')
  })

  test('with no selection in a theme, the arrows walk the rail instead', async () => {
    const scope = await openThemeEditor(THEME_A)
    const ids = await scope.locator('[data-editor-entry]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-entry') ?? ''))
    const at = ids.indexOf(THEME_A)
    expect(at, 'the opened theme is not in its own rail').toBeGreaterThanOrEqual(0)
    const step = at < ids.length - 1 ? 1 : -1
    await h.page.keyboard.press(step > 0 ? 'ArrowDown' : 'ArrowUp')
    await expect(scope.locator(`[data-editor-entry="${ids[at + step]}"]`)).toHaveAttribute('aria-current', 'true')
  })

  test('H toggles the hand tool, the same as the footer button', async () => {
    const scope = await openItemEditor()
    const hand = handButton(scope)
    await expect(hand).toHaveAttribute('aria-pressed', 'false')
    await h.page.keyboard.press('h')
    await expect(hand).toHaveAttribute('aria-pressed', 'true')
    await h.page.keyboard.press('h')
    await expect(hand).toHaveAttribute('aria-pressed', 'false')
  })

  test('T adds a text box, the same as the canvas menu’s Add text box', async () => {
    const scope = await openItemEditor()
    const before = await layerIds(scope)
    await h.page.keyboard.press('t')
    await expect(layerRows(scope)).toHaveCount(before.length + 1)
    const added = (await layerIds(scope)).filter((id) => !before.includes(id))
    expect(added, 'T did not add exactly one layer').toHaveLength(1)
    expect(await pickedRows(scope), 'T did not pick the layer it added').toEqual(added)
  })

  test('Mod+K still opens the command palette, without closing the editor', async () => {
    await openItemEditor()
    await h.page.keyboard.press('ControlOrMeta+k')
    await expect.poll(() => storeState<boolean>(h.page, 'searchOpen')).toBe(true)
    await expect(editor()).toBeVisible()
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ searchOpen: false }))
  })

  test('with no dialog open, the service’s own keys still do not reach the live deck', async () => {
    await openItemEditor()
    const before = await wall()
    await h.page.keyboard.press('PageDown')
    await h.page.keyboard.press('Shift+B')
    await h.page.waitForTimeout(300)
    expect(await wall(), 'PageDown reached the service').toBe(before)
    expect((await storeState<ProgramState>(h.page, 'program')).blackout, 'the blackout key reached the service').toBe(false)
  })
})

/* --------------------------------------------------------------- Escape */

test.describe('Escape', () => {
  test('closes an open popover first, and leaves the pick and the editor alone', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    await scope.getByRole('button', { name: 'Animations', exact: true }).click()
    await expect(scope.getByText('Slide transition')).toBeVisible()

    await h.page.keyboard.press('Escape')
    await expect(scope.getByText('Slide transition')).toHaveCount(0)
    expect(await pickedRows(scope), 'Escape for the popover also let the pick go').toEqual([A])
    await expect(editor()).toBeVisible()
  })

  test('with no popover or menu open, clears the pick', async () => {
    const scope = await openItemEditor()
    await clickLayer(A)
    expect(await pickedRows(scope)).toEqual([A])

    await h.page.keyboard.press('Escape')
    expect(await pickedRows(scope)).toEqual([])
    await expect(editor()).toBeVisible()
  })

  test('with nothing else open and edits unsaved, asks before closing', async () => {
    const scope = await openItemEditor()
    await tool(scope, 'Text box').click()
    await expect(unsaved(scope)).toBeVisible()
    const empty = await onScreen(EMPTY.x, EMPTY.y)
    await h.page.mouse.click(empty.x, empty.y)
    expect(await pickedRows(scope), 'the new layer stayed picked').toEqual([])

    await h.page.keyboard.press('Escape')
    const dialog = h.page.getByRole('dialog', { name: 'Discard unsaved changes?' })
    await expect(dialog).toBeVisible()
    await expect(editor(), 'the dialog closed the editor underneath it').toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(unsaved(scope)).toBeVisible()
  })
})
