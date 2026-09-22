/**
 * Moonshine, driven the way the room talks.
 *
 * The whisper driver keeps a growing buffer and re-transcribes it every half
 * second, then works out from word timestamps which words have settled.
 * Moonshine is a streaming engine: audio goes in as it arrives, and each pass
 * hands back the session's lines with the engine's own verdict on which are
 * finished. That verdict is what this driver passes on as `final`, so the
 * four-second settling guess the whisper path has to make disappears.
 *
 * Measured on this church's recordings, on an idle machine, against whisper
 * Small on the graphics chip: word error on the sermon 7.7% against 21.1%,
 * on a reading 4.7% against 25.6%, and settled text 0.60 s after the words
 * against about 2.4 s. What it costs is processor — there is no graphics
 * path — about six cores of the twelve this laptop has.
 */
import { BOOKS } from '../../bible/books'
import { DriverStartError, TARGET_RATE, type DriverHost, type TranscriptionDriver } from '../modes'
import { examineWindow } from '../voice-gate'
import { log } from '../../../log'
import { engineDir, engineInstalled, isMoonshine, modelDir, modelInstalled, moonshineModel } from './install'
import { load, toFloat32, Stream, Transcriber, type MoonshineLine } from './native'
import type { TranscriptionMode } from '../../../../shared/types'

/** How often the engine is asked what it has heard. */
const PASS_EVERY_MS = 400
/** One second of audio per gate verdict, as the whisper driver does it. */
const GATE_SLICE_SECONDS = 1
/**
 * A stream never forgets: it keeps every line and its audio, and grew about
 * ten megabytes a minute in a twelve-minute measurement. A service is ninety.
 * So it is recycled once everything in it is finished — which costs nothing,
 * because a finished line is one the app has already been told about.
 */
const RECYCLE_AFTER_SECONDS = 150

export class MoonshineDriver implements TranscriptionDriver {
  readonly mode: TranscriptionMode = 'local'
  readonly wantsAudio = true

  private transcriber: Transcriber | null = null
  private stream: Stream | null = null
  private running = false

  /** Seconds of audio pushed, and when the newest of it arrived. */
  private head = 0
  private heardAt = 0
  /** Where this stream started, in seconds of capture. */
  private streamStart = 0
  /** Gate bookkeeping: the audio it has judged, and what is left over. */
  private gated = 0
  private gateTail: Buffer = Buffer.alloc(0)
  /** What each line last looked like, so unchanged lines say nothing. */
  private said = new Map<string, string>()
  private passing = false
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly host: DriverHost,
    private readonly modelId: string
  ) {}

  async start(): Promise<void> {
    const def = moonshineModel(this.modelId)
    if (!def) throw new DriverStartError(`${this.modelId} is not a Moonshine model.`, true)
    const ctx = this.host.ctx
    if (!(await engineInstalled(ctx))) {
      throw new DriverStartError('The Moonshine engine is not installed yet. Install it in Settings → Transcription.', true)
    }
    if (!(await modelInstalled(ctx, def))) {
      throw new DriverStartError(`${def.name} is not installed yet. Install it in Settings → Transcription.`, true)
    }
    try {
      load(engineDir(ctx))
      this.transcriber = new Transcriber(modelDir(ctx, def), def.arch)
      /*
       * The words this church says that a general model has no reason to
       * expect. Measured on the recordings: "the book of jacob chapter 4"
       * became "the book of Zechariah chapter 4", and a reading that had been
       * chapter-only came back with its verse. It costs a little accuracy on
       * ordinary words, which is a trade worth making for the thing the app
       * exists to get right.
       */
      this.transcriber.setKeyterms(BOOKS.map((b) => b.name))
      this.stream = this.transcriber.stream()
    } catch (err) {
      this.dispose()
      throw new DriverStartError(
        `Moonshine could not start: ${err instanceof Error ? err.message : String(err)}`,
        true
      )
    }
    this.running = true
    this.head = 0
    this.streamStart = 0
    this.gated = 0
    this.said.clear()
    this.host.setState('listening')
    this.timer = setInterval(() => void this.pass(), PASS_EVERY_MS)
    this.timer.unref?.()
  }

  async stop(): Promise<void> {
    this.running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      const last = await this.stream?.finish()
      if (last) this.emit(last.lines)
    } catch (err) {
      log.warn('moonshine: the last pass failed', err)
    }
    this.dispose()
    this.host.setState('idle')
  }

  pushAudio(pcm: Buffer, final: boolean): void {
    if (!this.running || !this.stream || !pcm.length) return
    this.head += pcm.length / 2 / TARGET_RATE
    this.heardAt = Date.now()
    try {
      this.stream.addAudio(toFloat32(pcm))
    } catch (err) {
      log.warn('moonshine: audio was refused', err)
    }
    this.gate(pcm)
    if (final) void this.pass()
  }

  pushText(): void {
    /* Nothing to do: this driver hears audio, not text. */
  }

  /**
   * The same one-second verdicts the whisper driver reports, because the
   * service director reads them to tell singing from speech — and Moonshine's
   * own gate is inside the library and says nothing.
   */
  private gate(pcm: Buffer): void {
    const sliceBytes = TARGET_RATE * 2 * GATE_SLICE_SECONDS
    this.gateTail = this.gateTail.length ? Buffer.concat([this.gateTail, pcm]) : pcm
    while (this.gateTail.length >= sliceBytes) {
      const slice = this.gateTail.subarray(0, sliceBytes)
      this.gateTail = this.gateTail.subarray(sliceBytes)
      const verdict = examineWindow(slice)
      this.host.onSound?.({
        voiced: verdict.reason === 'voiced',
        speech: verdict.reason === 'speech',
        atSeconds: this.gated
      })
      this.gated += GATE_SLICE_SECONDS
    }
  }

  private async pass(): Promise<void> {
    if (!this.running || this.passing || !this.stream) return
    this.passing = true
    try {
      const { lines } = await this.stream.pass()
      this.emit(lines)
      await this.recycle(lines)
    } catch (err) {
      log.warn('moonshine: a pass failed', err)
    } finally {
      this.passing = false
    }
  }

  private emit(lines: MoonshineLine[]): void {
    for (const line of lines) {
      const text = line.text.trim()
      if (!text) continue
      const before = this.said.get(line.id)
      if (before === text && !line.isComplete) continue
      if (before === text && line.isComplete && this.said.get(`${line.id}!`) === 'done') continue
      this.said.set(line.id, text)
      if (line.isComplete) this.said.set(`${line.id}!`, 'done')
      /*
       * `atSeconds` is where the words are in the whole capture, not in this
       * stream — the stream is recycled during a service, and a transcript
       * whose clock restarts halfway through a sermon is worse than none.
       */
      this.host.emitLine(text, line.isComplete, this.streamStart + line.startTime, this.heardAt)
    }
    if (this.said.size > 400) {
      const keep = [...this.said.entries()].slice(-200)
      this.said = new Map(keep)
    }
  }

  /** A fresh stream once everything in this one is finished. */
  private async recycle(lines: MoonshineLine[]): Promise<void> {
    if (!this.running || !this.transcriber || !this.stream) return
    if (this.head - this.streamStart < RECYCLE_AFTER_SECONDS) return
    if (lines.some((line) => !line.isComplete)) return
    try {
      const old = this.stream
      this.streamStart = this.head
      this.stream = this.transcriber.stream()
      old.close()
      this.said.clear()
      log.info(`moonshine: stream recycled at ${Math.round(this.head)}s of capture`)
    } catch (err) {
      log.warn('moonshine: could not recycle the stream', err)
    }
  }

  private dispose(): void {
    try {
      this.stream?.close()
    } catch {
      /* the stream is going away with the transcriber */
    }
    try {
      this.transcriber?.close()
    } catch {
      /* nothing left to close */
    }
    this.stream = null
    this.transcriber = null
    this.gateTail = Buffer.alloc(0)
  }
}

export { isMoonshine }
