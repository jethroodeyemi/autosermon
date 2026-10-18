/**
 * Settings → Transcription → Microphone and Advanced.
 *
 * The Microphone tab is followed past the setting to the microphone itself: a
 * fake input device stands in for the room, getUserMedia is watched, and each
 * control is shown to change the request capture makes (the device, noise
 * suppression, the sample rate) while the app is listening, and the Test meter
 * to move on a real signal. The Advanced tab is followed to the setting main
 * keeps, to which controls lock when the requests mode is Ignore, and, for
 * transcript history, to the files on disk that turning it off or shortening
 * the retention period deletes.
 */
import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, existsSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { button, dialog, enter, flip, numberRow, openPage, selectRow, setting, switchRow, toast } from './settings-kit'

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
    await openPage(h, 'transcription', 'Microphone')
    // One Test lets the page see the device names, which are blank until a microphone has been opened.
    await button(h.page, 'Test').click()
    await expect(button(h.page, 'Stop test')).toBeVisible()
    await button(h.page, 'Stop test').click()
  })

  test.beforeEach(async () => {
    await transcribing('idle')
    await invoke(h.page, 'settings:patch', { transcription: { microphoneId: 'default', noiseReduction: false, sampleRate: 48000 } })
    await failCapture(null)
    await forgetAsked()
    await openPage(h, 'transcription', 'Transcription')
    await openPage(h, 'transcription', 'Microphone')
    await expect(selectRow(h.page, 'Microphone')).toBeVisible()
  })

  test('the picker lists the default microphone and the connected ones by name', async () => {
    const select = selectRow(h.page, 'Microphone')
    await expect(select.locator('option').first()).toHaveText('Default system microphone')
    await expect(select).toHaveValue('default')
    const found = await devices()
    expect(found.length, 'the fake input device should be listed').toBeGreaterThan(0)
    // Names are shown once a microphone has been opened, so the description asking for a test has gone.
    await expect(h.page.getByText('Run the test once to show device names')).toHaveCount(0)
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
    await openPage(h, 'transcription', 'Transcription')
    await openPage(h, 'transcription', 'Microphone')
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
    // Echo cancellation is never on, whatever this switch says.
    expect(await lastAsk()).toMatchObject({ echoCancellation: false })

    await flip(h.page, 'Noise reduction')
    expect(await setting(h, 'transcription.noiseReduction')).toBe(false)
    await expect.poll(async () => (await lastAsk() as { noiseSuppression?: boolean } | undefined)?.noiseSuppression).toBe(false)
    await transcribing('idle')
  })

  for (const [name, rate] of [['16 kHz', 16000], ['44.1 kHz', 44100], ['48 kHz', 48000]] as const) {
    test(`Sample rate ${name} is saved, and listening then asks for it`, async () => {
      // 48 kHz is the starting point, so the others are chosen from there and 48 kHz from 16 kHz.
      if (rate === 48000) await invoke(h.page, 'settings:patch', { transcription: { sampleRate: 16000 } })
      await expect(tab(rate === 48000 ? '16 kHz' : '48 kHz')).toHaveAttribute('aria-selected', 'true')
      await tab(name).click()
      await expect(tab(name)).toHaveAttribute('aria-selected', 'true')
      await expect.poll(() => setting(h, 'transcription.sampleRate')).toBe(rate)

      await transcribing('listening')
      await expect.poll(async () => (await lastAsk() as { sampleRate?: unknown } | undefined)?.sampleRate).toEqual({ ideal: rate })
      await transcribing('idle')
    })
  }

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
    await openPage(h, 'transcription', 'Advanced')
    await expect
      .poll(() =>
        h.page.evaluate(() =>
          (window as unknown as { __STREAMS__: MediaStream[] }).__STREAMS__.at(-1)!.getTracks().filter((t) => t.readyState === 'live').length
        )
      )
      .toBe(0)
  })
})

/* ---------------------------------------------------------------- Advanced */

test.describe('Requests from the room', () => {
  const mode = (name: 'Ignore' | 'Suggest' | 'Act') => tab(name)

  /** [label, voice.requests key] of every switch under Mode. */
  const switches = [
    ['Scripture', 'scripture'],
    ['Slides', 'deck'],
    ['Translations', 'translation'],
    ['Keep a verse up when asked', 'holdTimer'],
    ['Clear the screen when asked', 'takeDown'],
    ['Follow spoken verse numbers', 'followReader']
  ] as const

  test.beforeAll(async () => {
    h = await launch()
  })

  test.beforeEach(async () => {
    await invoke(h.page, 'settings:patch', {
      voice: { requests: { mode: 'suggest', scripture: true, deck: true, translation: true, holdTimer: true, holdRenewals: 3, takeDown: true, followReader: true } }
    })
    await openPage(h, 'transcription', 'Transcription')
    await openPage(h, 'transcription', 'Advanced')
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

  for (const [label, key] of switches) {
    test(`${label} is saved`, async () => {
      expect(await setting(h, `voice.requests.${key}`)).toBe(true)
      await flip(h.page, label)
      expect(await setting(h, `voice.requests.${key}`)).toBe(false)
      await flip(h.page, label)
      expect(await setting(h, `voice.requests.${key}`)).toBe(true)
    })
  }

  test('with Ignore every switch is locked and nothing is changed by pressing it', async () => {
    await mode('Ignore').click()
    await expect.poll(() => setting(h, 'voice.requests.mode')).toBe('off')
    for (const [label] of switches) await expect(switchRow(h.page, label), `${label} is locked while requests are off`).toBeDisabled()
    await expect(numberRow(h.page, 'Holds per verse', 1, 10)).toBeDisabled()
    // A locked row does not take the press even when it is forced through.
    await h.page.getByText('Scripture', { exact: true }).click({ force: true })
    expect(await setting(h, 'voice.requests.scripture')).toBe(true)

    await mode('Suggest').click()
    for (const [label] of switches) await expect(switchRow(h.page, label)).toBeEnabled()
    await expect(numberRow(h.page, 'Holds per verse', 1, 10)).toBeEnabled()
  })

  test('Follow spoken verse numbers needs Scripture', async () => {
    await flip(h.page, 'Scripture')
    await expect(switchRow(h.page, 'Follow spoken verse numbers')).toBeDisabled()
    await flip(h.page, 'Scripture')
    await expect(switchRow(h.page, 'Follow spoken verse numbers')).toBeEnabled()
  })

  test('Holds per verse needs Keep a verse up when asked, and keeps within 1 to 10', async () => {
    const holds = numberRow(h.page, 'Holds per verse', 1, 10)
    await expect(holds).toHaveValue('3')
    await enter(holds, '7')
    await expect.poll(() => setting(h, 'voice.requests.holdRenewals')).toBe(7)
    await enter(holds, '999')
    await expect.poll(() => setting(h, 'voice.requests.holdRenewals')).toBe(10)
    await expect(holds).toHaveValue('10')
    await enter(holds, '0')
    await expect.poll(() => setting(h, 'voice.requests.holdRenewals')).toBe(1)
    await expect(holds).toHaveValue('1')

    await flip(h.page, 'Keep a verse up when asked')
    await expect(holds).toBeDisabled()
    await flip(h.page, 'Keep a verse up when asked')
    await expect(holds).toBeEnabled()
  })

  test('a mode main does not know is replaced by the default', async () => {
    await invoke(h.page, 'settings:patch', { voice: { requests: { mode: 'always' } } })
    expect(await setting(h, 'voice.requests.mode')).toBe('suggest')
  })
})

/* --------------------------------------------------------- Advanced: card */

test.describe('Advanced', () => {
  test.beforeAll(async () => {
    h = await launch()
  })

  test.beforeEach(async () => {
    await invoke(h.page, 'settings:patch', { transcription: { keepHistory: true, historyDays: 90, silenceTimeout: 8 } })
    await openPage(h, 'transcription', 'Transcription')
    await openPage(h, 'transcription', 'Advanced')
    await expect(tab('Suggest')).toBeVisible()
  })

  test('Silence timeout is saved, and keeps within 1 to 120 seconds', async () => {
    const field = numberRow(h.page, 'Silence timeout', 1, 120)
    await enter(field, '30')
    await expect.poll(() => setting(h, 'transcription.silenceTimeout')).toBe(30)
    await enter(field, '5000')
    await expect.poll(() => setting(h, 'transcription.silenceTimeout')).toBe(120)
    await expect(field).toHaveValue('120')
    await enter(field, '0')
    await expect.poll(() => setting(h, 'transcription.silenceTimeout')).toBe(1)
    await expect(field).toHaveValue('1')
  })

  test('Retention is saved, keeps within 1 to 3650 days, and is locked while history is off', async () => {
    const field = numberRow(h.page, 'Retention', 1, 3650)
    await enter(field, '30')
    await expect.poll(() => setting(h, 'transcription.historyDays')).toBe(30)
    await enter(field, '99999')
    await expect.poll(() => setting(h, 'transcription.historyDays')).toBe(3650)
    await enter(field, '0')
    await expect.poll(() => setting(h, 'transcription.historyDays')).toBe(1)

    // No transcripts are saved on a new profile, so there is nothing to ask about.
    await flip(h.page, 'Keep transcript history')
    expect(await setting(h, 'transcription.keepHistory')).toBe(false)
    await expect(dialog(h.page)).toHaveCount(0)
    await expect(field).toBeDisabled()
    await flip(h.page, 'Keep transcript history')
    await expect(field).toBeEnabled()
  })

  test('Transcript history Open shows the saved transcripts', async () => {
    await h.page
      .locator('[class*="row"]')
      .filter({ hasText: /^Transcript history/ })
      .getByRole('button', { name: 'Open', exact: true })
      .click()
    await expect(h.page.getByRole('dialog', { name: 'Transcript history' })).toBeVisible()
    expect(
      await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { transcriptHistoryOpen: boolean } } }).__STORE__.getState().transcriptHistoryOpen)
    ).toBe(true)
    await h.page.keyboard.press('Escape')
    await expect(h.page.getByRole('dialog', { name: 'Transcript history' })).toHaveCount(0)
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

  /** A profile that already holds transcripts, started with the app. */
  async function start(ages: Record<string, number>, env: Record<string, string> = {}): Promise<string> {
    const userData = mkdtempSync(join(tmpdir(), 'autosermon-history-'))
    const dir = join(userData, 'transcripts')
    mkdirSync(dir, { recursive: true })
    for (const [id, days] of Object.entries(ages)) save(dir, id, days)
    h = await launch({ userData, env })
    await openPage(h, 'transcription', 'Advanced')
    await expect(tab('Suggest')).toBeVisible()
    return dir
  }

  test.afterEach(async () => {
    await h?.close()
  })

  test('turning history off asks first, and Cancel keeps every transcript', async () => {
    const dir = await start({ sermon: 2, prayer: 5 })
    await switchRow(h.page, 'Keep transcript history').click()
    const ask = h.page.getByRole('dialog', { name: 'Turn off transcript history?' })
    await expect(ask).toBeVisible()
    await expect(ask.getByText('2 saved transcripts are deleted')).toBeVisible()

    await button(ask, 'Cancel').click()
    await expect(ask).toHaveCount(0)
    expect(await setting(h, 'transcription.keepHistory')).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['prayer.json', 'sermon.json'])
    await expect(switchRow(h.page, 'Keep transcript history')).toHaveAttribute('title', 'Keep transcript history — currently on')
  })

  test('turning history off deletes the saved transcripts at once', async () => {
    const dir = await start({ sermon: 2 })
    await switchRow(h.page, 'Keep transcript history').click()
    const ask = h.page.getByRole('dialog', { name: 'Turn off transcript history?' })
    await expect(ask.getByText('1 saved transcript is deleted')).toBeVisible()
    await button(ask, 'Turn off').click()

    await expect(switchRow(h.page, 'Keep transcript history')).toHaveAttribute('title', 'Keep transcript history — currently off')
    expect(await setting(h, 'transcription.keepHistory')).toBe(false)
    await expect.poll(() => readdirSync(dir)).toEqual([])
    await expect(numberRow(h.page, 'Retention', 1, 3650)).toBeDisabled()
  })

  test('a shorter Retention deletes what is older than it at once', async () => {
    const dir = await start({ recent: 3, older: 40, oldest: 200 })
    // The 200 day one went when the app started, under the 90 days it began with.
    expect(readdirSync(dir).sort()).toEqual(['older.json', 'recent.json'])
    await enter(numberRow(h.page, 'Retention', 1, 3650), '30')
    await expect.poll(() => readdirSync(dir).sort()).toEqual(['recent.json'])
    expect(existsSync(join(dir, 'recent.json'))).toBe(true)
  })

  test('transcripts older than Retention are dropped while the app stays open', async () => {
    const dir = await start({ recent: 3 }, { AUTOSERMON_E2E_RETENTION_SWEEP_MS: '300' })
    save(dir, 'stale', 400)
    await expect.poll(() => readdirSync(dir).sort(), { timeout: 15_000 }).toEqual(['recent.json'])
  })
})
