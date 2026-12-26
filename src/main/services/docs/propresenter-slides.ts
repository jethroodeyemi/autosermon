/**
 * A ProPresenter presentation's slides as ProPresenter draws them — for
 * everything that is not a song.
 *
 * A song is words, and it is imported as words: the theme draws it. An
 * announcement is not. Half the 27 Sep Announcements presentation was
 * flyers — the Legacy Building project, the house fellowship centres, "Connect
 * with us" — and the rest two lines of text over a purple gradient. 1.0.1 and
 * 1.0.2 kept the words and the pictures but not the slide: each picture became
 * the slide's background and each text box lost its place and its type, so
 * "FB Watchword", a photo and a text box, arrived as a background with no
 * layers at all.
 *
 * So each slide comes across as its objects, back to front: a picture or a
 * video is an image or video layer in its own box, a text box a text layer
 * with its words set as ProPresenter set them, a filled shape a shape layer.
 * What the cue's media actions play goes on the media layer when the slide
 * goes live, as ProPresenter puts it there, and the slide's background is its
 * own colour only when ProPresenter's switch for it is on. That is also what
 * keeps a slide's pictures on every screen: a screen's theme replaces a
 * slide's background and restyles its words, and leaves its other layers be.
 *
 * A slide that is only a picture gets the words on it, read off the picture,
 * as its notes: that is what the service follows an announcement by.
 */
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { CANVAS, defaultTextStyle, makeId, noFill, solidBg } from '@shared/defaults'
import { readSize, sameShape, sameSize, withSize } from '@shared/sizes'
import { wordCount } from '@shared/words'
import type { Layer, LayerBase, MediaAsset, Rect, Slide, SlideAction, SlideCanvas, SlideKind, TextStyle } from '@shared/types'
import { canonicalGroup } from '../importers'
import type { ParsedPresentation, ProDesign, ProMediaObject, ProObject, ProSlide, ProTextLook } from './propresenter-read'
import { readPictures, type PictureWords } from './ocr'

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic)$/i
const VIDEO = /\.(mp4|m4v|mov|webm)$/i

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Where a file a cue names is on this machine.
 *
 * The path is the one on the machine that saved the presentation — the
 * church's Mac, here — so it is found again by what follows "ProPresenter/"
 * in it, inside this workspace, and failing that by name in Media/Assets,
 * where ProPresenter copies what it is given. A Windows path is read with its
 * backslashes as separators on any machine ("/C:\Users\…\Media\Assets\6.jpg"
 * in Pastor Wumi), and a path with no root at all ("Media/Assets/6.jpg") is
 * the workspace's own.
 */
export const findMedia = async (ref: string, workspace: string | null): Promise<string | null> => {
  const path = ref.replace(/\\/g, '/')
  const candidates: string[] = []
  const marker = path.search(/\/ProPresenter\//i)
  if (workspace && marker >= 0) candidates.push(join(workspace, path.slice(marker + '/ProPresenter/'.length)))
  if (workspace && !path.startsWith('/') && !/^[a-z]:\//i.test(path)) candidates.push(join(workspace, path))
  if (workspace) candidates.push(join(workspace, 'Media', 'Assets', posix.basename(path)))
  // Saved on Windows: "/C:/Users/…".
  if (/^\/[a-z]:\//i.test(path)) candidates.push(path.slice(1))
  candidates.push(ref)
  for (const candidate of candidates) if (await isFile(candidate)) return candidate
  return null
}

export interface MediaSlides {
  slides: Slide[]
  /** Files the presentation names that are not on this machine. */
  missing: string[]
}

/* ------------------------------------------------------------ placement */

/** The slide's own units on its page: fitted whole, centred, never stretched. */
interface Placement {
  scale: number
  x: number
  y: number
}

const placementFor = (design: ProDesign, page: SlideCanvas): Placement => {
  const scale = Math.min(page.width / design.width, page.height / design.height)
  return { scale, x: (page.width - design.width * scale) / 2, y: (page.height - design.height * scale) / 2 }
}

/**
 * The size a presentation comes in at: ProPresenter's own for it when that is
 * another shape than the usual slide, so one made for an LED wall or an
 * upright screen fills it here too. One of the usual shape is the usual size,
 * and one whose slides differ is fitted to it.
 */
const pageOf = (designs: ProDesign[]): SlideCanvas => {
  // A cue with nothing on it says nothing of the size.
  const sizes = designs.filter((d) => d.objects.length > 0).map((d) => readSize(d))
  const first = sizes[0]
  return first && !sameShape(first, CANVAS) && sizes.every((s) => s !== null && sameSize(s, first)) ? first : CANVAS
}

const round1 = (n: number): number => Math.round(n * 10) / 10 || 0
const round3 = (n: number): number => Math.round(n * 1000) / 1000 || 0

const rectFor = (o: ProObject, at: Placement): Rect => ({
  x: Math.round(at.x + o.x * at.scale),
  y: Math.round(at.y + o.y * at.scale),
  w: Math.max(1, Math.round(o.w * at.scale)),
  h: Math.max(1, Math.round(o.h * at.scale))
})

const baseOf = (o: ProObject, at: Placement, otherwise: string): Omit<LayerBase, 'kind'> => ({
  id: makeId(),
  name: (o.name || otherwise).slice(0, 40),
  rect: rectFor(o, at),
  // A full turn is no turn: every rotated object in the workspace says 360.
  rotation: round1(((o.rotation % 360) + 360) % 360),
  opacity: o.opacity,
  visible: !o.hidden,
  locked: false
})

/* --------------------------------------------------------------- layers */

/**
 * A text box's look as this app's text style, in canvas units.
 *
 * Shrink to fit, with ProPresenter's size as the most it can be: a font this
 * machine stands another in for can run wider than the one the slide was set
 * in, and shrinking keeps every word on the screen. ProPresenter's single line
 * spacing is the font's own, which is what this app's 1.2 is for its fonts.
 */
const styleOf = (look: ProTextLook | null, fill: string | null, scale: number): TextStyle => {
  if (!look) return defaultTextStyle(fill ? { boxBackground: fill, boxOpacity: 100 } : {})
  return defaultTextStyle({
    ...(look.family ? { fontFamily: look.family } : {}),
    fontSize: look.size ? round1(look.size * scale) : null,
    fontWeight: look.weight,
    italic: look.italic,
    underline: look.underline,
    strikethrough: look.strikethrough,
    color: look.color ?? '#ffffff',
    align: look.align,
    verticalAlign: look.verticalAlign,
    lineHeight: Math.round(120 * look.lineSpacing) / 100,
    letterSpacing: look.size ? round3(look.letterSpacing / look.size) : 0,
    textTransform: look.transform,
    autofit: 'shrink',
    padding: Math.round(look.padding * scale),
    boxBackground: fill,
    boxOpacity: 100,
    stroke: look.stroke ? { width: round1(look.stroke.width * scale), color: look.stroke.color } : null,
    shadow: look.shadow
      ? { x: round1(look.shadow.x * scale), y: round1(look.shadow.y * scale), blur: round1(look.shadow.blur * scale), color: look.shadow.color }
      : null
  })
}

/** A file the slides name, found and imported. */
interface Found {
  ref: string
  path: string
  asset: MediaAsset
}

/**
 * The slides of `parsed`, with their pictures imported through `importMedia`
 * and a picture-only slide's words as its notes.
 */
export const slidesWithMedia = async (
  parsed: ParsedPresentation,
  workspace: string | null,
  importMedia: (paths: string[]) => Promise<MediaAsset[]>
): Promise<MediaSlides> => {
  const designs = parsed.slides.map((source) => ({ source, ...designOf(source) }))

  const found = new Map<string, string | null>()
  for (const { design, actions } of designs) {
    for (const ref of [...pictureRefs(design), ...actions]) if (!found.has(ref)) found.set(ref, await findMedia(ref, workspace))
  }
  const missing = [...found.entries()].filter(([, path]) => !path).map(([ref]) => posix.basename(ref.replace(/\\/g, '/')))

  // One at a time, so each asset is known to be the one its path made.
  const assets = new Map<string, MediaAsset>()
  for (const path of new Set([...found.values()].filter((p): p is string => Boolean(p)))) {
    const [asset] = await importMedia([path])
    if (asset) assets.set(path, asset)
  }
  const hit = (ref: string): Found | null => {
    const path = found.get(ref)
    const asset = path ? assets.get(path) : undefined
    return path && asset ? { ref, path, asset } : null
  }

  /*
   * The words on every slide's picture, read in one pass: a flyer's, and the
   * picture under a text slide's words too, which can carry more than the
   * words over it — the 27 Sep "donations@rccgsaskatoon.org" slide sat on a
   * picture listing Interac, text-to-give and the bank details.
   */
  const pictures = designs.map(({ design, actions }) => pictureOf(design, actions, hit))
  const flyers = pictures.map((p) => p?.path).filter((p): p is string => Boolean(p))
  let read: Map<string, PictureWords> | null = null
  if (flyers.length) {
    const work = await mkdtemp(join(tmpdir(), 'autosermon-pro-'))
    try {
      read = await readPictures([...new Set(flyers)], work)
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  const slides: Slide[] = []
  const page = pageOf(designs.map(({ design }) => design))
  designs.forEach(({ source, design, actions }, n) => {
    const slide = slideOf(source, design, actions, hit, pictures[n] ?? null, read, page)
    // A cue with nothing on it is a blank, and is left out as the words-only import leaves it.
    if (slide) slides.push(withSize(slide, page))
  })
  return { slides, missing }
}

/**
 * A slide read without its design: its words and the files its cue names,
 * and nothing about where they sit. The words go where a song's go, and each
 * file is the whole slide behind them, fitted when it is all the slide shows
 * and filling it when words sit over it, as these were imported before.
 */
const designOf = (source: ProSlide): { design: ProDesign; actions: string[] } => {
  if (source.design) return { design: source.design, actions: source.mediaActions ?? [] }
  const whole = { name: '', x: 0, y: 0, w: CANVAS.width, h: CANVAS.height, rotation: 0, opacity: 1, hidden: false }
  const words = source.lines.length > 0
  const objects: ProObject[] = source.media.map((path) => ({
    ...whole,
    kind: 'media',
    path,
    video: VIDEO.test(path),
    fit: source.fits?.[path] ?? { fit: words ? 'cover' : 'contain' },
    radius: 0
  }))
  if (words) {
    objects.push({ ...whole, x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216, kind: 'text', text: source.lines.join('\n'), look: null, fill: null })
  }
  return { design: { width: CANVAS.width, height: CANVAS.height, background: null, label: null, objects }, actions: [] }
}

const pictureRefs = (design: ProDesign): string[] =>
  design.objects.filter((o): o is ProMediaObject => o.kind === 'media').map((o) => o.path)

/**
 * The picture a slide's words would be read off: the biggest one it shows,
 * else the one its media action plays.
 */
const pictureOf = (design: ProDesign, actions: string[], hit: (ref: string) => Found | null): Found | null => {
  const shown = design.objects
    .filter((o): o is ProMediaObject => o.kind === 'media' && !o.video && !o.hidden && o.opacity > 0)
    .sort((a, b) => b.w * b.h - a.w * a.h)
  for (const ref of [...shown.map((o) => o.path), ...actions]) {
    const file = hit(ref)
    if (file && IMAGE.test(file.path)) return file
  }
  return null
}

const slideOf = (
  source: ProSlide,
  design: ProDesign,
  actions: string[],
  hit: (ref: string) => Found | null,
  picture: Found | null,
  read: Map<string, PictureWords> | null,
  page: SlideCanvas
): Slide | null => {
  const at = placementFor(design, page)
  const words = source.lines.length > 0
  const files = design.objects.filter((o) => o.kind === 'media').length

  const layers: Layer[] = []
  const shown: Found[] = []
  for (const object of design.objects) {
    if (object.kind === 'media') {
      // A file that is not on this machine is reported as missing, not drawn as an empty frame on the screens.
      const file = hit(object.path)
      if (!file) continue
      shown.push(file)
      const video = object.video || VIDEO.test(file.path)
      layers.push({
        ...baseOf(object, at, file.asset.name),
        kind: video ? 'video' : 'image',
        assetId: file.asset.id,
        url: null,
        fit: object.fit?.fit ?? 'contain',
        ...(object.fit?.crop ? { crop: object.fit.crop } : {}),
        loop: true,
        autoplay: true,
        /*
         * A video that is the whole slide is one to hear, as a minister's
         * video is. Under words or beside a picture it is a backdrop: the
         * strings loop in "Social presence" plays at half opacity behind the
         * "Connect with us" picture.
         */
        muted: words || files > 1,
        radius: Math.round(object.radius * at.scale)
      })
    } else if (object.kind === 'text') {
      layers.push({
        ...baseOf(object, at, object.text.split('\n')[0] || 'Text'),
        kind: 'text',
        text: object.text,
        style: styleOf(object.look, object.fill, at.scale),
        highlights: [],
        linkedKey: null
      })
    } else {
      layers.push({
        ...baseOf(object, at, 'Shape'),
        kind: 'shape',
        shape: object.shape,
        fill: object.fill ?? 'transparent',
        stroke: object.stroke ? { width: round1(object.stroke.width * at.scale), color: object.stroke.color } : null,
        radius: Math.round(object.radius * at.scale)
      })
    }
  }

  // The media layer, as ProPresenter's media actions set it: the last one played stays up.
  const played = actions.map(hit).filter((file): file is Found => Boolean(file))
  const slideActions: SlideAction[] = [...new Set(played.map((file) => file.asset.id))].map((assetId) => ({ id: makeId(), kind: 'media', assetId }))

  /*
   * A blank is a cue with nothing to show and no file it meant to show. One
   * whose picture is not on this machine is kept, its picture reported
   * missing, so the slides still count as ProPresenter counts them: Pastor
   * Wumi's fourth and sixth name pictures the workspace does not have.
   */
  const shows = layers.some(
    (layer) =>
      layer.visible &&
      (layer.kind === 'image' || layer.kind === 'video' || layer.kind === 'shape' || (layer.kind === 'text' && (layer.text.trim() !== '' || layer.style.boxBackground)))
  )
  if (!words && !shows && files === 0 && actions.length === 0) return null

  const media = [...layers.flatMap((l) => (l.kind === 'image' || l.kind === 'video' ? [l.kind] : [])), ...played.map((f) => (VIDEO.test(f.path) ? 'video' : 'image'))]
  const kind: SlideKind = words ? 'text' : media.includes('image') ? 'image' : media.includes('video') ? 'video' : 'text'
  const group = source.group ? canonicalGroup(source.group) : null

  /*
   * Its notes and its label. ProPresenter's own label for the slide is what
   * the operator called it; a slide with no words and no label is named by
   * the biggest words on its picture, or failing those by its file.
   */
  const seen = picture ? read?.get(picture.path) : undefined
  let notes: string | undefined
  if (!words && seen) notes = seen.text
  // A picture with words of its own under the slide's: those are the slide's too. A pattern reads as nothing.
  if (words && seen?.text && wordCount(seen.text) >= 3) notes = `${source.lines.join('\n')}\n${seen.text}`
  const file = picture ?? shown[0] ?? played[played.length - 1]
  const title = design.label ?? (words ? undefined : seen?.headline.slice(0, 60) || file?.asset.name)

  return {
    id: makeId(),
    kind,
    ...(title ? { title } : {}),
    ...(group ? { group } : {}),
    background: design.background ? solidBg(design.background) : noFill(),
    layers,
    transition: { kind: 'fade', duration: 220 },
    ...(notes ? { notes } : {}),
    ...(slideActions.length ? { actions: slideActions } : {})
  }
}
