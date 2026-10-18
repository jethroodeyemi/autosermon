/**
 * Which program frames go out, and with which stamp.
 *
 * A program frame carries the state and how the browser display paints it.
 * Now that the display follows the mirrored screen's theme and looks, an edit
 * to one of those sends a frame with the same state. Stamped as a new write,
 * a desk following this one would take this desk's older state as newer than
 * its own; so such a frame keeps the stamp its state went with.
 */
import { describe, expect, it } from 'vitest'
import { StateFrames, type Stamp } from '../../src/main/services/server/frames'

const clock = (): (() => Stamp) => {
  let at = 0
  return () => ({ origin: 'desk', at: ++at })
}

describe('state frames', () => {
  it('sends nothing for the frame last sent, whatever the display’s clock reads', () => {
    const frames = new StateFrames()
    const fresh = clock()
    expect(frames.stampFor('program', { content: 'A' }, { serverNow: 1 }, fresh)).toEqual({ origin: 'desk', at: 1 })
    expect(frames.stampFor('program', { content: 'A' }, { serverNow: 2 }, fresh)).toBeNull()
  })

  it('sends a frame that changes only the display with the stamp its state went with', () => {
    const frames = new StateFrames()
    const fresh = clock()
    frames.stampFor('program', { content: 'A' }, { look: 1 }, fresh)
    expect(frames.stampFor('program', { content: 'A' }, { look: 2 }, fresh)).toEqual({ origin: 'desk', at: 1 })
    // A new state is a new write.
    expect(frames.stampFor('program', { content: 'B' }, { look: 2 }, fresh)).toEqual({ origin: 'desk', at: 2 })
  })

  it('keeps each channel to itself, and starts over when cleared', () => {
    const frames = new StateFrames()
    const fresh = clock()
    frames.stampFor('program', { n: 1 }, {}, fresh)
    expect(frames.stampFor('timer', { n: 1 }, undefined, fresh)).toEqual({ origin: 'desk', at: 2 })
    expect(frames.stampFor('timer', { n: 1 }, undefined, fresh)).toBeNull()
    frames.clear()
    expect(frames.stampFor('timer', { n: 1 }, undefined, fresh)).toEqual({ origin: 'desk', at: 3 })
  })
})
