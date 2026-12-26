/**
 * NVIDIA's speech models, driven the way the room talks: two of them.
 *
 * Nemotron Speech Streaming hears the audio as it arrives and puts words up
 * as they are said. It never takes a word back — there is no provisional
 * guess to be withdrawn, which is where most of the wrong verses whisper put
 * up came from. When a sentence ends it is handed to Parakeet TDT, which reads
 * it again, and that reading is what settles.
 *
 * Measured on this church's recordings (17 slices of sermon, prayer,
 * announcements and readings, scored against the captions; an idle laptop):
 *
 *                                 whisper Small   this pair
 *   sermon, word error                 21.1%        11.6%
 *   prayer, word error                 24.9%        15.9%
 *   readings, word error               25.6%        13.0%
 *   references right, of 14               9           12
 *   a word on screen after it is said     –      0.45 s median
 *   settled text, after the newest audio  3.4–4.2 s   0.5 s
 *   processor                       (graphics)    ~1.1 cores
 *
 * The graphics chip is not used at all — on this laptop's GTX 1650 the
 * models either ran slower than on the processor or returned nothing — so
 * whisper keeps it.
 */
import { tr } from '../../../../shared/i18n'
import path from 'node:path'
import { appendFileSync, existsSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { DriverStartError, TARGET_RATE, type DriverHost, type TranscriptionDriver } from '../modes'
import { examineWindow } from '../voice-gate'
import { soundReport } from '../sound-shape'
import { log } from '../../../log'
import { NVIDIA_DEFAULT, addonDir, componentDir, engineInstalled, ensureSpeakerModel, ensureTaggerModel, modelInstalled, nvidiaModel, speakerInstalled, speakerModelFile, taggerFiles, taggerInstalled } from './install'
import { TAG_LABELS } from '../sound-tags'
import { trackEngine } from './engines'
import type { VoiceWorkerConfig, WorkerConfig, WorkerOut } from './worker'
import { SINGING_BACKFILL, SingingSwitch } from '../singing-switch'
import { baseLanguage, sermonLanguage } from '../../../../shared/languages'
import { wordsToTellBy } from '../../../../shared/words'
import type { TranscriptionMode } from '../../../../shared/types'

/** One second of audio per gate verdict, as the whisper driver does it. */
const GATE_SLICE_SECONDS = 1
/** How long the models may take to load before the start is given up on. */
const LOAD_TIMEOUT_MS = 60_000
/** How long a stop waits for the last sentences to settle. */
const FINISH_TIMEOUT_MS = 8_000
/** Then how long the one read already under way may take to come back, once the rest are given up. */
const ABANDON_TIMEOUT_MS = 20_000
/** A record of each sentence settled, whether it was sung and how long its reading took; off unless named. */
const SETTLE_LOG = process.env.AUTOSERMON_SETTLE_LOG ?? ''
/** Seconds of audio between the marks that time the stream (BacklogWatch), how late one may come back, and when it is back in step. */
const BACKLOG = { everySeconds: 5, behindMs: 3000, caughtUpMs: 1000 }

/**
 * What the transcript is told, from what the two models say.
 *
 * The host keeps one paragraph: finals are committed to it, and one
 * provisional stretch after them is replaced on every result. Here the
 * provisional stretch is every sentence that has finished but not yet been
 * read again, followed by the one still being spoken, and each settled
 * reading is committed in the order the sentences were said. Pure, so the
 * ordering can be tested without a model.
 */
export class TwoPassLines {
  private pending: Array<{ seq: number; text: string; from: number; settled?: string }> = []
  private partial: { seq: number; text: string; from: number; quiet?: number } | null = null
  private shown = ''

  /** quiet: seconds heard after the newest word, when the text ends on the sentence still being spoken. */
  constructor(private readonly emit: (text: string, final: boolean, fromSeconds: number, quiet?: number) => void) {}

  onPartial(seq: number, text: string, from: number, quiet?: number): void {
    this.partial = { seq, text, from, quiet }
    this.flush()
  }

  onClosed(seq: number, text: string, from: number): void {
    if (!this.pending.some((p) => p.seq === seq)) this.pending.push({ seq, text, from })
    if (this.partial?.seq === seq) this.partial = null
    this.flush()
  }

  onSettled(seq: number, text: string): void {
    const line = this.pending.find((p) => p.seq === seq)
    if (!line) return
    line.settled = text.trim() || line.text
    // In order: a sentence read again quickly waits for the one before it.
    while (this.pending.length && this.pending[0].settled !== undefined) {
      const done = this.pending.shift()!
      // A stretch nobody said anything in: read, and nothing there.
      if (!done.settled) continue
      this.emit(done.settled, true, done.from)
      this.shown = ''
    }
    this.flush()
  }

  /** Nothing is waiting to be read again. */
  get idle(): boolean {
    return this.pending.length === 0
  }

  private flush(): void {
    const text = [...this.pending.map((p) => p.text), this.partial?.text ?? '']
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text || text === this.shown) return
    this.shown = text
    this.emit(text, false, this.pending[0]?.from ?? this.partial?.from ?? 0, this.partial?.text ? this.partial.quiet : undefined)
  }
}

/**
 * Whether the stream keeps up with the room, timed by marks.
 *
 * Every few seconds of audio the driver posts a mark behind it, and the
 * worker answers each once everything before it has been read: how long that
 * took is how far behind the room the words on screen are. A computer too
 * slow for its model (the 160 ms stream on a few cores, or either pair beside
 * a busy booth) falls further behind with every sentence and shows nothing
 * wrong, so the driver says so. Pure, so it can be tested without a model.
 */
export class BacklogWatch {
  private readonly sent = new Map<number, number>()
  private next = 1
  private since = 0
  private behind = false

  constructor(private readonly opts: { everySeconds: number; behindMs: number; caughtUpMs: number }) {}

  /** Seconds of audio posted at `now`; the id of a mark to post after them, when one is due. */
  audio(seconds: number, now: number): number | null {
    this.since += seconds
    if (this.since < this.opts.everySeconds) return null
    this.since = 0
    const id = this.next
    this.next += 1
    this.sent.set(id, now)
    return id
  }

  /** A mark answered at `now`: how late it was, and whether that is the stream falling behind or catching up. */
  answered(id: number, now: number): { lagMs: number; change: 'behind' | 'caught up' | null } | null {
    const at = this.sent.get(id)
    if (at === undefined) return null
    this.sent.delete(id)
    const lagMs = now - at
    if (!this.behind && lagMs >= this.opts.behindMs) {
      this.behind = true
      return { lagMs, change: 'behind' }
    }
    if (this.behind && lagMs <= this.opts.caughtUpMs) {
      this.behind = false
      return { lagMs, change: 'caught up' }
    }
    return { lagMs, change: null }
  }
}

/**
 * What the operator is told when the stream falls behind: the lighter pair
 * where one is set to the 160 ms stream, otherwise to give it the processor.
 */
export const behindMessage = (modelId: string): string =>
  modelId !== 'nvidia-nemotron-parakeet-160'
    ? tr('Transcription is falling behind on this computer. Close programs you are not using.')
    : tr('Transcription is falling behind on this computer. Choose {name} in Settings → Transcription.', {
        name: nvidiaModel(NVIDIA_DEFAULT)?.name ?? 'NVIDIA Nemotron + Parakeet'
      })

/** 16-bit little-endian PCM to the float samples the engine takes. */
const toFloat32 = (pcm: Buffer): Float32Array => {
  const out = new Float32Array(Math.floor(pcm.length / 2))
  for (let i = 0; i < out.length; i += 1) out[i] = pcm.readInt16LE(i * 2) / 32768
  return out
}

/**
 * The worker's file, outside the asar archive in an installed app.
 *
 * It is built beside index.js, and this driver is imported on demand, so the
 * bundler may have put this code in a chunk one directory down.
 */
const workerFile = (): string => {
  const candidates = [__dirname, path.dirname(__dirname)].map((dir) =>
    path.join(dir, 'nvidia-worker.js').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
  )
  return candidates.find((file) => existsSync(file)) ?? candidates[0]
}

export class NvidiaDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'local'
  readonly wantsAudio = true

  private worker: Worker | null = null
  /** Shared with the worker: set once a stop lets the audio still queued there go unread. */
  private skip: Int32Array | null = null
  /** The voice thread (startVoice), and its own skip flag. */
  private voice: Worker | null = null
  private voiceSkip: Int32Array | null = null
  private running = false
  private lines: TwoPassLines
  private heardAt = 0
  private gated = 0
  private gateTail: Buffer = Buffer.alloc(0)
  private finished: (() => void) | null = null
  /** Whether the room is singing, from the gate's verdicts; a sung sentence is settled differently. */
  private singing = new SingingSwitch()
  /** How far behind the room the stream is; said to the operator once a run, and to the log each time. */
  private backlog = new BacklogWatch(BACKLOG)
  private warnedBehind = false

  constructor(
    private readonly host: DriverHost,
    readonly modelId: string
  ) {
    this.lines = new TwoPassLines((text, final, from, quiet) => this.host.emitLine(text, final, from, this.heardAt, true, quiet))
  }

  async start(): Promise<void> {
    const def = nvidiaModel(this.modelId)
    if (!def) throw new DriverStartError(tr('Unknown speech model "{modelId}".', { modelId: this.modelId }), true)
    const ctx = this.host.ctx
    if (!(await engineInstalled(ctx))) {
      throw new DriverStartError(tr('The speech engine is not installed. Install a model in Settings → Transcription.'), true)
    }
    if (!(await modelInstalled(ctx, def))) {
      throw new DriverStartError(tr('{name} is not installed. Install it in Settings → Transcription.', { name: def.name }), true)
    }
    const file = workerFile()
    if (!existsSync(file)) throw new DriverStartError(tr('The speech engine is missing a file. Reinstall AutoSermon.'), true)

    const language = baseLanguage(sermonLanguage(ctx.settings()))
    const skip = new Int32Array(new SharedArrayBuffer(4))
    const config: WorkerConfig = {
      skip,
      addonDir: addonDir(ctx),
      stream: { dir: componentDir(ctx, def.stream) },
      ...(def.settles.includes(language) ? { settle: { dir: componentDir(ctx, def.settle) } } : {}),
      ...(def.languages.length > 1 ? { language } : {}),
      ...(def.languages.length > 1 && language !== 'en' && def.settles.includes(language) ? { tell: wordsToTellBy(language, def.settles) } : {}),
      /*
       * The model's own threads for the stream: two for the 560 ms stream.
       * Four ran it at 0.27 of real time on 2.5 cores; two at 0.30 on 1.1,
       * with the same words — and the processor is shared with the projector
       * and everything else the booth has open. The 160 ms stream does about
       * three times the work, and on two it only just keeps up (see install.ts).
       *
       * Four for the settling pass, which works in bursts, a sentence at a
       * time, and whose speed is the settled text's delay: a sung line read
       * with its second of context took 449 ms on two threads and 325 on
       * four, and a spoken one 356 against 264 (s14's worship, this laptop).
       */
      threads: def.threads,
      settleThreads: 4,
      trailing: 0.8,
      maxLine: 20,
      /*
       * No context for speech. Four seconds of it read words better (10.5%
       * against 11.6% on the sermons) but cost two of the fourteen
       * references: a book name said just before the line began was trimmed
       * away with the context — Job 1:10 came back as "chapter one".
       */
      context: 0,
      /*
       * A second of it for singing. A sung line is short — about three
       * seconds between the stream's endpoints — and read cold it loses a
       * full band: over ten windows of s14's worship set, Parakeet heard 44%
       * of the caption words and nothing at all in two; with a second before
       * each, 64% and none empty. Separating the voices from the band gave
       * the same gain after a two-second wait. On the app's own sung lines, the
       * lines carrying two or more words of the song sheet went from 85 to 92.
       */
      singingContext: 1,
      pad: 0.3,
      // The song follower places the room by when each word was sung, and while it sings by the newest words read again.
      wordTimes: true,
      glimpse: { every: 1, window: 4 }
    }
    this.lines = new TwoPassLines((text, final, from, quiet) => this.host.emitLine(text, final, from, this.heardAt, true, quiet))
    this.gated = 0
    this.gateTail = Buffer.alloc(0)
    this.singing = new SingingSwitch()
    this.backlog = new BacklogWatch(BACKLOG)
    this.warnedBehind = false

    const worker = new Worker(file, { workerData: config })
    this.worker = worker
    this.skip = skip
    trackEngine(worker, skip)
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(tr('the models took too long to load'))), LOAD_TIMEOUT_MS)
        const onMessage = (m: WorkerOut): void => {
          if (m.type === 'ready') {
            clearTimeout(timer)
            worker.off('message', onMessage)
            log.info(`nvidia: ${def.name} loaded in ${m.loadMs} ms`)
            resolve()
          } else if (m.type === 'error' && m.fatal) {
            clearTimeout(timer)
            reject(new Error(m.message))
          }
        }
        worker.on('message', onMessage)
        worker.once('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
      })
    } catch (err) {
      void worker.terminate()
      this.worker = null
      log.warn('nvidia: the engine could not start', err)
      throw new DriverStartError(tr('The speech engine could not start.'), true)
    }
    worker.on('message', (m: WorkerOut) => this.onWorker(m))
    worker.on('error', (err) => {
      log.warn('nvidia: the engine stopped', err)
      if (this.running) this.host.setState('error', tr('The speech engine stopped.'))
    })
    // Before the first audio, so the voice thread's two-second blocks start where the gate's seconds do.
    if (this.host.onVoice) {
      // The tagger rides in the voice thread, on the same blocks.
      const tagging = Boolean(this.host.onTags) && (await taggerInstalled(ctx))
      if (await speakerInstalled(ctx)) this.startVoice(speakerModelFile(ctx), tagging ? taggerFiles(ctx) : null)
      else void ensureSpeakerModel(ctx)
      if (this.host.onTags && !tagging) void ensureTaggerModel(ctx)
    }
    this.running = true
    this.host.setState('listening')
  }

  /**
   * The voice thread: a speaker embedding of every two seconds, for the
   * session model's "a new voice took the microphone". Never holds the words
   * up — it has a thread of its own — and if it cannot start or stops, the
   * service goes on without it.
   */
  private startVoice(model: string, tagger: { model: string; labels: string } | null): void {
    const skip = new Int32Array(new SharedArrayBuffer(4))
    const config: VoiceWorkerConfig = {
      addonDir: addonDir(this.host.ctx),
      voice: { model, threads: 1 },
      ...(tagger && { tags: { ...tagger, names: TAG_LABELS, threads: 1 } }),
      skip
    }
    let voice: Worker
    try {
      voice = new Worker(workerFile(), { workerData: config })
    } catch (err) {
      log.warn('nvidia: the voice thread could not start', err)
      return
    }
    this.voice = voice
    this.voiceSkip = skip
    trackEngine(voice, skip)
    let warned = false
    const drop = (why: unknown): void => {
      log.warn('nvidia: the voice thread stopped', why)
      if (this.voice === voice) {
        this.voice = null
        this.voiceSkip = null
      }
      void voice.terminate()
    }
    voice.on('message', (m: WorkerOut) => {
      if (m.type === 'voice') this.host.onVoice?.(m.from, m.e)
      else if (m.type === 'tags') this.host.onTags?.(m.from, m.p)
      else if (m.type === 'ready') log.info(`nvidia: voice thread ready in ${m.loadMs} ms${tagger ? ', with the tagger' : ''}`)
      else if (m.type === 'error' && m.fatal) drop(m.message)
      else if (m.type === 'error' && !warned) {
        warned = true
        log.warn(`nvidia: ${m.message}`)
      }
    })
    voice.on('error', drop)
  }

  /** Lets the voice thread go: what it has queued goes by unread, and it ends once it says so (it is never mid-read when it answers). */
  private async stopVoice(quitting: boolean): Promise<void> {
    const voice = this.voice
    const skip = this.voiceSkip
    this.voice = null
    this.voiceSkip = null
    if (!voice) return
    if (skip) Atomics.store(skip, 0, 1)
    // Quitting: endEngines ends it with the others.
    if (quitting) return
    const answered = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), FINISH_TIMEOUT_MS)
      const onMessage = (m: WorkerOut): void => {
        if (m.type !== 'finished') return
        clearTimeout(timer)
        voice.off('message', onMessage)
        resolve(true)
      }
      voice.on('message', onMessage)
      voice.postMessage({ type: 'finish' })
    })
    if (answered) await voice.terminate()
    else {
      // Still in an embedding: ended when it answers, as the engine is (see stop).
      voice.unref()
      voice.on('message', (m: WorkerOut) => {
        if (m.type === 'finished') void voice.terminate()
      })
    }
  }

  async stop(opts: { quitting?: boolean } = {}): Promise<void> {
    const worker = this.worker
    const skip = this.skip
    this.running = false
    const voiceStopped = this.stopVoice(Boolean(opts.quitting))
    if (worker && opts.quitting) {
      // Quitting: nothing more is read, and endEngines ends this thread with any others once its read under way is back.
      if (skip) Atomics.store(skip, 0, 1)
    } else if (worker) {
      const finished = (ms: number, send: string): Promise<boolean> =>
        new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), ms)
          this.finished = () => {
            clearTimeout(timer)
            resolve(true)
          }
          worker.postMessage({ type: send })
        })
      // The sentence being spoken is closed, and everything waiting is read again first.
      let done = await finished(FINISH_TIMEOUT_MS, 'finish')
      if (!done) {
        // Fallen behind: the audio still queued goes by unread, what waits is given up, and the read under way is let finish.
        log.info('nvidia: behind at stop; the audio not yet read is let go')
        if (skip) Atomics.store(skip, 0, 1)
        done = await finished(ABANDON_TIMEOUT_MS, 'abandon')
      }
      this.finished = null
      if (done) {
        await worker.terminate()
      } else {
        /*
         * A read that has not come back is still running natively, and ending
         * the thread under it takes the app down with it. The thread is let
         * go instead, and ended when it does answer; quitting waits for it
         * (endEngines).
         */
        log.warn('nvidia: the engine was still reading at stop; it will be ended when it finishes')
        worker.unref()
        const late = (m: WorkerOut): void => {
          if (m.type !== 'finished') return
          worker.off('message', late)
          void worker.terminate()
        }
        worker.on('message', late)
      }
    }
    await voiceStopped
    this.worker = null
    this.skip = null
    this.gateTail = Buffer.alloc(0)
    this.host.setState('idle')
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (!this.running || !this.worker || !pcm.length) return
    this.heardAt = Date.now()
    const samples = toFloat32(pcm)
    if (this.voice) {
      const copy = samples.slice()
      this.voice.postMessage({ type: 'audio', samples: copy }, [copy.buffer as ArrayBuffer])
    }
    const seconds = samples.length / TARGET_RATE
    this.worker.postMessage({ type: 'audio', samples }, [samples.buffer as ArrayBuffer])
    const mark = this.backlog.audio(seconds, Date.now())
    if (mark !== null) this.worker.postMessage({ type: 'mark', id: mark })
    this.gate(pcm)
    void final
  }

  /** A mark back from the stream: see BacklogWatch. */
  private onMark(id: number): void {
    const got = this.backlog.answered(id, Date.now())
    if (!got?.change) return
    if (got.change === 'caught up') {
      log.info(`nvidia: the stream is back in step (${got.lagMs} ms)`)
      return
    }
    log.warn(`nvidia: the stream is ${(got.lagMs / 1000).toFixed(1)} s behind the room on ${this.modelId}`)
    if (this.warnedBehind || !this.running) return
    this.warnedBehind = true
    this.host.ctx.toast('warn', behindMessage(this.modelId))
  }

  pushText(): void {
    /* Nothing to do: this driver hears audio, not text. */
  }

  private onWorker(m: WorkerOut): void {
    switch (m.type) {
      case 'partial':
        this.lines.onPartial(m.seq, m.text, m.from, m.quiet)
        break
      case 'closed':
        this.lines.onClosed(m.seq, m.text, m.from)
        break
      case 'glimpse':
        this.host.onWords?.(m.words, false)
        break
      case 'settled':
        this.lines.onSettled(m.seq, m.text)
        if (m.words?.length) this.host.onWords?.(m.words, true)
        if (SETTLE_LOG) {
          try {
            appendFileSync(SETTLE_LOG, `${JSON.stringify({ k: 'settled', seq: m.seq, from: m.from, to: m.to, ms: m.ms, sung: m.sung, wall: Date.now() })}
`)
          } catch {
            // Diagnostics must never stop a service.
          }
        }
        break
      case 'finished':
        this.finished?.()
        break
      case 'mark':
        this.onMark(m.id)
        break
      case 'error':
        log.warn(`nvidia: ${m.message}`)
        break
    }
  }

  /**
   * The same one-second verdicts the whisper driver reports, because the
   * service director reads them to tell singing from speech.
   */
  private gate(pcm: Buffer): void {
    const sliceBytes = TARGET_RATE * 2 * GATE_SLICE_SECONDS
    this.gateTail = this.gateTail.length ? Buffer.concat([this.gateTail, pcm]) : pcm
    while (this.gateTail.length >= sliceBytes) {
      const slice = this.gateTail.subarray(0, sliceBytes)
      this.gateTail = this.gateTail.subarray(sliceBytes)
      const verdict = examineWindow(slice)
      this.host.onSound?.(soundReport(verdict, slice, this.gated))
      const change = this.singing.observe(verdict.reason === 'voiced')
      const at = this.gated + GATE_SLICE_SECONDS
      if (change === 'start') this.worker?.postMessage({ type: 'sung', from: Math.max(0, at - SINGING_BACKFILL) })
      else if (change === 'stop') this.worker?.postMessage({ type: 'spoken', from: at })
      this.gated += GATE_SLICE_SECONDS
    }
  }
}
