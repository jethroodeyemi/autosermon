/**
 * The library song a request from the room named.
 *
 * The request layer hears a title ("way maker") and only ever offers it: a
 * song is the band's to start. What the operator can do with the offer is
 * open that song, ready to go live when the band starts — so the rail needs
 * the song in the library the title names, or nothing when none fits well.
 */
import type { ServiceItem } from '@shared/types'

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)

/** Whether `inner` appears in `outer` as a run of whole words. */
const containsRun = (outer: string[], inner: string[]): boolean => {
  if (inner.length === 0 || inner.length > outer.length) return false
  for (let i = 0; i + inner.length <= outer.length; i++) {
    if (inner.every((w, j) => outer[i + j] === w)) return true
  }
  return false
}

/** How well a song's name fits the title that was heard; 0 is not at all. */
export const titleScore = (title: string, name: string): number => {
  const heard = words(title)
  const named = words(name)
  if (heard.length === 0 || named.length === 0) return 0
  if (heard.join(' ') === named.join(' ')) return 3
  // "way maker" heard, "Way Maker (Live)" in the library, or the reverse —
  // as long as the shared run is most of both. "God" is not "Goodness of God".
  const cover = Math.min(heard.length, named.length) / Math.max(heard.length, named.length)
  if ((containsRun(named, heard) || containsRun(heard, named)) && cover >= 0.5) return 2 + cover
  const a = new Set(heard)
  const b = new Set(named)
  const shared = [...a].filter((w) => b.has(w)).length
  const jaccard = shared / (a.size + b.size - shared)
  return jaccard >= 0.6 ? jaccard : 0
}

/** The best-fitting song, or null when nothing in the library fits. */
export const songForRequest = (title: string, items: readonly ServiceItem[]): ServiceItem | null => {
  let best: { item: ServiceItem; score: number } | null = null
  for (const item of items) {
    if (item.kind !== 'song') continue
    const score = titleScore(title, item.name)
    if (score <= 0) continue
    if (!best || score > best.score || (score === best.score && item.name.length < best.item.name.length)) {
      best = { item, score }
    }
  }
  return best?.item ?? null
}
