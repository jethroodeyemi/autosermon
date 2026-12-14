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
import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { RecorderStatus, Settings, StreamState } from '../../src/shared/types'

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
      const w = window as unknown as {
        __tracks: Set<string>
        __streams: MediaStream[]
        __calls: string[]
        __refuse: { kind: 'video' | 'audio'; name: string } | null
        __encoders: Array<{ kinds: string[]; chunks: number }>
        __spied?: boolean
      }
      w.__encoders = []
      if (w.__spied) return
      w.__spied = true
      w.__tracks = new Set()
      w.__streams = []
      w.__calls = []
      w.__refuse = null
      const md = navigator.mediaDevices
      const original = md.getUserMedia.bind(md)
      md.getUserMedia = async (c?: MediaStreamConstraints) => {
        w.__calls.push(JSON.stringify(c))
        // A camera request carries video; a microphone-only one does not.
        if (w.__refuse && w.__refuse.kind === (c?.video ? 'video' : 'audio')) {
          throw new DOMException('refused by the test', w.__refuse.name)
        }
        const stream = await original(c)
        w.__streams.push(stream)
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

  /** Makes every request for a camera (or a microphone) fail the way a busy or missing device does. */
  const refuse = (kind: 'video' | 'audio' | null, name = 'NotReadableError'): Promise<void> =>
    h.page.evaluate(
      ([k, n]) => {
        ;(window as unknown as { __refuse: unknown }).__refuse = k ? { kind: k, name: n } : null
      },
      [kind, name] as const
    )
  /** Every getUserMedia request since the last forget(), as JSON. */
  const requests = (): Promise<string[]> => h.page.evaluate(() => (window as unknown as { __calls: string[] }).__calls)
  const forget = (): Promise<void> =>
    h.page.evaluate(() => {
      ;(window as unknown as { __calls: string[] }).__calls = []
    })
  /** The tracks of the newest stream opened for a kind of device, and whether they still run. */
  const live = (kind: 'video' | 'audio'): Promise<string[]> =>
    h.page.evaluate((k) => {
      const streams = (window as unknown as { __streams: MediaStream[] }).__streams
      const last = [...streams]
        .reverse()
        .find((st) => (k === 'video' ? st.getVideoTracks().length > 0 : st.getVideoTracks().length === 0))
      return last ? last.getTracks().map((t) => `${t.kind}:${t.readyState}`) : []
    }, kind)
  const settingsNow = async (): Promise<Settings['recorder']> => (await settings()).recorder
  const rightClickScreen = async (): Promise<void> => {
    await h.page.locator('main[data-screen-label="Recorder"]').click({ button: 'right', position: { x: 300, y: 22 } })
  }
  const menuItem = (name: string) => h.page.getByRole('menu').getByRole('menuitem', { name })
  const camera = () => h.page.getByLabel('Camera', { exact: true })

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

  test('Open folder and the right-click menu open the recordings folder', async () => {
    // The operating system's file manager is the one thing the test must not start.
    await h.app.evaluate(({ shell }) => {
      const box = globalThis as unknown as { __OPENED__?: string[] }
      box.__OPENED__ = []
      shell.openPath = async (p: string): Promise<string> => {
        box.__OPENED__!.push(p)
        return ''
      }
    })
    const opened = (): Promise<string[]> =>
      h.app.evaluate(() => (globalThis as unknown as { __OPENED__?: string[] }).__OPENED__ ?? [])
    const plain = (p: string): string => p.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()

    await h.page.getByRole('button', { name: 'Open folder' }).click()
    await expect.poll(async () => (await opened()).length).toBe(1)
    expect(plain((await opened())[0]), `opened ${(await opened())[0]}, not ${root}`).toBe(plain(root))

    await rightClickScreen()
    await menuItem('Open recordings folder').click()
    await expect.poll(async () => (await opened()).length).toBe(2)
    expect(plain((await opened())[1])).toBe(plain(root))
  })

  test('Recorder settings… in the menu opens Settings → Recorder', async () => {
    await rightClickScreen()
    await menuItem('Recorder settings…').click()
    await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('recorder')
    await goTo(h.page, 'recorder')
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible({ timeout: 20_000 })
  })

  test('Refresh devices says so, and says so when the list cannot be read', async () => {
    await rightClickScreen()
    await menuItem('Refresh devices').click()
    await expect(toast('Device list refreshed.')).toBeVisible()

    await h.page.evaluate(() => {
      const md = navigator.mediaDevices
      const real = md.enumerateDevices.bind(md)
      ;(window as unknown as { __enumerate: typeof real }).__enumerate = real
      md.enumerateDevices = async () => {
        throw new DOMException('the list is unavailable', 'AbortError')
      }
    })
    await rightClickScreen()
    await menuItem('Refresh devices').click()
    await expect(toast('Could not read the device list.')).toBeVisible()
    await expect(videoSection().getByText(/Could not list devices/)).toBeVisible()

    await h.page.evaluate(() => {
      const w = window as unknown as { __enumerate: () => Promise<MediaDeviceInfo[]> }
      navigator.mediaDevices.enumerateDevices = w.__enumerate
    })
    await rightClickScreen()
    await menuItem('Refresh devices').click()
    await expect(videoSection().getByText(/Could not list devices/)).toHaveCount(0)
  })

  test('the Camera and microphone selects save the choice and reopen the device', async () => {
    await expect.poll(async () => await camera().locator('option').count()).toBeGreaterThan(1)
    const choose = async (select: ReturnType<typeof camera>): Promise<string> => {
      const value = await select.locator('option').nth(1).getAttribute('value')
      await select.selectOption(value!)
      return value!
    }

    await forget()
    const cameraId = await choose(camera())
    await expect.poll(async () => (await settingsNow()).cameraId).toBe(cameraId)
    await expect
      .poll(async () => (await requests()).some((r) => r.includes(cameraId)), { message: 'the camera was not asked for by that id' })
      .toBe(true)
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible()
    await expect(toast(/not found/)).toHaveCount(0)
    await expect
      .poll(() => h.page.evaluate(() => document.querySelector<HTMLVideoElement>('video[aria-label="Camera preview"]')?.videoWidth ?? 0))
      .toBeGreaterThan(0)

    await forget()
    const micId = await choose(h.page.getByLabel('Microphone mixed into the video'))
    await expect.poll(async () => (await settingsNow()).videoAudioId).toBe(micId)
    await expect.poll(async () => (await requests()).some((r) => r.includes(micId))).toBe(true)
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible()
    expect(await live('video')).toEqual(expect.arrayContaining(['video:live', 'audio:live']))

    // Back to the defaults, so later tests start from them.
    await camera().selectOption('default')
    await h.page.getByLabel('Microphone mixed into the video').selectOption('default')
    await expect.poll(async () => (await settingsNow()).cameraId).toBe('default')
    await expect.poll(async () => (await settingsNow()).videoAudioId).toBe('default')
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible()
  })

  test('a chosen camera or microphone that is gone is replaced, and the screen says so', async () => {
    await invoke(h.page, 'settings:patch', { recorder: { cameraId: 'unplugged-camera' } })
    await expect(toast('Camera not found. Using the default camera.')).toBeVisible({ timeout: 15_000 })
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible()

    await invoke(h.page, 'settings:patch', { recorder: { cameraId: 'default', videoAudioId: 'unplugged-microphone' } })
    await expect(toast('Microphone not found. Using the default microphone.')).toBeVisible({ timeout: 15_000 })
    // The camera was fine, and the missing microphone does not cost the picture.
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible()
    expect(await live('video')).toEqual(expect.arrayContaining(['video:live', 'audio:live']))

    await invoke(h.page, 'settings:patch', { recorder: { videoAudioId: 'default' } })
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible()
  })

  test('Retry camera and Troubleshoot… on a camera that will not open', async () => {
    await refuse('video', 'NotReadableError')
    // Turning the camera off and on again is the way to ask for a fresh open.
    await videoSection().getByRole('button', { name: 'Toggle camera' }).click()
    await expect(videoSection().getByText('CAMERA OFF', { exact: true })).toBeVisible()
    await videoSection().getByRole('button', { name: 'Turn camera on' }).click()
    await expect(videoSection().getByText('OFFLINE', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(videoSection().getByText('Camera is in use')).toBeVisible()
    await expect(videoSection().getByRole('button', { name: 'Start recording' })).toBeDisabled()

    await forget()
    await videoSection().getByRole('button', { name: 'Retry camera' }).click()
    await expect.poll(async () => (await requests()).length, { message: 'Retry camera asked for nothing' }).toBeGreaterThan(0)
    await expect(videoSection().getByText('OFFLINE', { exact: true })).toBeVisible()

    await videoSection().getByRole('button', { name: 'Troubleshoot…' }).click()
    const help = h.page.getByRole('dialog', { name: 'Camera access' })
    await expect(help).toBeVisible()
    await expect(help).toContainText('refused by the test')
    await h.page.keyboard.press('Escape')
    await expect(help).toHaveCount(0)

    await refuse(null)
    await videoSection().getByRole('button', { name: 'Retry camera' }).click()
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(videoSection().locator('video[aria-label="Camera preview"]')).toBeVisible()
  })

  test('CAM turns the camera off, releasing it, and Turn camera on brings it back', async () => {
    expect(await live('video')).toContain('video:live')
    await videoSection().getByRole('button', { name: 'Toggle camera' }).click()
    await expect(videoSection().getByText('CAMERA OFF', { exact: true })).toBeVisible()
    await expect(videoSection().locator('video[aria-label="Camera preview"]')).toHaveCount(0)
    await expect(videoSection().getByRole('button', { name: 'Toggle camera' })).toHaveAttribute('aria-pressed', 'false')
    expect(await live('video'), 'the camera is still running').not.toContain('video:live')

    await videoSection().getByRole('button', { name: 'Turn camera on' }).click()
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(videoSection().getByRole('button', { name: 'Toggle camera' })).toHaveAttribute('aria-pressed', 'true')
    expect(await live('video')).toContain('video:live')
    await expect
      .poll(() => h.page.evaluate(() => document.querySelector<HTMLVideoElement>('video[aria-label="Camera preview"]')?.videoWidth ?? 0))
      .toBeGreaterThan(0)

    // The CAM button turns it off and on again as well.
    await videoSection().getByRole('button', { name: 'Toggle camera' }).click()
    await expect(videoSection().getByText('CAMERA OFF', { exact: true })).toBeVisible()
    await videoSection().getByRole('button', { name: 'Toggle camera' }).click()
    await expect(videoSection().getByText('READY', { exact: true })).toBeVisible({ timeout: 15_000 })
  })

  test('Pause and Resume keep the one encoder, and the file plays', async () => {
    test.setTimeout(90_000)
    await spyEncoders()
    const pause = videoSection().getByRole('button', { name: 'Pause recording' })
    await expect(pause).toBeDisabled()
    const before = takes(root, 'video').length

    await videoSection().getByRole('button', { name: 'Start recording' }).click()
    await expect.poll(async () => (await status()).video.state).toBe('recording')
    await h.page.waitForTimeout(1500)
    await pause.click()
    await expect.poll(async () => (await status()).video.state).toBe('paused')
    await expect(videoSection().getByText('PAUSED', { exact: true })).toBeVisible()
    await expect(videoSection().getByRole('button', { name: 'Resume recording' })).toBeVisible()
    // The camera cannot be switched off under a take, paused or not.
    await expect(videoSection().getByRole('button', { name: 'Toggle camera' })).toBeDisabled()

    await videoSection().getByRole('button', { name: 'Resume recording' }).click()
    await expect.poll(async () => (await status()).video.state).toBe('recording')
    await expect(videoSection().getByText('RECORDING', { exact: true })).toBeVisible()
    await h.page.waitForTimeout(2500)
    await videoSection().getByRole('button', { name: 'Stop recording' }).click()
    await expect.poll(async () => (await status()).video.state, { timeout: 20_000 }).toBe('idle')

    expect(await encoders(), 'pause and resume must keep one encoder').toHaveLength(1)
    await expect.poll(() => takes(root, 'video').length, { timeout: 10_000 }).toBe(before + 1)
    const file = takes(root, 'video')[0]
    expect(oneContainer(file).headers).toBe(1)
    expect(await plays(h.page, file, 'video')).toBe('ok')
  })

  test('the audio recorder: enable, record, stop, choose a microphone, disable', async () => {
    test.setTimeout(90_000)
    await spyEncoders()
    await expect(audioSection().getByText('DISABLED', { exact: true })).toBeVisible()
    await expect(audioSection().getByText('Audio recording is off')).toBeVisible()
    await audioSection().getByRole('button', { name: 'Enable audio recording' }).click()
    await expect.poll(async () => (await settingsNow()).audioOnlyEnabled).toBe(true)
    await expect(audioSection().getByText('READY', { exact: true })).toBeVisible({ timeout: 15_000 })

    const before = takes(root, 'audio').length
    await audioSection().getByRole('button', { name: 'Record audio' }).click()
    await expect.poll(async () => (await status()).audio.state).toBe('recording')
    await expect(audioSection().getByText('RECORDING', { exact: true })).toBeVisible()
    // The settings cannot move under a take.
    await expect(audioSection().getByRole('button', { name: 'Disable' })).toBeDisabled()
    await expect(audioSection().getByLabel('Standalone audio microphone')).toBeDisabled()
    await h.page.waitForTimeout(3000)
    await audioSection().getByRole('button', { name: 'Stop the audio recording' }).click()
    await expect.poll(async () => (await status()).audio.state, { timeout: 20_000 }).toBe('idle')

    expect(await encoders(), 'one audio take, one encoder').toHaveLength(1)
    await expect.poll(() => takes(root, 'audio').length, { timeout: 10_000 }).toBe(before + 1)
    const file = takes(root, 'audio')[0]
    expect(statSync(file).size).toBeGreaterThan(2000)
    expect(oneContainer(file).headers).toBe(1)
    expect(await plays(h.page, file, 'audio')).toBe('ok')

    // Choosing a microphone saves it, and the microphone is asked for by that id.
    const select = audioSection().getByLabel('Standalone audio microphone')
    await expect.poll(async () => await select.locator('option').count()).toBeGreaterThan(1)
    const id = (await select.locator('option').nth(1).getAttribute('value'))!
    await forget()
    await select.selectOption(id)
    await expect.poll(async () => (await settingsNow()).audioId).toBe(id)
    await expect.poll(async () => (await requests()).some((r) => r.includes(id))).toBe(true)
    await expect(audioSection().getByText('READY', { exact: true })).toBeVisible()
    await select.selectOption('default')
    await expect.poll(async () => (await settingsNow()).audioId).toBe('default')

    await audioSection().getByRole('button', { name: 'Disable' }).click()
    await expect.poll(async () => (await settingsNow()).audioOnlyEnabled).toBe(false)
    await expect(audioSection().getByText('DISABLED', { exact: true })).toBeVisible()
    await expect.poll(async () => await live('audio'), { message: 'the microphone stayed open' }).not.toContain('audio:live')
  })

  test('Retry microphone, Troubleshoot…, and the help dialog buttons', async () => {
    await h.app.evaluate(({ shell }) => {
      const box = globalThis as unknown as { __EXTERNAL__?: string[] }
      box.__EXTERNAL__ = []
      shell.openExternal = async (url: string): Promise<void> => {
        box.__EXTERNAL__!.push(url)
      }
    })
    await refuse('audio', 'NotAllowedError')
    await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: true } })
    await expect(audioSection().getByText('OFFLINE', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(audioSection().getByText('Microphone permission denied')).toBeVisible()

    await forget()
    await audioSection().getByRole('button', { name: 'Retry microphone' }).click()
    await expect.poll(async () => (await requests()).length, { message: 'Retry microphone asked for nothing' }).toBeGreaterThan(0)
    await expect(audioSection().getByText('OFFLINE', { exact: true })).toBeVisible()

    await audioSection().getByRole('button', { name: 'Troubleshoot…' }).click()
    const help = h.page.getByRole('dialog', { name: 'Microphone access' })
    await expect(help).toBeVisible()

    // The cross in the corner closes it, and so does Escape.
    await help.getByTitle('Close').click()
    await expect(help).toHaveCount(0)
    await audioSection().getByRole('button', { name: 'Troubleshoot…' }).click()
    await expect(help).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect(help).toHaveCount(0)

    // Open permission settings goes to Settings → Permissions.
    await audioSection().getByRole('button', { name: 'Troubleshoot…' }).click()
    await help.getByRole('button', { name: 'Open permission settings' }).click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('permissions')
    expect(await storeState<string>(h.page, 'screen')).toBe('settings')
    await goTo(h.page, 'recorder')

    // Request access hands the privacy page to the operating system. The permission is not granted
    // by that, so the dialog stays and says so; where it already is granted, the dialog closes.
    await audioSection().getByRole('button', { name: 'Troubleshoot…' }).click()
    await help.getByRole('button', { name: 'Request access' }).click()
    if (process.platform === 'win32') {
      await expect
        .poll(() => h.app.evaluate(() => (globalThis as unknown as { __EXTERNAL__?: string[] }).__EXTERNAL__ ?? []))
        .toEqual(['ms-settings:privacy-microphone'])
    }
    const granted = (await invoke<{ microphone: string }>(h.page, 'system:permissions')).microphone === 'granted'
    if (granted) {
      await expect(toast('Microphone access granted.')).toBeVisible()
      await expect(help).toHaveCount(0)
    } else {
      await expect(toast('Microphone access was not granted. Allow it in system settings.')).toBeVisible()
      await expect(help).toBeVisible()
      await h.page.keyboard.press('Escape')
    }

    await refuse(null)
    await audioSection().getByRole('button', { name: 'Retry microphone' }).click()
    await expect(audioSection().getByText('READY', { exact: true })).toBeVisible({ timeout: 15_000 })
    await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: false } })
  })

  test('the divider between Video and Audio is dragged and the size is kept', async () => {
    await goTo(h.page, 'recorder')
    const handle = h.page.locator('[data-panel-group="recorder"] > [role="separator"]')
    const box = (await handle.boundingBox())!
    const before = (await videoSection().boundingBox())!.width
    await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await h.page.mouse.down()
    await h.page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2, { steps: 6 })
    await h.page.mouse.up()
    const after = (await videoSection().boundingBox())!.width
    expect(after, 'the Video panel did not follow the drag').toBeLessThan(before - 60)
    await expect.poll(async () => JSON.stringify((await settings()).panels ?? null), { timeout: 10_000 }).toContain('recorder')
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

/* ============================================================ Stream, its controls */

test.describe('the Stream screen', () => {
  test.setTimeout(120_000)
  let h: Harness
  let cam = ''
  const stream = (): Promise<StreamState> => invoke<StreamState>(h.page, 'stream:state')
  const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
  const patch = (streamSettings: Record<string, unknown>): Promise<unknown> => invoke(h.page, 'settings:patch', { stream: streamSettings })
  const toast = (text: string | RegExp): Locator => h.page.getByRole('status').filter({ hasText: text })
  const bus = (which: 'program' | 'preview', source: string): Locator => h.page.locator(`[data-bus="${which}"][data-source="${source}"]`)
  const press = (name: string, scope?: Locator): Locator => (scope ?? h.page.locator('body')).getByRole('button', { name, exact: true })
  const me = async (): Promise<NonNullable<StreamState['atem']['me']>> => (await stream()).atem.me!
  const channel = async (input: number): Promise<NonNullable<StreamState['atem']['audio']>['channels'][number]> =>
    (await stream()).atem.audio!.channels.find((c) => c.input === input)!
  const autoPanel = (): Locator => h.page.getByRole('region', { name: 'Automatic switching' })
  const styles = (): Locator => h.page.getByRole('group', { name: 'Transition style' })

  /** The pretend ATEM, connected and shown, with its stream going to a made-up server. */
  async function connectAtem(): Promise<void> {
    await patch({
      switcher: 'atem',
      sender: 'atem',
      service: 'custom',
      serverUrl: 'rtmp://127.0.0.1:20180/live',
      atem: { address: '192.168.10.240', multiviewDevice: '' }
    })
    if ((await stream()).atem.status !== 'connected') await invoke(h.page, 'atem:connect')
    await expect.poll(async () => (await stream()).atem.status).toBe('connected')
    await goTo(h.page, 'stream')
    await expect(h.page.locator('[data-switcher-status="connected"]')).toBeVisible()
  }

  test.beforeAll(async () => {
    // The macros last a minute in the pretend ATEM, so the Stop button has something to stop.
    h = await launch({ fakeAudio: true, env: { ...NO_AI_KEYS, AUTOSERMON_FAKE_ATEM: '1', AUTOSERMON_FAKE_ATEM_MACRO_MS: '60000' } })
    cam = await h.page.evaluate(async () => {
      await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
      return (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput')!.label
    })
    await invoke(h.page, 'program:setupScreens')
  })

  test.afterAll(async () => {
    if (h) {
      await invoke(h.page, 'stream:stop').catch(() => undefined)
      await invoke(h.page, 'atem:disconnect').catch(() => undefined)
      await invoke(h.page, 'stream:clearKey').catch(() => undefined)
    }
    await h?.close()
  })

  test('with no cameras, "Add cameras…" and "Settings…" open Settings → Stream, and Go live asks for the key first', async () => {
    await patch({ switcher: 'app', sender: 'app', cameras: [], auto: { mode: 'off' } })
    await invoke(h.page, 'stream:clearKey')
    await goTo(h.page, 'stream')
    await expect(press('Add cameras…').locator('..')).toContainText('No cameras')

    await press('Add cameras…').click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('stream')
    expect(await storeState<string>(h.page, 'settingsTab')).toBe('Switcher')

    await goTo(h.page, 'stream')
    await press('Settings…').click()
    await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('stream')
    expect(await storeState<string | null>(h.page, 'settingsTab')).toBeNull()

    // No stream key: it says so, takes the operator to the place, and starts nothing.
    await goTo(h.page, 'stream')
    expect((await settings()).stream.hasKey).toBe(false)
    await press('Go live').click()
    await expect(toast('Add the stream key first.')).toBeVisible()
    await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('stream')
    expect((await stream()).status).toBe('idle')
  })

  test('this computer: the preview monitor cuts on a double-click, CUT and MIX set the transition, the overlay waits for a screen', async () => {
    await patch({
      switcher: 'app',
      cameras: [
        { id: 'pulpit', name: 'Pulpit', device: cam },
        { id: 'choir', name: 'Choir', device: cam }
      ],
      transition: { style: 'cut', durationMs: 500 },
      auto: { mode: 'off' }
    })
    await goTo(h.page, 'stream')
    await bus('program', 'cam:pulpit').click()
    await bus('preview', 'cam:choir').click()
    await expect.poll(async () => (await stream()).preview).toBe('cam:choir')
    expect((await stream()).program).toBe('cam:pulpit')

    // A double-click on the Preview monitor takes what is on it to air.
    const monitor = h.page.locator('[data-monitor="preview"]')
    await expect(monitor).toHaveAttribute('title', 'Double-click to cut to air')
    await monitor.dblclick()
    await expect.poll(async () => (await stream()).program).toBe('cam:choir')
    expect((await stream()).preview).toBe('cam:pulpit')

    // The transition: CUT or MIX, and a length that only a mix has.
    const duration = h.page.getByRole('combobox', { name: 'Mix duration' })
    await expect(press('CUT', styles())).toHaveAttribute('aria-pressed', 'true')
    await expect(duration).toBeDisabled()
    await press('MIX', styles()).click()
    await expect.poll(async () => (await settings()).stream.transition.style).toBe('mix')
    await expect(press('MIX', styles())).toHaveAttribute('aria-pressed', 'true')
    await expect(press('CUT', styles())).toHaveAttribute('aria-pressed', 'false')
    await expect(duration).toBeEnabled()
    await duration.selectOption('1500')
    await expect.poll(async () => (await settings()).stream.transition.durationMs).toBe(1500)
    // AUTO now mixes for that long.
    await h.page.locator('[data-action="auto"]').click()
    await expect.poll(async () => (await stream()).mix?.durationMs).toBe(1500)
    await expect.poll(async () => (await stream()).program).toBe('cam:pulpit')
    await press('CUT', styles()).click()
    await expect.poll(async () => (await settings()).stream.transition.style).toBe('cut')
    await expect(duration).toBeDisabled()
    // The length is kept for the next mix.
    expect((await settings()).stream.transition.durationMs).toBe(1500)

    // The overlay button needs a screen for the overlay.
    const overlay = press('ON AIR')
    await expect(overlay).toBeDisabled()
    await expect(overlay).toHaveAttribute('title', 'Choose an overlay screen in Settings → Stream')
  })

  test('Automatic switching: Off, Assist and Auto reach the settings and the service, and Rules… opens its page', async () => {
    await goTo(h.page, 'stream')
    for (const [label, mode] of [['Assist', 'assist'], ['Auto', 'auto'], ['Off', 'off']] as const) {
      const tab = autoPanel().getByRole('tab', { name: label, exact: true })
      await tab.click()
      await expect.poll(async () => (await settings()).stream.auto.mode, label).toBe(mode)
      await expect.poll(async () => (await stream()).auto.mode, label).toBe(mode)
      await expect(tab).toHaveAttribute('aria-selected', 'true')
    }
    await press('Rules…', autoPanel()).click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('stream')
    expect(await storeState<string>(h.page, 'settingsTab')).toBe('Automatic switching')
  })

  test('an ATEM: Connect needs an address, then the header names the switcher', async () => {
    await patch({ switcher: 'atem', sender: 'atem', atem: { address: '', multiviewDevice: '' } })
    await goTo(h.page, 'stream')
    await expect(h.page.locator('[data-switcher-status="off"]')).toContainText('ATEM not connected')
    const connect = press('Connect')
    await expect(connect).toBeDisabled()
    await expect(connect).toHaveAttribute('title', 'Enter its address in Settings → Stream')

    await patch({ atem: { address: '192.168.10.240' } })
    await expect(connect).toBeEnabled()
    await connect.click()
    await expect(h.page.locator('[data-switcher-status="connected"]')).toContainText('ATEM Mini Extreme · 8.1.1')
    expect((await stream()).atem.status).toBe('connected')
    await expect(press('Disconnect')).toBeVisible()
  })

  test('an ATEM with no multiview picture: its inputs are tiles, a click is Preview and a double-click is Program', async () => {
    await connectAtem()
    const tile = (n: number): Locator => h.page.locator(`div[data-source="atem:${n}"]`)
    await tile(3).click()
    await expect.poll(async () => (await me()).preview).toBe(3)
    expect((await stream()).preview).toBe('atem:3')
    await tile(5).dblclick()
    await expect.poll(async () => (await me()).program).toBe(5)
    expect((await stream()).program).toBe('atem:5')
  })

  test('an ATEM with its multiview on a capture device: each window is clickable, a double-click is Program', async () => {
    await connectAtem()
    await patch({ atem: { multiviewDevice: cam } })
    const win = (n: number): Locator => h.page.locator(`button[data-window][data-source="atem:${n}"]`)
    await expect(win(2)).toHaveCount(1, { timeout: 30_000 })
    await win(2).click()
    await expect.poll(async () => (await me()).preview).toBe(2)
    await expect(win(2)).toHaveClass(/mvWindowPreview/)
    await win(7).dblclick()
    await expect.poll(async () => (await me()).program).toBe(7)
    await expect(win(7)).toHaveClass(/mvWindowProgram/)
    await patch({ atem: { multiviewDevice: '' } })
    await expect(win(2)).toHaveCount(0)
  })

  test('the ATEM panel: every transition style, the rate typed or stepped, and the fader bar', async () => {
    await connectAtem()
    for (const [label, style] of [['DIP', 'dip'], ['WIPE', 'wipe'], ['DVE', 'dve'], ['STING', 'sting'], ['MIX', 'mix']] as const) {
      await press(label, styles()).click()
      await expect.poll(async () => (await me()).style, label).toBe(style)
      await expect(press(label, styles())).toHaveAttribute('aria-pressed', 'true')
    }

    // The rate: typed, it is sent when Enter is pressed or the field is left, not at every digit.
    const rate = h.page.getByRole('spinbutton', { name: 'Rate in frames' })
    await expect(rate).toHaveValue('25')
    await rate.click()
    await h.page.keyboard.press('ControlOrMeta+A')
    await h.page.keyboard.type('1')
    await h.page.keyboard.type('2')
    await h.page.waitForTimeout(500)
    expect((await me()).rate, 'a half-typed rate was sent').toBe(25)
    await h.page.keyboard.press('Enter')
    await expect.poll(async () => (await me()).rate).toBe(12)
    await expect(h.page.getByText('0.40s')).toBeVisible()
    // Leaving the field sends it too.
    await rate.click()
    await h.page.keyboard.press('ControlOrMeta+A')
    await h.page.keyboard.type('30')
    await h.page.waitForTimeout(300)
    expect((await me()).rate).toBe(12)
    await rate.blur()
    await expect.poll(async () => (await me()).rate).toBe(30)
    // It can be emptied and typed again, and Escape gives the number back.
    await rate.click()
    await h.page.keyboard.press('ControlOrMeta+A')
    await h.page.keyboard.press('Backspace')
    await expect(rate).toHaveValue('')
    await h.page.keyboard.type('8')
    await h.page.keyboard.press('Escape')
    await expect(rate).toHaveValue('30')
    expect((await me()).rate).toBe(30)
    // Escape leaves the field too, as the app's other fields do, so the shortcuts work again.
    await expect(rate).not.toBeFocused()
    // A number past 1 to 250 is brought to the nearest end, and the field says so.
    await rate.click()
    await h.page.keyboard.press('ControlOrMeta+A')
    await h.page.keyboard.type('999')
    await h.page.keyboard.press('Enter')
    await expect.poll(async () => (await me()).rate).toBe(250)
    await expect(rate).toHaveValue('250')
    await h.page.keyboard.press('ControlOrMeta+A')
    await h.page.keyboard.type('0')
    await h.page.keyboard.press('Enter')
    await expect.poll(async () => (await me()).rate).toBe(1)
    await expect(rate).toHaveValue('1')
    await h.page.keyboard.press('ControlOrMeta+A')
    await h.page.keyboard.type('30')
    await h.page.keyboard.press('Enter')
    await expect.poll(async () => (await me()).rate).toBe(30)
    // The arrows step it, one frame at a time.
    await h.page.keyboard.press('ArrowUp')
    await expect.poll(async () => (await me()).rate).toBe(31)
    await h.page.keyboard.press('ArrowDown')
    await expect.poll(async () => (await me()).rate).toBe(30)
    await rate.blur()

    // The fader bar: a click in the middle runs the transition by hand to about half.
    const fader = h.page.getByRole('slider', { name: 'Fader bar' })
    const box = (await fader.boundingBox())!
    await fader.click({ position: { x: box.width / 2, y: box.height / 2 } })
    await expect.poll(async () => (await me()).position).toBeGreaterThan(0.35)
    expect((await me()).position).toBeLessThan(0.65)
    // Taken to the end by a key, the transition is done and the bar goes home with the switcher.
    const before = await me()
    await fader.focus()
    await h.page.keyboard.press('End')
    await expect.poll(async () => (await me()).program, { timeout: 5000 }).toBe(before.preview)
    await expect.poll(async () => (await me()).position).toBe(0)
    await expect(fader, 'the bar stayed where the key left it').toHaveValue('0')
  })

  test('the ATEM panel: next transition, upstream keys, downstream keys and fade to black', async () => {
    await connectAtem()
    // Next transition: BKGD and the keys. A transition always takes something.
    await press('KEY 1').click()
    await expect.poll(async () => (await me()).next.keys[0]).toBe(true)
    await press('KEY 3').click()
    await expect.poll(async () => (await me()).next.keys[2]).toBe(true)
    await press('BKGD').click()
    await expect.poll(async () => (await me()).next.background).toBe(false)
    await expect(press('BKGD')).toHaveAttribute('aria-pressed', 'false')
    await press('BKGD').click()
    await expect.poll(async () => (await me()).next.background).toBe(true)
    await press('KEY 1').click()
    await press('KEY 3').click()
    await expect.poll(async () => (await me()).next.keys).toEqual([false, false, false, false])
    // With only the background left, pressing it keeps it: something must go on air.
    await press('BKGD').click()
    await h.page.waitForTimeout(300)
    expect((await me()).next.background).toBe(true)

    // Upstream keys on air, one at a time.
    for (let k = 0; k < (await me()).keys.length; k++) {
      await press(`ON AIR ${k + 1}`).click()
      await expect.poll(async () => (await me()).keys[k].onAir, `key ${k + 1} on`).toBe(true)
      await press(`ON AIR ${k + 1}`).click()
      await expect.poll(async () => (await me()).keys[k].onAir, `key ${k + 1} off`).toBe(false)
    }

    // Each downstream key has TIE, ON AIR and AUTO.
    const dsks = (await stream()).atem.dsks.length
    expect(dsks).toBe(2)
    for (let d = 0; d < dsks; d++) {
      const group = h.page.getByRole('group', { name: `DSK ${d + 1}` })
      await press('TIE', group).click()
      await expect.poll(async () => (await stream()).atem.dsks[d].tie, `DSK ${d + 1} tie`).toBe(true)
      await expect(press('TIE', group)).toHaveAttribute('aria-pressed', 'true')
      await press('TIE', group).click()
      await expect.poll(async () => (await stream()).atem.dsks[d].tie).toBe(false)
      await press('ON AIR', group).click()
      await expect.poll(async () => (await stream()).atem.dsks[d].onAir, `DSK ${d + 1} on air`).toBe(true)
      await expect(press('ON AIR', group)).toHaveAttribute('aria-pressed', 'true')
      await press('ON AIR', group).click()
      await expect.poll(async () => (await stream()).atem.dsks[d].onAir).toBe(false)
    }
    // A tied key goes with the next transition, and is done tying.
    const first = h.page.getByRole('group', { name: 'DSK 1' })
    await press('TIE', first).click()
    await expect.poll(async () => (await stream()).atem.dsks[0].tie).toBe(true)
    await h.page.locator('[data-action="auto"]').click()
    await expect.poll(async () => (await stream()).atem.dsks[0].onAir, { timeout: 5000 }).toBe(true)
    expect((await stream()).atem.dsks[0].tie).toBe(false)
    await press('ON AIR', first).click()
    await expect.poll(async () => (await stream()).atem.dsks[0].onAir).toBe(false)

    // Fade to black, and back.
    await press('FTB').click()
    await expect.poll(async () => (await me()).fadeToBlack.black, { timeout: 5000 }).toBe(true)
    await expect(press('FTB')).toHaveAttribute('aria-pressed', 'true')
    await press('FTB').click()
    await expect.poll(async () => (await me()).fadeToBlack.black, { timeout: 5000 }).toBe(false)
  })

  test('the ATEM inspector: macros run and stop, audio is On, AFV or Off with a level', async () => {
    await connectAtem()
    // Macros: one runs, another replaces it, Stop ends it.
    const section = h.page.getByRole('region', { name: 'Macros' })
    await expect(press('Stop', section)).toHaveCount(0)
    await press('Wide shot', section).click()
    await expect.poll(async () => (await stream()).atem.macroRunning).toBe(0)
    await expect(press('Stop', section)).toBeVisible()
    await press('Picture in picture', section).click()
    await expect.poll(async () => (await stream()).atem.macroRunning).toBe(1)
    await press('Stop', section).click()
    await expect.poll(async () => (await stream()).atem.macroRunning).toBeNull()
    await expect(press('Stop', section)).toHaveCount(0)

    // Audio: all three mixes.
    const strip = h.page.locator('[data-audio="1"]')
    for (const [label, mix] of [['Off', 'off'], ['On', 'on'], ['AFV', 'afv']] as const) {
      await strip.getByRole('tab', { name: label, exact: true }).click()
      await expect.poll(async () => (await channel(1)).mix, label).toBe(mix)
      await expect(strip.getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true')
    }
    // And the level: a click in the middle, then the ends.
    const level = strip.getByRole('slider')
    const box = (await level.boundingBox())!
    await level.click({ position: { x: box.width / 2, y: box.height / 2 } })
    await expect.poll(async () => (await channel(1)).gainDb).toBeLessThan(-15)
    expect((await channel(1)).gainDb).toBeGreaterThan(-35)
    await level.focus()
    await h.page.keyboard.press('Home')
    await expect.poll(async () => (await channel(1)).gainDb).toBe(-60)
    await expect(strip).toContainText('-∞')
    await h.page.keyboard.press('End')
    await expect.poll(async () => (await channel(1)).gainDb).toBe(10)
    await expect(strip).toContainText('10.0 dB')
    // The other channels are theirs: this one's level did not move them.
    expect((await channel(2)).gainDb).toBe(0)
  })

  test('Go live through the ATEM, and End stream asks first: Cancel and Esc keep streaming, End stream ends it', async () => {
    await connectAtem()
    await invoke(h.page, 'stream:setKey', 'spec-130-key')
    await expect.poll(async () => (await settings()).stream.hasKey).toBe(true)
    await goTo(h.page, 'stream')
    await press('Go live').click()
    await expect.poll(async () => (await stream()).status, { timeout: 10_000 }).toBe('live')
    await expect(h.page.locator('[data-health]')).toBeVisible()
    await expect(press('Go live')).toHaveCount(0)
    expect((await stream()).atem.streaming?.state).toBe('streaming')

    const dialog = h.page.getByRole('dialog', { name: 'End the stream?' })
    await press('End stream').click()
    await expect(dialog).toBeVisible()
    await press('Cancel', dialog).click()
    await expect(dialog).toBeHidden()
    await h.page.waitForTimeout(500)
    expect((await stream()).status, 'Cancel ended the stream').toBe('live')

    await press('End stream').click()
    await expect(dialog).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await h.page.waitForTimeout(500)
    expect((await stream()).status, 'Esc ended the stream').toBe('live')

    await press('End stream').click()
    await press('End stream', dialog).click()
    await expect.poll(async () => (await stream()).status, { timeout: 10_000 }).toBe('idle')
    expect((await stream()).atem.streaming?.state).toBe('idle')
    await expect(press('Go live')).toBeVisible()
  })
})
