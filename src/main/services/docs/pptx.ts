/**
 * Reading a PowerPoint file.
 *
 * A .pptx is a zip of XML, like a .docx, but a slide is not a document: it is
 * shapes placed on a page, most of them inheriting where they sit and what
 * they look like from a layout and a master. This reads what an importer
 * needs from it:
 *
 *   - the slides in the order the deck shows them, and which are hidden;
 *   - every slide's words, in reading order, which become its notes — the
 *     thing the service follows a presentation by;
 *   - the speaker notes, which join them;
 *   - where everything on a slide sits and how it looks, with what it takes
 *     from its layout, its master and the theme worked out, so an editable
 *     slide can be built that looks as PowerPoint shows it.
 *
 * Positions are in EMU, as the file has them (914,400 to the inch); the
 * caller scales them to its canvas.
 */
import { tr } from '../../../shared/i18n'
import { unzipSync } from 'fflate'
import { findAll, findFirst, parseXml, type XmlNode } from '../importers'

export const EMU_PER_POINT = 12_700

/** EMU: how far it falls to the right and down, and how soft it is. */
export interface PptxShadow {
  x: number
  y: number
  blur: number
  color: string
}

export interface PptxRun {
  text: string
  /** Points. */
  size?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** '#rrggbb', or 'rgba(…)' when it can be seen through. */
  color?: string
  font?: string
  /** Shown in capitals, whatever case it is typed in. */
  caps?: boolean
  /** Added after each letter, points. */
  spacing?: number
  /** Round each letter: EMU. */
  outline?: { width: number; color: string }
  shadow?: PptxShadow
}

export interface PptxParagraph {
  text: string
  runs: PptxRun[]
  align?: 'left' | 'center' | 'right' | 'justify'
  bullet: boolean
  /** Its number as the deck writes it, when its bullet is one: "3.", "c)", "IV.". */
  mark?: string
  level: number
  /** Times the font's own line height. */
  lineSpacing?: number
  /** Points between lines, when the deck fixes the distance instead. */
  linePoints?: number
  /** Space before and after it, points. */
  before?: number
  after?: number
  /** How far in from the edge its words are, EMU, and its first line against the rest of them. */
  margin?: number
  indent?: number
}

/** EMU, on the slide. */
export interface PptxBox {
  x: number
  y: number
  w: number
  h: number
}

/** A distance in from each side: EMU for a text box's margins, a share of the picture for a crop. */
export interface PptxEdges {
  l: number
  t: number
  r: number
  b: number
}

export interface PptxGradient {
  /** Percent along it. */
  stops: Array<{ at: number; color: string }>
  /** The way it runs, in degrees as CSS counts them: 90 is left to right. */
  angle: number
  /** The point it spreads from, percent of the box; a straight one has none. */
  from?: { x: number; y: number }
}

export type PptxFill =
  | { kind: 'color'; color: string }
  | { kind: 'gradient'; gradient: PptxGradient }
  | PptxPicture

/** A picture as a fill or on its own: what is cut off it, and where it lies in its frame, as shares of each. */
export interface PptxPicture {
  kind: 'picture'
  /** Zip path. */
  media: string
  opacity: number
  crop: PptxEdges
  inset: PptxEdges
  /** The colour PowerPoint shows as clear: a logo's white. */
  clear?: string
}

/** EMU. */
export interface PptxLine {
  width: number
  color: string
  /** Set when it goes from one colour to another; `color` is one of them. */
  gradient?: PptxGradient
  startArrow?: boolean
  endArrow?: boolean
}

export type PptxOutline =
  | { kind: 'rectangle' | 'ellipse' | 'triangle' | 'star' | 'arrow' }
  /** `lean`: how far the top is moved along, EMU. */
  | { kind: 'parallelogram'; lean: number }
  /** `radius` in EMU. */
  | { kind: 'rounded'; radius: number }
  /** Its box's diagonal, from the top left. */
  | { kind: 'line' }
  /** Any other, as SVG path data drawn in a box `w` by `h`. */
  | { kind: 'path'; w: number; h: number; parts: Array<{ d: string; fill: boolean; line: boolean }> }

export interface PptxFigure {
  /** Null for an outline this does not know how to draw. */
  outline: PptxOutline | null
  fill: PptxFill | null
  line: PptxLine | null
  shadow: PptxShadow | null
}

export interface PptxText {
  paragraphs: PptxParagraph[]
  anchor: 'top' | 'middle' | 'bottom'
  /** Room kept clear inside the shape on each side, the shape's own outline counted: EMU. */
  insets: PptxEdges
  /** Off: a line is as long as its words. */
  wrap: boolean
  /** Turned to read down or up the page: degrees. */
  turn: 0 | 90 | 270
  /** The space over its first paragraph and under its last counts, as in every box of a Google Slides deck. */
  outer?: boolean
}

/** EMU, on the slide. */
export interface PptxCell extends PptxText {
  box: PptxBox
  fill: PptxFill | null
}

interface PptxPlaced {
  name: string
  box: PptxBox | null
  /** Degrees clockwise about its middle; absent when upright. */
  rotation?: number
  flipH?: boolean
  flipV?: boolean
  /** Switched off in PowerPoint's Selection pane. */
  hidden?: boolean
  /** Inside something only a newer PowerPoint draws; this is what it leaves for the others, and none of it counts as the slide's words. */
  standIn?: boolean
}

export type PptxShape = PptxPlaced &
  (
    | (PptxText & {
        kind: 'text'
        /** The placeholder this fills ('title', 'body', …), or null for a free text box. */
        placeholder: string | null
        /** Default size for runs that give none, points: the placeholder's or the master's. */
        defaultSize: number | null
        figure: PptxFigure
      })
    /** A shape with no words in it. */
    | { kind: 'figure'; figure: PptxFigure }
    | (Omit<PptxPicture, 'kind'> & {
        kind: 'picture'
        /** What the picture is cut to, its border, and the fill behind it, which shows through one with clear parts. */
        figure: PptxFigure
        /** Set when the picture is a video's: the video's zip path, and how the deck plays it. */
        video?: { media: string; loop: boolean; muted: boolean }
      })
    | { kind: 'table'; rows: string[][]; cells: PptxCell[]; lines: Array<{ box: PptxBox; color: string }> }
    /**
     * SmartArt: its words, a line for each of its boxes, in the order the
     * diagram lists them, and the shapes PowerPoint last drew it as when the
     * file keeps them.
     */
    | { kind: 'diagram'; lines: string[]; shapes?: PptxShape[] }
  )

export interface PptxBackground {
  color?: string
  gradient?: PptxGradient
  /** Zip path of an image. */
  media?: string
  /** How the image lies on the slide, when it is not simply filling it. */
  picture?: PptxPicture
}

export interface PptxSlide {
  /** 1-based position in the deck as shown, hidden slides counted. */
  number: number
  hidden: boolean
  title: string
  shapes: PptxShape[]
  /** What its master and layout put behind its own shapes: pictures, bars, a church's name. */
  behind: PptxShape[]
  /** Every word of its text boxes, tables and diagrams, in reading order, a line per paragraph. */
  text: string
  /** The speaker notes. */
  notes: string
  background: PptxBackground | null
  /** Charts on it: only PowerPoint can draw one. */
  charts: number
}

export interface PptxDeck {
  /** EMU. */
  width: number
  height: number
  slides: PptxSlide[]
  /** The bytes of a part of the file, such as a picture a shape names. */
  part: (path: string) => Uint8Array | undefined
}

/* ------------------------------------------------------------ the tree */

const kids = (node: XmlNode | null | undefined, name: string): XmlNode[] =>
  node ? node.children.filter((c) => c.name === name) : []
const kid = (node: XmlNode | null | undefined, name: string): XmlNode | null =>
  node ? (node.children.find((c) => c.name === name) ?? null) : null
/** A path of direct children: `path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph')`. */
const path = (node: XmlNode | null | undefined, ...names: string[]): XmlNode | null => {
  let at: XmlNode | null = node ?? null
  for (const name of names) at = kid(at, name)
  return at
}
const num = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}
/** A share, which the file has in thousandths of a percent. */
const share = (v: string | undefined, otherwise = 0): number => (num(v) ?? otherwise * 100_000) / 100_000
const isOn = (v: string | undefined): boolean => v === '1' || v === 'true'
const isOff = (v: string | undefined): boolean => v === '0' || v === 'false'
/** The first of `nodes` that says `name`. */
const said = (nodes: Array<XmlNode | null | undefined>, name: string): string | undefined => {
  for (const node of nodes) {
    const v = node?.attrs[name]
    if (v !== undefined) return v
  }
  return undefined
}

/* ------------------------------------------------------------ the parts */

interface Rel {
  type: string
  target: string
}

/** A part of the file and what its relationship ids name. */
interface Part {
  path: string
  rels: Map<string, Rel>
}

/** A placeholder's own kind on the layout or the master, and the part it is in. */
interface Inherited {
  node: XmlNode | null
  part: Part
}

/** Where a relationship points, as a path inside the zip. */
const resolvePart = (from: string, target: string): string => {
  if (target.startsWith('/')) return target.slice(1)
  const parts = from.split('/').slice(0, -1)
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop()
    else if (piece && piece !== '.') parts.push(piece)
  }
  return parts.join('/')
}

const relsPath = (part: string): string => {
  const dir = part.split('/').slice(0, -1).join('/')
  const file = part.split('/').pop() ?? ''
  return `${dir}/_rels/${file}.rels`
}

/** The zip path a relationship id names, from the part it is written in. */
const named = (id: string | undefined, from: Part): string | null => {
  const rel = id ? from.rels.get(id) : undefined
  return rel ? resolvePart(from.path, rel.target) : null
}

/* ------------------------------------------------------------ colours */

type Scheme = Map<string, string>

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255]
}
const rgbToHex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('')}`

const rgbToHsl = (r: number, g: number, b: number): [number, number, number] => {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}
const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  if (s === 0) return [l, l, l]
  const hue = (p: number, q: number, t: number): number => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t
    if (u < 1 / 6) return p + (q - p) * 6 * u
    if (u < 1 / 2) return q
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)]
}

export const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
export const fromLinear = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)

/**
 * A colour with the adjustments its element lists, made in the order they are
 * listed. A tint and a shade are mixed in linear light, as PowerPoint mixes
 * them: a table's bands came out too dark mixed any other way.
 */
const adjust = (hex: string, node: XmlNode): string => {
  let [r, g, b] = hexToRgb(hex)
  let alpha = 1
  const inHsl = (change: (h: number, s: number, l: number) => [number, number, number]): void => {
    const [h, s, l] = change(...rgbToHsl(r, g, b))
    ;[r, g, b] = hslToRgb(((h % 1) + 1) % 1, clamp01(s), clamp01(l))
  }
  const inLight = (change: (v: number) => number): void => {
    ;[r, g, b] = [r, g, b].map((v) => clamp01(fromLinear(clamp01(change(toLinear(v)))))) as [number, number, number]
  }
  for (const c of node.children) {
    const v = share(c.attrs.val)
    if (c.name === 'a:lumMod') inHsl((h, s, l) => [h, s, l * v])
    else if (c.name === 'a:lumOff') inHsl((h, s, l) => [h, s, l + v])
    else if (c.name === 'a:satMod') inHsl((h, s, l) => [h, s * v, l])
    else if (c.name === 'a:satOff') inHsl((h, s, l) => [h, s + v, l])
    else if (c.name === 'a:hueOff') inHsl((h, s, l) => [h + (num(c.attrs.val) ?? 0) / 21_600_000, s, l])
    else if (c.name === 'a:tint') inLight((x) => x * v + (1 - v))
    else if (c.name === 'a:shade') inLight((x) => x * v)
    else if (c.name === 'a:inv') inLight((x) => 1 - x)
    else if (c.name === 'a:gray') r = g = b = 0.2126 * r + 0.7152 * g + 0.0722 * b
    else if (c.name === 'a:alpha') alpha = v
    else if (c.name === 'a:alphaMod') alpha *= v
    else if (c.name === 'a:alphaOff') alpha += v
  }
  const solid = rgbToHex(r, g, b)
  if (alpha >= 0.999) return solid
  const [x, y, z] = hexToRgb(solid).map((v) => Math.round(v * 255))
  return `rgba(${x},${y},${z},${Math.round(clamp01(alpha) * 1000) / 1000})`
}

const PRESET: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  gray: '#808080',
  grey: '#808080',
  orange: '#ffa500',
  purple: '#800080',
  navy: '#000080',
  gold: '#ffd700',
  silver: '#c0c0c0',
  maroon: '#800000',
  teal: '#008080',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  lime: '#00ff00',
  brown: '#a52a2a',
  pink: '#ffc0cb'
}

/** The colour a fill-like element names, or null. `own` is what a theme's style leaves for the shape to give (phClr). */
const colourIn = (holder: XmlNode | null, scheme: Scheme, own?: string | null): string | null => {
  if (!holder) return null
  for (const c of holder.children) {
    if (c.name === 'a:srgbClr' && /^[0-9a-f]{6}$/i.test(c.attrs.val ?? '')) return adjust(`#${(c.attrs.val ?? '').toLowerCase()}`, c)
    if (c.name === 'a:schemeClr') {
      const hex = c.attrs.val === 'phClr' ? own : scheme.get(c.attrs.val ?? '')
      if (hex) return adjust(hex.startsWith('#') ? hex : '#000000', c)
    }
    if (c.name === 'a:sysClr' && /^[0-9a-f]{6}$/i.test(c.attrs.lastClr ?? '')) return adjust(`#${(c.attrs.lastClr ?? '').toLowerCase()}`, c)
    if (c.name === 'a:scrgbClr') {
      return adjust(rgbToHex(...(['r', 'g', 'b'].map((k) => fromLinear(share(c.attrs[k]))) as [number, number, number])), c)
    }
    if (c.name === 'a:hslClr') {
      return adjust(rgbToHex(...hslToRgb((num(c.attrs.hue) ?? 0) / 21_600_000, share(c.attrs.sat), share(c.attrs.lum))), c)
    }
    if (c.name === 'a:prstClr' && PRESET[c.attrs.val ?? '']) return adjust(PRESET[c.attrs.val ?? ''] as string, c)
  }
  return null
}

/** A theme's colours, reached through a master's colour map (bg1 → lt1, …) or the slide's own in its place. */
const readScheme = (theme: XmlNode | null, clrMap: XmlNode | null): Scheme => {
  const scheme: Scheme = new Map()
  const clr = theme ? findFirst(theme, 'a:clrScheme') : null
  for (const c of clr?.children ?? []) {
    const hex = colourIn(c, new Map())
    if (hex) scheme.set(c.name.replace(/^a:/, ''), hex)
  }
  const named = new Map(scheme)
  const map = clrMap?.attrs ?? { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }
  for (const [alias, to] of Object.entries(map)) {
    const hex = named.get(to)
    if (hex) scheme.set(alias, hex)
  }
  return scheme
}

/* ------------------------------------------------------------ fills and lines */

/** What a slide's shapes take their look from. */
interface Look {
  scheme: Scheme
  /** The theme's heading and body fonts. */
  fonts: { major: string | null; minor: string | null }
  theme: XmlNode | null
  themePart: Part
}

const themeList = (look: Look, name: string): XmlNode[] => (look.theme ? (findFirst(look.theme, name)?.children ?? []) : [])

const edgesIn = (node: XmlNode | null): PptxEdges => ({
  l: share(node?.attrs.l),
  t: share(node?.attrs.t),
  r: share(node?.attrs.r),
  b: share(node?.attrs.b)
})

/** The picture a blip names, with its crop and how it is laid in its frame, or null when it is not in the file. */
const readPicture = (blipFill: XmlNode | null, from: Part): PptxPicture | null => {
  const blip = kid(blipFill, 'a:blip')
  const media = named(blip?.attrs['r:embed'], from)
  if (!blip || !media) return null
  const change = kid(blip, 'a:clrChange')
  const clear = change && share(findFirst(change, 'a:alpha')?.attrs.val, 1) === 0 ? path(change, 'a:clrFrom', 'a:srgbClr')?.attrs.val : undefined
  return {
    kind: 'picture',
    media,
    ...(clear ? { clear: `#${clear.toLowerCase()}` } : {}),
    opacity: share(kid(blip, 'a:alphaModFix')?.attrs.amt, 1),
    crop: edgesIn(kid(blipFill, 'a:srcRect')),
    inset: edgesIn(path(blipFill, 'a:stretch', 'a:fillRect'))
  }
}

const readGradient = (node: XmlNode, look: Look, size: { w: number; h: number }, own?: string | null): PptxGradient | null => {
  const stops = kids(kid(node, 'a:gsLst'), 'a:gs')
    .map((gs) => ({ at: share(gs.attrs.pos) * 100, color: colourIn(gs, look.scheme, own) }))
    .filter((s): s is { at: number; color: string } => s.color !== null)
    .sort((a, b) => a.at - b.at)
  if (stops.length === 0) return null
  const around = kid(node, 'a:path')
  if (around) {
    const to = edgesIn(kid(around, 'a:fillToRect'))
    return { stops, angle: 180, from: { x: ((to.l + 1 - to.r) / 2) * 100, y: ((to.t + 1 - to.b) / 2) * 100 } }
  }
  const lin = kid(node, 'a:lin')
  const turn = ((num(lin?.attrs.ang) ?? 0) / 60_000 / 180) * Math.PI
  // Scaled with the shape, its lines of one colour run as they would in a square stretched to the box.
  const [dx, dy] =
    isOn(lin?.attrs.scaled) && size.w > 0 && size.h > 0
      ? [size.h * Math.cos(turn), size.w * Math.sin(turn)]
      : [Math.cos(turn), Math.sin(turn)]
  const angle = (Math.atan2(dx, -dy) * 180) / Math.PI
  return { stops, angle: Math.round((((angle % 360) + 360) % 360) * 10) / 10 }
}

/**
 * The fill an element names: null for none, undefined when it says nothing
 * and the next in line is to be asked.
 */
const readFill = (
  holder: { children: XmlNode[] } | null,
  look: Look,
  from: Part,
  size: { w: number; h: number },
  group?: PptxFill | null,
  own?: string | null
): PptxFill | null | undefined => {
  for (const c of holder?.children ?? []) {
    if (c.name === 'a:noFill') return null
    if (c.name === 'a:solidFill') {
      const color = colourIn(c, look.scheme, own)
      return color ? { kind: 'color', color } : undefined
    }
    if (c.name === 'a:gradFill') {
      const gradient = readGradient(c, look, size, own)
      if (gradient) return { kind: 'gradient', gradient }
    }
    if (c.name === 'a:blipFill') return readPicture(c, from) ?? undefined
    if (c.name === 'a:pattFill') {
      // The colour most of a pattern is.
      const color = colourIn(kid(c, 'a:bgClr'), look.scheme, own) ?? colourIn(kid(c, 'a:fgClr'), look.scheme, own)
      if (color) return { kind: 'color', color }
    }
    if (c.name === 'a:grpFill') return group ?? null
  }
  return undefined
}

/** The fill a shape's style takes from the theme, by its number: 1001 and up are the theme's backgrounds. */
const styleFill = (ref: XmlNode | null, look: Look, size: { w: number; h: number }): PptxFill | null => {
  const idx = num(ref?.attrs.idx) ?? 0
  if (!ref || idx === 0 || idx === 1000) return null
  const own = colourIn(ref, look.scheme)
  const style = idx > 1000 ? themeList(look, 'a:bgFillStyleLst')[idx - 1001] : themeList(look, 'a:fillStyleLst')[idx - 1]
  if (!style) return own ? { kind: 'color', color: own } : null
  return readFill({ children: [style] }, look, look.themePart, size, null, own) ?? null
}

/** A line's width and colour: its own, then its placeholder's, then its style's. */
const readLine = (lines: Array<XmlNode | null>, ref: XmlNode | null, look: Look, from: Part): PptxLine | null => {
  const idx = num(ref?.attrs.idx) ?? 0
  const style = idx > 0 ? (themeList(look, 'a:lnStyleLst')[idx - 1] ?? null) : null
  const own = colourIn(ref, look.scheme)
  let fill: PptxFill | null | undefined
  for (const line of lines) {
    fill = readFill(line, look, from, { w: 1, h: 1 })
    if (fill !== undefined) break
  }
  if (fill === undefined && idx > 0) {
    fill = readFill(style, look, look.themePart, { w: 1, h: 1 }, null, own) ?? (own ? { kind: 'color', color: own } : undefined)
  }
  if (!fill || fill.kind === 'picture') return null
  const color = fill.kind === 'color' ? fill.color : fill.gradient.stops[Math.floor((fill.gradient.stops.length - 1) / 2)]?.color
  const width = num(said([...lines, style], 'w')) ?? 9525
  if (!color || width <= 0) return null
  const pointed = (end: string): boolean => {
    const type = lines.map((l) => kid(l, end)).find(Boolean)?.attrs.type
    return type !== undefined && type !== 'none'
  }
  return {
    width,
    color,
    ...(fill.kind === 'gradient' ? { gradient: fill.gradient } : {}),
    ...(pointed('a:headEnd') ? { startArrow: true } : {}),
    ...(pointed('a:tailEnd') ? { endArrow: true } : {})
  }
}

const shadowIn = (effects: XmlNode | null, look: Look, own?: string | null): PptxShadow | null => {
  const outer = kid(effects, 'a:outerShdw')
  const color = colourIn(outer, look.scheme, own)
  if (!outer || !color) return null
  const dist = num(outer.attrs.dist) ?? 0
  const dir = ((num(outer.attrs.dir) ?? 0) / 60_000 / 180) * Math.PI
  return { x: dist * Math.cos(dir), y: dist * Math.sin(dir), blur: num(outer.attrs.blurRad) ?? 0, color }
}

/* ------------------------------------------------------------ geometry */

/** A group's turn, or its flip, about its middle: made to everything in it. */
interface Turn {
  cx: number
  cy: number
  rotation: number
  flipH: boolean
  flipV: boolean
}

interface Frame {
  offX: number
  offY: number
  scaleX: number
  scaleY: number
  /** The groups it is in that are turned or flipped, the closest first. */
  turns: Turn[]
  /** The fill the group gives a shape that asks for it. */
  fill?: PptxFill | null
}

const IDENTITY: Frame = { offX: 0, offY: 0, scaleX: 1, scaleY: 1, turns: [] }

interface Place {
  box: PptxBox
  rotation: number
  flipH: boolean
  flipV: boolean
}

const wrap360 = (deg: number): number => Math.round((((deg % 360) + 360) % 360) * 100) / 100 % 360

/** Where an element's own transform puts it on the slide, or null when it has none. */
const placeOf = (spPr: XmlNode | null, frame: Frame): Place | null => {
  const xfrm = kid(spPr, 'a:xfrm') ?? kid(spPr, 'p:xfrm')
  const off = kid(xfrm, 'a:off')
  const ext = kid(xfrm, 'a:ext')
  const x = num(off?.attrs.x)
  const y = num(off?.attrs.y)
  const w = num(ext?.attrs.cx)
  const h = num(ext?.attrs.cy)
  if (!xfrm || x === undefined || y === undefined || w === undefined || h === undefined) return null
  let box: PptxBox = {
    x: frame.offX + x * frame.scaleX,
    y: frame.offY + y * frame.scaleY,
    w: w * frame.scaleX,
    h: h * frame.scaleY
  }
  let rotation = (num(xfrm.attrs.rot) ?? 0) / 60_000
  let flipH = isOn(xfrm.attrs.flipH)
  let flipV = isOn(xfrm.attrs.flipV)
  for (const turn of frame.turns) {
    let cx = box.x + box.w / 2
    let cy = box.y + box.h / 2
    if (turn.flipH) {
      cx = 2 * turn.cx - cx
      rotation = -rotation
      flipH = !flipH
    }
    if (turn.flipV) {
      cy = 2 * turn.cy - cy
      rotation = -rotation
      flipV = !flipV
    }
    if (turn.rotation) {
      const a = (turn.rotation / 180) * Math.PI
      const dx = cx - turn.cx
      const dy = cy - turn.cy
      cx = turn.cx + dx * Math.cos(a) - dy * Math.sin(a)
      cy = turn.cy + dx * Math.sin(a) + dy * Math.cos(a)
      rotation += turn.rotation
    }
    box = { x: cx - box.w / 2, y: cy - box.h / 2, w: box.w, h: box.h }
  }
  return { box, rotation: wrap360(rotation), flipH, flipV }
}

const boxOf = (spPr: XmlNode | null, frame: Frame): PptxBox | null => placeOf(spPr, frame)?.box ?? null

/** A place as a shape keeps it: only what is out of the ordinary. */
const placed = (at: Place | null): Pick<PptxPlaced, 'box' | 'rotation' | 'flipH' | 'flipV'> => ({
  box: at?.box ?? null,
  ...(at?.rotation ? { rotation: at.rotation } : {}),
  ...(at?.flipH ? { flipH: true } : {}),
  ...(at?.flipV ? { flipV: true } : {})
})

/** A group's children are placed in its own coordinates; this maps them onto the slide. */
const groupFrame = (grpSpPr: XmlNode | null, outer: Frame): Frame => {
  const xfrm = kid(grpSpPr, 'a:xfrm')
  const off = kid(xfrm, 'a:off')
  const ext = kid(xfrm, 'a:ext')
  const chOff = kid(xfrm, 'a:chOff')
  const chExt = kid(xfrm, 'a:chExt')
  const ox = num(off?.attrs.x) ?? 0
  const oy = num(off?.attrs.y) ?? 0
  const ex = num(ext?.attrs.cx) ?? 0
  const ey = num(ext?.attrs.cy) ?? 0
  const cx = num(chOff?.attrs.x) ?? 0
  const cy = num(chOff?.attrs.y) ?? 0
  const cex = num(chExt?.attrs.cx) || ex || 1
  const cey = num(chExt?.attrs.cy) || ey || 1
  const sx = ex / cex || 1
  const sy = ey / cey || 1
  const turn: Turn = {
    cx: outer.offX + (ox + ex / 2) * outer.scaleX,
    cy: outer.offY + (oy + ey / 2) * outer.scaleY,
    rotation: (num(xfrm?.attrs.rot) ?? 0) / 60_000,
    flipH: isOn(xfrm?.attrs.flipH),
    flipV: isOn(xfrm?.attrs.flipV)
  }
  return {
    offX: outer.offX + (ox - cx * sx) * outer.scaleX,
    offY: outer.offY + (oy - cy * sy) * outer.scaleY,
    scaleX: outer.scaleX * sx,
    scaleY: outer.scaleY * sy,
    turns: turn.rotation || turn.flipH || turn.flipV ? [turn, ...outer.turns] : outer.turns
  }
}

/* ------------------------------------------------------------ outlines */

const r0 = (n: number): number => Math.round(n)
/** A closed outline through its corners. */
const corners = (...points: Array<[number, number]>): string => `M${points.map(([x, y]) => `${r0(x)} ${r0(y)}`).join('L')}Z`
const arcTo = (rx: number, ry: number, x: number, y: number, sweep = 1): string => `A${r0(rx)} ${r0(ry)} 0 0 ${sweep} ${r0(x)} ${r0(y)}`
const oval = (x: number, y: number, w: number, h: number): string =>
  `M${r0(x)} ${r0(y + h / 2)}${arcTo(w / 2, h / 2, x + w, y + h / 2)}${arcTo(w / 2, h / 2, x, y + h / 2)}Z`
/** A box with each corner rounded (or cut) by its own amount: top left, top right, bottom right, bottom left. */
const cornered = (w: number, h: number, [a, b, c, d]: [number, number, number, number], cut = false): string => {
  const turn = (r: number, x: number, y: number): string => (r <= 0 ? '' : cut ? `L${r0(x)} ${r0(y)}` : arcTo(r, r, x, y))
  return (
    `M${r0(a)} 0L${r0(w - b)} 0${turn(b, w, b)}L${r0(w)} ${r0(h - c)}${turn(c, w - c, h)}` +
    `L${r0(d)} ${r0(h)}${turn(d, 0, h - d)}L0 ${r0(a)}${turn(a, a, 0)}Z`
  )
}
/** A star's points, alternately out to the box and in to `inner` of it. */
const starred = (w: number, h: number, n: number, inner: number): string =>
  corners(
    ...Array.from({ length: n * 2 }, (_, i): [number, number] => {
      const a = -Math.PI / 2 + (i * Math.PI) / n
      const k = i % 2 ? inner : 1
      return [w / 2 + (w / 2) * k * Math.cos(a), h / 2 + (h / 2) * k * Math.sin(a)]
    })
  )
/** The point at an angle round the box's oval: 60,000ths of a degree, clockwise from the right. */
const round = (w: number, h: number, at: number, k = 1): [number, number] => {
  const a = (at / 60_000 / 180) * Math.PI
  return [w / 2 + (w / 2) * k * Math.cos(a), h / 2 + (h / 2) * k * Math.sin(a)]
}
const arcOf = (w: number, h: number, from: number, to: number): string => {
  const span = ((to - from) % 21_600_000 + 21_600_000) % 21_600_000
  const [x, y] = round(w, h, to)
  return `A${r0(w / 2)} ${r0(h / 2)} 0 ${span > 10_800_000 ? 1 : 0} 1 ${r0(x)} ${r0(y)}`
}

type Adjusts = (name: string, otherwise: number) => number

/** The outlines the app draws itself, by PowerPoint's names for them. */
const PLAIN: Record<string, 'rectangle' | 'ellipse' | 'star'> = {
  rect: 'rectangle',
  flowChartProcess: 'rectangle',
  flowChartPredefinedProcess: 'rectangle',
  flowChartInternalStorage: 'rectangle',
  bevel: 'rectangle',
  foldedCorner: 'rectangle',
  actionButtonBlank: 'rectangle',
  ellipse: 'ellipse',
  flowChartConnector: 'ellipse',
  star5: 'star'
}

/** The rest of the outlines decks use, as paths. `s` is the box's short side, which PowerPoint measures its handles by. */
const DRAWN: Record<string, (w: number, h: number, s: number, adj: Adjusts) => string | string[]> = {
  trapezoid: (w, h, s, adj) => {
    const x = Math.min(w / 2, s * adj('adj', 0.25))
    return corners([x, 0], [w - x, 0], [w, h], [0, h])
  },
  flowChartManualOperation: (w, h) => corners([0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]),
  chevron: (w, h, s, adj) => {
    const x = Math.min(w, s * adj('adj', 0.5))
    return corners([0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h], [x, h / 2])
  },
  homePlate: (w, h, s, adj) => {
    const x = Math.min(w, s * adj('adj', 0.5))
    return corners([0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h])
  },
  hexagon: (w, h, s, adj) => {
    const x = Math.min(w / 2, s * adj('adj', 0.25))
    return corners([0, h / 2], [x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h])
  },
  flowChartPreparation: (w, h) => corners([0, h / 2], [w * 0.2, 0], [w * 0.8, 0], [w, h / 2], [w * 0.8, h], [w * 0.2, h]),
  octagon: (w, h, s, adj) => {
    const c = Math.min(s / 2, s * adj('adj', 0.29289))
    return cornered(w, h, [c, c, c, c], true)
  },
  diamond: (w, h) => corners([w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]),
  flowChartDecision: (w, h) => corners([w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]),
  rtTriangle: (w, h) => corners([0, 0], [w, h], [0, h]),
  flowChartMerge: (w, h) => corners([0, 0], [w, 0], [w / 2, h]),
  flowChartOffpageConnector: (w, h) => corners([0, 0], [w, 0], [w, h * 0.8], [w / 2, h], [0, h * 0.8]),
  plus: (w, h, s, adj) => {
    const a = Math.min(s / 2, s * adj('adj', 0.25))
    return corners([a, 0], [w - a, 0], [w - a, a], [w, a], [w, h - a], [w - a, h - a], [w - a, h], [a, h], [a, h - a], [0, h - a], [0, a], [a, a])
  },
  leftArrow: (w, h, s, adj) => {
    const x = Math.min(w, s * adj('adj2', 0.5))
    const y = (h / 2) * (1 - Math.min(1, adj('adj1', 0.5)))
    return corners([0, h / 2], [x, 0], [x, y], [w, y], [w, h - y], [x, h - y], [x, h])
  },
  upArrow: (w, h, s, adj) => {
    const y = Math.min(h, s * adj('adj2', 0.5))
    const x = (w / 2) * (1 - Math.min(1, adj('adj1', 0.5)))
    return corners([w / 2, 0], [w, y], [w - x, y], [w - x, h], [x, h], [x, y], [0, y])
  },
  downArrow: (w, h, s, adj) => {
    const y = h - Math.min(h, s * adj('adj2', 0.5))
    const x = (w / 2) * (1 - Math.min(1, adj('adj1', 0.5)))
    return corners([w / 2, h], [0, y], [x, y], [x, 0], [w - x, 0], [w - x, y], [w, y])
  },
  leftRightArrow: (w, h, s, adj) => {
    const x = Math.min(w / 2, s * adj('adj2', 0.5))
    const y = (h / 2) * (1 - Math.min(1, adj('adj1', 0.5)))
    return corners([0, h / 2], [x, 0], [x, y], [w - x, y], [w - x, 0], [w, h / 2], [w - x, h], [w - x, h - y], [x, h - y], [x, h])
  },
  upDownArrow: (w, h, s, adj) => {
    const y = Math.min(h / 2, s * adj('adj2', 0.5))
    const x = (w / 2) * (1 - Math.min(1, adj('adj1', 0.5)))
    return corners([w / 2, 0], [w, y], [w - x, y], [w - x, h - y], [w, h - y], [w / 2, h], [0, h - y], [x, h - y], [x, y], [0, y])
  },
  notchedRightArrow: (w, h, s, adj) => {
    const x = w - Math.min(w, s * adj('adj2', 0.5))
    const y = (h / 2) * (1 - Math.min(1, adj('adj1', 0.5)))
    const notch = h / 2 > 0 ? ((h / 2 - y) * (w - x)) / (h / 2) : 0
    return corners([0, y], [x, y], [x, 0], [w, h / 2], [x, h], [x, h - y], [0, h - y], [notch, h / 2])
  },
  round1Rect: (w, h, s, adj) => cornered(w, h, [0, s * adj('adj', 0.16667), 0, 0]),
  round2SameRect: (w, h, s, adj) => {
    const [a, b] = [Math.min(s / 2, s * adj('adj1', 0.16667)), Math.min(s / 2, s * adj('adj2', 0))]
    return cornered(w, h, [a, a, b, b])
  },
  round2DiagRect: (w, h, s, adj) => {
    const [a, b] = [Math.min(s / 2, s * adj('adj1', 0.16667)), Math.min(s / 2, s * adj('adj2', 0))]
    return cornered(w, h, [a, b, a, b])
  },
  snip1Rect: (w, h, s, adj) => cornered(w, h, [0, s * adj('adj', 0.16667), 0, 0], true),
  snip2SameRect: (w, h, s, adj) => {
    const [a, b] = [s * adj('adj1', 0.16667), s * adj('adj2', 0)]
    return cornered(w, h, [a, a, b, b], true)
  },
  snip2DiagRect: (w, h, s, adj) => {
    const [a, b] = [s * adj('adj1', 0), s * adj('adj2', 0.16667)]
    return cornered(w, h, [a, b, a, b], true)
  },
  flowChartDelay: (w, h) => `M0 0L${r0(w / 2)} 0${arcTo(w / 2, h / 2, w / 2, h)}L0 ${r0(h)}Z`,
  teardrop: (w, h) => `M0 ${r0(h / 2)}${arcTo(w / 2, h / 2, w / 2, 0)}L${r0(w)} 0L${r0(w)} ${r0(h / 2)}${arcTo(w / 2, h / 2, w / 2, h)}${arcTo(w / 2, h / 2, 0, h / 2)}Z`,
  donut: (w, h, s, adj) => {
    const d = Math.min(s / 2, s * adj('adj', 0.25))
    return oval(0, 0, w, h) + oval(d, d, w - 2 * d, h - 2 * d)
  },
  frame: (w, h, s, adj) => {
    const d = Math.min(s / 2, s * adj('adj1', 0.125))
    return corners([0, 0], [w, 0], [w, h], [0, h]) + corners([d, d], [w - d, d], [w - d, h - d], [d, h - d])
  },
  halfFrame: (w, h, s, adj) => {
    const [x, y] = [s * adj('adj2', 0.33333), s * adj('adj1', 0.33333)]
    return corners([0, 0], [w, 0], [w - (y * w) / h, y], [x, y], [x, h - (x * h) / w], [0, h])
  },
  corner: (w, h, s, adj) => {
    const [y, x] = [s * adj('adj1', 0.5), s * adj('adj2', 0.5)]
    return corners([0, 0], [x, 0], [x, h - y], [w, h - y], [w, h], [0, h])
  },
  heart: (w, h) =>
    `M${r0(w / 2)} ${r0(h / 4)}C${r0(w * 0.7083)} ${r0(-h / 3)} ${r0(w * 1.5208)} ${r0(h / 4)} ${r0(w / 2)} ${r0(h)}` +
    `C${r0(-w * 0.5208)} ${r0(h / 4)} ${r0(w * 0.2917)} ${r0(-h / 3)} ${r0(w / 2)} ${r0(h / 4)}Z`,
  star4: (w, h, _s, adj) => starred(w, h, 4, adj('adj', 0.125) * 2),
  star6: (w, h, _s, adj) => starred(w, h, 6, adj('adj', 0.28868) * 2),
  star8: (w, h, _s, adj) => starred(w, h, 8, adj('adj', 0.375) * 2),
  star10: (w, h, _s, adj) => starred(w, h, 10, adj('adj', 0.42533) * 2),
  star12: (w, h, _s, adj) => starred(w, h, 12, adj('adj', 0.375) * 2),
  star16: (w, h, _s, adj) => starred(w, h, 16, adj('adj', 0.375) * 2),
  star24: (w, h, _s, adj) => starred(w, h, 24, adj('adj', 0.375) * 2),
  star32: (w, h, _s, adj) => starred(w, h, 32, adj('adj', 0.375) * 2),
  mathPlus: (w, h, s, adj) => {
    const [x, y, t] = [w * 0.13255, h * 0.13255, (s * adj('adj1', 0.2352)) / 2]
    const [cx, cy] = [w / 2, h / 2]
    return corners([x, cy - t], [cx - t, cy - t], [cx - t, y], [cx + t, y], [cx + t, cy - t], [w - x, cy - t], [w - x, cy + t], [cx + t, cy + t], [cx + t, h - y], [cx - t, h - y], [cx - t, cy + t], [x, cy + t])
  },
  mathMinus: (w, h, _s, adj) => {
    const [x, t] = [w * 0.13255, (h * adj('adj1', 0.2352)) / 2]
    return corners([x, h / 2 - t], [w - x, h / 2 - t], [w - x, h / 2 + t], [x, h / 2 + t])
  },
  mathEqual: (w, h, _s, adj) => {
    const [x, t, gap] = [w * 0.13255, h * adj('adj1', 0.2352), (h * adj('adj2', 0.1176)) / 2]
    const bar = (y: number): string => corners([x, y], [w - x, y], [w - x, y + t], [x, y + t])
    return bar(h / 2 - gap - t) + bar(h / 2 + gap)
  },
  mathMultiply: (w, h, s, adj) => {
    const half = (Math.hypot(w, h) * 0.51965) / 2
    const t = (s * adj('adj1', 0.2352)) / 2
    const a = Math.atan2(h, w)
    const arm = (at: number): string => {
      const [ux, uy] = [Math.cos(at), Math.sin(at)]
      const p = (k: number, d: number): [number, number] => [w / 2 + ux * k - uy * d, h / 2 + uy * k + ux * d]
      return corners(p(-half, -t), p(half, -t), p(half, t), p(-half, t))
    }
    // Two pieces, not one: where they cross is filled, not a hole.
    return [arm(a), arm(-a)]
  },
  pie: (w, h, _s, adj) => {
    const [from, to] = [adj('adj1', 0) * 100_000, adj('adj2', 162) * 100_000]
    const [x, y] = round(w, h, from)
    return `M${r0(w / 2)} ${r0(h / 2)}L${r0(x)} ${r0(y)}${arcOf(w, h, from, to)}Z`
  },
  chord: (w, h, _s, adj) => {
    const [from, to] = [adj('adj1', 27) * 100_000, adj('adj2', 162) * 100_000]
    const [x, y] = round(w, h, from)
    return `M${r0(x)} ${r0(y)}${arcOf(w, h, from, to)}Z`
  },
  blockArc: (w, h, s, adj) => {
    const [from, to] = [adj('adj1', 108) * 100_000, adj('adj2', 0) * 100_000]
    const k = 1 - (2 * Math.min(s / 2, s * adj('adj3', 0.25))) / Math.max(1, Math.min(w, h))
    const span = ((to - from) % 21_600_000 + 21_600_000) % 21_600_000
    const [x, y] = round(w, h, from)
    const [ix, iy] = round(w, h, to, k)
    const [sx, sy] = round(w, h, from, k)
    return `M${r0(x)} ${r0(y)}${arcOf(w, h, from, to)}L${r0(ix)} ${r0(iy)}A${r0((w / 2) * k)} ${r0((h / 2) * k)} 0 ${span > 10_800_000 ? 1 : 0} 0 ${r0(sx)} ${r0(sy)}Z`
  },
  wedgeRectCallout: (w, h, _s, adj) => callout(w, h, 0, w * (0.5 + adj('adj1', -0.20833)), h * (0.5 + adj('adj2', 0.625))),
  wedgeRoundRectCallout: (w, h, s, adj) =>
    callout(w, h, Math.min(s / 2, s * adj('adj3', 0.16667)), w * (0.5 + adj('adj1', -0.20833)), h * (0.5 + adj('adj2', 0.625))),
  wedgeEllipseCallout: (w, h, _s, adj) => {
    const [x, y] = [w * (0.5 + adj('adj1', -0.20833)), h * (0.5 + adj('adj2', 0.625))]
    const a = (Math.atan2((y - h / 2) / h, (x - w / 2) / w) / Math.PI) * 10_800_000
    const [fx, fy] = round(w, h, a + 660_000)
    return `M${r0(x)} ${r0(y)}L${r0(fx)} ${r0(fy)}${arcOf(w, h, a + 660_000, a - 660_000)}Z`
  },
  flowChartDocument: (w, h) =>
    `M0 0L${r0(w)} 0L${r0(w)} ${r0(h * 0.8)}C${r0(w / 2)} ${r0(h * 0.8)} ${r0(w / 2)} ${r0(h * 1.1)} 0 ${r0(h * 0.93)}Z`
}

/** A speech bubble: a box, its corners rounded by `r`, with a point out to (x, y) from the side that faces it. */
const callout = (w: number, h: number, r: number, x: number, y: number): string => {
  const dx = x - w / 2
  const dy = y - h / 2
  const flat = Math.abs(dx) * h > Math.abs(dy) * w
  // The foot of the point: a sixth to five twelfths along its side, at the end nearer the tip.
  const near = (tip: number, long: number): [number, number] => (tip < 0 ? [long / 6, (long * 5) / 12] : [(long * 7) / 12, (long * 5) / 6])
  const [x1, x2] = near(dx, w)
  const [y1, y2] = near(dy, h)
  const tip = `L${r0(x)} ${r0(y)}`
  const at = (px: number, py: number): string => `L${r0(px)} ${r0(py)}`
  const top = !flat && dy < 0 ? at(x1, 0) + tip + at(x2, 0) : ''
  const right = flat && dx > 0 ? at(w, y1) + tip + at(w, y2) : ''
  const bottom = !flat && dy >= 0 ? at(x2, h) + tip + at(x1, h) : ''
  const left = flat && dx <= 0 ? at(0, y2) + tip + at(0, y1) : ''
  const turn = (px: number, py: number): string => (r > 0 ? arcTo(r, r, px, py) : '')
  return (
    `M${r0(r)} 0${top}${at(w - r, 0)}${turn(w, r)}${right}${at(w, h - r)}${turn(w - r, h)}` +
    `${bottom}${at(r, h)}${turn(0, h - r)}${left}${at(0, r)}${turn(r, 0)}Z`
  )
}

/** Outlines that are a line and hold no fill. */
const STROKED: Record<string, (w: number, h: number, s: number, adj: Adjusts) => string> = {
  bentConnector2: (w, h) => `M0 0L${r0(w)} 0L${r0(w)} ${r0(h)}`,
  bentConnector3: (w, h, _s, adj) => `M0 0L${r0(w * adj('adj1', 0.5))} 0L${r0(w * adj('adj1', 0.5))} ${r0(h)}L${r0(w)} ${r0(h)}`,
  bentConnector4: (w, h, _s, adj) => {
    const [x, y] = [w * adj('adj1', 0.5), h * adj('adj2', 0.5)]
    return `M0 0L${r0(x)} 0L${r0(x)} ${r0(y)}L${r0(w)} ${r0(y)}L${r0(w)} ${r0(h)}`
  },
  curvedConnector2: (w, h) => `M0 0C${r0(w / 2)} 0 ${r0(w)} ${r0(h / 2)} ${r0(w)} ${r0(h)}`,
  curvedConnector3: (w, h, _s, adj) => {
    const x = w * adj('adj1', 0.5)
    return `M0 0C${r0(x / 2)} 0 ${r0(x)} ${r0(h / 4)} ${r0(x)} ${r0(h / 2)}C${r0(x)} ${r0(h * 0.75)} ${r0((x + w) / 2)} ${r0(h)} ${r0(w)} ${r0(h)}`
  },
  arc: (w, h, _s, adj) => {
    const [from, to] = [adj('adj1', 162) * 100_000, adj('adj2', 0) * 100_000]
    const [x, y] = round(w, h, from)
    return `M${r0(x)} ${r0(y)}${arcOf(w, h, from, to)}`
  },
  leftBracket: (w, h, s, adj) => {
    const y = Math.min(h / 2, s * adj('adj', 0.08333))
    return `M${r0(w)} ${r0(h)}${arcTo(w, y, 0, h - y)}L0 ${r0(y)}${arcTo(w, y, w, 0)}`
  },
  rightBracket: (w, h, s, adj) => {
    const y = Math.min(h / 2, s * adj('adj', 0.08333))
    return `M0 0${arcTo(w, y, w, y)}L${r0(w)} ${r0(h - y)}${arcTo(w, y, 0, h)}`
  },
  leftBrace: (w, h, s, adj) => {
    const r = Math.min(h / 4, s * adj('adj1', 0.08333))
    const m = h * adj('adj2', 0.5)
    return `M${r0(w)} ${r0(h)}${arcTo(w / 2, r, w / 2, h - r)}L${r0(w / 2)} ${r0(m + r)}${arcTo(w / 2, r, 0, m, 0)}${arcTo(w / 2, r, w / 2, m - r, 0)}L${r0(w / 2)} ${r0(r)}${arcTo(w / 2, r, w, 0)}`
  },
  rightBrace: (w, h, s, adj) => {
    const r = Math.min(h / 4, s * adj('adj1', 0.08333))
    const m = h * adj('adj2', 0.5)
    return `M0 0${arcTo(w / 2, r, w / 2, r)}L${r0(w / 2)} ${r0(m - r)}${arcTo(w / 2, r, w, m, 0)}${arcTo(w / 2, r, w / 2, m + r, 0)}L${r0(w / 2)} ${r0(h - r)}${arcTo(w / 2, r, 0, h)}`
  }
}

/** A freeform's points, when they are plain numbers and not worked out from handles. */
const pointsOf = (node: XmlNode): Array<[number, number]> | null => {
  const out: Array<[number, number]> = []
  for (const pt of kids(node, 'a:pt')) {
    const x = num(pt.attrs.x)
    const y = num(pt.attrs.y)
    if (x === undefined || y === undefined) return null
    out.push([x, y])
  }
  return out
}

/**
 * A freeform drawn as an outline the app has, when that is what it is.
 *
 * Canva, Google Slides and Pitch write every box, rounded card and circle as
 * a freeform, and one kept as a box can be recoloured and rounded here like
 * any other.
 */
const plainOutline = (points: Array<{ x: number; y: number; curved: boolean }>, w: number, h: number): PptxOutline | null => {
  const near = (a: number, b: number, long: number): boolean => Math.abs(a - b) <= long * 0.004 + 1
  const onLeft = (p: { x: number }): boolean => near(p.x, 0, w)
  const onRight = (p: { x: number }): boolean => near(p.x, w, w)
  const onTop = (p: { y: number }): boolean => near(p.y, 0, h)
  const onBottom = (p: { y: number }): boolean => near(p.y, h, h)
  const distinct = points.filter((p, i) => {
    const last = points[(i + points.length - 1) % points.length]
    return points.length === 1 || !last || !near(p.x, last.x, w) || !near(p.y, last.y, h)
  })
  if (distinct.some((p) => !onLeft(p) && !onRight(p) && !onTop(p) && !onBottom(p))) return null
  const curves = distinct.filter((p) => p.curved).length
  const corner = (p: { x: number; y: number }): boolean => (onLeft(p) || onRight(p)) && (onTop(p) || onBottom(p))
  if (curves === 0) return distinct.length >= 4 && distinct.filter(corner).length >= 4 && distinct.every(corner) ? { kind: 'rectangle' } : null
  if (distinct.some(corner)) return null
  const middle = (p: { x: number; y: number }): boolean => near(p.x, w / 2, w) || near(p.y, h / 2, h)
  if (distinct.length === 4 && curves === 4 && distinct.every(middle)) return { kind: 'ellipse' }
  if (curves !== 4) return null
  // Each side's two ends are one radius in from its corners.
  const reach = distinct.map((p) => (onTop(p) || onBottom(p) ? Math.min(p.x, w - p.x) : Math.min(p.y, h - p.y)))
  const radius = reach.reduce((a, b) => a + b, 0) / reach.length
  return reach.every((r) => Math.abs(r - radius) <= Math.min(w, h) * 0.06) ? { kind: 'rounded', radius } : null
}

/** A freeform's outline, scaled from its own units to its box; null when it cannot be read. */
const freeform = (geom: XmlNode, size: { w: number; h: number }): PptxOutline | null => {
  const parts: Array<{ d: string; fill: boolean; line: boolean }> = []
  const drawn = kids(kid(geom, 'a:pathLst'), 'a:path')
  let plain: PptxOutline | null = null
  for (const p of drawn) {
    const kx = size.w / (num(p.attrs.w) || size.w || 1)
    const ky = size.h / (num(p.attrs.h) || size.h || 1)
    let d = ''
    let at: [number, number] = [0, 0]
    let closed = false
    const ends: Array<{ x: number; y: number; curved: boolean }> = []
    const put = ([x, y]: [number, number]): string => `${r0(x * kx)} ${r0(y * ky)}`
    for (const c of p.children) {
      if (c.name === 'a:close') {
        d += 'Z'
        closed = true
        continue
      }
      if (c.name === 'a:arcTo') {
        const [rw, rh, from, sweep] = ['wR', 'hR', 'stAng', 'swAng'].map((k) => num(c.attrs[k]))
        if (rw === undefined || rh === undefined || from === undefined || sweep === undefined) return null
        const point = (a: number): [number, number] => {
          const rad = (a / 60_000 / 180) * Math.PI
          return [rw * Math.cos(rad), rh * Math.sin(rad)]
        }
        const [sx, sy] = point(from)
        const [ex, ey] = point(from + sweep)
        at = [at[0] - sx + ex, at[1] - sy + ey]
        d += `A${r0(rw * kx)} ${r0(rh * ky)} 0 ${Math.abs(sweep) > 10_800_000 ? 1 : 0} ${sweep >= 0 ? 1 : 0} ${put(at)}`
        ends.push({ x: at[0] * kx, y: at[1] * ky, curved: true })
        continue
      }
      const points = pointsOf(c)
      const letter = { 'a:moveTo': 'M', 'a:lnTo': 'L', 'a:cubicBezTo': 'C', 'a:quadBezTo': 'Q' }[c.name]
      if (!letter) continue
      if (!points || points.length === 0) return null
      d += letter + points.map(put).join(' ')
      at = points[points.length - 1] as [number, number]
      if (letter !== 'M' || ends.length === 0) ends.push({ x: at[0] * kx, y: at[1] * ky, curved: letter === 'C' || letter === 'Q' })
    }
    if (!d) continue
    if (drawn.length === 1 && closed && (d.match(/M/g) ?? []).length === 1) plain = plainOutline(ends, size.w, size.h)
    parts.push({ d, fill: p.attrs.fill !== 'none' && closed, line: !isOff(p.attrs.stroke) })
  }
  if (plain) return plain
  return parts.length ? { kind: 'path', w: size.w, h: size.h, parts } : null
}

/** A shape's outline: PowerPoint's named one, or its freeform. */
const outlineOf = (spPr: XmlNode | null, size: { w: number; h: number }): PptxOutline | null => {
  const custom = kid(spPr, 'a:custGeom')
  if (custom) return freeform(custom, size)
  const geom = kid(spPr, 'a:prstGeom')
  const name = geom?.attrs.prst ?? 'rect'
  const { w, h } = size
  const s = Math.min(w, h)
  const set = new Map(
    kids(kid(geom, 'a:avLst'), 'a:gd').map((gd) => [gd.attrs.name ?? '', num(/^val (-?[\d.]+)$/.exec(gd.attrs.fmla ?? '')?.[1])] as const)
  )
  const adj: Adjusts = (key, otherwise) => {
    const v = set.get(key)
    return v === undefined ? otherwise : v / 100_000
  }
  const drawn = (d: string | string[], fill = true): PptxOutline => ({ kind: 'path', w, h, parts: [d].flat().map((one) => ({ d: one, fill, line: true })) })
  const plain = PLAIN[name]
  if (plain) return { kind: plain }
  if (name === 'roundRect' || name === 'flowChartAlternateProcess') return { kind: 'rounded', radius: Math.min(s / 2, s * adj('adj', 0.16667)) }
  if (name === 'flowChartTerminator') return { kind: 'rounded', radius: s / 2 }
  if (name === 'line' || name === 'straightConnector1') return { kind: 'line' }
  if (name === 'triangle' || name === 'flowChartExtract') {
    const tip = name === 'triangle' ? adj('adj', 0.5) : 0.5
    return Math.abs(tip - 0.5) < 0.02 ? { kind: 'triangle' } : drawn(corners([w * tip, 0], [w, h], [0, h]))
  }
  if (name === 'parallelogram') return { kind: 'parallelogram', lean: Math.min(w, s * adj('adj', 0.25)) }
  if (name === 'flowChartInputOutput') return { kind: 'parallelogram', lean: w * 0.2 }
  if (name === 'rightArrow') {
    const head = Math.min(w, s * adj('adj2', 0.5))
    const y = (h / 2) * (1 - Math.min(1, adj('adj1', 0.5)))
    // The app's arrow has a head four tenths of its length: one much like that is it, and can be recoloured.
    if (Math.abs(head / (w || 1) - 0.4) < 0.12) return { kind: 'arrow' }
    return drawn(corners([0, y], [w - head, y], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h - y], [0, h - y]))
  }
  if (DRAWN[name]) return drawn((DRAWN[name] as (typeof DRAWN)[string])(w, h, s, adj))
  if (STROKED[name]) return drawn((STROKED[name] as (typeof STROKED)[string])(w, h, s, adj), false)
  return null
}

/** The room an outline leaves its words, in from its box on each side: EMU. */
const innerRoom = (outline: PptxOutline | null, name: string, { w, h }: { w: number; h: number }): PptxEdges => {
  const even = (x: number, y = x): PptxEdges => ({ l: x, t: y, r: x, b: y })
  if (outline?.kind === 'ellipse') return even(w * 0.1464, h * 0.1464)
  if (outline?.kind === 'rounded') return even(outline.radius * 0.29289)
  if (outline?.kind === 'triangle') return { l: w * 0.25, t: h * 0.5, r: w * 0.25, b: 0 }
  if (name === 'diamond' || name === 'flowChartDecision') return even(w * 0.25, h * 0.25)
  if (outline?.kind === 'parallelogram') return even(outline.lean / 2, 0)
  if (name === 'chevron' || name === 'hexagon') return even(Math.min(w, h) * 0.2, 0)
  if (name === 'homePlate') return { l: 0, t: 0, r: Math.min(w, h) * 0.25, b: 0 }
  if (outline?.kind === 'arrow' || name === 'rightArrow') return { l: 0, t: h * 0.25, r: Math.min(w, h) * 0.25, b: h * 0.25 }
  if (name === 'leftArrow') return { l: Math.min(w, h) * 0.25, t: h * 0.25, r: 0, b: h * 0.25 }
  return even(0)
}

/* ------------------------------------------------------------ text */

const ALIGN: Record<string, PptxParagraph['align']> = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }

/** What the words of a shape take their look from, after what they say themselves. */
interface TextStyles {
  /** List styles, the closest first: the shape's own, its placeholder's on the layout and the master, the master's. */
  lists: Array<XmlNode | null>
  /** What the shape's style, or a table's, gives words that no list above gives. */
  ref?: { color?: string | null; font?: string | null; bold?: boolean }
  /** What is left when nothing else says: the presentation's defaults. */
  last: Array<XmlNode | null>
  /** PowerPoint's shrink on overflow, as it last worked it out. */
  scale: number
  tighter: number
  /** The slide's number, for a field that shows it. */
  number: number
}

const levelIn = (list: XmlNode | null, level: number): XmlNode | null => kid(list, `a:lvl${Math.min(level, 8) + 1}pPr`) ?? kid(list, 'a:defPPr')

const fontNamed = (face: string | undefined, look: Look): string | null => {
  if (!face) return null
  if (face.startsWith('+mj')) return look.fonts.major
  if (face.startsWith('+mn')) return look.fonts.minor
  return face
}

/** The look a run ends up with: its own, then each style it comes under. */
const lookOf = (rPr: XmlNode | null, levels: Array<XmlNode | null>, last: Array<XmlNode | null>, styles: TextStyles, look: Look): Omit<PptxRun, 'text'> => {
  const close = [rPr, ...levels.map((l) => kid(l, 'a:defRPr'))]
  const far = last.map((l) => kid(l, 'a:defRPr'))
  const all = [...close, ...far]
  const colorIn = (nodes: Array<XmlNode | null>): string | null => {
    for (const node of nodes) {
      const fill = readFill(node, look, look.themePart, { w: 1, h: 1 })
      if (fill?.kind === 'color') return fill.color
      if (fill?.kind === 'gradient') return fill.gradient.stops[0]?.color ?? null
      if (fill === null) return 'rgba(0,0,0,0)'
    }
    return null
  }
  const fontIn = (nodes: Array<XmlNode | null>): string | null => {
    for (const node of nodes) {
      const font = fontNamed(kid(node, 'a:latin')?.attrs.typeface, look)
      if (font) return font
    }
    return null
  }
  const out: Omit<PptxRun, 'text'> = {}
  const size = num(said(all, 'sz'))
  // Raised or lowered letters are set at two thirds of their size.
  const raised = num(said(all, 'baseline')) ? 2 / 3 : 1
  out.size = Math.round(((size ?? 1800) / 100) * styles.scale * raised * 100) / 100
  const bold = said(close, 'b') ?? (styles.ref?.bold === undefined ? said(far, 'b') : styles.ref.bold ? '1' : '0')
  if (isOn(bold)) out.bold = true
  if (isOn(said(all, 'i'))) out.italic = true
  const underline = said(all, 'u')
  if (underline && underline !== 'none') out.underline = true
  const strike = said(all, 'strike')
  if (strike && strike !== 'noStrike') out.strike = true
  const caps = said(all, 'cap')
  if (caps && caps !== 'none') out.caps = true
  const spacing = num(said(all, 'spc'))
  if (spacing) out.spacing = spacing / 100
  out.color = colorIn(close) ?? styles.ref?.color ?? colorIn(far) ?? look.scheme.get('tx1') ?? '#000000'
  const link = kid(rPr, 'a:hlinkClick')
  // A link is the theme's link colour, underlined, whatever the run says — unless it is told to keep its own.
  if (link?.attrs['r:id'] && findFirst(link, 'ahyp:hlinkClr')?.attrs.val !== 'tx') {
    out.color = look.scheme.get('hlink') ?? out.color
    out.underline = true
  }
  const font = fontIn(close) ?? styles.ref?.font ?? fontIn(far) ?? look.fonts.minor
  if (font) out.font = font
  const line = kid(rPr, 'a:ln')
  const lineFill = readFill(line, look, look.themePart, { w: 1, h: 1 })
  if (line && lineFill?.kind === 'color') out.outline = { width: num(line.attrs.w) ?? 9525, color: lineFill.color }
  for (const node of all) {
    const effects = kid(node, 'a:effectLst')
    if (!effects) continue
    const shadow = shadowIn(effects, look)
    if (shadow) out.shadow = shadow
    break
  }
  return out
}

/** A paragraph's words alone. */
const wordsOf = (p: XmlNode): string =>
  p.children
    .map((c) => (c.name === 'a:r' || c.name === 'a:fld' ? (kid(c, 'a:t')?.text ?? '') : c.name === 'a:br' ? '\n' : ''))
    .join('')

const readParagraph = (p: XmlNode, styles: TextStyles, look: Look): PptxParagraph => {
  const pPr = kid(p, 'a:pPr')
  const level = num(pPr?.attrs.lvl) ?? 0
  const levels = styles.lists.map((l) => levelIn(l, level))
  const last = styles.last.map((l) => levelIn(l, level))
  const all = [pPr, ...levels, ...last]
  const dressed = (text: string, rPr: XmlNode | null): PptxRun => ({ text, ...lookOf(rPr, [pPr, ...levels], last, styles, look) })
  const runs: PptxRun[] = []
  for (const c of p.children) {
    if (c.name === 'a:r' || c.name === 'a:fld') {
      const shown = c.name === 'a:fld' && c.attrs.type === 'slidenum' ? String(styles.number) : (kid(c, 'a:t')?.text ?? '')
      runs.push(dressed(shown, kid(c, 'a:rPr')))
    } else if (c.name === 'a:br') {
      runs.push(dressed('\n', kid(c, 'a:rPr')))
    }
  }
  // An empty line is as tall as what would be typed on it.
  if (runs.length === 0) runs.push(dressed('', kid(p, 'a:endParaRPr')))
  const text = runs.map((r) => r.text).join('')

  const marked = ((): XmlNode | null => {
    for (const node of all) {
      const mark = node?.children.find((c) => /^a:bu(None|Char|AutoNum|Blip)$/.test(c.name))
      if (mark) return mark
    }
    return null
  })()
  const bullet = marked !== null && marked.name !== 'a:buNone'

  /** A spacing: a share of the text's size, or points. */
  const spacing = (name: string): { times?: number; points?: number } => {
    for (const node of all) {
      const at = kid(node, name)
      if (!at) continue
      const pct = kid(at, 'a:spcPct')?.attrs.val
      const pts = num(kid(at, 'a:spcPts')?.attrs.val)
      // Some files write the percentage out: "90%".
      if (pct) return { times: pct.endsWith('%') ? Number(pct.slice(0, -1)) / 100 : share(pct) }
      if (pts !== undefined) return { points: pts / 100 }
    }
    return {}
  }
  const lines = spacing('a:lnSpc')
  const size = runs.find((r) => r.size)?.size ?? 18
  const around = (name: string): number => {
    const s = spacing(name)
    return s.points !== undefined ? s.points : (s.times ?? 0) * size * 1.2
  }
  const before = around('a:spcBef')
  const after = around('a:spcAft')
  const margin = num(said(all, 'marL')) ?? 0
  const indent = num(said(all, 'indent')) ?? 0
  const lineSpacing = (lines.times ?? 1) - styles.tighter
  return {
    text,
    runs,
    align: ALIGN[said(all, 'algn') ?? ''],
    bullet,
    // How it is written for now; which number it is depends on those before it (readText).
    ...(marked?.name === 'a:buAutoNum' ? { mark: `${marked.attrs.type ?? 'arabicPeriod'}|${marked.attrs.startAt ?? 1}` } : {}),
    level,
    ...(lines.points !== undefined ? { linePoints: lines.points } : lineSpacing !== 1 ? { lineSpacing } : {}),
    ...(before ? { before } : {}),
    ...(after ? { after } : {}),
    ...(margin > 0 ? { margin } : {}),
    ...(indent ? { indent } : {})
  }
}

const ROMAN: Array<[number, string]> = [
  [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']
]

/** A number in one of PowerPoint's ways of writing it: `alphaLcParenR` 3 is "c)". */
const numeral = (scheme: string, n: number): string => {
  let written = String(n)
  if (scheme.startsWith('alpha')) written = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26))
  if (scheme.startsWith('roman')) {
    let left = n
    written = ''
    for (const [value, sign] of ROMAN) for (; left >= value; left -= value) written += sign
  }
  if (scheme.includes('Uc')) written = written.toUpperCase()
  return scheme.endsWith('ParenBoth') ? `(${written})` : scheme.endsWith('ParenR') ? `${written})` : scheme.endsWith('Plain') ? written : `${written}.`
}

/** Gives each numbered paragraph its number. They run on past deeper points and empty lines, and start again after a point with none. */
const count = (paragraphs: PptxParagraph[]): PptxParagraph[] => {
  const at: Array<{ how: string; n: number } | undefined> = []
  return paragraphs.map((p) => {
    if (!p.text.trim()) return p.mark ? { ...p, mark: undefined } : p
    at.length = Math.min(at.length, p.level + 1)
    if (!p.mark) {
      at.length = Math.min(at.length, p.level)
      return p
    }
    const before = at[p.level]
    const [scheme = '', start] = p.mark.split('|')
    const n = before?.how === p.mark ? before.n + 1 : Number(start) || 1
    at[p.level] = { how: p.mark, n }
    return { ...p, mark: numeral(scheme, n) }
  })
}

/** Collapses the spacing PowerPoint keeps between runs without losing the lines. */
const tidy = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0\u200b]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')

/** A text body: its paragraphs and how they sit in its shape. `bodies` are what it inherits from, the closest first. */
const readText = (
  body: XmlNode,
  bodies: Array<XmlNode | null>,
  styles: Omit<TextStyles, 'scale' | 'tighter'>,
  look: Look,
  inner: PptxEdges
): PptxText => {
  const own = kid(body, 'a:bodyPr')
  const all = [own, ...bodies.map((b) => kid(b, 'a:bodyPr'))]
  const shrunk = kid(own, 'a:normAutofit')
  const full: TextStyles = {
    ...styles,
    lists: [kid(body, 'a:lstStyle'), ...styles.lists],
    scale: share(shrunk?.attrs.fontScale, 1) || 1,
    tighter: share(shrunk?.attrs.lnSpcReduction)
  }
  const anchor = said(all, 'anchor')
  const turned = said(all, 'vert')
  const side = (name: string, otherwise: number): number => num(said(all, name)) ?? otherwise
  return {
    paragraphs: count(kids(body, 'a:p').map((p) => readParagraph(p, full, look))),
    anchor: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top',
    insets: {
      l: inner.l + side('lIns', 91_440),
      t: inner.t + side('tIns', 45_720),
      r: inner.r + side('rIns', 91_440),
      b: inner.b + side('bIns', 45_720)
    },
    wrap: said(all, 'wrap') !== 'none',
    turn: turned === 'vert' || turned === 'eaVert' ? 90 : turned === 'vert270' ? 270 : 0,
    ...(isOn(said(all, 'spcFirstLastPara')) ? { outer: true } : {})
  }
}

/* ------------------------------------------------------------ placeholders */

/** A placeholder's type as the spec defaults it, so slide and layout can be matched. */
const phType = (ph: XmlNode | null): string | null => (ph ? (ph.attrs.type ?? 'body') : null)
const sameKind = (a: string, b: string): boolean => {
  const norm = (t: string): string => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' ? 'body' : t)
  return norm(a) === norm(b)
}
/** The placeholder an element fills, whatever kind of element it is. */
const phOf = (node: XmlNode): XmlNode | null => {
  const nv = node.children.find((c) => /^p:nv(Sp|Pic|GraphicFrame|CxnSp)Pr$/.test(c.name))
  return path(nv, 'p:nvPr', 'p:ph')
}

const findPlaceholder = (tree: XmlNode | null, type: string, idx: string | undefined): XmlNode | null => {
  if (!tree) return null
  const withPh = findAll(tree, 'p:sp')
    .map((sp) => ({ sp, ph: phOf(sp) }))
    .filter((x): x is { sp: XmlNode; ph: XmlNode } => x.ph !== null)
  return (
    (idx !== undefined ? withPh.find((x) => x.ph.attrs.idx === idx)?.sp : undefined) ??
    withPh.find((x) => sameKind(phType(x.ph) as string, type))?.sp ??
    null
  )
}

/** The master's list style for a kind of placeholder. */
const masterStyle = (master: XmlNode | null, type: string): XmlNode | null => {
  const styles = master ? findFirst(master, 'p:txStyles') : null
  const which = sameKind(type, 'title') ? 'p:titleStyle' : /^(dt|ftr|sldNum|hdr)$/.test(type) ? 'p:otherStyle' : 'p:bodyStyle'
  return kid(styles, which)
}

/* ------------------------------------------------------------ backgrounds */

const PAGE = { w: 16, h: 9 }

/** A background's colour as it looks on the page, which is white: Google's decks have some that can be seen through. */
const onPage = (color: string): string => {
  if (!color.startsWith('rgba')) return color
  const [r = 0, g = 0, b = 0, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number)
  const over = (v: number): number => 1 - (1 - v / 255) * alpha
  return rgbToHex(over(r), over(g), over(b))
}

const backgroundIn = (tree: XmlNode | null, look: Look, part: Part, page: { w: number; h: number }): PptxBackground | null => {
  const bg = tree ? path(findFirst(tree, 'p:cSld'), 'p:bg') : null
  if (!bg) return null
  const ref = kid(bg, 'p:bgRef')
  const own = readFill(kid(bg, 'p:bgPr'), look, part, page)
  // Told to have none, it is the page itself.
  if (own === null) return { color: '#ffffff' }
  const fill = own ?? styleFill(ref, look, page)
  if (!fill) {
    const color = colourIn(ref, look.scheme)
    return color ? { color: onPage(color) } : null
  }
  if (fill.kind === 'color') return { color: onPage(fill.color) }
  if (fill.kind === 'gradient') {
    return { gradient: { ...fill.gradient, stops: fill.gradient.stops.map((stop) => ({ ...stop, color: onPage(stop.color) })) } }
  }
  return { media: fill.media, picture: fill }
}

/* ------------------------------------------------------------ tables */

/** How PowerPoint's own Medium Style 2 looks: what a new table is, and named without being described in files other programs write. */
const MEDIUM_STYLE_2 = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}'
const MEDIUM_STYLE_2_XML = `<a:tblStyle>
  <a:wholeTbl><a:tcTxStyle><a:schemeClr val="dk1"/></a:tcTxStyle><a:tcStyle><a:tcBdr>
    <a:insideH><a:ln w="12700"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></a:insideH>
    <a:insideV><a:ln w="12700"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></a:insideV></a:tcBdr>
    <a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="20000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:wholeTbl>
  <a:band1H><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="40000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:band1H>
  <a:firstCol><a:tcTxStyle b="on"><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:firstCol>
  <a:firstRow><a:tcTxStyle b="on"><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:tcBdr>
    <a:bottom><a:ln w="38100"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></a:bottom></a:tcBdr>
    <a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:firstRow>
</a:tblStyle>`

/** The parts a table's style is in, the strongest first. */
const TABLE_PARTS = ['a:firstRow', 'a:lastRow', 'a:firstCol', 'a:lastCol', 'a:band1H', 'a:band2H', 'a:band1V', 'a:band2V', 'a:wholeTbl']

/** Each cell of a table where it sits, in the look its table's style and the cell itself give it. */
const tableCells = (
  table: XmlNode,
  box: PptxBox,
  styles: XmlNode | null,
  look: Look,
  from: Part,
  defaults: Array<XmlNode | null>,
  number: number
): { cells: PptxCell[]; lines: Array<{ box: PptxBox; color: string }> } => {
  const tblPr = kid(table, 'a:tblPr')
  const id = kid(tblPr, 'a:tableStyleId')?.text.trim() ?? ''
  const style =
    (styles ? findAll(styles, 'a:tblStyle').find((s) => s.attrs.styleId === id) : undefined) ??
    (id === MEDIUM_STYLE_2 ? kid(parseXml(MEDIUM_STYLE_2_XML), 'a:tblStyle') : null)
  const widths = kids(kid(table, 'a:tblGrid'), 'a:gridCol').map((c) => num(c.attrs.w) ?? 0)
  const rows = kids(table, 'a:tr')
  const heights = rows.map((tr) => num(tr.attrs.h) ?? 0)
  const wide = widths.reduce((a, b) => a + b, 0)
  const tall = heights.reduce((a, b) => a + b, 0)
  if (!wide || !tall) return { cells: [], lines: [] }
  // The frame can be a scaled group's; the grid's own units are the frame's before that.
  const kx = box.w / wide
  const ky = Math.max(box.h, 1) / tall
  const xs = widths.reduce<number[]>((at, w) => [...at, (at[at.length - 1] as number) + w * kx], [box.x])
  const ys = heights.reduce<number[]>((at, h) => [...at, (at[at.length - 1] as number) + h * ky], [box.y])
  const on = (name: string): boolean => isOn(tblPr?.attrs[name])
  const [headed, led] = [on('firstRow'), on('firstCol')]
  const under = styleFill(path(style, 'a:tblBg', 'a:fillRef'), look, box) ?? readFill(path(style, 'a:tblBg', 'a:fill'), look, from, box)

  const cells: PptxCell[] = []
  /*
   * Two cells share each stretch of the grid between them. What one of them
   * says itself goes before what the table's style says, the style's stronger
   * part before its weaker, and a line before none.
   */
  interface Edge {
    line: PptxLine | null
    rank: number
  }
  const edges = new Map<string, Edge>()
  const say = (way: 'across' | 'down', at: number, start: number, end: number, edge: Edge | null): void => {
    for (let i = start; edge && i < end; i += 1) {
      const key = `${way} ${at} ${i}`
      if (edge.rank > (edges.get(key)?.rank ?? -1)) edges.set(key, edge)
    }
  }
  rows.forEach((tr, y) => {
    kids(tr, 'a:tc').forEach((tc, x) => {
      if (isOn(tc.attrs.hMerge) || isOn(tc.attrs.vMerge)) return
      const x2 = Math.min(widths.length, x + (num(tc.attrs.gridSpan) ?? 1))
      const y2 = Math.min(rows.length, y + (num(tc.attrs.rowSpan) ?? 1))
      const cell: PptxBox = { x: xs[x] ?? box.x, y: ys[y] ?? box.y, w: (xs[x2] ?? 0) - (xs[x] ?? 0), h: (ys[y2] ?? 0) - (ys[y] ?? 0) }
      if (cell.w <= 0 || cell.h <= 0) return
      const [head, foot] = [headed && y === 0, on('lastRow') && y2 === rows.length]
      const [first, last] = [led && x === 0, on('lastCol') && x2 === widths.length]
      const band = (at: number, skipped: boolean): 1 | 2 => ((at - (skipped ? 1 : 0)) % 2 === 0 ? 1 : 2)
      const names = new Set([
        ...(head ? ['a:firstRow'] : foot ? ['a:lastRow'] : on('bandRow') ? [`a:band${band(y, headed)}H`] : []),
        ...(first ? ['a:firstCol'] : last ? ['a:lastCol'] : on('bandCol') ? [`a:band${band(x, led)}V`] : []),
        'a:wholeTbl'
      ])
      const parts = TABLE_PARTS.flatMap((name) => (names.has(name) ? (kid(style, name) ?? []) : []))
      const tcPr = kid(tc, 'a:tcPr')
      let fill = readFill(tcPr, look, from, cell)
      for (const p of parts) {
        if (fill !== undefined) break
        fill = readFill(path(p, 'a:tcStyle', 'a:fill'), look, from, cell) ?? undefined
        const ref = path(p, 'a:tcStyle', 'a:fillRef')
        if (fill === undefined && ref) fill = styleFill(ref, look, cell)
      }
      if (fill === undefined) fill = under
      const words = parts.map((p) => kid(p, 'a:tcTxStyle')).filter((p): p is XmlNode => p !== null)
      const color = words.map((w) => colourIn(w, look.scheme)).find(Boolean)
      const bold = words.map((w) => w.attrs.b).find(Boolean)
      const body = kid(tc, 'a:txBody')
      const text = readText(
        body ?? { name: 'a:txBody', attrs: {}, children: [], text: '' },
        [],
        { lists: [], ref: { color, ...(bold ? { bold: bold === 'on' } : {}) }, last: defaults, number },
        look,
        { l: 0, t: 0, r: 0, b: 0 }
      )
      const margin = (name: string, otherwise: number): number => num(tcPr?.attrs[name]) ?? otherwise
      const anchor = tcPr?.attrs.anchor
      cells.push({
        ...text,
        box: cell,
        fill: fill ?? null,
        anchor: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top',
        insets: { l: margin('marL', 91_440), t: margin('marT', 45_720), r: margin('marR', 91_440), b: margin('marB', 45_720) }
      })

      const edge = (own: string, side: string, atEdge: boolean): Edge | null => {
        const given = kid(tcPr, own)
        if (given) {
          const line = readLine([given], null, look, from)
          return { line, rank: line ? 40 : 30 }
        }
        const across = side === 'a:top' || side === 'a:bottom'
        for (const p of parts) {
          // A heading row or a band is a part by itself: its foot is its own edge, wherever in the table it is.
          const whole = atEdge || (across ? /(Row|H)$/ : /(Col|V)$/).test(p.name)
          const found = path(p, 'a:tcStyle', 'a:tcBdr', whole ? side : across ? 'a:insideH' : 'a:insideV')
          if (!found) continue
          const line = readLine([kid(found, 'a:ln')], kid(found, 'a:lnRef'), look, from)
          return { line, rank: line ? 10 + TABLE_PARTS.length - TABLE_PARTS.indexOf(p.name) : 0 }
        }
        return null
      }
      say('across', y, x, x2, edge('a:lnT', 'a:top', y === 0))
      say('across', y2, x, x2, edge('a:lnB', 'a:bottom', y2 === rows.length))
      say('down', x, y, y2, edge('a:lnL', 'a:left', x === 0))
      say('down', x2, y, y2, edge('a:lnR', 'a:right', x2 === widths.length))
    })
  })
  const lines = [...edges].flatMap(([key, { line }]) => {
    if (!line) return []
    const [way, at, i] = key.split(' ') as [string, string, string]
    const [along, over] = way === 'across' ? [xs, ys] : [ys, xs]
    const [start = 0, end = 0, mid = 0] = [along[Number(i)], along[Number(i) + 1], over[Number(at)]]
    const [near, t] = [mid - line.width / 2, line.width]
    return [{ box: way === 'across' ? { x: start, y: near, w: end - start, h: t } : { x: near, y: start, w: t, h: end - start }, color: line.color }]
  })
  return { cells, lines }
}

/* ------------------------------------------------------------ reading */

export const readPptx = (bytes: Uint8Array): PptxDeck => {
  const entries = unzipSync(bytes)
  const xml = new Map<string, XmlNode>()
  const tree = (part: string): XmlNode | null => {
    const hit = xml.get(part)
    if (hit) return hit
    const raw = entries[part]
    if (!raw) return null
    let source = Buffer.from(raw).toString('utf8')
    // A SmartArt drawing is slide shapes under another prefix; read as those, they are drawn by the same code.
    if (/\/diagrams\/drawing\d*\.xml$/.test(part)) source = source.replace(/<(\/?)dsp:/g, '<$1p:')
    const parsed = parseXml(source)
    xml.set(part, parsed)
    return parsed
  }
  const partAt = new Map<string, Part>()
  const partOf = (at: string): Part => {
    const hit = partAt.get(at)
    if (hit) return hit
    const rels = new Map<string, Rel>()
    const r = tree(relsPath(at))
    for (const rel of r ? findAll(r, 'Relationship') : []) {
      if (rel.attrs.TargetMode === 'External') continue
      rels.set(rel.attrs.Id ?? '', { type: rel.attrs.Type ?? '', target: rel.attrs.Target ?? '' })
    }
    const part = { path: at, rels }
    partAt.set(at, part)
    return part
  }
  const relOfType = (part: string, suffix: string): string | null => {
    for (const rel of partOf(part).rels.values()) if (rel.type.endsWith(suffix)) return resolvePart(part, rel.target)
    return null
  }

  const presentation = tree('ppt/presentation.xml')
  if (!presentation) throw new Error(tr('That file is not a PowerPoint presentation.'))
  const size = findFirst(presentation, 'p:sldSz')
  const width = num(size?.attrs.cx) ?? 12_192_000
  const height = num(size?.attrs.cy) ?? 6_858_000
  const page = { w: width || PAGE.w, h: height || PAGE.h }
  const defaultText = findFirst(presentation, 'p:defaultTextStyle')
  const tableStyles = tree('ppt/tableStyles.xml')

  const order = findAll(presentation, 'p:sldId')
    .map((s) => named(s.attrs['r:id'], partOf('ppt/presentation.xml')))
    .filter((p): p is string => p !== null)

  const slides: PptxSlide[] = []
  order.forEach((part, i) => {
    const slide = tree(part)
    if (!slide) return
    const slidePart = partOf(part)
    const layoutPart = relOfType(part, '/slideLayout')
    const layout = layoutPart ? tree(layoutPart) : null
    const masterPart = layoutPart ? relOfType(layoutPart, '/slideMaster') : null
    const master = masterPart ? tree(masterPart) : null
    const themePart = masterPart ? relOfType(masterPart, '/theme') : null
    const theme = themePart ? tree(themePart) : null
    // A slide, or its layout, can swap light for dark: its words and its background both go by that.
    const swapped = [slide, layout].map((t) => (t ? findFirst(t, 'a:overrideClrMapping') : null)).find(Boolean) ?? null
    const fontOf = (which: string): string | null => {
      const face = path(theme ? findFirst(theme, which) : null, 'a:latin')?.attrs.typeface
      return face || null
    }
    const look: Look = {
      scheme: readScheme(theme, swapped ?? (master ? findFirst(master, 'p:clrMap') : null)),
      fonts: { major: fontOf('a:majorFont'), minor: fontOf('a:minorFont') },
      theme,
      themePart: partOf(themePart ?? '')
    }
    const number = i + 1
    let charts = 0
    const background =
      backgroundIn(slide, look, slidePart, page) ??
      (layoutPart ? backgroundIn(layout, look, partOf(layoutPart), page) : null) ??
      (masterPart ? backgroundIn(master, look, partOf(masterPart), page) : null)

    /** What a shape is filled with when it is told to wear the slide's background: the part of it behind the shape. */
    const pageFill = (box: PptxBox): PptxFill => {
      if (background?.gradient) return { kind: 'gradient', gradient: background.gradient }
      const picture = background?.picture
      if (!picture) return { kind: 'color', color: background?.color ?? '#ffffff' }
      const { crop, inset } = picture
      const across = (at: number, all: number, a: number, b: number, from: number, to: number): number =>
        from + ((at / all - a) / Math.max(0.01, 1 - a - b)) * (1 - from - to)
      return {
        ...picture,
        inset: { l: 0, t: 0, r: 0, b: 0 },
        crop: {
          l: across(box.x, width, inset.l, inset.r, crop.l, crop.r),
          t: across(box.y, height, inset.t, inset.b, crop.t, crop.b),
          r: 1 - across(box.x + box.w, width, inset.l, inset.r, crop.l, crop.r),
          b: 1 - across(box.y + box.h, height, inset.t, inset.b, crop.t, crop.b)
        }
      }
    }

    /** How a video on this slide is played, by the id of its picture: over and over, and with its sound off. */
    const plays = new Map<string, { loop: boolean; muted: boolean }>()
    for (const node of findAll(slide, 'p:cMediaNode')) {
      const target = findFirst(node, 'p:spTgt')?.attrs.spid
      if (target) plays.set(target, { loop: kid(node, 'p:cTn')?.attrs.repeatCount === 'indefinite', muted: isOn(node.attrs.mute) })
    }

    const otherText = kid(master ? findFirst(master, 'p:txStyles') : null, 'p:otherStyle')

    /** What a placeholder takes from the layout and the master, the closest first, each with the part whose pictures it names. */
    const inherit = (ph: XmlNode | null): { type: string | null; from: Inherited[] } => {
      const type = phType(ph)
      if (!ph || !type) return { type: null, from: [] }
      return {
        type,
        from: [
          { node: findPlaceholder(layout, type, ph.attrs.idx), part: partOf(layoutPart ?? '') },
          { node: findPlaceholder(master, type, undefined), part: partOf(masterPart ?? '') }
        ]
      }
    }

    const figureOf = (node: XmlNode, from: Inherited[], box: PptxBox | null, frame: Frame, at: Part): PptxFigure => {
      const under = [{ node, part: at }, ...from]
      const spPrs = under.map((u) => kid(u.node, 'p:spPr'))
      const style = kid(node, 'p:style')
      const size = box ?? { w: 0, h: 0 }
      const shaped = spPrs.find((s) => kid(s, 'a:prstGeom') ?? kid(s, 'a:custGeom')) ?? null
      let fill: PptxFill | null | undefined = isOn(node.attrs.useBgFill) && box ? pageFill(box) : undefined
      for (const [i, spPr] of spPrs.entries()) {
        if (fill !== undefined) break
        fill = readFill(spPr, look, under[i]?.part ?? at, size, frame.fill)
      }
      const effects = spPrs.map((s) => kid(s, 'a:effectLst')).find(Boolean)
      const effectRef = kid(style, 'a:effectRef')
      const effectStyle = themeList(look, 'a:effectStyleLst')[(num(effectRef?.attrs.idx) ?? 0) - 1] ?? null
      return {
        outline: outlineOf(shaped, size),
        fill: fill === undefined ? styleFill(kid(style, 'a:fillRef'), look, size) : fill,
        line: readLine(spPrs.map((s) => kid(s, 'a:ln')), kid(style, 'a:lnRef'), look, at),
        shadow: effects ? shadowIn(effects, look) : shadowIn(kid(effectStyle, 'a:effectLst'), look, colourIn(effectRef, look.scheme))
      }
    }

    /** What a list of shapes is read as: the slide's own, or what its master and layout put behind them. */
    const readShapes = (container: XmlNode | null, start: Frame, at: Part, behind: boolean): PptxShape[] => {
      const shapes: PptxShape[] = []
      const walk = (parent: XmlNode, frame: Frame, standIn: boolean): void => {
        for (const node of parent.children) {
          const about = node.children.find((c) => /^p:nv\w+Pr$/.test(c.name))
          const cNvPr = kid(about, 'p:cNvPr')
          const label = (otherwise: string): Pick<PptxPlaced, 'name' | 'hidden' | 'standIn'> => ({
            name: cNvPr?.attrs.name ?? otherwise,
            ...(isOn(cNvPr?.attrs.hidden) ? { hidden: true } : {}),
            ...(standIn ? { standIn: true } : {})
          })
          if (node.name === 'p:grpSp') {
            const grpSpPr = kid(node, 'p:grpSpPr')
            const inside = groupFrame(grpSpPr, frame)
            const fill = readFill(grpSpPr, look, at, page, frame.fill)
            walk(node, { ...inside, fill: fill === undefined ? frame.fill : fill }, standIn)
          } else if (node.name === 'mc:AlternateContent') {
            // What a newer PowerPoint draws, and the picture or shape it leaves for programs that cannot.
            const spare = kid(node, 'mc:Fallback')
            const use = spare?.children.length ? spare : kid(node, 'mc:Choice')
            if (use) walk(use, frame, true)
          } else if (node.name === 'p:sp' || node.name === 'p:cxnSp') {
            const ph = phOf(node)
            if (behind && ph) continue
            const { type, from } = inherit(ph)
            // The slide number, date and footer are the master's furniture, not the slide's words.
            if (type === 'sldNum' || type === 'dt' || type === 'ftr' || type === 'hdr') continue
            const spPr = kid(node, 'p:spPr')
            const place = placeOf(spPr, frame) ?? from.map((f) => placeOf(kid(f.node, 'p:spPr'), IDENTITY)).find(Boolean) ?? null
            const body = kid(node, 'p:txBody')
            const wordy = kids(body, 'a:p').some((p) => wordsOf(p).trim())
            // A placeholder nobody filled in shows nothing.
            if (!wordy && ph) continue
            const figure = figureOf(node, from, place?.box ?? null, frame, at)
            if (!body || !wordy) {
              if (!figure.fill && !figure.line) continue
              if (figure.fill?.kind === 'picture' && figure.outline) {
                const { kind: _, ...picture } = figure.fill
                const { inset } = picture
                /*
                 * The picture kept of words only a newer PowerPoint sets, an
                 * equation among them, is of all of them, and hangs over the
                 * box where they do. Cut to the box it lost its first and
                 * last lines.
                 */
                const over = standIn && place && Math.min(inset.l, inset.t, inset.r, inset.b) < 0 ? place : null
                if (over) {
                  const { x, y, w, h } = over.box
                  over.box = { x: x + inset.l * w, y: y + inset.t * h, w: w * (1 - inset.l - inset.r), h: h * (1 - inset.t - inset.b) }
                  picture.inset = { l: 0, t: 0, r: 0, b: 0 }
                }
                shapes.push({ kind: 'picture', ...label('Picture'), ...placed(place), ...picture, figure: { ...figure, fill: null } })
              } else {
                shapes.push({ kind: 'figure', ...label('Shape'), ...placed(place), figure })
              }
              continue
            }
            const fontRef = path(node, 'p:style', 'a:fontRef')
            const bodies = from.map((f) => kid(f.node, 'p:txBody'))
            const styles: Omit<TextStyles, 'scale' | 'tighter'> = {
              lists: [...bodies.map((b) => kid(b, 'a:lstStyle')), ...(type ? [masterStyle(master, type)] : [])],
              ref: fontRef
                ? { color: colourIn(fontRef, look.scheme), font: fontRef.attrs.idx === 'major' ? look.fonts.major : look.fonts.minor }
                : undefined,
              last: [defaultText, otherText],
              number
            }
            const inner = place?.box
              ? innerRoom(figure.outline, path(spPr, 'a:prstGeom')?.attrs.prst ?? '', place.box)
              : { l: 0, t: 0, r: 0, b: 0 }
            const text = readText(body, bodies, styles, look, inner)
            const defaults = [kid(body, 'a:lstStyle'), ...styles.lists, ...styles.last].map((l) => kid(levelIn(l, 0), 'a:defRPr'))
            const given = num(said(defaults, 'sz'))
            const defaultSize = given === undefined ? null : given / 100
            // SmartArt says where its words go, apart from where the shape is.
            const apart = kid(node, 'p:txXfrm')
            const words = apart ? placeOf({ name: '', attrs: {}, text: '', children: [{ ...apart, name: 'a:xfrm' }] }, frame)?.box : null
            if (words && place) {
              const own = { l: text.insets.l - inner.l, t: text.insets.t - inner.t, r: text.insets.r - inner.r, b: text.insets.b - inner.b }
              const turn = place.rotation + (num(apart?.attrs.rot) ?? 0) / 60_000
              if (place.rotation || turn) {
                // And how they are turned: those of a pyramid on its head are the right way up.
                const upright = { ...place, box: words, rotation: ((turn % 360) + 360) % 360, flipH: false, flipV: false }
                const bare: PptxFigure = { outline: { kind: 'rectangle' }, fill: null, line: null, shadow: null }
                if (figure.fill || figure.line) shapes.push({ kind: 'figure', ...label('Shape'), ...placed(place), figure })
                shapes.push({ kind: 'text', ...label('Text'), ...placed(upright), placeholder: type, defaultSize, ...text, insets: own, figure: bare })
                continue
              }
              text.insets = {
                l: words.x - place.box.x + own.l,
                t: words.y - place.box.y + own.t,
                r: place.box.x + place.box.w - words.x - words.w + own.r,
                b: place.box.y + place.box.h - words.y - words.h + own.b
              }
            }
            shapes.push({ kind: 'text', ...label('Text'), ...placed(place), placeholder: type, defaultSize, ...text, figure })
          } else if (node.name === 'p:pic') {
            const ph = phOf(node)
            if (behind && ph) continue
            const { from } = inherit(ph)
            const picture = readPicture(kid(node, 'p:blipFill'), at)
            const place = placeOf(kid(node, 'p:spPr'), frame) ?? from.map((f) => placeOf(kid(f.node, 'p:spPr'), IDENTITY)).find(Boolean) ?? null
            const nvPr = kid(about, 'p:nvPr')
            const film =
              named(nvPr ? findFirst(nvPr, 'p14:media')?.attrs['r:embed'] : undefined, at) ??
              named(kid(nvPr, 'a:videoFile')?.attrs['r:link'], at)
            if (!picture && !film) continue
            const { kind: _, ...shown } = picture ?? { kind: 'picture', media: '', opacity: 1, crop: edgesIn(null), inset: edgesIn(null) }
            shapes.push({
              kind: 'picture',
              ...label('Picture'),
              ...placed(place),
              ...shown,
              figure: figureOf(node, from, place?.box ?? null, frame, at),
              ...(film ? { video: { media: film, ...(plays.get(cNvPr?.attrs.id ?? '') ?? { loop: false, muted: false }) } } : {})
            })
          } else if (node.name === 'p:graphicFrame') {
            if (behind && phOf(node)) continue
            const place = placeOf(node, frame)
            const table = findFirst(node, 'a:tbl')
            /*
             * SmartArt keeps its words in a part of its own, the diagram's data,
             * which the slide names by relationship. Left out, a slide built
             * without PowerPoint to draw it lost the diagram altogether: on
             * 6 May one of six numbered steps and one of Saul's old heart against
             * Paul's new were each their title alone.
             */
            const diagram = table ? null : findFirst(node, 'dgm:relIds')
            if (diagram) {
              const dataPart = named(diagram.attrs['r:dm'], at)
              const data = dataPart ? tree(dataPart) : null
              const lines = data
                ? findAll(data, 'dgm:pt')
                    // The boxes' own text: not the connectors between them, nor the layout's placeholders.
                    .filter((pt) => (pt.attrs.type ?? 'node') === 'node' || pt.attrs.type === 'asst')
                    .flatMap((pt) => kids(kid(pt, 'dgm:t'), 'a:p').map((p) => tidy(wordsOf(p))))
                    .filter(Boolean)
                : []
              // The shapes PowerPoint last drew it as, which it keeps beside the data for programs that cannot lay one out.
              const drawingPart = named(data ? findFirst(data, 'dsp:dataModelExt')?.attrs.relId : undefined, at)
              const drawing = drawingPart ? tree(drawingPart) : null
              const shown =
                drawing && drawingPart && place
                  ? readShapes(
                      findFirst(drawing, 'p:spTree'),
                      { offX: place.box.x, offY: place.box.y, scaleX: 1, scaleY: 1, turns: [] },
                      partOf(drawingPart),
                      false
                    )
                  : []
              if (lines.length || shown.length) {
                shapes.push({ kind: 'diagram', ...label('Diagram'), ...placed(place), lines, ...(shown.length ? { shapes: shown } : {}) })
              }
              continue
            }
            if (table) {
              const rows = kids(table, 'a:tr').map((tr) =>
                kids(tr, 'a:tc').map((tc) => tidy(findAll(tc, 'a:p').map(wordsOf).join('\n')))
              )
              if (!rows.some((r) => r.some(Boolean))) continue
              const grid = place
                ? tableCells(table, place.box, tableStyles, look, at, [otherText, defaultText], number)
                : { cells: [], lines: [] }
              shapes.push({ kind: 'table', ...label('Table'), ...placed(place), rows, ...grid })
              continue
            }
            // A chart, or something from another program with the picture it was last seen as.
            const seen = findFirst(node, 'p:pic')
            const picture = seen ? readPicture(kid(seen, 'p:blipFill'), at) : null
            if (picture) {
              const { kind: _, ...shown } = picture
              const figure: PptxFigure = { outline: { kind: 'rectangle' }, fill: null, line: null, shadow: null }
              shapes.push({ kind: 'picture', ...label('Picture'), ...placed(place), ...shown, figure })
            } else if (findAll(node, 'a:graphicData').some((g) => /chart/i.test(g.attrs.uri ?? ''))) {
              charts += 1
            }
          }
        }
      }
      if (container) walk(container, start, false)
      return shapes
    }
    const spTreeOf = (t: XmlNode | null): XmlNode | null => (t ? path(findFirst(t, 'p:cSld'), 'p:spTree') : null)
    const shapes = readShapes(spTreeOf(slide), IDENTITY, slidePart, false)
    const own = charts
    const shows = (t: XmlNode | null): boolean => !isOff(t?.children.find((c) => c.name.startsWith('p:'))?.attrs.showMasterSp)
    const behind = shows(slide)
      ? [
          ...(masterPart && shows(layout) ? readShapes(spTreeOf(master), IDENTITY, partOf(masterPart), true) : []),
          ...(layoutPart ? readShapes(spTreeOf(layout), IDENTITY, partOf(layoutPart), true) : [])
        ]
      : []

    /*
     * Reading order: top to bottom, then left to right, with a little
     * tolerance so two boxes on one line are not split by a pixel.
     */
    const place = (s: PptxShape): [number, number] => [s.box?.y ?? Number.MAX_SAFE_INTEGER, s.box?.x ?? 0]
    const reading = shapes
      .filter((s) => !s.standIn)
      .sort((a, b) => {
        const [ay, ax] = place(a)
        const [by, bx] = place(b)
        return Math.abs(ay - by) > height * 0.02 ? ay - by : ax - bx
      })
    /*
     * A diagram's words too. On 13 May the third slide was its title over a
     * SmartArt diagram of the six steps of Paul's journey, and without the
     * diagram it said nothing the recap before it did not: "last week we
     * looked at six areas in the life of Paul ... the old heart" never took
     * the deck there. Over the four recorded sermons whose decks have
     * diagrams, their words put two more slides up on time, missed four
     * fewer and had a wrong slide up three times fewer. (On 6 May, with a
     * follower that went on to any slide the words led to, the same words had
     * the comparison or the summary up while the six steps were preached.)
     */
    const words = tidy(
      reading
        .map((s) =>
          s.kind === 'text'
            ? s.paragraphs.map((p) => p.text).join('\n')
            : s.kind === 'table'
              ? s.rows.map((r) => r.filter(Boolean).join(' · ')).join('\n')
              : s.kind === 'diagram'
                ? s.lines.join('\n')
                : ''
        )
        .filter(Boolean)
        .join('\n')
    )

    const titleShape = shapes.find(
      (s): s is Extract<PptxShape, { kind: 'text' }> =>
        s.kind === 'text' && !s.standIn && (s.placeholder === 'title' || s.placeholder === 'ctrTitle')
    )
    const title = tidy(titleShape ? titleShape.paragraphs.map((p) => p.text).join(' ') : (words.split('\n')[0] ?? ''))

    const notesPart = relOfType(part, '/notesSlide')
    const notesTree = notesPart ? tree(notesPart) : null
    const notes = notesTree
      ? tidy(
          findAll(notesTree, 'p:sp')
            .filter((sp) => phType(phOf(sp)) === 'body')
            .map((sp) => findAll(sp, 'a:p').map(wordsOf).join('\n'))
            .join('\n')
        )
      : ''

    slides.push({
      number,
      hidden: slide.children.some((c) => c.name === 'p:sld' && c.attrs.show === '0'),
      title,
      shapes,
      behind,
      text: words,
      notes,
      background,
      charts: own
    })
  })

  return { width, height, slides, part: (p) => entries[p] }
}

/**
 * What a slide's notes become on import: its words, then the speaker's notes.
 *
 * Both, because both are what the preacher says over the slide. A deck with
 * no speaker notes — nearly every one a church makes — still has its words,
 * and they are what the follower recognises being preached.
 */
export const notesFor = (slide: PptxSlide): string => [slide.text, slide.notes].filter(Boolean).join('\n\n')
