/**
 * The Playlists list as the tree it is: playlist folders, as ProPresenter has
 * them, with the playlists and folders in each in the order they were dragged
 * into (12 Oct).
 *
 * Library folders are A to Z (lib/folders.ts); these are a church's own order,
 * kept as a position on each playlist and folder. One that has none, made
 * before folders existed or since, keeps the order it was made in, folders
 * before playlists, until something in its list is dragged.
 */
import type { Id, Playlist, PlaylistFolder, PlaylistPlace } from './types'

export type PlaylistRow =
  | { kind: 'folder'; folder: PlaylistFolder; depth: number; count: number; open: boolean }
  | { kind: 'playlist'; playlist: Playlist; depth: number }

export interface PlaylistNode {
  kind: 'playlist' | 'folder'
  id: Id
}

interface Sibling extends PlaylistNode {
  key: number
}

/** Each folder's parent that exists, and is not a loop back to itself. */
const parentsOf = (folders: readonly PlaylistFolder[]): Map<Id, Id | null> => {
  const known = new Map(folders.map((f) => [f.id, f]))
  const out = new Map<Id, Id | null>()
  for (const f of folders) {
    let parent = f.parentId && known.has(f.parentId) ? f.parentId : null
    // A folder that would end up inside itself goes to the top.
    for (let at = parent, steps = 0; at && steps <= folders.length; at = known.get(at)?.parentId ?? null, steps++) {
      if (at === f.id) {
        parent = null
        break
      }
    }
    out.set(f.id, parent)
  }
  return out
}

/** The playlists and folders directly in `parentId` (null: the top), in their order. */
export const siblingsIn = (
  playlists: readonly Playlist[],
  folders: readonly PlaylistFolder[],
  parentId: Id | null
): PlaylistNode[] => {
  const parents = parentsOf(folders)
  const known = new Set(folders.map((f) => f.id))
  const out: Sibling[] = []
  folders.forEach((f, i) => {
    if ((parents.get(f.id) ?? null) === parentId) out.push({ kind: 'folder', id: f.id, key: f.position ?? i })
  })
  playlists.forEach((p, i) => {
    const parent = p.folderId && known.has(p.folderId) ? p.folderId : null
    if (parent === parentId) out.push({ kind: 'playlist', id: p.id, key: p.position ?? 1e6 + i })
  })
  return out.sort((a, b) => a.key - b.key).map(({ kind, id }) => ({ kind, id }))
}

/** The rows the Playlists list shows: folders with what is in them, unless closed. */
export const playlistTree = (
  playlists: readonly Playlist[],
  folders: readonly PlaylistFolder[],
  closed: ReadonlySet<Id>
): PlaylistRow[] => {
  const byId = new Map(playlists.map((p) => [p.id, p]))
  const folderById = new Map(folders.map((f) => [f.id, f]))
  const rows: PlaylistRow[] = []
  const seen = new Set<Id>()
  const countIn = (id: Id): number =>
    siblingsIn(playlists, folders, id).reduce((n, node) => n + (node.kind === 'playlist' ? 1 : countIn(node.id)), 0)
  const walk = (parentId: Id | null, depth: number): void => {
    for (const node of siblingsIn(playlists, folders, parentId)) {
      if (seen.has(node.id)) continue
      seen.add(node.id)
      if (node.kind === 'playlist') {
        const playlist = byId.get(node.id)
        if (playlist) rows.push({ kind: 'playlist', playlist, depth })
        continue
      }
      const folder = folderById.get(node.id)
      if (!folder) continue
      const open = !closed.has(folder.id)
      rows.push({ kind: 'folder', folder, depth, count: countIn(folder.id), open })
      if (open) walk(folder.id, depth + 1)
    }
  }
  walk(null, 0)
  return rows
}

/** Whether `id` is `folderId` or a folder inside it. */
const within = (folders: readonly PlaylistFolder[], id: Id | null, folderId: Id): boolean => {
  const parents = parentsOf(folders)
  for (let at = id, steps = 0; at && steps <= folders.length; at = parents.get(at) ?? null, steps++) {
    if (at === folderId) return true
  }
  return false
}

/**
 * Where everything in the list a playlist or folder is dropped into now
 * sits: before or after `target`, or at the end of the folder it is dropped
 * on. Null when the drop goes nowhere: onto itself, or a folder into itself
 * or one of its own.
 */
export const placesAfterDrop = (
  playlists: readonly Playlist[],
  folders: readonly PlaylistFolder[],
  dragged: PlaylistNode,
  target: PlaylistNode | null,
  where: 'before' | 'after' | 'into'
): PlaylistPlace[] | null => {
  if (target && target.id === dragged.id && target.kind === dragged.kind) return null
  const parentOf = (node: PlaylistNode): Id | null => {
    if (node.kind === 'folder') return parentsOf(folders).get(node.id) ?? null
    const p = playlists.find((x) => x.id === node.id)
    return p?.folderId && folders.some((f) => f.id === p.folderId) ? p.folderId : null
  }
  const into = where === 'into' && target?.kind === 'folder'
  const parentId = !target ? null : into ? target.id : parentOf(target)
  if (dragged.kind === 'folder' && within(folders, parentId, dragged.id)) return null
  const list = siblingsIn(playlists, folders, parentId).filter((n) => !(n.id === dragged.id && n.kind === dragged.kind))
  let at = list.length
  if (target && !into) {
    const i = list.findIndex((n) => n.id === target.id && n.kind === target.kind)
    if (i >= 0) at = where === 'before' ? i : i + 1
  }
  list.splice(at, 0, dragged)
  return list.map((node, position) => ({ kind: node.kind, id: node.id, parentId, position }))
}

/**
 * The place at the end of a list, for a playlist or folder made in it; none in
 * a list nothing has been dragged in, where the order made is the order shown.
 */
export const nextPosition = (playlists: readonly Playlist[], folders: readonly PlaylistFolder[], parentId: Id | null): number | undefined => {
  const known = new Set(folders.map((f) => f.id))
  const used = [
    ...folders.filter((f) => (f.parentId && known.has(f.parentId) ? f.parentId : null) === parentId).map((f) => f.position),
    ...playlists.filter((p) => (p.folderId && known.has(p.folderId) ? p.folderId : null) === parentId).map((p) => p.position)
  ].filter((n): n is number => typeof n === 'number')
  return used.length ? Math.max(...used) + 1 : undefined
}
