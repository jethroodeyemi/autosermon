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
