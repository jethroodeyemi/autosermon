/**
 * Reading a ProPresenter presentation off disk.
 *
 * A .pro file is a bare protobuf message — no header, no magic bytes, no
 * compression. All 3,262 files in the church's library decode with the
 * schema-less reader below, which is why there is no generated code here: the
 * schema ships with ProPresenter and changes between releases, and a reader
 * that only knows the handful of field numbers it needs survives that.
 *
 * The one thing this module exists to get right is slide ORDER. Cues are stored
 * in the file in whatever order ProPresenter last wrote them; the running order
 * lives in the groups, and optionally in a selected arrangement on top of that.
 * Over the 3,219 songs in the library, file order and playing order differ in
 * 2,745 of them — 85%. Reading a .pro by walking field 13 gives you the right
 * words in the wrong order for five songs out of six. The check that settles
 * it: 2,051 songs label three or more cues with a bare slide number, and the
 * order below puts those numbers in sequence for 94.2% of them, against 2.3%
 * for the order the file stores.
 */

import { CANVAS, textSlide } from '@shared/defaults'
import { coerceCrop } from '@shared/media-fit'
import type { MediaCrop, MediaFit, ShapeName, Slide, TextAlign, TextTransform, VerticalAlign } from '@shared/types'
import { canonicalGroup, stripRtf } from '../importers'

/** One field as it came off the wire. */
interface WireField {
  /** 0 varint, 1 fixed64, 2 length-delimited, 5 fixed32. */
  wire: number
  /** The varint's value; zero for every other wire type. */
  value: number
  /** The payload of a fixed or length-delimited field; empty for a varint. */
  bytes: Uint8Array
}

/** A decoded message: field number to the values seen for it, in order. */
type Message = Map<number, WireField[]>

const NO_BYTES = new Uint8Array(0)

/**
 * Decodes one protobuf message without a schema.
 *
 * Every field is kept as its wire type and its raw bytes, so a field this
 * module has never heard of costs one skip and nothing else — which is the
 * whole point, because a .pro written by a newer ProPresenter carries fields
 * that did not exist when this was written.
 *
 * Returns null rather than throwing when the bytes cannot be a message at all:
 * a truncated length, a field number of zero, or one of protobuf's removed
 * group wire types (3 and 4), none of which appear in a real .pro. Callers use
 * that null as "this is not protobuf", so it must never be a partial answer.
 */
export const decodeMessage = (bytes: Uint8Array): Message | null => {
  const out: Message = new Map()
  let at = 0

  const varint = (): number | null => {
    let value = 0
    let shift = 0
    while (at < bytes.length) {
      const byte = bytes[at++]
      // Multiplying rather than shifting: the application header carries
      // 0xffffffff0f, which a << would silently wrap to -1.
      value += (byte & 0x7f) * 2 ** shift
      if ((byte & 0x80) === 0) return value
      shift += 7
      if (shift > 63) return null
    }
    return null
  }

  while (at < bytes.length) {
    const key = varint()
    if (key === null) return null
    const number = Math.floor(key / 8)
    const wire = key % 8
    if (number === 0) return null

    let field: WireField
    if (wire === 0) {
      const value = varint()
      if (value === null) return null
      field = { wire, value, bytes: NO_BYTES }
    } else if (wire === 1 || wire === 5) {
      const width = wire === 1 ? 8 : 4
      if (at + width > bytes.length) return null
      field = { wire, value: 0, bytes: bytes.subarray(at, at + width) }
      at += width
    } else if (wire === 2) {
      const length = varint()
      if (length === null || at + length > bytes.length) return null
      field = { wire, value: 0, bytes: bytes.subarray(at, at + length) }
      at += length
    } else {
      return null
    }

    const seen = out.get(number)
    if (seen) seen.push(field)
    else out.set(number, [field])
  }

  return out
}

const fieldsOf = (message: Message | null, number: number): WireField[] =>
  message?.get(number) ?? []

const firstOf = (message: Message | null, number: number): WireField | null =>
  message?.get(number)?.[0] ?? null

const childOf = (field: WireField | null): Message | null =>
  field ? decodeMessage(field.bytes) : null

/** The submessage at a chain of single-valued fields, or null if any is absent. */
const nested = (message: Message | null, ...numbers: number[]): Message | null => {
  let current = message
  for (const number of numbers) {
    current = childOf(firstOf(current, number))
    if (!current) return null
  }
  return current
}

const textOf = (field: WireField | null): string => {
  if (!field) return ''
  return Buffer.from(field.bytes.buffer, field.bytes.byteOffset, field.bytes.length).toString(
    'utf8'
  )
}

const stringAt = (message: Message | null, number: number): string =>
  textOf(firstOf(message, number))

/** A UUID is always wrapped in its own message with the string at field 1. */
const uuidAt = (message: Message | null, number: number): string =>
  stringAt(childOf(firstOf(message, number)), 1)

const float32 = (field: WireField | null): number => {
  if (!field || field.bytes.length !== 4) return 0
  return new DataView(field.bytes.buffer, field.bytes.byteOffset, 4).getFloat32(0, true)
}

const float64 = (field: WireField | null): number => {
  if (!field || field.bytes.length !== 8) return 0
  return new DataView(field.bytes.buffer, field.bytes.byteOffset, 8).getFloat64(0, true)
}

/* ------------------------------------------------------------------ RTF --- */

/**
 * One slide's RTF, as the lines it shows.
 *
 * The scanner itself is `stripRtf` in the importers, and it stays there
 * because the same routine reads the base64 RTF inside a ProPresenter 5 or 6
 * file; two copies would drift, and this library needs all of what that one
 * already learned. Cocoa breaks a line with a backslash and a literal newline
 * (28,428 across the 3,262 files, against no \par or \line in any file that
 * reads as a presentation; the only 27 sit in the two that do not), writes a
 * break inside a paragraph as \uc0\u8232, hides its curly apostrophes in
 * \'92 cp1252 bytes, and keeps the font and colour tables in ordinary groups
 * that print if you only skip {\* destinations.
 *
 * Blank lines within a slide are dropped. They come from a slide written with
 * two breaks in a row, and an empty string among the lines is a blank row
 * wherever the slide is drawn.
 */
export const rtfToLines = (rtf: string): string[] =>
  stripRtf(rtf)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

/* ----------------------------------------------------------- the reader --- */

/** One text box on a slide, with where it sits so it can be read in order. */
interface Element {
  x: number
  y: number
  lines: string[]
}

/** A slide, in the order a congregation would see it. */
export interface ProSlide {
  /** The cue's UUID. */
  uuid: string
  /**
   * The lines on the slide, top box first.
   *
   * Empty for a slide whose words are baked into an imported image — 13 songs
   * in the library are like that from end to end — and for a genuinely blank
   * slide: 167 of the library's 34,599. They are kept rather than dropped so
   * that slide numbering stays honest against ProPresenter's own, and so a
   * song does not silently lose the gap somebody put in it. A caller importing
   * lyrics should drop them at the point of import; a caller reporting on a
   * library should count them, because a song that is empty all the way
   * through is a song whose words are in a picture and cannot be searched.
   */
  lines: string[]
  /** "Chorus", "Verse 2"; null when the group is unnamed or called "Group". */
  group: string | null
  /** The group's colour as #rrggbb, or null when it has none. */
  colour: string | null
  /** ProPresenter's own label for the cue. Often a bare slide number. */
  label: string | null
  /**
   * The pictures and videos the cue shows, as the paths it names them by —
   * the Mac or Windows path of the machine that last saved it. An announcement
   * is often nothing else: a flyer, with no words in the file at all.
   */
  media: string[]
  /**
   * How the cue scales each of those files, by the same path, where it says
   * anything but ProPresenter's default (Scale to Fit, which the file leaves
   * out). Absent when no file on the cue is set to anything else.
   */
  fits?: Record<string, ProMediaFit>
  /**
   * The slide as ProPresenter draws it: its objects, where they sit and how
   * they look. Only when the reader is asked for it (see `ReadOptions`).
   */
  design?: ProDesign
  /**
   * The files the cue's media actions play, with the design. ProPresenter puts
   * them on its media layer, behind the slide, where they stay until another
   * replaces them: the purple gradient behind "Sunday Programs" in the
   * church's Announcements is one, not a picture on the slide.
   */
  mediaActions?: string[]
}

/** A media file's scaling on a cue, as this app's fit. */
export interface ProMediaFit {
  fit: MediaFit
  /** With `fit: 'custom'`. */
  crop?: MediaCrop
}

/**
 * A slide as ProPresenter lays it out, in the slide's own units: the
 * presentation's size, which is 1920x1080 for 369 of the 383 slides outside
 * Songs, 1920x600 for the minister videos and the 2026 countdown, and
 * 834.5x1080 for three. The importer keeps that size, and fits one of the
 * usual shape to the usual slide.
 */
export interface ProDesign {
  width: number
  height: number
  /**
   * What ProPresenter paints behind the objects, as CSS: the slide's own
   * background colour when its switch is on (81 slides, all in one PowerPoint
   * import), otherwise the presentation's when that is on (the six lower-third
   * presentations, in keying green), otherwise null.
   */
  background: string | null
  /** The label ProPresenter shows under the slide: "FB Watchword". */
  label: string | null
  /** Back to front. */
  objects: ProObject[]
}

interface ProObjectBase {
  /** Its name in ProPresenter's object list; often empty. */
  name: string
  /** Its box, in the slide's units, before rotation. */
  x: number
  y: number
  w: number
  h: number
  /** Degrees. */
  rotation: number
  /** 0 to 1. */
  opacity: number
  hidden: boolean
}

/** A picture or a video on the slide, in its own box. */
export interface ProMediaObject extends ProObjectBase {
  kind: 'media'
  /** The file, by the path the presentation names it (see `mediaPathOf`). */
  path: string
  video: boolean
  /** How it sits in its box, where that is anything but Scale to Fit. */
  fit: ProMediaFit | null
  /** Its corners' radius, when the object is a rounded rectangle. */
  radius: number
}

/** A text box: its words and how they are set. */
export interface ProTextObject extends ProObjectBase {
  kind: 'text'
  /** Line by line; empty for a box nobody typed in. */
  text: string
  /** Null for words read without their design (see slidesWithMedia). */
  look: ProTextLook | null
  /** The box's own fill, when its switch is on, as CSS. */
  fill: string | null
}

/** A shape that paints something: a filled box, a band, an outline. */
export interface ProShapeObject extends ProObjectBase {
  kind: 'shape'
  shape: ShapeName
  /** CSS colour or gradient; null when only the outline is drawn. */
  fill: string | null
  stroke: { width: number; color: string } | null
  radius: number
}

export type ProObject = ProMediaObject | ProTextObject | ProShapeObject

/** How a text box's words are set, in the slide's units. */
export interface ProTextLook {
  family: string | null
  /** The size of most of the words; null when the file does not say. */
  size: number | null
  weight: number
  italic: boolean
  underline: boolean
  strikethrough: boolean
  color: string | null
  align: TextAlign
  verticalAlign: VerticalAlign
  /** ProPresenter's line height multiple: 1 is single spacing. */
  lineSpacing: number
  /** Extra space between letters. */
  letterSpacing: number
  transform: TextTransform
  /** The box's inner margin. */
  padding: number
  stroke: { width: number; color: string } | null
  shadow: { x: number; y: number; blur: number; color: string } | null
}

export interface ReadOptions {
  /**
   * Read each slide's design too: its objects, their boxes and their looks.
   * For a presentation imported as it was designed; a song is imported as its
   * words, and its 34,529 slides would only pay for a second pass over every
   * RTF they hold.
   */
  design?: boolean
}

export interface ParsedPresentation {
  /** The presentation's name, which is normally also the file name. */
  name: string
  uuid: string
  /** The CCLI title, when the file carries one. */
  title: string | null
  /** The presentation notes an operator typed. */
  notes: string | null
  /** The arrangement that produced this order, when one was selected. */
  arrangement: string | null
  slides: ProSlide[]
}

/** A group of cues, with the running order of its own cues. */
interface Group {
  uuid: string
  name: string | null
  colour: string | null
  cues: string[]
}

const hex = (value: number): string =>
  Math.round(Math.min(1, Math.max(0, value)) * 255)
    .toString(16)
    .padStart(2, '0')

/**
 * A group's colour, as CSS.
 *
 * ProPresenter stores the channels as floats and omits any that is zero, so a
 * pure blue arrives as green and blue only and an absent field means 0, not
 * "unset".
 *
 * A group with no colour is not a group with no colour field. 727 of the
 * library's 4,534 groups have none, but another 2,385 hold opaque white with
 * an alpha of 0 — ProPresenter's way of saying the operator never picked one.
 * Reading those as #ffffff paints half the library's groups white, and there
 * is a group in Stand by John P Kee that is genuinely white with alpha 1, so
 * the alpha is the only thing that separates them.
 */
const colourOf = (group: Message | null): string | null => {
  const colour = childOf(firstOf(group, 3))
  if (!colour || float32(firstOf(colour, 4)) === 0) return null
  return `#${hex(float32(firstOf(colour, 1)))}${hex(float32(firstOf(colour, 2)))}${hex(
    float32(firstOf(colour, 3))
  )}`
}

/**
 * The section name, or null.
 *
 * 3,033 of the library's 4,534 groups are either unnamed or named the literal
 * default "Group", which is ProPresenter's placeholder and not a section
 * anybody sings; only 388 of the 3,219 songs name a section at all. Letting
 * "Group" through would put a meaningless label on nine slides out of ten.
 */
const groupName = (group: Message | null): string | null => {
  const name = stringAt(group, 2).trim()
  if (!name || name.toLowerCase() === 'group') return null
  return name
}

/** The text boxes on one cue's slide, with their positions. */
const elementsOf = (cue: Message): Element[] => {
  const found: Element[] = []

  for (const action of fieldsOf(cue, 10)) {
    const body = decodeMessage(action.bytes)
    // Only the action carrying field 23 is a slide; the other seven action
    // types in the library — 140 actions against the slide's 34,912 — never
    // carry it. That slide action is actions[0] in all 34,912 cues, and this
    // still looks for the field rather than taking index 0, because nothing in
    // the format promises the order and a wrong guess costs the whole slide.
    const slide = childOf(firstOf(body, 23))
    if (!slide) continue

    for (const base of fieldsOf(slide, 2)) {
      const layer = decodeMessage(base.bytes)
      // Field 1 only. Field 2 of this same message is a second RTF, the
      // presenter notes, on 315 cues: the lyrics with performance annotations
      // added, so taking it too would put "(instrumental, hold)" on the wall.
      for (const outer of fieldsOf(layer, 1)) {
        for (const inner of fieldsOf(decodeMessage(outer.bytes), 1)) {
          for (const box of fieldsOf(decodeMessage(inner.bytes), 1)) {
            const element = decodeMessage(box.bytes)
            const rtf = firstOf(nested(element, 13), 5)
            if (!rtf) continue
            const lines = rtfToLines(textOf(rtf))
            if (!lines.length) continue
            const origin = nested(element, 3, 1)
            found.push({
              x: float64(firstOf(origin, 1)),
              y: float64(firstOf(origin, 2)),
              lines
            })
          }
        }
      }
    }
  }

  return found
}

/**
 * One cue's lines, read the way the slide is laid out.
 *
 * A slide can hold several text boxes, and the order they are stored in is not
 * the order they are read in — wrapper order is wrong on 47 of the 87
 * multi-box slides in the library, 23 of the 33 in Songs. Position decides it:
 * down the slide first, then across. The box's own name cannot be used to pick
 * the lyrics out either; "Lyrics" covers 34,470 boxes, but real lyrics also sit
 * under "Content" (31) and under no name at all (748).
 */
const linesOf = (cue: Message): string[] => {
  const elements = elementsOf(cue)
  if (elements.length < 2) return elements[0]?.lines ?? []

  // Two boxes can share an origin exactly — Stand by John P Kee stacks its
  // lyric box and a one-word box at 135,85 on every slide — and the sort being
  // stable is what leaves those in the order the file gives them.
  elements.sort((a, b) => a.y - b.y || a.x - b.x)

  // Some slides carry the same words twice — a "Bible Verse" box and a
  // "Reference" box holding the same word — so a line an earlier box already
  // gave is dropped. Repeats inside one box are kept, because a chorus that
  // sings a line twice is written twice.
  const lines: string[] = []
  const seen = new Set<string>()
  for (const element of elements) {
    for (const line of element.lines) {
      if (!seen.has(line)) lines.push(line)
    }
    for (const line of element.lines) seen.add(line)
  }
  return lines
}

/**
 * The media files a cue names, in the order it names them, once each.
 *
 * Read off the bytes rather than out of the schema: a media action nests its
 * URL several messages down, the nesting differs between a background, a fill
 * and a media cue, and the one thing they share is the file:// URL itself.
 */
const MEDIA_URL = /file:\/\/(\/[^\x00-\x1f"<>]+?\.(?:png|jpe?g|gif|webp|bmp|heic|mp4|m4v|mov|webm))/gi

export const mediaIn = (bytes: Uint8Array | undefined): string[] => {
  if (!bytes) return []
  const out: string[] = []
  for (const m of Buffer.from(bytes).toString('latin1').matchAll(MEDIA_URL)) {
    let path = m[1] ?? ''
    try {
      path = decodeURIComponent(path)
    } catch {
      /* a stray percent sign: the path as written */
    }
    if (!out.includes(path)) out.push(path)
  }
  return out
}

/* ------------------------------------------------------- media scaling --- */

/**
 * ProPresenter's scaling for a media element, read from its drawing
 * properties (field 1 of the image or video properties, fields 5 and 6 of the
 * media element).
 *
 * Field 1 there is the scale behaviour: 0 Scale to Fit, 1 Scale to Fill,
 * 2 Stretch to Fill, 3 Custom. Field 2 is the blur that makes Scale to Fit
 * into Scale + Blur. Field 5 is the file's own size and field 7 the custom
 * bounds, a rectangle in the frame's own coordinates. Across the church's
 * workspace 37 media elements set 1, 2 or 3 and the other ~440 leave the
 * field out — proto3 writes no default — which is Scale to Fit, and is
 * answered with null so the importer keeps its own choice for those.
 */
const mediaFitOf = (media: Message, frame: { w: number; h: number }): ProMediaFit | null => {
  const props = childOf(firstOf(media, 5)) ?? childOf(firstOf(media, 6))
  const drawing = nested(props, 1)
  if (!drawing) return null
  const scale = firstOf(drawing, 1)?.value ?? 0
  const blurred = (firstOf(drawing, 2)?.value ?? 0) !== 0
  if (scale === 0) return blurred ? { fit: 'blur' } : null
  if (scale === 1) return { fit: 'cover' }
  if (scale === 2) return { fit: 'fill' }
  if (scale !== 3) return null

  /*
   * Custom: the bounds, against the size Scale to Fit would give the file in
   * this frame. Ours is a scale of that size and a centre offset in percent of
   * the frame, so it needs no pixel sizes once it is read.
   */
  const natural = nested(drawing, 5)
  const bounds = nested(drawing, 7)
  const nw = float64(firstOf(natural, 1))
  const nh = float64(firstOf(natural, 2))
  const origin = nested(bounds, 1)
  const size = nested(bounds, 2)
  const bw = float64(firstOf(size, 1))
  const bh = float64(firstOf(size, 2))
  if (!(nw > 0 && nh > 0 && bw > 0 && bh > 0 && frame.w > 0 && frame.h > 0)) return { fit: 'custom', crop: { scale: 1, x: 0, y: 0 } }
  const fitted = Math.min(frame.w / nw, frame.h / nh)
  // Four places, and never -0: a picture ProPresenter centred reads as exactly 0, not -7.8e-15.
  const tidy = (n: number): number => Math.round(n * 10_000) / 10_000 || 0
  const crop = coerceCrop({
    scale: tidy((bw / (nw * fitted) + bh / (nh * fitted)) / 2),
    x: tidy(((float64(firstOf(origin, 1)) + bw / 2 - frame.w / 2) / frame.w) * 100),
    y: tidy(((float64(firstOf(origin, 2)) + bh / 2 - frame.h / 2) / frame.h) * 100)
  })
  return { fit: 'custom', crop }
}

/** The scaling of every media file a cue names, by the path mediaIn gives it; only those set to something. */
const mediaFitsOf = (cue: Message): Record<string, ProMediaFit> | undefined => {
  const out: Record<string, ProMediaFit> = {}
  let any = false
  const take = (media: Message | null, frame: { w: number; h: number }): void => {
    if (!media) return
    const url = firstOf(media, 2)
    const [path] = url ? mediaIn(url.bytes) : []
    if (!path) return
    const fit = mediaFitOf(media, frame)
    if (!fit) return
    out[path] = fit
    any = true
  }
  const screen = { w: CANVAS.width, h: CANVAS.height }
  for (const action of fieldsOf(cue, 10)) {
    const body = decodeMessage(action.bytes)
    // A media action: the cue's own background, on the whole screen.
    take(nested(body, 20, 5), screen)
    // A slide's elements whose fill is a picture or a video, in the element's own box.
    const slide = childOf(firstOf(body, 23))
    for (const base of fieldsOf(slide, 2)) {
      for (const outer of fieldsOf(decodeMessage(base.bytes), 1)) {
        for (const inner of fieldsOf(decodeMessage(outer.bytes), 1)) {
          for (const box of fieldsOf(decodeMessage(inner.bytes), 1)) {
            const element = decodeMessage(box.bytes)
            const media = nested(element, 9, 3)
            if (!media) continue
            const extent = nested(element, 3, 2)
            take(media, { w: float64(firstOf(extent, 1)), h: float64(firstOf(extent, 2)) })
          }
        }
      }
    }
  }
  return any ? out : undefined
}

/** The scaling a cue sets, read only when it names media at all: most cues are words alone. */
const fitsFor = (cue: Message, media: string[]): Pick<ProSlide, 'fits'> => {
  if (media.length === 0) return {}
  const fits = mediaFitsOf(cue)
  return fits ? { fits } : {}
}

/* ---------------------------------------------------------- the design --- */

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
const round = (n: number, places = 2): number => Math.round(n * 10 ** places) / 10 ** places || 0

/**
 * A colour message as CSS, or null when it paints nothing.
 *
 * Channels are floats and an absent one is 0, alpha included, which is what
 * keeps a fill nobody set from arriving as a black box: it reads as black with
 * no alpha, and that is no paint at all. Every one of the 34,650 song boxes
 * and 439 others with their fill switched off still carries a colour, most of
 * them ProPresenter's default blue.
 */
const paintOf = (colour: Message | null, alphaScale = 1): string | null => {
  if (!colour) return null
  const [r, g, b] = [1, 2, 3].map((n) => clamp01(float32(firstOf(colour, n))))
  const alpha = clamp01(float32(firstOf(colour, 4)) * alphaScale)
  if (alpha <= 0) return null
  if (alpha >= 1) return `#${hex(r)}${hex(g)}${hex(b)}`
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${round(alpha, 3)})`
}

/**
 * A gradient fill as CSS.
 *
 * ProPresenter's angle runs anticlockwise from left-to-right, CSS's clockwise
 * from bottom-to-top. A stop's empty colour is a clear one: Chosen
 * Generation's panels fade from nothing at 10% to black at 35%.
 */
const gradientOf = (gradient: Message | null): string | null => {
  if (!gradient) return null
  const stops = fieldsOf(gradient, 4)
    .map((field) => decodeMessage(field.bytes))
    .map((stop) => ({ at: clamp01(float64(firstOf(stop, 2))), colour: paintOf(nested(stop, 1)) }))
    .sort((a, b) => a.at - b.at)
  if (!stops.some((stop) => stop.colour)) return null
  if (stops.length === 1) return stops[0]!.colour
  const list = stops.map((stop) => `${stop.colour ?? 'transparent'} ${round(stop.at * 100, 1)}%`).join(', ')
  if ((firstOf(gradient, 1)?.value ?? 0) === 1) return `radial-gradient(circle, ${list})`
  const angle = (((90 - float64(firstOf(gradient, 2))) % 360) + 360) % 360
  return `linear-gradient(${round(angle, 1)}deg, ${list})`
}

/**
 * An object's fill as CSS when its switch is on: a colour or a gradient. A
 * picture is an object of its own, and a background effect (the frosted
 * "Glass Bar" in I am Redeemed) is a blur this app cannot draw, so it paints
 * nothing.
 */
const fillOf = (fill: Message | null): string | null => {
  if ((firstOf(fill, 4)?.value ?? 0) !== 1) return null
  return paintOf(nested(fill, 1)) ?? gradientOf(nested(fill, 2))
}

/** An object's outline, when its switch is on and it has a width and a colour. */
const outlineOf = (stroke: Message | null): { width: number; color: string } | null => {
  if ((firstOf(stroke, 4)?.value ?? 0) !== 1) return null
  const width = float64(firstOf(stroke, 2))
  const color = paintOf(nested(stroke, 3))
  return width > 0 && color ? { width, color } : null
}

/**
 * The shapes ProPresenter draws that this app can, by ProPresenter's number.
 * A custom path — two PowerPoint connectors and freeforms in the workspace —
 * cannot be, and a box standing in for a connector line would be wrong.
 */
const SHAPES: Partial<Record<number, ShapeName>> = {
  0: 'rectangle',
  1: 'rectangle',
  2: 'ellipse',
  3: 'triangle',
  6: 'star',
  9: 'arrow',
  11: 'rounded'
}

const MEDIA_FILE = /\.(?:png|jpe?g|gif|webp|bmp|heic|mp4|m4v|mov|webm)$/i
const VIDEO_FILE = /\.(?:mp4|m4v|mov|webm)$/i

/**
 * The file a media element names.
 *
 * Most carry the saving machine's file:// URL, read as `mediaIn` reads it so
 * the two agree on the path. The nine pictures in Pastor Wumi carry only the
 * path inside the workspace, "Media/Assets/6.jpg", which no URL search sees,
 * and 1.0.2 dropped all nine slides as blanks. That path comes back as it is,
 * and `findMedia` looks for it in the workspace.
 */
const mediaPathOf = (url: Message | null): string | null => {
  const [absolute] = mediaIn(firstOf(url, 1)?.bytes)
  if (absolute) return absolute
  const relative = (stringAt(nested(url, 4), 2) || stringAt(url, 2)).trim()
  return MEDIA_FILE.test(relative) ? relative : null
}

/* RTF, for how the words look rather than what they say. */

/** Groups that hold tables and settings, never words. */
const RTF_TABLES = /\\(?:\*|(?:fonttbl|colortbl|stylesheet|listtable|listoverridetable|info|generator)\b)/y
const RTF_WORD = /\\([a-zA-Z]+)(-?\d+)?[ ]?/y

/** The group opening at `from`, braces and all. */
const groupAt = (rtf: string, from: number): string => {
  let depth = 0
  for (let i = from; i < rtf.length; i += 1) {
    const ch = rtf[i]
    if (ch === '\\') i += 1
    else if (ch === '{') depth += 1
    else if (ch === '}' && --depth === 0) return rtf.slice(from, i + 1)
  }
  return rtf.slice(from)
}

/** A table's entries, split at its semicolons: entry 0 is the one before the first, "auto" in a colour table. */
const tableEntries = (rtf: string, word: string): string[] => {
  const at = rtf.search(new RegExp(`\\{(?:\\\\\\*)?\\\\${word}\\b`))
  if (at < 0) return []
  const group = groupAt(rtf, at)
  return group.slice(group.indexOf(word) + word.length, -1).split(';')
}

/** The font table: number to PostScript name, "HelveticaNeue". */
const rtfFonts = (rtf: string): Map<number, string> => {
  const fonts = new Map<number, string>()
  const at = rtf.search(/\{\\fonttbl\b/)
  if (at < 0) return fonts
  for (const m of groupAt(rtf, at).matchAll(/\\f(\d+)(?:\\[a-zA-Z]+-?\d*)*\s*([^;{}\\]*);/g)) {
    const name = (m[2] ?? '').trim()
    if (name) fonts.set(Number(m[1]), name)
  }
  return fonts
}

/**
 * The colour table as CSS, by \cf number. The colours are in \colortbl; the
 * alpha, when there is one, is the fourth \c of the same entry in Cocoa's
 * \expandedcolortbl, in hundred-thousandths.
 */
const rtfColours = (rtf: string): Array<string | null> => {
  const expanded = tableEntries(rtf, 'expandedcolortbl')
  return tableEntries(rtf, 'colortbl').map((entry, n) => {
    const channel = (name: string): number => Number(entry.match(new RegExp(`\\\\${name}(\\d+)`))?.[1] ?? 0)
    if (!/\\red|\\green|\\blue/.test(entry)) return null
    const [r, g, b] = [channel('red'), channel('green'), channel('blue')]
    const numbers = [...(expanded[n] ?? '').matchAll(/\\c(\d+)/g)].map((m) => Number(m[1]))
    const alpha = numbers.length >= 4 ? numbers[3]! / 100_000 : /\\csgray/.test(expanded[n] ?? '') && numbers.length >= 2 ? numbers[1]! / 100_000 : 1
    if (alpha <= 0) return null
    const h = (v: number): string => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0')
    return alpha >= 1 ? `#${h(r)}${h(g)}${h(b)}` : `rgba(${r}, ${g}, ${b}, ${round(alpha, 3)})`
  })
}

/** What the words of one RTF are set in: the formatting most of its characters share. */
interface RtfLook {
  /** PostScript name, "HelveticaNeue-Bold". */
  font: string | null
  /** Points. */
  size: number | null
  bold: boolean
  italic: boolean
  underline: boolean
  strikethrough: boolean
  color: string | null
  align: TextAlign | null
  /** A line height multiple, when the paragraph sets one. */
  lineSpacing: number | null
  /** Points. */
  letterSpacing: number
  /** As a fraction of the font size, Cocoa's measure. */
  stroke: { width: number; color: string | null } | null
}

/**
 * The look of an RTF's words.
 *
 * A text layer has one look and an RTF can have many, so this is the look
 * that covers the most characters, as the PowerPoint import does it: a heading
 * in bold over three plain lines reads as the plain lines. A box with no words
 * at all still says how it will set them (the empty box under each flyer in
 * the Announcements is set for 42-point Helvetica Neue), and takes the last
 * look its RTF sets. The control words are Cocoa's and the Windows build's alike:
 * \fs is half-points, \expndtw twips, \sl with \slmult1 a multiple of 240, and
 * \strokewidth twenty times a percentage of the font size.
 */
const rtfLook = (rtf: string): RtfLook | null => {
  if (!rtf.trim()) return null
  const fonts = rtfFonts(rtf)
  const colours = rtfColours(rtf)
  type Chars = { font: number | null; size: number | null; bold: boolean; italic: boolean; underline: boolean; strike: boolean; colour: number | null; expand: number; stroke: number; strokeColour: number | null }
  type Paragraph = { align: TextAlign | null; sl: number; slmult: number }
  const plain = (): Chars => ({ font: null, size: null, bold: false, italic: false, underline: false, strike: false, colour: null, expand: 0, stroke: 0, strokeColour: null })
  let chars = plain()
  let paragraph: Paragraph = { align: null, sl: 0, slmult: 0 }
  let drop = false
  const stack: Array<{ chars: Chars; paragraph: Paragraph; drop: boolean }> = []
  const tally = new Map<string, { chars: Chars; paragraph: Paragraph; count: number }>()
  let last: { chars: Chars; paragraph: Paragraph } | null = null
  const count = (): void => {
    if (drop) return
    const key = JSON.stringify([chars, paragraph])
    const seen = tally.get(key)
    if (seen) seen.count += 1
    else tally.set(key, { chars: { ...chars }, paragraph: { ...paragraph }, count: 1 })
  }

  let i = 0
  while (i < rtf.length) {
    const ch = rtf[i]!
    if (ch === '{') {
      stack.push({ chars: { ...chars }, paragraph: { ...paragraph }, drop })
      RTF_TABLES.lastIndex = i + 1
      if (RTF_TABLES.test(rtf)) drop = true
      i += 1
      continue
    }
    if (ch === '}') {
      const outer = stack.pop()
      if (outer) ({ chars, paragraph, drop } = outer)
      i += 1
      continue
    }
    if (ch !== '\\') {
      if (!/\s/.test(ch)) count()
      i += 1
      continue
    }
    const next = rtf[i + 1] ?? ''
    if (next === '\\' || next === '{' || next === '}' || next === "'") {
      count()
      i += next === "'" ? 4 : 2
      continue
    }
    RTF_WORD.lastIndex = i
    const word = RTF_WORD.exec(rtf)
    if (!word) {
      i += 2
      continue
    }
    i += word[0].length
    const value = word[2] === undefined ? null : Number(word[2])
    const on = value !== 0
    switch (word[1]) {
      case 'pard': paragraph = { align: 'left', sl: 0, slmult: 0 }; break
      case 'plain': chars = plain(); break
      case 'ql': paragraph.align = 'left'; break
      case 'qc': paragraph.align = 'center'; break
      case 'qr': paragraph.align = 'right'; break
      case 'qj': paragraph.align = 'justify'; break
      case 'sl': paragraph.sl = value ?? 0; break
      case 'slmult': paragraph.slmult = value ?? 0; break
      case 'f': chars.font = value; break
      case 'fs': chars.size = value; break
      case 'b': chars.bold = on; break
      case 'i': chars.italic = on; break
      case 'ul': chars.underline = on; break
      case 'ulnone': chars.underline = false; break
      case 'strike': chars.strike = on; break
      case 'cf': chars.colour = value; break
      case 'expndtw': chars.expand = value ?? 0; break
      case 'strokewidth': chars.stroke = value ?? 0; break
      case 'strokec': chars.strokeColour = value; break
      case 'u': count(); break
      default: break
    }
    if (!drop) last = { chars: { ...chars }, paragraph: { ...paragraph } }
  }

  const best = [...tally.values()].sort((a, b) => b.count - a.count)[0] ?? last
  if (!best) return null
  const { chars: c, paragraph: p } = best
  return {
    font: c.font !== null ? (fonts.get(c.font) ?? null) : null,
    size: c.size !== null && c.size > 0 ? c.size / 2 : null,
    bold: c.bold,
    italic: c.italic,
    underline: c.underline,
    strikethrough: c.strike,
    color: c.colour !== null ? (colours[c.colour] ?? null) : null,
    align: p.align,
    lineSpacing: p.slmult === 1 && p.sl > 0 ? p.sl / 240 : null,
    letterSpacing: c.expand / 20,
    stroke: c.stroke !== 0 ? { width: Math.abs(c.stroke) / 2000, color: c.strokeColour !== null ? (colours[c.strokeColour] ?? null) : null } : null
  }
}

/** "HelveticaNeue-Bold" as a family CSS knows: "Helvetica Neue". "ArialMT" is "Arial". */
const familyOf = (postscript: string): string =>
  (postscript.split('-')[0] ?? '')
    .replace(/(?:PS)?MT$|PS$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()

/** A weight named in a font's style: "Bold", "SemiBold", "Black". Order matters: SemiBold is not Bold. */
const WEIGHTS: Array<[RegExp, number]> = [
  [/thin|hairline/i, 100],
  [/(?:extra|ultra).?light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/(?:semi|demi).?bold/i, 600],
  [/(?:extra|ultra).?bold|heavy/i, 800],
  [/black/i, 900],
  [/bold/i, 700]
]
const weightOf = (style: string): number => WEIGHTS.find(([pattern]) => pattern.test(style))?.[1] ?? 400

/** ProPresenter's paragraph alignment, for an RTF that sets none. */
const ALIGNS: Partial<Record<number, TextAlign>> = { 0: 'left', 1: 'right', 2: 'center', 3: 'justify' }
const VERTICAL: Partial<Record<number, VerticalAlign>> = { 0: 'top', 1: 'middle', 2: 'bottom' }
/**
 * ProPresenter's capitalisation: 1 is All Caps. 3 is set on every Title box in
 * the Announcements, over words typed both ways ("SUNDAY Programs", "Theme of
 * the month"); it is read as ProPresenter's Title Case, the nearest of which
 * is capitalising each word.
 */
const CAPS: Partial<Record<number, TextTransform>> = { 1: 'uppercase', 3: 'capitalize', 4: 'capitalize' }

/** A shadow when its switch is on: angle anticlockwise from the right, as Cocoa draws it. */
const shadowOf = (shadow: Message | null): ProTextLook['shadow'] => {
  if ((firstOf(shadow, 7)?.value ?? 0) !== 1) return null
  const color = paintOf(nested(shadow, 5), float64(firstOf(shadow, 6)))
  if (!color) return null
  const angle = (float64(firstOf(shadow, 2)) * Math.PI) / 180
  const offset = float64(firstOf(shadow, 3))
  return { x: round(Math.cos(angle) * offset), y: round(-Math.sin(angle) * offset), blur: round(float64(firstOf(shadow, 4))), color }
}

/**
 * How a text box's words are set.
 *
 * The RTF is what ProPresenter draws, so its look comes first; the box's own
 * attributes fill in what the RTF leaves out, and give the family by the name
 * people know it by when the RTF's font is the box's own.
 */
const lookOf = (text: Message | null, rtf: string): ProTextLook => {
  const run = rtfLook(rtf)
  const attributes = nested(text, 3)
  const font = nested(attributes, 1)
  const ownFont = stringAt(font, 1).trim()
  const postscript = run?.font ?? ownFont
  const own = postscript !== '' && postscript === ownFont
  const family = (own ? stringAt(font, 9).trim() : '') || (postscript ? familyOf(postscript) : '') || null
  const style = `${postscript.split('-').slice(1).join('-')} ${own ? stringAt(font, 10) : ''}`
  const paragraph = nested(attributes, 6)
  const margins = nested(text, 8)
  const size = run?.size ?? (float64(firstOf(font, 2)) || null)
  const color = run?.color ?? paintOf(nested(attributes, 3))
  return {
    family,
    size,
    weight: run?.bold ? Math.max(700, weightOf(style)) : weightOf(style),
    italic: (run?.italic ?? false) || /italic|oblique/i.test(style),
    underline: run?.underline ?? false,
    strikethrough: run?.strikethrough ?? false,
    color,
    align: run?.align ?? ALIGNS[firstOf(paragraph, 1)?.value ?? 2] ?? 'center',
    verticalAlign: VERTICAL[firstOf(text, 6)?.value ?? 0] ?? 'top',
    lineSpacing: run?.lineSpacing ?? (float64(firstOf(paragraph, 5)) || 1),
    letterSpacing: run ? run.letterSpacing : float64(firstOf(attributes, 7)),
    transform: CAPS[firstOf(attributes, 2)?.value ?? 0] ?? 'none',
    padding: round([1, 2, 3, 4].reduce((sum, n) => sum + float64(firstOf(margins, n)), 0) / 4),
    stroke: run?.stroke && size ? { width: round(run.stroke.width * size), color: run.stroke.color ?? color ?? '#000000' } : null,
    shadow: shadowOf(nested(text, 4))
  }
}

/**
 * One object on a slide, as what it is.
 *
 * A picture is any object whose fill is a file and is switched on. A text box
 * is one with words in it, or one ProPresenter made as a text box (bit 2 of
 * the wrapper's flags): the empty box under each of the Announcements' flyers
 * is one, and it comes across empty rather than being lost. Anything else is a
 * shape, and only when it paints something — a fill switched on with some
 * alpha to it, or an outline — because every object in ProPresenter carries a
 * colour, switched off or not, and those are the black boxes nobody drew.
 *
 * A picture that also holds words gives both, the words over it.
 */
const objectsOf = (wrapper: Message | null): ProObject[] => {
  const element = nested(wrapper, 1)
  if (!element) return []
  const origin = nested(element, 3, 1)
  const extent = nested(element, 3, 2)
  const opacity = firstOf(element, 5)
  const base: ProObjectBase = {
    name: stringAt(element, 2).trim(),
    x: float64(firstOf(origin, 1)),
    y: float64(firstOf(origin, 2)),
    w: float64(firstOf(extent, 1)),
    h: float64(firstOf(extent, 2)),
    rotation: float64(firstOf(element, 4)),
    // Every object in the workspace writes its opacity, so one that does not is drawn, not hidden.
    opacity: opacity ? clamp01(float64(opacity)) : 1,
    hidden: (firstOf(element, 16)?.value ?? 0) === 1
  }
  const shape = nested(element, 8, 3)
  const type = firstOf(shape, 1)?.value ?? 0
  // A rounded rectangle's roundness is a fraction of half its shorter side: the Glass Bars' 0.25.
  const radius = type === 11 ? round((float64(firstOf(nested(shape, 2), 1)) * Math.min(base.w, base.h)) / 2) : 0

  const out: ProObject[] = []
  const fill = nested(element, 9)
  const media = (firstOf(fill, 4)?.value ?? 0) === 1 ? nested(fill, 3) : null
  const path = mediaPathOf(nested(media, 2))
  if (media && path) {
    out.push({
      ...base,
      kind: 'media',
      path,
      video: Boolean(firstOf(media, 6)) || VIDEO_FILE.test(path),
      fit: mediaFitOf(media, { w: base.w, h: base.h }),
      radius
    })
  }

  const text = nested(element, 13)
  const rtf = textOf(firstOf(text, 5))
  const words = rtf ? stripRtf(rtf) : ''
  const textBox = ((firstOf(wrapper, 4)?.value ?? 0) & 2) !== 0
  const paint = out.length ? null : fillOf(fill)
  if (words || (textBox && !out.length)) {
    out.push({ ...base, kind: 'text', text: words, look: lookOf(text, rtf), fill: paint })
    return out
  }
  if (out.length) return out

  const outline = outlineOf(nested(element, 10))
  const name = SHAPES[type]
  if (name && (paint || outline)) out.push({ ...base, kind: 'shape', shape: name, fill: paint, stroke: outline, radius })
  return out
}

/** The presentation's own background colour, when its switch is on. */
const presentationBackground = (top: Message): string | null => {
  const background = nested(top, 8)
  return (firstOf(background, 3)?.value ?? 0) === 1 ? paintOf(nested(background, 1)) : null
}

/**
 * A cue's slide as ProPresenter draws it, and the files its media actions play.
 *
 * ProPresenter lists a slide's objects front to back, and this app stacks
 * layers back to front, so the list is turned round. The file says which way
 * it runs by what it hides: across the workspace a box of words is listed
 * before an opaque picture covering it 105 times, and after one 4 times, all
 * four a pastor's cut-out portrait over the edge of their name in Ministering
 * & Topic New. The Offering slide shows it plainly: the new email address,
 * then the blue box hiding the old one printed on the picture, then the
 * picture.
 *
 * A cue with no slide at all still has a design, an empty one, so that what
 * its media actions play has somewhere to be.
 */
const designFor = (cue: Message, background: string | null): Pick<ProSlide, 'design' | 'mediaActions'> => {
  const mediaActions: string[] = []
  let design: ProDesign | null = null
  for (const action of fieldsOf(cue, 10)) {
    const body = decodeMessage(action.bytes)
    const slide = nested(body, 23, 2, 1)
    if (slide && !design) {
      const size = nested(slide, 6)
      const width = float64(firstOf(size, 1))
      const height = float64(firstOf(size, 2))
      const own = (firstOf(slide, 4)?.value ?? 0) === 1 ? paintOf(nested(slide, 5)) : null
      design = {
        width: width > 0 ? width : CANVAS.width,
        height: height > 0 ? height : CANVAS.height,
        background: own ?? background,
        label: stringAt(nested(body, 3), 2).trim() || null,
        objects: fieldsOf(slide, 1)
          .map((field) => decodeMessage(field.bytes))
          .reverse()
          .flatMap(objectsOf)
      }
    }
    // A media action switched off plays nothing; all 25 in the workspace write their switch.
    if ((firstOf(body, 6)?.value ?? 0) !== 1) continue
    const path = mediaPathOf(nested(body, 20, 5, 2))
    if (path && !mediaActions.includes(path)) mediaActions.push(path)
  }
  return {
    design: design ?? { width: CANVAS.width, height: CANVAS.height, background, label: null, objects: [] },
    mediaActions
  }
}

/**
 * Reads a .pro file into the slides it holds, in playing order.
 *
 * Returns null for bytes that are not a presentation: anything that does not
 * decode as protobuf, and anything with no name. The library holds two files
 * literally called ".pro" — one under Chosen Announcement, one under Sermon
 * Note — and they are the only two of 3,262 with no name field at all. They
 * are what an export with an empty title leaves behind. Nothing else separates
 * them: a third file was written by the same Windows build of ProPresenter and
 * reads perfectly, so the application header is not the test.
 */
export const readPresentation = (bytes: Uint8Array, options: ReadOptions = {}): ParsedPresentation | null => {
  const top = decodeMessage(bytes)
  if (!top) return null

  const name = stringAt(top, 3).trim()
  if (!name) return null

  const background = options.design ? presentationBackground(top) : null
  const designed = (cue: Message): Pick<ProSlide, 'design' | 'mediaActions'> =>
    options.design ? designFor(cue, background) : {}

  const groups: Group[] = []
  const byUuid = new Map<string, Group>()
  for (const entry of fieldsOf(top, 12)) {
    const cueGroup = decodeMessage(entry.bytes)
    const details = childOf(firstOf(cueGroup, 1))
    const group: Group = {
      uuid: uuidAt(details, 1),
      name: groupName(details),
      colour: colourOf(details),
      // Field 2 is this group's cue UUIDs, and it is these that are in order.
      cues: fieldsOf(cueGroup, 2).map((cue) => stringAt(decodeMessage(cue.bytes), 1))
    }
    groups.push(group)
    // Groups are not unique by name — "Verse 2" appears twice in Hark The
    // Herald Angels Sing — so the UUID is the only usable key.
    if (group.uuid) byUuid.set(group.uuid, group)
  }

  const cues = new Map<string, Message>()
  const cueBytes = new Map<string, Uint8Array>()
  const fileOrder: string[] = []
  for (const entry of fieldsOf(top, 13)) {
    const cue = decodeMessage(entry.bytes)
    if (!cue) continue
    const uuid = uuidAt(cue, 1)
    if (!uuid || cues.has(uuid)) continue
    cues.set(uuid, cue)
    cueBytes.set(uuid, entry.bytes)
    fileOrder.push(uuid)
  }

  /*
   * Order comes from the arrangement when there is one, otherwise the groups.
   *
   * 25 files name a selected arrangement in field 10, and an arrangement is
   * free to repeat a group and to leave others out. Hark The Herald Angels Sing
   * names four slots over three of its six groups, one of them played twice at
   * either end, because somebody trimmed it for a carol service: 20 slides out
   * of the file's 30 cues. Walking the groups instead would play all six groups
   * once each, in the wrong order.
   */
  const selected = uuidAt(top, 10)
  let arrangement: string | null = null
  let running = groups
  if (selected) {
    for (const entry of fieldsOf(top, 11)) {
      const candidate = decodeMessage(entry.bytes)
      if (uuidAt(candidate, 1) !== selected) continue
      const sequence = fieldsOf(candidate, 3)
        .map((ref) => byUuid.get(stringAt(decodeMessage(ref.bytes), 1)))
        .filter((group): group is Group => Boolean(group))
      // An arrangement that resolves to nothing is a stale pointer, not an
      // instruction to play an empty song.
      if (sequence.length) {
        running = sequence
        arrangement = stringAt(candidate, 2) || null
      }
      break
    }
  }

  const claimed = new Set<string>()
  for (const group of groups) for (const uuid of group.cues) claimed.add(uuid)

  const slides: ProSlide[] = []
  for (const group of running) {
    for (const uuid of group.cues) {
      const cue = cues.get(uuid)
      if (!cue) continue
      const media = mediaIn(cueBytes.get(uuid))
      slides.push({
        uuid,
        lines: linesOf(cue),
        group: group.name,
        colour: group.colour,
        // Field 2 is a label ProPresenter maintains itself, not the group's
        // name. It is usually the slide's number, which is what makes it worth
        // keeping: it is the only in-file evidence of the intended order.
        label: stringAt(cue, 2).trim() || null,
        media,
        ...fitsFor(cue, media),
        ...designed(cue)
      })
    }
  }

  /*
   * Cues that belong to no group at all, on the end.
   *
   * All 34,912 cues in the library are claimed by a group, so this adds nothing
   * today. It is here because the failure it guards against is a silent one: a
   * group deleted with its cues left behind drops those slides out of the song
   * and nothing says so. Cues an arrangement chose to leave out are not these —
   * they are claimed, and appending them would undo the trimming.
   */
  for (const uuid of fileOrder) {
    if (claimed.has(uuid)) continue
    const cue = cues.get(uuid)
    if (!cue) continue
    const media = mediaIn(cueBytes.get(uuid))
    slides.push({
      uuid,
      lines: linesOf(cue),
      group: null,
      colour: null,
      label: stringAt(cue, 2).trim() || null,
      media,
      ...fitsFor(cue, media),
      ...designed(cue)
    })
  }

  return {
    name,
    uuid: uuidAt(top, 2),
    title: stringAt(childOf(firstOf(top, 14)), 3).trim() || null,
    notes: stringAt(top, 7).trim() || null,
    arrangement,
    slides
  }
}

/**
 * The slides one presentation becomes.
 *
 * Empty slides go. The reader keeps them deliberately — it is reporting on a
 * library, and a blank slide in the middle of a song is a fact about that song
 * — but this is a lyrics importer, and 353 blank slides across the workspace's
 * 34,952 would arrive as 353 black rectangles somebody has to delete by hand.
 *
 * A group name is only carried across when `canonicalGroup` recognises it.
 * 5,130 slides name a group; canonicalGroup maps 4,777 of them. Of the 353 it
 * turns down, 237 are labelled with a whole line of the song — 57 distinct
 * labels over nine characters long, an operator using the group name as a note
 * to themselves. The other 116 sit under twelve short labels, and only three of
 * those are sections anybody sings: solo 62, Add-ons 20, Ad-Lib 7. Keeping the
 * raw label would print a line of the song as a section heading on 237 slides
 * to save typing three words on 89.
 *
 * Here rather than beside the sync that uses it, because the sync imports
 * Electron and the corpus replays have to cut the church's songs into exactly
 * these slides without it.
 */
export const slidesFrom = (parsed: ParsedPresentation): Slide[] => {
  const slides: Slide[] = []
  for (const slide of parsed.slides) {
    if (slide.lines.length === 0) continue
    const group = slide.group ? canonicalGroup(slide.group) : null
    slides.push(textSlide(slide.lines.join('\n'), group ? { group } : {}))
  }
  return slides
}
