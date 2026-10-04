/**
 * The browser display, the parts spec 57 and 96 leave out: a playing media
 * video, the scripture and note flags, the timer, the screen colour and a
 * dropped connection.
 *
 * The page is client code in a template string, so it is opened the way a phone
 * or a smart TV opens it: a plain Chromium on the server's address.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { MediaAsset, Output, ServerStatus } from '../../src/shared/types'

let h: Harness
let browser: Browser
let display: Page
let mirrored: Output
const PORT = 20_195
const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-web-'))

/** A profile on Standard, the plan that includes the web display (see spec 57). */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-132-web-profile-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec132web@church.test',
        plan: 'standard',
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch({ userData: standardProfile() })
  await invoke(h.page, 'settings:patch', { network: { port: PORT } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)

  // The browser mirrors a placeholder of its own, so a test can change its look.
  mirrored = await invoke<Output>(h.page, 'program:addOutput', '132 Browser', null, { windowed: true })
  await invoke(h.page, 'settings:patch', { display: { web: { outputId: mirrored.id } } })
  await invoke(h.page, 'program:setLive', true)

  browser = await chromium.launch()
  display = await browser.newPage()
  await display.goto(`http://127.0.0.1:${PORT}/display`)
  await display.waitForTimeout(800)
})

test.afterAll(async () => {
  await browser?.close()
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:clearMedia').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'settings:patch', { display: { web: { outputId: null } } }).catch(() => undefined)
    if (mirrored) await invoke(h.page, 'program:removeOutput', mirrored.id).catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

/* ------------------------------------------------------- the media video */

/** A short WebM recorded in the page: red, with a white block moving across it. */
async function recordClip(): Promise<Buffer> {
  const base64 = await h.page.evaluate(async () => {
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

interface MediaLayer {
  videos: number
  playing: boolean
  marked: boolean
  fit: string
  dim: string
}

const mediaLayer = (): Promise<MediaLayer> =>
  display.evaluate(() => {
    const el = document.getElementById('medial')!
    const video = el.querySelector('video') as (HTMLVideoElement & { __mark?: string }) | null
    const dim = el.querySelector(':scope > .dim') as HTMLElement | null
    return {
      videos: el.querySelectorAll('video').length,
      playing: Boolean(video && !video.paused && video.readyState >= 2),
      marked: video?.__mark === 'first',
      fit: video?.style.objectFit ?? '',
      dim: dim?.style.backgroundColor ?? ''
    }
  })

test('a media video keeps playing when its dim or fit is changed', async () => {
  test.setTimeout(120_000)
  const file = join(SCRATCH, 'loop.webm')
  writeFileSync(file, await recordClip())
  const [clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  const background = (extra: Record<string, unknown>): Record<string, unknown> => ({
    type: 'video',
    value: '',
    assetId: clip.id,
    fit: 'fill',
    loop: true,
    muted: true,
    ...extra
  })

  await invoke(h.page, 'program:showMedia', background({ dim: 0.2 }))
  await expect.poll(mediaLayer, { timeout: 15_000 }).toMatchObject({ videos: 1, playing: true, fit: 'fill', dim: 'rgba(0, 0, 0, 0.2)' })
  // Mark this very element: a rebuilt one would not carry it.
  await display.evaluate(() => {
    const video = document.querySelector('#medial video') as HTMLVideoElement & { __mark?: string }
    video.__mark = 'first'
  })

  // The dim slider on the desk.
  for (const dim of [0.4, 0.6, 0.8]) {
    await invoke(h.page, 'program:showMedia', background({ dim }))
    await expect.poll(mediaLayer, { timeout: 10_000 }).toMatchObject({ dim: `rgba(0, 0, 0, ${dim})` })
    expect(await mediaLayer(), `the clip started over when the dim became ${dim}`).toMatchObject({ videos: 1, marked: true, playing: true })
  }

  // Taking the dim off removes the layer, still on the same clip.
  await invoke(h.page, 'program:showMedia', background({ dim: 0 }))
  await expect.poll(mediaLayer, { timeout: 10_000 }).toMatchObject({ dim: '' })
  expect(await mediaLayer(), 'the clip started over when the dim was taken off').toMatchObject({ videos: 1, marked: true, playing: true })

  // A plain fit change restyles the same element.
  await invoke(h.page, 'program:showMedia', background({ dim: 0, fit: 'contain' }))
  await expect.poll(mediaLayer, { timeout: 10_000 }).toMatchObject({ fit: 'contain' })
  expect(await mediaLayer(), 'the clip started over when the fit changed').toMatchObject({ videos: 1, marked: true, playing: true })

  // Scale + Blur draws the clip in a frame of its own, so that one is a new element, and it plays.
  await invoke(h.page, 'program:showMedia', background({ dim: 0, fit: 'blur' }))
  await expect.poll(() => display.evaluate(() => document.querySelectorAll('#medial [data-media-fit="blur"] video').length), { timeout: 10_000 }).toBe(1)
  await expect
    .poll(() => display.evaluate(() => Array.from(document.querySelectorAll<HTMLVideoElement>('#medial video')).some((v) => !v.paused && v.readyState >= 2)), {
      timeout: 15_000
    })
    .toBe(true)

  // Clearing the media layer takes the clip away.
  await invoke(h.page, 'program:clearMedia')
  await expect.poll(() => display.evaluate(() => document.querySelectorAll('#medial video').length), { timeout: 10_000 }).toBe(0)
})
