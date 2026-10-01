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
import type { MediaCrop, MediaFit, Slide } from '@shared/types'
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
}

/** A media file's scaling on a cue, as this app's fit. */
export interface ProMediaFit {
  fit: MediaFit
  /** With `fit: 'custom'`. */
  crop?: MediaCrop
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
export const readPresentation = (bytes: Uint8Array): ParsedPresentation | null => {
  const top = decodeMessage(bytes)
  if (!top) return null

  const name = stringAt(top, 3).trim()
  if (!name) return null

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
        ...fitsFor(cue, media)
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
      ...fitsFor(cue, media)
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
