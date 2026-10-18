/**
 * Which rows of a long library list are in the page.
 *
 * A church's Songs folder holds three thousand songs, and a button for each
 * was three thousand to build when the folder opened and to go over again on
 * every click, song change and drag. A list that long now holds only the rows
 * on screen, some either side, and the rows that must stay wherever it is
 * scrolled: the one with the keyboard focus and the one being dragged. Spacers
 * stand in for the rest, so the scroll bar and every row's place are as they
 * were. A short list, a Sunday's running order, is all in the page as before.
 *
 * The rules are here, apart from the screen, so they can be tested.
 */

/** A row: 28 px tall (.libRow) and the list's gap after it. */
export const ROW_PITCH = 30
/** The gap between rows (.rowList). */
export const LIST_GAP = 2
/** Up to this many rows a list is all in the page: a find, the keyboard and the tests see every row. */
export const WINDOW_FROM = 150
/** Rows drawn beyond those on screen, each side, so a quick scroll shows no blanks. */
export const OVERSCAN = 12

/** The rows drawn, from `start` up to but not including `end`. */
export interface RowRange {
  start: number
  end: number
}

/** Before the list has been measured: enough rows for a tall window. */
export const FIRST_ROWS: RowRange = { start: 0, end: 60 }

/**
 * Where each row starts from the top of the list, given each row's pitch (its
 * height and what follows it before the next row). One more entry than there
 * are rows: the last is where a row after the end would start.
 */
export const rowOffsets = (count: number, pitch: (index: number) => number = () => ROW_PITCH): number[] => {
  const out = new Array<number>(count + 1)
  out[0] = 0
  for (let i = 0; i < count; i++) out[i + 1] = out[i]! + pitch(i)
  return out
}

/** The row that `y` pixels down the list falls in: the first or last one when `y` is beyond the list. */
export const rowAt = (offsets: readonly number[], y: number): number => {
  const count = offsets.length - 1
  if (count <= 0) return 0
  let lo = 0
  let hi = count - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (offsets[mid]! <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * The rows to draw for a list scrolled `top` pixels and `height` tall.
 *
 * The rows already drawn are kept while they still cover the screen with a few
 * to spare, so a scroll draws again every ten rows or so rather than on every
 * one. `current` itself comes back when nothing needs to change.
 */
export const rowsToDraw = (
  current: RowRange,
  offsets: readonly number[],
  top: number,
  height: number,
  overscan = OVERSCAN
): RowRange => {
  const count = offsets.length - 1
  if (count <= 0) return current.start === 0 && current.end === 0 ? current : { start: 0, end: 0 }
  const first = rowAt(offsets, Math.max(0, top))
  const last = rowAt(offsets, Math.max(0, top + height))
  const spare = Math.max(1, Math.floor(overscan / 4))
  const covered = current.start <= Math.max(0, first - spare) && current.end >= Math.min(count, last + 1 + spare)
  // A range left far too wide (the list was cut down, or first drawn unmeasured) is drawn again to fit.
  const fits = current.end <= count && current.end - current.start <= last - first + 1 + 4 * overscan
  if (covered && fits) return current
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + 1 + overscan) }
}

/**
 * The runs of rows to put in the page: the range, and each pinned row outside
 * it, in order, with runs that touch made one. Pins out of the list are ignored.
 */
export const drawnRuns = (count: number, range: RowRange, pinned: readonly number[] = []): Array<[number, number]> => {
  const start = Math.max(0, Math.min(range.start, count))
  const end = Math.max(start, Math.min(range.end, count))
  const extra = [...new Set(pinned)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < count && (i < start || i >= end))
    .sort((a, b) => a - b)
  const spans: Array<[number, number]> = [
    ...extra.filter((i) => i < start).map((i): [number, number] => [i, i + 1]),
    ...(end > start ? [[start, end] as [number, number]] : []),
    ...extra.filter((i) => i >= end).map((i): [number, number] => [i, i + 1])
  ]
  const runs: Array<[number, number]> = []
  for (const span of spans) {
    const prev = runs[runs.length - 1]
    if (prev && prev[1] >= span[0]) prev[1] = Math.max(prev[1], span[1])
    else runs.push([span[0], span[1]])
  }
  return runs
}

/** The height of the spacer that stands in for rows `from` up to `to`: the gap after it is the list's own. */
export const spacerHeight = (offsets: readonly number[], from: number, to: number): number =>
  Math.max(0, offsets[to]! - offsets[from]! - LIST_GAP)

/**
 * How far down to scroll so row `index` is in full view, moving as little as
 * possible, as scrollIntoView({ block: 'nearest' }) does; null when it already is.
 */
export const revealTop = (offsets: readonly number[], index: number, top: number, height: number): number | null => {
  if (index < 0 || index >= offsets.length - 1) return null
  const rowTop = offsets[index]!
  const rowBottom = offsets[index + 1]! - LIST_GAP
  if (rowTop < top) return rowTop
  if (rowBottom > top + height) return rowBottom - rowTop > height ? rowTop : rowBottom - height
  return null
}
