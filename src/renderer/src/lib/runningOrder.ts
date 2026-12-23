/**
 * Moving through a playlist's running order: its first item, where an entry
 * is, and the entry before or after it.
 *
 * A running order holds headings as well as items (Playlist.itemIds), and it
 * can hold the same item twice — a Welcome loop between songs, a song sung
 * again at the close. Next and Previous read it as ProPresenter does: a
 * heading is passed over, and a copy of an item is the copy the operator is
 * on, not the first one in the list.
 */
import type { Id, Playlist, ServiceItem } from '@shared/types'
import { entryAt } from '@shared/running-order'

/** An item by id, or undefined for a heading or an id the library no longer has. */
export type ItemLookup = (id: Id) => ServiceItem | undefined

/** A lookup over a list of items, built once for a walk along the running order. */
export const itemLookup = (items: readonly ServiceItem[]): ItemLookup => {
  const byId = new Map(items.map((item) => [item.id, item]))
  return (id) => byId.get(id)
}

/** The first entry that is an item, and where it is: a heading at the top is nothing to open. */
export const firstItemOf = (playlist: Playlist | null | undefined, lookup: ItemLookup): { id: Id; at: number } | null => {
  if (!playlist) return null
  const at = playlist.itemIds.findIndex((id) => lookup(id) !== undefined)
  return at < 0 ? null : { id: playlist.itemIds[at]!, at }
}

// Shared with the assistant, which places a copy after the entry the operator is on.
export { entryAt } from '@shared/running-order'

/**
 * Where the deck shows the open item: its entry in the open playlist, with the
 * rest of the running order above and below it as ProPresenter shows a
 * playlist (PlaylistDeck), or -1 when the deck shows it on its own — the
 * playlist does not hold it, or it was opened from a library folder.
 */
export const deckEntry = (
  playlist: Playlist | null | undefined,
  itemId: Id | null,
  activeEntry: number | null,
  shownAlone: Id | null
): number => {
  if (!playlist || !itemId || shownAlone === itemId) return -1
  return entryAt(playlist, itemId, activeEntry)
}

/**
 * Where the song on the screens is in the running order: the copy it went up
 * from (the store's liveCopy), else its first copy; -1 when the playlist does
 * not hold it. The deck and the library mark that copy, and Next steps on
 * from it, whichever copy is open.
 */
export const liveEntryIn = (
  playlist: Playlist | null | undefined,
  itemId: Id | null,
  copy: { itemId: Id; entry: number | null } | null
): number => {
  if (!playlist || !itemId) return -1
  return entryAt(playlist, itemId, copy?.itemId === itemId ? copy.entry : null)
}

/**
 * The next entry from `at` in the direction given that is an item with
 * slides, or null at the end of the order. Headings, items since deleted and
 * items with nothing to show, or whose every slide is disabled, are passed
 * over: going live on one of those did nothing, and Next stopped there.
 */
export const stepEntry = (
  playlist: Playlist,
  lookup: ItemLookup,
  at: number,
  dir: 1 | -1
): { item: ServiceItem; at: number } | null => {
  const ids = playlist.itemIds
  for (let i = at + dir; i >= 0 && i < ids.length; i += dir) {
    const item = lookup(ids[i]!)
    if (item && item.slides.some((slide) => !slide.disabled)) return { item, at: i }
  }
  return null
}
