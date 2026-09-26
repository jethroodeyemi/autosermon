/**
 * Settings that change how something is shown or captured, seen taking effect.
 *
 * "Fade scripture transition" was on the Display page and sent to every screen,
 * and nothing on any screen read it; it now decides how a verse comes and goes.
 * The recorder's four settings — which camera, which microphone for video and
 * for audio, and the video bitrate — are checked where they matter: in what
 * the app asks the browser for when it opens the devices and the recorder.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { ProgramState, Settings } from '../../src/shared/types'

let h: Harness
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

test.beforeAll(async () => {
  h = await launch({ fakeAudio: true })
})
test.afterAll(async () => {
  await invoke(h?.page, 'recorder:stop', 'both').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

const verse = {
  type: 'scripture',
  ref: 'John 3:16',
  translation: 'KJV',
  verses: [{ ref: 'John 3:16', bookIndex: 43, book: 'John', chapter: 3, verse: 16, text: 'For God so loved the world…', translation: 'KJV' }]
}

test('scripture fades in and out, or cuts, as Display says', async () => {
  for (const fadeScripture of [true, false]) {
    await invoke(h.page, 'settings:patch', { display: { fadeScripture } })
    await invoke(h.page, 'program:clear')
    await invoke(h.page, 'program:show', verse)
    expect((await program()).transition.kind, `showing with fade ${fadeScripture}`).toBe(fadeScripture ? 'fade' : 'none')
    await invoke(h.page, 'program:clearSlide')
    expect((await program()).transition.kind, `clearing with fade ${fadeScripture}`).toBe(fadeScripture ? 'fade' : 'none')
  }
  // Only scripture: a message still fades with scripture fades off.
  await invoke(h.page, 'program:show', { type: 'message', text: 'not a verse' })
  expect((await program()).transition.kind).toBe('fade')
  await invoke(h.page, 'settings:patch', { display: { fadeScripture: true } })
})

test('the recorder opens the devices and bitrate the settings name', async () => {
  await goTo(h.page, 'recorder')
  // Watch what the app asks the browser for, from here on.
  await h.page.evaluate(() => {
    const w = window as unknown as { __asked: unknown[]; __recorders: unknown[] }
    w.__asked = []
    w.__recorders = []
    const md = navigator.mediaDevices
    const original = md.getUserMedia.bind(md)
    md.getUserMedia = (c?: MediaStreamConstraints) => {
      w.__asked.push(JSON.parse(JSON.stringify(c ?? {})))
      return original(c)
    }
    const Original = window.MediaRecorder
    window.MediaRecorder = class extends Original {
      constructor(stream: MediaStream, options?: MediaRecorderOptions) {
        w.__recorders.push(JSON.parse(JSON.stringify(options ?? {})))
        super(stream, options)
      }
    } as typeof MediaRecorder
  })
  const devices = await h.page.evaluate(async () =>
    (await navigator.mediaDevices.enumerateDevices()).map((d) => ({ kind: d.kind, id: d.deviceId }))
  )
  const camera = devices.find((d) => d.kind === 'videoinput' && d.id && d.id !== 'default')
  const mics = devices.filter((d) => d.kind === 'audioinput' && d.id && d.id !== 'default')
  test.skip(!camera || mics.length === 0, 'no fake capture devices on this machine')

  const recorder = (await invoke<Settings>(h.page, 'settings:get')).recorder

  // With the audio-only track switched off, "both" records the video alone.
  await invoke(h.page, 'settings:patch', { recorder: { ...recorder, audioOnlyEnabled: false } })
  await invoke(h.page, 'recorder:start', 'both', { video: 'video/webm', audio: 'audio/webm' })
  await h.page.waitForTimeout(1500)
  const alone = await invoke<{ video: { state: string }; audio: { state: string } }>(h.page, 'recorder:status')
  await invoke(h.page, 'recorder:stop', 'both')
  expect(alone.video.state).toBe('recording')
  expect(alone.audio.state, 'the audio-only track is off, so "both" must not start it').toBe('idle')
  await h.page.waitForTimeout(500)

  await invoke(h.page, 'settings:patch', {
    recorder: {
      ...recorder,
      audioOnlyEnabled: true,
      cameraId: camera!.id,
      videoAudioId: mics[0].id,
      audioId: mics[mics.length - 1].id,
      videoBitrate: 1_234_000
    }
  })
  await invoke(h.page, 'recorder:start', 'both', { video: 'video/webm', audio: 'audio/webm' })
  await h.page.waitForTimeout(3000)
  await invoke(h.page, 'recorder:stop', 'both')

  const asked = await h.page.evaluate(() => (window as unknown as { __asked: Array<{ video?: unknown; audio?: unknown }> }).__asked)
  const text = JSON.stringify(asked)
  expect(text, 'the camera setting was not asked for').toContain(camera!.id)
  expect(text, 'the microphone for video was not asked for').toContain(mics[0].id)
  expect(text, 'the microphone for audio was not asked for').toContain(mics[mics.length - 1].id)
  const recorders = await h.page.evaluate(() => (window as unknown as { __recorders: Array<{ videoBitsPerSecond?: number }> }).__recorders)
  expect(recorders.some((r) => r.videoBitsPerSecond === 1_234_000), `no recorder took the bitrate: ${JSON.stringify(recorders)}`).toBe(true)
})
