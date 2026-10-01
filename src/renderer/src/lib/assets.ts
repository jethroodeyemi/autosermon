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
 */
import { useCallback, useEffect, useState } from 'react'

/** id → asset:// URL, shared by every window in this renderer process. */
let cache: Record<string, string> = {}
let loaded = false
let inFlight: Promise<void> | null = null
/** A refresh was asked for while one was under way: run another when it is done. */
let again = false
const listeners = new Set<() => void>()

/** Ids looked up on their own: when, how often, and a pending retry. */
const asked = new Map<string, { at: number; tries: number }>()
const retries = new Map<string, ReturnType<typeof setTimeout>>()
/** A miss is asked again after this, doubling each time, up to a minute. */
const RETRY_MS = 2000
const RETRY_MAX_MS = 60_000

const announce = (): void => listeners.forEach((fn) => fn())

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
      cache = next
      loaded = true
      announce()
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
      announce()
    })
    .catch(() => {
      /*
       * Not there yet — a file still being imported — or gone. Paint again
       * after a while, which asks again; a file really gone is asked less and
       * less often rather than every frame.
       */
      if (retries.has(id)) return
      retries.set(
        id,
        setTimeout(() => {
          retries.delete(id)
          announce()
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

/** Subscribes `fn` to cache changes; returns the unsubscribe. */
export const onAssetsChanged = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Returns `resolve(id)`, which is synchronous once the library has loaded.
 *
 * An id that is not in the map is fetched on its own and the component
 * re-renders when it arrives, so media imported after this window opened
 * still resolves.
 */
export function useAssetResolver(): (id: string) => string | undefined {
  const [, bump] = useState(0)

  useEffect(() => {
    const off = onAssetsChanged(() => bump((n) => n + 1))
    if (!loaded) void reloadAssets()

    // Media import and delete both announce themselves as a library change.
    const offEvents = window.autosermon.on((e) => {
      if (e.type === 'library:changed') assetsChanged()
    })
    return () => {
      off()
      offEvents()
    }
  }, [])

  return useCallback((id: string): string | undefined => resolveAsset(id), [])
}
