/**
 * Changes to a running order, made by entry rather than by item
 * (LibrarySidebar).
 *
 * A running order can hold the same item twice: a Welcome loop between songs,
 * a song sung again at the close, as a ProPresenter playlist brings them. Its
 * rows were dragged and removed by item id, so moving or removing one copy
 * took every copy of it out of the order. Each row is now named by its place
 * in Playlist.itemIds.
 */
import type { Id } from '@shared/types'

/**
 * Each entry's key in the list: its id, and `${id}#1`, `${id}#2`… for the
 * copies after the first. Stable while the copies keep their order, so a row
 * keeps its React key when others move around it.
 */
export const entryKeys = (itemIds: readonly Id[]): string[] => {
  const copies = new Map<Id, number>()
  return itemIds.map((id) => {
    const n = copies.get(id) ?? 0
    copies.set(id, n + 1)
    return n ? `${id}#${n}` : id
  })
}

/** A running order after a change, and where each entry of the old one went. */
export interface OrderEdit {
  itemIds: Id[]
  /** The new place of what was entry `at`, or -1 when it was taken out. */
  moved: (at: number) => number
}

const editFrom = (itemIds: readonly Id[], order: number[]): OrderEdit => {
  const place = new Map(order.map((old, i) => [old, i]))
  return { itemIds: order.map((old) => itemIds[old]!), moved: (at) => place.get(at) ?? -1 }
}

/** Places that are entries of the order, each once, in order. */
const entriesIn = (itemIds: readonly Id[], ats: Iterable<number>): number[] =>
  [...new Set(ats)].filter((at) => Number.isInteger(at) && at >= 0 && at < itemIds.length).sort((a, b) => a - b)

/** The order with the entries at `gone` taken out, and only those: another copy of the same item stays. */
export const removeEntries = (itemIds: readonly Id[], gone: Iterable<number>): OrderEdit => {
  const out = new Set(entriesIn(itemIds, gone))
  const order: number[] = []
  for (let at = 0; at < itemIds.length; at++) if (!out.has(at)) order.push(at)
  return editFrom(itemIds, order)
}

/**
 * The entries at `moving` moved together, in their order, next to the entry
 * at `target`: above it, or below when `after`. A null target, or one no
 * longer in the order, puts them at the end. Null when nothing moves: a drop
 * on one of the rows carried, or nothing carried.
 */
export const moveEntries = (
  itemIds: readonly Id[],
  moving: Iterable<number>,
  target: number | null,
  after: boolean
): OrderEdit | null => {
  const carried = entriesIn(itemIds, moving)
  if (carried.length === 0) return null
  if (target !== null && carried.includes(target)) return null
  const carrying = new Set(carried)
  const rest: number[] = []
  for (let at = 0; at < itemIds.length; at++) if (!carrying.has(at)) rest.push(at)
  const near = target === null ? -1 : rest.indexOf(target)
  const insert = near < 0 ? rest.length : near + (after ? 1 : 0)
  const order = [...rest.slice(0, insert), ...carried, ...rest.slice(insert)]
  return order.every((old, i) => old === i) ? null : editFrom(itemIds, order)
}

/**
 * Row keys after an edit: each key of the old order (`atOf` gives its entry)
 * as the key its entry has in the new one. A key the old order had not, or an
 * entry taken out, is dropped; nothing in, the same set out.
 */
export const carryKeys = (keys: Set<string>, atOf: ReadonlyMap<string, number>, edit: OrderEdit): Set<string> => {
  if (keys.size === 0) return keys
  const now = entryKeys(edit.itemIds)
  return new Set(
    [...keys].flatMap((key) => {
      const at = atOf.get(key)
      return at === undefined ? [] : now[edit.moved(at)] ?? []
    })
  )
}
