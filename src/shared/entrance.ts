/**
 * A layer's entrance: how it comes onto the screens as its slide appears.
 *
 * One set of numbers for the editor's preview, the screens (SlideView) and the
 * browser display, so what the preview shows is what the room sees. Layers
 * come in one after another in their stacking order, back first.
 */
export type LayerEntrance = 'fade' | 'rise' | 'zoom'

export const LAYER_ENTRANCES: readonly LayerEntrance[] = ['fade', 'rise', 'zoom']

export const isLayerEntrance = (v: unknown): v is LayerEntrance =>
  typeof v === 'string' && (LAYER_ENTRANCES as readonly string[]).includes(v)

/** How long one layer takes to come in. */
export const ENTRANCE_MS = 520
/** The wait between one layer's start and the next's, by stacking order. */
export const ENTRANCE_STAGGER_MS = 120
/** How far below its place a Rise starts, in slide units (the slide is 1920 wide). */
export const ENTRANCE_RISE = 80
/** The size a Zoom starts at. */
export const ENTRANCE_ZOOM_FROM = 0.85
/** The ease out the preview computes and the screens' CSS draws: cubic, fast then settling. */
export const ENTRANCE_EASING = 'cubic-bezier(0.33, 1, 0.68, 1)'
