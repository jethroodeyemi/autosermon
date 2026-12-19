/**
 * The Layer, HTML, Slide and Canvas inspectors, and the slide's transition,
 * control by control.
 *
 * Each control is driven from the inspector, and what it did is read three
 * ways, as spec 115 does for the Text inspector: off the editor's canvas at
 * once, off the saved slide after Save, and off the audience output once the
 * saved slide is on it. A control that changed only one of the three is a bug
 * the audit found more than once (a stroke that never reached a triangle, a
 * background that stayed black when Fill was turned back on).
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CANVAS, OUTPUT, Rig, near, rgba, shapeLayer, slideOf, textLayer, type LayerProbe, type SlideProbe } from './editor-kit'
import { invoke } from './helpers'
import { PRESET_BACKGROUNDS } from '../../src/shared/defaults'
import type {
  Background,
  HtmlLayer,
  IconLayer,
  Layer,
  MediaAsset,
  MediaLayer,
  Rect,
  ShapeLayer,
  ShapeName,
  SlideAction,
  TextLayer
} from '../../src/shared/types'

const P = '116'

const rig = new Rig(P)

const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-116-'))

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** Two pictures and two clips in the media library, told apart by their bytes. */
let pictureA: MediaAsset
let pictureB: MediaAsset
let clipA: MediaAsset
let clipB: MediaAsset

test.describe.configure({ mode: 'serial' })

const importFile = async (name: string, bytes: Buffer): Promise<MediaAsset> => {
  const file = join(SCRATCH, name)
  writeFileSync(file, bytes)
  const [asset] = await invoke<MediaAsset[]>(rig.page, 'media:import', [file])
  expect(asset, `${name} did not import`).toBeTruthy()
  return asset
}

test.beforeAll(async () => {
  await rig.start()
  pictureA = await importFile('116-a.png', Buffer.concat([PNG, Buffer.from('116a')]))
  pictureB = await importFile('116-b.png', Buffer.concat([PNG, Buffer.from('116b')]))
  clipA = await importFile('116-a.mp4', Buffer.from('not really a clip 116a'))
  clipB = await importFile('116-b.mp4', Buffer.from('not really a clip 116b'))
  expect([pictureA.kind, pictureB.kind, clipA.kind, clipB.kind]).toEqual(['image', 'image', 'video', 'video'])
  await rig.store('refreshLibrary')
})

test.afterAll(async () => {
  await rig.stop()
  rmSync(SCRATCH, { recursive: true, force: true })
})

/* ------------------------------------------------------------- helpers */

/**
 * Drives one control, then reads the result off the canvas, the saved slide
 * and the output. `painted` runs on the canvas and on the output.
 */
async function drive<L extends Layer = Layer>(
  id: string,
  act: () => Promise<void>,
  saved: (layer: L) => void,
  painted: (p: LayerProbe, where: 'canvas' | 'output') => void
): Promise<void> {
  await act()
  await expect(async () => painted(await rig.onCanvas(id), 'canvas')).toPass({ timeout: 5_000 })
  await rig.push()
  saved(await rig.savedLayer<L>(id))
  painted(await rig.onOutput(id), 'output')
}

/** Where a layer's box is painted, against the rect it should have. */
const boxIs = (p: LayerProbe, rect: Rect): void => {
  near(p.wrap.left, rect.x * p.unit, 1)
  near(p.wrap.top, rect.y * p.unit, 1)
  near(p.wrap.width, rect.w * p.unit, 1)
  near(p.wrap.height, rect.h * p.unit, 1)
}

/** The colour field of the Layer inspector: the hex box and the swatch beside it, by their shared title. */
const hexField = (title: string) => rig.pane.locator(`input[title="${title}"]:not([type="color"])`)
const swatch = (title: string) => rig.pane.locator(`input[type="color"][title="${title}"]`)

const assetUrl = (a: MediaAsset): string => `asset://media/${encodeURIComponent(a.file)}`

/* --------------------------------------------------------- geometry */

const GEO_ITEM = `${P}-geometry`
const G1 = `${P}-g1`
const G2 = `${P}-g2`

test('X, Y, width and height move and size the layer, and a locked layer cannot be moved', async () => {
  test.setTimeout(240_000)
  const start: Rect = { x: 200, y: 150, w: 600, h: 300 }
  await rig.putItem(GEO_ITEM, `${P} Geometry`, [
    slideOf(`${P}-gs0`, [
      shapeLayer(G1, 'rectangle', start),
      shapeLayer(G2, 'rectangle', { x: 1000, y: 150, w: 400, h: 300 }, { locked: true })
    ])
  ])
  await rig.openEditor(GEO_ITEM)
  await rig.select(G1)
  await rig.tab('Layer')
  const field = (label: 'X' | 'Y' | 'Width' | 'Height') => rig.pane.getByLabel(label, { exact: true })

  for (const [label, key, value] of [
    ['X', 'x', 340],
    ['Y', 'y', 210],
    ['Width', 'w', 720],
    ['Height', 'h', 360]
  ] as const) {
    const want = { ...(await rig.savedLayer(G1)).rect, [key]: value } as Rect
    await drive<ShapeLayer>(
      G1,
      () => rig.type(field(label), String(value)),
      (l) => expect(l.rect).toEqual(want),
      (p) => boxIs(p, want)
    )
    await expect(field(label)).toHaveValue(String(value))
  }

  // A negative X is a layer partly off the left edge, which a slide allows; the minus sign is kept while typing.
  await drive<ShapeLayer>(
    G1,
    () => rig.type(field('X'), '-150'),
    (l) => expect(l.rect.x).toBe(-150),
    (p) => near(p.wrap.left, -150 * p.unit, 1)
  )
  await expect(field('X')).toHaveValue('-150')

  // Typing 120 into Width stays 120: the 1 and the 12 on the way are below the smallest width and are not applied.
  await drive<ShapeLayer>(
    G1,
    () => rig.type(field('Width'), '120'),
    (l) => expect(l.rect.w).toBe(120),
    (p) => near(p.wrap.width, 120 * p.unit, 1)
  )
  await expect(field('Width')).toHaveValue('120')

  // Below the smallest size it is pulled up to it when the field is left.
  await drive<ShapeLayer>(
    G1,
    () => rig.type(field('Height'), '2'),
    (l) => expect(l.rect.h).toBe(8),
    (p) => near(p.wrap.height, 8 * p.unit, 1)
  )
  await expect(field('Height')).toHaveValue('8')

  // A locked layer shows its numbers and takes none.
  await rig.select(G2)
  for (const label of ['X', 'Y', 'Width', 'Height'] as const) {
    await expect(field(label)).toBeDisabled()
    await expect(field(label)).toHaveAttribute('title', 'Unlock the layer to move or resize it')
  }
  await expect(field('X')).toHaveValue('1000')
})

/* ------------------------------------------------ fill, stroke, radius */

const SHAPES: ShapeName[] = ['rectangle', 'rounded', 'circle', 'ellipse', 'triangle', 'star', 'arrow']
const SHAPE_ITEM = `${P}-shapes`
const sid = (name: ShapeName): string => `${P}-sh-${name}`

test('shape fill, stroke, opacity and corner radius reach every shape, on the canvas and on the output', async () => {
  test.setTimeout(600_000)
  await rig.putItem(SHAPE_ITEM, `${P} Shapes`, [
    slideOf(
      `${P}-shs0`,
      SHAPES.map((name, i) =>
        shapeLayer(sid(name), name, { x: 100 + (i % 4) * 450, y: 100 + Math.floor(i / 4) * 450, w: 400, h: 400 }, { radius: 20 })
      )
    )
  ])
  await rig.openEditor(SHAPE_ITEM)

  // Corners exist on a rectangle and a rounded rectangle only: nothing else has one to round.
  for (const name of SHAPES) {
    await rig.select(sid(name))
    await rig.tab('Layer')
    await expect(rig.pane.getByLabel('Corner radius', { exact: true })).toHaveCount(
      name === 'rectangle' || name === 'rounded' ? 1 : 0
    )
    await expect(rig.pane.getByLabel('Stroke', { exact: true })).toHaveCount(1)
    await expect(hexField('Fill color')).toHaveCount(1)
  }

  const isPolygon = (name: ShapeName): boolean => name === 'triangle' || name === 'star' || name === 'arrow'

  // Fill: typed as hex and picked from the swatch. A polygon takes it as its fill, the others as their background.
  for (const name of SHAPES) {
    const id = sid(name)
    await rig.select(id)
    await rig.tab('Layer')
    await drive<ShapeLayer>(
      id,
      () => rig.type(hexField('Fill color'), '#22cc88'),
      (l) => expect(l.fill).toBe('#22cc88'),
      (p) => {
        if (isPolygon(name)) expect(p.polygon!.fill).toBe('#22cc88')
        else expect(rgba(p.shape!.background)).toEqual([34, 204, 136, 1])
      }
    )
    await drive<ShapeLayer>(
      id,
      () => swatch('Fill color').fill('#aa2244'),
      (l) => expect(l.fill).toBe('#aa2244'),
      (p) => {
        if (isPolygon(name)) expect(p.polygon!.fill).toBe('#aa2244')
        else expect(rgba(p.shape!.background)).toEqual([170, 34, 68, 1])
      }
    )
    await expect(hexField('Fill color')).toHaveValue('#aa2244')
  }

  // Stroke: on with its first look, then wider, then another colour, then off. Every shape draws it, triangle, star and arrow included.
  for (const name of SHAPES) {
    const id = sid(name)
    await rig.select(id)
    await rig.tab('Layer')
    const stroke = rig.pane.getByLabel('Stroke', { exact: true })
    await expect(stroke).not.toBeChecked()
    await expect(rig.pane.getByLabel('Stroke width')).toHaveCount(0)

    await drive<ShapeLayer>(
      id,
      () => stroke.check(),
      (l) => expect(l.stroke).toEqual({ width: 3, color: '#ffffff' }),
      (p, where) => {
        if (isPolygon(name)) {
          expect(p.polygon!.stroke, `${name} on the ${where}`).toBe('#ffffff')
          expect(p.polygon!.strokeWidth).toBe('3')
        } else {
          // Browsers snap a border to whole device pixels.
          near(parseFloat(p.shape!.borderTopWidth), 3 * p.unit, 1)
          expect(rgba(p.shape!.borderTopColor)).toEqual([255, 255, 255, 1])
        }
      }
    )
    await expect(rig.pane.getByLabel('Stroke width')).toHaveValue('3')

    await drive<ShapeLayer>(
      id,
      () => rig.type(rig.pane.getByLabel('Stroke width'), '14'),
      (l) => expect(l.stroke).toEqual({ width: 14, color: '#ffffff' }),
      (p) => {
        if (isPolygon(name)) expect(p.polygon!.strokeWidth).toBe('14')
        else near(parseFloat(p.shape!.borderTopWidth), 14 * p.unit, 1)
      }
    )

    await drive<ShapeLayer>(
      id,
      () => rig.type(hexField('Stroke color'), '#ff8800'),
      (l) => expect(l.stroke).toEqual({ width: 14, color: '#ff8800' }),
      (p) => {
        if (isPolygon(name)) expect(p.polygon!.stroke).toBe('#ff8800')
        else expect(rgba(p.shape!.borderTopColor)).toEqual([255, 136, 0, 1])
      }
    )

    await drive<ShapeLayer>(
      id,
      () => swatch('Stroke color').fill('#0044cc'),
      (l) => expect(l.stroke).toEqual({ width: 14, color: '#0044cc' }),
      (p) => {
        if (isPolygon(name)) expect(p.polygon!.stroke).toBe('#0044cc')
        else expect(rgba(p.shape!.borderTopColor)).toEqual([0, 68, 204, 1])
      }
    )

    await drive<ShapeLayer>(
      id,
      () => stroke.uncheck(),
      (l) => expect(l.stroke).toBeNull(),
      (p) => {
        if (isPolygon(name)) expect(p.polygon!.stroke).toBe('none')
        else expect(parseFloat(p.shape!.borderTopWidth)).toBe(0)
      }
    )
    await expect(rig.pane.getByLabel('Stroke width')).toHaveCount(0)
  }

  // Opacity fades the whole layer.
  await rig.select(sid('rectangle'))
  await rig.tab('Layer')
  const opacity = rig.pane.getByLabel('Layer opacity')
  await drive<ShapeLayer>(
    sid('rectangle'),
    () => opacity.fill('40'),
    (l) => expect(l.opacity).toBe(0.4),
    (p) => expect(p.wrap.opacity).toBe('0.4')
  )
  await expect(rig.pane.getByText('40%', { exact: true })).toBeVisible()
  await drive<ShapeLayer>(
    sid('rectangle'),
    () => opacity.fill('100'),
    (l) => expect(l.opacity).toBe(1),
    (p) => expect(p.wrap.opacity).toBe('1')
  )

  // Corner radius, in canvas units: the corners of a rectangle and of a rounded rectangle follow it.
  for (const name of ['rectangle', 'rounded'] as const) {
    const id = sid(name)
    await rig.select(id)
    await rig.tab('Layer')
    await drive<ShapeLayer>(
      id,
      () => rig.type(rig.pane.getByLabel('Corner radius', { exact: true }), '64'),
      (l) => expect(l.radius).toBe(64),
      (p) => near(parseFloat(p.shape!.borderRadius), 64 * p.unit, 1)
    )
    await drive<ShapeLayer>(
      id,
      () => rig.type(rig.pane.getByLabel('Corner radius', { exact: true }), '0'),
      (l) => expect(l.radius).toBe(0),
      (p) => expect(parseFloat(p.shape!.borderRadius)).toBe(0)
    )
  }

  // A circle and an ellipse are round whatever the saved radius says.
  for (const name of ['circle', 'ellipse'] as const) {
    expect((await rig.onOutput(sid(name))).shape!.borderRadius).toBe('50%')
    expect((await rig.onCanvas(sid(name))).shape!.borderRadius).toBe('50%')
  }
})

/* -------------------------------------------------------------- icon */

const ICON_ITEM = `${P}-icon`
const ICON = `${P}-icon1`

test('an icon layer takes its colour from the Layer inspector, and has no stroke or corners', async () => {
  test.setTimeout(240_000)
  const icon: IconLayer = {
    id: ICON,
    kind: 'icon',
    name: ICON,
    rect: { x: 760, y: 340, w: 400, h: 400 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    glyph: '✝',
    color: '#ffd166'
  }
  await rig.putItem(ICON_ITEM, `${P} Icon`, [slideOf(`${P}-is0`, [icon])])
  await rig.openEditor(ICON_ITEM)
  await rig.select(ICON)
  await rig.tab('Layer')

  await expect(hexField('Icon color')).toHaveValue('#ffd166')
  await expect(rig.pane.getByLabel('Stroke', { exact: true })).toHaveCount(0)
  await expect(rig.pane.getByLabel('Corner radius', { exact: true })).toHaveCount(0)
  await rig.push()
  expect(rgba((await rig.onOutput(ICON)).icon!.color)).toEqual([255, 209, 102, 1])

  await drive<IconLayer>(
    ICON,
    () => rig.type(hexField('Icon color'), '#33aaff'),
    (l) => expect(l.color).toBe('#33aaff'),
    (p) => {
      expect(rgba(p.icon!.color)).toEqual([51, 170, 255, 1])
      expect(p.icon!.text).toBe('✝')
    }
  )
  await drive<IconLayer>(
    ICON,
    () => swatch('Icon color').fill('#00cc66'),
    (l) => expect(l.color).toBe('#00cc66'),
    (p) => expect(rgba(p.icon!.color)).toEqual([0, 204, 102, 1])
  )
  await drive<IconLayer>(
    ICON,
    () => rig.pane.getByLabel('Layer opacity').fill('60'),
    (l) => expect(l.opacity).toBe(0.6),
    (p) => expect(p.wrap.opacity).toBe('0.6')
  )
})

/* ------------------------------------------------- picture and video layers */

const mediaLayer = (id: string, kind: 'image' | 'video', asset: MediaAsset, over: Partial<MediaLayer> = {}): MediaLayer => ({
  id,
  kind,
  name: id,
  rect: { x: 480, y: 270, w: 960, h: 540 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  assetId: asset.id,
  url: null,
  fit: 'cover',
  loop: false,
  autoplay: false,
  muted: true,
  radius: 0,
  ...over
})

/** The editor's Choose media… dialog: the library tile, the file, Add. The dialog closes with the pick. */
const chooseMedia = async (asset: MediaAsset): Promise<void> => {
  await rig.pane.getByRole('button', { name: 'Choose media…', exact: true }).click()
  const dialog = rig.page.getByRole('dialog')
  // Pictures and videos alike: one Media layer, or background, takes either.
  await expect(dialog.getByText('Choose media', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: /^Media library/ }).click()
  await dialog.locator(`button[title^="${asset.name} ·"]`).click()
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

const PIC_ITEM = `${P}-picture`
const PIC = `${P}-pic1`

test('a picture layer: library file, Choose media, fit, Custom Fit crop, corners and opacity', async () => {
  test.setTimeout(480_000)
  await rig.putItem(PIC_ITEM, `${P} Picture`, [slideOf(`${P}-ps0`, [mediaLayer(PIC, 'image', pictureA)])])
  await rig.openEditor(PIC_ITEM)
  await rig.select(PIC)
  await rig.tab('Layer')
  const files = rig.pane.locator('select[title="Media library asset"]')
  const fit = rig.pane.locator('[data-fit-controls] select')
  const layers = (): Promise<number> => rig.page.locator(`${CANVAS} [data-slide-layer]`).count()

  // A picture has no video options.
  await expect(rig.pane.getByLabel('Autoplay video')).toHaveCount(0)
  await expect(rig.pane.getByLabel('Loop', { exact: true })).toHaveCount(0)

  // The list offers pictures and videos, as one Media layer takes either, and shows the file the layer has.
  const names = await files.locator('option').allTextContents()
  expect(names).toContain(pictureA.name)
  expect(names).toContain(pictureB.name)
  expect(names).toContain(clipA.name)
  await expect(files).toHaveValue(pictureA.id)
  await rig.push()
  expect((await rig.onOutput(PIC)).media).toMatchObject({ tag: 'IMG', src: assetUrl(pictureA), fit: 'cover' })

  // Another file from the list: the same layer, another picture.
  await drive<MediaLayer>(
    PIC,
    () => files.selectOption(pictureB.id).then(() => undefined),
    (l) => expect(l).toMatchObject({ assetId: pictureB.id, url: null }),
    (p) => expect(p.media!.src).toBe(assetUrl(pictureB))
  )

  // Choose media...: the pick replaces the file instead of adding a layer.
  await chooseMedia(pictureA)
  await expect(files).toHaveValue(pictureA.id)
  await drive<MediaLayer>(
    PIC,
    async () => undefined,
    (l) => expect(l.assetId).toBe(pictureA.id),
    (p) => expect(p.media!.src).toBe(assetUrl(pictureA))
  )
  expect((await rig.savedSlide()).layers).toHaveLength(1)
  expect(await layers()).toBe(1)

  // The five fits. Scale + Blur and Custom Fit are a frame around the picture; the others are the picture.
  const picks: Array<[MediaLayer['fit'], string]> = [
    ['contain', 'IMG'],
    ['fill', 'IMG'],
    ['blur', 'DIV'],
    ['custom', 'DIV'],
    ['cover', 'IMG']
  ]
  for (const [value, tag] of picks) {
    await drive<MediaLayer>(
      PIC,
      () => fit.selectOption(value).then(() => undefined),
      (l) => expect(l.fit).toBe(value),
      (p, where) => {
        expect(p.media!.fit, `${value} on the ${where}`).toBe(value)
        expect(p.media!.tag).toBe(tag)
        expect(p.media!.src).toBe(assetUrl(pictureA))
      }
    )
    // Only Custom Fit has fields to place the picture.
    await expect(rig.pane.locator('[data-crop-fields]')).toHaveCount(value === 'custom' ? 1 : 0)
  }

  // Custom Fit: scale, X and Y in percent. A new Custom Fit starts at the Scale to Fit size and place, and Reset is off.
  await fit.selectOption('custom')
  const reset = rig.pane.locator('[data-crop-fields]').getByRole('button', { name: 'Reset', exact: true })
  await expect(reset).toBeDisabled()
  const crop = (label: 'Scale (%)' | 'X (%)' | 'Y (%)') => rig.pane.getByLabel(label, { exact: true })
  await drive<MediaLayer>(
    PIC,
    async () => undefined,
    (l) => expect(l.crop).toEqual({ scale: 1, x: 0, y: 0 }),
    (p) => expect(p.media!.transform).toMatch(/^translate\(0%(, 0%)?\) scale\(1\)$/)
  )
  await drive<MediaLayer>(
    PIC,
    () => crop('Scale (%)').fill('150'),
    (l) => expect(l.crop).toEqual({ scale: 1.5, x: 0, y: 0 }),
    (p) => expect(p.media!.transform).toMatch(/^translate\(0%(, 0%)?\) scale\(1\.5\)$/)
  )
  await drive<MediaLayer>(
    PIC,
    () => crop('X (%)').fill('12'),
    (l) => expect(l.crop).toEqual({ scale: 1.5, x: 12, y: 0 }),
    (p) => expect(p.media!.transform).toMatch(/^translate\(12%(, 0%)?\) scale\(1\.5\)$/)
  )
  await drive<MediaLayer>(
    PIC,
    () => crop('Y (%)').fill('-20'),
    (l) => expect(l.crop).toEqual({ scale: 1.5, x: 12, y: -20 }),
    (p) => expect(p.media!.transform).toMatch(/^translate\(12%, -20%\) scale\(1\.5\)$/)
  )
  await expect(reset).toBeEnabled()

  // Past the limits the numbers are pulled in: the picture is never a speck or off the screen.
  await drive<MediaLayer>(
    PIC,
    () => crop('Scale (%)').fill('5000'),
    (l) => expect(l.crop!.scale).toBe(10),
    (p) => expect(p.media!.transform).toMatch(/scale\(10\)$/)
  )
  await drive<MediaLayer>(
    PIC,
    () => crop('X (%)').fill('400'),
    (l) => expect(l.crop!.x).toBe(100),
    (p) => expect(p.media!.transform).toMatch(/^translate\(100%/)
  )

  // Reset puts it back.
  await drive<MediaLayer>(
    PIC,
    () => reset.click(),
    (l) => expect(l.crop).toEqual({ scale: 1, x: 0, y: 0 }),
    (p) => expect(p.media!.transform).toMatch(/^translate\(0%(, 0%)?\) scale\(1\)$/)
  )
  await expect(reset).toBeDisabled()

  // Corner radius rounds the picture (the clipping frame in Custom Fit); opacity fades the layer.
  const radius = rig.pane.getByLabel('Corner radius', { exact: true })
  await drive<MediaLayer>(
    PIC,
    () => rig.type(radius, '80'),
    (l) => expect(l.radius).toBe(80),
    (p) => near(parseFloat(p.media!.radius), 80 * p.unit, 1)
  )
  await fit.selectOption('cover')
  await drive<MediaLayer>(
    PIC,
    () => rig.type(radius, '24'),
    (l) => expect(l.radius).toBe(24),
    (p) => near(parseFloat(p.media!.radius), 24 * p.unit, 1)
  )
  await drive<MediaLayer>(
    PIC,
    () => rig.pane.getByLabel('Layer opacity').fill('35'),
    (l) => expect(l.opacity).toBe(0.35),
    (p) => expect(p.wrap.opacity).toBe('0.35')
  )
})

const VID_ITEM = `${P}-video`
const VID = `${P}-vid1`

test('a video layer: library clip, Choose media, Autoplay video, Loop and Play sound', async () => {
  test.setTimeout(300_000)
  await rig.putItem(VID_ITEM, `${P} Video`, [slideOf(`${P}-vs0`, [mediaLayer(VID, 'video', clipA)])])
  await rig.openEditor(VID_ITEM)
  await rig.select(VID)
  await rig.tab('Layer')
  const files = rig.pane.locator('select[title="Media library asset"]')

  // The list offers clips and pictures alike.
  const names = await files.locator('option').allTextContents()
  expect(names).toContain(clipA.name)
  expect(names).toContain(clipB.name)
  expect(names).toContain(pictureA.name)
  await expect(files).toHaveValue(clipA.id)

  await drive<MediaLayer>(
    VID,
    () => files.selectOption(clipB.id).then(() => undefined),
    (l) => expect(l).toMatchObject({ assetId: clipB.id, kind: 'video' }),
    (p) => {
      expect(p.media!.tag).toBe('VIDEO')
      expect(p.media!.src).toBe(assetUrl(clipB))
    }
  )

  // Choose media... swaps the file on the same layer.
  await chooseMedia(clipA)
  await drive<MediaLayer>(
    VID,
    async () => undefined,
    (l) => expect(l.assetId).toBe(clipA.id),
    (p) => expect(p.media!.src).toBe(assetUrl(clipA))
  )
  expect((await rig.savedSlide()).layers).toHaveLength(1)

  // Autoplay video and Loop reach the video element on both surfaces.
  const autoplay = rig.pane.getByLabel('Autoplay video')
  const loop = rig.pane.getByLabel('Loop', { exact: true })
  await expect(autoplay).not.toBeChecked()
  await expect(loop).not.toBeChecked()
  await drive<MediaLayer>(
    VID,
    () => autoplay.check(),
    (l) => expect(l).toMatchObject({ autoplay: true, loop: false }),
    (p) => expect(p.media!.video).toMatchObject({ autoplay: true, loop: false })
  )
  await drive<MediaLayer>(
    VID,
    () => loop.check(),
    (l) => expect(l).toMatchObject({ autoplay: true, loop: true }),
    (p) => expect(p.media!.video).toMatchObject({ autoplay: true, loop: true })
  )
  await drive<MediaLayer>(
    VID,
    () => autoplay.uncheck(),
    (l) => expect(l).toMatchObject({ autoplay: false, loop: true }),
    (p) => expect(p.media!.video).toMatchObject({ autoplay: false, loop: true })
  )
  await drive<MediaLayer>(
    VID,
    () => loop.uncheck(),
    (l) => expect(l).toMatchObject({ autoplay: false, loop: false }),
    (p) => expect(p.media!.video).toMatchObject({ autoplay: false, loop: false })
  )

  // Play sound: heard from the audience screens alone; the editor's canvas, a preview, stays silent.
  const sound = rig.pane.getByLabel('Play sound')
  await expect(sound).not.toBeChecked()
  await drive<MediaLayer>(
    VID,
    () => sound.check(),
    (l) => expect(l.muted).toBe(false),
    (p, where) => expect(p.media!.video!.muted, `the ${where} video`).toBe(where === 'canvas')
  )
  await drive<MediaLayer>(
    VID,
    () => sound.uncheck(),
    (l) => expect(l.muted).toBe(true),
    (p) => expect(p.media!.video!.muted).toBe(true)
  )

})

/* ------------------------------------------------------------ several layers */

const MULTI_ITEM = `${P}-multi`
const MA_ = `${P}-ma`
const MB_ = `${P}-mb`
const MC_ = `${P}-mc`
const MD_ = `${P}-md`

test('several layers selected: align, opacity, duplicate and delete', async () => {
  test.setTimeout(480_000)
  const startA: Rect = { x: 100, y: 100, w: 300, h: 200 }
  const startB: Rect = { x: 700, y: 300, w: 500, h: 400 }
  const startC: Rect = { x: 1400, y: 700, w: 200, h: 100 }
  const startD: Rect = { x: 1000, y: 50, w: 100, h: 100 }
  await rig.putItem(MULTI_ITEM, `${P} Several`, [
    slideOf(`${P}-ms0`, [
      shapeLayer(MA_, 'rectangle', startA),
      shapeLayer(MB_, 'rectangle', startB),
      shapeLayer(MC_, 'rectangle', startC),
      shapeLayer(MD_, 'rectangle', startD, { locked: true })
    ])
  ])
  await rig.openEditor(MULTI_ITEM)
  await rig.select(MA_)
  await rig.select(MB_, true)
  await rig.select(MC_, true)
  await rig.select(MD_, true)
  await rig.tab('Layer')
  await expect(rig.pane.getByText('4 layers selected', { exact: true })).toBeVisible()

  const align = (name: string) => rig.pane.getByRole('button', { name: `Align ${name}`, exact: true })
  const rectsAre = async (want: Record<string, Rect>): Promise<void> => {
    for (const [id, rect] of Object.entries(want)) {
      await expect(async () => boxIs(await rig.onCanvas(id), rect), `${id} on the canvas`).toPass({ timeout: 5_000 })
    }
    await rig.push()
    const saved = (await rig.savedSlide()).layers
    for (const [id, rect] of Object.entries(want)) {
      expect(saved.find((l) => l.id === id)!.rect, `${id} saved`).toEqual(rect)
      boxIs(await rig.onOutput(id), rect)
    }
  }
  const D = { [MD_]: startD }

  // Each button lines the unlocked layers up with the box around them; the locked one stays where it is.
  await align('left').click()
  await rectsAre({
    [MA_]: { ...startA, x: 100 },
    [MB_]: { ...startB, x: 100 },
    [MC_]: { ...startC, x: 100 },
    ...D
  })
  await align('right').click()
  await rectsAre({
    [MA_]: { ...startA, x: 300 },
    [MB_]: { ...startB, x: 100 },
    [MC_]: { ...startC, x: 400 },
    ...D
  })
  await align('center').click()
  await rectsAre({
    [MA_]: { ...startA, x: 200 },
    [MB_]: { ...startB, x: 100 },
    [MC_]: { ...startC, x: 250 },
    ...D
  })
  await align('top').click()
  await rectsAre({
    [MA_]: { ...startA, x: 200, y: 100 },
    [MB_]: { ...startB, x: 100, y: 100 },
    [MC_]: { ...startC, x: 250, y: 100 },
    ...D
  })
  await align('middle').click()
  await rectsAre({
    [MA_]: { ...startA, x: 200, y: 200 },
    [MB_]: { ...startB, x: 100, y: 100 },
    [MC_]: { ...startC, x: 250, y: 250 },
    ...D
  })
  await align('bottom').click()
  await rectsAre({
    [MA_]: { ...startA, x: 200, y: 300 },
    [MB_]: { ...startB, x: 100, y: 100 },
    [MC_]: { ...startC, x: 250, y: 400 },
    ...D
  })

  // One unlocked layer in the selection has no other to line up with, so it lines up with the slide.
  await rig.select(MA_)
  await rig.select(MD_, true)
  await expect(rig.pane.getByText('2 layers selected', { exact: true })).toBeVisible()
  await align('center').click()
  await rectsAre({
    [MA_]: { ...startA, x: 810, y: 300 },
    [MB_]: { ...startB, x: 100, y: 100 },
    [MC_]: { ...startC, x: 250, y: 400 },
    ...D
  })
  await align('bottom').click()
  await rectsAre({
    [MA_]: { ...startA, x: 810, y: 880 },
    [MB_]: { ...startB, x: 100, y: 100 },
    [MC_]: { ...startC, x: 250, y: 400 },
    ...D
  })

  // Opacity: one slider for the selection, and "Mixed" when the layers differ.
  await rig.select(MA_)
  await rig.pane.getByLabel('Layer opacity').fill('20')
  await rig.select(MB_, true)
  const slider = rig.pane.getByLabel('Opacity of the selected layers')
  await expect(rig.pane.getByText('Mixed', { exact: true })).toBeVisible()
  const opacityIs = async (want: Record<string, number>): Promise<void> => {
    for (const [id, value] of Object.entries(want)) {
      await expect(async () => expect((await rig.onCanvas(id)).wrap.opacity).toBe(String(value)), `${id} on the canvas`).toPass({
        timeout: 5_000
      })
    }
    await rig.push()
    const saved = (await rig.savedSlide()).layers
    for (const [id, value] of Object.entries(want)) {
      expect(saved.find((l) => l.id === id)!.opacity, `${id} saved`).toBe(value)
      expect((await rig.onOutput(id)).wrap.opacity).toBe(String(value))
    }
  }
  await slider.fill('70')
  await expect(rig.pane.getByText('70%', { exact: true })).toBeVisible()
  await expect(rig.pane.getByText('Mixed', { exact: true })).toHaveCount(0)
  await opacityIs({ [MA_]: 0.7, [MB_]: 0.7, [MC_]: 1 })
  await slider.fill('100')
  await opacityIs({ [MA_]: 1, [MB_]: 1, [MC_]: 1 })

  // Duplicate copies every selected layer, selects the copies, and leaves the originals.
  const count = {
    canvas: (): Promise<number> => rig.page.locator(`${CANVAS} [data-slide-layer]`).count(),
    output: (): Promise<number> => rig.out.locator(`${OUTPUT} [data-slide-layer]`).count()
  }
  await rig.pane.locator('button[title^="Duplicate layers ("]').click()
  await rig.push()
  const doubled = (await rig.savedSlide()).layers
  expect(doubled).toHaveLength(6)
  expect(doubled.slice(0, 4).map((l) => l.id)).toEqual([MA_, MB_, MC_, MD_])
  const copies = doubled.slice(4)
  expect(copies.map((l) => l.name)).toEqual([`${MA_} copy`, `${MB_} copy`])
  expect(copies[0].rect).toEqual({ x: 810 + 24, y: 880 + 24, w: 300, h: 200 })
  await expect.poll(count.canvas).toBe(6)
  expect(await count.output()).toBe(6)
  await expect(rig.pane.getByText('2 layers selected', { exact: true })).toBeVisible()

  // The copies are what is selected, so Delete takes them and nothing else.
  await rig.pane.locator('button[title="Delete layers (Del)"]').click()
  await rig.push()
  expect((await rig.savedSlide()).layers.map((l) => l.id)).toEqual([MA_, MB_, MC_, MD_])
  await expect.poll(count.canvas).toBe(4)
  expect(await count.output()).toBe(4)
  await expect(rig.pane.getByText('layers selected')).toHaveCount(0)
})

/* ---------------------------------------------------------------- HTML layer */

const HTML_ITEM = `${P}-html`
const H1 = `${P}-h1`
const H2 = `${P}-h2`

const htmlLayer = (id: string, html: string, css: string, rect: Rect): HtmlLayer => ({
  id,
  kind: 'html',
  name: id,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  html,
  css
})

test('an HTML layer: source, CSS, scoping, scaling, preview, duplicate, delete and add', async () => {
  test.setTimeout(480_000)
  await rig.putItem(HTML_ITEM, `${P} HTML`, [
    slideOf(`${P}-hs0`, [
      htmlLayer(H1, '<h1>Welcome</h1>', 'h1{color:#ff0000;font-size:80px}', { x: 120, y: 100, w: 800, h: 400 }),
      htmlLayer(H2, '<h1>Other</h1>', '', { x: 1000, y: 100, w: 800, h: 400 })
    ])
  ])
  await rig.openEditor(HTML_ITEM)
  await rig.select(H1)
  await rig.tab('HTML')
  const source = rig.pane.locator('textarea[title="HTML source"]')
  const css = rig.pane.locator('textarea[title="Layer CSS"]')
  await expect(source).toHaveValue('<h1>Welcome</h1>')
  await expect(css).toHaveValue('h1{color:#ff0000;font-size:80px}')

  // The starting look: red, 80 canvas pixels (the host is scaled, so its own pixels are canvas pixels), in a host that is the layer's own size scaled to the surface.
  await rig.push()
  for (const where of ['canvas', 'output'] as const) {
    const p = where === 'canvas' ? await rig.onCanvas(H1) : await rig.onOutput(H1)
    expect(p.html!.text).toBe('Welcome')
    expect(rgba(p.html!.first!.color)).toEqual([255, 0, 0, 1])
    near(p.html!.first!.fontSize, 80, 0.05)
    near(p.html!.hostWidth, 800, 0.001)
    near(p.html!.hostHeight, 400, 0.001)
    near(Number(/^matrix\(([-\d.e]+)/.exec(p.html!.hostTransform)?.[1]), p.unit, 0.01)
  }

  // The source, typed: the canvas follows, then the saved slide, then the output.
  await drive<HtmlLayer>(
    H1,
    () => source.fill('<h1>Hello <em>there</em></h1>'),
    (l) => expect(l.html).toBe('<h1>Hello <em>there</em></h1>'),
    (p) => {
      expect(p.html!.text).toBe('Hello there')
      expect(p.html!.markup).toContain('<em>there</em>')
    }
  )

  // The CSS: the layer's own rules, and html and body mean the layer itself.
  await drive<HtmlLayer>(
    H1,
    () => css.fill('h1{color:#00ff00;font-size:100px} body{background:#003300}'),
    (l) => expect(l.css).toBe('h1{color:#00ff00;font-size:100px} body{background:#003300}'),
    (p) => {
      expect(rgba(p.html!.first!.color)).toEqual([0, 255, 0, 1])
      near(p.html!.first!.fontSize, 100, 0.05)
      expect(rgba(p.html!.rootBackground)).toEqual([0, 51, 0, 1])
    }
  )

  // Scoping: CSS that names everything, buttons and the page body reaches nothing outside the layer.
  const pageLook = (page: Page): Promise<string> =>
    page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button')).slice(0, 8)
      return JSON.stringify({
        body: getComputedStyle(document.body).backgroundColor,
        bodySize: getComputedStyle(document.body).fontSize,
        buttons: buttons.map((b) => [getComputedStyle(b).backgroundColor, getComputedStyle(b).fontSize])
      })
    })
  const editorBefore = await pageLook(rig.page)
  const outputBefore = await pageLook(rig.out)
  await drive<HtmlLayer>(
    H1,
    () => css.fill('*{font-size:3px !important;color:#ff00ff !important} button{background:#ff0000} body,html{background:#220000}'),
    (l) => expect(l.css).toContain('background:#ff0000'),
    (p) => {
      // Inside the layer, `*` is the layer's.
      expect(rgba(p.html!.first!.color)).toEqual([255, 0, 255, 1])
      expect(rgba(p.html!.rootBackground)).toEqual([34, 0, 0, 1])
    }
  )
  expect(await pageLook(rig.page)).toBe(editorBefore)
  expect(await pageLook(rig.out)).toBe(outputBefore)
  // The other layer on the same slide keeps the plain look, on the canvas and on the output.
  for (const probe of [await rig.onCanvas(H2), await rig.onOutput(H2)]) {
    expect(probe.html!.text).toBe('Other')
    expect(rgba(probe.html!.first!.color)).toEqual([255, 255, 255, 1])
    expect(probe.html!.first!.fontSize).toBeGreaterThan(3)
    expect(rgba(probe.html!.rootBackground)).toEqual([0, 0, 0, 0])
  }

  // Script and event handlers are taken out of the markup, and do not run.
  await drive<HtmlLayer>(
    H1,
    () => source.fill('<script>window.__pwned = 1</script><h1 onclick="window.__pwned = 2">Safe</h1><iframe src="https://example.com"></iframe>'),
    (l) => expect(l.html).toContain('<script>'),
    (p) => {
      expect(p.html!.text).toBe('Safe')
      expect(p.html!.markup).not.toMatch(/script|onclick|iframe/i)
    }
  )
  expect(await rig.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
  expect(await rig.out.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined()
  await css.fill('h1{color:#ffd166}')
  await source.fill('<h1>Preview me</h1>')

  // Preview shows the layer by itself in the panel, drawn the same way; Source brings the boxes back.
  const preview = rig.pane.getByRole('button', { name: 'Preview', exact: true })
  const sourceButton = rig.pane.getByRole('button', { name: 'Source', exact: true })
  await expect(sourceButton).toHaveAttribute('aria-pressed', 'true')
  await preview.click()
  await expect(preview).toHaveAttribute('aria-pressed', 'true')
  await expect(source).toHaveCount(0)
  await expect(css).toHaveCount(0)
  const inPanel = await rig.page.evaluate(() => {
    const root = document.querySelector('[data-html-preview] [data-html-layer]')?.shadowRoot?.querySelector<HTMLElement>('.as-html-root')
    const first = root?.firstElementChild as HTMLElement | undefined
    return { text: root?.textContent ?? '', color: first ? getComputedStyle(first).color : '' }
  })
  expect(inPanel.text).toBe('Preview me')
  expect(rgba(inPanel.color)).toEqual([255, 209, 102, 1])
  await sourceButton.click()
  await expect(source).toHaveValue('<h1>Preview me</h1>')
  await expect(css).toHaveValue('h1{color:#ffd166}')

  // Duplicate: a copy a little down and right, with the same markup and CSS, selected.
  const onCanvas = (): Promise<number> => rig.page.locator(`${CANVAS} [data-slide-layer]`).count()
  const onOutput = (): Promise<number> => rig.out.locator(`${OUTPUT} [data-slide-layer]`).count()
  await rig.pane.locator('button[title^="Duplicate layer ("]').click()
  await rig.push()
  const doubled = (await rig.savedSlide()).layers
  expect(doubled).toHaveLength(3)
  const copy = doubled[2] as HtmlLayer
  expect(copy).toMatchObject({ kind: 'html', html: '<h1>Preview me</h1>', css: 'h1{color:#ffd166}', name: `${H1} copy` })
  expect(copy.rect).toEqual({ x: 144, y: 124, w: 800, h: 400 })
  await expect.poll(onCanvas).toBe(3)
  expect(await onOutput()).toBe(3)
  expect((await rig.onOutput(copy.id)).html!.text).toBe('Preview me')

  // Delete takes the copy, then both originals; the panel then offers a new HTML layer.
  await rig.pane.locator('button[title="Delete layer (Del)"]').click()
  await rig.select(H2)
  await rig.pane.locator('button[title="Delete layer (Del)"]').click()
  await rig.select(H1)
  await rig.pane.locator('button[title="Delete layer (Del)"]').click()
  await rig.push()
  expect((await rig.savedSlide()).layers).toHaveLength(0)
  await expect.poll(onCanvas).toBe(0)
  expect(await onOutput()).toBe(0)
  await expect(rig.pane.getByText('No HTML layer selected', { exact: true })).toBeVisible()

  await rig.pane.getByRole('button', { name: 'Add HTML layer', exact: true }).click()
  await rig.push()
  const added = (await rig.savedSlide()).layers
  expect(added).toHaveLength(1)
  expect(added[0]).toMatchObject({ kind: 'html', name: 'HTML', css: '' })
  expect((added[0] as HtmlLayer).html).toContain('Edit HTML in the inspector')
  expect(added[0].rect).toEqual({ x: 360, y: 340, w: 1200, h: 400 })
  expect((await rig.onOutput(added[0].id)).html!.text).toBe('Edit HTML in the inspector')
  await expect(rig.pane.locator('textarea[title="HTML source"]')).toHaveValue(/Edit HTML in the inspector/)
})

/* ------------------------------------------------------------ slide inspector */

const SLIDE_ITEM = `${P}-slide`
const SL1 = `${P}-sl1`

test('the Slide tab names the item: title, artist, copyright and CCLI number', async () => {
  test.setTimeout(240_000)
  await rig.putItem(SLIDE_ITEM, `${P} Slide`, [slideOf(`${P}-sls0`, [shapeLayer(SL1, 'rectangle', { x: 600, y: 300, w: 400, h: 200 })])])
  await rig.openEditor(SLIDE_ITEM)
  await rig.tab('Slide')
  const fields = {
    name: rig.pane.getByLabel('Title', { exact: true }),
    artist: rig.pane.getByLabel('Artist', { exact: true }),
    copyright: rig.pane.getByLabel('Copyright', { exact: true }),
    ccli: rig.pane.getByLabel('CCLI #', { exact: true })
  }
  await expect(fields.name).toHaveValue(`${P} Slide`)
  await fields.name.fill('Amazing Grace')
  await fields.artist.fill('John Newton')
  await fields.copyright.fill('Public domain')
  await fields.ccli.fill('4755360')
  await rig.save()
  expect(await rig.saved()).toMatchObject({
    name: 'Amazing Grace',
    artist: 'John Newton',
    copyright: 'Public domain',
    ccli: '4755360'
  })

  // The text boxes and the slide are as they were: only the item changed.
  expect((await rig.savedSlide()).layers).toHaveLength(1)

  // Emptying a field empties it on the item.
  await fields.artist.fill('')
  await rig.save()
  expect((await rig.saved()).artist ?? '').toBe('')
})

const BG_ITEM = `${P}-background`
const BGL = `${P}-bgl`
const PRESETS = [
  'rgb(11, 42, 82)',
  'rgb(74, 16, 32)',
  'rgb(11, 59, 44)',
  'rgb(61, 42, 8)',
  'rgb(42, 42, 42)'
]

test('the slide background: colour, gradient, picture, video, dim, presets and Fill', async () => {
  test.setTimeout(900_000)
  await rig.putItem(BG_ITEM, `${P} Background`, [
    slideOf(`${P}-bgs0`, [shapeLayer(BGL, 'rectangle', { x: 760, y: 440, w: 400, h: 200 })], { type: 'solid', value: '#101820' }),
    slideOf(`${P}-bgs1`, [shapeLayer(BGL, 'rectangle', { x: 760, y: 440, w: 400, h: 200 })], { type: 'none', value: '' })
  ])
  await rig.openEditor(BG_ITEM)
  await rig.tab('Slide')

  /** Drives one control, then reads the slide's background off the canvas, the saved slide and the output. */
  const bg = async (
    act: () => Promise<void>,
    saved: (b: Background) => void,
    painted: (s: SlideProbe, where: 'canvas' | 'output') => void
  ): Promise<void> => {
    await act()
    await expect(async () => painted(await rig.slideOnCanvas(), 'canvas')).toPass({ timeout: 5_000 })
    await rig.push()
    saved((await rig.savedSlide()).background)
    painted(await rig.slideOnOutput(), 'output')
  }
  const kindButton = (name: string) => rig.pane.getByRole('button', { name, exact: true })
  const colorHex = hexField('Background color')
  const gradient = rig.pane.getByLabel('CSS gradient')
  const dim = rig.pane.getByLabel('Background dim')
  const fit = rig.pane.locator('[data-fit-controls] select')
  const files = rig.pane.locator('select[title="Background from the media library"]')
  const fill = rig.pane.getByLabel('Fill', { exact: true })

  // Where it starts: Solid, with the colour the fixture has.
  await expect(kindButton('Solid')).toHaveAttribute('aria-pressed', 'true')
  await expect(colorHex).toHaveValue('#101820')
  await bg(
    async () => undefined,
    (b) => expect(b).toMatchObject({ type: 'solid', value: '#101820' }),
    (s) => expect(rgba(s.backgroundColor)).toEqual([16, 24, 32, 1])
  )

  // A colour typed as hex, then picked from the swatch.
  await bg(
    () => colorHex.fill('#336699'),
    (b) => expect(b).toMatchObject({ type: 'solid', value: '#336699' }),
    (s) => expect(rgba(s.backgroundColor)).toEqual([51, 102, 153, 1])
  )
  await bg(
    () => swatch('Background color').fill('#aa5500'),
    (b) => expect(b).toMatchObject({ type: 'solid', value: '#aa5500' }),
    (s) => expect(rgba(s.backgroundColor)).toEqual([170, 85, 0, 1])
  )
  await expect(colorHex).toHaveValue('#aa5500')

  // Half a colour is not a colour: the slide keeps the one it has instead of snapping to black.
  await colorHex.fill('#')
  await expect(colorHex).toHaveValue('#')
  expect(rgba((await rig.slideOnCanvas()).backgroundColor)).toEqual([170, 85, 0, 1])
  await colorHex.fill('#12')
  expect(rgba((await rig.slideOnCanvas()).backgroundColor)).toEqual([170, 85, 0, 1])
  await colorHex.fill('#ff8800')
  await expect.poll(async () => rgba((await rig.slideOnCanvas()).backgroundColor)).toEqual([255, 136, 0, 1])
  await colorHex.blur()

  // Gradient: the first preset to start with, then any CSS gradient the browser takes.
  await bg(
    () => kindButton('Gradient').click(),
    (b) => expect(b).toMatchObject({ type: 'gradient', value: PRESET_BACKGROUNDS[0] }),
    (s) => expect(s.backgroundImage).toContain(PRESETS[0])
  )
  await expect(kindButton('Gradient')).toHaveAttribute('aria-pressed', 'true')
  await bg(
    () => gradient.fill('linear-gradient(90deg, #ff0000, #0000ff)'),
    (b) => expect(b).toMatchObject({ type: 'gradient', value: 'linear-gradient(90deg, #ff0000, #0000ff)' }),
    (s) => expect(s.backgroundImage).toBe('linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))')
  )
  // Half a gradient, or no gradient: nothing is applied and the field shows what was typed until it is left.
  for (const typed of ['linear-gradient(90deg, #ff', 'not a gradient', '']) {
    await gradient.fill(typed)
    await expect(gradient).toHaveValue(typed)
    expect((await rig.slideOnCanvas()).backgroundImage).toBe('linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))')
  }
  await gradient.blur()
  await expect(gradient).toHaveValue('linear-gradient(90deg, #ff0000, #0000ff)')
  // Pressing the kind already chosen leaves the gradient alone.
  await kindButton('Gradient').click()
  await expect(gradient).toHaveValue('linear-gradient(90deg, #ff0000, #0000ff)')
  expect((await rig.slideOnCanvas()).backgroundImage).toBe('linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))')

  // Solid again: black, then a colour.
  await bg(
    () => kindButton('Solid').click(),
    (b) => expect(b).toMatchObject({ type: 'solid', value: '#000000' }),
    (s) => {
      expect(rgba(s.backgroundColor)).toEqual([0, 0, 0, 1])
      expect(s.backgroundImage).toBe('none')
    }
  )

  // Image: the first picture in the library, filling the slide. Cover, Contain and Stretch are the slide's own CSS
  // background; Scale + Blur and Custom Fit are an element of their own over a black slide.
  const sizeOf: Record<string, string> = { cover: 'cover', contain: 'contain', fill: '100% 100%' }
  const pictureIs = (s: SlideProbe, asset: MediaAsset, fitName: string, where: string): void => {
    if (fitName === 'blur' || fitName === 'custom') {
      expect(s.media, `${fitName} on the ${where}`).toMatchObject({ tag: 'DIV', fit: fitName })
      expect(s.media!.src).toBe(assetUrl(asset))
      expect(s.backgroundImage).toBe('none')
    } else {
      expect(s.media, `${fitName} on the ${where}`).toBeNull()
      expect(s.backgroundImage).toContain(assetUrl(asset))
      expect(s.backgroundSize).toBe(sizeOf[fitName])
    }
  }
  // Media: pictures and videos are one choice, as on a layer, starting on the library's first picture.
  await bg(
    () => kindButton('Media').click(),
    (b) => {
      expect(b).toMatchObject({ type: 'image', fit: 'cover', dim: 0 })
      expect(b.assetId, 'Media started on no file').toBeTruthy()
    },
    () => undefined
  )
  await expect(kindButton('Media')).toHaveAttribute('aria-pressed', 'true')
  await expect(files).toHaveValue((await rig.savedSlide()).background.assetId!)
  const mediaNames = await files.locator('option').allTextContents()
  expect(mediaNames).toContain(pictureA.name)
  expect(mediaNames, 'the list offers no videos beside the pictures').toContain(clipA.name)
  expect(mediaNames).toContain(clipB.name)
  const firstAsset = pictureA
  const otherAsset = pictureB
  await bg(
    () => files.selectOption(otherAsset.id).then(() => undefined),
    (b) => expect(b).toMatchObject({ type: 'image', assetId: otherAsset.id, fit: 'cover' }),
    (s, where) => pictureIs(s, otherAsset, 'cover', where)
  )
  for (const value of ['contain', 'fill', 'blur', 'custom', 'cover']) {
    await bg(
      () => fit.selectOption(value).then(() => undefined),
      (b) => expect(b.fit).toBe(value),
      (s, where) => pictureIs(s, otherAsset, value, where)
    )
  }
  // Custom Fit on a background: the picture moved and scaled inside the slide.
  await fit.selectOption('custom')
  await bg(
    () => rig.pane.getByLabel('Scale (%)', { exact: true }).fill('200'),
    (b) => expect(b.crop).toEqual({ scale: 2, x: 0, y: 0 }),
    (s) => expect(s.media!.transform).toMatch(/^translate\(0%(, 0%)?\) scale\(2\)$/)
  )
  await bg(
    () => rig.pane.getByLabel('X (%)', { exact: true }).fill('-30'),
    (b) => expect(b.crop).toEqual({ scale: 2, x: -30, y: 0 }),
    (s) => expect(s.media!.transform).toMatch(/^translate\(-30%(, 0%)?\) scale\(2\)$/)
  )
  await rig.pane.locator('[data-crop-fields]').getByRole('button', { name: 'Reset', exact: true }).click()
  await bg(
    async () => undefined,
    (b) => expect(b.crop).toEqual({ scale: 1, x: 0, y: 0 }),
    (s) => expect(s.media!.transform).toMatch(/^translate\(0%(, 0%)?\) scale\(1\)$/)
  )
  await fit.selectOption('cover')

  // Dim: a black veil over the picture.
  await bg(
    () => dim.fill('40'),
    (b) => expect(b.dim).toBe(0.4),
    (s) => expect(s.dim).toBeCloseTo(0.4, 5)
  )
  await expect(rig.pane.getByText('40%', { exact: true })).toBeVisible()

  // Choose media...: the pick goes on the background, under the same veil.
  await chooseMedia(firstAsset)
  await bg(
    async () => undefined,
    (b) => expect(b).toMatchObject({ type: 'image', assetId: firstAsset.id, dim: 0.4 }),
    (s, where) => pictureIs(s, firstAsset, 'cover', where)
  )
  await expect(files).toHaveValue(firstAsset.id)

  // A clip from the same list makes it a video, playing and looping without sound, under the same veil.
  await files.selectOption(clipA.id)
  await expect.poll(async () => (await rig.slideOnCanvas()).media?.tag).toBe('VIDEO')
  await bg(
    async () => undefined,
    (b) => expect(b).toMatchObject({ type: 'video', assetId: clipA.id, loop: true, autoplay: true, muted: true, fit: 'cover', dim: 0.4 }),
    (s) => {
      expect(s.media!.video).toEqual({ autoplay: true, loop: true, muted: true })
      expect(s.dim).toBeCloseTo(0.4, 5)
    }
  )
  await bg(
    () => files.selectOption(clipB.id).then(() => undefined),
    (b) => expect(b).toMatchObject({ type: 'video', assetId: clipB.id }),
    (s) => expect(s.media!.src).toBe(assetUrl(clipB))
  )
  await chooseMedia(clipA)
  await bg(
    async () => undefined,
    (b) => expect(b).toMatchObject({ type: 'video', assetId: clipA.id }),
    (s) => expect(s.media!.src).toBe(assetUrl(clipA))
  )
  await bg(
    () => dim.fill('0'),
    (b) => expect(b.dim).toBe(0),
    (s) => expect(s.dim).toBeNull()
  )

  // How the background clip plays: Autoplay and Loop on as it was chosen, Play sound off, each its own switch.
  const bgAutoplay = rig.pane.getByLabel('Autoplay video')
  const bgLoop = rig.pane.getByLabel('Loop', { exact: true })
  const bgSound = rig.pane.getByLabel('Play sound')
  await expect(bgAutoplay).toBeChecked()
  await expect(bgLoop).toBeChecked()
  await expect(bgSound).not.toBeChecked()
  await bg(
    () => bgLoop.uncheck(),
    (b) => expect(b).toMatchObject({ type: 'video', loop: false, autoplay: true }),
    (s) => expect(s.media!.video).toMatchObject({ loop: false, autoplay: true })
  )
  await bg(
    () => bgAutoplay.uncheck(),
    (b) => expect(b).toMatchObject({ loop: false, autoplay: false }),
    (s) => expect(s.media!.video).toMatchObject({ loop: false, autoplay: false })
  )
  await bg(
    () => bgSound.check(),
    (b) => expect(b).toMatchObject({ muted: false, loop: false, autoplay: false }),
    (s, where) => expect(s.media!.video!.muted, `the ${where} video`).toBe(where === 'canvas')
  )
  await bg(
    async () => {
      await bgSound.uncheck()
      await bgAutoplay.check()
      await bgLoop.check()
    },
    (b) => expect(b).toMatchObject({ muted: true, loop: true, autoplay: true }),
    (s) => expect(s.media!.video).toEqual({ autoplay: true, loop: true, muted: true })
  )

  // The five presets, each a gradient of its own.
  const presets = rig.pane.locator('button[title="Apply preset background"]')
  await expect(presets).toHaveCount(5)
  for (let i = 0; i < 5; i += 1) {
    await bg(
      () => presets.nth(i).click(),
      (b) => expect(b).toMatchObject({ type: 'gradient', value: PRESET_BACKGROUNDS[i] }),
      (s, where) => {
        expect(s.backgroundImage, `preset ${i} on the ${where}`).toContain(PRESETS[i])
        expect(s.media).toBeNull()
      }
    )
  }
  await expect(kindButton('Gradient')).toHaveAttribute('aria-pressed', 'true')

  // Fill off leaves the slide transparent and the kinds disabled; on again brings back what it had.
  await expect(fill).toBeChecked()
  await bg(
    () => fill.uncheck(),
    (b) => expect(b).toMatchObject({ type: 'solid', value: 'transparent' }),
    (s, where) => {
      expect(s.backgroundImage).not.toContain(PRESETS[4])
      // The editor shows the nothing as a chequerboard; the audience gets no fill at all.
      if (where === 'output') {
        expect(rgba(s.backgroundColor)[3]).toBe(0)
        expect(s.backgroundImage).toBe('none')
      } else expect(s.backgroundImage).toContain('conic-gradient')
    }
  )
  for (const name of ['Solid', 'Gradient', 'Media']) await expect(kindButton(name)).toBeDisabled()
  await expect(colorHex).toHaveCount(0)
  await expect(gradient).toHaveCount(0)
  await bg(
    () => fill.check(),
    (b) => expect(b).toMatchObject({ type: 'gradient', value: PRESET_BACKGROUNDS[4] }),
    (s) => expect(s.backgroundImage).toContain(PRESETS[4])
  )
  for (const name of ['Solid', 'Gradient', 'Media']) await expect(kindButton(name)).toBeEnabled()

  // A slide that was never filled (what a theme writes) is unfilled here, and Fill gives it the first preset.
  await rig.pickSlide(1)
  await expect(fill).not.toBeChecked()
  for (const name of ['Solid', 'Gradient', 'Media']) await expect(kindButton(name)).toBeDisabled()
  await bg(
    () => fill.check(),
    (b) => expect(b).toMatchObject({ type: 'gradient', value: PRESET_BACKGROUNDS[0] }),
    (s) => expect(s.backgroundImage).toContain(PRESETS[0])
  )
  // And the first slide kept its own.
  expect((await rig.savedSlide(0)).background).toMatchObject({ type: 'gradient', value: PRESET_BACKGROUNDS[4] })
})

/* ------------------------------------------------- highlight colour, actions */

const HL_ITEM = `${P}-highlight`
const HT1 = `${P}-ht1`
const HT2 = `${P}-ht2`
const HT3 = `${P}-ht3`

/** The coloured phrases a text box paints: each span the box colours, with the colour it has. */
const phrasesOf = (page: Page, scope: string, id: string): Promise<Array<{ text: string; color: string }>> =>
  page.evaluate(
    ([sel, layer]) =>
      Array.from(document.querySelector(sel)!.querySelectorAll<HTMLElement>(`[data-slide-layer="${layer}"] span`))
        .filter((e) => e.style.color !== '')
        .map((e) => ({ text: e.textContent ?? '', color: getComputedStyle(e).color })),
    [scope, id]
  )

test('the Slide tab: highlight colour for the slide and the list of its actions', async () => {
  test.setTimeout(600_000)
  const actions = (...list: SlideAction[]): { actions: SlideAction[] } => ({ actions: list })
  await rig.putItem(HL_ITEM, `${P} Highlight`, [
    {
      ...slideOf(`${P}-hl0`, [
        textLayer(HT1, 'The Lord is my shepherd', { fontSize: 60 }, { rect: { x: 100, y: 100, w: 1700, h: 200 }, highlights: ['shepherd'] }),
        textLayer(HT2, 'Shepherd of the flock', { fontSize: 60 }, { rect: { x: 100, y: 400, w: 1700, h: 200 }, highlights: ['flock'] })
      ]),
      ...actions(
        { id: `${P}-a1`, kind: 'clear', target: 'media' },
        { id: `${P}-a2`, kind: 'clear', target: 'props' },
        { id: `${P}-a3`, kind: 'stage-message', text: 'Welcome' },
        { id: `${P}-a4`, kind: 'timer', op: 'pause' }
      )
    },
    slideOf(`${P}-hl1`, [textLayer(HT3, 'No marked words here', { fontSize: 60 }, { rect: { x: 100, y: 100, w: 1700, h: 200 } })]),
    {
      ...slideOf(`${P}-hl2`, [shapeLayer(`${P}-hs`, 'rectangle', { x: 100, y: 100, w: 400, h: 200 })]),
      ...actions({ id: `${P}-a5`, kind: 'clear', target: 'all' })
    }
  ])
  await rig.openEditor(HL_ITEM)
  await rig.tab('Slide')
  const note = rig.pane.getByText('No highlighted phrases on this slide', { exact: true })
  const hex = hexField('Highlight color')

  // A slide with marked phrases: no note, and the colour they have now.
  await expect(note).toHaveCount(0)
  const startColor = await hex.inputValue()
  expect(startColor).toMatch(/^#[0-9a-f]{6}$/i)
  await rig.push()
  for (const [layer, phrase] of [[HT1, 'shepherd'], [HT2, 'flock']] as const) {
    expect((await phrasesOf(rig.page, CANVAS, layer)).map((p) => p.text.toLowerCase())).toEqual([phrase])
    expect((await phrasesOf(rig.out, OUTPUT, layer)).map((p) => p.text.toLowerCase())).toEqual([phrase])
  }

  /** Both boxes' marked phrases, on the canvas and then (after Save) on the output and in the saved slide. */
  const colouredWith = async (want: [number, number, number, number], saved: string): Promise<void> => {
    for (const layer of [HT1, HT2]) {
      await expect.poll(async () => rgba((await phrasesOf(rig.page, CANVAS, layer))[0].color), { timeout: 5_000 }).toEqual(want)
    }
    await rig.push()
    for (const layer of [HT1, HT2]) {
      expect(rgba((await phrasesOf(rig.out, OUTPUT, layer))[0].color), `${layer} on the output`).toEqual(want)
      expect(((await rig.savedLayer(layer)) as TextLayer).style.highlightColor, `${layer} saved`).toBe(saved)
    }
  }
  await hex.fill('#ff0000')
  await colouredWith([255, 0, 0, 1], '#ff0000')
  await swatch('Highlight color').fill('#00cc66')
  await colouredWith([0, 204, 102, 1], '#00cc66')
  // Half a colour changes nothing.
  await hex.fill('#0')
  await expect(hex).toHaveValue('#0')
  expect(rgba((await phrasesOf(rig.page, CANVAS, HT1))[0].color)).toEqual([0, 204, 102, 1])
  await hex.fill('#3366ff')
  await colouredWith([51, 102, 255, 1], '#3366ff')

  // The colour is the slide's: its other boxes take it, and the next slide keeps its own. With no marked phrases the note says so.
  await rig.pickSlide(1)
  await expect(note).toBeVisible()
  await expect(hex).toHaveValue(startColor)
  await hex.fill('#aa00aa')
  await rig.save()
  expect(((await rig.savedLayer(HT3, 1)) as TextLayer).style.highlightColor).toBe('#aa00aa')
  expect(((await rig.savedLayer(HT1, 0)) as TextLayer).style.highlightColor).toBe('#3366ff')

  // A slide without a text box still shows the field; it has nothing to colour.
  await rig.pickSlide(2)
  await expect(note).toBeVisible()
  await expect(hex).toBeVisible()
  await rig.pickSlide(0)

  /* ------------------------------------------------------------ actions */

  const list = rig.pane.locator('[data-slide-actions-list]')
  const rows = list.locator('span[title]')
  const removeAll = list.getByRole('button', { name: 'Remove all', exact: true })
  const remove = (label: string) => list.getByRole('button', { name: `Remove ${label}`, exact: true })
  await expect(rows).toHaveText(['Clear media', 'Clear props', 'Stage message “Welcome”', 'Pause timer'])

  // × takes one action off, in place; the others keep their order.
  await remove('Clear props').click()
  await expect(rows).toHaveText(['Clear media', 'Stage message “Welcome”', 'Pause timer'])

  // Ctrl+Z puts it back, in its place.
  await rig.page.keyboard.press('ControlOrMeta+z')
  await expect(rows).toHaveText(['Clear media', 'Clear props', 'Stage message “Welcome”', 'Pause timer'])
  await remove('Clear props').click()
  await rig.save()
  expect((await rig.savedSlide(0)).actions?.map((a) => a.id)).toEqual([`${P}-a1`, `${P}-a3`, `${P}-a4`])
  await remove('Clear media').click()
  await expect(rows).toHaveText(['Stage message “Welcome”', 'Pause timer'])

  // Remove all empties the list, and the saved slide then has no actions at all.
  await expect(removeAll).toBeVisible()
  await removeAll.click()
  await expect(rows).toHaveCount(0)
  await expect(list.getByText('None', { exact: true })).toBeVisible()
  await expect(removeAll).toHaveCount(0)
  await rig.save()
  const bare = await rig.savedSlide(0)
  expect('actions' in bare).toBe(false)
  expect(bare.layers).toHaveLength(2)

  // A slide with none says so; one with a single action has × but no Remove all.
  await rig.pickSlide(1)
  await expect(list.getByText('None', { exact: true })).toBeVisible()
  await expect(removeAll).toHaveCount(0)
  await rig.pickSlide(2)
  await expect(rows).toHaveText(['Clear all'])
  await expect(removeAll).toHaveCount(0)
  await remove('Clear all').click()
  await expect(list.getByText('None', { exact: true })).toBeVisible()
  await rig.save()
  expect('actions' in (await rig.savedSlide(2))).toBe(false)
})

/* ------------------------------------------------------------- transitions */

const TR_ITEM = `${P}-transition`

test('the slide transition: Animations and the slide menu set the kind and the length, and the output plays them', async () => {
  test.setTimeout(600_000)
  const box = (id: string) => shapeLayer(id, 'rectangle', { x: 760, y: 440, w: 400, h: 200 })
  await rig.putItem(TR_ITEM, `${P} Transition`, [
    { ...slideOf(`${P}-tr0`, [box(`${P}-trb0`)]), transition: { kind: 'none', duration: 480 } },
    { ...slideOf(`${P}-tr1`, [box(`${P}-trb1`)]), transition: { kind: 'fade', duration: 220 } }
  ])
  await rig.openEditor(TR_ITEM)

  const animations = rig.page.getByRole('button', { name: 'Animations', exact: true })
  const heading = rig.page.getByText('Slide transition', { exact: true })
  const popover = heading.locator('..')
  const kindButton = (label: string) => popover.getByRole('button', { name: label, exact: true })
  const length = rig.page.getByLabel('Transition duration')
  const openPopover = async (): Promise<void> => {
    if (!(await heading.isVisible())) await animations.click()
    await expect(heading).toBeVisible()
  }
  /*
   * What the audience window plays when the saved slide goes live, from a
   * clear screen, and what the app reads as the program's transition. Slide
   * and Zoom move the whole slide; a Fade fades in what changes
   * (components/slide/handover.ts) — from nothing, all of it — so what is
   * read is the first animation that starts on the slide.
   */
  const pushFresh = async (): Promise<void> => {
    await invoke(rig.page, 'program:clear')
    await rig.out.evaluate(() => {
      const w = window as unknown as { __played?: Array<{ name: string; duration: string }>; __listening?: boolean }
      w.__played = []
      if (w.__listening) return
      w.__listening = true
      document.addEventListener(
        'animationstart',
        (e) => {
          const t = e.target as HTMLElement
          if (!t.closest('[data-program-content]') || e.animationName === 'programFadeOut') return
          w.__played?.push({ name: e.animationName, duration: getComputedStyle(t).animationDuration })
        },
        true
      )
    })
    await rig.push()
  }
  const played = async (): Promise<{ name: string; duration: string; state: { kind: string; duration: number } }> => {
    await rig.out.waitForTimeout(200)
    const css = await rig.out.evaluate(
      () => (window as unknown as { __played?: Array<{ name: string; duration: string }> }).__played?.[0] ?? { name: 'none', duration: '0s' }
    )
    const state = await invoke<{ transition: { kind: string; duration: number } }>(rig.page, 'program:state')
    return { ...css, state: state.transition }
  }
  const ANIMATION = { none: 'none', fade: 'programFade', slide: 'programSlide', zoom: 'programZoom' } as const

  // The slide starts with its own: None, 480 ms.
  await openPopover()
  await expect(popover.getByText('480ms', { exact: true })).toBeVisible()
  await expect(length).toHaveValue('480')
  await expect(kindButton('None')).toHaveClass(/groupBtnOn/)

  // Each kind: saved on the slide, read back by the program, and played by the window at the slide's own length.
  for (const [label, kind] of [['Fade', 'fade'], ['Slide', 'slide'], ['Zoom', 'zoom'], ['None', 'none']] as const) {
    await kindButton(label).click()
    await expect(kindButton(label)).toHaveClass(/groupBtnOn/)
    await pushFresh()
    expect((await rig.savedSlide()).transition, label).toEqual({ kind, duration: 480 })
    const p = await played()
    expect(p.name, `${label} plays ${ANIMATION[kind]}`).toBe(ANIMATION[kind])
    if (kind !== 'none') expect(p.duration, `${label} length`).toBe('0.48s')
    expect(p.state).toEqual({ kind, duration: 480 })
    await openPopover()
  }

  // The length: any step of the slider, the number beside it, and what the window plays; none at zero.
  await kindButton('Fade').click()
  for (const ms of [900, 1500, 20]) {
    await length.fill(String(ms))
    await expect(popover.getByText(`${ms}ms`, { exact: true })).toBeVisible()
    await pushFresh()
    expect((await rig.savedSlide()).transition).toEqual({ kind: 'fade', duration: ms })
    const p = await played()
    expect(p.name).toBe('programFade')
    expect(p.duration).toBe(`${ms / 1000}s`)
    expect(p.state).toEqual({ kind: 'fade', duration: ms })
    await openPopover()
  }
  await length.fill('0')
  await pushFresh()
  expect((await rig.savedSlide()).transition).toEqual({ kind: 'fade', duration: 0 })
  expect((await played()).name).toBe('none')
  await openPopover()

  // A run of slider moves is one step: one Undo takes the whole run back.
  await length.fill('300')
  await length.fill('360')
  await length.fill('420')
  await expect(popover.getByText('420ms', { exact: true })).toBeVisible()
  await rig.page.getByRole('button', { name: 'Undo', exact: true }).click()
  await openPopover()
  await expect(length).toHaveValue('0')
  await expect(popover.getByText('0ms', { exact: true })).toBeVisible()
  await length.fill('480')
  await rig.page.keyboard.press('Escape')

  // The slide menu: Transition lists the kinds with the slide's own ticked, and a pick changes only that slide's kind.
  await rig.pickSlide(1)
  const row = rig.page.locator('[class*="slidesScroll"] > [class*="slideRow"]').nth(1)
  await row.click({ button: 'right' })
  await rig.page.waitForSelector('[role="menu"]', { timeout: 4_000 })
  await rig.page.getByRole('menuitem', { name: /^Transition/ }).hover()
  const entry = (label: string) => rig.page.getByRole('menu', { name: 'Transition' }).getByRole('menuitemcheckbox', { name: new RegExp(`^${label}`) })
  await expect(entry('Fade')).toContainText('✓')
  for (const other of ['None', 'Slide', 'Zoom']) await expect(entry(other)).not.toContainText('✓')
  await entry('Zoom').click()
  await expect(rig.page.locator('[role="menu"]')).toHaveCount(0)
  await pushFresh()
  expect((await rig.savedSlide(1)).transition).toEqual({ kind: 'zoom', duration: 220 })
  expect((await rig.savedSlide(0)).transition).toEqual({ kind: 'fade', duration: 480 })
  const zoom = await played()
  expect(zoom.name).toBe('programZoom')
  expect(zoom.duration).toBe('0.22s')
  expect(zoom.state).toEqual({ kind: 'zoom', duration: 220 })

  // Animations shows the slide in view: this one is Zoom at 220 ms, the other Fade at 480.
  await openPopover()
  await expect(kindButton('Zoom')).toHaveClass(/groupBtnOn/)
  await expect(length).toHaveValue('220')
  await rig.page.keyboard.press('Escape')
  await rig.pickSlide(0)
  await openPopover()
  await expect(kindButton('Fade')).toHaveClass(/groupBtnOn/)
  await expect(length).toHaveValue('480')
})

/* ------------------------------------------------------ tabs and Canvas tab */

const CV_ITEM = `${P}-canvas`
const CVT = `${P}-cvt`
const CVS = `${P}-cvs`

test('the inspector tabs and the Canvas tab: size, safe-area guides and snap to grid', async () => {
  test.setTimeout(600_000)
  const start: Rect = { x: 1003, y: 401, w: 300, h: 200 }
  await rig.putItem(CV_ITEM, `${P} Canvas`, [
    slideOf(`${P}-cv0`, [
      textLayer(CVT, 'Canvas tab', { fontSize: 60 }, { rect: { x: 100, y: 100, w: 700, h: 200 } }),
      shapeLayer(CVS, 'rectangle', start)
    ])
  ])
  await rig.openEditor(CV_ITEM)

  /* ------------------------------------------------------------- the five tabs */

  const tabs = ['Text', 'Layer', 'Slide', 'HTML', 'Canvas'] as const
  const marker: Record<(typeof tabs)[number], () => Promise<void>> = {
    Text: () => expect(rig.pane.getByLabel('Font size', { exact: true })).toBeVisible(),
    Layer: () => expect(rig.pane.getByLabel('Layer opacity', { exact: true })).toBeVisible(),
    Slide: () => expect(rig.pane.getByLabel('Fill', { exact: true })).toBeVisible(),
    HTML: () => expect(rig.pane.getByText('No HTML layer selected', { exact: true })).toBeVisible(),
    Canvas: () => expect(rig.pane.getByLabel('Snap to grid')).toBeVisible()
  }
  await rig.select(CVT)
  for (const name of tabs) {
    // The bar keeps its height however tall the panel under it is (it once shrank to a line on Text).
    const bar = (await rig.page.getByRole('button', { name: 'Text', exact: true }).locator('..').boundingBox())!
    expect(bar.height, `tab bar on ${name}`).toBeGreaterThanOrEqual(26)
    await rig.tab(name)
    for (const other of tabs) {
      await expect(rig.page.getByRole('button', { name: other, exact: true })).toHaveAttribute(
        'aria-pressed',
        other === name ? 'true' : 'false'
      )
    }
    await marker[name]()
  }
  // Picking a layer brings the tab for what it is: Text for words, Layer for a shape.
  await rig.select(CVS)
  await expect(rig.page.getByRole('button', { name: 'Layer', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await rig.select(CVT)
  await expect(rig.page.getByRole('button', { name: 'Text', exact: true })).toHaveAttribute('aria-pressed', 'true')

  /* ----------------------------------------------------------------- Canvas tab */

  await rig.tab('Canvas')
  const safe = rig.pane.getByLabel('Show safe-area guides')
  const snap = rig.pane.getByLabel('Snap to grid')
  const dims = rig.page.locator('span[title="Canvas size"]')
  const frame = rig.page.locator('[class*="frameClip"]').first()
  const guides = (): Promise<{ safe: number; grid: number; outputArea: number }> =>
    rig.page.evaluate(() => {
      const layer = document.querySelector('[class*="overlayLayer"]')
      const safeBoxes = Array.from(layer?.querySelectorAll<HTMLElement>(':scope > div') ?? []).filter((d) => {
        const cs = getComputedStyle(d)
        return cs.borderTopStyle === 'dashed' && cs.borderTopColor === 'rgba(255, 255, 255, 0.15)'
      })
      return {
        safe: safeBoxes.length,
        grid: document.querySelectorAll('[class*="gridOverlay"]').length,
        outputArea: document.querySelectorAll('[title="16:9 output area"]').length
      }
    })

  // The canvas is the slide every screen shows: 16:9 at 1920×1080, with no other size to choose.
  await expect(rig.pane.getByText('Canvas size')).toHaveCount(0)
  await expect(dims).toHaveText('1920×1080')
  const b = (await frame.boundingBox())!
  near(b.width / b.height, 16 / 9, 0.01)
  expect((await guides()).outputArea, 'the 16:9 slide fills the frame').toBe(0)
  await rig.show()
  boxIs(await rig.onOutput(CVS), start)

  // Safe-area guides: a dashed frame inset 6% on every side, on or off.
  await expect(safe).toBeChecked()
  expect((await guides()).safe).toBe(1)
  await safe.uncheck()
  await expect.poll(async () => (await guides()).safe).toBe(0)
  await safe.check()
  await expect.poll(async () => (await guides()).safe).toBe(1)
  const inner = await rig.page.evaluate(() => {
    const layer = document.querySelector('[class*="overlayLayer"]')!
    const d = Array.from(layer.querySelectorAll<HTMLElement>(':scope > div')).find(
      (e) => getComputedStyle(e).borderTopStyle === 'dashed' && getComputedStyle(e).borderTopColor === 'rgba(255, 255, 255, 0.15)'
    )!
    const f = document.querySelector('[class*="frameClip"]')!.getBoundingClientRect()
    const r = d.getBoundingClientRect()
    return { w: r.width / f.width, h: r.height / f.height, left: (r.left - f.left) / f.width, top: (r.top - f.top) / f.height }
  })
  near(inner.w, 0.88, 0.01)
  near(inner.h, 0.88, 0.01)
  near(inner.left, 0.06, 0.01)
  near(inner.top, 0.06, 0.01)
  // Guides are for the editor only: the output holds no frame of them.
  expect(await rig.out.locator(`${OUTPUT} [style*="dashed"]`).count()).toBe(0)

  // Snap to grid: a grid over the slide, the arrow keys in steps of 10 (Shift 100), and a dragged layer on the grid.
  const place = async (): Promise<Rect> => {
    await rig.save()
    return (await rig.savedLayer(CVS)).rect
  }
  await expect(snap).toBeChecked()
  expect((await guides()).grid).toBe(1)
  await rig.select(CVS)
  await rig.page.keyboard.press('ArrowRight')
  await rig.page.keyboard.press('ArrowDown')
  expect(await place()).toEqual({ ...start, x: start.x + 10, y: start.y + 10 })
  await rig.page.keyboard.press('Shift+ArrowLeft')
  expect((await place()).x).toBe(start.x + 10 - 100)
  await rig.page.keyboard.press('Shift+ArrowRight')

  const drag = async (dxUnits: number, dyUnits: number): Promise<Rect> => {
    const probe = await rig.onCanvas(CVS)
    const box = (await rig.page.locator(`${CANVAS} [data-slide-layer="${CVS}"]`).boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await rig.page.mouse.move(x, y)
    await rig.page.mouse.down()
    for (let i = 1; i <= 8; i += 1) {
      await rig.page.mouse.move(x + (dxUnits * probe.unit * i) / 8, y + (dyUnits * probe.unit * i) / 8)
    }
    await rig.page.mouse.up()
    return place()
  }
  const before = await place()
  const snapped = await drag(119, 61)
  expect(snapped.x % 10, `x ${snapped.x} is on the grid`).toBe(0)
  expect(snapped.y % 10, `y ${snapped.y} is on the grid`).toBe(0)
  near(snapped.x, before.x + 119, 6)
  near(snapped.y, before.y + 61, 6)
  boxIs(await rig.onCanvas(CVS), snapped)

  // Off: no grid, single steps, and the layer lands where it is dropped.
  await rig.tab('Canvas')
  await snap.uncheck()
  // And no guides: dropped near the slide's middle, it would land on it.
  const objects = rig.pane.getByLabel('Snap to slide and objects')
  await objects.uncheck()
  await expect.poll(async () => (await guides()).grid).toBe(0)
  await rig.select(CVS)
  const free = await place()
  await rig.page.keyboard.press('ArrowRight')
  await rig.page.keyboard.press('ArrowDown')
  expect(await place()).toEqual({ ...free, x: free.x + 1, y: free.y + 1 })
  await rig.page.keyboard.press('Shift+ArrowRight')
  expect((await place()).x).toBe(free.x + 1 + 10)
  const dropped = await place()
  const loose = await drag(119, 61)
  near(loose.x, dropped.x + 119, 2)
  near(loose.y, dropped.y + 61, 2)
  expect(loose.x % 10 !== 0 || loose.y % 10 !== 0, `dropped at ${loose.x}, ${loose.y} is not on the grid`).toBe(true)
  await rig.push()
  boxIs(await rig.onOutput(CVS), loose)

  // The three choices are kept; put them back to what a new editor has.
  await rig.openEditor(CV_ITEM)
  await rig.tab('Canvas')
  await expect(snap).not.toBeChecked()
  await expect(objects).not.toBeChecked()
  await expect(safe).toBeChecked()
  await snap.check()
  await objects.check()
  await expect.poll(async () => (await guides()).grid).toBe(1)
})

/* ------------------------------------------------------------ undo coalescing */

const UN_ITEM = `${P}-undo`
const UNS = `${P}-uns`
const UNT = `${P}-unt`

test('a run of colour, gradient, dim, stroke, radius and opacity changes is one step to undo and redo', async () => {
  test.setTimeout(600_000)
  await rig.putItem(UN_ITEM, `${P} Undo`, [
    slideOf(`${P}-un0`, [
      shapeLayer(UNS, 'rounded', { x: 700, y: 300, w: 500, h: 300 }, { stroke: { width: 3, color: '#ffffff' }, radius: 20 }),
      textLayer(UNT, 'Undo a run', { fontSize: 60 }, { rect: { x: 100, y: 800, w: 900, h: 150 } })
    ])
  ])
  await rig.openEditor(UN_ITEM)
  const undo = rig.page.getByRole('button', { name: 'Undo', exact: true })
  const redo = rig.page.getByRole('button', { name: 'Redo', exact: true })
  const sliderLabel = (text: string) => rig.pane.getByText(text, { exact: true })

  /** Runs `burst`, then one Undo must take all of it back to `before` and one Redo bring it forward to `after`. */
  const asOneStep = async (
    what: string,
    burst: () => Promise<void>,
    read: () => Promise<string>,
    before: string,
    after: string
  ): Promise<void> => {
    await expect.poll(read, { message: `${what} starts at ${before}` }).toBe(before)
    await burst()
    await expect.poll(read, { message: `${what} ends at ${after}` }).toBe(after)
    await undo.click()
    await expect.poll(read, { message: `one Undo takes ${what} back` }).toBe(before)
    await redo.click()
    await expect.poll(read, { message: `one Redo puts ${what} back` }).toBe(after)
  }

  /* ------------------------------------------------------------ the slide */

  await rig.tab('Slide')
  const kindButton = (name: string) => rig.pane.getByRole('button', { name, exact: true })
  await asOneStep(
    'the background colour',
    async () => {
      for (const hex of ['#111111', '#222222', '#333333']) await swatch('Background color').fill(hex)
    },
    () => hexField('Background color').inputValue(),
    '#101820',
    '#333333'
  )

  await kindButton('Gradient').click()
  const gradient = rig.pane.getByLabel('CSS gradient')
  const runs = ['linear-gradient(#111111,#222222)', 'linear-gradient(#aa0000,#00aa00)', 'linear-gradient(#0000aa,#aaaa00)']
  await asOneStep(
    'the gradient',
    async () => {
      for (const css of runs) await gradient.fill(css)
    },
    () => rig.pane.getByLabel('CSS gradient').inputValue(),
    PRESET_BACKGROUNDS[0],
    runs[2]
  )

  await kindButton('Media').click()
  const dim = (): Promise<string> => rig.pane.getByLabel('Background dim').inputValue()
  await asOneStep(
    'the background dim',
    async () => {
      for (const n of ['20', '40', '60']) await rig.pane.getByLabel('Background dim').fill(n)
    },
    dim,
    '0',
    '60'
  )
  await expect(sliderLabel('60%')).toBeVisible()

  /* ----------------------------------------------------------- the layers */

  await rig.select(UNS)
  await rig.tab('Layer')
  const shape = (): Promise<LayerProbe> => rig.onCanvas(UNS)
  await asOneStep(
    'the stroke colour',
    async () => {
      for (const hex of ['#ff0000', '#00ff00', '#0000ff']) await hexField('Stroke color').fill(hex)
    },
    () => hexField('Stroke color').inputValue(),
    '#ffffff',
    '#0000ff'
  )
  expect(rgba((await shape()).shape!.borderTopColor)).toEqual([0, 0, 255, 1])

  await asOneStep(
    'the stroke width',
    // Typed digit by digit, the field applies 1, 12 and 125 on the way: one step.
    () => rig.type(rig.pane.getByLabel('Stroke width'), '125'),
    () => rig.pane.getByLabel('Stroke width').inputValue(),
    '3',
    '125'
  )
  near(parseFloat((await shape()).shape!.borderTopWidth), 125 * (await shape()).unit, 1)

  await asOneStep(
    'the corner radius',
    () => rig.type(rig.pane.getByLabel('Corner radius', { exact: true }), '160'),
    () => rig.pane.getByLabel('Corner radius', { exact: true }).inputValue(),
    '20',
    '160'
  )
  near(parseFloat((await shape()).shape!.borderRadius), 160 * (await shape()).unit, 1)

  await asOneStep(
    'the fill colour',
    async () => {
      for (const hex of ['#aa0000', '#bb0000', '#cc0000']) await swatch('Fill color').fill(hex)
    },
    () => hexField('Fill color').inputValue(),
    '#3b82f6',
    '#cc0000'
  )
  expect(rgba((await shape()).shape!.background)).toEqual([204, 0, 0, 1])

  await asOneStep(
    'the layer opacity',
    async () => {
      for (const n of ['80', '60', '40']) await rig.pane.getByLabel('Layer opacity').fill(n)
    },
    () => rig.pane.getByLabel('Layer opacity').inputValue(),
    '100',
    '40'
  )
  near(parseFloat((await shape()).wrap.opacity), 0.4, 0.001)

  // Different controls are different steps: the last change alone is undone.
  await undo.click()
  await expect.poll(() => rig.pane.getByLabel('Layer opacity').inputValue()).toBe('100')
  await expect(hexField('Fill color')).toHaveValue('#cc0000')
  await redo.click()

  await rig.select(UNT)
  await rig.tab('Text')
  await asOneStep(
    'the text colour',
    async () => {
      for (const hex of ['#112233', '#223344', '#334455']) await swatch('Text color').fill(hex)
    },
    () => hexField('Text color').inputValue(),
    '#ffffff',
    '#334455'
  )

  // What is left after all of it is what Save writes.
  await rig.save()
  const sh = (await rig.savedLayer(UNS)) as ShapeLayer
  expect(sh).toMatchObject({ fill: '#cc0000', opacity: 0.4, radius: 160, stroke: { width: 125, color: '#0000ff' } })
  expect(((await rig.savedLayer(UNT)) as TextLayer).style.color).toBe('#334455')
  expect((await rig.savedSlide()).background).toMatchObject({ type: 'image', dim: 0.6 })
})

/* ----------------------------------------------------- layer entrances */

const EN_ITEM = `${P}-entrance`
const EN = { none: `${P}-en0`, fade: `${P}-en1`, rise: `${P}-en2`, zoom: `${P}-en3` } as const

/** One frame of a layer's wrapper: when, how opaque, and where it was painted. */
interface Frame {
  t: number
  opacity: number
  left: number
  top: number
  width: number
}

/** Starts sampling every layer under `scope` on `page`; `stopWatching` returns the frames per layer. */
/** As startWatching, but measuring the layer as painted, entrance and all (the screens animate an inner element). */
const startEntranceWatch = (page: Page, scope: string, ids: readonly string[]): Promise<void> =>
  page.evaluate(
    ([sel, list]) => {
      const rows: Record<string, Frame[]> = Object.fromEntries((list as string[]).map((id) => [id, []]))
      const sample = (): void => {
        const root = document.querySelector(sel as string)
        for (const id of list as string[]) {
          const wrap = root?.querySelector<HTMLElement>(`[data-slide-layer="${id}"]`)
          if (!wrap) continue
          const inner = wrap.querySelector<HTMLElement>('[data-layer-entrance]')
          const painted = (inner ?? wrap).getBoundingClientRect()
          const base = wrap.getBoundingClientRect()
          const c = getComputedStyle(wrap)
          rows[id].push({
            t: performance.now(),
            opacity: parseFloat(c.opacity) * (inner ? parseFloat(getComputedStyle(inner).opacity) : 1),
            left: parseFloat(c.left) + (painted.left - base.left),
            top: parseFloat(c.top) + (painted.top - base.top),
            width: painted.width
          })
        }
      }
      const timer = window.setInterval(sample, 16)
      ;(window as unknown as { __watch: unknown }).__watch = { rows, timer }
      sample()
    },
    [scope, ids] as const
  )

const startWatching = (page: Page, scope: string, ids: readonly string[]): Promise<void> =>
  page.evaluate(
    ([sel, list]) => {
      const rows: Record<string, Frame[]> = Object.fromEntries((list as string[]).map((id) => [id, []]))
      const sample = (): void => {
        const root = document.querySelector(sel as string)
        for (const id of list as string[]) {
          const wrap = root?.querySelector<HTMLElement>(`[data-slide-layer="${id}"]`)
          if (!wrap) continue
          const c = getComputedStyle(wrap)
          rows[id].push({
            t: performance.now(),
            opacity: parseFloat(c.opacity),
            left: parseFloat(c.left),
            top: parseFloat(c.top),
            width: parseFloat(c.width)
          })
        }
      }
      const timer = window.setInterval(sample, 16)
      ;(window as unknown as { __watch: unknown }).__watch = { rows, timer }
      sample()
    },
    [scope, ids] as const
  )

const stopWatching = (page: Page): Promise<Record<string, Frame[]>> =>
  page.evaluate(() => {
    const w = (window as unknown as { __watch: { rows: Record<string, Frame[]>; timer: number } }).__watch
    window.clearInterval(w.timer)
    return w.rows
  })

test('the Animations popover: a layer entrance is chosen per layer, kept with it, and played on the screens; Play entrance shows it in the editor', async () => {
  test.setTimeout(600_000)
  const at = (x: number) => ({ x, y: 400, w: 300, h: 200 })
  await rig.putItem(EN_ITEM, `${P} Entrance`, [
    slideOf(`${P}-en`, [
      shapeLayer(EN.none, 'rectangle', at(100)),
      shapeLayer(EN.fade, 'rectangle', at(500)),
      shapeLayer(EN.rise, 'rectangle', at(900)),
      shapeLayer(EN.zoom, 'rectangle', at(1300))
    ])
  ])
  await rig.openEditor(EN_ITEM)
  await rig.push()
  const ids = Object.values(EN)
  const rest: Record<string, LayerProbe['wrap']> = {}
  const restOut: Record<string, LayerProbe['wrap']> = {}
  for (const id of ids) {
    rest[id] = (await rig.onCanvas(id)).wrap
    restOut[id] = (await rig.onOutput(id)).wrap
  }

  const animations = rig.page.getByRole('button', { name: 'Animations', exact: true })
  await animations.click()
  const heading = rig.page.getByText('Layer animations', { exact: true })
  await expect(heading).toBeVisible()
  /** The layer's entrance: its row in the popover's list picked, then the effect shown for it. */
  const entrance = async (id: string) => {
    await rig.page.locator('[data-motion-panel] [role="option"]').filter({ hasText: id }).click()
    return rig.page.getByTitle(`Entrance for ${id}`, { exact: true })
  }
  const playButton = rig.page.getByRole('button', { name: 'Play entrance' })
  await expect(rig.page.getByText('Played on the screens as the slide comes up and goes', { exact: true })).toBeVisible()

  // One choice per layer, every layer starting on None, and the effects offered.
  for (const id of ids) {
    await expect(await entrance(id)).toHaveValue('none')
    expect(await (await entrance(id)).locator('option').allTextContents()).toEqual(['None', 'Fade', 'Rise', 'Drop', 'Slide', 'Wipe', 'Grow', 'Zoom', 'Scale', 'Pop', 'Turn', 'Blur', 'Flicker'])
  }
  await (await entrance(EN.fade)).selectOption({ label: 'Fade' })
  await (await entrance(EN.rise)).selectOption({ label: 'Rise' })
  await (await entrance(EN.zoom)).selectOption({ label: 'Zoom' })
  await expect(await entrance(EN.fade)).toHaveValue('fade')
  await expect(await entrance(EN.rise)).toHaveValue('rise')
  await expect(await entrance(EN.zoom)).toHaveValue('zoom')

  // A choice is the layer's own: an unsaved change, and Undo takes it back.
  await expect(rig.page.getByText('Unsaved changes', { exact: true })).toBeVisible()
  await expect(rig.page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  const before = JSON.stringify(await rig.savedSlide())

  /** Plays the preview once and returns what the canvas and the output painted while it ran. */
  const play = async (): Promise<{ canvas: Record<string, Frame[]>; output: Record<string, Frame[]> }> => {
    await startEntranceWatch(rig.page, CANVAS, ids)
    await startWatching(rig.out, OUTPUT, ids)
    await playButton.click()
    await rig.page.waitForTimeout(1_300)
    return { canvas: await stopWatching(rig.page), output: await stopWatching(rig.out) }
  }
  const range = (frames: Frame[], pick: (f: Frame) => number): [number, number] => {
    const all = frames.map(pick)
    return [Math.min(...all), Math.max(...all)]
  }
  /** The first moment a layer is fully painted for good, counted from the first frame of the run. */
  const settledAt = (frames: Frame[], t0: number): number => {
    let i = frames.length - 1
    while (i > 0 && frames[i - 1].opacity > 0.995) i -= 1
    return frames[i].t - t0
  }

  const run = await play()
  for (const id of ids) expect(run.canvas[id].length, `${id} sampled on the canvas`).toBeGreaterThan(20)
  const unit = rest[EN.none].width / 300
  const t0 = run.canvas[EN.none][0].t
  const [fadeMin] = range(run.canvas[EN.fade], (f) => f.opacity)
  const [riseMin] = range(run.canvas[EN.rise], (f) => f.opacity)
  const [zoomMin] = range(run.canvas[EN.zoom], (f) => f.opacity)

  // None does nothing: the same opacity and place in every frame.
  for (const f of run.canvas[EN.none]) {
    near(f.opacity, 1, 0.001)
    near(f.top, rest[EN.none].top, 0.5)
    near(f.width, rest[EN.none].width, 0.5)
  }
  // Fade in starts clear and ends opaque, without moving.
  expect(fadeMin, 'Fade in starts nearly clear').toBeLessThan(0.5)
  for (const f of run.canvas[EN.fade]) {
    near(f.top, rest[EN.fade].top, 0.5)
    near(f.width, rest[EN.fade].width, 0.5)
  }
  // Rise also starts clear, and starts lower than it ends.
  expect(riseMin, 'Rise starts nearly clear').toBeLessThan(0.5)
  const [, riseLowest] = range(run.canvas[EN.rise], (f) => f.top)
  expect(riseLowest - rest[EN.rise].top, 'Rise starts lower').toBeGreaterThan(20 * unit)
  for (const f of run.canvas[EN.rise]) near(f.width, rest[EN.rise].width, 0.5)
  // Zoom starts nearly clear and small, around the same centre.
  expect(zoomMin, 'Zoom starts nearly clear').toBeLessThan(0.5)
  const [zoomNarrowest] = range(run.canvas[EN.zoom], (f) => f.width)
  expect(zoomNarrowest, 'Zoom starts smaller').toBeLessThan(rest[EN.zoom].width * 0.92)
  for (const f of run.canvas[EN.zoom]) near(f.left + f.width / 2, rest[EN.zoom].left + rest[EN.zoom].width / 2, 1)
  // Every layer ends where it rests, and the later layers wait for the earlier: the fourth finishes last.
  for (const id of ids) {
    const end = run.canvas[id][run.canvas[id].length - 1]
    near(end.opacity, 1, 0.001)
    near(end.top, rest[id].top, 0.5)
    near(end.width, rest[id].width, 0.5)
  }
  expect(settledAt(run.canvas[EN.zoom], t0)).toBeGreaterThan(settledAt(run.canvas[EN.fade], t0) + 100)

  // The preview is the editor's: the audience window paints the same in every frame of it.
  for (const id of ids) {
    expect(run.output[id].length, `${id} sampled on the output`).toBeGreaterThan(5)
    for (const f of run.output[id]) {
      near(f.opacity, 1, 0.001)
      near(f.top, restOut[id].top, 0.5)
      near(f.width, restOut[id].width, 0.5)
    }
  }
  expect(JSON.stringify(await rig.savedSlide()), 'nothing is written before Save').toBe(before)

  // Saved, each layer keeps its entrance, and the audience window plays them as the slide appears.
  await invoke(rig.page, 'program:clear')
  await startEntranceWatch(rig.out, OUTPUT, ids)
  await rig.push()
  await rig.page.waitForTimeout(1_300)
  const room = await stopWatching(rig.out)
  expect((await rig.savedSlide()).layers.map((l) => l.motion?.in?.[0]?.effect ?? l.entrance ?? 'none')).toEqual(['none', 'fade', 'rise', 'zoom'])
  for (const id of ids) expect(room[id].length, `${id} sampled on the output`).toBeGreaterThan(20)
  for (const f of room[EN.none]) near(f.opacity, 1, 0.001)
  for (const id of [EN.fade, EN.rise, EN.zoom]) {
    expect(Math.min(...room[id].map((f) => f.opacity)), `${id} starts clear on the output`).toBeLessThan(0.5)
    near(room[id][room[id].length - 1].opacity, 1, 0.001)
  }
  const outUnit = restOut[EN.none].width / 300
  expect(Math.max(...room[EN.rise].map((f) => f.top)) - restOut[EN.rise].top, 'Rise starts lower on the output').toBeGreaterThan(20 * outUnit)
  expect(Math.min(...room[EN.zoom].map((f) => f.width)), 'Zoom starts smaller on the output').toBeLessThan(restOut[EN.zoom].width * 0.92)
  // Back first, as the preview plays them: the zoom, last in the stack, comes in last.
  const firstClear = (frames: Frame[]): number => frames.findIndex((fr) => fr.opacity > 0.995)
  expect(room[EN.zoom][firstClear(room[EN.zoom])].t).toBeGreaterThan(room[EN.fade][firstClear(room[EN.fade])].t + 100)

  // Kept for the next time the item is edited; None takes one away, and Undo puts it back.
  await rig.openEditor(EN_ITEM)
  await rig.page.getByRole('button', { name: 'Animations', exact: true }).click()
  await expect(await entrance(EN.none)).toHaveValue('none')
  await expect(await entrance(EN.fade)).toHaveValue('fade')
  await expect(await entrance(EN.rise)).toHaveValue('rise')
  await expect(await entrance(EN.zoom)).toHaveValue('zoom')
  await (await entrance(EN.fade)).selectOption({ label: 'None' })
  await expect(await entrance(EN.fade)).toHaveValue('none')
  await rig.page.getByRole('button', { name: 'Undo', exact: true }).click()
  // The click on Undo closes the popover, as any click outside it does.
  if (!(await heading.isVisible())) await animations.click()
  await expect(await entrance(EN.fade)).toHaveValue('fade')
})
