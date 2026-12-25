/**
 * The media dock as a media bin, laid out like ProPresenter's.
 *
 * "Media dock at bottom also needs improvement. See how ProPresenter is
 * structured, with the vertical menu." The dock was a row of shelf chips over
 * a strip of tiles, and every video tile was a `<video>` — a decoder each —
 * which on a small computer with a few hundred backgrounds was the dock
 * scrolling at a few frames a second.
 *
 * Driven as an operator would: the sidebar's places and the header saying
 * where the grid is, a new shelf from its +, the Filter, the list with each
 * video's length, the size slider surviving a restart, a video's poster
 * standing in for the video, a large picture's thumbnail made after its
 * import in its own shape, a click still putting a file on the media layer,
 * and a shelf of three hundred files putting only its rows on screen into the
 * page.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { LibrarySnapshot, MediaPreview } from '../../src/shared/ipc'
import type { MediaAsset, ProgramState } from '../../src/shared/types'

const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-106-'))

/** A one-pixel PNG; each fixture adds its own bytes, since the importer dedupes on content. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const SHELF = { id: '106-bg', name: '106 Backgrounds', parentId: null }

let h: Harness
let pictures: MediaAsset[] = []
let clip: MediaAsset

test.describe.configure({ mode: 'serial' })

const dock = () => h.page.locator('[data-media-dock]')
const sidebar = () => dock().locator('[data-bin-sidebar]')
const crumbs = () => dock().locator('[data-bin-crumbs]')
const cells = () => dock().locator('button[data-asset-id]')
const tile = (a: MediaAsset) => dock().locator(`button[data-asset-id="${a.id}"]`)
const allMedia = () => sidebar().locator('button:has-text("All media")')
const sizeSlider = () => dock().getByRole('slider', { name: 'Media tile size' })

/** The names on the tiles the dock is drawing, in its order. */
const names = (): Promise<string[]> =>
  cells().evaluateAll((els) =>
    els.map((el) => ((el.querySelector('[class*="dockName"]') as HTMLElement | null)?.textContent ?? '').trim())
  )

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

/**
 * A short red clip with a white bar crossing it, recorded in the page. A
 * browser's own recording carries no length in its header, so the length the
 * bin shows has to come from the clip itself.
 */
async function recordClip(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    canvas.style.cssText = 'position:fixed;left:-1000px;top:0'
    document.body.appendChild(canvas)
    const ctx = canvas.getContext('2d')!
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

/** A tile's thumbnail address: a small file beside the media, which every window shows from asset://. */
const THUMB_SRC = /^asset:\/\/media\/thumbs\/[\w-]+\.jpg$/

/**
 * The average colour of a tile's picture: drawn on the tile, and read from
 * its thumbnail file, since a page may show an asset:// picture but not read
 * its pixels.
 */
const pictureColour = async (a: MediaAsset): Promise<{ r: number; g: number; b: number } | null> => {
  const img = tile(a).locator('img')
  const drawn = await img.evaluate(async (el: HTMLImageElement) => {
    await el.decode().catch(() => undefined)
    return el.naturalWidth > 0
  })
  const src = await img.getAttribute('src')
  if (!drawn || !src) return null
  let picture = src
  if (src.startsWith('asset://media/')) {
    const media = (await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')).paths.media
    const file = join(media, ...src.slice('asset://media/'.length).split('/').map(decodeURIComponent))
    picture = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`
  }
  return h.page.evaluate(async (url: string) => {
    const img = new Image()
    img.src = url
    await img.decode().catch(() => undefined)
    if (!img.naturalWidth) return null
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 18
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0, 32, 18)
    const data = ctx.getImageData(0, 0, 32, 18).data
    let r = 0
    let g = 0
    let b = 0
    for (let i = 0; i < data.length; i += 4) {
      r += data[i]!
      g += data[i + 1]!
      b += data[i + 2]!
    }
    const n = data.length / 4
    return { r: r / n, g: g / n, b: b / n }
  }, picture)
}

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch()

  const files = ['106-dawn.png', '106-cross.png', '106-lilies.png'].map((name, i) => {
    const file = join(SCRATCH, name)
    writeFileSync(file, Buffer.concat([PNG, Buffer.from(`106-${i}`)]))
    return file
  })
  pictures = await invoke<MediaAsset[]>(h.page, 'media:import', files)
  expect(new Set(pictures.map((a) => a.id)).size, 'the fixture pictures did not import as three files').toBe(3)

  const clipFile = join(SCRATCH, '106-loop.webm')
  writeFileSync(clipFile, await recordClip(h.page))
  ;[clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [clipFile])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  await invoke(h.page, 'media:saveFolder', SHELF)
  await invoke(h.page, 'media:move', [pictures[0].id, pictures[1].id], SHELF.id)

  await goTo(h.page, 'service')
  await expect(cells(), 'the bin is not showing the imported media').toHaveCount(4, { timeout: 10_000 })
})

test.afterAll(async () => {
  await h?.close()
})

/* -------------------------------------------------------------- places */

test('the sidebar lists the shelves, and choosing one changes the grid and what the header says', async () => {
  await expect(allMedia()).toBeVisible()
  await expect(allMedia().locator('[class*="shelfCount"]')).toHaveText('4')
  const shelf = sidebar().locator(`button:has-text("${SHELF.name}")`)
  await expect(shelf, 'the shelf is not in the sidebar').toBeVisible()
  await expect(shelf.locator('[class*="shelfCount"]')).toHaveText('2')
  await expect(sidebar().locator('button:has-text("Stock")'), 'Stock is not a source in the sidebar').toBeVisible()
  await expect(crumbs()).toHaveText('All media')

  await shelf.click()
  await expect(crumbs(), 'the header does not say which shelf is open').toHaveText(/Shelves\s*▸\s*106 Backgrounds/)
  await expect(cells()).toHaveCount(2)
  expect((await names()).sort()).toEqual(['106-cross.png', '106-dawn.png'])
  await expect(shelf).toHaveAttribute('aria-current', 'true')

  // Back and forward, as in ProPresenter's bar.
  await dock().getByRole('button', { name: 'Back', exact: true }).click()
  await expect(crumbs()).toHaveText('All media')
  await expect(cells()).toHaveCount(4)
  await dock().getByRole('button', { name: 'Forward', exact: true }).click()
  await expect(crumbs()).toContainText(SHELF.name)
  await expect(cells()).toHaveCount(2)

  await allMedia().click()
  await expect(cells()).toHaveCount(4)
})

test('a shelf made with the sidebar’s + appears in it, and opens', async () => {
  await sidebar().getByRole('button', { name: 'New media shelf' }).click()
  const ask = h.page.getByRole('dialog', { name: 'New shelf' })
  await expect(ask).toBeVisible()
  await ask.getByLabel('Name').fill('106 Countdowns')
  await ask.getByRole('button', { name: 'Create', exact: true }).click()

  await expect(sidebar().locator('button:has-text("106 Countdowns")'), 'the new shelf is not in the sidebar').toBeVisible()
  await expect(crumbs()).toContainText('106 Countdowns')
  await expect(dock().getByText('This shelf is empty', { exact: true })).toBeVisible()
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  expect(snap.mediaFolders.map((f) => f.name)).toContain('106 Countdowns')

  await allMedia().click()
  await expect(cells()).toHaveCount(4)
})

/* -------------------------------------------------------------- filter */

test('the Filter narrows the grid to the names with every word typed', async () => {
  const order = await names()
  const field = dock().getByRole('textbox', { name: 'Filter media' })
  await field.fill('cross')
  await expect(cells()).toHaveCount(1)
  expect(await names()).toEqual(['106-cross.png'])
  // A tile keeps its number on the shelf; the filter does not renumber it.
  await expect(cells().first().locator('[class*="dockIndex"]')).toHaveText(String(order.indexOf('106-cross.png') + 1))

  await field.fill('106 PNG')
  await expect(cells()).toHaveCount(3)
  await field.fill('nothing is called this')
  await expect(cells()).toHaveCount(0)
  await expect(dock().getByText(/^Nothing matches/)).toBeVisible()

  await dock().getByRole('button', { name: 'Clear media filter' }).click()
  await expect(cells()).toHaveCount(4)
  expect(await names()).toEqual(order)
})

/* ------------------------------------------------------------- posters */

test('a video tile shows a poster picture and its length, and the bin plays no video', async () => {
  test.setTimeout(60_000)
  const video = tile(clip)
  await expect(video).toBeVisible()
  await expect(video.locator('img'), 'the video tile has no poster').toHaveCount(1, { timeout: 30_000 })
  await expect.poll(() => video.locator('img').getAttribute('src'), { timeout: 10_000 }).toMatch(THUMB_SRC)
  await expect(video.locator('[data-duration]'), 'the video tile does not show its length').toHaveText(/^\d+:\d\d$/, {
    timeout: 30_000
  })
  await expect(dock().locator('video'), 'a tile is still a video player').toHaveCount(0)

  // The poster is a frame of the clip — red — not a black frame or an icon.
  const colour = await pictureColour(clip)
  expect(colour, 'the poster did not draw').not.toBeNull()
  expect(colour!.r, `the poster is not the clip's frame: ${JSON.stringify(colour)}`).toBeGreaterThan(110)
  expect(colour!.r).toBeGreaterThan(colour!.g + 40)

  // Kept with the file, as a picture's thumbnail is: a file of its own, which the index names.
  const kept = (await invoke<MediaAsset[]>(h.page, 'media:list')).find((a) => a.id === clip.id)!
  expect(kept.thumb).toMatch(THUMB_SRC)
  expect(kept.duration).toBeGreaterThan(0.5)
  expect(kept.duration).toBeLessThan(10)
})

test('a large picture is not decoded at import; its thumbnail comes after, in its own shape', async () => {
  test.setTimeout(60_000)
  // Bigger than the importer decodes on the main process (a megapixel), small on disk: one colour.
  const base64 = await h.page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1600
    canvas.height = 1200
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#1f6feb'
    ctx.fillRect(0, 0, 1600, 1200)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    return btoa(text)
  })
  const file = join(SCRATCH, '106-large.png')
  writeFileSync(file, Buffer.from(base64, 'base64'))
  const [large] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  try {
    expect(large.thumb, 'the import waited for a full-size decode').toBeUndefined()
    const [made] = await invoke<MediaPreview[]>(h.page, 'media:previews', [large.id])
    expect(made?.thumb).toMatch(THUMB_SRC)

    const media = (await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')).paths.media
    const jpeg = readFileSync(join(media, ...made!.thumb!.slice('asset://media/'.length).split('/')))
    const drawn = await h.page.evaluate(async (url: string) => {
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      // A corner: a bar left by the window would be black there.
      const [r, g, b] = ctx.getImageData(2, 2, 1, 1).data
      return { width: img.naturalWidth, height: img.naturalHeight, r, g, b }
    }, `data:image/jpeg;base64,${jpeg.toString('base64')}`)
    expect({ width: drawn.width, height: drawn.height }, 'the thumbnail is not the picture’s shape').toEqual({ width: 320, height: 240 })
    expect(drawn.b, `the thumbnail is not the picture: ${JSON.stringify(drawn)}`).toBeGreaterThan(180)
    expect(drawn.b).toBeGreaterThan(drawn.r + 100)
  } finally {
    await invoke(h.page, 'media:delete', large.id, 'permanently')
  }
})

test('the list shows a row a file, with each video’s length', async () => {
  await dock().getByRole('button', { name: 'List view', exact: true }).click()
  await expect(dock().locator('[data-dock-grid]')).toHaveAttribute('data-view', 'list')
  await expect(cells()).toHaveCount(4)
  await expect(cells().first()).toHaveClass(/dockCellList/)

  // One under another, each starting at the same edge.
  const boxes = await cells().evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.x), y: r.y, h: r.height }
    })
  )
  expect(new Set(boxes.map((b) => b.x)).size, 'the list rows do not line up').toBe(1)
  for (let i = 1; i < boxes.length; i += 1) expect(boxes[i]!.y).toBeGreaterThanOrEqual(boxes[i - 1]!.y + boxes[i - 1]!.h - 1)

  const row = tile(clip)
  await expect(row.locator('[class*="dockLength"]')).toHaveText(/^\d+:\d\d$/)
  await expect(row.locator('[class*="dockName"]')).toHaveText('106-loop.webm')
  await expect(row.locator('img'), 'the list row draws the poster too').toHaveCount(1)
  // A picture has no length.
  await expect(tile(pictures[0]).locator('[class*="dockLength"]')).toHaveText('')
  await expect(dock().locator('video')).toHaveCount(0)

  // The view is kept per booth.
  await expect
    .poll(async () => (await invoke<{ panels: Record<string, number[]> }>(h.page, 'settings:get')).panels.mediaBin?.[1])
    .toBe(1)
  await dock().getByRole('button', { name: 'Grid view', exact: true }).click()
  await expect(dock().locator('[data-dock-grid]')).toHaveAttribute('data-view', 'grid')
})

/* ---------------------------------------------------------------- size */

test('the size slider resizes the tiles, and the size and the sidebar are kept after a restart', async () => {
  test.setTimeout(90_000)
  const before = (await cells().first().boundingBox())!.width
  await sizeSlider().fill('200')
  await expect
    .poll(async () => (await cells().first().boundingBox())!.width, { message: 'the tiles did not grow' })
    .toBeGreaterThan(before + 40)
  await expect
    .poll(async () => (await invoke<{ panels: Record<string, number[]> }>(h.page, 'settings:get')).panels.mediaBin?.[0], {
      timeout: 5000,
      message: 'the size was not saved'
    })
    .toBe(200)

  // The sidebar folds away, and stays folded.
  await dock().getByRole('button', { name: 'Hide media sidebar' }).click()
  await expect(sidebar()).toHaveCount(0)
  await expect
    .poll(async () => (await invoke<{ panels: Record<string, number[]> }>(h.page, 'settings:get')).panels.mediaBin?.[2])
    .toBe(0)

  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile })
  await goTo(h.page, 'service')
  await expect(cells()).toHaveCount(4, { timeout: 15_000 })

  await expect(sizeSlider()).toHaveValue('200')
  await expect.poll(async () => Math.round((await cells().first().boundingBox())!.width)).toBe(200)
  await expect(sidebar(), 'the sidebar came back after a restart').toHaveCount(0)
  await dock().getByRole('button', { name: 'Show media sidebar' }).click()
  await expect(allMedia()).toBeVisible()

  // The poster and the length came back with the file, with no video to make them from again.
  await expect(tile(clip).locator('img')).toHaveAttribute('src', THUMB_SRC)
  expect(await pictureColour(clip), 'the poster did not draw after a restart').not.toBeNull()
  await expect(tile(clip).locator('[data-duration]')).toHaveText(/^\d+:\d\d$/)
  await expect(dock().locator('video')).toHaveCount(0)
})

/* -------------------------------------------------------- media layer */

test('clicking a tile still puts it on the media layer, a video as a video', async () => {
  await invoke(h.page, 'program:clear')
  const picture = tile(pictures[2])
  await picture.click()
  await expect.poll(async () => (await program()).media?.assetId ?? null, { timeout: 6000 }).toBe(pictures[2].id)
  await expect(picture).toHaveAttribute('aria-selected', 'true')
  await expect(picture).toHaveClass(/dockCellSelected/)

  await tile(clip).click()
  await expect.poll(async () => (await program()).media?.assetId ?? null, { timeout: 6000 }).toBe(clip.id)
  expect((await program()).media?.type, 'the poster went up instead of the video').toBe('video')
  await expect(picture).toHaveAttribute('aria-selected', 'false')
  await invoke(h.page, 'program:clear')
})

/* ------------------------------------------------------------- speed */

test('a shelf of three hundred files puts only the rows on screen into the page', async () => {
  test.setTimeout(180_000)
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-106-many-'))
  const files = Array.from({ length: 300 }, (_, i) => {
    const file = join(dir, `106-many-${String(i).padStart(3, '0')}.png`)
    writeFileSync(file, Buffer.concat([PNG, Buffer.from(`106-many-${i}`)]))
    return file
  })
  const importedAt = Date.now()
  const many = await invoke<MediaAsset[]>(h.page, 'media:import', files)
  const importMs = Date.now() - importedAt
  try {
    expect(many).toHaveLength(300)
    await expect(allMedia().locator('[class*="shelfCount"]')).toHaveText('304', { timeout: 15_000 })
    await allMedia().click()
    await expect(cells().first()).toBeVisible()

    const drawn = await cells().count()
    expect(drawn, 'no tiles drawn').toBeGreaterThan(0)
    expect(drawn, `all ${drawn} tiles of a long shelf are on the page`).toBeLessThan(120)

    // Opening a shelf and coming back: measured, and bounded loosely enough for a slow runner.
    const shelf = sidebar().locator(`button:has-text("${SHELF.name}")`)
    const away = Date.now()
    await shelf.click()
    await expect(cells()).toHaveCount(2)
    const toShelfMs = Date.now() - away
    const back = Date.now()
    await allMedia().click()
    await expect.poll(() => cells().count()).toBeGreaterThan(2)
    const toAllMs = Date.now() - back

    // Scrolled to the end, the end is drawn, and the start no longer is.
    const media = (await storeState<MediaAsset[]>(h.page, 'media')).filter((a) => !a.internal && a.kind !== 'audio')
    const first = media[0]!
    const last = media[media.length - 1]!
    await dock()
      .locator('[data-dock-grid]')
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
    await expect(tile(last), 'scrolled to the end, the last file is not drawn').toBeVisible()
    await expect(tile(first)).toHaveCount(0)
    expect(await cells().count()).toBeLessThan(120)

    // Selecting one tile of three hundred re-renders that tile, not the shelf: the click lands at once.
    const picked = Date.now()
    await tile(last).click({ modifiers: ['ControlOrMeta'] })
    await expect(tile(last)).toHaveAttribute('aria-selected', 'true')
    const selectMs = Date.now() - picked

    console.log(
      `106: 304 files — imported in ${importMs} ms; ${drawn} tiles on the page; shelf ${toShelfMs} ms, All media ${toAllMs} ms, select ${selectMs} ms`
    )
    expect(toAllMs, 'coming back to a long All media took too long').toBeLessThan(3000)
    expect(selectMs, 'selecting a tile on a long shelf took too long').toBeLessThan(1500)
  } finally {
    await invoke(h.page, 'media:delete', many.map((a) => a.id), 'permanently')
    await expect(cells()).toHaveCount(4, { timeout: 15_000 })
  }
})
