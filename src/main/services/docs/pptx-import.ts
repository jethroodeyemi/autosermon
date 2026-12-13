/**
 * A PowerPoint file, as a presentation in the library.
 *
 * Each slide the deck shows becomes a slide here, and its notes are its words
 * and its speaker notes — see `readSlides`. The notes are what matters most:
 * they are how the service follows the presentation as it is preached.
 *
 * How a slide looks comes from PowerPoint when it is installed: each slide is
 * drawn by it and the picture is the slide, which is the only way a deck looks
 * exactly as it did on the pastor's laptop. Without it the slides are built
 * from the file — the text boxes and pictures where the deck put them, and
 * editable here — which is close, not exact: fonts, effects and SmartArt are
 * PowerPoint's own.
 *
 * Hidden slides are left out, as PowerPoint leaves them out of a slide show.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { CANVAS, defaultTextStyle, makeId } from '@shared/defaults'
import type { Background, Layer, MediaAsset, ServiceItem, Slide, TextLayer } from '@shared/types'
import { mediaStore, type MediaStore } from '../media'
import { EMU_PER_POINT, readPptx, type PptxDeck, type PptxRun, type PptxShape, type PptxSlide } from './pptx'
import { readPictures } from './ocr'
import { renderWithPowerPoint } from './pptx-office'

export interface PresentationImport {
  item: ServiceItem | null
  warnings: string[]
  /** Whether PowerPoint drew the slides, or they were built from the file. */
  drawnBy: 'powerpoint' | 'file' | null
}

/** Pictures the app can show; a Windows metafile is PowerPoint's alone. */
const SHOWABLE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i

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

/* ------------------------------------------------------------ built from the file */

interface Placement {
  scale: number
  offX: number
  offY: number
}

/** The deck's page fitted to the canvas, centred, without stretching it. */
const placementFor = (deck: PptxDeck): Placement => {
  const scale = Math.min(CANVAS.width / deck.width, CANVAS.height / deck.height)
  return {
    scale,
    offX: (CANVAS.width - deck.width * scale) / 2,
    offY: (CANVAS.height - deck.height * scale) / 2
  }
}

const baseLayer = (name: string, box: { x: number; y: number; w: number; h: number }, at: Placement) => ({
  id: makeId(),
  name: name.slice(0, 40) || 'Layer',
  rect: {
    x: Math.round(at.offX + box.x * at.scale),
    y: Math.round(at.offY + box.y * at.scale),
    w: Math.max(8, Math.round(box.w * at.scale)),
    h: Math.max(8, Math.round(box.h * at.scale))
  },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false
})

/** Where a text box with no position of its own goes: the body of the page. */
const BODY_BOX = (deck: PptxDeck): { x: number; y: number; w: number; h: number } => ({
  x: deck.width * 0.08,
  y: deck.height * 0.2,
  w: deck.width * 0.84,
  h: deck.height * 0.7
})

/**
 * The look most of a box's words have.
 *
 * A text layer has one style, and a PowerPoint box can have many: a verse in
 * red italics above three plain grey points. Taking the first run's look put
 * the whole box in red italics; the look that covers the most text is the one
 * the box reads as.
 */
const dominantRun = (runs: PptxRun[]): PptxRun | undefined => {
  const tally = new Map<string, { run: PptxRun; chars: number }>()
  for (const run of runs) {
    const key = [run.size, run.bold, run.italic, run.underline, run.color, run.font].join('|')
    const seen = tally.get(key)
    if (seen) seen.chars += run.text.length
    else tally.set(key, { run, chars: run.text.length })
  }
  return [...tally.values()].sort((a, b) => b.chars - a.chars)[0]?.run
}

const textLayer = (shape: Extract<PptxShape, { kind: 'text' }>, deck: PptxDeck, at: Placement): TextLayer => {
  const runs = shape.paragraphs.flatMap((p) => p.runs).filter((r) => r.text.trim())
  const first = dominantRun(runs)
  const aligned = shape.paragraphs.find((p) => p.align)?.align
  const bullets = shape.paragraphs.filter((p) => p.text.trim()).every((p) => p.bullet)
  const text = shape.paragraphs
    .map((p) => p.text.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const points = first?.size ?? shape.defaultSize ?? 18
  const title = shape.placeholder === 'title' || shape.placeholder === 'ctrTitle'
  return {
    ...baseLayer(shape.name, shape.box ?? BODY_BOX(deck), at),
    kind: 'text',
    text,
    style: defaultTextStyle({
      fontFamily: first?.font ?? 'Geist',
      fontSize: Math.max(8, Math.round(points * EMU_PER_POINT * at.scale)),
      fontWeight: first?.bold || title ? 700 : 400,
      italic: first?.italic ?? false,
      underline: first?.underline ?? false,
      color: first?.color ?? '#000000',
      align: aligned ?? (shape.placeholder === 'ctrTitle' ? 'center' : 'left'),
      verticalAlign: shape.anchor,
      list: bullets ? 'bullet' : 'none',
      autofit: 'shrink',
      boxBackground: shape.fill,
      boxOpacity: shape.fill ? 100 : 72
    }),
    highlights: [],
    linkedKey: null
  }
}

const buildSlide = async (
  deck: PptxDeck,
  source: PptxSlide,
  store: MediaStore,
  deckName: string,
  said: { title: string; notes: string }
): Promise<Slide> => {
  const at = placementFor(deck)
  let background: Background = { type: 'solid', value: source.background?.color ?? '#ffffff' }
  const bgBytes = source.background?.media ? deck.part(source.background.media) : undefined
  if (bgBytes && SHOWABLE.test(source.background?.media ?? '')) {
    const asset = await file(store, `${deckName} background${extname(source.background?.media ?? '.png')}`, bgBytes)
    background = { type: 'image', value: '', assetId: asset.id, fit: 'cover' }
  }

  const layers: Layer[] = []
  for (const shape of source.shapes) {
    if (shape.kind === 'text') {
      layers.push(textLayer(shape, deck, at))
    } else if (shape.kind === 'table' || shape.kind === 'diagram') {
      // SmartArt is PowerPoint's own to draw; its words in its place are closer than leaving it out.
      const text = shape.kind === 'table' ? shape.rows.map((r) => r.filter(Boolean).join('   ')).join('\n') : shape.lines.join('\n')
      layers.push({
        ...baseLayer(shape.name, shape.box ?? BODY_BOX(deck), at),
        kind: 'text',
        text,
        style: defaultTextStyle({ color: '#000000', align: 'left', verticalAlign: 'top', fontWeight: 400 }),
        highlights: [],
        linkedKey: null
      })
    } else if (shape.box && SHOWABLE.test(shape.media)) {
      const bytes = deck.part(shape.media)
      if (!bytes) continue
      const asset = await file(store, `${deckName} ${basename(shape.media)}`, bytes)
      layers.push({
        ...baseLayer(shape.name, shape.box, at),
        kind: 'image',
        assetId: asset.id,
        url: null,
        fit: 'fill',
        loop: false,
        autoplay: false,
        muted: true,
        radius: 0
      })
    }
  }

  return {
    id: makeId(),
    kind: 'text',
    title: said.title || undefined,
    background,
    layers,
    transition: FADE,
    notes: said.notes || undefined
  }
}

/* ------------------------------------------------------------ what each slide says */

/** Fewer words than this and a slide is taken to be a picture of its words. */
const THIN_WORDS = 8

const wordsIn = (text: string): number => text.split(/\s+/).filter(Boolean).length

/**
 * The title and notes each slide gets: its words, then the speaker's notes.
 *
 * Its words are the text in the file, unless there is next to none — a deck
 * made of pictures — in which case they are read off the slide itself: the
 * picture PowerPoint drew of it, or without PowerPoint the large pictures on
 * it. Whichever has more to say is used; a slide PowerPoint drew is read
 * whole, its own text boxes included.
 */
const readSlides = async (
  deck: PptxDeck,
  drawn: string[] | null,
  work: string
): Promise<(index: number, slide: PptxSlide) => { title: string; notes: string }> => {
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
        s.kind === 'picture' && !!s.box && SHOWABLE.test(s.media) && s.box.w * s.box.h >= area * 0.15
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
    return { title, notes: [words, slide.notes].filter(Boolean).join('\n\n') }
  }
}

/* ------------------------------------------------------------ the import */

/**
 * Reads `path` into a presentation item, drawing its slides with PowerPoint
 * when it can. The item is returned, not saved: the caller files it.
 */
export const importPresentation = async (
  path: string,
  onSlide?: (done: number, total: number) => void
): Promise<PresentationImport> => {
  const name = basename(path)
  const deckName = basename(path, extname(path)).trim() || 'Presentation'
  const store = mediaStore()
  if (!store) return { item: null, warnings: [`${name}: the media library is not ready yet.`], drawnBy: null }

  /*
   * An old .ppt is not XML at all. PowerPoint can read it, and saves a .pptx
   * copy of it while it draws the slides; without PowerPoint there is nothing
   * to read it with.
   */
  const legacy = /\.(ppt|pps)$/i.test(path)
  const work = await mkdtemp(join(tmpdir(), 'autosermon-pptx-'))
  try {
    const copy = legacy ? join(work, 'deck.pptx') : undefined
    const rendered = await renderWithPowerPoint(path, work, CANVAS.width, onSlide, copy)
    // PowerPoint is installed but could not draw them: the slides are built from the file, and the operator told what to allow.
    const problem = rendered && 'fix' in rendered ? rendered : null
    const drawn = rendered && 'images' in rendered ? rendered : null
    if (legacy && !drawn) {
      return {
        item: null,
        warnings: [`${name}: this PowerPoint format cannot be opened. Save it as .pptx and import it again.`],
        drawnBy: null
      }
    }

    let deck: PptxDeck
    try {
      deck = readPptx(new Uint8Array(await readFile(copy ?? path)))
    } catch (err) {
      return { item: null, warnings: [`${name}: ${(err as Error).message}`], drawnBy: null }
    }
    if (deck.slides.length === 0) {
      return { item: null, warnings: [`${name}: the presentation has no slides.`], drawnBy: null }
    }
    // PowerPoint and the file must agree on the slides, or the pictures cannot be trusted to line up.
    const pictures = drawn && drawn.images.length === deck.slides.length ? drawn : null

    const warnings: string[] = []
    const saidOn = await readSlides(deck, pictures?.images ?? null, work)
    const wordless = deck.slides.filter((s, i) => !s.hidden && !pictures?.hidden[i] && !saidOn(i, s).notes).length
    if (wordless) {
      warnings.push(
        `${name}: ${wordless} slide${wordless === 1 ? ' has' : 's have'} no text to follow. Add notes in the slide editor.`
      )
    }
    const slides: Slide[] = []
    let hidden = 0
    for (const [i, source] of deck.slides.entries()) {
      if (source.hidden || pictures?.hidden[i]) {
        hidden += 1
        continue
      }
      const said = saidOn(i, source)
      const image = pictures?.images[i]
      if (image) {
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
              ...baseLayer(`Slide ${source.number}`, { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height }, { offX: 0, offY: 0, scale: 1 }),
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
          notes: said.notes || undefined
        })
      } else {
        slides.push(await buildSlide(deck, source, store, deckName, said))
      }
    }

    if (hidden) warnings.push(`${name}: ${hidden} hidden slide${hidden === 1 ? ' was' : 's were'} left out.`)
    if (!pictures) {
      warnings.push(
        problem?.fix
          ? `${name}: PowerPoint could not draw the slides. ${problem.fix}, then import it again.`
          : problem
            ? `${name}: PowerPoint could not draw the slides. Check fonts and pictures before the service.`
            : `${name}: imported without PowerPoint. Check fonts and pictures before the service.`
      )
    }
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
