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
 */
import { useCallback, useEffect, useState } from 'react'

/** id → asset:// URL, shared by every window in this renderer process. */
let cache: Record<string, string> = {}
let loaded = false
let inFlight: Promise<void> | null = null
const listeners = new Set<() => void>()
/** Ids already asked for individually, so a miss is not re-requested forever. */
const asked = new Set<string>()

const announce = (): void => listeners.forEach((fn) => fn())

const loadAll = async (): Promise<void> => {
  if (inFlight) return inFlight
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
    }
  })()
  return inFlight
}

const lookupOne = (id: string): void => {
  if (asked.has(id)) return
  asked.add(id)
  void window.autosermon['media:url'](id)
    .then((url) => {
      if (!url || cache[id] === url) return
      cache = { ...cache, [id]: url }
      announce()
    })
    .catch(() => undefined)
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
    const onChange = (): void => bump((n) => n + 1)
    listeners.add(onChange)
    if (!loaded) void loadAll()

    // Media import and delete both announce themselves as a library change.
    const off = window.autosermon.on((e) => {
      if (e.type === 'library:changed') {
        asked.clear()
        void loadAll()
      }
    })
    return () => {
      listeners.delete(onChange)
      off()
    }
  }, [])

  return useCallback((id: string): string | undefined => {
    const known = cache[id]
    if (known) return known
    if (loaded) lookupOne(id)
    return undefined
  }, [])
}
