/**
 * Media fit, as ProPresenter has it: Scale to Fit, Scale to Fill, Stretch to
 * Fill, Scale + Blur and Custom Fit.
 *
 * Each is chosen through the real inspectors — a picture layer's and a slide
 * background's — and read back off the page: the computed object-fit or
 * background-size for the three classic modes, the blurred copy behind the
 * picture for Scale + Blur, the transform for Custom Fit. On the editor's
 * canvas, and on the audience output after Save. Then closed and reopened, to
 * show the choice was kept; a video in Scale + Blur, to show its backdrop is
 * painted from the one video playing; and the media dock's Fit menu, to show
 * it reaches the media layer and the slides made from the file.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { doneButton, saveNow } from './saving'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { MediaAsset, MediaCrop, MediaFit, MediaLayer, Output, ProgramState, ServiceItem, Slide } from '../../src/shared/types'

/** Everything this spec writes carries this prefix. */
const P = '101'
const ITEM = `${P}-item`
const CLIP_ITEM = `${P}-clip-item`
const LAYER = `${P}-picture`

const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-101-'))

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

let h: Harness
/** The audience output window. */
let out: Page
let picture: MediaAsset
let clip: MediaAsset

test.describe.configure({ mode: 'serial' })

/* ------------------------------------------------------------- harness */

type Store = {
  getState: () => {
    setOverlay: (o: Record<string, unknown>) => void
    refreshLibrary: () => Promise<void>
    setActiveItem: (id: string) => void
  }
}

const store = (page: Page, fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(
    async ([name, rest]) => {
      const st = (window as unknown as { __STORE__: Store }).__STORE__.getState() as unknown as Record<
        string,
        (...a: unknown[]) => unknown
      >
      return await st[name as string]!(...(rest as unknown[]))
    },
    [fn, args] as const
  )

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

const saved = async (id = ITEM): Promise<ServiceItem> => {
  const item = (await snapshot()).items.find((i) => i.id === id)
  if (!item) throw new Error(`${id} is not in the library`)
  return item
}

const savedAsset = async (id: string): Promise<MediaAsset | undefined> => (await snapshot()).media.find((a) => a.id === id)

/** Turns the audience output on and hands back its window, as spec 35 does. */
/**
 * A placeholder output, with the monitors' own outputs switched off.
 *
 * A full-screen output on a real monitor can land over the operator's
 * window; Chromium stops painting a window that is covered, and every click
 * after that waits for an animation frame that never comes.
 */
async function openOutput(): Promise<Page> {
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  }
  const placeholder = await invoke<Output>(h.page, 'program:addOutput', `${P} output`, null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(placeholder.id))
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      await win.waitForSelector('body', { timeout: 10_000 })
      return win
    }
    await h.page.waitForTimeout(200)
  }
  throw new Error('the audience output window never opened')
}

async function openEditor(itemId = ITEM): Promise<void> {
  await closeEditor()
  await store(h.page, 'setOverlay', { editorOpen: true, editorItemId: itemId })
  await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })
}

async function closeEditor(): Promise<void> {
  await store(h.page, 'setOverlay', { editorOpen: false, mediaModal: null })
  await h.page.waitForTimeout(250)
}

const pane = () => h.page.locator('[class*="rightPane"]')
const fitSelect = () => pane().locator('[data-fit-controls] select')
const cropField = (label: 'Scale (%)' | 'X (%)' | 'Y (%)') => pane().locator('[data-crop-fields]').getByLabel(label, { exact: true })

async function selectPictureLayer(): Promise<void> {
  await h.page.locator('[class*="layerMain"]').filter({ hasText: `${P} picture` }).first().click()
  await h.page.getByRole('button', { name: 'Layer', exact: true }).click()
  await expect(fitSelect()).toBeVisible()
}

async function showSlideTab(): Promise<void> {
  await h.page.getByRole('button', { name: 'Slide', exact: true }).click()
  await expect(fitSelect()).toBeVisible()
}

/** Chooses a fit, and for Custom Fit types its Scale, X and Y. */
async function chooseFit(fit: MediaFit, crop?: MediaCrop): Promise<void> {
  await fitSelect().selectOption(fit)
  if (fit !== 'custom' || !crop) return
  await expect(cropField('Scale (%)')).toBeVisible()
  await cropField('Scale (%)').fill(String(crop.scale * 100))
  await cropField('X (%)').fill(String(crop.x))
  await cropField('Y (%)').fill(String(crop.y))
}

async function save(): Promise<void> {
  await saveNow(h.page)
}

/** Puts the first slide of the item live, as it is saved. */
async function showLive(id = ITEM): Promise<void> {
  const item = await saved(id)
  await invoke(h.page, 'program:show', { type: 'slide', itemId: id, slideIndex: 0, slide: item.slides[0] })
}

const CANVAS = '[class*="frameClip"]'
const OUTPUT = '[data-program-content]'

interface Painted {
  kind: 'element' | 'css' | 'none'
  tag?: string
  fit?: string | null
  objectFit?: string
  overflow?: string
  backgroundSize?: string
  backdrop?: { tag: string; filter: string; objectFit: string; before: boolean } | null
  front?: { tag: string; objectFit: string; transform: string; computed: string } | null
  videos?: number
}

/**
 * How the page paints one piece of media under `scope`: the element
 * MediaFrame drew for it (`data-media` names which), or, for a picture in a
 * classic mode on a background, the CSS background it is.
 */
const paintedIn = (page: Page, scope: string, part: 'layer' | 'background' | 'media'): Promise<Painted> =>
  page.evaluate(
    ([sel, which, url]) => {
      const root = document.querySelector(sel)
      if (!root) return { kind: 'none' as const }
      const el = root.querySelector<HTMLElement>(`[data-media="${which}"]`)
      if (el) {
        const back = el.querySelector<HTMLElement>('[data-media-backdrop]')
        const front = el.querySelector<HTMLElement>(':scope > img:not([data-media-backdrop]), :scope > video')
        return {
          kind: 'element' as const,
          tag: el.tagName,
          fit: el.getAttribute('data-media-fit'),
          objectFit: getComputedStyle(el).objectFit,
          overflow: getComputedStyle(el).overflow,
          backdrop: back
            ? {
                tag: back.tagName,
                filter: getComputedStyle(back).filter,
                objectFit: getComputedStyle(back).objectFit,
                before: Boolean(front && back.compareDocumentPosition(front) & Node.DOCUMENT_POSITION_FOLLOWING)
              }
            : null,
          front: front
            ? {
                tag: front.tagName,
                objectFit: getComputedStyle(front).objectFit,
                transform: front.style.transform,
                computed: getComputedStyle(front).transform
              }
            : null,
          videos: el.querySelectorAll('video').length + (el.tagName === 'VIDEO' ? 1 : 0)
        }
      }
      if (which !== 'layer') {
        const hit = [root, ...Array.from(root.querySelectorAll('*'))].find((e) =>
          getComputedStyle(e).backgroundImage.includes(url)
        )
        if (hit) return { kind: 'css' as const, backgroundSize: getComputedStyle(hit).backgroundSize }
      }
      return { kind: 'none' as const }
    },
    [scope, part, `asset://media/${encodeURIComponent(picture.file)}`] as const
  )

/** What each mode must look like on the page. */
const expected = (fit: MediaFit, part: 'layer' | 'background' | 'media', crop?: MediaCrop): Record<string, unknown> => {
  if (fit === 'blur') {
    return {
      kind: 'element',
      tag: 'DIV',
      fit: 'blur',
      overflow: 'hidden',
      backdrop: { tag: 'IMG', objectFit: 'cover', filter: expect.stringMatching(/^blur\(\d+(\.\d+)?px\)$/), before: true },
      front: { tag: 'IMG', objectFit: 'contain' }
    }
  }
  if (fit === 'custom') {
    const c = crop ?? { scale: 1, x: 0, y: 0 }
    const n = (v: number): string => String(v).replace(/[.-]/g, '\\$&')
    // The browser may write a translate whose second part is zero with one argument.
    const second = c.y === 0 ? `(, ${n(c.y)}%)?` : `, ${n(c.y)}%`
    return {
      kind: 'element',
      tag: 'DIV',
      fit: 'custom',
      overflow: 'hidden',
      backdrop: null,
      front: {
        tag: 'IMG',
        objectFit: 'contain',
        transform: expect.stringMatching(new RegExp(`^translate\\(${n(c.x)}%${second}\\) scale\\(${n(c.scale)}\\)$`)),
        computed: expect.stringMatching(/^matrix\(/)
      }
    }
  }
  // The classic three on a background are its CSS background, as they always were.
  if (part !== 'layer') return { kind: 'css', backgroundSize: fit === 'fill' ? '100% 100%' : fit }
  return { kind: 'element', tag: 'IMG', fit, objectFit: fit, backdrop: null }
}

const FITS: MediaFit[] = ['contain', 'cover', 'fill', 'blur', 'custom']
const LAYER_CROP: MediaCrop = { scale: 1.5, x: 10, y: -20 }
const BG_CROP: MediaCrop = { scale: 0.8, x: -15, y: 5 }

/* ------------------------------------------------------------- setup */

test.beforeAll(async () => {
  h = await launch()

  const file = join(SCRATCH, '101-picture.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('101')]))
  ;[picture] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(picture, 'the fixture picture did not import').toBeTruthy()

  const layer: MediaLayer = {
    id: LAYER,
    kind: 'image',
    name: `${P} picture`,
    rect: { x: 480, y: 270, w: 960, h: 540 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    assetId: picture.id,
    url: null,
    fit: 'cover',
    loop: false,
    autoplay: false,
    muted: true,
    radius: 0
  }
  const slide: Slide = {
    id: `${P}-s0`,
    kind: 'image',
    title: `${P} fits`,
    background: { type: 'image', value: '', assetId: picture.id, fit: 'cover' },
    layers: [layer],
    transition: { kind: 'none', duration: 0 }
  }
  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Fits`,
    color: '#8b9cf5',
    tags: [],
    slides: [slide],
    createdAt: now,
    updatedAt: now
  })
  await store(h.page, 'refreshLibrary')
  out = await openOutput()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
  }
  await h?.close()
  rmSync(SCRATCH, { recursive: true, force: true })
})

/* ------------------------------------------------------------- layers */

test('a picture layer takes every fit from the inspector, on the canvas and on the output', async () => {
  test.setTimeout(120_000)
  await openEditor()
  await selectPictureLayer()
  // Scale to Fit, Scale to Fill, Stretch to Fill, Scale + Blur, Custom Fit: ProPresenter's names, in its order.
  expect(await fitSelect().locator('option').allTextContents()).toEqual([
    'Scale to Fit',
    'Scale to Fill',
    'Stretch to Fill',
    'Scale + Blur',
    'Custom Fit'
  ])
  await expect(fitSelect()).toHaveValue('cover')

  for (const fit of FITS) {
    const crop = fit === 'custom' ? LAYER_CROP : undefined
    await chooseFit(fit, crop)
    await expect
      .poll(() => paintedIn(h.page, CANVAS, 'layer'), { message: `${fit} on the editor canvas`, timeout: 8000 })
      .toMatchObject(expected(fit, 'layer', crop))

    await save()
    await expect
      .poll(async () => (await saved()).slides[0]!.layers[0], { message: `${fit} was not saved`, timeout: 8000 })
      .toMatchObject(crop ? { fit, crop } : { fit })
    await showLive()
    await expect
      .poll(() => paintedIn(out, OUTPUT, 'layer'), { message: `${fit} on the audience output`, timeout: 10_000 })
      .toMatchObject(expected(fit, 'layer', crop))
  }

  // Only Custom Fit shows its fields.
  await chooseFit('blur')
  await expect(pane().locator('[data-crop-fields]')).toHaveCount(0)
  await chooseFit('custom')
  await expect(cropField('Scale (%)')).toHaveValue('150')
  await expect(cropField('X (%)')).toHaveValue('10')
  await expect(cropField('Y (%)')).toHaveValue('-20')
  await save()
})

/* ------------------------------------------------------------- backgrounds */

test('a picture shorter than a line of text fills its box on the output', async () => {
  const item = await saved()
  const [slide] = item.slides
  const thin = { ...(slide.layers[0] as MediaLayer), rect: { x: 480, y: 520, w: 960, h: 8 }, fit: 'fill' as const }
  await invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: 0, slide: { ...slide, layers: [thin] } })
  const drawn = out.locator(`${OUTPUT} img[data-media="layer"]`)
  await expect(drawn).toBeVisible()
  const off = await drawn.evaluate((img) => {
    const a = img.getBoundingClientRect()
    const b = img.parentElement!.getBoundingClientRect()
    return { box: b.height, top: a.top - b.top, bottom: a.bottom - b.bottom }
  })
  expect(off.box, 'the box is not thinner than a line of text').toBeLessThan(12)
  expect(Math.abs(off.top), JSON.stringify(off)).toBeLessThan(0.5)
  expect(Math.abs(off.bottom), JSON.stringify(off)).toBeLessThan(0.5)
})

test('a slide background takes every fit from the inspector, on the canvas and on the output', async () => {
  test.setTimeout(120_000)
  await openEditor()
  await showSlideTab()
  await expect(fitSelect()).toHaveValue('cover')

  for (const fit of FITS) {
    const crop = fit === 'custom' ? BG_CROP : undefined
    await chooseFit(fit, crop)
    await expect
      .poll(() => paintedIn(h.page, CANVAS, 'background'), { message: `${fit} on the editor canvas`, timeout: 8000 })
      .toMatchObject(expected(fit, 'background', crop))

    await save()
    await expect
      .poll(async () => (await saved()).slides[0]!.background, { message: `${fit} was not saved`, timeout: 8000 })
      .toMatchObject(crop ? { fit, crop } : { fit })
    await showLive()
    await expect
      .poll(() => paintedIn(out, OUTPUT, 'background'), { message: `${fit} on the audience output`, timeout: 10_000 })
      .toMatchObject(expected(fit, 'background', crop))
  }

  // Reset puts Custom Fit back to the Scale to Fit size, centred; undo brings the crop back.
  await pane().locator('[data-crop-fields]').getByRole('button', { name: 'Reset', exact: true }).click()
  await expect
    .poll(() => paintedIn(h.page, CANVAS, 'background'))
    .toMatchObject(expected('custom', 'background', { scale: 1, x: 0, y: 0 }))
  await h.page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => paintedIn(h.page, CANVAS, 'background')).toMatchObject(expected('custom', 'background', BG_CROP))
  await save()
  await expect.poll(async () => (await saved()).slides[0]!.background).toMatchObject({ fit: 'custom', crop: BG_CROP })
})

/* ------------------------------------------------------------- persistence */

test('both are kept: closing and reopening the editor shows them as they were set', async () => {
  // Nothing unsaved, so the editor closes without asking.
  await doneButton(h.page.locator('[data-screen-label="Slide editor"]')).click()
  await expect.poll(() => storeState<boolean>(h.page, 'editorOpen'), { timeout: 5000 }).toBe(false)

  const item = await saved()
  expect(item.slides[0]!.layers[0]).toMatchObject({ fit: 'custom', crop: LAYER_CROP })
  expect(item.slides[0]!.background).toMatchObject({ fit: 'custom', crop: BG_CROP })

  await openEditor()
  await expect
    .poll(() => paintedIn(h.page, CANVAS, 'layer'), { timeout: 8000 })
    .toMatchObject(expected('custom', 'layer', LAYER_CROP))
  await expect.poll(() => paintedIn(h.page, CANVAS, 'background')).toMatchObject(expected('custom', 'background', BG_CROP))

  await selectPictureLayer()
  await expect(fitSelect()).toHaveValue('custom')
  await expect(cropField('Scale (%)')).toHaveValue('150')
  await expect(cropField('X (%)')).toHaveValue('10')
  await expect(cropField('Y (%)')).toHaveValue('-20')

  await showSlideTab()
  await expect(fitSelect()).toHaveValue('custom')
  await expect(cropField('Scale (%)')).toHaveValue('80')
  await expect(cropField('X (%)')).toHaveValue('-15')
  await expect(cropField('Y (%)')).toHaveValue('5')
  await closeEditor()
})

/* ------------------------------------------------------------- video */

/**
 * A short WebM recorded in the page: red, with a white block moving across
 * it, so any frame drawn from it is far from black.
 */
async function recordClip(): Promise<Buffer> {
  const base64 = await h.page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    canvas.style.cssText = 'position:fixed;left:-1000px;top:0'
    document.body.appendChild(canvas)
    const ctx = canvas.getContext('2d')!
    // Red before the first frame is captured: a recorder started on a blank canvas opens on a black frame.
    ctx.fillStyle = '#e5484d'
    ctx.fillRect(0, 0, 160, 90)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' })
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
    })
    recorder.start(100)
    const start = performance.now()
    await new Promise<void>((resolve) => {
      const frame = (): void => {
        const t = performance.now() - start
        ctx.fillStyle = '#e5484d'
        ctx.fillRect(0, 0, 160, 90)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect((t / 10) % 140, 30, 20, 30)
        if (t < 1500) requestAnimationFrame(frame)
        else resolve()
      }
      frame()
    })
    recorder.stop()
    await stopped
    canvas.remove()
    const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    return btoa(text)
  })
  return Buffer.from(base64, 'base64')
}

/**
 * Whether the blurred backdrop of a video under `scope` has been painted.
 * A canvas nothing was drawn into is opaque black. One that a frame was
 * drawn into is either lit or, when the video counts as another origin,
 * locked against reading — which only a frame drawn from it can do.
 */
const backdropOf = (page: Page, scope: string): Promise<{ painted: string; videos: number; playing: boolean }> =>
  page.evaluate((sel) => {
    const frame = document.querySelector(`${sel} [data-media="background"][data-media-fit="blur"]`)
    const canvas = frame?.querySelector<HTMLCanvasElement>('canvas[data-media-backdrop]')
    const video = frame?.querySelector('video')
    if (!frame || !canvas) return { painted: 'no backdrop', videos: 0, playing: false }
    let painted = 'blank'
    try {
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! + data[i + 1]! + data[i + 2]! > 60) {
          painted = 'painted'
          break
        }
      }
    } catch {
      painted = 'painted'
    }
    return {
      painted,
      videos: frame.querySelectorAll('video').length,
      playing: Boolean(video && !video.paused && video.currentTime > 0)
    }
  }, scope)

test('a video in Scale + Blur paints its backdrop from the one video playing, and a thumbnail from its poster frame', async () => {
  test.setTimeout(120_000)
  const file = join(SCRATCH, '101-loop.webm')
  writeFileSync(file, await recordClip())
  ;[clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: CLIP_ITEM,
    kind: 'presentation',
    name: `${P} Clip`,
    color: '#8b9cf5',
    tags: [],
    slides: [
      {
        id: `${P}-clip-s0`,
        kind: 'video',
        title: `${P} clip`,
        background: { type: 'video', value: '', assetId: clip.id, fit: 'blur', loop: true, autoplay: true, muted: true },
        layers: [],
        transition: { kind: 'none', duration: 0 }
      }
    ],
    createdAt: now,
    updatedAt: now
  })
  await store(h.page, 'refreshLibrary')

  // The editor's canvas plays it: one video, and the canvas behind it painted from it.
  await openEditor(CLIP_ITEM)
  await expect
    .poll(() => backdropOf(h.page, CANVAS), { timeout: 15_000 })
    .toEqual({ painted: 'painted', videos: 1, playing: true })
  const canvasSize = await h.page.evaluate(
    (sel) => {
      const c = document.querySelector<HTMLCanvasElement>(`${sel} canvas[data-media-backdrop]`)
      return c ? { w: c.width, h: c.height, filter: getComputedStyle(c).filter } : null
    },
    CANVAS
  )
  expect(canvasSize).toMatchObject({ w: 64, h: 36, filter: expect.stringMatching(/^blur\(/) })
  await closeEditor()

  // The audience output does the same.
  await showLive(CLIP_ITEM)
  await expect
    .poll(() => backdropOf(out, OUTPUT), { timeout: 15_000 })
    .toEqual({ painted: 'painted', videos: 1, playing: true })

  // A thumbnail is drawn from the clip's poster frame: the same fit, a picture before a blurred copy of it, and no player.
  await goTo(h.page, 'service')
  await store(h.page, 'setActiveItem', CLIP_ITEM)
  const thumb = '[data-slide-index="0"]'
  await expect(h.page.locator(thumb).first()).toBeVisible({ timeout: 10_000 })
  await expect
    .poll(
      () =>
        h.page.evaluate((sel) => {
          const frame = document.querySelector(`${sel} [data-media="background"][data-media-fit="blur"]`)
          const front = frame?.querySelector<HTMLImageElement>('img[data-media-poster]')
          return {
            videos: document.querySelectorAll(`${sel} video`).length,
            backdrop: frame?.querySelector('[data-media-backdrop]')?.tagName ?? null,
            poster: Boolean(front?.complete && front.naturalWidth > 0)
          }
        }, thumb),
      { timeout: 15_000 }
    )
    .toEqual({ videos: 0, backdrop: 'IMG', poster: true })
})

/* ------------------------------------------------------------- the media dock */

const menuItem = (name: string | RegExp) =>
  h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()

/** Right-clicks a dock tile and chooses Fit ▸ `label`. */
async function dockFit(asset: MediaAsset, label: string): Promise<void> {
  const tile = h.page.locator(`[data-media-dock] button[data-asset-id="${asset.id}"]`)
  await expect(tile).toBeVisible({ timeout: 8000 })
  await tile.click({ button: 'right' })
  await h.page.waitForSelector('[role="menu"]', { timeout: 5000 })
  await menuItem(/^Fit/).hover()
  await menuItem(label).click()
  await expect(h.page.locator('[role="menu"]')).toHaveCount(0)
}

test('a media tile’s Fit menu reaches the media layer, and the slides made from the file', async () => {
  test.setTimeout(120_000)
  await invoke(h.page, 'program:clear')
  await goTo(h.page, 'service')
  await store(h.page, 'setActiveItem', ITEM)
  const tile = h.page.locator(`[data-media-dock] button[data-asset-id="${picture.id}"]`)
  await expect(tile).toBeVisible({ timeout: 8000 })

  // Nothing chosen: Scale to Fill, as the dock has always sent it.
  await tile.click()
  await expect.poll(async () => (await program()).media?.assetId ?? null, { timeout: 6000 }).toBe(picture.id)
  expect((await program()).media?.fit).toBe('cover')
  await expect.poll(() => paintedIn(out, '[data-program-media]', 'media'), { timeout: 8000 }).toEqual({
    kind: 'css',
    backgroundSize: 'cover'
  })

  // Scale + Blur, chosen while it is up: the file keeps it and the media layer takes it at once.
  await dockFit(picture, 'Scale + Blur')
  await expect.poll(async () => (await savedAsset(picture.id))?.fit, { timeout: 6000 }).toBe('blur')
  await expect.poll(async () => (await program()).media?.fit, { timeout: 6000 }).toBe('blur')
  await expect
    .poll(() => paintedIn(out, '[data-program-media]', 'media'), { timeout: 8000 })
    .toMatchObject(expected('blur', 'media'))
  await expect
    .poll(() => paintedIn(h.page, '[data-program-media]', 'media'), { timeout: 8000 })
    .toMatchObject(expected('blur', 'media'))

  // The menu ticks what the file has.
  await tile.click({ button: 'right' })
  await menuItem(/^Fit/).hover()
  await expect(menuItem('Scale + Blur')).toContainText('✓')
  await expect(menuItem('Scale to Fill')).not.toContainText('✓')
  await h.page.keyboard.press('Escape')

  // Custom Fit asks for its size and place.
  await dockFit(picture, 'Custom Fit…')
  const dialog = h.page.getByRole('dialog', { name: 'Custom Fit' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Scale (%)', { exact: true }).fill('200')
  await dialog.getByLabel('X (%)', { exact: true }).fill('10')
  await dialog.getByLabel('Y (%)', { exact: true }).fill('0')
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const custom = { scale: 2, x: 10, y: 0 }
  await expect.poll(async () => (await savedAsset(picture.id))?.crop, { timeout: 6000 }).toEqual(custom)
  await expect.poll(async () => (await program()).media, { timeout: 6000 }).toMatchObject({ fit: 'custom', crop: custom })
  await expect
    .poll(() => paintedIn(out, '[data-program-media]', 'media'), { timeout: 8000 })
    .toMatchObject(expected('custom', 'media', custom))

  // Sent again from the tile, it goes up the way it was left.
  await invoke(h.page, 'program:clearMedia')
  await tile.click()
  await expect.poll(async () => (await program()).media, { timeout: 6000 }).toMatchObject({ fit: 'custom', crop: custom })

  // A slide made from the file takes its fit too.
  await dockFit(picture, 'Stretch to Fill')
  await expect.poll(async () => (await program()).media?.fit, { timeout: 6000 }).toBe('fill')
  await expect.poll(() => paintedIn(out, '[data-program-media]', 'media'), { timeout: 8000 }).toEqual({
    kind: 'css',
    backgroundSize: '100% 100%'
  })
  const before = (await saved()).slides.length
  await tile.click({ button: 'right' })
  await menuItem('Add as slide').click()
  await expect.poll(async () => (await saved()).slides.length, { timeout: 8000 }).toBe(before + 1)
  expect((await saved()).slides[before]!.background).toMatchObject({ type: 'image', assetId: picture.id, fit: 'fill' })

  // Back to Scale to Fill, and a file nobody has chosen for still goes up as it always did.
  await dockFit(picture, 'Scale to Fill')
  await expect.poll(async () => (await program()).media?.fit, { timeout: 6000 }).toBe('cover')
  if (clip) {
    expect((await savedAsset(clip.id))?.fit).toBeUndefined()
    await h.page.locator(`[data-media-dock] button[data-asset-id="${clip.id}"]`).click()
    await expect.poll(async () => (await program()).media?.assetId ?? null, { timeout: 6000 }).toBe(clip.id)
    expect((await program()).media?.fit).toBe('cover')
  }
  await invoke(h.page, 'program:clear')
})
