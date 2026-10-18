/**
 * The small pictures a thumbnail is drawn from instead of the file: a video's
 * poster frame and a picture's thumbnail, the ones the media bin shows
 * (MediaAsset.thumb), by asset id.
 *
 * A song on a motion background drew a video player in every thumbnail of its
 * deck, each opening the file and decoding a frame, and the next song built as
 * many again; a deck of photos read every original, full size, into
 * thumbnails a few hundred pixels wide. The media service keeps a small JPEG
 * of each file, and makes one the first time it is asked for a file that has
 * none.
 *
 * Asked for a few files at a time with the media bin's own request
 * (media:previews), so it works in every window: a stage screen's next-slide
 * picture has no library to look in. An answer is kept for the session. A
 * file that had none (a PowerPoint deck's own pictures never do) is asked
 * again, the next time it is drawn, after the media changes: it may have been
 * imported since. Only what drew a changed id repaints.
 *
 * Making a poster waits behind every other file the media service is making
 * one for, which after a large import is minutes. A file whose answer is
 * slow is drawn itself meanwhile, as before posters, rather than left black.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MediaPreview } from '@shared/ipc'
import type { Background, MediaCrop, MediaFit } from '@shared/types'
import { cropOf } from '@shared/media-fit'

/** A poster's address; null when the file has none, or its answer is slow, and is drawn itself; undefined while the answer is on its way. */
export type Poster = string | null | undefined

/**
 * How a still surface draws its media (SlideView and ProgramView's `still`):
 * from `poster`, and only once `near` the visible part of the list it is in.
 * `dpr` is the screen's pixels to a CSS pixel.
 */
export interface Stills {
  poster: (id: string) => Poster
  near: boolean
  dpr: number
}

/** The widest, in screen pixels, a picture is drawn from its thumbnail (320 wide) before it looks soft. */
export const POSTER_MAX_PX = 480

/** How wide a file is drawn, in screen pixels, in a frame `width` CSS pixels wide: Custom Fit can enlarge it. */
export const drawnPx = (width: number, fit: MediaFit | undefined, crop: MediaCrop | undefined, dpr: number): number =>
  width * dpr * (fit === 'custom' ? cropOf(crop).scale : 1)

/**
 * A file that may be partly see-through: a logo, a lower third, an overlay.
 * Its thumbnail is a JPEG made on black, so it would show in a black box.
 * An asset's address ends in its file's name; a lighter copy of a picture
 * with transparency is a WebP.
 */
const SEE_THROUGH = /\.(png|apng|webp|gif|svg|avif)(?:$|[?#])|^data:image\/(png|apng|webp|gif|svg|avif)/i

/**
 * A still picture's address: its thumbnail when it is drawn `px` wide or
 * less, else the file; null while the thumbnail's answer is on its way. A
 * picture that may be see-through is always the file.
 */
export const stillPicture = (assetId: string | null | undefined, url: string, poster: (id: string) => Poster, px: number): string | null => {
  if (!assetId || px > POSTER_MAX_PX || SEE_THROUGH.test(url)) return url
  const found = poster(assetId)
  return found === undefined ? null : found || url
}

/**
 * What a still video is drawn as: its poster, false while that is on its
 * way, undefined when it has none and holds its own first frame.
 */
export const stillVideo = (assetId: string | null | undefined, poster: (id: string) => Poster): string | false | undefined => {
  if (!assetId) return undefined
  const found = poster(assetId)
  return found === undefined ? false : found ?? undefined
}

/**
 * A still's background: a picture drawn from its thumbnail when small enough
 * (stillPicture), and nothing yet while that is on its way or the still is
 * not near the view, which paints the black a file's background has before
 * it loads. A video's poster is MediaFrame's to draw (stillVideo).
 */
export const stillBackground = (
  bg: Background,
  resolveAsset: ((id: string) => string | undefined) | undefined,
  stills: Stills,
  width: number
): Background => {
  if ((bg.type !== 'image' && bg.type !== 'video') || bg.value === 'transparent') return bg
  const none: Background = { ...bg, assetId: undefined, value: '' }
  if (!stills.near) return none
  if (bg.type !== 'image' || !bg.assetId) return bg
  const url = resolveAsset?.(bg.assetId)
  if (!url) return bg
  const src = stillPicture(bg.assetId, url, stills.poster, drawnPx(width, bg.fit, bg.crop, stills.dpr))
  return src === url ? bg : src ? { ...bg, assetId: undefined, value: src } : none
}

/** Answered: the poster, or null for none. */
const known = new Map<string, string | null>()
/** Answered with none before the media last changed: asked again when next drawn. */
const stale = new Set<string>()
/** Waiting for the next request, and on their way. */
const queued = new Set<string>()
const sending = new Set<string>()
/** On their way for longer than SLOW_MS: drawn from the file until the answer comes. */
const slow = new Set<string>()
let scheduled = false

type Listener = (changed: ReadonlySet<string>) => void
const listeners = new Set<Listener>()

/** Files per request: one whose poster is still to be made holds up the others in its request. */
const BATCH = 4
/** How long a thumbnail stays empty waiting for its poster before the file is drawn instead. */
export const SLOW_MS = 1000

/** What posterOf gives for an id now, without asking. */
const current = (id: string): Poster => (known.has(id) ? known.get(id) : slow.has(id) ? null : undefined)

const announce = (changed: ReadonlySet<string>): void => {
  if (changed.size === 0) return
  for (const fn of listeners) fn(changed)
}

const settle = (ids: readonly string[], found: readonly MediaPreview[]): void => {
  const thumbs = new Map(found.map((p) => [p.id, p.thumb]))
  const changed = new Set<string>()
  for (const id of ids) {
    sending.delete(id)
    const poster = thumbs.get(id) || null
    if (current(id) !== poster) changed.add(id)
    slow.delete(id)
    known.set(id, poster)
  }
  announce(changed)
}

const send = (ids: string[]): void => {
  const ask = typeof window !== 'undefined' ? window.autosermon?.['media:previews'] : undefined
  if (!ask) {
    settle(ids, [])
    return
  }
  const late = setTimeout(() => {
    const changed = new Set<string>()
    for (const id of ids) {
      if (!sending.has(id) || known.has(id)) continue
      slow.add(id)
      changed.add(id)
    }
    announce(changed)
  }, SLOW_MS)
  const done = (found: readonly MediaPreview[]): void => {
    clearTimeout(late)
    settle(ids, found)
  }
  ask(ids).then(
    (found) => done(Array.isArray(found) ? found : []),
    // A window closing, or the media not loaded: the files are drawn themselves.
    () => done([])
  )
}

const flush = (): void => {
  scheduled = false
  const ids = [...queued]
  queued.clear()
  for (let i = 0; i < ids.length; i += BATCH) send(ids.slice(i, i + BATCH))
}

/** Every thumbnail drawn in one go is asked for together, once the drawing is done. */
const ask = (id: string): void => {
  if (queued.has(id) || sending.has(id)) return
  queued.add(id)
  sending.add(id)
  if (scheduled) return
  scheduled = true
  queueMicrotask(flush)
}

/** The poster for an asset id now, asking for it when it is not known yet. */
export const posterOf = (id: string): Poster => {
  bridgeLibraryEvents()
  if (stale.delete(id)) ask(id)
  if (!known.has(id) && !slow.has(id)) ask(id)
  return current(id)
}

/**
 * Posters already in hand, as the operator window's media list has them: they
 * are drawn at once rather than after a request. A file with no thumbnail
 * there may still get one, so it is left to be asked for.
 */
export const primePosters = (assets: readonly { id: string; thumb?: string }[]): void => {
  const changed = new Set<string>()
  for (const a of assets) {
    if (!a.thumb || known.get(a.id) === a.thumb) continue
    known.set(a.id, a.thumb)
    stale.delete(a.id)
    slow.delete(a.id)
    changed.add(a.id)
  }
  announce(changed)
}

/** For the unit test only: forget everything. */
export const resetPosters = (): void => {
  known.clear()
  stale.clear()
  queued.clear()
  sending.clear()
  slow.clear()
  scheduled = false
  listeners.clear()
  bridged = false
}

/** Subscribes `fn` to answers, with the ids whose poster changed; returns the unsubscribe. */
export const onPostersChanged = (fn: Listener): (() => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** The media changed: a file that had no poster may be one imported since. */
export const postersChanged = (): void => {
  for (const [id, poster] of known) if (poster === null) stale.add(id)
}

/*
 * One subscription to library changes for the whole window, however many
 * thumbnails ask: a deck has one per slide.
 */
let bridged = false
const bridgeLibraryEvents = (): void => {
  if (bridged || typeof window === 'undefined' || !window.autosermon?.on) return
  bridged = true
  window.autosermon.on((e) => {
    if (e.type === 'library:changed' && (!e.collections || e.collections.includes('media'))) postersChanged()
  })
}

/** The screen's pixels to a CSS pixel. */
const screenDpr = (): number => (typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1)

/** How a surface draws its media while it is `still`, `near` the view or not; undefined while it plays. */
export function useStills(still: boolean, near = true): Stills | undefined {
  const poster = usePosterResolver()
  return useMemo(() => (still ? { poster, near, dpr: screenDpr() } : undefined), [still, poster, near])
}

/**
 * Returns `poster(id)` for a component that draws thumbnails. Only an answer
 * for an id it asked about repaints it, and the function's identity changes
 * when one does, so a memoised child handed it repaints too.
 */
export function usePosterResolver(): (id: string) => Poster {
  const [version, bump] = useState(0)
  /** What each id it asked about gave it last. */
  const mine = useRef<Map<string, Poster>>(new Map())

  // Before anything else can run: an answer that came between the first drawing and this is not missed.
  useLayoutEffect(() => {
    const off = onPostersChanged((changed) => {
      for (const id of changed) {
        if (mine.current.has(id)) {
          bump((n) => n + 1)
          return
        }
      }
    })
    for (const [id, drawn] of mine.current) {
      if (current(id) !== drawn) {
        bump((n) => n + 1)
        break
      }
    }
    return off
  }, [])

  return useCallback(
    (id: string): Poster => {
      const poster = posterOf(id)
      mine.current.set(id, poster)
      return poster
    },
    // A new function when something this component drew changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version]
  )
}
