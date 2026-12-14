/**
 * Stopping and quitting the NVIDIA engine when it is behind.
 *
 * Ending the engine's thread while Parakeet is reading takes the whole app
 * down (0xc0000409). A computer that cannot keep up builds a queue of unread
 * audio, and a stop used to wait behind all of it, give up, and let the
 * thread go still reading; the app then died at Stop, or later when it quit.
 * Spec 74 reached it only at the end of a whole service at 3x.
 *
 * Here the audio goes in as fast as it can be sent — minutes of it in
 * seconds — so the engine is far behind at once, and then the app is stopped,
 * and in the second test quit with the engine still running. The harness's
 * close() fails the spec if the app crashed on its way out.
 */
import { expect, test } from '@playwright/test'
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { devModels, invoke, launch, storeState, type Harness } from './helpers'
import { NVIDIA_DEFAULT, NVIDIA_MODELS } from '../../src/main/services/transcription/nvidia/install'

const WAV = '.cache/services/s01.wav'
/** Where in the recording to start: the sermon, so the engine has words to read. */
const FROM_SECONDS = 60 * 60
/** Audio sent, as fast as it goes: some minutes of reading for the engine, sent in seconds. */
const SEND_SECONDS = 600
/** And no longer than this, on a computer whose window cannot send it that fast. */
const SEND_MS = 20_000

const model = NVIDIA_MODELS.find((m) => m.id === NVIDIA_DEFAULT)
const nvidiaDir = join(devModels(), 'nvidia')
const parts = model ? ['engine', model.stream.dir, model.settle.dir] : []

test.describe.configure({ mode: 'serial', timeout: 5 * 60_000 })
test.skip(!model || parts.some((p) => !existsSync(join(nvidiaDir, p))), 'the NVIDIA engine and models are not on this machine')
test.skip(!existsSync(WAV), `${WAV} is not on this machine`)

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

/** The app, with the engine copied onto its profile and transcribing. */
async function transcribing(): Promise<Harness> {
  const h = await launch()
  for (const part of parts) cpSync(join(nvidiaDir, part), join(h.userData, 'models', 'nvidia', part), { recursive: true })
  mkdirSync(join(h.userData, 'models', 'bin'), { recursive: true })
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'local', localModel: NVIDIA_DEFAULT, microphoneId: 'no-such-microphone', language: 'en' }
  })
  await invoke(h.page, 'transcribe:start', 'local')
  const state = await storeState<{ state?: string; message?: string }>(h.page, 'transcription')
  expect(state?.state, `transcription would not start: ${state?.message ?? ''}`).not.toBe('error')
  return h
}

/** Sends the recording as fast as it goes, for `ms` at most; returns the seconds of audio sent. */
async function flood(h: Harness, ms: number): Promise<number> {
  const audio = pcmOf(WAV).subarray(FROM_SECONDS * 16_000, (FROM_SECONDS + SEND_SECONDS) * 16_000)
  const BLOCK = 16_000 * 20
  const until = Date.now() + ms
  let sent = 0
  for (let from = 0; from < audio.length && Date.now() < until; from += BLOCK) {
    const slice = audio.subarray(from, Math.min(audio.length, from + BLOCK))
    const b64 = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength).toString('base64')
    await h.page.evaluate(async (encoded) => {
      const raw = atob(encoded)
      const bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
      const samples = new Int16Array(bytes.buffer)
      const api = (window as unknown as { autosermon: Record<string, (...args: unknown[]) => Promise<unknown>> }).autosermon
      for (let at = 0; at < samples.length; at += 4000) await api['transcribe:pushAudio'](samples.slice(at, at + 4000).buffer, false)
    }, b64)
    sent += slice.length / 16_000
  }
  return sent
}

test('a stop far behind the audio comes back promptly, and the app stays up', async () => {
  const h = await transcribing()
  try {
    const sent = await flood(h, SEND_MS)
    console.log(`sent ${Math.round(sent)} s of audio`)
    // Far more than the engine can have read meanwhile, or this is not the case being tested.
    expect(sent).toBeGreaterThan(SEND_SECONDS / 2)

    const t0 = Date.now()
    await invoke(h.page, 'transcribe:stop')
    const took = Date.now() - t0
    console.log(`stop took ${took} ms`)
    // The finish wait (8 s), then the unread audio let go and the one read under way waited for.
    expect(took).toBeLessThan(20_000)

    const log = readFileSync(join(h.userData, 'logs', 'main.log'), 'utf8')
    expect(log, 'the engine was not behind at stop, so the case was not reached').toContain('behind at stop')
    expect(log, 'the stop let the engine go still reading').not.toContain('still reading at stop')
    // And while it was, the marks behind the audio said so, once (driver.ts BacklogWatch; the operator had a toast).
    expect(log.match(/nvidia: the stream is \d+\.\d s behind the room on nvidia-nemotron-parakeet\b/g)?.length, 'falling behind was not noticed').toBe(1)
    expect(await storeState<{ state?: string }>(h.page, 'transcription').then((s) => s?.state)).toBe('idle')
  } finally {
    await h.close()
  }
})

test('quitting with the engine far behind ends cleanly', async () => {
  const h = await transcribing()
  const sent = await flood(h, SEND_MS)
  console.log(`sent ${Math.round(sent)} s of audio, then quit without stopping`)
  const t0 = Date.now()
  // Throws if the app crashed on its way out.
  await h.close()
  console.log(`quit took ${Date.now() - t0} ms`)
})
