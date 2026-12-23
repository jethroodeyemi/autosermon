/**
 * NVIDIA's pair on a computer that has never had it, on Windows, Linux or a Mac.
 *
 * The engine is a compiled addon published once per platform and chip, and
 * the only proof that one loads is loading it. This installs the pair the way
 * the Transcription page does, into an empty profile, plays a recording of
 * someone reading into the app the way the microphone feeds it, and reads
 * back what was written down.
 *
 * The recording is sherpa-onnx's own test clip, fetched beside the model: a
 * reading from a public-domain novel, so nothing of any church's goes into a
 * test run. The weights are 1.3 GB and the same on every platform;
 * NVIDIA_MODELS_FROM names a models/nvidia folder to copy them from rather
 * than downloading them again, and NVIDIA_MODELS_KEEP a folder to leave a
 * downloaded copy in. The engine is always downloaded, because it is the part
 * that differs. E2E_EXECUTABLE runs it against a packaged build (helpers.ts).
 *
 * Last, a new user's install: a second empty profile, launched with the
 * automatic install on (AUTOSERMON_AUTO_MODEL=1; the harness keeps it off),
 * fetches the pair by itself, and a Start pressed meanwhile waits for it. It
 * is handed the weights installed above, so only the engine downloads again.
 */
import { expect, test } from '@playwright/test'
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import { NVIDIA_DEFAULT, nvidiaModel } from '../../src/main/services/transcription/nvidia/install'
import type { TranscriptLine, TranscriptionStatus } from '../../src/shared/types'

const MODEL = nvidiaModel(NVIDIA_DEFAULT)!
const CLIP = `https://huggingface.co/${MODEL.stream.repo}/resolve/${MODEL.stream.rev}/test_wavs/1.wav`
const SAID =
  'God as a direct consequence of the sin which man thus punished had given her a lovely child whose place was on ' +
  'that same dishonoured bosom to connect her parent for ever with the race and descent of mortals and to be ' +
  'finally a blessed soul in heaven'

let h: Harness
const scratch = mkdtempSync(join(tmpdir(), 'autosermon-nvidia-'))

test.describe.configure({ mode: 'serial', timeout: 30 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
  rmSync(scratch, { recursive: true, force: true })
})

const online = async (): Promise<boolean> => {
  try {
    return (await fetch('https://huggingface.co/api/models/' + MODEL.stream.repo, { method: 'HEAD' })).ok
  } catch {
    return false
  }
}

/** 16 kHz mono PCM out of a WAV, whatever chunk layout it used. */
const pcmOf = (file: string): Int16Array => {
  const buf = readFileSync(file)
  let at = 12
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'data') return new Int16Array(buf.buffer.slice(buf.byteOffset + at + 8, buf.byteOffset + at + 8 + size))
    at += 8 + size + (size % 2)
  }
  throw new Error('no data chunk in that WAV')
}

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^a-z' ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

/** How much of what was said was written down, in order: the longest common run of words over the words said. */
const heardShare = (said: string, written: string): number => {
  const a = words(said)
  const b = words(written)
  const row = new Array<number>(b.length + 1).fill(0)
  for (const word of a) {
    let diagonal = 0
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j]
      row[j] = word === b[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1])
      diagonal = above
    }
  }
  return row[b.length] / a.length
}

/** The app's own platform and chip: an Intel build under Rosetta says x64 where this test runner says arm64. */
let where = ''

test('an empty profile offers the pair, not yet installed', async () => {
  const info = await invoke<{ platform: string; arch: string }>(h.page, 'app:info')
  where = `${info.platform}/${info.arch}`
  // E2E_ARCH names the build a run is meant to be proving, as CI does for a Mac's two chips.
  if (process.env.E2E_ARCH) expect(info.arch, 'this is not the build being tested').toBe(process.env.E2E_ARCH)
  const offered = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  expect(offered.find((m) => m.id === NVIDIA_DEFAULT)?.installed).toBe(false)
})

test('installs the engine for this computer and the pair, as the Transcription page does', async () => {
  test.skip(!(await online()), 'no network to download the engine with')
  const from = process.env.NVIDIA_MODELS_FROM
  if (from) {
    for (const c of [MODEL.stream, MODEL.settle]) {
      expect(existsSync(join(from, c.dir)), `${c.dir} is not in ${from}`).toBe(true)
      cpSync(join(from, c.dir), join(h.userData, 'models', 'nvidia', c.dir), { recursive: true })
    }
  }
  const started = Date.now()
  const res = await invoke<{ ok: boolean; error?: string }>(h.page, 'transcribe:installLocalModel', NVIDIA_DEFAULT)
  expect(res.error ?? '', 'installing the pair failed').toBe('')
  console.log(`installed on ${where} in ${((Date.now() - started) / 1000).toFixed(0)} s`)

  const after = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  expect(after.find((m) => m.id === NVIDIA_DEFAULT)?.installed, 'the pair downloaded but is not reported installed').toBe(true)

  // NVIDIA_MODELS_KEEP keeps the weights for the next run's NVIDIA_MODELS_FROM, as CI does between a Mac's two chips.
  const keep = process.env.NVIDIA_MODELS_KEEP
  if (keep && !from) {
    for (const c of [MODEL.stream, MODEL.settle]) {
      cpSync(join(h.userData, 'models', 'nvidia', c.dir), join(keep, c.dir), { recursive: true })
    }
  }
})

test('writes down what it hears, through the engine it just installed', async () => {
  test.skip(!(await online()), 'nothing was installed to listen with')
  const clip = join(scratch, 'reading.wav')
  const res = await fetch(CLIP)
  expect(res.ok, `could not fetch ${CLIP}`).toBe(true)
  writeFileSync(clip, Buffer.from(await res.arrayBuffer()))
  const audio = pcmOf(clip)

  await invoke(h.page, 'settings:patch', {
    // The operator's real microphone stays shut: the reading is the only sound.
    transcription: { mode: 'local', localModel: NVIDIA_DEFAULT, microphoneId: 'no-such-microphone', language: 'en' }
  })
  await invoke(h.page, 'transcribe:newSession')
  await invoke(h.page, 'transcribe:start', 'local')
  const status = await storeState<{ state: string; message?: string }>(h.page, 'transcription')
  expect(status.state, `the engine did not start: ${status.message ?? ''}`).not.toBe('error')

  // In real time, a quarter second at a time, then two seconds of quiet so the last sentence closes.
  const silence = new Int16Array(32_000)
  const all = new Int16Array(audio.length + silence.length)
  all.set(audio)
  await h.page.evaluate(
    async ({ samples, rate }) => {
      const api = (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon
      const step = rate / 4
      const t0 = performance.now()
      for (let at = 0; at < samples.length; at += step) {
        await api['transcribe:pushAudio'](Int16Array.from(samples.slice(at, at + step)).buffer, false)
        const wait = t0 + ((at + step) / rate) * 1000 - performance.now()
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      }
    },
    { samples: Array.from(all), rate: 16_000 }
  )

  /*
   * The settled reading lands a little after the sentence closes. An Intel
   * build on an Apple silicon runner (CI's Intel check) runs under Rosetta,
   * on three cores, far slower than an Intel Mac runs it: there it proves the
   * engine loads and hears, given the time to. 1.0.3's passed with seconds to
   * spare; 1.0.4's was still reading when 20 s ran out.
   */
  const emulated = process.arch === 'arm64' && where.endsWith('/x64')
  let written = ''
  let hearing = ''
  const deadline = Date.now() + (emulated ? 180_000 : 20_000)
  while (Date.now() < deadline) {
    const lines = await storeState<TranscriptLine[]>(h.page, 'transcript')
    written = lines.filter((l) => l.final).map((l) => l.text).join(' ')
    hearing = lines.filter((l) => !l.final).map((l) => l.text).join(' ')
    if (heardShare(SAID, written) >= 0.85) break
    await new Promise((r) => setTimeout(r, 500))
  }
  const engine = await storeState<{ state: string; mode: string; message?: string }>(h.page, 'transcription')
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)

  const share = heardShare(SAID, written)
  console.log(`heard ${(share * 100).toFixed(0)}% of the reading on ${where}${emulated ? ' (Rosetta)' : ''}: "${written}"`)
  expect(
    share,
    `wrote down "${written}"; still hearing "${hearing}"; the engine was ${engine.state} (${engine.mode})${engine.message ? `: ${engine.message}` : ''}`
  ).toBeGreaterThanOrEqual(0.85)
})

type Offered = Array<{ id: string; installed: boolean; recommended: boolean }>

test('a new profile installs the pair by itself, and a Start pressed meanwhile waits for it', async () => {
  test.skip(!(await online()), 'no network to download the engine with')
  const offered = await invoke<Offered>(h.page, 'transcribe:localModels')
  const pair = offered.find((m) => m.id === NVIDIA_DEFAULT)
  // A computer the pair does not fit is given a Whisper model instead, which is not what this proves.
  test.skip(pair?.recommended !== true, `this computer is recommended ${offered.find((m) => m.recommended)?.id ?? 'nothing'}`)
  expect(pair?.installed, 'the pair was not installed by the tests above').toBe(true)

  // The weights from the profile above, linked rather than copied, for a disk without another gigabyte; the engine is left to download.
  const profile = mkdtempSync(join(tmpdir(), 'autosermon-e2e-'))
  const link = (from: string, to: string): void => {
    mkdirSync(to, { recursive: true })
    for (const e of readdirSync(from, { withFileTypes: true })) {
      const [a, b] = [join(from, e.name), join(to, e.name)]
      if (e.isDirectory()) link(a, b)
      else {
        try {
          linkSync(a, b)
        } catch {
          copyFileSync(a, b)
        }
      }
    }
  }
  for (const c of [MODEL.stream, MODEL.settle]) link(join(h.userData, 'models', 'nvidia', c.dir), join(profile, 'models', 'nvidia', c.dir))
  const started = Date.now()
  const auto = await launch({ userData: profile, env: { AUTOSERMON_AUTO_MODEL: '1' } })
  try {
    const status = (): Promise<TranscriptionStatus> => invoke<TranscriptionStatus>(auto.page, 'transcribe:status')
    const installed = async (): Promise<boolean> =>
      (await invoke<Offered>(auto.page, 'transcribe:localModels')).find((m) => m.id === NVIDIA_DEFAULT)?.installed === true

    // Nobody asks: setup is skipped (helpers.ts), so it begins at launch.
    await expect
      .poll(async () => (await status()).setup?.state ?? ((await installed()) ? 'installed' : 'nothing'), {
        message: 'the app did not begin installing the pair by itself',
        timeout: 30_000
      })
      .toMatch(/^(downloading|installed)$/)

    // Start at once, the way a new operator would: no error, and it says it will start.
    await invoke(auto.page, 'settings:patch', { transcription: { microphoneId: 'no-such-microphone' } })
    await invoke(auto.page, 'transcribe:start', 'local')
    const pressed = await status()
    expect(pressed.state, `Start during the download failed: ${pressed.message ?? ''}`).not.toBe('error')
    if (pressed.state === 'starting' && pressed.setup) {
      expect(pressed.setup.state).toBe('downloading')
      expect(pressed.setup.startsAfter, 'the panel is not told the Start is waiting').toBe(true)
    }

    // It lands, and the waiting Start begins listening on what it installed.
    await expect
      .poll(async () => {
        const now = await status()
        return now.state === 'error' ? `error: ${now.message ?? ''}` : now.setup?.state === 'failed' ? `failed: ${now.setup.message}` : now.state
      }, { message: 'the Start never began listening', timeout: 15 * 60_000, intervals: [1000] })
      .toBe('listening')
    console.log(`installed by itself and listening on ${where} in ${((Date.now() - started) / 1000).toFixed(0)} s`)
    expect(await installed(), 'listening, but the pair is not reported installed').toBe(true)
    expect((await status()).setup, 'the download finished but the panel still shows it').toBeUndefined()
    await invoke(auto.page, 'transcribe:stop').catch(() => undefined)

    // Finished, so a model the operator removes later is not fetched again.
    const record = JSON.parse(readFileSync(join(profile, 'models', 'auto-install.json'), 'utf8')) as { state: string }
    expect(record.state).toBe('done')
  } finally {
    await auto.close()
  }
})
