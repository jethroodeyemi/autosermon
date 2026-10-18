/**
 * The Stream screen, as an operator uses it.
 *
 * This computer as the switcher: cameras added in Settings › Stream, picked
 * on the multiview and the buses, cut and mixed; the stream key typed in and
 * the stream sent for real — the stream window recording itself, ffmpeg
 * sending it — to an RTMP server on this machine, which is read back to see
 * that H.264 and AAC arrived. Automatic switching with the real person
 * detector on Chromium's fake camera, and with an online model that says
 * where the people are. Then an ATEM: connected, its panel pressed button by
 * button, and the stream sent by the switcher itself.
 *
 * Stand-ins: Chromium's fake camera and microphone, the pretend ATEM Mini
 * Extreme (atem-fake.ts; Blackmagic offers no emulator), the AI model
 * (fake-model.ts), and an RTMP server that is ffmpeg listening. The encoder
 * and the person detector are the real downloads.
 */
import { expect, test } from '@playwright/test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, type Harness } from './helpers'
import { startFakeModel, type ChatRequest, type FakeModel } from './fake-model'
import { findEncoder, installEncoder } from '../../src/main/services/stream/encoder'
import type { Settings, StreamState } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const ROOT = join(__dirname, '..', '..')
const PORT = 19_351
const KEY = 'spec-112-key'

let h: Harness
let model: FakeModel
let ffmpeg = ''
let cam = ''
let mic = ''
let listener: ChildProcess | null = null
let out = ''

const stream = (): Promise<StreamState> => invoke<StreamState>(h.page, 'stream:state')
const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const openSettings = (tab: string): Promise<void> =>
  h.page.evaluate(
    (t) => (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, t?: string) => void } } }).__STORE__.getState().setSettingsPage('stream', t),
    tab
  )
const bus = (which: 'program' | 'preview', source: string) => h.page.locator(`[data-bus="${which}"][data-source="${source}"]`)

test.beforeAll(async () => {
  test.setTimeout(300_000)
  // The encoder the app downloads, fetched once into the cache for the RTMP server too.
  const cache = join(ROOT, '.cache', 'e2e-stream')
  ffmpeg = process.env.AUTOSERMON_FFMPEG ?? findEncoder(cache) ?? (await installEncoder(cache, () => undefined))
  model = await startFakeModel({ models: ['gpt-4o-mini'] })
  model.answer = (req: ChatRequest) => {
    const system = String(req.messages.find((m) => m.role === 'system')?.content ?? '')
    if (!system.startsWith('You watch the cameras')) return { content: '{}' }
    return {
      content: JSON.stringify({
        sources: [
          { label: 'Pulpit', people: 1, activity: 0.1 },
          { label: 'Choir', people: 12, activity: 0.8 }
        ]
      })
    }
  }
  h = await launch({ fakeAudio: true, env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'spec-112-not-a-key', AUTOSERMON_FAKE_ATEM: '1', AUTOSERMON_FFMPEG: ffmpeg } })
  ;[cam, mic] = await h.page.evaluate(async () => {
    await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
    const all = await navigator.mediaDevices.enumerateDevices()
    return [
      all.find((d) => d.kind === 'videoinput')!.label,
      all.find((d) => d.kind === 'audioinput' && !/default|communications/i.test(d.deviceId))!.label
    ]
  })
  await invoke(h.page, 'program:setupScreens')
  // What the hidden stream window says, for a failure to show.
  await h.app.evaluate(({ app }) => {
    const log: string[] = ((globalThis as { __streamConsole?: string[] }).__streamConsole = [])
    app.on('web-contents-created', (_e, wc) =>
      wc.on('console-message', (_ev, level, message) => {
        if (wc.getURL().includes('stream.html')) log.push(`${level} ${message}`.slice(0, 400))
      })
    )
  })
})

const streamConsole = (): Promise<string> =>
  h.app.evaluate(() => ((globalThis as { __streamConsole?: string[] }).__streamConsole ?? []).slice(-30).join('\n'))

test.afterAll(async () => {
  listener?.kill()
  if (h) await invoke(h.page, 'stream:stop').catch(() => undefined)
  await h?.close()
  await model?.close()
  if (out) rmSync(out, { force: true })
})

test('cameras are added in Settings › Stream, and the Stream tab shows them', async () => {
  await invoke(h.page, 'settings:patch', { stream: { switcher: 'app', auto: { mode: 'off' } } })
  await openSettings('Switcher')
  const add = h.page.getByRole('button', { name: 'Add camera', exact: true })
  await add.click()
  await expect.poll(async () => (await settings()).stream.cameras.length).toBe(1)
  // One camera plugged in, and it is added: there is no other to add.
  await expect(add).toBeDisabled()
  const name = h.page.locator('[data-camera] input[aria-label="Camera name"]')
  await name.fill('Pulpit')
  await name.blur()
  await expect.poll(async () => (await settings()).stream.cameras[0]?.name).toBe('Pulpit')
  expect((await settings()).stream.cameras[0]?.device).toBe(cam)
  // A second camera on the same device stands in for the choir camera.
  const first = (await settings()).stream.cameras[0]
  await invoke(h.page, 'settings:patch', { stream: { cameras: [first, { id: 'choir', name: 'Choir', device: cam }] } })

  await goTo(h.page, 'stream')
  await expect(h.page.locator('[data-source="cam:choir"]').first()).toBeVisible()
  await expect(h.page.locator(`[data-source="cam:${first.id}"]`).first()).toBeVisible()
  // The camera opened in the stream window too.
  await expect.poll(async () => (await stream()).engine.devices[cam]).toBe('ok')
})

test('a camera that drops out comes back by itself, and the other camera stays as it is', async () => {
  const win = h.app.windows().find((w) => w.url().includes('stream.html'))
  expect(win, 'the stream window is not open').toBeTruthy()
  // Each camera's picture in the stream window, by its stream, while it is live.
  const live = (): Promise<Array<string | null>> =>
    win!.evaluate(() =>
      Array.from(document.querySelectorAll('video')).map((v) => {
        const media = v.srcObject as MediaStream | null
        return media && media.getVideoTracks()[0]?.readyState === 'live' ? media.id : null
      })
    )
  await expect.poll(async () => (await live()).filter(Boolean).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  const before = await live()

  // The first camera stops, as one does when it is unplugged or its capture card resets.
  await win!.evaluate(() => {
    const media = document.querySelector('video')!.srcObject as MediaStream
    media.getVideoTracks()[0].dispatchEvent(new Event('ended'))
  })

  await expect.poll(async () => (await live())[0], { timeout: 15_000, message: 'the camera was not opened again' }).toEqual(expect.any(String))
  const after = await live()
  expect(after[0]).not.toBe(before[0])
  expect(after[1], 'the other camera was opened again too').toBe(before[1])
  await expect.poll(async () => (await stream()).engine.devices[cam]).toBe('ok')
})

test('the multiview and the buses switch the cameras: Preview, Cut, Auto, and the overlay', async () => {
  const pulpit = `cam:${(await settings()).stream.cameras[0].id}`
  await bus('program', pulpit).click()
  await expect.poll(async () => (await stream()).program).toBe(pulpit)
  // A click on a source puts it on Preview; Cut takes it.
  await h.page.locator(`[data-source="cam:choir"]`).first().click()
  await expect.poll(async () => (await stream()).preview).toBe('cam:choir')
  await h.page.locator('[data-action="cut"]').click()
  await expect.poll(async () => (await stream()).program).toBe('cam:choir')
  expect((await stream()).preview).toBe(pulpit)
  // Auto mixes: for half a second both are on air.
  await h.page.locator('[data-action="auto"]').click()
  await expect.poll(async () => (await stream()).mix?.from ?? null).toBe('cam:choir')
  await expect.poll(async () => (await stream()).mix).toBeNull()
  expect((await stream()).program).toBe(pulpit)
  // A double-click on a source cuts it straight to air.
  await h.page.locator(`[data-source="slides"]`).first().dblclick()
  await expect.poll(async () => (await stream()).program).toBe('slides')

  const outputs = await invoke<Array<{ id: string; name: string }>>(h.page, 'program:outputs')
  await invoke(h.page, 'settings:patch', { stream: { overlayOutputId: outputs.find((o) => o.name === 'Livestream')!.id } })
  const overlay = h.page.locator('[aria-pressed]', { hasText: 'ON AIR' }).last()
  await expect(overlay).toHaveAttribute('aria-pressed', 'true')
  await overlay.click()
  await expect.poll(async () => (await stream()).overlay).toBe(false)
  await overlay.click()
  await expect.poll(async () => (await stream()).overlay).toBe(true)
})

test('the stream key is typed in once, kept, and never shown again', async () => {
  await openSettings('Stream')
  await h.page.getByRole('tab', { name: 'Custom server', exact: true }).click()
  const server = h.page.locator('input[placeholder="rtmps://live.example.com/app"]')
  await server.fill(`rtmp://127.0.0.1:${PORT}/live`)
  await server.blur()
  await expect.poll(async () => (await settings()).stream).toMatchObject({ service: 'custom', serverUrl: `rtmp://127.0.0.1:${PORT}/live` })
  await h.page.getByRole('tab', { name: '720p', exact: true }).click()
  await h.page.locator('select[title="Input"]').selectOption(mic)
  const key = h.page.locator('input[aria-label="Stream key"]')
  await key.fill(KEY)
  await h.page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await settings()).stream.hasKey).toBe(true)
  // Kept encrypted, and not in the settings anyone can read.
  expect(JSON.stringify(await settings())).not.toContain(KEY)
  await expect(h.page.locator('input[aria-label="Stream key"]')).toHaveCount(0)
  await expect(h.page.getByRole('button', { name: 'Remove', exact: true })).toBeVisible()
})

test('Go live sends the cameras with the overlay over RTMP, and End stream ends it', async () => {
  test.setTimeout(120_000)
  out = join(mkdtempSync(join(tmpdir(), 'autosermon-112-')), 'received.flv')
  listener = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-listen', '1', '-i', `rtmp://127.0.0.1:${PORT}/live/${KEY}`, '-c', 'copy', out])
  await new Promise((r) => setTimeout(r, 800))
  await goTo(h.page, 'stream')
  await bus('program', `cam:${(await settings()).stream.cameras[0].id}`).click()
  await h.page.getByRole('button', { name: 'Go live', exact: true }).click()
  await expect.poll(async () => (await stream()).status, { timeout: 30_000 }).toBe('live')
  await expect(h.page.locator('[data-health]')).toHaveText(/\d\d:\d\d:\d\d · [\d.]+ Mb\/s · \d+ fps/, { timeout: 10_000 })
  // Switching while live: the stream follows.
  await bus('program', 'cam:choir').click()
  await h.page.waitForTimeout(6000)
  await h.page.getByRole('button', { name: 'End stream', exact: true }).click()
  const dialog = h.page.getByRole('dialog', { name: 'End the stream?' })
  await dialog.getByRole('button', { name: 'End stream', exact: true }).click()
  await expect.poll(async () => (await stream()).status, { timeout: 15_000 }).toBe('idle')
  await new Promise<void>((resolve) => {
    if (!listener || listener.exitCode !== null) return resolve()
    listener.once('exit', () => resolve())
    setTimeout(() => {
      listener?.kill()
      resolve()
    }, 8000)
  })
  expect(existsSync(out) && statSync(out).size > 100_000, 'nothing arrived at the server').toBe(true)
  const probe = spawnSync(ffmpeg, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr
  expect(probe).toMatch(/Video: h264.*1280x720/)
  expect(probe).toMatch(/Audio: aac.*48000 Hz/)
  const seconds = /Duration: (\d\d):(\d\d):(\d\d)/.exec(probe)
  expect(seconds && Number(seconds[3]) + Number(seconds[2]) * 60, 'too short').toBeGreaterThanOrEqual(5)
})

test('offline: nobody on the lead camera (the real detector says so), Assist offers the slides, Take puts them up', async () => {
  test.setTimeout(120_000)
  const pulpit = `cam:${(await settings()).stream.cameras[0].id}`
  await invoke(h.page, 'settings:patch', {
    stream: { auto: { mode: 'assist', vision: 'offline', lead: pulpit, media: 'slides', minShotSeconds: 1, manualHoldSeconds: 0 } }
  })
  await bus('program', pulpit).click()
  // The fake camera is a turning pie: people counted, none found. A detector
  // that cannot start says why in the engine's error, so that is the answer.
  await expect
    .poll(async () => {
      const st = await stream()
      return st.engine.error ?? st.auto.signals[pulpit]?.people ?? null
    }, { timeout: 60_000 })
    .toBe(0)
    .catch(async (err: Error) => {
      throw new Error(`${err.message}\n--- stream window console ---\n${await streamConsole()}`)
    })
  await expect.poll(async () => (await stream()).auto.suggestion, { timeout: 20_000 }).toEqual({ source: 'slides', reason: 'Nobody on Pulpit' })
  const card = h.page.locator('[data-suggestion="slides"]')
  await expect(card).toContainText('Nobody on Pulpit')
  await expect(bus('preview', 'slides')).toHaveAttribute('aria-pressed', 'true')
  await card.getByRole('button', { name: 'Take', exact: true }).click()
  await expect.poll(async () => (await stream()).program).toBe('slides')
  expect((await stream()).auto.log[0]).toMatchObject({ source: 'slides', taken: true })
})

test('online: the model says the choir is singing, and Auto cuts to it', async () => {
  test.setTimeout(120_000)
  await invoke(h.page, 'settings:patch', {
    ai: { defaultProvider: 'openai', defaultModel: 'gpt-4o-mini', providers: { openai: { baseUrl: `${model.url}/v1` } } },
    stream: { auto: { mode: 'auto', vision: 'online' } }
  })
  await expect.poll(async () => (await stream()).auto.signals['cam:choir'], { timeout: 30_000 }).toEqual({ people: 12, motion: 0.8 * 0.2 })
  await expect.poll(async () => (await stream()).program, { timeout: 20_000 }).toBe('cam:choir')
  expect((await stream()).auto.log[0]).toMatchObject({ source: 'cam:choir', reason: 'Movement on Choir', taken: true })
  const asked = model.requests.find((r) => String(r.messages.find((m) => m.role === 'system')?.content ?? '').startsWith('You watch the cameras'))
  // One request covers every camera: a still of them side by side, each named.
  expect(JSON.stringify(asked?.messages ?? [])).toMatch(/The picture shows 2 sources: .{0,4}Pulpit.{0,8}Choir/)
  expect(JSON.stringify(asked?.messages ?? [])).toContain('data:image/jpeg;base64,')
  await invoke(h.page, 'settings:patch', { stream: { auto: { mode: 'off' } } })
})

test('an ATEM: connected from Settings, its panel pressed, and the switcher sending the stream', async () => {
  test.setTimeout(120_000)
  await openSettings('Switcher')
  await h.page.getByRole('tab', { name: 'ATEM', exact: true }).click()
  await expect.poll(async () => (await settings()).stream).toMatchObject({ switcher: 'atem', sender: 'atem' })
  const address = h.page.locator('input[placeholder="192.168.10.240"]')
  await address.fill('192.168.10.240')
  await address.blur()
  await h.page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(h.page.getByText('ATEM Mini Extreme · firmware 8.1.1')).toBeVisible()

  await goTo(h.page, 'stream')
  await expect(h.page.locator('[data-switcher-status="connected"]')).toContainText('ATEM Mini Extreme · 8.1.1')
  // Fifteen sources on its buses, built from what it reports.
  await expect(h.page.locator('[data-bus="program"]')).toHaveCount(15)
  await bus('program', 'atem:3').click()
  await expect.poll(async () => (await stream()).program).toBe('atem:3')
  await bus('preview', 'atem:6').click()
  await h.page.locator('[data-action="auto"]').click()
  await expect.poll(async () => (await stream()).program, { timeout: 5000 }).toBe('atem:6')
  await h.page.getByRole('button', { name: 'DIP', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.me?.style).toBe('dip')
  await h.page.getByRole('button', { name: 'KEY 1', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.me?.next.keys[0]).toBe(true)
  await h.page.getByRole('button', { name: 'ON AIR 2', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.me?.keys[1]?.onAir).toBe(true)
  await h.page.getByRole('group', { name: 'DSK 1' }).getByRole('button', { name: 'AUTO', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.dsks[0]?.onAir, { timeout: 5000 }).toBe(true)
  await h.page.getByRole('button', { name: 'FTB', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.me?.fadeToBlack.black, { timeout: 5000 }).toBe(true)
  await h.page.getByRole('button', { name: 'FTB', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.me?.fadeToBlack.black, { timeout: 5000 }).toBe(false)
  await h.page.getByRole('button', { name: 'Record', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.recording?.state).toBe('recording')
  await h.page.getByRole('button', { name: 'Stop recording', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.recording?.state).toBe('idle')
  await h.page.locator('[data-audio="1"]').getByRole('tab', { name: 'On' }).click()
  await expect.poll(async () => (await stream()).atem.audio?.channels.find((c) => c.input === 1)?.mix).toBe('on')

  // The switcher sends the stream: Go live sets its service and key and starts it.
  await h.page.getByRole('button', { name: 'Go live', exact: true }).click()
  await expect.poll(async () => (await stream()).status, { timeout: 5000 }).toBe('live')
  expect((await stream()).atem.streaming).toMatchObject({ state: 'streaming', service: 'Custom' })
  await h.page.getByRole('button', { name: 'End stream', exact: true }).click()
  await h.page.getByRole('dialog', { name: 'End the stream?' }).getByRole('button', { name: 'End stream', exact: true }).click()
  await expect.poll(async () => (await stream()).status).toBe('idle')

  await h.page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await expect.poll(async () => (await stream()).atem.status).toBe('off')
})
