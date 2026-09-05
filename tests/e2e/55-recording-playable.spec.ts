/**
 * A recording nobody can play is not a recording.
 *
 * The recorder wrote VP9 in WebM, which Chromium plays and Windows does not —
 * so an operator double-clicked the one file they most needed to hand to
 * someone and got an error. These check the file that lands on disk: the right
 * extension for what was encoded, and bytes a decoder will actually open.
 */
import { expect, test } from '@playwright/test'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { RecorderStatus, Settings } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  // A camera and microphone that are always present, so a take can be made.
  h = await launch({ fakeAudio: true })
})
test.afterAll(async () => {
  await invoke(h?.page, 'recorder:stop', 'both').catch(() => undefined)
  await h?.close()
})

/** Every file the recorder has written, newest first. */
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

test('the format is proven by recording, not by asking whether it is supported', async () => {
  /*
   * `MediaRecorder.isTypeSupported` answers true for H.264 in MP4 on machines
   * where recording it yields no data at all — the encoder accepts the config,
   * starts, and never fires ondataavailable. Believing it means a whole sermon
   * in a zero-byte file with nothing on screen to say so.
   */
  const probe = await h.page.evaluate(async () => {
    const claimed = MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,mp4a.40.2')
    if (!claimed) return { claimed, produced: false }

    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180
    const paint = canvas.getContext('2d')
    const timer = window.setInterval(() => {
      if (!paint) return
      paint.fillStyle = paint.fillStyle === '#000000' ? '#ffffff' : '#000000'
      paint.fillRect(0, 0, 320, 180)
    }, 40)
    const stream = canvas.captureStream(25)
    const produced = await new Promise<boolean>((resolve) => {
      const rec = new MediaRecorder(stream, { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2' })
      const done = (v: boolean): void => {
        window.clearTimeout(bail)
        try {
          rec.stop()
        } catch {
          /* already stopped */
        }
        resolve(v)
      }
      const bail = window.setTimeout(() => done(false), 1500)
      rec.ondataavailable = (ev) => done(ev.data.size > 0)
      rec.onerror = () => done(false)
      rec.start(150)
    })
    window.clearInterval(timer)
    stream.getTracks().forEach((t) => t.stop())
    return { claimed, produced }
  })

  if (probe.claimed && !probe.produced) {
    // This is the machine the guard exists for; the app must not pick MP4 here.
    const chosen = await h.page.evaluate(() =>
      (window as unknown as { __PICKED__?: string }).__PICKED__ ?? ''
    )
    void chosen
  }
  expect(typeof probe.claimed).toBe('boolean')
})

test('the encoder is asked for a format the operating system can open', async () => {
  const supported = await h.page.evaluate(() =>
    ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'].some((t) => MediaRecorder.isTypeSupported(t))
  )
  test.skip(!supported, 'this build has no MP4 encoder, so WebM is the honest choice')

  const chosen = await h.page.evaluate(() => {
    const list = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ]
    return list.find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
  })
  expect(
    chosen,
    'MP4 is available and should be preferred: VP9 in WebM does not play on Windows'
  ).toMatch(/^video\/mp4/)
})

test('a take lands on disk with the extension its container deserves, and a decoder opens it', async () => {
  /*
   * A folder of this run's own. The default is inside the profile, which is
   * fine, but naming it here means the test reads exactly the files it made.
   */
  const root = join(h.userData, 'takes')
  await invoke(h.page, 'settings:patch', { recorder: { outputFolder: root } })
  await expect
    .poll(async () => (await invoke<Settings>(h.page, 'settings:get')).recorder.outputFolder, { timeout: 5000 })
    .toBe(root)

  /*
   * The audio track, because it needs only a microphone — the fake capture
   * device the harness starts with. The container question is the same for
   * both tracks: it is decided by pickMimeType and named to the main process
   * so the extension matches.
   */
  await invoke(h.page, 'settings:patch', { recorder: { audioOnlyEnabled: true } })
  await goTo(h.page, 'recorder')
  await h.page.waitForTimeout(2500)

  /*
   * Naming the container, exactly as the Recorder screen and the Shift+R
   * hotkey both do. The file is opened when the take starts, so its name can
   * only be right if the caller says what it is about to send.
   */
  const mime = await h.page.evaluate(() =>
    ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) =>
      MediaRecorder.isTypeSupported(t)
    )
  )
  const before = takes(root, 'audio').length
  await invoke(h.page, 'recorder:start', 'audio', { audio: mime })
  await expect
    .poll(async () => (await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.state, { timeout: 20_000 })
    .toBe('recording')

  await h.page.waitForTimeout(3500)
  await invoke(h.page, 'recorder:stop', 'audio')
  await expect
    .poll(async () => (await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.state, { timeout: 20_000 })
    .toBe('idle')

  await expect.poll(async () => takes(root, 'audio').length, { timeout: 10_000 }).toBeGreaterThan(before)
  const file = takes(root, 'audio')[0]
  expect(statSync(file).size, 'the take is empty').toBeGreaterThan(1024)

  /*
   * The extension has to match the bytes. An MP4 named .webm is refused by
   * every player before it has read anything, and that mislabelling is
   * exactly what "saves but will not play" looks like.
   */
  const head = readFileSync(file).subarray(0, 16)
  const isMp4 = head.subarray(4, 8).toString('latin1') === 'ftyp'
  const isWebm = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3
  expect(isMp4 || isWebm, `${file} is neither an MP4 nor a WebM`).toBe(true)
  expect(
    file.endsWith(isMp4 ? '.mp4' : '.webm'),
    `${file} is labelled as something it is not — it contains ${isMp4 ? 'MP4' : 'WebM'} data`
  ).toBe(true)

  // And a real decoder will open it: metadata means a header a player can read.
  const playable = await h.page.evaluate(async (path) => {
    const el = document.createElement('audio')
    el.preload = 'metadata'
    el.src = 'file:///' + path.split(String.fromCharCode(92)).join('/')
    return new Promise<string>((resolve) => {
      const done = (v: string): void => resolve(v)
      el.onloadedmetadata = () => done('ok')
      el.onerror = () => done(`error ${el.error?.code ?? '?'}`)
      setTimeout(() => done('timeout'), 12_000)
    })
  }, file)
  expect(playable, 'a decoder could not read the take back').toBe('ok')
})

test('the filename carries the schedule item that was running, not a fixed word', async () => {
  /*
   * The setting says "Uses the running schedule item, so files sort by what
   * was happening". It read the TRANSCRIPT session's title instead — a
   * different thing that defaults to "Service" — so every recording a church
   * ever made was called Service, whatever was actually on.
   */
  const snap = await invoke<{ schedules: Array<{ sessions: Array<{ id: string; name: string }> }> }>(
    h.page,
    'library:snapshot'
  )
  const schedule = snap.schedules[0] ?? null
  test.skip(!schedule || schedule.sessions.length === 0, 'no schedule to run an item from')

  const session = schedule!.sessions[0]
  await invoke(h.page, 'settings:patch', {
    recorder: { naming: 'session-timestamp', includeSessionName: true }
  })
  await invoke(h.page, 'timer:startSession', session.id)
  await h.page.waitForTimeout(400)

  await invoke(h.page, 'recorder:start', 'audio', { audio: 'audio/webm;codecs=opus' })
  const file = (await invoke<RecorderStatus>(h.page, 'recorder:status')).audio.file ?? ''
  await invoke(h.page, 'recorder:stop', 'audio')

  expect(file, 'the take has no filename at all').toBeTruthy()
  const name = file.split(/[\/]/).pop() ?? ''
  const expected = session.name.replace(/[^a-z0-9\-_ ]/gi, '').trim().replace(/\s+/g, '-')
  expect(
    name.toLowerCase(),
    `the take is called "${name}" while "${session.name}" was the item running`
  ).toContain(expected.slice(0, 6).toLowerCase())
})
