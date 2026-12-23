/**
 * Pictures nobody watches move draw a video from its poster frame, not a player.
 *
 * A song on a motion background drew a video player in every thumbnail of its
 * deck, and so did the Program preview's tile of a screen switched off (the
 * operator's own monitor, on every computer with a projector) and a stage
 * screen's next-slide picture: each a decoder the screens needed, and two 4K
 * decodes stall a small graphics card. They are drawn from the small picture
 * the media bin shows. The screens play, and in the Program preview the tile
 * of the first screen that is on, an audience screen before a stage one.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import { blankStageLayout, newStageObject } from '../../src/shared/stage'
import type { MediaPreview } from '../../src/shared/ipc'
import type { Background, MediaAsset, Output, ServiceItem } from '../../src/shared/types'

const P = '162'
const SCRATCH = mkdtempSync(join(tmpdir(), `autosermon-${P}-`))

let h: Harness
let clip: MediaAsset
let ON: Output
let OFF: Output
const switchedOff: string[] = []

test.describe.configure({ mode: 'serial' })

/** A short red clip with a white bar crossing it, recorded in the page. */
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

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string): Promise<Page> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = windowFor(id)
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      await win.waitForSelector('body', { timeout: 10_000 })
      return win
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`no window for output ${id}`)
}

const motion = (): Background => ({ type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: true })

const song = (): ServiceItem => ({
  id: `${P}-song`,
  name: `${P} Song`,
  kind: 'song',
  color: '#8b9cf5',
  themeId: null,
  arrangement: null,
  folderId: null,
  tags: [],
  slides: [
    textSlide(`${P} first line`, { id: `${P}-s1`, background: motion(), transition: { kind: 'none', duration: 0 } }),
    textSlide(`${P} second line`, { id: `${P}-s2`, background: motion(), transition: { kind: 'none', duration: 0 } }),
    textSlide(`${P} third line`, { id: `${P}-s3`, background: motion(), transition: { kind: 'none', duration: 0 } })
  ],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

/** Whether a poster picture under `scope` has loaded, and how many video players are there. */
const drawn = (page: Page, scope: string): Promise<{ posters: number; videos: number }> =>
  page.evaluate((sel) => {
    const roots = Array.from(document.querySelectorAll(sel))
    const posters = roots.flatMap((r) => Array.from(r.querySelectorAll<HTMLImageElement>('img[data-media-poster]')))
    return {
      posters: posters.filter((img) => img.complete && img.naturalWidth > 0).length,
      videos: roots.reduce((n, r) => n + r.querySelectorAll('video').length, 0)
    }
  }, scope)

/** A playing video under `scope` on `page`. */
const plays = (page: Page, scope: string): Promise<boolean> =>
  page.evaluate((sel) => {
    const v = document.querySelector<HTMLVideoElement>(`${sel} video`)
    return Boolean(v && !v.paused && v.readyState >= 2)
  }, scope)

const tile = (name: string): Locator => h.page.locator('[data-right-rail]:visible [data-multiview] > div').filter({ hasText: name })

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch({ userData: mkdtempSync(join(tmpdir(), `autosermon-e2e-${P}-`)) })
  // Nothing opens over the operator's own screens: two placeholders are the screens under test.
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  ON = await invoke<Output>(h.page, 'program:addOutput', `${P} Projector`, null, { windowed: true })
  OFF = await invoke<Output>(h.page, 'program:addOutput', `${P} Desk monitor`, null, { windowed: true })
  OFF = await invoke<Output>(h.page, 'program:updateOutput', OFF.id, { enabled: false })

  const file = join(SCRATCH, `${P}-loop.webm`)
  writeFileSync(file, await recordClip(h.page))
  ;[clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')
  // Its poster, as the media bin shows it.
  await expect
    .poll(async () => Boolean((await invoke<MediaPreview[]>(h.page, 'media:previews', [clip.id]))[0]?.thumb), { timeout: 30_000 })
    .toBe(true)

  await invoke(h.page, 'library:saveItem', song())
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await awaitWindow(ON.id)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:clearMedia').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
    await invoke(h.page, 'library:deleteItem', `${P}-song`).catch(() => undefined)
  }
  await h?.close()
})

test('a deck on a motion background draws its thumbnails from the poster, and the screen plays it', async () => {
  await goTo(h.page, 'service')
  await h.page.evaluate(
    (id) => {
      const S = (window as unknown as { __STORE__: { getState: () => { refreshLibrary: () => Promise<void>; setActiveItem: (i: string) => void } } })
        .__STORE__
      return S.getState()
        .refreshLibrary()
        .then(() => S.getState().setActiveItem(id))
    },
    `${P}-song`
  )
  await expect(h.page.locator('[data-slide-index="2"]:visible').first()).toBeVisible({ timeout: 10_000 })
  await expect.poll(() => drawn(h.page, '[data-slide-index]'), { timeout: 15_000 }).toEqual({ posters: 3, videos: 0 })

  await invoke(h.page, 'program:show', { type: 'slide', itemId: `${P}-song`, slideIndex: 0, slide: song().slides[0] })
  const screen = await awaitWindow(ON.id)
  await expect.poll(() => plays(screen, '[data-program-content]'), { timeout: 15_000 }).toBe(true)
  await invoke(h.page, 'program:clear')
})

test('the Program preview draws a switched-off screen still, and plays the one that is on', async () => {
  await goTo(h.page, 'service')
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setProgramWatching: (w: string) => void } } }).__STORE__
    S.getState().setProgramWatching('all')
  })
  await invoke(h.page, 'program:showMedia', motion())
  await expect(tile(OFF.name)).toHaveCount(1, { timeout: 10_000 })
  await expect(tile(OFF.name)).toContainText('off')
  await expect
    .poll(() => tile(OFF.name).evaluate((el) => {
      const media = el.querySelector('[data-program-media]')
      const poster = media?.querySelector<HTMLImageElement>('img[data-media-poster]')
      return { poster: Boolean(poster?.complete && poster.naturalWidth > 0), videos: el.querySelectorAll('video').length }
    }), { timeout: 15_000 })
    .toEqual({ poster: true, videos: 0 })
  await expect.poll(() => tile(ON.name).locator('[data-program-media] video').count(), { timeout: 15_000 }).toBe(1)
  const screen = await awaitWindow(ON.id)
  await expect.poll(() => plays(screen, '[data-program-media]'), { timeout: 15_000 }).toBe(true)

  // Switched on, it stays still: the panel plays one screen, the first that is on, so it opens one decoder.
  await invoke(h.page, 'program:updateOutput', OFF.id, { enabled: true })
  await expect(tile(OFF.name)).not.toContainText('· off')
  await expect
    .poll(() => tile(OFF.name).evaluate((el) => ({
      poster: Boolean(el.querySelector<HTMLImageElement>('[data-program-media] img[data-media-poster]')?.naturalWidth),
      videos: el.querySelectorAll('video').length
    })), { timeout: 15_000 })
    .toEqual({ poster: true, videos: 0 })
  await expect.poll(() => tile(ON.name).locator('[data-program-media] video').count(), { timeout: 15_000 }).toBe(1)
  await invoke(h.page, 'program:updateOutput', OFF.id, { enabled: false })
  await expect.poll(() => tile(OFF.name).locator('[data-program-media] video').count(), { timeout: 15_000 }).toBe(0)
  await invoke(h.page, 'program:clearMedia')
})

test('the Program preview plays an audience screen before a stage screen listed above it', async () => {
  // A stage monitor first in Settings → Outputs, the projector after it.
  await invoke(h.page, 'program:updateOutput', ON.id, { role: 'stage' })
  await invoke(h.page, 'program:updateOutput', OFF.id, { enabled: true })
  await invoke(h.page, 'program:showMedia', motion())
  await expect(tile(OFF.name)).not.toContainText('· off', { timeout: 10_000 })
  await expect.poll(() => tile(OFF.name).locator('[data-program-media] video').count(), { timeout: 15_000 }).toBe(1)
  await expect.poll(() => tile(ON.name).locator('video').count(), { timeout: 15_000 }).toBe(0)
  await invoke(h.page, 'program:clearMedia')
  await invoke(h.page, 'program:updateOutput', OFF.id, { enabled: false })
  await invoke(h.page, 'program:updateOutput', ON.id, { role: 'audience' })
})

test('a stage screen’s next-slide picture is drawn still, and its current slide plays', async () => {
  await invoke(h.page, 'program:updateOutput', ON.id, { role: 'stage', stageLayoutId: 'stage-pictures' })
  await invoke(h.page, 'program:show', { type: 'slide', itemId: `${P}-song`, slideIndex: 0, slide: song().slides[0] })
  const stage = await awaitWindow(ON.id)
  await expect.poll(() => drawn(stage, '[data-stage-picture="next"]'), { timeout: 15_000 }).toEqual({ posters: 1, videos: 0 })
  await expect.poll(() => plays(stage, '[data-stage-picture="current"]'), { timeout: 15_000 }).toBe(true)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:updateOutput', ON.id, { role: 'audience' })
})

test('the Program preview of a stage layout made of screens plays one of its pictures, and the stage screen plays them all', async () => {
  const layout = {
    ...blankStageLayout(`${P} Screens`),
    id: `${P}-layout`,
    objects: [
      { ...newStageObject('current-slide'), id: `${P}-now`, rect: { x: 0, y: 0, w: 900, h: 506 } },
      { ...newStageObject('output'), id: `${P}-screen`, outputId: ON.id, rect: { x: 960, y: 0, w: 900, h: 506 } }
    ]
  }
  await invoke(h.page, 'library:saveStageLayout', layout)
  await invoke(h.page, 'program:updateOutput', OFF.id, { role: 'stage', stageLayoutId: layout.id, enabled: true })
  await h.page.evaluate((id) => {
    const S = (window as unknown as { __STORE__: { getState: () => { setProgramWatching: (w: string) => void } } }).__STORE__
    S.getState().setProgramWatching(id)
  }, OFF.id)
  await invoke(h.page, 'program:showMedia', motion())
  const preview = h.page.locator('[data-program-preview]:visible')
  const objects = (page: Page | Locator): Promise<Record<string, number>> =>
    page.locator('[data-stage-object-id]').evaluateAll((els) => Object.fromEntries(els.map((el) => [el.getAttribute('data-stage-object-id')!, el.querySelectorAll('video').length])))
  await expect.poll(() => objects(preview), { timeout: 15_000 }).toEqual({ [`${P}-now`]: 0, [`${P}-screen`]: 1 })
  await expect.poll(() => preview.locator(`[data-stage-object-id="${P}-now"] img[data-media-poster]`).count(), { timeout: 15_000 }).toBe(1)
  const stage = await awaitWindow(OFF.id)
  await expect.poll(() => objects(stage), { timeout: 15_000 }).toEqual({ [`${P}-now`]: 1, [`${P}-screen`]: 1 })
  await invoke(h.page, 'program:clearMedia')
  await invoke(h.page, 'program:updateOutput', OFF.id, { role: 'audience', enabled: false })
  await invoke(h.page, 'library:deleteStageLayout', layout.id)
})
