/**
 * The outlines of the slide shapes that are not a box, for every renderer.
 *
 * A triangle, star or arrow used to be a filled box cut with a CSS clip-path:
 * the cut took any border with it, so the stroke the inspector sets (and the
 * default one a shape is drawn with) never showed, and the PNG export cut the
 * arrow differently from the screen. They are drawn as SVG polygons now, in
 * the layer's own canvas units, by the slide view and the export alike.
 */
import type { ShapeName } from './types'

export type PolygonShape = Extract<ShapeName, 'triangle' | 'star' | 'arrow' | 'parallelogram'>

export const isPolygonShape = (shape: ShapeName): shape is PolygonShape =>
  shape === 'triangle' || shape === 'star' || shape === 'arrow' || shape === 'parallelogram'

/** A fill that is a gradient rather than a colour: an SVG polygon cannot paint one, so it is a clipped box. */
export const isGradientFill = (fill: string | null | undefined): boolean =>
  typeof fill === 'string' && /^\s*(repeating-)?(linear|radial|conic)-gradient\(/i.test(fill)

/** Each outline as percentages of the layer's box. */
const OUTLINES: Record<Exclude<PolygonShape, 'parallelogram'>, ReadonlyArray<readonly [number, number]>> = {
  triangle: [
    [50, 0],
    [100, 100],
    [0, 100]
  ],
  arrow: [
    [0, 30],
    [60, 30],
    [60, 0],
    [100, 50],
    [60, 100],
    [60, 70],
    [0, 70]
  ],
  star: [
    [50, 0],
    [61, 35],
    [98, 35],
    [68, 57],
    [79, 91],
    [50, 70],
    [21, 91],
    [32, 57],
    [2, 35],
    [39, 35]
  ]
}

const round = (n: number): number => Math.round(n * 100) / 100

/**
 * A parallelogram's corners: its slant is a share of its height, so a long
 * bar and a short tag lean at the same angle, as a lower third's do.
 */
const slanted = (w: number, h: number): Array<readonly [number, number]> => {
  const lean = Math.min(h * 0.45, w * 0.3)
  return [
    [lean, 0],
    [w, 0],
    [w - lean, h],
    [0, h]
  ]
}

/** The outline's corners in a `w` x `h` box. */
const corners = (shape: PolygonShape, w: number, h: number): Array<readonly [number, number]> =>
  shape === 'parallelogram' ? slanted(w, h) : OUTLINES[shape].map(([x, y]) => [(x / 100) * w, (y / 100) * h] as const)

/** The outline as a CSS clip-path, for a polygon filled with a gradient. */
export const polygonClip = (shape: PolygonShape, width: number, height: number): string => {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  return `polygon(${corners(shape, w, h)
    .map(([x, y]) => `${round((x / w) * 100)}% ${round((y / h) * 100)}%`)
    .join(', ')})`
}

/**
 * The outline's `points`, in a `width` x `height` box, pulled in by half the
 * stroke's width so the stroke (drawn centred on the outline) stays inside the
 * layer's box, as a rectangle's border does.
 */
export const polygonPoints = (shape: PolygonShape, width: number, height: number, strokeWidth = 0): string => {
  const inset = Math.max(0, strokeWidth) / 2
  const w = Math.max(0, width - 2 * inset)
  const h = Math.max(0, height - 2 * inset)
  return corners(shape, w, h).map(([x, y]) => `${round(inset + x)},${round(inset + y)}`).join(' ')
}
