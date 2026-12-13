/**
 * The shape of a stretch of sound: its spectrum in twenty mel bands, as logs.
 *
 * Not what is said but who or what is saying it. One voice against another, a
 * voice alone against a voice over a keyboard, a choir against a preacher: the
 * balance of low to high moves when the microphone changes hands, whatever is
 * said into it. The session model asks how far the shape of the last ten
 * seconds is from the minute before (see session-model.ts), because a part of
 * a service begins with somebody else at the microphone.
 *
 * Over seven recorded services, leaving that out cut the parts entered within
 * half a minute of their start from 20 of 46 to 15.
 *
 * The same numbers as tests/asr/audio-features.mjs, which measured it: 512
 * samples a frame with a Hann window, no overlap, bands spaced evenly in mel
 * from 80 Hz to 7.6 kHz, each band's energy as a log, averaged over the frames.
 */
import type { GateVerdict } from './voice-gate'

const N = 512
const HOP = 512
export const SHAPE_BANDS = 20

/** What the service director is told about each verdict of the voice gate. */
export interface SoundReport {
  voiced: boolean
  speech: boolean
  /** Where the sound began, in seconds on the engine's clock. */
  atSeconds?: number
  /** How long a stretch the verdict covers; a second when absent. */
  seconds?: number
  /** Its shape (`soundShape`), unless it was silent. */
  shape?: number[] | null
}

/** The report for one verdict on 16-bit mono PCM heard from `atSeconds`. */
export const soundReport = (verdict: GateVerdict, pcm: Buffer, atSeconds: number, rate = 16_000): SoundReport => ({
  voiced: verdict.reason === 'voiced',
  speech: verdict.reason === 'speech',
  atSeconds,
  seconds: pcm.length / (rate * 2),
  shape: verdict.reason === 'silence' ? null : soundShape(pcm, rate)
})

const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)))
const mel = (f: number): number => 2595 * Math.log10(1 + f / 700)
const hz = (m: number): number => 700 * (10 ** (m / 2595) - 1)

/** Each band's triangle over the spectrum's bins, stored from its first nonzero bin. */
const filtersFor = (rate: number): Array<{ from: number; weights: Float64Array }> => {
  const edges = Array.from({ length: SHAPE_BANDS + 2 }, (_, i) => hz(mel(80) + ((mel(7600) - mel(80)) * i) / (SHAPE_BANDS + 1)))
  const bin = (f: number): number => Math.floor(((N + 1) * f) / rate)
  return Array.from({ length: SHAPE_BANDS }, (_, b) => {
    const [lo, mid, hi] = [bin(edges[b]), bin(edges[b + 1]), bin(edges[b + 2])]
    const w = new Float64Array(N / 2 + 1)
    for (let k = lo; k < mid; k += 1) w[k] = (k - lo) / Math.max(1, mid - lo)
    for (let k = mid; k <= hi && k <= N / 2; k += 1) w[k] = (hi - k) / Math.max(1, hi - mid)
    let from = 0
    while (from < w.length && !w[from]) from += 1
    let to = w.length
    while (to > from && !w[to - 1]) to -= 1
    return { from, weights: w.subarray(from, to) }
  })
}
const filtersByRate = new Map<number, ReturnType<typeof filtersFor>>()

/** Bit-reversal order and twiddles for one size, made once. */
const reversed = (() => {
  const out = new Uint16Array(N)
  for (let i = 1, j = 0; i < N; i += 1) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    out[i] = j
  }
  return out
})()
const cos = Float64Array.from({ length: N / 2 }, (_, k) => Math.cos((-2 * Math.PI * k) / N))
const sin = Float64Array.from({ length: N / 2 }, (_, k) => Math.sin((-2 * Math.PI * k) / N))

const fft = (re: Float64Array, im: Float64Array): void => {
  for (let i = 1; i < N; i += 1) {
    const j = reversed[i]
    if (i < j) {
      const r = re[i]
      re[i] = re[j]
      re[j] = r
      const m = im[i]
      im[i] = im[j]
      im[j] = m
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1
    const step = N / len
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < half; k += 1) {
        const wr = cos[k * step]
        const wi = sin[k * step]
        const a = i + k
        const b = a + half
        const xr = re[b] * wr - im[b] * wi
        const xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
      }
    }
  }
}

const re = new Float64Array(N)
const im = new Float64Array(N)

/** Twenty log-mel bands of 16-bit mono PCM, each averaged over the frames; null when shorter than a frame. */
export const soundShape = (pcm: Buffer, rate = 16_000): number[] | null => {
  const samples = Math.floor(pcm.length / 2)
  if (samples < N) return null
  let filters = filtersByRate.get(rate)
  if (!filters) {
    filters = filtersFor(rate)
    filtersByRate.set(rate, filters)
  }
  const sum = new Float64Array(SHAPE_BANDS)
  let frames = 0
  for (let at = 0; at + N <= samples; at += HOP) {
    for (let i = 0; i < N; i += 1) {
      re[i] = (pcm.readInt16LE((at + i) * 2) / 32768) * hann[i]
      im[i] = 0
    }
    fft(re, im)
    for (let b = 0; b < SHAPE_BANDS; b += 1) {
      const { from, weights } = filters[b]
      let e = 0
      for (let k = 0; k < weights.length; k += 1) {
        const w = weights[k]
        if (w) e += w * (re[from + k] * re[from + k] + im[from + k] * im[from + k])
      }
      sum[b] += Math.log(e + 1e-9)
    }
    frames += 1
  }
  return Array.from(sum, (x) => x / frames)
}
