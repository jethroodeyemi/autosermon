/**
 * The colour text the editors' fields take, and the swatch they show for it.
 */
import { describe, expect, it } from 'vitest'
import { isColorText, swatchHex } from '../../src/renderer/src/lib/color'

describe('isColorText', () => {
  it('takes 3, 4, 6 and 8 digit hex, and nothing half typed', () => {
    for (const t of ['#fff', '#ffff', '#ffffff', '#ffffff80', '#ABC']) expect(isColorText(t)).toBe(true)
    for (const t of ['', '#', '#1', '#12', '#12345', '#1234567', '#ggg', 'fff']) expect(isColorText(t)).toBe(false)
  })

  it('does not take property keywords as a colour', () => {
    for (const t of ['inherit', 'initial', 'unset', 'currentColor']) expect(isColorText(t)).toBe(false)
  })
})

describe('swatchHex', () => {
  it('shows a hex as #rrggbb', () => {
    expect(swatchHex('#FFAA00')).toBe('#ffaa00')
    expect(swatchHex('#fa0')).toBe('#ffaa00')
    expect(swatchHex('#ffaa0080')).toBe('#ffaa00')
    expect(swatchHex('#fa08')).toBe('#ffaa00')
  })

  it('converts rgb() and rgba()', () => {
    expect(swatchHex('rgb(255, 170, 0)')).toBe('#ffaa00')
    expect(swatchHex('rgba(255,255,255,.12)')).toBe('#ffffff')
    expect(swatchHex('rgb(100% 0% 0%)')).toBe('#ff0000')
  })

  it('falls back for anything else', () => {
    expect(swatchHex(null)).toBe('#000000')
    expect(swatchHex('')).toBe('#000000')
    expect(swatchHex('rebeccapurple')).toBe('#000000')
    expect(swatchHex('rebeccapurple', '#123456')).toBe('#123456')
  })
})
