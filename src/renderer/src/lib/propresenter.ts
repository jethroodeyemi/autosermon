/**
 * The arithmetic behind the ProPresenter import page.
 *
 * Here rather than inside the page because every one of these is a number an
 * operator decides on before anything is copied. The church's Media folder is
 * 3,534 files and 19,399,703,893 bytes; a tick box that does not say what it
 * costs is an hour of disk discovered afterwards.
 */
import { appLocale, tr, trn } from '@shared/i18n'
import { fixed, inMs, inSeconds } from '@shared/units'
import type { ProPresenterProgress } from '@shared/types'
import type {
  ProPresenterMediaScan,
  ProPresenterScan,
  ProPresenterSelection,
  ProPresenterSyncResult
} from '@shared/ipc'
import { bytes } from './format'

const n = (v: number): string => v.toLocaleString(appLocale())

const filesText = (v: number): string => trn(v, '{n} file', '{n} files', { n: n(v) })
const presentationsText = (v: number): string => trn(v, '{n} presentation', '{n} presentations', { n: n(v) })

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
  if (m.files === 0) return tr('Empty')
  if (m.media === 0) return `${tr('No media')} · ${filesText(m.files)}`
  const files = m.media === m.files ? filesText(m.media) : trn(m.files, '{media} of {n} file', '{media} of {n} files', { n: n(m.files), media: n(m.media) })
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
  if (t.presentations) parts.push(presentationsText(t.presentations))
  if (t.mediaFiles) parts.push(`${trn(t.mediaFiles, '{n} media file', '{n} media files', { n: n(t.mediaFiles) })}, ${bytes(t.mediaBytes)}`)
  if (t.playlists) parts.push(`${trn(t.playlists, '{n} playlist', '{n} playlists', { n: n(t.playlists) })}, ${trn(t.playlistItems, '{n} item', '{n} items', { n: n(t.playlistItems) })}`)
  return parts.length ? parts.join(' · ') : tr('Nothing chosen')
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
      return tr('Media')
    case 'playlists':
      return tr('Playlists')
    case 'done':
      return tr('Done')
    default:
      return tr('Presentations')
  }
}

export const progressCount = (p: ProPresenterProgress): string =>
  p.total > 0 ? `${n(p.done)} / ${n(p.total)}` : ''

/** 3078 ms reads as 3.1 s, 145 ms as itself, 74,000 ms as 1 min 14 s. */
export const took = (elapsedMs: number): string => {
  if (elapsedMs < 1000) return inMs(Math.round(elapsedMs))
  if (elapsedMs < 60_000) return inSeconds(fixed(elapsedMs / 1000, 1))
  const seconds = Math.round(elapsedMs / 1000)
  return tr('{minutes} min {seconds} s', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
}

export const outcomeHeadline = (r: ProPresenterSyncResult): string => {
  if (!r.ok) return r.reason ?? tr('The import did not run.')
  if (r.cancelled) return tr('Stopped after {time}.', { time: took(r.elapsedMs) })
  return tr('Finished in {time}.', { time: took(r.elapsedMs) })
}

export interface OutcomeLine {
  label: string
  value: string
}

const addedText = (v: number): string => trn(v, '{n} added', '{n} added', { n: n(v) })

const changed = (created: number, updated: number, unchanged: number): string => {
  const parts: string[] = []
  if (created) parts.push(addedText(created))
  if (updated) parts.push(trn(updated, '{n} updated', '{n} updated', { n: n(updated) }))
  if (unchanged) parts.push(trn(unchanged, '{n} unchanged', '{n} unchanged', { n: n(unchanged) }))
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
  if (items) out.push({ label: tr('Presentations'), value: items })
  if (r.foldersCreated) out.push({ label: tr('Folders'), value: addedText(r.foldersCreated) })
  if (r.slides) out.push({ label: tr('Slides'), value: `${n(r.slides)} · ${trn(r.lines, '{n} line', '{n} lines', { n: n(r.lines) })}` })
  if (r.mediaImported || r.mediaSkipped) {
    const parts: string[] = []
    if (r.mediaImported) parts.push(`${filesText(r.mediaImported)}, ${bytes(r.mediaBytes)}`)
    if (r.mediaSkipped) parts.push(trn(r.mediaSkipped, '{n} already here', '{n} already here', { n: n(r.mediaSkipped) }))
    out.push({ label: tr('Media'), value: parts.join(' · ') })
  }
  const playlists = changed(r.playlistsCreated, r.playlistsUpdated, r.playlistsUnchanged)
  if (playlists) out.push({ label: tr('Playlists'), value: playlists })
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
 * "Presentations" rather than "songs", because the count is not always songs: an
 * import of the eight libraries other than Songs left 19 empty, and they are
 * countdowns and lower thirds that were never going to hold text.
 */
export const outcomeWarnings = (r: ProPresenterSyncResult): string[] => {
  const out: string[] = []
  if (r.unreadable) out.push(trn(r.unreadable, '{n} file could not be read.', '{n} files could not be read.', { n: n(r.unreadable) }))
  if (r.emptyItems) {
    out.push(trn(r.emptyItems, '{n} presentation imported with no slides.', '{n} presentations imported with no slides.', { n: n(r.emptyItems) }))
  }
  if (r.mediaMissing) {
    out.push(trn(r.mediaMissing, '{n} picture could not be found in the Media folder.', '{n} pictures could not be found in the Media folder.', { n: n(r.mediaMissing) }))
  }
  if (r.playlistItemsMissing) {
    out.push(
      trn(
        r.playlistItemsMissing,
        '{n} playlist entry points at a presentation that was not imported.',
        '{n} playlist entries point at a presentation that was not imported.',
        { n: n(r.playlistItemsMissing) }
      )
    )
  }
  return out
}
