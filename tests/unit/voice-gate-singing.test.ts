/**
 * Whether the voice gate lets singing through.
 *
 * The gate exists because a window of room tone does not come back from Whisper
 * as silence, it comes back as invention. It tells speech from noise by shape:
 * syllables tower over the gaps between them, a fan sits flat.
 *
 * A congregation singing over a band is also flat. It is continuous — a held
 * vowel over a continuous instrumental bed — with none of the gaps that make
 * speech spiky, and that is a property of singing rather than of this
 * recording. So the test that keeps the app quiet in an empty room is the same
 * test that makes it deaf during praise and worship, which is when it most
 * needs to hear.
 *
 * Measured here against the real thing: praise, the sermon and the applause
 * between them, from a recorded service.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { examineWindow } from '../../src/main/services/transcription/voice-gate'

/** A recorded service, when one has been fetched. Skipped when it has not. */
const SERVICE = process.env.SERVICE_WAV ?? ''

/** 16 kHz mono PCM out of a WAV. */
const pcmOf = (file: string): Buffer => {
  const buf = readFileSync(file)
  let at = 12
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'data') return buf.subarray(at + 8, at + 8 + size)
    at += 8 + size + (size % 2)
  }
  throw new Error('no data chunk')
}

/** What the gate makes of a stretch, window by window, as the app sees it. */
const survey = (pcm: Buffer, fromSec: number, toSec: number, windowSec = 3) => {
  const bytesPerSec = 16_000 * 2
  const step = bytesPerSec * windowSec
  const ranges: number[] = []
  let passed = 0
  let total = 0
  for (let at = fromSec * bytesPerSec; at + step <= toSec * bytesPerSec && at + step <= pcm.length; at += step) {
    const verdict = examineWindow(pcm.subarray(at, at + step))
    ranges.push(verdict.range)
    total += 1
    if (verdict.speech) passed += 1
  }
  ranges.sort((a, b) => a - b)
  return {
    passed,
    total,
    share: total ? passed / total : 0,
    median: ranges[Math.floor(ranges.length / 2)] ?? 0
  }
}

describe('the voice gate on a real service', () => {
  it('lets the congregation be heard while it is singing', () => {
    if (!SERVICE || !existsSync(SERVICE)) return
    const pcm = pcmOf(SERVICE)

    // Praise and worship, and the thanksgiving at the other end of the morning.
    const praise = survey(pcm, 10, 330)
    const thanks = survey(pcm, 4620, 5090)
    const sermon = survey(pcm, 2500, 3000)

    console.log(
      `\n  praise   ${(praise.share * 100).toFixed(0)}% of windows heard (median range ${praise.median.toFixed(2)})` +
        `\n  thanks   ${(thanks.share * 100).toFixed(0)}% of windows heard (median range ${thanks.median.toFixed(2)})` +
        `\n  sermon   ${(sermon.share * 100).toFixed(0)}% of windows heard (median range ${sermon.median.toFixed(2)})`
    )

    /*
     * The bar is deliberately not "as well as speech".
     *
     * A choir does not need every window transcribed to be followed — a song
     * is sung for a minute and the follower gets many chances at it. What it
     * cannot survive is silence, which is what the app had: over five minutes
     * of praise it heard one line.
     */
    expect(sermon.share, 'the gate stopped hearing the sermon').toBeGreaterThan(0.8)
    expect(praise.share, 'the gate is deaf during praise and worship').toBeGreaterThan(0.6)
    expect(thanks.share, 'the gate is deaf during the thanksgiving').toBeGreaterThan(0.6)
  })
})
