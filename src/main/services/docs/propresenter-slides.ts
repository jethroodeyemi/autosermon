/**
 * A ProPresenter presentation's slides with their pictures — for everything
 * that is not a song.
 *
 * A song is words, and it is imported as words: the theme draws it. An
 * announcement is not. Half the 27 Sep Announcements presentation was
 * flyers — the Legacy Building project, the house fellowship centres, "Connect
 * with us" — whose cues hold a picture and no text at all, and the words-only
 * import dropped every one of them. The rest are two lines of text over a
 * background picture. So here each slide keeps the pictures its cue names,
 * found in the workspace's Media folder, and a slide that is only a picture
 * gets the words on it, read off the picture, as its notes: that is what the
 * service follows an announcement by.
 */
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { makeId, textSlide } from '@shared/defaults'
import type { MediaAsset, MediaCrop, MediaFit, Slide } from '@shared/types'
import { canonicalGroup } from '../importers'
import type { ParsedPresentation } from './propresenter-read'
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
 * where ProPresenter copies what it is given.
 */
export const findMedia = async (ref: string, workspace: string | null): Promise<string | null> => {
  const candidates: string[] = []
  const marker = ref.search(/\/ProPresenter\//i)
  if (workspace && marker >= 0) candidates.push(join(workspace, ref.slice(marker + '/ProPresenter/'.length)))
  if (workspace) candidates.push(join(workspace, 'Media', 'Assets', basename(ref)))
  // Saved on Windows: "/C:/Users/…".
  if (/^\/[a-z]:\//i.test(ref)) candidates.push(ref.slice(1))
  candidates.push(ref)
  for (const candidate of candidates) if (await isFile(candidate)) return candidate
  return null
}

export interface MediaSlides {
  slides: Slide[]
  /** Files the presentation names that are not on this machine. */
  missing: string[]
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
  const found = new Map<string, string | null>()
  for (const slide of parsed.slides) {
    for (const ref of slide.media) if (!found.has(ref)) found.set(ref, await findMedia(ref, workspace))
  }
  const missing = [...found.entries()].filter(([, path]) => !path).map(([ref]) => basename(ref))

  // One at a time, so each asset is known to be the one its path made.
  const assets = new Map<string, MediaAsset>()
  for (const path of new Set([...found.values()].filter((p): p is string => Boolean(p)))) {
    const [asset] = await importMedia([path])
    if (asset) assets.set(path, asset)
  }
  const first = (refs: string[], kind: RegExp): { ref: string; path: string; asset: MediaAsset } | null => {
    for (const ref of refs) {
      const path = found.get(ref)
      const asset = path ? assets.get(path) : undefined
      if (path && asset && kind.test(path)) return { ref, path, asset }
    }
    return null
  }

  /*
   * The words on every picture, read in one pass: a flyer's, and a text
   * slide's background too, which can carry more than the text over it — the
   * 27 Sep "donations@rccgsaskatoon.org" slide sat on a picture listing
   * Interac, text-to-give and the bank details.
   */
  const flyers = parsed.slides.map((s) => first(s.media, IMAGE)?.path).filter((p): p is string => Boolean(p))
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
  for (const source of parsed.slides) {
    const image = first(source.media, IMAGE)
    const video = first(source.media, VIDEO)
    /*
     * The scaling the cue gives a file in ProPresenter — Scale to Fill,
     * Stretch to Fill, Scale + Blur or Custom — and otherwise the fit chosen
     * here, which is what ProPresenter's default Scale to Fit has always
     * imported as.
     */
    const fitted = (ref: string, otherwise: MediaFit): { fit: MediaFit; crop?: MediaCrop } => {
      const set = source.fits?.[ref]
      if (!set) return { fit: otherwise }
      return set.crop ? { fit: set.fit, crop: set.crop } : { fit: set.fit }
    }
    if (source.lines.length) {
      const group = source.group ? canonicalGroup(source.group) : null
      const slide = textSlide(source.lines.join('\n'), group ? { group } : {})
      if (video) {
        slide.background = { type: 'video', value: '', assetId: video.asset.id, ...fitted(video.ref, 'cover'), loop: true, autoplay: true, muted: true }
      } else if (image) {
        slide.background = { type: 'image', value: '', assetId: image.asset.id, ...fitted(image.ref, 'cover') }
        // A background with words of its own: those are the slide's too. A pattern reads as nothing.
        const behind = read?.get(image.path)?.text
        if (behind && behind.split(/\s+/).length >= 3) slide.notes = `${source.lines.join('\n')}\n${behind}`
      }
      slides.push(slide)
    } else if (image) {
      const words = read?.get(image.path)
      slides.push({
        id: makeId(),
        kind: 'image',
        title: words?.headline.slice(0, 60) || image.asset.name,
        background: { type: 'image', value: '', assetId: image.asset.id, ...fitted(image.ref, 'contain') },
        layers: [],
        transition: { kind: 'fade', duration: 220 },
        ...(words ? { notes: words.text } : {})
      })
    } else if (video) {
      slides.push({
        id: makeId(),
        kind: 'video',
        title: video.asset.name,
        background: { type: 'video', value: '', assetId: video.asset.id, ...fitted(video.ref, 'contain'), loop: true, autoplay: true, muted: false },
        layers: [],
        transition: { kind: 'fade', duration: 220 }
      })
    }
    // A cue with neither words nor media is a blank, and is left out as the words-only import leaves it.
  }
  return { slides, missing }
}
