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
import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CANVAS, OUTPUT, Rig, near, rgba, shapeLayer, slideOf, type LayerProbe } from './editor-kit'
import { invoke } from './helpers'
import type {
  IconLayer,
  Layer,
  MediaAsset,
  MediaLayer,
  Rect,
  ShapeLayer,
  ShapeName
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
const chooseMedia = async (asset: MediaAsset, title: 'Choose image' | 'Choose video'): Promise<void> => {
  await rig.pane.getByRole('button', { name: 'Choose media…', exact: true }).click()
  const dialog = rig.page.getByRole('dialog')
  await expect(dialog.getByText(title, { exact: true })).toBeVisible()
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

  // The list offers pictures only, and shows the one the layer has.
  const names = await files.locator('option').allTextContents()
  expect(names).toContain(pictureA.name)
  expect(names).toContain(pictureB.name)
  expect(names).not.toContain(clipA.name)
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

  // Choose media...: the library dialog asks for an image, and the pick replaces the file instead of adding a layer.
  await chooseMedia(pictureA, 'Choose image')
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

test('a video layer: library clip, Choose media, Autoplay video and Loop', async () => {
  test.setTimeout(300_000)
  await rig.putItem(VID_ITEM, `${P} Video`, [slideOf(`${P}-vs0`, [mediaLayer(VID, 'video', clipA)])])
  await rig.openEditor(VID_ITEM)
  await rig.select(VID)
  await rig.tab('Layer')
  const files = rig.pane.locator('select[title="Media library asset"]')

  // The list offers clips only.
  const names = await files.locator('option').allTextContents()
  expect(names).toContain(clipA.name)
  expect(names).toContain(clipB.name)
  expect(names).not.toContain(pictureA.name)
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

  // Choose media... asks for a video and swaps the file on the same layer.
  await chooseMedia(clipA, 'Choose video')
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
