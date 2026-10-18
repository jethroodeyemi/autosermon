/**
 * The microphone's samples into the recogniser's wire format: 16 kHz mono
 * PCM16 in 1,600-sample chunks, however the audio graph slices them.
 *
 * The audio worklet hands over 128 frames at a time and the window-thread
 * fallback 1,024, so what comes out must not depend on the slicing — the old
 * capture restarted its resampler and filter at every buffer, which at 128
 * frames would have run 1% fast at 44.1 kHz and dimmed a quarter of every
 * buffer.
 */
import { describe, expect, it } from 'vitest'
import { CHUNK_SAMPLES, PcmChunker, TARGET_RATE } from '../../src/renderer/src/screens/service/captureDsp'

const tone = (rate: number, hz: number, seconds: number, amplitude = 0.5): Float32Array => {
  const out = new Float32Array(Math.round(rate * seconds))
  for (let i = 0; i < out.length; i += 1) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate)
  return out
}

/** Everything the chunker emits for `signal` pushed `block` samples at a time. */
const run = (rate: number, signal: Float32Array, block: number): Int16Array[] => {
  const chunks: Int16Array[] = []
  const chunker = new PcmChunker(rate / TARGET_RATE, (pcm) => chunks.push(pcm))
  for (let at = 0; at < signal.length; at += block) chunker.push(signal.subarray(at, Math.min(signal.length, at + block)))
  return chunks
}

const joined = (chunks: Int16Array[]): number[] => chunks.flatMap((c) => Array.from(c))

const rms = (samples: ArrayLike<number>, from = 0): number => {
  let sum = 0
  for (let i = from; i < samples.length; i += 1) sum += samples[i] * samples[i]
  return Math.sqrt(sum / Math.max(1, samples.length - from))
}

describe('at 16 kHz', () => {
  it('cuts 100 ms chunks, converting as the capture always has', () => {
    const signal = new Float32Array(TARGET_RATE).fill(0.5)
    signal[1] = -0.5
    signal[2] = 1.5
    signal[3] = -1.5
    const chunks = run(TARGET_RATE, signal, 128)
    expect(chunks).toHaveLength(10)
    expect(chunks.every((c) => c.length === CHUNK_SAMPLES)).toBe(true)
    expect(Array.from(chunks[0].subarray(0, 5))).toEqual([16383, -16384, 32767, -32768, 16383])
  })

  it('emits the same samples whatever the buffer size', () => {
    const signal = tone(TARGET_RATE, 300, 1)
    const a = joined(run(TARGET_RATE, signal, 128))
    expect(joined(run(TARGET_RATE, signal, 1024))).toEqual(a)
    expect(joined(run(TARGET_RATE, signal, 1000))).toEqual(a)
  })

  it('gives each chunk its own buffer, to be transferred', () => {
    const chunks = run(TARGET_RATE, new Float32Array(3 * CHUNK_SAMPLES), 128)
    expect(new Set(chunks.map((c) => c.buffer)).size).toBe(3)
  })
})

describe('at a rate the context would not change', () => {
  for (const rate of [48_000, 44_100]) {
    it(`comes out at 16 kHz from ${rate} Hz, in 128-frame buffers`, () => {
      // Ten seconds: a hundred chunks, give or take the filter's lag.
      const chunks = run(rate, tone(rate, 440, 10), 128)
      expect(chunks.length).toBeGreaterThanOrEqual(99)
      expect(chunks.length).toBeLessThanOrEqual(100)
    })

    it(`emits the same samples from ${rate} Hz whatever the buffer size`, () => {
      const signal = tone(rate, 440, 0.5)
      const a = joined(run(rate, signal, 128))
      const b = joined(run(rate, signal, 1024))
      expect(b.length).toBe(a.length)
      for (let i = 0; i < a.length; i += 1) expect(Math.abs(a[i] - b[i])).toBeLessThanOrEqual(1)
    })
  }

  it('keeps speech and removes what would fold back into it', () => {
    const rate = 48_000
    const speech = joined(run(rate, tone(rate, 440, 1), 128))
    const hiss = joined(run(rate, tone(rate, 12_000, 1), 128))
    // Past the filter's first few samples, the 440 Hz tone keeps its level...
    expect(rms(speech, 200) / (0.5 * 0x7fff * Math.SQRT1_2)).toBeGreaterThan(0.95)
    // ...and a 12 kHz one, above the new 8 kHz limit, is all but gone.
    expect(rms(hiss, 200) / (0.5 * 0x7fff * Math.SQRT1_2)).toBeLessThan(0.02)
  })
})
