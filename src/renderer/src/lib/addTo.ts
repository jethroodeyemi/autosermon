/**
 * Where Add content files things: the folder and playlist chosen last time,
 * kept in Settings (ui.addTo) so the next song, presentation or import offers
 * them again, after a restart too. A song's folder is kept apart from the
 * rest: songs are filed with the songs, sermons elsewhere. The playlist is
 * offered while the playlist that was open then is still the open one;
 * opening another (next Sunday's) offers that one.
 *
 * A folder of songs is offered to songs and nothing else. What is in one is
 * followed as a song (shared/lyrics.ts), and with a song open, a sermon's
 * PowerPoint was offered that folder and followed as one (22 Dec).
 */
import type { Id, ItemKind, Settings } from '@shared/types'
import { inSongFolder } from '@shared/lyrics'
import { useStore } from '@/store'

type AddTo = Settings['ui']['addTo']

const remembered = (): AddTo | null => useStore.getState().settings?.ui.addTo ?? null

/** The folder last chosen for songs, or for everything else, if it still exists. */
export function rememberedFolder(song: boolean): Id | null {
  const st = useStore.getState()
  const kept = remembered()
  const id = song ? kept?.songFolderId : kept?.folderId
  if (!id || !st.folders.some((f) => f.id === id)) return null
  return !song && inSongFolder(id, st.folders) ? null : id
}

/**
 * The folder new slides are offered: the one last chosen for songs, or for the
 * rest; else the Songs folder for a song and the open item's for the rest.
 */
export function folderFor(song: boolean): Id {
  const st = useStore.getState()
  const ofSongs = (id: Id | null | undefined): boolean => inSongFolder(id, st.folders)
  const usual = song
    ? (st.folders.find((f) => f.parentId === null && f.name.toLowerCase() === 'songs') ?? st.folders.find((f) => ofSongs(f.id)))?.id
    : (st.folders.find((f) => f.id === st.items.find((i) => i.id === st.activeItemId)?.folderId && !ofSongs(f.id)) ??
        st.folders.find((f) => !ofSongs(f.id)))?.id
  return rememberedFolder(song) ?? usual ?? st.folders[0]?.id ?? ''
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

type QuickImport = Settings['ui']['quickImport']
/** What Import text keeps its choices apart by: a song's, any other text's, and the AI builder's. */
export type QuickImportWay = 'text' | 'song' | 'ai'

/** Which of those an item of this kind uses. */
export const textWay = (kind: ItemKind | undefined): Exclude<QuickImportWay, 'ai'> => (kind === 'song' ? 'song' : 'text')

/**
 * Lines per slide until one is chosen: a song is sung off the wall two lines
 * at a time; notes and the AI builder keep a block a slide (0, "No limit").
 */
export const DEFAULT_QUICK_IMPORT_LINES: Record<QuickImportWay, number> = { text: 0, song: 2, ai: 0 }

/** Lines per slide's choices: 0 is "No limit". */
export const QUICK_IMPORT_LINES = [0, 1, 2, 3, 4, 5, 6] as const

/** Where Import text put the text last, and what it was: a song, or anything else. */
export function rememberedTextImport(): { dest: QuickImport['dest']; kind: QuickImport['kind'] } {
  const kept = useStore.getState().settings?.ui.quickImport
  return { dest: kept?.dest ?? null, kind: kept?.kind ?? null }
}

/** The last template chosen for this type of text, if it still exists ('' is "No template" chosen), and its Lines per slide. */
export function rememberedQuickImport(way: QuickImportWay): { templateId: Id | '' | undefined; lines: number } {
  const st = useStore.getState()
  const kept = st.settings?.ui.quickImport
  const id = kept?.templates?.[way]
  const templateId = id === '' ? '' : id && st.templates.some((t) => t.id === id) ? id : undefined
  const chosen = kept?.lines?.[way]
  const lines = typeof chosen === 'number' && (QUICK_IMPORT_LINES as readonly number[]).includes(chosen) ? chosen : DEFAULT_QUICK_IMPORT_LINES[way]
  return { templateId, lines }
}

/** Keeps Import text's choices for next time. */
export function rememberQuickImport(way: QuickImportWay, templateId: Id | '', dest: 'active' | 'new', lines: number): void {
  const st = useStore.getState()
  const kept: QuickImport = st.settings?.ui.quickImport ?? { templates: {}, dest: null, kind: null }
  const next: QuickImport = {
    templates: { ...kept.templates, [way]: templateId },
    dest: way === 'ai' ? kept.dest : dest,
    kind: way !== 'ai' && dest === 'new' ? (way === 'song' ? 'song' : 'presentation') : kept.kind,
    lines: { ...kept.lines, [way]: lines }
  }
  if (next.templates[way] === kept.templates?.[way] && next.dest === kept.dest && next.kind === kept.kind && kept.lines?.[way] === lines) return
  void st.patchSettings({ ui: { quickImport: next } }).catch(() => undefined)
}

/** Keeps this choice for next time: a folder of songs as the songs' own, whatever was filed in it. */
export function rememberAddTo(isSong: boolean, folderId: Id | null, playlistId: Id | null): void {
  const st = useStore.getState()
  const song = isSong || inSongFolder(folderId, st.folders)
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
