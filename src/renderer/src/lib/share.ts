/**
 * Taking the main process's copy of a record while keeping what has not
 * changed as the object already held.
 *
 * Everything the library sends is a copy: every item, slide and playlist in a
 * reply is a new object, changed or not. The deck's slide cards are memoised
 * on their slide, so adopting main's copy of an item drew every card again
 * for an edit to one of them — three hundred thumbnails, a fifth of a second
 * after each save. Records the same in content stay the ones already held,
 * and only what changed draws again.
 */
import type { Id, ServiceItem } from '@shared/types'

/**
 * Whether two values hold the same data. Plain data only, as the library
 * sends. A key missing on one side and undefined on the other is the same:
 * the window's own copy and main's can differ only in that.
 */
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false
    return true
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const key in x) if (!sameValue(x[key], y[key])) return false
  for (const key in y) if (!(key in x) && y[key] !== undefined) return false
  return true
}

/** `incoming`, or `held` when the two are the same in content. */
export const shareRecord = <T>(held: T | undefined, incoming: T): T =>
  held !== undefined && sameValue(held, incoming) ? held : incoming

/**
 * The incoming list with each record that has not changed kept as the one
 * held under its id; the held list itself when nothing changed at all.
 */
export const shareList = <T extends { id: Id }>(held: readonly T[], incoming: T[]): T[] => {
  if (held.length === 0) return incoming
  const byId = new Map(held.map((record) => [record.id, record]))
  let same = held.length === incoming.length
  const out = incoming.map((record, i) => {
    const kept = shareRecord(byId.get(record.id), record)
    if (kept !== held[i]) same = false
    return kept
  })
  return same ? (held as T[]) : out
}

/**
 * Main's copy of an item, with each slide that has not changed kept as the
 * one held, and the held item itself when nothing but the time it was saved
 * at differs (main stamps its own a moment after the window's).
 */
export const shareItem = (held: ServiceItem | undefined, incoming: ServiceItem): ServiceItem => {
  if (!held || held === incoming) return incoming
  const heldSlides = new Map(held.slides.map((slide) => [slide.id, slide]))
  let allHeld = incoming.slides.length === held.slides.length
  const slides = incoming.slides.map((slide, i) => {
    const kept = shareRecord(heldSlides.get(slide.id), slide)
    if (kept !== held.slides[i]) allHeld = false
    return kept
  })
  if (!allHeld) return { ...incoming, slides }
  const { slides: _a, updatedAt: _b, ...rest } = incoming
  const { slides: _c, updatedAt: _d, ...heldRest } = held
  return sameValue(heldRest, rest) ? held : { ...incoming, slides: held.slides }
}

/** A whole list of main's items, each shared with the one held under its id (`shareItem`). */
export const shareItems = (held: readonly ServiceItem[], incoming: ServiceItem[]): ServiceItem[] => {
  if (held.length === 0) return incoming
  const byId = new Map(held.map((item) => [item.id, item]))
  let same = held.length === incoming.length
  const out = incoming.map((item, i) => {
    const kept = shareItem(byId.get(item.id), item)
    if (kept !== held[i]) same = false
    return kept
  })
  return same ? (held as ServiceItem[]) : out
}
