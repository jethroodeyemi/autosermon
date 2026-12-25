/**
 * Recording from the Live page, and the files it leaves.
 *
 * A recording nobody can play is not a recording. The recorder once wrote VP9
 * in WebM, which Chromium plays and Windows does not, so an operator
 * double-clicked the one file they most needed to hand to someone and got an
 * error. These press Rec and Stop, then read what lands on disk: the picture
 * is the program, cuts and all; the sound is in it; the extension is what the
 * bytes are; and a player opens it and reads it to its end.
 *
 * The camera is a clip (live-kit.ts), and the microphone Chromium's pretend
 * one, which beeps.
 */
import { expect, test } from '@playwright/test'
import { existsSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { goTo, invoke } from './helpers'
import {
  LEFT,
  RIGHT,
  action,
  bus,
  camerasOpen,
  colorsAt,
  container,
  frameTimes,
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
  streamWindow,
  takes,
  twoCameras,
  view,
  type LiveHarness,
  type Rgb
} from './live-kit'
import { PIP_POSITIONS } from '../../src/shared/switcher'
import type { Schedule } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: LiveHarness
let root = ''

const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })
const badge = () => h.page.locator('[data-recording]')
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const state = async (): Promise<string> => (await recording(h)).video.state
/** The first of the colour bars, as the program draws it. */
const BAR: Rgb = [191, 191, 191]

/** A take of a length, made on the page. */
async function take(ms: number): Promise<string> {
  await recordKey(h.page, 'Rec').click()
  await expect.poll(state).toBe('recording')
  const file = (await recording(h)).video.file!
  await wait(ms)
  await recordKey(h.page, 'Stop').click()
  await expect.poll(state, { timeout: 20_000 }).toBe('idle')
  return file
}

test.beforeAll(async () => {
  h = await launchLive()
  root = join(h.userData, 'takes')
  await invoke(h.page, 'program:setupScreens')
  await invoke(h.page, 'settings:patch', {
    inputs: twoCameras(h),
    recorder: { outputFolder: root, audioOnlyEnabled: true },
    stream: { switcher: 'app', auto: { mode: 'off' } }
  })
  await goTo(h.page, 'live')
  await camerasOpen(h)
  await press(h, { kind: 'program', source: 'cam:pulpit' })
})
test.afterAll(async () => {
  if (h) await invoke(h.page, 'recorder:stop').catch(() => undefined)
  await h?.close()
})

test('Rec and Stop: the program with its sound, a cut in the middle, and the audio beside it', async () => {
  test.setTimeout(120_000)
  await expect(badge()).toHaveAttribute('data-recording', 'off')
  await expect(recordKey(h.page, 'Stop')).toHaveAttribute('aria-pressed', 'true')
  await recordKey(h.page, 'Rec').click()
  await expect.poll(state).toBe('recording')
  await expect(badge()).toHaveAttribute('data-recording', 'on')
  await expect(badge()).toContainText(/00:00:0\d/)
  await expect(recordKey(h.page, 'Rec')).toHaveAttribute('aria-pressed', 'true')
  const now = await recording(h)
  expect(now.audio.state, 'the separate audio file is made with it').toBe('recording')
  expect(dirname(now.video.file!)).toBe(join(root, 'video'))
  expect(dirname(now.audio.file!)).toBe(join(root, 'audio'))
  expect(now.diskFree).toBeGreaterThan(0)

  await wait(3000)
  await bus(h.page, 'program', 'bars').click()
  await expect.poll(async () => (await view(h)).program).toBe('bars')
  await wait(2500)
  await recordKey(h.page, 'Stop').click()
  await expect.poll(state, { timeout: 20_000 }).toBe('idle')
  await expect(badge()).toHaveAttribute('data-recording', 'off')
  await expect(toast(`Saved video recording: ${takes(root, 'video')[0]}`)).toBeVisible()
  await expect(toast(`Saved audio recording: ${takes(root, 'audio')[0]}`)).toBeVisible()

  expect(takes(root, 'video')).toHaveLength(1)
  expect(takes(root, 'audio')).toHaveLength(1)
  const [video, audio] = [takes(root, 'video')[0], takes(root, 'audio')[0]]
  for (const [file, tag] of [[video, 'video'], [audio, 'audio']] as const) {
    const made = container(file)
    expect(made.headers, `${file} holds more than one recording`).toBe(1)
    expect(file.endsWith(`.${made.kind}`), `${basename(file)} holds ${made.kind}`).toBe(true)
    const seconds = await played(h.page, file, tag)
    expect(seconds, `${basename(file)} does not play to its end`).toEqual(expect.any(Number))
    expect(seconds).toBeGreaterThan(4)
  }

  // Full size, and with sound in both files.
  const said = await probe(video)
  expect(said).toMatch(/Video: .*1920x1080/)
  if (container(video).kind === 'mp4') {
    expect(said).toMatch(/Video: h264/)
    expect(said).toMatch(/Audio: aac/)
  }
  expect(await loudest(video), 'the video has no sound').toBeGreaterThan(-50)
  expect(await loudest(audio), 'the audio file has no sound').toBeGreaterThan(-50)

  // Frames all the way through, rather than a still.
  const times = await frameTimes(video)
  const length = times.at(-1)! - times[0]
  expect(times.length / length, 'frames a second').toBeGreaterThan(15)

  // The camera first, and the bars after the cut.
  const spots = [[0.25, 0.2], [0.75, 0.2]] as const
  const [left, right] = await colorsAt(video, 2, spots)
  expect(near(left, LEFT) && near(right, RIGHT), `the camera is not in it: ${JSON.stringify([left, right])}`).toBe(true)
  const [bar] = await colorsAt(video, length - 0.7, [[0.06, 0.5]])
  expect(near(bar, BAR), `the cut to the bars is not in it: ${JSON.stringify(bar)}`).toBe(true)
  await press(h, { kind: 'program', source: 'cam:pulpit' })
})

test('Pause holds the clock and the file; Resume goes on in it, and a second start does not begin another', async () => {
  test.setTimeout(120_000)
  await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: false } })
  const before = takes(root, 'video').length
  const p = await palette(h.page, 'recording')
  await expect(p.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0)
  await p.getByRole('button', { name: 'Record', exact: true }).click()
  await expect.poll(state).toBe('recording')
  const file = (await recording(h)).video.file!
  expect((await recording(h)).audio.state, 'with the audio file off, only the video').toBe('idle')
  await wait(2200)

  await p.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(state).toBe('paused')
  await expect(badge()).toHaveAttribute('data-recording', 'paused')
  const paused = (await recording(h)).video.elapsed
  expect(paused).toBeGreaterThanOrEqual(2)
  await wait(2500)
  expect((await recording(h)).video.elapsed, 'the clock ran on').toBe(paused)

  await p.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect.poll(state).toBe('recording')
  // Pressed again, by a hand or by the assistant, it is the same recording.
  await recordKey(h.page, 'Rec').click()
  await invoke(h.page, 'recorder:start')
  expect((await recording(h)).video.file).toBe(file)
  await wait(2200)
  await p.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect.poll(state, { timeout: 20_000 }).toBe('idle')

  expect(takes(root, 'video')).toHaveLength(before + 1)
  expect(container(file).headers).toBe(1)
  const seconds = (await played(h.page, file, 'video')) as number
  expect(seconds).toBeGreaterThan(3.5)
  expect(seconds, 'the pause is in the file').toBeLessThan(7)
})

test('Shift+R starts and stops it from any page', async () => {
  test.setTimeout(60_000)
  await goTo(h.page, 'service')
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await h.page.keyboard.press('Shift+R')
  await expect.poll(state).toBe('recording')
  const file = (await recording(h)).video.file!
  await wait(2500)
  await h.page.keyboard.press('Shift+R')
  await expect.poll(state, { timeout: 20_000 }).toBe('idle')
  expect(await played(h.page, file, 'video')).toBeGreaterThan(1.5)
  const [left] = await colorsAt(file, 1.5, [[0.25, 0.2]])
  expect(near(left, LEFT), `the program is not in it: ${JSON.stringify(left)}`).toBe(true)
  await goTo(h.page, 'live')
})

test('a key and a fade to black are in the recording as they are on Program', async () => {
  test.setTimeout(90_000)
  await camerasOpen(h)
  await press(h, { kind: 'program', source: 'color:2' })
  await press(h, { kind: 'key', key: 0, set: { type: 'dve', fill: 'cam:pulpit' } })
  await press(h, { kind: 'pip', position: 'topRight' })
  await recordKey(h.page, 'Rec').click()
  await expect.poll(state).toBe('recording')
  const file = (await recording(h)).video.file!
  await wait(1500)
  await key(h.page, 'Picture in picture', 'Picture in picture on').click()
  await expect.poll(async () => (await view(h)).keys[0].onAir).toBe(true)
  await wait(2500)
  await action(h.page, 'ftb').click()
  await expect.poll(async () => (await view(h)).fade.black, { timeout: 5000 }).toBe(true)
  await wait(1200)
  await recordKey(h.page, 'Stop').click()
  await expect.poll(state, { timeout: 20_000 }).toBe('idle')
  await action(h.page, 'ftb').click()
  await key(h.page, 'Picture in picture', 'Picture in picture off').click()
  await press(h, { kind: 'program', source: 'cam:pulpit' })

  const length = (await frameTimes(file)).at(-1)!
  const white: Rgb = [255, 255, 255]
  // The camera's left half, above the block moving along its middle.
  const { place } = PIP_POSITIONS.find((p) => p.id === 'topRight')!
  const corner = [place.x - place.size * 0.3, place.y - place.size * 0.3] as const
  const [before] = await colorsAt(file, 1, [corner])
  expect(near(before, white), `the key was on air before it was put there: ${JSON.stringify(before)}`).toBe(true)
  // Half way between the key going on and the fade.
  const [inside, outside] = await colorsAt(file, 3, [corner, [0.2, 0.7]])
  expect(near(inside, LEFT), `the picture in picture is not in it: ${JSON.stringify(inside)}`).toBe(true)
  expect(near(outside, white), `the background is not in it: ${JSON.stringify(outside)}`).toBe(true)
  const [end] = await colorsAt(file, length - 0.4, [[0.2, 0.7]])
  expect(near(end, [0, 0, 0]), `it did not fade to black: ${JSON.stringify(end)}`).toBe(true)
})

test('a recording is named after the session running, or the transcript when none is, then the time', async () => {
  test.setTimeout(60_000)
  const at = Date.now()
  const running: Schedule = {
    id: 's55-naming',
    name: 's55 Naming',
    sessions: [{ id: 's55-naming-a', name: 's55: Evening Word', start: '18:00', duration: 600, triggered: false }],
    createdAt: at,
    updatedAt: at
  } as Schedule
  await invoke(h.page, 'timer:setSchedule', running)
  await invoke(h.page, 'timer:startSession', 's55-naming-a')
  expect(basename(await take(1200))).toMatch(/^s55-Evening-Word-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.(mp4|webm)$/)
  await invoke(h.page, 'timer:setSchedule', { ...running, sessions: [] })
  await invoke(h.page, 'transcribe:newSession')
  expect(basename(await take(1200))).toMatch(/^Service-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.(mp4|webm)$/)
})

test('the video bitrate chosen is what the encoder is asked for', async () => {
  test.setTimeout(60_000)
  const win = await streamWindow(h)
  await win.evaluate(() => {
    const w = window as unknown as { __asked: Array<{ bits: number | undefined; kinds: string }>; __real?: typeof MediaRecorder }
    w.__asked = []
    if (w.__real) return
    const Real = (w.__real = window.MediaRecorder)
    window.MediaRecorder = class extends Real {
      constructor(s: MediaStream, o?: MediaRecorderOptions) {
        super(s, o)
        w.__asked.push({ bits: o?.videoBitsPerSecond, kinds: s.getTracks().map((t) => t.kind).sort().join('+') })
      }
    } as typeof MediaRecorder
  })
  await invoke(h.page, 'settings:patch', { recorder: { videoBitrate: 4_000_000 } })
  await take(1200)
  const asked = await win.evaluate(() => (window as unknown as { __asked: Array<{ bits: number | undefined; kinds: string }> }).__asked)
  expect(asked).toEqual([{ bits: 4_000_000, kinds: 'audio+video' }])
})

test('when the stream window crashes, what was recorded is kept and the recording goes on in a new file', async () => {
  test.setTimeout(120_000)
  const before = takes(root, 'video').length
  await recordKey(h.page, 'Rec').click()
  await expect.poll(state).toBe('recording')
  const first = (await recording(h)).video.file!
  await wait(3500)
  await h.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().includes('stream.html'))!.forcefullyCrashRenderer())
  await expect(toast('The recording was interrupted. It continues in a new file.')).toBeVisible({ timeout: 30_000 })
  await expect.poll(state).toBe('recording')
  const second = (await recording(h)).video.file!
  expect(second).not.toBe(first)
  await wait(3500)
  await recordKey(h.page, 'Stop').click()
  await expect.poll(state, { timeout: 20_000 }).toBe('idle')
  expect(takes(root, 'video')).toHaveLength(before + 2)
  for (const file of [first, second]) {
    expect(statSync(file).size).toBeGreaterThan(10_000)
    expect(await played(h.page, file, 'video'), basename(file)).toBeGreaterThan(1.5)
  }
  const [left] = await colorsAt(second, 2, [[0.25, 0.2]])
  expect(near(left, LEFT), `the camera did not come back: ${JSON.stringify(left)}`).toBe(true)
})

/*
 * 25 Dec 2026. A page that hangs tells nobody, and a crash can be told of
 * minutes late: Linux may write the whole of it to disk first. The app went on
 * saying it recorded, and Stop waited for that window for good.
 */
test('when the stream window hangs, the recording goes on in a new one, and Stop does not wait for one that does', async () => {
  test.setTimeout(150_000)
  const before = takes(root, 'video').length
  const hang = (): Promise<void> => h.app.evaluate(({ webContents }) => void webContents.getAllWebContents().find((w) => w.getURL().includes('stream.html'))!.executeJavaScript('for (;;);'))
  await recordKey(h.page, 'Rec').click()
  await expect.poll(state).toBe('recording')
  const first = (await recording(h)).video.file!
  await wait(3500)
  await hang()
  await expect(toast('The recording was interrupted. It continues in a new file.')).toBeVisible({ timeout: 40_000 })
  await expect.poll(state).toBe('recording')
  const second = (await recording(h)).video.file!
  expect(second).not.toBe(first)
  await wait(3500)
  // Stop is pressed before anything has noticed.
  await hang()
  await recordKey(h.page, 'Stop').click()
  await expect.poll(state, { timeout: 40_000 }).toBe('idle')
  expect(takes(root, 'video')).toHaveLength(before + 2)
  for (const file of [first, second]) expect(await played(h.page, file, 'video'), basename(file)).toBeGreaterThan(1.5)
})

test('with no camera at all it still records', async () => {
  test.setTimeout(60_000)
  await invoke(h.page, 'settings:patch', { inputs: { audio: [], video: [] } })
  await expect.poll(async () => (await view(h)).sources.some((s) => s.kind === 'input')).toBe(false)
  await expect(h.page.getByRole('status').filter({ hasText: 'No cameras' })).toBeVisible()
  await press(h, { kind: 'program', source: 'bars' })
  const file = await take(2500)
  expect(existsSync(file)).toBe(true)
  expect(await played(h.page, file, 'video')).toBeGreaterThan(1.5)
  const [bar] = await colorsAt(file, 1.5, [[0.06, 0.5]])
  expect(near(bar, BAR), `the program is not in it: ${JSON.stringify(bar)}`).toBe(true)
  expect((await settings(h)).stream.switcher).toBe('app')
})

/*
 * 24 Dec 2026. The check of what this computer can record listened to an MP4
 * for its first piece, and an MP4 has none until seconds of it are ready. So
 * it gave up on MP4, three seconds later, and saved a WebM.
 */
test('Shift+R on another page: under way soon, and an MP4 where the computer makes H.264', async () => {
  test.setTimeout(60_000)
  const h264 = await h.page.evaluate(() => MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,mp4a.40.2'))
  await goTo(h.page, 'service')
  const open = (): Promise<boolean> => h.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().includes('stream.html')))
  await expect.poll(open, { message: 'the stream window closes with the page' }).toBe(false)
  await h.page.keyboard.press('Shift+R')
  await expect.poll(state, { timeout: 2500, intervals: [50] }).toBe('recording')
  const file = (await recording(h)).video.file!
  await wait(1500)
  await h.page.keyboard.press('Shift+R')
  await expect.poll(state, { timeout: 20_000 }).toBe('idle')
  expect(container(file).kind).toBe(h264 ? 'mp4' : 'webm')
  expect(await played(h.page, file, 'video')).toBeGreaterThan(0.8)
})
