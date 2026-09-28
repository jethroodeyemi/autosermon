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
import path from 'node:path'
import { appendFileSync, existsSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { DriverStartError, TARGET_RATE, type DriverHost, type TranscriptionDriver } from '../modes'
import { examineWindow } from '../voice-gate'
import { log } from '../../../log'
import { addonDir, componentDir, engineInstalled, modelInstalled, nvidiaModel } from './install'
import type { WorkerConfig, WorkerOut } from './worker'
import { VoiceSeparation } from '../separation/link'
import { SINGING_BACKFILL, SingingSwitch } from '../singing-switch'
import type { TranscriptionMode } from '../../../../shared/types'

/** One second of audio per gate verdict, as the whisper driver does it. */
const GATE_SLICE_SECONDS = 1
/** How long the models may take to load before the start is given up on. */
const LOAD_TIMEOUT_MS = 60_000
/** How long a stop waits for the last sentences to settle. */
const FINISH_TIMEOUT_MS = 8_000
/** A record of each sentence settled, whether from the separated voices and how long it waited; off unless named. */
const SEPARATION_LOG = process.env.AUTOSERMON_SEPARATION_LOG ?? ''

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
  private partial: { seq: number; text: string; from: number } | null = null
  private shown = ''

  constructor(private readonly emit: (text: string, final: boolean, fromSeconds: number) => void) {}

  onPartial(seq: number, text: string, from: number): void {
    this.partial = { seq, text, from }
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
    this.emit(text, false, this.pending[0]?.from ?? this.partial?.from ?? 0)
  }
}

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
  private running = false
  private lines: TwoPassLines
  private heardAt = 0
  private gated = 0
  private gateTail: Buffer = Buffer.alloc(0)
  private finished: (() => void) | null = null
  /** The voice separator, while the church has it on and it is running. */
  private separation: VoiceSeparation | null = null
  /** Whether the room is singing, from the gate's verdicts; a sung sentence is settled differently. */
  private singing = new SingingSwitch()

  constructor(
    private readonly host: DriverHost,
    private readonly modelId: string
  ) {
    this.lines = new TwoPassLines((text, final, from) => this.host.emitLine(text, final, from, this.heardAt, true))
  }

  async start(): Promise<void> {
    const def = nvidiaModel(this.modelId)
    if (!def) throw new DriverStartError(`${this.modelId} is not an NVIDIA model.`, true)
    const ctx = this.host.ctx
    if (!(await engineInstalled(ctx))) {
      throw new DriverStartError('The NVIDIA speech engine is not installed yet. Install it in Settings → Transcription.', true)
    }
    if (!(await modelInstalled(ctx, def))) {
      throw new DriverStartError(`${def.name} is not installed yet. Install it in Settings → Transcription.`, true)
    }
    const file = workerFile()
    if (!existsSync(file)) throw new DriverStartError(`The NVIDIA engine's worker is missing (${file}).`, true)

    const config: WorkerConfig = {
      addonDir: addonDir(ctx),
      stream: { dir: componentDir(ctx, def.stream) },
      settle: { dir: componentDir(ctx, def.settle) },
      /*
       * Two threads for the stream. Four ran at 0.27 of real time on 2.5
       * cores; two at 0.30 on 1.1, with the same words — and the processor is
       * shared with the projector and everything else the booth has open.
       *
       * Four for the settling pass, which works in bursts, a sentence at a
       * time, and whose speed is the settled text's delay: a sung line read
       * with its second of context took 449 ms on two threads and 325 on
       * four, and a spoken one 356 against 264 (s14's worship, this laptop).
       */
      threads: 2,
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
       * each, 64% and none empty. The voice separator took the band out for
       * the same gain and a two-second wait. On the app's own sung lines, the
       * lines carrying two or more words of the song sheet went from 85 to 92.
       */
      singingContext: 1,
      pad: 0.3
    }
    this.lines = new TwoPassLines((text, final, from) => this.host.emitLine(text, final, from, this.heardAt, true))
    this.gated = 0
    this.gateTail = Buffer.alloc(0)
    this.singing = new SingingSwitch()

    const worker = new Worker(file, { workerData: config })
    this.worker = worker
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('the models took too long to load')), LOAD_TIMEOUT_MS)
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
      throw new DriverStartError(`The NVIDIA engine could not start: ${err instanceof Error ? err.message : String(err)}`, true)
    }
    worker.on('message', (m: WorkerOut) => this.onWorker(m))
    this.separation = await VoiceSeparation.open(ctx, (e, transfer) => this.worker?.postMessage(e, transfer ?? []))
    worker.on('error', (err) => {
      log.warn('nvidia: the engine stopped', err)
      if (this.running) this.host.setState('error', 'The NVIDIA speech engine stopped.')
    })
    this.running = true
    this.host.setState('listening')
  }

  async stop(): Promise<void> {
    const worker = this.worker
    this.running = false
    if (worker) {
      // The sentence being spoken is closed, and everything waiting is read again first.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, FINISH_TIMEOUT_MS)
        this.finished = () => {
          clearTimeout(timer)
          resolve()
        }
        worker.postMessage({ type: 'finish' })
      })
      this.finished = null
      await worker.terminate()
    }
    await this.separation?.close()
    this.separation = null
    this.worker = null
    this.gateTail = Buffer.alloc(0)
    this.host.setState('idle')
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (!this.running || !this.worker || !pcm.length) return
    this.heardAt = Date.now()
    const samples = toFloat32(pcm)
    // A copy to the separator first: the engine's is handed over, not shared.
    this.separation?.push(samples)
    this.worker.postMessage({ type: 'audio', samples }, [samples.buffer as ArrayBuffer])
    this.gate(pcm)
    void final
  }

  pushText(): void {
    /* Nothing to do: this driver hears audio, not text. */
  }

  private onWorker(m: WorkerOut): void {
    switch (m.type) {
      case 'partial':
        this.lines.onPartial(m.seq, m.text, m.from)
        break
      case 'closed':
        this.lines.onClosed(m.seq, m.text, m.from)
        break
      case 'settled':
        this.lines.onSettled(m.seq, m.text)
        if (SEPARATION_LOG) {
          try {
            appendFileSync(SEPARATION_LOG, `${JSON.stringify({ k: 'settled', seq: m.seq, from: m.from, to: m.to, ms: m.ms, sung: m.sung, voices: m.voices, waitMs: m.waitMs, wall: Date.now() })}
`)
          } catch {
            // Diagnostics must never stop a service.
          }
        }
        break
      case 'finished':
        this.finished?.()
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
      this.host.onSound?.({ voiced: verdict.reason === 'voiced', speech: verdict.reason === 'speech', atSeconds: this.gated })
      const change = this.singing.observe(verdict.reason === 'voiced')
      const at = this.gated + GATE_SLICE_SECONDS
      if (change === 'start') {
        const from = Math.max(0, at - SINGING_BACKFILL)
        this.worker?.postMessage({ type: 'sung', from })
        this.separation?.start(from)
      } else if (change === 'stop') {
        this.worker?.postMessage({ type: 'spoken', from: at })
        this.separation?.stop(at)
      }
      this.gated += GATE_SLICE_SECONDS
    }
  }
}
