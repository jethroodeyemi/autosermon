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
  await invoke(h.page, 'library:saveItem', seedItem())
  await invoke(h.page, 'props:save', seedProp())
  await h.page.evaluate(async (id) => {
    const s = (window as unknown as Win).__STORE__.getState()
    await s.refreshLibrary()
    s.setActiveItem(id)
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

/* -------------------------------------------------------------- setup */

test.describe.configure({ mode: 'serial' })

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
