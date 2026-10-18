/**
 * The overlays' previews: Quick import's strip keeps the slides already drawn
 * when a new split differs from them only in ids, and the Media window's
 * library grid puts only the rows near the view into the page, with spacers
 * that stand for the rest exactly.
 */
import { describe, expect, it } from 'vitest'
import type { Slide } from '../../src/shared/types'
import { textSlide } from '../../src/shared/defaults'
import { OVERSCAN_ROWS, WINDOW_STEP, windowRow } from '../../src/renderer/src/lib/mediaBin'
import { keepDrawn } from '../../src/renderer/src/overlays/previewSlides'
import { FIRST_ROWS, GRID_GAP, drawnRows, spacerHeights } from '../../src/renderer/src/overlays/mediaGrid'

const split = (...texts: string[]): Slide[] => texts.map((t) => textSlide(t))

describe('keepDrawn', () => {
  it('hands back the slides drawn when a new split differs only in its ids', () => {
    const drawn = split('line one of song A', 'line two of song A')
    const again = split('line one of song A', 'line two of song A')
    expect(again[0].id).not.toBe(drawn[0].id)
    expect(keepDrawn(drawn, again)).toBe(drawn)
  })

  it('keeps every unchanged slide and takes the changed one', () => {
    const drawn = split('alpha words', 'beta words', 'gamma words')
    const next = split('alpha words', 'beta words changed', 'gamma words')
    const out = keepDrawn(drawn, next)
    expect(out).not.toBe(drawn)
    expect(out[0]).toBe(drawn[0])
    expect(out[1]).toBe(next[1])
    expect(out[2]).toBe(drawn[2])
  })

  it('keeps the slides after one put in above them, wherever they moved', () => {
    const drawn = split('alpha words', 'gamma words')
    const next = split('alpha words', 'beta words', 'gamma words')
    const out = keepDrawn(drawn, next)
    expect(out[0]).toBe(drawn[0])
    expect(out[1]).toBe(next[1])
    expect(out[2]).toBe(drawn[1])
  })

  it('uses each drawn slide once, so a repeated slide never comes out twice', () => {
    const drawn = split('refrain words', 'verse words')
    const next = split('refrain words', 'verse words', 'refrain words')
    const out = keepDrawn(drawn, next)
    expect(out[0]).toBe(drawn[0])
    expect(out[1]).toBe(drawn[1])
    expect(out[2]).toBe(next[2])
    expect(new Set(out.map((sl) => sl.id)).size).toBe(3)
  })

  it('tells slides apart by more than their words', () => {
    const drawn = split('alpha words')
    const next = [textSlide('alpha words', { background: { type: 'solid', value: '#123456' } })]
    expect(keepDrawn(drawn, next)[0]).toBe(next[0])
  })

  it('takes the new split as it is when nothing was drawn', () => {
    const next = split('alpha words')
    expect(keepDrawn([], next)).toBe(next)
  })

  it('gives an empty split back empty', () => {
    expect(keepDrawn(split('alpha words'), [])).toEqual([])
  })
})

describe('the Media window grid', () => {
  it('draws its first rows before it is measured', () => {
    expect(drawnRows(0, 1000, 99, false)).toEqual({ start: 0, end: FIRST_ROWS })
    expect(drawnRows(0, 3, 99, false)).toEqual({ start: 0, end: 3 })
  })

  it('draws the rows on screen with some either side, wherever it is scrolled', () => {
    const rows = 1000
    const showing = 3
    for (const top of [0, 1, 5, 17, 400, 995, 999]) {
      const drawn = drawnRows(windowRow(top), rows, showing, true)
      expect(drawn.start).toBeLessThanOrEqual(top)
      expect(drawn.end).toBeGreaterThanOrEqual(Math.min(rows, top + showing + OVERSCAN_ROWS))
      expect(drawn.end - drawn.start).toBeLessThanOrEqual(WINDOW_STEP + showing + OVERSCAN_ROWS * 2)
    }
  })

  it('moves the rows drawn only when a scroll crosses a step', () => {
    const at = (top: number): { start: number; end: number } => drawnRows(windowRow(top), 1000, 3, true)
    expect(at(10)).toEqual(at(11))
    expect(at(6)).not.toEqual(at(10))
  })

  it('draws the last row of a list cut short under where it was scrolled', () => {
    expect(drawnRows(400, 20, 3, true)).toEqual({ start: 19, end: 20 })
    expect(drawnRows(4, 0, 3, true)).toEqual({ start: 0, end: 0 })
  })

  it('keeps the rows above and below the same height as the rows they stand for', () => {
    const pitch = 101.25
    const rows = 600
    const drawn = drawnRows(windowRow(200), rows, 3, true)
    const { before, after } = spacerHeights(drawn, rows, pitch)
    // Each spacer and the gap beside it span exactly the rows not drawn.
    expect(before + GRID_GAP).toBeCloseTo(drawn.start * pitch)
    expect(after + GRID_GAP).toBeCloseTo((rows - drawn.end) * pitch)
    expect(spacerHeights({ start: 0, end: rows }, rows, pitch)).toEqual({ before: 0, after: 0 })
  })
})
