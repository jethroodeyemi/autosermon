/**
 * A PowerPoint file, as a presentation in the library.
 *
 * Each slide the deck shows becomes a slide here, and its notes are its words
 * and its speaker notes — see `readSlides`. The notes are what matters most:
 * they are how the service follows the presentation as it is preached.
 *
 * What the slides are is the operator's choice:
 *
 *   - images: each slide is drawn by PowerPoint and the picture is the slide,
 *     which is the only way a deck looks exactly as it did on the pastor's
 *     laptop. Where there is no PowerPoint to draw it, it is built instead.
 *   - slides: built from the file — the text, pictures and shapes where the
 *     deck put them, each a layer to change here. That is close, not exact:
 *     charts and effects are PowerPoint's own, and a text box here has one
 *     look where one of PowerPoint's can have many.
 *   - text: the words alone, for the default theme to dress.
 *
 * Hidden slides are left out, as PowerPoint leaves them out of a slide show.
 */
import { tr, trn } from '../../../shared/i18n'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { CANVAS, defaultTextStyle, makeId, textSlide } from '@shared/defaults'
import type { PowerPointImport } from '@shared/import-files'
import { keptSize, readSize, sameShape, withSize } from '@shared/sizes'
import type {
  Background,
  Layer,
  LayerBase,
  MediaAsset,
  MediaCrop,
  Rect,
  ServiceItem,
  ShapeLayer,
  Slide,
  SlideCanvas,
  TextAlign,
  TextStyle
} from '@shared/types'
import { mediaStore, type MediaStore } from '../media'
import {
  EMU_PER_POINT,
  fromLinear,
  readPptx,
  toLinear,
  type PptxBox,
  type PptxDeck,
  type PptxFigure,
  type PptxFill,
  type PptxGradient,
  type PptxLine,
  type PptxOutline,
  type PptxParagraph,
  type PptxPicture,
  type PptxRun,
  type PptxShadow,
  type PptxShape,
  type PptxSlide,
  type PptxText
} from './pptx'
import { readPictures } from './ocr'
import { renderWithPowerPoint, saveAsPptx } from './pptx-office'

export interface PresentationImport {
  item: ServiceItem | null
  warnings: string[]
  /** Whether PowerPoint drew the slides, or they were built from the file. */
  drawnBy: 'powerpoint' | 'file' | null
}

/** Pictures the app can show; a Windows metafile is PowerPoint's alone. */
const SHOWABLE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i
/** Videos the app can play. */
const PLAYABLE = /\.(mp4|m4v|mov|webm)$/i

const FADE = { kind: 'fade' as const, duration: 220 }

/** The slide's label under its thumbnail: its title, kept to one short line. */
const labelFor = (slide: PptxSlide): string => {
  const first = slide.title.split('\n')[0]?.trim() ?? ''
  return first.length > 60 ? `${first.slice(0, 59)}…` : first
}

/**
 * Keeps one of the deck's pictures: a slide PowerPoint drew, or a picture on
 * a slide.
 *
 * Internal, so it is in no media list. A deck of forty slides is forty
 * pictures, and the media dock is where a church keeps the backgrounds it
 * chose; they were filed on a "PowerPoint/<deck>" shelf there, and still
 * buried them. They are the slides' own, and go when the last item using
 * them is removed for good. A church's own file with the same bytes is
 * handed back as it is and stays in the dock.
 */
const file = (store: MediaStore, name: string, bytes: Uint8Array): Promise<MediaAsset> =>
  store.importBuffer(name, bytes, undefined, { internal: true })

/* ------------------------------------------------------------ placement */

interface Placement {
  scale: number
  offX: number
  offY: number
}

/**
 * The size a deck's slides are made at: the usual one, and for a deck wider
 * than a screen, or upright, one of its own shape, so it fills the LED wall or
 * the lobby screen it was made for. A 4:3 deck stays on the usual slide, its
 * background out to the edges.
 */
const pageFor = (deck: PptxDeck): SlideCanvas => {
  const ratio = deck.width / deck.height
  const usual = CANVAS.width / CANVAS.height
  if (!(ratio > 0) || (ratio >= 1 && ratio <= usual) || sameShape(deck, CANVAS)) return CANVAS
  const least = CANVAS.height
  return readSize(ratio > 1 ? { width: least * ratio, height: least } : { width: least, height: least / ratio }) ?? CANVAS
}

/** The deck's page fitted to the slide's, centred, without stretching it. */
const placementFor = (deck: PptxDeck, page: SlideCanvas): Placement => {
  const scale = Math.min(page.width / deck.width, page.height / deck.height)
  return {
    scale,
    offX: (page.width - deck.width * scale) / 2,
    offY: (page.height - deck.height * scale) / 2
  }
}

/** What a deck's slides are built with. */
interface Builder {
  deck: PptxDeck
  /** The size of the slides made. */
  page: SlideCanvas
  at: Placement
  /** One of the deck's pictures or videos as an asset, or null when the app cannot show it. */
  part: (path: string) => Promise<MediaAsset | null>
  /** An outline the app has no shape for, kept as a picture. */
  drawing: (svg: string) => Promise<MediaAsset>
  /** Pictures in a format only PowerPoint can show. */
  unseen: Set<string>
  /** How far down the page the words of a box with room under them reach, by its layer's id. */
  reach: Map<string, number>
}

const round1 = (n: number): number => Math.round(n * 10) / 10 || 0
const round3 = (n: number): number => Math.round(n * 1000) / 1000 || 0

const rectOf = (box: PptxBox, at: Placement): Rect => ({
  x: at.offX + box.x * at.scale,
  y: at.offY + box.y * at.scale,
  w: box.w * at.scale,
  h: box.h * at.scale
})

const baseLayer = (name: string, rect: Rect, rotation = 0): Omit<LayerBase, 'kind'> => ({
  id: makeId(),
  name: name.slice(0, 40) || 'Layer',
  rect: {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.max(1, Math.round(rect.w)),
    h: Math.max(1, Math.round(rect.h))
  },
  rotation: round1(((rotation % 360) + 360) % 360),
  opacity: 1,
  visible: true,
  locked: false
})

/** `rect` with `by` more on every side. */
const grown = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + by * 2, h: rect.h + by * 2 })

/** `rect` carried round with a shape turned about `middle`: it keeps its place on the shape. */
const turnedWith = (rect: Rect, shape: Rect, degrees: number): Rect => {
  if (!degrees) return rect
  const a = (degrees / 180) * Math.PI
  const [mx, my] = [shape.x + shape.w / 2, shape.y + shape.h / 2]
  const [dx, dy] = [rect.x + rect.w / 2 - mx, rect.y + rect.h / 2 - my]
  return { ...rect, x: mx + dx * Math.cos(a) - dy * Math.sin(a) - rect.w / 2, y: my + dx * Math.sin(a) + dy * Math.cos(a) - rect.h / 2 }
}

/** Where a text box with no position of its own goes: the body of the page. */
const BODY_BOX = (deck: PptxDeck): PptxBox => ({
  x: deck.width * 0.08,
  y: deck.height * 0.2,
  w: deck.width * 0.84,
  h: deck.height * 0.7
})

/* ------------------------------------------------------------ fills */

/** A '#rrggbb' or 'rgba(…)' colour's red, green and blue as light, from 0 to 1, and its alpha. */
const lightOf = (color: string): [number, number, number, number] => {
  const [r = 0, g = 0, b = 0, a = 1] = color.startsWith('#')
    ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    : (color.match(/[\d.]+/g) ?? []).map(Number)
  return [toLinear(r / 255), toLinear(g / 255), toLinear(b / 255), a]
}

/**
 * A gradient's stops, with the colours PowerPoint has between them.
 *
 * It mixes light, slowly at each end, and CSS mixes the numbers: PowerPoint's
 * blue to orange goes through pink and the browser's through brown. Where the
 * two can be told apart, the quarters between two stops are stops as well.
 */
const stopsOf = ({ stops }: PptxGradient): PptxGradient['stops'] =>
  stops.flatMap((stop, i) => {
    const next = stops[i + 1]
    if (!next || next.at <= stop.at) return [stop]
    const [from, to] = [lightOf(stop.color), lightOf(next.color)]
    let apart = 0
    const between = [0.25, 0.5, 0.75].map((t) => {
      const eased = (1 - Math.cos(Math.PI * t)) / 2
      const [r = 0, g = 0, b = 0] = [0, 1, 2].map((k) => {
        const [x, y] = [from[k] as number, to[k] as number]
        const mixed = fromLinear(x + (y - x) * eased) * 255
        apart = Math.max(apart, Math.abs(mixed - (fromLinear(x) + (fromLinear(y) - fromLinear(x)) * t) * 255))
        return Math.round(mixed)
      })
      const alpha = round3(from[3] + (to[3] - from[3]) * t)
      return { at: stop.at + (next.at - stop.at) * t, color: alpha < 1 ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})` }
    })
    return apart > 16 ? [stop, ...between] : [stop]
  })

const gradientCss = (g: PptxGradient): string => {
  const stops = stopsOf(g)
  // One stop is a flat colour, which a gradient needs twice.
  const all = stops.length > 1 ? stops : [...stops, ...stops]
  // From end to end between two colours is what the editor has controls for, written its way.
  const whole = all.length === 2 && (stops.length === 1 || (all[0]?.at === 0 && all[1]?.at === 100))
  const list = all.map((s) => (whole ? s.color : `${s.color} ${round1(s.at)}%`)).join(', ')
  return g.from ? `radial-gradient(circle at ${round1(g.from.x)}% ${round1(g.from.y)}%, ${list})` : `linear-gradient(${g.angle}deg, ${list})`
}

const fillCss = (fill: PptxFill | null): string | null =>
  fill?.kind === 'color' ? fill.color : fill?.kind === 'gradient' ? gradientCss(fill.gradient) : null

const shadowOf = (shadow: PptxShadow | null | undefined, at: Placement): { x: number; y: number; blur: number; color: string } | null =>
  shadow ? { x: round1(shadow.x * at.scale), y: round1(shadow.y * at.scale), blur: round1(shadow.blur * at.scale), color: shadow.color } : null

/* ------------------------------------------------------------ shapes */

/** The app's own shape for an outline, or null when it has none that looks like it. */
const shapeFor = (
  outline: PptxOutline,
  rect: Rect,
  flips: Turned,
  at: Placement
): { shape: ShapeLayer['shape']; radius: number; turn: number } | null => {
  switch (outline.kind) {
    case 'rectangle':
      return { shape: 'rectangle', radius: 0, turn: 0 }
    case 'rounded':
      return { shape: 'rounded', radius: Math.round(outline.radius * at.scale), turn: 0 }
    case 'ellipse':
      return { shape: 'ellipse', radius: 0, turn: 0 }
    case 'triangle':
    case 'star':
      return { shape: outline.kind, radius: 0, turn: flips.flipV ? 180 : 0 }
    case 'arrow':
      return { shape: 'arrow', radius: 0, turn: flips.flipH ? 180 : 0 }
    case 'parallelogram': {
      // The app's leans by its height; one that leans otherwise, or the other way, is drawn instead.
      const lean = Math.min(rect.h * 0.45, rect.w * 0.3)
      const alike = Math.abs(outline.lean * at.scale - lean) <= rect.w * 0.08
      return alike && Boolean(flips.flipH) === Boolean(flips.flipV) ? { shape: 'parallelogram', radius: 0, turn: 0 } : null
    }
    default:
      return null
  }
}

/** How far PowerPoint's arrowhead reaches back along its line, EMU: three times the line, which counts as two points at least. */
const headOf = (line: PptxLine): number => Math.max(line.width, 2 * EMU_PER_POINT) * 3

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Which way round a shape is: degrees clockwise, and mirrored across or down. */
type Turned = Pick<PptxShape, 'rotation' | 'flipH' | 'flipV'>

/** A box `w` by `h` EMU as an SVG document, with `pad` more all round for what is drawn over its edge. */
const svgOf = (w: number, h: number, pad: number, { flipH, flipV }: Turned, at: Placement, defs: string, body: string): string => {
  const flip = flipH || flipV ? ` transform="translate(${flipH ? w : 0} ${flipV ? h : 0}) scale(${flipH ? -1 : 1} ${flipV ? -1 : 1})"` : ''
  const [all, tall] = [w + pad * 2, h + pad * 2]
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(1, Math.round(all * at.scale))}" height="${Math.max(1, Math.round(tall * at.scale))}" ` +
    `viewBox="${-pad} ${-pad} ${all} ${tall}" preserveAspectRatio="none">${defs ? `<defs>${defs}</defs>` : ''}<g${flip}>${body}</g></svg>`
  )
}

const strokeOf = (line: PptxLine): string => ` stroke="${xml(line.color)}" stroke-width="${line.width}" stroke-linejoin="round"`

/** A gradient over a box `w` by `h`, for an SVG drawing to paint with as `id`. */
const paintDef = (g: PptxGradient, id: string, w: number, h: number): string => {
  const stops = stopsOf(g).map((s) => `<stop offset="${round1(s.at)}%" stop-color="${xml(s.color)}"/>`).join('')
  if (g.from) {
    const [cx, cy] = [(g.from.x / 100) * w, (g.from.y / 100) * h]
    const r = Math.max(...[0, w].flatMap((x) => [0, h].map((y) => Math.hypot(x - cx, y - cy))))
    return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}">${stops}</radialGradient>`
  }
  // From edge to edge of the box along its angle, as CSS runs one.
  const a = (g.angle / 180) * Math.PI
  const [dx, dy] = [Math.sin(a), -Math.cos(a)]
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2
  const [x, y] = [w / 2, h / 2]
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x - dx * half}" y1="${y - dy * half}" x2="${x + dx * half}" y2="${y + dy * half}">${stops}</linearGradient>`
}

/** An outline as a picture of itself, `pad` EMU larger all round so its line is not cut off. */
const drawingOf = (outline: Extract<PptxOutline, { kind: 'path' }>, { line, fill }: PptxFigure, turned: Turned, at: Placement): { svg: string; pad: number } => {
  const { w, h } = outline
  const arrows = Boolean(line?.startArrow || line?.endArrow)
  const pad = line ? Math.max(line.width / 2, arrows ? headOf(line) / 2 : 0) : 0
  let defs = ''
  let paint = fill?.kind === 'color' ? fill.color : 'none'
  if (fill?.kind === 'gradient') {
    defs += paintDef(fill.gradient, 'g', w, h)
    paint = 'url(#g)'
  }
  if (line?.gradient) defs += paintDef(line.gradient, 's', w, h)
  if (line && arrows) {
    const k = headOf(line) / line.width
    defs += `<marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="${k}" markerHeight="${k}" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="${xml(line.color)}"/></marker>`
  }
  const heads = `${line?.startArrow ? ' marker-start="url(#a)"' : ''}${line?.endArrow ? ' marker-end="url(#a)"' : ''}`
  const body = outline.parts
    .map((p) => `<path d="${p.d}" fill="${p.fill ? xml(paint) : 'none'}" fill-rule="evenodd"${line && p.line ? strokeOf(line.gradient ? { ...line, color: 'url(#s)' } : line) + heads : ''}/>`)
    .join('')
  return { svg: svgOf(w, h, pad, turned, at, defs, body), pad }
}

/** A straight line is a thin box turned to lie along it, with a triangle for each arrowhead. */
const lineLayers = (name: string, rect: Rect, shape: Turned, line: PptxLine, at: Placement): Layer[] => {
  const thick = Math.max(1, line.width * at.scale)
  const head = headOf(line) * at.scale
  let [x1, y1, x2, y2] = [rect.x, rect.y, rect.x + rect.w, rect.y + rect.h]
  if (shape.flipH) [x1, x2] = [x2, x1]
  if (shape.flipV) [y1, y2] = [y2, y1]
  const long = Math.hypot(x2 - x1, y2 - y1)
  if (long < 1) return []
  const [ux, uy] = [(x2 - x1) / long, (y2 - y1) / long]
  const lies = (Math.atan2(uy, ux) * 180) / Math.PI
  // The box is turned to lie along the line, and its gradient is not: it runs as the deck has it on the page.
  const paint = line.gradient && !line.gradient.from ? gradientCss({ ...line.gradient, angle: round1((((line.gradient.angle - lies) % 360) + 360) % 360) }) : line.color
  const flat = (name: string, cx: number, cy: number, w: number, h: number, turn: number, kind: 'rectangle' | 'triangle'): ShapeLayer => {
    const own = turnedWith({ x: cx - w / 2, y: cy - h / 2, w, h }, rect, shape.rotation ?? 0)
    const fill = kind === 'rectangle' ? paint : line.color
    return { ...baseLayer(name, own, turn + (shape.rotation ?? 0)), kind: 'shape', shape: kind, fill, stroke: null, radius: 0 }
  }
  const back = line.startArrow ? Math.min(head * 0.9, long / 2) : 0
  const front = line.endArrow ? Math.min(head * 0.9, long / 2) : 0
  const mid = (back + long - front) / 2
  const layers: Layer[] = [flat(name, x1 + ux * mid, y1 + uy * mid, long - back - front, thick, lies, 'rectangle')]
  if (line.startArrow) layers.push(flat(`${name} start`, x1 + (ux * head) / 2, y1 + (uy * head) / 2, head, head, lies - 90, 'triangle'))
  if (line.endArrow) layers.push(flat(`${name} end`, x2 - (ux * head) / 2, y2 - (uy * head) / 2, head, head, lies + 90, 'triangle'))
  return layers
}

/** Where the whole of a picture lies in its frame, its cut-off sides included. */
const wholeOf = ({ crop, inset }: Pick<PptxPicture, 'crop' | 'inset'>, frame: { w: number; h: number }): Rect => {
  const w = ((1 - inset.l - inset.r) * frame.w) / Math.max(0.01, 1 - crop.l - crop.r)
  const h = ((1 - inset.t - inset.b) * frame.h) / Math.max(0.01, 1 - crop.t - crop.b)
  return { x: inset.l * frame.w - crop.l * w, y: inset.t * frame.h - crop.t * h, w, h }
}

interface Fitted {
  fit: 'fill' | 'cover' | 'custom'
  crop?: MediaCrop
}

/** A picture's size in its frame: stretched when it simply fills it, else as much of it as the deck shows. `squeezed`: Custom Fit, which keeps a picture's shape, is not quite that. */
const fitOf = (picture: Pick<PptxPicture, 'crop' | 'inset'>, frame: Rect, asset: MediaAsset): { fitted: Fitted; squeezed: boolean } => {
  const plain = [picture.crop, picture.inset].every((e) => [e.l, e.t, e.r, e.b].every((v) => Math.abs(v) < 0.002))
  if (plain) return { fitted: { fit: 'fill' }, squeezed: false }
  if (!asset.width || !asset.height || frame.w <= 0 || frame.h <= 0) return { fitted: { fit: 'cover' }, squeezed: false }
  const { x, y, w, h } = wholeOf(picture, frame)
  const contained = Math.min(frame.w / asset.width, frame.h / asset.height)
  const [across, down] = [w / (asset.width * contained), h / (asset.height * contained)]
  const crop: MediaCrop = {
    // Where the two differ, the one that leaves no gap.
    scale: round3(Math.max(across, down)),
    x: round1(((x + w / 2 - frame.w / 2) / frame.w) * 100),
    y: round1(((y + h / 2 - frame.h / 2) / frame.h) * 100)
  }
  return { fitted: { fit: 'custom', crop }, squeezed: Math.abs(across / down - 1) > 0.02 }
}

const MIME: Record<string, string> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', bmp: 'bmp', svg: 'svg+xml' }

/** A picture bigger than this is not copied into a drawing. */
const MOST_BYTES = 24 * 1024 * 1024

/** A picture's alpha from its red, green and blue, that makes its white clear, or its black: the colours a logo is on. */
const CLEARED: Record<string, string> = { '#ffffff': '-20 -20 -20 0 60', '#000000': '20 20 20 0 0' }

/** An outline a picture is cut to, as SVG path data in a box `w` by `h` EMU, or null when a layer's own corners are enough. */
const cutOf = (outline: PptxOutline | null, w: number, h: number): string | null => {
  const through = (points: Array<[number, number]>): string => `M${points.map(([x, y]) => `${Math.round(x * w)} ${Math.round(y * h)}`).join('L')}Z`
  switch (outline?.kind) {
    case 'path':
      return outline.parts.filter((p) => p.fill).map((p) => p.d).join('') || null
    case 'ellipse':
      return Math.abs(w / h - 1) < 0.02 ? null : `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 1 0 ${h / 2}Z`
    case 'triangle':
      return through([[0.5, 0], [1, 1], [0, 1]])
    case 'arrow':
      return through([[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7]])
    case 'star':
      return through(Array.from({ length: 10 }, (_, i) => {
        const [a, r] = [(i * Math.PI) / 5, i % 2 ? 0.19 : 0.5]
        return [0.5 + r * Math.sin(a), 0.5 - r * Math.cos(a)]
      }))
    case 'parallelogram':
      return through([[outline.lean / w, 0], [1, 0], [1 - outline.lean / w, 1], [0, 1]])
    default:
      return null
  }
}

/**
 * A picture layer. What the app's own frame cannot do to a picture is done in
 * a drawing with the picture in it: cut to a freeform or a triangle, mirrored,
 * squeezed after it was cropped, or with its white made clear.
 */
const pictureLayer = async (name: string, rect: Rect, turned: Turned, picture: PptxPicture, figure: PptxFigure, to: Builder): Promise<Layer | null> => {
  const { outline, line } = figure
  const { scale } = to.at
  const [w, h] = [rect.w / scale, rect.h / scale]
  const cut = cutOf(outline, w, h)
  const clear = CLEARED[picture.clear ?? '']
  // Over both ways is round by half, which a layer can be.
  const mirrored = Boolean(turned.flipH) !== Boolean(turned.flipV)
  const bytes = to.deck.part(picture.media)
  const mime = MIME[extname(picture.media).slice(1).toLowerCase()]
  const drawable = bytes !== undefined && mime !== undefined && bytes.length <= MOST_BYTES

  let asset: MediaAsset | null = null
  let fitted: Fitted = { fit: 'fill' }
  let over = 0
  if (!drawable || !(cut || clear || mirrored)) {
    asset = await to.part(picture.media)
    if (!asset) return null
    const as = fitOf(picture, rect, asset)
    fitted = as.fitted
    if (as.squeezed && drawable) asset = null
  }
  if (!asset && drawable) {
    const whole = wholeOf(picture, { w, h })
    const pad = cut && line ? line.width / 2 : 0
    const defs =
      (cut ? `<clipPath id="c"><path d="${cut}" clip-rule="evenodd"/></clipPath>` : '') +
      (clear
        ? `<filter id="k" color-interpolation-filters="sRGB"><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 ${clear}" result="c"/><feComposite in="c" in2="SourceAlpha" operator="in"/></filter>`
        : '')
    const image =
      `<image x="${whole.x}" y="${whole.y}" width="${whole.w}" height="${whole.h}" preserveAspectRatio="none"${clear ? ' filter="url(#k)"' : ''} ` +
      `href="data:image/${mime};base64,${Buffer.from(bytes).toString('base64')}"/>`
    const body = (cut ? `<g clip-path="url(#c)">${image}</g>` : image) + (cut && line ? `<path d="${cut}" fill="none"${strokeOf(line)}/>` : '')
    asset = await to.drawing(svgOf(w, h, pad, mirrored ? turned : {}, to.at, defs, body))
    fitted = { fit: 'fill' }
    over = pad * scale
  }
  if (!asset) return null
  const radius = cut ? 0 : outline?.kind === 'rounded' ? outline.radius * scale : outline?.kind === 'ellipse' ? Math.min(rect.w, rect.h) / 2 : 0
  const shadow = shadowOf(figure.shadow, to.at)
  return {
    ...baseLayer(name, grown(rect, over), (turned.rotation ?? 0) + (turned.flipH && turned.flipV ? 180 : 0)),
    opacity: round3(Math.min(1, picture.opacity)),
    ...(shadow ? { shadow } : {}),
    kind: 'image',
    assetId: asset.id,
    url: null,
    ...fitted,
    loop: false,
    autoplay: false,
    muted: true,
    radius: Math.round(radius),
    ...(line && !cut ? { stroke: { width: round1(Math.max(1, line.width * scale)), color: line.color } } : {})
  }
}

/** A shape's fill and outline, as the app's own shape where it has one and a picture of it where it has not. */
const figureLayers = async (name: string, rect: Rect, turned: Turned, figure: PptxFigure, to: Builder): Promise<Layer[]> => {
  const { outline, line } = figure
  const rotation = turned.rotation ?? 0
  if (!outline || (!figure.fill && !line)) return []
  if (outline.kind === 'line') return line ? lineLayers(name, rect, turned, line, to.at) : []
  if (figure.fill?.kind === 'picture') {
    const picture = await pictureLayer(name, rect, turned, figure.fill, figure, to)
    return picture ? [picture] : []
  }
  const shadow = shadowOf(figure.shadow, to.at)
  const plain = shapeFor(outline, rect, turned, to.at)
  if (plain) {
    const width = line ? Math.max(1, line.width * to.at.scale) : 0
    return [
      {
        // PowerPoint draws the line along the outline, half of it outside; a layer keeps its border inside.
        ...baseLayer(name, grown(rect, width / 2), rotation + plain.turn),
        ...(shadow ? { shadow } : {}),
        kind: 'shape',
        shape: plain.shape,
        fill: fillCss(figure.fill) ?? 'transparent',
        stroke: line ? { width: round1(width), color: line.color } : null,
        radius: plain.radius ? plain.radius + Math.round(width / 2) : 0
      }
    ]
  }
  const [w, h] = [Math.round(rect.w / to.at.scale), Math.round(rect.h / to.at.scale)]
  const d = outline.kind === 'path' ? null : cutOf(outline, w, h)
  const drawn = outline.kind === 'path' ? outline : d ? { kind: 'path' as const, w, h, parts: [{ d, fill: true, line: true }] } : null
  if (!drawn) return []
  const { svg, pad } = drawingOf(drawn, figure, turned, to.at)
  const asset = await to.drawing(svg)
  return [
    {
      ...baseLayer(name, grown(rect, pad * to.at.scale), rotation),
      ...(shadow ? { shadow } : {}),
      kind: 'image',
      assetId: asset.id,
      url: null,
      fit: 'fill',
      loop: false,
      autoplay: false,
      muted: true,
      radius: 0
    }
  ]
}

/* ------------------------------------------------------------ measuring words */

/** How wide each character from the space to the tilde is set, in thousandths of its size, in the faces most decks are in. */
const ARIAL = {
  plain: [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584,
    584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667,
    611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500,
    722, 500, 500, 500, 334, 260, 334, 584
  ],
  bold: [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584,
    584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667,
    611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556,
    778, 556, 556, 500, 389, 280, 389, 584
  ]
}
const CALIBRI = {
  plain: [
    226, 326, 401, 498, 507, 715, 682, 221, 303, 303, 498, 498, 250, 306, 252, 386, 507, 507, 507, 507, 507, 507, 507, 507, 507, 507, 268, 268, 498,
    498, 498, 463, 894, 579, 544, 533, 615, 488, 459, 631, 623, 252, 319, 520, 420, 855, 646, 662, 517, 673, 543, 459, 487, 642, 567, 890, 519, 487,
    468, 307, 386, 307, 498, 498, 291, 479, 525, 423, 525, 498, 305, 471, 525, 229, 239, 455, 229, 799, 525, 527, 525, 525, 349, 391, 335, 525, 452,
    715, 433, 453, 395, 314, 460, 314, 498
  ],
  bold: [
    226, 326, 438, 498, 507, 729, 705, 233, 312, 312, 498, 498, 258, 306, 267, 430, 507, 507, 507, 507, 507, 507, 507, 507, 507, 507, 276, 276, 498,
    498, 498, 463, 898, 606, 561, 529, 630, 488, 459, 637, 631, 267, 331, 547, 423, 874, 659, 676, 532, 686, 563, 473, 495, 653, 591, 906, 551, 520,
    478, 325, 430, 325, 498, 498, 300, 494, 537, 418, 537, 503, 316, 474, 537, 246, 255, 480, 246, 813, 537, 538, 537, 537, 355, 399, 347, 537, 473,
    745, 459, 474, 397, 344, 475, 344, 498
  ]
}

const APTOS = {
  plain: [
    203, 293, 370, 537, 534, 826, 643, 210, 293, 293, 457, 534, 286, 340, 286, 339, 534, 534, 534, 534, 534, 534, 534, 534, 534, 534, 286, 286, 534,
    534, 534, 501, 895, 589, 604, 692, 686, 556, 524, 709, 707, 260, 331, 568, 500, 790, 706, 732, 577, 732, 606, 566, 479, 681, 585, 892, 553, 540,
    516, 294, 339, 294, 534, 460, 552, 531, 561, 525, 561, 527, 301, 484, 551, 239, 239, 487, 260, 853, 551, 552, 561, 561, 334, 486, 323, 559, 452,
    721, 442, 452, 438, 294, 270, 294, 534
  ],
  bold: [
    203, 293, 420, 537, 534, 841, 677, 232, 293, 293, 457, 534, 300, 340, 300, 387, 534, 534, 534, 534, 534, 534, 534, 534, 534, 534, 300, 300, 534,
    534, 534, 518, 900, 620, 619, 707, 707, 573, 537, 718, 729, 294, 367, 623, 512, 821, 723, 737, 605, 737, 634, 598, 505, 696, 617, 940, 599, 586,
    547, 337, 387, 337, 534, 460, 552, 552, 586, 549, 586, 556, 335, 511, 579, 268, 268, 534, 296, 889, 579, 573, 586, 586, 369, 516, 355, 582, 494,
    761, 495, 494, 466, 337, 270, 337, 534
  ]
}
/** A typewriter's letters are all one width. */
const FIXED = { plain: Array<number>(95).fill(600), bold: Array<number>(95).fill(600) }
const IS_FIXED = /\b(mono|courier|consolas|console|typewriter|code)\b/i

/** The size of a line of Geist, which words in a face this computer lacks come up in. */
const GEIST = { above: 1.01, below: 0.3 }

/**
 * The faces decks are made in: how wide each runs beside Arial, and in bold
 * beside Arial Bold, or beside whichever of the widths above it is measured
 * by. Those a computer has say how far their letters reach above and below
 * the line they stand on, in ems; the rest are PowerPoint's alone, or the
 * designer's.
 */
const FACES: Record<string, [number, number, number?, number?]> = {
  arial: [1, 1, 0.91, 0.21],
  helvetica: [1, 1, 0.91, 0.21],
  'arial narrow': [0.82, 0.82, 0.92, 0.21],
  'arial black': [1.22, 1.14, 1.1, 0.31],
  calibri: [1, 1, 0.95, 0.27],
  'calibri light': [0.985, 1, 0.95, 0.27],
  'times new roman': [0.92, 0.9, 0.89, 0.22],
  georgia: [0.99, 1.06, 0.92, 0.22],
  verdana: [1.15, 1.18, 1.01, 0.21],
  tahoma: [1, 1.05, 1, 0.21],
  'trebuchet ms': [1.01, 0.99, 0.94, 0.22],
  'segoe ui': [0.99, 0.99, 1.08, 0.25],
  cambria: [0.95, 0.94, 0.95, 0.22],
  candara: [0.94, 0.89, 0.95, 0.27],
  corbel: [0.92, 0.9, 0.95, 0.27],
  constantia: [0.97, 0.97, 0.95, 0.27],
  'century gothic': [1.08, 1.01, 0.97, 0.22],
  garamond: [0.89, 0.89, 0.86, 0.26],
  'gill sans mt': [0.92, 0.98, 0.93, 0.23],
  impact: [0.89, 0.83, 1.01, 0.21],
  'franklin gothic book': [0.94, 0.87, 0.92, 0.22],
  'franklin gothic medium': [0.97, 0.9, 0.92, 0.22],
  'bookman old style': [1.1, 1.1, 0.89, 0.23],
  'palatino linotype': [1, 0.96, 1.05, 0.3],
  'book antiqua': [1, 0.96, 0.96, 0.28],
  'century schoolbook': [1.04, 1.08, 0.99, 0.22],
  rockwell: [1.02, 1.01, 0.95, 0.23],
  'comic sans ms': [1.04, 1.04, 1.1, 0.29],
  'courier new': [1, 1, 0.83, 0.3],
  consolas: [0.92, 0.92, 0.92, 0.25],
  'space mono': [1.02, 1.02],
  'tw cen mt': [0.91, 0.89, 0.86, 0.23],
  'lucida sans': [1.1, 1.08, 0.93, 0.21],
  montserrat: [1.11, 1.09, 0.97, 0.25],
  'open sans': [1.04, 1.03, 1.07, 0.29],
  'playfair display': [0.99, 0.95, 1.08, 0.25],
  inter: [1.06, 1.01, 0.97, 0.24],
  anton: [0.89, 0.83, 1.18, 0.33],
  'helvetica neue': [1, 1, 0.95, 0.21],
  aptos: [1, 1],
  'aptos display': [0.94, 0.94],
  'aptos narrow': [0.92, 0.91],
  'avenir next lt pro': [1.02, 1.02],
  bierstadt: [1.01, 1.02],
  tenorite: [0.97, 0.92],
  seaford: [0.98, 0.95],
  'gill sans nova': [0.93, 1.01],
  'source sans pro': [0.92, 0.92],
  'noto sans': [1.05, 1.04],
  'dm sans': [1.03, 1],
  poppins: [1.1, 1.06],
  lato: [0.99, 0.94],
  roboto: [0.99, 0.94],
  raleway: [1.02, 0.99],
  oswald: [0.81, 0.84],
  nunito: [1.01, 0.98],
  'bebas neue': [0.74, 0.7],
  merriweather: [1.1, 1.1]
}
const ANY: (typeof FACES)[string] = [0.98, 0.98]

/** A weight in a face's name, as "Montserrat SemiBold" has one. */
const WEIGHTS: Array<[RegExp, number]> = [
  [/ thin$/i, 100],
  [/ (extra|ultra)[ -]?light$/i, 200],
  [/ light$/i, 300],
  [/ medium$/i, 500],
  [/ (semi|demi)[ -]?bold$/i, 600],
  [/ (extra|ultra)[ -]?bold$/i, 800],
  [/ bold$/i, 700],
  [/ (black|heavy)$/i, 900]
]

/** Faces drawn to the measure of another, which few computers have: their words are set in the one every computer has. */
const TWINS: Record<string, string> = {
  arimo: 'Arial',
  'liberation sans': 'Arial',
  carlito: 'Calibri',
  tinos: 'Times New Roman',
  'liberation serif': 'Times New Roman',
  cousine: 'Courier New',
  'liberation mono': 'Courier New',
  // It comes with a Mac. Windows shows Arial for it everywhere.
  ...(process.platform === 'win32' ? { 'helvetica neue': 'Arial' } : {})
}

/** Families that do have a weight at the end of their names. */
const NAMED_BOLD = /^(arial rounded|britannic|gill sans|rockwell|tw cen)\b/i

/**
 * A run's face as the app asks for one: a family, a weight and a slant.
 *
 * Canva writes all three into the name, "Montserrat Semi-Bold Italics", and
 * no computer has a family called that.
 */
const typeOf = (run: PptxRun): { family: string; weight: number; italic: boolean } => {
  const name = (run.font ?? 'Geist').trim()
  const upright = name.replace(/ (italics?|oblique)$/i, '')
  const named = WEIGHTS.find(([weight]) => weight.test(upright))?.[1]
  const family = NAMED_BOLD.test(upright) ? upright : upright.replace(/ ((semi|demi|extra|ultra)[ -])?bold$/i, '')
  return {
    family: TWINS[family.toLowerCase()] ?? family,
    weight: run.bold ? Math.max(700, named ?? 0) : (named ?? 400),
    italic: Boolean(run.italic) || upright !== name
  }
}

const faceOf = (run: PptxRun): { widths: number[]; wide: number; above: number; below: number } => {
  const { family, weight } = typeOf(run)
  const name = family.toLowerCase()
  const face = FACES[name] ? name : WEIGHTS.reduce((n, [ending]) => n.replace(ending, ''), name)
  const fixed = IS_FIXED.test(face)
  const [plain, bold, above = GEIST.above, below = GEIST.below] = FACES[face] ?? (fixed ? [1, 1] : ANY)
  const letters = fixed ? FIXED : /^calibri/.test(face) ? CALIBRI : /^(aptos|bierstadt)/.test(face) ? APTOS : ARIAL
  return weight >= 600 ? { widths: letters.bold, wide: bold, above, below } : { widths: letters.plain, wide: plain, above, below }
}

/** About how wide a character is set in a run's look, `size` canvas pixels tall. */
const spanIn = (run: PptxRun, size: number): ((ch: string) => number) => {
  const { widths, wide } = faceOf(run)
  const tracking = run.spacing && run.size ? (run.spacing / run.size) * size : 0
  return (ch) => {
    const code = (run.caps ? ch.toUpperCase() : ch).charCodeAt(0)
    // The second half of a pair, and marks with no width of their own.
    if ((code >= 0xdc00 && code <= 0xdfff) || code === 0x200b || code === 0x200d || code === 0xfe0f) return 0
    // Past the tilde: an accented letter or a curly quote is about a letter wide, a wide script's character its whole size.
    return ((widths[code - 32] ?? (code > 11_904 ? 1000 : 520)) / 1000) * size * wide + tracking
  }
}

const widthOf = (text: string, run: PptxRun, size: number): number => {
  const span = spanIn(run, size)
  return Array.from(text).reduce((wide, ch) => wide + span(ch), 0)
}

/** How many lines some runs take in a box `width` wide, broken where words are: each run in its own look and size. */
const linesOf = (runs: PptxRun[], sizeOf: (run: PptxRun) => number, width: number): number => {
  const ends = [0]
  for (const run of runs) {
    const span = spanIn(run, sizeOf(run))
    for (let i = 0; i < run.text.length; i += 1) ends.push((ends[ends.length - 1] as number) + span(run.text.charAt(i)))
  }
  const across = (from: number, to: number): number => (ends[to] as number) - (ends[from] as number)
  let lines = 1
  let start = 0
  let at = 0
  for (const word of runs.map((r) => r.text).join('').split(/(?<=[\s-])/)) {
    const ink = at + word.trimEnd().length
    if (at > start && ink > at && across(start, ink) > width) {
      lines += 1
      start = at
    }
    // A word longer than the line is broken wherever it runs out.
    if (across(at, ink) > width) lines += Math.floor(across(at, ink) / width)
    at += word.length
  }
  return lines
}

/* ------------------------------------------------------------ text */

/**
 * The look most of some words have.
 *
 * A text layer has one style, and a PowerPoint box can have many: a verse in
 * red italics above three plain grey points. Taking the first run's look put
 * the whole box in red italics; the look that covers the most text is the one
 * the box reads as.
 */
const dominantRun = (runs: PptxRun[]): PptxRun | undefined => {
  const tally = new Map<string, { run: PptxRun; chars: number }>()
  for (const run of runs) {
    if (!run.text.trim()) continue
    const key = [run.size, run.bold, run.italic, run.underline, run.color, run.font].join('|')
    const seen = tally.get(key)
    if (seen) seen.chars += run.text.length
    else tally.set(key, { run, chars: run.text.length })
  }
  return [...tally.values()].sort((a, b) => b.chars - a.chars)[0]?.run
}

/** PowerPoint's single spacing, in ems: the same in every face. */
const SINGLE = 1.2

/**
 * A paragraph, or the part of one between two line breaks: what can have a
 * look of its own. Distances are canvas pixels, down from the top of the
 * words' box.
 */
interface Row {
  runs: PptxRun[]
  text: string
  /** The look most of it has. */
  look: PptxRun
  size: number
  align: TextAlign
  list: TextStyle['list']
  /** What the deck puts before it. */
  mark: string
  /** How far in its words start, and its mark. */
  start: number
  markAt: number
  /** What its first line of letters stands on, and its last. */
  first: number
  last: number
  lines: number
  /** From one of its lines to the next. */
  pitch: number
}

const isBlank = (row: Row): boolean => !row.text.trim()

/**
 * A box's lines as PowerPoint sets them, down a column `width` wide, and how
 * tall they are together.
 *
 * Measured from slides it drew: lines are 1.2 times their size apart in any
 * face, and less than that is taken from above the letters; a line further
 * apart stands three quarters of the way down its own height. The space over
 * a box's first paragraph and under its last is kept only in one that says so.
 */
const rowsOf = ({ paragraphs, outer }: Pick<PptxText, 'paragraphs' | 'outer'>, width: number, at: Placement): { rows: Row[]; height: number } => {
  const points = at.scale * EMU_PER_POINT
  const rows: Row[] = []
  let y = 0
  paragraphs.forEach((p, i) => {
    if (i > 0 || outer) y += ((p.before ?? 0) + (paragraphs[i - 1]?.after ?? 0)) * points
    const parts: PptxRun[][] = [[]]
    for (const run of p.runs) {
      run.text.split('\n').forEach((text, k) => {
        if (k) parts.push([])
        parts[parts.length - 1]?.push({ ...run, text })
      })
    }
    parts.forEach((runs, k) => {
      const text = runs.map((r) => r.text).join('').trimEnd()
      const look = dominantRun(runs) ?? runs[runs.length - 1] ?? { text: '' }
      const said = runs.filter((r) => r.text.trim())
      const tall = Math.max(...(said.length ? said : [look]).map((r) => r.size ?? 18)) * points
      const pitch = p.linePoints !== undefined ? p.linePoints * points : SINGLE * (p.lineSpacing ?? 1) * tall
      const { above, below } = faceOf(look)
      const single = (SINGLE * above) / (above + below)
      const apart = pitch / tall
      const stands = Math.max(0.75 * apart, single + Math.min(0, apart - SINGLE)) * tall
      const marked = k === 0 && p.bullet && text.trim() !== ''
      const margin = (p.margin ?? 0) * at.scale
      const markAt = Math.max(0, margin + (p.indent ?? 0) * at.scale)
      const start = marked || k > 0 ? margin : markAt
      const size = Math.max(6, (look.size ?? 18) * points)
      const lines = text.trim() ? linesOf(runs, (r) => (r.size ?? 18) * points, Math.max(size, width - start)) : 1
      rows.push({
        runs,
        text,
        look,
        size,
        align: p.align ?? 'left',
        list: marked ? (p.mark ? 'number' : 'bullet') : 'none',
        mark: marked ? (p.mark ?? '•') : '',
        start,
        markAt,
        first: y + stands,
        last: y + (lines - 1) * pitch + stands,
        lines,
        pitch
      })
      y += lines * pitch
    })
  })
  if (outer) y += (paragraphs[paragraphs.length - 1]?.after ?? 0) * points
  return { rows, height: y }
}

/** Lines in one look, which is what a text layer can have. */
interface Block {
  text: string
  look: PptxRun
  align: TextAlign
  list: TextStyle['list']
  size: number
  /** Times its size from one line to the next. */
  lineHeight: number
  /** How far in its words start. */
  start: number
  /** From the top of its first letters to the foot of its last, as the app measures them. */
  top: number
  foot: number
  /** The room the app keeps over the first line and under the last, for lines further apart than their letters need. */
  room: number
  /** The phrases in another colour, and that colour. */
  tint: { color: string; phrases: string[] } | null
}

/** More pieces than this and a box is easier to work with whole. */
const MOST_BLOCKS = 12

/**
 * The words of a box in a second colour, which a text layer can show: the
 * references in red in a black verse. Left out are phrases that are also in
 * the box in its own colour, which would turn too.
 */
const tintOf = (rows: Row[], main: PptxRun): Block['tint'] => {
  const phrases = new Map<string, string[]>()
  for (const row of rows) {
    let color = ''
    let said = ''
    const close = (): void => {
      if (color && said.trim()) phrases.set(color, [...(phrases.get(color) ?? []), said.trim()])
      color = ''
      said = ''
    }
    for (const run of row.runs) {
      // A space is in no colour: it belongs to the words round it.
      if (run.text.trim() && (run.color ?? '') !== color) {
        close()
        if (run.color !== main.color) color = run.color ?? ''
      }
      if (color) said += run.text
    }
    close()
  }
  const [color, said] = [...phrases.entries()].sort((a, b) => b[1].join('').length - a[1].join('').length)[0] ?? []
  if (!color || !said) return null
  const whole = rows.map((r) => r.text).join('\n').toLowerCase()
  const times = (text: string, phrase: string): number => text.split(phrase).length - 1
  const own = said.join('\n').toLowerCase()
  const kept = [...new Set(said)].filter((phrase) => phrase.length > 1 && times(whole, phrase.toLowerCase()) <= times(own, phrase.toLowerCase()))
  return kept.length ? { color, phrases: kept } : null
}

/** From each of a block's lines to the next: between its rows, and inside those of several lines. */
const stepsOf = (rows: Row[], between = (a: Row, b: Row): number => b.first - a.last): number[] => [
  ...rows.slice(1).map((row, i) => between(rows[i] as Row, row)),
  ...rows.filter((r) => r.lines > 1).map((r) => r.pitch)
]
const spread = (steps: number[]): number => Math.max(...steps) - Math.min(...steps)

/** How many empty lines the space between two paragraphs is nearest to. */
const emptyIn = (a: Row, b: Row): number => Math.min(2, Math.max(0, Math.round((b.first - a.last) / b.pitch) - 1))

/** Rows as one block. `mixed`: they differ, and each says its own mark. */
const blockOf = (rows: Row[], mixed: boolean): Block => {
  const said = rows.filter((r) => !isBlank(r))
  const [head] = said as [Row]
  const most = dominantRun(said.flatMap((r) => r.runs)) ?? head.look
  // A list's marks are in the colour its lines begin in, as PowerPoint's are; the rest is picked out in the other.
  const begins = head.list === 'none' ? undefined : head.runs.find((r) => r.text.trim())?.color
  const look = begins ? { ...most, color: begins } : most
  const size = said.find((r) => r.look.size === look.size)?.size ?? head.size
  // The app numbers a list from one, in figures: any other numbering is written out.
  const counted = head.list === 'number' && said.every((r, i) => /^\(?\d+[.)]?$/.test(r.mark) && Number(r.mark.replace(/\D/g, '')) === i + 1)
  const list = mixed || (head.list === 'number' && !counted) ? 'none' : head.list
  const starts = said.map((r) => (r.mark && list === 'none' ? r.markAt : r.start))
  const start = Math.min(...starts)
  const space = widthOf(' ', look, size)
  // The app keeps no space between paragraphs. Shared out over every line it is not seen, so where it is most of a line it is one.
  const uneven = list === 'none' && spread(stepsOf(rows)) > size * 0.3
  const empties = rows.map((row, i) => (uneven && i ? emptyIn(rows[i - 1] as Row, row) : 0))
  const text = (list === 'none' ? rows : said)
    .map((r, i) => {
      if (list !== 'none' || isBlank(r)) return r.text.trim()
      const deeper = mixed ? ' '.repeat(Math.round(((r.mark ? r.markAt : r.start) - start) / space)) : ''
      return `${'\n'.repeat(empties[i] ?? 0)}${deeper}${r.mark ? `${r.mark} ` : ''}${r.text.trimStart()}`
    })
    .join('\n')
  const lines = (list === 'none' ? rows : said).reduce((n, r) => n + r.lines, 0) + empties.reduce((a, b) => a + b, 0)
  const last = (said[said.length - 1] as Row).last
  const apart = lines > 1 ? (last - head.first) / (lines - 1) : head.pitch
  const lineHeight = Math.round(Math.min(3, Math.max(0.6, apart / size)) * 100) / 100
  const { above, below } = faceOf(look)
  return {
    text,
    look,
    align: head.align,
    list,
    size,
    lineHeight,
    start,
    top: head.first - above * size,
    foot: last + below * size,
    room: Math.max(0, ((lineHeight - above - below) / 2) * size),
    tint: tintOf(said, look)
  }
}

/** Whether a line can join a block: the block's lines are one distance apart, and in the deck these nearly are. */
const evenly = (group: Row[], waiting: Row[], row: Row): boolean => {
  // The app drops a list's empty lines, so there it is from point to point.
  if (row.list !== 'none') return spread(stepsOf([...group, row].filter((r) => !isBlank(r)))) < row.size * 0.6
  const all = [...group, ...waiting, row]
  return spread(stepsOf(all)) < row.size * 0.9 || spread(stepsOf(all, (a, b) => (b.first - a.last) / (emptyIn(a, b) + 1))) < row.size * 0.5
}

/**
 * A box's lines as blocks of one look each.
 *
 * A heading over its points, or a verse over its reference, is one box in
 * PowerPoint and two looks. Each becomes a text layer of its own, placed where
 * its lines are. Where that would make more than a handful, smaller
 * differences are let go first: weight and slant, then colour and indents.
 */
const blocksOf = (rows: Row[]): Block[] => {
  const first = rows.findIndex((r) => !isBlank(r))
  const last = rows.length - 1 - [...rows].reverse().findIndex((r) => !isBlank(r))
  const shown = rows.slice(first, last + 1)
  const keys: Array<(r: Row) => string> = [
    ({ look, align, list, start }) => [look.size, look.bold, look.italic, look.color, look.font, look.caps, align, list, Math.round(start)].join('|'),
    ({ look, align, list, start }) => [look.size, look.color, align, list, Math.round(start)].join('|'),
    ({ look, align, list }) => [look.size, align, list].join('|')
  ]
  for (const key of keys) {
    const groups: Row[][] = []
    let waiting: Row[] = []
    for (const row of shown) {
      if (isBlank(row)) {
        waiting.push(row)
        continue
      }
      const group = groups[groups.length - 1]
      if (group && key(group[group.length - 1] as Row) === key(row) && evenly(group, waiting, row)) group.push(...waiting, row)
      else groups.push([row])
      waiting = []
    }
    if (groups.length <= MOST_BLOCKS) return groups.map((group) => blockOf(group, false))
  }
  return [blockOf(shown, true)]
}

const styleOf = ({ look, size, align, list, lineHeight, tint }: Block, anchor: TextStyle['verticalAlign'], at: Placement): TextStyle => {
  const { family, weight, italic } = typeOf(look)
  return defaultTextStyle({
    fontFamily: family,
    fontSize: round1(size),
    fontWeight: weight,
    italic,
    underline: look.underline ?? false,
    strikethrough: look.strike ?? false,
    color: look.color ?? '#000000',
    align,
    verticalAlign: anchor,
    lineHeight,
    letterSpacing: look.spacing && look.size ? round3(look.spacing / look.size) : 0,
    textTransform: look.caps ? 'uppercase' : 'none',
    list,
    autofit: 'shrink',
    padding: 0,
    boxBackground: null,
    stroke: look.outline ? { width: round1(look.outline.width * at.scale), color: look.outline.color } : null,
    shadow: shadowOf(look.shadow, at),
    ...(tint ? { highlightColor: tint.color } : {})
  })
}

/** How tall a block is with its letters, in Geist when the deck's face is not on this computer. */
const tallOf = ({ look, size, top, foot }: Block): number => {
  const { above, below } = faceOf(look)
  return foot - top + Math.max(0, GEIST.above + GEIST.below - above - below) * size + 2
}

/** How far in a list's words start in the app, in ems of their size (SlideView). */
const LIST_INDENT = 1.4

const insetOf = (text: PptxText, at: Placement): { l: number; t: number; r: number; b: number } => ({
  l: text.insets.l * at.scale,
  t: text.insets.t * at.scale,
  r: text.insets.r * at.scale,
  b: text.insets.b * at.scale
})

/** Where the words of a box `h` tall start, by the side of it they keep to. */
const startOf = (anchor: PptxText['anchor'], h: number, words: number): number =>
  anchor === 'top' ? 0 : anchor === 'middle' ? (h - words) / 2 : h - words

/**
 * A box's words as text layers, `rect` being the shape they are in.
 *
 * Words that need more room than their box are given it, on the side
 * PowerPoint lets them run over: a text layer shrinks its words to fit, so one
 * kept to the box came out smaller than the deck shows it.
 */
const textLayers = (name: string, text: PptxText, rect: Rect, rotation: number, { at, page, reach }: Builder): Layer[] => {
  const inset = insetOf(text, at)
  // Words set sideways are laid out in the box turned on its side, and turned with it.
  const lying: Rect = text.turn ? { x: rect.x + (rect.w - rect.h) / 2, y: rect.y + (rect.h - rect.w) / 2, w: rect.h, h: rect.w } : rect
  const area: Rect = {
    x: lying.x + inset.l,
    y: lying.y + inset.t,
    w: Math.max(20, lying.w - inset.l - inset.r),
    h: Math.max(8, lying.h - inset.t - inset.b)
  }
  const { rows, height } = rowsOf(text, text.wrap ? area.w : Infinity, at)
  if (rows.every(isBlank)) return []
  const blocks = blocksOf(rows)
  const from = area.y + startOf(text.anchor, area.h, height)
  const turn = rotation + text.turn
  return blocks.map((block, i): Layer => {
    const { size, align, room, start } = block
    const [top, foot] = [from + block.top, from + block.foot]
    // In pieces each is placed by its first line; whole, the box keeps to the side it kept to in the deck.
    const anchor = blocks.length > 1 ? 'top' : text.anchor
    const need = tallOf(block)
    const h =
      blocks.length > 1 ? need + room : anchor === 'top' ? Math.max(need + room, area.y + area.h - top + room) : Math.max(need + room * 2, area.h)
    const y = anchor === 'top' ? top - room : anchor === 'middle' ? (top + foot - h) / 2 : foot + room - h
    const indent = start - (block.list === 'none' ? 0 : LIST_INDENT * size)
    // A box whose lines do not wrap is as wide as they are; one whose words only just fit its lines is given a hair more.
    const longest = Math.max(...block.text.split('\n').map((line) => widthOf(line, block.look, size)))
    const spare = Math.max(area.w * 0.01 + 4, text.wrap ? 0 : longest * 1.05 + 8 + start - area.w)
    const own: Rect = {
      x: area.x + indent - (align === 'center' ? spare / 2 : align === 'right' ? spare : 0),
      y,
      w: area.w - indent + spare,
      // Off the foot of the page nobody reads it: it is made to fit what is left.
      h: !turn && y + h > page.height && y < page.height && area.y + area.h <= page.height + 1 ? Math.max(size, page.height - y) : h
    }
    const layer = baseLayer(i ? `${name} ${i + 1}` : name, turnedWith(own, lying, turn), turn)
    if (anchor === 'top' && !turn) reach.set(layer.id, y + need + room)
    return {
      ...layer,
      kind: 'text',
      text: block.text,
      style: styleOf(block, anchor, at),
      highlights: block.tint?.phrases ?? [],
      linkedKey: null
    }
  })
}

/**
 * A filled box and its words as the one text layer they can be: a plain or
 * rounded box in one fill, with words in one look that fit inside it. Null
 * when they have to be a shape and text over it.
 */
const filledText = (
  name: string,
  text: PptxText,
  rect: Rect,
  rotation: number,
  fill: PptxFill | null,
  outline: PptxOutline | null,
  at: Placement
): Layer | null => {
  const css = fillCss(fill)
  const radius = outline?.kind === 'rounded' ? outline.radius * at.scale : outline?.kind === 'rectangle' ? 0 : null
  if (!css || radius === null || text.turn || !text.wrap) return null
  const inset = insetOf(text, at)
  if (Math.abs(inset.l - inset.r) > 10) return null
  const { rows, height } = rowsOf(text, rect.w - inset.l - inset.r, at)
  const blocks = rows.every(isBlank) ? [] : blocksOf(rows)
  const [block] = blocks
  if (!block || blocks.length > 1 || block.list !== 'none' || block.start > 2) return null
  const top = inset.t + startOf(text.anchor, rect.h - inset.t - inset.b, height) + block.top
  const words = block.foot - block.top
  // One margin all round: the sides' own, unless the words need more height than that leaves.
  const padding = Math.floor(Math.min((inset.l + inset.r) / 2, (rect.h - tallOf(block)) / 2))
  if (padding < 0) return null
  const put = startOf(text.anchor, rect.h - padding * 2, words + block.room * 2) + padding + block.room
  if (Math.abs(put - top) > Math.max(6, block.size * 0.15)) return null
  return {
    ...baseLayer(name, rect, rotation),
    kind: 'text',
    text: block.text,
    style: { ...styleOf(block, text.anchor, at), padding, boxBackground: css, boxOpacity: 100, ...(radius ? { boxRadius: Math.round(radius) } : {}) },
    highlights: block.tint?.phrases ?? [],
    linkedKey: null
  }
}

/* ------------------------------------------------------------ slides */

/** More cells than this and a table is one box of its words: hundreds of layers are not something to edit. */
const MOST_CELLS = 80

const wordsLayer = (name: string, text: string, rect: Rect): Layer => ({
  ...baseLayer(name, rect),
  kind: 'text',
  text,
  style: defaultTextStyle({ color: '#000000', align: 'left', verticalAlign: 'top', fontWeight: 400 }),
  highlights: [],
  linkedKey: null
})

/** A table's lines, each run of one colour along a row or column as one. */
const joined = (lines: Array<{ box: PptxBox; color: string }>): Array<{ box: PptxBox; color: string }> => {
  const out: Array<{ box: PptxBox; color: string }> = []
  for (const line of lines) {
    const flat = line.box.w > line.box.h
    const before = out.find(
      (o) =>
        o.color === line.color &&
        o.box.w > o.box.h === flat &&
        (flat
          ? Math.abs(o.box.y - line.box.y) < 2000 && Math.abs(o.box.x + o.box.w - line.box.x) < 2000
          : Math.abs(o.box.x - line.box.x) < 2000 && Math.abs(o.box.y + o.box.h - line.box.y) < 2000)
    )
    if (!before) out.push({ box: { ...line.box }, color: line.color })
    else if (flat) before.box.w += line.box.w
    else before.box.h += line.box.h
  }
  return out
}

const layersOf = async (shape: PptxShape, to: Builder): Promise<Layer[]> => {
  if (shape.hidden) return []
  const { at } = to
  const rotation = shape.rotation ?? 0
  const rect = rectOf(shape.box ?? BODY_BOX(to.deck), at)
  switch (shape.kind) {
    case 'text': {
      const { figure } = shape
      const one = !figure.line && !figure.shadow ? filledText(shape.name, shape, rect, rotation, figure.fill, figure.outline, at) : null
      if (one) return [one]
      // With no fill of its own, a shape's shadow is its words'.
      const behind = await figureLayers(`${shape.name} shape`, rect, shape, figure, to)
      return [...behind, ...textLayers(shape.name, shape, rect, rotation, to)]
    }
    case 'figure':
      return figureLayers(shape.name, rect, shape, shape.figure, to)
    case 'picture': {
      if (!shape.box) return []
      const film = shape.video && PLAYABLE.test(shape.video.media) ? await to.part(shape.video.media) : null
      if (film && shape.video) {
        const cut = [shape.crop.l, shape.crop.t, shape.crop.r, shape.crop.b].some((v) => Math.abs(v) >= 0.002)
        return [
          {
            ...baseLayer(shape.name, rect, rotation),
            kind: 'video',
            assetId: film.id,
            url: null,
            fit: cut ? 'cover' : 'fill',
            loop: shape.video.loop,
            autoplay: true,
            muted: shape.video.muted,
            radius: shape.figure.outline?.kind === 'rounded' ? Math.round(shape.figure.outline.radius * at.scale) : 0
          }
        ]
      }
      if (!shape.media) return []
      const picture = await pictureLayer(shape.name, rect, shape, { ...shape, kind: 'picture' }, shape.figure, to)
      if (!picture) return []
      // A photo hides what is behind it.
      const behind = /\.(png|gif|webp|svg)$/i.test(shape.media)
        ? await figureLayers(`${shape.name} fill`, rect, shape, { ...shape.figure, line: null, shadow: null }, to)
        : []
      return [...behind, picture]
    }
    case 'diagram': {
      // SmartArt is PowerPoint's own to lay out; its words in its place are closer than leaving it out.
      if (!shape.shapes) return [wordsLayer(shape.name, shape.lines.join('\n'), rect)]
      const layers: Layer[] = []
      for (const part of shape.shapes) layers.push(...(await layersOf(part, to)))
      return layers
    }
    case 'table': {
      if (shape.cells.length === 0 || shape.cells.length > MOST_CELLS) {
        return [wordsLayer(shape.name, shape.rows.map((r) => r.filter(Boolean).join('   ')).join('\n'), rect)]
      }
      const layers: Layer[] = []
      for (const [i, cell] of shape.cells.entries()) {
        const own = rectOf(cell.box, at)
        const name = `${shape.name} cell ${i + 1}`
        const one = filledText(name, cell, own, 0, cell.fill, { kind: 'rectangle' }, at)
        if (one) {
          layers.push(one)
          continue
        }
        const figure: PptxFigure = { outline: { kind: 'rectangle' }, fill: cell.fill, line: null, shadow: null }
        layers.push(...(await figureLayers(`${name} fill`, own, {}, figure, to)), ...textLayers(name, cell, own, 0, to))
      }
      for (const line of joined(shape.lines)) {
        layers.push({ ...baseLayer(`${shape.name} line`, rectOf(line.box, at)), kind: 'shape', shape: 'rectangle', fill: line.color, stroke: null, radius: 0 })
      }
      return layers
    }
  }
}

/** The slide's own background, or its layout's, or its master's. */
const backgroundOf = async (source: PptxSlide, to: Builder): Promise<{ background: Background; under: Layer[] }> => {
  const bg = source.background
  if (bg?.gradient) return { background: { type: 'gradient', value: gradientCss(bg.gradient) }, under: [] }
  const asset = bg?.media ? await to.part(bg.media) : null
  if (bg?.media && asset) {
    const page: Rect = { x: 0, y: 0, w: to.page.width, h: to.page.height }
    // A deck of another shape than its slides here has its picture fill them, as its colour does.
    const fills = Math.abs(to.deck.width / to.deck.height - to.page.width / to.page.height) < 0.02
    const fit: Fitted = bg.picture && fills ? fitOf(bg.picture, page, asset).fitted : { fit: 'cover' }
    if (bg.picture && bg.picture.opacity < 0.995) {
      // Seen through to the page, which is white.
      const none: PptxFigure = { outline: { kind: 'rectangle' }, fill: null, line: null, shadow: null }
      const picture = await pictureLayer('Background', page, {}, bg.picture, none, to)
      return { background: { type: 'solid', value: '#ffffff' }, under: picture ? [{ ...picture, ...fit } as Layer] : [] }
    }
    return { background: { type: 'image', value: '', assetId: asset.id, ...fit }, under: [] }
  }
  return { background: { type: 'solid', value: bg?.color ?? '#ffffff' }, under: [] }
}

/**
 * Ends a box where the next one's words start.
 *
 * A heading's box often runs on down behind the points under it. In a face
 * the computer has not got its words can take another line, and with the room
 * for it they went over the points; kept to the room there is, they are made
 * to fit it.
 */
const keptApart = (layers: Layer[], reach: Map<string, number>): Layer[] =>
  layers.map((layer) => {
    const foot = reach.get(layer.id)
    if (foot === undefined) return layer
    const { x, y, w, h } = layer.rect
    const below = layers.filter((l) => l.kind === 'text' && !l.rotation && l.rect.x < x + w && l.rect.x + l.rect.w > x && l.rect.y >= foot - 4)
    const next = Math.min(y + h, ...below.map((l) => l.rect.y))
    return { ...layer, rect: { ...layer.rect, h: Math.round(Math.min(h, Math.max(foot, next) - y)) } }
  })

const buildSlide = async (source: PptxSlide, to: Builder, said: { title: string; notes: string }): Promise<Slide> => {
  const { background, under } = await backgroundOf(source, to)
  const layers: Layer[] = [...under]
  for (const shape of [...source.behind, ...source.shapes]) layers.push(...(await layersOf(shape, to)))
  const slide: Slide = {
    id: makeId(),
    kind: 'text',
    title: said.title || undefined,
    background,
    layers: keptApart(layers, to.reach),
    transition: FADE,
    notes: said.notes || undefined,
    // The deck's own design, on a screen with a theme too, as the pictures of it have.
    ownLook: true
  }
  return withSize(slide, to.page)
}

/** The deck's parts as the slides use them, each kept once. */
const builderFor = (deck: PptxDeck, page: SlideCanvas, store: MediaStore, deckName: string): Builder => {
  const parts = new Map<string, Promise<MediaAsset | null>>()
  const unseen = new Set<string>()
  let drawings = 0
  return {
    deck,
    page,
    at: placementFor(deck, page),
    unseen,
    reach: new Map(),
    part: (path) => {
      const hit = parts.get(path)
      if (hit) return hit
      const bytes = deck.part(path)
      const known = SHOWABLE.test(path) || PLAYABLE.test(path)
      if (bytes && !known) unseen.add(path)
      const asset = bytes && known ? file(store, `${deckName} ${basename(path)}`, bytes) : Promise.resolve(null)
      parts.set(path, asset)
      return asset
    },
    drawing: (svg) => file(store, `${deckName} shape ${(drawings += 1)}.svg`, Buffer.from(svg, 'utf8'))
  }
}

/* ------------------------------------------------------------ what each slide says */

/** Fewer words than this and a slide is taken to be a picture of its words. */
const THIN_WORDS = 8

const wordsIn = (text: string): number => text.split(/\s+/).filter(Boolean).length

interface Said {
  title: string
  /** What is on the slide. */
  words: string
  /** Its words, then the speaker's notes. */
  notes: string
}

/**
 * The title and notes each slide gets: its words, then the speaker's notes.
 *
 * Its words are the text in the file, unless there is next to none — a deck
 * made of pictures — in which case they are read off the slide itself: the
 * picture PowerPoint drew of it, or without PowerPoint the large pictures on
 * it. Whichever has more to say is used; a slide PowerPoint drew is read
 * whole, its own text boxes included.
 */
const readSlides = async (deck: PptxDeck, drawn: string[] | null, work: string): Promise<(index: number, slide: PptxSlide) => Said> => {
  const toRead = new Map<number, string[]>()
  for (const [i, source] of deck.slides.entries()) {
    if (source.hidden || wordsIn(source.text) >= THIN_WORDS) continue
    const image = drawn?.[i]
    if (image) {
      toRead.set(i, [image])
      continue
    }
    const area = deck.width * deck.height
    const big = source.shapes.filter(
      (s): s is Extract<PptxShape, { kind: 'picture' }> =>
        s.kind === 'picture' && !s.video && !!s.box && SHOWABLE.test(s.media) && s.box.w * s.box.h >= area * 0.15
    )
    const media = [...big.map((s) => s.media), ...(source.background?.media ? [source.background.media] : [])]
    const paths: string[] = []
    for (const [k, part] of media.entries()) {
      const bytes = deck.part(part)
      if (!bytes || !SHOWABLE.test(part)) continue
      const path = join(work, `picture-${i}-${k}${extname(part)}`)
      await writeFile(path, bytes)
      paths.push(path)
    }
    if (paths.length) toRead.set(i, paths)
  }
  const read = toRead.size ? await readPictures([...toRead.values()].flat(), work) : null

  return (index, slide) => {
    const pictures = (toRead.get(index) ?? []).map((p) => read?.get(p)).filter((w) => w !== undefined)
    const seen = pictures.map((w) => w.text).join('\n')
    const flat = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    let words = seen && wordsIn(seen) > wordsIn(slide.text) ? seen : slide.text
    // Small print the reader missed — a speaker's name under the title — is still the slide's.
    if (words === seen && slide.text && !flat(seen).includes(flat(slide.text))) words = `${slide.text}\n${seen}`
    // A picture has no title placeholder: its largest line is what it is headed.
    let title = labelFor(slide)
    if (!title && pictures[0]) {
      title = pictures[0].headline
      if (title.length > 60) title = `${title.slice(0, 59)}…`
    }
    return { title, words, notes: [words, slide.notes].filter(Boolean).join('\n\n') }
  }
}

/* ------------------------------------------------------------ the import */

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** The deck in a .pptx file, or why it cannot be read. */
const readDeck = async (path: string): Promise<PptxDeck | { problem: string }> => {
  try {
    return readPptx(new Uint8Array(await readFile(path)))
  } catch (err) {
    return { problem: (err as Error).message }
  }
}

/**
 * Reads `path` into a presentation item, its slides as pictures PowerPoint
 * draws, as slides to edit, or as their words. The item is returned, not
 * saved: the caller files it.
 */
export const importPresentation = async (
  path: string,
  as: PowerPointImport = 'images',
  onSlide?: (done: number, total: number) => void
): Promise<PresentationImport> => {
  const name = basename(path)
  const deckName = basename(path, extname(path)).trim() || tr('Presentation')
  const store = mediaStore()
  if (!store) return { item: null, warnings: [`${name}: ${tr('the media library is not ready yet.')}`], drawnBy: null }

  /*
   * An old .ppt is not XML at all. PowerPoint can read it, and saves a .pptx
   * copy of it while it draws the slides; without PowerPoint there is nothing
   * to read it with.
   */
  const legacy = /\.(ppt|pps)$/i.test(path)
  const work = await mkdtemp(join(tmpdir(), 'autosermon-pptx-'))
  try {
    const copy = legacy ? join(work, 'deck.pptx') : undefined
    let read = legacy ? null : await readDeck(path)
    if (read && 'problem' in read) return { item: null, warnings: [`${name}: ${read.problem}`], drawnBy: null }
    // As wide as its slides here will be; an old .ppt's shape is not known until PowerPoint has made its copy.
    const width = read ? pageFor(read).width : CANVAS.width
    const rendered = as === 'images' ? await renderWithPowerPoint(path, work, width, onSlide, copy) : null
    // PowerPoint is installed but could not draw them: the slides are built from the file, and the operator told what to allow.
    const problem = rendered && 'fix' in rendered ? rendered : null
    const drawn = rendered && 'images' in rendered ? rendered : null
    if (copy && !drawn && !(as !== 'images' && (await saveAsPptx(path, copy)))) {
      return {
        item: null,
        warnings: [`${name}: ${tr('this PowerPoint format cannot be opened. Save it as .pptx and import it again.')}`],
        drawnBy: null
      }
    }

    read ??= await readDeck(copy ?? path)
    if ('problem' in read) return { item: null, warnings: [`${name}: ${read.problem}`], drawnBy: null }
    const deck = read
    if (deck.slides.length === 0) {
      return { item: null, warnings: [`${name}: ${tr('the presentation has no slides.')}`], drawnBy: null }
    }
    // PowerPoint and the file must agree on the slides, or the pictures cannot be trusted to line up.
    const pictures = drawn && drawn.images.length === deck.slides.length ? drawn : null

    const warnings: string[] = []
    const saidOn = await readSlides(deck, pictures?.images ?? null, work)
    const isHidden = (i: number): boolean => Boolean(deck.slides[i]?.hidden || pictures?.hidden[i])
    const wordless = deck.slides.filter((s, i) => !isHidden(i) && !(as === 'text' ? saidOn(i, s).words : saidOn(i, s).notes)).length
    if (wordless && as === 'text') {
      warnings.push(`${name}: ${trn(wordless, '{n} slide with no text was left out.', '{n} slides with no text were left out.')}`)
    } else if (wordless) {
      warnings.push(
        `${name}: ${trn(wordless, '{n} slide has no text to follow. Add notes in the slide editor.', '{n} slides have no text to follow. Add notes in the slide editor.')}`
      )
    }
    const page = pageFor(deck)
    const builder = builderFor(deck, page, store, deckName)
    const kept = keptSize(page)
    const sized = kept ? { size: kept } : {}
    const slides: Slide[] = []
    let hidden = 0
    let charts = 0
    for (const [i, source] of deck.slides.entries()) {
      if (isHidden(i)) {
        hidden += 1
        continue
      }
      const said = saidOn(i, source)
      const image = pictures?.images[i]
      if (as === 'text') {
        if (said.words) slides.push(textSlide(said.words, { title: said.title || undefined, transition: FADE, notes: said.notes }))
      } else if (image) {
        const asset = await file(store, `${deckName} — slide ${source.number}.png`, new Uint8Array(await readFile(image)))
        /*
         * The slide as PowerPoint drew it, as a picture layer filling the
         * slide: something the operator can size, crop and put words over,
         * which a theme's background does not replace. Black shows beside a
         * deck of another shape, as it did around the old background.
         */
        slides.push({
          id: makeId(),
          kind: 'image',
          title: said.title || undefined,
          background: { type: 'solid', value: '#000000' },
          layers: [
            {
              ...baseLayer(`Slide ${source.number}`, { x: 0, y: 0, w: page.width, h: page.height }),
              kind: 'image',
              assetId: asset.id,
              url: null,
              fit: 'contain',
              loop: false,
              autoplay: false,
              muted: true,
              radius: 0
            }
          ],
          transition: FADE,
          notes: said.notes || undefined,
          ...sized
        })
      } else {
        charts += source.charts
        slides.push(await buildSlide(source, builder, said))
      }
    }

    if (hidden) warnings.push(`${name}: ${trn(hidden, '{n} hidden slide was left out.', '{n} hidden slides were left out.')}`)
    const unseen = builder.unseen.size
    if (charts || unseen) {
      const lost =
        charts && unseen
          ? tr('{charts} and {pictures} were left out.', {
              charts: trn(charts, '{n} chart', '{n} charts'),
              pictures: trn(unseen, '{n} picture', '{n} pictures')
            })
          : charts
            ? trn(charts, '{n} chart was left out.', '{n} charts were left out.')
            : trn(unseen, '{n} picture was left out.', '{n} pictures were left out.')
      const how = as === 'images' ? '' : ` ${trn(charts + unseen, 'Import as images to include it.', 'Import as images to include them.')}`
      warnings.push(`${name}: ${lost}${how}`)
    }
    if (as === 'images' && !pictures) {
      warnings.push(
        problem?.fix
          ? `${name}: ${problem.fix}`
          : problem
            ? `${name}: ${tr('PowerPoint could not draw the slides. Check fonts and pictures before the service.')}`
            : `${name}: ${tr('imported without PowerPoint. Check fonts and pictures before the service.')}`
      )
    }
    if (slides.length === 0) return { item: null, warnings, drawnBy: null }
    const now = Date.now()
    const item: ServiceItem = {
      id: makeId(),
      kind: 'presentation',
      name: deckName,
      color: '#d97706',
      slides,
      tags: ['powerpoint'],
      createdAt: now,
      updatedAt: now
    }
    return { item, warnings, drawnBy: pictures ? 'powerpoint' : 'file' }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}
