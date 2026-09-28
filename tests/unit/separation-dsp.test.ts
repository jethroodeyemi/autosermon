/**
 * The arithmetic around the voice-separation model.
 *
 * Every figure the separator produces passes through these: an FFT of a length
 * no library here offers, resampling both ways between the app's 16 kHz and the
 * model's 44.1 kHz, and short-time transforms that must match torch's exactly.
 * Each is checked against the definition, not against itself.
 */
import { describe, expect, it } from 'vitest'
import { FFT, MDX, MdxTransform, Resampler, resample } from '../../src/main/services/transcription/separation/dsp'

/** Deterministic noise, so a failure can be reproduced. */
const noise = (n: number, seed = 1): Float64Array => {
  let s = seed
  const out = new Float64Array(n)
  for (let i = 0; i < n; i += 1) {
    s = (s * 1664525 + 1013904223) % 4294967296
    out[i] = s / 4294967296 - 0.5
  }
  return out
}

/** Signal-to-error ratio in dB. */
const snr = (ref: ArrayLike<number>, got: ArrayLike<number>, from = 0, to = ref.length): number => {
  let s = 0
  let e = 0
  for (let i = from; i < to; i += 1) {
    s += ref[i]! ** 2
    e += (ref[i]! - got[i]!) ** 2
  }
  return 10 * Math.log10(s / Math.max(e, 1e-300))
}

describe('the FFT', () => {
  for (const n of [7680, 1024, 60, 7]) {
    it(`agrees with the definition at ${n} points`, () => {
      const re = noise(n, 3)
      const im = noise(n, 5)
      const refRe = new Float64Array(n)
      const refIm = new Float64Array(n)
      for (let k = 0; k < n; k += 1) {
        for (let t = 0; t < n; t += 1) {
          const a = (-2 * Math.PI * ((k * t) % n)) / n
          refRe[k] += re[t]! * Math.cos(a) - im[t]! * Math.sin(a)
          refIm[k] += re[t]! * Math.sin(a) + im[t]! * Math.cos(a)
        }
      }
      const fft = new FFT(n)
      const gotRe = re.slice()
      const gotIm = im.slice()
      fft.forward(gotRe, gotIm)
      expect(snr(refRe, gotRe)).toBeGreaterThan(200)
      expect(snr(refIm, gotIm)).toBeGreaterThan(200)
      fft.inverse(gotRe, gotIm)
      expect(snr(re, gotRe)).toBeGreaterThan(200)
      expect(snr(im, gotIm)).toBeGreaterThan(200)
    })
  }
})

describe('resampling between the app and the model', () => {
  const tone = (rate: number, seconds: number): Float32Array => {
    const out = new Float32Array(rate * seconds)
    for (let i = 0; i < out.length; i += 1) {
      const t = i / rate
      out[i] = 0.3 * Math.sin(2 * Math.PI * 440 * t) + 0.2 * Math.sin(2 * Math.PI * 3100 * t + 1) + 0.1 * Math.sin(2 * Math.PI * 6500 * t)
    }
    return out
  }

  it('puts 16 kHz audio at 44.1 kHz where it was, and brings it back', () => {
    const x = tone(16_000, 2)
    const up = resample(x, 16_000, 44_100)
    expect(up.length).toBe(88_200)
    // Up: the same tones, sampled at 44.1 kHz, with no delay.
    const ref = new Float32Array(up.length)
    for (let i = 0; i < ref.length; i += 1) {
      const t = i / 44_100
      ref[i] = 0.3 * Math.sin(2 * Math.PI * 440 * t) + 0.2 * Math.sin(2 * Math.PI * 3100 * t + 1) + 0.1 * Math.sin(2 * Math.PI * 6500 * t)
    }
    expect(snr(ref, up, 2000, ref.length - 2000)).toBeGreaterThan(50)
    const back = resample(up, 44_100, 16_000)
    expect(back.length).toBe(x.length)
    expect(snr(x, back, 1000, x.length - 1000)).toBeGreaterThan(45)
  })

  it('gives the same samples fed in pieces as all at once', () => {
    const x = tone(16_000, 1)
    const whole = resample(x, 16_000, 44_100)
    const r = new Resampler(16_000, 44_100)
    const parts: number[] = []
    for (let i = 0; i < x.length; i += 1777) parts.push(...r.push(x.subarray(i, i + 1777)))
    for (let i = 0; i < parts.length; i += 1) expect(Math.abs(parts[i]! - whole[i]!)).toBeLessThan(1e-6)
    expect(parts.length).toBeGreaterThan(whole.length - 200)
  })
})

describe("the model's spectrogram", () => {
  it('has the shape the model takes', () => {
    const spec = new MdxTransform().spectrogram(new Float32Array(MDX.chunk))
    expect(spec.length).toBe(4 * MDX.dimF * MDX.dimT)
  })

  /**
   * Room audio as it reaches the model: tones between 100 Hz and 7 kHz. Nothing
   * under 17 Hz, which the UVR code zeroes (its first three bins) on purpose.
   */
  const room = (): Float32Array => {
    const x = new Float32Array(MDX.chunk)
    for (let i = 0; i < x.length; i += 1) {
      const t = i / MDX.rate
      x[i] = 0.3 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * Math.sin(2 * Math.PI * 1300 * t + 0.4) + 0.1 * Math.sin(2 * Math.PI * 5100 * t + 2)
    }
    return x
  }

  it('is the definition, frame by frame, both frames of each shared FFT', () => {
    const x = room()
    const spec = new MdxTransform().spectrogram(x)
    const plane = MDX.dimF * MDX.dimT
    // torch.stft with center=True: reflected at the edges, without repeating the edge sample.
    const at = (t: number): number => x[t < 0 ? -t : t >= x.length ? 2 * (x.length - 1) - t : t]!
    for (const m of [0, 1, 128, 255]) {
      for (const f of [5, 145, 700]) {
        let re = 0
        let im = 0
        for (let n = 0; n < MDX.nFft; n += 1) {
          const v = at(m * MDX.hop + n - MDX.nFft / 2) * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / MDX.nFft))
          re += v * Math.cos((-2 * Math.PI * f * n) / MDX.nFft)
          im += v * Math.sin((-2 * Math.PI * f * n) / MDX.nFft)
        }
        const i0 = f * MDX.dimT + m
        const scale = Math.hypot(re, im) + 1
        expect(Math.abs(spec[i0]! - re) / scale).toBeLessThan(1e-5)
        expect(Math.abs(spec[plane + i0]! - im) / scale).toBeLessThan(1e-5)
        // The second stereo channel is the same room.
        expect(spec[2 * plane + i0]).toBe(spec[i0])
      }
    }
  })

  it('gives the chunk back when nothing is changed in between, edges included', () => {
    const x = room()
    const t = new MdxTransform()
    const plain = t.waveform(t.spectrogram(x)).map((v) => v / MDX.compensate)
    expect(snr(x, plain)).toBeGreaterThan(45)
    // torch pads by reflection, which kinks the signal at the edge; the kink's content above
    // 17.6 kHz and under 17 Hz is dropped with the rest, so the edges come back a little worse.
    // The streaming separator never keeps a chunk's edges.
    expect(snr(x, plain, 0, 4000)).toBeGreaterThan(30)
  })
})
