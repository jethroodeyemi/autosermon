/**
 * The Library tab's long lists draw only the rows on screen.
 *
 * A Songs folder of three thousand songs used to be three thousand buttons,
 * built on opening it and gone over on every click. These pin the rules that
 * place the rows that are drawn: where each row starts, which rows a scroll
 * needs, that the rows that must stay (focus, drag) stay without upsetting the
 * spacers, and that revealing a row scrolls as little as the browser would.
 */
import { describe, expect, it } from 'vitest'
import {
  FIRST_ROWS,
  LIST_GAP,
  OVERSCAN,
  ROW_PITCH,
  drawnRuns,
  revealTop,
  rowAt,
  rowOffsets,
  rowsToDraw,
  spacerHeight
} from '../../src/renderer/src/screens/service/listWindow'

const songs = rowOffsets(3000)

describe('where rows start', () => {
  it('puts a folder of songs a row pitch apart, with one more entry for the end', () => {
    expect(songs).toHaveLength(3001)
    expect(songs[1]).toBe(ROW_PITCH)
    expect(songs[3000]).toBe(3000 * ROW_PITCH)
  })

  it('takes each row its own pitch, as a running order with headings needs', () => {
    expect(rowOffsets(3, (i) => (i === 1 ? 57 : 30))).toEqual([0, 30, 87, 117])
  })

  it('finds the row a point falls in, clamped to the list', () => {
    expect(rowAt(songs, 0)).toBe(0)
    expect(rowAt(songs, 29)).toBe(0)
    expect(rowAt(songs, 30)).toBe(1)
    expect(rowAt(songs, 1e9)).toBe(2999)
    expect(rowAt(songs, -5)).toBe(0)
    expect(rowAt(rowOffsets(0), 100)).toBe(0)
  })
})

describe('which rows a scroll draws', () => {
  it('draws the rows on screen and some either side', () => {
    const range = rowsToDraw({ start: 0, end: 0 }, songs, 30 * 1000, 300)
    expect(range.start).toBe(1000 - OVERSCAN)
    expect(range.end).toBe(1000 + 11 + OVERSCAN)
  })

  it('keeps what is drawn while it still covers the screen, so a small scroll draws nothing new', () => {
    const range = rowsToDraw({ start: 0, end: 0 }, songs, 30 * 1000, 300)
    expect(rowsToDraw(range, songs, 30 * 1000 + 45, 300)).toBe(range)
    expect(rowsToDraw(range, songs, 30 * 1000 - 60, 300)).toBe(range)
  })

  it('draws again once the screen nears the edge of what is drawn', () => {
    const range = rowsToDraw({ start: 0, end: 0 }, songs, 30 * 1000, 300)
    const further = rowsToDraw(range, songs, 30 * 1010, 300)
    expect(further).not.toBe(range)
    expect(further.start).toBe(1010 - OVERSCAN)
  })

  it('keeps the first draw at the top, and fits a range left too wide or past the end', () => {
    expect(rowsToDraw(FIRST_ROWS, songs, 0, 450)).toBe(FIRST_ROWS)
    const cut = rowOffsets(200)
    const range = rowsToDraw({ start: 2900, end: 2950 }, cut, 30 * 180, 300)
    expect(range.end).toBeLessThanOrEqual(200)
    expect(range.start).toBe(180 - OVERSCAN)
    expect(rowsToDraw({ start: 0, end: 3000 }, songs, 0, 300).end).toBe(11 + OVERSCAN)
  })

  it('draws nothing for an empty list', () => {
    expect(rowsToDraw({ start: 0, end: 60 }, rowOffsets(0), 0, 300)).toEqual({ start: 0, end: 0 })
  })
})

describe('the rows that stay', () => {
  it('draws the range alone when nothing is pinned or the pins are inside it', () => {
    expect(drawnRuns(3000, { start: 100, end: 140 })).toEqual([[100, 140]])
    expect(drawnRuns(3000, { start: 100, end: 140 }, [120, 100])).toEqual([[100, 140]])
  })

  it('keeps a focused or dragged row far away as a run of its own, in order', () => {
    expect(drawnRuns(3000, { start: 100, end: 140 }, [2500, 5])).toEqual([
      [5, 6],
      [100, 140],
      [2500, 2501]
    ])
  })

  it('joins a pin that touches the range, and ignores pins outside the list', () => {
    expect(drawnRuns(3000, { start: 100, end: 140 }, [140, 99])).toEqual([[99, 141]])
    expect(drawnRuns(50, { start: 0, end: 60 }, [-1, 75, 1.5])).toEqual([[0, 50]])
  })

  it('sizes the spacers so every drawn row lands where it would in the whole list', () => {
    // Rows 0-99 stand in a spacer; with the list's gap after it, row 100 starts at its own offset.
    expect(spacerHeight(songs, 0, 100) + LIST_GAP).toBe(songs[100])
    // Between two runs: row 5 drawn, then its gap, the spacer from where row 6 would start, its gap, row 100.
    expect(5 * ROW_PITCH + 28 + LIST_GAP + spacerHeight(songs, 6, 100) + LIST_GAP).toBe(songs[100])
    // After the last run, to the list's end: its whole height is as before, one gap short of the last offset.
    expect(songs[2501]! + spacerHeight(songs, 2501, 3000)).toBe(songs[3000]! - LIST_GAP)
  })
})

describe('bringing a row into view', () => {
  it('leaves a row that already shows where it is', () => {
    expect(revealTop(songs, 10, 0, 600)).toBeNull()
  })

  it('scrolls up to a row above the screen, to its top', () => {
    expect(revealTop(songs, 10, 30 * 50, 600)).toBe(300)
  })

  it('scrolls down to a row below the screen just far enough to show it whole', () => {
    expect(revealTop(songs, 2999, 0, 600)).toBe(3000 * ROW_PITCH - LIST_GAP - 600)
  })

  it('shows the top of a row taller than the screen, and ignores rows not in the list', () => {
    const tall = rowOffsets(3, (i) => (i === 1 ? 900 : 30))
    expect(revealTop(tall, 1, 0, 600)).toBe(30)
    expect(revealTop(songs, -1, 0, 600)).toBeNull()
    expect(revealTop(songs, 3000, 0, 600)).toBeNull()
  })
})
