/**
 * Local transcription against the real whisper.cpp binary.
 *
 * The driver used to try stdin first: spawn whisper-cli with `-f -`, write a
 * WAV header and pipe PCM in, falling back to windowed files only if the child
 * exited early. It never did — whisper.cpp reads stdin to EOF before it
 * transcribes anything — so the child swallowed the whole sermon and the
 * operator watched "Listening…" until they pressed Stop, at which point the
 * entire transcript arrived at once.
 *
 * The engine-dependent test skips itself where no engine is installed, because
 * the only honest way to test a transcriber is to run one.
 */
import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { LocalEngineInfo } from '../../src/shared/ipc'
import type { TranscriptLine } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await h?.close()
})

/**
 * Feeds the pipeline something shaped like speech, as the renderer feeds it
 * microphone PCM.
 *
 * Syllables rather than a tone. The driver decides whether a window is worth
 * the engine by its dynamic range, and a continuous tone is — correctly — not
 * speech, so a tone here would prove only that the gate works.
 */
async function pushAudio(page: Page, seconds: number): Promise<void> {
  await page.evaluate(async (total) => {
    const rate = 16_000
    const step = 0.25
    const api = (window as unknown as {
      autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
    }).autosermon
    for (let elapsed = 0; elapsed < total; elapsed += step) {
      const count = Math.round(rate * step)
      const pcm = new Int16Array(count)
      for (let i = 0; i < count; i += 1) {
        const t = (elapsed * rate + i) / rate
        const syllable = Math.max(0, Math.sin(2 * Math.PI * 3.6 * t)) ** 2
        const f0 = 130 + 30 * Math.sin(2 * Math.PI * 1.7 * t)
        let v = 0
        for (let h = 1; h <= 12; h += 1) v += Math.sin(2 * Math.PI * f0 * h * t) / h
        pcm[i] = Math.max(-32768, Math.min(32767, Math.round(v * 0.25 * syllable * 12_000)))
      }
      await api['transcribe:pushAudio'](pcm.buffer, false)
    }
  }, seconds)
}

/** Real speech, spoken by the OS, so there is something a model can read. */
function spokenFixture(): Int16Array | null {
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
      "$s.Speak('Good morning church. Please open your bibles with me this morning.');",
      '$s.SetOutputToNull(); $s.Dispose();'
    ].join(' ')
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeout: 60_000,
      stdio: 'ignore'
    })
    const buf = readFileSync(wav)
    const pcm = buf.subarray(46)
    const out = new Int16Array(pcm.length / 2)
    for (let i = 0; i < out.length; i += 1) out[i] = pcm.readInt16LE(i * 2)
    return out
  } catch {
    return null
  }
}

/** Feeds it at the pace a microphone would. */
async function pushSpeech(page: Page, samples: Int16Array): Promise<void> {
  await page.evaluate(async (values) => {
    const rate = 16_000
    const step = rate / 4
    const api = (window as unknown as {
      autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
    }).autosermon
    const started = performance.now()
    for (let at = 0; at < values.length; at += step) {
      await api['transcribe:pushAudio'](Int16Array.from(values.slice(at, at + step)).buffer, false)
      const due = started + ((at + step) / rate) * 1000
      const wait = due - performance.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    }
  }, Array.from(samples))
}

/**
 * The engine and model this machine already has, from the real profile.
 *
 * A test profile is empty by design, so without this the one test that
 * actually proves local transcription works would skip itself everywhere —
 * including on the machine where the bug was reported.
 */
function borrowedEngine(): { binary: string; model: string } | null {
  const root =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'autosermon', 'models')
      : join(homedir(), '.config', 'autosermon', 'models')
  if (!existsSync(root)) return null
  const names =
    process.platform === 'win32'
      ? ['whisper-cli.exe', 'whisper.exe']
      : ['whisper-cli', 'whisper']
  const binary = [join(root, 'bin'), root]
    .flatMap((dir) => names.map((n) => join(dir, n)))
    .find((p) => existsSync(p))
  // Only a model the app still offers; the profile may keep files it no longer lists.
  const model = ['ggml-small.bin', 'ggml-base.bin'].find((f) => existsSync(join(root, f)))
  return binary && model ? { binary, model: join(root, model) } : null
}

test('words reach the transcript while it is still listening, not only after Stop', async () => {
  const borrowed = borrowedEngine()
  test.skip(!borrowed, 'no whisper.cpp engine and model on this machine')

  // Point the test profile at the real engine, and give it the model beside
  // its own, which is where installLocalModel would have put one.
  const profileModels = join(h.userData, 'models')
  const modelName = basename(borrowed!.model)
  const localModel = join(profileModels, modelName)
  if (!existsSync(localModel)) {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(profileModels, { recursive: true })
    copyFileSync(borrowed!.model, localModel)
  }
  await invoke(h.page, 'settings:patch', {
    transcription: {
      localBinary: borrowed!.binary,
      /*
       * The fixture below is the only audio this test may hear. Without this
       * the operator's real microphone is opened alongside it, and the room
       * — a fan, a keyboard — is what reaches the engine, so the test passed
       * on any machine with a microphone whatever the fixture contained.
       */
      microphoneId: 'no-such-microphone'
    }
  })

  const engine = await invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')
  expect(engine.path, 'the borrowed engine was not picked up').toBeTruthy()

  /*
   * The id comes from the app, not from the file name: `installed` is
   * computed from the very file just copied in, so whichever entry reports
   * installed is the one that matches it.
   */
  const models = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const usable = models.find((m) => m.installed)
  test.skip(!usable, 'the borrowed model is not one the app offers')
  await invoke(h.page, 'settings:patch', { transcription: { localModel: usable!.id } })

  await invoke(h.page, 'settings:patch', { transcription: { mode: 'local' } })
  await invoke(h.page, 'transcribe:start', 'local')

  /*
   * The engine has to run WHILE the session is live. That is the whole
   * regression: it used to be spawned once with stdin piped in, sit there
   * swallowing audio, and print nothing until Stop closed the pipe.
   *
   * Asserted on the transcript rather than on a temp file. Watching for the
   * WAV each window used to be written to was watching an implementation
   * detail, and it stopped being true the moment the engine became a resident
   * server that is handed the audio directly — the behaviour was right and the
   * test failed anyway. A line appearing before Stop is the thing that matters.
   */
  const speech = spokenFixture()
  test.skip(!speech, 'no speech synthesiser to make a fixture with')
  await pushSpeech(h.page, speech!)

  await expect
    .poll(async () => (await storeState<TranscriptLine[]>(h.page, 'transcript')).length, { timeout: 30_000 })
    .toBeGreaterThan(0)

  const status = await storeState<{ state: string; message?: string }>(h.page, 'transcription')
  expect(status.state, 'the session fell over while transcribing').not.toBe('error')

  await invoke(h.page, 'transcribe:stop')
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'cloud' } })
})

test('the driver does not pipe audio into a batch transcriber', async () => {
  /*
   * The failure this guards was silence, which looks exactly like "nobody
   * spoke" — so a behavioural test alone would not have caught the
   * regression. This names the specific mistake instead: whisper.cpp is a
   * batch transcriber, and `-f -` prints nothing however much is piped in.
   */
  const src = readFileSync('src/main/services/transcription/modes.ts', 'utf8')
  const from = src.indexOf('class LocalDriver')
  expect(from, 'LocalDriver has been renamed; this guard needs updating').toBeGreaterThan(-1)
  const driver = src.slice(from, src.indexOf('/* -----', from))

  expect(driver, 'the local driver is piping audio to a batch transcriber again').not.toContain("args('-')")
  expect(driver, 'the local driver should not hold a long-lived child').not.toContain('spawnStreaming')
  expect(driver, 'windowed temp files are how this works').toContain('runSegment')
})
