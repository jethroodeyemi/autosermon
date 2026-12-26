/**
 * Transcription drivers — one per capture mode, all behind the same interface.
 *
 * The main process never opens a microphone. The renderer owns getUserMedia and
 * pushes either already-recognised text (browser mode, Web Speech API) or raw
 * audio through `transcribe:pushText` / `transcribe:pushAudio`. Drivers here
 * receive audio already normalised to **16 kHz mono signed 16-bit little-endian
 * PCM** (the window resamples it on the way out), and every
 * driver funnels its results through a single `emitLine` callback so session
 * bookkeeping has one entry point.
 */
import { tr } from '../../../shared/i18n'
import { serverText } from '../../../shared/server-texts'
import { plainWords } from '../../../shared/words'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { INSTALL_MS, renameWhenFree } from '../../rename'
import { examineWindow, looksInvented } from './voice-gate'
import { soundReport, type SoundReport } from './sound-shape'
import { AUDIO_CONTEXT_FRAMES, AUDIO_CONTEXT_SECONDS, LocalServer, serverBesideCli, type Hypothesis } from './local-server'
import { provenBackend } from './gpu'
import {
  NVIDIA_DEFAULT,
  NVIDIA_MODELS,
  componentDir as nvidiaComponentDir,
  engineInstalled as nvidiaEngineInstalled,
  fitsNvidia,
  installNvidiaModel,
  isNvidia as isNvidiaModel,
  NVIDIA_MULTILINGUAL,
  nvidiaHears,
  nvidiaModel,
  modelBytes as nvidiaBytes,
  modelInstalled as nvidiaInstalled,
  nativeFor,
  type InstallProgress
} from './nvidia/install'
import { log } from '../../log'
import { CLOUD_TRANSCRIPTION_LIVE } from '../../../shared/cloud'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { safeStorage } from 'electron'
import { unzipSync } from 'fflate'
import WebSocket, { type RawData } from 'ws'
import type { ServiceContext } from '../../context'
import { baseLanguage, sermonLanguage } from '../../../shared/languages'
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
/*
 * It repeats whole clauses, not just a few words, and not always to the end.
 *
 * This used to look only at the last eight words and only where they sat at
 * the very end of the line. A real sermon window came back as nine copies of
 * "basically telling us, church, that all that you have acquired in the world
 * is" — fourteen words, and the ninth copy trailed off differently, so both
 * conditions missed it and a hundred and fifty invented words went to the
 * operator and the director. Any clause repeated back to back four times is
 * the failure: a preacher says a line three times for emphasis, and never a
 * fourteen-word one word for word.
 */
export const isRepetitionLoop = (text: string): boolean => {
  const words = plainWords(text)
  if (words.length < 24) return false
  for (let span = 1; span * 4 <= words.length && span <= 20; span += 1) {
    for (let start = 0; start + span * 4 <= words.length; start += 1) {
      const block = words.slice(start, start + span).join(' ')
      let at = start + span
      let hits = 1
      while (at + span <= words.length && words.slice(at, at + span).join(' ') === block) {
        hits += 1
        at += span
      }
      if (hits >= 4) return true
      // Nothing inside a run that already fell short can start a longer one.
      if (hits > 1) start = at - span - 1
    }
  }
  return false
}

/* ---------------------------------------------------------------- secrets */

export type SecretProvider = 'openai' | 'groq' | 'cloud' | 'gemini'

interface SecretsLike {
  get?: (provider: string) => string | null | undefined | Promise<string | null | undefined>
}

const ENV_KEYS: Record<SecretProvider, string> = {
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
  /**
   * @param heardAt wall clock at which the newest audio behind these words
   * arrived, so the distance from the room to the screens is `Date.now()`
   * minus this and nothing has to be calibrated. Audio seconds cannot serve:
   * a replay pushes sound faster than it counts it, so the driver's audio
   * clock ran up to nineteen seconds ahead of the harness's and the
   * subtraction came out negative.
   */
  /**
   * @param ahead the provisional text runs ahead of finals still to come: a
   * driver that settles a sentence after the next one has started (see
   * nvidia/driver.ts) shows the unsettled sentence provisionally, and the
   * final that replaces it arrives later. Such text never ends a paragraph and
   * is never written down when one ends, or it would be there twice.
   * @param quiet seconds of audio heard after the newest word of provisional
   * text began, where the driver knows it: a number the words end on with
   * enough quiet after it is whole (see DetectorHandle.onProvisionalLine).
   */
  emitLine: (text: string, final: boolean, atSeconds?: number, heardAt?: number, ahead?: boolean, quiet?: number) => void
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
  onSound?: (sound: SoundReport) => void
  /**
   * Heard words with the second each began, on the same clock as `onSound`:
   * settled ones, and while the room sings a newer reading of the last few
   * seconds. The song follower places the room line by line by them.
   */
  onWords?: (words: Array<[string, number]>, settled: boolean) => void
  /**
   * The speaker embedding of each two seconds of sound from `atSeconds`, on
   * the same clock as `onSound`: the session model hears a new voice take the
   * microphone by them. The NVIDIA engine only, with its speaker model.
   */
  onVoice?: (atSeconds: number, embedding: Float32Array) => void
  /**
   * What an AudioSet tagger heard in the same two seconds: the probabilities of
   * sound-tags.ts TAG_LABELS, in that order. The NVIDIA engine only, with its
   * speaker model and tagger.
   */
  onTags?: (atSeconds: number, probs: Float32Array) => void
}

export interface TranscriptionDriver {
  readonly mode: TranscriptionMode
  /** True when the renderer should stream audio to this driver. */
  readonly wantsAudio: boolean
  /** The local model this driver has loaded, so Settings cannot delete it from under it. */
  readonly modelId?: string
  start: () => Promise<void>
  /** `quitting`: the app is closing, so nothing more is read; an NVIDIA thread is ended by endEngines. */
  stop: (opts?: { quitting?: boolean }) => Promise<void>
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

/**
 * A refused transcription request, in the service's own sentence when it gave
 * one ("Incorrect API key provided", "API key not valid"), never its raw body.
 */
const requestFailure = (status: number, body: string): string => {
  const parsed = parseJson(body)
  const error = parsed?.error
  const nested = error && typeof error === 'object' ? (error as Record<string, unknown>) : null
  const raw = typeof error === 'string' ? error : nested ? readString(nested, 'message') : parsed ? readString(parsed, 'message') : ''
  const said = raw.replace(/\s+/g, ' ').trim()
  if (/^[A-Z]/.test(said) && said.length <= 200) return /[.!?]$/.test(said) ? serverText(said) : `${said}.`
  if (status === 401 || status === 403) return tr('The API key was rejected. Check it in Settings → Transcription.')
  if (status === 429) return tr('Too many transcription requests. Try again in a moment.')
  if (status >= 500) return tr('The transcription service is unavailable right now.')
  return tr('The transcription service could not transcribe that audio.')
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

    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => {
          ws.off('error', reject)
          /*
           * Here, not after the wait: a server that speaks at once can have its
           * first words in the packet that opens the socket, and they are read
           * before the wait is over. They were lost.
           */
          this.take(ws)
          resolve()
        })
        ws.once('error', reject)
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      try {
        ws.terminate()
      } catch {
        /* already gone */
      }
      if (first) throw new DriverStartError(message)
      this.scheduleRetry()
    }
  }

  /** The socket is open: what it says is heard from here on. */
  private take(ws: WebSocket): void {
    // Stopped while a dropped connection was being opened again.
    if (!this.running) {
      ws.terminate()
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
        this.host.ctx.toast('warn', tr('Transcription connection dropped. Reconnecting…'))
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

/*
 * Deepgram and AssemblyAI drivers used to sit here. Neither could be used: the
 * key store has no slot for them, so no key could be entered, and AssemblyAI's
 * endpoint was its retired v2 realtime API. They were listed as "not supported
 * yet" and are gone rather than kept as code nothing can reach.
 */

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
  /** Windows thrown away because the recogniser was too far behind. */
  private dropped = 0
  /**
   * Seconds of audio already cut into windows, which is when the next one
   * begins.
   *
   * Every hosted recogniser here batches, and a batch comes back well after
   * the audio it describes — so the words have to carry the time they were
   * spoken or nothing downstream can place them. Without it a paragraph never
   * ends: the twenty-five second cap is measured in audio and skipped
   * entirely when there is no audio time, and the fallback gap is wall clock,
   * which a four-to-nine second window never exceeds. Measured over half an
   * hour of a real service through Gemini: **two** paragraphs, one of them
   * 1774 characters and still growing, against about eighty for the same
   * audio locally. The song matcher and the verse detector are each handed a
   * paragraph, so both were being handed the whole morning at once.
   */
  private consumed = 0

  private readonly minBytes = TARGET_RATE * 2 * 4 // ~4 s
  private readonly maxBytes = TARGET_RATE * 2 * 9 // hard cut
  /**
   * How long one request may take before it is abandoned.
   *
   * Three windows may be in flight; past that the rest is dropped to catch up.
   * That is a reasonable way to shed load and a catastrophic way to fail,
   * because the count is only ever decremented when a request settles — so one
   * request that never settles wedges the driver for the rest of the service.
   * `fetch` has no timeout of its own, and nothing else here supplied one.
   *
   * Watched on a real service through Gemini: the transcript stopped dead at
   * 32:48 and the count of windows never dropped below three again. Every
   * window for the next four minutes was discarded, the screens froze on the
   * song that was up, and nothing anywhere said why — no error, no toast, a
   * service quietly transcribing nothing.
   *
   * Twenty seconds is far beyond a healthy request: the same window measured
   * against Gemini three times running came back in 1.3, 1.5 and 1.7 seconds.
   * Anything near this is already lost, and abandoning it costs one window
   * where hanging costs the morning.
   */
  private readonly deadlineMs = 20_000

  constructor(protected readonly host: DriverHost) {}

  /**
   * One window, as a WAV. Returns the words, or throws with a reason.
   *
   * `signal` aborts when the deadline passes; pass it to whatever performs the
   * request so the connection is actually dropped rather than left open.
   */
  protected abstract send(wav: Buffer, signal: AbortSignal): Promise<string>

  async start(): Promise<void> {
    this.running = true
    this.buffer = []
    this.bytes = 0
    this.consumed = 0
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
    // Where this window sits on the capture clock. Advanced whether or not the
    // window is sent, so a dropped one does not shift everything after it.
    const at = this.consumed
    this.consumed += window.length / (TARGET_RATE * 2)

    if (this.queued >= 3) {
      this.dropped += 1
      /*
       * Said once to the operator, and every time to the log.
       *
       * A single toast is right for the room — an operator cannot act on a
       * warning repeated every four seconds — and wrong for working out
       * afterwards what happened. Four minutes of a service once went missing
       * here with no record of it anywhere, because the toast had already been
       * shown and nothing else was written down.
       */
      if (!this.warnedBacklog) {
        this.warnedBacklog = true
        this.host.ctx.toast('warn', tr('Transcription fell behind and skipped some audio.'))
      }
      log.warn(`transcription: dropped a window at ${at.toFixed(1)}s (${this.dropped} so far)`)
      return
    }
    this.queued++
    this.inflight = this.inflight
      .then(() => this.transcribe(window, at))
      .catch(() => undefined)
      .finally(() => {
        this.queued--
        // Caught up: a later backlog is a new event and worth saying again.
        if (this.queued === 0 && this.warnedBacklog) {
          this.warnedBacklog = false
          log.info(`transcription: caught up after dropping ${this.dropped} window(s)`)
        }
      })
  }

  private async transcribe(pcm: Buffer, at: number): Promise<void> {
    // Silence — do not spend a request on it, and do not invite the invented
    // sentence a hosted model returns for one either.
    const verdict = examineWindow(pcm)
    this.host.onSound?.(soundReport(verdict, pcm, at))
    if (!verdict.speech) return
    try {
      /*
       * The deadline is enforced here as well as passed down, because a driver
       * that ignores the signal, or a hang anywhere but the socket, would
       * otherwise still wedge the queue — and that is the failure this exists
       * to make impossible rather than merely unlikely.
       */
      const guard = new AbortController()
      const timer = setTimeout(() => guard.abort(), this.deadlineMs)
      timer.unref?.()
      const text = await Promise.race([
        this.send(wavFromPcm16(pcm), guard.signal),
        new Promise<never>((_, reject) => {
          guard.signal.addEventListener('abort', () =>
            reject(new Error(tr('The transcription service did not respond in time.')))
          )
        })
      ]).finally(() => clearTimeout(timer))
      const said = text.trim()
      // The window runs from `at` for its own length; its newest word is the end.
      if (said) this.host.emitLine(said, true, at)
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

  protected async send(wav: Buffer, signal: AbortSignal): Promise<string> {
    // Copy into a plain Uint8Array: a Buffer may sit on a SharedArrayBuffer,
    // which Blob does not accept.
    const bytes = new Uint8Array(wav.byteLength)
    bytes.set(wav)
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav')
    form.append('model', this.endpoint.model)
    form.append('response_format', 'json')
    form.append('temperature', '0')
    form.append('language', baseLanguage(sermonLanguage(this.host.ctx.settings())))
    const res = await fetch(this.endpoint.url, {
      method: 'POST',
      headers: { Authorization: this.endpoint.auth },
      signal,
      body: form
    })
    if (!res.ok) {
      throw new Error(requestFailure(res.status, await res.text()))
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

  /**
   * The language, named rather than coded.
   *
   * The setting holds a whisper language code, because that is what whisper
   * takes. Passed straight through, the prompt read "The speaker is using
   * en." — an instruction to a chat model that means very little, and this
   * one is being asked to transcribe a Nigerian congregation singing. The
   * platform can turn a code into a name; where it cannot, saying nothing is
   * better than saying "en".
   */
  private language(): string {
    const code = sermonLanguage(this.host.ctx.settings())
    try {
      const named = new Intl.DisplayNames(['en'], { type: 'language' }).of(code)
      return named && named.toLowerCase() !== code.toLowerCase() ? named : ''
    } catch {
      return ''
    }
  }

  private prompt(): string {
    const lang = this.language()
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

  protected async send(wav: Buffer, signal: AbortSignal): Promise<string> {
    const url = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.key)}`
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal,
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
      throw new Error(requestFailure(res.status, await res.text()))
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

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

/**
 * Consumes another AutoSermon's transcript.
 *
 * That computer serves it on its /ws hub (server/sockets.ts) whenever its
 * server is on, and publishes every recogniser result on the `transcript`
 * channel as it is heard (index.ts). This used to connect to /transcribe,
 * which nothing AutoSermon runs has ever served, so Remote mode could not
 * reach another AutoSermon at all.
 *
 * The frames are the recogniser's own results, not the other machine's
 * paragraphs, so this side keeps its own paragraphs, detector and history
 * exactly as it would for any streaming recogniser.
 */
class RemoteDriver extends SocketDriver {
  readonly mode: TranscriptionMode = 'remote'
  readonly wantsAudio = false
  /**
   * The hub answers a subscription with the latest frame it holds before
   * anything live. That frame was said before this connection — on a
   * reconnect it is the last final already written — so it is skipped.
   */
  private replayPending = false

  constructor(
    host: DriverHost,
    private readonly url: string
  ) {
    super(host)
  }

  async start(): Promise<void> {
    try {
      await super.start()
    } catch {
      throw new DriverStartError(unreachable(this.url))
    }
  }

  protected async open(): Promise<WebSocket> {
    return new WebSocket(this.url)
  }

  protected onOpen(): void {
    this.replayPending = true
    this.send(JSON.stringify({ sub: ['transcript'] }))
  }

  protected onMessage(data: RawData): void {
    const text = asText(data)
    const msg = parseJson(text)
    if (!msg) {
      const plain = text.trim()
      if (plain) this.host.emitLine(plain, true)
      return
    }
    // A hub frame: { ch, at, origin, data }.
    if (typeof msg.ch === 'string') {
      if (msg.ch === 'hello') {
        // The other desk is open to this one only with its API token (a second hello says which channel it kept back).
        const denied = record(msg.data)?.denied
        if (Array.isArray(denied) && denied.includes('transcript')) {
          this.replayPending = false
          this.host.setState('error', tokenNeeded())
        }
        return
      }
      if (msg.ch !== 'transcript') return
      if (this.replayPending) {
        this.replayPending = false
        return
      }
      const payload = record(msg.data)
      const result = record(payload?.state) ?? payload
      const value = result ? readString(result, 'text').trim() : ''
      if (!result || !value) return
      // `ahead` too: the other machine's provisional text may run ahead of its finals (DriverHost).
      this.host.emitLine(value, result.final === true, undefined, undefined, result.ahead === true)
      return
    }
    // A server that is not AutoSermon: a {line} envelope or a bare {text, final} frame.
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

  protected closeFrame(ws: WebSocket): void {
    // Nothing to flush from a remote; closing at once spares stop() its wait for a tail.
    ws.close()
  }

  pushAudio(): void {
    /* the remote instance captures its own audio */
  }
}

/** The port an AutoSermon serves on unless Settings → Network says otherwise. */
const AUTOSERMON_PORT = 9876

/**
 * Where another AutoSermon serves its transcript: the /ws hub on its port.
 *
 * The operator types what Settings → Network shows on that computer,
 * "192.168.1.20:9876", or only the address, and gets its hub. http(s):// and
 * ws(s):// are accepted. A URL naming some other path is used as typed, so a
 * server that is not AutoSermon still works where it streams text.
 */
export const remoteWsUrl = (raw: string): string => {
  const typed = raw.trim()
  if (!typed) return ''
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `ws://${typed}`
  let url: URL
  try {
    url = new URL(withScheme.replace(/^http(s?):/i, 'ws$1:'))
  } catch {
    return ''
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return ''
  if (url.pathname === '/' || url.pathname === '') {
    url.pathname = '/ws'
    // URL forgets a port that is the scheme's default, so ask what was typed.
    const authority = withScheme.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0]
    if (!/:\d+$/.test(authority)) url.port = String(AUTOSERMON_PORT)
  }
  url.hash = ''
  return url.toString()
}

/** What to say when the other computer answers but keeps its transcript back. */
const tokenNeeded = (): string => tr('That computer needs its API token. Add ?token= and the token to the address.')

/** The one thing to say when the other computer does not answer. */
const unreachable = (url: string): string => {
  let where = url
  try {
    where = new URL(url).host
  } catch {
    /* say the URL as it is */
  }
  return tr('No AutoSermon answered at {address}. Turn on its local server in Settings → Network.', { address: where })
}

/**
 * Settings' Test button: connects exactly as Remote mode will.
 *
 * The page used to fetch the typed address from the renderer, which the other
 * computer refuses (its pages send no CORS headers) and which never touched
 * the socket Remote mode actually uses.
 */
export const testRemote = async (raw: string): Promise<{ ok: boolean; ms?: number; error?: string }> => {
  const url = remoteWsUrl(raw)
  if (!url) return { ok: false, error: tr('Enter the other computer’s address, for example 192.168.1.20:9876.') }
  const started = Date.now()
  return new Promise((resolve) => {
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch {
      resolve({ ok: false, error: unreachable(url) })
      return
    }
    const done = (result: { ok: boolean; ms?: number; error?: string }): void => {
      clearTimeout(timer)
      ws.removeAllListeners()
      // Swallow whatever a socket being torn down mid-handshake still emits.
      ws.on('error', () => undefined)
      try {
        ws.terminate()
      } catch {
        /* already gone */
      }
      resolve(result)
    }
    let timer = setTimeout(() => done({ ok: false, error: unreachable(url) }), 5000)
    /*
     * Answering is not enough: the other desk may keep its transcript back from
     * a caller with no token. Ask for it, as Remote mode will, and wait for
     * the first word on it. A server that never says anything is not
     * AutoSermon's and is taken as it is.
     */
    ws.once('open', () => {
      const answered = Date.now() - started
      clearTimeout(timer)
      timer = setTimeout(() => done({ ok: true, ms: answered }), 1500)
      ws.on('message', (data: RawData) => {
        const msg = parseJson(asText(data))
        if (!msg || typeof msg.ch !== 'string') return
        const denied = record(msg.data)?.denied
        if (msg.ch === 'hello' && Array.isArray(denied) && denied.includes('transcript')) {
          done({ ok: false, error: tokenNeeded() })
        } else if (msg.ch === 'transcript') {
          done({ ok: true, ms: answered })
        }
      })
      try {
        ws.send(JSON.stringify({ sub: ['transcript'] }))
      } catch {
        done({ ok: true, ms: answered })
      }
    })
    ws.once('error', () => done({ ok: false, error: unreachable(url) }))
  })
}

/* ----------------------------------------------------------- local models */

/**
 * How good a model is, in the operator's words.
 *
 * A fixed property of the model, not of the computer: Small is more accurate
 * than Base whether or not this machine can run it. Whether it can is the
 * separate "Recommended" badge, and keeping the two apart is what stops the
 * list contradicting itself.
 */
const MB = 1024 * 1024

export type LocalModelTag = 'fast' | 'accurate'

interface LocalModelDef {
  id: string
  name: string
  tag: LocalModelTag
  file: string
  /** Exact bytes, so a truncated download is caught rather than rounded past. */
  size: number
  url: string
}

/**
 * The models AutoSermon offers, all multilingual.
 *
 * The English-only builds are gone. They were never better on this church's
 * speech and they are deaf to its singing: given twenty seconds of a
 * congregation singing "Oh be lifted, above all other gods", small.en wrote
 * "Woe be lique t'er" and medium.en wrote nothing at all, while the
 * multilingual build of the same size wrote "we'll be lifted up over all the
 * goats, we lay our trust and worship" — close enough for the song follower to
 * place. Multilingual Small also beat small.en on plain speech and ran faster
 * (29.1% word error at 0.18 of real time against 30.7% at 0.28).
 *
 * And only two, beside NVIDIA's pair, which is the default. Small is the one
 * for a computer with a graphics chip and the better ear for a full band
 * until the pair is given a clean vocal; Base is for a computer the pair does
 * not fit. Tiny was too inaccurate to be worth offering once Base fitted
 * everywhere it did, and Large v3 Turbo took 0.97 s a window on the church's
 * graphics chip, which is the whole of the verse budget.
 */
export const LOCAL_MODELS: LocalModelDef[] = [
  {
    id: 'whisper-base',
    name: 'Base',
    tag: 'fast',
    file: 'ggml-base.bin',
    size: 147_951_465,
    // A commit, not `main`, which can move (see nvidia/install.ts NvidiaComponent.rev).
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin'
  },
  {
    id: 'whisper-small',
    name: 'Small',
    tag: 'accurate',
    file: 'ggml-small.bin',
    size: 487_601_967,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin'
  }
]

/**
 * What an install that predates this list should use instead.
 *
 * An operator sitting on a model that is no longer offered must not find Local
 * mode broken on a Sunday because the id in their settings no longer exists.
 * Each goes to the nearest thing kept: a small whisper to Base, a large one to
 * Small, and anything on the processor's other engines to NVIDIA's pair.
 */
export const REPLACED_MODELS: Record<string, string> = {
  'whisper-tiny.en': 'whisper-base',
  'whisper-base.en': 'whisper-base',
  'whisper-small.en': 'whisper-small',
  'whisper-medium.en': 'whisper-small',
  'whisper-tiny': 'whisper-base',
  'whisper-large-v3-turbo': 'whisper-small',
  'moonshine-tiny': NVIDIA_DEFAULT,
  'moonshine-small': NVIDIA_DEFAULT,
  'moonshine-medium': NVIDIA_DEFAULT
  // NVIDIA's 160 ms pairing was here from 25 Sep to 13 Dec, and is offered again for strong computers.
}

/** The id to actually use, following a rename if the settings hold an old one. */
export const resolveModelId = (id: string): string =>
  LOCAL_MODELS.some((m) => m.id === id) || NVIDIA_MODELS.some((m) => m.id === id) ? id : (REPLACED_MODELS[id] ?? NVIDIA_DEFAULT)

/**
 * The model this computer can hold and keep up with.
 *
 * Small, and the multilingual one rather than the English-only build of the
 * same size. Scored against Gemini's transcript of six minutes of this
 * church's own service it is both better and faster — 29.1% word error at
 * 0.18 of real time, against small.en's 30.7% at 0.28 — and it is the only
 * model in reach that hears the choir at all. Given twenty seconds of a
 * worship song, small.en wrote "Woe be lique t'er" and the multilingual model
 * wrote "we'll be lifted up over all the goats, we lay our trust and worship",
 * which is close enough to the sheet's "Oh be lifted, above all other gods,
 * we lay our crowns and worship you" for the song follower to place it.
 *
 * All of that is below NVIDIA's pair, which is recommended wherever it fits;
 * this ladder is for the computers it does not.
 */
export const recommendedLocalModel = (
  measured?: Record<string, ModelSpeed>,
  /**
   * Whether the engine is running on a graphics chip.
   *
   * It changes the answer outright rather than by a margin: a model several
   * times too slow on the processor runs comfortably inside real time on a
   * graphics chip the engine can use. So an accelerated engine gets the most
   * accurate whisper model straight away, before anything is timed.
   */
  accelerated = false,
  /** The recognition language; NVIDIA's default pair hears English only. */
  language = 'en'
): string => {
  /*
   * NVIDIA's pair wherever it fits (see nvidia/driver.ts), for English.
   *
   * Live on the church's own recordings it found every reference whisper Small
   * found and one more, put verses up in a third of the time, settled text
   * seven times sooner, and needs no graphics chip. Whisper is recommended
   * only where the pair will not fit, because whisper's models scale down —
   * and for a language neither pair hears: the default was trained on English
   * and writes English words for Spanish speech.
   */
  if (isEnglish(language) && fitsNvidia()) return NVIDIA_DEFAULT
  // The multilingual pair for a language it hears: the same engine, so a Mac has it too.
  if (nvidiaHears(NVIDIA_MULTILINGUAL, baseLanguage(language)) && fitsNvidia(nvidiaModel(NVIDIA_MULTILINGUAL))) return NVIDIA_MULTILINGUAL
  /*
   * A measurement beats a guess.
   *
   * Once the operator has timed a model on this computer there is no need to
   * infer anything: the most accurate model that came in comfortably faster
   * than real time is the right one. No rule about memory and cores can tell
   * a machine with a graphics chip the engine can use from one without.
   */
  const ladder = [...LOCAL_MODELS].reverse()
  const fastEnough = ladder.find((m) => (measured?.[m.id]?.ratio ?? 0) >= 1.5)
  if (fastEnough) return fastEnough.id
  if (accelerated) return ladder[0].id

  const gb = os.totalmem() / 1024 ** 3
  const cores = os.cpus().length
  if (gb >= 6 && cores >= 4) return 'whisper-small'
  return 'whisper-base'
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

/** Whether a language is English, the only one NVIDIA's pair hears. */
export const isEnglish = (language: string | undefined): boolean => baseLanguage(language) === 'en'

/**
 * The Whisper model to run in place of one that cannot hear the language.
 *
 * The recommended one if it is installed; otherwise the most accurate
 * installed one that has not measured too slow to keep up; otherwise the
 * recommended one, which then fails to start with a message naming it. Pure,
 * so it can be tested without half a gigabyte on disk.
 */
export const whisperStandIn = (
  installed: string[],
  measured: Record<string, ModelSpeed> | undefined,
  recommended: string
): string => {
  const have = [...LOCAL_MODELS].reverse().map((m) => m.id).filter((id) => installed.includes(id))
  if (have.includes(recommended)) return recommended
  const keepsUp = have.find((id) => (measured?.[id]?.ratio ?? Infinity) >= 1)
  return keepsUp ?? have[0] ?? recommended
}

const installedWhisper = async (ctx: ServiceContext): Promise<string[]> => {
  const found = await Promise.all(
    LOCAL_MODELS.map(async (def) => (sizeLooksComplete(await fileSize(modelPath(ctx, def)), def.size) ? def.id : null))
  )
  return found.filter((id): id is string => id !== null)
}

/**
 * Whether a model can run here: its files, and the engine that reads them.
 *
 * Files alone are not a model Local mode can start. NVIDIA's weights with no
 * sherpa-onnx beside them failed Start with "is not installed" while the list
 * said Installed, and the automatic install, counting the same files, never
 * fetched the engine that was missing. NVIDIA's pair needs its own engine and
 * never whisper's; Base and Small need whisper's.
 */
export const modelRunnable = (
  id: string,
  have: { files: boolean; nvidiaEngine: boolean; whisperEngine: boolean }
): boolean => have.files && (isNvidiaModel(id) ? have.nvidiaEngine : have.whisperEngine)

/**
 * Whether any model Local mode could start is on this computer, engine and
 * all (modelRunnable).
 *
 * NVIDIA's pair counts only where its engine loads, as in listLocalModels:
 * weights copied onto a Mac too old for the addon are not a model it has.
 */
export const anyLocalModelRunnable = async (ctx: ServiceContext): Promise<boolean> => {
  if ((await installedWhisper(ctx)).length > 0 && (await findLocalBinary(ctx))) return true
  if (!nativeFor() || !(await nvidiaEngineInstalled(ctx))) return false
  for (const def of NVIDIA_MODELS) if (await nvidiaInstalled(ctx, def)) return true
  return false
}

/** A model's name as the operator sees it, whichever engine it is for. */
export const localModelName = (id: string): string =>
  LOCAL_MODELS.find((m) => m.id === id)?.name ?? NVIDIA_MODELS.find((m) => m.id === id)?.name ?? id

/** Bytes a model downloads, without its engine. */
export const localModelBytes = (id: string): number => {
  const whisper = LOCAL_MODELS.find((m) => m.id === id)
  if (whisper) return whisper.size
  const nvidia = NVIDIA_MODELS.find((m) => m.id === id)
  return nvidia ? nvidiaBytes(nvidia) : 0
}

/**
 * The NVIDIA pair to run for a language, given the one chosen and those
 * installed; null when none of them hears it.
 */
export const pairFor = (chosen: string, language: string, installed: readonly string[]): string | null => {
  // English on the pair measured for it, where both are here.
  if (chosen === NVIDIA_MULTILINGUAL && language === 'en' && installed.includes(NVIDIA_DEFAULT)) return NVIDIA_DEFAULT
  if (nvidiaHears(chosen, language)) return chosen
  return nvidiaHears(NVIDIA_MULTILINGUAL, language) && installed.includes(NVIDIA_MULTILINGUAL) ? NVIDIA_MULTILINGUAL : null
}

/**
 * The model Local mode will actually run, which is not always the one chosen.
 *
 * NVIDIA's pair is the default and hears English only. A church that set
 * another language, in setup or in Settings, kept the default and got English
 * words for its Spanish sermon with nothing said. Now one that hears the
 * language stands in: NVIDIA's multilingual pair where it is installed, else a
 * Whisper model, and Settings says so beside the choice. The
 * setting itself is left alone, so going back to English goes back to the pair.
 */
export const localModelToRun = async (ctx: ServiceContext, accelerated = false): Promise<string> => {
  const t = ctx.settings().transcription
  const chosen = resolveModelId(t.localModel)
  // An older Mac has no engine for the pair, so it gets the same stand-in.
  const language = baseLanguage(sermonLanguage(ctx.settings()))
  if (!isNvidiaModel(chosen)) return chosen
  if (nativeFor() !== null) {
    const installed = await Promise.all(NVIDIA_MODELS.map(async (def) => ((await nvidiaInstalled(ctx, def)) ? def.id : '')))
    const pair = pairFor(chosen, language, installed.filter(Boolean))
    if (pair) return pair
  }
  const whisper = await installedWhisper(ctx)
  return whisperStandIn(
    whisper,
    t.modelSpeed,
    recommendedLocalModel(t.modelSpeed, accelerated, language)
  )
}

/**
 * The model to have for the sermon's language: the one chosen where it hears
 * it, else the one recommended for it. What runs until that one is here is
 * localModelToRun's. `ours` is the model the app last got by itself: nobody
 * chose it, so it is the recommended one for whatever the language is now.
 */
export const localModelWanted = (ctx: ServiceContext, ours?: string): string => {
  const t = ctx.settings().transcription
  const chosen = resolveModelId(t.localModel)
  const language = baseLanguage(sermonLanguage(ctx.settings()))
  const hears = !isNvidiaModel(chosen) || (nativeFor() !== null && nvidiaHears(chosen, language))
  return hears && chosen !== ours ? chosen : recommendedLocalModel(t.modelSpeed, false, language)
}

/** Whether a model is on this computer with the engine that reads it. */
export const localModelRunnable = async (ctx: ServiceContext, id: string): Promise<boolean> => {
  const nvidia = nvidiaModel(id)
  if (nvidia) return nativeFor() !== null && (await nvidiaEngineInstalled(ctx)) && (await nvidiaInstalled(ctx, nvidia))
  return (await installedWhisper(ctx)).includes(id) && Boolean(await findLocalBinary(ctx))
}

export interface LocalModelInfo {
  id: string
  name: string
  tag: string
  size: number
  installed: boolean
  recommended: boolean
  /** The model Local mode runs, which a language can make differ from the one chosen. */
  active: boolean
  /** Installed, and neither chosen, run nor transcribing now, so it can be deleted. */
  removable: boolean
  /** This computer has fewer processor threads than the model needs to keep up (NVIDIA's 160 ms pairing on most laptops). */
  needsFasterComputer?: boolean
}

export const listLocalModels = async (
  ctx: ServiceContext,
  /** The model a running driver has loaded, which must not be deleted from under it. */
  busy: string | null = null
): Promise<LocalModelInfo[]> => {
  // Whatever has been timed on this computer beats a guess from its
  // specification, and a graphics chip the engine can use beats both.
  const engine = await localEngine(ctx).catch(() => null)
  const accelerated = Boolean(engine?.path) && engine?.backend !== 'cpu'
  const t = ctx.settings().transcription
  const recommended = recommendedLocalModel(t.modelSpeed, accelerated, sermonLanguage(ctx.settings()))
  const running = await localModelToRun(ctx, accelerated)
  const held = new Set([resolveModelId(t.localModel), running, busy ?? ''])
  const describe = (
    def: { id: string; name: string; tag: string },
    size: number,
    installed: boolean,
    /** Files on disk, which Remove can delete whether or not they can run. */
    onDisk = installed
  ): LocalModelInfo => ({
    id: def.id,
    name: def.name,
    tag: def.tag,
    size,
    installed,
    recommended: def.id === recommended,
    active: def.id === running,
    removable: onDisk && !held.has(def.id) && installing !== def.id && installing !== def.name
  })
  /*
   * Whisper's models are their file. The engine they share is a row of its
   * own above them, which says Needed and offers Get engine when it is
   * missing, so a model on disk still reads Installed there.
   */
  const whisper = await Promise.all(
    LOCAL_MODELS.map(async (def) =>
      describe(def, def.size, sizeLooksComplete(await fileSize(modelPath(ctx, def)), def.size))
    )
  )
  /* And NVIDIA's pair: a different engine, on the processor, and the default. */
  // Not offered where its engine cannot load.
  // Installed only with its engine, which has no row of its own: Install then fetches what is missing.
  const nvidiaEngine = nativeFor() ? await nvidiaEngineInstalled(ctx) : false
  const nvidia = nativeFor()
    ? await Promise.all(
        NVIDIA_MODELS.map(async (def) => {
          const files = await nvidiaInstalled(ctx, def)
          const info = describe(def, nvidiaBytes(def), modelRunnable(def.id, { files, nvidiaEngine, whisperEngine: false }), files)
          // Said only where it is so: the default fits wherever the pair is offered as recommended.
          return def.id !== NVIDIA_DEFAULT && !fitsNvidia(def) ? { ...info, needsFasterComputer: true } : info
        })
      )
    : []
  // The default first, then the whisper models for the computers it does not fit.
  return [...nvidia, ...whisper]
}

/**
 * Deletes a downloaded model's files, to give the disk back.
 *
 * Refused for the model Local mode is set to or would run, and for one a
 * running driver has loaded. NVIDIA's engine library stays: it is small, the
 * process may still hold it loaded, and a half-deleted one would make the
 * next install fail until a restart. Nothing AutoSermon ships is listed here
 * (every model is downloaded into the models folder), so nothing bundled can
 * be deleted this way.
 */
export const removeLocalModel = async (
  ctx: ServiceContext,
  id: string,
  busy: string | null = null
): Promise<{ ok: boolean; error?: string }> => {
  const whisper = LOCAL_MODELS.find((m) => m.id === id)
  const nvidia = NVIDIA_MODELS.find((m) => m.id === id)
  const name = whisper?.name ?? nvidia?.name
  if (!name) return { ok: false, error: tr('Unknown speech model "{id}".', { id }) }
  if (installing === id || installing === name) {
    return { ok: false, error: tr('{name} is downloading. Remove it when the download finishes.', { name }) }
  }
  const t = ctx.settings().transcription
  if (id === resolveModelId(t.localModel) || id === (await localModelToRun(ctx)) || id === busy) {
    return { ok: false, error: tr('{name} is in use. Choose another model first.', { name }) }
  }
  try {
    if (whisper) {
      const file = modelPath(ctx, whisper)
      await fs.rm(file, { force: true })
      await fs.rm(`${file}.part`, { force: true })
    } else if (nvidia) {
      // A component another NVIDIA model shares, and that one still needs, is kept.
      const others = NVIDIA_MODELS.filter((m) => m.id !== id)
      const stillNeeded = new Set<string>()
      for (const other of others) {
        if (await nvidiaInstalled(ctx, other)) {
          stillNeeded.add(other.stream.dir)
          stillNeeded.add(other.settle.dir)
        }
      }
      for (const component of [nvidia.stream, nvidia.settle]) {
        if (stillNeeded.has(component.dir)) continue
        await fs.rm(nvidiaComponentDir(ctx, component), { recursive: true, force: true })
      }
    }
    return { ok: true }
  } catch (err) {
    log.warn(`transcription: could not remove ${id}`, err)
    return { ok: false, error: tr('Could not remove {name}. Restart AutoSermon and try again.', { name }) }
  }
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
 * The beam whisper searches with, from the settings file (no page offers it).
 *
 * One answer for the driver and for the speed check: the check is meant to time
 * the model the way the driver runs it, and it used to skip the upper clamp.
 */
export const beamSizeFor = (settings: { transcription: { beamSize?: number } }): number =>
  Math.max(1, Math.min(8, settings.transcription.beamSize || 5))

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
  const nvidia = NVIDIA_MODELS.find((m) => m.id === id)
  if (nvidia) {
    // The picker offers it, so "not one AutoSermon offers" would be false.
    return (await nvidiaEngineInstalled(ctx)) && (await nvidiaInstalled(ctx, nvidia))
      ? { ok: false, error: tr('The speed check is not available for {name}.', { name: nvidia.name }) }
      : { ok: false, error: tr('Install the model before checking its speed.') }
  }
  const def = LOCAL_MODELS.find((m) => m.id === id)
  if (!def) return { ok: false, error: tr('Unknown speech model "{id}".', { id }) }
  const model = modelPath(ctx, def)
  if (!sizeLooksComplete(await fileSize(model), def.size)) {
    return { ok: false, error: tr('Install the model before checking its speed.') }
  }
  const engine = await localEngine(ctx)
  if (!engine.path) {
    return { ok: false, error: tr('The speech engine is not installed.') }
  }
  const threads = engineThreads()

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
      language: baseLanguage(sermonLanguage(ctx.settings()))
    })
    try {
      if (await server.start()) {
        const wav = wavFromPcm16(benchmarkPcm())
        const opts = { beamSize: beamSizeFor(ctx.settings()) }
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
      baseLanguage(sermonLanguage(ctx.settings())),
      '-t',
      String(threads),
      '-bs',
      String(beamSizeFor(ctx.settings())),
      // The same encoder context the resident server runs with, or this
      // measures a model the app will never actually run that way.
      '-ac',
      String(AUDIO_CONTEXT_FRAMES)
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
    if (code !== 0) return { ok: false, error: tr('The speed check failed.') }

    const ms = Math.max(1, Date.now() - started)
    return {
      ok: true,
      speed: { ms, seconds: WINDOW_SECONDS, ratio: (WINDOW_SECONDS * 1000) / ms, measuredAt: Date.now() }
    }
  } catch (err) {
    // A file that is not a program throws a system code ("spawn UNKNOWN"), which tells an operator nothing.
    log.warn(`transcription: the speed check could not run the engine: ${err instanceof Error ? err.message : String(err)}`)
    return { ok: false, error: tr('The speed check failed.') }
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
  dest: string,
  progress: InstallProgress = {}
): Promise<{ ok: boolean; error?: string }> => {
  const part = `${dest}.part`
  try {
    if (!progress.quiet) ctx.toast('info', tr('Downloading {name}…', { name: what.label }))
    const res = await fetch(what.url)
    if (!res.ok || !res.body) {
      const error = tr('Download failed. Check the internet connection.')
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
      progress.onBytes?.(chunk.length)
      if (progress.quiet) continue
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
        error: tr('The download was incomplete. Check the internet connection and try again.')
      }
    }
    await renameWhenFree(part, dest, INSTALL_MS)
    return { ok: true }
  } catch (err) {
    await fs.rm(part, { force: true }).catch(() => undefined)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const installLocalModel = async (
  ctx: ServiceContext,
  id: string,
  /** Progress for a caller that draws its own, and no toasts; see nvidia/install.ts. */
  progress: InstallProgress = {}
): Promise<{ ok: boolean; error?: string }> => {
  if (isNvidiaModel(id)) {
    if (installing) return { ok: false, error: tr('Already downloading {name}.', { name: installing }) }
    installing = id
    try {
      // Its own installer: the engine off npm, the weights off Hugging Face.
      return await installNvidiaModel(ctx, id, progress)
    } finally {
      installing = null
    }
  }
  const def = LOCAL_MODELS.find((m) => m.id === id)
  if (!def) return { ok: false, error: tr('Unknown speech model "{id}".', { id }) }
  if (installing) {
    return { ok: false, error: tr('Already downloading {name}.', { name: installing }) }
  }

  const target = modelPath(ctx, def)
  // Done only when it can run: a model already on disk still gets the engine it lacks (modelRunnable).
  const onDisk = sizeLooksComplete(await fileSize(target), def.size)
  if (onDisk && (await findLocalBinary(ctx))) return { ok: true }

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
      const engine = await installLocalEngine(ctx, false, false, progress)
      if (!engine.ok) engineNote = engine.error
    }

    const done: { ok: boolean; error?: string } = onDisk
      ? { ok: true }
      : await downloadToFile(ctx, { label: def.name, url: def.url, expectedBytes: def.size }, target, progress)
    if (!done.ok) {
      if (!progress.quiet) ctx.toast('error', tr('Could not install {name}: {message}', { name: def.name, message: done.error ?? tr('the download failed.') }))
      return done
    }
    if (!progress.quiet) {
      ctx.toast('success', tr('{name} installed.', { name: def.name }))
      if (engineNote) ctx.toast('warn', engineNote)
    }
    return { ok: true, error: engineNote }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (!progress.quiet) ctx.toast('error', tr('Could not install {name}: {message}', { name: def.name, message }))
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

/**
 * The build for a machine with an NVIDIA card, and why only this one.
 *
 * whisper.cpp publishes two CUDA archives. The 11.8 one is broken and must
 * never be shipped: verified in v1.9.1 and v1.9.2, it contains cudart but
 * neither cublas64_11.dll nor cublasLt64_11.dll, so ggml-cuda.dll cannot load
 * — and because ggml loads backends silently, the result is a 269 MB download
 * followed by transcription on the processor with nothing said about it.
 *
 * The 12.4 archive bundles the whole CUDA runtime it needs (cudart, cublas,
 * cublasLt, nvrtc), so no toolkit has to be installed — only a driver. That is
 * what makes it 670 MB, and it is why the `keep` list below must take those
 * DLLs: keeping ggml-cuda.dll without them produces exactly the silent
 * fall-back to the processor that the broken 11.8 archive produces.
 */
const CUDA_TARGET: EngineTarget = {
  arch: ['x64'],
  match: /^whisper-cublas-12\.4\.0-bin-x64\.zip$/i,
  archive: 'zip',
  keep: /^(whisper-cli\.exe|whisper-server\.exe|whisper\.dll|ggml.*\.dll|cudart64_.*\.dll|cublas(Lt)?64_.*\.dll|nvrtc.*\.dll)$/i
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
    // Both architectures are published, so an ARM machine gets the ARM build
    // rather than being told there is nothing for it.
    arch: process.arch === 'arm64' ? ['arm64'] : ['x64'],
    match:
      process.arch === 'arm64'
        ? /^whisper-.*(linux|ubuntu).*arm64\.tar\.gz$/i
        : /^whisper-.*(linux|ubuntu).*(x64|amd64)\.tar\.gz$/i,
    archive: 'tar',
    keep: /.*/
  }
}

/** Where an installed engine lives: the first place findLocalBinary looks. */
const engineDir = (ctx: ServiceContext): string => path.join(ctx.paths.models, 'bin')

/** The build published for this exact machine, if there is one. */
const engineTarget = (accelerated = false): EngineTarget | null => {
  /*
   * The CUDA build only where it will actually run: an NVIDIA card, a driver
   * new enough, and Windows, which is the only platform it is published for.
   * Everywhere else this is the ordinary eight-megabyte processor build.
   */
  if (accelerated && process.platform === 'win32' && CUDA_TARGET.arch.includes(process.arch)) {
    return CUDA_TARGET
  }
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
    let child: ReturnType<typeof spawn>
    const timer = setTimeout(() => {
      child.kill()
      done(false)
    }, 15_000)
    try {
      child = spawn(binary, ['--help'], { windowsHide: true })
    } catch {
      // Windows throws here, not on 'error', for a file that is not a program.
      done(false)
      return
    }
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
  ctx: ServiceContext,
  /**
   * Fetch the build that uses the graphics card rather than the processor.
   *
   * Two thirds of a gigabyte against eight megabytes, so it is never the
   * default: the caller asks for it only after `detectGpu()` has said this
   * machine has an NVIDIA card and a driver new enough to load it.
   */
  accelerated = false,
  /**
   * Put a fresh build in place of the one AutoSermon installed before.
   * Without it an engine already on disk ends the call, which left Update
   * engine doing nothing for an engine too old to keep a model loaded.
   */
  replace = false,
  progress: InstallProgress = {}
): Promise<{ ok: boolean; error?: string }> => {
  const existing = await findLocalBinary(ctx)
  if (existing && !replace) return { ok: true }

  const target = engineTarget(accelerated)
  if (!target) {
    return {
      ok: false,
      error:
        process.platform === 'darwin'
          ? tr('No speech engine to download for macOS. Install one with “brew install whisper.cpp”.')
          : tr('No speech engine to download for this computer. Use “Locate engine” in Settings → Transcription.')
    }
  }

  const dir = engineDir(ctx)
  const staging = `${dir}.part`
  try {
    if (!progress.quiet) ctx.toast('info', tr('Downloading the speech engine…'))
    const listing = await fetch(ENGINE_RELEASE, { headers: { accept: 'application/vnd.github+json' } })
    if (!listing.ok) {
      return { ok: false, error: tr('Could not download the speech engine. Check the internet connection.') }
    }
    const release = (await listing.json()) as {
      assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>
    }
    const asset = (release.assets ?? []).find((a) => typeof a.name === 'string' && target.match.test(a.name))
    if (!asset?.browser_download_url) {
      return {
        ok: false,
        error: tr('No speech engine to download for this computer. Use “Locate engine” in Settings → Transcription.')
      }
    }

    await fs.rm(staging, { recursive: true, force: true })
    await fs.mkdir(staging, { recursive: true })
    const archive = path.join(staging, asset.name!)
    const got = await downloadToFile(
      ctx,
      { label: tr('Speech engine'), url: asset.browser_download_url, expectedBytes: asset.size ?? 0 },
      archive,
      progress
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
        return { ok: false, error: tr('The downloaded speech engine is incomplete. Try again.') }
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
        child.on('close', (code) => {
          if (code === 0) return resolve()
          log.warn(`transcription: tar exited with ${String(code)} unpacking the engine`)
          reject(new Error(tr('The speech engine could not be unpacked. Try again.')))
        })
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
      return { ok: false, error: tr('The downloaded speech engine is incomplete. Try again.') }
    }
    if (process.platform !== 'win32') await fs.chmod(found, 0o755).catch(() => undefined)

    if (!(await engineRuns(found))) {
      return {
        ok: false,
        error: tr('The downloaded speech engine does not run on this computer. Use “Locate engine” to choose another.')
      }
    }

    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    await renameWhenFree(staging, dir, INSTALL_MS)
    if (!progress.quiet) ctx.toast('success', tr('Speech engine installed.'))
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
    await renameWhenFree(path.join(home, entry.name), path.join(dir, entry.name), INSTALL_MS).catch(() => undefined)
  }
  const lifted = path.join(dir, path.basename(found))
  return (await fileSize(lifted)) > 0 ? lifted : null
}

/**
 * The engine in a freshly unpacked directory, by the order of BINARY_NAMES.
 *
 * Not the first name the directory lists: the Linux archive carries the
 * deprecated `main` stub beside `whisper-cli`, the listing order is the
 * filesystem's, and taking the stub failed the whole install when engineRuns
 * found it only says "deprecated".
 */
const firstBinaryIn = async (dir: string): Promise<string | null> => {
  const found: string[] = []
  const walk = async (at: string, depth: number): Promise<void> => {
    if (depth > 3) return
    for (const entry of await fs.readdir(at, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(at, entry.name)
      if (entry.isDirectory()) await walk(full, depth + 1)
      else if (BINARY_NAMES.includes(entry.name)) found.push(full)
    }
  }
  await walk(dir, 0)
  const rank = (file: string): number => BINARY_NAMES.indexOf(path.basename(file))
  return found.sort((a, b) => rank(a) - rank(b))[0] ?? null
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
/** Engines a package manager may have left where the app can find them. */
const PACKAGE_MANAGER_BINARIES: string[] =
  process.platform === 'darwin'
    ? ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli']
    : process.platform === 'linux'
      ? [
          '/home/linuxbrew/.linuxbrew/bin/whisper-cli',
          path.join(os.homedir(), '.linuxbrew', 'bin', 'whisper-cli'),
          '/usr/local/bin/whisper-cli',
          '/usr/bin/whisper-cli'
        ]
      : []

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
  /*
   * Where a package manager puts one.
   *
   * whisper.cpp publishes no runnable build for macOS at all — its only Apple
   * asset is a library — so `brew install whisper.cpp` is the way in there, and
   * on Apple Silicon that build uses Metal. Looking in the two places brew
   * installs to saves the operator a file dialog they had no way to know they
   * needed. Linuxbrew's build is Vulkan-enabled, which is the only accelerated
   * engine available to an AMD or Intel machine anywhere.
   */
  for (const candidate of PACKAGE_MANAGER_BINARIES) {
    if ((await fileSize(candidate)) > 0) return candidate
  }
  return null
}

/**
 * Which backend an installed engine actually brought up, asked of the engine.
 *
 * ggml loads its backends dynamically and, in a release build, says nothing at
 * all when one fails — it quietly leaves the processor in charge. So the only
 * honest way to know whether a machine is really using its graphics chip is to
 * run the engine once and read what it says for itself. Cached per binary: it
 * costs a process, and the answer changes only when the engine or driver does.
 */
const backendCache = new Map<string, EngineBackend>()

export type EngineBackend = 'cuda' | 'vulkan' | 'metal' | 'cpu'

const engineBackend = async (binary: string): Promise<EngineBackend> => {
  const known = backendCache.get(binary)
  if (known) return known
  const answer = await new Promise<EngineBackend>((resolve) => {
    let settled = false
    const done = (value: EngineBackend): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    let child: ReturnType<typeof spawn>
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
      done('cpu')
    }, 15_000)
    /*
     * `--help`, because ggml registers its backends before the arguments are
     * read and greets from each one it manages to load. Nothing is loaded and
     * no audio device is touched, and a build with no accelerated backend
     * simply prints its usage and nothing else — which is the answer.
     */
    try {
      child = spawn(binary, ['--help'], { windowsHide: true })
    } catch {
      // Windows throws here, not on 'error', for a file that is not a program
      // (spawn UNKNOWN) — and the lookup that called this must still answer.
      done('cpu')
      return
    }
    let out = ''
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr?.on('data', (d: Buffer) => (out += d.toString()))
    child.on('error', () => done('cpu'))
    child.on('close', () => done(provenBackend(out)))
  })
  backendCache.set(binary, answer)
  return answer
}

export interface LocalEngineInfo {
  /** The executable that would run, or null when Local cannot start. */
  path: string | null
  /**
   * What it is actually running on, from its own greeting rather than from a
   * guess about the hardware.
   */
  backend: EngineBackend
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
  /** Every answer carries what the engine is actually running on. */
  const found = async (
    binary: string,
    source: LocalEngineInfo['source']
  ): Promise<LocalEngineInfo> => ({
    path: binary,
    source,
    backend: await engineBackend(binary),
    missingChosen: false,
    resident: hasResident(binary)
  })

  const chosen = ctx.settings().transcription.localBinary?.trim()
  if (chosen) {
    if ((await fileSize(chosen)) > 0) return found(chosen, 'chosen')
    return { path: null, source: null, backend: 'cpu', missingChosen: true, resident: false }
  }
  const override = process.env.AUTOSERMON_WHISPER_BIN
  if (override && (await fileSize(override)) > 0) return found(override, 'env')
  // `bin` is where installLocalEngine puts what it downloaded; the models
  // root is where a build that shipped one would have put it.
  const roots: Array<[string, LocalEngineInfo['source']]> = [
    [path.join(ctx.paths.models, 'bin'), 'installed'],
    [ctx.paths.models, 'bundled']
  ]
  for (const [root, source] of roots) {
    for (const name of BINARY_NAMES) {
      const candidate = path.join(root, name)
      if ((await fileSize(candidate)) > 0) return found(candidate, source)
    }
  }
  return { path: null, source: null, backend: 'cpu', missingChosen: false, resident: false }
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
/**
 * The model's own stage directions: [BLANK_AUDIO], (music), (applause).
 *
 * Bracketed only. The note marks whisper wraps singing in are handled
 * separately, because it puts the lyrics *between* them — "♪ We lay our
 * crowns and worship you ♪" — and a pattern that swallowed the pair swallowed
 * the words with it. Every song this church sang reached the transcript as
 * nothing at all, which is why the follower never found one.
 */
const ANNOTATION = /[[(][^\])\n]{0,60}[\])]/g

/** Strip whisper.cpp's `[00:00:00.000 --> 00:00:02.000]` prefix. */
const cleanWhisperLine = (raw: string): string =>
  raw
    .replace(/^\s*\[[0-9:.\s>-]+\]\s*/, '')
    .replace(ANNOTATION, ' ')
    // The note marks go; whatever was sung between them stays.
    .replace(/[♪♫*]+/g, ' ')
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
 * How many cores the speech engine may have.
 *
 * It used to be eight at most, whatever the machine had, which on a sixteen
 * core laptop left half of it idle while the choir sang to a stale screen. A
 * pass over a sung window costs 5.3 seconds on eight threads here, 4.0 on
 * twelve and 3.8 on fourteen — and the driver will not start a pass until the
 * last one is done, so that time is the floor on how soon a slide can change.
 *
 * One core is left for everything else on a small machine and two on a large
 * one, because the app has a renderer, a projection window and a recorder to
 * run as well, and an engine that takes the whole processor makes the service
 * it is transcribing stutter.
 */
const engineThreads = (): number => {
  const cores = os.cpus().length
  return cores <= 8 ? Math.max(2, cores - 1) : Math.min(14, cores - 2)
}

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
const BUFFER_CAP_SECONDS = AUDIO_CONTEXT_SECONDS
/*
 * And it is the encoder's context that decides it now, not the model's memory.
 *
 * Twenty seconds was chosen when the cap was only a backstop for a machine
 * that had fallen behind. It is now the working size, because the encoder is
 * told to read about ten seconds and it reads them from the START of the
 * window — so a longer buffer does not add context, it throws away the end,
 * which is the newest singing and the only part a follower can act on.
 */
/**
 * How much audio the model is shown, and why it is not less.
 *
 * Scored against Gemini's transcript of six minutes of a real service, with
 * the encoder at its full thirty seconds throughout: eight-second buffers
 * came to 33.2% word error, twelve to 35.2%, twenty to 30.7%. Cutting the
 * audio at pauses instead, so that each utterance is decoded alone, was worse
 * again — a two-second fragment gives the model nothing to go on, and a real
 * sermon came back as "Displaced." and "What's going on?".
 *
 * So the window slides rather than resets: the model always sees the last
 * twenty seconds, whatever it has already been asked about.
 */

/**
 * How far behind the newest audio a sentence must sit before it is final.
 *
 * Whisper revises the end of what it hears and leaves the beginning alone, so
 * a sentence that finished five seconds ago will read the same on the next
 * pass as on this one. Sentences are committed, not words: the segment
 * boundaries whisper reports are dependable, and its word times — with the
 * encoder scaled — are not.
 */
const COMMIT_LAG_SECONDS = 4

/**
 * The two edges that decide whether a recognised sentence is written down.
 *
 * `settleBefore` is the age rule: a sentence that ended long enough ago has
 * stopped changing and can be trusted. `forgetBefore` is the one that makes
 * the age rule safe on a short window — the point the buffer is about to slide
 * to, past which audio is never decoded again.
 *
 * Without the second edge the two constants fight each other. A seven-second
 * window and a four-second lag leave only the first three seconds able to
 * settle, and whisper hands back one segment for a window that short, so it
 * ended after the boundary, stayed provisional, and its audio was dropped
 * before another pass could look at it. Over fifteen minutes of a real sermon
 * that lost half of everything the model heard, including the preacher saying
 * "Matthew 19:23" and reading it aloud.
 *
 * @param head    the end of the audio this pass was given
 * @param captured everything captured so far, which is what the slide measures
 *                 from — it has moved on while the pass ran
 * @param flush   the last pass of a session, after which there is no next one
 */
export const settleBounds = (
  head: number,
  captured: number,
  flush: boolean
): { settleBefore: number; forgetBefore: number } =>
  flush
    ? { settleBefore: Infinity, forgetBefore: Infinity }
    : { settleBefore: head - COMMIT_LAG_SECONDS, forgetBefore: captured - BUFFER_CAP_SECONDS }

/**
 * Whether one recognised sentence is written down on this pass.
 *
 * Old enough to have stopped changing, or old enough that nothing will ever
 * look at it again — in which case what the model heard is all there will
 * ever be, and it beats losing the sentence.
 */
export const settlesNow = (
  from: number,
  to: number,
  bounds: { settleBefore: number; forgetBefore: number }
): boolean => to <= bounds.settleBefore || from < bounds.forgetBefore

/**
 * When a recognised sentence was, on the capture clock, taken no further than
 * the window it came from.
 *
 * Whisper times its segments against the thirty seconds it padded the audio
 * into, and with the encoder scaled those times drift outside the audio
 * altogether: one pass over 7.3 seconds of a real sermon reported a sentence
 * ending at 25. Believed, that put the commit point eighteen seconds into the
 * future, and every sentence until the recording caught up was skipped as
 * already written — a hole in the transcript for each pass that did it.
 *
 * The window is the one thing certainly true about when the audio was.
 *
 * @param start where the buffer this pass saw begins, on the capture clock
 * @param head  where it ends
 */
export const segmentSpan = (
  start: number,
  head: number,
  seg: { start: number; end: number }
): { from: number; to: number } => {
  const from = Math.min(Math.max(start + seg.start, start), head)
  return { from, to: Math.min(Math.max(start + seg.end, from), head) }
}

/**
 * Quiet this long and whatever is still provisional is written down.
 *
 * Sentences are committed once they are older than the lag above, which is
 * measured against the newest audio — so when a speaker stops, the last thing
 * they said has nothing newer behind it and would sit unwritten until somebody
 * spoke again. At the end of a service that is until the building is locked.
 */
const IDLE_COMMIT_SECONDS = 2
const PASS_EVERY_SECONDS = 0.5
/** How many times a dead resident engine is brought back before the tool takes over. */
const ENGINE_RESTARTS = 5
const ENGINE_RESTART_WAIT_MS = 5_000
/** The gate judges the newest audio in pieces this long. */
const GATE_SLICE_SECONDS = 1
/** Settled text carried into the next pass as what the model just heard. */
const CONTEXT_CHARS = 200

/**
 * Whether the room was heard recently enough to ask the model again.
 *
 * The gate judges whole seconds and a pass may start every half second, so
 * asking only once the gate had judged a new voiced second held the driver to
 * one pass a second however fast the engine was: over fifty seconds of the s14
 * choir on the GPU it ran 48 passes, each starting just after a gate verdict,
 * and every word waited up to a second longer than the engine needed. A voiced
 * second now covers the half second after it too, so passes keep coming while
 * the singing does and stop one slice after it ends. Before anybody has been
 * heard at all nothing is asked: room tone comes back invented.
 */
export const voicedSince = (lastVoiceAt: number, passedAt: number, slice = GATE_SLICE_SECONDS): boolean =>
  lastVoiceAt >= 0 && lastVoiceAt > passedAt - slice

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

  private passing: Promise<void> | null = null
  /** Where the audio had got to when the last pass was started. */
  private passedAt = -1
  /** How long the last pass took, in seconds of wall clock. */
  private lastPassSeconds = 0
  /** Audio up to here has been written to the transcript as final. */
  private committedUntil = 0
  /** When the gate last heard somebody — speaking or singing. */
  private lastVoiceAt = -1
  /**
   * Wall clock at which the newest audio in the buffer arrived.
   *
   * Audio seconds cannot be compared against a replay's own clock — a replay
   * pushes sound faster than it counts it, so the driver's audio clock ran up
   * to nineteen seconds AHEAD of the harness's and the subtraction came out
   * negative. This is `Date.now()` at both ends, so there is nothing to
   * calibrate.
   */
  private newestAudioAt = 0
  /**
   * And the same, frozen at the moment the pass in flight began.
   *
   * Read at emit time it says "a moment ago", because audio keeps arriving
   * while the model thinks — which is how this first reported a hundred and
   * thirty milliseconds from the room to the screens. A pass sees the audio
   * that had arrived when it started; that instant and the buffer's head at
   * that instant are the two ends of the same ruler, so any second of audio
   * in the pass can be placed on the wall clock from them.
   */
  private passAudioAt = 0

  private context = ''
  private lastTail = ''
  private lastRepeat = ''
  private repeats = 0
  private warnedBacklog = false
  /** How many times the resident engine has been brought back since it last worked. */
  private restarts = 0
  /** No restart attempt before this, so a dead engine is not respawned in a spin. */
  private restartAfter = 0

  constructor(
    private readonly host: DriverHost,
    private readonly binary: string,
    private readonly model: string,
    readonly modelId: string
  ) {}

  private get beamSize(): number {
    return beamSizeFor(this.host.ctx.settings())
  }

  private get threads(): number {
    return engineThreads()
  }

  async start(): Promise<void> {
    this.running = true
    this.pcm = EMPTY_PCM
    this.pcmStart = 0
    this.head = 0
    this.gated = 0
    this.passing = null
    this.passedAt = -1
    this.lastPassSeconds = 0
    this.committedUntil = 0
    this.lastVoiceAt = -1
    this.context = ''
    this.lastTail = ''
    this.lastRepeat = ''
    this.repeats = 0
    this.warnedBacklog = false
    this.restarts = 0
    this.restartAfter = 0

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
        language: baseLanguage(sermonLanguage(this.host.ctx.settings()))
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
          .transcribe(wavFromPcm16(benchmarkPcm().subarray(0, TARGET_RATE * 2 * 2)), { beamSize: 1 })
          .catch(() => undefined)
      } else await server.stop()
    }

    this.host.setState('listening')
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (pcm.length) this.newestAudioAt = Date.now()
    if (!this.running && !final) return
    if (pcm.length) {
      this.pcm = this.pcm.length ? Buffer.concat([this.pcm, pcm]) : Buffer.from(pcm)
      this.head += pcm.length / (TARGET_RATE * 2)
      this.gate()
    }
    this.schedule(final)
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
      const slice = this.pcm.subarray(from, from + sliceBytes)
      const verdict = examineWindow(slice)
      const at = this.gated
      this.gated += GATE_SLICE_SECONDS
      this.host.onSound?.(soundReport(verdict, slice, at))
      if (!verdict.speech) continue
      this.lastVoiceAt = at + GATE_SLICE_SECONDS
    }
  }

  /**
   * Decides whether the model should be asked again.
   *
   * As often as it can answer: the window slides on regardless, so a pass
   * that finishes sooner simply commits sooner. Nothing is asked about a room
   * where nobody has spoken since the last pass — room tone does not come
   * back empty from the model, it comes back invented.
   */
  private schedule(final: boolean): void {
    if (this.passing) return
    const seconds = this.pcm.length / (TARGET_RATE * 2)
    if (final) {
      if (seconds >= 0.5 && this.lastVoiceAt >= 0) this.run(true)
      else this.host.setState('listening')
      return
    }
    /*
     * Nothing has been said since just before the last pass — see voicedSince.
     *
     * Asked of the gate, which judges by the shape of the sound, rather than
     * of the level, which judges against how loud the speaker was lately and
     * so drifts: through ten seconds of room tone the reference decays until
     * the hum itself reads as speech, and the model was asked again and
     * rewrote the closing sentence of a service nobody was still speaking in.
     */
    if (!voicedSince(this.lastVoiceAt, this.passedAt)) {
      /*
       * Nobody is speaking. If they stopped mid-sentence, that sentence is
       * still provisional and nothing newer is coming to age it out, so it is
       * written down now rather than left on the screen unfinished.
       */
      const pending = this.lastVoiceAt > this.committedUntil + 0.1
      if (pending && this.head - this.lastVoiceAt >= IDLE_COMMIT_SECONDS && seconds >= 0.5) {
        this.run(true)
        return
      }
      // Let the window slide anyway, so it does not go stale.
      if (seconds > BUFFER_CAP_SECONDS) this.dropTo(this.head - BUFFER_CAP_SECONDS)
      return
    }
    /*
     * Wait as long as the last pass took, and no less.
     *
     * This used to be capped at half the buffer, which schedules passes closer
     * together than the engine can serve them whenever a pass costs more than
     * that — and the shortfall is not absorbed anywhere, it accumulates. On
     * this laptop, with a pass costing about four seconds against a cap of
     * three and a half, the transcript fell a second and a half further behind
     * every pass: seventeen seconds behind the room, then thirty-four, then
     * fifty-five, and a hymn reached its end before the app had heard its
     * first line.
     *
     * Measuring the wait off the engine's own last pass is self-correcting. A
     * machine that transcribes a window in one second is asked again a second
     * later; one that takes four is asked in four and stays exactly one pass
     * behind instead of falling further behind for ever.
     */
    const wait = Math.max(PASS_EVERY_SECONDS, Math.min(this.lastPassSeconds, BUFFER_CAP_SECONDS))
    if (this.head - this.passedAt >= wait) this.run(false)
  }

  private run(flush: boolean): void {
    this.passedAt = this.head
    const began = Date.now()
    this.passAudioAt = this.newestAudioAt
    const decoded = this.head - this.pcmStart
    this.passing = this.runSegment(flush)
      .finally(() => {
        this.lastPassSeconds = (Date.now() - began) / 1000
        if (process.env.AUTOSERMON_ASR_TRACE) {
          log.info(
            `asr pass ${this.lastPassSeconds.toFixed(2)}s over ${decoded.toFixed(1)}s of audio, head ${this.head.toFixed(1)}s`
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
    /*
     * However the pass ends, the window slides.
     *
     * `schedule` refuses to start a pass while one is running, so the buffer
     * only ever gets trimmed here — and the trim used to sit at the end of the
     * happy path. A pass that threw (a dead engine, most of a service's worth
     * of them) left the buffer growing, and since every push concatenates it,
     * an hour of failure meant copying a hundred megabytes several times a
     * second. The failure has to be survivable, not compounding.
     */
    try {
      await this.pass(flush)
    } finally {
      this.slide()
    }
  }

  /**
   * The window slides to whatever has been written down, and no further.
   *
   * A sentence beginning before the commit point is skipped as already
   * written, so a buffer that starts in the middle of one loses its opening
   * words for good. Cutting exactly at the commit point makes the two
   * boundaries the same boundary: every pass is shown the audio nobody has
   * read yet and nothing else.
   *
   * It used to keep the last eight seconds of already-written audio in front
   * of the model as context, which on a seven-second window was simply the
   * whole window — so the cut was always the cap, always mid-sentence, and the
   * overlap was re-decoded only to be thrown away. What the model needs of the
   * last sentence it gets as a prompt, in `context`, which is text and costs
   * nothing to carry.
   *
   * The cap still wins when the engine has fallen behind the room. That loses
   * audio, and it is the only thing that stops the transcript drifting further
   * behind for the rest of the service.
   */
  private slide(): void {
    const keepFrom = Math.max(this.head - BUFFER_CAP_SECONDS, this.committedUntil)
    if (keepFrom > this.pcmStart) this.dropTo(keepFrom)
  }

  private async pass(flush: boolean): Promise<void> {
    const pcm = this.pcm
    const start = this.pcmStart
    const seconds = pcm.length / (TARGET_RATE * 2)
    const head = start + seconds
    if (seconds < 0.5) return

    let heard: Hypothesis
    try {
      heard = await this.decode(pcm)
    } catch (err) {
      this.host.setState('listening', err instanceof Error ? err.message : String(err))
      return
    }

    /*
     * The model's stock answers to audio that is not speech, for the buffers
     * that get past the gate — and its runaway, where a fragment with no
     * ending is repeated until the token limit. Neither reaches the operator.
     */
    const whole = cleanWhisperLine(heard.text)
    if (!whole || looksInvented(whole) || isRepetitionLoop(whole)) {
      if (process.env.AUTOSERMON_ASR_TRACE) {
        log.info(`asr pass refused (${!whole ? 'empty' : looksInvented(whole) ? 'invented' : 'runaway'}): ${heard.text.slice(0, 200)}`)
      }
      return
    }

    /*
     * Sentences old enough to have stopped changing become the transcript;
     * the rest is shown as provisional and decoded again next time. On the
     * last pass everything left is committed — there is no next time.
     */
    /*
     * `this.head` has moved on while the pass ran, and `slide` reads it again
     * straight after this, later still — so the forget edge taken here is the
     * conservative one, and a sentence it leaves behind is simply offered
     * again on the next pass.
     */
    const bounds = settleBounds(head, this.head, flush)
    const pending: string[] = []
    for (const seg of heard.segments) {
      const { from, to } = segmentSpan(start, head, seg)
      const text = cleanWhisperLine(seg.text)
      if (process.env.AUTOSERMON_ASR_TRACE) {
        log.info(`asr segment ${from.toFixed(2)}-${to.toFixed(2)}${flush ? ' (last pass)' : ''} committed-to ${this.committedUntil.toFixed(2)} voice-to ${this.lastVoiceAt.toFixed(2)}: ${text}`)
      }
      if (!text) continue
      if (from < this.committedUntil - 0.05) continue
      /*
       * Nothing that begins after the speaker stopped.
       *
       * The last pass has no next pass to correct it, so it commits whatever
       * it heard — including the words whisper writes over the silence that
       * ended the service. A real transcript gained "Seth the Lord. the
       * Lord." after the closing sentence.
       */
      if (this.lastVoiceAt >= 0 && from > this.lastVoiceAt + 0.5) continue
      if (settlesNow(from, to, bounds)) {
        this.committedUntil = Math.max(this.committedUntil, to)
        if (process.env.AUTOSERMON_ASR_TRACE) log.info(`asr commit lag ${(head - to).toFixed(2)}s`)
        this.commit(text, from, this.heardAt(to, head))
      } else {
        pending.push(text)
      }
    }

    const tail = pending.join(' ').trim()
    if (!flush && tail && tail !== this.lastTail) {
      this.lastTail = tail
      // The tail runs to the end of the audio this pass was shown, so the
      // pass's own head is when its newest word was spoken.
      this.host.emitLine(tail, false, Math.max(start, this.committedUntil), this.heardAt(head, head))
    }
    if (flush) this.lastTail = ''
  }

  /**
   * When the audio ending at `end` reached the app, on the wall clock.
   *
   * The pass was handed everything up to `head` at `passAudioAt`, and audio
   * arrives in real time, so a second of it earlier than the head arrived
   * that many seconds earlier. Stamping every emission this way — rather than
   * with the newest audio at emit time — is the difference between measuring
   * inference and measuring nothing.
   */
  private heardAt(end: number, head: number): number | undefined {
    if (!this.passAudioAt) return undefined
    return this.passAudioAt - Math.max(0, head - end) * 1000
  }

  /**
   * One sentence, written down for good.
   *
   * Committing whole sentences rather than words is what the model's own
   * output supports: its segment boundaries hold from pass to pass, and its
   * word times — measured with the encoder scaled to the buffer — moved by
   * seconds between passes over the same audio, which had the same clause
   * written twice.
   */
  private commit(text: string, at: number, heardAt: number | undefined): void {
    /*
     * The same line over and over is the model's runaway, not the preacher's
     * emphasis — a preacher repeats a reference three times, not eight.
     */
    const key = plainWords(text).join(' ')
    if (key && key === this.lastRepeat) {
      this.repeats += 1
      if (this.repeats >= 8) return
    } else {
      this.lastRepeat = key
      this.repeats = 0
    }
    this.lastTail = ''
    this.host.emitLine(text, true, at, heardAt)
  }

  /** Forgets audio captured before `seconds`. */
  private dropTo(seconds: number): void {
    const cut = Math.max(this.pcmStart, Math.min(this.head, seconds))
    const bytes = Math.round((cut - this.pcmStart) * TARGET_RATE) * 2
    if (bytes <= 0) return
    this.pcm = bytes >= this.pcm.length ? EMPTY_PCM : Buffer.from(this.pcm.subarray(bytes))
    this.pcmStart = cut
    if (this.gated < cut) this.gated = cut
  }

  /** One buffer through whichever engine this install has. */
  private async decode(pcm: Buffer): Promise<Hypothesis> {
    const wav = wavFromPcm16(pcm)
    const seconds = pcm.length / (TARGET_RATE * 2)
    const server = await this.resident()
    if (!server) return this.decodeWithCli(wav, seconds)
    const heard = await server.transcribe(wav, { beamSize: this.beamSize })
    // It came back and it works; a later death starts its own count.
    this.restarts = 0
    return heard
  }

  /**
   * The resident engine, brought back if it has died.
   *
   * whisper-server is a separate process and it can go: out of memory part way
   * through a long service, or a graphics driver reset underneath it. It used
   * to be started once and never looked at again, so a death twelve minutes in
   * left every later pass throwing `The local speech server is not running`
   * and the rest of the morning untranscribed, with nothing on screen saying
   * why. Now it is restarted, and while it is down the command line tool
   * beside it does the work — slower, but the words still arrive.
   */
  private async resident(): Promise<LocalServer | null> {
    const server = this.server
    if (!server) return null
    if (server.ready) return server
    // Not every pass: a wait between attempts, so an engine that cannot start
    // is not respawned four times a second.
    if (Date.now() < this.restartAfter) return null
    this.restartAfter = Date.now() + ENGINE_RESTART_WAIT_MS
    this.restarts += 1
    const why = server.failure
    if (this.restarts > ENGINE_RESTARTS) {
      this.server = null
      void server.stop()
      log.warn(`the speech engine would not stay up; using the command line tool${why ? `: ${why}` : ''}`)
      this.host.ctx.toast('warn', tr('The speech engine keeps stopping. Transcription may be slower.'))
      return null
    }
    log.warn(`restarting the speech engine (attempt ${this.restarts})${why ? `: ${why}` : ''}`)
    if (!(await server.start())) return null
    this.restartAfter = 0
    return server
  }

  /**
   * The command line tool, for an engine install with no server beside it.
   *
   * No word timing comes back, so the words are spread across the buffer;
   * agreement still works on the words themselves, only the times are rough.
   */
  private async decodeWithCli(wav: Buffer, seconds: number): Promise<Hypothesis> {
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
        baseLanguage(sermonLanguage(this.host.ctx.settings())),
        '-t',
        String(this.threads),
        '-bs',
        String(this.beamSize),
        /*
         * No temperature fallback.
         *
         * Whisper re-decodes a window it is unhappy with, at a higher
         * temperature, up to six times — and it is unhappy often on a room
         * microphone in a hall. Timed over twenty windows of this church at the
         * size the app actually sends, encode and decode only:
         *
         *   fallback on    median 14.7s, slowest 17.9s
         *   fallback off   median  2.5s, slowest  2.6s
         *
         * That is where the seven- and sixteen-second waits in the latency runs
         * were going, and nothing above the driver could see it: the pass simply
         * took six times as long and said nothing about why.
         *
         * It costs no accuracy either. Scored on eighty-five references, each
         * anchored on the moment it was read, turning it off took exact
         * references from 32 to 35 — retrying at a higher temperature was
         * writing worse text, not better.
         */
        '-nf',
        // As the resident server runs: the fallback must not be slower than
        // the thing it is standing in for.
        '-ac',
        String(AUDIO_CONTEXT_FRAMES)
      ]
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
        log.warn(`transcription: the local engine exited with ${code}: ${err.split(/\r?\n/).filter(Boolean).pop() ?? ''}`)
        this.host.setState('error', tr('Local transcription failed. Check the speech engine in Settings → Transcription.'))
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
  openai: 'openai',
  groq: 'groq',
  gemini: 'gemini'
}

const PROVIDER_LABEL: Record<string, string> = {
  get autosermon() { return tr('AutoSermon Cloud') },
  openai: 'OpenAI Whisper',
  groq: 'Groq Whisper',
  gemini: 'Google Gemini'
}

const createCloudDriver = async (host: DriverHost): Promise<TranscriptionDriver> => {
  const ctx = host.ctx
  const provider = ctx.settings().transcription.cloudProvider

  // Our own hosted ASR is authorised by the subscription, not by a key the
  // operator pastes in. Everything else stays bring-your-own-key.
  if (provider === 'autosermon') {
    if (!CLOUD_TRANSCRIPTION_LIVE) {
      throw new DriverStartError(
        tr('AutoSermon Cloud is not available yet. Choose another provider in Settings → Transcription.'),
        true
      )
    }
    const verdict = ctx.services.account?.gate('cloudTranscription', 'minutes')
    if (verdict && !verdict.allowed) throw new DriverStartError(verdict.message, true)
    const token = await ctx.services.account?.token()
    if (!token) {
      throw new DriverStartError(
        tr('Sign in to use AutoSermon Cloud transcription.'),
        true
      )
    }
    const gateway = ctx.services.account?.gateway() ?? 'https://autosermon.app'
    return new WhisperHttpDriver(host, whisperEndpoint('autosermon', token, `${gateway}/api/v1`))
  }

  const key = await resolveApiKey(ctx, PROVIDER_SECRET[provider] ?? 'cloud')
  if (!key) {
    throw new DriverStartError(
      tr('No API key for {provider}. Add one in Settings → Transcription, or switch to Local.', { provider: PROVIDER_LABEL[provider] ?? provider }),
      true
    )
  }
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
   * NVIDIA's pair is a different engine entirely.
   *
   * Streaming recognition with its own library, in a worker thread (see
   * nvidia/driver.ts), so it needs neither whisper.cpp nor a graphics chip.
   * Imported here rather than at the top of the file because it loads a
   * native addon, and a church running whisper should never pay for that.
   */
  const chosenModel = resolveModelId(ctx.settings().transcription.localModel)
  // A Whisper model in its place when the language is one it cannot hear.
  const wantedModel = await localModelToRun(ctx)
  const standIn = wantedModel !== chosenModel
  if (isNvidiaModel(wantedModel)) {
    /*
     * Refused here, not when it starts, exactly as whisper's engine and model
     * are below. The fallback ladder only sees what fails while a driver is
     * being made: a refused Cloud start fell back to this driver, which was
     * made without complaint and then failed to start, and its "not installed"
     * replaced the reason the operator needed — no minutes left, or not signed
     * in.
     */
    const def = NVIDIA_MODELS.find((m) => m.id === wantedModel)
    if (!def || !(await nvidiaEngineInstalled(ctx)) || !(await nvidiaInstalled(ctx, def))) {
      throw new DriverStartError(
        tr('{name} is not installed. Install it in Settings → Transcription.', { name: def?.name ?? wantedModel }),
        true
      )
    }
    const { NvidiaDriver } = await import('./nvidia/driver')
    return new NvidiaDriver(host, wantedModel)
  }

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
  const def =
    LOCAL_MODELS.find((m) => m.id === wantedModel) ??
    LOCAL_MODELS.find((m) => m.id === 'whisper-small') ??
    LOCAL_MODELS[0]
  const file = modelPath(ctx, def)
  const modelReady = sizeLooksComplete(await fileSize(file), def.size)
  /*
   * Said before anything about the engine when NVIDIA's pair was the choice:
   * that operator never needed the Whisper engine and would not know why it is
   * being asked for. Installing the model fetches the engine with it.
   */
  if (standIn && !modelReady) {
    throw new DriverStartError(
      tr('{chosen} hears English only. Install {name} in Settings → Transcription for this language.', { chosen: localModelName(chosenModel), name: def.name }),
      true
    )
  }

  const binary = await findLocalBinary(ctx)
  if (!binary) {
    /*
     * This used to say "Install it from Settings → Transcription", which was
     * advice the operator could not act on: that page installs models and has
     * never installed an engine. It now names the control that does something.
     */
    throw new DriverStartError(
      /*
       * A Mac has nothing to download (see ENGINE_TARGETS): Homebrew's build is
       * the way in, and findLocalBinary finds it where brew puts it.
       */
      process.platform === 'darwin'
        ? tr('The speech engine is not installed. Run “brew install whisper.cpp”, or use “Locate engine” in Settings → Transcription.')
        : tr('The speech engine is not installed. Use “Locate engine” in Settings → Transcription, or switch to Cloud.'),
      true
    )
  }

  if (!modelReady) {
    throw new DriverStartError(
      tr('{name} is not installed. Install it in Settings → Transcription, or switch to Cloud.', { name: def.name }),
      true
    )
  }

  return new LocalDriver(host, binary, file, def.id)
}

const createRemoteDriver = (host: DriverHost): TranscriptionDriver => {
  const url = remoteWsUrl(host.ctx.settings().transcription.remoteUrl)
  if (!url) {
    throw new DriverStartError(
      tr('No remote AutoSermon address is set. Enter one in Settings → Transcription, for example 192.168.1.20:9876.')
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
        host.ctx.toast('warn', `${err.message} ${INSTEAD[next]}`)
        return driver
      } catch {
        // Try the next rung down.
      }
    }
    throw err
  }
}

const INSTEAD: Record<TranscriptionMode, string> = {
  get cloud() { return tr('Using cloud transcription instead.') },
  get local() { return tr('Using local transcription instead.') },
  get remote() { return tr('Using remote transcription instead.') }
}
