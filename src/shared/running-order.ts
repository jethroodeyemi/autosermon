/**
 * Where an item is in a playlist's running order.
 *
 * A running order can hold the same item twice, a Welcome loop between songs
 * or a song sung again at the close, and the copy that counts is the one the
 * operator is on, not the first one in the list. The window's Next and
 * Previous go by it, and so does the assistant placing a copy after it.
 */
import type { Id, Playlist } from './types'

/** How many presentations a playlist holds: its section headings are in the same list, and are not counted. */
export const presentationCount = (playlist: Pick<Playlist, 'itemIds' | 'separators'>): number =>
  playlist.itemIds.length - (playlist.separators?.length ?? 0)

/**
 * Where `id` is in the running order: at `near` when it is still there, else
 * the copy nearest to `near` (the order changed under it), else the first
 * copy, else -1.
 */
export const entryAt = (playlist: Playlist, id: Id, near?: number | null): number => {
  const ids = playlist.itemIds
  if (near === null || near === undefined || near < 0) return ids.indexOf(id)
  if (ids[near] === id) return near
  for (let d = 1; d < ids.length; d++) {
    if (ids[near - d] === id) return near - d
    if (ids[near + d] === id) return near + d
  }
  return ids.indexOf(id)
}
