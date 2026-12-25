/**
 * What the Live page's specs share: a camera that is a clip, the page's keys
 * by their marks, and a recording read back.
 *
 * The camera is a clip rather than Chromium's pretend one. The flag that
 * answers the pretend camera's prompt by itself also makes a page's capture
 * of itself the pretend camera's picture, so a recording made with it shows
 * nothing of the program.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, invoke, launch, type Harness } from './helpers'
import { mediaAccess } from './settings-kit'
import { findEncoder, installEncoder } from '../../src/main/services/stream/encoder'
import type { RecorderStatus, Settings, StreamState } from '../../src/shared/types'
import type { SwitcherCommand, SwitcherView } from '../../src/shared/switcher'

export type Rgb = readonly [number, number, number]

/** The camera's picture: one colour on its left half, the other on its right. */
export const LEFT: Rgb = [210, 40, 160]
export const RIGHT: Rgb = [20, 150, 170]

/** Video levels, as a YUV clip holds them. */
const yuv = ([r, g, b]: Rgb): [number, number, number] => [
  Math.round(16 + (65.481 * r + 128.553 * g + 24.966 * b) / 255),
  Math.round(128 + (-37.797 * r - 74.203 * g + 112 * b) / 255),
  Math.round(128 + (112 * r - 93.786 * g - 18.214 * b) / 255)
]

/** Half a second of 640 × 360 at 30 frames a second, played round and round: the two colours, and a white block moving along the middle. */
function writeClip(path: string): void {
  const [w, h, frames] = [640, 360, 15]
  const file = openSync(path, 'w')
  writeSync(file, `YUV4MPEG2 W${w} H${h} F30:1 Ip A1:1 C420jpeg\n`)
  const plane = (width: number, height: number, left: number, right: number, spot: number, at: number): Buffer => {
    const out = Buffer.alloc(width * height, left)
    for (let y = 0; y < height; y++) out.fill(right, y * width + width / 2, (y + 1) * width)
    const [size, x0] = [Math.round(height / 9), Math.round((at / frames) * (width - height / 9))]
    for (let y = Math.round(height * 0.45); y < Math.round(height * 0.45) + size; y++) out.fill(spot, y * width + x0, y * width + x0 + size)
    return out
  }
  const [a, b] = [yuv(LEFT), yuv(RIGHT)]
  for (let i = 0; i < frames; i++) {
    writeSync(file, 'FRAME\n')
    writeSync(file, plane(w, h, a[0], b[0], 235, i))
    for (const c of [1, 2] as const) writeSync(file, plane(w / 2, h / 2, a[c], b[c], 128, i))
  }
  closeSync(file)
}

export interface LiveHarness extends Harness {
  /** The camera's and the microphone's names. */
  cam: string
  mic: string
}

/** The app with a camera and a microphone plugged in, and no AI provider. */
export async function launchLive(options: { env?: Record<string, string>; args?: string[] } = {}): Promise<LiveHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-clip-'))
  const clip = join(dir, 'camera.y4m')
  writeClip(clip)
  const h = await launch({
    args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`, ...(options.args ?? [])],
    env: { ...NO_AI_KEYS, ...options.env }
  })
  // The clip needs no permission, but the page says when the system has the camera switched off, as GitHub's Windows machine has.
  await mediaAccess(h, 'granted')
  const [cam, mic] = await h.page.evaluate(async () => {
    await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
    const all = await navigator.mediaDevices.enumerateDevices()
    return [
      all.find((d) => d.kind === 'videoinput')!.label,
      all.find((d) => d.kind === 'audioinput' && !/default|communications/i.test(d.deviceId))!.label
    ]
  })
  return {
    ...h,
    cam,
    mic,
    async close() {
      try {
        await h.close()
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    }
  }
}

/** Two video inputs on the one camera, called Pulpit and Choir, and the microphone. */
export const twoCameras = (h: LiveHarness): Record<string, unknown> => ({
  audio: [{ id: 'mic1', name: 'Pulpit mic', device: h.mic }],
  video: [
    { id: 'pulpit', name: 'Pulpit', device: h.cam, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false },
    { id: 'choir', name: 'Choir', device: h.cam, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: true }
  ]
})

export const stream = (h: Harness): Promise<StreamState> => invoke<StreamState>(h.page, 'stream:state')
export const view = async (h: Harness): Promise<SwitcherView> => (await stream(h)).switcher
export const settings = (h: Harness): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
export const recording = (h: Harness): Promise<RecorderStatus> => invoke<RecorderStatus>(h.page, 'recorder:status')
export const press = (h: Harness, command: SwitcherCommand): Promise<unknown> => invoke(h.page, 'stream:command', command)

/** The hidden window the program is drawn, recorded and sent in. */
export async function streamWindow(h: Harness): Promise<Page> {
  const find = (): Page | undefined => h.app.windows().find((w) => w.url().includes('stream.html'))
  await expect.poll(() => find() !== undefined, { timeout: 20_000, message: 'the stream window is not open' }).toBe(true)
  return find()!
}

/** The cameras open in the stream window. */
export const camerasOpen = (h: LiveHarness): Promise<void> =>
  expect.poll(async () => (await stream(h)).engine.devices[h.cam], { timeout: 20_000, message: 'the camera did not open' }).toBe('ok')

/* ------------------------------------------------- the page, by its marks */

export const bus = (page: Page, which: 'program' | 'preview', source: string): Locator => page.locator(`[data-bus="${which}"][data-source="${source}"]`)
export const tile = (page: Page, source: string): Locator => page.locator(`div[data-source="${source}"]:not([data-monitor])`)
/** Cut, Auto and Fade to black. */
export const action = (page: Page, name: 'cut' | 'auto' | 'ftb'): Locator => page.locator(`[data-action="${name}"]`)
/** A key of one of the panel's groups: "Key 1", "On". */
export const key = (page: Page, group: string, name: string): Locator => page.getByRole('group', { name: group, exact: true }).getByRole('button', { name, exact: true })
export const recordKey = (page: Page, name: 'Rec' | 'Stop'): Locator => page.getByRole('button', { name: `Record ${name}`, exact: true })
export const streamKey = (page: Page, name: 'On air' | 'Off'): Locator => page.getByRole('button', { name: `Stream ${name}`, exact: true })

/** A palette, open. */
export async function palette(page: Page, id: string): Promise<Locator> {
  const p = page.locator(`[data-palette="${id}"]`)
  const head = p.locator('button[aria-expanded]').first()
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  return p
}

/* ----------------------------------------------------------- a recording */

let encoder: string | null = null

/** ffmpeg, fetched once into the cache: what a recording is read back with, and what a stream is sent to. */
export async function ffmpeg(): Promise<string> {
  const cache = join(__dirname, '..', '..', '.cache', 'e2e-stream')
  return (encoder ??= process.env.AUTOSERMON_FFMPEG ?? findEncoder(cache) ?? (await installEncoder(cache, () => undefined)))
}

/** Every file recorded for a part, newest first. */
export function takes(root: string, part: 'video' | 'audio'): string[] {
  const dir = join(root, part)
  try {
    return readdirSync(dir)
      .map((f) => join(dir, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  } catch {
    return []
  }
}

/** What a file is from its bytes, and how many headers are in it: one take is one container. */
export function container(file: string): { kind: 'mp4' | 'webm' | 'unknown'; headers: number } {
  const bytes = readFileSync(file)
  const count = (mark: Buffer): number => {
    let n = 0
    for (let at = bytes.indexOf(mark); at >= 0; at = bytes.indexOf(mark, at + 1)) n += 1
    return n
  }
  const ebml = Buffer.from([0x1a, 0x45, 0xdf, 0xa3])
  if (bytes.subarray(4, 8).toString('latin1') === 'ftyp') return { kind: 'mp4', headers: count(Buffer.from('ftyp', 'latin1')) }
  if (bytes.subarray(0, 4).equals(ebml)) return { kind: 'webm', headers: count(ebml) }
  return { kind: 'unknown', headers: 0 }
}

/** Whether the app's own player opens a file and reads it to its end; how long it is, in seconds, or what went wrong. */
export const played = (page: Page, file: string, tag: 'video' | 'audio'): Promise<number | string> =>
  page.evaluate(
    async ([path, kind]) => {
      const el = document.createElement(kind)
      el.preload = 'auto'
      el.muted = true
      el.src = 'file:///' + path.split(String.fromCharCode(92)).join('/')
      return new Promise<number | string>((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), 15_000)
        const done = (v: number | string): void => {
          clearTimeout(timer)
          resolve(v)
        }
        el.onerror = () => done(`error ${el.error?.code ?? '?'}`)
        // A recording has no length in its header; seeking to the end makes the player walk it.
        el.onloadedmetadata = () => (el.currentTime = 1e6)
        el.onseeked = () => done(el.duration)
      })
    },
    [file, tag] as const
  )

/** What ffmpeg says a file holds. */
export async function probe(file: string): Promise<string> {
  return spawnSync(await ffmpeg(), ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr
}

/** When each of a video's frames is shown, in seconds. */
export async function frameTimes(file: string): Promise<number[]> {
  const said = spawnSync(await ffmpeg(), ['-hide_banner', '-i', file, '-an', '-vf', 'showinfo', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1e8 }).stderr
  return [...said.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]))
}

/** The loudest a file gets, in dB. */
export async function loudest(file: string): Promise<number> {
  const said = spawnSync(await ffmpeg(), ['-hide_banner', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  return Number(/max_volume: (-?[\d.]+) dB/.exec(said)?.[1] ?? '-999')
}

/** The colours of a video's frame at a time, at points given as parts of its width and height. */
export async function colorsAt(file: string, seconds: number, points: ReadonlyArray<readonly [number, number]>): Promise<Rgb[]> {
  const [w, h] = [160, 90]
  const raw = spawnSync(
    await ffmpeg(),
    ['-hide_banner', '-loglevel', 'error', '-i', file, '-ss', String(seconds), '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: 1e7 }
  ).stdout
  if (raw.length < w * h * 3) throw new Error(`no frame at ${seconds} s of ${file}`)
  return points.map(([x, y]) => {
    const at = (Math.floor(y * h) * w + Math.floor(x * w)) * 3
    return [raw[at], raw[at + 1], raw[at + 2]] as const
  })
}

/** Whether two colours are the same but for what a camera's levels and an encoder do to them. */
export const near = (a: Rgb, b: Rgb, by = 40): boolean => a.every((v, i) => Math.abs(v - b[i]) <= by)
