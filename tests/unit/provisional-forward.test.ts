/**
 * Which way an unsettled line may move the screens.
 *
 * The fast path is what puts a slide up about a second after it is sung
 * instead of four; the price was that it moved anywhere in the song, and half
 * of those moves were backwards. Replaying eighteen minutes of a real worship
 * set through the follower's own recorded inputs, moving only to the next
 * slide cut the times it went back to the slide before from 61 to 36 and left
 * the right-line accuracy exactly where it was.
 */
import { describe, expect, it } from 'vitest'
import { PROVISIONAL_STEPS, movesForward } from '../../src/main/services/director/songs'

const at = (slideIndex: number, itemId = 'hymn'): { itemId: string; slideIndex: number } => ({ itemId, slideIndex })

describe('movesForward', () => {
  it('moves to the next slide', () => {
    expect(movesForward(at(3), at(4))).toBe(true)
  })

  it('does not move backwards', () => {
    expect(movesForward(at(4), at(3))).toBe(false)
    expect(movesForward(at(13), at(2))).toBe(false)
  })

  it('does not stay where it is', () => {
    expect(movesForward(at(4), at(4))).toBe(false)
  })

  /*
   * A choir that skips a slide is followed by the settled line behind this
   * one; the fast path does not guess at it.
   */
  it('does not skip ahead', () => {
    expect(movesForward(at(4), at(6))).toBe(false)
    expect(movesForward(at(4), at(6), 2)).toBe(true)
  })

  it('never moves to another song', () => {
    expect(movesForward(at(3), at(4, 'chorus'))).toBe(false)
  })

  it('ships as one slide at a time', () => {
    expect(PROVISIONAL_STEPS).toBe(1)
  })
})
