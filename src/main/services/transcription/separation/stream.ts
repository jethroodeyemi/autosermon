/**
 * Voices separated from the band as the service goes on.
 *
 * The model only takes 5.94 seconds at a time. So every `hop` it is run on the
 * newest 5.94 s, and of what it returns only a stretch is kept: `hop` long,
 * ending `lookahead` before the newest audio, because the model does worse at
 * the edge of what it can hear. Each stretch is crossfaded into the one before
 * so the seams do not click, and the whole is brought back to 16 kHz exactly on
 * the app's timeline — sample i of the output is sample i of the input.
 *
 * Pure: the model is handed in as a function, so this runs under test without
 * a graphics card, and in the separator's worker with one.
 */
import { MDX, MdxTransform, Resampler } from './dsp'

/** One run of the model: [1, 4, 3072, 256] in, the same shape out. */
export type SeparationModel = (spectrogram: Float32Array) => Promise<Float32Array>

export interface StreamOptions {
  /** Seconds of new audio each run of the model is for. */
  hop: number
  /** Seconds of audio after a stretch the model hears before it is kept. */
  lookahead: number
  /** Seconds each stretch is faded into the last. */
  crossfade?: number
}

/** A stretch of separated voices at 16 kHz: `from` is its first sample on the app's timeline. */
export interface Separated {
  from: number
  samples: Float32Array
}

const IN_RATE = 16_000
/** Enough 44.1 kHz history for a full model window behind anything still to be done. */
const KEEP = MDX.chunk + MDX.rate * 30

export class StreamingSeparator {
  private readonly transform = new MdxTransform()
  private readonly up = new Resampler(IN_RATE, MDX.rate)
  private readonly hop: number
  private readonly look: number
  private readonly fade: number
  /** The room at 44.1 kHz: `x44[0]` is sample `x44From`. */
  private x44 = new Float32Array(0)
  private x44From = 0
  /** 44.1 kHz samples of input so far. */
  private have = 0
  /** Separating now, and up to where (44.1 kHz index) the voices are done. */
  private active = false
  private doneTo = 0
  /** The last `fade` samples of the stretch before, held back to fade the next one into. */
  private tail: Float32Array | null = null
  private down: Resampler | null = null
  /** 16 kHz index the current run of output started at. */
  private outFrom = 0
  private outMade = 0
  private busy = false

  constructor(
    private readonly model: SeparationModel,
    options: StreamOptions
  ) {
    this.hop = Math.round(options.hop * MDX.rate)
    this.look = Math.max(MDX.nFft / 2, Math.round(options.lookahead * MDX.rate))
    this.fade = Math.round((options.crossfade ?? 0.01) * MDX.rate)
  }

  /** The room's audio, 16 kHz, in order and without gaps. */
  push(samples: Float32Array): void {
    const more = this.up.push(samples)
    const merged = new Float32Array(this.x44.length + more.length)
    merged.set(this.x44)
    merged.set(more, this.x44.length)
    this.x44 = merged
    this.have += more.length
    const drop = this.x44.length - KEEP
    if (drop > 0) {
      this.x44 = this.x44.slice(drop)
      this.x44From += drop
    }
  }

  /**
   * Starts separating from a moment already heard, 16 kHz index: a song is
   * noticed a little after it starts, and its first words are the ones that
   * name it.
   */
  start(from16: number): void {
    if (this.active) return
    let first = Math.max(0, Math.round((from16 * MDX.rate) / IN_RATE))
    // Asked for further back than the history kept: from the oldest point a full window still covers.
    if (this.x44From > 0) first = Math.max(first, this.x44From + MDX.chunk - this.hop - this.look)
    // On a 441-sample boundary, so that 16 kHz output sample j is exactly 44.1 kHz input sample j * 441/160.
    const block = Math.ceil(first / 441)
    this.doneTo = block * 441
    this.outFrom = block * 160
    this.outMade = 0
    this.tail = null
    this.down = new Resampler(MDX.rate, IN_RATE)
    this.active = true
  }

  /** Stops separating; what was done stays done. */
  stop(): Separated[] {
    if (!this.active) return []
    this.active = false
    const out: Separated[] = []
    if (this.tail) out.push(...this.emit(this.tail))
    this.tail = null
    this.down = null
    return out
  }

  get separating(): boolean {
    return this.active
  }

  /** 16 kHz index up to which voices have been handed out. */
  get readyTo(): number {
    return this.outFrom + this.outMade
  }

  /** Runs the model for every stretch that is due, oldest first. */
  async step(): Promise<Separated[]> {
    if (this.busy || !this.active) return []
    this.busy = true
    const out: Separated[] = []
    try {
      while (this.active && this.have >= this.doneTo + this.hop + this.look) {
        out.push(...(await this.runOnce()))
      }
    } finally {
      this.busy = false
    }
    return out
  }

  private async runOnce(): Promise<Separated[]> {
    const end = this.doneTo + this.hop + this.look
    const start = end - MDX.chunk
    const chunk = new Float32Array(MDX.chunk)
    // Before the first sample heard there is only silence.
    const a = Math.max(start, this.x44From)
    chunk.set(this.x44.subarray(a - this.x44From, end - this.x44From), a - start)
    const voices = this.transform.waveform(await this.model(this.transform.spectrogram(chunk)))
    if (!this.active) return []

    // The stretch [doneTo - fade, doneTo + hop), faded in over its first `fade` samples.
    const from = this.doneTo - (this.tail ? this.fade : 0)
    const stretch = voices.slice(from - start, this.doneTo + this.hop - start)
    if (this.tail) {
      for (let i = 0; i < this.fade; i += 1) {
        const r = (i + 0.5) / this.fade
        stretch[i] = this.tail[i]! * (1 - r) + stretch[i]! * r
      }
    }
    this.doneTo += this.hop
    // Hold back the last `fade` samples for the next stretch to fade into.
    this.tail = stretch.slice(stretch.length - this.fade)
    return this.emit(stretch.subarray(0, stretch.length - this.fade))
  }

  private emit(samples44: Float32Array): Separated[] {
    if (!this.down || !samples44.length) return []
    const out = this.down.push(samples44)
    if (!out.length) return []
    const piece = { from: this.outFrom + this.outMade, samples: out }
    this.outMade += out.length
    return [piece]
  }
}
