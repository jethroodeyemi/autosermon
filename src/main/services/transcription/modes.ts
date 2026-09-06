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
import { LocalServer, serverBesideCli } from './local-server'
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
    name: 'Small (English) — recommended',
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
): Promise<Array<{ id: string; name: string; size: number; installed: boolean }>> =>
  Promise.all(
    LOCAL_MODELS.map(async (def) => ({
      id: def.id,
      name: def.name,
      size: def.size,
      installed: sizeLooksComplete(await fileSize(modelPath(ctx, def)), def.size)
    }))
  )

/** How long one window of audio takes this model, on this computer. */
export interface ModelSpeed {
  /** Milliseconds to transcribe `WINDOW_SECONDS` of audio. */
  ms: number
  /** Audio seconds processed per second of wall clock. Above 1 keeps up. */
  ratio: number
  measuredAt: number
}

/** The window the live driver actually uses, which is what must be beaten. */
export const WINDOW_SECONDS = 3

/**
 * Encoder frames handed to whisper. About ten seconds — three times what a
 * window holds, and a third of the cost of encoding a padded thirty.
 */
export const AUDIO_CTX = 512

/**
 * How often the growing window is transcribed provisionally.
 *
 * The final pass cannot run until a window is complete, which is the entire
 * reason a line used to appear seconds after it was said. This one runs on
 * whatever has been heard so far and shows it immediately, marked unfinished,
 * to be replaced when the window closes. At 175 ms a pass, six hundred
 * milliseconds is comfortably inside one core group.
 */
const INTERIM_MS = 400
/** Nothing shorter is worth showing; it decodes to a word or two of guesswork. */
const INTERIM_MIN_BYTES = TARGET_RATE * 2 * 0.8
/**
 * How much of the tail has to still contain speech for a provisional pass to
 * be worth running. Long enough to ride over the gap between two words, short
 * enough to notice the end of a sentence.
 */
const INTERIM_FRESH_BYTES = TARGET_RATE * 2 * 0.7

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
      language: ctx.settings().transcription.language || 'en',
      audioCtx: AUDIO_CTX
    })
    try {
      if (await server.start()) {
        const wav = wavFromPcm16(benchmarkPcm())
        // Once to warm anything lazy, then the measurement.
        await server.transcribe(wav, '')
        const started = Date.now()
        await server.transcribe(wav, '')
        const ms = Math.max(1, Date.now() - started)
        return { ok: true, speed: { ms, ratio: (WINDOW_SECONDS * 1000) / ms, measuredAt: Date.now() } }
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
      '1',
      '-bo',
      '1',
      '-sns',
      '-ac',
      String(AUDIO_CTX)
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
      speed: { ms, ratio: (WINDOW_SECONDS * 1000) / ms, measuredAt: Date.now() }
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

class LocalDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'local'
  readonly wantsAudio = true

  private running = false

  private buffer: Buffer[] = []
  private bytes = 0
  private segmentQueue: Promise<void> = Promise.resolve()
  private queued = 0
  private warnedBacklog = false

  /** Audio consumed into finished windows, so a line can be dated. */
  private consumedBytes = 0
  /*
   * No carried prompt.
   *
   * Handing the previous window's words back as context helps a model that is
   * hearing half a sentence, and it was measured as worth about nothing on
   * connected prose — while its failure is catastrophic. Given a prompt and a
   * window with little in it, the model reprints the prompt as though it had
   * heard it; that goes into the transcript, becomes the next prompt, and the
   * service fills with one sentence repeated. An exported transcript came back
   * with "Open the book." forty-six times and "I'm so sorry." fifty.
   *
   * It is not worth a fifty-line apology.
   */

  /*
   * A whisper that stays loaded, when the engine install has one.
   *
   * Spawning the command line tool pays for the process, the DLLs and the
   * whole model on every window — 425 ms against 175 ms measured on base.en
   * for the same three seconds of audio. Without it the second pass below
   * would cost more than it is worth.
   */
  private server: LocalServer | null = null
  /** When the last provisional pass ran, so they are paced rather than piled. */
  private lastInterim = 0
  private interimBusy = false
  /** The last provisional text, so an unchanged one is not sent again. */
  private lastInterimText = ''
  /** The last finished line, and how many windows in a row have matched it. */
  private lastRepeat = ''
  private repeats = 0

  /*
   * Three seconds, not six-to-twelve.
   *
   * Measured on the shipped tiny.en binary: a three second window transcribes
   * in about 250 ms, so the operator sees a line roughly two and a half
   * seconds after it is spoken, against six to twelve before. Accuracy went up
   * rather than down — word error over a fixed passage fell from the old
   * arrangement's to 2.1% — because the prompt below carries context across
   * the joins that the long window used to hold internally.
   *
   * Shorter still is worse, and measurably: at 1.5 s whisper starts inventing,
   * including the repetition loop `isRepetitionLoop` exists to catch.
   */
  private readonly windowBytes = TARGET_RATE * 2 * WINDOW_SECONDS
  private readonly maxWindowBytes = TARGET_RATE * 2 * 5

  constructor(
    private readonly host: DriverHost,
    private readonly binary: string,
    private readonly model: string
  ) {}

  private args(input: string): string[] {
    const lang = this.host.ctx.settings().transcription.language || 'en'
    const args = [
      '-m',
      this.model,
      '-f',
      input,
      '-nt',
      '-np',
      '-l',
      lang,
      '-t',
      String(Math.max(2, Math.min(8, os.cpus().length - 1))),
      /*
       * Greedy, no temperature fallback.
       *
       * whisper-cli defaults to a beam of 5 with 5 candidates. That is the
       * right trade for transcribing a file after the service; live, it pays
       * roughly double the time for an accuracy difference measured at nil
       * over these window lengths.
       *
       * The temperature fallback is deliberately left ON. Turning it off was
       * measured to save 13 ms, and it is the mechanism whisper uses to escape
       * a repetition loop — the failure short windows provoke most. Thirteen
       * milliseconds is not worth losing a window to.
       */
      '-bs',
      '1',
      '-bo',
      '1',
      /*
       * Whisper pads every input to its full 30 s encoder window, so a 3 s
       * window costs the same encode as a whole sermon paragraph unless the
       * audio context is cut down to fit. This is most of the speed-up.
       */
      /*
       * The encoder, cut to the length of a window.
       *
       * Whisper pads every input to thirty seconds and encodes all of it, so a
       * three second window costs a thirty second encode — 432 ms of a 623 ms
       * total. `-ac 512` gives it about ten seconds of context, three times
       * what a window holds, and takes the encode to 113 ms.
       *
       * This was removed once, correctly, on evidence from transcribing a
       * whole file: chained across a recording's thirty second segments it
       * duplicates sentences. That is not what happens here. Re-measured the
       * way the driver actually uses it — one short window at a time — 768,
       * 512 and 384 all produce the same words as full context, and only at
       * 256 does duplication start. 512 is taken with margin either side.
       */
      '-ac',
      String(AUDIO_CTX),
      // Stops the model emitting the [BLANK_AUDIO] and (music) tokens at the
      // source, rather than filtering them out afterwards.
      '-sns'
    ]
    return args
  }

  async start(): Promise<void> {
    this.running = true
    this.buffer = []
    this.bytes = 0
    this.consumedBytes = 0
    this.queued = 0
    this.warnedBacklog = false
    this.lastRepeat = ''
    this.repeats = 0
    this.lastInterim = 0
    this.interimBusy = false
    this.lastInterimText = ''

    /*
     * Bring the resident engine up before the first word rather than during
     * it. An engine install that predates it simply has no server beside the
     * command line tool, and the per-window spawn still works.
     */
    const serverBinary = serverBesideCli(this.binary)
    if (existsSync(serverBinary)) {
      const server = new LocalServer({
        binary: serverBinary,
        model: this.model,
        threads: Math.max(2, Math.min(8, os.cpus().length - 1)),
        language: this.host.ctx.settings().transcription.language || 'en',
        audioCtx: AUDIO_CTX
      })
      if (await server.start()) this.server = server
      else await server.stop()
    }

    this.host.setState('listening')
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (!this.running && !final) return
    if (pcm.length) {
      this.buffer.push(pcm)
      this.bytes += pcm.length
    }
    if (final && this.bytes === 0) return
    if (!final && this.bytes < this.windowBytes) {
      this.maybeInterim()
      return
    }
    /*
     * Emit every window the buffer now holds, not just one.
     *
     * Audio does not always arrive at the pace it was spoken — a busy main
     * process delivers several chunks together — and cutting only once per
     * arrival let the leftover grow until it hit the hard cap, so the same
     * sermon was cut in different places depending on how loaded the machine
     * happened to be. Draining makes the cut points a property of the audio.
     */
    do {
      this.emitWindow(final)
    } while (!final && this.bytes >= this.windowBytes)
  }

  /**
   * Transcribes what has been heard so far and shows it, unfinished.
   *
   * Without this the operator waits for a whole window before seeing anything,
   * which is what "not real time" means in practice: the words are correct and
   * they arrive after the sentence has ended. This shows them while it is
   * still being spoken and corrects them when the window closes.
   *
   * Skipped whenever the machine is already busy — a provisional line is worth
   * having only if it is early, and one that queues behind real work is
   * neither early nor final.
   */
  private maybeInterim(): void {
    if (!this.server || this.interimBusy || this.queued > 0) return
    if (this.bytes < INTERIM_MIN_BYTES) return
    const now = Date.now()
    if (now - this.lastInterim < INTERIM_MS) return
    this.lastInterim = now

    const partial = Buffer.concat(this.buffer, this.bytes)

    /*
     * Only while somebody is still talking.
     *
     * The buffer holds everything since the last window closed, so once a
     * sentence ends it keeps its shape — loud speech, then growing silence —
     * and reads as speech for as long as it sits there. Every pass then
     * re-transcribed the same words, so the transcript kept writing itself
     * with nobody in the room. What decides it is the audio arriving now, not
     * the audio still waiting.
     */
    const freshBytes = Math.min(partial.length, INTERIM_FRESH_BYTES)
    const fresh = partial.subarray(partial.length - freshBytes)
    if (!examineWindow(fresh).speech) return

    const atSeconds = this.consumedBytes / (TARGET_RATE * 2)

    this.interimBusy = true
    void this.server
      .transcribe(wavFromPcm16(partial), '')
      .then((raw) => {
        const text = cleanWhisperLine(raw)
        // Never let a provisional line become the context for a later one, and
        // never let one through that the model made up.
        if (!text || looksInvented(text) || isRepetitionLoop(text)) return
        if (text === this.lastInterimText) return
        this.lastInterimText = text
        this.host.emitLine(text, false, atSeconds)
      })
      .catch(() => undefined)
      .finally(() => {
        this.interimBusy = false
      })
  }

  private emitWindow(final: boolean): void {
    const joined = Buffer.concat(this.buffer, this.bytes)
    /*
     * Cut at the quietest moment in the last 40% of the window.
     *
     * Always a cut, never a deferral: the band is bounded above by the target
     * so whatever it finds is a window of usable length, and the old code's
     * "no good point yet, keep buffering" branch — which in practice never
     * ended until the hard cap — is gone.
     */
    const cut = final
      ? joined.length
      : joined.length >= this.maxWindowBytes
        ? this.maxWindowBytes
        : bandCut(joined, Math.floor(this.windowBytes * 0.6), this.windowBytes)

    const window = Buffer.from(joined.subarray(0, cut))
    const rest = joined.subarray(cut)
    this.buffer = rest.length ? [Buffer.from(rest)] : []
    this.bytes = rest.length

    const atSeconds = this.consumedBytes / (TARGET_RATE * 2)
    this.consumedBytes += window.length
    // The window that was being guessed at is settled now.
    this.lastInterimText = ''

    /*
     * A machine that cannot keep up drops audio instead of falling behind.
     *
     * The queue was an unbounded serial chain: on a slow machine, or with a
     * larger model, every window that took longer than it lasted pushed the
     * transcript further behind the room, with nothing said about it. The
     * operator would rather lose a sentence than watch the transcript drift
     * minutes behind the preacher.
     */
    if (!final && this.queued >= 3) {
      if (!this.warnedBacklog) {
        this.warnedBacklog = true
        this.host.ctx.toast(
          'warn',
          'Local transcription cannot keep up on this computer. Some audio is being skipped — try a smaller model.'
        )
      }
      return
    }

    this.queued += 1
    this.segmentQueue = this.segmentQueue
      .then(() => this.runSegment(window, atSeconds))
      .catch(() => undefined)
      .finally(() => {
        this.queued -= 1
      })
  }

  private emitParsed(raw: string, atSeconds: number): void {
    if (!raw.trim() || TOOL_LINE.test(raw)) return
    const text = cleanWhisperLine(raw)
    if (!text) return
    /*
     * The model's stock answers to quiet audio, for the windows that get past
     * the gate — a cough or a chair scrape has the shape of speech.
     */
    if (looksInvented(text)) return
    if (isRepetitionLoop(text)) return

    /*
     * The same line over and over, window after window.
     *
     * A preacher repeats a reference for emphasis, twice or occasionally
     * three times, so a plain "drop anything matching the last line" guard
     * throws away real speech — it did, and a reference given six times
     * reached the transcript once. Beyond a third identical window in a row
     * nobody is repeating themselves; the model is.
     */
    const key = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
    if (key && key === this.lastRepeat) {
      this.repeats += 1
      /*
       * Generous, because this is the wrong layer to be strict at.
       *
       * A preacher gives a reference six or seven times while the congregation
       * finds it, and every one of those belongs in the transcript. What this
       * catches is the model's runaway, which does not stop at seven — it ran
       * to fifty in a reported service. The gate that decides whether anybody
       * spoke is what keeps those windows away from the model in the first
       * place; this is only a backstop for when one gets through.
       */
      if (this.repeats >= 8) return
    } else {
      this.lastRepeat = key
      this.repeats = 0
    }
    /*
     * Repetition is not an error. Preachers repeat themselves.
     *
     * There used to be a guard here that dropped any line matching the one
     * before it, added when a window of near-silence made the model reprint
     * its own prompt. It cost far more than it saved: saying "Genesis one one"
     * six times put one line in the transcript and silently discarded five,
     * and the lines that survived were the misheard ones — because those were
     * the only ones that differed from what came before.
     *
     * The echo it was guarding does not happen now that the temperature
     * fallback is back on and the audio context is whole: twelve seconds of
     * room tone after a passage produces nothing at all.
     */
    this.host.emitLine(text, true, atSeconds)
  }

  private async runSegment(pcm: Buffer, atSeconds: number): Promise<void> {
    /*
     * Nothing worth running the model over.
     *
     * Not merely a saving. A window of room tone does not come back empty, it
     * comes back invented — "you", "Thank you.", "1. 1. 1. 1." — and those
     * reach the transcript and the verse detector as though somebody had said
     * them. The level test this replaced could not tell a quiet hall from a
     * loud one; `examineWindow` looks at the shape instead.
     */
    if (pcm.length < TARGET_RATE) return
    const verdict = examineWindow(pcm)
    // What the room sounded like, whether or not it becomes words.
    this.host.onSound?.({ voiced: verdict.reason === 'voiced', speech: verdict.reason === 'speech', atSeconds })
    if (!verdict.speech) return

    /*
     * The resident engine when there is one. Same model, same flags, without
     * paying for the process and the model load on every window.
     */
    const server = this.server
    if (server) {
      try {
        const raw = await server.transcribe(wavFromPcm16(pcm), '')
        for (const line of raw.split(/\r?\n/)) this.emitParsed(line, atSeconds)
        return
      } catch (err) {
        // Fall through to the command line tool rather than lose the window.
        this.host.setState(
          'listening',
          err instanceof Error ? err.message : String(err)
        )
      }
    }

    const file = path.join(
      os.tmpdir(),
      `autosermon-asr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`
    )
    try {
      await fs.writeFile(file, wavFromPcm16(pcm))
      const child = spawn(this.binary, this.args(file), {
        stdio: ['ignore', 'pipe', 'pipe'],
        /*
         * whisper-cli is a console program, so without this Windows opens a
         * console window for it — once per window, which after this change is
         * every three seconds. A black box that steals focus during a service,
         * over the projected output, is not something a church can live with.
         * The two other places this file spawns the binary already pass it.
         */
        windowsHide: true
      })
      let out = ''
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        out += chunk
      })
      /*
       * stderr is drained, not merely opened.
       *
       * whisper-cli writes its banner and timings there. An unread pipe fills
       * at 64 KB and then blocks the child forever — and because segments run
       * one after another, one blocked child stops transcription for the rest
       * of the service with nothing said about it.
       */
      let err = ''
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (chunk: string) => {
        err = (err + chunk).slice(-2000)
      })
      /*
       * And a watchdog, because a wedged child would otherwise hold the queue
       * open for the whole service. Ten seconds is far beyond the ~250 ms a
       * window of this length takes even on a slow machine.
       */
      const watchdog = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* already gone */
        }
      }, 10_000)
      watchdog.unref?.()
      const code = await new Promise<number>((resolve) => {
        child.on('error', () => resolve(-1))
        child.on('exit', (value) => resolve(value ?? -1))
      }).finally(() => clearTimeout(watchdog))
      if (code !== 0) {
        /*
         * 'error', not 'listening'.
         *
         * The message was attached to the 'listening' state, and the panel
         * only shows a message when the state is 'error' — so a missing DLL or
         * a broken model produced a permanent "Listening…" over an empty
         * transcript, which is the exact failure this was written to report.
         */
        this.host.setState(
          'error',
          `Local transcription failed (exit ${code}). ${err.split(/\r?\n/).filter(Boolean).pop() ?? ''}`.trim()
        )
        return
      }
      for (const line of out.split(/\r?\n/)) this.emitParsed(line, atSeconds)
    } catch (err) {
      this.host.setState('listening', err instanceof Error ? err.message : String(err))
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
     * Transcribe what is still buffered before finishing.
     *
     * Up to a full window of audio sits here when Stop is pressed, and it was
     * thrown away: the renderer does send a final push, but by the time it has
     * seen the state change and torn the microphone down, the service has
     * already dropped the driver, so the push arrives with nowhere to go. The
     * closing words of every service were lost, every time.
     */
    if (this.bytes > 0) this.pushAudio(EMPTY_PCM, true)
    // Whatever is queued is the tail of the sermon; it is worth waiting for,
    // and each segment is a short-lived child that ends on its own.
    await this.segmentQueue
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
