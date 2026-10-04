/**
 * A number field's text as it is typed: applied once it is a number the field
 * takes, settled inside the limits when the field is left.
 */
import { describe, expect, it } from 'vitest'
import { draftValue, settledValue, shownValue } from '../../src/renderer/src/overlays/editor/numberDraft'

describe('draftValue', () => {
  it('waits while the text is not a number yet', () => {
    for (const t of ['', ' ', '-', '+', '.', '1e', 'abc', '1,5']) expect(draftValue(t)).toBeNull()
  })

  it('takes decimals and negatives', () => {
    expect(draftValue('0.02')).toBe(0.02)
    expect(draftValue('-0.05')).toBe(-0.05)
    expect(draftValue('.5')).toBe(0.5)
    expect(draftValue('120')).toBe(120)
  })

  it('does not apply a value below the minimum on the way to a larger one', () => {
    expect(draftValue('1', { min: 4 })).toBeNull()
    expect(draftValue('12', { min: 4 })).toBe(12)
    expect(draftValue('120', { min: 4, max: 400 })).toBe(120)
    expect(draftValue('5000', { min: 4, max: 400 })).toBeNull()
  })
})

describe('settledValue', () => {
  it('pulls the typed number inside the limits', () => {
    expect(settledValue('1', { min: 4 })).toBe(4)
    expect(settledValue('900', { max: 400 })).toBe(400)
    expect(settledValue('-3', { min: -1, max: 1 })).toBe(-1)
  })

  it('has nothing to apply for empty or non-numeric text', () => {
    expect(settledValue('')).toBeNull()
    expect(settledValue('-')).toBeNull()
    expect(settledValue('abc')).toBeNull()
  })
})

describe('shownValue', () => {
  it('shows up to the places asked, with no trailing zeros', () => {
    expect(shownValue(0.02, 2)).toBe('0.02')
    expect(shownValue(12.3456, 2)).toBe('12.35')
    expect(shownValue(10, 2)).toBe('10')
    expect(shownValue(-0.001, 2)).toBe('0')
  })
})
