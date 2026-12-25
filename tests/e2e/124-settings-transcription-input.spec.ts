/**
 * Settings → Transcription: the Microphone and Options cards.
 *
 * The microphone is followed past the setting to the device itself: a fake
 * input stands in for the room, getUserMedia is watched, and each control is
 * shown to change the request capture makes (the device, noise suppression)
 * while the app is listening, and the Test meter to move on a real signal.
 * Keep transcripts is followed to the files on disk that a shorter time
 * deletes.
 */
import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { NO_ACCESS_ON_LINUX, button, dialog, flip, mediaAccess, openPage, selectRow, setting, toast } from './settings-kit'

let h: Harness

test.afterAll(async () => {
  await h?.close()
})

/* ---------------------------------------------------------- the capture rig */

interface Asked {
  audio: true | { deviceId?: { exact: string }; noiseSuppression?: boolean; echoCancellation?: boolean; sampleRate?: { ideal: number } }
}

/** Records every request for a microphone and passes it on to the fake device. */
async function watchCapture(page: Harness['page']): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __GUM__?: unknown[]
      __GUM_FAIL__?: { name: string; message: string } | null
      __STREAMS__?: MediaStream[]
    }
    if (w.__GUM__) return
    w.__GUM__ = []
    w.__GUM_FAIL__ = null
    w.__STREAMS__ = []
    const media = navigator.mediaDevices
    const real = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      w.__GUM__!.push(JSON.parse(JSON.stringify(constraints ?? {})))
      if (w.__GUM_FAIL__) throw new DOMException(w.__GUM_FAIL__.message, w.__GUM_FAIL__.name)
      const stream = await real(constraints)
      w.__STREAMS__!.push(stream)
      return stream
    }
  })
}

const asked = (): Promise<Asked[]> => h.page.evaluate(() => (window as unknown as { __GUM__: Asked[] }).__GUM__.slice())

const forgetAsked = (): Promise<void> =>
  h.page.evaluate(() => {
    ;(window as unknown as { __GUM__: unknown[] }).__GUM__.length = 0
  })

const failCapture = (fail: { name: string; message: string } | null): Promise<void> =>
  h.page.evaluate((f) => {
    ;(window as unknown as { __GUM_FAIL__: unknown }).__GUM_FAIL__ = f
  }, fail)

/** Puts the transcription state in the store, as main's events would: capture follows it. */
const transcribing = (state: 'idle' | 'listening'): Promise<void> =>
  h.page.evaluate((next) => {
    const store = (window as unknown as { __STORE__: { setState: (p: unknown) => void; getState: () => { transcription: object } } }).__STORE__
    store.setState({ transcription: { ...store.getState().transcription, state: next, mode: 'local' } })
  }, state)

/** The microphone request made last. */
const lastAsk = async (): Promise<Asked['audio'] | undefined> => (await asked()).at(-1)?.audio

const tab = (name: string) => h.page.getByRole('tab', { name, exact: true })

/* -------------------------------------------------------------- Microphone */

test.describe('Microphone', () => {
  /** The microphones the picker offers besides the default, as the option values. */
  const devices = (): Promise<string[]> =>
    selectRow(h.page, 'Microphone').locator('option').evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value).filter((v) => v !== 'default'))

  test.beforeAll(async () => {
    h = await launch({ fakeAudio: true })
    await watchCapture(h.page)
    await openPage(h, 'transcription')
    // One Test lets the page see the device names, which are blank until a microphone has been opened.
    await button(h.page, 'Test').click()
    await expect(button(h.page, 'Stop test')).toBeVisible()
    await button(h.page, 'Stop test').click()
  })

  test.beforeEach(async () => {
    await transcribing('idle')
    await invoke(h.page, 'settings:patch', { transcription: { microphoneId: 'default', noiseReduction: false } })
    await failCapture(null)
    await forgetAsked()
    await openPage(h, 'version')
    await openPage(h, 'transcription')
    await expect(selectRow(h.page, 'Microphone')).toBeVisible()
  })

  test('the picker lists the default microphone and the connected ones by name', async () => {
    const select = selectRow(h.page, 'Microphone')
    await expect(select.locator('option').first()).toHaveText('Default system microphone')
    await expect(select).toHaveValue('default')
    const found = await devices()
    expect(found.length, 'the fake input device should be listed').toBeGreaterThan(0)
    // Names are shown once a microphone has been opened, so the description asking for a test has gone.
    await expect(h.page.getByText('Press Test to show device names')).toHaveCount(0)
    for (const label of await select.locator('option').allTextContents()) expect(label.trim()).not.toBe('')
  })

  test('choosing a microphone saves it, and listening then asks for that device', async () => {
    const [pick] = await devices()
    test.skip(!pick, 'no microphone other than the default')
    await selectRow(h.page, 'Microphone').selectOption(pick)
    await expect.poll(() => setting(h, 'transcription.microphoneId')).toBe(pick)

    await transcribing('listening')
    await expect.poll(async () => (await lastAsk()) && (await lastAsk() as { deviceId?: unknown }).deviceId).toEqual({ exact: pick })
    await transcribing('idle')
  })

  test('choosing the default microphone asks for no particular device', async () => {
    const [pick] = await devices()
    test.skip(!pick, 'no microphone other than the default')
    await invoke(h.page, 'settings:patch', { transcription: { microphoneId: pick } })
    await transcribing('listening')
    await expect.poll(async () => (await lastAsk() as { deviceId?: unknown } | undefined)?.deviceId).toEqual({ exact: pick })

    // Changed while listening: capture opens the microphone again with the new choice.
    await selectRow(h.page, 'Microphone').selectOption('default')
    await expect.poll(() => setting(h, 'transcription.microphoneId')).toBe('default')
    await expect.poll(async () => (await asked()).length).toBeGreaterThan(1)
    expect(await lastAsk()).not.toHaveProperty('deviceId')
    await transcribing('idle')
  })

  test('listening captures on the audio thread, not the window', async () => {
    // Counts the capture worklet's chunks; a module the built page could not load falls back to the window thread.
    const warnings: string[] = []
    const onConsole = (m: { type: () => string; text: () => string }): void => {
      if (m.type() === 'warning' && m.text().includes('audio worklet')) warnings.push(m.text())
    }
    h.page.on('console', onConsole)
    await h.page.evaluate(() => {
      const w = window as unknown as { __WORKLET__?: { made: number; chunks: number }; AudioWorkletNode: typeof AudioWorkletNode }
      if (w.__WORKLET__) return
      const seen = (w.__WORKLET__ = { made: 0, chunks: 0 })
      const Real = w.AudioWorkletNode
      w.AudioWorkletNode = class extends Real {
        constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
          super(...args)
          seen.made += 1
          this.port.addEventListener('message', () => (seen.chunks += 1))
        }
      }
    })
    const seen = (): Promise<{ made: number; chunks: number }> =>
      h.page.evaluate(() => ({ ...(window as unknown as { __WORKLET__: { made: number; chunks: number } }).__WORKLET__ }))
    const before = await seen()

    await transcribing('listening')
    await expect.poll(async () => (await seen()).made, { message: 'the capture worklet was made' }).toBeGreaterThan(before.made)
    await expect
      .poll(async () => (await seen()).chunks - before.chunks, { timeout: 10_000, message: 'the worklet sent the fake microphone’s audio' })
      .toBeGreaterThan(5)
    await transcribing('idle')
    h.page.off('console', onConsole)
    expect(warnings, 'the worklet module loaded under the built page').toEqual([])
  })

  test('a saved microphone that is gone shows as Not connected', async () => {
    await invoke(h.page, 'settings:patch', { transcription: { microphoneId: 'a-microphone-that-was-unplugged' } })
    await openPage(h, 'version')
    await openPage(h, 'transcription')
    const select = selectRow(h.page, 'Microphone')
    await expect(select).toHaveValue('a-microphone-that-was-unplugged')
    await expect(select.locator('option:checked')).toHaveText('Not connected')
    // Picking the default takes it away again.
    await select.selectOption('default')
    await expect.poll(() => setting(h, 'transcription.microphoneId')).toBe('default')
  })

  test('Noise reduction is saved, and listening then asks the microphone for it', async () => {
    await flip(h.page, 'Noise reduction')
    expect(await setting(h, 'transcription.noiseReduction')).toBe(true)

    await transcribing('listening')
    await expect.poll(async () => (await lastAsk() as { noiseSuppression?: boolean } | undefined)?.noiseSuppression).toBe(true)
    // Echo cancellation is never on, whatever this switch says, and the rate is the one microphones run at.
    expect(await lastAsk()).toMatchObject({ echoCancellation: false, sampleRate: { ideal: 48000 } })

    await flip(h.page, 'Noise reduction')
    expect(await setting(h, 'transcription.noiseReduction')).toBe(false)
    await expect.poll(async () => (await lastAsk() as { noiseSuppression?: boolean } | undefined)?.noiseSuppression).toBe(false)
    await transcribing('idle')
  })

  test('Microphone access is asked for only while the system has not given it', async () => {
    test.skip(process.platform === 'linux', NO_ACCESS_ON_LINUX)
    await mediaAccess(h, 'granted')
    // Read as the page opens: it is the one the test before left open.
    await openPage(h, 'version')
    await openPage(h, 'transcription')
    await expect(h.page.getByText('Microphone access', { exact: true })).toHaveCount(0)
    await mediaAccess(h, 'denied')
    await openPage(h, 'version')
    await openPage(h, 'transcription')
    await expect(h.page.getByText('Microphone access', { exact: true })).toBeVisible()
    await expect(button(h.page, 'Allow')).toBeVisible()
    await mediaAccess(h, 'granted')
    await h.page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(h.page.getByText('Microphone access', { exact: true })).toHaveCount(0)
  })

  test('Test opens the chosen microphone, the meter moves with what it hears, and Stop test lets it go', async () => {
    const [pick] = await devices()
    test.skip(!pick, 'no microphone other than the default')
    await selectRow(h.page, 'Microphone').selectOption(pick)
    await expect.poll(() => setting(h, 'transcription.microphoneId')).toBe(pick)
    await forgetAsked()

    await button(h.page, 'Test').click()
    await expect(button(h.page, 'Stop test')).toBeVisible()
    expect(await lastAsk()).toEqual({ deviceId: { exact: pick } })

    const fill = h.page.locator('[class*="meterFill"]')
    const width = async (): Promise<number> => parseFloat(await fill.evaluate((el) => (el as HTMLElement).style.width))
    await expect.poll(width, { timeout: 15_000, message: 'the meter should rise on the fake microphone’s tone' }).toBeGreaterThan(0)

    await button(h.page, 'Stop test').click()
    await expect(button(h.page, 'Test')).toBeVisible()
    await expect.poll(width).toBe(0)
    const live = await h.page.evaluate(() =>
      (window as unknown as { __STREAMS__: MediaStream[] }).__STREAMS__.at(-1)!.getTracks().filter((t) => t.readyState === 'live').length
    )
    expect(live, 'the microphone is released').toBe(0)
  })

  test('Test with the default microphone asks for any audio input', async () => {
    await button(h.page, 'Test').click()
    await expect(button(h.page, 'Stop test')).toBeVisible()
    expect(await lastAsk()).toBe(true)
    await button(h.page, 'Stop test').click()
  })

  test('Test that cannot open the microphone says so and stays ready', async () => {
    await failCapture({ name: 'NotFoundError', message: 'Requested device not found' })
    await button(h.page, 'Test').click()
    await expect(toast(h.page, 'Could not open the microphone. Requested device not found')).toBeVisible()
    await expect(button(h.page, 'Test')).toBeVisible()
    await expect(button(h.page, 'Stop test')).toHaveCount(0)
    await failCapture(null)
  })

  test('leaving the page ends a running test', async () => {
    await button(h.page, 'Test').click()
    await expect(button(h.page, 'Stop test')).toBeVisible()
    await openPage(h, 'version')
    await expect
      .poll(() =>
        h.page.evaluate(() =>
          (window as unknown as { __STREAMS__: MediaStream[] }).__STREAMS__.at(-1)!.getTracks().filter((t) => t.readyState === 'live').length
        )
      )
      .toBe(0)
  })
})

/* ---------------------------------------------------------------- options */

test.describe('Requests from the room', () => {
  const mode = (name: 'Ignore' | 'Suggest' | 'Act') => tab(name)

  test.beforeAll(async () => {
    h = await launch()
  })

  test.beforeEach(async () => {
    await invoke(h.page, 'settings:patch', {
      voice: { requests: { mode: 'suggest' } }
    })
    await openPage(h, 'version')
    await openPage(h, 'transcription')
    await expect(mode('Suggest')).toBeVisible()
  })

  test('Mode is saved for Ignore, Suggest and Act', async () => {
    await expect(mode('Suggest')).toHaveAttribute('aria-selected', 'true')
    for (const name of ['Ignore', 'Act', 'Suggest'] as const) {
      await mode(name).click()
      await expect(mode(name)).toHaveAttribute('aria-selected', 'true')
      await expect.poll(() => setting(h, 'voice.requests.mode')).toBe(name === 'Ignore' ? 'off' : name.toLowerCase())
    }
  })

  test('a mode main does not know is replaced by the default', async () => {
    await invoke(h.page, 'settings:patch', { voice: { requests: { mode: 'always' } } })
    expect(await setting(h, 'voice.requests.mode')).toBe('suggest')
  })
})

/* ------------------------------------------------------ transcript history */

test.describe('transcript history on disk', () => {
  /** A saved transcript of the age given, as the history writes one. */
  const save = (dir: string, id: string, daysOld: number): void => {
    const file = join(dir, `${id}.json`)
    writeFileSync(file, JSON.stringify({ id, title: id, startedAt: Date.now() - daysOld * 86_400_000, endedAt: null, lines: [], detections: [], notes: [] }))
    const when = new Date(Date.now() - daysOld * 86_400_000)
    utimesSync(file, when, when)
  }

  /** Keep transcripts: how long they stay, or Never. */
  const keep = () => selectRow(h.page, 'Keep transcripts')
  const losing = () => h.page.getByRole('dialog', { name: /^Delete \d+ saved transcripts?\?$/ })

  /** A profile that already holds transcripts, started with the app. */
  async function start(ages: Record<string, number>, env: Record<string, string> = {}): Promise<string> {
    const userData = mkdtempSync(join(tmpdir(), 'autosermon-history-'))
    const dir = join(userData, 'transcripts')
    mkdirSync(dir, { recursive: true })
    for (const [id, days] of Object.entries(ages)) save(dir, id, days)
    h = await launch({ userData, env })
    await openPage(h, 'transcription')
    await expect(keep()).toBeVisible()
    return dir
  }

  test.afterEach(async () => {
    await h?.close()
  })

  test('Never asks first, and Cancel keeps every transcript', async () => {
    const dir = await start({ sermon: 2, prayer: 5 })
    await keep().selectOption({ label: 'Never' })
    await expect(losing()).toBeVisible()
    await expect(losing().getByText('Delete 2 saved transcripts?')).toBeVisible()

    await button(losing(), 'Cancel').click()
    await expect(losing()).toHaveCount(0)
    expect(await setting(h, 'transcription.keepHistory')).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['prayer.json', 'sermon.json'])
    await expect(keep()).toHaveValue('90')
  })

  test('Never deletes the saved transcripts at once', async () => {
    const dir = await start({ sermon: 2 })
    await keep().selectOption({ label: 'Never' })
    await expect(losing().getByText('Delete 1 saved transcript?')).toBeVisible()
    await button(losing(), 'Delete').click()

    await expect(keep()).toHaveValue('0')
    expect(await setting(h, 'transcription.keepHistory')).toBe(false)
    await expect.poll(() => readdirSync(dir)).toEqual([])

    // Nothing left to lose: a time can be chosen again without a question.
    await keep().selectOption({ label: '30 days' })
    await expect.poll(() => setting(h, 'transcription.historyDays')).toBe(30)
    expect(await setting(h, 'transcription.keepHistory')).toBe(true)
    await expect(dialog(h.page)).toHaveCount(0)
  })

  test('a shorter time asks, and deletes what is older than it at once', async () => {
    const dir = await start({ recent: 3, older: 40, oldest: 200 })
    // The 200 day one went when the app started, under the 90 days it began with.
    expect(readdirSync(dir).sort()).toEqual(['older.json', 'recent.json'])
    await keep().selectOption({ label: '30 days' })
    await expect(losing().getByText('Delete 1 saved transcript?')).toBeVisible()
    await button(losing(), 'Delete').click()
    await expect.poll(() => readdirSync(dir).sort()).toEqual(['recent.json'])
    expect(existsSync(join(dir, 'recent.json'))).toBe(true)
  })

  test('transcripts past the time they are kept are dropped while the app stays open', async () => {
    const dir = await start({ recent: 3 }, { AUTOSERMON_E2E_RETENTION_SWEEP_MS: '300' })
    save(dir, 'stale', 400)
    await expect.poll(() => readdirSync(dir).sort(), { timeout: 15_000 }).toEqual(['recent.json'])
  })
})
