/**
 * The Library tab's rules that need no screen: which tab a request means,
 * what the lower list shows, and how the two lists share the height.
 *
 * The sidebar used to have a Playlist tab beside Library. It is now one tab:
 * folders and playlists above, the items of whichever is chosen below, with a
 * divider between the two that the operator can drag.
 */
import type { Folder, Id, Playlist } from '@shared/types'

export type LeftTab = 'library' | 'notes'

/**
 * What the lower half of the Library tab lists.
 *
 * `playlist` is the open playlist rather than one named by id, so the list
 * follows the active playlist wherever that is changed from — the command
 * palette, an import, a new playlist — without a second copy to keep in step.
 */
/*
 * `none` lists nothing. The lower list used to fall back to every item in the
 * library — thousands of rows from every folder and playlist at once — which
 * buried the one list the operator was looking for. Now it shows a folder or a
 * playlist, chosen, and nothing otherwise.
 */
export type LibraryView = { kind: 'playlist' } | { kind: 'folder'; id: Id } | { kind: 'none' }

/**
 * The tab a request means, and the list to show with it.
 *
 * 'playlist' is the Playlist tab that was folded into Library: anything still
 * asking for it — a caller written before the change, a spec driving the store
 * — gets the Library tab showing the open playlist, which is what it meant.
 * Anything unknown is Library, the tab that can show everything.
 */
export const leftTabFrom = (value: unknown): { leftTab: LeftTab; libraryView?: LibraryView } => {
  if (value === 'notes') return { leftTab: 'notes' }
  if (value === 'playlist') return { leftTab: 'library', libraryView: { kind: 'playlist' } }
  return { leftTab: 'library' }
}

/** What the lower list actually shows, once a gone playlist or folder falls back to nothing. */
export type ShownList =
  | { kind: 'playlist'; playlist: Playlist }
  | { kind: 'folder'; folder: Folder }
  | { kind: 'none' }

export const shownList = (view: LibraryView, activePlaylist: Playlist | null, folders: Folder[]): ShownList => {
  if (view.kind === 'playlist' && activePlaylist) return { kind: 'playlist', playlist: activePlaylist }
  if (view.kind === 'folder') {
    const folder = folders.find((f) => f.id === view.id)
    if (folder) return { kind: 'folder', folder }
  }
  return { kind: 'none' }
}

/* -------------------------------------------------------------- split */

/** Where the split is kept in settings.panels, as `[share of the height given to the top]`. */
export const SPLIT_KEY = 'librarySplit'
/** Folders and playlists get a little under half; the running order is the longer list. */
export const SPLIT_DEFAULT = 0.42
/** Enough for the Folders heading and two rows. */
export const SPLIT_MIN_TOP = 96
/** Enough for the list's heading and three rows. */
export const SPLIT_MIN_BOTTOM = 128
/** One arrow press; Shift moves four times as far. */
export const SPLIT_STEP = 16

/**
 * The top list's share of `total` pixels, kept so both lists stay usable.
 *
 * With no height to measure (a hidden tab) the share is only kept between 0
 * and 1. When the height cannot fit both minimums, the two share it in
 * proportion to them rather than one of them vanishing.
 */
export const clampSplit = (
  ratio: number,
  total: number,
  minTop = SPLIT_MIN_TOP,
  minBottom = SPLIT_MIN_BOTTOM
): number => {
  const r = Number.isFinite(ratio) ? ratio : SPLIT_DEFAULT
  if (!(total > 0)) return Math.min(1, Math.max(0, r))
  if (minTop + minBottom >= total) return minTop / (minTop + minBottom)
  return Math.min(1 - minBottom / total, Math.max(minTop / total, r))
}

/** The split moved by `px` pixels (down is positive), within the same limits. */
export const nudgeSplit = (ratio: number, px: number, total: number): number =>
  total > 0 ? clampSplit(ratio + px / total, total) : clampSplit(ratio, total)

/** The split to start with: the saved one if it is a share at all, the default otherwise. */
export const readSplit = (panels: Record<string, number[]> | undefined): number => {
  const saved = panels?.[SPLIT_KEY]?.[0]
  return typeof saved === 'number' && Number.isFinite(saved) && saved > 0 && saved < 1 ? saved : SPLIT_DEFAULT
}
