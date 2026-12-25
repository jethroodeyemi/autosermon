/**
 * Large videos play from a lighter copy, and a stuck video starts again.
 *
 * A church's 4K background froze on its two audience screens: the graphics
 * card's decoders gave out under two 4K streams, with seconds of video
 * buffered, and nothing started it again. A 1080p copy of the same clip played
 * on two screens for minutes. So a video larger than Settings › Outputs ›
 * Screens › Playback size gets a copy at that size, made in the background
 * with the app's own ffmpeg, and every screen plays the copy; the original
 * stays in the library as it is. And a video whose picture stands still while
 * it should be playing is loaded again where it was.
 *
 * Driven with a 4K clip made here by the same ffmpeg, against the files on
 * disk, the addresses the screens are handed and the video on an output.
 */
import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { findEncoder, installEncoder } from '../../src/main/services/stream/encoder'
import type { MediaAsset, Output, Settings } from '../../src/shared/types'

let h: Harness
let ffmpeg = ''
let clip: MediaAsset
let small: MediaAsset
let screen: Page
const SEL = '[data-program-media] video'

/** Width and height of a video file, as ffmpeg reads it. */
const sizeOf = (file: string): { width: number; height: number } => {
  let report = ''
  try {
    execFileSync(ffmpeg, ['-hide_banner', '-i', file], { stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (err) {
    report = String((err as { stderr?: Buffer }).stderr ?? '')
  }
  const m = /Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(report)
  return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 0, height: 0 }
}

const asset = async (id: string): Promise<MediaAsset | undefined> =>
  (await invoke<{ media: MediaAsset[] }>(h.page, 'library:snapshot')).media.find((a) => a.id === id)
const url = (id: string): Promise<string> => invoke<string>(h.page, 'media:url', id)
const playback = (): string => join(h.userData, 'media', 'playback')
const copies = (id: string): string[] => (existsSync(playback()) ? readdirSync(playback()).filter((f) => f.startsWith(id)) : [])
const setSize = (videoPlayback: Settings['display']['videoPlayback']): Promise<unknown> =>
  invoke(h.page, 'settings:patch', { display: { videoPlayback } })
const playing = (): Promise<{ src: string; time: number; paused: boolean }> =>
  screen.evaluate((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement | null
    return { src: v?.currentSrc ?? '', time: v?.currentTime ?? -1, paused: v?.paused ?? true }
  }, SEL)

test.beforeAll(async () => {
  test.setTimeout(300_000)
  const cache = join(process.cwd(), '.cache', 'e2e-stream')
  ffmpeg = process.env.AUTOSERMON_FFMPEG ?? findEncoder(cache) ?? (await installEncoder(cache, () => undefined))
  // Six seconds of 4K, and three of 1080p, with a tone, made here.
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-142-'))
  const make = (name: string, size: string, seconds: number): string => {
    const file = join(dir, name)
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30`, '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file])
    return file
  }
  const big = make('four-k.mp4', '3840x2160', 6)
  const plain = make('ten-eighty.mp4', '1920x1080', 3)
  h = await launch({ env: { AUTOSERMON_FFMPEG: ffmpeg } })
  ;[clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [big])
  ;[small] = await invoke<MediaAsset[]>(h.page, 'media:import', [plain])
})

test.afterAll(async () => {
  await h?.close()
})

test('a 4K video gets a 1080p copy, and the screens are handed the copy', async () => {
  test.setTimeout(240_000)
  // Started a little after launch; then one at a time.
  await expect.poll(async () => (await asset(clip.id))?.playback?.file ?? null, { timeout: 180_000 }).toBe(`playback/${clip.id}-1080.mp4`)
  const recorded = (await asset(clip.id))!.playback!
  expect(recorded).toMatchObject({ target: 1080, width: 3840, height: 2160 })
  const file = join(h.userData, 'media', recorded.file!)
  expect(existsSync(file)).toBe(true)
  expect(sizeOf(file)).toEqual({ width: 1920, height: 1080 })
  // The original is untouched.
  expect(sizeOf(join(h.userData, 'media', clip.file))).toEqual({ width: 3840, height: 2160 })
  expect(await url(clip.id)).toBe(`asset://media/playback/${clip.id}-1080.mp4`)
  const all = await invoke<Record<string, string>>(h.page, 'media:urls')
  expect(all[clip.id]).toBe(`asset://media/playback/${clip.id}-1080.mp4`)

  // A 1080p video is measured and left as it is.
  await expect.poll(async () => (await asset(small.id))?.playback ?? null, { timeout: 60_000 }).toMatchObject({ file: null, width: 1920, height: 1080 })
  expect(await url(small.id)).toBe(`asset://media/${small.file}`)
  expect(copies(small.id)).toEqual([])
})

test('an audience screen plays the copy', async () => {
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  const out = await invoke<Output>(h.page, 'program:addOutput', 'Screen 142', null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes('projection.html') && w.url().includes(out.id)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(out.id))!
  // Beside the desk, as a screen of its own is: a window the desk covers counts as hidden, and a hidden one is left alone.
  await h.app.evaluate(({ BrowserWindow, screen: displays }) => {
    const area = displays.getPrimaryDisplay().workArea
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.webContents.getURL().includes('projection.html')) w.setBounds({ x: area.x + Math.round(area.width * 0.6), y: area.y, width: Math.round(area.width * 0.38), height: Math.round(area.width * 0.38 * 9 / 16) })
      else if (w.isVisible()) w.setBounds({ x: area.x, y: area.y, width: Math.round(area.width * 0.58), height: area.height })
    }
  })
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: true })
  await expect.poll(async () => (await playing()).src, { timeout: 20_000 }).toContain(`playback/${clip.id}-1080.mp4`)
  const a = (await playing()).time
  await screen.waitForTimeout(1500)
  expect((await playing()).time).not.toBe(a)
  const size = await screen.evaluate((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement
    return { width: v.videoWidth, height: v.videoHeight }
  }, SEL)
  expect(size).toEqual({ width: 1920, height: 1080 })
})

test('a video whose picture sticks is started again where it was', async () => {
  // Its time held still, as a decoder that gave out holds it.
  const loads = await screen.evaluate((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement & { __loads?: number }
    v.__loads = 0
    v.addEventListener('loadstart', () => (v.__loads = (v.__loads ?? 0) + 1))
    const at = v.currentTime
    Object.defineProperty(v, 'currentTime', { configurable: true, get: () => at, set: () => undefined })
    return v.__loads
  }, SEL)
  expect(loads).toBe(0)
  await expect
    .poll(() => screen.evaluate((sel) => (document.querySelector(sel) as HTMLVideoElement & { __loads?: number }).__loads ?? 0, SEL), { timeout: 15_000 })
    .toBeGreaterThan(0)
  // Free again, it plays.
  await screen.evaluate((sel) => delete (document.querySelector(sel) as unknown as Record<string, unknown>).currentTime, SEL)
  const t = (await playing()).time
  await expect.poll(async () => (await playing()).time, { timeout: 10_000 }).not.toBe(t)
  expect((await playing()).paused).toBe(false)
})

test('a playing video moves to a new address at its loop, or at once when it sticks', async () => {
  // Original: the screens are handed the 4K file. The copy playing well keeps going until it loops.
  type Hand = Window & { __hand?: Array<{ t: number; copy: boolean; at: number }> }
  await screen.evaluate((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement
    const log: Array<{ t: number; copy: boolean; at: number }> = []
    ;(window as Hand).__hand = log
    const step = (): void => {
      log.push({ t: v.currentTime, copy: v.currentSrc.includes('playback'), at: performance.now() })
      // A timer, not a frame callback: a window behind the desk gets few frames.
      if (log.filter((x) => !x.copy).length < 3) setTimeout(step, 30)
    }
    step()
  }, SEL)
  await setSize('original')
  await expect.poll(() => url(clip.id)).toBe(`asset://media/${clip.file}`)
  try {
    // At the next loop of a 6 s clip, or the one after if the check missed it.
    await expect.poll(() => screen.evaluate(() => ((window as Hand).__hand ?? []).some((x) => !x.copy)), { timeout: 30_000 }).toBe(true)
  } catch (err) {
    console.log('DIAG', await screen.evaluate((sel) => {
      const v = document.querySelector(sel) as HTMLVideoElement
      const log = (window as Hand).__hand ?? []
      return JSON.stringify({ src: v.currentSrc, attr: v.getAttribute('src'), t: v.currentTime, paused: v.paused, ready: v.readyState, vis: document.visibilityState, ds: { ...v.dataset }, n: log.length, last: log.slice(-3) })
    }, SEL))
    throw err
  }
  const handover = await screen.evaluate(() => {
    const log = (window as Hand).__hand ?? []
    const at = log.findIndex((x) => !x.copy)
    return { switched: at > 0 }
  })
  expect(handover.switched).toBe(true)
  // At the loop when it plays well; at once only when it is struggling or reloading (a loaded machine decoding in software).
  const { why, at } = await screen.evaluate((sel) => {
    const d = (document.querySelector(sel) as HTMLVideoElement).dataset
    return { why: d.switched ?? '', at: Number(d.switchedAt ?? -1) }
  }, SEL)
  // 'restart': it was being loaded again after a stall, and the new address went into that load.
  expect(['loop', 'struggle', 'restart'], `switched for "${why}"`).toContain(why)
  // At the loop: the old one had just gone back to the start (the check runs once a second, and can run late).
  if (why === 'loop') expect(at, 'the copy gave way at the loop, not mid-picture').toBeLessThan(2)

  // Automatic again: the copy waits while the original plays; a stall takes it at once.
  await setSize('auto')
  await expect.poll(() => url(clip.id)).toBe(`asset://media/playback/${clip.id}-1080.mp4`)
  await screen.evaluate((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement
    const at = v.currentTime
    Object.defineProperty(v, 'currentTime', { configurable: true, get: () => at, set: () => undefined })
  }, SEL)
  await expect.poll(async () => (await playing()).src, { timeout: 8_000 }).toContain(`playback/${clip.id}-1080.mp4`)
  await screen.evaluate((sel) => delete (document.querySelector(sel) as unknown as Record<string, unknown>).currentTime, SEL)

  // Something else sent up is taken at once.
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: small.id, fit: 'cover', loop: true, autoplay: true, muted: true })
  await expect.poll(async () => (await playing()).src, { timeout: 10_000 }).toContain(`/${small.file}`)
  await invoke(h.page, 'program:clearMedia')
})

test('720p makes a 720p copy in place of the 1080p one; deleting the video deletes its copy', async () => {
  test.setTimeout(240_000)
  await setSize('720')
  await expect.poll(async () => (await asset(clip.id))?.playback?.file ?? null, { timeout: 180_000 }).toBe(`playback/${clip.id}-720.mp4`)
  expect(sizeOf(join(playback(), `${clip.id}-720.mp4`))).toEqual({ width: 1280, height: 720 })
  expect(copies(clip.id)).toEqual([`${clip.id}-720.mp4`])
  expect(await url(clip.id)).toBe(`asset://media/playback/${clip.id}-720.mp4`)
  // The 1080p video is now larger than asked for: it gets one too.
  await expect.poll(async () => (await asset(small.id))?.playback?.file ?? null, { timeout: 120_000 }).toBe(`playback/${small.id}-720.mp4`)

  await invoke(h.page, 'media:delete', [clip.id, small.id], 'file')
  expect(copies(clip.id)).toEqual([])
  expect(copies(small.id)).toEqual([])
  await setSize('auto')
})
