/**
 * One change made to several library items: Move to folder, Type and Theme
 * for a selection.
 *
 * Every caller goes through updateItemsWith, which saves them all in one call
 * to the library.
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
