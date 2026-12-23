/**
 * Slide images: the editor's "Export slide images" button writes one PNG per slide, and the PNGs show what the slides hold.
 *
 * Read back pixel by pixel, in the app's own image decoder: a box at the opacity it is set to, rounded corners where the
 * radius says so, an HTML layer whose style stays inside its box, highlighted words in their colour, a picture
 * background with its dim, and an edit made but not saved yet. A Pro plan writes the same picture at twice the size.
 */
import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke } from './helpers'
import { Rig, shapeLayer, slideOf, textLayer } from './editor-kit'
import { edited } from './saving'
import { emptyUsage, type AccountState } from '../../src/shared/entitlements'
import type { HtmlLayer, MediaAsset, Rect, Slide } from '../../src/shared/types'

const P = '115x'

test.describe.configure({ mode: 'serial' })

const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-115x-'))

/** A 1x1 picture: red at half strength. Appended text tells two copies apart. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const BG: [number, number, number] = [32, 64, 96]

/* ---------------------------------------------------------------- fixtures */

const RED = `${P}-red`
const HALF = `${P}-half`
const ROUND = `${P}-round`
const HTML = `${P}-html`
const WORDS = `${P}-words`
const TRI = `${P}-tri`
const BOXED = `${P}-boxed`

const RECTS: Record<string, Rect> = {
  [RED]: { x: 100, y: 100, w: 400, h: 300 },
  [HALF]: { x: 600, y: 100, w: 400, h: 300 },
  [ROUND]: { x: 1100, y: 100, w: 400, h: 300 },
  [HTML]: { x: 100, y: 500, w: 600, h: 300 },
  [WORDS]: { x: 800, y: 500, w: 700, h: 300 },
  [TRI]: { x: 1600, y: 450, w: 250, h: 250 },
  // Clear of every other box, and of the text itself, so a sampled pixel is the fill alone.
  [BOXED]: { x: 100, y: 850, w: 500, h: 180 }
}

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

/** Every kind of layer the picture has to get right, on a plain blue-grey slide. */
const shapesSlide = (id: string): Slide => ({
  ...slideOf(id, [
    shapeLayer(RED, 'rectangle', RECTS[RED], { fill: '#ff0000' }),
    shapeLayer(HALF, 'rectangle', RECTS[HALF], { fill: '#00ff00', opacity: 0.5 }),
    shapeLayer(ROUND, 'rounded', RECTS[ROUND], { fill: '#0000ff', radius: 100 }),
    // Its style must not reach the slide around it: the div rule would turn every box magenta if it did.
    htmlLayer(
      HTML,
      '<section></section>',
      'section{display:block;width:100%;height:100%;background:#ffff00}div{background:#ff00ff !important}',
      RECTS[HTML]
    ),
    textLayer(WORDS, 'Hello world', { fontSize: 120, color: '#ffffff', highlightColor: '#ff0000' }, { rect: RECTS[WORDS], highlights: ['world'] }),
    shapeLayer(TRI, 'triangle', RECTS[TRI], { fill: '#ff8800' }),
    // An empty text box so its own box fill is the only thing a sampled pixel can be.
    textLayer(BOXED, '', { boxBackground: '#ff00ff', boxOpacity: 50 }, { rect: RECTS[BOXED] })
  ], { type: 'solid', value: '#204060' })
})

/* ------------------------------------------------------------------ reading */

type Rgba = [number, number, number, number]

/** The pixels of a PNG file, decoded by the app, at the points given. */
const pixels = (rig: Rig, file: string, points: Array<[number, number]>): Promise<{ width: number; height: number; px: Rgba[] }> =>
  rig.h.app.evaluate(
    ({ nativeImage }, [path, at]) => {
      const img = nativeImage.createFromPath(path as string)
      const { width, height } = img.getSize()
      const bmp = img.toBitmap()
      const px = (at as Array<[number, number]>).map(([x, y]) => {
        const i = (y * width + x) * 4
        return [bmp[i + 2], bmp[i + 1], bmp[i], bmp[i + 3]] as Rgba
      })
      return { width, height, px }
    },
    [file, points] as const
  )

/** How many pixels of a region are nearly white and how many nearly red. */
const tally = (rig: Rig, file: string, region: Rect): Promise<{ white: number; red: number }> =>
  rig.h.app.evaluate(
    ({ nativeImage }, [path, r]) => {
      const img = nativeImage.createFromPath(path as string)
      const { width } = img.getSize()
      const bmp = img.toBitmap()
      const box = r as Rect
      let white = 0
      let red = 0
      for (let y = box.y; y < box.y + box.h; y += 1) {
        for (let x = box.x; x < box.x + box.w; x += 1) {
          const i = (y * width + x) * 4
          const [b, g, rr] = [bmp[i], bmp[i + 1], bmp[i + 2]]
          if (rr > 200 && g > 200 && b > 200) white += 1
          else if (rr > 200 && g < 90 && b < 90) red += 1
        }
      }
      return { white, red }
    },
    [file, region] as const
  )

const closeTo = (got: Rgba, want: number[], tolerance = 2): void => {
  want.forEach((v, i) => expect(Math.abs(got[i] - v), `channel ${i} of ${got} against ${want}`).toBeLessThanOrEqual(tolerance))
}

const scaled = (r: Rect, k: number): Rect => ({ x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k })
const centre = (r: Rect, k = 1): [number, number] => [Math.round((r.x + r.w / 2) * k), Math.round((r.y + r.h / 2) * k)]

/** What the first slide's picture must show, at `k` times the canvas size. */
const checkShapes = async (rig: Rig, file: string, k: number, narrowed = false): Promise<void> => {
  const at = (x: number, y: number): [number, number] => [Math.round(x * k), Math.round(y * k)]
  const got = await pixels(rig, file, [
    at(1800, 1000), // the slide itself
    at(200, 250),
    at(350, 250), // red while the box is 400 wide, the slide once it is 200
    centre(RECTS[HALF], k),
    centre(RECTS[ROUND], k),
    at(RECTS[ROUND].x + 3, RECTS[ROUND].y + 3), // the very corner of a box with a 100 radius
    centre(RECTS[HTML], k),
    at(1725, 600), // inside the triangle
    at(RECTS[TRI].x + 5, RECTS[TRI].y + 5), // the corner of its box the triangle leaves out
    centre(RECTS[BOXED], k) // a text box's own background, at its Box opacity
  ])
  expect([got.width, got.height]).toEqual([1920 * k, 1080 * k])
  const [slide, red, redEdge, half, round, corner, html, tri, triCorner, boxed] = got.px
  closeTo(slide, BG)
  closeTo(red, [255, 0, 0])
  // A box at half opacity is half its colour over the slide.
  closeTo(half, [(0 + BG[0]) / 2, (255 + BG[1]) / 2, (0 + BG[2]) / 2], 3)
  closeTo(round, [0, 0, 255])
  closeTo(corner, BG)
  closeTo(html, [255, 255, 0])
  closeTo(tri, [255, 136, 0])
  closeTo(triCorner, BG)
  // A text box's fill is its Box opacity's share of magenta over the slide, same as the canvas and the output.
  closeTo(boxed, [(255 + BG[0]) / 2, (0 + BG[1]) / 2, (255 + BG[2]) / 2], 3)
  // The red box is as wide as the editor had it, not as wide as the last save.
  closeTo(redEdge, narrowed ? BG : [255, 0, 0])
  // Hello world, with the phrase in its own colour.
  const words = await tally(rig, file, scaled(RECTS[WORDS], k))
  expect(words.white, 'white letters').toBeGreaterThan(300 * k * k)
  expect(words.red, 'highlighted letters').toBeGreaterThan(150 * k * k)
}

/** The folder the one toast names, once it has said so. */
const exportedTo = async (rig: Rig, count: number): Promise<string> => {
  const toast = rig.page.locator('[role="status"]').filter({ hasText: /Exported [0-9]+ slide image/ }).last()
  await expect(toast).toContainText(`Exported ${count} slide image${count === 1 ? '' : 's'} to `, { timeout: 30_000 })
  // The toast's own first line; its close button is a line of its own.
  const text = (await toast.innerText()).trim().split(/[\r\n]+/)[0]
  return text.slice(text.indexOf(' to ') + 4)
}

/* ------------------------------------------------------------ the free plan */

const FREE = new Rig(`${P}-free`)
let picture: MediaAsset

test.afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }))

test.describe('every plan', () => {
  test.beforeAll(async () => {
    await FREE.start({ output: false })
    const file = join(SCRATCH, '115x-a.png')
    writeFileSync(file, Buffer.concat([PNG, Buffer.from('115x')]))
    const [asset] = await invoke<MediaAsset[]>(FREE.page, 'media:import', [file])
    picture = asset
    await FREE.store('refreshLibrary')
  })
  test.afterAll(() => FREE.stop())

  test('the button writes a PNG for each slide: shapes, boxes at their opacity, HTML, words, picture and dim', async () => {
    test.setTimeout(300_000)
    const name = `${P} Free ${Date.now()}`
    const slides: Slide[] = [
      shapesSlide(`${P}-s0`),
      slideOf(`${P}-s1`, [shapeLayer(`${P}-s1x`, 'rectangle', { x: 0, y: 0, w: 10, h: 10 })], {
        type: 'image',
        value: '',
        assetId: picture.id,
        fit: 'cover',
        dim: 0
      }),
      slideOf(`${P}-s2`, [shapeLayer(`${P}-s2x`, 'rectangle', { x: 0, y: 0, w: 10, h: 10 })], {
        type: 'image',
        value: '',
        assetId: picture.id,
        fit: 'cover',
        dim: 0.5
      })
    ]
    await FREE.putItem(`${P}-free`, name, slides)
    await FREE.openEditor(`${P}-free`)

    // An edit that is not saved yet: the red box made narrower. The export writes it first, so the picture shows it.
    await FREE.select(RED)
    await FREE.tab('Layer')
    await FREE.type(FREE.pane.getByLabel('Width', { exact: true }), '200')
    await expect(edited(FREE.page.locator('[data-screen-label="Slide editor"]'))).toBeVisible()

    await FREE.page.getByRole('button', { name: 'Export slide images', exact: true }).click()
    const folder = await exportedTo(FREE, 3)
    expect(folder).toBe(join(tmpdir(), 'autosermon-e2e-out', 'slides', name))
    expect((await FREE.saved(`${P}-free`)).slides[0].layers.find((l) => l.id === RED)!.rect.w).toBe(200)

    // One file per slide, in order, named by the slide.
    const files = readdirSync(folder).filter((f) => f.endsWith('.png')).sort()
    expect(files).toEqual([`01 ${P}-s0.png`, `02 ${P}-s1.png`, `03 ${P}-s2.png`])
    for (const f of files) expect(readFileSync(join(folder, f)).subarray(1, 4).toString()).toBe('PNG')

    // Slide 1: the layers, at the size this plan writes: the canvas.
    await checkShapes(FREE, join(folder, files[0]), 1, true)

    // Slide 2 and 3: the picture fills the slide, and the dim veils it by its strength.
    const [plain, dimmed] = await Promise.all([
      pixels(FREE, join(folder, files[1]), [[960, 540], [20, 20], [1900, 1060]]),
      pixels(FREE, join(folder, files[2]), [[960, 540]])
    ])
    expect([plain.width, plain.height]).toEqual([1920, 1080])
    for (const p of plain.px) closeTo(p, [127, 0, 0], 4)
    closeTo(dimmed.px[0], [64, 0, 0], 4)
  })

  test('with nothing to write, it says so and writes nothing', async () => {
    const name = `${P} Empty ${Date.now()}`
    await FREE.putItem(`${P}-empty`, name, [])
    await FREE.closeEditor()
    const before = readdirSync(join(tmpdir(), 'autosermon-e2e-out', 'slides')).length
    const res = await invoke<{ canceled: boolean; path: string | null }>(FREE.page, 'doc:exportSlideImages', `${P}-empty`)
    expect(res).toEqual({ canceled: true, path: null })
    await expect(FREE.page.locator('[role="status"]').filter({ hasText: `"${name}" has no slides to export` })).toBeVisible()
    expect(readdirSync(join(tmpdir(), 'autosermon-e2e-out', 'slides')).length).toBe(before)
    const gone = await invoke<{ canceled: boolean }>(FREE.page, 'doc:exportSlideImages', `${P}-nobody`)
    expect(gone.canceled).toBe(true)
  })

  test('a background of several megabytes is in the picture, as a phone photo is', async () => {
    test.setTimeout(120_000)
    // The red picture with 3 MB after its end, which nothing reads: past the 2 MB a page URL may be, once embedded.
    const file = join(SCRATCH, '115x-big.png')
    writeFileSync(file, Buffer.concat([PNG, Buffer.alloc(3_000_000, 7)]))
    const [big] = await invoke<MediaAsset[]>(FREE.page, 'media:import', [file])
    await FREE.store('refreshLibrary')
    const name = `${P} Big ${Date.now()}`
    await FREE.putItem(`${P}-big`, name, [
      slideOf(`${P}-b0`, [shapeLayer(`${P}-b0x`, 'rectangle', { x: 0, y: 0, w: 10, h: 10 })], {
        type: 'image',
        value: '',
        assetId: big.id,
        fit: 'cover',
        dim: 0
      })
    ])
    await FREE.closeEditor()
    const res = await invoke<{ canceled: boolean; path: string | null }>(FREE.page, 'doc:exportSlideImages', `${P}-big`)
    expect(res.canceled).toBe(false)
    const [png] = readdirSync(res.path!).filter((f) => f.endsWith('.png'))
    const got = await pixels(FREE, join(res.path!, png), [[960, 540], [1900, 1060]])
    for (const p of got.px) closeTo(p, [127, 0, 0], 4)
    // Drawn with its picture the first time, so nothing says it was left out.
    await expect(FREE.page.locator('[role="status"]').filter({ hasText: 'exported without' })).toHaveCount(0)
  })
})

/* ------------------------------------------------------------- the Pro plan */

test.describe('Pro', () => {
  const PRO = new Rig(`${P}-pro`)
  let profile: string

  test.beforeAll(async () => {
    // What the app keeps after a sync, written first: it starts out believing it holds Pro.
    profile = mkdtempSync(join(tmpdir(), 'autosermon-115x-pro-'))
    mkdirSync(profile, { recursive: true })
    const account: AccountState = {
      signedIn: true,
      email: 'export+pro@church.test',
      plan: 'pro',
      active: true,
      usage: { ...emptyUsage(), since: new Date().toISOString() }
    }
    writeFileSync(
      join(profile, 'account.json'),
      JSON.stringify({ version: 1, account, unreported: { credits: 0, minutes: 0 } }, null, 2),
      'utf8'
    )
    await PRO.start({ output: false, userData: profile, env: { AUTOSERMON_GATEWAY: 'http://127.0.0.1:9' } })
  })
  test.afterAll(() => PRO.stop())

  test('the pictures are written at twice the size, with the slide filling all of it', async () => {
    test.setTimeout(300_000)
    const name = `${P} Pro ${Date.now()}`
    await PRO.putItem(`${P}-pro`, name, [shapesSlide(`${P}-p0`)])
    await PRO.openEditor(`${P}-pro`)
    await PRO.page.getByRole('button', { name: 'Export slide images', exact: true }).click()
    const folder = await exportedTo(PRO, 1)
    const [file] = readdirSync(folder).filter((f) => f.endsWith('.png'))
    expect(file).toBe(`01 ${P}-p0.png`)
    await checkShapes(PRO, join(folder, file), 2)
  })
})
