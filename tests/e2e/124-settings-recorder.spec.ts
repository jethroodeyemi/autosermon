/**
 * Settings → Recorder: every control, driven the way an operator does, and
 * followed to what it changes — the setting main holds, what the app then asks
 * the browser for (camera, microphone, bitrate), the file a take is written to,
 * what the shell is asked to open.
 *
 * Runs with the browser's fake camera and microphones, so the pickers have real
 * devices to choose from. Browse is in 123 with the other folder pickers.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { button, enter, failIpc, flip, openPage, recordShell, selectRow, setting, shellCalls, spyIpc, textRow, toast } from './settings-kit'
import type { RecorderStatus } from '../../src/shared/types'

let h: Harness
let scratch = ''

test.beforeAll(async () => {
  h = await launch({ fakeAudio: true })
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-recorder-'))
  await spyIpc(h, ['recorder:openFolder'])
})

test.afterAll(async () => {
  await invoke(h?.page, 'recorder:stop', 'both').catch(() => undefined)
  await h?.close()
  rmSync(scratch, { recursive: true, force: true })
})

/* ------------------------------------------------------------- watchers */

interface Watch {
  asked: string[]
  recorders: Array<{ videoBitsPerSecond?: number }>
  hideNames: boolean
  extraCamera: boolean
  refuse: boolean
}

/**
 * Watches what the page asks the browser for, and lets a spec change what the
 * browser answers: an extra camera, device names withheld until access is
 * given, a refusal. Installed once; calling it again clears what was seen.
 */
async function watchBrowser(): Promise<void> {
  await h.page.evaluate(() => {
    const w = window as unknown as { __watch?: Watch }
    if (w.__watch) {
      w.__watch.asked.length = 0
      w.__watch.recorders.length = 0
      w.__watch.hideNames = false
      w.__watch.extraCamera = false
      w.__watch.refuse = false
      return
    }
    const watch: Watch = { asked: [], recorders: [], hideNames: false, extraCamera: false, refuse: false }
    w.__watch = watch
    const md = navigator.mediaDevices
    const getUserMedia = md.getUserMedia.bind(md)
    md.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      watch.asked.push(JSON.stringify(constraints ?? {}))
      if (watch.refuse) throw new DOMException('Permission denied', 'NotAllowedError')
      const stream = await getUserMedia(constraints)
      watch.hideNames = false
      return stream
    }
    const enumerateDevices = md.enumerateDevices.bind(md)
    md.enumerateDevices = async () => {
      const list = await enumerateDevices()
      const named = watch.hideNames
        ? list.map((d) => ({ kind: d.kind, deviceId: d.deviceId, groupId: d.groupId, label: '' }) as MediaDeviceInfo)
        : list
      return watch.extraCamera
        ? [...named, { kind: 'videoinput', deviceId: 'hall-camera', groupId: '', label: 'Hall camera' } as MediaDeviceInfo]
        : named
    }
    const Original = window.MediaRecorder
    window.MediaRecorder = class extends Original {
      constructor(stream: MediaStream, options?: MediaRecorderOptions) {
        watch.recorders.push(JSON.parse(JSON.stringify(options ?? {})))
        super(stream, options)
      }
    } as typeof MediaRecorder
  })
}

const asked = (): Promise<string[]> => h.page.evaluate(() => (window as unknown as { __watch: Watch }).__watch.asked)
const recorders = (): Promise<Array<{ videoBitsPerSecond?: number }>> =>
  h.page.evaluate(() => (window as unknown as { __watch: Watch }).__watch.recorders)
const tweak = (change: Partial<Watch>): Promise<void> =>
  h.page.evaluate((c) => Object.assign((window as unknown as { __watch: Watch }).__watch, c), change)

/** The page remounted, so it reads the device list afresh. */
async function reopenRecorder(): Promise<void> {
  await openPage(h, 'version')
  await openPage(h, 'recorder')
}

/** The id the browser gives a device, by its name. */
const deviceId = (label: string): Promise<string> =>
  h.page.evaluate(async (name) => {
    const list = await navigator.mediaDevices.enumerateDevices()
    return list.find((d) => d.label === name)?.deviceId ?? ''
  }, label)

const status = (): Promise<RecorderStatus> => invoke<RecorderStatus>(h.page, 'recorder:status')

test.beforeEach(async () => {
  await invoke(h.page, 'recorder:stop', 'both').catch(() => undefined)
  await invoke(h.page, 'settings:patch', {
    recorder: { cameraId: 'default', videoAudioId: 'default', audioId: 'default', audioOnlyEnabled: false, outputFolder: '', naming: 'session-timestamp', videoBitrate: 6_000_000 }
  })
  await watchBrowser()
  await openPage(h, 'version')
})

/* -------------------------------------------------------------- devices */

test.describe('Devices', () => {
  test('Refresh devices lists a camera that was plugged in after the page opened', async () => {
    await openPage(h, 'recorder')
    const camera = selectRow(h.page, 'Camera')
    await expect(camera.locator('option')).toHaveText(['Default camera', 'fake_device_0'])

    await tweak({ extraCamera: true })
    await expect(camera.locator('option')).toHaveCount(2)
    await button(h.page, 'Refresh devices').click()

    await expect(camera.locator('option')).toHaveText(['Default camera', 'fake_device_0', 'Hall camera'])

    await tweak({ extraCamera: false })
    await button(h.page, 'Refresh devices').click()
    await expect(camera.locator('option')).toHaveText(['Default camera', 'fake_device_0'])
  })

  test('Allow access appears when devices have no names, asks for the camera and microphone, and then names them', async () => {
    await tweak({ hideNames: true })
    await reopenRecorder()
    await expect(button(h.page, 'Allow access')).toBeVisible()
    await expect(selectRow(h.page, 'Camera').locator('option')).toHaveCount(2)
    await expect(selectRow(h.page, 'Camera').locator('option').nth(1)).toHaveText(/^Camera /)

    await button(h.page, 'Allow access').click()

    await expect.poll(async () => (await asked()).at(-1)).toBe(JSON.stringify({ audio: true, video: true }))
    await expect(button(h.page, 'Allow access')).toHaveCount(0)
    await expect(selectRow(h.page, 'Camera').locator('option').nth(1)).toHaveText('fake_device_0')
    await expect(selectRow(h.page, 'Microphone').locator('option')).toContainText(['Fake Audio Input 1', 'Fake Audio Input 2'])
  })

  test('Allow access that is refused says so and leaves the button there', async () => {
    await tweak({ hideNames: true, refuse: true })
    await reopenRecorder()

    await button(h.page, 'Allow access').click()

    await expect(toast(h.page, 'Access was not granted. Permission denied')).toBeVisible()
    await expect(button(h.page, 'Allow access')).toBeVisible()
  })

  test('Camera: the one chosen is saved, and the Recorder screen opens that camera', async () => {
    const id = await deviceId('fake_device_0')
    expect(id).not.toBe('')
    await openPage(h, 'recorder')

    await selectRow(h.page, 'Camera').selectOption({ label: 'fake_device_0' })

    await expect.poll(() => setting<string>(h, 'recorder.cameraId')).toBe(id)
    await goTo(h.page, 'recorder')
    await expect.poll(async () => (await asked()).some((a) => a.includes(`"video":{"deviceId":{"exact":"${id}"}}`))).toBe(true)
  })

  test('Camera: Default camera puts the choice back', async () => {
    const id = await deviceId('fake_device_0')
    await invoke(h.page, 'settings:patch', { recorder: { cameraId: id } })
    await openPage(h, 'recorder')
    await expect(selectRow(h.page, 'Camera')).toHaveValue(id)

    await selectRow(h.page, 'Camera').selectOption({ label: 'Default camera' })

    await expect.poll(() => setting<string>(h, 'recorder.cameraId')).toBe('default')
  })

  test('Camera: a camera that is no longer connected shows as the default one', async () => {
    await invoke(h.page, 'settings:patch', { recorder: { cameraId: 'unplugged-camera' } })
    await openPage(h, 'recorder')

    await expect(selectRow(h.page, 'Camera')).toHaveValue('default')
    expect(await setting<string>(h, 'recorder.cameraId'), 'the choice is kept for when it is plugged in again').toBe('unplugged-camera')
  })

  test('Video audio source: the microphone chosen is saved and mixed into the video', async () => {
    const id = await deviceId('Fake Audio Input 2')
    await openPage(h, 'recorder')

    await selectRow(h.page, 'Video audio source').selectOption({ label: 'Fake Audio Input 2' })

    await expect.poll(() => setting<string>(h, 'recorder.videoAudioId')).toBe(id)
    await goTo(h.page, 'recorder')
    await expect.poll(async () => (await asked()).some((a) => a.includes('"video":') && a.includes(`"audio":{"deviceId":{"exact":"${id}"}}`))).toBe(true)
  })

  test('Microphone: the one chosen is saved and the audio-only recorder opens it', async () => {
    const id = await deviceId('Fake Audio Input 1')
    await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: true } })
    await openPage(h, 'recorder')

    await selectRow(h.page, 'Microphone').selectOption({ label: 'Fake Audio Input 1' })

    await expect.poll(() => setting<string>(h, 'recorder.audioId')).toBe(id)
    // The microphone is open only on the Recorder screen (or for a take), like the camera.
    expect((await asked()).some((a) => !a.includes('"video"') && a.includes(`"deviceId":{"exact":"${id}"}`)), 'opened away from the Recorder screen').toBe(false)
    await goTo(h.page, 'recorder')
    await expect.poll(async () => (await asked()).some((a) => !a.includes('"video"') && a.includes(`"deviceId":{"exact":"${id}"}`))).toBe(true)
  })
})

/* ------------------------------------------------------------- recording */

test.describe('Recording', () => {
  test('Video bitrate: every option is saved as a number of bits per second', async () => {
    await openPage(h, 'recorder')
    const bitrate = selectRow(h.page, 'Video bitrate')
    await expect(bitrate.locator('option')).toHaveText([
      '2 Mbps — small files',
      '4 Mbps',
      '6 Mbps — recommended',
      '8 Mbps',
      '12 Mbps',
      '20 Mbps — archival'
    ])
    for (const [label, bits] of [
      ['2 Mbps — small files', 2_000_000],
      ['4 Mbps', 4_000_000],
      ['6 Mbps — recommended', 6_000_000],
      ['8 Mbps', 8_000_000],
      ['12 Mbps', 12_000_000],
      ['20 Mbps — archival', 20_000_000]
    ] as const) {
      await bitrate.selectOption({ label })
      await expect.poll(() => setting<number>(h, 'recorder.videoBitrate'), label).toBe(bits)
    }
  })

  test('Video bitrate: the recorder is built with the rate chosen', async () => {
    await openPage(h, 'recorder')

    await selectRow(h.page, 'Video bitrate').selectOption({ label: '12 Mbps' })
    await expect.poll(() => setting<number>(h, 'recorder.videoBitrate')).toBe(12_000_000)
    await invoke(h.page, 'recorder:start', 'video', { video: 'video/webm' })

    await expect.poll(async () => (await recorders()).some((r) => r.videoBitsPerSecond === 12_000_000), { timeout: 10_000 }).toBe(true)
  })

  test('Audio-only recording: on opens the microphone for it and lets Record both start it; off puts it away', async () => {
    await openPage(h, 'recorder')
    await expect(h.page.locator('button[title="Audio-only recording — currently off"]')).toBeVisible()

    await flip(h.page, 'Audio-only recording')

    await expect.poll(() => setting<boolean>(h, 'recorder.audioOnlyEnabled')).toBe(true)
    await invoke(h.page, 'recorder:start', 'both', { video: 'video/webm', audio: 'audio/webm' })
    await expect.poll(async () => (await status()).audio.state).toBe('recording')
    // The microphone opens for the take (away from the Recorder screen it is not held open).
    await expect.poll(async () => (await asked()).some((a) => !a.includes('"video"'))).toBe(true)
    await invoke(h.page, 'recorder:stop', 'both')

    await flip(h.page, 'Audio-only recording')

    await expect.poll(() => setting<boolean>(h, 'recorder.audioOnlyEnabled')).toBe(false)
    await invoke(h.page, 'recorder:start', 'both', { video: 'video/webm', audio: 'audio/webm' })
    await expect.poll(async () => (await status()).video.state).toBe('recording')
    expect((await status()).audio.state, 'both is the video alone while audio-only is off').toBe('idle')
  })
})

/* ---------------------------------------------------------------- output */

test.describe('Output', () => {
  test('Output folder: a path typed and confirmed with Enter is saved, and a take is written there', async () => {
    const folder = join(scratch, 'typed')
    mkdirSync(folder)
    await openPage(h, 'recorder')

    await enter(textRow(h.page, 'Output folder'), folder)

    await expect.poll(() => setting<string>(h, 'recorder.outputFolder')).toBe(folder)
    await invoke(h.page, 'recorder:start', 'audio', { audio: 'audio/webm' })
    const file = (await status()).audio.file ?? ''
    await invoke(h.page, 'recorder:stop', 'audio')
    expect(normalize(dirname(file)), 'audio takes go in the audio folder inside it').toBe(normalize(join(folder, 'audio')))
  })

  test('Output folder: emptied, the take goes to the folder AutoSermon keeps recordings in', async () => {
    const folder = join(scratch, 'was-typed')
    mkdirSync(folder)
    await invoke(h.page, 'settings:patch', { recorder: { outputFolder: folder } })
    await openPage(h, 'recorder')
    await expect(textRow(h.page, 'Output folder')).toHaveValue(folder)

    await enter(textRow(h.page, 'Output folder'), '')

    await expect.poll(() => setting<string>(h, 'recorder.outputFolder')).toBe('')
    await invoke(h.page, 'recorder:start', 'audio', { audio: 'audio/webm' })
    const file = (await status()).audio.file ?? ''
    await invoke(h.page, 'recorder:stop', 'audio')
    const kept = (await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')).paths.recordings
    expect(normalize(dirname(file))).toBe(normalize(join(kept, 'audio')))
  })

  test('File name: Time only names a take by the time alone, Session and time puts the session first', async () => {
    await openPage(h, 'recorder')
    const naming = selectRow(h.page, 'File name')

    await naming.selectOption({ label: 'Time only (2026-01-17_10-30-00)' })
    await expect.poll(() => setting<string>(h, 'recorder.naming')).toBe('timestamp')
    await invoke(h.page, 'recorder:start', 'audio', { audio: 'audio/webm' })
    const bare = (await status()).audio.file ?? ''
    await invoke(h.page, 'recorder:stop', 'audio')
    expect(bare.split(/[\\/]/).pop()).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.webm$/)

    await naming.selectOption({ label: 'Session and time (Worship-2026-01-17_10-30-00)' })
    await expect.poll(() => setting<string>(h, 'recorder.naming')).toBe('session-timestamp')
    await invoke(h.page, 'recorder:start', 'audio', { audio: 'audio/webm' })
    const named = (await status()).audio.file ?? ''
    await invoke(h.page, 'recorder:stop', 'audio')
    expect(named.split(/[\\/]/).pop()).toMatch(/^[A-Za-z][\w-]*-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.webm$/)
  })

  test('Recordings folder shows the space free on the disk it is on, also for a folder not made yet', async () => {
    const folder = join(scratch, 'not-made-yet', 'recordings')
    await openPage(h, 'recorder')
    const row = h.page.locator('xpath=//span[normalize-space(text())="Recordings folder"]/ancestor::div[1]')
    await expect(row).toContainText(/\d[\d.,]* ?(GB|TB|MB) free of \d[\d.,]* ?(GB|TB)/)

    await enter(textRow(h.page, 'Output folder'), folder)

    await expect.poll(() => setting<string>(h, 'recorder.outputFolder')).toBe(folder)
    await expect(row).toContainText(/free of/)
  })

  test('Recordings folder → Open folder opens the folder in use, making it first when it is not there yet', async () => {
    const folder = join(scratch, 'to-open')
    await invoke(h.page, 'settings:patch', { recorder: { outputFolder: folder } })
    await recordShell(h)
    await openPage(h, 'recorder')
    expect(existsSync(folder)).toBe(false)

    await button(h.page, 'Open folder').click()

    await expect.poll(async () => (await shellCalls(h)).paths.map(normalize)).toEqual([normalize(folder)])
    expect(existsSync(folder), 'the folder is made so the file browser has something to show').toBe(true)
  })

  test('Recordings folder → Open folder says so when the folder cannot be opened', async () => {
    await openPage(h, 'recorder')
    await failIpc(h, 'recorder:openFolder')

    await button(h.page, 'Open folder').click()

    await expect(toast(h.page, 'The recordings folder is not available yet.')).toBeVisible()
  })
})

