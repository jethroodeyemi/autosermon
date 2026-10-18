/**
 * Settings → Stream and Settings → Network.
 *
 * Each test drives the control the way an operator does (a click, a typed
 * value, a key) and asserts what it does underneath: the setting main holds,
 * what the shell or the clipboard was handed, what the stream service reports.
 * The shared row helpers are in settings-kit.ts.
 */
import { expect, test } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { launch, invoke, NO_AI_KEYS, type Harness } from './helpers'
import { button, enter, failIpc, ipcCalls, numberRow, openPage, selectRow, setting, spyIpc, textRow, toast } from './settings-kit'
import { SUGGESTED_KBPS } from '../../src/shared/stream'
import type { StreamSettings, StreamState } from '../../src/shared/types'

let h: Harness
let cam = ''
let mic = ''

test.beforeAll(async () => {
  // The machine's own test keys would connect an AI provider; Vision → Online is checked without one.
  h = await launch({ fakeAudio: true, env: { AUTOSERMON_FAKE_ATEM: '1', ...NO_AI_KEYS } })
  ;[cam, mic] = await h.page.evaluate(async () => {
    await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
    const all = await navigator.mediaDevices.enumerateDevices()
    return [
      all.find((d) => d.kind === 'videoinput')!.label,
      all.find((d) => d.kind === 'audioinput' && !/default|communications/i.test(d.deviceId))!.label
    ]
  })
  await invoke(h.page, 'program:setupScreens')
})

test.afterAll(async () => {
  await h?.close()
})

const stream = <T = unknown>(key: string): Promise<T> => setting<T>(h, `stream.${key}`)
const patchStream = (p: Record<string, unknown>): Promise<unknown> => invoke(h.page, 'settings:patch', { stream: p })
const streamState = (): Promise<StreamState> => invoke<StreamState>(h.page, 'stream:state')
const tab = (name: string) => h.page.getByRole('tab', { name, exact: true })

/** Puts the stream settings in a known state before each test, so no test depends on another. */
test.beforeEach(async () => {
  await patchStream({
    service: 'youtube',
    serverUrl: '',
    resolution: '1080p',
    fps: 30,
    videoKbps: SUGGESTED_KBPS['1080p'][30],
    audioDevice: '',
    audioDeviceIndex: 0,
    switcher: 'app',
    sender: 'app',
    cameras: [],
    overlayOutputId: null,
    atem: { address: '', multiviewDevice: '', multiviewDeviceIndex: 0, programDevice: '', programDeviceIndex: 0 },
    auto: { mode: 'off', vision: 'offline', lead: null, media: null, minShotSeconds: 4, manualHoldSeconds: 30, transition: 'auto', rules: [] }
  })
  await invoke(h.page, 'stream:clearKey').catch(() => undefined)
})

/* ---------------------------------------------------------- Stream tab */

test.describe('Stream → Stream', () => {
  test('Service: Custom server shows the Server field and stores what is typed; YouTube hides it', async () => {
    await openPage(h, 'stream', 'Stream')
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
    await openPage(h, 'stream', 'Stream')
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
    await openPage(h, 'stream', 'Stream')
    await expect(button(h.page, 'Save')).toBeDisabled()

    const field = h.page.getByLabel('Stream key')
    await field.fill('abcd-efgh-ijkl')
    await expect(button(h.page, 'Save')).toBeEnabled()
    await field.press('Enter')

    await expect(toast(h.page, 'Stream key saved.')).toBeVisible()
    await expect.poll(() => stream('hasKey')).toBe(true)
    await expect(h.page.getByText('Saved', { exact: true })).toBeVisible()
    await expect(field).toHaveCount(0)

    await button(h.page, 'Remove').click()
    await expect.poll(() => stream('hasKey')).toBe(false)
    await expect(h.page.getByLabel('Stream key')).toBeVisible()
  })

  test('Stream key: the Save button saves a typed key', async () => {
    await openPage(h, 'stream', 'Stream')
    await h.page.getByLabel('Stream key').fill('wxyz-1234')
    await button(h.page, 'Save').click()
    await expect.poll(() => stream('hasKey')).toBe(true)
  })

  test('Resolution and Frame rate set the bitrate YouTube suggests, and Video bitrate takes a typed value within its range', async () => {
    await openPage(h, 'stream', 'Stream')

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

    const bitrate = numberRow(h.page, 'Video bitrate', 500, 20000)
    await enter(bitrate, '5200')
    await expect.poll(() => stream('videoKbps')).toBe(5200)
    await enter(bitrate, '10')
    await expect.poll(() => stream('videoKbps')).toBe(500)
    await enter(bitrate, '99999')
    await expect.poll(() => stream('videoKbps')).toBe(20000)
  })

  test('Sound → Input stores the microphone chosen, and None clears it', async () => {
    await openPage(h, 'stream', 'Stream')
    const input = selectRow(h.page, 'Input')
    await expect(input.locator('option', { hasText: mic })).toHaveCount(1)

    await input.selectOption({ label: mic })
    await expect.poll(() => stream('audioDevice')).toBe(mic)
    await input.selectOption({ label: 'None' })
    await expect.poll(() => stream('audioDevice')).toBe('')
  })

  test('Encoder → Download asks main to install the encoder, and a failure is shown', async () => {
    await spyIpc(h, ['stream:installEncoder'])
    await failIpc(h, 'stream:installEncoder', 1)
    await openPage(h, 'stream', 'Stream')

    await button(h.page, 'Download').click()

    await expect.poll(async () => (await ipcCalls(h, 'stream:installEncoder')).length).toBe(1)
    await expect(toast(h.page, 'Simulated failure')).toBeVisible()
  })

  test('when the ATEM sends the stream, the encoder settings give way to a note', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await openPage(h, 'stream', 'Stream')
    await expect(h.page.getByText('Quality and sound are set on the ATEM')).toBeVisible()
    await expect(tab('720p')).toHaveCount(0)

    await patchStream({ sender: 'app' })
    await expect(tab('720p')).toBeVisible()
    await expect(h.page.getByText('Quality and sound are set on the ATEM')).toHaveCount(0)
  })
})

/* ------------------------------------------------------- Switcher tab */

test.describe('Stream → Switcher', () => {
  const camera = (id: string, name: string, device: string): Record<string, string> => ({ id, name, device })

  test('Switch with: ATEM shows the ATEM settings and This computer shows the cameras, each setting the sender to match', async () => {
    await openPage(h, 'stream', 'Switcher')
    await expect(h.page.getByRole('button', { name: 'Add camera' })).toBeVisible()

    await tab('ATEM').click()
    await expect.poll(() => stream('switcher')).toBe('atem')
    await expect.poll(() => stream('sender')).toBe('atem')
    await expect(textRow(h.page, 'Address')).toBeVisible()
    await expect(h.page.getByRole('button', { name: 'Add camera' })).toHaveCount(0)

    await tab('This computer').first().click()
    await expect.poll(() => stream('switcher')).toBe('app')
    await expect.poll(() => stream('sender')).toBe('app')
    await expect(h.page.getByRole('button', { name: 'Add camera' })).toBeVisible()
  })

  test('Cameras: Add camera adds the one plugged in, a name can be changed, and Remove takes it away', async () => {
    await openPage(h, 'stream', 'Switcher')
    await expect(h.page.getByText('No cameras yet')).toBeVisible()

    await button(h.page, 'Add camera').click()
    await expect.poll(async () => (await stream<unknown[]>('cameras')).length).toBe(1)
    expect((await stream<Array<{ device: string }>>('cameras'))[0].device).toBe(cam)
    // The only camera is in use, so there is none left to add.
    await expect(button(h.page, 'Add camera')).toBeDisabled()

    const name = h.page.locator('[data-camera] input[aria-label="Camera name"]')
    await name.fill('Pulpit')
    await name.blur()
    await expect.poll(async () => (await stream<Array<{ name: string }>>('cameras'))[0].name).toBe('Pulpit')

    await button(h.page, 'Remove').click()
    await expect.poll(async () => (await stream<unknown[]>('cameras')).length).toBe(0)
    await expect(h.page.getByText('No cameras yet')).toBeVisible()
  })

  test('Camera device: a camera that is not plugged in is named so, and choosing the one plugged in assigns it', async () => {
    await patchStream({ cameras: [camera('c1', 'Choir', 'Old USB camera')] })
    await openPage(h, 'stream', 'Switcher')

    const device = h.page.getByLabel('Choir device')
    await expect(device.locator('option:checked')).toHaveText('Old USB camera (not plugged in)')
    await device.selectOption({ label: cam })

    await expect.poll(async () => (await stream<Array<{ device: string }>>('cameras'))[0].device).toBe(cam)
  })

  test('Cameras: two identical cameras are offered apart, each camera keeps which of them it is, and so do Sound and the ATEM', async () => {
    // Two of the same camera, and of the same microphone, share a name: the page is shown a second of each.
    await h.page.evaluate(() => {
      const md = navigator.mediaDevices as MediaDevices & { __real?: MediaDevices['enumerateDevices'] }
      const real = (md.__real ??= md.enumerateDevices.bind(md))
      md.enumerateDevices = async () => {
        const all = await real()
        const twin = (kind: MediaDeviceKind): MediaDeviceInfo[] => {
          const d = all.find((x) => x.kind === kind && x.label && !/default|communications/i.test(x.deviceId))
          return d ? [{ deviceId: `twin-${kind}`, groupId: 'twin', kind, label: d.label, toJSON: () => ({}) } as MediaDeviceInfo] : []
        }
        return [...all, ...twin('videoinput'), ...twin('audioinput')]
      }
      md.dispatchEvent(new Event('devicechange'))
    })
    try {
      await openPage(h, 'stream', 'Switcher')
      await button(h.page, 'Add camera').click()
      await expect.poll(async () => (await stream<unknown[]>('cameras')).length).toBe(1)
      await button(h.page, 'Add camera').click()
      await expect
        .poll(async () => (await stream<Array<{ device: string; deviceIndex?: number }>>('cameras')).map((c) => [c.device, c.deviceIndex ?? 0]))
        .toEqual([
          [cam, 0],
          [cam, 1]
        ])
      // Both are in use now.
      await expect(button(h.page, 'Add camera')).toBeDisabled()

      const second = h.page.getByLabel('Camera 2 device')
      await expect(second.locator('option:checked')).toHaveText(`${cam} (2)`)
      await second.selectOption({ label: cam })
      await expect.poll(async () => (await stream<Array<{ deviceIndex?: number }>>('cameras'))[1].deviceIndex ?? 0).toBe(0)
      await second.selectOption({ label: `${cam} (2)` })
      await expect.poll(async () => (await stream<Array<{ deviceIndex?: number }>>('cameras'))[1].deviceIndex ?? 0).toBe(1)

      await patchStream({ switcher: 'atem', sender: 'app' })
      await selectRow(h.page, 'Multiview').selectOption({ label: `${cam} (2)` })
      await expect.poll(async () => (await stream<{ multiviewDeviceIndex?: number }>('atem')).multiviewDeviceIndex ?? 0).toBe(1)
      await selectRow(h.page, 'Program').selectOption({ label: `${cam} (2)` })
      await expect.poll(async () => (await stream<{ programDeviceIndex?: number }>('atem')).programDeviceIndex ?? 0).toBe(1)
      await selectRow(h.page, 'Program').selectOption({ label: cam })
      await expect.poll(async () => (await stream<{ programDeviceIndex?: number }>('atem')).programDeviceIndex ?? 0).toBe(0)

      await openPage(h, 'stream', 'Stream')
      await selectRow(h.page, 'Input').selectOption({ label: `${mic} (2)` })
      await expect.poll(async () => [await stream('audioDevice'), (await stream<number | undefined>('audioDeviceIndex')) ?? 0]).toEqual([mic, 1])
      await selectRow(h.page, 'Input').selectOption({ label: 'None' })
      await expect.poll(async () => [await stream('audioDevice'), (await stream<number | undefined>('audioDeviceIndex')) ?? 0]).toEqual(['', 0])
    } finally {
      await h.page.evaluate(() => {
        const md = navigator.mediaDevices as MediaDevices & { __real?: MediaDevices['enumerateDevices'] }
        if (md.__real) md.enumerateDevices = md.__real
        md.dispatchEvent(new Event('devicechange'))
      })
    }
  })

  test('Overlay → Screen stores the screen chosen, and None clears it', async () => {
    const outputs = await invoke<Array<{ id: string; name: string }>>(h.page, 'program:outputs')
    expect(outputs.length).toBeGreaterThan(0)
    await openPage(h, 'stream', 'Switcher')
    const screen = selectRow(h.page, 'Screen')

    await screen.selectOption({ label: outputs[0].name })
    await expect.poll(() => stream('overlayOutputId')).toBe(outputs[0].id)
    await screen.selectOption({ label: 'None' })
    await expect.poll(() => stream('overlayOutputId')).toBe(null)
  })

  test('ATEM: the address is stored, Connect reaches the switcher and Disconnect lets go of it', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await openPage(h, 'stream', 'Switcher')

    await enter(textRow(h.page, 'Address'), '192.168.10.240')
    await expect.poll(async () => (await stream<{ address: string }>('atem')).address).toBe('192.168.10.240')

    await button(h.page, 'Connect').click()
    await expect(h.page.getByText('ATEM Mini Extreme · firmware 8.1.1')).toBeVisible()
    await expect.poll(async () => (await streamState()).atem.status).toBe('connected')

    await button(h.page, 'Disconnect').click()
    await expect.poll(async () => (await streamState()).atem.status).toBe('off')
    await expect(h.page.getByText('Not connected')).toBeVisible()
  })

  test('ATEM: an address corrected and Connect clicked straight from the field keeps the corrected one', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem', atem: { address: '192.168.10.24' } })
    await openPage(h, 'stream', 'Switcher')

    // Typed, not entered: the click itself takes the field's focus, which saves it.
    await textRow(h.page, 'Address').fill('192.168.10.240')
    await button(h.page, 'Connect').click()
    await expect.poll(async () => (await streamState()).atem.status).toBe('connected')
    await h.page.waitForTimeout(300)
    expect((await stream<{ address: string }>('atem')).address, 'Connect put the old address back').toBe('192.168.10.240')
    await expect(textRow(h.page, 'Address')).toHaveValue('192.168.10.240')

    await button(h.page, 'Disconnect').click()
    await expect.poll(async () => (await streamState()).atem.status).toBe('off')
  })

  test('ATEM: Multiview and Program take a capture device, and Sent by switches between the ATEM and this computer', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await openPage(h, 'stream', 'Switcher')

    await selectRow(h.page, 'Multiview').selectOption({ label: cam })
    await expect.poll(async () => (await stream<{ multiviewDevice: string }>('atem')).multiviewDevice).toBe(cam)

    await expect(selectRow(h.page, 'Program')).toHaveCount(0)
    await tab('This computer').nth(1).click()
    await expect.poll(() => stream('sender')).toBe('app')
    await selectRow(h.page, 'Program').selectOption({ label: cam })
    await expect.poll(async () => (await stream<{ programDevice: string }>('atem')).programDevice).toBe(cam)

    await tab('The ATEM').click()
    await expect.poll(() => stream('sender')).toBe('atem')
    await expect(selectRow(h.page, 'Program')).toHaveCount(0)
  })

  test('Sent by says so when the connected switcher cannot stream, and the ATEM is not offered', async () => {
    await patchStream({ switcher: 'atem', sender: 'atem' })
    await openPage(h, 'stream', 'Switcher')
    await h.page.evaluate(() => {
      const store = window.__STORE__
      const st = store.getState().stream
      store.setState({ stream: { ...st!, atem: { ...st!.atem, status: 'connected', model: 'ATEM Mini', streaming: null } } })
    })

    await expect(h.page.getByText('This switcher cannot stream')).toBeVisible()
    await expect(tab('The ATEM')).toBeDisabled()
  })
})

/* ------------------------------------------------ Automatic switching tab */

test.describe('Stream → Automatic switching', () => {
  const streamSetting = <T,>(path: string): Promise<T> => setting<T>(h, `stream.${path}`)

  test('Vision → Online can be chosen when a local model server is the only AI provider', async () => {
    const ollama: Server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(req.url?.startsWith('/api/tags') ? { models: [{ name: 'llava', model: 'llava' }] } : {}))
    })
    await new Promise<void>((resolve) => ollama.listen(0, '127.0.0.1', resolve))
    try {
      await openPage(h, 'stream', 'Automatic switching')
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

  test('Mode, In Auto and the two timings are stored, and the timings stay within their range', async () => {
    await openPage(h, 'stream', 'Automatic switching')

    await tab('Assist').click()
    await expect.poll(() => streamSetting('auto.mode')).toBe('assist')
    await expect(h.page.getByText('Puts its choice on Preview for you to take')).toBeVisible()
    await tab('Auto').first().click()
    await expect.poll(() => streamSetting('auto.mode')).toBe('auto')
    await expect(h.page.getByText('Takes its choice to air')).toBeVisible()
    await tab('Off').click()
    await expect.poll(() => streamSetting('auto.mode')).toBe('off')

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
    await patchStream({ cameras: [{ id: 'c1', name: 'Pulpit', device: cam }] })
    await openPage(h, 'stream', 'Automatic switching')

    const lead = selectRow(h.page, 'Lead camera')
    await lead.selectOption({ label: 'Pulpit' })
    await expect.poll(() => streamSetting('auto.lead')).toBe('cam:c1')
    const media = selectRow(h.page, 'Media feed')
    await media.selectOption({ label: 'Slides' })
    await expect.poll(() => streamSetting('auto.media')).toBe('slides')

    await patchStream({ cameras: [] })
    await expect(lead.locator('option:checked')).toHaveText(/\(missing\)$/)
    await lead.selectOption({ label: 'None' })
    await expect.poll(() => streamSetting('auto.lead')).toBe(null)
    await media.selectOption({ label: 'None' })
    await expect.poll(() => streamSetting('auto.media')).toBe(null)
  })

  test('Rules: Add rule offers three kinds, each starting with its own defaults, and Remove takes one away', async () => {
    await openPage(h, 'stream', 'Automatic switching')
    await expect(h.page.getByText('No rules: the lead camera stays on')).toBeVisible()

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
    await openPage(h, 'stream', 'Automatic switching')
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
    await patchStream({
      cameras: [{ id: 'c1', name: 'Pulpit', device: cam }],
      auto: {
        rules: [
          { id: 'a', enabled: true, kind: 'cover', watch: '@lead', to: '@media', afterSeconds: 6, backSeconds: 3 },
          { id: 'b', enabled: true, kind: 'activity', sources: ['@cameras'], level: 'medium', afterSeconds: 2, maxSeconds: 12 },
          { id: 'c', enabled: true, kind: 'event', event: 'scripture', to: '@media', holdSeconds: 10 }
        ]
      }
    })
    await openPage(h, 'stream', 'Automatic switching')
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
