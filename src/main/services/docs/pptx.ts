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
 *   - where each text box and picture sits, with enough of its look to build
 *     an editable slide when there is no PowerPoint to draw one.
 *
 * Positions are in EMU, as the file has them (914,400 to the inch); the
 * caller scales them to its canvas.
 */
import { unzipSync } from 'fflate'
import { findAll, findFirst, parseXml, type XmlNode } from '../importers'

export const EMU_PER_POINT = 12_700

export interface PptxRun {
  text: string
  /** Points. */
  size?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  /** '#rrggbb' */
  color?: string
  font?: string
}

export interface PptxParagraph {
  text: string
  runs: PptxRun[]
  align?: 'left' | 'center' | 'right' | 'justify'
  bullet: boolean
  level: number
}

/** EMU, on the slide. */
export interface PptxBox {
  x: number
  y: number
  w: number
  h: number
}

export type PptxShape =
  | {
      kind: 'text'
      name: string
      box: PptxBox | null
      /** The placeholder this fills ('title', 'body', …), or null for a free text box. */
      placeholder: string | null
      paragraphs: PptxParagraph[]
      /** Default size for runs that give none, points: the placeholder's or the master's. */
      defaultSize: number | null
      /** The shape's own fill, when it has one. */
      fill: string | null
      anchor: 'top' | 'middle' | 'bottom'
    }
  | { kind: 'picture'; name: string; box: PptxBox | null; media: string }
  | { kind: 'table'; name: string; box: PptxBox | null; rows: string[][] }
  /** SmartArt: its words, a line for each of its boxes, in the order the diagram lists them. */
  | { kind: 'diagram'; name: string; box: PptxBox | null; lines: string[] }

export interface PptxBackground {
  color?: string
  /** Zip path of an image. */
  media?: string
}

export interface PptxSlide {
  /** 1-based position in the deck as shown, hidden slides counted. */
  number: number
  hidden: boolean
  title: string
  shapes: PptxShape[]
  /** Every word of its text boxes, tables and diagrams, in reading order, a line per paragraph. */
  text: string
  /** The speaker notes. */
  notes: string
  background: PptxBackground | null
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

/* ------------------------------------------------------------ the parts */

interface Rel {
  type: string
  target: string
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

/** The adjustments a colour element carries: lumMod/lumOff, tint and shade. */
const adjust = (hex: string, node: XmlNode): string => {
  let [r, g, b] = hexToRgb(hex)
  const lumMod = num(kid(node, 'a:lumMod')?.attrs.val)
  const lumOff = num(kid(node, 'a:lumOff')?.attrs.val)
  if (lumMod !== undefined || lumOff !== undefined) {
    const [h, s, l] = rgbToHsl(r, g, b)
    ;[r, g, b] = hslToRgb(h, s, clamp01(l * ((lumMod ?? 100_000) / 100_000) + (lumOff ?? 0) / 100_000))
  }
  const tint = num(kid(node, 'a:tint')?.attrs.val)
  if (tint !== undefined) {
    const t = tint / 100_000
    ;[r, g, b] = [r, g, b].map((v) => v * t + (1 - t)) as [number, number, number]
  }
  const shade = num(kid(node, 'a:shade')?.attrs.val)
  if (shade !== undefined) {
    const t = shade / 100_000
    ;[r, g, b] = [r, g, b].map((v) => v * t) as [number, number, number]
  }
  return rgbToHex(r, g, b)
}

const PRESET: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  gray: '#808080',
  grey: '#808080'
}

/** The colour a fill-like element names, or null. */
const colourIn = (holder: XmlNode | null, scheme: Scheme): string | null => {
  if (!holder) return null
  for (const c of holder.children) {
    if (c.name === 'a:srgbClr' && /^[0-9a-f]{6}$/i.test(c.attrs.val ?? '')) return adjust(`#${c.attrs.val}`, c)
    if (c.name === 'a:schemeClr') {
      const hex = scheme.get(c.attrs.val ?? '')
      if (hex) return adjust(hex, c)
    }
    if (c.name === 'a:sysClr' && /^[0-9a-f]{6}$/i.test(c.attrs.lastClr ?? '')) return adjust(`#${c.attrs.lastClr}`, c)
    if (c.name === 'a:prstClr' && PRESET[c.attrs.val ?? '']) return adjust(PRESET[c.attrs.val ?? ''] as string, c)
  }
  return null
}

/** A theme's colours, reached through a master's colour map (bg1 → lt1, …). */
const readScheme = (theme: XmlNode | null, clrMap: XmlNode | null): Scheme => {
  const scheme: Scheme = new Map()
  const clr = theme ? findFirst(theme, 'a:clrScheme') : null
  for (const c of clr?.children ?? []) {
    const hex = colourIn(c, new Map())
    if (hex) scheme.set(c.name.replace(/^a:/, ''), hex)
  }
  const map = clrMap?.attrs ?? { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }
  for (const [alias, to] of Object.entries(map)) {
    const hex = scheme.get(to)
    if (hex) scheme.set(alias, hex)
  }
  return scheme
}

/* ------------------------------------------------------------ geometry */

interface Frame {
  offX: number
  offY: number
  scaleX: number
  scaleY: number
}

const IDENTITY: Frame = { offX: 0, offY: 0, scaleX: 1, scaleY: 1 }

const boxOf = (spPr: XmlNode | null, frame: Frame): PptxBox | null => {
  const xfrm = kid(spPr, 'a:xfrm') ?? kid(spPr, 'p:xfrm')
  const off = kid(xfrm, 'a:off')
  const ext = kid(xfrm, 'a:ext')
  const x = num(off?.attrs.x)
  const y = num(off?.attrs.y)
  const w = num(ext?.attrs.cx)
  const h = num(ext?.attrs.cy)
  if (x === undefined || y === undefined || w === undefined || h === undefined) return null
  return {
    x: frame.offX + x * frame.scaleX,
    y: frame.offY + y * frame.scaleY,
    w: w * frame.scaleX,
    h: h * frame.scaleY
  }
}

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
  return {
    offX: outer.offX + (ox - cx * sx) * outer.scaleX,
    offY: outer.offY + (oy - cy * sy) * outer.scaleY,
    scaleX: outer.scaleX * sx,
    scaleY: outer.scaleY * sy
  }
}

/* ------------------------------------------------------------ text */

const ALIGN: Record<string, PptxParagraph['align']> = { l: 'left', ctr: 'center', r: 'right', just: 'justify' }

const readParagraph = (p: XmlNode, scheme: Scheme): PptxParagraph => {
  const pPr = kid(p, 'a:pPr')
  const runs: PptxRun[] = []
  for (const c of p.children) {
    if (c.name === 'a:r' || c.name === 'a:fld') {
      const rPr = kid(c, 'a:rPr')
      const t = kid(c, 'a:t')
      const run: PptxRun = { text: t ? t.text : '' }
      const sz = num(rPr?.attrs.sz)
      if (sz) run.size = sz / 100
      if (rPr?.attrs.b === '1') run.bold = true
      if (rPr?.attrs.i === '1') run.italic = true
      if (rPr?.attrs.u && rPr.attrs.u !== 'none') run.underline = true
      const color = colourIn(kid(rPr, 'a:solidFill'), scheme)
      if (color) run.color = color
      const font = kid(rPr, 'a:latin')?.attrs.typeface
      if (font && !font.startsWith('+')) run.font = font
      runs.push(run)
    } else if (c.name === 'a:br') {
      runs.push({ text: '\n' })
    }
  }
  const text = runs.map((r) => r.text).join('')
  const bullet = Boolean(kid(pPr, 'a:buChar') ?? kid(pPr, 'a:buAutoNum')) && !kid(pPr, 'a:buNone')
  return {
    text,
    runs,
    align: ALIGN[pPr?.attrs.algn ?? ''],
    bullet,
    level: num(pPr?.attrs.lvl) ?? 0
  }
}

/** Collapses the spacing PowerPoint keeps between runs without losing the lines. */
const tidy = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0\u200b]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')

/* ------------------------------------------------------------ placeholders */

interface Inherited {
  box: PptxBox | null
  size: number | null
}

/** A placeholder's type as the spec defaults it, so slide and layout can be matched. */
const phType = (ph: XmlNode | null): string | null => (ph ? (ph.attrs.type ?? 'body') : null)
const sameKind = (a: string, b: string): boolean => {
  const norm = (t: string): string => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' ? 'body' : t)
  return norm(a) === norm(b)
}

const findPlaceholder = (tree: XmlNode | null, type: string, idx: string | undefined): XmlNode | null => {
  if (!tree) return null
  const shapes = findAll(tree, 'p:sp')
  const withPh = shapes
    .map((sp) => ({ sp, ph: path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph') }))
    .filter((x): x is { sp: XmlNode; ph: XmlNode } => x.ph !== null)
  return (
    (idx !== undefined ? withPh.find((x) => x.ph.attrs.idx === idx)?.sp : undefined) ??
    withPh.find((x) => sameKind(phType(x.ph) as string, type))?.sp ??
    null
  )
}

const defaultSizeIn = (sp: XmlNode | null): number | null => {
  const lvl1 = path(sp, 'p:txBody', 'a:lstStyle', 'a:lvl1pPr', 'a:defRPr')
  const sz = num(lvl1?.attrs.sz)
  return sz ? sz / 100 : null
}

const masterSize = (master: XmlNode | null, type: string): number | null => {
  const styles = master ? findFirst(master, 'p:txStyles') : null
  const which = sameKind(type, 'title') ? 'p:titleStyle' : sameKind(type, 'body') ? 'p:bodyStyle' : 'p:otherStyle'
  const sz = num(path(styles, which, 'a:lvl1pPr', 'a:defRPr')?.attrs.sz)
  return sz ? sz / 100 : null
}

/* ------------------------------------------------------------ backgrounds */

const backgroundIn = (
  tree: XmlNode | null,
  rels: Map<string, Rel>,
  part: string,
  scheme: Scheme
): PptxBackground | null => {
  const bg = tree ? path(findFirst(tree, 'p:cSld'), 'p:bg') : null
  if (!bg) return null
  const bgPr = kid(bg, 'p:bgPr')
  if (bgPr) {
    const blip = path(bgPr, 'a:blipFill', 'a:blip')
    const embed = blip?.attrs['r:embed']
    const rel = embed ? rels.get(embed) : undefined
    if (rel) return { media: resolvePart(part, rel.target) }
    const solid = colourIn(kid(bgPr, 'a:solidFill'), scheme)
    if (solid) return { color: solid }
    // A gradient: its first stop is the colour most of it reads as.
    const gradient = kid(bgPr, 'a:gradFill')
    const grad = colourIn(gradient ? findFirst(gradient, 'a:gs') : null, scheme)
    if (grad) return { color: grad }
  }
  const ref = kid(bg, 'p:bgRef')
  const refColour = colourIn(ref, scheme)
  if (refColour) return { color: refColour }
  return null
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
    const parsed = parseXml(Buffer.from(raw).toString('utf8'))
    xml.set(part, parsed)
    return parsed
  }
  const rels = (part: string): Map<string, Rel> => {
    const out = new Map<string, Rel>()
    const r = tree(relsPath(part))
    for (const rel of r ? findAll(r, 'Relationship') : []) {
      if (rel.attrs.TargetMode === 'External') continue
      out.set(rel.attrs.Id ?? '', { type: rel.attrs.Type ?? '', target: rel.attrs.Target ?? '' })
    }
    return out
  }
  const relOfType = (part: string, suffix: string): string | null => {
    for (const rel of rels(part).values()) if (rel.type.endsWith(suffix)) return resolvePart(part, rel.target)
    return null
  }

  const presentation = tree('ppt/presentation.xml')
  if (!presentation) throw new Error('That file is not a PowerPoint presentation.')
  const size = findFirst(presentation, 'p:sldSz')
  const width = num(size?.attrs.cx) ?? 12_192_000
  const height = num(size?.attrs.cy) ?? 6_858_000

  const presRels = rels('ppt/presentation.xml')
  const order = findAll(presentation, 'p:sldId')
    .map((s) => presRels.get(s.attrs['r:id'] ?? ''))
    .filter((r): r is Rel => Boolean(r))
    .map((r) => resolvePart('ppt/presentation.xml', r.target))

  const slides: PptxSlide[] = []
  order.forEach((part, i) => {
    const slide = tree(part)
    if (!slide) return
    const slideRels = rels(part)
    const layoutPart = relOfType(part, '/slideLayout')
    const layout = layoutPart ? tree(layoutPart) : null
    const masterPart = layoutPart ? relOfType(layoutPart, '/slideMaster') : null
    const master = masterPart ? tree(masterPart) : null
    const themePart = masterPart ? relOfType(masterPart, '/theme') : null
    const scheme = readScheme(themePart ? tree(themePart) : null, master ? findFirst(master, 'p:clrMap') : null)

    const inherit = (ph: XmlNode | null): Inherited => {
      if (!ph) return { box: null, size: null }
      const type = phType(ph) as string
      const onLayout = findPlaceholder(layout, type, ph.attrs.idx)
      const onMaster = findPlaceholder(master, type, undefined)
      return {
        box: boxOf(kid(onLayout, 'p:spPr'), IDENTITY) ?? boxOf(kid(onMaster, 'p:spPr'), IDENTITY),
        size: defaultSizeIn(onLayout) ?? defaultSizeIn(onMaster) ?? masterSize(master, type)
      }
    }

    const shapes: PptxShape[] = []
    const walk = (container: XmlNode, frame: Frame): void => {
      for (const node of container.children) {
        if (node.name === 'p:grpSp') {
          walk(node, groupFrame(kid(node, 'p:grpSpPr'), frame))
        } else if (node.name === 'p:sp') {
          const body = kid(node, 'p:txBody')
          if (!body) continue
          const ph = path(node, 'p:nvSpPr', 'p:nvPr', 'p:ph')
          const type = phType(ph)
          // The slide number, date and footer are the master's furniture, not the slide's words.
          if (type === 'sldNum' || type === 'dt' || type === 'ftr' || type === 'hdr') continue
          const paragraphs = kids(body, 'a:p').map((p) => readParagraph(p, scheme))
          if (!paragraphs.some((p) => p.text.trim())) continue
          const inherited = inherit(ph)
          const anchor = kid(body, 'a:bodyPr')?.attrs.anchor
          shapes.push({
            kind: 'text',
            name: path(node, 'p:nvSpPr', 'p:cNvPr')?.attrs.name ?? 'Text',
            box: boxOf(kid(node, 'p:spPr'), frame) ?? inherited.box,
            placeholder: type,
            paragraphs,
            defaultSize: defaultSizeIn(node) ?? inherited.size ?? masterSize(master, type ?? 'other'),
            fill: colourIn(kid(kid(node, 'p:spPr'), 'a:solidFill'), scheme),
            anchor: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top'
          })
        } else if (node.name === 'p:pic') {
          const embed = path(node, 'p:blipFill', 'a:blip')?.attrs['r:embed']
          const rel = embed ? slideRels.get(embed) : undefined
          if (!rel) continue
          shapes.push({
            kind: 'picture',
            name: path(node, 'p:nvPicPr', 'p:cNvPr')?.attrs.name ?? 'Picture',
            box: boxOf(kid(node, 'p:spPr'), frame),
            media: resolvePart(part, rel.target)
          })
        } else if (node.name === 'p:graphicFrame') {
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
            const rel = slideRels.get(diagram.attrs['r:dm'] ?? '')
            const data = rel ? tree(resolvePart(part, rel.target)) : null
            const lines = data
              ? findAll(data, 'dgm:pt')
                  // The boxes' own text: not the connectors between them, nor the layout's placeholders.
                  .filter((pt) => (pt.attrs.type ?? 'node') === 'node' || pt.attrs.type === 'asst')
                  .flatMap((pt) => kids(kid(pt, 'dgm:t'), 'a:p').map((p) => tidy(readParagraph(p, scheme).text)))
                  .filter(Boolean)
              : []
            if (lines.length) {
              shapes.push({
                kind: 'diagram',
                name: path(node, 'p:nvGraphicFramePr', 'p:cNvPr')?.attrs.name ?? 'Diagram',
                box: boxOf(node, frame),
                lines
              })
            }
            continue
          }
          if (!table) continue
          const rows = kids(table, 'a:tr').map((tr) =>
            kids(tr, 'a:tc').map((tc) => tidy(findAll(tc, 'a:p').map((p) => readParagraph(p, scheme).text).join('\n')))
          )
          if (!rows.some((r) => r.some(Boolean))) continue
          shapes.push({
            kind: 'table',
            name: path(node, 'p:nvGraphicFramePr', 'p:cNvPr')?.attrs.name ?? 'Table',
            box: boxOf(node, frame),
            rows
          })
        }
      }
    }
    const spTree = path(findFirst(slide, 'p:cSld'), 'p:spTree')
    if (spTree) walk(spTree, IDENTITY)

    /*
     * Reading order: top to bottom, then left to right, with a little
     * tolerance so two boxes on one line are not split by a pixel.
     */
    const place = (s: PptxShape): [number, number] => [s.box?.y ?? Number.MAX_SAFE_INTEGER, s.box?.x ?? 0]
    const reading = [...shapes].sort((a, b) => {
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
        s.kind === 'text' && (s.placeholder === 'title' || s.placeholder === 'ctrTitle')
    )
    const title = tidy(titleShape ? titleShape.paragraphs.map((p) => p.text).join(' ') : (words.split('\n')[0] ?? ''))

    const notesPart = relOfType(part, '/notesSlide')
    const notesTree = notesPart ? tree(notesPart) : null
    const notes = notesTree
      ? tidy(
          findAll(notesTree, 'p:sp')
            .filter((sp) => phType(path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph')) === 'body')
            .map((sp) => findAll(sp, 'a:p').map((p) => readParagraph(p, scheme).text).join('\n'))
            .join('\n')
        )
      : ''

    const background =
      backgroundIn(slide, slideRels, part, scheme) ??
      (layout && layoutPart ? backgroundIn(layout, rels(layoutPart), layoutPart, scheme) : null) ??
      (master && masterPart ? backgroundIn(master, rels(masterPart), masterPart, scheme) : null)

    slides.push({
      number: i + 1,
      hidden: slide.children.some((c) => c.name === 'p:sld' && c.attrs.show === '0'),
      title,
      shapes,
      text: words,
      notes,
      background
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
