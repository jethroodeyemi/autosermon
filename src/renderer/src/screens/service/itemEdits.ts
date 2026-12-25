/**
 * One thing done to several library items: Move to folder and Theme for a
 * selection, which go through updateItemsWith and are saved in one call to
 * the library, and Duplicate.
 */
import type { Id, ServiceItem } from '@shared/types'
import { useStore } from '@/store'

/** Whether a change left an item as it was: every field the same value. */
export const sameItem = (was: ServiceItem, now: ServiceItem): boolean => {
  if (was === now) return true
  const keys = Object.keys(now) as Array<keyof ServiceItem>
  if (keys.length !== Object.keys(was).length) return false
  return keys.every((k) => Object.is(was[k], now[k]))
}

/**
 * Applies `change` to each item named and saves the ones it changes.
 *
 * An item it leaves as it was is not written at all: moving a song into the
 * folder it is in sent it to the library to be saved again. The rest leave together, in
 * one save (the store's updateItems), so the library list and the deck draw
 * once for all of them, and main files and writes the library once.
 *
 * Shown changed in one store update, as the store's updateItem does for one
 * item: an update per item copied the library's whole list each time, so a
 * change to every song of a large library made millions of copies before the
 * first save left.
 *
 * Resolves with the ids it saved, once the save is done.
 */
export async function updateItemsWith(ids: readonly Id[], change: (item: ServiceItem) => ServiceItem): Promise<Id[]> {
  const saved = await useStore.getState().updateItems(ids, (item) => {
    const changed = change(item)
    // The same item handed back is one the store leaves alone.
    return sameItem(item, changed) ? item : changed
  })
  return saved.map((item) => item.id)
}

/** The playlist a menu was opened in, and which of its entries each item is: Duplicate puts a copy after its own. */
export interface InPlaylist {
  playlistId: Id
  /** In the order the items are given. */
  entries: readonly number[]
}

/**
 * Copies of these, each right after the one it was made from: in the library,
 * and in the playlist when they were picked in one.
 */
export async function duplicateItems(items: readonly ServiceItem[], at?: InPlaylist): Promise<void> {
  const order = items.map((item, i) => ({ item, entry: at?.entries[i] ?? null }))
  // From the last: a copy put in a running order moves every entry after it.
  order.sort((a, b) => (b.entry ?? 0) - (a.entry ?? 0))
  const { duplicateItem } = useStore.getState()
  for (const { item, entry } of order) await duplicateItem(item.id, at && { playlistId: at.playlistId, entry })
}
