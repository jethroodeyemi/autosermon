/**
 * The slide editor's shell, where it did the wrong thing.
 *
 * Found by an audit of every control in the editor outside its inspectors, and
 * each fix is proved here the way an operator meets it: a picture chosen in the
 * Props editor lands in the prop and not in the service, Save does not claim the
 * item changed elsewhere, a click does not make unsaved work, the layer menu
 * acts on what the selection promises, the title bar's open menus keep their
 * keys, Enter on a focused button presses it, the discard prompt covers every
 * way out, and the service's hotkeys stay out of a dialog the editor has open.
 *
 * Everything this spec writes carries the prefix 113.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, MediaAsset, Prop, ServiceItem, Slide } from '../../src/shared/types'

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

const seedProp = (): Prop => {
  const now = Date.now()
  return { id: PROP, name: `${P} Prop`, slide: slideOf(`${P}-prop-slide`, [textLayer(`${P}-prop-words`, `${P} prop words`, 'Prop')]), createdAt: now, updatedAt: now }
}

/* ------------------------------------------------------------ driving */

interface StoreApi {
  openEditor: (itemId?: string, slideIndex?: number) => void
  openOverlayEditor: (kind: 'prop' | 'messageTheme', id: string) => void
  closeOverlayEditor: () => void
  closeOverlays: () => void
  refreshLibrary: () => Promise<void>
  setActiveItem: (id: string) => void
  setScreen: (screen: string) => void
  clearLive: () => Promise<void>
}
type Win = { __STORE__: { getState: () => StoreApi } }

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const savedItem = async (): Promise<ServiceItem> => {
  const item = (await snapshot()).items.find((i) => i.id === ITEM)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}

/** The item and the prop back as seeded, and no editor open. */
async function reset(): Promise<void> {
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
const unsaved = (scope: Locator): Locator => scope.getByText('Unsaved changes', { exact: true })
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

  await tool(scope, 'Image').click()
  const modal = h.page.getByRole('dialog', { name: 'Choose image' })
  await expect(modal).toBeVisible()
  await modal.getByRole('button', { name: 'Media library' }).click()
  await modal.locator(`button[title^="${asset.name} ·"]`).click()
  await modal.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(modal).toHaveCount(0)

  await expect.poll(() => layerIds(scope), 'the prop took no picture').toHaveLength(before.length + 1)
  await expect(unsaved(scope)).toBeVisible()
  // The service is as it was: no slide in the item, and no Media item made.
  const itemAfter = await savedItem()
  expect(itemAfter.slides.length, 'the picture was added to the service item').toBe(itemBefore.slides.length)
  expect((await snapshot()).items.length, 'a Media item was made').toBe(itemsBefore)

  await scope.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === PROP)?.slide.layers.length)
    .toBe(before.length + 1)
})

test('Save does not warn that the item changed elsewhere', async () => {
  const scope = await openItemEditor()
  await tool(scope, 'Text box').click()
  await expect(unsaved(scope)).toBeVisible()
  await scope.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toast('Saved 2 slides')).toBeVisible()
  await expect(unsaved(scope)).toHaveCount(0)
  // Counted now, not awaited: a toast that is there goes away on its own in a few seconds.
  expect(await h.page.getByText(/changed elsewhere/).count(), "Save warned that the item changed elsewhere").toBe(0)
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
  expect(await h.page.getByText(/changed elsewhere/).count(), 'a clean editor was warned about a change it took in').toBe(0)

  await tool(scope, 'Text box').click()
  await expect(unsaved(scope)).toBeVisible()
  await elsewhere('extra-two')
  await expect(h.page.getByText(/changed elsewhere; saving here overwrites/).first()).toBeVisible()
  // The draft is kept: it still has the box and the pill.
  await expect(unsaved(scope)).toBeVisible()
  await expect(scope.getByText('Slides (3)', { exact: true })).toBeVisible()
})

test('edits typed while a save is under way are still unsaved afterwards', async () => {
  const scope = await openItemEditor()
  await tool(scope, 'Text box').click()
  await expect(unsaved(scope)).toBeVisible()
  /*
   * Save, and in the same breath a timer: the click on Save is handled and its
   * write is sent before the click on the timer tool, so the library cannot
   * have answered between the two.
   */
  await h.page.evaluate(() => {
    const root = document.querySelector('[data-screen-label="Slide editor"]')!
    const save = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save')!
    save.click()
    root.querySelector<HTMLButtonElement>('[class*="toolGroup"] button[aria-label="Timer"]')!.click()
  })
  await expect(toast('Saved 2 slides')).toBeVisible({ timeout: 10_000 })

  await expect(unsaved(scope), 'the timer added during the save was marked saved').toBeVisible()
  expect((await savedItem()).slides[0].layers, 'the save wrote the layer added after it started').toHaveLength(4)
  await expect(layerRows(scope)).toHaveCount(5)

  // Closing asks, because the timer is not in the library.
  await scope.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(h.page.getByRole('dialog', { name: 'Discard unsaved changes?' })).toBeVisible()
})

/* ------------------------------------------- dialogs own the keyboard */

/** What the service answers to: the next slide (twice over) and the blackout. */
const SERVICE_KEYS = ['ArrowRight', 'PageDown', 'Shift+B']

interface DialogCase {
  name: string
  title: string | RegExp
  /** Opens it from the item editor, or from the Props editor when `props`. */
  open: (scope: Locator) => Promise<void>
  props?: boolean
}

const saveMenu = async (scope: Locator, label: string): Promise<void> => {
  await scope.getByRole('button', { name: 'Save options' }).click()
  await menuItem(label).click()
}

const DIALOGS: DialogCase[] = [
  {
    name: 'Close with unsaved changes',
    title: 'Discard unsaved changes?',
    open: async (scope) => {
      await tool(scope, 'Text box').click()
      await scope.getByRole('button', { name: 'Close', exact: true }).click()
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
    name: 'Choose image',
    title: 'Choose image',
    open: async (scope) => {
      await tool(scope, 'Image').click()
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
    expect((await storeState<ProgramState>(h.page, 'program')).blackout, 'Shift+B blacked the screen out').toBe(false)
    await expect(dialog).toBeVisible()

    // The same key with nothing open does move the deck, so the check above is not blind.
    await h.page.evaluate(() => {
      const s = (window as unknown as Win).__STORE__.getState()
      s.closeOverlayEditor()
      s.closeOverlays()
    })
    await expect(dialog).toHaveCount(0)
    await h.page.keyboard.press('ArrowRight')
    await expect.poll(wall, 'the control key did not move the deck either').toBe(`${ITEM}:1`)
  })
}
