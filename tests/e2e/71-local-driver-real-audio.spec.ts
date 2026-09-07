/**
 * A real recording through the local driver, the way the microphone feeds it.
 *
 * The unit tests prove the agreement logic and the latency spec proves the
 * plumbing on synthesised speech. Neither says what a Nigerian pastor over a
 * church PA comes out as, which is the only question anybody at the desk has.
 * This plays a slice of an actual service into the app in real time and
 * writes down what appeared, when, and how far behind the room it was — so a
 * model can be judged on the sermon it will be used for, not on a benchmark.
 *
 *   AUDIO=<16 kHz mono wav>  FROM=<seconds>  SECONDS=<length>  MODEL=<id>
 *
 * With no AUDIO it is skipped; it is a measurement, not a gate.
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, readdirSync, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { TranscriptLine } from '../../src/shared/types'

const AUDIO = process.env.AUDIO ?? ''
const FROM = Number(process.env.FROM ?? '0')
const SECONDS = Number(process.env.SECONDS ?? '60')
const MODEL = process.env.MODEL ?? 'whisper-small'

test.describe.configure({ timeout: 10 * 60_000 })

/** 16 kHz mono PCM out of a WAV, whatever chunk layout it used. */
const pcmOf = (file: string): Int16Array => {
  const buf = readFileSync(file)
  let at = 12
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'data') return new Int16Array(buf.buffer, buf.byteOffset + at + 8, Math.floor(size / 2))
    at += 8 + size + (size % 2)
  }
  throw new Error('no data chunk in that WAV')
}

test('a slice of a real service, through the local driver, in real time', async () => {
  test.skip(!AUDIO || !existsSync(AUDIO), 'set AUDIO to a service recording')

  const h: Harness = await launch({ env: { AUTOSERMON_ASR_TRACE: '1' } })
  const root =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? '', 'autosermon', 'models')
      : join(process.env.HOME ?? '', '.config', 'autosermon', 'models')
  /*
   * ENGINE names the folder the engine lives in, so the same measurement can
   * be taken against an accelerated build as against the processor one.
   */
  const engineDir = process.env.ENGINE ? join(root, process.env.ENGINE) : join(root, 'bin')
  const binary = [join(engineDir, 'whisper-cli.exe'), join(engineDir, 'whisper-cli')].find((p) => existsSync(p))
  test.skip(!binary, 'no whisper engine on this machine')

  // The profile gets the engine and every model the machine has, so MODEL can be any of them.
  const profileModels = join(h.userData, 'models')
  mkdirSync(join(profileModels, 'bin'), { recursive: true })
  for (const f of readdirSync(root)) if (f.endsWith('.bin')) copyFileSync(join(root, f), join(profileModels, f))
  for (const f of readdirSync(engineDir)) copyFileSync(join(engineDir, f), join(profileModels, 'bin', f))

  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'local', localBinary: binary!, microphoneId: 'no-such-microphone', language: 'en' }
  })
  const offered = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const usable = offered.find((m) => m.installed && m.id === MODEL)
  test.skip(!usable, `${MODEL} is not installed`)
  await invoke(h.page, 'settings:patch', { transcription: { localModel: MODEL } })

  const all = pcmOf(AUDIO)
  const from = Math.floor(FROM * 16_000)
  const audio = all.subarray(from, Math.min(all.length, from + Math.floor(SECONDS * 16_000)))

  await invoke(h.page, 'transcribe:newSession')
  await invoke(h.page, 'transcribe:start', 'local')

  /* Watch the transcript while the audio plays, noting when each line changed. */
  const seen: Array<{ wall: number; id: string; text: string; final: boolean; t: number }> = []
  let stop = false
  const watcher = (async () => {
    const last = new Map<string, string>()
    while (!stop) {
      const lines = await h.page.evaluate(() => {
        const store = (window as unknown as { __STORE__: { getState: () => { transcript: TranscriptLine[] } } }).__STORE__
        return store.getState().transcript.map((l) => ({ id: l.id, text: l.text, final: l.final, t: l.t }))
      })
      for (const l of lines) {
        const key = `${l.final ? 'F' : 'P'}:${l.text}`
        if (last.get(l.id) !== key) {
          last.set(l.id, key)
          seen.push({ wall: Date.now(), ...l })
        }
      }
      await new Promise((r) => setTimeout(r, 150))
    }
  })()

  const started = Date.now()
  await h.page.evaluate(
    async ({ samples, rate }) => {
      const api = (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon
      const step = rate / 4
      const t0 = performance.now()
      for (let at = 0; at < samples.length; at += step) {
        const slice = Int16Array.from(samples.slice(at, Math.min(samples.length, at + step)))
        await api['transcribe:pushAudio'](slice.buffer, false)
        const due = t0 + ((at + step) / rate) * 1000
        const wait = due - performance.now()
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      }
    },
    { samples: Array.from(audio), rate: 16_000 }
  )
  // Let the tail settle, then stop.
  await new Promise((r) => setTimeout(r, 4000))
  await invoke(h.page, 'transcribe:stop')
  await new Promise((r) => setTimeout(r, 1500))
  stop = true
  await watcher

  const finals = seen.filter((s) => s.final)
  const firstShown = seen[0]
  const transcript = finals
    .filter((s, i, arr) => arr.findIndex((o) => o.id === s.id) === i || true)
    .reduce<Record<string, string>>((acc, s) => ({ ...acc, [s.id]: s.text }), {})

  /*
   * How far behind the room the transcript was.
   *
   * Per paragraph, and per sentence. A paragraph is stamped with the time its
   * first sentence was spoken and goes on growing, so its lag is an upper
   * bound that grows with the paragraph; what an operator waits for is the
   * next sentence, which is the second figure.
   */
  const lags = finals.map((s) => (s.wall - started) / 1000 - s.t)
  const median = [...lags].sort((a, b) => a - b)[Math.floor(lags.length / 2)] ?? NaN

  console.log(`\n=== ${MODEL} on ${SECONDS}s from ${FROM}s of ${AUDIO} ===`)
  console.log(`first words on screen after ${firstShown ? ((firstShown.wall - started) / 1000).toFixed(1) : '—'} s`)
  console.log(`settled lines: ${Object.keys(transcript).length}; provisional updates: ${seen.filter((s) => !s.final).length}`)
  console.log(`median lag of a paragraph start behind the audio (upper bound): ${median.toFixed(1)} s`)

  /* The driver's own account of each pass: how long it took and how far the settled words trailed the audio. */
  try {
    const trace = readFileSync(join(h.userData, 'logs', 'main.log'), 'utf8')
    const passes = [...trace.matchAll(/asr pass ([\d.]+)s over ([\d.]+)s of audio, head ([\d.]+)s/g)].map(
      (m) => ({ took: Number(m[1]), over: Number(m[2]), head: Number(m[3]) })
    )
    if (passes.length) {
      const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length
      console.log(
        `passes: ${passes.length} · mean ${mean(passes.map((p) => p.took)).toFixed(2)} s over ${mean(passes.map((p) => p.over)).toFixed(1)} s of audio · rtf ${(mean(passes.map((p) => p.took)) / mean(passes.map((p) => p.over))).toFixed(2)}`
      )
    }
    const commits = [...trace.matchAll(/asr commit lag ([\d.]+)s/g)].map((m) => Number(m[1])).sort((a, b) => a - b)
    if (commits.length) {
      console.log(
        `sentences written down: ${commits.length} · behind the room by median ${commits[Math.floor(commits.length / 2)].toFixed(1)} s, worst ${commits[commits.length - 1].toFixed(1)} s`
      )
    }
  } catch {
    console.log('no pass trace found')
  }
  console.log('--- transcript ---')
  for (const text of Object.values(transcript)) console.log(text)
  console.log('------------------')

  expect(Object.keys(transcript).length, 'nothing was settled at all').toBeGreaterThan(0)
  await h.close()
})
