/**
 * What an output window fetches again when the library changes, and how it
 * keeps what did not change.
 *
 * Every screen asks for the looks (layouts, themes, stage layouts and every
 * item's name) on a change it paints with. A song saved named the items, and
 * every screen fetched all of it again: a few hundred kilobytes each on a
 * large library, for names only a stage screen's Item object shows. Each
 * answer also arrived as new arrays, so every screen planned its handover and
 * fitted its scripture again for a layout that had not changed. Now only a
 * stage screen asks for names, and only for the items a change named.
 */
import type { Id, LibraryCollection } from '@shared/types'

/** The collections every output paints with. */
const PAINTED = new Set<LibraryCollection>(['layouts', 'themes', 'stageLayouts'])

/**
 * Whether a library change sends this window for the looks again: always when
 * the change does not say what changed, or names what every screen paints
 * with; for the items, only on a stage screen, which shows an item's name.
 */
export const looksChanged = (collections: readonly LibraryCollection[] | undefined, stage: boolean): boolean => {
  if (!collections) return true
  if (collections.some((c) => PAINTED.has(c))) return true
  return stage && collections.includes('items')
}

/** Whether a change names the items: a screen that skipped it has item names that may be out of date. */
export const namesItems = (collections: readonly LibraryCollection[] | undefined): boolean =>
  !collections || collections.includes('items')

/**
 * `next`, with each entry the same as the one already held kept as it was,
 * and the held list itself when nothing changed: an unchanged layout or theme
 * keeps its identity, so nothing painted with it is fitted or planned again.
 */
export const keepSame = <T extends { id: Id }>(was: readonly T[], next: readonly T[]): T[] => {
  const held = new Map(was.map((x) => [x.id, x]))
  let same = was.length === next.length
  const out = next.map((x, i) => {
    const prev = held.get(x.id)
    const kept = prev !== undefined && JSON.stringify(prev) === JSON.stringify(x) ? prev : x
    if (kept !== was[i]) same = false
    return kept
  })
  return same ? (was as T[]) : out
}

/**
 * The names as a map, or the map already held when they are all the same.
 *
 * With `asked`, `next` holds only those items' names (library:looks with
 * `names: ids`, for a change to a few items): they are merged into the held
 * map, and an asked item with no name in `next` is gone from the library.
 * Without it, `next` is every name and replaces the held ones.
 */
export const keepNames = (
  was: ReadonlyMap<Id, string>,
  next: Readonly<Record<Id, string>>,
  asked?: readonly Id[]
): Map<Id, string> => {
  if (asked) {
    const nameOf = (id: Id): string | undefined => (typeof next[id] === 'string' ? next[id] : undefined)
    const changed = asked.some((id) => {
      const name = nameOf(id)
      return name === undefined ? was.has(id) : was.get(id) !== name
    })
    if (!changed) return was as Map<Id, string>
    const out = new Map(was)
    for (const id of asked) {
      const name = nameOf(id)
      if (name === undefined) out.delete(id)
      else out.set(id, name)
    }
    return out
  }
  const entries = Object.entries(next)
  if (entries.length === was.size && entries.every(([id, name]) => was.get(id) === name)) return was as Map<Id, string>
  return new Map(entries)
}

/**
 * The item names a window still has to read: all of them, some, or none (an
 * empty set). Each mark makes a new value, so a request can tell whether
 * anything was marked after it was sent.
 */
export type NamesDue = 'all' | ReadonlySet<Id>

/** Past this many, every name is read: about as cheap, and the list a long audience-screen service builds stays small. */
const NAMES_ASKED_MAX = 500

/** What a library change leaves due: all names when it does not say which items changed. */
export const markNames = (due: NamesDue, collections: readonly LibraryCollection[] | undefined, itemIds: readonly Id[] | null | undefined): NamesDue => {
  if (!namesItems(collections)) return due
  if (due === 'all' || !collections || !itemIds) return 'all'
  if (itemIds.every((id) => due.has(id))) return due
  const next = new Set([...due, ...itemIds])
  return next.size > NAMES_ASKED_MAX ? 'all' : next
}
