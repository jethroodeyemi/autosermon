/**
 * The deck's selection under a filter (ServiceScreen, deckSelection.ts): a
 * Shift-click picks only the slides shown, and what the filter hides is never
 * acted on.
 */
import { describe, expect, it } from 'vitest'
import { shiftRange, shownSelection, toggleSlide } from '../../src/renderer/src/screens/service/deckSelection'

// A filter showing slides 3, 9 and 15 of a long deck.
const SHOWN = [3, 9, 15]

describe('shiftRange', () => {
  it('runs over every slide between the two with no filter, either way round', () => {
    expect(shiftRange(null, 2, 5)).toEqual([2, 3, 4, 5])
    expect(shiftRange(null, 5, 2)).toEqual([2, 3, 4, 5])
    expect(shiftRange(null, 4, 4)).toEqual([4])
  })

  it('takes only the slides the filter shows', () => {
    expect(shiftRange(SHOWN, 3, 15)).toEqual([3, 9, 15])
    expect(shiftRange(SHOWN, 15, 9)).toEqual([9, 15])
  })

  it('picks the clicked slide alone when the anchor is hidden', () => {
    expect(shiftRange(SHOWN, 7, 15)).toEqual([15])
  })
})

describe('shownSelection', () => {
  it('is the selection itself with no filter, or when all of it shows', () => {
    const picked = [3, 9]
    expect(shownSelection(picked, null)).toBe(picked)
    expect(shownSelection(picked, SHOWN)).toBe(picked)
  })

  it('leaves out what the filter hides', () => {
    expect(shownSelection([3, 4, 5, 9], SHOWN)).toEqual([3, 9])
    expect(shownSelection([7], SHOWN)).toEqual([])
  })
})

describe('toggleSlide', () => {
  it('adds a slide in deck order, or takes it out', () => {
    expect(toggleSlide([9], null, 3)).toEqual([3, 9])
    expect(toggleSlide([3, 9], null, 9)).toEqual([3])
  })

  it('lets go of a hidden slide rather than keep it out of sight', () => {
    expect(toggleSlide([7], SHOWN, 9)).toEqual([9])
  })
})
