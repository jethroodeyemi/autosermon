/**
 * Smart guides for the editors: where a box being moved or resized snaps, and
 * the lines that show why.
 *
 * Every editor that lays objects on a page (slides, themes, props, message
 * themes, stage layouts) moved them freely: nothing lined a box up with the
 * page's edge or centre, or with the box beside it (user, Nov 2026). This is
 * the same help Keynote, PowerPoint and ProPresenter give: while a box moves,
 * any of its edges or its centre that comes within a few pixels of the page's
 * edges or centre, or of another object's, jumps onto it and a guide is drawn
 * along the line it met.
 *
 * Everything here is in the page's own units (the canvas size, 1920 x 1080 for
 * a slide); the caller converts the screen threshold with the zoom.
 */

export interface SnapBox {
  x: number
  y: number
  w: number
  h: number
}

/** A guide to draw: a vertical line at x (axis 'x') or a horizontal one at y, from `from` to `to`. */
export interface SnapGuide {
  axis: 'x' | 'y'
  at: number
  from: number
  to: number
}

export interface SnapResult {
  /** How far to shift the box, on top of the pointer's move, to land on the lines it met. */
  dx: number
  dy: number
  guides: SnapGuide[]
}

/** Which edges of the box are moving: all of them for a move, the dragged ones for a resize. */
export interface SnapEdges {
  left: boolean
  right: boolean
  top: boolean
  bottom: boolean
  /** The centre lines take part only while the whole box moves. */
  centre: boolean
}

export const MOVE_EDGES: SnapEdges = { left: true, right: true, top: true, bottom: true, centre: true }

interface Line {
  at: number
  /** The span along the other axis of what the line belongs to, for drawing the guide. */
  from: number
  to: number
}

interface Candidate {
  delta: number
  at: number
  from: number
  to: number
}

const linesOf = (b: SnapBox, axis: 'x' | 'y'): Line[] => {
  const [start, size, crossStart, crossSize] = axis === 'x' ? [b.x, b.w, b.y, b.h] : [b.y, b.h, b.x, b.w]
  const span = { from: crossStart, to: crossStart + crossSize }
  return [
    { at: start, ...span },
    { at: start + size / 2, ...span },
    { at: start + size, ...span }
  ]
}

/**
 * The nearest line within `threshold` of any moving edge, on one axis. Ties go
 * to the page, then to the first object, so a box resting on the page's centre
 * and on another box's edge keeps the centre.
 */
const nearest = (
  box: SnapBox,
  axis: 'x' | 'y',
  edges: SnapEdges,
  targets: Line[],
  threshold: number
): Candidate | null => {
  const moving = movingLines(box, axis, edges)
  let best: Candidate | null = null
  for (const line of targets) {
    for (const edge of moving) {
      const delta = line.at - edge
      if (Math.abs(delta) > threshold) continue
      if (!best || Math.abs(delta) < Math.abs(best.delta) - 1e-6) best = { delta, at: line.at, from: line.from, to: line.to }
    }
  }
  return best
}

/** The positions of the moving edges of `b` on one axis. */
const movingLines = (b: SnapBox, axis: 'x' | 'y', edges: SnapEdges): number[] => {
  const [start, size] = axis === 'x' ? [b.x, b.w] : [b.y, b.h]
  const out: number[] = []
  if (axis === 'x' ? edges.left : edges.top) out.push(start)
  if (edges.centre) out.push(start + size / 2)
  if (axis === 'x' ? edges.right : edges.bottom) out.push(start + size)
  return out
}

/**
 * Where `box` snaps among the page and `others`.
 *
 * `box` is where the pointer has put it, before any snapping. A guide is drawn
 * for every line the snapped box then sits on: across the page for the page's
 * own lines, and over both boxes for another object's, so it reads as "these
 * two meet here".
 */
export const snapBox = (
  box: SnapBox,
  page: { w: number; h: number },
  others: readonly SnapBox[],
  threshold: number,
  edges: SnapEdges = MOVE_EDGES
): SnapResult => {
  const x = snapAxis(box, 'x', page, others, threshold, edges)
  const y = snapAxis({ ...box, x: box.x + x.delta }, 'y', page, others, threshold, edges)
  return { dx: x.delta, dy: y.delta, guides: [...x.guides, ...y.guides] }
}

/**
 * One axis of snapBox, for a caller whose units differ across and down (a
 * stage measured in percent of a 16:9 box has a different threshold for each).
 */
export const snapAxis = (
  box: SnapBox,
  axis: 'x' | 'y',
  page: { w: number; h: number },
  others: readonly SnapBox[],
  threshold: number,
  edges: SnapEdges = MOVE_EDGES
): { delta: number; guides: SnapGuide[] } => {
  const pageBox: SnapBox = { x: 0, y: 0, w: page.w, h: page.h }
  const pageLines = linesOf(pageBox, axis).map((l) => ({ ...l, from: 0, to: axis === 'x' ? page.h : page.w }))
  const objectLines = others.flatMap((o) => linesOf(o, axis))
  const hit = nearest(box, axis, edges, [...pageLines, ...objectLines], threshold)
  const delta = hit?.delta ?? 0
  const placed: SnapBox = axis === 'x' ? { ...box, x: box.x + delta } : { ...box, y: box.y + delta }
  const own = movingLines(placed, axis, edges)
  const span = axis === 'x' ? { from: placed.y, to: placed.y + placed.h } : { from: placed.x, to: placed.x + placed.w }
  // On the line, to within a fraction of the pull: whole units for a slide, hundredths of a percent for a stage.
  const eps = Math.min(0.5, threshold / 4)
  const meets = (at: number): boolean => own.some((m) => Math.abs(m - at) < eps)
  const guides: SnapGuide[] = []
  const add = (at: number, from: number, to: number): void => {
    const same = guides.find((g) => Math.abs(g.at - at) < eps)
    if (same) {
      same.from = Math.min(same.from, from)
      same.to = Math.max(same.to, to)
    } else {
      guides.push({ axis, at, from, to })
    }
  }
  for (const line of pageLines) if (meets(line.at)) add(line.at, line.from, line.to)
  for (const line of objectLines) if (meets(line.at)) add(line.at, Math.min(line.from, span.from), Math.max(line.to, span.to))
  return { delta, guides }
}

/** The smallest box around several, for moving a selection as one. */
export const boundsOf = (boxes: readonly SnapBox[]): SnapBox | null => {
  if (boxes.length === 0) return null
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  const r = Math.max(...boxes.map((b) => b.x + b.w))
  const btm = Math.max(...boxes.map((b) => b.y + b.h))
  return { x, y, w: r - x, h: btm - y }
}

/**
 * Keeps part of a box on the page, so a drag can never lose it off the edge.
 * A box may hang over the edge (a picture bleeding off the slide is common);
 * `keep` page units of it stay inside on each axis.
 */
export const keepOnPage = (box: SnapBox, page: { w: number; h: number }, keep: number): { dx: number; dy: number } => {
  const kx = Math.min(keep, box.w)
  const ky = Math.min(keep, box.h)
  let dx = 0
  let dy = 0
  if (box.x + box.w < kx) dx = kx - (box.x + box.w)
  else if (box.x > page.w - kx) dx = page.w - kx - box.x
  if (box.y + box.h < ky) dy = ky - (box.y + box.h)
  else if (box.y > page.h - ky) dy = page.h - ky - box.y
  return { dx, dy }
}

/** Whether two boxes overlap or touch, for picking what a marquee covers. */
export const intersects = (a: SnapBox, b: SnapBox): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h

/** The box between two corners, in either order: a marquee dragged any direction. */
export const boxBetween = (ax: number, ay: number, bx: number, by: number): SnapBox => ({
  x: Math.min(ax, bx),
  y: Math.min(ay, by),
  w: Math.abs(bx - ax),
  h: Math.abs(by - ay)
})
