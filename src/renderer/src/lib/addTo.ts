/**
 * Where Add content files things: the folder and playlist chosen last time,
 * kept in Settings (ui.addTo) so the next song, presentation or import offers
 * them again, after a restart too. A song's folder is kept apart from the
 * rest: songs are filed with the songs, sermons elsewhere. The playlist is
 * offered while the playlist that was open then is still the open one;
 * opening another (next Sunday's) offers that one.
 */
import type { Id, Settings } from '@shared/types'
import { useStore } from '@/store'

type AddTo = Settings['ui']['addTo']

const remembered = (): AddTo | null => useStore.getState().settings?.ui.addTo ?? null

/** The folder last chosen for this kind, if it still exists. */
export function rememberedFolder(song: boolean): Id | null {
  const st = useStore.getState()
  const kept = remembered()
  const id = song ? kept?.songFolderId : kept?.folderId
  return id && st.folders.some((f) => f.id === id) ? id : null
}

/**
 * The playlist last chosen: an id that still exists, '' for "No playlist",
 * or undefined when none was ever chosen, it has been deleted, or another
 * playlist has been opened since.
 */
export function rememberedPlaylist(): Id | '' | undefined {
  const st = useStore.getState()
  const kept = remembered()
  if ((kept?.openPlaylistId ?? null) !== (st.activePlaylistId ?? null)) return undefined
  const id = kept?.playlistId
  if (id === '') return ''
  return id && st.playlists.some((p) => p.id === id) ? id : undefined
}

/** Keeps this choice for next time. */
export function rememberAddTo(song: boolean, folderId: Id | null, playlistId: Id | null): void {
  const st = useStore.getState()
  const kept = remembered() ?? { folderId: null, songFolderId: null, playlistId: null, openPlaylistId: null }
  const next: AddTo = {
    ...kept,
    ...(folderId ? (song ? { songFolderId: folderId } : { folderId }) : {}),
    playlistId: playlistId ?? '',
    openPlaylistId: st.activePlaylistId ?? null
  }
  const same = (Object.keys(next) as Array<keyof AddTo>).every((k) => next[k] === kept[k])
  if (same) return
  void st.patchSettings({ ui: { addTo: next } }).catch(() => undefined)
}
