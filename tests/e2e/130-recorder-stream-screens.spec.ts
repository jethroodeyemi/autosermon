/**
 * The Recorder and Stream screens, every control clicked.
 *
 * Every recorder spec before this one started and stopped takes over IPC or
 * with Shift+R, which go through the path with no wait. The Recorder's own
 * Record button awaits the main process, and the "now recording" status it
 * sends first reached the capture before the answer did: the capture started
 * an encoder for the remote start, and then the button made a second one over
 * it, both writing into the same file. These click the buttons, count the
 * encoders, and play the file back.
 *
 * Stand-ins: Chromium's fake camera and microphone, and the pretend ATEM Mini
 * Extreme (atem-fake.ts).
 */
import { expect, test, type Page } from '@playwright/test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { RecorderStatus, Settings } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

/** Every file the recorder has written for a track, newest first. */
function takes(root: string, kind: 'video' | 'audio'): string[] {
  const dir = join(root, kind)
  try {
    return readdirSync(dir)
      .map((f) => join(dir, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  } catch {
    return []
  }
}

/** How many times a byte pattern occurs in a file: a container's header belongs once at the top. */
function occurrences(file: string, pattern: Buffer): number {
  const bytes = readFileSync(file)
  let n = 0
  for (let at = bytes.indexOf(pattern); at >= 0; at = bytes.indexOf(pattern, at + 1)) n += 1
  return n
}

/** One header, at the start: WebM's EBML magic, or MP4's ftyp box. */
function oneContainer(file: string): { kind: string; headers: number } {
  const head = readFileSync(file).subarray(0, 12)
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') return { kind: 'mp4', headers: occurrences(file, Buffer.from('ftyp', 'latin1')) }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return { kind: 'webm', headers: occurrences(file, Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) }
  }
  return { kind: 'unknown', headers: 0 }
}

/** Whether a decoder opens the file and reads its whole length. */
const plays = (page: Page, file: string, tag: 'video' | 'audio'): Promise<string> =>
  page.evaluate(
    async ([path, kind]) => {
      const el = document.createElement(kind)
      el.preload = 'auto'
      el.muted = true
      el.src = 'file:///' + path.split(String.fromCharCode(92)).join('/')
      return new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), 15_000)
        el.onerror = () => {
          clearTimeout(timer)
          resolve(`error ${el.error?.code ?? '?'}`)
        }
        // A MediaRecorder file has no duration in its header; seeking to the end makes the decoder walk it.
        el.onloadedmetadata = () => {
          el.currentTime = 1e6
        }
        el.onseeked = () => {
          clearTimeout(timer)
          resolve(el.duration > 1 ? 'ok' : `too short: ${el.duration}`)
        }
      })
    },
    [file, tag] as const
  )

/* ================================================================ Recorder */

test.describe('the Recorder screen', () => {
  let h: Harness
  let root = ''
  const status = (): Promise<RecorderStatus> => invoke<RecorderStatus>(h.page, 'recorder:status')
  const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
  const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })
  const videoSection = () => h.page.getByRole('region', { name: 'Video recording' })
  const audioSection = () => h.page.getByRole('region', { name: 'Audio recording' })

  /** Counts the encoders made for the capture devices, leaving out the format probe's own. */
  const spyEncoders = (): Promise<void> =>
    h.page.evaluate(() => {
      const w = window as unknown as { __tracks: Set<string>; __encoders: Array<{ kinds: string[]; chunks: number }>; __spied?: boolean }
      w.__encoders = []
      if (w.__spied) return
      w.__spied = true
      w.__tracks = new Set()
      const md = navigator.mediaDevices
      const original = md.getUserMedia.bind(md)
      md.getUserMedia = async (c?: MediaStreamConstraints) => {
        const stream = await original(c)
        stream.getTracks().forEach((t) => w.__tracks.add(t.id))
        return stream
      }
      const Original = window.MediaRecorder
      window.MediaRecorder = class extends Original {
        constructor(stream: MediaStream, options?: MediaRecorderOptions) {
          super(stream, options)
          if (!stream.getTracks().some((t) => w.__tracks.has(t.id))) return
          const entry = { kinds: stream.getTracks().map((t) => t.kind), chunks: 0 }
          w.__encoders.push(entry)
          this.addEventListener('dataavailable', (ev) => {
            if ((ev as BlobEvent).data.size > 0) entry.chunks += 1
          })
        }
      } as typeof MediaRecorder
    })
  const encoders = (): Promise<Array<{ kinds: string[]; chunks: number }>> =>
    h.page.evaluate(() => (window as unknown as { __encoders: Array<{ kinds: string[]; chunks: number }> }).__encoders)

  test.beforeAll(async () => {
    h = await launch({ fakeAudio: true })
    root = join(h.userData, 'takes')
    await invoke(h.page, 'settings:patch', { recorder: { outputFolder: root, audioOnlyEnabled: false } })
    // The spies go in before the screen opens its camera, so its tracks are known.
    await spyEncoders()
    await goTo(h.page, 'recorder')
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible({ timeout: 20_000 })
  })
  test.afterAll(async () => {
    await invoke(h?.page, 'recorder:stop', 'both').catch(() => undefined)
    await h?.close()
  })

  test('Record and Stop make one encoder and a file that plays to its end', async () => {
    test.setTimeout(90_000)
    await spyEncoders()
    const before = takes(root, 'video').length
    await videoSection().getByRole('button', { name: 'Start recording' }).click()
    await expect.poll(async () => (await status()).video.state).toBe('recording')
    await expect(videoSection().getByText('RECORDING', { exact: true })).toBeVisible()
    await h.page.waitForTimeout(4000)
    await videoSection().getByRole('button', { name: 'Stop recording' }).click()
    await expect.poll(async () => (await status()).video.state, { timeout: 20_000 }).toBe('idle')
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible()

    const made = await encoders()
    expect(made, `one take, one encoder: ${JSON.stringify(made)}`).toHaveLength(1)
    await expect.poll(() => takes(root, 'video').length, { timeout: 10_000 }).toBeGreaterThan(before)
    const file = takes(root, 'video')[0]
    expect(statSync(file).size, 'the take is empty').toBeGreaterThan(10_000)
    expect(oneContainer(file).headers, `${file} holds more than one stream`).toBe(1)
    expect(await plays(h.page, file, 'video'), 'a decoder could not read the take to its end').toBe('ok')
  })
})

/* ================================================== Stream, no 3D graphics */

test.describe('automatic switching on a computer with no 3D graphics', () => {
  let h: Harness

  test.afterAll(async () => {
    await h?.close()
  })

  test('the screen says people cannot be counted, and movement is still watched', async () => {
    test.setTimeout(120_000)
    /*
     * The person detector uploads every frame through WebGL, even on the CPU.
     * A virtual machine with no graphics card has none (a Mac CI runner is
     * one), and the detector used to stay silent: no count, no reason. Without
     * the software rasteriser this machine is the same.
     */
    h = await launch({ fakeAudio: true, args: ['--disable-software-rasterizer'] })
    const cam = await h.page.evaluate(async () => {
      await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
      return (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput')!.label
    })
    expect(await h.page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), 'this machine can still draw WebGL').toBe(false)
    await invoke(h.page, 'program:setupScreens')
    await invoke(h.page, 'settings:patch', {
      stream: { switcher: 'app', cameras: [{ id: 'pulpit', name: 'Pulpit', device: cam }], auto: { mode: 'assist', vision: 'offline', lead: 'cam:pulpit' } }
    })
    await goTo(h.page, 'stream')
    const panel = h.page.getByRole('region', { name: 'Automatic switching' })
    await expect(panel).toContainText('People cannot be counted: this computer has no 3D graphics support', { timeout: 60_000 })
    // Movement needs no graphics card: the row for the camera is there, with no count.
    const row = panel.locator('[data-signal="cam:pulpit"]')
    await expect(row).toBeVisible({ timeout: 20_000 })
    await expect(row).toContainText('–')
  })
})
