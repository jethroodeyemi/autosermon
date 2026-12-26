/**
 * How a picture or a video sits in its frame: ProPresenter's five scaling
 * modes, and the arithmetic every surface paints them with.
 *
 * The app's own renderer (slides, the program, the theme editor), the browser
 * display and the slide-image exporter all paint media, and each used to carry
 * its own copy of "contain, cover or fill". This is the one copy: what the
 * modes are called, what a saved value may be, and what each comes to in CSS.
 * The browser display's script cannot import it and keeps a port, pinned to
 * this by the unit tests.
 */
import { tr } from './i18n'
import type { MediaCrop, MediaFit } from './types'

/** Every mode, in the order ProPresenter lists them. */
export const MEDIA_FITS: readonly MediaFit[] = ['contain', 'cover', 'fill', 'blur', 'custom']

/** What each is called on screen: ProPresenter's names, so an operator who knows one knows the other. */
export const MEDIA_FIT_LABELS: Readonly<Record<MediaFit, string>> = {
  get contain() { return tr('Scale to Fit') },
  get cover() { return tr('Scale to Fill') },
  get fill() { return tr('Stretch to Fill') },
  get blur() { return tr('Scale + Blur') },
  get custom() { return tr('Custom Fit') }
}

export const isMediaFit = (value: unknown): value is MediaFit =>
  typeof value === 'string' && (MEDIA_FITS as readonly string[]).includes(value)

/** A saved fit, or `fallback` when it is missing or not one of the five. */
export const coerceFit = (value: unknown, fallback: MediaFit): MediaFit => (isMediaFit(value) ? value : fallback)

/**
 * How far Custom Fit may go. A tenth of the fitted size to ten times it, and
 * the centre anywhere from one edge of the frame to the other: past those the
 * picture is either a speck or entirely off the screen, and a number that far
 * out is a typo or a broken file rather than a choice.
 */
export const CROP_LIMITS = { scaleMin: 0.1, scaleMax: 10, offset: 100 } as const

/** Custom Fit with nothing moved: the Scale to Fit size, centred. */
export const DEFAULT_CROP: Readonly<MediaCrop> = Object.freeze({ scale: 1, x: 0, y: 0 })

const clamp = (n: number, lo: number, hi: number): number => (n < lo ? lo : n > hi ? hi : n)

const finite = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

/**
 * A crop from anywhere one can come from: a saved file, an imported one, the
 * LAN API, a sync peer, the media index. Finite numbers, in range; a field
 * that is missing or not a number takes the default. Undefined when the value
 * is not a crop at all, so a slide without one stays without one.
 */
export const coerceCrop = (value: unknown): MediaCrop | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  return {
    scale: clamp(finite(v.scale, DEFAULT_CROP.scale), CROP_LIMITS.scaleMin, CROP_LIMITS.scaleMax),
    x: clamp(finite(v.x, DEFAULT_CROP.x), -CROP_LIMITS.offset, CROP_LIMITS.offset),
    y: clamp(finite(v.y, DEFAULT_CROP.y), -CROP_LIMITS.offset, CROP_LIMITS.offset)
  }
}

/** The crop Custom Fit paints with: the one given, or the Scale to Fit size and place. */
export const cropOf = (crop: unknown): MediaCrop => coerceCrop(crop) ?? { ...DEFAULT_CROP }

const round = (n: number): number => Math.round(n * 10_000) / 10_000

/**
 * Custom Fit as CSS: a transform for an element the frame's size, its media
 * fitted inside it. Translate percentages are of the element itself, which is
 * the frame, so x and y are what the type says they are without knowing the
 * picture's own size; and the scale is about the centre, so 1 is Scale to Fit.
 */
export const cropTransform = (crop: unknown): string => {
  const c = cropOf(crop)
  return `translate(${round(c.x)}%, ${round(c.y)}%) scale(${round(c.scale)})`
}

/**
 * Whether a mode paints more than one element. Scale + Blur puts a blurred
 * copy behind the picture; Custom Fit moves it with a transform inside a frame
 * that clips it. The other three are one element, or one CSS background.
 */
export const layeredFit = (fit: unknown): fit is 'blur' | 'custom' => fit === 'blur' || fit === 'custom'

/**
 * The object-fit a mode's picture is drawn with. Scale + Blur and Custom Fit
 * draw it fitted, like Scale to Fit; what sets them apart is around it. A
 * missing fit is Scale to Fill, which is what a background has always been.
 */
export const objectFitOf = (fit: unknown): 'contain' | 'cover' | 'fill' =>
  fit === 'contain' || fit === 'blur' || fit === 'custom' ? 'contain' : fit === 'fill' ? 'fill' : 'cover'

/** The same as a CSS background-size: "fill" is not one, and stretched is 100% 100%. */
export const backgroundSizeOf = (fit: unknown): string => {
  const f = objectFitOf(fit)
  return f === 'fill' ? '100% 100%' : f
}

/**
 * How hard Scale + Blur blurs its backdrop, in CSS pixels, for a frame this
 * size. In proportion to the frame, so a 240-pixel thumbnail and a projector
 * look alike: 48 pixels on a 1920 by 1080 screen.
 */
export const BLUR_SHARE = 0.025

export const blurRadius = (width: number, height: number): number => {
  const longest = Math.max(finite(width, 0), finite(height, 0), 0)
  return Math.max(1, Math.round(longest * BLUR_SHARE * 10) / 10)
}

/**
 * How much the blurred backdrop is enlarged. A blur fades to nothing at its
 * own edges, which would ring the frame in black; drawn this much larger, the
 * fade falls outside the frame and is clipped.
 */
export const BLUR_BLEED = 1.12

/**
 * The canvas a video's blurred backdrop is drawn into: 64 pixels wide and the
 * frame's shape. The browser upscales it and a CSS blur smooths it, which is
 * what lets the backdrop come from the one video already playing rather than
 * a second decode of it.
 */
export const BACKDROP_WIDTH = 64

export const backdropSize = (frameWidth: number, frameHeight: number): { width: number; height: number } => {
  const w = finite(frameWidth, 0)
  const h = finite(frameHeight, 0)
  if (w <= 0 || h <= 0) return { width: BACKDROP_WIDTH, height: 36 }
  return { width: BACKDROP_WIDTH, height: clamp(Math.round((BACKDROP_WIDTH * h) / w), 1, 256) }
}

/**
 * The part of a `sourceWidth` x `sourceHeight` picture that fills a
 * `width` x `height` target with nothing stretched: Scale to Fill, as the
 * source rectangle for canvas drawImage. The whole picture when either size
 * is unknown.
 */
export const coverSource = (
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number
): { sx: number; sy: number; sw: number; sh: number } => {
  const vw = finite(sourceWidth, 0)
  const vh = finite(sourceHeight, 0)
  const cw = finite(width, 0)
  const ch = finite(height, 0)
  if (vw <= 0 || vh <= 0 || cw <= 0 || ch <= 0) return { sx: 0, sy: 0, sw: Math.max(0, vw), sh: Math.max(0, vh) }
  const scale = Math.max(cw / vw, ch / vh)
  const sw = Math.min(vw, cw / scale)
  const sh = Math.min(vh, ch / scale)
  return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh }
}

/**
 * The fit a media file was given in the media dock, for whatever is made from
 * it: the media layer, or a slide. `fallback` when it was given none, which
 * is what everything made from media used before there was a choice.
 */
export const assetFit = (
  asset: { fit?: unknown; crop?: unknown },
  fallback: MediaFit
): { fit: MediaFit; crop?: MediaCrop } => {
  const fit = coerceFit(asset.fit, fallback)
  return fit === 'custom' ? { fit, crop: cropOf(asset.crop) } : { fit }
}
