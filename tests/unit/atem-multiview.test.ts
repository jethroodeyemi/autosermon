/**
 * Where an ATEM multiview's windows sit (shared/atem-multiview.ts), so a click
 * on the multiview picks the input under the pointer.
 */
import { describe, expect, it } from 'vitest'
import { multiviewTiles, windowAt } from '../../src/shared/atem-multiview'

const at = (tiles: ReturnType<typeof multiviewTiles>, x: number, y: number): number | null => windowAt(tiles, x, y)

describe('a ten-window multiview', () => {
  it('program and preview on top, eight small windows below in reading order', () => {
    const tiles = multiviewTiles(10, 12)
    expect(tiles).toHaveLength(10)
    expect(at(tiles, 0.1, 0.1)).toBe(0)
    expect(at(tiles, 0.9, 0.1)).toBe(1)
    expect([0.1, 0.3, 0.6, 0.9].map((x) => at(tiles, x, 0.6))).toEqual([2, 3, 4, 5])
    expect([0.1, 0.3, 0.6, 0.9].map((x) => at(tiles, x, 0.9))).toEqual([6, 7, 8, 9])
  })

  it('swapped, preview and program trade places', () => {
    const tiles = multiviewTiles(10, 12, true)
    expect(at(tiles, 0.1, 0.1)).toBe(1)
    expect(at(tiles, 0.9, 0.1)).toBe(0)
  })

  it('big windows on the left: the small ones read across the right half', () => {
    const tiles = multiviewTiles(10, 10)
    expect(at(tiles, 0.2, 0.2)).toBe(0)
    expect(at(tiles, 0.2, 0.8)).toBe(1)
    expect([0.6, 0.9].map((x) => at(tiles, x, 0.1))).toEqual([2, 3])
    expect([0.6, 0.9].map((x) => at(tiles, x, 0.9))).toEqual([8, 9])
  })

  it('a layout a ten-window switcher cannot show reads as program and preview on top', () => {
    expect(multiviewTiles(10, 0)).toEqual(multiviewTiles(10, 12))
  })
})

describe('a sixteen-window multiview', () => {
  it('each quadrant split holds four windows of its own; one not split shows its first', () => {
    // Top right big, the other three split: thirteen windows.
    const tiles = multiviewTiles(16, 1 | 4 | 8)
    expect(tiles).toHaveLength(13)
    expect([0.1, 0.4].map((x) => at(tiles, x, 0.1))).toEqual([0, 1])
    expect([0.1, 0.4].map((x) => at(tiles, x, 0.4))).toEqual([2, 3])
    expect(at(tiles, 0.75, 0.25)).toBe(4)
    expect(at(tiles, 0.1, 0.6)).toBe(8)
    expect(at(tiles, 0.9, 0.9)).toBe(15)
  })

  it('every quadrant split is sixteen windows; none split is four', () => {
    expect(multiviewTiles(16, 15).map((t) => t.window).sort((a, b) => a - b)).toEqual([...Array(16).keys()])
    expect(multiviewTiles(16, 0).map((t) => t.window)).toEqual([0, 4, 8, 12])
  })

  it('nothing is under a point off the picture', () => {
    expect(windowAt(multiviewTiles(16, 15), 1.2, 0.5)).toBeNull()
  })
})
