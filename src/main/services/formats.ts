/**
 * The AutoSermon document container.
 *
 * Every `.as*` file is a zip holding `manifest.json`, `payload.json` and an
 * optional `assets/` folder. This module is the only place that reads or writes
 * one: it validates the manifest, coerces the payload into the domain model
 * before anyone trusts it, and re-identifies documents on import so the same
 * file can be imported twice without clobbering existing work.
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open, readFile, rename, stat, unlink, writeFile, type FileHandle } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { crc32, createDeflateRaw, createInflateRaw, inflateRaw } from 'node:zlib'
import { strFromU8 } from 'fflate'
import { CANVAS, HIGHLIGHT_COLOR_WAS, defaultTextStyle, makeId } from '@shared/defaults'
import { coerceScroll } from '@shared/props'
import { coerceDismiss } from '@shared/messages'
import { MEDIA_FITS, coerceCrop, isMediaFit } from '@shared/media-fit'
import { coerceSlideActions } from '@shared/slide-actions'
import { coerceMacro, coerceMacroCollection } from '@shared/macros'
import { coerceAppTimer } from '@shared/timers'
import { coerceGoToNext, goToNextSeconds } from '@shared/go-to-next'
import { isLayerEntrance } from '@shared/entrance'
import { coerceLookMove, coerceMotion } from '@shared/motion'
import { QR_TEXT_MAX } from '@shared/qr'
import { NEXT_THEME_MAX_S } from '@shared/verse-slide'
import { coerceShowWhen as coerceLayerShowWhen } from '@shared/visibility'
import { mainName, normalName } from '@shared/text-slots'
import { itemSize, keptSize, readSize, sizeOf, slidesInSize } from '@shared/sizes'
import { cleanCategoryName, isFixedCategory } from '@shared/theme-categories'
import { AUTO_LIVE_KINDS, SCHEDULE_VERSION, SEGMENT_KINDS as ALL_SEGMENT_KINDS, segmentKind, segmentSings } from '@shared/types'
import { PROPRESENTER_ORIGIN } from './media-use'
import type {
  AutoLiveKind,
  AutoSermonDocKind,
  Background,
  BibleBook,
  BibleDocument,
  BibleTranslation,
  DisplayLayout,
  DocumentManifest,
  Folder,
  Id,
  ItemDocument,
  Layer,
  LayoutRegion,
  MediaAsset,
  Message,
  MessageTheme,
  Playlist,
  PlaylistFolder,
  Prop,
  Rect,
  Schedule,
  SegmentKind,
  ServiceDocument,
  ServiceItem,
  Session,
  Settings,
  Slide,
  SlideCanvas,
  SlideAction,
  StageCondition,
  StageLayout,
  StageObject,
  StageShowWhen,
  TextStyle,
  TextTemplate,
  Theme,
  ThemeCategory,
  ThemeTextSlot,
  Transition
} from '@shared/types'
import { DOC_EXTENSIONS, FOREIGN_EXTENSIONS, PRESENTATION_EXTENSIONS } from '@shared/import-files'

/* ------------------------------------------------------------- constants */

export { DOC_EXTENSIONS, FOREIGN_EXTENSIONS, PRESENTATION_EXTENSIONS }

/** Bumped whenever the container or a payload gains a breaking change. */
export const FORMAT_VERSION = 1

/**
 * The manifest and the payload are each parsed as one string, and V8 stops a
 * string a little past this: a part this big is a mistake or an attack. The
 * media in a document has no limit; it is never held whole.
 */
const MAX_PART_BYTES = 500_000_000

export const DOC_LABELS: Record<AutoSermonDocKind, string> = {
  service: 'AutoSermon playlist',
  item: 'AutoSermon presentation',
  theme: 'AutoSermon theme',
  template: 'AutoSermon template',
  schedule: 'AutoSermon schedule',
  layout: 'AutoSermon display layout',
  bible: 'AutoSermon translation',
  backup: 'AutoSermon backup'
}

const KIND_BY_EXT = Object.entries(DOC_EXTENSIONS).reduce<Record<string, AutoSermonDocKind>>(
  (acc, [kind, ext]) => {
    acc[ext] = kind as AutoSermonDocKind
    return acc
  },
  {}
)

export const ALL_DOC_EXTENSIONS: string[] = Object.values(DOC_EXTENSIONS)

export const extOf = (file: string): string => extname(file).replace(/^\./, '').toLowerCase()

export const kindForFile = (file: string): AutoSermonDocKind | null => KIND_BY_EXT[extOf(file)] ?? null

/* ---------------------------------------------------------------- guards */

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isStr = (v: unknown): v is string => typeof v === 'string'

const str = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb)

const num = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb)

const bool = (v: unknown, fb = false): boolean => (typeof v === 'boolean' ? v : fb)

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const strList = (v: unknown): string[] => arr(v).filter(isStr)

const nullableStr = (v: unknown): string | null => (typeof v === 'string' ? v : null)

const clamp = (n: number, lo: number, hi: number): number => (n < lo ? lo : n > hi ? hi : n)

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fb: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fb

const notNull = <T>(v: T | null): v is T => v !== null

/** Assign only when the incoming value has the right primitive type. */
const setStr = <T, K extends keyof T>(o: Partial<T>, k: K, v: unknown): void => {
  if (typeof v === 'string') o[k] = v as T[K]
}
const setNum = <T, K extends keyof T>(o: Partial<T>, k: K, v: unknown): void => {
  if (typeof v === 'number' && Number.isFinite(v)) o[k] = v as T[K]
}
const setBool = <T, K extends keyof T>(o: Partial<T>, k: K, v: unknown): void => {
  if (typeof v === 'boolean') o[k] = v as T[K]
}
const setEnum = <T, K extends keyof T>(
  o: Partial<T>,
  k: K,
  v: unknown,
  allowed: readonly string[]
): void => {
  if (typeof v === 'string' && allowed.includes(v)) o[k] = v as T[K]
}

/* -------------------------------------------------------------- coercion */

const ALIGNS = ['left', 'center', 'right', 'justify'] as const
const VALIGNS = ['top', 'middle', 'bottom'] as const
const TRANSFORMS = ['none', 'uppercase', 'lowercase', 'capitalize'] as const
const LISTS = ['none', 'bullet', 'number'] as const
const AUTOFITS = ['off', 'both', 'shrink'] as const
/* ProPresenter's five: Scale to Fit, Scale to Fill, Stretch to Fill, Scale + Blur, Custom Fit. */
const FITS = MEDIA_FITS
/*
 * 'none' is a real fill kind, not a missing one.
 *
 * Leaving it out of this list meant a theme saved with no fill came back as
 * an opaque solid, so the program's media layer was covered by the very theme
 * the operator had turned the fill off on.
 */
const BG_TYPES = ['none', 'solid', 'gradient', 'image', 'video'] as const
const LAYER_KINDS = ['text', 'timer', 'html', 'icon', 'shape', 'image', 'video', 'videoInput', 'qr'] as const
const SLIDE_KINDS = ['text', 'timer', 'image', 'video', 'scripture', 'blank'] as const
const SHAPES = ['rectangle', 'rounded', 'circle', 'ellipse', 'triangle', 'star', 'arrow', 'parallelogram'] as const
const TRANSITIONS = ['none', 'fade', 'slide', 'zoom'] as const
const REGION_KINDS = ['scripture', 'reference', 'note', 'timer', 'message'] as const
const MEDIA_KINDS = ['image', 'video', 'audio'] as const
const ITEM_KINDS = ['song', 'presentation', 'scripture', 'media', 'assets'] as const
const PROCESSINGS = ['simple', 'regex', 'javascript', 'ai'] as const
const SPLITS = ['line', 'paragraph', 'sentence', 'everyN'] as const
const PROVIDERS = ['cloud', 'openai', 'anthropic', 'gemini', 'groq', 'ollama'] as const
const VERSE_NUMBERS = ['superscript', 'inline', 'hidden'] as const

const coerceStroke = (v: unknown): { width: number; color: string } | null =>
  isRecord(v) ? { width: num(v.width, 1), color: str(v.color, '#000000') } : null

const coerceShadow = (v: unknown): { x: number; y: number; blur: number; color: string } | null =>
  isRecord(v)
    ? { x: num(v.x), y: num(v.y), blur: num(v.blur, 8), color: str(v.color, 'rgba(0,0,0,.6)') }
    : null

export const coerceTextStyle = (v: unknown): TextStyle => {
  if (!isRecord(v)) return defaultTextStyle()
  const o: Partial<TextStyle> = {}
  setStr(o, 'fontFamily', v.fontFamily)
  if (v.fontSize === null) o.fontSize = null
  else setNum(o, 'fontSize', v.fontSize)
  setNum(o, 'fontWeight', v.fontWeight)
  setBool(o, 'italic', v.italic)
  setBool(o, 'underline', v.underline)
  setBool(o, 'strikethrough', v.strikethrough)
  setStr(o, 'color', v.color)
  setEnum(o, 'align', v.align, ALIGNS)
  setEnum(o, 'verticalAlign', v.verticalAlign, VALIGNS)
  setNum(o, 'lineHeight', v.lineHeight)
  setNum(o, 'letterSpacing', v.letterSpacing)
  setEnum(o, 'textTransform', v.textTransform, TRANSFORMS)
  setEnum(o, 'list', v.list, LISTS)
  setEnum(o, 'autofit', v.autofit, AUTOFITS)
  setNum(o, 'padding', v.padding)
  if (v.boxBackground === null || typeof v.boxBackground === 'string') {
    o.boxBackground = nullableStr(v.boxBackground)
  }
  setNum(o, 'boxOpacity', v.boxOpacity)
  // Square corners are no radius at all, so a style that never had one stays as it was.
  if (typeof v.boxRadius === 'number' && Number.isFinite(v.boxRadius) && v.boxRadius > 0) o.boxRadius = Math.min(1000, v.boxRadius)
  o.stroke = coerceStroke(v.stroke)
  o.shadow = coerceShadow(v.shadow)
  // The old default was nobody's choice: it is read as the default there is now.
  if (v.highlightColor !== HIGHLIGHT_COLOR_WAS) setStr(o, 'highlightColor', v.highlightColor)
  return defaultTextStyle(o)
}

export const coerceBackground = (v: unknown): Background => {
  if (!isRecord(v)) return { type: 'solid', value: '#000000' }
  const bg: Background = {
    type: oneOf(v.type, BG_TYPES, 'solid'),
    value: str(v.value, '#000000')
  }
  if (typeof v.assetId === 'string') bg.assetId = v.assetId
  bg.fit = oneOf(v.fit, FITS, 'cover')
  // Custom Fit's size and place: finite and in range, or not kept at all.
  const crop = coerceCrop(v.crop)
  if (crop) bg.crop = crop
  if (typeof v.loop === 'boolean') bg.loop = v.loop
  if (typeof v.autoplay === 'boolean') bg.autoplay = v.autoplay
  if (typeof v.muted === 'boolean') bg.muted = v.muted
  if (typeof v.dim === 'number') bg.dim = clamp(v.dim, 0, 1)
  return bg
}

const coerceRect = (v: unknown, fb?: Rect): Rect => {
  const base = fb ?? { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height }
  if (!isRecord(v)) return base
  return { x: num(v.x, base.x), y: num(v.y, base.y), w: num(v.w, base.w), h: num(v.h, base.h) }
}

const coerceTransition = (v: unknown): Transition =>
  isRecord(v)
    ? { kind: oneOf(v.kind, TRANSITIONS, 'fade'), duration: clamp(num(v.duration, 220), 0, 10_000) }
    : { kind: 'fade', duration: 220 }

export const coerceLayer = (v: unknown): Layer | null => {
  if (!isRecord(v)) return null
  const kind = oneOf(v.kind, LAYER_KINDS, 'text')
  const base = {
    id: str(v.id) || makeId(),
    name: str(v.name, kind),
    rect: coerceRect(v.rect),
    rotation: num(v.rotation, 0),
    opacity: clamp(num(v.opacity, 1), 0, 1),
    visible: bool(v.visible, true),
    locked: bool(v.locked, false),
    ...(isLayerEntrance(v.entrance) ? { entrance: v.entrance } : {}),
    // Its entrance and exit, only when it has one (shared/motion.ts).
    ...(coerceMotion(v.motion) ? { motion: coerceMotion(v.motion) } : {}),
    ...(coerceShadow(v.shadow) ? { shadow: coerceShadow(v.shadow) } : {}),
    // Its Visibility conditions, only when it has any (shared/visibility.ts).
    ...(coerceLayerShowWhen(v.showWhen) ? { showWhen: coerceLayerShowWhen(v.showWhen) } : {}),
    // A theme's slide box, only when it is one (shared/slide-box.ts). Where a slide is drawn in one (inBox) is never kept.
    ...(v.slideBox === true ? { slideBox: true } : {})
  }
  switch (kind) {
    case 'text': {
      // Kept only when there is a setting to keep, so text that never scrolled stays as it was written.
      const scroll = coerceScroll(v.scroll)
      const highlights = strList(v.highlights)
      const style = coerceTextStyle(v.style)
      // Words highlighted already keep the color they were highlighted in.
      if (highlights.length && isRecord(v.style) && v.style.highlightColor === HIGHLIGHT_COLOR_WAS) style.highlightColor = HIGHLIGHT_COLOR_WAS
      return {
        ...base,
        kind: 'text',
        text: str(v.text),
        style,
        highlights,
        linkedKey: nullableStr(v.linkedKey),
        ...(scroll ? { scroll } : {}),
        // Only while it is hidden: shown by hand, it is no longer the theme's.
        ...(v.themeHidden === true && !base.visible ? { themeHidden: true } : {})
      }
    }
    case 'timer':
      return {
        ...base,
        kind: 'timer',
        ...(nullableStr(v.timerId) ? { timerId: str(v.timerId) } : {}),
        format: oneOf(v.format, ['ms', 'hms', 's'] as const, 'ms'),
        showSessionName: bool(v.showSessionName, false),
        hideWhenInactive: bool(v.hideWhenInactive, false),
        onEnd: oneOf(v.onEnd, ['zero', 'hide'] as const, 'zero'),
        onOverrun: oneOf(v.onOverrun, ['color', 'blink'] as const, 'color'),
        ...(v.pulse === true ? { pulse: true } : {}),
        style: coerceTextStyle(v.style)
      }
    case 'html': {
      const zoom = typeof v.zoom === 'number' && Number.isFinite(v.zoom) ? clamp(v.zoom, 0.001, 1000) : 1
      return { ...base, kind: 'html', html: str(v.html), css: str(v.css), ...(zoom === 1 ? {} : { zoom }) }
    }
    case 'icon':
      return { ...base, kind: 'icon', glyph: str(v.glyph, '★'), color: str(v.color, '#ffffff') }
    case 'videoInput': {
      const crop = coerceCrop(v.crop)
      const stroke = coerceStroke(v.stroke)
      return {
        ...base,
        kind: 'videoInput',
        inputId: nullableStr(v.inputId),
        fit: oneOf(v.fit, ['contain', 'cover', 'fill'] as const, 'cover'),
        radius: num(v.radius, 0),
        ...(stroke ? { stroke } : {}),
        ...(crop ? { crop } : {})
      }
    }
    case 'qr':
      return {
        ...base,
        kind: 'qr',
        text: str(v.text).slice(0, QR_TEXT_MAX),
        color: str(v.color, '#000000'),
        background: v.background === null ? null : str(v.background, '#ffffff'),
        margin: clamp(Math.round(num(v.margin, 1)), 0, 8)
      }
    case 'shape':
      return {
        ...base,
        kind: 'shape',
        shape: oneOf(v.shape, SHAPES, 'rectangle'),
        fill: str(v.fill, '#ffffff'),
        stroke: coerceStroke(v.stroke),
        radius: num(v.radius, 0)
      }
    default: {
      const crop = coerceCrop(v.crop)
      const stroke = coerceStroke(v.stroke)
      return {
        ...base,
        kind,
        assetId: nullableStr(v.assetId),
        url: nullableStr(v.url),
        fit: oneOf(v.fit, FITS, 'contain'),
        ...(crop ? { crop } : {}),
        loop: bool(v.loop, kind === 'video'),
        autoplay: bool(v.autoplay, kind === 'video'),
        muted: bool(v.muted, true),
        radius: num(v.radius, 0),
        ...(stroke ? { stroke } : {})
      }
    }
  }
}

export const coerceSlide = (v: unknown): Slide | null => {
  if (!isRecord(v)) return null
  const slide: Slide = {
    id: str(v.id) || makeId(),
    kind: oneOf(v.kind, SLIDE_KINDS, 'text'),
    background: coerceBackground(v.background),
    layers: arr(v.layers).map(coerceLayer).filter(notNull),
    transition: coerceTransition(v.transition)
  }
  const size = keptSize(readSize(v.size))
  if (size) slide.size = size
  if (typeof v.title === 'string') slide.title = v.title
  if (typeof v.group === 'string') slide.group = v.group
  if (typeof v.notes === 'string') slide.notes = v.notes
  if (isRecord(v.scripture)) {
    slide.scripture = { ref: str(v.scripture.ref), translation: str(v.scripture.translation) }
  }
  if (typeof v.timerSessionId === 'string' || v.timerSessionId === null) {
    slide.timerSessionId = nullableStr(v.timerSessionId)
  }
  // Each one read on its own: one that cannot be read is dropped, and the rest are kept.
  const actions = coerceSlideActions(v.actions)
  if (actions.length > 0) slide.actions = actions
  if (v.disabled === true) slide.disabled = true
  const goToNext = v.goToNext === null ? null : (goToNextSeconds(v.goToNext) ?? undefined)
  if (goToNext !== undefined) slide.goToNext = goToNext
  if (v.ownLook === true) slide.ownLook = true
  return slide
}

export const coerceItem = (v: unknown): ServiceItem | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const slides = arr(v.slides).map(coerceSlide).filter(notNull)
  const size = itemSize({ size: readSize(v.size), slides })
  const item: ServiceItem = {
    id: str(v.id) || makeId(),
    kind: oneOf(v.kind, ITEM_KINDS, 'presentation'),
    name: str(v.name, 'Untitled presentation'),
    color: str(v.color, '#8b9cf5'),
    // Every slide in the presentation's one size, whatever it was made in.
    slides: slidesInSize(slides, size),
    tags: strList(v.tags),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
  const kept = keptSize(size)
  if (kept) item.size = kept
  if (v.kindFrom === 'words') item.kindFrom = 'words'
  if (typeof v.artist === 'string') item.artist = v.artist
  if (typeof v.copyright === 'string') item.copyright = v.copyright
  if (typeof v.ccli === 'string') item.ccli = v.ccli
  if (typeof v.themeId === 'string' || v.themeId === null) item.themeId = nullableStr(v.themeId)
  if (Array.isArray(v.arrangement)) item.arrangement = strList(v.arrangement)
  else if (v.arrangement === null) item.arrangement = null
  const goToNext = coerceGoToNext(v.goToNext)
  if (goToNext) item.goToNext = goToNext
  if (typeof v.folderId === 'string' || v.folderId === null) item.folderId = nullableStr(v.folderId)
  return item
}

/**
 * A prop, or null when it has no slide to paint.
 *
 * A prop is one slide, so a record without one is not a prop that can be
 * repaired: there is nothing in it to put on a screen.
 */
export const coerceProp = (v: unknown): Prop | null => {
  if (!isRecord(v)) return null
  const slide = coerceSlide(v.slide)
  if (!slide) return null
  const now = Date.now()
  return {
    id: str(v.id) || makeId(),
    name: str(v.name).trim() || 'Untitled prop',
    slide,
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
}

/** A message; one with no words at all is still a message the operator can finish. */
export const coerceMessage = (v: unknown): Message | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const values: Record<string, string> = {}
  if (isRecord(v.values)) {
    for (const [key, value] of Object.entries(v.values)) if (typeof value === 'string') values[key] = value.slice(0, 200)
  }
  return {
    id: str(v.id) || makeId(),
    name: str(v.name).trim() || 'Untitled message',
    text: str(v.text).slice(0, 2000),
    themeId: nullableStr(v.themeId),
    dismiss: coerceDismiss(v.dismiss),
    values,
    // Only an explicit true: a message reaches the phone page when someone chose that.
    ...(v.phonePage === true ? { phonePage: true } : {}),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
}

/** A message theme, or null when it has no slide to paint. */
export const coerceMessageTheme = (v: unknown): MessageTheme | null => {
  if (!isRecord(v)) return null
  const slide = coerceSlide(v.slide)
  if (!slide) return null
  const now = Date.now()
  return {
    id: str(v.id) || makeId(),
    name: str(v.name).trim() || 'Untitled message theme',
    slide,
    textLayerId: nullableStr(v.textLayerId),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
}

export const coercePlaylist = (v: unknown): Playlist | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const pl: Playlist = {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled playlist'),
    itemIds: strList(v.itemIds),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
  if (typeof v.date === 'string') pl.date = v.date
  if (typeof v.notes === 'string') pl.notes = v.notes
  if (typeof v.folderId === 'string' && v.folderId) pl.folderId = v.folderId
  if (typeof v.position === 'number' && Number.isFinite(v.position)) pl.position = v.position
  /*
   * Headings, and only the ones still standing in the order.
   *
   * Removing a heading is removing its id from `itemIds`, the same as removing
   * a song, so the record it leaves behind is dropped here rather than being
   * kept forever against a position that no longer exists.
   */
  if (Array.isArray(v.separators)) {
    const inOrder = new Set(pl.itemIds)
    const seps = v.separators
      .filter(isRecord)
      .map((raw) => ({ id: str(raw.id), name: str(raw.name, 'Section') }))
      .filter((sep) => sep.id !== '' && inOrder.has(sep.id))
    if (seps.length) pl.separators = seps
  }
  return pl
}

export const coercePlaylistFolder = (v: unknown): PlaylistFolder | null => {
  if (!isRecord(v)) return null
  const folder: PlaylistFolder = {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled folder'),
    parentId: nullableStr(v.parentId)
  }
  if (typeof v.position === 'number' && Number.isFinite(v.position)) folder.position = v.position
  return folder
}

export const coerceFolder = (v: unknown): Folder | null => {
  if (!isRecord(v)) return null
  return {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled folder'),
    parentId: nullableStr(v.parentId)
  }
}

export const coerceTheme = (v: unknown): Theme | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const theme: Theme = {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled theme'),
    system: bool(v.system, false),
    active: bool(v.active, true),
    background: coerceBackground(v.background),
    textStyle: coerceTextStyle(v.textStyle),
    layers: arr(v.layers).map(coerceLayer).filter(notNull),
    sampleText: str(v.sampleText, 'This is a line of text'),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
  const size = keptSize(readSize(v.size))
  if (size) theme.size = size
  /*
   * Where the theme puts the words, when it says.
   *
   * Absent, a theme leaves the slide where it was authored — which is what
   * every theme did before screens had their own placement, so it cannot be
   * defaulted to anything. Dropped here, the livestream's lower third and the
   * audience screen's upper half would come back centred on the next launch,
   * and the whole difference between the four screens with them.
   */
  if (isRecord(v.textRect)) theme.textRect = coerceRect(v.textRect)
  else if (v.textRect === null) theme.textRect = null
  // How the words look beyond their style: kept when the theme says, absent otherwise (each slide's own).
  if (typeof v.textOpacity === 'number' && Number.isFinite(v.textOpacity)) theme.textOpacity = clamp(v.textOpacity, 0, 1)
  if (typeof v.textRotation === 'number' && Number.isFinite(v.textRotation)) theme.textRotation = v.textRotation
  if (isLayerEntrance(v.textEntrance)) theme.textEntrance = v.textEntrance
  const textMotion = coerceMotion(v.textMotion)
  if (textMotion) theme.textMotion = textMotion
  const textName = str(v.textName).trim().slice(0, 60)
  if (textName) theme.textName = textName
  if (v.textHidden === true) theme.textHidden = true
  if (v.textLocked === true) theme.textLocked = true
  if (v.textRemoved === true) theme.textRemoved = true
  // The theme a reading hands over to, and after how long (shared/verse-slide.ts).
  if (isRecord(v.next) && typeof v.next.themeId === 'string' && v.next.themeId.trim() && v.next.themeId !== theme.id) {
    theme.next = { themeId: v.next.themeId, after: clamp(num(v.next.after, 6), 0, NEXT_THEME_MAX_S) }
  }
  // How the layers it shares with another look move into their places here (shared/motion.ts).
  const move = coerceLookMove(v.move)
  if (move) theme.move = move
  const slots = coerceTextSlots(v.textSlots, theme.textRemoved ? null : mainName(theme))
  if (slots.length > 0) theme.textSlots = slots
  // The category it is filed in (shared/theme-categories.ts); absent, where it started.
  if (typeof v.categoryId === 'string' && v.categoryId.trim() && v.categoryId.length <= 200) theme.categoryId = v.categoryId
  // Its pieces back to front: only keys a theme writes, each once.
  if (Array.isArray(v.stack)) {
    const stack = [...new Set(v.stack.filter((k): k is string => typeof k === 'string' && /^(text|layer):./.test(k)))].slice(0, 500)
    if (stack.length > 0) theme.stack = stack
  }
  return theme
}

/** A category themes are filed in (shared/theme-categories.ts); one with no name is none. */
export const coerceThemeCategory = (v: unknown): ThemeCategory | null => {
  if (!isRecord(v)) return null
  const name = cleanCategoryName(v.name)
  const id = str(v.id).trim()
  if (!name || !id || id.length > 200) return null
  const now = Date.now()
  const category: ThemeCategory = { id, name, createdAt: num(v.createdAt, now), updatedAt: num(v.updatedAt, now) }
  // System and My themes are fixed whatever a file says; no other can claim to be.
  if (isFixedCategory(id)) category.system = true
  return category
}

/**
 * A theme's named text boxes beside its main one (shared/text-slots.ts).
 *
 * Each needs a name, since the name is what a slide's box is matched by; a
 * second box of a name already taken, the main box's included, could never
 * be reached and is dropped.
 */
const coerceTextSlots = (v: unknown, main: string | null): ThemeTextSlot[] => {
  const out: ThemeTextSlot[] = []
  const taken = new Set(main === null ? [] : [normalName(main)])
  for (const raw of arr(v)) {
    if (!isRecord(raw)) continue
    const name = str(raw.name).trim().slice(0, 60)
    if (!name || taken.has(normalName(name))) continue
    taken.add(normalName(name))
    const slot: ThemeTextSlot = {
      id: str(raw.id) || makeId(),
      name,
      style: coerceTextStyle(raw.style),
      rect: isRecord(raw.rect) ? coerceRect(raw.rect) : null,
      sampleText: str(raw.sampleText, name)
    }
    if (typeof raw.opacity === 'number' && Number.isFinite(raw.opacity)) slot.opacity = clamp(raw.opacity, 0, 1)
    if (typeof raw.rotation === 'number' && Number.isFinite(raw.rotation)) slot.rotation = raw.rotation
    if (isLayerEntrance(raw.entrance)) slot.entrance = raw.entrance
    const motion = coerceMotion(raw.motion)
    if (motion) slot.motion = motion
    if (raw.hidden === true) slot.hidden = true
    if (raw.locked === true) slot.locked = true
    out.push(slot)
  }
  return out
}

/** Every segment kind, for validating one off disk. */
const SEGMENT_KINDS: readonly SegmentKind[] = ALL_SEGMENT_KINDS

const coerceSession = (v: unknown): Session | null => {
  if (!isRecord(v)) return null
  const s: Session = {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled session'),
    duration: clamp(num(v.duration, 300), 0, 86_400),
    triggered: bool(v.triggered, false)
  }
  if (typeof v.start === 'string') s.start = v.start
  if (typeof v.minister === 'string') s.minister = v.minister
  if (typeof v.notes === 'string') s.notes = v.notes
  /*
   * What the app should be doing during this item.
   *
   * Left out, every segment of a saved order of service came back as 'other'
   * on the next launch — the director could still time the service and could
   * do nothing else in it, because nothing said which part was praise and
   * which was the sermon. A schedule written before segments existed has no
   * kind, and stays undefined rather than being guessed at here; the importer
   * is where a name is read.
   */
  if (SEGMENT_KINDS.includes(v.kind as SegmentKind)) s.kind = v.kind as SegmentKind
  if (typeof v.triggerItemId === 'string' || v.triggerItemId === null) {
    s.triggerItemId = nullableStr(v.triggerItemId)
  }
  if (typeof v.triggerSlideIndex === 'number') s.triggerSlideIndex = v.triggerSlideIndex
  else if (v.triggerSlideIndex === null) s.triggerSlideIndex = null
  /*
   * What may go live by itself during this item.
   *
   * Absent and empty are different answers and both have to survive: absent
   * means the church's own setting decides, empty means nothing goes up by
   * itself here. So the array's presence is tested rather than run through
   * `arr()`, which turns a missing field into an empty one — the difference
   * between an item that inherits and an item that has been silenced.
   */
  if (typeof v.playlistId === 'string' || v.playlistId === null) {
    s.playlistId = nullableStr(v.playlistId)
  }
  if (typeof v.presentationId === 'string' || v.presentationId === null) {
    s.presentationId = nullableStr(v.presentationId)
  }
  if (Array.isArray(v.autoLive)) {
    s.autoLive = v.autoLive.filter((k): k is AutoLiveKind =>
      AUTO_LIVE_KINDS.some((known) => known.kind === k)
    )
  }
  return s
}

/**
 * Copies of a session, given the type their own names say.
 *
 * Until version 3 a session made with Duplicate kept the original's type
 * whatever it was renamed to, and nothing on the row said so: copies of
 * "Praise & Worship" named Prayer, Word and Closing stayed Songs, with every
 * verse held back through them. Sessions right after one whose own name gives
 * its type, with that type under names that say another, are such copies.
 */
const retypeCopies = (sessions: Session[]): Session[] => {
  let original: SegmentKind | undefined
  return sessions.map((s) => {
    const named = segmentKind(s.name)
    // "Other" on a named part is how a church has the app do nothing in it, so that one is left.
    if (s.kind && s.kind !== 'other' && s.kind === original && named !== original && named !== 'other') return { ...s, kind: named }
    if (s.kind !== original) original = s.kind === named ? s.kind : undefined
    return s
  })
}

export const coerceSchedule = (v: unknown): Schedule | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const version = num(v.version, 1)
  let sessions = arr(v.sessions).map(coerceSession).filter(notNull)
  /*
   * Songs joined Auto live in version 2 (SCHEDULE_VERSION), and the slides of a
   * talk in 3. Before, a session's own list held back verses and notes and
   * never these, so a list written then keeps them going up. "Nothing" was
   * nothing, and stays so.
   */
  if (version < 3) {
    const wentUp = (s: Session): boolean => version < 2 || !segmentSings(s.kind ?? segmentKind(s.name))
    sessions = sessions.map((s) =>
      s.autoLive?.length && !s.autoLive.includes('song') && wentUp(s) ? { ...s, autoLive: ['song', ...s.autoLive] } : s
    )
    sessions = retypeCopies(sessions)
  }
  return {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled schedule'),
    sessions,
    // Absent is the Session timer, null is none.
    ...(v.timerId === null ? { timerId: null } : str(v.timerId) ? { timerId: str(v.timerId) } : {}),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now),
    version: SCHEDULE_VERSION
  }
}

export const coerceTemplate = (v: unknown): TextTemplate | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const sc = isRecord(v.scripture) ? v.scripture : {}
  const tpl: TextTemplate = {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled template'),
    initials: str(v.initials, 'Un').slice(0, 2),
    color: str(v.color, '#4f46e5'),
    processing: oneOf(v.processing, PROCESSINGS, 'simple'),
    simpleSplit: oneOf(v.simpleSplit, SPLITS, 'paragraph'),
    everyN: clamp(num(v.everyN, 2), 1, 40),
    regex: str(v.regex),
    javascript: str(v.javascript),
    aiPrompt: str(v.aiPrompt),
    /*
     * '' means "use my default provider" — the value builtInTemplates ships
     * and the first option the editor offers. It is not in PROVIDERS, so
     * coercing against that list alone rewrote it to 'cloud' on every save
     * and on every load: the option could not be chosen, and the shipped
     * templates lost it on second launch.
     */
    // New templates used to pin 'cloud' by default, so a pin to it is never a
    // choice: it follows the operator's default instead. Cloud AI spends the
    // plan's credits, and an old template must not start doing that on its own.
    aiProvider:
      v.aiProvider === '' || v.aiProvider === 'cloud' ? '' : oneOf<(typeof PROVIDERS)[number] | ''>(v.aiProvider, PROVIDERS, ''),
    aiModel: str(v.aiModel),
    layouts: arr(v.layouts)
      .filter((n): n is number => typeof n === 'number')
      .map((n) => clamp(Math.round(n), 1, 6)),
    scripture: {
      autoLoad: bool(sc.autoLoad, false),
      translation: str(sc.translation, 'KJV'),
      verseNumbers: oneOf(sc.verseNumbers, VERSE_NUMBERS, 'superscript')
    },
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
  if (typeof v.glyph === 'string') tpl.glyph = v.glyph
  return tpl
}

const coerceRegion = (v: unknown): LayoutRegion | null => {
  if (!isRecord(v)) return null
  return {
    kind: oneOf(v.kind, REGION_KINDS, 'scripture'),
    rect: coerceRect(v.rect, { x: 6, y: 30, w: 88, h: 40 }),
    style: coerceTextStyle(v.style),
    visible: bool(v.visible, true)
  }
}

export const coerceLayout = (v: unknown): DisplayLayout | null => {
  if (!isRecord(v)) return null
  return {
    id: str(v.id) || makeId(),
    name: str(v.name, 'Untitled layout'),
    target: oneOf(v.target, ['scripture', 'notes'] as const, 'scripture'),
    preset: oneOf(v.preset, ['lower', 'full', 'custom'] as const, 'custom'),
    background: coerceBackground(v.background),
    regions: arr(v.regions).map(coerceRegion).filter(notNull),
    showTranslationName: bool(v.showTranslationName, true),
    showVerseNumber: bool(v.showVerseNumber, true),
    verseNumberStyle: oneOf(v.verseNumberStyle, VERSE_NUMBERS, 'superscript'),
    fadeOnChange: bool(v.fadeOnChange, true),
    showNoteType: bool(v.showNoteType, false)
  }
}

const STAGE_OBJECT_KINDS = [
  'current-slide',
  'next-slide',
  'current-text',
  'next-text',
  'notes',
  'clock',
  'timer',
  'message',
  'item',
  'group',
  'text',
  'output'
] as const

/** One object of a stage layout of `page`'s size; a kind this build does not know is dropped. */
const coerceStageObject = (v: unknown, page: SlideCanvas): StageObject | null => {
  if (!isRecord(v) || typeof v.kind !== 'string') return null
  if (!(STAGE_OBJECT_KINDS as readonly string[]).includes(v.kind)) return null
  const raw = coerceRect(v.rect, { x: 160, y: 280, w: 1600, h: 520 })
  // On the canvas and big enough to grab: a box off the edge cannot be found again.
  const w = clamp(raw.w, 8, page.width)
  const h = clamp(raw.h, 8, page.height)
  const object: StageObject = {
    id: str(v.id) || makeId(),
    kind: v.kind as StageObject['kind'],
    rect: { x: clamp(raw.x, 0, page.width - w), y: clamp(raw.y, 0, page.height - h), w, h },
    style: coerceTextStyle(v.style),
    visible: bool(v.visible, true)
  }
  if (typeof v.text === 'string') object.text = v.text.slice(0, 2000)
  if (object.kind === 'output') {
    // An id, or none picked yet; an output it names that is gone shows as missing.
    object.outputId = typeof v.outputId === 'string' && v.outputId ? v.outputId : null
    // Absent is on, so only an explicit off is kept.
    if (v.caption === false) object.caption = false
  }
  // The screen a slide picture is drawn as; absent is the first audience screen that is on.
  if ((object.kind === 'current-slide' || object.kind === 'next-slide') && typeof v.outputId === 'string' && v.outputId) {
    object.outputId = v.outputId
  }
  // The box: each only when it says something, so an old layout reads as it was.
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  if (finite(v.rotation)) object.rotation = Math.round((v.rotation % 360) * 10) / 10
  if (finite(v.opacity)) object.opacity = clamp(v.opacity, 0, 1)
  if (v.border === null) object.border = null
  else if (isRecord(v.border)) object.border = { width: clamp(num(v.border.width, 2), 0, 200), color: str(v.border.color, '#ffffff') }
  if (v.boxShadow === null) object.boxShadow = null
  else if (isRecord(v.boxShadow)) {
    object.boxShadow = {
      x: clamp(num(v.boxShadow.x, 0), -500, 500),
      y: clamp(num(v.boxShadow.y, 8), -500, 500),
      blur: clamp(num(v.boxShadow.blur, 24), 0, 500),
      color: str(v.boxShadow.color, 'rgba(0,0,0,.6)')
    }
  }
  if (finite(v.radius)) object.radius = clamp(v.radius, 0, Math.min(page.width, page.height) / 2)
  const showWhen = coerceShowWhen(v.showWhen)
  if (showWhen) object.showWhen = showWhen
  if (object.kind === 'clock' && isRecord(v.clock)) {
    const clock: NonNullable<StageObject['clock']> = {}
    if (v.clock.hours === 12 || v.clock.hours === 24) clock.hours = v.clock.hours
    if (typeof v.clock.seconds === 'boolean') clock.seconds = v.clock.seconds
    object.clock = clock
  }
  if (object.kind === 'timer' && isRecord(v.timer)) {
    const timer: NonNullable<StageObject['timer']> = {}
    if (typeof v.timer.timerId === 'string' && v.timer.timerId) timer.timerId = v.timer.timerId
    if (v.timer.format === 'ms' || v.timer.format === 'hms' || v.timer.format === 's') timer.format = v.timer.format
    if (typeof v.timer.showName === 'boolean') timer.showName = v.timer.showName
    if (typeof v.timer.overrunColor === 'string' && v.timer.overrunColor) timer.overrunColor = v.timer.overrunColor
    object.timer = timer
  }
  // A stage message box's flash: off unless it says on.
  if (object.kind === 'message' && isRecord(v.flash)) {
    object.flash = { on: v.flash.on === true, color: str(v.flash.color).trim() || '#e5484d' }
  }
  return object
}

const CONDITION_SOURCES = ['current-text', 'next-text', 'notes', 'message', 'group', 'timer'] as const

/** "Shown when": the conditions that make sense, and none at all is no condition. */
const coerceShowWhen = (v: unknown): StageShowWhen | null => {
  if (!isRecord(v)) return null
  const conditions: StageCondition[] = []
  for (const raw of arr(v.conditions)) {
    if (!isRecord(raw) || !(CONDITION_SOURCES as readonly unknown[]).includes(raw.source)) continue
    const source = raw.source as StageCondition['source']
    // The timer runs or stops; everything else has words or none.
    const tests = source === 'timer' ? ['running', 'stopped'] : ['has-text', 'no-text']
    if (!tests.includes(raw.test as string)) continue
    conditions.push({
      source,
      test: raw.test as StageCondition['test'],
      // Which timer; without it, the Session timer.
      ...(source === 'timer' && typeof raw.timerId === 'string' && raw.timerId ? { timerId: raw.timerId } : {})
    })
  }
  return conditions.length ? { match: v.match === 'any' ? 'any' : 'all', conditions } : null
}

export const coerceStageLayout = (v: unknown): StageLayout | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const size = readSize(v.size)
  const layout: StageLayout = {
    id: str(v.id) || makeId(),
    name: str(v.name).trim() || 'Untitled layout',
    background: str(v.background).trim() || '#000000',
    objects: arr(v.objects)
      .map((o) => coerceStageObject(o, sizeOf({ size })))
      .filter(notNull),
    createdAt: num(v.createdAt, now),
    updatedAt: num(v.updatedAt, now)
  }
  const kept = keptSize(size)
  if (kept) layout.size = kept
  if (v.system === true) layout.system = true
  return layout
}

export const coerceMediaAsset = (v: unknown): MediaAsset | null => {
  if (!isRecord(v)) return null
  const file = str(v.file)
  const id = str(v.id)
  if (!file || !id) return null
  const asset: MediaAsset = {
    id,
    name: str(v.name, file),
    kind: oneOf(v.kind, MEDIA_KINDS, 'image'),
    file,
    mime: str(v.mime, 'application/octet-stream'),
    size: num(v.size, 0),
    tags: strList(v.tags),
    createdAt: num(v.createdAt, Date.now())
  }
  if (typeof v.folderId === 'string' || v.folderId === null) asset.folderId = nullableStr(v.folderId)
  if (typeof v.order === 'number') asset.order = v.order
  if (typeof v.credit === 'string') asset.credit = v.credit
  if (typeof v.width === 'number') asset.width = v.width
  if (typeof v.height === 'number') asset.height = v.height
  // A length is a number of seconds above nought; anything else is no length at all.
  if (typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration > 0) asset.duration = v.duration
  if (typeof v.thumb === 'string') asset.thumb = v.thumb
  // Only ever true: an absent flag is ordinary media, which is what every older index holds.
  if (v.internal === true) asset.internal = true
  // The dock's Fit menu; absent, or anything that is not a fit, keeps Scale to Fill.
  if (isMediaFit(v.fit)) asset.fit = v.fit
  const crop = coerceCrop(v.crop)
  if (crop) asset.crop = crop
  // A playback copy is only ever a file in the media folder's playback shelf, named for this asset.
  const p = v.playback
  if (isRecord(p) && [p.target, p.width, p.height].every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)) {
    const copy = typeof p.file === 'string' && p.file.startsWith(`playback/${id}-`) && /^playback\/[\w-]+\.mp4$/.test(p.file) ? p.file : null
    asset.playback = { file: copy, target: p.target as number, width: p.width as number, height: p.height as number }
  }
  return asset
}

const coerceBibleTranslation = (v: unknown): BibleTranslation | null => {
  if (!isRecord(v)) return null
  const id = str(v.id).toUpperCase()
  if (!id) return null
  const t: BibleTranslation = {
    id,
    name: str(v.name, id),
    language: str(v.language, 'en'),
    installed: bool(v.installed, true),
    source: oneOf(v.source, ['builtin', 'download', 'import', 'thirdparty'] as const, 'import')
  }
  if (typeof v.size === 'number') t.size = v.size
  if (typeof v.copyright === 'string') t.copyright = v.copyright
  if (typeof v.starred === 'boolean') t.starred = v.starred
  return t
}

const coerceBibleBook = (v: unknown): BibleBook | null => {
  if (!isRecord(v)) return null
  const name = str(v.name)
  if (!name) return null
  return {
    index: num(v.index, 1),
    name,
    abbr: str(v.abbr, name.slice(0, 3)),
    testament: oneOf(v.testament, ['OT', 'NT'] as const, 'OT'),
    chapters: num(v.chapters, 1),
    verseCounts: arr(v.verseCounts).filter((n): n is number => typeof n === 'number')
  }
}

/* ---------------------------------------------------------- payload types */

/** Body of a `.asbak`: every collection plus the settings that produced it. */
export interface BackupPayload {
  savedAt: number
  appVersion: string
  settings: Settings | null
  items: ServiceItem[]
  playlists: Playlist[]
  folders: Folder[]
  themes: Theme[]
  templates: TextTemplate[]
  schedules: Schedule[]
  /**
   * The scripture and AI notes layouts of a backup from before 1.0.14, which
   * a restore makes themes of (shared/scripture-themes.ts). Never written now.
   */
  layouts?: DisplayLayout[]
  /** The categories themes are filed in; absent in older backups, which keep the ones here. */
  themeCategories?: ThemeCategory[]
  media: MediaAsset[]
  /**
   * Media shelves.
   *
   * Optional because backups written before shelves existed do not have it —
   * but it must be here, or a restore silently unfiles every asset a church
   * organised and there is nothing to recover the arrangement from.
   */
  mediaFolders?: Folder[]
  /**
   * Props. Absent in backups written before props existed, which a restore
   * reads as "nothing to say about props" rather than "delete them all".
   */
  props?: Prop[]
  /** Messages and their themes; absent in older backups, read the same way as props. */
  messages?: Message[]
  messageThemes?: MessageTheme[]
  /** Stage layouts; absent in older backups, read the same way as props. */
  stageLayouts?: StageLayout[]
  /** Macros and their collections; absent in older backups, read the same way as props. */
  macros?: import('../../shared/types').Macro[]
  macroCollections?: import('../../shared/types').MacroCollection[]
  /** The timers; absent in older backups, read the same way as props. */
  timers?: import('../../shared/types').AppTimer[]
  /** Playlist folders; absent in older backups, read the same way as props. */
  playlistFolders?: PlaylistFolder[]
}

/** Validated document body, discriminated by the manifest kind. */
export type DocumentBody =
  | { kind: 'service'; service: ServiceDocument }
  | { kind: 'item'; item: ItemDocument }
  | { kind: 'theme'; theme: Theme }
  /**
   * One template, or several.
   *
   * `template` is the original single-template shape and is still read, so a
   * file exported by an older build still imports. `templates` is what
   * "Export all" and "Export selected" write — they offered a count and then
   * saved only the first one.
   */
  | { kind: 'template'; template: TextTemplate; templates?: TextTemplate[] }
  | { kind: 'schedule'; schedule: Schedule }
  | { kind: 'layout'; layout: DisplayLayout }
  | { kind: 'bible'; bible: BibleDocument }
  | { kind: 'backup'; backup: BackupPayload }

/**
 * A media file in a document, read from it only when asked: a backup's
 * videos are taken in one at a time, never all held at once.
 */
export interface DocumentAsset {
  id: Id
  file: string
  mime: string
  /** Bytes once unpacked. */
  size: number
  /** The asset's own flag; undefined for a document written before it existed. */
  internal?: boolean
  /** Its bytes, whole: for a file small enough to hold. */
  read: () => Promise<Uint8Array>
  /** Writes it to `dest` a piece at a time, however large, and gives the SHA-256 of its bytes in hex. */
  unpack: (dest: string) => Promise<string>
}

export interface ReadDocumentResult {
  manifest: DocumentManifest
  body: DocumentBody
  assets: DocumentAsset[]
}

/** Thrown for anything a human needs to read: the message is user-facing. */
export class DocumentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DocumentError'
  }
}

const parsePayload = (kind: AutoSermonDocKind, raw: unknown): DocumentBody => {
  if (!isRecord(raw)) throw new DocumentError('The document body is missing or damaged.')
  switch (kind) {
    case 'service': {
      const playlist = coercePlaylist(raw.playlist)
      if (!playlist) throw new DocumentError('This service file has no playlist.')
      const service: ServiceDocument = {
        playlist,
        items: arr(raw.items).map(coerceItem).filter(notNull),
        themes: arr(raw.themes).map(coerceTheme).filter(notNull)
      }
      const schedule = coerceSchedule(raw.schedule)
      if (schedule) service.schedule = schedule
      return { kind, service }
    }
    case 'item': {
      const item = coerceItem(raw.item)
      if (!item) throw new DocumentError('This item file has no item.')
      return { kind, item: { item, themes: arr(raw.themes).map(coerceTheme).filter(notNull) } }
    }
    case 'theme': {
      const theme = coerceTheme(raw.theme ?? raw)
      if (!theme) throw new DocumentError('This theme file has no theme.')
      return { kind, theme }
    }
    case 'template': {
      // A file may carry a list; older ones carry exactly one.
      const many = arr(raw.templates).map(coerceTemplate).filter(notNull)
      const template = coerceTemplate(raw.template ?? raw) ?? many[0]
      if (!template) throw new DocumentError('This template file has no template.')
      return { kind, template, templates: many.length > 0 ? many : [template] }
    }
    case 'schedule': {
      const schedule = coerceSchedule(raw.schedule ?? raw)
      if (!schedule) throw new DocumentError('This schedule file has no schedule.')
      return { kind, schedule }
    }
    case 'layout': {
      const layout = coerceLayout(raw.layout ?? raw)
      if (!layout) throw new DocumentError('This layout file has no layout.')
      return { kind, layout }
    }
    case 'bible': {
      const translation = coerceBibleTranslation(raw.translation)
      if (!translation) throw new DocumentError('This translation file is damaged.')
      const verses = arr(raw.verses).reduce<BibleDocument['verses']>((acc, row) => {
        if (!isRecord(row)) return acc
        const text = str(row.t)
        if (!text) return acc
        acc.push({ b: num(row.b, 1), c: num(row.c, 1), v: num(row.v, 1), t: text })
        return acc
      }, [])
      if (verses.length === 0) throw new DocumentError('This translation file has no verses.')
      return {
        kind,
        bible: { translation, books: arr(raw.books).map(coerceBibleBook).filter(notNull), verses }
      }
    }
    default: {
      const backup: BackupPayload = {
        savedAt: num(raw.savedAt, Date.now()),
        appVersion: str(raw.appVersion, '0.0.0'),
        settings: isRecord(raw.settings) ? (raw.settings as unknown as Settings) : null,
        items: arr(raw.items).map(coerceItem).filter(notNull),
        playlists: arr(raw.playlists).map(coercePlaylist).filter(notNull),
        folders: arr(raw.folders).map(coerceFolder).filter(notNull),
        themes: arr(raw.themes).map(coerceTheme).filter(notNull),
        templates: arr(raw.templates).map(coerceTemplate).filter(notNull),
        schedules: arr(raw.schedules).map(coerceSchedule).filter(notNull),
        ...(Array.isArray(raw.layouts) && raw.layouts.length > 0 ? { layouts: raw.layouts.map(coerceLayout).filter(notNull) } : {}),
        ...(Array.isArray(raw.themeCategories)
          ? { themeCategories: raw.themeCategories.map(coerceThemeCategory).filter(notNull) }
          : {}),
        media: arr(raw.media).map(coerceMediaAsset).filter(notNull),
        mediaFolders: arr(raw.mediaFolders).map(coerceFolder).filter(notNull),
        ...(Array.isArray(raw.props) ? { props: raw.props.map(coerceProp).filter(notNull) } : {}),
        ...(Array.isArray(raw.messages) ? { messages: raw.messages.map(coerceMessage).filter(notNull) } : {}),
        ...(Array.isArray(raw.messageThemes)
          ? { messageThemes: raw.messageThemes.map(coerceMessageTheme).filter(notNull) }
          : {}),
        ...(Array.isArray(raw.stageLayouts)
          ? { stageLayouts: raw.stageLayouts.map(coerceStageLayout).filter(notNull) }
          : {}),
        ...(Array.isArray(raw.macros) ? { macros: raw.macros.map(coerceMacro).filter(notNull) } : {}),
        ...(Array.isArray(raw.macroCollections)
          ? { macroCollections: raw.macroCollections.map(coerceMacroCollection).filter(notNull) }
          : {}),
        ...(Array.isArray(raw.timers) ? { timers: raw.timers.map(coerceAppTimer).filter(notNull) } : {}),
        ...(Array.isArray(raw.playlistFolders)
          ? { playlistFolders: raw.playlistFolders.map(coercePlaylistFolder).filter(notNull) }
          : {})
      }
      return { kind: 'backup', backup }
    }
  }
}

/* ----------------------------------------------------------- zip archives */

/*
 * A document is read and written a file at a time, never whole. A backup can
 * hold hours of 4K video: reading one into memory to unzip it, as every build
 * up to 1.0.7 did, refused any past 1.2 GB, and a video of 2 GB or more was
 * left out of it without a word. Compressing runs on Node's thread pool, not
 * the main thread. An archive or a file in it past 4 GB takes the Zip64
 * records every unzipper reads; a smaller one is the plain zip 1.0.7 wrote,
 * and 1.0.7 opens it.
 */

const ZIP_LOCAL = 0x04034b50
const ZIP_CENTRAL = 0x02014b50
const ZIP_END = 0x06054b50
const ZIP64_END = 0x06064b50
const ZIP64_LOCATOR = 0x07064b50
/** The Zip64 extra field: sizes and offsets too large for the plain fields. */
const ZIP64_EXTRA = 0x0001
/** The largest size or offset a plain field holds; in a field, it says the value is in the Zip64 one. */
const ZIP32_MAX = 0xffffffff
/** The most entries a plain end record counts. */
const ZIP16_MAX = 0xffff
/** Bit 11 of an entry's flags: its name is UTF-8. */
const ZIP_UTF8 = 0x800
/** How much of a file is read at a time while it goes into or out of an archive. */
const ZIP_CHUNK = 1 << 20
/** A directory past this is not one AutoSermon wrote: under a hundred bytes an entry. */
const MAX_DIRECTORY_BYTES = 64 * 1024 * 1024
/** The most a Buffer holds; a file past this is only ever unpacked to disk. */
const MAX_HELD_BYTES = 2 ** 31 - 1

const inflateRawAsync = promisify(inflateRaw)

/** Thrown for an archive, or a file in it, that cannot be read. */
class ZipError extends Error {}

/** A file a document was to hold that could not be read; the document is written without it. */
class UnreadableFile extends Error {}

interface ZipEntry {
  name: string
  /** 0 stored, 8 deflated; nothing else is read. */
  method: number
  crc: number
  /** Bytes as they are in the archive. */
  packed: number
  /** Bytes once unpacked. */
  size: number
  /** Where its local header starts. */
  header: number
  encrypted: boolean
}

/** Exactly `length` bytes from `at`, however many reads the disk takes. */
const readAt = async (handle: FileHandle, at: number, length: number): Promise<Buffer> => {
  const out = Buffer.alloc(length)
  let got = 0
  while (got < length) {
    const { bytesRead } = await handle.read(out, got, length - got, at + got)
    if (bytesRead <= 0) throw new ZipError('The archive ends early.')
    got += bytesRead
  }
  return out
}

/** Every byte of `data` at `at`, however many writes the disk takes. */
const writeAt = async (handle: FileHandle, at: number, data: Uint8Array): Promise<void> => {
  let done = 0
  while (done < data.length) {
    const { bytesWritten } = await handle.write(data, done, data.length - done, at + done)
    if (bytesWritten <= 0) throw new Error('The disk is full.')
    done += bytesWritten
  }
}

/** A 64-bit size or offset; nothing on a disk is past 2^53. */
const readU64 = (buf: Buffer, at: number): number => {
  const value = buf.readBigUInt64LE(at)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipError('A size in the archive is out of range.')
  return Number(value)
}

/** The extra field `id` among an entry's extra fields, or null. */
const extraField = (extra: Buffer, id: number): Buffer | null => {
  for (let at = 0; at + 4 <= extra.length; ) {
    const length = extra.readUInt16LE(at + 2)
    if (extra.readUInt16LE(at) === id) return extra.subarray(at + 4, Math.min(extra.length, at + 4 + length))
    at += 4 + length
  }
  return null
}

/** The entries an archive's central directory lists, by name; a later one of the same name wins, as it did in fflate. */
const readZipEntries = async (handle: FileHandle, fileSize: number): Promise<Map<string, ZipEntry>> => {
  // The end record is the last 22 bytes, unless a comment of up to 64 KB follows it.
  const tailLength = Math.min(fileSize, 22 + ZIP16_MAX)
  if (tailLength < 22) throw new ZipError('Too short to be an archive.')
  const tailAt = fileSize - tailLength
  const tail = await readAt(handle, tailAt, tailLength)
  let end = -1
  for (let at = tail.length - 22; at >= 0; at -= 1) {
    if (tail.readUInt32LE(at) === ZIP_END && at + 22 + tail.readUInt16LE(at + 20) <= tail.length) {
      end = at
      break
    }
  }
  if (end < 0) throw new ZipError('The archive has no end record.')
  let count = tail.readUInt16LE(end + 10)
  let directorySize = tail.readUInt32LE(end + 12)
  let directoryAt = tail.readUInt32LE(end + 16)
  if (count === ZIP16_MAX || directorySize === ZIP32_MAX || directoryAt === ZIP32_MAX) {
    // Zip64: a locator just before the end record says where the larger end record is.
    const locatorAt = tailAt + end - 20
    const locator = locatorAt >= 0 ? await readAt(handle, locatorAt, 20) : null
    if (locator && locator.readUInt32LE(0) === ZIP64_LOCATOR) {
      const record = await readAt(handle, readU64(locator, 8), 56)
      if (record.readUInt32LE(0) !== ZIP64_END) throw new ZipError('The Zip64 end record is missing.')
      count = readU64(record, 32)
      directorySize = readU64(record, 40)
      directoryAt = readU64(record, 48)
    }
  }
  if (directorySize > MAX_DIRECTORY_BYTES || directoryAt + directorySize > fileSize) {
    throw new ZipError('The archive directory is out of range.')
  }
  const directory = await readAt(handle, directoryAt, directorySize)
  const entries = new Map<string, ZipEntry>()
  let at = 0
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > directory.length || directory.readUInt32LE(at) !== ZIP_CENTRAL) {
      throw new ZipError('The archive directory is damaged.')
    }
    const flags = directory.readUInt16LE(at + 8)
    let packed = directory.readUInt32LE(at + 20)
    let size = directory.readUInt32LE(at + 24)
    const nameLength = directory.readUInt16LE(at + 28)
    const extraLength = directory.readUInt16LE(at + 30)
    const commentLength = directory.readUInt16LE(at + 32)
    let header = directory.readUInt32LE(at + 42)
    const nameAt = at + 46
    const extraAt = nameAt + nameLength
    const next = extraAt + extraLength + commentLength
    if (next > directory.length) throw new ZipError('The archive directory is damaged.')
    const nameBytes = directory.subarray(nameAt, extraAt)
    // Without the UTF-8 flag each byte is one character, which is how fflate read them.
    const name = flags & ZIP_UTF8 ? nameBytes.toString('utf8') : nameBytes.toString('latin1')
    // Each value too large for its field is in the Zip64 field instead, in this order.
    if (size === ZIP32_MAX || packed === ZIP32_MAX || header === ZIP32_MAX) {
      const wide = extraField(directory.subarray(extraAt, extraAt + extraLength), ZIP64_EXTRA)
      if (!wide) throw new ZipError('A Zip64 size is missing.')
      let k = 0
      const take = (): number => {
        if (k + 8 > wide.length) throw new ZipError('A Zip64 size is missing.')
        k += 8
        return readU64(wide, k - 8)
      }
      if (size === ZIP32_MAX) size = take()
      if (packed === ZIP32_MAX) packed = take()
      if (header === ZIP32_MAX) header = take()
    }
    entries.set(name, {
      name,
      method: directory.readUInt16LE(at + 10),
      crc: directory.readUInt32LE(at + 16),
      packed,
      size,
      header,
      encrypted: (flags & 1) !== 0
    })
    at = next
  }
  return entries
}

/** Where an entry's bytes start, past its local header. */
const entryStart = async (handle: FileHandle, entry: ZipEntry): Promise<number> => {
  if (entry.encrypted || (entry.method !== 0 && entry.method !== 8)) {
    throw new ZipError(`${entry.name} uses an unsupported compression method.`)
  }
  const local = await readAt(handle, entry.header, 30)
  if (local.readUInt32LE(0) !== ZIP_LOCAL) throw new ZipError(`The header of ${entry.name} is missing.`)
  return entry.header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
}

/** One entry whole, its checksum checked; never more than `limit` bytes. */
const readZipEntry = async (handle: FileHandle, entry: ZipEntry, limit: number): Promise<Buffer> => {
  if (entry.size > limit || entry.packed > limit) throw new ZipError(`${entry.name} is too large to hold.`)
  const raw = await readAt(handle, await entryStart(handle, entry), entry.packed)
  // The size the directory gives caps the inflating: a few bytes that unpack to gigabytes stop there.
  const data = entry.method === 0 ? raw : await inflateRawAsync(raw, { maxOutputLength: Math.max(1, entry.size) })
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw new ZipError(`${entry.name} is damaged.`)
  return data
}

/** An entry of the archive at `file`, whole. */
const readZipFile = async (file: string, entry: ZipEntry): Promise<Buffer> => {
  const handle = await open(file, 'r')
  try {
    return await readZipEntry(handle, entry, MAX_HELD_BYTES)
  } finally {
    await handle.close()
  }
}

/** Writes an entry of the archive at `file` to `dest` a piece at a time, checked, and gives the SHA-256 of its bytes. */
const unpackZipFile = async (file: string, entry: ZipEntry, dest: string): Promise<string> => {
  const handle = await open(file, 'r')
  let start: number
  try {
    start = await entryStart(handle, entry)
  } finally {
    await handle.close()
  }
  const hash = createHash('sha256')
  let crc = 0
  let size = 0
  if (entry.packed === 0) {
    await writeFile(dest, Buffer.alloc(0))
  } else {
    const tap = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length
        if (size > entry.size) {
          done(new ZipError(`${entry.name} is damaged.`))
          return
        }
        crc = crc32(chunk, crc)
        hash.update(chunk)
        done(null, chunk)
      }
    })
    const input = createReadStream(file, { start, end: start + entry.packed - 1, highWaterMark: ZIP_CHUNK })
    if (entry.method === 8) await pipeline(input, createInflateRaw(), tap, createWriteStream(dest))
    else await pipeline(input, tap, createWriteStream(dest))
  }
  if (size !== entry.size || crc !== entry.crc) throw new ZipError(`${entry.name} is damaged.`)
  return hash.digest('hex')
}

interface ZipRecord {
  name: Buffer
  utf8: boolean
  method: number
  crc: number
  packed: number
  size: number
  header: number
  /** Its local header has the Zip64 field: a file that may pass 4 GB. */
  wide: boolean
}

/** A date as the two 16-bit halves a zip header keeps it in, to the even second. */
const dosStamp = (at: Date): { time: number; date: number } => ({
  time: ((at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1)) & 0xffff,
  date: (((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate()) & 0xffff
})

/**
 * Writes an archive through a file handle a piece at a time. Each entry's
 * header is written first and given its sizes and checksum once the entry
 * is in, so nothing has to be held to be measured first.
 */
export class ZipWriter {
  private at = 0
  private readonly records: ZipRecord[] = []
  private readonly stamp = dosStamp(new Date())

  /** `zip64At`: a size, offset or count from here on takes the Zip64 records. Only a test lowers it. */
  constructor(
    private readonly handle: FileHandle,
    private readonly zip64At = ZIP32_MAX
  ) {}

  /** Bytes in the archive so far. */
  get bytes(): number {
    return this.at
  }

  private async put(data: Uint8Array): Promise<void> {
    await writeAt(this.handle, this.at, data)
    this.at += data.length
  }

  /** Writes an entry's local header, its sizes still to come. */
  private async begin(name: string, method: number, wide: boolean): Promise<ZipRecord> {
    const encoded = Buffer.from(name, 'utf8')
    const record: ZipRecord = {
      name: encoded,
      utf8: encoded.length !== name.length,
      method,
      crc: 0,
      packed: 0,
      size: 0,
      header: this.at,
      wide
    }
    const head = Buffer.alloc(30 + encoded.length + (wide ? 20 : 0))
    head.writeUInt32LE(ZIP_LOCAL, 0)
    head.writeUInt16LE(wide ? 45 : 20, 4)
    head.writeUInt16LE(record.utf8 ? ZIP_UTF8 : 0, 6)
    head.writeUInt16LE(method, 8)
    head.writeUInt16LE(this.stamp.time, 10)
    head.writeUInt16LE(this.stamp.date, 12)
    head.writeUInt16LE(encoded.length, 26)
    head.writeUInt16LE(wide ? 20 : 0, 28)
    encoded.copy(head, 30)
    if (wide) {
      head.writeUInt16LE(ZIP64_EXTRA, 30 + encoded.length)
      head.writeUInt16LE(16, 32 + encoded.length)
    }
    await this.put(head)
    return record
  }

  /** Gives the entry's header its checksum and sizes, and lists it for the directory. */
  private async end(record: ZipRecord): Promise<void> {
    if (!record.wide && (record.size >= ZIP32_MAX || record.packed >= ZIP32_MAX)) {
      throw new Error(`${record.name.toString('utf8')} is too large for the archive.`)
    }
    const fields = Buffer.alloc(12)
    fields.writeUInt32LE(record.crc, 0)
    fields.writeUInt32LE(record.wide ? ZIP32_MAX : record.packed, 4)
    fields.writeUInt32LE(record.wide ? ZIP32_MAX : record.size, 8)
    await writeAt(this.handle, record.header + 14, fields)
    if (record.wide) {
      const sizes = Buffer.alloc(16)
      sizes.writeBigUInt64LE(BigInt(record.size), 0)
      sizes.writeBigUInt64LE(BigInt(record.packed), 8)
      await writeAt(this.handle, record.header + 34 + record.name.length, sizes)
    }
    this.records.push(record)
  }

  /** Adds bytes as they are. */
  async addBytes(name: string, data: Uint8Array): Promise<void> {
    const record = await this.begin(name, 0, data.length >= this.zip64At)
    record.crc = crc32(data)
    record.size = data.length
    record.packed = data.length
    await this.put(data)
    await this.end(record)
  }

  /**
   * Adds `size` bytes of a file on disk as they are (media is compressed
   * already), a piece at a time. A file that cannot be read whole throws
   * UnreadableFile and leaves nothing of itself: what follows overwrites it.
   */
  async addFile(name: string, path: string, size: number): Promise<void> {
    const record = await this.begin(name, 0, size >= this.zip64At)
    if (size > 0) {
      const input = createReadStream(path, { start: 0, end: size - 1, highWaterMark: ZIP_CHUNK })
      const pieces = input[Symbol.asyncIterator]() as AsyncIterator<Buffer>
      try {
        for (;;) {
          let next: IteratorResult<Buffer>
          try {
            next = await pieces.next()
          } catch (err) {
            this.at = record.header
            throw new UnreadableFile((err as Error).message)
          }
          if (next.done) break
          record.crc = crc32(next.value, record.crc)
          record.size += next.value.length
          await this.put(next.value)
        }
      } finally {
        input.destroy()
      }
    }
    if (record.size !== size) {
      this.at = record.header
      throw new UnreadableFile('The file changed while it was read.')
    }
    record.packed = record.size
    await this.end(record)
  }

  /** Adds pieces deflated on the thread pool, as they come. */
  async addDeflated(name: string, pieces: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): Promise<void> {
    const record = await this.begin(name, 8, 0 >= this.zip64At)
    const measure = async function* (source: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
      for await (const piece of source) {
        record.crc = crc32(piece, record.crc)
        record.size += piece.length
        yield piece
      }
    }
    const write = async (packed: AsyncIterable<Buffer>): Promise<void> => {
      for await (const piece of packed) {
        record.packed += piece.length
        await this.put(piece)
      }
    }
    await pipeline(pieces, measure, createDeflateRaw({ level: 6, chunkSize: 64 * 1024 }), write)
    await this.end(record)
  }

  /** Writes the directory and the end records, and cuts off anything after them. */
  async finish(): Promise<void> {
    const directoryAt = this.at
    const parts: Buffer[] = []
    for (const record of this.records) {
      const size = record.size >= this.zip64At
      const packed = record.packed >= this.zip64At
      const header = record.header >= this.zip64At
      const wideLength = (size ? 8 : 0) + (packed ? 8 : 0) + (header ? 8 : 0)
      const extraLength = wideLength > 0 ? 4 + wideLength : 0
      const entry = Buffer.alloc(46 + record.name.length + extraLength)
      const version = wideLength > 0 || record.wide ? 45 : 20
      entry.writeUInt32LE(ZIP_CENTRAL, 0)
      entry.writeUInt16LE(version, 4)
      entry.writeUInt16LE(version, 6)
      entry.writeUInt16LE(record.utf8 ? ZIP_UTF8 : 0, 8)
      entry.writeUInt16LE(record.method, 10)
      entry.writeUInt16LE(this.stamp.time, 12)
      entry.writeUInt16LE(this.stamp.date, 14)
      entry.writeUInt32LE(record.crc, 16)
      entry.writeUInt32LE(packed ? ZIP32_MAX : record.packed, 20)
      entry.writeUInt32LE(size ? ZIP32_MAX : record.size, 24)
      entry.writeUInt16LE(record.name.length, 28)
      entry.writeUInt16LE(extraLength, 30)
      entry.writeUInt32LE(header ? ZIP32_MAX : record.header, 42)
      record.name.copy(entry, 46)
      if (wideLength > 0) {
        let at = 46 + record.name.length
        entry.writeUInt16LE(ZIP64_EXTRA, at)
        entry.writeUInt16LE(wideLength, at + 2)
        at += 4
        for (const [wide, value] of [[size, record.size], [packed, record.packed], [header, record.header]] as const) {
          if (!wide) continue
          entry.writeBigUInt64LE(BigInt(value), at)
          at += 8
        }
      }
      parts.push(entry)
    }
    await this.put(Buffer.concat(parts))
    const directorySize = this.at - directoryAt
    const count = this.records.length
    const many = count >= Math.min(ZIP16_MAX, this.zip64At)
    const far = directoryAt >= this.zip64At
    const long = directorySize >= this.zip64At
    if (many || far || long) {
      const record = Buffer.alloc(56 + 20)
      record.writeUInt32LE(ZIP64_END, 0)
      record.writeBigUInt64LE(44n, 4)
      record.writeUInt16LE(45, 12)
      record.writeUInt16LE(45, 14)
      record.writeBigUInt64LE(BigInt(count), 24)
      record.writeBigUInt64LE(BigInt(count), 32)
      record.writeBigUInt64LE(BigInt(directorySize), 40)
      record.writeBigUInt64LE(BigInt(directoryAt), 48)
      record.writeUInt32LE(ZIP64_LOCATOR, 56)
      record.writeBigUInt64LE(BigInt(this.at), 64)
      record.writeUInt32LE(1, 72)
      await this.put(record)
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(ZIP_END, 0)
    end.writeUInt16LE(many ? ZIP16_MAX : count, 8)
    end.writeUInt16LE(many ? ZIP16_MAX : count, 10)
    end.writeUInt32LE(long ? ZIP32_MAX : directorySize, 12)
    end.writeUInt32LE(far ? ZIP32_MAX : directoryAt, 16)
    await this.put(end)
    // A file that could not be read was written over; anything of it past the end goes.
    await this.handle.truncate(this.at)
  }
}

/**
 * `value` as JSON text in pieces, each array at its top level an element at
 * a time, so a backup's 30 MB of items is never one string.
 *
 * The arrays are copied when this is called, not as they are reached: they
 * are the library's own, and an item deleted or duplicated between two
 * pieces shifted the rest, dropping one from the file or writing one twice.
 */
function jsonPieces(value: unknown): Generator<string> {
  if (!isRecord(value) || typeof value.toJSON === 'function') {
    const whole = JSON.stringify(value) ?? 'null'
    return (function* () {
      yield whole
    })()
  }
  const entries = Object.entries(value).map(([key, entry]) => [key, Array.isArray(entry) ? entry.slice() : entry] as const)
  return (function* () {
    yield '{'
    let first = true
    for (const [key, entry] of entries) {
      // What JSON.stringify leaves out of an object.
      if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') continue
      const head = `${first ? '' : ','}${JSON.stringify(key)}:`
      first = false
      if (!Array.isArray(entry)) {
        yield `${head}${JSON.stringify(entry)}`
        continue
      }
      yield `${head}[`
      for (let i = 0; i < entry.length; i += 1) yield `${i > 0 ? ',' : ''}${JSON.stringify(entry[i]) ?? 'null'}`
      yield ']'
    }
    yield '}'
  })()
}

/** JSON in UTF-8 about a megabyte at a time, letting the main thread go between; its arrays as they are now. */
function jsonBytes(value: unknown): AsyncGenerator<Buffer> {
  const pieces = jsonPieces(value)
  return (async function* () {
    let text = ''
    for (const piece of pieces) {
      text += piece
      if (text.length < WRITE_SLICE_CHARS) continue
      yield Buffer.from(text, 'utf8')
      text = ''
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    if (text) yield Buffer.from(text, 'utf8')
  })()
}

/* ------------------------------------------------------------- read/write */

/** Said of any document whose parts are missing or unreadable. */
const DAMAGED = 'This AutoSermon document is damaged.'

const decodeJson = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(strFromU8(bytes)) as unknown
  } catch {
    throw new DocumentError(DAMAGED)
  }
}

const validateManifest = (raw: unknown): DocumentManifest => {
  if (!isRecord(raw)) throw new DocumentError('This is not an AutoSermon document.')
  if (raw.app !== 'AutoSermon') {
    throw new DocumentError('This file was not created by AutoSermon.')
  }
  const format = num(raw.format, 0)
  if (format < 1) throw new DocumentError(DAMAGED)
  if (format > FORMAT_VERSION) {
    throw new DocumentError(
      'This document was made by a newer version of AutoSermon. Update AutoSermon to open it.'
    )
  }
  const kind = raw.kind
  if (typeof kind !== 'string' || !(kind in DOC_EXTENSIONS)) {
    throw new DocumentError('This kind of AutoSermon document cannot be opened.')
  }
  const manifest: DocumentManifest = {
    app: 'AutoSermon',
    format,
    kind: kind as AutoSermonDocKind,
    version: str(raw.version, '0.0.0'),
    createdAt: num(raw.createdAt, Date.now()),
    assets: arr(raw.assets).reduce<DocumentManifest['assets']>((acc, entry) => {
      if (!isRecord(entry)) return acc
      const id = str(entry.id)
      const file = basename(str(entry.file).replace(/\\/g, '/'))
      if (!id || !file || file === '.' || file === '..') return acc
      const asset: DocumentManifest['assets'][number] = {
        id,
        file,
        mime: str(entry.mime, 'application/octet-stream'),
        size: num(entry.size)
      }
      if (typeof entry.internal === 'boolean') asset.internal = entry.internal
      acc.push(asset)
      return acc
    }, [])
  }
  if (typeof raw.author === 'string') manifest.author = raw.author
  return manifest
}

/**
 * Open a document. Never throws anything but `DocumentError`, and every message
 * is safe to show the operator.
 */
export const readDocument = async (file: string): Promise<ReadDocumentResult> => {
  let handle: FileHandle
  let fileSize: number
  try {
    const info = await stat(file)
    if (!info.isFile()) throw new DocumentError('That path is not a file.')
    fileSize = info.size
    handle = await open(file, 'r')
  } catch (err) {
    if (err instanceof DocumentError) throw err
    throw new DocumentError(`Could not read “${basename(file)}”: ${(err as Error).message}`)
  }

  let entries: Map<string, ZipEntry>
  let manifest: DocumentManifest
  let body: DocumentBody
  try {
    try {
      entries = await readZipEntries(handle, fileSize)
    } catch {
      throw new DocumentError(`“${basename(file)}” is not a readable AutoSermon document.`)
    }

    const manifestEntry = entries.get('manifest.json')
    if (!manifestEntry) throw new DocumentError('This is not an AutoSermon document.')
    manifest = validateManifest(decodeJson(await readPart(handle, manifestEntry)))

    const payloadEntry = entries.get('payload.json')
    if (!payloadEntry) throw new DocumentError(DAMAGED)
    body = parsePayload(manifest.kind, decodeJson(await readPart(handle, payloadEntry)))
  } finally {
    await handle.close().catch(() => undefined)
  }

  // Each file is read from the document only when it is taken in.
  const lazy = (entry: ZipEntry): Pick<DocumentAsset, 'size' | 'read' | 'unpack'> => ({
    size: entry.size,
    read: () => readZipFile(file, entry),
    unpack: (dest) => unpackZipFile(file, entry, dest)
  })

  // Only ever trust the manifest for asset names, and only names — never paths.
  const assets: DocumentAsset[] = []
  const seen = new Set<string>()
  for (const entry of manifest.assets) {
    const data = entries.get(`assets/${entry.file}`)
    if (!data || seen.has(entry.id)) continue
    seen.add(entry.id)
    assets.push({
      id: entry.id,
      file: entry.file,
      mime: entry.mime,
      ...lazy(data),
      ...(typeof entry.internal === 'boolean' ? { internal: entry.internal } : {})
    })
  }
  if (assets.length === 0) {
    for (const [name, data] of entries) {
      if (!name.startsWith('assets/') || name.endsWith('/')) continue
      const short = basename(name)
      if (!short || short.startsWith('.')) continue
      const id = short.replace(/\.[^.]+$/, '')
      if (!id || seen.has(id)) continue
      seen.add(id)
      assets.push({ id, file: short, mime: 'application/octet-stream', ...lazy(data) })
    }
  }

  return { manifest, body, assets }
}

/** The manifest or the payload, whole. */
const readPart = async (handle: FileHandle, entry: ZipEntry): Promise<Uint8Array> => {
  if (entry.size > MAX_PART_BYTES) throw new DocumentError('That document is too large to open.')
  try {
    return await readZipEntry(handle, entry, MAX_PART_BYTES)
  } catch {
    throw new DocumentError(DAMAGED)
  }
}

/** Resolves a media library id to the file bundled into `assets/`; null for an id it does not know. */
export interface AssetBundleSource {
  /** Where the file is on disk: it goes in a piece at a time, however large. */
  locate?: (id: Id) => { file: string; mime: string; path: string; name?: string; internal?: boolean } | null
  /** Its bytes, for a source that has no file on disk. */
  read?: (id: Id) => Promise<{ file: string; mime: string; bytes: Uint8Array; internal?: boolean } | null>
}

export interface WriteDocumentResult {
  path: string
  assets: number
  bytes: number
  /** Names of the files the source knows that could not be read, so are not in the document. */
  missing: string[]
}

/** How often, and how long apart, a rename over a file Windows has open is tried again. */
const RENAME_TRIES = 5
const RENAME_BACKOFF_MS = 60

/**
 * Rename, trying again while Windows refuses.
 *
 * An antivirus scanner or the search indexer can briefly hold a file that
 * was just written, and a rename over it fails with EPERM or EBUSY until it
 * lets go; failing the save there would report a full disk that is not full.
 */
const renameOver = async (from: string, to: string): Promise<void> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (attempt >= RENAME_TRIES || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err
      await new Promise((resolve) => setTimeout(resolve, RENAME_BACKOFF_MS * attempt))
    }
  }
}

/** Write JSON through a temp file so a crash mid-write cannot corrupt it. */
export const writeJsonAtomic = async (file: string, value: unknown): Promise<void> => {
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(value), 'utf8')
  await renameOver(tmp, file)
}

/** About how much JSON is built between writes, so a big collection never holds the main thread for long. */
const WRITE_SLICE_CHARS = 1 << 20

/** Every byte of `text`, however many writes the disk takes. */
const writeAll = async (handle: FileHandle, text: string): Promise<void> => {
  const bytes = Buffer.from(text, 'utf8')
  let at = 0
  while (at < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, at, bytes.length - at)
    if (bytesWritten <= 0) throw new Error('The disk is full.')
    at += bytesWritten
  }
}

/**
 * Write `{ ...head, records: [...] }` atomically, a slice at a time.
 *
 * The same file writeJsonAtomic writes, read back the same way, but the JSON
 * is built about a megabyte at a time with a write between, so a 30 MB items
 * file never holds the main thread (a click, a slide going live) for the
 * 150 ms one JSON.stringify of it takes. It reaches the disk before it takes
 * the old file's place, so a power cut leaves one or the other whole.
 */
export const writeRecordsAtomic = async (file: string, head: Record<string, unknown>, records: readonly unknown[]): Promise<void> => {
  const tmp = `${file}.tmp`
  const handle = await open(tmp, 'w')
  try {
    const top = JSON.stringify(head)
    let chunk = `${top.slice(0, -1)}${top.length > 2 ? ',' : ''}"records":[`
    for (let i = 0; i < records.length; i += 1) {
      chunk += `${i > 0 ? ',' : ''}${JSON.stringify(records[i]) ?? 'null'}`
      if (chunk.length < WRITE_SLICE_CHARS) continue
      await writeAll(handle, chunk)
      chunk = ''
    }
    await writeAll(handle, `${chunk}]}`)
    await handle.datasync()
  } finally {
    await handle.close()
  }
  await renameOver(tmp, file)
}

/* ------------------------------------------------------------ journals */

/**
 * A write-ahead journal beside a JSON file: one header line naming the
 * `savedAt` of the file it follows, then one JSON line per save.
 *
 * A save appends a line of what changed rather than rewriting the file, and
 * the file is rewritten whole now and then (compacted), taking the journal
 * in. The header ties the lines to the one version of the file they follow:
 * after a rewrite by anything else (an older AutoSermon knows nothing of the
 * journal) they no longer apply, and are not replayed over it.
 */
export const JOURNAL_FORMAT = 1

export interface JournalRead {
  /** The `savedAt` of the file the lines follow; null when the header could not be read. */
  base: number | null
  /** Each line after the header that read whole, in order. */
  entries: Record<string, unknown>[]
  bytes: number
  /** False when a line was cut off or damaged: the next save must not follow it on the same file. */
  whole: boolean
}

/** Read a journal; null when there is none. */
export const readJournal = async (file: string): Promise<JournalRead | null> => {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    return { base: null, entries: [], bytes: 0, whole: false }
  }
  const lines = text.split('\n')
  // A save cut off mid-line leaves no newline after it, and is dropped.
  let whole = true
  if (lines.pop()) whole = false
  const parse = (line: string): Record<string, unknown> | null => {
    try {
      const value = JSON.parse(line) as unknown
      return isRecord(value) ? value : null
    } catch {
      return null
    }
  }
  const header = lines.length > 0 ? parse(lines[0]) : null
  const base = header && header.journal === JOURNAL_FORMAT && typeof header.base === 'number' ? header.base : null
  const entries: Record<string, unknown>[] = []
  // A damaged line is skipped, not the ones after it: each line is whole in itself.
  for (const line of lines.slice(1)) {
    if (!line) continue
    const entry = parse(line)
    if (entry) entries.push(entry)
    else whole = false
  }
  return { base, entries, bytes: Buffer.byteLength(text, 'utf8'), whole }
}

/**
 * Appends lines to a journal, each on the disk before the save is done.
 *
 * The file is kept open between saves: opening and closing it each time had
 * a virus scanner read it again on every close.
 */
export class JournalWriter {
  private handle: FileHandle | null = null
  /** The base of the journal open for appending, or null when the next line starts a new one. */
  private base: number | null = null
  /** Bytes in the journal on disk, as far as this writer knows. */
  bytes = 0
  /** Lines after the header: saves the file it follows does not have yet. */
  entries = 0

  constructor(private readonly file: string) {}

  /** Carry on a journal read whole at launch, rather than starting another over it. */
  adopt(base: number, read: JournalRead): void {
    this.base = base
    this.bytes = read.bytes
    this.entries = read.entries.length
  }

  /** Append one line following the file saved at `base`, starting the journal over if it followed another. */
  async append(base: number, entry: unknown): Promise<void> {
    let text = `${JSON.stringify(entry)}\n`
    if (this.base !== base) {
      await this.close()
      // 'w': whatever was there followed another version of the file, and has been taken in or set aside.
      this.handle = await open(this.file, 'w')
      this.base = base
      this.bytes = 0
      this.entries = 0
      text = `${JSON.stringify({ journal: JOURNAL_FORMAT, base })}\n${text}`
    } else if (!this.handle) {
      this.handle = await open(this.file, 'a')
    }
    try {
      await writeAll(this.handle, text)
      await this.handle.datasync()
    } catch (err) {
      // Part of a line may be on the disk: never write after it.
      this.base = null
      await this.close()
      throw err
    }
    this.bytes += Buffer.byteLength(text, 'utf8')
    this.entries += 1
  }

  async close(): Promise<void> {
    const handle = this.handle
    this.handle = null
    if (handle) await handle.close().catch(() => undefined)
  }

  /** The file has taken the journal in: remove it, so nothing replays it. */
  async clear(): Promise<void> {
    await this.close()
    this.base = null
    this.bytes = 0
    this.entries = 0
    try {
      await unlink(this.file)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }
}

export type ReadJsonResult =
  | { ok: true; value: unknown }
  | { ok: false; missing: boolean; error: string }

/** Read JSON without throwing; callers decide what a missing file means. */
export const readJsonFile = async (file: string): Promise<ReadJsonResult> => {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { ok: false, missing: code === 'ENOENT', error: (err as Error).message }
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch (err) {
    return { ok: false, missing: false, error: (err as Error).message }
  }
}

/**
 * Write a document. Referenced media is pulled through `source` and stored
 * uncompressed (it is already compressed) next to the JSON payload.
 *
 * It is written a file at a time beside the target and takes its place once
 * it is on the disk, so a crash part-way leaves the file that was there.
 * A file the source knows but cannot read is left out and named in
 * `missing`, never dropped without a word.
 */
export const writeDocument = async (
  file: string,
  kind: AutoSermonDocKind,
  payload: unknown,
  assetIds: Id[] = [],
  source?: AssetBundleSource,
  meta: { version?: string; author?: string } = {}
): Promise<WriteDocumentResult> => {
  const manifest: DocumentManifest = {
    app: 'AutoSermon',
    format: FORMAT_VERSION,
    kind,
    version: meta.version ?? '0.0.0',
    createdAt: Date.now(),
    assets: []
  }
  if (meta.author) manifest.author = meta.author
  const missing: string[] = []

  const tmp = `${file}.tmp`
  const handle = await open(tmp, 'w')
  let bytes: number
  try {
    const zip = new ZipWriter(handle)
    for (const id of source ? new Set(assetIds) : []) {
      if (!id || !source) continue
      // Written either way, so a reader can tell "ordinary media" from "a document too old to say".
      const listed = (found: { file: string; mime: string; internal?: boolean }, size: number): void => {
        manifest.assets.push({ id, file: nameOf(found.file, id), mime: found.mime, size, internal: found.internal === true })
      }
      const located = source.locate?.(id)
      if (located) {
        const info = await stat(located.path).catch(() => null)
        try {
          if (!info?.isFile()) throw new UnreadableFile('The file is not there.')
          await zip.addFile(`assets/${nameOf(located.file, id)}`, located.path, info.size)
          listed(located, info.size)
        } catch (err) {
          // A disk that will not take the document fails it; a file that cannot be read is named.
          if (!(err instanceof UnreadableFile)) throw err
          missing.push(located.name || located.file)
        }
        continue
      }
      const found = (await source.read?.(id)) ?? null
      if (!found) continue
      await zip.addBytes(`assets/${nameOf(found.file, id)}`, found.bytes)
      listed(found, found.bytes.byteLength)
    }
    await zip.addDeflated('manifest.json', [Buffer.from(JSON.stringify(manifest, null, 2), 'utf8')])
    await zip.addDeflated('payload.json', jsonBytes(payload))
    await zip.finish()
    await handle.datasync()
    bytes = zip.bytes
  } catch (err) {
    await handle.close().catch(() => undefined)
    await unlink(tmp).catch(() => undefined)
    throw err
  }
  await handle.close()
  await renameOver(tmp, file)
  return { path: file, assets: manifest.assets.length, bytes, missing }
}

/** The name a media file has in `assets/`: its own, never a path. */
const nameOf = (file: string, id: Id): string => basename(file.replace(/\\/g, '/')) || `${id}.bin`

/* -------------------------------------------------------------- re-idding */

export interface Remap {
  /** Mint a new id for `oldId` (idempotent). */
  assign: (oldId: Id) => Id
  /** Record a mapping decided elsewhere (e.g. a deduped media import). */
  keep: (oldId: Id, newId: Id) => void
  /** The mapped id, or null when this id was never seen. */
  lookup: (oldId: Id | null | undefined) => Id | null
  /**
   * Mapped id, else the original when it still resolves in the destination
   * library, else null.
   */
  resolve: (oldId: Id | null | undefined, existsLocally?: (id: Id) => boolean) => Id | null
  size: () => number
}

export const createRemap = (): Remap => {
  const map = new Map<Id, Id>()
  return {
    assign: (oldId) => {
      const existing = map.get(oldId)
      if (existing) return existing
      const next = makeId()
      map.set(oldId, next)
      return next
    },
    keep: (oldId, newId) => {
      map.set(oldId, newId)
    },
    lookup: (oldId) => (typeof oldId === 'string' ? map.get(oldId) ?? null : null),
    resolve: (oldId, existsLocally) => {
      if (typeof oldId !== 'string' || !oldId) return null
      const mapped = map.get(oldId)
      if (mapped) return mapped
      return existsLocally?.(oldId) ? oldId : null
    },
    size: () => map.size
  }
}

export interface ImportContext {
  remap: Remap
  /** The destination already ships a built-in with this id (theme/template/layout). */
  isBuiltIn: (id: Id) => boolean
  /** The destination media library already holds this asset id. */
  hasAsset: (id: Id) => boolean
  /**
   * The destination has a folder, or an item, of this id: a reference to one
   * that did not come with the file keeps pointing at it. Left out for the
   * app's own documents, whose folders and items travel with them or not at all.
   */
  hasFolder?: (id: Id) => boolean
  hasItem?: (id: Id) => boolean
  /** The same, for a timer session a slide links to. */
  hasSession?: (id: Id) => boolean
  /**
   * The destination has an item synced from this ProPresenter presentation
   * (the key of an origin tag). An item coming in keeps its tag only when it
   * has not: the sync then takes it over rather than making another copy.
   * Left out, every origin tag goes.
   */
  hasOrigin?: (key: string) => boolean
}

const remapBackgroundAsset = (bg: Background, ctx: ImportContext): void => {
  if (bg.assetId === undefined) return
  const next = ctx.remap.resolve(bg.assetId, ctx.hasAsset)
  if (next) bg.assetId = next
  else {
    delete bg.assetId
    if (bg.type === 'image' || bg.type === 'video') {
      bg.type = 'solid'
      bg.value = bg.value.startsWith('#') ? bg.value : '#000000'
    }
  }
}

const remapSlideRefs = (slide: Slide, ctx: ImportContext): void => {
  remapBackgroundAsset(slide.background, ctx)
  for (const layer of slide.layers) {
    if (layer.kind === 'image' || layer.kind === 'video') {
      layer.assetId = ctx.remap.resolve(layer.assetId, ctx.hasAsset)
    }
  }
  if (slide.timerSessionId) {
    slide.timerSessionId = ctx.remap.resolve(slide.timerSessionId, ctx.hasSession)
  }
  /*
   * A media or audio action follows its file to whatever id it has here, and
   * goes when the file did not come. Everything else an action names — a prop,
   * a message, a session, a stage layout — keeps its id: the same library
   * still has it, and on another computer the action is skipped when it runs.
   */
  if (slide.actions) {
    const actions = slide.actions.flatMap((a): SlideAction[] => {
      if (a.kind === 'media' || a.kind === 'audio') {
        const assetId = ctx.remap.resolve(a.assetId, ctx.hasAsset)
        return assetId ? [{ ...a, assetId }] : []
      }
      if (a.kind === 'timer' && a.sessionId) return [{ ...a, sessionId: ctx.remap.lookup(a.sessionId) ?? a.sessionId }]
      return [a]
    })
    if (actions.length > 0) slide.actions = actions
    else delete slide.actions
  }
}

/**
 * A copy of a synced ProPresenter item is the church's own, not the sync's:
 * with the origin tag kept, the next sync took the copy for the presentation,
 * put it back as ProPresenter has it, and left the original behind for good.
 */
export const withoutOrigin = (tags: string[]): string[] => tags.filter((tag) => !tag.startsWith(PROPRESENTER_ORIGIN))

/** The presentation an origin tag names: what is before the revision after its last colon. */
const originKey = (tag: string): string => {
  const rest = tag.slice(PROPRESENTER_ORIGIN.length)
  const at = rest.lastIndexOf(':')
  return at > 0 ? rest.slice(0, at) : rest
}

/** The presentations these items were synced from, for `ImportContext.hasOrigin`. */
export const originKeys = (items: readonly ServiceItem[]): Set<string> => {
  const keys = new Set<string>()
  for (const item of items) {
    for (const tag of item.tags) if (tag.startsWith(PROPRESENTER_ORIGIN)) keys.add(originKey(tag))
  }
  return keys
}

/** Assign fresh ids to items, slides and layers, then fix every reference. */
export const reidItems = (items: ServiceItem[], ctx: ImportContext): ServiceItem[] => {
  const clones = items.map((item) => structuredClone(item))
  const { hasOrigin } = ctx
  for (const item of clones) {
    item.id = ctx.remap.assign(item.id)
    // A song this library already syncs is a copy here; one it has not, as on a new computer, stays the sync's.
    item.tags = hasOrigin
      ? item.tags.filter((tag) => !tag.startsWith(PROPRESENTER_ORIGIN) || !hasOrigin(originKey(tag)))
      : withoutOrigin(item.tags)
    for (const slide of item.slides) {
      slide.id = ctx.remap.assign(slide.id)
      for (const layer of slide.layers) layer.id = ctx.remap.assign(layer.id)
    }
  }
  return clones
}

export const relinkItems = (items: ServiceItem[], ctx: ImportContext): void => {
  for (const item of items) {
    item.themeId = ctx.remap.resolve(item.themeId, ctx.isBuiltIn)
    if (item.arrangement) {
      item.arrangement = item.arrangement
        .map((id) => ctx.remap.lookup(id))
        .filter((id): id is Id => id !== null)
    }
    item.folderId = ctx.remap.resolve(item.folderId, ctx.hasFolder)
    for (const slide of item.slides) remapSlideRefs(slide, ctx)
  }
}

/** Built-in themes keep their id so imports do not clone the starter pack. */
export const reidThemes = (themes: Theme[], ctx: ImportContext): Theme[] => {
  const created: Theme[] = []
  for (const raw of themes) {
    if (ctx.isBuiltIn(raw.id)) {
      ctx.remap.keep(raw.id, raw.id)
      continue
    }
    const theme = structuredClone(raw)
    theme.id = ctx.remap.assign(theme.id)
    theme.system = false
    // Its layers get new ids here, so its stack names them by the new ones.
    const renamed = new Map<string, string>()
    for (const layer of theme.layers) {
      const was = layer.id
      layer.id = ctx.remap.assign(layer.id)
      renamed.set(`layer:${was}`, `layer:${layer.id}`)
    }
    if (theme.stack) theme.stack = theme.stack.map((k) => renamed.get(k) ?? k)
    remapBackgroundAsset(theme.background, ctx)
    for (const layer of theme.layers) {
      if (layer.kind === 'image' || layer.kind === 'video') {
        layer.assetId = ctx.remap.resolve(layer.assetId, ctx.hasAsset)
      }
    }
    created.push(theme)
  }
  return created
}

export const reidPlaylist = (playlist: Playlist, ctx: ImportContext): Playlist => {
  const next = structuredClone(playlist)
  next.id = ctx.remap.assign(next.id)
  // A heading rides in the running order under its own id, so it needs an id
  // in the new library before the order is rewritten — or the filter below,
  // which drops ids nothing was imported for, would drop every heading.
  for (const sep of next.separators ?? []) sep.id = ctx.remap.assign(sep.id)
  next.itemIds = next.itemIds.map((id) => ctx.remap.lookup(id)).filter((id): id is Id => id !== null)
  return next
}

export const reidSchedule = (schedule: Schedule, ctx: ImportContext): Schedule => {
  const next = structuredClone(schedule)
  next.id = ctx.remap.assign(next.id)
  for (const session of next.sessions) {
    session.id = ctx.remap.assign(session.id)
    session.triggerItemId = ctx.remap.resolve(session.triggerItemId, ctx.hasItem)
    if (!session.triggerItemId) session.triggerSlideIndex = null
    session.triggered = false
  }
  return next
}

export const reidTemplate = (template: TextTemplate, ctx: ImportContext): TextTemplate | null => {
  if (ctx.isBuiltIn(template.id)) {
    ctx.remap.keep(template.id, template.id)
    return null
  }
  const next = structuredClone(template)
  next.id = ctx.remap.assign(next.id)
  return next
}

export const reidLayout = (layout: DisplayLayout, ctx: ImportContext): DisplayLayout | null => {
  if (ctx.isBuiltIn(layout.id)) {
    ctx.remap.keep(layout.id, layout.id)
    return null
  }
  const next = structuredClone(layout)
  next.id = ctx.remap.assign(next.id)
  remapBackgroundAsset(next.background, ctx)
  return next
}

export const reidFolders = (folders: Folder[], ctx: ImportContext): Folder[] => {
  const clones = folders.map((f) => structuredClone(f))
  for (const folder of clones) folder.id = ctx.remap.assign(folder.id)
  for (const folder of clones) folder.parentId = ctx.remap.lookup(folder.parentId)
  return clones
}

/* ------------------------------------------------------- asset collection */

export const collectSlideAssets = (slides: Slide[], into: Set<Id>): void => {
  for (const slide of slides) {
    if (slide.background.assetId) into.add(slide.background.assetId)
    for (const layer of slide.layers) {
      if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) into.add(layer.assetId)
    }
    // A media action's picture, and an audio action's sound, travel with the slide, or the action arrives pointing at nothing.
    for (const action of slide.actions ?? []) {
      if (action.kind === 'media' || action.kind === 'audio') into.add(action.assetId)
    }
  }
}

export const collectItemAssets = (items: ServiceItem[], into: Set<Id>): void => {
  for (const item of items) collectSlideAssets(item.slides, into)
}

export const collectThemeAssets = (themes: Theme[], into: Set<Id>): void => {
  for (const theme of themes) {
    if (theme.background.assetId) into.add(theme.background.assetId)
    for (const layer of theme.layers) {
      if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) into.add(layer.assetId)
    }
  }
}

export const collectLayoutAssets = (layouts: DisplayLayout[], into: Set<Id>): void => {
  for (const layout of layouts) {
    if (layout.background.assetId) into.add(layout.background.assetId)
  }
}
