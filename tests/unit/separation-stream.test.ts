/**
 * The separator as it runs through a service: a stretch at a time, stitched.
 *
 * With a "model" that changes nothing, what comes out must be what went in,
 * on the same timeline to the sample, in pieces that join without a gap, and
 * never further behind the room than one hop and the lookahead.
 */
import { describe, expect, it } from 'vitest'
import { MDX } from '../../src/main/services/transcription/separation/dsp'
import { StreamingSeparator, type Separated } from '../../src/main/services/transcription/separation/stream'

const RATE = 16_000
const room = (seconds: number): Float32Array => {
  const x = new Float32Array(RATE * seconds)
  for (let i = 0; i < x.length; i += 1) {
    const t = i / RATE
    x[i] = 0.3 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * Math.sin(2 * Math.PI * 1300 * t + 0.4) + 0.1 * Math.sin(2 * Math.PI * 5100 * t + 2)
  }
  return x
}
const unchanged = async (spec: Float32Array): Promise<Float32Array> => spec

const snr = (ref: ArrayLike<number>, got: ArrayLike<number>, scale: number): number => {
  let s = 0
  let e = 0
  for (let i = 0; i < ref.length; i += 1) {
    s += ref[i]! ** 2
    e += (ref[i]! - got[i]! / scale) ** 2
  }
  return 10 * Math.log10(s / e)
}

/** Feeds the room in 0.25 s pieces as a service would, running the model as it becomes due. */
const play = async (sep: StreamingSeparator, x: Float32Array, onPush?: (heard: number) => void): Promise<Separated[]> => {
  const out: Separated[] = []
  for (let i = 0; i < x.length; i += 4000) {
    sep.push(x.subarray(i, i + 4000))
    out.push(...(await sep.step()))
    onPush?.(Math.min(x.length, i + 4000))
  }
  return out
}

describe('separating as the service goes on', () => {
  it('gives back what the room said, on its own timeline, in pieces with no gaps', async () => {
    const x = room(24)
    const sep = new StreamingSeparator(unchanged, { hop: 1.5, lookahead: 0.5 })
    sep.start(0)
    const pieces = await play(sep, x)
    pieces.push(...sep.stop())
    expect(pieces[0]!.from).toBe(0)
    for (let i = 1; i < pieces.length; i += 1) expect(pieces[i]!.from).toBe(pieces[i - 1]!.from + pieces[i - 1]!.samples.length)
    const joined = new Float32Array(pieces.reduce((n, p) => n + p.samples.length, 0))
    let at = 0
    for (const p of pieces) {
      joined.set(p.samples, at)
      at += p.samples.length
    }
    expect(joined.length).toBeGreaterThan(20 * RATE)
    // The first second is behind silence the model heard as the start of the window.
    expect(snr(x.subarray(RATE, 20 * RATE), joined.subarray(RATE, 20 * RATE), MDX.compensate)).toBeGreaterThan(30)
  })

  it('is never further behind the room than a hop and the lookahead', async () => {
    const sep = new StreamingSeparator(unchanged, { hop: 1.5, lookahead: 0.5 })
    sep.start(0)
    let worst = 0
    await play(sep, room(20), (heard) => {
      if (heard > 3 * RATE) worst = Math.max(worst, heard - sep.readyTo)
    })
    expect(worst / RATE).toBeLessThanOrEqual(1.5 + 0.5 + 0.25 + 0.02)
  })

  it('starts where it is asked to, already heard, on the same timeline', async () => {
    const x = room(20)
    const sep = new StreamingSeparator(unchanged, { hop: 1, lookahead: 0.5 })
    for (let i = 0; i < 12 * RATE; i += 4000) sep.push(x.subarray(i, i + 4000))
    // The song is noticed at 12 s; it began at 8.
    sep.start(8 * RATE)
    const pieces = await sep.step()
    expect(pieces[0]!.from).toBe(8 * RATE)
    const first = pieces[0]!
    const ref = x.subarray(first.from, first.from + first.samples.length)
    expect(snr(ref.subarray(200), first.samples.subarray(200), MDX.compensate)).toBeGreaterThan(30)
  })
})
