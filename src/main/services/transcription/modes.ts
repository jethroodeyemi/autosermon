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
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { safeStorage } from 'electron'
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

/** Linear-interpolating resampler. Pure JS so nothing needs a native rebuild. */
export const resamplePcm16 = (pcm: Buffer, from: number, to: number): Buffer => {
  if (from === to || from <= 0 || to <= 0) return pcm
  const inCount = Math.floor(pcm.length / 2)
  if (inCount === 0) return Buffer.alloc(0)
  const ratio = from / to
  const outCount = Math.max(1, Math.floor(inCount / ratio))
  const out = Buffer.alloc(outCount * 2)
  for (let i = 0; i < outCount; i++) {
    const pos = i * ratio
    const i0 = Math.floor(pos)
    const i1 = Math.min(inCount - 1, i0 + 1)
    const frac = pos - i0
    const a = pcm.readInt16LE(i0 * 2)
    const b = pcm.readInt16LE(i1 * 2)
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a + (b - a) * frac))), i * 2)
  }
  return out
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

/* ---------------------------------------------------------------- secrets */

export type SecretProvider = 'deepgram' | 'assemblyai' | 'openai' | 'groq' | 'cloud'

interface SecretsLike {
  get?: (provider: string) => string | null | undefined | Promise<string | null | undefined>
}

const ENV_KEYS: Record<SecretProvider, string> = {
  deepgram: 'DEEPGRAM_API_KEY',
  assemblyai: 'ASSEMBLYAI_API_KEY',
  openai: 'OPENAI_API_KEY',
  groq: 'GROQ_API_KEY',
  cloud: 'AUTOSERMON_API_KEY'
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
  /** An ASR result: interim results replace, finals commit. */
  emitLine: (text: string, final: boolean) => void
  /** Driver-level lifecycle changes (connected, dropped, failed). */
  setState: (state: TranscriptionState, message?: string) => void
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

/* --------------------------------------------------------- browser driver */

/** The renderer already ran the ASR; text arrives ready to use. */
class BrowserDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'browser'
  readonly wantsAudio = false

  constructor(private readonly host: DriverHost) {}

  async start(): Promise<void> {
    this.host.setState('listening')
  }

  async stop(): Promise<void> {
    /* nothing to tear down — the renderer owns the recogniser */
  }

  pushAudio(): void {
    /* browser mode only pushes audio for the level meter */
  }

  pushText(text: string, final: boolean): void {
    this.host.emitLine(text, final)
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
class WhisperHttpDriver implements TranscriptionDriver {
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

  constructor(
    private readonly host: DriverHost,
    private readonly endpoint: WhisperEndpoint
  ) {}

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
    if (pcm16Rms(pcm) < 0.008) return // silence — do not spend a request on it
    const wav = wavFromPcm16(pcm)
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
    try {
      const res = await fetch(this.endpoint.url, {
        method: 'POST',
        headers: { Authorization: this.endpoint.auth },
        body: form
      })
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 200)
        this.host.setState('listening', `Transcription request failed (${res.status}): ${detail}`)
        return
      }
      const body = parseJson(await res.text())
      const text = body ? readString(body, 'text').trim() : ''
      if (text) this.host.emitLine(text, true)
    } catch (err) {
      this.host.setState('listening', err instanceof Error ? err.message : String(err))
    }
  }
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
    name: 'Base (English) — recommended',
    file: 'ggml-base.en.bin',
    size: 142 * MB,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin'
  },
  {
    id: 'whisper-small.en',
    name: 'Small (English) — more accurate',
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

let installing: string | null = null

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
  const part = `${target}.part`
  try {
    await fs.mkdir(ctx.paths.models, { recursive: true })
    ctx.toast('info', `Downloading ${def.name}…`)
    const res = await fetch(def.url)
    if (!res.ok || !res.body) {
      const error = `Download failed (${res.status} ${res.statusText}).`
      ctx.toast('error', error)
      return { ok: false, error }
    }
    const total = Number(res.headers.get('content-length') ?? 0) || def.size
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
        ctx.toast('info', `${def.name}: ${lastPct}%`)
      }
    }
    out.end()
    await once(out, 'finish')

    const actual = await fileSize(part)
    if (!sizeLooksComplete(actual, def.size)) {
      await fs.rm(part, { force: true })
      const error = `Download was incomplete (${Math.round(actual / MB)} MB of about ${Math.round(def.size / MB)} MB). Check the connection and try again.`
      ctx.toast('error', error)
      return { ok: false, error }
    }
    await fs.rename(part, target)
    ctx.toast('success', `${def.name} installed.`)
    return { ok: true }
  } catch (err) {
    await fs.rm(part, { force: true }).catch(() => undefined)
    const message = err instanceof Error ? err.message : String(err)
    ctx.toast('error', `Could not install ${def.name}: ${message}`)
    return { ok: false, error: message }
  } finally {
    installing = null
  }
}

const BINARY_NAMES =
  process.platform === 'win32'
    ? ['whisper-cli.exe', 'whisper.exe', 'main.exe']
    : ['whisper-cli', 'whisper', 'main']

/** whisper.cpp-style binary shipped next to the models, or pointed at by env. */
export const findLocalBinary = async (ctx: ServiceContext): Promise<string | null> => {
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

/* ----------------------------------------------------------- local driver */

const NOISE_LINE = /^\s*(\[[^\]]*\]\s*)?(\(|whisper_|main:|system_info|ggml_|\bBLANK_AUDIO\b)/i

/** Strip whisper.cpp's `[00:00:00.000 --> 00:00:02.000]` prefix. */
const cleanWhisperLine = (raw: string): string =>
  raw
    .replace(/^\s*\[[0-9:.\s>-]+\]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Runs a bundled whisper.cpp binary. The primary path streams a WAV on stdin;
 * builds that read stdin to EOF instead of streaming exit straight away, so the
 * driver notices and falls back to transcribing fixed windows from a temp file.
 * Either way whisper.cpp has no interim output, so every line is final.
 */
class LocalDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'local'
  readonly wantsAudio = true

  private child: ChildProcess | null = null
  private stdoutTail = ''
  private streaming = true
  private wroteHeader = false
  private running = false

  private buffer: Buffer[] = []
  private bytes = 0
  private segmentQueue: Promise<void> = Promise.resolve()
  private readonly windowBytes = TARGET_RATE * 2 * 6
  private readonly maxWindowBytes = TARGET_RATE * 2 * 12

  constructor(
    private readonly host: DriverHost,
    private readonly binary: string,
    private readonly model: string
  ) {}

  private args(input: string): string[] {
    const lang = this.host.ctx.settings().transcription.language || 'en'
    return [
      '-m',
      this.model,
      '-f',
      input,
      '-nt',
      '-l',
      lang,
      '-t',
      String(Math.max(2, Math.min(8, os.cpus().length - 1)))
    ]
  }

  async start(): Promise<void> {
    this.running = true
    this.buffer = []
    this.bytes = 0
    this.wroteHeader = false
    this.streaming = true
    this.spawnStreaming()
    this.host.setState('listening')
  }

  private spawnStreaming(): void {
    let child: ChildProcess
    try {
      child = spawn(this.binary, this.args('-'), { stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (err) {
      this.streaming = false
      this.host.setState('listening', err instanceof Error ? err.message : String(err))
      return
    }
    this.child = child
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.consume(chunk))
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', () => undefined) // whisper.cpp logs progress to stderr
    child.stdin?.on('error', () => undefined) // EPIPE once the child is gone
    child.on('error', () => {
      this.streaming = false
      this.child = null
    })
    child.on('exit', () => {
      this.child = null
      // The binary consumed stdin to EOF rather than streaming: switch strategy.
      if (this.running) this.streaming = false
    })
  }

  private consume(chunk: string): void {
    this.stdoutTail += chunk
    const parts = this.stdoutTail.split(/\r?\n/)
    this.stdoutTail = parts.pop() ?? ''
    for (const part of parts) this.emitParsed(part)
  }

  private emitParsed(raw: string): void {
    if (!raw.trim() || NOISE_LINE.test(raw)) return
    const text = cleanWhisperLine(raw)
    if (text) this.host.emitLine(text, true)
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (!this.running && !final) return
    if (this.streaming && this.child?.stdin?.writable) {
      if (!this.wroteHeader) {
        this.wroteHeader = true
        // Length fields are unknown up front; whisper.cpp reads until EOF.
        this.child.stdin.write(wavFromPcm16(Buffer.alloc(0)))
      }
      this.child.stdin.write(pcm)
      if (final) this.child.stdin.end()
      return
    }

    if (pcm.length) {
      this.buffer.push(pcm)
      this.bytes += pcm.length
    }
    if (!final && this.bytes < this.windowBytes) return

    const joined = Buffer.concat(this.buffer, this.bytes)
    let cut = joined.length
    if (!final) {
      cut =
        joined.length >= this.maxWindowBytes
          ? joined.length
          : quietCut(joined, this.windowBytes - TARGET_RATE * 2)
      if (cut < this.windowBytes && joined.length < this.maxWindowBytes) {
        this.buffer = [joined]
        this.bytes = joined.length
        return
      }
    }
    const window = Buffer.from(joined.subarray(0, cut))
    const rest = joined.subarray(cut)
    this.buffer = rest.length ? [Buffer.from(rest)] : []
    this.bytes = rest.length
    this.segmentQueue = this.segmentQueue.then(() => this.runSegment(window)).catch(() => undefined)
  }

  private async runSegment(pcm: Buffer): Promise<void> {
    if (pcm.length < TARGET_RATE || pcm16Rms(pcm) < 0.008) return
    const file = path.join(
      os.tmpdir(),
      `autosermon-asr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`
    )
    try {
      await fs.writeFile(file, wavFromPcm16(pcm))
      const child = spawn(this.binary, this.args(file), { stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        out += chunk
      })
      const code = await new Promise<number>((resolve) => {
        child.on('error', () => resolve(-1))
        child.on('exit', (value) => resolve(value ?? -1))
      })
      if (code !== 0) {
        this.host.setState('listening', `Local transcription exited with code ${code}.`)
        return
      }
      for (const line of out.split(/\r?\n/)) this.emitParsed(line)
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
    const child = this.child
    this.child = null
    if (child) {
      try {
        child.stdin?.end()
      } catch {
        /* already closed */
      }
      setTimeout(() => {
        if (child.exitCode === null && !child.killed) child.kill()
      }, 1500)
    }
    await this.segmentQueue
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
    return {
      url: `${trimmed || 'https://api.autosermon.app/v1'}/audio/transcriptions`,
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
  assemblyai: 'assemblyai'
}

const PROVIDER_LABEL: Record<string, string> = {
  autosermon: 'AutoSermon Cloud',
  deepgram: 'Deepgram',
  openai: 'OpenAI Whisper',
  groq: 'Groq Whisper',
  assemblyai: 'AssemblyAI'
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
      `No API key for ${PROVIDER_LABEL[provider] ?? provider}. Add one in Settings → Transcription, or switch to Browser mode.`,
      true
    )
  }
  if (provider === 'deepgram') return new DeepgramDriver(host, key)
  if (provider === 'assemblyai') return new AssemblyAiDriver(host, key)
  const baseUrl =
    provider === 'openai' || provider === 'groq'
      ? ctx.settings().ai.providers[provider]?.baseUrl
      : undefined
  return new WhisperHttpDriver(host, whisperEndpoint(provider, key, baseUrl))
}

const createLocalDriver = async (host: DriverHost): Promise<TranscriptionDriver> => {
  const ctx = host.ctx
  const wanted = ctx.settings().transcription.localModel
  const def = LOCAL_MODELS.find((m) => m.id === wanted) ?? LOCAL_MODELS[1]
  const file = modelPath(ctx, def)
  if (!sizeLooksComplete(await fileSize(file), def.size)) {
    throw new DriverStartError(
      `The local speech model "${def.name}" is not installed. Open Settings → Transcription to install a model, or switch to Browser or Cloud mode.`,
      true
    )
  }
  const binary = await findLocalBinary(ctx)
  if (!binary) {
    throw new DriverStartError(
      'The local speech engine is missing from this installation. Install it from Settings → Transcription, or switch to Browser or Cloud mode.',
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
    case 'browser':
    default:
      return new BrowserDriver(host)
  }
}

/**
 * Modes to try, in order, when the chosen one cannot start for a reason
 * another mode can solve. Browser is last because it always works: it needs
 * no key, no subscription and no downloaded model.
 *
 * Remote is deliberately absent — it points at a specific machine the
 * operator named, so silently not using it would be a lie about where the
 * audio is going.
 */
const FALLBACKS: Record<TranscriptionMode, TranscriptionMode[]> = {
  cloud: ['local', 'browser'],
  local: ['browser'],
  remote: [],
  browser: []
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
  remote: 'remote',
  browser: 'browser'
}
