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

export type PolygonShape = Extract<ShapeName, 'triangle' | 'star' | 'arrow'>

export const isPolygonShape = (shape: ShapeName): shape is PolygonShape =>
  shape === 'triangle' || shape === 'star' || shape === 'arrow'

/** Each outline as percentages of the layer's box. */
const OUTLINES: Record<PolygonShape, ReadonlyArray<readonly [number, number]>> = {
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
 * The outline's `points`, in a `width` x `height` box, pulled in by half the
 * stroke's width so the stroke (drawn centred on the outline) stays inside the
 * layer's box, as a rectangle's border does.
 */
export const polygonPoints = (shape: PolygonShape, width: number, height: number, strokeWidth = 0): string => {
  const inset = Math.max(0, strokeWidth) / 2
  const w = Math.max(0, width - 2 * inset)
  const h = Math.max(0, height - 2 * inset)
  return OUTLINES[shape].map(([x, y]) => `${round(inset + (x / 100) * w)},${round(inset + (y / 100) * h)}`).join(' ')
}
