/**
 * Settings that change how something is shown or captured, seen taking effect.
 *
 * Whether a verse's words cross-fade as they change is decided per screen by
 * the scripture theme it sets verses in (the theme editor's Animations › New
 * words); the program-wide switch that did it for every screen is gone.
 * The recorder's four settings — which camera, which microphone for video and
 * for audio, and the video bitrate — are checked where they matter: in what
 * the app asks the browser for when it opens the devices and the recorder.
 */
import { expect, test, type Page } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Output, ProgramState, Settings, Theme } from '../../src/shared/types'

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
const nextVerse = {
  type: 'scripture',
  ref: 'John 3:17',
  translation: 'KJV',
  verses: [{ ref: 'John 3:17', bookIndex: 43, book: 'John', chapter: 3, verse: 17, text: 'For God sent not his Son…', translation: 'KJV' }]
}

test('a verse’s words fade or cut on each screen as that screen’s scripture theme says', async () => {
  /*
   * "Fade when content changes" in the output theme editor used to reach only
   * the editor's preview, while a "Fade scripture transition" switch on the
   * Web display tab decided for every screen at once. Verses are set in
   * themes now, and the theme's New words is the one control: on the screen
   * that wears the theme, the next verse's words cross-fade in over the
   * last, or cut in at once, while the boxes around them stay.
   */
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === 'layout-scripture')!
  const { textMotion: _fades, ...still } = base
  const cut: Theme = {
    ...still,
    id: '83-theme-cut',
    name: '83 Cut',
    system: false,
    textSlots: (base.textSlots ?? []).map(({ motion: _motion, ...slot }) => slot)
  }
  const fade: Theme = { ...base, id: '83-theme-fade', name: '83 Fade', system: false, textMotion: { change: 'fade' } }
  await invoke(h.page, 'library:saveTheme', cut)
  await invoke(h.page, 'library:saveTheme', fade)

  const cutting = await invoke<Output>(h.page, 'program:addOutput', '83 Cutting', null, { windowed: true })
  const fading = await invoke<Output>(h.page, 'program:addOutput', '83 Fading', null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', cutting.id, { scriptureLayoutId: cut.id })
  await invoke(h.page, 'program:updateOutput', fading.id, { scriptureLayoutId: fade.id })
  await invoke(h.page, 'program:setLive', true)

  const windowFor = async (id: string): Promise<Page> => {
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      const win = h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(`output=${id}`))
      if (win) return win
      await h.page.waitForTimeout(150)
    }
    throw new Error(`no window for ${id}`)
  }
  const shows = (win: Page, words: string): Promise<boolean> =>
    win.evaluate((w) => (document.querySelector<HTMLElement>('[data-program-content]')?.innerText ?? '').includes(w), words)
  /** Watches a window for old words going out as new ones come in over them (SlideView's data-words-out). */
  const watch = (win: Page): Promise<void> =>
    win.evaluate(() => {
      const w = window as unknown as { __crossFaded?: boolean; __watching?: MutationObserver }
      w.__watching?.disconnect()
      w.__crossFaded = false
      w.__watching = new MutationObserver(() => {
        if (document.querySelector('[data-words-out]')) w.__crossFaded = true
      })
      w.__watching.observe(document.body, { subtree: true, childList: true })
    })
  const crossFaded = (win: Page): Promise<boolean> =>
    win.evaluate(() => (window as unknown as { __crossFaded?: boolean }).__crossFaded === true)

  const cutWin = await windowFor(cutting.id)
  const fadeWin = await windowFor(fading.id)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:show', verse)
  // The program still says "fade" for what an operator puts up; the screen's theme decides how the words change.
  expect((await program()).transition.kind).toBe('fade')
  await expect.poll(() => shows(cutWin, 'For God so loved'), { timeout: 10_000 }).toBe(true)
  await expect.poll(() => shows(fadeWin, 'For God so loved'), { timeout: 10_000 }).toBe(true)
  // The first verse's own entrance over.
  await h.page.waitForTimeout(1000)

  await watch(cutWin)
  await watch(fadeWin)
  await invoke(h.page, 'program:show', nextVerse)
  await expect.poll(() => shows(cutWin, 'For God sent not'), { timeout: 10_000 }).toBe(true)
  await expect.poll(() => shows(fadeWin, 'For God sent not'), { timeout: 10_000 }).toBe(true)
  await expect.poll(() => crossFaded(fadeWin), { timeout: 5_000 }).toBe(true)
  expect(await crossFaded(cutWin), 'the words cut in where the theme cuts them').toBe(false)

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:removeOutput', cutting.id)
  await invoke(h.page, 'program:removeOutput', fading.id)
  await invoke(h.page, 'library:deleteTheme', cut.id).catch(() => undefined)
  await invoke(h.page, 'library:deleteTheme', fade.id).catch(() => undefined)
  await invoke(h.page, 'program:clear')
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
