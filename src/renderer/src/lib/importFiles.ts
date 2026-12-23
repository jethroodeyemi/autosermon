/**
 * Importing files into the library: File → Import…, and Import files… and
 * Import PowerPoint… under + Add content.
 *
 * The files are picked first. What the pick leaves open, how a PowerPoint
 * comes in and where it all goes, is asked next (overlays/ImportDialog.tsx);
 * the app's own documents answer both themselves and come straight in.
 */
import type { Id, LibraryCollection } from '@shared/types'
import { IMPORT_FILTERS, isPowerPointFile, isTextFile, type FileFilter, type PowerPointImport } from '@shared/import-files'
import { useStore } from '@/store'

/**
 * What an import can add to the library, read again once it is done rather
 * than the whole library. Not its pictures: main names them with the items
 * when an import brought any, and the deck asks for each one it draws, so
 * reading the whole media list again after a text file was work for nothing.
 * Imports leave the trash alone.
 */
export const IMPORTED: LibraryCollection[] = ['items', 'folders', 'playlists', 'schedules', 'themes', 'themeCategories', 'templates']

export interface ImportChoices {
  folderId?: Id
  powerPoint?: PowerPointImport
  playlistId?: Id | null
}

/** Imports these files. Main says what it made, or what went wrong, in a toast of its own. */
export async function importFiles(paths: string[], { playlistId, ...into }: ImportChoices = {}): Promise<void> {
  const res = await window.autosermon['doc:import'](paths, into)
  if (!res.ok) return
  const st = useStore.getState()
  // Only what an import can make is read again, and of the items only the new ones.
  await st.refreshLibrary(IMPORTED, res.created.items)
  const playlist = playlistId ? useStore.getState().playlists.find((p) => p.id === playlistId) : undefined
  if (playlist) {
    const fresh = res.created.items.filter((id) => !playlist.itemIds.includes(id))
    if (fresh.length) await st.savePlaylist({ ...playlist, itemIds: [...playlist.itemIds, ...fresh] })
  }
  if (res.created.items[0]) st.setActiveItem(res.created.items[0])
}

/** Opens the picker, then asks about the files picked, or imports them when there is nothing to ask. */
export async function pickAndImport(filters: FileFilter[] = IMPORT_FILTERS): Promise<void> {
  const picked = await window.autosermon['doc:openDialog'](filters, true)
  if (picked.canceled || picked.paths.length === 0) return
  if (picked.paths.some((p) => isPowerPointFile(p) || isTextFile(p))) useStore.getState().setOverlay({ importPaths: picked.paths })
  else await importFiles(picked.paths)
}
