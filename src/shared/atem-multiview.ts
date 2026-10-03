/**
 * Where each window of an ATEM multiview sits on the picture, so a click on
 * the multiview video can choose the input under the pointer.
 *
 * The multiview is four quadrants. The switcher's layout is a set of flags
 * naming the quadrants split into four small windows (top left 1, top right
 * 2, bottom left 4, bottom right 8); a quadrant not split is one big window.
 *
 * Switchers with ten windows (the Mini Pro, the Television Studio, the 1 and
 * 2 M/E) always split two quadrants: windows 0 and 1 are the two big ones,
 * in reading order, and 2 to 9 the small ones, in reading order across the
 * half they fill. Swapping program and preview swaps windows 0 and 1.
 *
 * Switchers with sixteen (the Mini Extreme, the Constellation) give each
 * quadrant four windows of its own: quadrant q (top left 0, top right 1,
 * bottom left 2, bottom right 3) holds windows 4q to 4q+3 in reading order,
 * and a quadrant not split shows its first, 4q, across the whole quadrant.
 *
 * Pure: the Stream page draws the tiles from it, and the tests read it here.
 */

/** A window's place on the multiview, as fractions of its width and height. */
export interface MultiviewTile {
  window: number
  x: number
  y: number
  w: number
  h: number
}

const QUADRANTS: Array<{ x: number; y: number }> = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0 },
  { x: 0, y: 0.5 },
  { x: 0.5, y: 0.5 }
]

const isSplit = (layout: number, q: number): boolean => (layout & (1 << q)) !== 0

/** The four small windows of a quadrant, in reading order. */
const smallIn = (q: number): Array<{ x: number; y: number; w: number; h: number }> =>
  [0, 1, 2, 3].map((i) => ({ x: QUADRANTS[q].x + (i % 2) * 0.25, y: QUADRANTS[q].y + Math.floor(i / 2) * 0.25, w: 0.25, h: 0.25 }))

/** The layout a ten-window switcher can show: two quadrants split, and only side by side, never across. */
const TEN_WINDOW_LAYOUTS = new Set([3, 5, 10, 12])

/**
 * The tiles of a multiview with this many windows, this layout and swap.
 * Unknown layouts fall back to program and preview on top, as every
 * switcher ships.
 */
export const multiviewTiles = (windowCount: number, layout: number, swapped = false): MultiviewTile[] => {
  if (windowCount >= 16) {
    const tiles: MultiviewTile[] = []
    for (let q = 0; q < 4; q++) {
      if (isSplit(layout, q)) smallIn(q).forEach((r, i) => tiles.push({ window: q * 4 + i, ...r }))
      else tiles.push({ window: q * 4, ...QUADRANTS[q], w: 0.5, h: 0.5 })
    }
    return tiles
  }
  const split = TEN_WINDOW_LAYOUTS.has(layout) ? layout : 12
  const big = [0, 1, 2, 3].filter((q) => !isSplit(split, q))
  const tiles: MultiviewTile[] = big.map((q, i) => ({ window: i, ...QUADRANTS[q], w: 0.5, h: 0.5 }))
  if (swapped && tiles.length === 2) [tiles[0].window, tiles[1].window] = [tiles[1].window, tiles[0].window]
  // The small windows in reading order across the half they fill.
  const small = [0, 1, 2, 3]
    .filter((q) => isSplit(split, q))
    .flatMap((q) => smallIn(q))
    .sort((a, b) => a.y - b.y || a.x - b.x)
  small.slice(0, Math.max(0, windowCount - 2)).forEach((r, i) => tiles.push({ window: i + 2, ...r }))
  return tiles
}

/** The window under a point on the multiview (fractions), or null. */
export const windowAt = (tiles: readonly MultiviewTile[], x: number, y: number): number | null =>
  tiles.find((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h)?.window ?? null
