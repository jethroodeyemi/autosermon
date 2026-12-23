/**
 * The color highlighted words take: the default, and what is read from slides
 * and themes saved while it was another (up to 1.0.15).
 */
import { describe, expect, it } from 'vitest'
import { HIGHLIGHT_COLOR, HIGHLIGHT_COLOR_WAS, defaultTextStyle } from '../../src/shared/defaults'
import { coerceLayer, coerceTextStyle } from '../../src/main/services/formats'
import type { TextLayer } from '../../src/shared/types'

const saved = (highlightColor: string, highlights: string[] = []): TextLayer =>
  coerceLayer({ id: 'l', kind: 'text', name: 'Text', text: 'Grace and peace', style: { ...defaultTextStyle(), highlightColor }, highlights }) as TextLayer

describe('the default highlight color', () => {
  it('is the one a new text box has', () => {
    expect(defaultTextStyle().highlightColor).toBe(HIGHLIGHT_COLOR)
  })

  it('is what a text box saved with the old default is read with', () => {
    expect(saved(HIGHLIGHT_COLOR_WAS).style.highlightColor).toBe(HIGHLIGHT_COLOR)
    expect(coerceTextStyle({ ...defaultTextStyle(), highlightColor: HIGHLIGHT_COLOR_WAS }).highlightColor).toBe(HIGHLIGHT_COLOR)
  })

  it('leaves words already highlighted in the color they are in', () => {
    expect(saved(HIGHLIGHT_COLOR_WAS, ['peace']).style.highlightColor).toBe(HIGHLIGHT_COLOR_WAS)
  })

  it('leaves a color that was chosen', () => {
    expect(saved('#22c55e').style.highlightColor).toBe('#22c55e')
    expect(coerceTextStyle({ highlightColor: '#22c55e' }).highlightColor).toBe('#22c55e')
  })
})
