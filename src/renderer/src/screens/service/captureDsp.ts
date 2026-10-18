/**
 * Microphone samples into the recogniser's wire format: 16 kHz mono PCM16,
 * 1,600 samples (100 ms) to a chunk.
 *
 * Shared by the audio worklet, which does this on the audio thread, and by
 * the window-thread fallback for a runtime without one, so the two cannot
 * drift apart. Nothing here allocates per sample: the worklet runs it every
 * few milliseconds on a thread where a collection pause is a gap in the audio.
 */

/** The rate every speech engine here wants. */
export const TARGET_RATE = 16_000
/** 100 ms a push; see TranscriptPanel for why not more. */
export const CHUNK_SAMPLES = TARGET_RATE / 10
/** The worklet processor's registered name (captureWorklet), which the window creates its node by. */
export const CAPTURE_PROCESSOR = 'autosermon-capture'

/**
 * A windowed-sinc low-pass, carried across buffers.
 *
 * Decimating without one folds every frequency above the new Nyquist back
 * into the speech band, which is what the hand-written downsample here used
 * to do. Only reached when the AudioContext would not run at 16 kHz; state is
 * kept between calls so the filter does not restart, and click, on every
 * buffer. The array it returns is reused by the next call.
 */
export const makeLowPass = (ratio: number): ((input: Float32Array) => Float32Array) => {
  const taps = 65
  const mid = (taps - 1) / 2
  const cutoff = 0.45 / ratio
  const h = new Float32Array(taps)
  let sum = 0
  for (let i = 0; i < taps; i += 1) {
    const n = i - mid
    const sinc = n === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n)
    // Hamming window, so the stop band is deep enough to matter.
    h[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)))
    sum += h[i]
  }
  for (let i = 0; i < taps; i += 1) h[i] /= sum

  const keep = taps - 1
  let padded = new Float32Array(keep)
  let out = new Float32Array(0)
  return (input) => {
    if (padded.length < keep + input.length) {
      const grown = new Float32Array(keep + input.length)
      grown.set(padded.subarray(0, keep))
      padded = grown
      out = new Float32Array(input.length)
    }
    padded.set(input, keep)
    const result = out.subarray(0, input.length)
    /*
     * Each output reads the input up to its own sample and no further, so it
     * lags by half the filter (`mid` samples, two-thirds of a millisecond at
     * 48 kHz). Centred, it read `mid` samples past the end of the buffer —
     * zeros, since they had not arrived — and dimmed the end of every buffer:
     * a thirty-second of each 1024-sample one, a quarter of a worklet's 128.
     */
    for (let i = 0; i < input.length; i += 1) {
      let acc = 0
      for (let k = 0; k < taps; k += 1) acc += h[k] * padded[i + keep - k]
      result[i] = acc
    }
    // The last samples are the next call's history.
    padded.copyWithin(0, input.length, input.length + keep)
    return result
  }
}

/**
 * Cuts a stream of samples at the context's rate into 16 kHz PCM16 chunks.
 *
 * `push` takes each buffer the audio graph hands over, of any length, and
 * `onChunk` is given each finished chunk, a new array every time so its
 * buffer can be transferred. A part-filled chunk waits for the next buffer.
 */
export class PcmChunker {
  private chunk = new Int16Array(CHUNK_SAMPLES)
  private filled = 0
  private readonly lowPass: ((input: Float32Array) => Float32Array) | null
  /** Where the next output sample falls, in input samples from the start of the next buffer. */
  private at = 0
  /** The last filtered sample of the buffer before, for a sample that falls between two buffers. */
  private last = 0

  constructor(
    private readonly ratio: number,
    private readonly onChunk: (pcm: Int16Array) => void
  ) {
    // At the target rate there is nothing to filter and nothing to interpolate.
    this.lowPass = ratio > 1.001 ? makeLowPass(ratio) : null
  }

  push(raw: Float32Array): void {
    if (raw.length === 0) return
    if (!this.lowPass) {
      for (let i = 0; i < raw.length; i += 1) this.write(raw[i] ?? 0)
      return
    }
    /*
     * The read position carries over from buffer to buffer. Starting each
     * buffer at its first sample, as the old capture did, dropped the
     * fraction left over at its end: about 1% fast at 44.1 kHz with the
     * small buffers an audio worklet gets.
     */
    const input = this.lowPass(raw)
    const end = input.length - 1
    let at = this.at
    while (at < end) {
      const i0 = Math.floor(at)
      const frac = at - i0
      const a = i0 < 0 ? this.last : (input[i0] ?? 0)
      const b = input[i0 + 1] ?? a
      this.write(a + (b - a) * frac)
      at += this.ratio
    }
    this.at = at - input.length
    this.last = input[end] ?? 0
  }

  private write(sample: number): void {
    const v = Math.max(-1, Math.min(1, sample))
    this.chunk[this.filled] = v < 0 ? v * 0x8000 : v * 0x7fff
    this.filled += 1
    if (this.filled < CHUNK_SAMPLES) return
    const done = this.chunk
    this.chunk = new Int16Array(CHUNK_SAMPLES)
    this.filled = 0
    this.onChunk(done)
  }
}
