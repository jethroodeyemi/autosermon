/**
 * Box opacity is the text box fill's, not the whole box's: the fill's own alpha
 * is multiplied by it and the words are left alone.
 */
import { describe, expect, it } from 'vitest'
import { boxFill, scaleAlpha } from '../../src/shared/box-fill'

describe('boxFill', () => {
  it('has no fill when the box has no background', () => {
    expect(boxFill({ boxBackground: null, boxOpacity: 50 })).toBeUndefined()
  })

  it('leaves the colour exactly as written at 100%', () => {
    expect(boxFill({ boxBackground: 'rgba(0,0,0,.55)', boxOpacity: 100 })).toBe('rgba(0,0,0,.55)')
    expect(boxFill({ boxBackground: '#112233', boxOpacity: 100 })).toBe('#112233')
  })

  it('multiplies a colour\'s own alpha by the opacity', () => {
    expect(boxFill({ boxBackground: 'rgba(0,0,0,.5)', boxOpacity: 50 })).toBe('rgba(0,0,0,0.25)')
    expect(boxFill({ boxBackground: '#000000', boxOpacity: 72 })).toBe('rgba(0,0,0,0.72)')
  })

  it('takes an opacity outside 0 to 100 as the nearest end', () => {
    expect(boxFill({ boxBackground: '#ffffff', boxOpacity: 250 })).toBe('#ffffff')
    expect(boxFill({ boxBackground: '#ffffff', boxOpacity: -5 })).toBe('rgba(255,255,255,0)')
  })
})

describe('scaleAlpha', () => {
  it('reads 3, 4, 6 and 8 digit hex', () => {
    expect(scaleAlpha('#fff', 0.5)).toBe('rgba(255,255,255,0.5)')
    expect(scaleAlpha('#f008', 0.5)).toBe('rgba(255,0,0,0.267)')
    expect(scaleAlpha('#00ff00', 0.25)).toBe('rgba(0,255,0,0.25)')
    expect(scaleAlpha('#0000ff80', 0.5)).toBe('rgba(0,0,255,0.251)')
  })

  it('reads rgb(), rgba() and the space syntax', () => {
    expect(scaleAlpha('rgb(10, 20, 30)', 0.4)).toBe('rgba(10,20,30,0.4)')
    expect(scaleAlpha('rgba(10,20,30,0.5)', 0.5)).toBe('rgba(10,20,30,0.25)')
    expect(scaleAlpha('rgb(10 20 30 / 50%)', 0.5)).toBe('rgba(10,20,30,0.25)')
  })

  it('reads hsl() and hsla()', () => {
    expect(scaleAlpha('hsl(200, 50%, 40%)', 0.5)).toBe('hsla(200,50%,40%,0.5)')
    expect(scaleAlpha('hsla(200,50%,40%,0.5)', 0.5)).toBe('hsla(200,50%,40%,0.25)')
  })

  it('leaves transparent transparent and lets the browser mix a name', () => {
    expect(scaleAlpha('transparent', 0.5)).toBe('transparent')
    expect(scaleAlpha('rebeccapurple', 0.5)).toBe('color-mix(in srgb, rebeccapurple 50%, transparent)')
  })
})
