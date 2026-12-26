/**
 * Bringing a ProPresenter workspace into the library.
 *
 * The opposite direction to `propresenter.ts`, which writes text files a
 * ProPresenter watch folder reads. This one reads ProPresenter's own workspace
 * — the folder the operator has been filing songs into for years — and files
 * what is in it as AutoSermon items, folders, media and services.
 *
 * The church's workspace is the size that decides every choice here: 3,262
 * .pro files in nine libraries (3,219 of them in Songs), 3,534 media files
 * totalling 19,399,703,893 bytes, and eight service playlists. So:
 *
 *   - scanning never opens a .pro, because the counts a caller needs to choose
 *     with are on the directory entries, and 18.1 GiB of media has to be a
 *     number on screen before anybody clicks import;
 *   - the import reads all 3,262 files first and only then writes, because the
 *     library store debounces its writes by 200ms and an import that yields to
 *     the event loop between saves makes it write the whole 30MB items file
 *     over and over — see `syncWorkspace`;
 *   - nothing is written twice. Every presentation carries a UUID, all 3,260
 *     readable ones are distinct, and a second sync of an unchanged workspace
 *     saves nothing at all: 3,260 unchanged, 0 written, in 2.4 seconds.
 */
import { tr } from '../../shared/i18n'
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { dialog } from 'electron'
import { makeId } from '@shared/defaults'
import { browsableMedia } from '@shared/media'
import type {
  Folder,
  Id,
  MediaAsset,
  Playlist,
  ProPresenterPhase,
  ProPresenterProgress,
  ServiceItem,
  Slide
} from '@shared/types'
import type {
  LibrarySnapshot,
  ProPresenterLibraryScan,
  ProPresenterMediaScan,
  ProPresenterPlaylistScan,
  ProPresenterScan,
  ProPresenterSelection,
  ProPresenterSyncResult
} from '@shared/ipc'
import { BOOKMARKED, keepAccess } from '../app-store'
import type { ServiceContext, ServiceModule } from '../context'
import { log } from '../log'
import { decodeMessage, readPresentation, slidesFrom, type ParsedPresentation } from './docs/propresenter-read'
import { slidesWithMedia } from './docs/propresenter-slides'
import { e2eOpenDialog, openDialogRequest } from './library'
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, VIDEO_EXTENSIONS } from './media'
import { itemAssets, PROPRESENTER_ORIGIN } from './media-use'

/* ------------------------------------------------------------ the layout */

const LIBRARIES = 'Libraries'
const MEDIA = 'Media'
const PLAYLISTS = 'Playlists'
/** The playlist tree. ProPresenter writes one file with every playlist in it. */
const PLAYLIST_FILE = 'Library'
/** The folder-to-presentation index, used only as proof this is a workspace. */
const LIBRARY_INDEX = 'LibraryData'

const PRO = '.pro'

/** The library ProPresenter puts songs in; the rest hold everything else. */
const SONG_LIBRARY = 'songs'

const MEDIA_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS])

const isMediaFile = (name: string): boolean =>
  MEDIA_EXTENSIONS.has(extname(name).replace(/^\./, '').toLowerCase())

/* --------------------------------------------------------------- reading */

const dirEntries = async (dir: string): Promise<Array<{ name: string; directory: boolean }>> => {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.map((entry) => ({ name: entry.name, directory: entry.isDirectory() }))
  } catch {
    return []
  }
}

const exists = async (path: string): Promise<'file' | 'directory' | null> => {
  try {
    const info = await stat(path)
    return info.isDirectory() ? 'directory' : 'file'
  } catch {
    return null
  }
}

const isPresentation = (name: string): boolean => name.toLowerCase().endsWith(PRO)

/**
 * Every file under `dir`, with its size.
 *
 * Recursive because Media/Assets and Media/Imported both nest, unlike a
 * library folder which ProPresenter keeps flat.
 */
const walkFiles = async (
  dir: string,
  out: Array<{ path: string; name: string; bytes: number }> = []
): Promise<Array<{ path: string; name: string; bytes: number }>> => {
  for (const entry of await dirEntries(dir)) {
    const path = join(dir, entry.name)
    if (entry.directory) {
      await walkFiles(path, out)
      continue
    }
    try {
      const info = await stat(path)
      out.push({ path, name: entry.name, bytes: info.size })
    } catch {
      // A file that vanished between the listing and the stat is not an error;
      // the workspace is somebody's live library and ProPresenter may be open.
    }
  }
  return out
}

/* ---------------------------------------------------------------- origin */

/**
 * How an item remembers which presentation it came from.
 *
 * A tag rather than a new field on ServiceItem, and not because a field would
 * be uglier — it would be cleaner. `coerceItem` in formats.ts builds a
 * ServiceItem field by field and drops anything it does not name, so a new
 * optional field is silently erased the first time the library is written and
 * read back. The item then has no origin, the next sync cannot find it, and
 * every song in the library doubles. Tags already survive that round trip
 * (`strList(v.tags)`), so the origin survives with them.
 *
 * The shape is `propresenter:<key>:<rev>`, one tag holding both halves:
 *
 *   key   the presentation's UUID. All 3,260 readable files in the church's
 *         workspace carry one and no two share it. A file with none falls back
 *         to its workspace-relative path, which is why the key is read with
 *         lastIndexOf rather than a split — a path may contain anything.
 *   rev   twelve hex of a hash over exactly what was imported: the name, the
 *         arrangement, every slide's group and text, and a presentation's
 *         design (see `revOf`). Same rev means this
 *         sync would build the item it already built, so it is left alone —
 *         which is also what keeps an operator's own edits to an imported song
 *         from being reverted every time somebody syncs.
 */
const ORIGIN = PROPRESENTER_ORIGIN

export const originTag = (key: string, rev: string): string => `${ORIGIN}${key}:${rev}`

export const parseOriginTag = (tag: string): { key: string; rev: string } | null => {
  if (!tag.startsWith(ORIGIN)) return null
  const rest = tag.slice(ORIGIN.length)
  const at = rest.lastIndexOf(':')
  if (at <= 0) return null
  return { key: rest.slice(0, at), rev: rest.slice(at + 1) }
}

/** The origin an item already carries, or null for an item nobody synced. */
export const originOf = (item: ServiceItem): { key: string; rev: string } | null => {
  for (const tag of item.tags) {
    const parsed = parseOriginTag(tag)
    if (parsed) return parsed
  }
  return null
}

const revOf = (name: string, arrangement: string | null, slides: Slide[], designed: boolean): string => {
  const hash = createHash('sha256')
  hash.update(name)
  hash.update('\0')
  hash.update(arrangement ?? '')
  for (const slide of slides) {
    hash.update('\0')
    hash.update(slide.group ?? '')
    hash.update('\0')
    hash.update(slideText(slide))
    /*
     * A flyer's picture, by its content: a new poster for the same announcement
     * is a change. Only where there is one, so a song's revision — every song
     * the church has, synced already — reads exactly as it always has.
     */
    if (slide.background.assetId) {
      hash.update('\0')
      hash.update(slide.background.assetId)
    }
    /*
     * A presentation's design: where its objects sit, how its words are set,
     * which pictures it shows and plays. A box moved in ProPresenter is a
     * change, and so is the import itself learning to read one: every
     * presentation 1.0.2 brought in as a background and words comes in again
     * once, as its slides. Not the notes or the label read off a picture,
     * which depend on the machine that read them.
     */
    if (designed) {
      hash.update('\0')
      hash.update(designKey(slide))
    }
  }
  return hash.digest('hex').slice(0, 12)
}

/** A slide's design without what is made fresh on every import: its ids, and the words read off its pictures. */
const designKey = (slide: Slide): string =>
  JSON.stringify([
    slide.kind,
    slide.background,
    slide.layers.map(({ id: _id, ...layer }) => layer),
    (slide.actions ?? []).map(({ id: _id, ...action }) => action)
  ])

/** The words on a slide, box by box; a box nobody typed in adds no empty line. */
const slideText = (slide: Slide): string =>
  slide.layers
    .map((layer) => (layer.kind === 'text' ? layer.text : ''))
    .filter(Boolean)
    .join('\n')

/* ----------------------------------------------------------- the item */

/**
 * Which kind of item a library's presentations become.
 *
 * Songs holds 3,219 of the workspace's 3,262 files; the other eight hold
 * countdowns, announcements, sermon notes and lower thirds. The distinction is
 * not cosmetic: the director indexes `kind === 'song'` and follows what the
 * congregation is singing against it, so a countdown filed as a song is a
 * countdown the app will try to sing along to.
 */
export const kindForLibrary = (library: string): ServiceItem['kind'] =>
  library.trim().toLowerCase() === SONG_LIBRARY ? 'song' : 'presentation'

/* ------------------------------------------------------------- playlists */

/** What `decodeMessage` hands back; the reader keeps the shape to itself. */
type Wire = NonNullable<ReturnType<typeof decodeMessage>>

/** Field `number` of `message`, decoded as a submessage. */
const child = (message: Wire | null, number: number): Wire | null => {
  const field = message?.get(number)?.[0]
  return field ? decodeMessage(field.bytes) : null
}

const text = (message: Wire | null, number: number): string => {
  const field = message?.get(number)?.[0]
  if (!field) return ''
  return Buffer.from(field.bytes.buffer, field.bytes.byteOffset, field.bytes.length).toString('utf8')
}

/** The repeated members of a wrapper: `message.<number>.1[]`. */
const members = (message: Wire | null, number: number): Wire[] => {
  const wrapper = child(message, number)
  const out: Wire[] = []
  for (const entry of wrapper?.get(1) ?? []) {
    const decoded = decodeMessage(entry.bytes)
    if (decoded) out.push(decoded)
  }
  return out
}

export interface ProPlaylist {
  name: string
  /** One entry per item, in running order. */
  items: Array<{
    name: string
    /** Workspace-relative, forward slashes: "Libraries/Songs/Foo.pro". */
    path: string
  }>
}

/**
 * The playlists in `Playlists/Library`.
 *
 * One protobuf holding the whole tree: field 3 is the root node, field 12 of a
 * node wraps its child nodes and field 13 wraps its items. The church's file
 * is one level deep — a root called PLAYLIST with eight playlists under it and
 * 52 items between them — but folders of playlists are a thing ProPresenter
 * offers, so this walks.
 *
 * The item's path is read from field 4.1.4.2 and not from the file:// URL
 * beside it at 4.1.1, which on this workspace still says
 * /Users/rccgjesushouse/... on a machine that has no such user: the library
 * came off a Mac, and the relative path is the only half that survived.
 */
export const readPlaylists = (bytes: Uint8Array): ProPlaylist[] => {
  const top = decodeMessage(bytes)
  const root = child(top, 3)
  if (!root) return []

  const out: ProPlaylist[] = []
  const walk = (node: Wire, depth: number): void => {
    if (depth > 8) return
    const items = members(node, 13).map((entry) => {
      const reference = child(child(entry, 4), 1)
      return { name: text(entry, 2).trim(), path: text(child(reference, 4), 2).trim() }
    })
    if (items.length > 0) out.push({ name: text(node, 2).trim() || tr('Untitled'), items })
    for (const kid of members(node, 12)) walk(kid, depth + 1)
  }
  walk(root, 0)
  return out
}

/* ------------------------------------------------------------ the scan */

/**
 * What is in a workspace, without opening a single presentation.
 *
 * Reading all 3,262 .pro files takes about a second, which is cheap enough to
 * be tempting — but a scan is what runs when somebody points the app at a
 * folder, including the wrong folder, and the counts on screen come from the
 * directory entries either way.
 */
export const scanWorkspace = async (path: string): Promise<ProPresenterScan> => {
  const empty: ProPresenterScan = {
    path,
    ok: false,
    reason: null,
    libraries: [],
    mediaFolders: [],
    playlists: []
  }

  const trimmed = path.trim()
  if (!trimmed) return { ...empty, reason: tr('No folder was chosen.') }

  const here = await exists(trimmed)
  if (here !== 'directory') {
    return {
      ...empty,
      reason: here === 'file' ? tr('That is a file, not a folder.') : tr('That folder is not there.')
    }
  }

  const librariesDir = join(trimmed, LIBRARIES)
  if ((await exists(librariesDir)) !== 'directory') {
    return { ...empty, reason: await wrongFolderReason(trimmed) }
  }

  const libraries: ProPresenterLibraryScan[] = []
  for (const entry of await dirEntries(librariesDir)) {
    if (!entry.directory) continue
    const files = await dirEntries(join(librariesDir, entry.name))
    libraries.push({
      name: entry.name,
      presentations: files.filter((file) => !file.directory && isPresentation(file.name)).length
    })
  }
  libraries.sort((a, b) => a.name.localeCompare(b.name))

  const mediaFolders: ProPresenterMediaScan[] = []
  const mediaDir = join(trimmed, MEDIA)
  for (const entry of await dirEntries(mediaDir)) {
    if (!entry.directory) continue
    const files = await walkFiles(join(mediaDir, entry.name))
    const usable = files.filter((file) => isMediaFile(file.name))
    mediaFolders.push({
      name: entry.name,
      files: files.length,
      bytes: files.reduce((sum, file) => sum + file.bytes, 0),
      media: usable.length,
      mediaBytes: usable.reduce((sum, file) => sum + file.bytes, 0)
    })
  }
  mediaFolders.sort((a, b) => a.name.localeCompare(b.name))

  const playlists: ProPresenterPlaylistScan[] = (await loadPlaylists(trimmed)).map((playlist) => ({
    name: playlist.name,
    items: playlist.items.length
  }))

  return { path: trimmed, ok: true, reason: null, libraries, mediaFolders, playlists }
}

/**
 * Why this folder is not a workspace, said so an operator can fix it.
 *
 * The two wrong folders people actually pick are one level too deep, so those
 * are named rather than being told "no libraries here".
 */
const wrongFolderReason = async (path: string): Promise<string> => {
  const entries = await dirEntries(path)
  if (entries.some((entry) => !entry.directory && entry.name === LIBRARY_INDEX)) {
    return tr('That is the Libraries folder inside a ProPresenter workspace. Choose the folder it sits in.')
  }
  if (entries.some((entry) => !entry.directory && isPresentation(entry.name))) {
    return tr('That is one library inside a ProPresenter workspace. Choose the ProPresenter folder itself.')
  }
  return tr('There is no Libraries folder in {folder}. Choose the ProPresenter folder.', { folder: basename(path) || path })
}

const loadPlaylists = async (workspace: string): Promise<ProPlaylist[]> => {
  try {
    const bytes = await readFile(join(workspace, PLAYLISTS, PLAYLIST_FILE))
    return readPlaylists(new Uint8Array(bytes))
  } catch {
    return []
  }
}

/* -------------------------------------------------------------- the sync */

/**
 * Everything the sync writes through, so it never touches the library's or the
 * media library's files itself and so a test can drive it without Electron.
 */
export interface SyncDeps {
  snapshot: () => Promise<LibrarySnapshot>
  saveItem: (item: ServiceItem) => Promise<ServiceItem>
  saveFolder: (folder: Folder) => Promise<Folder>
  savePlaylist: (playlist: Playlist) => Promise<Playlist>
  /**
   * Copies files into the media library. `internal` is for the pictures a
   * presentation's slides show: kept for the slides and in no media list,
   * where a file already in the library stays what it was (see media.ts).
   * Without it, a media bin the operator chose, which lands in the dock.
   */
  importMedia: (paths: string[], options?: { internal?: boolean }) => Promise<MediaAsset[]>
  saveMediaFolder: (folder: Folder) => Folder
  updateMedia: (id: Id, patch: Partial<MediaAsset>) => void
  flushMedia: () => Promise<void>
  /**
   * Removes the internal pictures among `candidates` that nothing uses any
   * more: the ones a presentation showed before this sync updated it.
   */
  sweepMedia?: (candidates: Id[]) => Promise<number>
  onProgress: (progress: ProPresenterProgress) => void
  /** Polled between files; true stops the sync where it stands. */
  cancelled: () => boolean
}

/**
 * How often progress reaches the renderer.
 *
 * One event per presentation is 3,262 events in the second it takes to read
 * them, which is a frozen window rather than a progress bar. At 120ms the
 * renderer gets about eight a second and every one of them carries a name that
 * has visibly moved. The first and last of each phase are always sent, so a
 * phase never opens or closes on a stale count.
 */
const PROGRESS_MS = 120

class Progress {
  private last = 0

  constructor(private readonly emit: (progress: ProPresenterProgress) => void) {}

  tick(phase: ProPresenterPhase, done: number, total: number, name: string, force = false): void {
    const now = Date.now()
    if (!force && now - this.last < PROGRESS_MS) return
    this.last = now
    this.emit({ phase, done, total, name })
  }
}

/** One presentation, read and turned into what it would be saved as. */
interface Planned {
  key: string
  rev: string
  name: string
  kind: ServiceItem['kind']
  folderName: string
  /** Workspace-relative, lowercased, for matching a playlist entry to it. */
  relPath: string
  slides: Slide[]
}

const relative = (library: string, file: string): string =>
  `${LIBRARIES}/${library}/${file}`.replace(/\\/g, '/')

export const emptyResult = (): ProPresenterSyncResult => ({
  ok: false,
  cancelled: false,
  reason: null,
  itemsCreated: 0,
  itemsUpdated: 0,
  itemsUnchanged: 0,
  slides: 0,
  lines: 0,
  emptyItems: 0,
  unreadable: 0,
  foldersCreated: 0,
  mediaImported: 0,
  mediaBytes: 0,
  mediaSkipped: 0,
  mediaMissing: 0,
  playlistsCreated: 0,
  playlistsUpdated: 0,
  playlistsUnchanged: 0,
  playlistItemsMissing: 0,
  elapsedMs: 0
})

/**
 * Imports the chosen parts of a workspace.
 *
 * Presentations are read first and written afterwards, in that order and for
 * one reason: the library store debounces its writes 200ms after the last
 * change and writes the whole items file each time. Saving as we read yields
 * to the event loop on every `readFile`, so the timer fires all the way
 * through and a first import of the church's Songs library wrote items.json
 * dozens of times. Reading first and then saving in one uninterrupted loop
 * leaves the timer nothing to fire between, and the whole import lands in a
 * single write.
 */
export const syncWorkspace = async (
  workspace: string,
  selection: ProPresenterSelection,
  deps: SyncDeps
): Promise<ProPresenterSyncResult> => {
  const started = Date.now()
  const result = emptyResult()
  const progress = new Progress(deps.onProgress)

  const scan = await scanWorkspace(workspace)
  if (!scan.ok) {
    return { ...result, reason: scan.reason, elapsedMs: Date.now() - started }
  }

  const wanted = new Set(selection.libraries.map((name) => name.toLowerCase()))
  const chosen = scan.libraries.filter((library) => wanted.has(library.name.toLowerCase()))
  const totalPresentations = chosen.reduce((sum, library) => sum + library.presentations, 0)

  /* --------------------------------------------------------- read phase */

  const plan: Planned[] = []
  let read = 0
  if (chosen.length > 0) progress.tick('presentations', 0, totalPresentations, '', true)

  for (const library of chosen) {
    const dir = join(scan.path, LIBRARIES, library.name)
    const kind = kindForLibrary(library.name)
    for (const entry of await dirEntries(dir)) {
      if (entry.directory || !isPresentation(entry.name)) continue
      if (deps.cancelled()) {
        return { ...result, ok: true, cancelled: true, elapsedMs: Date.now() - started }
      }
      read += 1
      let parsed: ParsedPresentation | null = null
      try {
        // A song is read for its words alone; anything else as it was designed.
        parsed = readPresentation(new Uint8Array(await readFile(join(dir, entry.name))), { design: kind !== 'song' })
      } catch (err) {
        log.warn(`propresenter: could not read ${entry.name}`, err)
      }
      if (!parsed) {
        // The church's two files named literally ".pro" land here — an export
        // with an empty title. Counted rather than dropped, because a file the
        // import silently ignored is a file nobody ever goes back and fixes.
        result.unreadable += 1
        progress.tick('presentations', read, totalPresentations, entry.name)
        continue
      }
      /*
       * A song is its words. Anything else keeps the pictures its cues name —
       * an announcement is often nothing but a flyer — see propresenter-slides.
       *
       * Those pictures are the slides' own, not media: 1.0.1 filed them on a
       * shelf named after the library, and the owner found about 150 slides'
       * worth of flyers and countdowns in the dock among the backgrounds the
       * church keeps there. A media bin the operator chooses is what goes
       * there (see syncMedia).
       */
      let slides: Slide[]
      if (kind === 'song') {
        slides = slidesFrom(parsed)
      } else {
        const withMedia = await slidesWithMedia(parsed, scan.path, (paths) => deps.importMedia(paths, { internal: true }))
        slides = withMedia.slides
        result.mediaMissing += withMedia.missing.length
      }
      plan.push({
        key: parsed.uuid || relative(library.name, entry.name),
        rev: revOf(parsed.name, parsed.arrangement, slides, kind !== 'song'),
        name: parsed.name,
        kind,
        folderName: library.name,
        relPath: relative(library.name, entry.name).toLowerCase(),
        slides
      })
      progress.tick('presentations', read, totalPresentations, parsed.name)
    }
  }
  if (chosen.length > 0) progress.tick('presentations', read, totalPresentations, '', true)

  /* -------------------------------------------------------- write phase */

  const snapshot = await deps.snapshot()
  const folders = new Map(snapshot.folders.map((folder) => [folder.name.trim().toLowerCase(), folder]))
  const byOrigin = new Map<string, ServiceItem>()
  for (const item of snapshot.items) {
    const origin = originOf(item)
    if (!origin) continue
    /*
     * A copy made before duplicates dropped the tag carries the same origin:
     * the oldest is the one the sync made. The copy, spliced in after it,
     * used to win, and was put back as ProPresenter has it.
     */
    const had = byOrigin.get(origin.key)
    if (!had || item.createdAt < had.createdAt) byOrigin.set(origin.key, item)
  }

  const folderIds = new Map<string, Id>()
  for (const library of chosen) {
    const existing = folders.get(library.name.trim().toLowerCase())
    if (existing) {
      folderIds.set(library.name, existing.id)
      continue
    }
    const made = await deps.saveFolder({ id: makeId(), name: library.name, parentId: null })
    folders.set(library.name.trim().toLowerCase(), made)
    folderIds.set(library.name, made.id)
    result.foldersCreated += 1
  }

  /** Item id per workspace-relative path, so the playlists can find them. */
  const itemsByPath = new Map<string, Id>()
  const itemsByName = new Map<string, Id>()
  /** Pictures an updated presentation no longer shows: last week's flyers. */
  const dropped: Id[] = []

  for (const planned of plan) {
    const folderId = folderIds.get(planned.folderName) ?? null
    const existing = byOrigin.get(planned.key)
    const tag = originTag(planned.key, planned.rev)

    result.slides += planned.slides.length
    for (const slide of planned.slides) result.lines += slideText(slide).split('\n').length
    if (planned.slides.length === 0) result.emptyItems += 1

    if (existing) {
      itemsByPath.set(planned.relPath, existing.id)
      itemsByName.set(planned.name.toLowerCase(), existing.id)
      // Same presentation, same words, same folder: there is nothing to save,
      // and saving anyway would stamp updatedAt and undo whatever the operator
      // has changed about it since.
      if (existing.tags.includes(tag) && (existing.folderId ?? null) === folderId) {
        result.itemsUnchanged += 1
        continue
      }
      await deps.saveItem({
        ...existing,
        name: planned.name,
        kind: planned.kind,
        slides: planned.slides,
        folderId,
        arrangement: null,
        tags: [...existing.tags.filter((entry) => !parseOriginTag(entry)), tag]
      })
      const shown = itemAssets({ ...existing, slides: planned.slides })
      for (const id of itemAssets(existing)) if (!shown.has(id)) dropped.push(id)
      result.itemsUpdated += 1
      continue
    }

    const made = await deps.saveItem({
      id: makeId(),
      kind: planned.kind,
      name: planned.name,
      color: '#8b9cf5',
      slides: planned.slides,
      arrangement: null,
      folderId,
      tags: [tag],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    itemsByPath.set(planned.relPath, made.id)
    itemsByName.set(planned.name.toLowerCase(), made.id)
    result.itemsCreated += 1
  }

  /* -------------------------------------------------------------- media */

  if (selection.mediaFolders.length > 0 && !deps.cancelled()) {
    await syncMedia(scan, selection, deps, result, progress)
  }

  /* ---------------------------------------------------------- playlists */

  if (selection.playlists && !deps.cancelled()) {
    await syncPlaylists(scan, deps, result, progress, itemsByPath, itemsByName, snapshot.playlists)
  }

  /*
   * The pictures an updated presentation stopped showing are nobody's now,
   * and nothing lists them for anyone to delete: they go, unless something
   * else uses them. Last, after the media bins, which may have brought one
   * into the dock as a file of the church's own.
   */
  if (dropped.length > 0 && deps.sweepMedia) {
    try {
      await deps.sweepMedia(dropped)
    } catch (err) {
      log.warn('propresenter: could not remove the pictures updated presentations stopped showing', err)
    }
  }

  result.ok = true
  result.cancelled = deps.cancelled()
  result.elapsedMs = Date.now() - started
  progress.tick('done', 1, 1, '', true)
  return result
}

/**
 * Copies the chosen media folders in through the media library.
 *
 * `importPaths` names the copy after a hash of its contents, so importing the
 * same file twice is free — but only after it has read the file to hash it,
 * and this workspace holds 18.1 GiB. A second sync would spend minutes reading
 * every byte back off the disk to learn it already had all of them. So a file
 * whose basename and byte count already match something in the media library
 * is not offered a second time. Two different files with the same name and the
 * same exact size is the case that gets away, and it costs one file not
 * imported rather than anything being wrong.
 */
const syncMedia = async (
  scan: ProPresenterScan,
  selection: ProPresenterSelection,
  deps: SyncDeps,
  result: ProPresenterSyncResult,
  progress: Progress
): Promise<void> => {
  const wanted = new Set(selection.mediaFolders.map((name) => name.toLowerCase()))
  const chosen = scan.mediaFolders.filter((folder) => wanted.has(folder.name.toLowerCase()))
  if (chosen.length === 0) return

  const snapshot = await deps.snapshot()
  /*
   * A slide's internal picture of the same name and size is not the church's
   * file yet: the bin's copy is imported, which brings that picture into the
   * dock on the bin's shelf, the slides still showing it.
   */
  const inDock = browsableMedia(snapshot.media)
  const held = new Set(inDock.map((asset) => `${asset.name}\0${asset.size}`))
  // A file the church already has in the dock under another name stays on its own shelf.
  const theirs = new Set(inDock.map((asset) => asset.id))
  const shelves = new Map(
    snapshot.mediaFolders.map((folder) => [folder.name.trim().toLowerCase(), folder])
  )

  const total = chosen.reduce((sum, folder) => sum + folder.media, 0)
  let done = 0
  progress.tick('media', 0, total, '', true)

  for (const folder of chosen) {
    let shelf = shelves.get(folder.name.trim().toLowerCase())
    if (!shelf) {
      shelf = deps.saveMediaFolder({ id: makeId(), name: folder.name, parentId: null })
      shelves.set(folder.name.trim().toLowerCase(), shelf)
    }

    const files = (await walkFiles(join(scan.path, MEDIA, folder.name))).filter((file) =>
      isMediaFile(file.name)
    )
    for (const file of files) {
      if (deps.cancelled()) return
      done += 1
      if (held.has(`${file.name}\0${file.bytes}`)) {
        result.mediaSkipped += 1
        progress.tick('media', done, total, file.name)
        continue
      }
      const [asset] = await deps.importMedia([file.path])
      if (asset) {
        held.add(`${asset.name}\0${asset.size}`)
        if (!theirs.has(asset.id) && (asset.folderId ?? null) !== shelf.id) deps.updateMedia(asset.id, { folderId: shelf.id })
        result.mediaImported += 1
        result.mediaBytes += asset.size
      }
      progress.tick('media', done, total, file.name)
    }
  }

  await deps.flushMedia()
  progress.tick('media', done, total, '', true)
}

/**
 * Rebuilds the church's services from the ProPresenter playlists.
 *
 * A playlist entry points at a presentation by workspace-relative path. 71 of
 * the song files on disk are named in mojibake — UTF-8 bytes a migration
 * re-read as CP437 — and their names in this file are the originals, so the
 * path misses. The presentation's own name is inside the .pro and survived, so
 * a missed path falls back to matching on that before it is counted lost.
 */
const syncPlaylists = async (
  scan: ProPresenterScan,
  deps: SyncDeps,
  result: ProPresenterSyncResult,
  progress: Progress,
  itemsByPath: Map<string, Id>,
  itemsByName: Map<string, Id>,
  existing: Playlist[]
): Promise<void> => {
  const playlists = await loadPlaylists(scan.path)
  if (playlists.length === 0) return

  const byName = new Map(existing.map((playlist) => [playlist.name.trim().toLowerCase(), playlist]))
  progress.tick('playlists', 0, playlists.length, '', true)

  let done = 0
  for (const playlist of playlists) {
    if (deps.cancelled()) return
    done += 1
    const itemIds: Id[] = []
    for (const entry of playlist.items) {
      const id =
        itemsByPath.get(entry.path.replace(/\\/g, '/').toLowerCase()) ??
        itemsByName.get(entry.name.toLowerCase())
      if (id) itemIds.push(id)
      else result.playlistItemsMissing += 1
    }

    /*
     * A playlist that resolved to nothing is not an empty playlist.
     *
     * Every one of the church's eight playlists points into Songs. Bringing
     * playlists in without Songs — or with a library that failed to read —
     * resolves every entry to nothing, and saving that would replace a service
     * order somebody built with a heading and no songs under it.
     */
    if (itemIds.length === 0 && playlist.items.length > 0) {
      progress.tick('playlists', done, playlists.length, playlist.name)
      continue
    }

    const already = byName.get(playlist.name.trim().toLowerCase())
    if (already) {
      const same =
        already.itemIds.length === itemIds.length &&
        already.itemIds.every((id, at) => id === itemIds[at])
      if (same) {
        result.playlistsUnchanged += 1
        progress.tick('playlists', done, playlists.length, playlist.name)
        continue
      }
      await deps.savePlaylist({ ...already, itemIds })
      result.playlistsUpdated += 1
      progress.tick('playlists', done, playlists.length, playlist.name)
      continue
    }

    await deps.savePlaylist({
      id: makeId(),
      name: playlist.name,
      itemIds,
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    result.playlistsCreated += 1
    progress.tick('playlists', done, playlists.length, playlist.name)
  }
  progress.tick('playlists', done, playlists.length, '', true)
}

/* ----------------------------------------------------------- the service */

let running = false
let stopped = false

const mod: ServiceModule = {
  name: 'propresenter-sync',

  register(ctx: ServiceContext): void {
    const depsFor = (): SyncDeps => {
      const library = ctx.services.library
      const media = ctx.services.media
      if (!library || !media) throw new Error(tr('The library is not open yet.'))
      return {
        snapshot: library.snapshot,
        saveItem: library.saveItem,
        saveFolder: library.saveFolder,
        savePlaylist: library.savePlaylist,
        importMedia: media.importPaths,
        saveMediaFolder: media.saveFolder,
        updateMedia: (id, patch) => void media.update(id, patch),
        flushMedia: media.flush,
        sweepMedia: media.sweepInternal,
        onProgress: (progress) => ctx.emit({ type: 'propresenter:progress', progress }),
        cancelled: () => stopped
      }
    }

    ctx.handle('propresenter:scan', async (path) => scanWorkspace(String(path ?? '')))

    ctx.handle('propresenter:pickWorkspace', async () => {
      const ask = openDialogRequest({ directory: true })
      if (process.env.AUTOSERMON_E2E === '1') {
        const stub = e2eOpenDialog(ask)
        return stub.paths[0] ? scanWorkspace(stub.paths[0]) : null
      }
      const win = ctx.mainWindow()
      const chosen = win
        ? await dialog.showOpenDialog(win, { properties: ask.properties, title: ask.title, ...BOOKMARKED })
        : await dialog.showOpenDialog({ properties: ask.properties, title: ask.title, ...BOOKMARKED })
      keepAccess(chosen.filePaths, chosen.bookmarks)
      const path = chosen.canceled ? '' : (chosen.filePaths[0] ?? '')
      if (!path) return null
      return scanWorkspace(path)
    })

    ctx.handle('propresenter:sync', async (path, selection) => {
      if (running) {
        return { ...emptyResult(), reason: tr('A ProPresenter import is already running.') }
      }
      running = true
      stopped = false
      try {
        const result = await syncWorkspace(String(path ?? ''), coerceSelection(selection), depsFor())
        log.info(
          `propresenter: ${result.itemsCreated} created, ${result.itemsUpdated} updated, ` +
            `${result.itemsUnchanged} unchanged, ${result.mediaImported} media, ${result.elapsedMs}ms`
        )
        return result
      } finally {
        running = false
      }
    })

    ctx.handle('propresenter:cancelSync', async () => {
      stopped = true
    })
  },

  dispose(): void {
    stopped = true
  }
}

/** The selection arrives from the renderer, so it can be anything at all. */
const coerceSelection = (value: unknown): ProPresenterSelection => {
  const raw = (value ?? {}) as Record<string, unknown>
  const names = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string') : []
  return {
    libraries: names(raw.libraries),
    mediaFolders: names(raw.mediaFolders),
    playlists: raw.playlists === true
  }
}

export default mod
