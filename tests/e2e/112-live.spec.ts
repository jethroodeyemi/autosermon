/**
 * The Live page, as an operator uses it.
 *
 * This computer as the switcher: the camera plugged in is there the first
 * time the page opens, an empty key adds another, and they are switched from
 * the multiview, the panel and the keyboard. The stream key is typed in and
 * the stream sent for real — the stream window recording itself, ffmpeg
 * sending it — to an RTMP server on this machine, with a recording made
 * beside it, and both are read back. Automatic switching runs with the real
 * person detector, and with an online model that says where the people are.
 * Then an ATEM: the same page and the same keys, with the switcher itself
 * recording and streaming.
 *
 * Stand-ins: a clip for the camera (live-kit.ts), Chromium's pretend
 * microphone, the pretend ATEM Mini Extreme (atem-fake.ts; Blackmagic offers
 * no emulator), the AI model (fake-model.ts), and an RTMP server that is
 * ffmpeg listening. The encoder and the person detector are the real
 * downloads.
 */
import { expect, test } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { goTo, invoke, storeState } from './helpers'
import { openPage, textRow } from './settings-kit'
import { startFakeModel, type ChatRequest, type FakeModel } from './fake-model'
import {
  LEFT,
  action,
  bus,
  camerasOpen,
  colorsAt,
  ffmpeg,
  key,
  launchLive,
  loudest,
  near,
  palette,
  played,
  press,
  probe,
  recordKey,
  recording,
  settings,
  stream,
  streamKey,
  streamWindow,
  tile,
  twoCameras,
  view,
  type LiveHarness
} from './live-kit'

test.describe.configure({ mode: 'serial' })

const PORT = 19_351
const KEY = 'spec-112-key'

let h: LiveHarness
let model: FakeModel
let encoder = ''
let listener: ChildProcess | null = null
let out = ''

const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })
const program = async (): Promise<string | null> => (await view(h)).program
const preview = async (): Promise<string | null> => (await view(h)).preview

test.beforeAll(async () => {
  test.setTimeout(300_000)
  encoder = await ffmpeg()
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
  h = await launchLive({ env: { OPENAI_API_KEY: 'spec-112-not-a-key', AUTOSERMON_FAKE_ATEM: '1', AUTOSERMON_FFMPEG: encoder } })
  await invoke(h.page, 'program:setupScreens')
  await invoke(h.page, 'settings:patch', { stream: { auto: { mode: 'off' } } })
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
  if (h) {
    await invoke(h.page, 'stream:stop').catch(() => undefined)
    await invoke(h.page, 'recorder:stop').catch(() => undefined)
  }
  await h?.close()
  await model?.close()
  if (out) rmSync(dirname(out), { recursive: true, force: true })
})

test('the first time the page opens, the camera and the microphone plugged in are its inputs', async () => {
  expect((await settings(h)).inputs).toMatchObject({ video: [], audio: [] })
  await goTo(h.page, 'live')
  await expect(h.page.locator('[data-switcher-status="app"]')).toHaveText('This computer')
  await expect.poll(async () => (await settings(h)).inputs.video.length, { timeout: 15_000 }).toBe(1)
  const { video, audio } = (await settings(h)).inputs
  expect(video[0]).toMatchObject({ name: 'Camera 1', device: h.cam })
  expect(audio).toHaveLength(1)
  expect(audio[0]).toMatchObject({ name: 'Microphone' })
  expect(audio[0].device).toMatch(/\S/)
  await expect(bus(h.page, 'program', `cam:${video[0].id}`)).toBeVisible()
  await expect(tile(h.page, `cam:${video[0].id}`)).toBeVisible()
  // The camera opened in the stream window too.
  await camerasOpen(h)

  // Taken out again, it stays out: only the first opening adds it.
  await invoke(h.page, 'settings:patch', { inputs: { video: [] } })
  await goTo(h.page, 'service')
  await goTo(h.page, 'live')
  await expect(h.page.getByRole('status').filter({ hasText: 'No cameras' })).toBeVisible()
  await h.page.waitForTimeout(800)
  expect((await settings(h)).inputs.video).toEqual([])
})

test('an empty key adds a camera, and offers Inputs… when none is left', async () => {
  const empty = h.page.getByTitle('Add a camera').first()
  await empty.click()
  const menu = h.page.getByRole('menu')
  await menu.getByRole('menuitem', { name: h.cam }).click()
  await expect.poll(async () => (await settings(h)).inputs.video.map((v) => v.device)).toEqual([h.cam])
  await empty.click()
  await expect(menu.getByRole('menuitem')).toHaveText(['Inputs…'])
  await menu.getByRole('menuitem', { name: 'Inputs…' }).click()
  await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('inputs')
  // Two inputs from here on: a second one on the same device stands in for the choir's camera.
  await invoke(h.page, 'settings:patch', { inputs: twoCameras(h) })
  await goTo(h.page, 'live')
  await expect(tile(h.page, 'cam:choir')).toBeVisible()
})

test('a camera that drops out comes back by itself, and the other camera stays as it is', async () => {
  await camerasOpen(h)
  const win = await streamWindow(h)
  // Each camera's picture in the stream window, by its stream, while it is live.
  const live = (): Promise<Array<string | null>> =>
    win.evaluate(() =>
      Array.from(document.querySelectorAll('video')).map((v) => {
        const media = v.srcObject as MediaStream | null
        return media && media.getVideoTracks()[0]?.readyState === 'live' ? media.id : null
      })
    )
  await expect.poll(async () => (await live()).filter(Boolean).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  const before = await live()

  // The first camera stops, as one does when it is unplugged or its capture card resets.
  await win.evaluate(() => {
    const media = document.querySelector('video')!.srcObject as MediaStream
    media.getVideoTracks()[0].dispatchEvent(new Event('ended'))
  })

  await expect.poll(async () => (await live())[0], { timeout: 15_000, message: 'the camera was not opened again' }).toEqual(expect.any(String))
  const after = await live()
  expect(after[0]).not.toBe(before[0])
  expect(after[1], 'the other camera was opened again too').toBe(before[1])
  await camerasOpen(h)
})

test('opened and left at once, the page closes the cameras and has nothing to report', async () => {
  const open = (): boolean => h.app.windows().some((w) => w.url().includes('stream.html'))
  await goTo(h.page, 'service')
  await expect.poll(open, { timeout: 15_000, message: 'the cameras are still open away from the page' }).toBe(false)
  for (let i = 0; i < 4; i++) {
    await h.page.click('header nav button:has-text("Live")')
    await h.page.waitForTimeout(i * 60)
    await h.page.click('header nav button:has-text("Presentation")')
  }
  await h.page.waitForTimeout(1500)
  expect(open(), 'the cameras are still open away from the page').toBe(false)
  const log = readFileSync(join(h.userData, 'logs', 'main.log'), 'utf8')
  expect(log.split('\n').filter((line) => line.includes('failed to load'))).toEqual([])
  await goTo(h.page, 'live')
  await camerasOpen(h)
})

test('the multiview and the panel switch the cameras: Preview, Cut, Auto, and picture in picture', async () => {
  await bus(h.page, 'program', 'cam:pulpit').click()
  await expect.poll(program).toBe('cam:pulpit')
  await expect(bus(h.page, 'program', 'cam:pulpit')).toHaveAttribute('aria-pressed', 'true')
  // A click on a source puts it on Preview; Cut takes it.
  await tile(h.page, 'cam:choir').click()
  await expect.poll(preview).toBe('cam:choir')
  await expect(bus(h.page, 'preview', 'cam:choir')).toHaveAttribute('aria-pressed', 'true')
  await action(h.page, 'cut').click()
  await expect.poll(program).toBe('cam:choir')
  expect(await preview()).toBe('cam:pulpit')
  // Auto mixes: for its rate both are on air.
  await h.page.getByRole('button', { name: '1 second', exact: true }).click()
  await expect.poll(async () => (await view(h)).transition.rateMs).toBe(1000)
  await action(h.page, 'auto').click()
  await expect.poll(async () => (await view(h)).transition.active).toBe(true)
  await expect.poll(async () => (await view(h)).transition.active, { timeout: 5000 }).toBe(false)
  expect(await program()).toBe('cam:pulpit')
  // A double-click on a source cuts it straight to air.
  await tile(h.page, 'slides').dblclick()
  await expect.poll(program).toBe('slides')

  // Picture in picture: the choir in the corner of the pulpit.
  await bus(h.page, 'program', 'cam:pulpit').click()
  await h.page.locator('[data-destination="key1:dve"]').click()
  await h.page.locator('[data-pick="cam:choir"]').click()
  await expect.poll(async () => (await view(h)).keys[0]).toMatchObject({ type: 'dve', fill: 'cam:choir' })
  await h.page.getByRole('button', { name: 'Picture in picture on', exact: true }).click()
  await expect.poll(async () => (await view(h)).keys[0].onAir).toBe(true)
  await h.page.getByRole('button', { name: 'Bottom left', exact: true }).first().click()
  await expect.poll(async () => (await view(h)).keys[0].dve.x).toBeLessThan(0.5)
  expect((await view(h)).keys[0].dve.y).toBeGreaterThan(0.5)
  await h.page.getByRole('button', { name: 'Picture in picture off', exact: true }).click()
  await expect.poll(async () => (await view(h)).keys[0].onAir).toBe(false)
})

test('the keyboard: a number for Preview, with Ctrl to cut, Space for Cut and Enter for Auto', async () => {
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await h.page.keyboard.press(`${mod}+1`)
  await expect.poll(program).toBe('cam:pulpit')
  await h.page.keyboard.press('2')
  await expect.poll(preview).toBe('cam:choir')
  await h.page.keyboard.press('Space')
  await expect.poll(program).toBe('cam:choir')
  expect(await preview()).toBe('cam:pulpit')
  await h.page.keyboard.press('Enter')
  await expect.poll(program, { timeout: 5000 }).toBe('cam:pulpit')
  // A key pressed with the mouse leaves Space as Cut, rather than pressing that key again.
  await bus(h.page, 'preview', 'bars').click()
  await expect.poll(preview).toBe('bars')
  await h.page.keyboard.press('Space')
  await expect.poll(program).toBe('bars')
  // A number typed in a box is the box's.
  const p = await palette(h.page, 'transition')
  const rate = p.getByLabel('Transition rate', { exact: true })
  await rate.click()
  await h.page.keyboard.press('ControlOrMeta+A')
  await h.page.keyboard.type('2')
  await h.page.keyboard.press('Enter')
  await expect.poll(async () => (await view(h)).transition.rateMs).toBe(2000)
  expect(await program()).toBe('bars')
  expect(await preview()).toBe('cam:pulpit')
  await rate.blur()
  await press(h, { kind: 'rate', ms: 500 })
})

test('the stream key is asked for first, typed in once, kept, and never shown again', async () => {
  await invoke(h.page, 'stream:clearKey')
  await streamKey(h.page, 'On air').click()
  await expect(toast('Add the stream key first')).toBeVisible()
  await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('live')
  expect(await storeState<string>(h.page, 'settingsTab')).toBe('Streaming')
  expect((await stream(h)).status).toBe('idle')

  await h.page.getByRole('tab', { name: 'Custom server', exact: true }).click()
  const server = textRow(h.page, 'Server')
  await server.fill(`rtmp://127.0.0.1:${PORT}/live`)
  await server.blur()
  await expect.poll(async () => (await settings(h)).stream).toMatchObject({ service: 'custom', serverUrl: `rtmp://127.0.0.1:${PORT}/live` })
  const field = h.page.locator('input[aria-label="Stream key"]')
  await field.fill(KEY)
  await h.page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await settings(h)).stream.hasKey).toBe(true)
  // Kept encrypted, and not in the settings anyone can read.
  expect(JSON.stringify(await settings(h))).not.toContain(KEY)
  await expect(field).toHaveCount(0)
  await expect(h.page.getByRole('button', { name: 'Remove', exact: true })).toBeVisible()
  // One size for the stream and the recording.
  await openPage(h, 'live', 'Switcher')
  await h.page.getByRole('tab', { name: '720p', exact: true }).click()
  await expect.poll(async () => (await settings(h)).stream.resolution).toBe('720p')
})

test('On air sends the program over RTMP while Rec records it, and each ends by itself', async () => {
  test.setTimeout(150_000)
  out = join(mkdtempSync(join(tmpdir(), 'autosermon-112-')), 'received.flv')
  listener = spawn(encoder, ['-hide_banner', '-loglevel', 'error', '-y', '-listen', '1', '-i', `rtmp://127.0.0.1:${PORT}/live/${KEY}`, '-c', 'copy', out])
  await new Promise((r) => setTimeout(r, 800))
  await goTo(h.page, 'live')
  await camerasOpen(h)
  await bus(h.page, 'program', 'cam:pulpit').click()
  await streamKey(h.page, 'On air').click()
  await expect.poll(async () => (await stream(h)).status, { timeout: 30_000 }).toBe('live')
  await expect(streamKey(h.page, 'On air')).toHaveAttribute('aria-pressed', 'true')
  await expect(h.page.locator('[data-health]')).toHaveText(/\d\d:\d\d:\d\d · [\d.]+ Mb\/s · \d+ fps/, { timeout: 10_000 })

  // A recording beside it, and a cut while both run.
  await recordKey(h.page, 'Rec').click()
  await expect.poll(async () => (await recording(h)).video.state).toBe('recording')
  const file = (await recording(h)).video.file!
  await h.page.waitForTimeout(3000)
  await bus(h.page, 'program', 'bars').click()
  await h.page.waitForTimeout(3000)
  await recordKey(h.page, 'Stop').click()
  await expect.poll(async () => (await recording(h)).video.state, { timeout: 20_000 }).toBe('idle')
  expect((await stream(h)).status, 'stopping the recording ended the stream').toBe('live')
  await h.page.waitForTimeout(1500)

  await streamKey(h.page, 'Off').click()
  const dialog = h.page.getByRole('dialog', { name: 'End the stream?' })
  await dialog.getByRole('button', { name: 'End stream', exact: true }).click()
  await expect.poll(async () => (await stream(h)).status, { timeout: 15_000 }).toBe('idle')
  await expect(streamKey(h.page, 'Off')).toHaveAttribute('aria-pressed', 'true')
  await new Promise<void>((resolve) => {
    if (!listener || listener.exitCode !== null) return resolve()
    listener.once('exit', () => resolve())
    setTimeout(() => {
      listener?.kill()
      resolve()
    }, 8000)
  })

  // What arrived at the server, and what is on the disk: the same program, each whole.
  expect(existsSync(out) && statSync(out).size > 100_000, 'nothing arrived at the server').toBe(true)
  const received = await probe(out)
  expect(received).toMatch(/Video: h264.*1280x720/)
  expect(received).toMatch(/Audio: aac.*48000 Hz/)
  const length = /Duration: (\d\d):(\d\d):(\d\d)/.exec(received)
  expect(length && Number(length[3]) + Number(length[2]) * 60, 'too short').toBeGreaterThanOrEqual(6)
  expect(await loudest(out), 'the stream has no sound').toBeGreaterThan(-50)
  const [sent] = await colorsAt(out, 2, [[0.25, 0.2]])
  expect(near(sent, LEFT), `the camera is not in the stream: ${JSON.stringify(sent)}`).toBe(true)
  expect(await probe(file)).toMatch(/Video: .*1280x720/)
  expect(await played(h.page, file, 'video')).toBeGreaterThan(4)
  const [recorded] = await colorsAt(file, 1.5, [[0.25, 0.2]])
  expect(near(recorded, LEFT), `the camera is not in the recording: ${JSON.stringify(recorded)}`).toBe(true)
  const [bar] = await colorsAt(file, 4.8, [[0.06, 0.5]])
  expect(near(bar, [191, 191, 191]), `the cut is not in the recording: ${JSON.stringify(bar)}`).toBe(true)
})

test('offline: nobody on the lead camera (the real detector says so), Assist offers the slides, Take puts them up', async () => {
  test.setTimeout(120_000)
  await invoke(h.page, 'settings:patch', {
    stream: { auto: { mode: 'assist', vision: 'offline', lead: 'cam:pulpit', media: 'slides', minShotSeconds: 1, manualHoldSeconds: 0 } }
  })
  await bus(h.page, 'program', 'cam:pulpit').click()
  // The clip has nobody in it. A detector that cannot start says why in the
  // engine's error, so that is the answer.
  await expect
    .poll(async () => {
      const st = await stream(h)
      return st.engine.error ?? st.auto.signals['cam:pulpit']?.people ?? null
    }, { timeout: 60_000 })
    .toBe(0)
    .catch(async (err: Error) => {
      throw new Error(`${err.message}\n--- stream window console ---\n${await streamConsole()}`)
    })
  await expect.poll(async () => (await stream(h)).auto.suggestion, { timeout: 20_000 }).toEqual({ source: 'slides', reason: 'Nobody on Pulpit' })
  const auto = await palette(h.page, 'auto')
  const card = auto.locator('[data-suggestion="slides"]')
  await expect(card).toContainText('Nobody on Pulpit')
  await expect(bus(h.page, 'preview', 'slides')).toHaveAttribute('aria-pressed', 'true')
  await card.getByRole('button', { name: 'Take', exact: true }).click()
  await expect.poll(program).toBe('slides')
  expect((await stream(h)).auto.log[0]).toMatchObject({ source: 'slides', taken: true })
})

test('online: the model says the choir is singing, and Auto cuts to it', async () => {
  test.setTimeout(120_000)
  await invoke(h.page, 'settings:patch', {
    ai: { defaultProvider: 'openai', providers: { openai: { baseUrl: `${model.url}/v1`, defaultModel: 'gpt-4o-mini' } } },
    stream: { auto: { mode: 'auto', vision: 'online' } }
  })
  await expect.poll(async () => (await stream(h)).auto.signals['cam:choir'], { timeout: 30_000 }).toEqual({ people: 12, motion: 0.8 * 0.2 })
  await expect.poll(program, { timeout: 20_000 }).toBe('cam:choir')
  expect((await stream(h)).auto.log[0]).toMatchObject({ source: 'cam:choir', reason: 'Movement on Choir', taken: true })
  const asked = model.requests.find((r) => String(r.messages.find((m) => m.role === 'system')?.content ?? '').startsWith('You watch the cameras'))
  // One request covers every camera: a still of them side by side, each named.
  expect(JSON.stringify(asked?.messages ?? [])).toMatch(/The picture shows 2 sources: .{0,4}Pulpit.{0,8}Choir/)
  expect(JSON.stringify(asked?.messages ?? [])).toContain('data:image/jpeg;base64,')
  await invoke(h.page, 'settings:patch', { stream: { auto: { mode: 'off' } } })
})

test('an ATEM: connected in Settings, then the same page and keys, with the switcher recording and streaming', async () => {
  test.setTimeout(120_000)
  await openPage(h, 'live', 'Switcher')
  await h.page.getByRole('tab', { name: 'ATEM', exact: true }).click()
  await expect.poll(async () => await settings(h)).toMatchObject({ stream: { switcher: 'atem', sender: 'atem' }, recorder: { where: 'atem' } })
  const address = textRow(h.page, 'Address')
  await address.fill('192.168.10.240')
  await address.blur()
  await h.page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect.poll(async () => (await view(h)).status).toBe('connected')

  await goTo(h.page, 'live')
  await expect(h.page.locator('[data-switcher-status="connected"]')).toContainText('ATEM Mini Extreme · 8.1.1')
  // Fifteen sources on its buses, built from what it reports.
  await expect(h.page.locator('[data-bus="program"]')).toHaveCount(15)
  await bus(h.page, 'program', 'atem:3').click()
  await expect.poll(program).toBe('atem:3')
  await bus(h.page, 'preview', 'atem:6').click()
  await expect.poll(preview).toBe('atem:6')
  await action(h.page, 'auto').click()
  await expect.poll(program, { timeout: 5000 }).toBe('atem:6')
  await h.page.locator('[data-effect="dip"]').click()
  await expect.poll(async () => (await view(h)).transition.style).toBe('dip')
  await key(h.page, 'Key 2', 'Key 2 On').click()
  await expect.poll(async () => (await view(h)).keys[1]?.onAir).toBe(true)
  await key(h.page, 'DSK 1', 'DSK 1 On').click()
  await expect.poll(async () => (await view(h)).dsks[0]?.onAir).toBe(true)
  await action(h.page, 'ftb').click()
  await expect.poll(async () => (await view(h)).fade.black, { timeout: 5000 }).toBe(true)
  await action(h.page, 'ftb').click()
  await expect.poll(async () => (await view(h)).fade.black, { timeout: 5000 }).toBe(false)

  // Its own recording, from the same keys, and Shift+R from any page.
  await recordKey(h.page, 'Rec').click()
  await expect.poll(async () => (await view(h)).recording?.state).toBe('recording')
  await expect(h.page.locator('[data-recording="on"]')).toBeVisible()
  await recordKey(h.page, 'Stop').click()
  await expect.poll(async () => (await view(h)).recording?.state).toBe('idle')
  expect((await recording(h)).video.file, 'this computer recorded too').toBeNull()

  // And its own stream: On air sets its service and key and starts it.
  await streamKey(h.page, 'On air').click()
  await expect.poll(async () => (await stream(h)).status, { timeout: 5000 }).toBe('live')
  expect((await view(h)).streaming).toMatchObject({ state: 'streaming', service: 'Custom' })
  await streamKey(h.page, 'Off').click()
  await h.page.getByRole('dialog', { name: 'End the stream?' }).getByRole('button', { name: 'End stream', exact: true }).click()
  await expect.poll(async () => (await stream(h)).status).toBe('idle')
  await expect.poll(async () => (await view(h)).streaming?.state).toBe('idle')

  await openPage(h, 'live', 'Switcher')
  await h.page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await expect.poll(async () => (await view(h)).status).toBe('off')
})
