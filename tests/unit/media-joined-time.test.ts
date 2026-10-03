/**
 * Where a background video has got to, for a video drawn after it went up.
 *
 * Going from Bible to Presentation drew the operator's previews again, and each
 * started its background from the top while the screens played on. A preview,
 * or a screen turned on mid-song, now joins where the background is.
 */
import { describe, expect, it } from 'vitest'
import { joinedTime } from '../../src/renderer/src/components/slide/MediaFrame'

describe('joinedTime', () => {
  const now = 1_000_000

  it('joins a looping video where it has got to', () => {
    expect(joinedTime(now - 8_000, 60, true, now)).toBeCloseTo(8)
    expect(joinedTime(now - 75_000, 60, true, now)).toBeCloseTo(15)
    // A loop is a loop unless it says otherwise.
    expect(joinedTime(now - 75_000, 60, undefined, now)).toBeCloseTo(15)
  })

  it('holds a video that does not loop on its last frame once it has ended', () => {
    expect(joinedTime(now - 75_000, 60, false, now)).toBeCloseTo(59.95)
    expect(joinedTime(now - 8_000, 60, false, now)).toBeCloseTo(8)
  })

  it('leaves a video that has only just gone up, or has no start or length, where it is', () => {
    expect(joinedTime(now - 100, 60, true, now)).toBeNull()
    expect(joinedTime(undefined, 60, true, now)).toBeNull()
    expect(joinedTime(now - 8_000, Number.NaN, true, now)).toBeNull()
    expect(joinedTime(now - 8_000, Infinity, true, now)).toBeNull()
  })
})
