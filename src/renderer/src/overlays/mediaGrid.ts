/**
 * Which rows of the Media window's library grid are in the page.
 *
 * The rules are the media dock's (lib/mediaBin.ts), for a grid of a fixed
 * three columns whose row height is measured rather than set: above
 * WINDOW_FROM files only the rows near the view are drawn, and a spacer above
 * and below stands in for the rest, so the scroll bar is as it was.
 */
import { OVERSCAN_ROWS, WINDOW_STEP } from '@/lib/mediaBin'

/** The grid's columns and the space between tiles (overlays.module.css .mediaGrid). */
export const GRID_COLS = 3
export const GRID_GAP = 8
/** Rows drawn before the grid has been measured: more than its 300 px shows. */
export const FIRST_ROWS = 8

/**
 * The rows a long grid puts in the page, [start, end), from `first` (a
 * windowRow) with `rowsOnScreen` showing: the step's rows on screen and some
 * either side. Before the grid is measured, its first few rows from `first`.
 */
export const drawnRows = (
  first: number,
  rows: number,
  rowsOnScreen: number,
  measured: boolean
): { start: number; end: number } => {
  const start = Math.max(0, Math.min(first, rows - 1))
  return { start, end: Math.min(rows, start + (measured ? WINDOW_STEP + rowsOnScreen + OVERSCAN_ROWS * 2 : FIRST_ROWS)) }
}

/**
 * The heights of the spacers above and below the rows drawn, with `pitch`
 * from one row's top to the next. The grid's gap follows the one above and
 * comes before the one below, so each is a gap short of the rows it stands for.
 */
export const spacerHeights = (
  drawn: { start: number; end: number },
  rows: number,
  pitch: number
): { before: number; after: number } => ({
  before: drawn.start > 0 ? drawn.start * pitch - GRID_GAP : 0,
  after: drawn.end < rows ? (rows - drawn.end) * pitch - GRID_GAP : 0
})
