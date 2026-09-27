/**
 * The arithmetic behind the ProPresenter import page.
 *
 * Here rather than inside the page because every one of these is a number an
 * operator decides on before anything is copied. The church's Media folder is
 * 3,534 files and 19,399,703,893 bytes; a tick box that does not say what it
 * costs is an hour of disk discovered afterwards.
 */
import type { ProPresenterProgress } from '@shared/types'
import type {
  ProPresenterMediaScan,
  ProPresenterScan,
  ProPresenterSelection,
  ProPresenterSyncResult
} from '@shared/ipc'
import { bytes } from './format'

const n = (v: number): string => v.toLocaleString()

const plural = (v: number, one: string, many = `${one}s`): string => `${n(v)} ${v === 1 ? one : many}`

/**
 * Where the workspace almost always is.
 *
 * ProPresenter puts it in Documents/ProPresenter and that is where the
 * church's 18.1 GiB one sits, so the folder picker is for the exceptions. The
 * separator comes from the path Electron handed back rather than from a
 * platform check, because that path is the only thing here that knows.
 */
export const workspaceGuess = (documents: string): string => {
  const sep = documents.includes('\\') ? '\\' : '/'
  const trimmed = documents.replace(/[\\/]+$/, '')
  return trimmed ? `${trimmed}${sep}ProPresenter` : ''
}

/**
 * What one media folder holds, in the two numbers that differ.
 *
 * The scan counts everything under a folder and then counts again what
 * AutoSermon can actually show, and the gap is real: Media/Assets is 1,008
 * files of which 968 are media, and Media/Import is a single .DS_Store. The
 * importable count leads because it is the one that gets copied.
 */
export const mediaLine = (m: ProPresenterMediaScan): string => {
  if (m.files === 0) return 'Empty'
  if (m.media === 0) return `No media · ${plural(m.files, 'file')}`
  const files = m.media === m.files ? plural(m.media, 'file') : `${n(m.media)} of ${plural(m.files, 'file')}`
  return `${files} · ${bytes(m.mediaBytes)}`
}

export interface ProPresenterTotals {
  presentations: number
  mediaFiles: number
  mediaBytes: number
  playlists: number
  playlistItems: number
}

/**
 * What the ticked boxes add up to.
 *
 * Only what the scan still lists counts. A selection survives a rescan, so a
 * library that has been renamed or emptied since must stop adding its songs
 * to the figure on the button.
 */
export const selectionTotals = (scan: ProPresenterScan, selection: ProPresenterSelection): ProPresenterTotals => {
  const libraries = new Set(selection.libraries)
  const folders = new Set(selection.mediaFolders)
  const totals: ProPresenterTotals = {
    presentations: 0,
    mediaFiles: 0,
    mediaBytes: 0,
    playlists: 0,
    playlistItems: 0
  }
  for (const library of scan.libraries) {
    if (libraries.has(library.name)) totals.presentations += library.presentations
  }
  for (const folder of scan.mediaFolders) {
    if (!folders.has(folder.name)) continue
    totals.mediaFiles += folder.media
    totals.mediaBytes += folder.mediaBytes
  }
  if (selection.playlists) {
    totals.playlists = scan.playlists.length
    totals.playlistItems = scan.playlists.reduce((sum, p) => sum + p.items, 0)
  }
  return totals
}

export const nothingChosen = (t: ProPresenterTotals): boolean =>
  t.presentations === 0 && t.mediaFiles === 0 && t.playlists === 0

/** The line on the import row: what is about to happen, and what it weighs. */
export const selectionSummary = (t: ProPresenterTotals): string => {
  const parts: string[] = []
  if (t.presentations) parts.push(plural(t.presentations, 'presentation'))
  if (t.mediaFiles) parts.push(`${plural(t.mediaFiles, 'media file')}, ${bytes(t.mediaBytes)}`)
  if (t.playlists) parts.push(`${plural(t.playlists, 'playlist')}, ${plural(t.playlistItems, 'item')}`)
  return parts.length ? parts.join(' · ') : 'Nothing chosen'
}

/**
 * How full the bar is.
 *
 * Guarded because `.meterFill` is a block with no width of its own: an
 * invalid `width: NaN%` is dropped and the span falls back to its parent's
 * full width, so a phase reporting 0 of 0 would paint a finished bar.
 */
export const progressPercent = (p: ProPresenterProgress): number => {
  if (!(p.total > 0)) return p.phase === 'done' ? 100 : 0
  return Math.min(100, Math.max(0, Math.round((p.done / p.total) * 100)))
}

export const progressLabel = (p: ProPresenterProgress): string => {
  switch (p.phase) {
    case 'media':
      return 'Media'
    case 'playlists':
      return 'Playlists'
    case 'done':
      return 'Done'
    default:
      return 'Presentations'
  }
}

export const progressCount = (p: ProPresenterProgress): string =>
  p.total > 0 ? `${n(p.done)} / ${n(p.total)}` : ''

/** 3078 ms reads as 3.1 s, 145 ms as itself, 74,000 ms as 1 min 14 s. */
export const took = (elapsedMs: number): string => {
  if (elapsedMs < 1000) return `${Math.round(elapsedMs)} ms`
  if (elapsedMs < 60_000) return `${(elapsedMs / 1000).toFixed(1)} s`
  const seconds = Math.round(elapsedMs / 1000)
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}

export const outcomeHeadline = (r: ProPresenterSyncResult): string => {
  if (!r.ok) return r.reason ?? 'The import did not run.'
  if (r.cancelled) return `Stopped after ${took(r.elapsedMs)}. What it had already imported is in the library.`
  return `Finished in ${took(r.elapsedMs)}.`
}

export interface OutcomeLine {
  label: string
  value: string
}

const changed = (created: number, updated: number, unchanged: number): string => {
  const parts: string[] = []
  if (created) parts.push(`${n(created)} added`)
  if (updated) parts.push(`${n(updated)} updated`)
  if (unchanged) parts.push(`${n(unchanged)} unchanged`)
  return parts.join(', ')
}

/**
 * What the import did, with the zeroes left out.
 *
 * A second sync of the church's library creates nothing, updates nothing and
 * leaves 3,260 items alone, so a fixed table of counts would be seven rows of
 * zero with the one real number buried in it.
 */
export const outcomeLines = (r: ProPresenterSyncResult): OutcomeLine[] => {
  const out: OutcomeLine[] = []
  const items = changed(r.itemsCreated, r.itemsUpdated, r.itemsUnchanged)
  if (items) out.push({ label: 'Items', value: items })
  if (r.foldersCreated) out.push({ label: 'Folders', value: `${n(r.foldersCreated)} added` })
  if (r.slides) out.push({ label: 'Slides', value: `${n(r.slides)} · ${plural(r.lines, 'line')}` })
  if (r.mediaImported || r.mediaSkipped) {
    const parts: string[] = []
    if (r.mediaImported) parts.push(`${plural(r.mediaImported, 'file')}, ${bytes(r.mediaBytes)}`)
    if (r.mediaSkipped) parts.push(`${n(r.mediaSkipped)} already here`)
    out.push({ label: 'Media', value: parts.join(' · ') })
  }
  const playlists = changed(r.playlistsCreated, r.playlistsUpdated, r.playlistsUnchanged)
  if (playlists) out.push({ label: 'Playlists', value: playlists })
  return out
}

/**
 * The parts of the workspace that did not arrive whole.
 *
 * Each of these is a real count off the church's library — 2 files that are
 * not presentations, 35 songs whose words live inside an imported picture, 48
 * playlist entries pointing into a library nobody ticked — and each one is a
 * thing to go and look at, so they read as sentences rather than sitting in
 * the table above as another number.
 *
 * "Items" rather than "songs", because the count is not always songs: an
 * import of the eight libraries other than Songs left 19 empty, and they are
 * countdowns and lower thirds that were never going to hold text.
 */
export const outcomeWarnings = (r: ProPresenterSyncResult): string[] => {
  const out: string[] = []
  if (r.unreadable) out.push(`${plural(r.unreadable, 'file')} did not read as a presentation.`)
  if (r.emptyItems) {
    out.push(
      `${plural(r.emptyItems, 'item')} came in with no slides. What they show in ProPresenter is a picture or a video rather than text.`
    )
  }
  if (r.mediaMissing) {
    out.push(`${plural(r.mediaMissing, 'picture')} a presentation shows ${r.mediaMissing === 1 ? 'is' : 'are'} not in the workspace's Media folder.`)
  }
  if (r.playlistItemsMissing) {
    const entries = r.playlistItemsMissing === 1 ? 'entry points' : 'entries point'
    out.push(`${n(r.playlistItemsMissing)} playlist ${entries} at a presentation that was not imported.`)
  }
  return out
}
