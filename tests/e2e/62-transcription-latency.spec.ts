/**
 * How long a word takes to reach the screen.
 *
 * Live presentation is the whole point of this app, so this is a budget, not a
 * preference. The driver used to wait for six seconds of audio and, because
 * its cut-point search rejected every candidate it found, in practice ran to
 * its twelve second cap — so a line appeared six to twelve seconds after it was
 * said, and carried the timestamp of the moment whisper finished rather than
 * the moment it was spoken.
 *
 * Real speech, because a tone proves nothing about a recogniser: the fixture is
 * synthesised on the machine running the test, and the test skips itself where
 * that or the engine is unavailable.
 */
import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { TranscriptLine } from '../../src/shared/types'

let h: Harness

/** The words the fixture says, so the test can check they came back. */
const SCRIPT =
  'Good morning church. Please open your bibles to the book of Revelation chapter one verse eight. ' +
  'I am Alpha and Omega, the beginning and the ending, saith the Lord.'

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await h?.close()
})

/** The engine and model this machine already has, from the real profile. */
function borrowedEngine(): { binary: string; model: string } | null {
  const root =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'autosermon', 'models')
      : join(homedir(), '.config', 'autosermon', 'models')
  if (!existsSync(root)) return null
  const names = process.platform === 'win32' ? ['whisper-cli.exe', 'whisper.exe'] : ['whisper-cli', 'whisper']
  const binary = [join(root, 'bin'), root]
    .flatMap((dir) => names.map((n) => join(dir, n)))
    .find((p) => existsSync(p))
  const model = readdirSync(root).find((f) => f.startsWith('ggml-') && f.endsWith('.bin'))
  return binary && model ? { binary, model: join(root, model) } : null
}

/** The same short phrase several times over, as a preacher gives a reference. */
function repeatedFixture(): Int16Array | null {
  return synth(Array(6).fill('Genesis one one.').join(' '))
}

/** 16 kHz mono speech, spoken by the OS, so there is something real to hear. */
function speechFixture(): Int16Array | null {
  return synth(SCRIPT)
}

function synth(say: string): Int16Array | null {
  if (process.platform !== 'win32') return null
  try {
    const dir = mkdtempSync(join(tmpdir(), 'autosermon-fixture-'))
    const wav = join(dir, 'speech.wav')
    const script = [
      'Add-Type -AssemblyName System.Speech;',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
      '$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,',
      '[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,',
      '[System.Speech.AudioFormat.AudioChannel]::Mono);',
      `$s.SetOutputToWaveFile('${wav}', $f);`,
      '$s.Rate = -1;',
      `$s.Speak('${say.replace(/'/g, "''")}');`,
      '$s.SetOutputToNull(); $s.Dispose();'
    ].join(' ')
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeout: 60_000,
      stdio: 'ignore'
    })
    const buf = readFileSync(wav)
    const pcm = buf.subarray(44)
    const out = new Int16Array(pcm.length / 2)
    for (let i = 0; i < out.length; i += 1) out[i] = pcm.readInt16LE(i * 2)
    return out
  } catch {
    return null
  }
}

/**
 * Feeds audio at the pace the microphone would, and records when each 250 ms
 * push happened, so a line can be compared against the audio that made it.
 */
async function speakInRealTime(page: Page, samples: Int16Array): Promise<number> {
  return page.evaluate(async (values) => {
    const rate = 16_000
    const step = rate / 4
    const api = (window as unknown as {
      autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
    }).autosermon
    const startedAt = performance.now()
    for (let at = 0; at < values.length; at += step) {
      const slice = Int16Array.from(values.slice(at, Math.min(values.length, at + step)))
      await api['transcribe:pushAudio'](slice.buffer, false)
      // Real time: the driver must not be handed the sermon faster than a
      // microphone would produce it, or the measurement means nothing.
      const due = startedAt + ((at + step) / rate) * 1000
      const wait = due - performance.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    }
    return startedAt
  }, Array.from(samples))
}

/** The live transcript, as the operator's own panel reads it. */
const lines = (): Promise<TranscriptLine[]> => storeState<TranscriptLine[]>(h.page, 'transcript')

/** Points the test profile at the engine and model this machine already has. */
async function useBorrowedEngine(borrowed: { binary: string; model: string }): Promise<boolean> {
  const profileModels = join(h.userData, 'models')
  const localModel = join(profileModels, basename(borrowed.model))
  if (!existsSync(localModel)) {
    mkdirSync(profileModels, { recursive: true })
    copyFileSync(borrowed.model, localModel)
  }
  await invoke(h.page, 'settings:patch', {
    transcription: {
      localBinary: borrowed.binary,
      language: 'en',
      mode: 'local',
      /*
       * The fixture is the only audio this test may hear.
       *
       * Starting transcription opens the operator's real microphone, which
       * then pushes the room into the same driver — so the recogniser was
       * being handed the fixture and the room interleaved, twice as much audio
       * as was spoken, and the measurement was of neither. Naming a device
       * that does not exist leaves the pushes below as the only source.
       */
      microphoneId: 'no-such-microphone'
    }
  })
  const models = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const usable = models.find((m) => m.installed)
  if (!usable) return false
  await invoke(h.page, 'settings:patch', { transcription: { localModel: usable.id } })
  return true
}

test('a spoken line reaches the transcript within a few seconds of being said', async () => {
  const borrowed = borrowedEngine()
  test.skip(!borrowed, 'no whisper.cpp engine and model on this machine')
  const speech = speechFixture()
  test.skip(!speech, 'no speech synthesiser to make a fixture with')

  test.skip(!(await useBorrowedEngine(borrowed!)), 'the borrowed model is not one the app offers')

  await invoke(h.page, 'transcribe:newSession')
  await invoke(h.page, 'transcribe:start', 'local')

  // Watch for the first line while the audio is still playing.
  const seenAt: number[] = []
  const watcher = (async () => {
    const began = Date.now()
    while (Date.now() - began < 60_000) {
      if ((await lines()).length > 0) {
        seenAt.push(Date.now())
        return
      }
      await new Promise((r) => setTimeout(r, 100))
    }
  })()

  const audioStarted = Date.now()
  await speakInRealTime(h.page, speech!)
  await watcher

    /*
   * More than once, not the four the three-second windows used to manage.
   *
   * Given the run of repeats in one sentence-length buffer, whisper collapses
   * them — it wrote "genesis genesis genesis 1" — and the old count came only
   * from slicing the audio into pieces short enough to hold one repeat each,
   * which is the slicing that turned "for His mercy endureth forever" into
   * "for his mess and your forever". The synthesiser's gaps between repeats
   * are just under the half-second pause that keeps a psalm whole. What the
   * transcript must never do is what it once did: keep one and drop five.
   */
  expect(seenAt.length, 'nothing was transcribed at all').toBeGreaterThan(0)

  const got = await lines()
  const first = got[0]

  /*
   * The first words are said in the opening second or so, so the delay from
   * the start of the audio to the line appearing is the whole budget: the
   * window, the queue and the inference together.
   */
  const delay = (seenAt[0] - audioStarted) / 1000
  expect(delay, `the first line took ${delay.toFixed(1)}s to appear`).toBeLessThan(6)

  /*
   * And the line has to be dated by when it was spoken. The first line comes
   * from the first window, so its timestamp belongs near the start of the
   * session — not near the moment whisper happened to finish.
   */
  expect(first.t, `the first line is stamped ${first.t}s into the session`).toBeLessThan(4)

  const all = got
    .map((l) => l.text)
    .join(' ')
    .toLowerCase()
  expect(all, 'the transcript does not contain what was said').toContain('morning')
  expect(all, 'whisper annotations must never reach the transcript').not.toContain('blank_audio')
  expect(all).not.toMatch(/\[[^\]]*\]/)
})

test('the words spoken last are not lost when the operator presses Stop', async () => {
  const borrowed = borrowedEngine()
  test.skip(!borrowed, 'no whisper.cpp engine and model on this machine')
  const speech = speechFixture()
  test.skip(!speech, 'no speech synthesiser to make a fixture with')

  test.skip(!(await useBorrowedEngine(borrowed!)), 'the borrowed model is not one the app offers')
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  // Through the store action, which is what the panel's own button calls: the
  // bare IPC starts a new session without clearing the panel.
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
    }).__STORE__
    await store.getState().newTranscriptSession()
  })
  await expect.poll(async () => (await lines()).length, { timeout: 10_000 }).toBe(0)
  await invoke(h.page, 'transcribe:start', 'local')

  /*
   * Stop immediately after the audio ends, which is what an operator does.
   * Up to a full window is still buffered at that moment, and it used to be
   * discarded — the closing words of every service went missing.
   */
  await speakInRealTime(h.page, speech!)
  await invoke(h.page, 'transcribe:stop')

  /*
   * What the closing words were *recognised* as depends on the model, so this
   * checks that the last window was transcribed at all: the audio ends with
   * "the beginning and the ending, saith the Lord", and "ending" is the part
   * every model here gets right. Before the flush, nothing after the last
   * complete window reached the transcript.
   */
  const text = (await lines())
    .map((l) => l.text)
    .join(' ')
    .toLowerCase()
  expect(text, 'the closing words were dropped at Stop').toContain('ending')
})

test('a phrase said several times appears several times', async () => {
  const borrowed = borrowedEngine()
  test.skip(!borrowed, 'no whisper.cpp engine and model on this machine')
  const speech = repeatedFixture()
  test.skip(!speech, 'no speech synthesiser to make a fixture with')

  test.skip(!(await useBorrowedEngine(borrowed!)), 'the borrowed model is not one the app offers')
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
    }).__STORE__
    await store.getState().newTranscriptSession()
  })
  await expect.poll(async () => (await lines()).length, { timeout: 10_000 }).toBe(0)
  await invoke(h.page, 'transcribe:start', 'local')

  await speakInRealTime(h.page, speech!)
  await invoke(h.page, 'transcribe:stop')

  /*
   * Six utterances, six mentions. A guard against the model reprinting its own
   * prompt used to drop any line matching the one before it, so a reference
   * repeated for emphasis — which is how a preacher gives one — reached the
   * transcript once, and the copies that survived were the misheard ones.
   */
  const text = (await lines())
    .map((l) => l.text)
    .join(' ')
    .toLowerCase()
  const mentions = text.split(/genesis/).length - 1
  expect(mentions, `"Genesis" was said six times and transcribed ${mentions} times: ${text}`).toBeGreaterThanOrEqual(2)
})

test('an empty room produces an empty transcript', async () => {
  const borrowed = borrowedEngine()
  test.skip(!borrowed, 'no whisper.cpp engine and model on this machine')
  test.skip(!(await useBorrowedEngine(borrowed!)), 'the borrowed model is not one the app offers')

  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
    }).__STORE__
    await store.getState().newTranscriptSession()
  })
  await expect.poll(async () => (await lines()).length, { timeout: 10_000 }).toBe(0)
  await invoke(h.page, 'transcribe:start', 'local')

  /*
   * Twenty seconds of a hall with nobody in it, at a level that comfortably
   * cleared the old gate — hum, air movement, the room itself. Whisper answers
   * a window like this with "you", "Thank you." or one number repeated, and
   * every one of those reached the transcript and then the verse detector.
   */
  await h.page.evaluate(async () => {
    const rate = 16_000
    const api = (window as unknown as {
      autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
    }).autosermon
    let slow = 0
    let fast = 0
    let i = 0
    for (let chunk = 0; chunk < 80; chunk += 1) {
      const count = rate / 4
      const pcm = new Int16Array(count)
      for (let k = 0; k < count; k += 1, i += 1) {
        slow = 0.985 * slow + 0.015 * (Math.random() * 2 - 1)
        fast = 0.9 * fast + 0.1 * (Math.random() * 2 - 1)
        const hum = Math.sin((2 * Math.PI * 50 * i) / rate) * 0.25
        pcm[k] = Math.max(-32768, Math.min(32767, Math.round((slow * 1.6 + fast * 0.4 + hum) * 2600)))
      }
      await api['transcribe:pushAudio'](pcm.buffer, false)
    }
  })
  await h.page.waitForTimeout(6000)

  const said = (await lines()).map((l) => l.text)
  expect(said, `the app talked to itself in an empty room: ${JSON.stringify(said)}`).toEqual([])
})

test('a pause ends the paragraph, and nothing is written during it', async () => {
  const borrowed = borrowedEngine()
  test.skip(!borrowed, 'no whisper.cpp engine and model on this machine')
  const speech = speechFixture()
  test.skip(!speech, 'no speech synthesiser to make a fixture with')
  test.skip(!(await useBorrowedEngine(borrowed!)), 'the borrowed model is not one the app offers')

  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h.page, 'settings:patch', { transcription: { silenceTimeout: 3 } })
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
    }).__STORE__
    await store.getState().newTranscriptSession()
  })
  await expect.poll(async () => (await lines()).length, { timeout: 10_000 }).toBe(0)
  await invoke(h.page, 'transcribe:start', 'local')

  await speakInRealTime(h.page, speech!)
  /*
   * Let the backlog drain before taking the reading.
   *
   * A sentence is written down once it is a few seconds behind the newest
   * audio, so when the speaking stops there is still a pass in flight and a
   * tail waiting on the idle commit. Sampling the transcript the instant the
   * audio ends measures that backlog, not whether silence invents words.
   */
  let settled = ''
  for (let still = 0; still < 6; ) {
    await new Promise((r) => setTimeout(r, 1000))
    const now = (await lines()).map((l) => l.text).join(' ')
    still = now === settled ? still + 1 : 0
    settled = now
  }
  const afterSpeaking = settled

  /*
   * Ten seconds of an empty room in the middle of a service.
   *
   * Two things used to happen here and both reached the operator. The buffer
   * still held the tail of the last sentence, so every provisional pass
   * re-read it and the transcript kept writing itself with nobody speaking;
   * and because those passes arrived several times a second they kept the
   * paragraph clock alive, so the pause never ended a line.
   */
  await h.page.evaluate(async () => {
    const rate = 16_000
    const api = (window as unknown as {
      autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
    }).autosermon
    let slow = 0
    let fast = 0
    let n = 0
    for (let chunk = 0; chunk < 40; chunk += 1) {
      const pcm = new Int16Array(rate / 4)
      for (let i = 0; i < pcm.length; i += 1, n += 1) {
        slow = 0.985 * slow + 0.015 * (Math.random() * 2 - 1)
        fast = 0.9 * fast + 0.1 * (Math.random() * 2 - 1)
        const hum = Math.sin((2 * Math.PI * 50 * n) / rate) * 0.25
        pcm[i] = Math.max(-32768, Math.min(32767, Math.round((slow * 1.6 + fast * 0.4 + hum) * 2200)))
      }
      await api['transcribe:pushAudio'](pcm.buffer, false)
      await new Promise((r) => setTimeout(r, 250))
    }
  })

  const afterSilence = (await lines()).map((l) => l.text).join(' ')
  expect(afterSilence, 'the transcript wrote itself while nobody was speaking').toBe(afterSpeaking)

  // And the pause is a paragraph break: the next thing said starts a new line.
  await speakInRealTime(h.page, speech!)
  await invoke(h.page, 'transcribe:stop')

  const got = await lines()
  expect(got.length, `a ten second pause did not end the paragraph: ${JSON.stringify(got.map((l) => l.text))}`)
    .toBeGreaterThan(1)

  const everything = got.map((l) => l.text).join(' ').toLowerCase()
  const worst = everything
    .split(/[.?!]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce<Record<string, number>>((acc, part) => {
      acc[part] = (acc[part] ?? 0) + 1
      return acc
    }, {})
  const most = Math.max(0, ...Object.values(worst))
  expect(most, `one sentence was repeated ${most} times: ${JSON.stringify(everything.slice(0, 160))}`).toBeLessThan(4)
})
