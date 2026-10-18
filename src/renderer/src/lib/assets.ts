/**
 * Turning a media asset id into a URL the renderer can paint.
 *
 * Every surface that draws a slide needs this, including the audience window,
 * so it lives here rather than beside any one screen.
 *
 * The whole library is fetched up front and kept in a module-level cache. That
 * matters for the output: resolving lazily means the first paint of a slide
 * has no URL yet and the image pops in a frame or two later, in front of the
 * congregation. Holding the map means a slide going live paints complete.
 *
 * The cache must also heal. A church imported its whole ProPresenter library
 * with the app open — 3,260 items and 150 pictures over two minutes — and
 * afterwards the imported slides drew black and a background clicked in the
 * media dock never reached the program, until a reload. A refresh asked for
 * while one was already under way was dropped, and an id that missed once was
 * never asked for again; now the one runs again when it is done, and a miss is
 * asked again after a while.
 *
 * A change repaints only what drew the ids it touched. Each hook remembers the
 * ids its component asked for, and is told which ids changed: a picture still
 * being imported, asked for again every few seconds, used to repaint every
 * screen that resolves media — the whole Presentation screen included — each
 * time it was asked.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

/** id → asset:// URL, shared by every window in this renderer process. */
let cache: Record<string, string> = {}
let loaded = false
let inFlight: Promise<void> | null = null
/** A refresh was asked for while one was under way: run another when it is done. */
let again = false
/** Told which ids changed: every id whose URL is new, different or gone. */
type Listener = (changed: ReadonlySet<string>) => void
const listeners = new Set<Listener>()

/** Ids looked up on their own: when, how often, and a pending retry. */
const asked = new Map<string, { at: number; tries: number }>()
const retries = new Map<string, ReturnType<typeof setTimeout>>()
/** A miss is asked again after this, doubling each time, up to a minute. */
const RETRY_MS = 2000
const RETRY_MAX_MS = 60_000

const announce = (changed: ReadonlySet<string>): void => {
  if (changed.size === 0) return
  listeners.forEach((fn) => fn(changed))
}

const waitFor = (tries: number): number => Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** Math.max(0, tries - 1))

/** Fetches every asset's URL; a call made while one is under way runs once more after it. */
export const reloadAssets = async (): Promise<void> => {
  if (inFlight) {
    again = true
    return inFlight
  }
  inFlight = (async () => {
    try {
      /*
       * Every asset, internal ones included, in one call. media:list is only
       * what a person browses, and leaves out the pictures a PowerPoint deck's
       * slides are drawn from — the very ones a slide going live needs.
       */
      const urls = await window.autosermon['media:urls']()
      const next: Record<string, string> = {}
      for (const [id, url] of Object.entries(urls)) if (url) next[id] = url
      const changed = new Set<string>()
      for (const [id, url] of Object.entries(next)) if (cache[id] !== url) changed.add(id)
      for (const id of Object.keys(cache)) if (!(id in next)) changed.add(id)
      cache = next
      loaded = true
      announce(changed)
    } catch {
      // Leave the cache alone; individual lookups below still work.
    } finally {
      inFlight = null
      if (again) {
        again = false
        void reloadAssets()
      }
    }
  })()
  return inFlight
}

const lookupOne = (id: string): void => {
  const last = asked.get(id)
  if (last && Date.now() - last.at < waitFor(last.tries)) return
  const tries = (last?.tries ?? 0) + 1
  asked.set(id, { at: Date.now(), tries })
  void window.autosermon['media:url'](id)
    .then((url) => {
      if (!url) throw new Error('no url')
      asked.delete(id)
      if (cache[id] === url) return
      cache = { ...cache, [id]: url }
      announce(new Set([id]))
    })
    .catch(() => {
      /*
       * Not there yet — a file still being imported — or gone. Paint again
       * after a while, which asks again; a file really gone is asked less and
       * less often rather than every frame. Only what drew this id repaints.
       */
      if (retries.has(id)) return
      retries.set(
        id,
        setTimeout(() => {
          retries.delete(id)
          announce(new Set([id]))
        }, waitFor(tries))
      )
    })
}

/** The URL for an id now, asking for it if it is not known yet. */
export const resolveAsset = (id: string): string | undefined => {
  const known = cache[id]
  if (known) return known
  lookupOne(id)
  return undefined
}

/** The library changed: whatever missed may be there now. */
export const assetsChanged = (): void => {
  asked.clear()
  void reloadAssets()
}

/** For the unit test only: forget everything. */
export const resetAssetCache = (): void => {
  cache = {}
  loaded = false
  inFlight = null
  again = false
  asked.clear()
  for (const timer of retries.values()) clearTimeout(timer)
  retries.clear()
  listeners.clear()
}

/** Subscribes `fn` to cache changes, with the ids that changed; returns the unsubscribe. */
export const onAssetsChanged = (fn: Listener): (() => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Whether a library change can have changed the URL map: the media changed,
 * or the change does not say what changed, or items came in bulk without
 * their ids (an import, a restore), which can bring the pictures their slides
 * are drawn from. A song saved, a playlist edited or a schedule written
 * cannot; fetching the whole map again for each, in every window, made the
 * main process check every video's playback copy on disk every time.
 */
export const changeTouchesAssets = (collections?: readonly string[], itemIds?: readonly string[] | null): boolean =>
  !collections || collections.includes('media') || (collections.includes('items') && !itemIds)

/*
 * One subscription to library changes for the whole window, however many
 * components resolve media: a slide grid has one resolver per card.
 */
let bridged = false
const bridgeLibraryEvents = (): void => {
  if (bridged || typeof window === 'undefined' || !window.autosermon?.on) return
  bridged = true
  // Media import and delete both announce themselves as a library change.
  window.autosermon.on((e) => {
    if (e.type !== 'library:changed') return
    if (changeTouchesAssets(e.collections, e.itemIds)) assetsChanged()
    // A slide just saved may name a picture that missed before: it is asked for again when next drawn.
    else asked.clear()
  })
}

/**
 * Returns `resolve(id)`, which is synchronous once the library has loaded.
 *
 * An id that is not in the map is fetched on its own and the component
 * re-renders when it arrives, so media imported after this window opened
 * still resolves. Only a change to an id this component asked for re-renders
 * it, and the function's identity changes when it does, so a memoised child
 * that was handed it repaints too.
 */
export function useAssetResolver(): (id: string) => string | undefined {
  const [version, bump] = useState(0)
  const mine = useRef<Set<string>>(new Set())

  useEffect(() => {
    bridgeLibraryEvents()
    const off = onAssetsChanged((changed) => {
      for (const id of changed) {
        if (mine.current.has(id)) {
          bump((n) => n + 1)
          return
        }
      }
    })
    if (!loaded) void reloadAssets()
    return off
  }, [])

  return useCallback(
    (id: string): string | undefined => {
      mine.current.add(id)
      return resolveAsset(id)
    },
    // A new function when something this component drew changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version]
  )
}
