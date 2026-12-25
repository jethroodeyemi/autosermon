/**
 * Whether a screen's picture is solid from edge to edge.
 *
 * A screen keyed on a switcher shows its background colour wherever nothing
 * is drawn, and the key lets the camera through there. A look with no key
 * colour left anywhere (a verse full screen, a title, the verse beside a
 * camera box) can go to air as the switcher's own input instead, the picture
 * straight rather than through the key (Settings → Live → Switcher).
 *
 * Told from what the screen paints, not from its pixels, so it is known the
 * moment the content changes, before anything has moved: the switcher is
 * back on the key before a look leaving shows any of its colour. The answer
 * is the solid boxes that fill the frame, as a key: a change that keeps
 * every one of them where it was (verse to verse, the words changing in the
 * same panel) keeps the picture solid all the way through.
 */
import type { Background, Layer, Rect, Slide, SlideCanvas } from './types'
import { CANVAS } from './defaults'
import { rectOnScreen, sizeOf } from './sizes'
import { drawnRect } from './slide-box'
import { shownLayers } from './visibility'

/** Something solid on the screen: a box nothing shows through. */
export interface SolidPart {
  /** Unique on the screen, and the same while the same thing stays up. */
  key: string
  rect: Rect
  /** A camera's box: solid, though what the camera sees can be the key colour. */
  camera?: true
}

/** A colour with nothing showing through it. */
export const opaqueColor = (value: string): boolean => {
  const c = value.trim().toLowerCase()
  if (!c || c === 'transparent' || c === 'none' || c.startsWith('var(')) return false
  if (c.startsWith('#')) {
    const hex = c.slice(1)
    if (/^([0-9a-f]{3}|[0-9a-f]{6})$/.test(hex)) return true
    if (/^[0-9a-f]{4}$/.test(hex)) return hex[3] === 'f'
    if (/^[0-9a-f]{8}$/.test(hex)) return hex.slice(6) === 'ff'
    return false
  }
  const fn = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((.*)\)$/.exec(c)
  if (fn) {
    const args = fn[2]
    // A slash, or a fourth comma-separated part, is the alpha.
    const alpha = args.includes('/') ? args.split('/')[1] : args.split(',')[3]
    if (alpha === undefined) return true
    const a = alpha.trim()
    if (a.endsWith('%')) return parseFloat(a) >= 100
    return parseFloat(a) >= 1
  }
  // A named colour.
  return /^[a-z]+$/.test(c)
}

/** A gradient whose every stop is solid. */
export const opaqueGradient = (value: string): boolean => {
  const v = value.trim().toLowerCase()
  if (!/^(repeating-)?(linear|radial|conic)-gradient\(/.test(v)) return false
  if (/\btransparent\b/.test(v)) return false
  const colours = v.match(/#[0-9a-f]{3,8}\b|(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/g) ?? []
  return colours.every(opaqueColor)
}

/** A fill (a colour or a gradient) nothing shows through. */
export const opaqueFill = (value: string): boolean => (/gradient\(/i.test(value) ? opaqueGradient(value) : opaqueColor(value))

/** A background that paints the whole frame: a colour, a gradient, a picture filling it, a video (black past it). */
export const solidBackground = (bg: Background | null | undefined): boolean => {
  if (!bg || bg.type === 'none' || bg.value === 'transparent') return false
  if (bg.type === 'solid') return opaqueColor(bg.value)
  if (bg.type === 'gradient') return opaqueGradient(bg.value)
  // Scale to Fit leaves the frame's edges empty; every other fit fills it, or paints black past it.
  if (bg.type === 'image') return bg.fit !== 'contain'
  return bg.type === 'video'
}

/** All of a page or a screen. */
export const wholeOf = (size: SlideCanvas): Rect => ({ x: 0, y: 0, w: size.width, h: size.height })

/** A background that fills `rect`, as a part. */
export const backgroundPart = (bg: Background, scope: string, rect: Rect = wholeOf(CANVAS)): SolidPart => ({
  key: `${scope}|${bg.type}|${bg.value}|${bg.assetId ?? ''}|${bg.fit ?? ''}`,
  rect
})

/** Straight, opaque, and not cut round by the corners of a slide box it is drawn in. */
const flat = (layer: Layer): boolean =>
  layer.visible !== false &&
  (layer.opacity ?? 1) >= 1 &&
  !(layer.rotation ?? 0) &&
  layer.rect.w > 0 &&
  layer.rect.h > 0 &&
  !((layer.inBox?.radius ?? 0) > 0)

/**
 * Whether a camera's box is solid on this screen: one that is there is
 * black while it opens; one removed from Settings draws nothing, and one
 * drawn as a hole (the switcher's own program) shows the key.
 */
export type CameraSolid = (inputId: string) => boolean

/**
 * The layers of a slide nothing shows through: a rectangle filled solid
 * (not a rounded one, nor a parallelogram, whose corners show past it), a
 * picture filling its box, a camera's box.
 */
export const solidLayers = (slide: Slide, camera: CameraSolid = () => true): Layer[] =>
  shownLayers(slide.layers).filter((layer) => {
    if (!flat(layer)) return false
    if (layer.kind === 'shape') return layer.shape === 'rectangle' && !(layer.radius > 0) && opaqueFill(layer.fill)
    if (layer.kind === 'image' || layer.kind === 'video') return !(layer.radius > 0) && layer.fit !== 'contain' && layer.fit !== 'custom'
    if (layer.kind === 'videoInput') return !(layer.radius > 0) && layer.inputId !== null && camera(layer.inputId)
    return false
  })

const rectKey = (r: Rect): string => `${Math.round(r.x * 10) / 10},${Math.round(r.y * 10) / 10},${Math.round(r.w * 10) / 10},${Math.round(r.h * 10) / 10}`

/** A slide's solid parts on a screen of `screen`'s size, keyed under `scope` (the slide layer, a prop) so two slides' boxes never share a key. */
export const slideParts = (slide: Slide | null, scope: string, camera?: CameraSolid, screen: SlideCanvas = CANVAS): SolidPart[] => {
  if (!slide) return []
  const page = sizeOf(slide)
  const parts: SolidPart[] = []
  if (solidBackground(slide.background)) parts.push(backgroundPart(slide.background, `${scope}|bg`, rectOnScreen(wholeOf(page), page, screen)))
  for (const layer of solidLayers(slide, camera)) {
    const rect = rectOnScreen(drawnRect(layer), page, screen)
    const fill =
      layer.kind === 'shape'
        ? layer.fill
        : layer.kind === 'videoInput'
          ? layer.inputId
          : layer.kind === 'image' || layer.kind === 'video'
            ? (layer.assetId ?? layer.url ?? '')
            : ''
    parts.push({ key: `${scope}|${layer.id}|${layer.kind}|${fill}|${rectKey(rect)}`, rect, ...(layer.kind === 'videoInput' && { camera: true as const }) })
  }
  return parts
}

/** Thinner than a pixel of any screen: two edges that meet, rounded apart. */
const HAIR = 0.05

/**
 * The parts that fill the frame, as one key, or null when the key colour
 * shows somewhere. Exact: the frame is cut along every edge of every part,
 * and each piece must lie in one of them.
 */
export const coverKey = (parts: readonly SolidPart[], canvas: SlideCanvas = CANVAS): string | null => {
  const W = canvas.width
  const H = canvas.height
  const inside = parts.filter((p) => p.rect.x < W && p.rect.y < H && p.rect.x + p.rect.w > 0 && p.rect.y + p.rect.h > 0)
  if (!inside.length) return null
  const cuts = (lo: number, hi: number, edges: number[]): number[] =>
    [...new Set([lo, hi, ...edges.filter((e) => e > lo && e < hi)])].sort((a, b) => a - b)
  const xs = cuts(0, W, inside.flatMap((p) => [p.rect.x, p.rect.x + p.rect.w]))
  const ys = cuts(0, H, inside.flatMap((p) => [p.rect.y, p.rect.y + p.rect.h]))
  for (let i = 0; i + 1 < xs.length; i++) {
    if (xs[i + 1] - xs[i] < HAIR) continue
    const cx = (xs[i] + xs[i + 1]) / 2
    for (let j = 0; j + 1 < ys.length; j++) {
      if (ys[j + 1] - ys[j] < HAIR) continue
      const cy = (ys[j] + ys[j + 1]) / 2
      const covered = inside.some((p) => cx >= p.rect.x && cx <= p.rect.x + p.rect.w && cy >= p.rect.y && cy <= p.rect.y + p.rect.h)
      if (!covered) return null
    }
  }
  return inside
    .map((p) => p.key)
    .sort()
    .join('\n')
}

/** Where the cameras among these parts are, as shares of the screen (0 to 1). */
export const cameraBoxes = (parts: readonly SolidPart[], screen: SlideCanvas = CANVAS): Rect[] =>
  parts
    .filter((p) => p.camera)
    .map(({ rect: r }) => ({ x: r.x / screen.width, y: r.y / screen.height, w: r.w / screen.width, h: r.h / screen.height }))

/** A colour as red, green and blue, from #rgb or #rrggbb; null for anything else. */
export const hexRgb = (hex: string): [number, number, number] | null => {
  const h = hex.trim().toLowerCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(h)
  if (short) return [parseInt(short[1] + short[1], 16), parseInt(short[2] + short[2], 16), parseInt(short[3] + short[3], 16)]
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(h)
  return long ? [parseInt(long[1], 16), parseInt(long[2], 16), parseInt(long[3], 16)] : null
}

/** How far a pixel may be from the key colour (red, green and blue apart, added) and still be let through by a key. */
export const KEY_TOLERANCE = 60
/** The most of a picture that may be the key colour for it to count as solid: stray pixels at an edge, no more. */
export const KEY_SHARE_MAX = 0.001

/**
 * How much of a picture is the key colour, 0 to 1. Raw four-byte pixels,
 * read both ways round (blue first on most systems, red first on some), so
 * a pixel a key would let through is never missed. An unreadable key colour
 * counts every pixel: nothing can be said to hide it.
 *
 * `cameras` are boxes to leave out, as shares of a picture `width` pixels
 * wide. A camera's box is black until its picture comes, so the key colour in
 * one is something the camera sees: a green light on the stage kept a look
 * off air, or took it back.
 */
export const keyShare = (pixels: Uint8Array, key: string, cameras: readonly Rect[] = [], width = 0): number => {
  const rgb = hexRgb(key)
  if (!rgb) return 1
  const [r, g, b] = rgb
  const total = Math.floor(pixels.length / 4)
  const height = width > 0 ? total / width : 0
  // A pixel more all round: one on a box's edge has some of the camera in it.
  const boxes = width > 0 ? cameras.map((c) => ({ x0: c.x * width - 1, y0: c.y * height - 1, x1: (c.x + c.w) * width + 1, y1: (c.y + c.h) * height + 1 })) : []
  let hits = 0
  for (let p = 0; p < total; p++) {
    const i = p * 4
    const a = pixels[i]
    const m = pixels[i + 1]
    const c = pixels[i + 2]
    const redFirst = Math.abs(a - r) + Math.abs(m - g) + Math.abs(c - b)
    const blueFirst = Math.abs(c - r) + Math.abs(m - g) + Math.abs(a - b)
    if (Math.min(redFirst, blueFirst) > KEY_TOLERANCE) continue
    const x = (p % width) + 0.5
    const y = Math.floor(p / width) + 0.5
    if (!boxes.some((c) => x > c.x0 && x < c.x1 && y > c.y0 && y < c.y1)) hits++
  }
  return total ? hits / total : 1
}
