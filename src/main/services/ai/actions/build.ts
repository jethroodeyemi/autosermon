/**
 * Building what the model describes: layers, slides, backgrounds, styles,
 * slide actions — from forgiving descriptions to the app's own records.
 *
 * Everything goes through the same coercion an imported file does
 * (formats.ts), so a slide the assistant built is cleaned exactly as one read
 * off disk. On top of that the model may speak in places and sizes ("top
 * right", "small") rather than pixels, and an image placed by asset gets the
 * picture's own proportions.
 */
import { ENTRANCE_MS, LAYER_ENTRANCES, isLayerEntrance } from '@shared/entrance'
import { coerceMotion } from '@shared/motion'
import { coerceShowWhen } from '@shared/visibility'
import { CANVAS, defaultTextStyle, makeId, textSlide } from '@shared/defaults'
import { SIDE_MAX, SIDE_MIN, readSize, resizeSlide, scaleStyle, sizeFactor } from '@shared/sizes'
import { DEFAULT_SCROLL, coerceScroll } from '@shared/props'
import { MEDIA_FITS } from '@shared/media-fit'
import { assetSrc } from '@shared/media'
import { coerceSlideAction, type ActionNames } from '@shared/slide-actions'
import { timerNamed } from '@shared/timers'
import type {
  Background,
  Layer,
  MediaAsset,
  Rect,
  Slide,
  SlideAction,
  SlideCanvas,
  TextScroll,
  TextStyle
} from '@shared/types'
import { coerceBackground, coerceLayer, coerceSlide, coerceTextStyle } from '../../formats'
import * as R from './resolve'
import { ActionError, type ActionEnv } from './types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/* ---------------------------------------------------------------- sizes */

/** A page's or a screen's size from a call: {width, height} in pixels, or "3840x1080". */
export const buildSize = (v: unknown, path = 'size'): SlideCanvas => {
  const said = typeof v === 'string' ? /^\s*(\d+)\s*[x×*]\s*(\d+)\s*$/i.exec(v) : null
  const size = readSize(said ? { width: Number(said[1]), height: Number(said[2]) } : v)
  if (!size) throw new ActionError(`${path} must be {width, height} in pixels, each from ${SIDE_MIN} to ${SIDE_MAX}.`)
  return size
}

/* -------------------------------------------------------------- placing */

export const POSITIONS = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
  'full'
] as const
export type Position = (typeof POSITIONS)[number]

export const SIZES = ['small', 'medium', 'large'] as const

const POSITION_ALIASES: Record<string, Position> = {
  'top-centre': 'top',
  'top-center': 'top',
  centre: 'center',
  middle: 'center',
  'bottom-centre': 'bottom',
  'bottom-center': 'bottom',
  'upper-right': 'top-right',
  'upper-left': 'top-left',
  'lower-right': 'bottom-right',
  'lower-left': 'bottom-left',
  'right-top': 'top-right',
  'left-top': 'top-left',
  'right-bottom': 'bottom-right',
  'left-bottom': 'bottom-left',
  fullscreen: 'full',
  'full-screen': 'full'
}

export const toPosition = (value: unknown): Position | null => {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase().replace(/[\s_]+/g, '-')
  if ((POSITIONS as readonly string[]).includes(key)) return key as Position
  return POSITION_ALIASES[key] ?? null
}

/** Widths for each size word, by what is being placed. */
const SIZE_WIDTH: Record<'media' | 'text', Record<(typeof SIZES)[number], number>> = {
  // A logo "small" is about an eighth of the screen across; "large" a third.
  media: { small: 240, medium: 400, large: 640 },
  text: { small: 640, medium: 1200, large: 1680 }
}
const TEXT_HEIGHT: Record<(typeof SIZES)[number], number> = { small: 140, medium: 300, large: 480 }

export interface Placement {
  rect?: unknown
  position?: unknown
  size?: unknown
  margin?: unknown
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

const readRect = (v: unknown, path: string): Rect => {
  if (!isRecord(v)) throw new ActionError(`${path} must be {x, y, w, h} in the slide’s pixels.`)
  const out: Partial<Rect> = {}
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    const n = finite(v[key])
    if (n === null) throw new ActionError(`${path}.${key} must be a number, in the slide’s pixels.`)
    out[key] = Math.round(n)
  }
  if ((out.w as number) <= 0 || (out.h as number) <= 0) throw new ActionError(`${path} must have a width and height above 0.`)
  return out as Rect
}

/**
 * Where a box goes: an explicit rect wins; otherwise a size word or {w, h}
 * (or a width as a fraction of the screen) at a position word with a margin.
 * `natural` is the picture's own size, so its height follows its width. The
 * words are as large on a page of another size as on the usual one.
 */
export const placeRect = (
  spec: Placement,
  what: 'media' | 'text',
  fallback: Rect,
  natural?: { width?: number; height?: number },
  page: SlideCanvas = CANVAS
): Rect => {
  const { width: W, height: H } = page
  const k = sizeFactor(CANVAS, page)
  if (spec.rect !== undefined) return readRect(spec.rect, 'rect')
  const position = spec.position === undefined ? null : toPosition(spec.position)
  if (spec.position !== undefined && !position) {
    throw new ActionError(`position must be one of ${POSITIONS.join(', ')}.`)
  }
  if (position === 'full') return { x: 0, y: 0, w: W, h: H }
  if (!position && spec.size === undefined) return fallback

  const aspect = natural?.width && natural?.height ? natural.height / natural.width : null
  let w = fallback.w
  let h = fallback.h
  const size = spec.size
  if (typeof size === 'string' && (SIZES as readonly string[]).includes(size.trim().toLowerCase())) {
    const word = size.trim().toLowerCase() as (typeof SIZES)[number]
    w = SIZE_WIDTH[what][word] * k
    h = what === 'text' ? TEXT_HEIGHT[word] * k : Math.round(w * (aspect ?? fallback.h / fallback.w))
  } else if (isRecord(size)) {
    const sw = finite(size.w ?? size.width)
    const sh = finite(size.h ?? size.height)
    if (sw === null && sh === null) throw new ActionError('size must be small, medium, large, {w, h} in pixels, or a fraction of the screen width.')
    w = sw ?? Math.round((sh as number) / (aspect ?? fallback.h / fallback.w))
    h = sh ?? Math.round(w * (aspect ?? fallback.h / fallback.w))
  } else if (finite(size) !== null) {
    const n = finite(size) as number
    // Up to 1 is a share of the screen's width; more is pixels.
    w = Math.round(n <= 1 ? n * W : n)
    h = what === 'text' ? fallback.h : Math.round(w * (aspect ?? fallback.h / fallback.w))
  } else if (size !== undefined) {
    throw new ActionError('size must be small, medium, large, {w, h} in pixels, or a fraction of the screen width.')
  } else if (aspect) {
    h = Math.round(w * aspect)
  }
  w = Math.max(8, Math.min(W, Math.round(w)))
  h = Math.max(8, Math.min(H, Math.round(h)))

  const margin = finite(spec.margin) ?? 48 * k
  const at = position ?? 'center'
  const left = margin
  const right = W - margin - w
  const top = margin
  const bottom = H - margin - h
  const midX = Math.round((W - w) / 2)
  const midY = Math.round((H - h) / 2)
  const x = at.endsWith('left') || at === 'left' ? left : at.endsWith('right') || at === 'right' ? right : midX
  const y = at.startsWith('top') ? top : at.startsWith('bottom') ? bottom : midY
  return { x: Math.round(x), y: Math.round(y), w, h }
}

/* --------------------------------------------------------------- styles */

const STYLE_KEYS: ReadonlyArray<keyof TextStyle> = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'italic',
  'underline',
  'strikethrough',
  'color',
  'align',
  'verticalAlign',
  'lineHeight',
  'letterSpacing',
  'textTransform',
  'list',
  'autofit',
  'padding',
  'boxBackground',
  'boxOpacity',
  'boxRadius',
  'stroke',
  'shadow',
  'highlightColor'
]

/** A partial text style laid over a base and cleaned; unknown keys are named. */
export const mergeStyle = (base: TextStyle, patch: unknown, path = 'style'): TextStyle => {
  if (patch === undefined || patch === null) return base
  if (!isRecord(patch)) throw new ActionError(`${path} must be an object of text style fields.`)
  const p: Record<string, unknown> = { ...patch }
  // Words people use for the same fields.
  if ('bold' in p) {
    if (p.fontWeight === undefined) p.fontWeight = p.bold ? 700 : 400
    delete p.bold
  }
  if ('colour' in p) {
    if (p.color === undefined) p.color = p.colour
    delete p.colour
  }
  if ('font' in p) {
    if (p.fontFamily === undefined) p.fontFamily = p.font
    delete p.font
  }
  if ('size' in p) {
    if (p.fontSize === undefined) p.fontSize = p.size
    delete p.size
  }
  const unknown = Object.keys(p).filter((k) => !(STYLE_KEYS as readonly string[]).includes(k))
  if (unknown.length) {
    throw new ActionError(`${path} has ${unknown.join(', ')}, which a text style does not have. Its fields: ${STYLE_KEYS.join(', ')}.`)
  }
  return coerceTextStyle({ ...base, ...p })
}

/* ---------------------------------------------------------- backgrounds */

/**
 * A background from a colour, a CSS gradient, "none", or an object
 * ({ color } / { gradient } / { assetId, fit, dim } / the stored shape).
 */
export const buildBackground = (spec: unknown, env: ActionEnv, path = 'background'): Background => {
  if (typeof spec === 'string') {
    const s = spec.trim()
    if (!s || /^(none|transparent|no fill)$/i.test(s)) return { type: 'none', value: '' }
    if (/gradient\(/i.test(s)) return { type: 'gradient', value: s }
    return { type: 'solid', value: s }
  }
  if (!isRecord(spec)) throw new ActionError(`${path} must be a colour, a CSS gradient, "none", or an object.`)
  const raw: Record<string, unknown> = { ...spec }
  if (typeof raw.color === 'string' && raw.type === undefined) {
    raw.type = 'solid'
    raw.value = raw.color
  }
  if (typeof raw.gradient === 'string' && raw.type === undefined) {
    raw.type = 'gradient'
    raw.value = raw.gradient
  }
  if (typeof raw.assetId === 'string' && raw.assetId) {
    const asset = assetFor(env, raw.assetId, path)
    if (asset.kind === 'audio') throw new ActionError(`${path}: "${asset.name}" is audio, which cannot be a background.`)
    raw.type = asset.kind
    raw.value = assetSrc(asset)
    raw.assetId = asset.id
    if (raw.fit === undefined) raw.fit = asset.fit ?? 'cover'
    if (asset.kind === 'video') {
      if (raw.loop === undefined) raw.loop = true
      if (raw.autoplay === undefined) raw.autoplay = true
      if (raw.muted === undefined) raw.muted = true
    }
  }
  if (raw.fit !== undefined && !(MEDIA_FITS as readonly unknown[]).includes(raw.fit)) {
    throw new ActionError(`${path}.fit must be one of ${MEDIA_FITS.join(', ')}.`)
  }
  if (raw.type === undefined) throw new ActionError(`${path} needs a color, a gradient, an assetId, or a type.`)
  return coerceBackground(raw)
}

/** A media asset the library holds (an attachment id names the asset it was imported as). */
export const assetFor = (env: ActionEnv, ref: unknown, path: string): MediaAsset => {
  const key = typeof ref === 'string' ? ref.trim() : ''
  const attached = env.scope.attachments.find((a) => a.id === key || a.name === key)
  const id = attached?.assetId ?? key
  const asset = id ? env.ctx.services.media?.get(id) : undefined
  if (!asset) {
    throw new ActionError(
      `${path}: there is no media file "${key}". Use an assetId from read scope "media" or from an attachment.`
    )
  }
  return asset
}

/* --------------------------------------------------------------- layers */

const LAYER_KINDS = ['text', 'image', 'video', 'shape', 'timer', 'icon', 'html', 'videoInput', 'qr'] as const

const BASE_KEYS = ['kind', 'name', 'rect', 'position', 'size', 'margin', 'rotation', 'opacity', 'visible', 'locked', 'entrance', 'motion', 'shadow', 'showWhen', 'slideBox', 'id']
const KIND_KEYS: Record<(typeof LAYER_KINDS)[number], string[]> = {
  text: ['text', 'style', 'scroll', 'highlights', 'linkedKey'],
  image: ['assetId', 'url', 'fit', 'crop', 'radius', 'stroke'],
  video: ['assetId', 'url', 'fit', 'crop', 'radius', 'loop', 'autoplay', 'muted', 'stroke'],
  shape: ['shape', 'fill', 'stroke', 'radius'],
  timer: ['timerId', 'format', 'showSessionName', 'hideWhenInactive', 'onEnd', 'onOverrun', 'pulse', 'style'],
  icon: ['glyph', 'color'],
  html: ['html', 'css'],
  videoInput: ['inputId', 'fit', 'radius', 'stroke', 'crop'],
  qr: ['text', 'color', 'background', 'qrMargin']
}

const centredOn = (page: SlideCanvas, w: number, h: number): Rect => ({ x: Math.round((page.width - w) / 2), y: Math.round((page.height - h) / 2), w: Math.round(w), h: Math.round(h) })

/** What the editor's "add" buttons make on a page of that size, by kind: the starting point a spec is laid over. */
const starter = (kind: (typeof LAYER_KINDS)[number], page: SlideCanvas): Record<string, unknown> => {
  const k = sizeFactor(CANVAS, page)
  const centred = (w: number, h: number): Rect => centredOn(page, w * k, h * k)
  const base = { id: makeId(), kind, rotation: 0, opacity: 1, visible: true, locked: false }
  switch (kind) {
    case 'text':
      return { ...base, name: 'Text', rect: centred(1200, 300), text: '', style: scaleStyle(defaultTextStyle({ fontSize: 96, autofit: 'shrink' }), k), highlights: [], linkedKey: null }
    case 'timer':
      return {
        ...base,
        name: 'Timer',
        rect: centred(1200, 400),
        format: 'ms',
        showSessionName: false,
        hideWhenInactive: false,
        onEnd: 'zero',
        onOverrun: 'color',
        style: scaleStyle(defaultTextStyle({ fontFamily: 'Geist Mono', fontSize: 220 }), k)
      }
    case 'shape':
      return { ...base, name: 'Shape', rect: centred(600, 400), shape: 'rectangle', fill: 'rgba(255,255,255,.12)', stroke: null, radius: 0 }
    case 'icon':
      return { ...base, name: 'Icon', rect: centred(300, 300), glyph: '★', color: '#ffffff' }
    case 'html':
      return { ...base, name: 'HTML', rect: centred(1200, 400), html: '', css: '' }
    case 'videoInput':
      return { ...base, name: 'Video input', rect: centred(960, 540), inputId: null, fit: 'cover', radius: 0 }
    case 'qr':
      return { ...base, name: 'QR code', rect: centred(360, 360), text: '', color: '#000000', background: '#ffffff', margin: 2 }
    default:
      return {
        ...base,
        name: kind === 'image' ? 'Image' : 'Video',
        rect: centred(960, 540),
        assetId: null,
        url: null,
        fit: 'contain',
        loop: kind === 'video',
        autoplay: kind === 'video',
        muted: true,
        radius: 0
      }
  }
}

const scrollFrom = (value: unknown, current: TextScroll | null | undefined, path: string): TextScroll | null => {
  if (value === false || value === null) return current ? { ...current, enabled: false } : null
  if (value === true) return { ...(current ?? DEFAULT_SCROLL), enabled: true }
  if (!isRecord(value)) throw new ActionError(`${path} must be true, false, or an object of scroll settings.`)
  const known = Object.keys(DEFAULT_SCROLL)
  const unknown = Object.keys(value).filter((k) => !known.includes(k))
  if (unknown.length) throw new ActionError(`${path} has ${unknown.join(', ')}; scroll settings are: ${known.join(', ')}.`)
  return coerceScroll({ ...(current ?? DEFAULT_SCROLL), enabled: true, ...value })
}

/**
 * A layer from a description, or an existing layer with changes laid over it.
 *
 * `spec` takes the stored fields of its kind (see `describe`), plus `position`
 * / `size` / `margin` instead of `rect`, a partial `style`, and `scroll: true`
 * for a ticker. `page` is the size of the slide it goes on.
 */
export const buildLayer = (spec: unknown, env: ActionEnv, existing?: Layer, path = 'layer', page: SlideCanvas = CANVAS): Layer => {
  if (!isRecord(spec)) throw new ActionError(`${path} must be an object describing the layer.`)
  const kind = (existing?.kind ?? spec.kind) as (typeof LAYER_KINDS)[number]
  if (!existing && !(LAYER_KINDS as readonly unknown[]).includes(kind)) {
    throw new ActionError(`${path}.kind must be one of ${LAYER_KINDS.join(', ')}.`)
  }
  if (existing && spec.kind !== undefined && spec.kind !== existing.kind) {
    throw new ActionError(`${path}: a ${existing.kind} layer cannot become a ${String(spec.kind)} layer. Remove it and add a new one.`)
  }
  const allowed = [...BASE_KEYS, ...KIND_KEYS[kind]]
  const unknown = Object.keys(spec).filter((k) => !allowed.includes(k))
  if (unknown.length) {
    throw new ActionError(`${path} has ${unknown.join(', ')}, which a ${kind} layer does not have. It takes: ${allowed.filter((k) => k !== 'id').join(', ')}.`)
  }

  const base: Record<string, unknown> = existing ? structuredClone(existing) as unknown as Record<string, unknown> : starter(kind, page)
  const next: Record<string, unknown> = { ...base }

  for (const key of ['name', 'rotation', 'opacity', 'visible', 'locked', 'text', 'highlights', 'linkedKey', 'url', 'crop', 'radius', 'loop', 'autoplay', 'muted', 'shape', 'fill', 'stroke', 'format', 'showSessionName', 'hideWhenInactive', 'onEnd', 'onOverrun', 'glyph', 'color', 'html', 'css', 'background']) {
    if (spec[key] !== undefined) next[key] = spec[key]
  }
  // A QR code's clear border, in squares (a layer's own `margin` places it on the slide).
  if (kind === 'qr' && spec.qrMargin !== undefined) next.margin = spec.qrMargin
  // How it moves by itself (shared/motion.ts, MOTION_GUIDE): laid over what it has, a field given null taken away; null takes it all away.
  if (spec.motion !== undefined) {
    if (spec.motion === null) delete next.motion
    else {
      if (!isRecord(spec.motion)) throw new ActionError(`${path}.motion must be {in?, out?, change?, again?, loop?} or null.`)
      const raw = spec.motion
      const merged: Record<string, unknown> = { ...(isRecord(base.motion) ? base.motion : {}) }
      // The older entrance becomes a step of its own once the layer has motion, as the editor makes it, rather than being lost.
      if (merged.in === undefined && isLayerEntrance(base.entrance)) merged.in = [{ effect: base.entrance, delay: 0, duration: ENTRANCE_MS, ease: 'smooth' }]
      for (const [key, value] of Object.entries(raw)) {
        if (value === null) delete merged[key]
        else merged[key] = value
      }
      const motion = coerceMotion(merged)
      const known = ['in', 'out', 'change', 'again', 'loop']
      const unknown = Object.keys(raw).filter((key) => !known.includes(key))
      if (unknown.length) throw new ActionError(`${path}.motion has ${unknown.join(', ')}; it takes in, out, change, again and loop.`)
      for (const key of ['in', 'out'] as const) {
        const given = raw[key]
        if (given !== undefined && given !== null && (!motion?.[key] || motion[key]!.length !== (Array.isArray(given) ? given.length : 1)))
          throw new ActionError(`${path}.motion.${key} must be a list of at most 8 steps, each with an effect (fade, rise, drop, slide, wipe, grow, zoom, scale, pop, turn, blur, flicker).`)
      }
      if (raw.loop !== undefined && raw.loop !== null && !motion?.loop) throw new ActionError(`${path}.motion.loop must be {effect: pulse|float|spin|breathe|shine, period}.`)
      if (motion) {
        next.motion = motion
        // Its motion stands for the older kind.
        delete next.entrance
      } else delete next.motion
    }
  }
  // A drop shadow that follows its outline; null takes it away.
  if (spec.shadow !== undefined) {
    if (spec.shadow === null) delete next.shadow
    else if (!isRecord(spec.shadow)) throw new ActionError(`${path}.shadow must be {x, y, blur, color} or null.`)
  }
  if (spec.fit !== undefined) {
    const fits: readonly unknown[] = kind === 'videoInput' ? ['contain', 'cover', 'fill'] : MEDIA_FITS
    if (!fits.includes(spec.fit)) throw new ActionError(`${path}.fit must be one of ${fits.join(', ')}.`)
    next.fit = spec.fit
  }
  // The camera or capture card it shows live (Settings → Inputs); null leaves it to be chosen.
  if (kind === 'videoInput' && spec.inputId !== undefined) next.inputId = spec.inputId === null ? null : R.videoInput(env, spec.inputId).id
  // How it comes on as its slide appears; none (or null) takes it away.
  if (spec.entrance !== undefined) {
    if (spec.entrance === null || spec.entrance === 'none') delete next.entrance
    else if (isLayerEntrance(spec.entrance)) next.entrance = spec.entrance
    else throw new ActionError(`${path}.entrance must be one of none, ${LAYER_ENTRANCES.join(', ')}.`)
  }
  // In a theme, the layer slides' own pictures and videos fit inside (shared/slide-box.ts); false or null takes it off.
  if (spec.slideBox !== undefined) {
    if (spec.slideBox === true) next.slideBox = true
    else if (spec.slideBox === false || spec.slideBox === null) delete next.slideBox
    else throw new ActionError(`${path}.slideBox must be true or false.`)
  }
  // Its Visibility (shared/visibility.ts): shown only while the conditions hold; null is always.
  if (spec.showWhen !== undefined) {
    if (spec.showWhen === null) delete next.showWhen
    else {
      const when = coerceShowWhen(spec.showWhen)
      if (!when) throw new ActionError(`${path}.showWhen must be {match: all|any, conditions: [{box: a text box's name, test: has-text|no-text}]}, or null.`)
      next.showWhen = when
    }
  }

  let natural: { width?: number; height?: number } | undefined
  if (kind === 'image' || kind === 'video') {
    if (spec.assetId !== undefined && spec.assetId !== null) {
      const asset = assetFor(env, spec.assetId, `${path}.assetId`)
      if (asset.kind !== kind) {
        throw new ActionError(`${path}: "${asset.name}" is ${asset.kind === 'image' ? 'a picture' : `a${asset.kind === 'audio' ? 'n audio file' : ' video'}`}; use a ${asset.kind} layer.`)
      }
      next.assetId = asset.id
      next.url = null
      if (spec.name === undefined && !existing) next.name = asset.name.replace(/\.[^.]+$/, '') || next.name
      natural = { width: asset.width, height: asset.height }
    } else if (!existing && !spec.url) {
      throw new ActionError(`${path} needs an assetId: the picture or video it shows (an attachment's assetId, or one from read scope "media").`)
    }
  }

  if (kind === 'timer' && spec.timerId !== undefined) {
    if (spec.timerId === null) delete next.timerId
    else next.timerId = timerFor(env, spec.timerId, `${path}.timerId`)
  }
  if (kind === 'text' || kind === 'timer') {
    if (spec.style !== undefined) next.style = mergeStyle((base.style as TextStyle) ?? defaultTextStyle(), spec.style, `${path}.style`)
  }
  if (kind === 'text' && spec.scroll !== undefined) {
    const scroll = scrollFrom(spec.scroll, (base.scroll as TextScroll | null | undefined) ?? null, `${path}.scroll`)
    if (scroll) next.scroll = scroll
    else delete next.scroll
  }

  const currentRect = (base.rect as Rect) ?? centredOn(page, 960, 540)
  if (spec.rect !== undefined || spec.position !== undefined || spec.size !== undefined) {
    // A new size keeps the box where it was unless a position says otherwise.
    const sized = placeRect(
      { rect: spec.rect, position: spec.position, size: spec.size, margin: spec.margin },
      kind === 'text' || kind === 'timer' ? 'text' : 'media',
      currentRect,
      natural,
      page
    )
    next.rect =
      spec.rect === undefined && spec.position === undefined && existing
        ? { x: currentRect.x, y: currentRect.y, w: sized.w, h: sized.h }
        : sized
  } else if (!existing && natural?.width && natural?.height) {
    // A picture with no size given keeps its proportions in the starter box.
    const box = currentRect
    const scale = Math.min(box.w / natural.width, box.h / natural.height)
    next.rect = centredOn(page, natural.width * scale, natural.height * scale)
  }

  if (spec.id !== undefined && !existing && typeof spec.id === 'string' && spec.id.trim()) next.id = spec.id.trim()
  const layer = coerceLayer(next)
  if (!layer) throw new ActionError(`${path} could not be made into a layer.`)
  return layer
}

/* --------------------------------------------------------------- slides */

const SLIDE_KEYS = ['text', 'title', 'group', 'notes', 'background', 'layers', 'transition', 'actions', 'textStyle']

/**
 * A slide from a description. Words alone make the app's own text slide (the
 * one New slide makes); `layers` adds or replaces what is on it. `page` is
 * the size of the presentation it goes in.
 */
export const buildSlide = (spec: unknown, env: ActionEnv, path = 'slide', page: SlideCanvas = CANVAS): Slide => {
  if (typeof spec === 'string') spec = { text: spec }
  if (!isRecord(spec)) throw new ActionError(`${path} must be an object (or just the words of the slide).`)
  const unknown = Object.keys(spec).filter((k) => !SLIDE_KEYS.includes(k))
  if (unknown.length) throw new ActionError(`${path} has ${unknown.join(', ')}; a slide takes: ${SLIDE_KEYS.join(', ')}.`)

  const text = typeof spec.text === 'string' ? spec.text : ''
  const layers = Array.isArray(spec.layers) ? spec.layers : spec.layers === undefined ? [] : null
  if (layers === null) throw new ActionError(`${path}.layers must be a list of layers.`)

  const slide = resizeSlide(
    text || layers.length === 0 ? textSlide(text) : { id: makeId(), kind: 'text', background: { type: 'none', value: '' }, transition: { kind: 'fade', duration: 220 }, layers: [] },
    page
  )
  if (text && spec.textStyle !== undefined) {
    const primary = slide.layers[0]
    if (primary?.kind === 'text') primary.style = mergeStyle(primary.style, spec.textStyle, `${path}.textStyle`)
  }
  layers.forEach((layer, i) => slide.layers.push(buildLayer(layer, env, undefined, `${path}.layers[${i}]`, page)))
  if (spec.background !== undefined) slide.background = buildBackground(spec.background, env, `${path}.background`)
  if (typeof spec.title === 'string') slide.title = spec.title
  if (typeof spec.group === 'string' && spec.group.trim()) slide.group = spec.group.trim()
  if (typeof spec.notes === 'string') slide.notes = spec.notes
  if (spec.transition !== undefined) slide.transition = buildTransition(spec.transition, `${path}.transition`)
  const out = coerceSlide(slide)
  if (!out) throw new ActionError(`${path} could not be made into a slide.`)
  return out
}

export const TRANSITIONS = ['none', 'fade', 'slide', 'zoom'] as const

export const buildTransition = (spec: unknown, path: string): Slide['transition'] => {
  if (typeof spec === 'string') spec = { kind: spec }
  if (!isRecord(spec) || !(TRANSITIONS as readonly unknown[]).includes(spec.kind)) {
    throw new ActionError(`${path} must be {kind: ${TRANSITIONS.join('|')}, duration (ms)}.`)
  }
  const duration = finite(spec.duration) ?? 220
  return { kind: spec.kind as Slide['transition']['kind'], duration: Math.max(0, Math.min(10_000, Math.round(duration))) }
}

/** The first text layer of a slide: its words, as the editor treats them. */
export const primaryText = (slide: Slide): Extract<Layer, { kind: 'text' }> | null =>
  (slide.layers.find((l) => l.kind === 'text') as Extract<Layer, { kind: 'text' }> | undefined) ?? null

/** Sets a slide's words, adding the app's own text box when it has none. */
export const withText = (slide: Slide, text: string): Slide => {
  const primary = primaryText(slide)
  if (primary) return { ...slide, layers: slide.layers.map((l) => (l.id === primary.id ? { ...primary, text } : l)) }
  const made = textSlide(text).layers[0]
  return { ...slide, layers: [made, ...slide.layers] }
}

/** A timer, by id or name. */
export const timerFor = (env: ActionEnv, ref: unknown, path: string): string => {
  const timers = env.ctx.services.library?.timers() ?? []
  const key = String(ref ?? '')
  const timer = timers.find((t) => t.id === key) ?? timerNamed(timers, key)
  if (!timer) throw new ActionError(`${path}: there is no timer "${key}". read scope "timer" lists them; left out, it is the Session timer.`)
  return timer.id
}

/* -------------------------------------------------------- slide actions */

export const SLIDE_ACTION_KINDS = [
  'clear',
  'media',
  'prop',
  'message',
  'timer',
  'stage-layout',
  'stage-message',
  'look',
  'audio',
  'video-input',
  'macro',
  'capture',
  'switcher'
] as const

/** Every kind with its fields: the notes of the actions that take them, and the error a wrong one gets. */
export const SLIDE_ACTION_SHAPES =
  'clear {target: all|slide|media|props|messages|videoInput|audio}; media {assetId}; prop {propId, show}; message {messageId, show}; ' +
  'timer {op: start|pause|reset, timerId (left out: the timer of the session running), or op: next (the next session), or op: start with sessionId (that session of the loaded schedule)}; stage-layout {layoutId, outputId (null: every stage screen)}; ' +
  'stage-message {text, null to take it down}; look {lookId}; audio {assetId: an audio file}; video-input {inputId}; macro {macroId}; ' +
  'capture {target: stream|recording, op: start|stop}; switcher {op: cut|preview, source} | {op: auto} (Preview to Program with the transition) | {op: style, style: mix|dip|wipe|dve|sting} | {op: key|dsk, index: from 0, on} | ' +
  '{op: pip, position: topLeft|topRight|bottomLeft|bottomRight|leftHalf|rightHalf, null for off} | {op: super, layout: sideBySide|bigLeft|bigRight|three|four} | ' +
  '{op: player, index: from 0, do: play|pause|restart} | {op: audio, channel, mix: on|afv|off} | {op: macro, index: an ATEM macro} | {op: black, on: the switcher’s fade to black}.'

/** A slide action from a description, with what it points at checked against the library. */
/** Names for what slide actions point at, as the window's menus show them, for the model to read. */
export const actionNamesFor = async (env: ActionEnv): Promise<ActionNames> => {
  const { ctx } = env
  const library = ctx.services.library
  const [looks, outputs] = await Promise.all([
    ctx.invoke('program:looks').then((l) => l.looks, () => []),
    ctx.invoke('program:outputs').catch(() => [])
  ])
  const switcher = ctx.services.stream?.state().switcher
  return {
    asset: (id) => ctx.services.media?.get(id)?.name,
    prop: (id) => library?.getProp(id)?.name,
    message: (id) => library?.getMessage(id)?.name,
    // A session's name is in the loaded schedule; its id is enough to find it there.
    session: (id) => id,
    timer: (id) => library?.timers().find((t) => t.id === id)?.name,
    stageLayout: (id) => library?.getStageLayout(id)?.name,
    output: (id) => outputs.find((o) => o.id === id)?.name,
    look: (id) => looks.find((l) => l.id === id)?.name,
    macro: (id) => library?.getMacro(id)?.name,
    videoInput: (id) => ctx.settings().inputs?.video.find((v) => v.id === id)?.name,
    source: (key) => switcher?.sources.find((s) => s.key === key)?.long,
    channel: (id) => switcher?.audio?.channels.find((c) => c.id === id)?.name,
    atemMacro: (index) => (switcher?.kind === 'atem' ? switcher.macros.find((m) => m.id === String(index))?.name : undefined)
  }
}

export const buildSlideAction = (spec: unknown, env: ActionEnv, path = 'action'): SlideAction => {
  if (!isRecord(spec)) throw new ActionError(`${path} must be an object with a kind (${SLIDE_ACTION_KINDS.join(', ')}).`)
  const raw: Record<string, unknown> = { ...spec }
  const library = env.ctx.services.library
  switch (raw.kind) {
    case 'media': {
      raw.assetId = assetFor(env, raw.assetId, `${path}.assetId`).id
      break
    }
    case 'prop': {
      const id = String(raw.propId ?? '')
      if (!library?.getProp(id)) throw new ActionError(`${path}.propId: there is no prop "${id}". read scope "props" lists them.`)
      if (raw.show === undefined) raw.show = true
      break
    }
    case 'message': {
      const id = String(raw.messageId ?? '')
      if (!library?.getMessage(id)) throw new ActionError(`${path}.messageId: there is no message "${id}". read scope "messages" lists them.`)
      if (raw.show === undefined) raw.show = true
      break
    }
    case 'stage-layout': {
      const id = String(raw.layoutId ?? '')
      if (!library?.getStageLayout(id)) throw new ActionError(`${path}.layoutId: there is no stage layout "${id}". read scope "stage_layouts" lists them.`)
      break
    }
    case 'look': {
      const id = String(raw.lookId ?? '')
      const looks = env.ctx.settings().display.looks ?? []
      const look = looks.find((l) => l.id === id) ?? looks.find((l) => l.name.toLowerCase() === id.toLowerCase())
      if (!look) throw new ActionError(`${path}.lookId: there is no saved look "${id}". read scope "looks" lists them.`)
      raw.lookId = look.id
      break
    }
    case 'timer': {
      if (raw.timerId) {
        if (raw.op === 'next') throw new ActionError(`${path}: next goes on to the next session of the schedule; leave timerId out.`)
        raw.timerId = timerFor(env, raw.timerId, `${path}.timerId`)
        break
      }
      if (raw.sessionId && raw.op === 'start' && env.ctx.services.timer && !env.ctx.services.timer.hasSession(String(raw.sessionId))) {
        throw new ActionError(`${path}.sessionId: the loaded schedule has no session "${String(raw.sessionId)}". Load its schedule first, or read scope "timer".`)
      }
      break
    }
    case 'audio': {
      const asset = assetFor(env, raw.assetId, `${path}.assetId`)
      if (asset.kind !== 'audio') throw new ActionError(`${path}.assetId: “${asset.name}” is not an audio file. read scope "media" (kind: audio) lists them.`)
      raw.assetId = asset.id
      break
    }
    case 'video-input': {
      const ref = String(raw.inputId ?? '')
      const inputs = env.ctx.settings().inputs?.video ?? []
      const input = inputs.find((v) => v.id === ref) ?? inputs.find((v) => v.name.toLowerCase() === ref.toLowerCase())
      if (!input) throw new ActionError(`${path}.inputId: there is no video input "${ref}". read scope "inputs" lists them.`)
      raw.inputId = input.id
      break
    }
    case 'macro': {
      const ref = String(raw.macroId ?? '')
      const macro = library?.getMacro(ref) ?? library?.macros().find((m) => m.name.toLowerCase() === ref.toLowerCase())
      if (!macro) throw new ActionError(`${path}.macroId: there is no macro "${ref}". read scope "macros" lists them.`)
      raw.macroId = macro.id
      break
    }
    case 'switcher': {
      const switcher = env.ctx.services.stream?.state().switcher
      if (raw.op === 'cut' || raw.op === 'preview') {
        const ref = String(raw.source ?? '')
        const sources = switcher?.sources ?? []
        const source = sources.find((s) => s.key === ref) ?? sources.find((s) => s.long.toLowerCase() === ref.toLowerCase() || s.short.toLowerCase() === ref.toLowerCase())
        if (!source) throw new ActionError(`${path}.source: the switcher has no source "${ref}". read scope "live" lists them.`)
        raw.source = source.key
      } else if (raw.op === 'audio') {
        const ref = String(raw.channel ?? '')
        const channels = switcher?.audio?.channels ?? []
        const channel = channels.find((c) => c.id === ref) ?? channels.find((c) => c.name.toLowerCase() === ref.toLowerCase())
        if (!channel) throw new ActionError(`${path}.channel: the switcher has no sound "${ref}". read scope "live" lists them.`)
        raw.channel = channel.id
      } else if (raw.op === 'key' || raw.op === 'dsk' || raw.op === 'player') {
        const has = (raw.op === 'key' ? switcher?.keys : raw.op === 'dsk' ? switcher?.dsks : switcher?.players)?.length ?? 0
        if (typeof raw.index === 'number' && raw.index >= has) throw new ActionError(`${path}.index: the switcher has ${has}, counted from 0.`)
      }
      break
    }
    default:
      break
  }
  const action = coerceSlideAction({ ...raw, id: makeId() })
  if (!action) throw new ActionError(`${path} is not a slide action. Kinds: ${SLIDE_ACTION_SHAPES}`)
  return action
}

/* ------------------------------------------------------------ summaries */

/** A layer in a line or two of JSON: what `read` shows of it. */
export const layerSummary = (layer: Layer): Record<string, unknown> => {
  const out: Record<string, unknown> = { id: layer.id, kind: layer.kind, name: layer.name, rect: layer.rect }
  if (!layer.visible) out.visible = false
  if (layer.opacity !== 1) out.opacity = layer.opacity
  if (layer.showWhen) out.showWhen = layer.showWhen
  if (layer.slideBox) out.slideBox = true
  switch (layer.kind) {
    case 'text':
      out.text = layer.text.length > 300 ? `${layer.text.slice(0, 300)}…` : layer.text
      out.style = { fontFamily: layer.style.fontFamily, fontSize: layer.style.fontSize, fontWeight: layer.style.fontWeight, color: layer.style.color, align: layer.style.align, boxBackground: layer.style.boxBackground }
      if (layer.scroll?.enabled) out.scroll = { direction: layer.scroll.direction, speed: layer.scroll.speed, repeat: layer.scroll.repeat }
      break
    case 'image':
    case 'video':
      out.assetId = layer.assetId
      out.fit = layer.fit
      break
    case 'shape':
      out.shape = layer.shape
      out.fill = layer.fill
      break
    case 'timer':
      if (layer.timerId) out.timerId = layer.timerId
      out.format = layer.format
      if (layer.pulse) out.pulse = true
      break
    case 'icon':
      out.glyph = layer.glyph
      break
    case 'videoInput':
      // Which camera it shows (null: none picked yet).
      out.inputId = layer.inputId
      out.fit = layer.fit
      if (layer.radius) out.radius = layer.radius
      break
    default:
      break
  }
  return out
}

/** The words on a slide, joined. */
export const slideWords = (slide: Slide): string =>
  slide.layers
    .filter((l): l is Extract<Layer, { kind: 'text' }> => l.kind === 'text')
    .map((l) => l.text)
    .join('\n')
    .trim()
