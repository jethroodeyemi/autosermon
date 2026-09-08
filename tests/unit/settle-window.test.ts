/**
 * When a recognised sentence is written down, on a window this short.
 *
 * The driver shows the model the last few seconds and asks again as fast as
 * the engine answers, so most audio is decoded two or three times. A sentence
 * is left provisional until it is old enough to have stopped changing — which
 * only works while there is a later pass to change it. Once the window has
 * slid past a sentence there is no later pass, and leaving it provisional
 * loses it rather than improving it.
 *
 * Measured on fifteen minutes of a real sermon before this rule existed:
 * eighty-one paragraphs of speech recognised, thirty-nine written down, and
 * the preacher's "Matthew 19:23" heard, shown, and never scanned.
 */
import { describe, expect, it } from 'vitest'
import { segmentSpan, settleBounds, settlesNow } from '../../src/main/services/transcription/modes'

/** The window the engine is actually given: seven seconds ending at `head`. */
const windowOf = (head: number, passSeconds: number): ReturnType<typeof settleBounds> =>
  settleBounds(head, head + passSeconds, false)

describe('what settles on a pass', () => {
  it('writes down a sentence that has aged out', () => {
    const bounds = windowOf(100, 3)
    expect(settlesNow(93, 95, bounds)).toBe(true)
  })

  it('leaves the newest sentence provisional so the next pass can revise it', () => {
    // A pass costing one second: the window barely moves, so nothing is at
    // risk of being forgotten and only age settles anything.
    const bounds = windowOf(100, 1)
    expect(settlesNow(97.5, 100, bounds)).toBe(false)
  })

  it('writes down the one segment that spans the whole window', () => {
    /*
     * The failure this rule exists for. Whisper returns a single segment for a
     * seven-second window; it ends at the head, so the age rule never settles
     * it, and the slide drops its audio before another pass sees it.
     */
    const bounds = windowOf(100, 3)
    expect(settlesNow(93, 100, bounds), 'a whole window of speech was thrown away').toBe(true)
  })

  it('settles more of the window the slower the engine is', () => {
    const quick = windowOf(100, 1)
    const slow = windowOf(100, 5)
    // Same sentence, ending two seconds before the head.
    expect(settlesNow(95, 98, quick)).toBe(false)
    expect(settlesNow(95, 98, slow), 'audio about to be dropped stayed provisional').toBe(true)
  })

  it('settles everything left on the last pass of a session', () => {
    const bounds = settleBounds(100, 100, true)
    expect(settlesNow(99.5, 100, bounds)).toBe(true)
  })
})

/**
 * Whisper's own times, which are measured against a window it padded and are
 * not always inside the audio at all.
 */
describe('when a recognised sentence was', () => {
  // A pass over 7.3 seconds of audio ending at second 100 of the service.
  const start = 92.7
  const head = 100

  it('takes ordinary times as given', () => {
    expect(segmentSpan(start, head, { start: 1.2, end: 4.8 })).toEqual({ from: 93.9, to: 97.5 })
  })

  it('refuses an ending past the end of the audio', () => {
    /*
     * Verbatim from a replay: a sentence in a 7.3-second window reported as
     * ending at 25.5. Believed, it put the commit point eighteen seconds ahead
     * of the recording and everything spoken in between was skipped as already
     * written down.
     */
    expect(segmentSpan(start, head, { start: 0, end: 25.5 }).to).toBe(head)
  })

  it('refuses a beginning before the start of the audio', () => {
    expect(segmentSpan(start, head, { start: -3, end: 2 }).from).toBe(start)
  })

  it('never ends before it begins', () => {
    const span = segmentSpan(start, head, { start: 5, end: 1 })
    expect(span.to).toBeGreaterThanOrEqual(span.from)
  })
})
