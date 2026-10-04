/**
 * Rotation on the editor canvas.
 *
 * A layer keeps its rect unrotated and turns about the rect's centre by
 * `rotation` degrees, clockwise, as SlideView draws it (CSS rotate). These
 * helpers move between that and the slide: a point into the layer's own frame
 * and back, the box a turned layer covers, and a resize that keeps the corner
 * opposite the handle where it was on the slide.
 *
 * Pure, so the rules are tested without React (tests/unit/editor-rotate.test.ts).
 */
import type { Rect } from '@shared/types'

export interface Point {
  x: number
  y: number
}

/** Degrees in (-180, 180]: 270 is -90, -180 is 180. */
export const normaliseAngle = (deg: number): number => {
  if (!Number.isFinite(deg)) return 0
  let a = deg % 360
  if (a > 180) a -= 360
  if (a <= -180) a += 360
  return Math.round(a * 10) / 10 || 0
}

export const centreOf = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })

/** `p` turned by `deg` degrees clockwise about `c`. */
export const rotatePoint = (p: Point, c: Point, deg: number): Point => {
  if (!deg) return { ...p }
  const t = (deg * Math.PI) / 180
  const cos = Math.cos(t)
  const sin = Math.sin(t)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos }
}

/** The upright box a rect covers once turned: what a marquee and the group outline measure. */
export const turnedBounds = (r: Rect, deg: number): Rect => {
  if (!deg) return { ...r }
  const c = centreOf(r)
  const corners = [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h }
  ].map((p) => rotatePoint(p, c, deg))
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/** Whether a point on the slide is on a turned rect. */
export const hitsTurned = (p: Point, r: Rect, deg: number): boolean => {
  const q = rotatePoint(p, centreOf(r), -deg)
  return q.x >= r.x && q.x <= r.x + r.w && q.y >= r.y && q.y <= r.y + r.h
}

/** The angle, in degrees clockwise from straight up, of `p` about `c`: what a rotate handle above the box reads. */
export const angleAbout = (p: Point, c: Point): number => normaliseAngle((Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90)

/** To the nearest `step` degrees (Shift on the rotate handle). */
export const snapAngle = (deg: number, step = 15): number => normaliseAngle(Math.round(deg / step) * step)

/**
 * A rect resized by one of its handles while it is turned.
 *
 * `resizeUpright` is the editor's own upright resize, given the pointer in the
 * layer's frame; this turns the pointer into that frame, lets it work, and
 * then slides the result so the point opposite the handle (`fx`, `fy` as
 * fractions of the box: the corner or edge the handle pulls away from) stays
 * where it was on the slide.
 */
export const resizeTurned = (
  r: Rect,
  deg: number,
  pointer: Point,
  opposite: { fx: number; fy: number },
  resizeUpright: (local: Point) => Rect
): Rect => {
  const c0 = centreOf(r)
  const local = rotatePoint(pointer, c0, -deg)
  const next = resizeUpright(local)
  if (!deg) return next
  const anchor0 = rotatePoint({ x: r.x + r.w * opposite.fx, y: r.y + r.h * opposite.fy }, c0, deg)
  const anchor1 = rotatePoint({ x: next.x + next.w * opposite.fx, y: next.y + next.h * opposite.fy }, centreOf(next), deg)
  return { ...next, x: next.x + anchor0.x - anchor1.x, y: next.y + anchor0.y - anchor1.y }
}
