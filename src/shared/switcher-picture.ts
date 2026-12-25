/**
 * The switcher's picture, as numbers: what each source on the buses looks
 * like part way through a transition, the shape a wipe or a pattern key has
 * opened to, and where a box sits.
 *
 * Every window that draws the program (the stream window, the Live page, a
 * Live screen) draws it from here, so all of them show the same frame of the
 * same transition. Styles are plain CSS the graphics card composites: a
 * clip-path while a wipe's edge is hard, gradient masks once it is soft.
 *
 * Pure: the tests read the shapes here.
 */
import type { Output, StreamSourceKey } from './types'
import { isAudienceOutput } from './stage'
import { runPosition, type BoxPlace, type DveMove, type SwitcherView, type TransitionView, type WipePattern } from './switcher'

export interface PictureCss {
  opacity?: number
  clipPath?: string
  maskImage?: string
  maskComposite?: string
  transform?: string
  transformOrigin?: string
}

/** The two pictures of a transition, which is on top, and what is drawn with them. */
export interface TransitionPicture {
  from: PictureCss | null
  to: PictureCss | null
  top: 'from' | 'to'
  /** The dip's picture over both. */
  dip: number
  /** The wipe's border, between the two. */
  border: PictureCss | null
  /** Media over both, this far into the clip in ms. */
  sting: number | null
  /** How a key that comes or goes with it looks: one that comes, and one that goes. */
  coming: PictureCss
  going: PictureCss
}

const r = (n: number): number => Math.round(n * 100) / 100
const px = (n: number): string => `${r(n)}px`
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

/* --------------------------------------------------------------- shapes */

interface Shape {
  /** The hard-edged shape. */
  clip: string
  /** The same as masks whose edges fade over the softness; they are all to be met. Null for a shape with no soft edge. */
  masks: string[] | null
}

/** The gradient that is solid where P·direction is short of `edge` and gone past it, over a picture w by h px. */
const halfPlane = (dx: number, dy: number, edge: number, soft: number, w: number, h: number): string => {
  const length = Math.hypot(dx, dy)
  const [ux, uy] = [dx / length, dy / length]
  const angle = (Math.atan2(ux, -uy) * 180) / Math.PI
  const line = Math.abs(w * ux) + Math.abs(h * uy)
  const at = edge - (w / 2) * ux - (h / 2) * uy + line / 2
  return `linear-gradient(${r(angle)}deg, #000 ${px(at - soft)}, transparent ${px(at)})`
}

/**
 * A pattern opened part way. `edge` gives how far its edge has gone, in px,
 * of the distance it is given (the pattern's own way across the picture).
 */
const shape = (pattern: WipePattern, edge: (distance: number) => number, soft: number, w: number, h: number, x: number, y: number): Shape => {
  const half = (dx: number, dy: number, at: number): string => halfPlane(dx, dy, at, soft, w, h)
  /** A box with some of its sides moving: a side left out is the picture's own edge. */
  const rect = (sides: { left?: number; top?: number; right?: number; bottom?: number }): Shape => ({
    clip: `inset(${px(sides.top ?? 0)} ${px(sides.right === undefined ? 0 : w - sides.right)} ${px(sides.bottom === undefined ? 0 : h - sides.bottom)} ${px(sides.left ?? 0)})`,
    masks: [
      ...(sides.right === undefined ? [] : [half(1, 0, sides.right)]),
      ...(sides.left === undefined ? [] : [half(-1, 0, -sides.left)]),
      ...(sides.bottom === undefined ? [] : [half(0, 1, sides.bottom)]),
      ...(sides.top === undefined ? [] : [half(0, -1, -sides.top)])
    ]
  })
  switch (pattern) {
    case 'leftToRight':
      return rect({ right: edge(w) })
    case 'topToBottom':
      return rect({ bottom: edge(h) })
    case 'horizontalBarnDoor':
      return rect({ left: w / 2 - edge(w / 2), right: w / 2 + edge(w / 2) })
    case 'verticalBarnDoor':
      return rect({ top: h / 2 - edge(h / 2), bottom: h / 2 + edge(h / 2) })
    case 'topLeftBox':
      return rect({ right: edge(w), bottom: edge(h) })
    case 'topRightBox':
      return rect({ left: w - edge(w), bottom: edge(h) })
    case 'bottomRightBox':
      return rect({ left: w - edge(w), top: h - edge(h) })
    case 'bottomLeftBox':
      return rect({ right: edge(w), top: h - edge(h) })
    case 'topCenterBox':
      return rect({ left: w / 2 - edge(w / 2), right: w / 2 + edge(w / 2), bottom: edge(h) })
    case 'bottomCenterBox':
      return rect({ left: w / 2 - edge(w / 2), right: w / 2 + edge(w / 2), top: h - edge(h) })
    case 'leftCenterBox':
      return rect({ right: edge(w), top: h / 2 - edge(h / 2), bottom: h / 2 + edge(h / 2) })
    case 'rightCenterBox':
      return rect({ left: w - edge(w), top: h / 2 - edge(h / 2), bottom: h / 2 + edge(h / 2) })
    case 'rectangle': {
      const across = edge(Math.max(x, 1 - x) * w)
      const down = edge(Math.max(y, 1 - y) * h)
      return rect({ left: x * w - across, right: x * w + across, top: y * h - down, bottom: y * h + down })
    }
    case 'cornersIn': {
      const a = Math.max(0, edge(w / 2))
      const b = Math.max(0, edge(h / 2))
      const corner = (cx: number, cy: number): string => `M${r(cx)} ${r(cy)}h${r(a)}v${r(b)}h${r(-a)}Z`
      return { clip: `path("${corner(0, 0)}${corner(w - a, 0)}${corner(0, h - b)}${corner(w - a, h - b)}")`, masks: null }
    }
    case 'circle': {
      const radius = Math.max(0, edge(Math.hypot(Math.max(x, 1 - x) * w, Math.max(y, 1 - y) * h)))
      const at = `${px(x * w)} ${px(y * h)}`
      return { clip: `circle(${px(radius)} at ${at})`, masks: [`radial-gradient(circle at ${at}, #000 ${px(radius - soft)}, transparent ${px(radius)})`] }
    }
    case 'diamond': {
      // |across| / w + |down| / h up to a sum: its sides lie along the picture's diagonals.
      const slope = Math.hypot(1 / w, 1 / h)
      const reach = edge((Math.max(x, 1 - x) + Math.max(y, 1 - y)) / slope)
      const sum = Math.max(0, reach * slope)
      const point = (cx: number, cy: number): string => `${px(cx * w)} ${px(cy * h)}`
      const side = (sx: number, sy: number): string => half(sx / w, sy / h, reach + (sx * x + sy * y) / slope)
      return {
        clip: `polygon(${point(x, y - sum)}, ${point(x + sum, y)}, ${point(x, y + sum)}, ${point(x - sum, y)})`,
        masks: [side(1, 1), side(1, -1), side(-1, 1), side(-1, -1)]
      }
    }
    default: {
      // The diagonals: a corner that grows across the picture.
      const slope = Math.hypot(1 / w, 1 / h)
      const reach = edge(2 / slope)
      const sum = Math.max(0, reach * slope)
      return pattern === 'topLeftDiagonal'
        ? { clip: `polygon(0px 0px, ${px(sum * w)} 0px, 0px ${px(sum * h)})`, masks: [half(1 / w, 1 / h, reach)] }
        : { clip: `polygon(${px(w)} 0px, ${px(w - sum * w)} 0px, ${px(w)} ${px(sum * h)})`, masks: [half(-1 / w, 1 / h, reach - 1 / slope)] }
    }
  }
}

const masked = (masks: readonly string[], invert = false): PictureCss => {
  // Everything but the shape: the whole picture, less it.
  const all = invert ? ['linear-gradient(#000, #000)', ...masks] : [...masks]
  return {
    maskImage: all.join(', '),
    ...(all.length > 1 ? { maskComposite: all.map((_, i) => (invert && i === 0 ? 'exclude' : 'intersect')).join(', ') } : {})
  }
}

export interface WipeOpening {
  pattern: WipePattern
  softness: number
  border?: number
  x: number
  y: number
}

/**
 * A wipe opened `part` of the way, 0 to 1, over a picture w by h px: what
 * shows through it, and its border's shape, which is the same opened a little
 * further. At 0 nothing shows; at 1 the edge, the border and the softness
 * have all gone past the picture.
 */
export const wipeAt = (wipe: WipeOpening, part: number, w: number, h: number): { picture: PictureCss; border: PictureCss | null } => {
  const p = clamp01(part)
  const soft = wipe.softness * w
  const band = (wipe.border ?? 0) * w
  const opened = (extra: number): PictureCss => {
    const at = shape(wipe.pattern, (distance) => p * (distance + soft + band) - extra, soft, w, h, wipe.x, wipe.y)
    return soft > 0 && at.masks ? masked(at.masks) : { clipPath: at.clip }
  }
  return { picture: opened(band), border: band > 0 ? opened(0) : null }
}

/** A pattern key's hole: its shape opened to its size, or everything around it. */
export const patternHole = (key: { pattern: WipePattern; size: number; softness: number; x: number; y: number; invert: boolean }, w: number, h: number): PictureCss => {
  const soft = key.softness * w
  const edge = (distance: number): number => key.size * (distance + soft)
  const at = shape(key.pattern, edge, Math.max(soft, key.invert ? 1 : 0), w, h, key.x, key.y)
  if (at.masks && (soft > 0 || key.invert)) return masked(at.masks, key.invert)
  return { clipPath: at.clip }
}

/* ---------------------------------------------------------- transitions */

const SHIFT: Record<DveMove, [number, number]> = {
  pushLeft: [-1, 0],
  pushRight: [1, 0],
  pushUp: [0, -1],
  pushDown: [0, 1],
  squeezeLeft: [-1, 0],
  squeezeRight: [1, 0],
  squeezeUp: [0, -1],
  squeezeDown: [0, 1]
}

const HIDDEN: PictureCss = { opacity: 0 }
const SOLID: PictureCss = {}

/** A transition's two pictures part way, over a picture w by h px. */
export const transitionAt = (t: Pick<TransitionView, 'style' | 'wipe' | 'dve' | 'sting' | 'rateMs'>, position: number, w: number, h: number): TransitionPicture => {
  const p = clamp01(position)
  const fade = { coming: { opacity: r(p) }, going: { opacity: r(1 - p) } }
  const base: TransitionPicture = { from: SOLID, to: SOLID, top: 'to', dip: 0, border: null, sting: null, ...fade }
  switch (t.style) {
    case 'dip':
      return p < 0.5
        ? { ...base, to: null, top: 'from', dip: r(p * 2), coming: HIDDEN, going: SOLID }
        : { ...base, from: null, dip: r((1 - p) * 2), coming: SOLID, going: HIDDEN }
    case 'wipe': {
      if (t.wipe.reverse) {
        // Closing on the picture going, rather than opening on the one coming.
        const closing = wipeAt(t.wipe, 1 - p, w, h)
        return { ...base, from: closing.picture, top: 'from', border: closing.border }
      }
      const opening = wipeAt(t.wipe, p, w, h)
      return { ...base, to: opening.picture, border: opening.border }
    }
    case 'dve': {
      const move = t.dve?.move ?? 'pushLeft'
      const reverse = t.dve?.reverse === true
      const [dx, dy] = SHIFT[move]
      const sign = reverse ? -1 : 1
      if (move.startsWith('push')) {
        const shift = (part: number): PictureCss => ({ transform: `translate(${px(sign * dx * part * w)}, ${px(sign * dy * part * h)})` })
        return { ...base, from: shift(p), to: shift(p - 1) }
      }
      // Squeezed toward one side; in reverse the new picture is let out from there.
      const origin = `${dx < 0 ? '0%' : dx > 0 ? '100%' : '50%'} ${dy < 0 ? '0%' : dy > 0 ? '100%' : '50%'}`
      const squeezed = (part: number): PictureCss => ({
        transform: `scale(${dx ? r(Math.max(0.0001, part) * 10000) / 10000 : 1}, ${dy ? r(Math.max(0.0001, part) * 10000) / 10000 : 1})`,
        transformOrigin: origin
      })
      return reverse ? { ...base, to: squeezed(p) } : { ...base, from: squeezed(1 - p), top: 'from' }
    }
    case 'sting': {
      const s = t.sting
      if (!s) return { ...base, to: { opacity: r(p) } }
      const at = p * s.durationMs
      const share = s.mixMs > 0 ? clamp01((at - s.triggerMs) / s.mixMs) : at >= s.triggerMs ? 1 : 0
      return { ...base, to: { opacity: r(share) }, sting: at, coming: { opacity: r(share) }, going: { opacity: r(1 - share) } }
    }
    default:
      return { ...base, to: { opacity: r(p) } }
  }
}

/* ---------------------------------------------------------------- boxes */

export interface BoxRect {
  /** The box as it shows, as parts of the picture. */
  left: number
  top: number
  width: number
  height: number
  /** The whole picture inside it, as parts of the box: what the crop takes off hangs outside. */
  inner: { left: number; top: number; width: number; height: number }
}

/** Where a key's box, or one of the super source's, shows. */
export const boxRect = (place: BoxPlace): BoxRect => {
  const { crop, size } = place
  const width = Math.max(0.002, 1 - crop.left - crop.right)
  const height = Math.max(0.002, 1 - crop.top - crop.bottom)
  return {
    left: place.x + (crop.left - 0.5) * size,
    top: place.y + (crop.top - 0.5) * size,
    width: width * size,
    height: height * size,
    inner: { left: -crop.left / width, top: -crop.top / height, width: 1 / width, height: 1 / height }
  }
}

/* --------------------------------------------------------------- the clock */

/** Where the view's transition is now: on its clock, or where the switcher last said. */
export const transitionPosition = (t: Pick<TransitionView, 'position' | 'clock'>, now: number): number =>
  t.clock ? runPosition(t.clock, now) : t.position

/** How far black covers the picture, 0 to 1. */
export const fadeAmount = (fade: SwitcherView['fade'], now: number): number => {
  if (!fade.clock) return fade.black ? 1 : 0
  const p = runPosition(fade.clock, now)
  return fade.black ? 1 - p : p
}

/* ---------------------------------------------------- the whole picture */

/** Which of the switcher's pictures: what goes out, what the next transition leaves on air, or what goes out without the downstream keys. */
export type PictureOf = 'program' | 'preview' | 'clean'

/** A switcher's picture at one moment, from the back forward. */
export interface PictureLayers {
  /** The buses' pictures. The first is beneath, the wipe's border goes between them. */
  back: Array<{ source: StreamSourceKey; css: PictureCss }>
  border: { source: StreamSourceKey; css: PictureCss } | null
  /** How each upstream key looks; null for one that is not up. Those going with the transition are beneath its dip or sting. */
  keys: Array<{ css: PictureCss; moving: boolean } | null>
  /** Over everything of the transition, and beneath the keys that stay. */
  dip: { source: StreamSourceKey; opacity: number } | null
  /** Its clip, and where in it: from its first frame at `startedAt`, or held `pausedAt` seconds in by the fader bar. */
  sting: { player: number; startedAt: number | null; pausedAt: number | null } | null
  /** How much of each downstream key shows. */
  dsks: number[]
  black: number
}

/** Whether anything in the picture is moving on a clock, so it is to be drawn again each frame. */
export const pictureMoves = (view: Pick<SwitcherView, 'transition' | 'fade' | 'dsks'>, of: PictureOf): boolean => {
  const t = view.transition
  const transition = t.clock !== null && t.active && t.preview === (of === 'preview')
  return transition || (of === 'program' && (view.fade.clock !== null || view.dsks.some((d) => d.clock !== null)))
}

/** What a switcher's picture, w by h px, is made of now. */
export const pictureAt = (
  view: Pick<SwitcherView, 'program' | 'preview' | 'transition' | 'keys' | 'dsks' | 'fade'>,
  of: PictureOf,
  now: number,
  w: number,
  h: number
): PictureLayers => {
  const { transition: t, program, preview } = view
  const solid = (source: StreamSourceKey | null): PictureLayers['back'] => (source ? [{ source, css: SOLID }] : [])
  const still = { border: null, dip: null, sting: null }
  // Preview: what the next transition leaves on air. Set to rehearse it, it is the program, and the transition runs here.
  if (of === 'preview' && !t.preview) {
    return {
      ...still,
      back: solid(t.next.background ? preview : program),
      keys: view.keys.map((k, i) => (k.onAir !== (t.next.keys[i] === true) ? { css: SOLID, moving: false } : null)),
      dsks: view.dsks.map((d) => (d.tie && !d.onAir ? 1 : 0)),
      black: 0
    }
  }
  const moving = t.active && t.preview === (of === 'preview')
  const p = moving ? transitionPosition(t, now) : 0
  const background = moving && t.next.background && program !== null && preview !== null && program !== preview
  // Keys alone come and go on a mix, whatever the background would do.
  const at = transitionAt(background ? t : { ...t, style: 'mix' }, p, w, h)
  const pictures = [
    ...(at.from && program ? [{ source: program, css: at.from }] : []),
    ...(at.to && preview ? [{ source: preview, css: at.to }] : [])
  ]
  const tied = (onAir: boolean): number => (onAir ? 1 - p : p)
  return {
    back: !background ? solid(program) : at.top === 'from' ? pictures.reverse() : pictures,
    border: background && at.border && t.wipe.borderSource ? { source: t.wipe.borderSource, css: at.border } : null,
    keys: view.keys.map((k, i) =>
      moving && t.next.keys[i] ? { css: k.onAir ? at.going : at.coming, moving: true } : k.onAir ? { css: SOLID, moving: false } : null
    ),
    dip: background && at.dip > 0 && t.dip ? { source: t.dip, opacity: at.dip } : null,
    sting:
      background && at.sting !== null && t.sting
        ? {
            player: t.sting.player,
            startedAt: t.clock ? t.clock.at - t.clock.from * t.sting.durationMs : null,
            pausedAt: t.clock ? null : at.sting / 1000
          }
        : null,
    dsks:
      of === 'clean'
        ? view.dsks.map(() => 0)
        : view.dsks.map((d) => (d.clock ? r(d.onAir ? 1 - runPosition(d.clock, now) : runPosition(d.clock, now)) : moving && d.tie ? r(tied(d.onAir)) : d.onAir ? 1 : 0)),
    black: of === 'program' ? r(fadeAmount(view.fade, now)) : 0
  }
}

/* --------------------------------------------------------------- on air */

/**
 * The screen the Slides source shows: the first one that is on and faces the
 * congregation, past any that a key lays over the program (a livestream's
 * lower thirds), which are not the slides as the room has them.
 */
export const slidesScreen = (outputs: readonly Output[], view: Pick<SwitcherView, 'keys' | 'dsks'>): Output | null => {
  const keyed = new Set([...view.keys, ...view.dsks].map((k) => k.fill))
  const facing = outputs.filter(isAudienceOutput)
  const own = facing.filter((o) => !keyed.has(`screen:${o.id}`))
  return own.find((o) => o.enabled) ?? own[0] ?? facing[0] ?? null
}

/**
 * How much of each source is on air, 0 to 1, for the sound that follows the
 * pictures: the program, the preview as a transition brings it in, the clip a
 * sting plays, what fills a key that is on, and what is in the super source
 * while it is up.
 */
export const onAirShares = (view: Pick<SwitcherView, 'program' | 'preview' | 'transition' | 'keys' | 'super'>, now: number): Record<StreamSourceKey, number> => {
  const shares: Record<StreamSourceKey, number> = {}
  const add = (key: StreamSourceKey | null, share: number): void => {
    if (!key || share <= 0) return
    shares[key] = Math.max(shares[key] ?? 0, share)
    if (key !== 'super' || !view.super) return
    for (const b of view.super.boxes) if (b.on) add(b.source, share)
  }
  const t = view.transition
  const moving = t.active && !t.preview
  const p = moving ? transitionPosition(t, now) : 0
  add(view.program, moving && t.next.background ? 1 - p : 1)
  if (moving && t.next.background) add(view.preview, p)
  view.keys.forEach((k, i) => {
    const share = moving && t.next.keys[i] ? (k.onAir ? 1 - p : p) : k.onAir ? 1 : 0
    add(k.fill, share)
  })
  // A sting is heard for as long as it plays.
  if (moving && t.next.background && t.style === 'sting' && t.sting) add(`media:${t.sting.player + 1}`, 1)
  return shares
}
