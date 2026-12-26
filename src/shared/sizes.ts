/**
 * Sizes, in pixels: a presentation's slides, a theme, a prop, a stage layout,
 * and a screen.
 *
 * Everything is laid out on a page of its own size, 1920 × 1080 unless it says
 * otherwise, and a screen has a size too: its monitor's, the part of a monitor
 * it uses, or the one a placeholder was given. A page shows whole on a screen
 * of another shape, centred, as ProPresenter shows it; one made for a wide LED
 * wall or a tall lobby screen fills that screen edge to edge.
 *
 * A page given another size keeps its design: words and panels hold their
 * places and take up the new width and height, and whatever has a shape of its
 * own (a picture, a circle, a QR code) grows or shrinks without being
 * stretched. How much larger the words are drawn goes by the two pages alone,
 * so a size tried and changed back leaves the slide as it was.
 *
 * Pure: both processes and the tests read it here.
 */
import { tr } from './i18n'
import { CANVAS } from './defaults'
import type {
  Layer,
  LayerMotion,
  MotionStep,
  Rect,
  ScreenSplit,
  ScreenTarget,
  ServiceItem,
  Slide,
  SlideBoxFit,
  SlideCanvas,
  StageLayout,
  StageObject,
  TextStyle,
  Theme
} from './types'

/** The sizes offered by name, as ProPresenter's Common Sizes, and an upright screen. */
export const COMMON_SIZES: readonly SlideCanvas[] = [
  { width: 3840, height: 2160 },
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 800, height: 600 },
  { width: 1080, height: 1920 }
]

/** The least and most a side may be. */
export const SIDE_MIN = 16
export const SIDE_MAX = 16384

const side = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && Math.round(v) >= SIDE_MIN && Math.round(v) <= SIDE_MAX ? Math.round(v) : null

/** A size as stored or typed, or null when it is none. */
export const readSize = (v: unknown): SlideCanvas | null => {
  const raw = v as { width?: unknown; height?: unknown } | null | undefined
  const width = side(raw?.width)
  const height = side(raw?.height)
  return width !== null && height !== null ? { width, height } : null
}

/** What a page or a screen measures: its own size, or the usual one. */
export const sizeOf = (page: { size?: SlideCanvas | null } | null | undefined): SlideCanvas => page?.size ?? CANVAS

export const sameSize = (a: SlideCanvas, b: SlideCanvas): boolean => a.width === b.width && a.height === b.height

/** A size as it is kept: nothing for the usual one, so a page without a size reads as it always did. */
export const keptSize = (size: SlideCanvas | null | undefined): SlideCanvas | undefined =>
  !size || sameSize(size, CANVAS) ? undefined : { width: size.width, height: size.height }

/** `value` with its size set, or without one when it is the usual. */
export const withSize = <T extends { size?: SlideCanvas | null }>(value: T, size: SlideCanvas | null | undefined): T => {
  const kept = keptSize(size)
  if (!kept && !('size' in value)) return value
  const { size: _was, ...rest } = value
  return (kept ? { ...rest, size: kept } : rest) as T
}

/** "1920 × 1080". */
export const sizeText = (size: SlideCanvas): string => `${size.width} × ${size.height}`

/* ------------------------------------------------- a page on a screen */

/** Where a page is drawn in a frame: its scale, its top-left corner and what it measures there. */
export interface PagePlace {
  scale: number
  x: number
  y: number
  w: number
  h: number
}

/** Shapes this close are the same: 1366 × 768 is sold as 16:9, and a scaled monitor's size is rounded. */
const NEAR = 0.01
/** Closer than rounding in arithmetic: exactly the same shape. */
const EXACT = 1e-6

/** Whether two sizes are the same shape, so one fills the other. */
export const sameShape = (a: SlideCanvas, b: SlideCanvas): boolean => Math.abs((a.width * b.height) / (a.height * b.width) - 1) <= NEAR

/** A page whole in a frame, centred; one the frame's own shape fills it, a hair cut off rather than a line of black left. */
export const placePage = (page: SlideCanvas, frame: SlideCanvas): PagePlace => {
  const across = frame.width / page.width
  const down = frame.height / page.height
  const off = Math.abs(across / down - 1)
  if (!(off > EXACT)) return { scale: across, x: 0, y: 0, w: frame.width, h: frame.height }
  const scale = off <= NEAR ? Math.max(across, down) : Math.min(across, down)
  const w = page.width * scale
  const h = page.height * scale
  return { scale, x: (frame.width - w) / 2, y: (frame.height - h) / 2, w, h }
}

/** The same as a slide drawn in a box (shared/slide-box.ts): a slide of one size in a theme of another. */
export const pageFit = (page: SlideCanvas, frame: SlideCanvas): SlideBoxFit => {
  const at = placePage(page, frame)
  const x = Math.max(0, at.x)
  const y = Math.max(0, at.y)
  const rect = { x, y, w: Math.min(frame.width, at.x + at.w) - x, h: Math.min(frame.height, at.y + at.h) - y }
  const own = keptSize(page)
  return { rect, radius: 0, scale: at.scale, x: at.x, y: at.y, ...(own ? { page: own } : {}) }
}

/** A rectangle on a page, in the units of the screen the page is placed on, cut to the page. */
export const rectOnScreen = (rect: Rect, page: SlideCanvas, screen: SlideCanvas): Rect => {
  if (sameSize(page, screen)) return rect
  const at = placePage(page, screen)
  const left = Math.max(at.x, at.x + rect.x * at.scale)
  const top = Math.max(at.y, at.y + rect.y * at.scale)
  const right = Math.min(at.x + at.w, at.x + (rect.x + rect.w) * at.scale)
  const bottom = Math.min(at.y + at.h, at.y + (rect.y + rect.h) * at.scale)
  return { x: cents(left), y: cents(top), w: cents(Math.max(0, right - left)), h: cents(Math.max(0, bottom - top)) }
}

/* ----------------------------------------------------- another size */

/** Hundredths of a pixel, and a whole number when it is that near one: a size tried and changed back leaves 4, not 4.01. */
const cents = (n: number): number => {
  const whole = Math.round(n)
  return Math.abs(n - whole) < 0.02 ? whole || 0 : Math.round(n * 100) / 100
}

/** How large things are drawn on a page, against 1920 × 1080: as much as fits both ways. */
const unit = (page: SlideCanvas): number => Math.min(page.width / CANVAS.width, page.height / CANVAS.height)

/** How much larger words made for one page are on another. */
export const sizeFactor = (from: SlideCanvas, to: SlideCanvas): number => (sameSize(from, to) ? 1 : unit(to) / unit(from))

/** The size words with none of their own start at, before they are fitted. */
export const autoFontSize = (page: SlideCanvas): number => Math.max(1, Math.round(CANVAS.height * 0.075 * unit(page)))

/** Words drawn `k` times their size. */
export const scaleStyle = (style: TextStyle, k: number): TextStyle =>
  k === 1
    ? style
    : {
        ...style,
        fontSize: style.fontSize === null ? null : cents(style.fontSize * k),
        padding: cents(style.padding * k),
        ...(style.boxRadius ? { boxRadius: cents(style.boxRadius * k) } : {}),
        stroke: style.stroke ? { ...style.stroke, width: cents(style.stroke.width * k) } : style.stroke,
        shadow: style.shadow
          ? { ...style.shadow, x: cents(style.shadow.x * k), y: cents(style.shadow.y * k), blur: cents(style.shadow.blur * k) }
          : style.shadow
      }

const stepAt = (step: MotionStep, k: number): MotionStep =>
  typeof step.distance === 'number' ? { ...step, distance: cents(step.distance * k) } : step

const motionAt = (motion: LayerMotion, k: number): LayerMotion => ({
  ...motion,
  ...(motion.in ? { in: motion.in.map((s) => stepAt(s, k)) } : {}),
  ...(motion.out ? { out: motion.out.map((s) => stepAt(s, k)) } : {})
})

type Stroke = { width: number; color: string } | null | undefined
const strokeAt = <T extends Stroke>(stroke: T, k: number): T => (stroke ? { ...stroke, width: cents(stroke.width * k) } : stroke)

type Cast = { x: number; y: number; blur: number; color: string }
const castAt = <T extends Cast>(shadow: T, k: number): T => ({ ...shadow, x: cents(shadow.x * k), y: cents(shadow.y * k), blur: cents(shadow.blur * k) })

/** A layer drawn `k` times its size in `rect`: its words, borders, corners and shadow with it. */
const layerAt = (layer: Layer, k: number, rect: Rect): Layer => {
  const base = {
    rect,
    ...(layer.shadow ? { shadow: castAt(layer.shadow, k) } : {}),
    ...(layer.motion ? { motion: motionAt(layer.motion, k) } : {})
  }
  switch (layer.kind) {
    case 'text':
      return {
        ...layer,
        ...base,
        style: scaleStyle(layer.style, k),
        ...(layer.scroll ? { scroll: { ...layer.scroll, speed: cents(layer.scroll.speed * k), gap: cents(layer.scroll.gap * k) } } : {})
      }
    case 'timer':
      return { ...layer, ...base, style: scaleStyle(layer.style, k) }
    case 'html': {
      const exact = (layer.zoom ?? 1) * k
      const zoom = Math.abs(exact - 1) < 0.001 ? 1 : Math.round(exact * 10000) / 10000
      const { zoom: _was, ...rest } = layer
      return zoom === 1 ? { ...rest, ...base } : { ...rest, ...base, zoom }
    }
    case 'shape':
      return { ...layer, ...base, stroke: strokeAt(layer.stroke, k), radius: cents(layer.radius * k) }
    case 'image':
    case 'video':
      return { ...layer, ...base, radius: cents(layer.radius * k), ...(layer.stroke ? { stroke: strokeAt(layer.stroke, k) } : {}) }
    case 'videoInput':
      return { ...layer, ...base, radius: cents(layer.radius * k), ...(layer.stroke ? { stroke: strokeAt(layer.stroke, k) } : {}) }
    default:
      return { ...layer, ...base }
  }
}

/** How a box takes to another page: words and panels stretch; a thin line keeps its thickness; a shape stays its shape. */
type Holds = 'words' | 'panel' | 'shape'

/** A shape that runs from edge to edge (a full-screen picture, a banner) goes on doing so. */
const EDGE_TO_EDGE = 0.98
/** Under this much of the page a panel is a line: an accent bar, a rule. */
const LINE = 0.1

const stretches = (length: number, page: number, holds: Holds): boolean =>
  holds === 'words' || length >= page * (holds === 'panel' ? LINE : EDGE_TO_EDGE)

/** Across or down: where a box goes on the new page, and how much of it it runs along. */
const along = (at: number, length: number, from: number, to: number, k: number, holds: Holds): [number, number] => {
  if (stretches(length, from, holds)) return [(at * to) / from, (length * to) / from]
  const size = length * k
  const after = from - at - length
  // Hanging over an edge, as much of it hangs over.
  if (at < 0) return [at * k, size]
  if (after < 0) return [to - after * k - size, size]
  // Its share of the room either side: against an edge it stays there, in the middle it stays in the middle.
  return [(at / (at + after)) * (to - size), size]
}

const rectAt = (rect: Rect, from: SlideCanvas, to: SlideCanvas, k: number, holds: Holds): Rect => {
  const [x, w] = along(rect.x, rect.w, from.width, to.width, k, holds)
  const [y, h] = along(rect.y, rect.h, from.height, to.height, k, holds)
  return { x: cents(x), y: cents(y), w: cents(w), h: cents(h) }
}

const holdsOf = (layer: Layer): Holds => {
  if (layer.rotation) return 'shape'
  if (layer.kind === 'text' || layer.kind === 'timer') return 'words'
  if (layer.kind === 'shape' && (layer.shape === 'rectangle' || layer.shape === 'rounded')) return 'panel'
  return 'shape'
}

/** Layers laid out for one page, laid out for another. */
export const resizeLayers = (layers: Layer[], from: SlideCanvas, to: SlideCanvas): Layer[] => {
  if (sameSize(from, to)) return layers
  const k = sizeFactor(from, to)
  return layers.map((l) => {
    const holds = holdsOf(l)
    // A shape that was on the page is never made larger than the new one.
    const most =
      holds === 'shape'
        ? Math.min(k, l.rect.w > 0 && l.rect.w <= from.width ? to.width / l.rect.w : k, l.rect.h > 0 && l.rect.h <= from.height ? to.height / l.rect.h : k)
        : k
    return layerAt(l, most, rectAt(l.rect, from, to, most, holds))
  })
}

/** A text box's place on another page. */
export const resizeTextRect = (rect: Rect, from: SlideCanvas, to: SlideCanvas): Rect =>
  sameSize(from, to) ? { ...rect } : rectAt(rect, from, to, 1, 'words')

/** A slide given another size: its design with it. */
export const resizeSlide = (slide: Slide, to: SlideCanvas): Slide => {
  const from = sizeOf(slide)
  if (sameSize(from, to)) return slide
  return withSize({ ...slide, layers: resizeLayers(slide.layers, from, to) }, to)
}

/** A presentation's size: its own, or the one its slides share when it does not say. */
export const itemSize = (item: { size?: SlideCanvas | null; slides: readonly Slide[] }): SlideCanvas => {
  if (item.size) return item.size
  const first = sizeOf(item.slides[0])
  return item.slides.every((s) => sameSize(sizeOf(s), first)) ? first : CANVAS
}

/** A presentation given another size: every slide of it. */
export const resizeItem = (item: ServiceItem, to: SlideCanvas): ServiceItem =>
  sameSize(itemSize(item), to) ? item : withSize({ ...item, slides: item.slides.map((s) => resizeSlide(s, to)) }, to)

/** Slides all in one size, whatever each was made in: one pasted from another presentation takes this one's. */
export const slidesInSize = (slides: Slide[], size: SlideCanvas): Slide[] =>
  slides.every((s) => sameSize(sizeOf(s), size)) ? slides : slides.map((s) => resizeSlide(s, size))

/** A theme given another size: its boxes, their words and its layers. */
export const resizeTheme = (theme: Theme, to: SlideCanvas): Theme => {
  const from = sizeOf(theme)
  if (sameSize(from, to)) return theme
  const k = sizeFactor(from, to)
  const place = (rect: Rect | null | undefined): Rect | null => (rect ? resizeTextRect(rect, from, to) : null)
  return withSize(
    {
      ...theme,
      textStyle: scaleStyle(theme.textStyle, k),
      ...(theme.textRect !== undefined ? { textRect: place(theme.textRect) } : {}),
      ...(theme.textMotion ? { textMotion: motionAt(theme.textMotion, k) } : {}),
      ...(theme.textSlots
        ? {
            textSlots: theme.textSlots.map((slot) => ({
              ...slot,
              style: scaleStyle(slot.style, k),
              rect: place(slot.rect),
              ...(slot.motion ? { motion: motionAt(slot.motion, k) } : {})
            }))
          }
        : {}),
      layers: resizeLayers(theme.layers, from, to)
    },
    to
  )
}

/** A stage layout's objects laid out for one page, laid out for another. */
export const resizeObjects = (objects: StageObject[], from: SlideCanvas, to: SlideCanvas): StageObject[] => {
  if (sameSize(from, to)) return objects
  const k = sizeFactor(from, to)
  return objects.map((o) => ({
    ...o,
    rect: rectAt(o.rect, from, to, k, 'words'),
    style: scaleStyle(o.style, k),
    ...(o.border ? { border: strokeAt(o.border, k) } : {}),
    ...(o.boxShadow ? { boxShadow: castAt(o.boxShadow, k) } : {}),
    ...(o.radius ? { radius: cents(o.radius * k) } : {})
  }))
}

/** A stage layout given another size. */
export const resizeStageLayout = (layout: StageLayout, to: SlideCanvas): StageLayout =>
  sameSize(sizeOf(layout), to) ? layout : withSize({ ...layout, objects: resizeObjects(layout.objects, sizeOf(layout), to) }, to)

/* ------------------------------------------- a slide in its screen's theme */

/** Whether a theme puts anything anywhere: a box with a place, or a layer. */
const placesSomething = (theme: Theme): boolean =>
  Boolean(theme.textRect) || theme.layers.length > 0 || (theme.textSlots ?? []).some((s) => Boolean(s.rect))

/**
 * The page a slide is drawn on in a screen's theme: the theme's, since it is
 * the theme that says where things go; the slide's own when the theme only
 * styles its words. A slide made for the screen it is on keeps its page too,
 * unless the theme was given a size: a wide slide on a wide screen was set in
 * a 16:9 page in the middle of it, half its size, by the theme every new
 * screen has.
 */
export const pageInTheme = (slide: Slide, theme: Theme, screen?: SlideCanvas | null): SlideCanvas => {
  if (theme.size) return theme.size
  const own = sizeOf(slide)
  return !placesSomething(theme) || (screen && sameShape(own, screen) && !sameShape(own, CANVAS)) ? own : CANVAS
}

/* ------------------------------------------------- part of a monitor */

/** How a monitor can be cut up between outputs, and what each part is called. */
export const SCREEN_SPLITS: ReadonlyArray<{ split: ScreenSplit; label: string; columns: number; rows: number; parts: readonly string[] }> = [
  { split: '2x1', label: '2 × 1', columns: 2, rows: 1, get parts() { return [tr('Left'), tr('Right')] } },
  { split: '3x1', label: '3 × 1', columns: 3, rows: 1, get parts() { return [tr('Left'), tr('Center'), tr('Right')] } },
  { split: '2x2', label: '2 × 2', columns: 2, rows: 2, get parts() { return [tr('Top left'), tr('Top right'), tr('Bottom left'), tr('Bottom right')] } }
]

/** A part as stored or asked for, or null for the whole monitor. */
export const readTarget = (v: unknown): ScreenTarget | null => {
  const raw = v as { split?: unknown; part?: unknown; rect?: Partial<Rect> } | null | undefined
  if (raw?.split === 'custom') {
    const at = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0)
    const size = readSize({ width: raw.rect?.w, height: raw.rect?.h })
    return size ? { split: 'custom', rect: { x: at(raw.rect?.x), y: at(raw.rect?.y), w: size.width, h: size.height } } : null
  }
  const split = SCREEN_SPLITS.find((s) => s.split === raw?.split)
  if (!split) return null
  const part = typeof raw?.part === 'number' && Number.isInteger(raw.part) && raw.part >= 0 && raw.part < split.parts.length ? raw.part : 0
  return { split: split.split, part }
}

/** The part of a monitor `target` names, in the monitor's units; all of it when it names none, or lies outside it. */
export const targetRect = (target: ScreenTarget | null | undefined, monitor: SlideCanvas): Rect => {
  const whole = { x: 0, y: 0, w: monitor.width, h: monitor.height }
  if (!target) return whole
  if (target.split === 'custom') {
    const { rect } = target
    const w = Math.min(rect.w, monitor.width - rect.x)
    const h = Math.min(rect.h, monitor.height - rect.y)
    return w >= SIDE_MIN && h >= SIDE_MIN ? { x: rect.x, y: rect.y, w, h } : whole
  }
  const split = SCREEN_SPLITS.find((s) => s.split === target.split)
  if (!split) return whole
  const column = target.part % split.columns
  const row = Math.floor(target.part / split.columns)
  // Whole pixels, with none left out between two parts.
  const edge = (i: number, n: number, length: number): number => Math.round((i * length) / n)
  const x = edge(column, split.columns, monitor.width)
  const y = edge(row, split.rows, monitor.height)
  return { x, y, w: edge(column + 1, split.columns, monitor.width) - x, h: edge(row + 1, split.rows, monitor.height) - y }
}

/** Two parts of one monitor are the same part. */
export const sameTarget = (a: ScreenTarget | null | undefined, b: ScreenTarget | null | undefined): boolean =>
  JSON.stringify(readTarget(a)) === JSON.stringify(readTarget(b))

/** Whether two outputs on one monitor would show anywhere the same: only one of them can. */
export const partsOverlap = (a: ScreenTarget | null | undefined, b: ScreenTarget | null | undefined, monitor: SlideCanvas): boolean => {
  const p = targetRect(a, monitor)
  const q = targetRect(b, monitor)
  return p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h
}

/** The first part of a monitor nobody uses, cut up the way the outputs on it (`used`) cut it; null when there is none. */
export const freePart = (used: ReadonlyArray<ScreenTarget | null | undefined>, monitor: SlideCanvas): ScreenTarget | null => {
  const grid = used.find((t) => t && t.split !== 'custom')
  const split = SCREEN_SPLITS.find((s) => s.split === grid?.split)
  if (!split) return null
  for (let part = 0; part < split.parts.length; part++) {
    const target: ScreenTarget = { split: split.split, part }
    if (!used.some((t) => partsOverlap(t, target, monitor))) return target
  }
  return null
}

/** A part in words: "2 × 1, Left". */
export const targetText = (target: ScreenTarget | null | undefined): string => {
  if (!target) return tr('Full')
  if (target.split === 'custom') return tr('Custom')
  const split = SCREEN_SPLITS.find((s) => s.split === target.split)
  return split ? `${split.label}, ${split.parts[target.part]}` : tr('Full')
}
