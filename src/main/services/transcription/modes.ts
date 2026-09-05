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
    keep: /^(whisper-cli\.exe|whisper\.dll|ggml.*\.dll)$/i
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
}

/** What Settings shows for the engine, and why. */
export const localEngine = async (ctx: ServiceContext): Promise<LocalEngineInfo> => {
  const chosen = ctx.settings().transcription.localBinary?.trim()
  if (chosen) {
    if ((await fileSize(chosen)) > 0) return { path: chosen, source: 'chosen', missingChosen: false }
    return { path: null, source: null, missingChosen: true }
  }
  const override = process.env.AUTOSERMON_WHISPER_BIN
  if (override && (await fileSize(override)) > 0) return { path: override, source: 'env', missingChosen: false }
  // `bin` is where installLocalEngine puts what it downloaded; the models
  // root is where a build that shipped one would have put it.
  const roots: Array<[string, LocalEngineInfo['source']]> = [
    [path.join(ctx.paths.models, 'bin'), 'installed'],
    [ctx.paths.models, 'bundled']
  ]
  for (const [root, source] of roots) {
    for (const name of BINARY_NAMES) {
      const candidate = path.join(root, name)
      if ((await fileSize(candidate)) > 0) return { path: candidate, source, missingChosen: false }
    }
  }
  return { path: null, source: null, missingChosen: false }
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
class LocalDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'local'
  readonly wantsAudio = true

  private stdoutTail = ''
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
    this.host.setState('listening')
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
    // Whatever is still queued is the tail of the sermon; it is worth waiting
    // for, and each segment is a short-lived child that ends on its own.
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
      `No API key for ${PROVIDER_LABEL[provider] ?? provider}. Add one in Settings → Transcription, or switch to a Local model.`,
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
