/**
 * What is up on a screen stays the element it is (17 Oct).
 *
 * - A slide's video background, or its camera layer, that faded in was made
 *   again as the fade ended: the video started over from the top, the camera
 *   closed and opened again, black while it warmed up. The last slide's video,
 *   fading out, was a new element too, and black until it decoded.
 * - The first verse put up faded in, then faded in again at the next timer
 *   tick or publish.
 * - A blackout took down the camera, the media and the slide, so lifting it
 *   opened the camera again and started the slide's videos over.
 * - A theme layer with an entrance played it on the first slide only.
 *
 * Each element is marked, and found again (or not) after the change.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Background, Layer, MediaAsset, Output, Settings, Slide } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const P = 'e2e159'
const ITEM = `${P}-item`
let h: Harness
let screen: Page
let clip: MediaAsset

const words = (id: string, text: string, extra: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'text',
    name: 'Text',
    rect: { x: 160, y: 700, w: 1600, h: 240 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text,
    style: defaultTextStyle({ fontSize: 72 }),
    highlights: [],
    linkedKey: null,
    ...extra
  }) as Layer

const slideOf = (id: string, layers: Layer[], background: Background, duration = 300): Slide => ({
  id,
  kind: 'text',
  background,
  transition: { kind: 'fade', duration },
  layers
})

const video = (): Background => ({ type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: true })
const show = (i: number, slide: Slide): Promise<unknown> =>
  invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: i, slide })

/** A short looping clip, recorded in the operator's window. */
async function recordClip(): Promise<Buffer> {
  const base64 = await h.page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    canvas.style.cssText = 'position:fixed;left:-1000px;top:0'
    document.body.appendChild(canvas)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#3070c0'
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
        ctx.fillStyle = '#3070c0'
        ctx.fillRect(0, 0, 160, 90)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect((t / 20) % 140, 30, 20, 30)
        if (t < 4000) requestAnimationFrame(frame)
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

/** Marks the element `selector` finds on the screen, and says how far its video has got. */
const mark = (selector: string): Promise<number | null> =>
  screen.evaluate((sel) => {
    const el = document.querySelector(sel) as (HTMLElement & { __159?: boolean }) | null
    if (!el) return null
    el.__159 = true
    return el instanceof HTMLVideoElement ? el.currentTime : 0
  }, selector)

/** Whether `selector` finds the marked element, and how far its video has got. */
const found = (selector: string): Promise<{ same: boolean; time: number } | null> =>
  screen.evaluate((sel) => {
    const el = document.querySelector(sel) as (HTMLElement & { __159?: boolean }) | null
    if (!el) return null
    return { same: el.__159 === true, time: el instanceof HTMLVideoElement ? el.currentTime : 0 }
  }, selector)

/** The video of the background on the screen. */
const BG_VIDEO = '[data-program-content] [data-media="background"]'

const playing = (selector: string): Promise<boolean> =>
  screen.evaluate((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement | null
    return Boolean(v && !v.paused && v.readyState >= 2 && v.currentTime > 0.2)
  }, selector)

/** Whether the video `selector` finds moves on over a few frames. */
const advancing = (selector: string): Promise<boolean> =>
  screen.evaluate(async (sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement | null
    if (!v) return false
    const from = v.currentTime
    await new Promise((resolve) => setTimeout(resolve, 400))
    return !v.paused && v.currentTime !== from
  }, selector)

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch({ fakeAudio: true })
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-159-'))
  const file = join(dir, '159-loop.webm')
  writeFileSync(file, await recordClip())
  ;[clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(clip?.kind, 'the recorded clip did not import as a video').toBe('video')

  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  const output = await invoke<Output>(h.page, 'program:addOutput', 'Screen 159', null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes(output.id)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes(output.id))!
  await screen.waitForLoadState('domcontentloaded')
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test('a video background faded in from a cleared screen is the same video when the fade ends, still playing', async () => {
  await invoke(h.page, 'program:clear')
  await expect.poll(() => screen.locator(BG_VIDEO).count()).toBe(0)
  await show(1, slideOf(`${P}-v`, [words(`${P}-v-w`, 'Over the video')], video()))
  // Marked the moment it is there, before its fade has run.
  await expect.poll(() => mark(BG_VIDEO), { timeout: 15_000, intervals: [10] }).not.toBeNull()
  await expect.poll(() => playing(BG_VIDEO), { timeout: 15_000 }).toBe(true)
  // The fade (300 ms) and its hold are long over.
  await screen.waitForTimeout(1500)
  expect((await found(BG_VIDEO))?.same, 'the background video was made again').toBe(true)
  expect(await advancing(BG_VIDEO), 'the background video stopped').toBe(true)
})

test('a slide going out keeps its video playing beneath the next one as it fades', async () => {
  await show(1, slideOf(`${P}-v`, [words(`${P}-v-w`, 'Over the video')], video()))
  await expect.poll(() => playing(BG_VIDEO), { timeout: 15_000 }).toBe(true)
  await mark(BG_VIDEO)
  await show(0, slideOf(`${P}-s`, [words(`${P}-s-w`, 'On a colour')], { type: 'solid', value: '#204060' }, 1200))
  await screen.waitForTimeout(400)
  // Mid-fade: the going background is the video that was up, not a new one starting from black.
  expect((await found(BG_VIDEO))?.same, 'the going background was a new video').toBe(true)
  expect(await advancing(BG_VIDEO), 'the going background stopped').toBe(true)
  await expect.poll(() => screen.locator(BG_VIDEO).count(), { timeout: 5000 }).toBe(0)
})

test('a blackout hides the slide and lifting it brings back the same video, still playing, and silent while hidden', async () => {
  await show(1, slideOf(`${P}-v`, [words(`${P}-v-w`, 'Over the video')], { ...video(), muted: false }))
  await expect.poll(() => playing(BG_VIDEO), { timeout: 15_000 }).toBe(true)
  await mark(BG_VIDEO)
  await invoke(h.page, 'program:blackout', true)
  await expect.poll(() => screen.evaluate(() => document.body.innerText.includes('Over the video'))).toBe(false)
  expect(await screen.evaluate((sel) => (document.querySelector(sel) as HTMLVideoElement | null)?.muted, BG_VIDEO), 'a hidden video kept its sound').toBe(true)
  await screen.waitForTimeout(800)
  await invoke(h.page, 'program:blackout', false)
  await expect.poll(() => screen.evaluate(() => document.body.innerText.includes('Over the video'))).toBe(true)
  expect((await found(BG_VIDEO))?.same, 'lifting the blackout made the video again').toBe(true)
  expect(await advancing(BG_VIDEO), 'the video stopped').toBe(true)
})

test('a camera layer faded in keeps its stream when the fade ends, and through a blackout', async () => {
  const device = await h.page.evaluate(async () => {
    await navigator.mediaDevices.getUserMedia({ video: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
    return (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput')!.label
  })
  const input = { id: `${P}-camera`, name: 'Camera 159', device, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }
  await invoke<Settings>(h.page, 'settings:patch', { inputs: { video: [input] } })
  const camera = {
    id: `${P}-cam`,
    kind: 'videoInput',
    name: 'Camera',
    rect: { x: 1200, y: 80, w: 640, h: 360 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    inputId: input.id,
    fit: 'cover',
    radius: 0
  } as Layer
  const CAM = `[data-program-content] [data-slide-layer="${P}-cam"] video`
  await invoke(h.page, 'program:clear')
  await show(2, slideOf(`${P}-c`, [camera], { type: 'solid', value: '#102030' }))
  await expect.poll(() => screen.evaluate((sel) => (document.querySelector(sel) as HTMLVideoElement | null)?.readyState ?? 0, CAM), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  await mark(CAM)
  const stream = (): Promise<{ same: boolean; live: boolean } | null> =>
    screen.evaluate((sel) => {
      const v = document.querySelector(sel) as (HTMLVideoElement & { __159?: boolean }) | null
      const s = v?.srcObject as MediaStream | null | undefined
      return v ? { same: v.__159 === true, live: Boolean(s?.getVideoTracks().some((t) => t.readyState === 'live')) } : null
    }, CAM)
  await screen.waitForTimeout(1200)
  expect(await stream(), 'the camera was opened again as the fade ended').toEqual({ same: true, live: true })
  await invoke(h.page, 'program:blackout', true)
  await screen.waitForTimeout(500)
  expect(await stream(), 'a blackout closed the camera').toEqual({ same: true, live: true })
  await invoke(h.page, 'program:blackout', false)
  await screen.waitForTimeout(300)
  expect(await stream()).toEqual({ same: true, live: true })
  await invoke(h.page, 'settings:patch', { inputs: { video: [] } })
})

test('the first verse fades in once, not again at the next timer tick', async () => {
  await show(0, slideOf(`${P}-s`, [words(`${P}-s-w`, 'On a colour')], { type: 'solid', value: '#204060' }))
  await screen.waitForTimeout(800)
  await screen.evaluate(() => {
    const w = window as unknown as { __159starts?: number[]; __159on?: boolean }
    w.__159starts = []
    if (w.__159on) return
    w.__159on = true
    document.addEventListener(
      'animationstart',
      (e) => {
        if ((e.target as HTMLElement).closest('[data-program-content]') && e.animationName === 'programFade') w.__159starts?.push(performance.now())
      },
      true
    )
  })
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    ref: 'Test 1:1',
    translation: 'KJV',
    verses: [{ ref: 'Test 1:1', bookIndex: 0, book: 'Test', chapter: 1, verse: 1, text: 'line one of verse A', translation: 'KJV' }]
  })
  await expect.poll(() => screen.evaluate(() => document.body.innerText.includes('line one of verse A'))).toBe(true)
  await screen.waitForTimeout(500)
  const first = await screen.evaluate(() => (window as unknown as { __159starts: number[] }).__159starts.length)
  expect(first, 'the verse did not fade in').toBeGreaterThan(0)
  // A countdown re-draws every screen each second.
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 600 })
  await invoke(h.page, 'timer:start')
  await screen.waitForTimeout(2500)
  await invoke(h.page, 'timer:reset')
  expect(await screen.evaluate(() => (window as unknown as { __159starts: number[] }).__159starts.length), 'the verse faded in again').toBe(first)
})

test('a theme layer with an entrance plays it on every slide', async () => {
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  await screen.evaluate(() => {
    const w = window as unknown as { __159enter?: number; __159enterOn?: boolean }
    w.__159enter = 0
    if (w.__159enterOn) return
    w.__159enterOn = true
    document.addEventListener(
      'animationstart',
      (e) => {
        if (e.animationName.startsWith('layerEnter-')) w.__159enter = (w.__159enter ?? 0) + 1
      },
      true
    )
  })
  const logo = (text: string): Layer => words('theme-layer:159:logo', text, { entrance: 'rise', rect: { x: 80, y: 80, w: 600, h: 160 } })
  const entrances = (): Promise<number> => screen.evaluate(() => (window as unknown as { __159enter: number }).__159enter)
  await show(3, slideOf(`${P}-e0`, [logo('Welcome')], { type: 'solid', value: '#203040' }))
  await expect.poll(entrances, { timeout: 5000 }).toBe(1)
  await screen.waitForTimeout(900)
  await show(4, slideOf(`${P}-e1`, [logo('Welcome')], { type: 'solid', value: '#203040' }))
  await expect.poll(entrances, { timeout: 5000 }).toBe(2)
  // And an unrelated change on the same slide does not play it again.
  await screen.waitForTimeout(900)
  await invoke(h.page, 'program:blackout', true)
  await invoke(h.page, 'program:blackout', false)
  await screen.waitForTimeout(900)
  expect(await entrances()).toBe(2)
})

test('media sent over other media keeps it up until the new one can be seen: no black between them', async () => {
  await invoke(h.page, 'program:clear')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-159-picture-')), '159-picture.png')
  writeFileSync(file, Buffer.concat([png, Buffer.from('159')]))
  const [picture] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  await invoke(h.page, 'program:showMedia', { type: 'image', value: '', assetId: picture!.id, fit: 'cover' })
  await expect.poll(() => screen.locator('[data-program-media]:not([data-waiting])').count(), { timeout: 10_000 }).toBe(1)

  // Every frame from here: whether anything on the media layer is seen, and how far the new video is decoded once it is.
  await screen.evaluate(() => {
    const w = window as unknown as { __159frames: Array<{ seen: boolean; ready: number | null }>; __159stop: boolean }
    w.__159frames = []
    w.__159stop = false
    const frame = (): void => {
      const up = document.querySelector<HTMLElement>('[data-program-media]')
      const shown = Boolean(up && !up.hasAttribute('data-waiting'))
      const video = up?.querySelector('video')
      w.__159frames.push({ seen: shown || Boolean(document.querySelector('[data-program-media-going]')), ready: shown && video ? video.readyState : null })
      if (!w.__159stop) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await invoke(h.page, 'program:showMedia', video())
  await expect.poll(() => playing('[data-program-media] video'), { timeout: 15_000 }).toBe(true)
  await expect.poll(() => screen.locator('[data-program-media-going]').count(), { timeout: 5000 }).toBe(0)
  const frames = await screen.evaluate(() => {
    const w = window as unknown as { __159frames: Array<{ seen: boolean; ready: number | null }>; __159stop: boolean }
    w.__159stop = true
    return w.__159frames
  })
  expect(frames.length, 'the screen drew no frames').toBeGreaterThan(5)
  expect(frames.filter((f) => !f.seen).length, 'frames with nothing on the media layer').toBe(0)
  expect(frames.filter((f) => f.ready !== null && f.ready < 2).length, 'the video was shown before its first frame').toBe(0)
  await invoke(h.page, 'program:clearMedia')
  await expect.poll(() => screen.locator('[data-program-media], [data-program-media-going]').count()).toBe(0)
})
