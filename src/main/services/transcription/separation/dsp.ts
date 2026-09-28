/**
 * The signal processing around a voice-separation model, in plain TypeScript.
 *
 * MDX-Net (UVR-MDX-NET Voc_FT) takes a spectrogram of 44.1 kHz stereo audio and
 * returns the voices' spectrogram. The model runs in onnxruntime; everything
 * either side of it is here — resampling between the app's 16 kHz and 44.1 kHz,
 * a 7680-point FFT (not a power of two), and the short-time transforms exactly
 * as the UVR code computes them with torch.stft / torch.istft, because the
 * model only knows spectrograms made that way.
 */

/* ------------------------------------------------------------------ FFT */

/**
 * A complex FFT of any length whose factors are small, in the manner of
 * kissfft: recursive decimation in time, factors of 4 first, then 2, then odd.
 */
export class FFT {
  readonly n: number
  private readonly factors: number[] = []
  private readonly twRe: Float64Array
  private readonly twIm: Float64Array
  private readonly outRe: Float64Array
  private readonly outIm: Float64Array
  private readonly scRe: Float64Array
  private readonly scIm: Float64Array

  constructor(n: number) {
    this.n = n
    let left = n
    for (const p of [4, 2]) {
      while (left % p === 0 && left > 1) {
        this.factors.push(p, (left /= p))
      }
    }
    for (let p = 3; left > 1; p += 2) {
      while (left % p === 0) this.factors.push(p, (left /= p))
      if (p * p > left && left > 1) {
        this.factors.push(left, 1)
        left = 1
      }
    }
    this.twRe = new Float64Array(n)
    this.twIm = new Float64Array(n)
    for (let k = 0; k < n; k += 1) {
      this.twRe[k] = Math.cos((-2 * Math.PI * k) / n)
      this.twIm[k] = Math.sin((-2 * Math.PI * k) / n)
    }
    this.outRe = new Float64Array(n)
    this.outIm = new Float64Array(n)
    const maxP = Math.max(...this.factors.filter((_, i) => i % 2 === 0))
    this.scRe = new Float64Array(maxP)
    this.scIm = new Float64Array(maxP)
  }

  /** Forward transform, in place: X[k] = sum x[t] e^(-2 pi i k t / n). */
  forward(re: Float64Array, im: Float64Array): void {
    this.work(re, im, 0, 1, 0, 0)
    re.set(this.outRe)
    im.set(this.outIm)
  }

  /** Inverse transform, in place, scaled by 1/n. */
  inverse(re: Float64Array, im: Float64Array): void {
    for (let i = 0; i < this.n; i += 1) im[i] = -im[i]
    this.forward(re, im)
    const s = 1 / this.n
    for (let i = 0; i < this.n; i += 1) {
      re[i] *= s
      im[i] = -im[i] * s
    }
  }

  private work(inRe: Float64Array, inIm: Float64Array, inOff: number, fstride: number, outOff: number, fi: number): void {
    const p = this.factors[fi]!
    const m = this.factors[fi + 1]!
    const end = outOff + p * m
    if (m === 1) {
      let src = inOff
      for (let o = outOff; o < end; o += 1) {
        this.outRe[o] = inRe[src]!
        this.outIm[o] = inIm[src]!
        src += fstride
      }
    } else {
      let src = inOff
      for (let o = outOff; o < end; o += m) {
        this.work(inRe, inIm, src, fstride * p, o, fi + 2)
        src += fstride
      }
    }
    this.butterfly(outOff, fstride, m, p)
  }

  /** Recombines p interleaved DFTs of length m (kissfft's generic butterfly). */
  private butterfly(off: number, fstride: number, m: number, p: number): void {
    const { outRe, outIm, twRe, twIm, scRe, scIm } = this
    const n = this.n
    if (p === 2) {
      for (let u = 0; u < m; u += 1) {
        const a = off + u
        const b = a + m
        const tw = fstride * u
        const tr = outRe[b]! * twRe[tw]! - outIm[b]! * twIm[tw]!
        const ti = outRe[b]! * twIm[tw]! + outIm[b]! * twRe[tw]!
        outRe[b] = outRe[a]! - tr
        outIm[b] = outIm[a]! - ti
        outRe[a] = outRe[a]! + tr
        outIm[a] = outIm[a]! + ti
      }
      return
    }
    if (p === 4) {
      // kissfft's kf_bfly4, forward.
      for (let u = 0; u < m; u += 1) {
        const i0 = off + u
        const i1 = i0 + m
        const i2 = i1 + m
        const i3 = i2 + m
        const t1 = fstride * u
        const t2 = 2 * t1
        const t3 = 3 * t1
        const s0r = outRe[i1]! * twRe[t1]! - outIm[i1]! * twIm[t1]!
        const s0i = outRe[i1]! * twIm[t1]! + outIm[i1]! * twRe[t1]!
        const s1r = outRe[i2]! * twRe[t2]! - outIm[i2]! * twIm[t2]!
        const s1i = outRe[i2]! * twIm[t2]! + outIm[i2]! * twRe[t2]!
        const s2r = outRe[i3]! * twRe[t3]! - outIm[i3]! * twIm[t3]!
        const s2i = outRe[i3]! * twIm[t3]! + outIm[i3]! * twRe[t3]!
        const s5r = outRe[i0]! - s1r
        const s5i = outIm[i0]! - s1i
        const f0r = outRe[i0]! + s1r
        const f0i = outIm[i0]! + s1i
        const s3r = s0r + s2r
        const s3i = s0i + s2i
        const s4r = s0r - s2r
        const s4i = s0i - s2i
        outRe[i2] = f0r - s3r
        outIm[i2] = f0i - s3i
        outRe[i0] = f0r + s3r
        outIm[i0] = f0i + s3i
        outRe[i1] = s5r + s4i
        outIm[i1] = s5i - s4r
        outRe[i3] = s5r - s4i
        outIm[i3] = s5i + s4r
      }
      return
    }
    if (p === 3) {
      // kissfft's kf_bfly3, forward.
      const e3i = twIm[fstride * m]!
      for (let u = 0; u < m; u += 1) {
        const i0 = off + u
        const i1 = i0 + m
        const i2 = i1 + m
        const t1 = fstride * u
        const t2 = 2 * t1
        const s1r = outRe[i1]! * twRe[t1]! - outIm[i1]! * twIm[t1]!
        const s1i = outRe[i1]! * twIm[t1]! + outIm[i1]! * twRe[t1]!
        const s2r = outRe[i2]! * twRe[t2]! - outIm[i2]! * twIm[t2]!
        const s2i = outRe[i2]! * twIm[t2]! + outIm[i2]! * twRe[t2]!
        const s3r = s1r + s2r
        const s3i = s1i + s2i
        const s0r = (s1r - s2r) * e3i
        const s0i = (s1i - s2i) * e3i
        const mr = outRe[i0]! - s3r / 2
        const mi = outIm[i0]! - s3i / 2
        outRe[i0] = outRe[i0]! + s3r
        outIm[i0] = outIm[i0]! + s3i
        outRe[i2] = mr + s0i
        outIm[i2] = mi - s0r
        outRe[i1] = mr - s0i
        outIm[i1] = mi + s0r
      }
      return
    }
    if (p === 5) {
      // kissfft's kf_bfly5, forward.
      const yar = twRe[fstride * m]!
      const yai = twIm[fstride * m]!
      const ybr = twRe[2 * fstride * m]!
      const ybi = twIm[2 * fstride * m]!
      for (let u = 0; u < m; u += 1) {
        const i0 = off + u
        const i1 = i0 + m
        const i2 = i1 + m
        const i3 = i2 + m
        const i4 = i3 + m
        const t = fstride * u
        const c0r = outRe[i0]!
        const c0i = outIm[i0]!
        const c1r = outRe[i1]! * twRe[t]! - outIm[i1]! * twIm[t]!
        const c1i = outRe[i1]! * twIm[t]! + outIm[i1]! * twRe[t]!
        const c2r = outRe[i2]! * twRe[2 * t]! - outIm[i2]! * twIm[2 * t]!
        const c2i = outRe[i2]! * twIm[2 * t]! + outIm[i2]! * twRe[2 * t]!
        const c3r = outRe[i3]! * twRe[3 * t]! - outIm[i3]! * twIm[3 * t]!
        const c3i = outRe[i3]! * twIm[3 * t]! + outIm[i3]! * twRe[3 * t]!
        const c4r = outRe[i4]! * twRe[4 * t]! - outIm[i4]! * twIm[4 * t]!
        const c4i = outRe[i4]! * twIm[4 * t]! + outIm[i4]! * twRe[4 * t]!
        const s7r = c1r + c4r
        const s7i = c1i + c4i
        const s10r = c1r - c4r
        const s10i = c1i - c4i
        const s8r = c2r + c3r
        const s8i = c2i + c3i
        const s9r = c2r - c3r
        const s9i = c2i - c3i
        outRe[i0] = c0r + s7r + s8r
        outIm[i0] = c0i + s7i + s8i
        const s5r = c0r + s7r * yar + s8r * ybr
        const s5i = c0i + s7i * yar + s8i * ybr
        const s6r = s10i * yai + s9i * ybi
        const s6i = -(s10r * yai) - s9r * ybi
        outRe[i1] = s5r - s6r
        outIm[i1] = s5i - s6i
        outRe[i4] = s5r + s6r
        outIm[i4] = s5i + s6i
        const s11r = c0r + s7r * ybr + s8r * yar
        const s11i = c0i + s7i * ybr + s8i * yar
        const s12r = -(s10i * ybi) + s9i * yai
        const s12i = s10r * ybi - s9r * yai
        outRe[i2] = s11r + s12r
        outIm[i2] = s11i + s12i
        outRe[i3] = s11r - s12r
        outIm[i3] = s11i - s12i
      }
      return
    }
    for (let u = 0; u < m; u += 1) {
      let k = off + u
      for (let q = 0; q < p; q += 1) {
        scRe[q] = outRe[k]!
        scIm[q] = outIm[k]!
        k += m
      }
      k = u
      for (let q1 = 0; q1 < p; q1 += 1) {
        let accRe = scRe[0]!
        let accIm = scIm[0]!
        let tw = 0
        for (let q = 1; q < p; q += 1) {
          tw += fstride * k
          while (tw >= n) tw -= n
          accRe += scRe[q]! * twRe[tw]! - scIm[q]! * twIm[tw]!
          accIm += scRe[q]! * twIm[tw]! + scIm[q]! * twRe[tw]!
        }
        outRe[off + k] = accRe
        outIm[off + k] = accIm
        k += m
      }
    }
  }
}

/* ------------------------------------------------------------ resampling */

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

const sinc = (x: number): number => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x))

/** Zeroth-order modified Bessel function, for the Kaiser window. */
const bessel0 = (x: number): number => {
  let sum = 1
  let term = 1
  for (let k = 1; k < 30; k += 1) {
    term *= (x / (2 * k)) ** 2
    sum += term
  }
  return sum
}

/**
 * A streaming rational resampler: windowed-sinc, polyphase, exactly aligned.
 *
 * Output sample j sits at input time j * inRate / outRate, with no delay: it is
 * produced once the input reaches half a filter past that point, and the caller
 * can always ask which input time the next output belongs to.
 */
export class Resampler {
  private readonly up: number
  private readonly down: number
  private readonly half: number
  private readonly taps: Float64Array[]
  private buf = new Float32Array(0)
  /** Input index of buf[0]. */
  private bufFrom = 0
  /** Samples of input received in all. */
  private received = 0
  /** Index of the next output sample. */
  private next = 0

  constructor(inRate: number, outRate: number, halfWidth = 32) {
    const g = gcd(inRate, outRate)
    this.up = outRate / g
    this.down = inRate / g
    // Cut off at the lower Nyquist, a little inside it; the filter spans more input when shrinking.
    const cutoff = 0.95 * Math.min(1, outRate / inRate)
    this.half = Math.ceil(halfWidth / Math.min(1, outRate / inRate))
    const beta = 8.6
    const norm = bessel0(beta)
    this.taps = []
    for (let phase = 0; phase < this.up; phase += 1) {
      const frac = phase / this.up
      const row = new Float64Array(2 * this.half + 1)
      let sum = 0
      for (let i = -this.half; i <= this.half; i += 1) {
        const x = i - frac
        const r = x / (this.half + 1)
        const w = Math.abs(r) >= 1 ? 0 : bessel0(beta * Math.sqrt(1 - r * r)) / norm
        const v = cutoff * sinc(cutoff * x) * w
        row[i + this.half] = v
        sum += v
      }
      for (let i = 0; i < row.length; i += 1) row[i] /= sum
      this.taps.push(row)
    }
  }

  /** Feeds input and returns every output sample that is now complete. */
  push(samples: Float32Array): Float32Array {
    const merged = new Float32Array(this.buf.length + samples.length)
    merged.set(this.buf)
    merged.set(samples, this.buf.length)
    this.buf = merged
    this.received += samples.length
    const out: number[] = []
    for (;;) {
      const pos = this.next * this.down
      const base = Math.floor(pos / this.up)
      if (base + this.half >= this.received) break
      const phase = pos - base * this.up
      const row = this.taps[phase]!
      let acc = 0
      for (let i = -this.half; i <= this.half; i += 1) {
        const idx = base + i - this.bufFrom
        if (idx >= 0 && idx < this.buf.length) acc += this.buf[idx]! * row[i + this.half]!
      }
      out.push(acc)
      this.next += 1
    }
    // Keep what the next output still needs.
    const keepFrom = Math.floor((this.next * this.down) / this.up) - this.half - 1
    if (keepFrom > this.bufFrom) {
      this.buf = this.buf.slice(keepFrom - this.bufFrom)
      this.bufFrom = keepFrom
    }
    return Float32Array.from(out)
  }

  /** Index of the next output sample it will produce. */
  get produced(): number {
    return this.next
  }
}

/** Resamples a whole signal at once, aligned the same way. */
export const resample = (samples: Float32Array, inRate: number, outRate: number): Float32Array => {
  const r = new Resampler(inRate, outRate)
  const body = r.push(samples)
  // Flush with silence so the last samples are produced too.
  const tail = r.push(new Float32Array(Math.ceil(inRate / 100) + 64))
  const want = Math.floor((samples.length * outRate) / inRate)
  const all = new Float32Array(body.length + tail.length)
  all.set(body)
  all.set(tail, body.length)
  return all.subarray(0, want)
}

/* ------------------------------------------------------------- MDX-Net */

/** The shape UVR-MDX-NET Voc_FT was trained on, from its model data. */
export const MDX = {
  rate: 44_100,
  nFft: 7680,
  hop: 1024,
  dimF: 3072,
  dimT: 256,
  compensate: 1.021,
  /** Samples of 44.1 kHz audio one model run covers: hop * (dimT - 1). */
  get chunk(): number {
    return this.hop * (this.dimT - 1)
  }
} as const

/** A periodic Hann window, as torch.hann_window makes by default. */
const hann = (n: number): Float64Array => {
  const w = new Float64Array(n)
  for (let i = 0; i < n; i += 1) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
  return w
}

/**
 * The model's spectrogram in and out of one chunk of mono 44.1 kHz audio.
 *
 * Mono because the room's feed is: both of the model's stereo channels are the
 * same signal, and what comes back is the mean of its two. torch.stft with
 * center=True pads by reflection; torch.istft divides by the summed squared
 * window. Two real frames share each complex FFT.
 */
export class MdxTransform {
  private readonly fft = new FFT(MDX.nFft)
  private readonly window = hann(MDX.nFft)
  private readonly re = new Float64Array(MDX.nFft)
  private readonly im = new Float64Array(MDX.nFft)

  /** [1, 4, dimF, dimT] for the model: channels re, im, re, im. */
  spectrogram(chunk: Float32Array): Float32Array {
    const { nFft, hop, dimF, dimT } = MDX
    if (chunk.length !== MDX.chunk) throw new Error(`a chunk is ${MDX.chunk} samples, not ${chunk.length}`)
    const half = nFft / 2
    const at = (t: number): number => {
      // Reflect padding, without repeating the edge sample.
      let i = t
      if (i < 0) i = -i
      if (i >= chunk.length) i = 2 * (chunk.length - 1) - i
      return chunk[i]!
    }
    const out = new Float32Array(4 * dimF * dimT)
    const plane = dimF * dimT
    for (let m = 0; m < dimT; m += 2) {
      const pair = m + 1 < dimT
      for (let n = 0; n < nFft; n += 1) {
        const w = this.window[n]!
        this.re[n] = at(m * hop + n - half) * w
        this.im[n] = pair ? at((m + 1) * hop + n - half) * w : 0
      }
      this.fft.forward(this.re, this.im)
      // Bins below 3 are zeroed, as the UVR code does before running the model.
      for (let f = 3; f < dimF; f += 1) {
        const zr = this.re[f]!
        const zi = this.im[f]!
        const cr = this.re[nFft - f]!
        const ci = -this.im[nFft - f]!
        // A = (Z + conj Z[-k]) / 2, B = (Z - conj Z[-k]) / 2i
        const aRe = (zr + cr) / 2
        const aIm = (zi + ci) / 2
        const bRe = (zi - ci) / 2
        const bIm = -(zr - cr) / 2
        const i0 = f * dimT + m
        out[i0] = aRe
        out[plane + i0] = aIm
        out[2 * plane + i0] = aRe
        out[3 * plane + i0] = aIm
        if (pair) {
          out[i0 + 1] = bRe
          out[plane + i0 + 1] = bIm
          out[2 * plane + i0 + 1] = bRe
          out[3 * plane + i0 + 1] = bIm
        }
      }
    }
    return out
  }

  /** The chunk's audio back from the model's output spectrogram, both channels averaged. */
  waveform(spec: Float32Array): Float32Array {
    const { nFft, hop, dimF, dimT, compensate } = MDX
    const half = nFft / 2
    const plane = dimF * dimT
    const padded = new Float64Array(hop * (dimT - 1) + nFft)
    const env = new Float64Array(padded.length)
    for (let m = 0; m < dimT; m += 2) {
      const pair = m + 1 < dimT
      this.re.fill(0)
      this.im.fill(0)
      // Z = A + iB over the whole circle, with A and B Hermitian.
      for (let f = 0; f < dimF; f += 1) {
        const i0 = f * dimT + m
        const aRe = (spec[i0]! + spec[2 * plane + i0]!) / 2
        const bRe = pair ? (spec[i0 + 1]! + spec[2 * plane + i0 + 1]!) / 2 : 0
        // The DC bin is real, as irfft takes it: an imaginary part there would leak between the paired frames.
        const aIm = f === 0 ? 0 : (spec[plane + i0]! + spec[3 * plane + i0]!) / 2
        const bIm = f === 0 || !pair ? 0 : (spec[plane + i0 + 1]! + spec[3 * plane + i0 + 1]!) / 2
        this.re[f] = aRe - bIm
        this.im[f] = aIm + bRe
        if (f > 0) {
          // Z[-k] = conj(A) + i conj(B)
          this.re[nFft - f] = aRe + bIm
          this.im[nFft - f] = -aIm + bRe
        }
      }
      this.fft.inverse(this.re, this.im)
      for (let n = 0; n < nFft; n += 1) {
        const w = this.window[n]!
        const t = m * hop + n
        padded[t] += this.re[n]! * w
        env[t] += w * w
        if (pair) {
          padded[t + hop] += this.im[n]! * w
          env[t + hop] += w * w
        }
      }
    }
    const out = new Float32Array(MDX.chunk)
    for (let t = 0; t < out.length; t += 1) {
      const e = env[t + half]!
      out[t] = e > 1e-11 ? (padded[t + half]! / e) * compensate : 0
    }
    return out
  }
}
