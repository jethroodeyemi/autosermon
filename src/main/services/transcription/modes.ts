/**
 * Transcription drivers — one per capture mode, all behind the same interface.
 *
 * The main process never opens a microphone. The renderer owns getUserMedia and
 * pushes either already-recognised text (browser mode, Web Speech API) or raw
 * audio through `transcribe:pushText` / `transcribe:pushAudio`. Drivers here
 * receive audio already normalised to **16 kHz mono signed 16-bit little-endian
 * PCM** (index.ts resamples from `settings.transcription.sampleRate`), and every
 * driver funnels its results through a single `emitLine` callback so session
 * bookkeeping has one entry point.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { examineWindow, looksInvented } from './voice-gate'
import { LocalServer, serverBesideCli, audioContextFor, type Hypothesis } from './local-server'
import { log } from '../../log'
import { Agreement, joinWords, wordKey, type Word } from './agreement'
import { buildVocabulary } from './vocabulary'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { safeStorage } from 'electron'
import { unzipSync } from 'fflate'
import WebSocket, { type RawData } from 'ws'
import type { ServiceContext } from '../../context'
import type { TranscriptionMode, TranscriptionState } from '../../../shared/types'

/* ------------------------------------------------------------------ audio */

export const TARGET_RATE = 16_000

/** Root-mean-square of a signed-16 PCM buffer, scaled to a 0..1 meter value. */
export const pcm16Rms = (pcm: Buffer): number => {
  const samples = Math.floor(pcm.length / 2)
  if (samples === 0) return 0
  let sum = 0
  for (let i = 0; i < samples; i++) {
    const s = pcm.readInt16LE(i * 2) / 32768
    sum += s * s
  }
  // A sermon mic sits around -30 dBFS; scale so normal speech lands mid-meter.
  return Math.min(1, Math.sqrt(sum / samples) * 4)
}

/** 44-byte canonical WAV header wrapped around raw PCM. */
export const wavFromPcm16 = (pcm: Buffer, rate = TARGET_RATE): Buffer => {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/**
 * Find a low-energy cut point near the end of a buffer so a Whisper window does
 * not slice a word in half. Returns a sample-aligned byte offset.
 */
const quietCut = (pcm: Buffer, searchFromByte: number): number => {
  const frame = Math.floor((TARGET_RATE * 2 * 0.06) / 2) * 2 // 60 ms, sample aligned
  const start = Math.max(0, Math.floor(searchFromByte / 2) * 2)
  let bestAt = pcm.length
  let bestRms = Infinity
  for (let off = start; off + frame <= pcm.length; off += frame) {
    const rms = pcm16Rms(pcm.subarray(off, off + frame))
    if (rms < bestRms) {
      bestRms = rms
      bestAt = off + frame
    }
  }
  return bestRms < 0.05 ? bestAt : pcm.length
}

/**
 * The quietest point inside a bounded band, which always yields a cut.
 *
 * `quietCut` above takes a lower bound and scans to the end of the buffer, and
 * its caller then rejects any cut landing before its target. That combination
 * never terminates early: a speaker who pauses slightly before the target
 * leaves the quietest frame permanently below it, so the candidate is rejected
 * on every pass and the window runs to its hard cap regardless — which is
 * where most of the local driver's delay came from.
 *
 * Bounding the search above by the target instead means whatever it finds is
 * already a window of usable length, so it can simply be taken.
 */
const bandCut = (pcm: Buffer, fromByte: number, toByte: number): number => {
  const frame = Math.floor((TARGET_RATE * 2 * 0.06) / 2) * 2
  const start = Math.max(0, Math.floor(fromByte / 2) * 2)
  const end = Math.min(pcm.length, Math.floor(toByte / 2) * 2)
  let bestAt = end
  let bestRms = Infinity
  for (let off = start; off + frame <= end; off += frame) {
    const rms = pcm16Rms(pcm.subarray(off, off + frame))
    if (rms < bestRms) {
      bestRms = rms
      bestAt = off + frame
    }
  }
  return bestAt > 0 ? bestAt : end
}

/**
 * Whisper's runaway-repetition failure, which small windows provoke.
 *
 * Given a fragment with no clear ending it can emit the same few words until
 * it hits the token limit — one measured window turned "and which is to come"
 * into forty-four copies of itself. A line like that is not a transcript and
 * must never reach the operator, let alone the verse detector.
 */
export const isRepetitionLoop = (text: string): boolean => {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length < 24) return false
  for (let span = 1; span <= 8; span += 1) {
    const tail = words.slice(-span).join(' ')
    let hits = 0
    for (let at = words.length - span; at >= 0; at -= span) {
      if (words.slice(at, at + span).join(' ') !== tail) break
      hits += 1
    }
    if (hits >= 4) return true
  }
  return false
}

/* ---------------------------------------------------------------- secrets */

export type SecretProvider = 'deepgram' | 'assemblyai' | 'openai' | 'groq' | 'cloud' | 'gemini'

interface SecretsLike {
  get?: (provider: string) => string | null | undefined | Promise<string | null | undefined>
}

const ENV_KEYS: Record<SecretProvider, string> = {
  deepgram: 'DEEPGRAM_API_KEY',
  assemblyai: 'ASSEMBLYAI_API_KEY',
  openai: 'OPENAI_API_KEY',
  groq: 'GROQ_API_KEY',
  cloud: 'AUTOSERMON_API_KEY',
  gemini: 'GEMINI_API_KEY'
}

/**
 * The settings service publishes `ctx.services.secrets`, which is not part of
 * the frozen `Services` interface, so it is duck-typed here. Disk and env
 * lookups cover a cold start where settings has not registered yet.
 */
const secretsService = (ctx: ServiceContext): SecretsLike | null => {
  const bag = ctx.services as unknown as Record<string, unknown>
  const svc = bag.secrets
  if (svc && typeof svc === 'object' && typeof (svc as SecretsLike).get === 'function') {
    return svc as SecretsLike
  }
  return null
}

const decodeSecret = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value) return null
  // safeStorage ciphertext is persisted base64; a plain key simply fails to
  // decrypt, in which case it is used as-is.
  if (value.length > 40 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    try {
      if (safeStorage.isEncryptionAvailable()) {
        const text = safeStorage.decryptString(Buffer.from(value, 'base64')).trim()
        if (text) return text
      }
    } catch {
      /* not ciphertext */
    }
  }
  return value
}

const readSecretFile = async (ctx: ServiceContext, provider: SecretProvider): Promise<string | null> => {
  try {
    const raw = await fs.readFile(path.join(ctx.paths.root, 'secrets.json'), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const top = parsed as Record<string, unknown>
    const nested = top.providers
    const bag = nested && typeof nested === 'object' ? (nested as Record<string, unknown>) : top
    return decodeSecret(bag[provider])
  } catch {
    return null
  }
}

export const resolveApiKey = async (
  ctx: ServiceContext,
  provider: SecretProvider
): Promise<string | null> => {
  const svc = secretsService(ctx)
  if (svc?.get) {
    try {
      const value = await svc.get(provider)
      if (typeof value === 'string' && value.trim()) return value.trim()
    } catch {
      /* fall through to disk */
    }
  }
  const fromDisk = await readSecretFile(ctx, provider)
  if (fromDisk) return fromDisk
  const env = process.env[ENV_KEYS[provider]]
  return env && env.trim() ? env.trim() : null
}

/* ------------------------------------------------------------- interface */

export interface DriverHost {
  ctx: ServiceContext
  /**
   * An ASR result: interim results replace, finals commit.
   *
   * `atSeconds` is when the words were spoken, measured from the start of
   * capture. A driver that batches — every local and cloud window does —
   * finishes well after the audio it describes, so without this the whole
   * transcript was stamped with the times whisper happened to return, and a
   * line about the opening prayer carried the timestamp of the sermon.
   */
  emitLine: (text: string, final: boolean, atSeconds?: number) => void
  /** Driver-level lifecycle changes (connected, dropped, failed). */
  setState: (state: TranscriptionState, message?: string) => void
  /**
   * What the last window of audio sounded like, whether or not it became words.
   *
   * The gate already has to decide this to know whether to transcribe at all,
   * and it is the only direct measurement anybody has of whether the room is
   * singing or talking — a physical property of the sound, not a guess from
   * what the recogniser made of it. Thrown away, the service director had to
   * infer singing from lyrics matching, which matches a little of anything and
   * so kept voting for the segment it was already in. Reported, a service that
   * has stopped singing says so within seconds.
   */
  onSound?: (sound: { voiced: boolean; speech: boolean; atSeconds?: number }) => void
}

export interface TranscriptionDriver {
  readonly mode: TranscriptionMode
  /** True when the renderer should stream audio to this driver. */
  readonly wantsAudio: boolean
  start: () => Promise<void>
  stop: () => Promise<void>
  /** 16 kHz mono signed-16 PCM. `final` flushes any pending buffer. */
  pushAudio: (pcm: Buffer, final: boolean) => void
  pushText: (text: string, final: boolean) => void
}

/** Thrown by start() when a mode cannot run; the message reaches the user. */
export class DriverStartError extends Error {
  /**
   * True when the mode is unusable for a reason a different mode can solve —
   * no subscription, spent minutes, no key. The factory degrades instead of
   * refusing, because a service in progress must not lose its captions.
   */
  readonly degradable: boolean

  constructor(message: string, degradable = false) {
    super(message)
    this.name = 'DriverStartError'
    this.degradable = degradable
  }
}

const asText = (data: RawData): string => {
  if (typeof data === 'string') return data
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  return Buffer.from(data as ArrayBuffer).toString('utf8')
}

const readString = (bag: Record<string, unknown>, key: string): string =>
  typeof bag[key] === 'string' ? (bag[key] as string) : ''

const parseJson = (text: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/* ------------------------------------------------- reconnecting socket base */

abstract class SocketDriver implements TranscriptionDriver {
  abstract readonly mode: TranscriptionMode
  readonly wantsAudio: boolean = true

  protected ws: WebSocket | null = null
  protected running = false
  private attempt = 0
  private retry: NodeJS.Timeout | null = null
  private warnedDropped = false

  constructor(protected readonly host: DriverHost) {}

  protected abstract open(): Promise<WebSocket>
  protected abstract onMessage(data: RawData): void
  /** Provider-specific graceful shutdown frame. */
  protected abstract closeFrame(ws: WebSocket): void

  protected onOpen(): void {
    /* optional hook */
  }

  async start(): Promise<void> {
    this.running = true
    this.attempt = 0
    await this.connect(true)
  }

  private async connect(first: boolean): Promise<void> {
    if (!this.running) return
    let ws: WebSocket
    try {
      ws = await this.open()
    } catch (err) {
      if (first) throw new DriverStartError(err instanceof Error ? err.message : String(err))
      this.scheduleRetry()
      return
    }

    const opened = new Promise<void>((resolve, reject) => {
      const onOpen = (): void => {
        ws.off('error', onError)
        resolve()
      }
      const onError = (err: Error): void => {
        ws.off('open', onOpen)
        reject(err)
      }
      ws.once('open', onOpen)
      ws.once('error', onError)
    })

    try {
      await opened
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      try {
        ws.terminate()
      } catch {
        /* already gone */
      }
      if (first) throw new DriverStartError(message)
      this.scheduleRetry()
      return
    }

    this.ws = ws
    this.attempt = 0
    this.warnedDropped = false
    this.host.setState('listening')
    this.onOpen()

    ws.on('message', (data: RawData) => this.onMessage(data))
    ws.on('error', (err: Error) => {
      if (this.running) this.host.setState('listening', err.message)
    })
    ws.on('close', () => {
      if (this.ws === ws) this.ws = null
      if (!this.running) return
      if (!this.warnedDropped) {
        this.warnedDropped = true
        this.host.ctx.toast('warn', 'Transcription connection dropped — reconnecting.')
      }
      this.scheduleRetry()
    })
  }

  private scheduleRetry(): void {
    if (!this.running || this.retry) return
    const delay = Math.min(10_000, 1000 * 2 ** this.attempt++)
    this.retry = setTimeout(() => {
      this.retry = null
      void this.connect(false)
    }, delay)
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.retry) {
      clearTimeout(this.retry)
      this.retry = null
    }
    const ws = this.ws
    this.ws = null
    if (!ws) return
    try {
      if (ws.readyState === WebSocket.OPEN) {
        this.closeFrame(ws)
        // Give the provider a moment to return the tail of the utterance.
        await Promise.race([once(ws, 'close'), new Promise((r) => setTimeout(r, 1200))])
      }
    } catch {
      /* closing is best effort */
    }
    try {
      ws.terminate()
    } catch {
      /* already gone */
    }
  }

  protected send(payload: Buffer | string): void {
    const ws = this.ws
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(payload)
  }

  abstract pushAudio(pcm: Buffer, final: boolean): void

  pushText(text: string, final: boolean): void {
    // Lets a renderer running the Web Speech API supplement a cloud socket.
    this.host.emitLine(text, final)
  }
}

/* -------------------------------------------------------- deepgram driver */

class DeepgramDriver extends SocketDriver {
  readonly mode: TranscriptionMode = 'cloud'
  private keepAlive: NodeJS.Timeout | null = null

  constructor(
    host: DriverHost,
    private readonly key: string
  ) {
    super(host)
  }

  protected async open(): Promise<WebSocket> {
    const s = this.host.ctx.settings().transcription
    const params = new URLSearchParams({
      model: 'nova-2',
      punctuate: s.punctuation ? 'true' : 'false',
      smart_format: s.punctuation ? 'true' : 'false',
      interim_results: 'true',
      encoding: 'linear16',
      sample_rate: String(TARGET_RATE),
      channels: '1',
      endpointing: '400',
      language: s.language || 'en'
    })
    return new WebSocket(`wss://api.deepgram.com/v1/listen?${params.toString()}`, {
      headers: { Authorization: `Token ${this.key}` }
    })
  }

  protected onOpen(): void {
    if (this.keepAlive) clearInterval(this.keepAlive)
    this.keepAlive = setInterval(() => this.send(JSON.stringify({ type: 'KeepAlive' })), 8000)
  }

  protected onMessage(data: RawData): void {
    const msg = parseJson(asText(data))
    if (!msg) return
    if (readString(msg, 'type') === 'Error' || typeof msg.error === 'string') {
      const detail = readString(msg, 'description') || readString(msg, 'error') || 'Deepgram error'
      this.host.setState('listening', detail)
      return
    }
    const channel = msg.channel
    if (!channel || typeof channel !== 'object') return
    const alts = (channel as Record<string, unknown>).alternatives
    if (!Array.isArray(alts) || alts.length === 0) return
    const first: unknown = alts[0]
    if (!first || typeof first !== 'object') return
    const transcript = readString(first as Record<string, unknown>, 'transcript').trim()
    if (!transcript) return
    this.host.emitLine(transcript, msg.is_final === true)
  }

  protected closeFrame(ws: WebSocket): void {
    ws.send(JSON.stringify({ type: 'CloseStream' }))
  }

  pushAudio(pcm: Buffer): void {
    if (pcm.length) this.send(pcm)
  }

  async stop(): Promise<void> {
    if (this.keepAlive) {
      clearInterval(this.keepAlive)
      this.keepAlive = null
    }
    await super.stop()
  }
}

/* ------------------------------------------------------ assemblyai driver */

class AssemblyAiDriver extends SocketDriver {
  readonly mode: TranscriptionMode = 'cloud'
  private pending: Buffer[] = []
  private pendingBytes = 0
  /** AssemblyAI accepts 100–2000 ms per frame; 250 ms keeps latency low. */
  private readonly frameBytes = TARGET_RATE * 2 * 0.25

  constructor(
    host: DriverHost,
    private readonly key: string
  ) {
    super(host)
  }

  protected async open(): Promise<WebSocket> {
    const params = new URLSearchParams({ sample_rate: String(TARGET_RATE) })
    /*
     * Settings says "ask the provider for punctuation where it supports it".
     * AssemblyAI does, and this was the one provider that supported it and
     * was never asked — so the switch did nothing for a church using it.
     */
    if (!this.host.ctx.settings().transcription.punctuation) {
      params.set('punctuate', 'false')
      params.set('format_text', 'false')
    }
    return new WebSocket(`wss://api.assemblyai.com/v2/realtime/ws?${params.toString()}`, {
      headers: { Authorization: this.key }
    })
  }

  protected onMessage(data: RawData): void {
    const msg = parseJson(asText(data))
    if (!msg) return
    if (typeof msg.error === 'string') {
      this.host.setState('listening', msg.error)
      return
    }
    const kind = readString(msg, 'message_type')
    if (kind !== 'PartialTranscript' && kind !== 'FinalTranscript') return
    const text = readString(msg, 'text').trim()
    if (!text) return
    this.host.emitLine(text, kind === 'FinalTranscript')
  }

  protected closeFrame(ws: WebSocket): void {
    ws.send(JSON.stringify({ terminate_session: true }))
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (pcm.length) {
      this.pending.push(pcm)
      this.pendingBytes += pcm.length
    }
    if (this.pendingBytes < this.frameBytes && !final) return
    const frame = Buffer.concat(this.pending, this.pendingBytes)
    this.pending = []
    this.pendingBytes = 0
    if (frame.length) this.send(JSON.stringify({ audio_data: frame.toString('base64') }))
  }
}

/* ------------------------------------------- whisper over HTTP (openai/groq) */

interface WhisperEndpoint {
  url: string
  model: string
  auth: string
}

/**
 * Buffers a window of audio and posts it to a Whisper-compatible
 * `/v1/audio/transcriptions` endpoint. Windows are cut on a quiet frame so words
 * are not sliced, and requests are serialised so lines stay in spoken order.
 */
/**
 * A cloud transcriber that takes whole windows of audio over HTTP.
 *
 * Every hosted recogniser here is request/response rather than streaming, so
 * they all need the same thing: buffer to a natural pause, post the window,
 * emit what came back, and drop audio rather than fall behind the room. Only
 * the request differs, which is what subclasses supply.
 */
abstract class BatchHttpDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'cloud'
  readonly wantsAudio = true

  private buffer: Buffer[] = []
  private bytes = 0
  private inflight: Promise<void> = Promise.resolve()
  private queued = 0
  private running = false
  private warnedBacklog = false

  private readonly minBytes = TARGET_RATE * 2 * 4 // ~4 s
  private readonly maxBytes = TARGET_RATE * 2 * 9 // hard cut

  constructor(protected readonly host: DriverHost) {}

  /** One window, as a WAV. Returns the words, or throws with a reason. */
  protected abstract send(wav: Buffer): Promise<string>

  async start(): Promise<void> {
    this.running = true
    this.buffer = []
    this.bytes = 0
    this.host.setState('listening')
  }

  async stop(): Promise<void> {
    this.running = false
    this.flush(true)
    await this.inflight
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (!this.running && !final) return
    if (pcm.length) {
      this.buffer.push(pcm)
      this.bytes += pcm.length
    }
    if (final) {
      this.flush(true)
      return
    }
    if (this.bytes >= this.minBytes) this.flush(false)
  }

  pushText(text: string, final: boolean): void {
    this.host.emitLine(text, final)
  }

  private flush(force: boolean): void {
    if (this.bytes === 0) return
    const joined = Buffer.concat(this.buffer, this.bytes)
    let cut = joined.length
    if (!force) {
      cut =
        joined.length >= this.maxBytes
          ? joined.length
          : quietCut(joined, this.minBytes - TARGET_RATE * 2)
      if (cut < this.minBytes && joined.length < this.maxBytes) {
        // Still mid-word — wait for more audio rather than clipping a sentence.
        this.buffer = [joined]
        this.bytes = joined.length
        return
      }
    }
    const window = Buffer.from(joined.subarray(0, cut))
    const rest = joined.subarray(cut)
    this.buffer = rest.length ? [Buffer.from(rest)] : []
    this.bytes = rest.length

    if (this.queued >= 3) {
      if (!this.warnedBacklog) {
        this.warnedBacklog = true
        this.host.ctx.toast('warn', 'Transcription is falling behind — dropping audio to catch up.')
      }
      return
    }
    this.queued++
    this.inflight = this.inflight
      .then(() => this.transcribe(window))
      .catch(() => undefined)
      .finally(() => {
        this.queued--
      })
  }

  private async transcribe(pcm: Buffer): Promise<void> {
    // Silence — do not spend a request on it, and do not invite the invented
    // sentence a hosted model returns for one either.
    const verdict = examineWindow(pcm)
    this.host.onSound?.({ voiced: verdict.reason === 'voiced', speech: verdict.reason === 'speech' })
    if (!verdict.speech) return
    try {
      const text = (await this.send(wavFromPcm16(pcm))).trim()
      if (text) this.host.emitLine(text, true)
    } catch (err) {
      this.host.setState('listening', err instanceof Error ? err.message : String(err))
    }
  }
}

/** OpenAI-shaped `/audio/transcriptions`: OpenAI, Groq and AutoSermon Cloud. */
class WhisperHttpDriver extends BatchHttpDriver {
  constructor(
    host: DriverHost,
    private readonly endpoint: WhisperEndpoint
  ) {
    super(host)
  }

  protected async send(wav: Buffer): Promise<string> {
    // Copy into a plain Uint8Array: a Buffer may sit on a SharedArrayBuffer,
    // which Blob does not accept.
    const bytes = new Uint8Array(wav.byteLength)
    bytes.set(wav)
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav')
    form.append('model', this.endpoint.model)
    form.append('response_format', 'json')
    form.append('temperature', '0')
    const lang = this.host.ctx.settings().transcription.language
    if (lang) form.append('language', lang)
    const res = await fetch(this.endpoint.url, {
      method: 'POST',
      headers: { Authorization: this.endpoint.auth },
      body: form
    })
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200)
      throw new Error(`Transcription request failed (${res.status}): ${detail}`)
    }
    const body = parseJson(await res.text())
    return body ? readString(body, 'text') : ''
  }
}

/* ---------------------------------------------------------- gemini driver */

/** Gemini models that accept audio and are quick enough to run live. */
const GEMINI_STT_MODEL = 'gemini-2.5-flash'

/**
 * Google Gemini, which transcribes through its ordinary generateContent call.
 *
 * There is no `/audio/transcriptions` here — the audio goes in as an inline
 * part alongside a prompt, and the transcript comes back as the reply. That
 * is the whole reason Gemini was missing from this list: the other hosted
 * recognisers are either OpenAI-shaped multipart or a streaming socket, and
 * this is neither.
 *
 * Being a general model rather than a recogniser, it will happily answer
 * *about* the audio if it is not told firmly enough not to, so the prompt is
 * explicit and anything that comes back looking like commentary is dropped.
 */
class GeminiDriver extends BatchHttpDriver {
  constructor(
    host: DriverHost,
    private readonly key: string,
    private readonly baseUrl: string,
    private readonly model: string
  ) {
    super(host)
  }

  private prompt(): string {
    const lang = this.host.ctx.settings().transcription.language
    return [
      'Transcribe the speech in this audio exactly as spoken.',
      lang ? `The speaker is using ${lang}.` : '',
      'Reply with the transcript and nothing else: no preamble, no speaker labels,',
      'no timestamps, no quotation marks, no notes about audio quality.',
      'If there is no intelligible speech, reply with an empty message.'
    ]
      .filter(Boolean)
      .join(' ')
  }

  protected async send(wav: Buffer): Promise<string> {
    const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.key)}`
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: this.prompt() },
              { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } }
            ]
          }
        ],
        generationConfig: {
          temperature: 0,
          /*
           * 2.5 is a thinking model and reasoning tokens come out of the same
           * budget as the reply, so a transcript can be truncated to nothing
           * by deliberation nobody asked for. Transcribing needs none, and
           * turning it off takes a second or more off every window.
           */
          thinkingConfig: { thinkingBudget: 0 }
        }
      })
    })
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200)
      throw new Error(`Gemini transcription failed (${res.status}): ${detail}`)
    }
    const body = parseJson(await res.text())
    if (!body) return ''
    const bag = (value: unknown): Record<string, unknown> | null =>
      typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
    const candidates = Array.isArray(body.candidates) ? body.candidates : []
    const content = bag(bag(candidates[0])?.content)
    const parts = content && Array.isArray(content.parts) ? content.parts : []
    const text = parts
      .map((part) => {
        const record = bag(part)
        return record && typeof record.text === 'string' ? record.text : ''
      })
      .join(' ')
    return geminiTranscript(text)
  }
}

/**
 * What the model said, reduced to what the preacher said.
 *
 * A recogniser returns speech or nothing; a chat model can also return an
 * apology, a description of the recording, or the transcript wrapped in
 * quotes. None of that belongs in a sermon transcript, and "There is no
 * speech in this audio." reaching the verse detector is worse than silence.
 */
export const geminiTranscript = (raw: string): string => {
  let text = raw.replace(/\s+/g, ' ').trim()
  // Fenced or quoted replies.
  text = text.replace(/^```[a-z]*\s*/i, '').replace(/```$/, '').trim()
  if (text.length > 1 && /^["'\u201c\u2018]/.test(text) && /["'\u201d\u2019]$/.test(text)) {
    text = text.slice(1, -1).trim()
  }
  if (!text) return ''
  const lower = text.toLowerCase()
  const commentary = [
    'no speech',
    'no intelligible',
    'no audible',
    'there is no',
    "i can't",
    'i cannot',
    "i'm unable",
    'unable to',
    'the audio',
    'this audio',
    'the recording',
    'sorry'
  ]
  if (commentary.some((phrase) => lower.startsWith(phrase))) return ''
  return text
}

/* ---------------------------------------------------------- remote driver */

/** Consumes another AutoSermon instance's transcript stream. */
class RemoteDriver extends SocketDriver {
  readonly mode: TranscriptionMode = 'remote'
  readonly wantsAudio = false

  constructor(
    host: DriverHost,
    private readonly url: string
  ) {
    super(host)
  }

  protected async open(): Promise<WebSocket> {
    return new WebSocket(this.url)
  }

  protected onMessage(data: RawData): void {
    const text = asText(data)
    const msg = parseJson(text)
    if (!msg) {
      const plain = text.trim()
      if (plain) this.host.emitLine(plain, true)
      return
    }
    // Accept both the MainEvent envelope and a bare {text, final} frame.
    const line = msg.line
    if (line && typeof line === 'object') {
      const bag = line as Record<string, unknown>
      const value = readString(bag, 'text').trim()
      if (value) this.host.emitLine(value, bag.final !== false)
      return
    }
    const value = (readString(msg, 'text') || readString(msg, 'transcript')).trim()
    if (!value) return
    const stated = msg.final === true || msg.is_final === true
    const unstated = msg.final === undefined && msg.is_final === undefined
    this.host.emitLine(value, stated || unstated)
  }

  protected closeFrame(): void {
    /* nothing to negotiate — the remote just streams */
  }

  pushAudio(): void {
    /* the remote instance captures its own audio */
  }
}

/** http(s):// and bare hosts are accepted; everything lands on /transcribe. */
export const remoteWsUrl = (raw: string): string => {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  let base = trimmed
  if (/^https:\/\//i.test(base)) base = `wss://${base.slice(8)}`
  else if (/^http:\/\//i.test(base)) base = `ws://${base.slice(7)}`
  else if (!/^wss?:\/\//i.test(base)) base = `ws://${base}`
  return /\/transcribe$/i.test(base) ? base : `${base}/transcribe`
}

/* ----------------------------------------------------------- local models */

interface LocalModelDef {
  id: string
  name: string
  file: string
  size: number
  url: string
}

const MB = 1024 * 1024

export const LOCAL_MODELS: LocalModelDef[] = [
  {
    id: 'whisper-tiny.en',
    name: 'Tiny (English) — fastest',
    file: 'ggml-tiny.en.bin',
    size: 75 * MB,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin'
  },
  {
    id: 'whisper-base.en',
    name: 'Base (English) — quick, misses names',
    file: 'ggml-base.en.bin',
    size: 142 * MB,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin'
  },
  {
    /*
     * Recommended, on the evidence of a real service rather than a preference.
     *
     * Measured over thirty-seven minutes of a recorded Sunday service — a full
     * congregation, a room, an accent — against a reference transcript from a
     * different recogniser: Base got 20.1% of words wrong and Small 7.3%. That
     * gap is not cosmetic. The word Base lost most often was the book name:
     * "Psalm" appears twice in Small's transcript of that service and not once
     * in Base's, so the reference the preacher read was never findable at all.
     *
     * It costs about a second per three-second window on a mid-range laptop,
     * which is comfortably inside real time.
     */
    id: 'whisper-small.en',
    name: 'Small (English) — accurate on most computers',
    file: 'ggml-small.en.bin',
    size: 466 * MB,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin'
  },
  {
    id: 'whisper-medium.en',
    name: 'Medium (English) — most accurate',
    file: 'ggml-medium.en.bin',
    size: 1536 * MB,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.en.bin'
  }
]

/**
 * The model this computer can hold and keep up with.
 *
 * Measured on a Ryzen 9 laptop with sixteen gigabytes and no graphics card,
 * on a real sermon: medium.en could only keep up when held to four-second
 * buffers, and at that length it read worse than small.en given twelve. A
 * bigger model shown a fragment loses to a smaller one shown the sentence.
 * So on a processor alone, Small; Medium on a desktop with the cores to
 * decode it whole, and — once the engine can use one — on a graphics chip.
 * Base only where there is not room for Small.
 */
export const recommendedLocalModel = (): string => {
  const gb = os.totalmem() / 1024 ** 3
  const threads = os.cpus().length
  if (gb >= 16 && threads >= 16) return 'whisper-medium.en'
  if (gb >= 6) return 'whisper-small.en'
  return 'whisper-base.en'
}

const modelPath = (ctx: ServiceContext, def: LocalModelDef): string =>
  path.join(ctx.paths.models, def.file)

const fileSize = async (file: string): Promise<number> => {
  try {
    const stat = await fs.stat(file)
    return stat.isFile() ? stat.size : 0
  } catch {
    return 0
  }
}

/** A partial download must not look installed, so allow only a small shortfall. */
const sizeLooksComplete = (actual: number, expected: number): boolean =>
  actual > 0 && actual >= expected * 0.85

export const listLocalModels = async (
  ctx: ServiceContext
): Promise<Array<{ id: string; name: string; size: number; installed: boolean; recommended: boolean }>> => {
  const recommended = recommendedLocalModel()
  return Promise.all(
    LOCAL_MODELS.map(async (def) => ({
      id: def.id,
      name: def.name,
      size: def.size,
      installed: sizeLooksComplete(await fileSize(modelPath(ctx, def)), def.size),
      recommended: def.id === recommended
    }))
  )
}

/** How long one window of audio takes this model, on this computer. */
export interface ModelSpeed {
  /** Milliseconds to transcribe `seconds` of audio. */
  ms: number
  /** How much audio was timed; older records lack it and were three seconds. */
  seconds?: number
  /** Audio seconds processed per second of wall clock. Above 1 keeps up. */
  ratio: number
  measuredAt: number
}

/**
 * How much audio the speed check times.
 *
 * Ten seconds, because that is about what the live driver's buffer holds
 * once it has settled a sentence and trimmed behind it — the size a pass
 * actually costs during a sermon. The old three-second figure described a
 * window the driver no longer uses.
 */
export const WINDOW_SECONDS = 10

/**
 * Speech-shaped noise, because the encoder cost is what is being measured.
 *
 * A pure tone decodes to almost no tokens and flatters a slow model; babble
 * across the vocal range gives the decoder something to do, so the number
 * resembles a real window rather than the best case.
 */
const benchmarkPcm = (): Buffer => {
  const samples = TARGET_RATE * WINDOW_SECONDS
  const pcm = Buffer.alloc(samples * 2)
  let carry = 0
  for (let i = 0; i < samples; i += 1) {
    const t = i / TARGET_RATE
    const f0 = 120 + 40 * Math.sin(2 * Math.PI * 2.7 * t)
    let v = 0
    for (let h = 1; h <= 14; h += 1) v += Math.sin(2 * Math.PI * f0 * h * t) / h
    carry = 0.97 * carry + 0.03 * (Math.random() * 2 - 1)
    v = v * 0.22 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 3.1 * t)) + carry * 0.05
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 20000))), i * 2)
  }
  return pcm
}

/**
 * How fast a model runs here, measured rather than guessed.
 *
 * The picker offers Medium as "most accurate" with nothing to say that it
 * cannot run live: measured on a sixteen-core desktop it takes nine seconds to
 * transcribe three, so the driver drops two windows in every three and the
 * transcript arrives in pieces. That is indistinguishable from a bad model
 * unless somebody says so.
 */
export const benchmarkLocalModel = async (
  ctx: ServiceContext,
  id: string
): Promise<{ ok: true; speed: ModelSpeed } | { ok: false; error: string }> => {
  const def = LOCAL_MODELS.find((m) => m.id === id)
  if (!def) return { ok: false, error: 'That model is not one AutoSermon offers.' }
  const model = modelPath(ctx, def)
  if (!sizeLooksComplete(await fileSize(model), def.size)) {
    return { ok: false, error: 'Install the model before checking its speed.' }
  }
  const engine = await localEngine(ctx)
  if (!engine.path) {
    return { ok: false, error: 'The speech engine is not installed yet.' }
  }
  const threads = Math.max(2, Math.min(8, os.cpus().length - 1))

  /*
   * Timed the way the driver runs it.
   *
   * With a resident engine a window costs about a quarter of what it does when
   * the model is loaded afresh each time, so timing the command line tool
   * would condemn models that run live perfectly well.
   */
  const serverBinary = serverBesideCli(engine.path)
  if (existsSync(serverBinary)) {
    const server = new LocalServer({
      binary: serverBinary,
      model,
      threads,
      language: ctx.settings().transcription.language || 'en'
    })
    try {
      if (await server.start()) {
        const wav = wavFromPcm16(benchmarkPcm())
        const opts = {
          audioCtx: audioContextFor(WINDOW_SECONDS),
          beamSize: Math.max(1, ctx.settings().transcription.beamSize || 5)
        }
        // Once to warm anything lazy, then the measurement.
        await server.transcribe(wav, opts)
        const started = Date.now()
        await server.transcribe(wav, opts)
        const ms = Math.max(1, Date.now() - started)
        return {
          ok: true,
          speed: { ms, seconds: WINDOW_SECONDS, ratio: (WINDOW_SECONDS * 1000) / ms, measuredAt: Date.now() }
        }
      }
    } catch {
      // Fall through and time the command line tool instead.
    } finally {
      await server.stop()
    }
  }

  const file = path.join(os.tmpdir(), `autosermon-bench-${Date.now()}.wav`)
  try {
    await fs.writeFile(file, wavFromPcm16(benchmarkPcm()))
    const args = [
      '-m',
      model,
      '-f',
      file,
      '-nt',
      '-np',
      '-l',
      ctx.settings().transcription.language || 'en',
      '-t',
      String(threads),
      '-bs',
      String(Math.max(1, ctx.settings().transcription.beamSize || 5)),
      '-ac',
      String(audioContextFor(WINDOW_SECONDS))
    ]
    const started = Date.now()
    const child = spawn(engine.path, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    child.stderr?.resume()
    const watchdog = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }, 120_000)
    watchdog.unref?.()
    const code = await new Promise<number>((resolve) => {
      child.on('error', () => resolve(-1))
      child.on('exit', (value) => resolve(value ?? -1))
    }).finally(() => clearTimeout(watchdog))
    if (code !== 0) return { ok: false, error: `The engine exited with code ${code}.` }

    const ms = Math.max(1, Date.now() - started)
    return {
      ok: true,
      speed: { ms, seconds: WINDOW_SECONDS, ratio: (WINDOW_SECONDS * 1000) / ms, measuredAt: Date.now() }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    await fs.rm(file, { force: true }).catch(() => undefined)
  }
}

let installing: string | null = null

/**
 * Streams a URL to a file, reporting progress, and leaves nothing behind on
 * failure.
 *
 * Lifted out of installLocalModel so the engine install can use it too.
 * Deliberately does NOT take the `installing` mutex — the engine is fetched
 * from inside the model install, and a mutex-taking helper would refuse
 * itself.
 */
const downloadToFile = async (
  ctx: ServiceContext,
  what: { label: string; url: string; expectedBytes: number },
  dest: string
): Promise<{ ok: boolean; error?: string }> => {
  const part = `${dest}.part`
  try {
    ctx.toast('info', `Downloading ${what.label}…`)
    const res = await fetch(what.url)
    if (!res.ok || !res.body) {
      const error = `Download failed (${res.status} ${res.statusText}).`
      return { ok: false, error }
    }
    const total = Number(res.headers.get('content-length') ?? 0) || what.expectedBytes
    const out = createWriteStream(part)
    const reader = res.body.getReader()
    let seen = 0
    let lastPct = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      seen += chunk.length
      if (!out.write(chunk)) await once(out, 'drain')
      const pct = Math.floor((seen / total) * 100)
      if (pct >= lastPct + 25 && pct < 100) {
        lastPct = pct - (pct % 25)
        ctx.toast('info', `${what.label}: ${lastPct}%`)
      }
    }
    out.end()
    await once(out, 'finish')

    const actual = await fileSize(part)
    if (what.expectedBytes > 0 && !sizeLooksComplete(actual, what.expectedBytes)) {
      await fs.rm(part, { force: true })
      return {
        ok: false,
        error: `Download was incomplete (${Math.round(actual / MB)} MB of about ${Math.round(what.expectedBytes / MB)} MB). Check the connection and try again.`
      }
    }
    await fs.rename(part, dest)
    return { ok: true }
  } catch (err) {
    await fs.rm(part, { force: true }).catch(() => undefined)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const installLocalModel = async (
  ctx: ServiceContext,
  id: string
): Promise<{ ok: boolean; error?: string }> => {
  const def = LOCAL_MODELS.find((m) => m.id === id)
  if (!def) return { ok: false, error: `Unknown speech model "${id}".` }
  if (installing) {
    return { ok: false, error: `Already downloading ${installing}. Wait for it to finish.` }
  }

  const target = modelPath(ctx, def)
  if (sizeLooksComplete(await fileSize(target), def.size)) return { ok: true }

  installing = def.name
  try {
    await fs.mkdir(ctx.paths.models, { recursive: true })

    /*
     * The engine comes with the first model.
     *
     * A model on its own cannot transcribe, and an operator who has just
     * waited for 142 MB should not then be told to go and find a program on
     * the internet. This runs first, so the wait is one wait — and its
     * failure is reported ALONGSIDE the model result, never instead of it: a
     * platform with no published build still gets its model.
     */
    let engineNote: string | undefined
    if (!(await findLocalBinary(ctx))) {
      const engine = await installLocalEngine(ctx)
      if (!engine.ok) engineNote = engine.error
    }

    const done = await downloadToFile(ctx, { label: def.name, url: def.url, expectedBytes: def.size }, target)
    if (!done.ok) {
      ctx.toast('error', `Could not install ${def.name}: ${done.error ?? 'the download failed.'}`)
      return done
    }
    ctx.toast('success', `${def.name} installed.`)
    if (engineNote) ctx.toast('warn', engineNote)
    return { ok: true, error: engineNote }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    ctx.toast('error', `Could not install ${def.name}: ${message}`)
    return { ok: false, error: message }
  } finally {
    installing = null
  }
}


/* ------------------------------------------------------- the speech engine */

/**
 * Where the engine comes from.
 *
 * AutoSermon downloads the whisper models but does not ship the program that
 * reads them, so it fetches one from the whisper.cpp project's own releases
 * the first time a model is installed. The tag is pinned: an asset list that
 * moves under the app is an install that works one week and 404s the next.
 */
const ENGINE_TAG = 'v1.9.2'
const ENGINE_RELEASE = `https://api.github.com/repos/ggml-org/whisper.cpp/releases/tags/${ENGINE_TAG}`

/**
 * How each platform's archive is recognised, and how it is unpacked.
 *
 * macOS is absent on purpose. whisper.cpp publishes no macOS command-line
 * build — its only Apple asset is an xcframework, which is a library and not
 * something that can be run — so there is nothing to install and the app must
 * not pretend otherwise. "Locate engine" stays as the way in there.
 */
interface EngineTarget {
  /** Architectures this entry covers. An arch not listed has no build. */
  arch: NodeJS.Architecture[]
  /** Picks the release asset out of the tag's asset list. */
  match: RegExp
  /** zip is unpacked in-process; tar is handed to the system tar. */
  archive: 'zip' | 'tar'
  /** Members worth keeping. Everything else in the archive is noise. */
  keep: RegExp
}

const ENGINE_TARGETS: Partial<Record<NodeJS.Platform, EngineTarget>> = {
  /*
   * Verified end to end: whisper-cli.exe imports whisper.dll and ggml.dll,
   * and ggml loads its CPU backend from the executable's own directory — so
   * the DLLs have to travel with it, flattened into the same folder.
   *
   * main.exe is deliberately excluded. It is a stub that prints "deprecated"
   * and exits, and BINARY_NAMES would happily accept it: an operator would be
   * told Local was ready and get an empty transcript for a whole service.
   */
  win32: {
    arch: ['x64'],
    match: /^whisper-bin-x64\.zip$/i,
    archive: 'zip',
    keep: /^(whisper-cli\.exe|whisper-server\.exe|whisper\.dll|ggml.*\.dll)$/i
  },
  linux: {
    // x64 only: the published tarball is an x86-64 build, and handing it to
    // an ARM machine would download 9 MB to fail a smoke test.
    arch: ['x64'],
    match: /^whisper-.*(linux|ubuntu).*(x64|amd64)\.tar\.gz$/i,
    archive: 'tar',
    keep: /.*/
  }
}

/** Where an installed engine lives: the first place findLocalBinary looks. */
const engineDir = (ctx: ServiceContext): string => path.join(ctx.paths.models, 'bin')

/** The build published for this exact machine, if there is one. */
const engineTarget = (): EngineTarget | null => {
  const target = ENGINE_TARGETS[process.platform]
  // Platform alone is not enough: an ARM Linux box would be offered an x86-64
  // tarball and told an install was available that cannot possibly run.
  return target && target.arch.includes(process.arch) ? target : null
}

/** True when the operator's machine has a build published for it at all. */
export const engineInstallable = (): boolean => engineTarget() !== null

/**
 * Proves an engine can actually run before anything claims it is ready.
 *
 * A zip extracted without its libraries, a partial download, a blocked
 * binary: every one of those leaves a file on disk that findLocalBinary is
 * happy to report as an engine. Running it once is the only check that
 * distinguishes a working install from a plausible-looking one.
 */
const engineRuns = async (binary: string): Promise<boolean> =>
  new Promise((resolve) => {
    let settled = false
    const done = (ok: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    const timer = setTimeout(() => {
      child.kill()
      done(false)
    }, 15_000)
    const child = spawn(binary, ['--help'], { windowsHide: true })
    let out = ''
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr?.on('data', (d: Buffer) => (out += d.toString()))
    child.on('error', () => done(false))
    child.on('close', () => {
      // The deprecation stub exits cleanly and transcribes nothing, so a
      // clean exit is not enough on its own.
      done(!/is deprecated/i.test(out) && /usage|whisper/i.test(out))
    })
  })

/**
 * Downloads and unpacks a whisper.cpp build for this platform.
 *
 * Reports honestly on the platforms where there is nothing to download, and
 * verifies by running the result rather than by trusting that a file appeared.
 */
export const installLocalEngine = async (
  ctx: ServiceContext
): Promise<{ ok: boolean; error?: string }> => {
  const existing = await findLocalBinary(ctx)
  if (existing) return { ok: true }

  const target = engineTarget()
  if (!target) {
    return {
      ok: false,
      error:
        process.platform === 'darwin'
          ? 'whisper.cpp publishes no macOS program to download. Install one with “brew install whisper-cpp”, then use “Locate engine” in Settings → Transcription.'
          : 'There is no published speech engine for this platform. Build whisper.cpp and use “Locate engine” in Settings → Transcription.'
    }
  }

  const dir = engineDir(ctx)
  const staging = `${dir}.part`
  try {
    ctx.toast('info', 'Getting the speech engine…')
    const listing = await fetch(ENGINE_RELEASE, { headers: { accept: 'application/vnd.github+json' } })
    if (!listing.ok) {
      return { ok: false, error: `Could not reach the whisper.cpp releases (${listing.status}).` }
    }
    const release = (await listing.json()) as {
      assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>
    }
    const asset = (release.assets ?? []).find((a) => typeof a.name === 'string' && target.match.test(a.name))
    if (!asset?.browser_download_url) {
      return {
        ok: false,
        error: `The whisper.cpp ${ENGINE_TAG} release has no build for this platform. Use “Locate engine” in Settings → Transcription.`
      }
    }

    await fs.rm(staging, { recursive: true, force: true })
    await fs.mkdir(staging, { recursive: true })
    const archive = path.join(staging, asset.name!)
    const got = await downloadToFile(
      ctx,
      { label: 'Speech engine', url: asset.browser_download_url, expectedBytes: asset.size ?? 0 },
      archive
    )
    if (!got.ok) return got

    if (target.archive === 'zip') {
      /*
       * fflate, the same reader the document importer uses. Members arrive
       * under a Release/ prefix, so they are flattened by basename.
       */
      const entries = unzipSync(new Uint8Array(await fs.readFile(archive)))
      let kept = 0
      for (const [name, data] of Object.entries(entries)) {
        if (data.byteLength === 0) continue
        const base = path.basename(name)
        if (!target.keep.test(base)) continue
        await fs.writeFile(path.join(staging, base), Buffer.from(data))
        kept += 1
      }
      if (kept === 0) {
        return { ok: false, error: 'The downloaded engine archive did not contain a program to run.' }
      }
    } else {
      /*
       * The system tar, not fflate.
       *
       * fflate has no tar reader, and — more importantly — it discards unix
       * modes and symlinks. The Linux build reaches its libraries through a
       * symlink chain and needs the executable bit, so unpacking it by hand
       * produces a binary that cannot load. tar restores both in one step.
       */
      await new Promise<void>((resolve, reject) => {
        const child = spawn('tar', ['-xzf', archive, '-C', staging], { windowsHide: true })
        child.on('error', reject)
        child.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error(`tar exited with ${String(code)}`))
        )
      })
    }
    await fs.rm(archive, { force: true })

    /*
     * Flatten what tar left nested, then make it runnable.
     *
     * findLocalBinary only looks in `<models>/bin` and `<models>` — it does
     * not walk — so a tarball that unpacks into `whisper-1.9.2/bin/` would
     * install "successfully" and then be invisible to the very function that
     * decides whether Local can start. The binary and everything beside it
     * are lifted to the top of the staging directory.
     */
    const found = await liftBinary(staging)
    if (!found) {
      return { ok: false, error: 'The downloaded engine archive did not contain a program to run.' }
    }
    if (process.platform !== 'win32') await fs.chmod(found, 0o755).catch(() => undefined)

    if (!(await engineRuns(found))) {
      return {
        ok: false,
        error: 'The speech engine downloaded but would not run on this computer. Use “Locate engine” to point at one that does.'
      }
    }

    await fs.rm(dir, { recursive: true, force: true })
    await fs.rename(staging, dir)
    ctx.toast('success', 'Speech engine installed.')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Moves the engine and its libraries to the top of `dir`, and returns it.
 *
 * An archive that unpacks into a versioned folder is the normal case for the
 * Linux tarballs, and the engine has to end up directly inside the directory
 * findLocalBinary scans or the install is invisible.
 */
const liftBinary = async (dir: string): Promise<string | null> => {
  const found = await firstBinaryIn(dir)
  if (!found) return null
  const home = path.dirname(found)
  if (home === dir) return found

  for (const entry of await fs.readdir(home, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) continue
    await fs.rename(path.join(home, entry.name), path.join(dir, entry.name)).catch(() => undefined)
  }
  const lifted = path.join(dir, path.basename(found))
  return (await fileSize(lifted)) > 0 ? lifted : null
}

/** The first runnable-looking binary in a freshly unpacked directory. */
const firstBinaryIn = async (dir: string): Promise<string | null> => {
  const walk = async (at: string, depth: number): Promise<string | null> => {
    if (depth > 3) return null
    const entries = await fs.readdir(at, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const full = path.join(at, entry.name)
      if (entry.isDirectory()) {
        const deeper = await walk(full, depth + 1)
        if (deeper) return deeper
      } else if (BINARY_NAMES.includes(entry.name)) {
        return full
      }
    }
    return null
  }
  return walk(dir, 0)
}

const BINARY_NAMES =
  process.platform === 'win32'
    ? ['whisper-cli.exe', 'whisper.exe', 'main.exe']
    : ['whisper-cli', 'whisper', 'main']

/**
 * The whisper.cpp executable Local mode runs, or null when there is none.
 *
 * AutoSermon downloads the speech models but does not ship the engine that
 * reads them, so this is the one part of Local mode that has to come from
 * somewhere else. In order: the operator's own choice, an environment
 * override for development, then a build that shipped one next to the models.
 */
export const findLocalBinary = async (ctx: ServiceContext): Promise<string | null> => {
  const chosen = ctx.settings().transcription.localBinary?.trim()
  if (chosen && (await fileSize(chosen)) > 0) return chosen
  const override = process.env.AUTOSERMON_WHISPER_BIN
  if (override && (await fileSize(override)) > 0) return override
  for (const root of [path.join(ctx.paths.models, 'bin'), ctx.paths.models]) {
    for (const name of BINARY_NAMES) {
      const candidate = path.join(root, name)
      if ((await fileSize(candidate)) > 0) return candidate
    }
  }
  return null
}

export interface LocalEngineInfo {
  /** The executable that would run, or null when Local cannot start. */
  path: string | null
  /** Where it came from, so the UI can say whether it is the operator's. */
  source: 'chosen' | 'env' | 'installed' | 'bundled' | null
  /** True when the operator named a file that is no longer readable. */
  missingChosen: boolean
  /** Whether a resident `whisper-server` sits beside it. See LocalServer. */
  resident: boolean
}

/** What Settings shows for the engine, and why. */
/** Whether the resident server was installed alongside this engine. */
const hasResident = (cli: string): boolean => existsSync(serverBesideCli(cli))

export const localEngine = async (ctx: ServiceContext): Promise<LocalEngineInfo> => {
  const chosen = ctx.settings().transcription.localBinary?.trim()
  if (chosen) {
    if ((await fileSize(chosen)) > 0)
      return { path: chosen, source: 'chosen', missingChosen: false, resident: hasResident(chosen) }
    return { path: null, source: null, missingChosen: true, resident: false }
  }
  const override = process.env.AUTOSERMON_WHISPER_BIN
  if (override && (await fileSize(override)) > 0)
    return { path: override, source: 'env', missingChosen: false, resident: hasResident(override) }
  // `bin` is where installLocalEngine puts what it downloaded; the models
  // root is where a build that shipped one would have put it.
  const roots: Array<[string, LocalEngineInfo['source']]> = [
    [path.join(ctx.paths.models, 'bin'), 'installed'],
    [ctx.paths.models, 'bundled']
  ]
  for (const [root, source] of roots) {
    for (const name of BINARY_NAMES) {
      const candidate = path.join(root, name)
      if ((await fileSize(candidate)) > 0)
        return { path: candidate, source, missingChosen: false, resident: hasResident(candidate) }
    }
  }
  return { path: null, source: null, missingChosen: false, resident: false }
}

/* ----------------------------------------------------------- local driver */

/** Lines the binary prints about itself, which are never transcript. */
const TOOL_LINE = /^\s*(whisper_|main:|system_info|ggml_|load_backend|error:|usage:)/i

/**
 * Whisper's own annotations, wherever they appear in a line.
 *
 * These are bracketed or parenthesised markers the model emits for things it
 * heard but will not transcribe: `[BLANK_AUDIO]`, `[ Silence ]`, `(upbeat
 * music)`, `[MUSIC]`, `*laughs*`. The previous filter only caught a line that
 * *began* with `(`, and its `BLANK_AUDIO` alternative could never match
 * because the token always arrives wrapped in brackets — so `[BLANK_AUDIO]`
 * was written into the transcript as if the preacher had said it, both alone
 * and stuck onto the end of real sentences.
 *
 * Stripped rather than dropped, because whisper appends them to real speech.
 */
const ANNOTATION = /[[(*][^\])*\n]{0,60}[\])*]|[♪♫]+[^♪♫\n]{0,60}[♪♫]+|[♪♫]+/g

/** Strip whisper.cpp's `[00:00:00.000 --> 00:00:02.000]` prefix. */
const cleanWhisperLine = (raw: string): string =>
  raw
    .replace(/^\s*\[[0-9:.\s>-]+\]\s*/, '')
    .replace(ANNOTATION, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Runs a whisper.cpp binary over fixed windows of audio.
 *
 * whisper.cpp is a batch transcriber, not a streaming one. This used to try
 * stdin first — spawn it with `-f -`, write a WAV header and pipe PCM in —
 * and fall back to windows only if the child exited early. It never did:
 * whisper-cli reads stdin to EOF before it transcribes anything, so the child
 * sat there swallowing audio and the operator watched "Listening…" for the
 * whole sermon, with the entire transcript arriving at once when they pressed
 * Stop. Verified against the shipped binary: `-f <file>` transcribes and
 * exits 0; `-f -` exits 0 having printed nothing, with or without a correct
 * length in the header.
 *
 * So: buffer to a natural pause, write a temp WAV, run the binary, emit what
 * it printed. Windows are cut at a quiet point so a word is not sliced in
 * half, and whisper.cpp has no interim output, so every line is final.
 */
/** Handed to `pushAudio` when flushing, which appends nothing. */
const EMPTY_PCM = Buffer.alloc(0)

/**
 * How much audio the model is shown at once, at most.
 *
 * Whisper was trained on thirty seconds and its encoder is paid for by the
 * second; fifteen keeps a whole sentence and the end of the last one in front
 * of the model at half the full cost. The buffer rarely gets there — it is
 * trimmed behind settled sentences from eight seconds on, and emptied at
 * every pause — so the cap is for a machine that has fallen behind, where it
 * is what stops the transcript drifting minutes behind the room. Measured on
 * a Ryzen 9 laptop, medium.en decodes eight seconds in about three.
 */
const BUFFER_CAP_SECONDS = 12
/**
 * How long a buffer this model can afford, from how fast it has been.
 *
 * Whisper is more accurate the more of the sentence it is shown, and slower
 * by the same amount; agreement re-decodes the whole buffer every pass. So the
 * buffer is as long as the model can decode in about two seconds — twelve
 * seconds for small.en on this laptop, four for medium.en — rather than one
 * length for every model. Measured on the same minute of a sermon, medium
 * held to four-second buffers wrote "for his mess and forever" where small
 * with twelve wrote "for His mercy endureth forever": on a CPU, the small
 * model with the whole sentence beats the large one with a fragment.
 */
const BUFFER_FLOOR_SECONDS = 4
const PASS_BUDGET_SECONDS = 2
/** Settled audio kept in front of the open words at the least, so a cut never lands mid-phrase. */
const KEEP_CONTEXT_SECONDS = 1.5
/**
 * New audio a pass waits for before the model is asked again, at the least.
 *
 * The real interval is whatever the last pass took. Agreement re-decodes the
 * whole buffer each time, so it keeps up only while the model's real-time
 * factor times the buffer length, divided by the interval, stays under one —
 * medium.en on this laptop at 0.4 over eight seconds every half second is
 * six times too much work, and the transcript fell forty seconds behind and
 * dropped a third of a psalm. Asking again only once the model has answered
 * makes the work fit the machine: a fast model is asked often, a slow one as
 * often as it can manage, and neither falls behind.
 */
const PASS_EVERY_SECONDS = 0.5
/**
 * Quiet this long after speech ends the utterance.
 *
 * Everything still open is settled without a second opinion — there is
 * nothing more coming to disagree with it — and the buffer starts again. It
 * is also what keeps the model from being asked about a room nobody is
 * talking in, and what keeps a reference said six times as six lines: given
 * all six in one window the model writes one.
 *
 * Found from the level, sixty milliseconds at a time, against how loud the
 * speaker has been lately — a pause between sentences is a real dip whatever
 * the hall's noise floor — rather than from the gate's one-second verdicts,
 * which cannot see a pause shorter than themselves. Six tenths of a second:
 * a breath mid-sentence is shorter and a full stop is longer, and it is
 * measured, not chosen — at half a second the clause pauses of a preacher
 * reading Psalm 136 split every clause into its own buffer ("For Him, who--
 * who-- who--"), and at six tenths the same passage came through in whole
 * eight-second sentences.
 */
const PAUSE_SECONDS = 0.6
/** Less speech than this is a cough; an utterance needs at least a phrase. */
const MIN_UTTERANCE_SECONDS = 0.8
/** A frame this far below the recent speech level is quiet. */
const QUIET_BELOW = 0.18
const LEVEL_FRAME_SECONDS = 0.06
/** The gate judges the newest audio in pieces this long. */
const GATE_SLICE_SECONDS = 1
/** Settled text carried into the next pass as what the model just heard. */
const CONTEXT_CHARS = 200

/**
 * The words this service is likely to contain, from what the church has loaded.
 *
 * The playlist the order of service points at, the ministers on it, and
 * whatever the operator typed in Settings. Asked once, when transcription
 * starts; a service does not change its songs halfway through.
 */
const vocabularyFor = async (ctx: ServiceContext): Promise<string> => {
  const custom = ctx.settings().transcription.vocabulary ?? ''
  let songs: string[] = []
  let ministers: string[] = []
  try {
    const snap = await ctx.services.library?.snapshot()
    if (snap) {
      const director = ctx.services.director?.state()
      const scheduleId = director?.scheduleId ?? ctx.services.timer?.scheduleId() ?? null
      const schedule = snap.schedules.find((x) => x.id === scheduleId) ?? null
      ministers = (schedule?.sessions ?? []).map((x) => x.minister ?? '').filter(Boolean)

      let playlist = snap.playlists.find((p) => p.id === director?.playlistId) ?? null
      if (!playlist && schedule) {
        const triggers = new Set(schedule.sessions.map((x) => x.triggerItemId).filter(Boolean))
        playlist = snap.playlists.find((p) => p.itemIds.some((id) => triggers.has(id))) ?? null
      }
      if (playlist) {
        songs = playlist.itemIds.map((id) => snap.items.find((i) => i.id === id)?.name ?? '').filter(Boolean)
      }
    }
  } catch {
    // The library is optional here; the operator's own words still count.
  }
  return buildVocabulary({ songs, ministers, custom })
}

/**
 * Local transcription that shows the model the whole sentence.
 *
 * The buffer grows as audio arrives and is transcribed again and again, back
 * to back, with the encoder sized to what it holds. Two passes agreeing on a
 * word is what makes it final; the rest is shown as provisional and replaced
 * by the next pass. When the room goes quiet, what is left is settled and the
 * buffer begins again; while it keeps talking, settled sentences are dropped
 * from the front and carried into the next pass as context, so the model
 * always has the end of the last sentence in front of it.
 *
 * The old driver cut audio into three-second pieces and transcribed each once,
 * with the encoder's context cut to a third. It was fast, and the words were
 * wrong: over the same minute of a real sermon it wrote "for his mess and your
 * forever" where this writes "for His mercy endureth forever". Whisper had
 * been trained on thirty seconds of context and given three.
 */
class LocalDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'local'
  readonly wantsAudio = true

  private running = false
  private server: LocalServer | null = null

  /** Audio not yet dropped, and when its first sample was captured. */
  private pcm: Buffer = EMPTY_PCM
  private pcmStart = 0
  /** Seconds of capture received so far. */
  private head = 0
  /** Seconds of capture the gate has judged so far. */
  private gated = 0

  private agreement = new Agreement()
  private passing: Promise<void> | null = null
  /** Where the audio had got to when the last pass was started. */
  private passedAt = -1
  /** How long the last pass took, in seconds of wall clock. */
  private lastPassSeconds = 0
  /** Seconds of decoding per second of audio, as this model has measured here. */
  private rtf = 0
  /** When the gate last heard somebody — speaking or singing. */
  private lastVoiceAt = -1
  /** Seconds of capture the level detector has looked at. */
  private levelled = 0
  /** How loud the speaker has been lately; decays so a quiet voice still registers. */
  private speechLevel = 0
  /** When a frame was last loud enough to be speech. */
  private lastLoudAt = -1
  /** Loud audio since the utterance began. */
  private loudSeconds = 0

  private vocabulary = ''
  private context = ''
  private lastTail = ''
  private lastRepeat = ''
  private repeats = 0
  private warnedBacklog = false

  constructor(
    private readonly host: DriverHost,
    private readonly binary: string,
    private readonly model: string
  ) {}

  private get beamSize(): number {
    return Math.max(1, Math.min(8, this.host.ctx.settings().transcription.beamSize || 5))
  }

  private get threads(): number {
    return Math.max(2, Math.min(8, os.cpus().length - 1))
  }

  async start(): Promise<void> {
    this.running = true
    this.pcm = EMPTY_PCM
    this.pcmStart = 0
    this.head = 0
    this.gated = 0
    this.agreement.reset()
    this.passing = null
    this.passedAt = -1
    this.lastPassSeconds = 0
    this.rtf = 0
    this.lastVoiceAt = -1
    this.levelled = 0
    this.speechLevel = 0
    this.lastLoudAt = -1
    this.loudSeconds = 0
    this.context = ''
    this.lastTail = ''
    this.lastRepeat = ''
    this.repeats = 0
    this.warnedBacklog = false
    this.vocabulary = await vocabularyFor(this.host.ctx)

    /*
     * The resident engine before the first word, not during it. An engine
     * install that predates it has no server beside the command line tool,
     * and the tool still works, one buffer at a time.
     */
    const serverBinary = serverBesideCli(this.binary)
    if (existsSync(serverBinary)) {
      const server = new LocalServer({
        binary: serverBinary,
        model: this.model,
        threads: this.threads,
        language: this.host.ctx.settings().transcription.language || 'en'
      })
      if (await server.start()) {
        this.server = server
        /*
         * One throwaway pass, so the first real one is not the slow one.
         *
         * The server's first request pays for whatever it sets up lazily —
         * measured at several seconds on small.en — and that used to land on
         * the first thing the preacher said.
         */
        await server
          .transcribe(wavFromPcm16(benchmarkPcm().subarray(0, TARGET_RATE * 2 * 2)), {
            audioCtx: audioContextFor(2),
            beamSize: 1
          })
          .catch(() => undefined)
      } else await server.stop()
    }

    this.host.setState('listening')
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (!this.running && !final) return
    if (pcm.length) {
      this.pcm = this.pcm.length ? Buffer.concat([this.pcm, pcm]) : Buffer.from(pcm)
      this.head += pcm.length / (TARGET_RATE * 2)
      this.level()
      this.gate()
    }
    this.schedule(final)
  }

  /**
   * Follows the level frame by frame, to know when a sentence has ended.
   *
   * The speech level is the loudest recent frame, decaying slowly, so a pause
   * is judged against this speaker in this hall rather than against a fixed
   * number — and a frame well below it is quiet even in a noisy room.
   */
  private level(): void {
    const frameBytes = Math.floor((TARGET_RATE * 2 * LEVEL_FRAME_SECONDS) / 2) * 2
    while (this.head - this.levelled >= LEVEL_FRAME_SECONDS) {
      const from = Math.round((this.levelled - this.pcmStart) * TARGET_RATE) * 2
      if (from < 0 || from + frameBytes > this.pcm.length) {
        this.levelled = this.head
        break
      }
      const rms = pcm16Rms(this.pcm.subarray(from, from + frameBytes))
      const at = this.levelled
      this.levelled += LEVEL_FRAME_SECONDS
      this.speechLevel = Math.max(rms, this.speechLevel * 0.995)
      const loud = rms > 0.01 && rms > this.speechLevel * QUIET_BELOW
      if (loud) {
        this.lastLoudAt = at + LEVEL_FRAME_SECONDS
        this.loudSeconds += LEVEL_FRAME_SECONDS
      }
    }
  }

  /**
   * Judges each new second of audio: is anybody there, and are they singing?
   *
   * Reported to whoever is listening whether or not it becomes words — it is
   * the only direct measurement of whether the room is singing — and used
   * here to decide whether a pass is worth running at all.
   */
  private gate(): void {
    const sliceBytes = TARGET_RATE * 2 * GATE_SLICE_SECONDS
    while (this.head - this.gated >= GATE_SLICE_SECONDS) {
      const from = Math.round((this.gated - this.pcmStart) * TARGET_RATE) * 2
      if (from < 0 || from + sliceBytes > this.pcm.length) {
        this.gated = this.head
        break
      }
      const verdict = examineWindow(this.pcm.subarray(from, from + sliceBytes))
      const at = this.gated
      this.gated += GATE_SLICE_SECONDS
      this.host.onSound?.({ voiced: verdict.reason === 'voiced', speech: verdict.reason === 'speech', atSeconds: at })
      if (!verdict.speech) continue
      this.lastVoiceAt = at + GATE_SLICE_SECONDS
    }
  }

  /** Decides whether the model should be asked now, and about what. */
  private schedule(final: boolean): void {
    if (this.passing) return
    const seconds = this.pcm.length / (TARGET_RATE * 2)
    const quietFor = this.lastVoiceAt < 0 ? Infinity : this.head - this.lastVoiceAt

    /*
     * Nothing new to hear since the last pass: nobody has spoken.
     *
     * Judged from the level detector's clock against the last pass, not from
     * a flag — a flag cleared at the end of a pass wiped out speech that had
     * arrived while the model was busy, and the driver sat idle through most
     * of a sermon — and not from the gate's, whose one-second slices lag the
     * end of speech by up to a second and kept a pause's flush firing again.
     * The gate still says whether anybody has spoken at all, so room tone is
     * never decoded: it does not come back empty, it comes back invented.
     */
    if (this.lastLoudAt <= this.passedAt || this.lastVoiceAt < 0) {
      if (seconds > BUFFER_CAP_SECONDS) this.dropTo(this.head - KEEP_CONTEXT_SECONDS)
      if (final) this.host.setState('listening')
      return
    }

    const pausedFor = this.lastLoudAt < 0 ? Infinity : this.head - this.lastLoudAt
    const utteranceOver =
      (pausedFor >= PAUSE_SECONDS && this.loudSeconds >= MIN_UTTERANCE_SECONDS) ||
      // The gate's own view, for a room where the level never really dips.
      quietFor >= PAUSE_SECONDS * 2
    if (final || utteranceOver) {
      this.run(true)
      return
    }
    const wait = Math.max(PASS_EVERY_SECONDS, this.lastPassSeconds)
    if (this.head - this.passedAt >= wait) this.run(false)
  }

  private run(flush: boolean): void {
    this.passedAt = this.head
    const began = Date.now()
    const decoded = this.head - this.pcmStart
    this.passing = this.runSegment(flush)
      .finally(() => {
        this.lastPassSeconds = (Date.now() - began) / 1000
        if (decoded >= 1) {
          const measured = this.lastPassSeconds / decoded
          this.rtf = this.rtf ? this.rtf * 0.7 + measured * 0.3 : measured
        }
        if (process.env.AUTOSERMON_ASR_TRACE) {
          log.info(
            `asr pass ${this.lastPassSeconds.toFixed(2)}s over ${(this.head - this.pcmStart).toFixed(1)}s of audio, settled to ${this.agreement.settledUntil.toFixed(1)}s, head ${this.head.toFixed(1)}s`
          )
        }
      })
      .catch((err) => {
        this.host.setState('listening', err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        this.passing = null
        // Audio kept arriving while the model was busy; look at it now.
        if (this.running && this.pcm.length) this.schedule(false)
      })
  }

  /**
   * One pass of the model over the buffer, and what to do with its answer.
   *
   * The buffer is snapshotted so audio can keep arriving behind it. Words
   * come back timed against the snapshot and are moved onto the capture clock
   * before the agreement sees them, because the buffer will have been trimmed
   * by the time the next pass is compared with this one.
   */
  private async runSegment(flush: boolean): Promise<void> {
    const pcm = this.pcm
    const start = this.pcmStart
    const seconds = pcm.length / (TARGET_RATE * 2)
    const head = start + seconds
    if (seconds < 0.5) {
      if (flush) this.finishUtterance()
      return
    }

    const prompt = [this.vocabulary, this.context].filter(Boolean).join(' ')

    let heard: Hypothesis
    try {
      heard = await this.decode(pcm, seconds, prompt)
    } catch (err) {
      this.host.setState('listening', err instanceof Error ? err.message : String(err))
      if (flush) this.finishUtterance()
      return
    }

    /*
     * The model's stock answers to audio that is not speech, for the windows
     * that get past the gate — and its runaway, where a fragment with no
     * ending is repeated until the token limit. Neither is allowed to settle.
     */
    const clean = cleanWhisperLine(heard.text)
    const usable = clean && !looksInvented(clean) && !isRepetitionLoop(clean)
    let words: Word[] = usable
      ? heard.words
          .map((w) => ({
            text: cleanWhisperLine(w.text),
            // Never past the audio the model was given: its last segment
            // often runs on a little, and a boundary set there would swallow
            // the start of whatever comes next.
            start: start + Math.min(w.start, seconds),
            end: start + Math.min(w.end, seconds)
          }))
          // A segment of punctuation alone is the model marking silence, not a word.
          .filter((w) => w.text && wordKey(w.text) !== '')
      : []
    /*
     * The prompt, reprinted.
     *
     * Given the end of the last sentence as context and a buffer that has
     * only just begun, the model sometimes writes the context out again as
     * though it had heard it — "for him that by wisdom made the heavens"
     * twice, either side of a pause, in a real sermon. It is recognisable:
     * a fresh utterance whose first words are the last words of the prompt.
     */
    if (this.agreement.settledUntil <= start + 0.05 && this.context) {
      const known = this.context.split(/\s+/).filter(Boolean).map(wordKey)
      const head = words.map((w) => wordKey(w.text))
      let echoed = 0
      // The longest opening run of the hypothesis that appears, whole, in the prompt.
      for (let k = Math.min(known.length, head.length, 16); k >= 4 && !echoed; k -= 1) {
        for (let at = 0; at + k <= known.length; at += 1) {
          let same = true
          for (let i = 0; i < k && same; i += 1) same = known[at + i] === head[i]
          if (same) {
            echoed = k
            break
          }
        }
      }
      if (echoed) words = words.slice(echoed)
    }

    /*
     * A flush settles words on one pass, with no second opinion. Words the
     * model placed after the speaker's last loud frame were heard in the
     * silence that ended the utterance — "Let's the Lord." after "with the
     * Lord." in a real run — and nothing said in silence is kept. The
     * closing words themselves end before the silence and stay.
     */
    if (flush && this.lastLoudAt >= 0) {
      words = words.filter((w) => w.start < this.lastLoudAt + 0.3)
    }

    if (flush) {
      this.settle(this.agreement.flushAfter(words))
      this.finishUtterance()
      return
    }
    const { confirmed, tail } = this.agreement.update(words, head)
    this.settle(confirmed)
    this.showTail(tail)

    /*
     * Drop what is settled from the front, keeping as much of it as the
     * model can afford as context. And never hold more than the cap: a
     * machine that cannot keep up loses audio rather than the room.
     */
    const affordable = this.rtf
      ? Math.max(BUFFER_FLOOR_SECONDS, Math.min(BUFFER_CAP_SECONDS, PASS_BUDGET_SECONDS / this.rtf))
      : BUFFER_CAP_SECONDS
    const bufferSeconds = this.head - this.pcmStart
    if (bufferSeconds > affordable) {
      const unsettled = Math.max(0, this.head - this.agreement.settledUntil)
      const keep = Math.max(KEEP_CONTEXT_SECONDS, affordable - unsettled)
      const cut = this.agreement.settledUntil - keep
      if (cut > this.pcmStart) this.dropTo(cut)
    }
    if (this.head - this.pcmStart > BUFFER_CAP_SECONDS) {
      this.dropTo(this.head - BUFFER_CAP_SECONDS)
      if (!this.warnedBacklog) {
        this.warnedBacklog = true
        this.host.ctx.toast(
          'warn',
          'Local transcription cannot keep up on this computer. Some audio is being skipped — try a smaller model.'
        )
      }
    }
  }

  /**
   * The room went quiet: the utterance is over and the audio goes with it.
   *
   * Keeping the audio as context for the next sentence was tried. It made
   * the driver more fragile than it made it accurate: a second flush over
   * the same audio settled whatever differed from the first, and word times
   * spread over a segment that now began earlier let the last sentence back
   * past the boundary. The next sentence gets its context as text, in the
   * prompt, which the model was built to take.
   */
  private finishUtterance(): void {
    this.agreement.beginUtterance(this.head)
    this.lastTail = ''
    this.loudSeconds = 0
    this.dropTo(this.head)
  }

  /** Forgets audio captured before `seconds`. */
  private dropTo(seconds: number): void {
    const cut = Math.max(this.pcmStart, Math.min(this.head, seconds))
    const bytes = Math.round((cut - this.pcmStart) * TARGET_RATE) * 2
    if (bytes <= 0) return
    this.pcm = bytes >= this.pcm.length ? EMPTY_PCM : Buffer.from(this.pcm.subarray(bytes))
    this.pcmStart = cut
    if (this.gated < cut) this.gated = cut
    if (this.levelled < cut) this.levelled = cut
  }

  /** Words two passes agreed on, or that the end of an utterance settled. */
  private settle(words: Word[]): void {
    if (!words.length) return
    const text = cleanWhisperLine(joinWords(words))
    if (!text) return
    /*
     * The same line over and over is the model's runaway, not the preacher's
     * emphasis — a preacher repeats a reference three times, not eight.
     */
    const key = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
    if (key && key === this.lastRepeat) {
      this.repeats += 1
      if (this.repeats >= 8) return
    } else {
      this.lastRepeat = key
      this.repeats = 0
    }
    this.lastTail = ''
    this.context = `${this.context} ${text}`.trim().slice(-CONTEXT_CHARS)
    this.host.emitLine(text, true, words[0].start)
  }

  /** What the model currently thinks the unsettled words are. */
  private showTail(words: Word[]): void {
    const text = cleanWhisperLine(joinWords(words))
    if (!text || text === this.lastTail) return
    this.lastTail = text
    this.host.emitLine(text, false, words[0].start)
  }

  /** One buffer through whichever engine this install has. */
  private async decode(pcm: Buffer, seconds: number, prompt: string): Promise<Hypothesis> {
    const wav = wavFromPcm16(pcm)
    if (this.server) {
      return this.server.transcribe(wav, {
        prompt,
        audioCtx: audioContextFor(seconds),
        beamSize: this.beamSize
      })
    }
    return this.decodeWithCli(wav, seconds, prompt)
  }

  /**
   * The command line tool, for an engine install with no server beside it.
   *
   * No word timing comes back, so the words are spread across the buffer;
   * agreement still works on the words themselves, only the times are rough.
   */
  private async decodeWithCli(wav: Buffer, seconds: number, prompt: string): Promise<Hypothesis> {
    const file = path.join(
      os.tmpdir(),
      `autosermon-asr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`
    )
    try {
      await fs.writeFile(file, wav)
      const args = [
        '-m',
        this.model,
        '-f',
        file,
        '-nt',
        '-np',
        '-l',
        this.host.ctx.settings().transcription.language || 'en',
        '-t',
        String(this.threads),
        '-bs',
        String(this.beamSize),
        '-ac',
        String(audioContextFor(seconds))
      ]
      if (prompt) args.push('--prompt', prompt)
      const child = spawn(this.binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      let out = ''
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        out += chunk
      })
      // stderr is drained, not merely opened: an unread pipe fills at 64 KB
      // and blocks the child forever.
      let err = ''
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (chunk: string) => {
        err = (err + chunk).slice(-2000)
      })
      const watchdog = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* already gone */
        }
      }, 60_000)
      watchdog.unref?.()
      const code = await new Promise<number>((resolve) => {
        child.on('error', () => resolve(-1))
        child.on('exit', (value) => resolve(value ?? -1))
      }).finally(() => clearTimeout(watchdog))
      if (code !== 0) {
        this.host.setState(
          'error',
          `Local transcription failed (exit ${code}). ${err.split(/\r?\n/).filter(Boolean).pop() ?? ''}`.trim()
        )
        return { text: '', words: [], segments: [] }
      }
      const text = out
        .split(/\r?\n/)
        .filter((line) => line.trim() && !TOOL_LINE.test(line))
        .join(' ')
      const tokens = text.split(/\s+/).filter(Boolean)
      const words = tokens.map((t, i) => ({
        text: t,
        start: (seconds * i) / Math.max(1, tokens.length),
        end: (seconds * (i + 1)) / Math.max(1, tokens.length)
      }))
      return { text, words, segments: [{ text, start: 0, end: seconds }] }
    } finally {
      await fs.rm(file, { force: true }).catch(() => undefined)
    }
  }

  pushText(text: string, final: boolean): void {
    this.host.emitLine(text, final)
  }

  async stop(): Promise<void> {
    this.running = false
    /*
     * The closing words are still in the buffer when Stop is pressed. The
     * renderer's own final push arrives after the driver has been dropped, so
     * they were lost every time; now they are transcribed before finishing.
     */
    if (this.passing) await this.passing
    if (this.pcm.length) {
      this.pushAudio(EMPTY_PCM, true)
      if (this.passing) await this.passing
    }
    this.dropTo(this.head)
    const server = this.server
    this.server = null
    await server?.stop()
  }
}

/* --------------------------------------------------------------- factory */

const whisperEndpoint = (
  provider: 'openai' | 'groq' | 'autosermon',
  key: string,
  baseUrl: string | undefined
): WhisperEndpoint => {
  const trimmed = (baseUrl ?? '').trim().replace(/\/+$/, '')
  if (provider === 'groq') {
    return {
      url: `${trimmed || 'https://api.groq.com/openai/v1'}/audio/transcriptions`,
      model: 'whisper-large-v3-turbo',
      auth: `Bearer ${key}`
    }
  }
  if (provider === 'autosermon') {
    // The caller always passes the gateway; there is no separate API host.
    return {
      url: `${trimmed}/audio/transcriptions`,
      model: 'autosermon-live',
      auth: `Bearer ${key}`
    }
  }
  return {
    url: `${trimmed || 'https://api.openai.com/v1'}/audio/transcriptions`,
    model: 'whisper-1',
    auth: `Bearer ${key}`
  }
}

const PROVIDER_SECRET: Record<string, SecretProvider> = {
  autosermon: 'cloud',
  deepgram: 'deepgram',
  openai: 'openai',
  groq: 'groq',
  assemblyai: 'assemblyai',
  gemini: 'gemini'
}

const PROVIDER_LABEL: Record<string, string> = {
  autosermon: 'AutoSermon Cloud',
  deepgram: 'Deepgram',
  openai: 'OpenAI Whisper',
  groq: 'Groq Whisper',
  assemblyai: 'AssemblyAI',
  gemini: 'Google Gemini'
}

const createCloudDriver = async (host: DriverHost): Promise<TranscriptionDriver> => {
  const ctx = host.ctx
  const provider = ctx.settings().transcription.cloudProvider

  // Our own hosted ASR is authorised by the subscription, not by a key the
  // operator pastes in. Everything else stays bring-your-own-key.
  if (provider === 'autosermon') {
    const verdict = ctx.services.account?.gate('cloudTranscription', 'minutes')
    if (verdict && !verdict.allowed) throw new DriverStartError(verdict.message, true)
    const token = await ctx.services.account?.token()
    if (!token) {
      throw new DriverStartError(
        'Sign in to your AutoSermon account to use AutoSermon Cloud transcription.',
        true
      )
    }
    const gateway = ctx.services.account?.gateway() ?? 'https://autosermon.app'
    return new WhisperHttpDriver(host, whisperEndpoint('autosermon', token, `${gateway}/api/v1`))
  }

  const key = await resolveApiKey(ctx, PROVIDER_SECRET[provider] ?? 'cloud')
  if (!key) {
    throw new DriverStartError(
      `No API key for ${PROVIDER_LABEL[provider] ?? provider}. Add one in Settings → Transcription, or switch to a Local model.`,
      true
    )
  }
  if (provider === 'deepgram') return new DeepgramDriver(host, key)
  if (provider === 'assemblyai') return new AssemblyAiDriver(host, key)
  if (provider === 'gemini') {
    const cfg = ctx.settings().ai.providers.gemini
    return new GeminiDriver(
      host,
      key,
      (cfg?.baseUrl?.trim() || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, ''),
      GEMINI_STT_MODEL
    )
  }
  const baseUrl =
    provider === 'openai' || provider === 'groq'
      ? ctx.settings().ai.providers[provider]?.baseUrl
      : undefined
  return new WhisperHttpDriver(host, whisperEndpoint(provider, key, baseUrl))
}

const createLocalDriver = async (host: DriverHost): Promise<TranscriptionDriver> => {
  const ctx = host.ctx

  /*
   * The engine first, then the model.
   *
   * Local mode is two halves: a whisper.cpp program, and a model for it to
   * read. AutoSermon downloads the models and ships no engine, so the engine
   * is the half that can actually be absent for good — and it used to be
   * checked second. An operator with a fresh install was told to download
   * 142MB, waited for it, pressed Start again, and only then found out there
   * was nothing to run it with.
   */
  const binary = await findLocalBinary(ctx)
  if (!binary) {
    /*
     * This used to say "Install it from Settings → Transcription", which was
     * advice the operator could not act on: that page installs models and has
     * never installed an engine. It now names the control that does something.
     */
    throw new DriverStartError(
      'Local mode needs a whisper.cpp program to run the model, and this installation has none. ' +
        'Point AutoSermon at one with “Locate engine” in Settings → Transcription, or use Cloud.',
      true
    )
  }

  const wanted = ctx.settings().transcription.localModel
  const def = LOCAL_MODELS.find((m) => m.id === wanted) ?? LOCAL_MODELS[1]
  const file = modelPath(ctx, def)
  if (!sizeLooksComplete(await fileSize(file), def.size)) {
    throw new DriverStartError(
      `The local speech model "${def.name}" is not installed. Open Settings → Transcription to install a model, or switch to Cloud.`,
      true
    )
  }

  return new LocalDriver(host, binary, file)
}

const createRemoteDriver = (host: DriverHost): TranscriptionDriver => {
  const url = remoteWsUrl(host.ctx.settings().transcription.remoteUrl)
  if (!url) {
    throw new DriverStartError(
      'No remote AutoSermon address is set. Enter one in Settings → Transcription, for example 192.168.1.20:9876.'
    )
  }
  return new RemoteDriver(host, url)
}

const driverFor = async (mode: TranscriptionMode, host: DriverHost): Promise<TranscriptionDriver> => {
  switch (mode) {
    case 'cloud':
      return createCloudDriver(host)
    case 'local':
      return createLocalDriver(host)
    case 'remote':
      return createRemoteDriver(host)
    default:
      return createCloudDriver(host)
  }
}

/**
 * Modes to try, in order, when the chosen one cannot start for a reason
 * another mode can solve.
 *
 * This used to end in 'browser', described as the one that "always works".
 * It never worked: Electron ships no Google API keys, so the Web Speech API
 * fails with a network error every time. Falling back to it turned a fixable
 * problem ("add a key", "install a model") into a misleading one about the
 * network, in the middle of a service.
 *
 * Remote is deliberately absent — it points at a specific machine the
 * operator named, so silently not using it would be a lie about where the
 * audio is going.
 */
const FALLBACKS: Record<TranscriptionMode, TranscriptionMode[]> = {
  cloud: ['local'],
  local: ['cloud'],
  remote: []
}

export const createDriver = async (
  mode: TranscriptionMode,
  host: DriverHost
): Promise<TranscriptionDriver> => {
  try {
    return await driverFor(mode, host)
  } catch (err) {
    if (!(err instanceof DriverStartError) || !err.degradable) throw err

    for (const next of FALLBACKS[mode] ?? []) {
      try {
        const driver = await driverFor(next, host)
        // Say so plainly: an operator must never wonder which engine is
        // running, especially when the answer changes what leaves the room.
        host.ctx.toast('warn', `${err.message} Using ${MODE_LABEL[next]} transcription instead.`)
        return driver
      } catch {
        // Try the next rung down.
      }
    }
    throw err
  }
}

const MODE_LABEL: Record<TranscriptionMode, string> = {
  cloud: 'cloud',
  local: 'local',
  remote: 'remote'
}
