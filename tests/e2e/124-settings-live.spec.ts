/**
 * Settings → Live: the switcher, recording, streaming and automatic switching.
 *
 * Each test drives the control the way an operator does (a click, a typed
 * value, a key) and asserts what it does underneath: the setting main holds,
 * the file a take is written to, what the shell was asked to open, what the
 * stream service reports. The shared row helpers are in settings-kit.ts;
 * Browse is in 123 with the other folder pickers.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import { invoke } from './helpers'
import { launchLive, recording, view, type LiveHarness } from './live-kit'
import { button, enter, failIpc, flip, ipcCalls, numberRow, openPage, recordShell, rowOf, selectRow, setting, shellCalls, spyIpc, textRow, toast } from './settings-kit'
import { SUGGESTED_KBPS } from '../../src/shared/stream'
import type { StreamSettings } from '../../src/shared/types'

let h: LiveHarness
let scratch = ''

test.beforeAll(async () => {
  // The machine's own test keys would connect an AI provider; Vision → Online is checked without one.
  h = await launchLive({ env: { AUTOSERMON_FAKE_ATEM: '1' } })
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-e2e-recordings-'))
  await invoke(h.page, 'program:setupScreens')
  await spyIpc(h, ['recorder:openFolder'])
})

test.afterAll(async () => {
  if (h) await invoke(h.page, 'recorder:stop').catch(() => undefined)
  await h?.close()
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

const stream = <T = unknown>(key: string): Promise<T> => setting<T>(h, `stream.${key}`)
const patchStream = (p: Record<string, unknown>): Promise<unknown> => invoke(h.page, 'settings:patch', { stream: p })
const tab = (name: string) => h.page.getByRole('tab', { name, exact: true })
/** One choice of a row: "This computer" is one of several rows'. */
const choice = (row: string, name: string) => rowOf(h.page, row).getByRole('tab', { name, exact: true })
const camera = (id: string, name: string, device: string): Record<string, unknown> => ({ id, name, device, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false })

/** Puts the settings in a known state before each test, so no test depends on another. */
test.beforeEach(async () => {
  await invoke(h.page, 'recorder:stop').catch(() => undefined)
  await invoke(h.page, 'settings:patch', {
    inputs: { audio: [], video: [] },
    recorder: { where: 'app', outputFolder: '', videoBitrate: 6_000_000, audioOnlyEnabled: false }
  })
  await patchStream({
    service: 'youtube',
    serverUrl: '',
    resolution: '1080p',
    fps: 30,
    videoKbps: SUGGESTED_KBPS['1080p'][30],
    switcher: 'app',
    sender: 'app',
    inputsAdded: true,
    atem: { address: '', multiviewDevice: '', multiviewDeviceIndex: 0, programDevice: '', programDeviceIndex: 0, programAudio: null, graphicsOutputId: null, graphicsInput: null, cutToGraphics: false },
    auto: { mode: 'off', vision: 'offline', lead: null, media: null, minShotSeconds: 4, manualHoldSeconds: 30, transition: 'auto', rules: [] }
  })
  await invoke(h.page, 'atem:disconnect').catch(() => undefined)
  await invoke(h.page, 'stream:clearKey').catch(() => undefined)
})

/* ----------------------------------------------------------- Streaming */

test.describe('Streaming', () => {
  test('Service: Custom server shows the Server field and stores what is typed; YouTube hides it', async () => {
    await openPage(h, 'live', 'Streaming')
    await expect(textRow(h.page, 'Server')).toHaveCount(0)

    await tab('Custom server').click()
    await expect.poll(() => stream('service')).toBe('custom')
    await enter(textRow(h.page, 'Server'), 'rtmps://live.example.com/app')
    await expect.poll(() => stream('serverUrl')).toBe('rtmps://live.example.com/app')

    await tab('YouTube').click()
    await expect.poll(() => stream('service')).toBe('youtube')
    await expect(textRow(h.page, 'Server')).toHaveCount(0)
  })

  test('Server: an address that is not RTMP is refused where it was typed, saying what to type, not shown as if kept', async () => {
    await patchStream({ service: 'custom' })
    await openPage(h, 'live', 'Streaming')
    const server = textRow(h.page, 'Server')
    const row = server.locator('xpath=ancestor::div[1]')

    for (const wrong of ['live.restream.io/live', 'srt://live.example.com:9000']) {
      await enter(server, wrong)
      await expect(row).toContainText('Use an rtmp:// or rtmps:// address')
      await expect(server).toHaveAttribute('aria-invalid', 'true')
      expect(await stream('serverUrl')).toBe('')
    }
    // Put right, the message goes and the address is kept.
    await server.fill('rtmp://live.example.com/app')
    await expect(row).not.toContainText('Use an rtmp:// or rtmps:// address')
    await server.press('Enter')
    await expect.poll(() => stream('serverUrl')).toBe('rtmp://live.example.com/app')
  })

  test('Stream key: Save is off until a key is typed; Enter saves it, and Remove forgets it', async () => {
    await openPage(h, 'live', 'Streaming')
    await expect(button(h.page, 'Save')).toBeDisabled()

    const field = h.page.getByLabel('Stream key')
    await field.fill('abcd-efgh-ijkl')
    await expect(button(h.page, 'Save')).toBeEnabled()
    await field.press('Enter')

    await expect(toast(h.page, 'Stream key saved')).toBeVisible()
    await expect.poll(() => stream('hasKey')).toBe(true)
    await expect(h.page.getByText('Saved', { exact: true })).toBeVisible()
    await expect(field).toHaveCount(0)

    await button(h.page, 'Remove').click()
    await expect.poll(() => stream('hasKey')).toBe(false)
    await expect(h.page.getByLabel('Stream key')).toBeVisible()
  })

  test('Stream key: the Save button saves a typed key', async () => {
    await openPage(h, 'live', 'Streaming')
    await h.page.getByLabel('Stream key').fill('wxyz-1234')
    await button(h.page, 'Save').click()
    await expect.poll(() => stream('hasKey')).toBe(true)
  })

  test('Video bitrate takes a typed value within its range', async () => {
    await openPage(h, 'live', 'Streaming')
    const bitrate = numberRow(h.page, 'Video bitrate', 500, 20000)
    await enter(bitrate, '5200')
    await expect.poll(() => stream('videoKbps')).toBe(5200)
    await enter(bitrate, '10')
    await expect.poll(() => stream('videoKbps')).toBe(500)
    await enter(bitrate, '99999')
    await expect.poll(() => stream('videoKbps')).toBe(20000)
  })

  test('Encoder → Download asks main to install the encoder, and a failure is shown', async () => {
    await spyIpc(h, ['stream:installEncoder'])
    await failIpc(h, 'stream:installEncoder', 1)
    await openPage(h, 'live', 'Streaming')

    await button(h.page, 'Download').click()

    await expect.poll(async () => (await ipcCalls(h, 'stream:installEncoder')).length).toBe(1)
    await expect(toast(h.page, 'Simulated failure')).toBeVisible()
  })

  test('Stream from: the ATEM has no quality set here, and one that cannot stream is not offered', async () => {
    await openPage(h, 'live', 'Streaming')
    await expect(h.page.getByText('Stream from', { exact: true })).toHaveCount(0)
    await patchStream({ switcher: 'atem', sender: 'atem', atem: { address: '192.168.10.240' } })
    await expect(h.page.getByText('Stream from', { exact: true })).toBeVisible()
    await expect(numberRow(h.page, 'Video bitrate', 500, 20000)).toHaveCount(0)

    await choice('Stream from', 'This computer').click()
    await expect.poll(() => stream('sender')).toBe('app')
    await expect(numberRow(h.page, 'Video bitrate', 500, 20000)).toBeVisible()
    await choice('Stream from', 'ATEM').click()
    await expect.poll(() => stream('sender')).toBe('atem')

    await invoke(h.page, 'atem:connect')
    await expect.poll(async () => (await view(h)).status).toBe('connected')
    await expect(choice('Stream from', 'ATEM')).toBeEnabled()
    await without('streaming')
    await expect(rowOf(h.page, 'Stream from')).toContainText('This ATEM cannot stream')
    await expect(choice('Stream from', 'ATEM')).toBeDisabled()
  })
})

/* ------------------------------------------------------------ Switcher */

/** The connected ATEM as one that has no such output of its own: the plain Mini neither streams nor records. */
const without = (what: 'streaming' | 'recording'): Promise<void> =>
  h.page.evaluate((key) => {
    const store = window.__STORE__
    const st = store.getState().stream!
    store.setState({ stream: { ...st, switcher: { ...st.switcher, model: 'ATEM Mini', [key]: null } } })
  }, what)

test.describe('Switcher', () => {
  test('ATEM shows its settings, and whichever switcher is chosen records and streams too', async () => {
    await openPage(h, 'live', 'Switcher')
    await expect(textRow(h.page, 'Address')).toHaveCount(0)

    await choice('Switcher', 'ATEM').click()
    await expect.poll(() => stream('switcher')).toBe('atem')
    await expect.poll(() => stream('sender')).toBe('atem')
    await expect.poll(() => setting(h, 'recorder.where')).toBe('atem')
    await expect(textRow(h.page, 'Address')).toBeVisible()
    // Nothing is made here, so it has no size here.
    await expect(tab('720p')).toHaveCount(0)

    await choice('Switcher', 'This computer').click()
    await expect.poll(() => stream('switcher')).toBe('app')
    await expect.poll(() => stream('sender')).toBe('app')
    await expect.poll(() => setting(h, 'recorder.where')).toBe('app')
    await expect(textRow(h.page, 'Address')).toHaveCount(0)
    await expect(tab('720p')).toBeVisible()
  })

  test('Resolution and Frame rate set the bitrate YouTube suggests for the stream', async () => {
    await openPage(h, 'live', 'Switcher')

    await tab('720p').click()
    await expect.poll(() => stream('resolution')).toBe('720p')
    await expect.poll(() => stream('videoKbps')).toBe(SUGGESTED_KBPS['720p'][30])

    await tab('60').click()
    await expect.poll(() => stream('fps')).toBe(60)
    await expect.poll(() => stream('videoKbps')).toBe(SUGGESTED_KBPS['720p'][60])

    await tab('1080p').click()
    await expect.poll(() => stream('resolution')).toBe('1080p')
    await expect.poll(() => stream('videoKbps')).toBe(SUGGESTED_KBPS['1080p'][60])
    await tab('30').click()
    await expect.poll(() => stream('fps')).toBe(30)
  })

  test('ATEM: the address is stored, Connect reaches the switcher and Disconnect lets go of it', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await openPage(h, 'live', 'Switcher')

    await enter(textRow(h.page, 'Address'), '192.168.10.240')
    await expect.poll(async () => (await stream<{ address: string }>('atem')).address).toBe('192.168.10.240')

    if ((await view(h)).status === 'off') await button(h.page, 'Connect').click()
    await expect(h.page.getByText('ATEM Mini Extreme · firmware 8.1.1')).toBeVisible()
    await expect.poll(async () => (await view(h)).status).toBe('connected')

    await button(h.page, 'Disconnect').click()
    await expect.poll(async () => (await view(h)).status).toBe('off')
    await expect(h.page.getByText('Not connected')).toBeVisible()
  })

  test('ATEM: an address corrected and Connect clicked straight from the field keeps the corrected one', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem', atem: { address: '192.168.10.24' } })
    await invoke(h.page, 'atem:disconnect')
    await openPage(h, 'live', 'Switcher')

    // Typed, not entered: the click itself takes the field's focus, which saves it.
    await textRow(h.page, 'Address').fill('192.168.10.240')
    await button(h.page, 'Connect').click()
    await expect.poll(async () => (await view(h)).status).toBe('connected')
    await h.page.waitForTimeout(300)
    expect((await stream<{ address: string }>('atem')).address, 'Connect put the old address back').toBe('192.168.10.240')
    await expect(textRow(h.page, 'Address')).toHaveValue('192.168.10.240')
  })

  test('ATEM: Multiview and Program take a capture device, and one plugged in while the page is open is offered', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await devices((all) => [...all, { kind: 'videoinput', deviceId: 'hall', groupId: '', label: 'Hall capture card' }], async () => {
      await openPage(h, 'live', 'Switcher')
      const multiview = selectRow(h.page, 'Multiview')
      await expect(multiview.locator('option')).toHaveText(['None', h.cam, 'Hall capture card'])
      await multiview.selectOption({ label: h.cam })
      await expect.poll(async () => (await stream<{ multiviewDevice: string }>('atem')).multiviewDevice).toBe(h.cam)
      await selectRow(h.page, 'Program').selectOption({ label: 'Hall capture card' })
      await expect.poll(async () => (await stream<{ programDevice: string }>('atem')).programDevice).toBe('Hall capture card')
    })
    // Taken out again: gone from the list, and still named where it is chosen.
    await expect(selectRow(h.page, 'Multiview').locator('option')).toHaveText(['None', h.cam])
    await expect(selectRow(h.page, 'Program').locator('option:checked')).toHaveText('Hall capture card (not connected)')
    await selectRow(h.page, 'Program').selectOption({ label: 'None' })
    await expect.poll(async () => (await stream<{ programDevice: string }>('atem')).programDevice).toBe('')
  })

  test('ATEM: two identical capture devices are offered apart, and each setting keeps which of them it is', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await devices((all) => [...all, { ...all.find((d) => d.kind === 'videoinput')!, deviceId: 'twin' }], async () => {
      await openPage(h, 'live', 'Switcher')
      await selectRow(h.page, 'Multiview').selectOption({ label: `${h.cam} (2)` })
      await expect.poll(async () => (await stream<{ multiviewDeviceIndex?: number }>('atem')).multiviewDeviceIndex ?? 0).toBe(1)
      await selectRow(h.page, 'Program').selectOption({ label: `${h.cam} (2)` })
      await expect.poll(async () => (await stream<{ programDeviceIndex?: number }>('atem')).programDeviceIndex ?? 0).toBe(1)
      await selectRow(h.page, 'Program').selectOption({ label: h.cam })
      await expect.poll(async () => (await stream<{ programDeviceIndex?: number }>('atem')).programDeviceIndex ?? 0).toBe(0)
    })
  })

  test('ATEM: Program audio is an audio input, and a device that is not one yet becomes one', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await openPage(h, 'live', 'Switcher')
    const audio = selectRow(h.page, 'Program audio')
    await expect(audio.locator('option', { hasText: h.mic })).toHaveCount(1)
    await audio.selectOption({ label: h.mic })
    await expect.poll(async () => (await setting<Array<{ device: string }>>(h, 'inputs.audio')).map((a) => a.device)).toEqual([h.mic])
    const [input] = await setting<Array<{ id: string }>>(h, 'inputs.audio')
    await expect.poll(async () => (await stream<{ programAudio: string | null }>('atem')).programAudio).toBe(input.id)
    // It is offered once: as the input it now is.
    await expect(audio.locator('option', { hasText: h.mic })).toHaveCount(1)
    await audio.selectOption({ label: 'None' })
    await expect.poll(async () => (await stream<{ programAudio: string | null }>('atem')).programAudio).toBeNull()
  })

  test('ATEM: Graphics takes a screen, the input it is plugged into, and cutting to it for full-screen looks', async () => {
    const outputs = await invoke<Array<{ id: string; name: string }>>(h.page, 'program:outputs')
    await patchStream({ switcher: 'atem', sender: 'atem', atem: { address: '192.168.10.240' } })
    if ((await view(h)).status === 'off') await invoke(h.page, 'atem:connect')
    await expect.poll(async () => (await view(h)).status).toBe('connected')
    await openPage(h, 'live', 'Switcher')
    await expect(selectRow(h.page, 'Input')).toHaveCount(0)
    await selectRow(h.page, 'Screen').selectOption({ label: outputs[0].name })
    await expect.poll(async () => (await stream<{ graphicsOutputId: string }>('atem')).graphicsOutputId).toBe(outputs[0].id)
    await selectRow(h.page, 'Input').selectOption({ label: 'Camera 4' })
    await expect.poll(async () => (await stream<{ graphicsInput: number }>('atem')).graphicsInput).toBe(4)
    await expect(rowOf(h.page, 'Cut to it for full-screen looks')).toContainText('Needs a background color in Settings → Outputs')
    await flip(h.page, 'Cut to it for full-screen looks')
    await expect.poll(async () => (await stream<{ cutToGraphics: boolean }>('atem')).cutToGraphics).toBe(true)
    await selectRow(h.page, 'Screen').selectOption({ label: 'None' })
    await expect.poll(async () => (await stream<{ graphicsOutputId: string | null }>('atem')).graphicsOutputId).toBeNull()
  })
})

/** Changes what the page is told is plugged in, for as long as `during` runs. */
async function devices(change: (all: Array<Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'groupId' | 'label'>>) => unknown[], during: () => Promise<void>): Promise<void> {
  const real = await h.page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).map((d) => ({ kind: d.kind, deviceId: d.deviceId, groupId: d.groupId, label: d.label })))
  await h.page.evaluate((list) => {
    const md = navigator.mediaDevices as MediaDevices & { __real?: MediaDevices['enumerateDevices'] }
    md.__real ??= md.enumerateDevices.bind(md)
    md.enumerateDevices = async () => list as MediaDeviceInfo[]
    md.dispatchEvent(new Event('devicechange'))
  }, change(real))
  try {
    await during()
  } finally {
    await h.page.evaluate(() => {
      const md = navigator.mediaDevices as MediaDevices & { __real?: MediaDevices['enumerateDevices'] }
      if (md.__real) md.enumerateDevices = md.__real
      md.dispatchEvent(new Event('devicechange'))
    })
  }
}

/* ----------------------------------------------------------- Recording */

test.describe('Recording', () => {
  /** Records for a moment and says which files were made. */
  const take = async (): Promise<{ video: string; audio: string | null }> => {
    await invoke(h.page, 'recorder:start')
    await expect.poll(async () => (await recording(h)).video.state, { timeout: 20_000 }).toBe('recording')
    const { video, audio } = await recording(h)
    await h.page.waitForTimeout(700)
    await invoke(h.page, 'recorder:stop')
    await expect.poll(async () => (await recording(h)).video.state, { timeout: 20_000 }).toBe('idle')
    return { video: video.file ?? '', audio: audio.file }
  }

  test('Video bitrate: every option is saved as a number of bits per second', async () => {
    await openPage(h, 'live', 'Recording')
    const bitrate = selectRow(h.page, 'Video bitrate')
    const options = [
      ['2 Mbps', 2_000_000],
      ['4 Mbps', 4_000_000],
      ['6 Mbps (recommended)', 6_000_000],
      ['8 Mbps', 8_000_000],
      ['12 Mbps', 12_000_000],
      ['20 Mbps', 20_000_000]
    ] as const
    await expect(bitrate.locator('option')).toHaveText(options.map(([label]) => label))
    for (const [label, bits] of options) {
      await bitrate.selectOption({ label })
      await expect.poll(() => setting<number>(h, 'recorder.videoBitrate'), label).toBe(bits)
    }
  })

  test('Separate audio file: on, a take has a file of the sound alone beside the video; off, it has none', async () => {
    await openPage(h, 'live', 'Recording')
    await flip(h.page, 'Separate audio file')
    await expect.poll(() => setting<boolean>(h, 'recorder.audioOnlyEnabled')).toBe(true)
    const both = await take()
    expect(both.audio).toMatch(/[\\/]audio[\\/][^\\/]+$/)
    expect(both.video).toMatch(/[\\/]video[\\/][^\\/]+$/)
    await flip(h.page, 'Separate audio file')
    await expect.poll(() => setting<boolean>(h, 'recorder.audioOnlyEnabled')).toBe(false)
    expect((await take()).audio).toBeNull()
  })

  test('Output folder: a path typed and confirmed with Enter is saved, and a take is written there', async () => {
    const folder = join(scratch, 'typed')
    mkdirSync(folder)
    await openPage(h, 'live', 'Recording')
    await enter(textRow(h.page, 'Output folder'), folder)
    await expect.poll(() => setting<string>(h, 'recorder.outputFolder')).toBe(folder)
    expect(normalize(dirname((await take()).video)), 'a take goes in the video folder inside it').toBe(normalize(join(folder, 'video')))

    // Emptied, takes go to the folder the app keeps recordings in.
    await expect(textRow(h.page, 'Output folder')).toHaveValue(folder)
    await enter(textRow(h.page, 'Output folder'), '')
    await expect.poll(() => setting<string>(h, 'recorder.outputFolder')).toBe('')
    const kept = (await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')).paths.recordings
    expect(normalize(dirname((await take()).video))).toBe(normalize(join(kept, 'video')))
  })

  test('Output folder shows the space free on the disk it is on, also for a folder not made yet', async () => {
    const folder = join(scratch, 'not-made-yet', 'recordings')
    await openPage(h, 'live', 'Recording')
    const row = rowOf(h.page, 'Output folder')
    await expect(row).toContainText(/\d[\d.,]* ?(GB|TB|MB) free of \d[\d.,]* ?(GB|TB)/)
    await enter(textRow(h.page, 'Output folder'), folder)
    await expect.poll(() => setting<string>(h, 'recorder.outputFolder')).toBe(folder)
    await expect(row).toContainText(/free of/)
  })

  test('Open folder opens the folder in use, making it first when it is not there yet, and says so when it cannot', async () => {
    const folder = join(scratch, 'to-open')
    await invoke(h.page, 'settings:patch', { recorder: { outputFolder: folder } })
    await recordShell(h)
    await openPage(h, 'live', 'Recording')
    expect(existsSync(folder)).toBe(false)
    await button(h.page, 'Open folder').click()
    await expect.poll(async () => (await shellCalls(h)).paths.map(normalize)).toEqual([normalize(folder)])
    expect(existsSync(folder), 'the folder is made so the file browser has something to show').toBe(true)

    await failIpc(h, 'recorder:openFolder')
    await button(h.page, 'Open folder').click()
    await expect(toast(h.page, 'Could not open the recordings folder')).toBeVisible()
  })

  test('Record on: the ATEM’s own disk needs nothing here, and one that cannot record is not offered', async () => {
    await openPage(h, 'live', 'Recording')
    await expect(h.page.getByText('Record on', { exact: true })).toHaveCount(0)
    await patchStream({ switcher: 'atem', sender: 'atem', atem: { address: '192.168.10.240' } })
    await choice('Record on', 'ATEM').click()
    await expect.poll(() => setting(h, 'recorder.where')).toBe('atem')
    await expect(textRow(h.page, 'Output folder')).toHaveCount(0)
    await choice('Record on', 'This computer').click()
    await expect.poll(() => setting(h, 'recorder.where')).toBe('app')
    await expect(textRow(h.page, 'Output folder')).toBeVisible()

    if ((await view(h)).status === 'off') await invoke(h.page, 'atem:connect')
    await expect.poll(async () => (await view(h)).status).toBe('connected')
    await expect(choice('Record on', 'ATEM')).toBeEnabled()
    await without('recording')
    await expect(rowOf(h.page, 'Record on')).toContainText('This ATEM cannot record')
    await expect(choice('Record on', 'ATEM')).toBeDisabled()
  })
})

/* ------------------------------------------------- Automatic switching */

test.describe('Automatic switching', () => {
  const streamSetting = <T,>(path: string): Promise<T> => setting<T>(h, `stream.${path}`)

  test('Vision → Online can be chosen when a local model server is the only AI provider', async () => {
    const ollama: Server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(req.url?.startsWith('/api/tags') ? { models: [{ name: 'llava', model: 'llava' }] } : {}))
    })
    await new Promise<void>((resolve) => ollama.listen(0, '127.0.0.1', resolve))
    try {
      await openPage(h, 'live', 'Automatic switching')
      await expect(tab('Online')).toBeDisabled()

      const url = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`
      await invoke(h.page, 'settings:patch', { ai: { defaultProvider: 'ollama', providers: { ollama: { baseUrl: url } } } })
      await invoke(h.page, 'ai:providers')
      await h.page.evaluate(() => window.__STORE__.getState().refreshProviders())
      await expect(tab('Online')).toBeEnabled()

      await tab('Online').click()
      await expect.poll(() => streamSetting<StreamSettings['auto']['vision']>('auto.vision')).toBe('online')
      await tab('Offline').click()
      await expect.poll(() => streamSetting<StreamSettings['auto']['vision']>('auto.vision')).toBe('offline')
    } finally {
      await invoke(h.page, 'settings:patch', { ai: { defaultProvider: '', providers: { ollama: { baseUrl: '' } } } })
      await new Promise<void>((resolve) => ollama.close(() => resolve()))
    }
  })

  test('In Auto and the two timings are stored, and the timings stay within their range', async () => {
    await openPage(h, 'live', 'Automatic switching')
    // Off, Assist and Auto are on the Live page alone.
    await expect(tab('Assist')).toHaveCount(0)

    await tab('Cut').click()
    await expect.poll(() => streamSetting('auto.transition')).toBe('cut')
    await tab('Transition').click()
    await expect.poll(() => streamSetting('auto.transition')).toBe('auto')

    const shortest = numberRow(h.page, 'Shortest shot', 1, 120)
    await enter(shortest, '9')
    await expect.poll(() => streamSetting('auto.minShotSeconds')).toBe(9)
    await enter(shortest, '500')
    await expect.poll(() => streamSetting('auto.minShotSeconds')).toBe(120)
    const pause = numberRow(h.page, 'Pause after a manual cut', 0, 600)
    await enter(pause, '45')
    await expect.poll(() => streamSetting('auto.manualHoldSeconds')).toBe(45)
    await enter(pause, '0')
    await expect.poll(() => streamSetting('auto.manualHoldSeconds')).toBe(0)
  })

  test('Lead camera and Media feed list the sources the switcher has, and keep one that has gone, marked missing', async () => {
    await invoke(h.page, 'settings:patch', { inputs: { video: [camera('c1', 'Pulpit', h.cam)] } })
    await openPage(h, 'live', 'Automatic switching')

    const lead = selectRow(h.page, 'Lead camera')
    await lead.selectOption({ label: 'Pulpit' })
    await expect.poll(() => streamSetting('auto.lead')).toBe('cam:c1')
    const media = selectRow(h.page, 'Media feed')
    await media.selectOption({ label: 'Slides' })
    await expect.poll(() => streamSetting('auto.media')).toBe('slides')

    await invoke(h.page, 'settings:patch', { inputs: { video: [] } })
    await expect(lead.locator('option:checked')).toHaveText(/\(missing\)$/)
    await lead.selectOption({ label: 'None' })
    await expect.poll(() => streamSetting('auto.lead')).toBe(null)
    await media.selectOption({ label: 'None' })
    await expect.poll(() => streamSetting('auto.media')).toBe(null)
  })

  test('Rules: Add rule offers three kinds, each starting with its own defaults, and Remove takes one away', async () => {
    await openPage(h, 'live', 'Automatic switching')
    await expect(h.page.getByText('No rules yet')).toBeVisible()

    for (const [item, kind] of [
      ['Cover an empty camera', 'cover'],
      ['Follow movement', 'activity'],
      ['Cut on screen changes', 'event']
    ] as const) {
      await button(h.page, 'Add rule').click()
      await h.page.getByRole('menuitem', { name: item }).click()
      await expect(h.page.locator(`[data-rule-kind="${kind}"]`)).toHaveCount(1)
    }
    const rules = await streamSetting<Array<Record<string, unknown>>>('auto.rules')
    expect(rules.map((r) => r.kind)).toEqual(['cover', 'activity', 'event'])
    expect(rules[0]).toMatchObject({ enabled: true, watch: '@lead', to: '@media', afterSeconds: 6, backSeconds: 3 })
    expect(rules[1]).toMatchObject({ enabled: true, sources: ['@cameras'], level: 'medium', afterSeconds: 2, maxSeconds: 12 })
    expect(rules[2]).toMatchObject({ enabled: true, event: 'scripture', to: '@media', holdSeconds: 10 })

    await h.page.locator('[data-rule-kind="activity"]').getByRole('button', { name: 'Remove' }).click()
    await expect.poll(async () => (await streamSetting<Array<{ kind: string }>>('auto.rules')).map((r) => r.kind)).toEqual(['cover', 'event'])
  })

  test('Rules: the switch turns a rule off, and the arrows move it up or down', async () => {
    await patchStream({
      auto: {
        rules: [
          { id: 'a', enabled: true, kind: 'cover', watch: '@lead', to: '@media', afterSeconds: 6, backSeconds: 3 },
          { id: 'b', enabled: true, kind: 'activity', sources: ['@cameras'], level: 'medium', afterSeconds: 2, maxSeconds: 12 },
          { id: 'c', enabled: true, kind: 'event', event: 'scripture', to: '@media', holdSeconds: 10 }
        ]
      }
    })
    await openPage(h, 'live', 'Automatic switching')
    const order = async (): Promise<string[]> => (await streamSetting<Array<{ id: string }>>('auto.rules')).map((r) => r.id)
    const rule = (id: string) => h.page.locator(`[data-rule="${id}"]`)

    await expect(rule('a').getByRole('button', { name: 'Move up' })).toBeDisabled()
    await expect(rule('c').getByRole('button', { name: 'Move down' })).toBeDisabled()
    await rule('c').getByRole('button', { name: 'Move up' }).click()
    await expect.poll(order).toEqual(['a', 'c', 'b'])
    await rule('a').getByRole('button', { name: 'Move down' }).click()
    await expect.poll(order).toEqual(['c', 'a', 'b'])

    await rule('b').getByRole('switch').click()
    await expect.poll(async () => (await streamSetting<Array<{ id: string; enabled: boolean }>>('auto.rules')).find((r) => r.id === 'b')?.enabled).toBe(false)
    await rule('b').getByRole('switch').click()
    await expect.poll(async () => (await streamSetting<Array<{ id: string; enabled: boolean }>>('auto.rules')).find((r) => r.id === 'b')?.enabled).toBe(true)
  })

  test('Rules: the fields inside a rule store what is chosen or typed, and a number out of range goes back', async () => {
    await invoke(h.page, 'settings:patch', { inputs: { video: [camera('c1', 'Pulpit', h.cam)] } })
    await patchStream({
      auto: {
        rules: [
          { id: 'a', enabled: true, kind: 'cover', watch: '@lead', to: '@media', afterSeconds: 6, backSeconds: 3 },
          { id: 'b', enabled: true, kind: 'activity', sources: ['@cameras'], level: 'medium', afterSeconds: 2, maxSeconds: 12 },
          { id: 'c', enabled: true, kind: 'event', event: 'scripture', to: '@media', holdSeconds: 10 }
        ]
      }
    })
    await openPage(h, 'live', 'Automatic switching')
    const rule = (id: string) => h.page.locator(`[data-rule="${id}"]`)
    const field = async (id: string): Promise<Record<string, unknown>> =>
      (await streamSetting<Array<Record<string, unknown>>>('auto.rules')).find((r) => r.id === id)!
    const type = async (id: string, label: string, value: string): Promise<void> => {
      const input = rule(id).getByLabel(label)
      await input.fill(value)
      await input.blur()
    }

    await rule('a').getByLabel('Camera watched').selectOption({ label: 'Pulpit' })
    await expect.poll(async () => (await field('a')).watch).toBe('cam:c1')
    await rule('a').getByLabel('Cut to').selectOption({ label: 'the lead camera' })
    await expect.poll(async () => (await field('a')).to).toBe('@lead')
    await type('a', 'Seconds empty', '20')
    await expect.poll(async () => (await field('a')).afterSeconds).toBe(20)
    await type('a', 'Seconds back', '5')
    await expect.poll(async () => (await field('a')).backSeconds).toBe(5)
    await type('a', 'Seconds empty', '0')
    await expect(rule('a').getByLabel('Seconds empty')).toHaveValue('20')
    expect((await field('a')).afterSeconds).toBe(20)

    await rule('b').getByLabel('Cameras watched').selectOption({ label: 'Pulpit' })
    await expect.poll(async () => (await field('b')).sources).toEqual(['cam:c1'])
    await rule('b').getByLabel('How much movement').selectOption({ label: 'a lot' })
    await expect.poll(async () => (await field('b')).level).toBe('high')
    await type('b', 'Seconds moving', '4')
    await expect.poll(async () => (await field('b')).afterSeconds).toBe(4)
    await type('b', 'Longest shot', '30')
    await expect.poll(async () => (await field('b')).maxSeconds).toBe(30)

    for (const [label, event] of [
      ['a song starts', 'song'],
      ['a slide goes up', 'slides'],
      ['media starts', 'media'],
      ['the screens clear', 'clear'],
      ['a verse goes up', 'scripture']
    ] as const) {
      await rule('c').getByLabel('Screen change').selectOption({ label })
      await expect.poll(async () => (await field('c')).event).toBe(event)
    }
    await rule('c').getByLabel('Cut to').selectOption({ label: 'the lead camera' })
    await expect.poll(async () => (await field('c')).to).toBe('@lead')
    await type('c', 'Seconds held', '25')
    await expect.poll(async () => (await field('c')).holdSeconds).toBe(25)
  })
})
