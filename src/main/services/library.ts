/**
 * The library store — the on-disk home for everything the operator creates.
 *
 * One JSON file per collection lives under `paths.library`. Everything is held
 * in memory for the life of the process and written back atomically on a short
 * debounce, so a Sunday-morning crash mid-write can never leave a church with a
 * half-written `items.json`; item saves are journaled beside it, and it is
 * written whole now and then (LibraryStore.writeItems). Deletes are soft: an
 * item goes to `trash.json` with a stamp and is purged once
 * `settings.recovery.retentionDays` has passed.
 *
 * This module also owns the document surface (`doc:*`): export, import, slide
 * image rendering and whole-library backup/restore. The container format and
 * every foreign parser live in `formats.ts` / `importers.ts`; nothing here
 * re-implements them.
 */
import { pageLanguage, tr, trn } from '../../shared/i18n'
import { fixed, inBytes } from '../../shared/units'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { app, dialog } from 'electron'
import {
  CANVAS,
  PRESET_BACKGROUNDS,
  builtInTemplates,
  builtInThemes,
  defaultStageLayouts,
  gradientBg,
  makeId,
  noFill,
  HIGHLIGHT_COLOR,
  sampleSermonName,
  SHIPPED_FILLS,
  sampleSchedule,
  sampleSermonSlides,
  textSlide,
  timerSlide
} from '@shared/defaults'
import { sizeFactor, sizeOf } from '@shared/sizes'
import { setHeavy, textLanguage, wordBreak } from '@shared/typesetting'
import { TEXT_NAMES, freeName } from '@shared/text-slots'
import type {
  ImportResult,
  LibraryLooks,
  LibraryParts,
  LibrarySnapshot,
  OpenDialogResult,
  SaveDialogResult
} from '@shared/ipc'
import type { LibraryCollection } from '@shared/types'
import { SCHEDULE_VERSION, segmentSings } from '@shared/types'
import { copyName } from '@shared/copy-name'
import { folded } from '@shared/words'
import { presentationCount } from '@shared/running-order'
import type {
  AppTimer,
  AutoSermonDocKind,
  Background,
  DisplayLayout,
  Folder,
  Id,
  ItemKind,
  Layer,
  Macro,
  MacroCollection,
  MediaAsset,
  Message,
  MessageTheme,
  Playlist,
  PlaylistFolder,
  Prop,
  Schedule,
  ServiceItem,
  Settings,
  Slide,
  SlideCanvas,
  StageLayout,
  TextStyle,
  TextTemplate,
  Theme,
  ThemeCategory,
  TimerFormat
} from '@shared/types'
import { PROPS_ADDED_IN, PROPS_RENAMED, sampleProps } from '@shared/props'
import { DEFAULT_MACRO_COLLECTION, coerceMacro, coerceMacroCollection, settleMacroCollections } from '@shared/macros'
import { SESSION_TIMER_ID, coerceAppTimer, freeTimerName, newTimerId, sessionTimerFrom, sessionTimerName, timerIdOf } from '@shared/timers'
import { inOtherWords } from '@shared/starter-words'
import { withTimerRenamed } from '@shared/messages'
import { MESSAGE_THEMES_ADDED_IN, sampleMessageThemes, sampleMessages } from '@shared/messages'
import { BLUR_BLEED, backgroundSizeOf, blurRadius, cropTransform, layeredFit, objectFitOf } from '@shared/media-fit'
import { boxFill } from '@shared/box-fill'
import { htmlLayerShadowMarkup } from '@shared/html-layer'
import { isGradientFill, isPolygonShape, polygonClip, polygonPoints } from '@shared/shape-geometry'
import { qrSvg } from '@shared/qr'
import { IMPORT_FILTERS, isPowerPointImport, isTextFile } from '@shared/import-files'
import { kindOf } from '@shared/lyrics'
import { BOOKMARKED, keepAccess } from '../app-store'
import type { ServiceContext, ServiceModule } from '../context'
import { log } from '../log'
import {
  DOC_EXTENSIONS,
  DOC_LABELS,
  DocumentError,
  FOREIGN_EXTENSIONS,
  PRESENTATION_EXTENSIONS,
  type AssetBundleSource,
  type BackupPayload,
  type DocumentAsset,
  type ImportContext,
  type ReadDocumentResult,
  coerceFolder,
  coercePlaylistFolder,
  coerceItem,
  coerceLayout,
  coerceMessage,
  coerceMessageTheme,
  coercePlaylist,
  coerceProp,
  coerceSchedule,
  coerceStageLayout,
  coerceTemplate,
  coerceTheme,
  coerceThemeCategory,
  collectItemAssets,
  collectThemeAssets,
  createRemap,
  extOf,
  isRecord,
  kindForFile,
  JournalWriter,
  type JournalRead,
  originKeys,
  readDocument,
  readJournal,
  readJsonFile,
  reidFolders,
  reidItems,
  reidLayout,
  reidPlaylist,
  reidSchedule,
  reidTemplate,
  reidThemes,
  relinkItems,
  withoutOrigin,
  writeDocument,
  writeRecordsAtomic
} from './formats'
import { importForeignFile, slidesFromText, type ForeignImport } from './importers'
import { hasPowerPoint } from './docs/pptx-office'
import { runTemplateScript } from './template-sandbox'
import { buildSlides, scriptureSourceFrom, slidesFromTemplate, toDrafts, type SlideDraft } from './text-templates'
import { themedItem } from '@shared/theming'
import { docxText } from './docs/docx-text'
import { pdfText } from './docs/pdf-text'
import { buildService, type SourceDocument } from './docs/service-build'
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, OffscreenRenderer, VIDEO_EXTENSIONS, mediaStore, type MediaStore } from './media'
import { GRAB_TITLE } from './media-previews'
import { assetsInUse, itemAssets, powerPointOnly, type AssetHolders } from './media-use'
import { retireBuiltIns, settleSamples } from './retired-builtins'
import { mergeLayouts } from './layouts-to-themes'
import { SCRIPTURE_THEME_IDS, builtInScriptureThemes, layoutTheme } from '@shared/scripture-themes'
import {
  MY_THEMES_CATEGORY_ID,
  NOTES_CATEGORY_ID,
  SCRIPTURE_CATEGORY_ID,
  builtInCategories,
  cleanCategoryName,
  freeCategoryName,
  isFixedCategory,
  withFixed
} from '@shared/theme-categories'
import { appVersion } from '../version'

/* --------------------------------------------------------------- tunables */

/** Collapse a burst of edits into one write; the editor autosaves per keystroke. */
const WRITE_DEBOUNCE_MS = 200
/** Saves of items since items.json was last written whole, beside it (formats.ts readJournal). */
const ITEMS_JOURNAL = 'items.journal'
/** Past this the next save writes items.json whole and starts the journal again: a launch replays all of it. */
const JOURNAL_LIMIT_BYTES = 8_000_000
/** A save of more items than this (an import) writes items.json whole rather than journal them. */
const JOURNAL_MAX_ITEMS = 200
/** Quiet this long after a journaled save, items.json is written whole and the journal goes. */
const JOURNAL_IDLE_MS = 120_000
/*
 * Slide images are exported at the slide's own size, and Pro doubles it.
 *
 * "HD slide images" was sold as a Pro difference while every plan exported the
 * same 1920x1080 — the label described nothing. It is a real difference now:
 * everyone gets full HD, and Pro gets 4K, which is what a church actually
 * wants when a slide goes into a printed order of service or a video edit.
 */
const EXPORT_WIDTH = CANVAS.width
const EXPORT_HEIGHT = CANVAS.height
const EXPORT_SCALE_HD = 2
/** The longest side a slide is doubled to: a wall of a slide is large enough as it is, and a picture past this is more than a page can draw. */
const EXPORT_SIDE_MAX = 7680
/** How long a slide's pictures may take to load and decode before the image is taken without the rest. */
const SLIDE_PICTURES_WAIT_MS = 10_000
/** How long one slide image may take in all; past it the slide is drawn again without its pictures. */
const SLIDE_RENDER_TIMEOUT_MS = 15_000
/** `doc:readTextFile` is for lyrics and notes, not for opening a database. */
const MAX_TEXT_BYTES = 24_000_000
/** Cap on `library:search` results — the palette shows far fewer than this. */
const SEARCH_LIMIT = 60

const DAY_MS = 86_400_000

/* ------------------------------------------------------------- collections */

type CollectionName =
  | 'items'
  | 'playlists'
  | 'folders'
  | 'themes'
  | 'themeCategories'
  | 'templates'
  | 'schedules'
  | 'props'
  | 'messages'
  | 'messageThemes'
  | 'stageLayouts'
  | 'macros'
  | 'macroCollections'
  | 'timers'
  | 'playlistFolders'
  | 'trash'

const COLLECTION_FILES: Record<CollectionName, string> = {
  items: 'items.json',
  playlists: 'playlists.json',
  folders: 'folders.json',
  themes: 'themes.json',
  themeCategories: 'theme-categories.json',
  templates: 'templates.json',
  schedules: 'schedules.json',
  props: 'props.json',
  messages: 'messages.json',
  messageThemes: 'message-themes.json',
  stageLayouts: 'stage-layouts.json',
  macros: 'macros.json',
  macroCollections: 'macro-collections.json',
  timers: 'timers.json',
  playlistFolders: 'playlist-folders.json',
  trash: 'trash.json'
}

/** Each collection as the operator knows it, for the toasts that name one. */
const COLLECTION_LABELS: Record<CollectionName, string> = {
  get items() { return tr('library items') },
  get playlists() { return tr('playlists') },
  get folders() { return tr('folders') },
  get themes() { return tr('themes') },
  get themeCategories() { return tr('theme categories') },
  get templates() { return tr('templates') },
  get schedules() { return tr('schedules') },
  get props() { return tr('props') },
  get messages() { return tr('messages') },
  get messageThemes() { return tr('message themes') },
  get stageLayouts() { return tr('stage layouts') },
  get macros() { return tr('macros') },
  get macroCollections() { return tr('macro collections') },
  get timers() { return tr('timers') },
  get playlistFolders() { return tr('playlist folders') },
  get trash() { return tr('deleted items') }
}

const COLLECTION_VERSION = 1

/**
 * Collections whose files have moved on a version.
 *
 * A file written before one gets the built-ins that now ship with no fill
 * cleared, once (see load() and SHIPPED_FILLS): themes and scripture layouts
 * at 2, AI notes layouts at 3. Once, because a church that later picks the old
 * fill again has chosen it. Themes at 3 and layouts at 4 lose the built-ins
 * that no longer ship (RETIRED_IN). Props and message themes at 2 are given
 * the samples added since (PROPS_ADDED_IN, MESSAGE_THEMES_ADDED_IN). Stage
 * layouts start at 1, named so the first change to them has a number to move
 * on from. Themes at 4 give the built-ins the Title box they now ship with,
 * and items at 3 give their text boxes the names a theme matches them by
 * (NAMED_IN, shared/text-slots.ts). Themes at 5 take in the scripture and AI
 * notes layouts, which were a collection of their own (layouts.json, last
 * at 4) and are themes now (LAYOUTS_MERGED_IN). Timers at 2 hold the Session
 * timer, which was not one of them before.
 */
const COLLECTION_VERSIONS: Partial<Record<CollectionName, number>> = {
  themes: 5,
  items: 3,
  stageLayouts: 1,
  props: 2,
  messageThemes: 2,
  timers: 2
}

/**
 * The versions that retired the built-in themes and layouts that no longer
 * ship: the old starters, and the ones named after a screen
 * (retired-builtins.ts).
 */
const RETIRED_IN = { themes: 3, layouts: 4 } as const

/**
 * The themes version that took in the scripture and AI notes layouts, each a
 * theme with the same id from then on (layouts-to-themes.ts). Their file is
 * read once more, on the first launch after, and left where it is for a
 * build from before.
 */
const LAYOUTS_MERGED_IN = 5
/** Where the layouts were kept until then. */
const LEGACY_LAYOUTS_FILE = 'layouts.json'

/**
 * The versions that named text boxes for themes to find (shared/text-slots.ts):
 * built-in themes given their Title box, and items' boxes the names Text,
 * Text 2… in place of their first line, which is what they were called.
 */
const NAMED_IN = { themes: 4, items: 3 } as const

/** The name a text box was given when it was made: its first line (defaults.ts textSlide, before 1.0.2). */
const firstLineName = (text: string): string => text.split('\n')[0]?.slice(0, 40) ?? ''

/**
 * A slide's text boxes named as a theme finds them: each still called by its
 * own first line, as every made box was, becomes Text, Text 2… A name anybody
 * chose is left alone; so is a box whose words changed after it was named.
 */
export const nameTextBoxes = (slide: Slide): Slide | null => {
  const taken = slide.layers.filter((l) => !(l.kind === 'text' && l.name && l.name === firstLineName(l.text))).map((l) => l.name)
  let changed = false
  const layers = slide.layers.map((l) => {
    if (l.kind !== 'text' || !l.name || l.name !== firstLineName(l.text)) return l
    const name = freeName(TEXT_NAMES.text, taken)
    taken.push(name)
    if (name === l.name) return l
    changed = true
    return { ...l, name }
  })
  return changed ? { ...slide, layers } : null
}

/** The blue gradient every slide made without a theme wore until 1.0.2 (defaults.ts textSlide). */
const OLD_SLIDE_FILL: Background = gradientBg(PRESET_BACKGROUNDS[0])
const versionOf = (name: CollectionName): number => COLLECTION_VERSIONS[name] ?? COLLECTION_VERSION

/** The same fill as one that shipped: nothing picked, dimmed or pointed at a file since. */
const sameFill = (a: Background, b: Background): boolean =>
  a.type === b.type && (a.value ?? '') === (b.value ?? '') && !a.assetId && !a.dim

/**
 * A soft-deleted item, playlist, schedule or folder, kept whole so a restore
 * is lossless. Exactly one of `item`, `playlist`, `schedule` and `folder` is set.
 */
interface TrashEntry {
  id: Id
  /**
   * The item's own kind ('song', 'presentation', …), or 'playlist' or
   * 'schedule', so recovery can label it.
   */
  kind: string
  name: string
  deletedAt: number
  /** Slide count, denormalised for the recovery list; 0 for a playlist or schedule. */
  slides: number
  item?: ServiceItem
  playlist?: Playlist
  schedule?: Schedule
  /** A folder with the folders and items in it, the first folder the one deleted. */
  folder?: TrashedFolder
  /** Playlists the item belonged to, so restoring puts it back in the service. */
  playlistIds: Id[]
}

interface TrashedFolder {
  folders: Folder[]
  items: Array<{ item: ServiceItem; places: ItemPlace[] }>
}

/**
 * Where a deleted folder's item stood in a playlist, so a restore puts it
 * back there and not at the end. No index (an entry written before there was
 * one) goes back at the end.
 */
interface ItemPlace {
  playlistId: Id
  index?: number
}

/* ------------------------------------------------------------- tiny utils */

const nowStamp = (): number => Date.now()

const isE2E = (): boolean => process.env.AUTOSERMON_E2E === '1'

/** A spec's answer to a file picker: JSON paths in the environment, none meaning "cancelled". */
const e2ePickedPaths = (): string[] => {
  try {
    const stub = JSON.parse(process.env.AUTOSERMON_E2E_OPEN_PATHS ?? '[]') as unknown
    return Array.isArray(stub) ? stub.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

/** Deterministic output root used instead of an OS dialog under test. */
const e2eDir = (): string => join(tmpdir(), 'autosermon-e2e-out')

/** What a spec answers an open-file dialog with: JSON paths in AUTOSERMON_E2E_OPEN_PATHS, and none is a cancel. */
const e2eOpenPaths = (): string[] => {
  try {
    const stub = JSON.parse(process.env.AUTOSERMON_E2E_OPEN_PATHS ?? '[]') as unknown
    return Array.isArray(stub) ? stub.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

const dateStamp = (): string => new Date().toISOString().slice(0, 10)

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Filesystem-safe, human-readable file name fragment. */
const safeFileName = (name: string, fallback = 'AutoSermon'): string => {
  const cleaned = name
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return cleaned || fallback
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

const recordsOf = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value
  if (isRecord(value) && Array.isArray(value.records)) return value.records
  return []
}

/**
 * Items as items.json holds them with its journal's saves made over them, in
 * order: each line's `put` items replace theirs by id (a new one goes on the
 * end), and its `order`, when the order changed, is the library's ids in
 * order, an item missing from it deleted.
 */
export const replayItems = (records: ServiceItem[], entries: Record<string, unknown>[]): ServiceItem[] => {
  const byId = new Map(records.map((item) => [item.id, item]))
  let order = records.map((item) => item.id)
  for (const entry of entries) {
    if (Array.isArray(entry.put)) {
      for (const raw of entry.put) {
        const item = coerceItem(raw)
        if (!item) continue
        if (!byId.has(item.id)) order.push(item.id)
        byId.set(item.id, item)
      }
    }
    if (Array.isArray(entry.order)) order = entry.order.filter((id): id is Id => typeof id === 'string')
  }
  const out: ServiceItem[] = []
  const seen = new Set<Id>()
  for (const id of order) {
    const item = byId.get(id)
    if (!item || seen.has(id)) continue
    seen.add(id)
    out.push(item)
  }
  return out
}

const sameIds = (a: readonly Id[], b: readonly Id[]): boolean => a.length === b.length && a.every((id, i) => id === b[i])

const upsert = <T extends { id: Id }>(list: T[], record: T): T => {
  const at = list.findIndex((entry) => entry.id === record.id)
  if (at >= 0) list[at] = record
  else list.push(record)
  return record
}

const removeById = <T extends { id: Id }>(list: T[], id: Id): T | null => {
  const at = list.findIndex((entry) => entry.id === id)
  if (at < 0) return null
  return list.splice(at, 1)[0] ?? null
}

/** Every text layer's copy, joined — the searchable body of a slide. */
const slideText = (slide: Slide): string => {
  const parts: string[] = []
  if (slide.title) parts.push(slide.title)
  for (const layer of slide.layers) {
    if (layer.kind === 'text' && layer.text.trim()) parts.push(layer.text)
  }
  return parts.join('\n')
}

const firstLine = (text: string, max = 70): string => {
  const line = text.split('\n').find((l) => l.trim().length > 0)?.trim() ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/* ---------------------------------------------------------------- seeding */

const HYMN_LINES: Array<[string, string]> = [
  ['Verse 1', 'Amazing grace, how sweet the sound\nThat saved a wretch like me'],
  ['Verse 1', 'I once was lost, but now am found\nWas blind, but now I see'],
  ['Verse 2', "'Twas grace that taught my heart to fear\nAnd grace my fears relieved"],
  ['Verse 2', 'How precious did that grace appear\nThe hour I first believed'],
  ['Chorus', "My chains are gone, I've been set free\nMy God, my Savior has ransomed me"],
  ['Chorus', 'And like a flood His mercy reigns\nUnending love, amazing grace']
]

/** A slide that paints nothing of its own, so the media layer shows through. */
const NO_FILL: Background = { type: 'none', value: '' }

const newItem =(over: Partial<ServiceItem> & Pick<ServiceItem, 'name' | 'kind' | 'slides'>): ServiceItem => {
  const at = nowStamp()
  return {
    id: makeId(),
    color: '#8b9cf5',
    themeId: null,
    arrangement: null,
    folderId: null,
    tags: [],
    createdAt: at,
    updatedAt: at,
    ...over
  }
}

/**
 * The folders a library always has.
 *
 * A folder is the entry point, not an optional tidy-up: every item lives in
 * one, so "where does this go?" has an answer before anything is created and
 * the Library tab is never a flat pile that grows for a year. These four
 * cover what the app can make; the operator adds their own beside them.
 */
export const DEFAULT_FOLDERS: Array<{ name: string; kinds: ItemKind[] }> = [
  { name: 'Songs', kinds: ['song'] },
  { name: 'Presentations', kinds: ['presentation'] },
  { name: 'Scripture', kinds: ['scripture'] },
  { name: 'Service assets', kinds: ['assets', 'media'] }
]

const seedFolders = (): Folder[] =>
  DEFAULT_FOLDERS.map((f) => ({ id: makeId(), name: f.name, parentId: null }))

/** The folder a kind belongs in, by name, for seeding and for migration. */
export const folderNameForKind = (kind: ItemKind): string =>
  DEFAULT_FOLDERS.find((f) => f.kinds.includes(kind))?.name ?? 'Presentations'

/** An item with its kind as its words have it now (lyrics.ts). */
const kindTold = (item: ServiceItem, folders: readonly Folder[]): ServiceItem => {
  const { kindFrom: _before, ...rest } = item
  return { ...rest, ...kindOf(item, folders) }
}

/**
 * The four items a brand-new library opens with.
 *
 * Slides that are spoken over carry notes, as a church's own would: what the
 * host or preacher says while the slide is up. The song carries none — a song
 * is followed by its lyrics, and notes on it would only be read in their place.
 */
const seedItems = (folders: Folder[]): ServiceItem[] => {
  const into = (kind: ItemKind): Id | null =>
    folders.find((f) => f.name === folderNameForKind(kind))?.id ?? null
  const assets = newItem({
    kind: 'assets',
    name: tr('Service Assets'),
    folderId: into('assets'),
    color: '#e5484d',
    slides: [
      /*
       * No fill on the seeded slides.
       *
       * They are what a church looks at on its first Sunday, and the output
       * has a media layer underneath: a slide that paints its own gradient
       * would hide whatever background the operator has just sent. Text on no
       * fill sits on the media if there is any, and on black if there is not.
       */
      textSlide(tr('Welcome to Church'), {
        title: tr('Welcome'),
        background: NO_FILL,
        notes:
          tr('Good morning, everyone, and welcome. We are so glad you are here with us today. If this is your first time with us, you are very welcome. Please stay after the service so we can meet you.')
      }),
      timerSlide({
        notes:
          tr('We will be starting in just a few minutes. Please find a seat, switch your phone to silent, and take a moment to get ready to worship.')
      }),
      textSlide(tr('Thank you for joining us'), {
        title: tr('Thank you'),
        background: NO_FILL,
        notes:
          tr('Thank you for joining us today. Go in peace, have a blessed week, and we look forward to seeing you again next Sunday.')
      })
    ]
  })

  const grace = newItem({
    kind: 'song',
    name: 'Amazing Grace',
    folderId: into('song'),
    color: '#e5484d',
    artist: 'John Newton',
    slides: HYMN_LINES.map(([group, text]) =>
      textSlide(text, { group, background: NO_FILL })
    )
  })

  const sermon = newItem({
    kind: 'presentation',
    name: sampleSermonName(),
    folderId: into('presentation'),
    color: '#8b9cf5',
    slides: sampleSermonSlides()
  })

  const blank = newItem({
    kind: 'presentation',
    name: tr('Untitled presentation'),
    folderId: into('presentation'),
    color: '#8b9cf5',
    slides: [textSlide('', { background: NO_FILL })]
  })

  return [assets, grace, sermon, blank]
}

/**
 * Points the sample schedule's sermon at the sample sermon, so running the
 * sample service shows the deck following the preacher.
 */
const linkSampleSermon = (schedule: Schedule, items: ServiceItem[]): Schedule => {
  const sermon = items.find((item) => item.name === sampleSermonName() && item.kind === 'presentation')
  if (!sermon) return schedule
  return {
    ...schedule,
    sessions: schedule.sessions.map((session) =>
      session.kind === 'word' && !session.presentationId ? { ...session, presentationId: sermon.id } : session
    )
  }
}

/**
 * Points the sample schedule's singing at the sample playlist. Auto follows
 * songs only from a list the order of service names, so a first run would
 * otherwise sing Amazing Grace with nothing going up.
 */
const linkSamplePlaylist = (schedule: Schedule, playlist: Playlist): Schedule => ({
  ...schedule,
  sessions: schedule.sessions.map((session) =>
    segmentSings(session.kind) && !session.playlistId ? { ...session, playlistId: playlist.id } : session
  )
})

const seedPlaylist = (items: ServiceItem[]): Playlist => {
  const at = nowStamp()
  return {
    id: makeId(),
    name: tr('Sample Service'),
    itemIds: items.map((item) => item.id),
    date: dateStamp(),
    createdAt: at,
    updatedAt: at
  }
}

/**
 * Everything a library starts with, in the language the app is in now: what
 * the app wrote there itself, to be put in another when that changes.
 */
export const starterLibrary = () => ({
  themes: [...builtInThemes(), ...builtInScriptureThemes()],
  templates: builtInTemplates(),
  themeCategories: builtInCategories(),
  schedules: [sampleSchedule()],
  props: sampleProps(),
  messages: sampleMessages(),
  messageThemes: sampleMessageThemes(),
  stageLayouts: defaultStageLayouts(),
  macroCollections: [{ ...DEFAULT_MACRO_COLLECTION }],
  timers: [{ id: SESSION_TIMER_ID, name: sessionTimerName() }],
  /** Made under a new id each time, so they are known by their names. */
  items: seedItems([]),
  playlists: [seedPlaylist([])]
})
export type StarterLibrary = ReturnType<typeof starterLibrary>

/* ------------------------------------------------------------ search index */

interface SearchHit {
  id: Id
  kind: string
  title: string
  sub: string
  color: string
  slideIndex?: number
  /** A session's schedule: its `id` is the session's own. */
  scheduleId?: Id
  /** An item found by its words rather than its name: the line that matched, on slideIndex. */
  match?: string
}

interface SearchEntry extends SearchHit {
  /** The name, lower case and without accents, as what is typed is compared. */
  titleKey: string
  /** The second line, the same. */
  subKey: string
  /** The body (slide copy, artist, session names…), the same. */
  bodyKey: string
  /** Nudges whole records above individual slides at equal text relevance. */
  boost: number
}

const FIELD_WEIGHTS = { title: 100, body: 42, sub: 18 } as const

const isWordStart = (field: string, at: number): boolean => {
  if (at === 0) return true
  const prev = field.charAt(at - 1)
  return /[\s\-–—:,.;()[\]"'/]/.test(prev)
}

/** How well one token matches one field. 0 means "not present". */
const scoreField = (field: string, token: string, weight: number): number => {
  if (!field) return 0
  const at = field.indexOf(token)
  if (at < 0) return 0
  let score = weight
  if (field === token) score += weight * 3
  else if (at === 0) score += weight * 2
  else if (isWordStart(field, at)) score += weight
  // Earlier matches read as more relevant than ones buried in a paragraph.
  score += ((Math.max(0, 60 - at) / 60) * weight) / 5
  return score
}

const scoreEntry = (entry: SearchEntry, tokens: string[]): number => {
  let total = entry.boost
  for (const token of tokens) {
    const best = Math.max(
      scoreField(entry.titleKey, token, FIELD_WEIGHTS.title),
      scoreField(entry.bodyKey, token, FIELD_WEIGHTS.body),
      scoreField(entry.subKey, token, FIELD_WEIGHTS.sub)
    )
    // Every token has to land somewhere, otherwise this is not a match.
    if (best === 0) return 0
    total += best
  }
  return total
}

/* ------------------------------------------------------ slide PNG renderer */

/**
 * Single quotes throughout: these strings land inside a double-quoted HTML
 * `style` attribute, and a stray double quote would close it and silently drop
 * every declaration after it.
 */
const RENDER_FALLBACK_FONTS = "ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif"

const esc = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** Strip anything that could break out of a style attribute. */
const cssSafe = (value: unknown): string => String(value ?? '').replace(/[<>;{}"']/g, '')

const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

/**
 * The nearest face most computers have to each slide font the app brings
 * with it, for a page that cannot load the app's own (the LAN display's ff()
 * does the same), so a slide in Anton is not drawn in the system's sans.
 */
const NEAR_FONTS: Record<string, string> = {
  anton: "Impact,Haettenschweiler,'Arial Narrow Bold',sans-serif",
  'playfair display': "Georgia,'Times New Roman',serif",
  georgia: 'serif',
  'times new roman': 'serif',
  'geist mono': 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
  'courier new': 'monospace'
}

const fontStack = (family: string): string => {
  const clean = family.replace(/[^0-9A-Za-z ._\-\u00a0-\uffff]/g, '').trim()
  const near = Object.hasOwn(NEAR_FONTS, clean.toLowerCase()) ? NEAR_FONTS[clean.toLowerCase()] : RENDER_FALLBACK_FONTS
  return `${clean ? `'${clean}',` : ''}${near}`
}

const V_ALIGN: Record<string, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }

/** A URL inside CSS url('…') in a double-quoted attribute: nothing in it can close either. */
const cssUrl = (src: string): string =>
  src.replace(/['"()\s\\<>]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`)

/**
 * A picture in Scale + Blur or Custom Fit, filling the positioned box it is
 * put in. The picture is a CSS custom property, so the blur's two copies share
 * one data URI rather than embedding the file twice.
 */
const layeredPictureHtml = (src: string, fit: 'blur' | 'custom', crop: unknown, width: number, height: number): string => {
  const box = `--pic:url('${cssUrl(src)}');position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden`
  const fill =
    'position:absolute;left:0;top:0;width:100%;height:100%;' +
    'background-image:var(--pic);background-position:center;background-repeat:no-repeat;'
  if (fit === 'custom') {
    return `<div style="${box}"><div style="${fill}background-size:contain;transform:${cropTransform(crop)}"></div></div>`
  }
  return (
    `<div style="${box}">` +
    `<div style="${fill}background-size:cover;filter:blur(${blurRadius(width, height)}px);transform:scale(${BLUR_BLEED})"></div>` +
    `<div style="${fill}background-size:contain"></div></div>`
  )
}

const boxCss = (layer: Layer): string =>
  `left:${num(layer.rect.x, 0)}px;top:${num(layer.rect.y, 0)}px;` +
  `width:${num(layer.rect.w, EXPORT_WIDTH)}px;height:${num(layer.rect.h, EXPORT_HEIGHT)}px;` +
  `opacity:${num(layer.opacity, 1)};transform:rotate(${num(layer.rotation, 0)}deg);` +
  (layer.shadow
    ? `filter:drop-shadow(${num(layer.shadow.x, 0)}px ${num(layer.shadow.y, 0)}px ${Math.max(0, num(layer.shadow.blur, 0))}px ${cssSafe(layer.shadow.color) || 'rgba(0,0,0,.5)'});`
    : '')

/** A border over a picture, video or camera, inside its box and round its corners. */
const frameStrokeHtml = (stroke: { width: number; color: string } | null | undefined, radius: number): string =>
  stroke && num(stroke.width, 0) > 0
    ? `<div style="position:absolute;inset:0;border:${num(stroke.width, 0)}px solid ${cssSafe(stroke.color) || '#fff'};border-radius:${radius}px"></div>`
    : ''

const textCss = (style: TextStyle): string => {
  let out = `justify-content:${V_ALIGN[style.verticalAlign] ?? 'center'};`
  out += `font-family:${fontStack(style.fontFamily)};font-weight:${num(style.fontWeight, 600)};`
  if (style.italic) out += 'font-style:italic;'
  const decorations: string[] = []
  if (style.underline) decorations.push('underline')
  if (style.strikethrough) decorations.push('line-through')
  if (decorations.length) out += `text-decoration:${decorations.join(' ')};`
  out += `color:${cssSafe(style.color) || '#ffffff'};`
  out += `text-align:${cssSafe(style.align) || 'center'};`
  out += `line-height:${num(style.lineHeight, 1.2)};`
  // In ems, as the editor sets it and the slide renderer draws it (textCss.ts).
  out += `letter-spacing:${num(style.letterSpacing, 0)}em;`
  out += `text-transform:${cssSafe(style.textTransform) || 'none'};`
  out += `padding:${Math.max(0, num(style.padding, 0))}px;`
  // The fill at its Box opacity, square cornered: what the slide renderer draws (box-fill.ts).
  const fill = boxFill(style)
  if (fill) out += `background:${cssSafe(fill)};`
  if (style.stroke && num(style.stroke.width, 0) > 0) {
    out += `-webkit-text-stroke:${num(style.stroke.width, 0)}px ${cssSafe(style.stroke.color) || '#000'};`
  }
  if (style.shadow) {
    out +=
      `text-shadow:${num(style.shadow.x, 0)}px ${num(style.shadow.y, 0)}px ` +
      `${num(style.shadow.blur, 0)}px ${cssSafe(style.shadow.color) || 'rgba(0,0,0,.6)'};`
  }
  return out
}

/** Autofit bounds, mirroring the projection renderer so exports match the screen. */
const fitMeta = (style: TextStyle, page: SlideCanvas): { fit: boolean; max: number; start: number } => {
  const size = style.fontSize
  const mode = style.autofit
  // Words with no size of their own start as large for their page as on the usual one.
  const k = sizeFactor(CANVAS, page)
  if (size === null) return { fit: true, max: (mode === 'off' ? 96 : 260) * k, start: 96 * k }
  if (mode === 'off') return { fit: false, max: size, start: size }
  return { fit: true, max: mode === 'both' ? Math.max(size, size * 2.2) : size, start: size }
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Render one line with the layer's highlight phrases picked out. */
const markedLine = (line: string, phrases: string[], color: string): string => {
  const wanted = phrases.filter((p) => p.trim().length > 0).sort((a, b) => b.length - a.length)
  if (wanted.length === 0) return esc(line)
  const pattern = new RegExp(`(${wanted.map(escapeRegex).join('|')})`, 'g')
  let out = ''
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(line)) !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1
      continue
    }
    out += esc(line.slice(last, match.index))
    out += `<i style="font-style:inherit;color:${cssSafe(color) || HIGHLIGHT_COLOR}">${esc(match[0])}</i>`
    last = match.index + match[0].length
  }
  return out + esc(line.slice(last))
}

const textBody = (text: string, phrases: string[], style: TextStyle): string => {
  const lines = text.split('\n')
  if (style.list === 'bullet' || style.list === 'number') {
    const tag = style.list === 'bullet' ? 'ul' : 'ol'
    const items = lines
      .map((line) => `<li>${markedLine(line, phrases, style.highlightColor)}</li>`)
      .join('')
    return `<${tag} style="margin:0;padding-left:1.3em;text-align:left">${items}</${tag}>`
  }
  return lines.map((line) => markedLine(line, phrases, style.highlightColor)).join('<br>')
}

const staticClock = (format: TimerFormat): string => (format === 'hms' ? '00:00:00' : format === 's' ? '0' : '00:00')

/** Media a slide needs, resolved to inline data URIs (nothing else loads offline). */
type AssetUrls = Map<Id, string>

const mediaUrl = (assetId: Id | null | undefined, url: string | null | undefined, assets: AssetUrls): string => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) return url
  if (!assetId) return ''
  return assets.get(assetId) ?? ''
}

const layerHtml = (layer: Layer, assets: AssetUrls, page: SlideCanvas): string => {
  if (!layer.visible) return ''
  const box = boxCss(layer)

  if (layer.kind === 'text') {
    const meta = fitMeta(layer.style, page)
    const body = textBody(layer.text, layer.highlights, layer.style)
    return (
      `<div class="ly" style="${box}">` +
      `<div class="tx${meta.fit ? ' fitme' : ''}" lang="${textLanguage(layer.text) ?? pageLanguage()}" data-max="${meta.max}" ` +
      `style="${textCss(layer.style)}word-break:${wordBreak(layer.text)};` +
      `${setHeavy(layer.text, layer.style.fontFamily) ? 'font-weight:900;font-synthesis-weight:none;' : ''}font-size:${meta.start}px">${body}</div></div>`
    )
  }

  if (layer.kind === 'timer') {
    const meta = fitMeta(layer.style, page)
    return (
      `<div class="ly" style="${box}">` +
      `<div class="tx" style="${textCss(layer.style)}font-size:${meta.max}px">` +
      `${esc(staticClock(layer.format))}</div></div>`
    )
  }

  if (layer.kind === 'qr') {
    return `<div class="ly" style="${box}">${qrSvg(layer.text, cssSafe(layer.color) || '#000', layer.background ? cssSafe(layer.background) || null : null, layer.margin)}</div>`
  }

  if (layer.kind === 'shape') {
    if (isPolygonShape(layer.shape) && isGradientFill(layer.fill)) {
      // A gradient is a box cut to the outline, as the slide renderer draws it.
      const w = num(layer.rect.w, EXPORT_WIDTH)
      const h = num(layer.rect.h, EXPORT_HEIGHT)
      const sw = layer.stroke ? Math.max(0, num(layer.stroke.width, 0)) : 0
      const stroke = sw
        ? `<svg width="100%" height="100%" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="position:absolute;inset:0;display:block">` +
          `<polygon points="${polygonPoints(layer.shape, w, h, sw)}" fill="none" stroke="${esc(cssSafe(layer.stroke?.color) || '#000')}" stroke-width="${sw}" stroke-linejoin="round"/></svg>`
        : ''
      return (
        `<div class="ly" style="${box}"><div style="position:absolute;inset:0;background:${cssSafe(layer.fill)};` +
        `clip-path:${polygonClip(layer.shape, w, h)}"></div>${stroke}</div>`
      )
    }
    if (isPolygonShape(layer.shape)) {
      // A polygon with its stroke inside the box, as the slide renderer draws it (shape-geometry.ts).
      const w = num(layer.rect.w, EXPORT_WIDTH)
      const h = num(layer.rect.h, EXPORT_HEIGHT)
      const sw = layer.stroke ? Math.max(0, num(layer.stroke.width, 0)) : 0
      const stroke = sw
        ? ` stroke="${esc(cssSafe(layer.stroke?.color) || '#000')}" stroke-width="${sw}" stroke-linejoin="round"`
        : ''
      return (
        `<div class="ly" style="${box}"><svg width="100%" height="100%" viewBox="0 0 ${w} ${h}" ` +
        `preserveAspectRatio="none" style="display:block"><polygon points="${polygonPoints(layer.shape, w, h, sw)}" ` +
        `fill="${esc(cssSafe(layer.fill) || '#ffffff')}"${stroke}/></svg></div>`
      )
    }
    let style = `background:${cssSafe(layer.fill) || '#ffffff'};`
    if (layer.stroke && num(layer.stroke.width, 0) > 0) {
      style += `border:${num(layer.stroke.width, 0)}px solid ${cssSafe(layer.stroke.color) || '#000'};`
    }
    if (layer.shape === 'circle' || layer.shape === 'ellipse') style += 'border-radius:50%;'
    else {
      style += `border-radius:${Math.max(0, num(layer.radius, layer.shape === 'rounded' ? 28 : 0))}px;`
    }
    return `<div class="ly" style="${box}${style}"></div>`
  }

  if (layer.kind === 'icon') {
    const size = Math.round(num(layer.rect.h, 120) * 0.78)
    return (
      `<div class="ly" style="${box}display:flex;align-items:center;justify-content:center;` +
      `color:${cssSafe(layer.color) || '#ffffff'};font-size:${size}px">${esc(layer.glyph)}</div>`
    )
  }

  if (layer.kind === 'html') {
    // The operator's markup in a shadow root of its own, at the size it was written for (html-layer.ts), drawn larger or smaller on a page since resized.
    const zoom = layer.zoom && layer.zoom > 0 ? layer.zoom : 1
    const w = num(layer.rect.w, EXPORT_WIDTH) / zoom
    const h = num(layer.rect.h, EXPORT_HEIGHT) / zoom
    return (
      `<div class="ly" style="${box}"><div style="width:${w}px;height:${h}px${zoom === 1 ? '' : `;transform:scale(${zoom});transform-origin:0 0`}">` +
      `<template shadowrootmode="open">${htmlLayerShadowMarkup(layer)}</template></div></div>`
    )
  }

  if (layer.kind === 'videoInput') {
    // A live camera has no still to export: its box, as a video's plate.
    const r = Math.max(0, num(layer.radius, 0))
    return `<div class="ly" style="${box}background:#000;border-radius:${r}px">${frameStrokeHtml(layer.stroke, r)}</div>`
  }

  const src = mediaUrl(layer.assetId, layer.url, assets)
  const radius = Math.max(0, num(layer.radius, 0))
  if (!src) {
    // A video frame cannot be grabbed from a still render; leave the plate.
    return layer.kind === 'video'
      ? `<div class="ly" style="${box}background:#000;border-radius:${radius}px"></div>`
      : ''
  }
  if (layeredFit(layer.fit)) {
    return (
      `<div class="ly" style="${box}border-radius:${radius}px;overflow:hidden">` +
      `${layeredPictureHtml(src, layer.fit, layer.crop, num(layer.rect.w, EXPORT_WIDTH), num(layer.rect.h, EXPORT_HEIGHT))}` +
      `${frameStrokeHtml(layer.stroke, radius)}</div>`
    )
  }
  return (
    `<div class="ly" style="${box}border-radius:${radius}px;overflow:hidden">` +
    `<img src="${esc(src)}" alt="" style="width:100%;height:100%;object-fit:${objectFitOf(layer.fit)}">${frameStrokeHtml(layer.stroke, radius)}</div>`
  )
}

const backgroundCss = (background: Background, assets: AssetUrls): string => {
  if (background.type === 'image') {
    const src = background.assetId ? assets.get(background.assetId) : undefined
    // Scale + Blur and Custom Fit are drawn inside the box instead; see backgroundInner.
    if (src && !layeredFit(background.fit)) {
      return (
        `background-image:url('${cssUrl(src)}');background-size:${backgroundSizeOf(background.fit)};` +
        'background-position:center;background-repeat:no-repeat;background-color:#000'
      )
    }
    return 'background:#000'
  }
  if (background.type === 'video') return 'background:#000'
  return `background:${cssSafe(background.value) || '#000'}`
}

/** What a background draws inside its box: a picture in Scale + Blur or Custom Fit, else nothing. */
const backgroundInner = (background: Background, assets: AssetUrls, page: SlideCanvas): string => {
  if (background.type !== 'image' || !layeredFit(background.fit)) return ''
  const src = background.assetId ? assets.get(background.assetId) : undefined
  return src ? layeredPictureHtml(src, background.fit, background.crop, page.width, page.height) : ''
}

/** Shrink-to-fit, binary searched: the same 13-step search the projection window uses. */
const AUTOFIT_FUNCTION = [
  'function fit(){',
  'var ns=document.querySelectorAll(".fitme");',
  'for(var i=0;i<ns.length;i++){',
  'var n=ns[i],p=n.parentNode;if(!p)continue;',
  'var maxH=p.clientHeight||1080,maxW=p.clientWidth||1920;',
  'var hi=parseFloat(n.getAttribute("data-max"))||160,lo=8,best=lo,mid,k;',
  'if(!(hi>lo))hi=lo+1;',
  'for(k=0;k<13;k++){mid=(lo+hi)/2;n.style.fontSize=mid+"px";',
  'if(n.scrollHeight<=maxH+1&&n.scrollWidth<=maxW+1){best=mid;lo=mid}else{hi=mid}}',
  'n.style.fontSize=Math.max(8,Math.floor(best))+"px";}',
  'document.documentElement.setAttribute("data-fitted","1");',
  '}'
].join('')

/**
 * Says the slide is drawn, in the title the hidden window waits for
 * (OffscreenRenderer.grab): once its pictures are loaded and decoded, or have
 * failed, and its fonts are in, its text is fitted, and two frames on, when
 * all of it is on the page. A fixed pause before the capture took a large
 * picture before it had been drawn. A picture that never answers is waited
 * for only so long; the slide is taken without it.
 */
const slideReadyScript = (pictures: string[]): string =>
  '(function(){' +
  AUTOFIT_FUNCTION +
  `var told=false;function tell(){if(told)return;told=true;document.title=${JSON.stringify(`${GRAB_TITLE}ready:`)}}` +
  'function drawn(){try{fit()}catch(e){}requestAnimationFrame(function(){requestAnimationFrame(tell)})}' +
  'function load(u){return new Promise(function(done){var i=new Image();' +
  'i.onload=function(){(i.decode?i.decode():Promise.resolve()).then(done,done)};i.onerror=done;i.src=u})}' +
  `var pictures=${JSON.stringify(pictures).replace(/</g, '\\u003c')};` +
  `Promise.race([Promise.all(pictures.map(load)),new Promise(function(done){setTimeout(done,${SLIDE_PICTURES_WAIT_MS})})])` +
  '.then(function(){return document.fonts?document.fonts.ready:null}).then(drawn,drawn);' +
  '})();'

/**
 * The slide as one page. `scale` draws it larger (the Pro export): the stage keeps its own size, so text
 * fits the same way, and is scaled up as a whole, so every edge is drawn at the larger size rather than stretched.
 */
const slideDocument = (slide: Slide, assets: AssetUrls, scale = 1): string => {
  const dim = Math.min(1, Math.max(0, num(slide.background.dim, 0)))
  const page = sizeOf(slide)
  const layers = slide.layers.map((layer) => layerHtml(layer, assets, page)).join('')
  // Every picture the page draws, its pictures from the web included, to be waited for.
  const pictures = new Set<string>()
  const backgroundSrc = slide.background.type === 'image' && slide.background.assetId ? assets.get(slide.background.assetId) : undefined
  if (backgroundSrc) pictures.add(backgroundSrc)
  for (const layer of slide.layers) {
    if (!layer.visible || layer.kind !== 'image') continue
    const src = mediaUrl(layer.assetId, layer.url, assets)
    if (src) pictures.add(src)
  }
  return (
    `<!doctype html><html lang="${pageLanguage()}"><head><meta charset="utf-8"><title>slide</title><style>` +
    '*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}' +
    `html,body{width:${page.width * scale}px;height:${page.height * scale}px;overflow:hidden;background:#000;color:#fff;` +
    `font:600 16px/1.2 ${RENDER_FALLBACK_FONTS};-webkit-font-smoothing:antialiased}` +
    `#stage{position:relative;width:${page.width}px;height:${page.height}px;overflow:hidden;background:#000;` +
    `transform:scale(${scale});transform-origin:0 0}` +
    '.bg{position:absolute;inset:0}.dim{position:absolute;inset:0;background:#000}' +
    '.ly{position:absolute;overflow:hidden}' +
    '.tx{width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden;' +
    'text-wrap:balance;overflow-wrap:break-word}' +
    '</style></head><body><div id="stage">' +
    `<div class="bg" style="${backgroundCss(slide.background, assets)}">${backgroundInner(slide.background, assets, page)}</div>` +
    (dim > 0 ? `<div class="dim" style="opacity:${dim}"></div>` : '') +
    layers +
    `</div><script>${slideReadyScript([...pictures])}</script></body></html>`
  )
}

/**
 * Where the page reads each picture a slide shows: the file itself, at the
 * asset:// address every window of the app reads media from, as the hidden
 * window's poster pages do. Pictures were put in the page as data: URLs, and
 * a page loaded as a URL longer than 2 MB is refused: every photo of more
 * than about 1.5 MB came out black. The file, not the screens' display copy:
 * that is sized for the screens, and a Pro export draws at twice the canvas.
 */
const slideAssetUrls = (slide: Slide): AssetUrls => {
  const urls: AssetUrls = new Map()
  const store = mediaStore()
  if (!store) return urls

  const wanted = new Set<Id>()
  if (slide.background.type === 'image' && slide.background.assetId) wanted.add(slide.background.assetId)
  for (const layer of slide.layers) {
    if (layer.kind === 'image' && layer.assetId) wanted.add(layer.assetId)
  }
  for (const id of wanted) {
    const asset = store.get(id)
    if (asset?.file) urls.set(id, `asset://media/${encodeURIComponent(asset.file)}`)
  }
  return urls
}

/* ------------------------------------------------------------- the store */

class LibraryStore {
  items: ServiceItem[] = []
  playlists: Playlist[] = []
  folders: Folder[] = []
  themes: Theme[] = []
  /** The categories themes are filed in, in the order the menus list them. */
  themeCategories: ThemeCategory[] = []
  templates: TextTemplate[] = []
  schedules: Schedule[] = []
  props: Prop[] = []
  messages: Message[] = []
  messageThemes: MessageTheme[] = []
  stageLayouts: StageLayout[] = []
  macros: Macro[] = []
  timers: AppTimer[] = []
  macroCollections: MacroCollection[] = []
  playlistFolders: PlaylistFolder[] = []
  trash: TrashEntry[] = []

  /**
   * Built-ins the church deleted, by collection, kept in that collection's
   * file. Built-ins missing by id are added back at every launch (load), so
   * a shipped theme deleted would return; these are left out. A record saved
   * again under the id is the church's again.
   */
  private removed: Partial<Record<CollectionName, Set<Id>>> = {}

  isRemoved(name: CollectionName, id: Id): boolean {
    return this.removed[name]?.has(id) ?? false
  }

  markRemoved(name: CollectionName, id: Id): void {
    ;(this.removed[name] ??= new Set()).add(id)
    this.markDirty(name)
  }

  unremove(name: CollectionName, id: Id): void {
    if (this.removed[name]?.delete(id)) this.markDirty(name)
  }

  /** A restore brings the built-ins back with everything else. */
  clearRemoved(): void {
    this.removed = {}
  }

  private dirty = new Set<CollectionName>()
  /**
   * The items changed since the last write, when only some did; null when
   * any may have. Announced with the change, so a window fetches those items
   * rather than the whole library.
   */
  private changedItems: Set<Id> | null = new Set()
  private timer: NodeJS.Timeout | null = null
  private chain: Promise<void> = Promise.resolve()
  /** A write is waiting on the chain and will take whatever is dirty when it starts. */
  private queued = false
  private index: SearchEntry[] | null = null
  private disposed = false

  /*
   * Items are saved by journal. A save appends the items it changed (and the
   * order, when that changed) to items.journal rather than rewriting all of
   * items.json, which on a 3,000-song library is 30 MB and 150 ms of the main
   * thread per one-word edit. items.json is written whole now and then:
   * when the journal grows, when a save cannot name what changed, after a
   * quiet spell, and on quit, so a clean exit leaves the file 1.0.7 reads.
   */
  private readonly journal: JournalWriter
  /** The `savedAt` of items.json on disk, which the journal follows; null when there is none to follow. */
  private itemsSavedAt: number | null = null
  /** Item ids in order as items.json and its journal have them; null when not known, so the next save writes the file whole. */
  private savedOrder: Id[] | null = null
  /** A journal read at launch that cannot be followed (a cut-off line): the file is written whole before it is left. */
  private journalLeft = false
  private compactTimer: NodeJS.Timeout | null = null

  constructor(private readonly ctx: ServiceContext) {
    this.journal = new JournalWriter(this.journalFile())
  }

  private file(name: CollectionName): string {
    return join(this.ctx.paths.library, COLLECTION_FILES[name])
  }

  private journalFile(): string {
    return join(this.ctx.paths.library, ITEMS_JOURNAL)
  }

  /* ------------------------------------------------------------ loading */

  /**
   * Read one collection. `missing` means "no usable collection on disk" — a
   * genuine first run, or a damaged file that has been parked — which is the
   * signal to lay down the built-ins again.
   */
  private async loadCollection<T>(
    name: CollectionName,
    coerce: (value: unknown) => T | null
  ): Promise<{ records: T[]; missing: boolean; version: number; savedAt: number | null; absorbed: number | null }> {
    const file = this.file(name)
    const read = await readJsonFile(file)
    if (read.ok && isRecord(read.value) && Array.isArray(read.value.removed)) {
      this.removed[name] = new Set(read.value.removed.filter((id): id is string => typeof id === 'string'))
    }
    if (!read.ok) {
      if (read.missing) return { records: [], missing: true, version: 0, savedAt: null, absorbed: null }
      // Never silently discard a church's work: park the bad file, start this
      // collection from the built-ins, and say where the original went.
      log.error(`library: ${COLLECTION_FILES[name]} is unreadable (${read.error})`)
      this.whole = false
      const parked = `${file}.corrupt-${Date.now()}`
      try {
        await rename(file, parked)
        this.ctx.toast('error', tr('Your {name} could not be read and were reset. A copy is kept as {file}.', { name: COLLECTION_LABELS[name], file: basename(parked) }))
        log.warn(`library: kept the damaged file at ${parked}`)
      } catch (err) {
        log.error('library: could not park the damaged file', err)
        this.ctx.toast('error', tr('Your {name} could not be read.', { name: COLLECTION_LABELS[name] }))
      }
      return { records: [], missing: true, version: 0, savedAt: null, absorbed: null }
    }
    const records: T[] = []
    for (const raw of recordsOf(read.value)) {
      const record = coerce(raw)
      if (record) records.push(record)
    }
    const head = isRecord(read.value) ? read.value : {}
    const stamp = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
    const version = typeof head.version === 'number' ? head.version : 0
    return { records, missing: false, version, savedAt: stamp(head.savedAt), absorbed: stamp(head.absorbed) }
  }

  /**
   * The scripture and AI notes layouts as a library before 1.0.14 kept them
   * (layouts.json), for load to make themes of. Read, never written: the
   * file stays for a build from before. One that cannot be read is left
   * where it is and taken as none, and the shipped themes stand in for it.
   */
  private async readLegacyLayouts(): Promise<{ records: DisplayLayout[]; missing: boolean; version: number; removed: Id[] }> {
    const read = await readJsonFile(join(this.ctx.paths.library, LEGACY_LAYOUTS_FILE))
    if (!read.ok) {
      if (!read.missing) log.warn(`library: ${LEGACY_LAYOUTS_FILE} is unreadable (${read.error}); the shipped scripture themes stand in`)
      return { records: [], missing: true, version: 0, removed: [] }
    }
    const records: DisplayLayout[] = []
    for (const raw of recordsOf(read.value)) {
      const layout = coerceLayout(raw)
      if (layout) records.push(layout)
    }
    const head = isRecord(read.value) ? read.value : {}
    const removed = Array.isArray(head.removed) ? head.removed.filter((id): id is string => typeof id === 'string') : []
    return { records, missing: false, version: typeof head.version === 'number' ? head.version : 0, removed }
  }

  /**
   * The items with the saves journaled since items.json was written whole.
   *
   * Only a journal that follows this very file is replayed: one following a
   * file since written whole has been taken in already, and one following
   * another (an older AutoSermon rewrote items.json, knowing nothing of the
   * journal) would undo what that one did. That one is kept aside, not lost.
   */
  private async replayJournal(
    items: { records: ServiceItem[]; missing: boolean; savedAt: number | null; absorbed: number | null },
    read: JournalRead | null
  ): Promise<ServiceItem[]> {
    this.itemsSavedAt = items.missing ? null : items.savedAt
    this.savedOrder = this.itemsSavedAt === null ? null : items.records.map((item) => item.id)
    if (!read) return items.records
    if (read.base !== null && read.base === this.itemsSavedAt) {
      const records = replayItems(items.records, read.entries)
      if (read.entries.length > 0) log.info(`library: replayed ${read.entries.length} save(s) from ${ITEMS_JOURNAL}`)
      if (read.whole) {
        this.journal.adopt(read.base, read)
        this.savedOrder = records.map((item) => item.id)
      } else {
        // Never written after a cut-off line: the next save, or quitting, writes items.json whole first.
        log.warn(`library: ${ITEMS_JOURNAL} ends in a save that was cut off; the rest was replayed`)
        this.journalLeft = true
        this.savedOrder = null
      }
      return records
    }
    if (read.base !== null && read.base === items.absorbed) {
      // Taken in by the last whole write, which stopped before it could remove it.
      await this.journal.clear().catch((err) => log.warn(`library: could not remove the ${ITEMS_JOURNAL} taken in`, err))
      return items.records
    }
    const file = this.journalFile()
    const parked = `${file}.stale-${Date.now()}`
    try {
      await rename(file, parked)
      log.warn(`library: ${ITEMS_JOURNAL} follows another items.json and was not replayed; kept as ${basename(parked)}`)
    } catch (err) {
      log.error(`library: could not set the unreplayed ${ITEMS_JOURNAL} aside`, err)
    }
    return items.records
  }

  async load(): Promise<void> {
    await mkdir(this.ctx.paths.library, { recursive: true })

    const [items, playlists, folders, themes, themeCategories, templates, schedules, layouts, props, messages, messageThemes, stageLayouts, trash, playlistFolders, macros, macroCollections, timers, journal] =
      await Promise.all([
        this.loadCollection('items', coerceItem),
        this.loadCollection('playlists', coercePlaylist),
        this.loadCollection('folders', coerceFolder),
        this.loadCollection('themes', coerceTheme),
        this.loadCollection('themeCategories', coerceThemeCategory),
        this.loadCollection('templates', coerceTemplate),
        this.loadCollection('schedules', coerceSchedule),
        this.readLegacyLayouts(),
        this.loadCollection('props', coerceProp),
        this.loadCollection('messages', coerceMessage),
        this.loadCollection('messageThemes', coerceMessageTheme),
        this.loadCollection('stageLayouts', coerceStageLayout),
        this.loadCollection('trash', coerceTrashEntry),
        this.loadCollection('playlistFolders', coercePlaylistFolder),
        this.loadCollection('macros', coerceMacro),
        this.loadCollection('macroCollections', coerceMacroCollection),
        this.loadCollection('timers', coerceAppTimer),
        readJournal(this.journalFile())
      ])
    this.playlistFolders = playlistFolders.records

    // Before anything below marks items to save: a save must know what the files on disk hold.
    this.items = await this.replayJournal(items, journal)
    // No items file: a first run, or a library folder gone missing. Either way nothing to vouch for pictures.
    if (items.missing) this.whole = false
    this.playlists = playlists.records
    this.folders = folders.records
    this.themes = themes.records
    this.templates = templates.records
    this.schedules = schedules.records
    /*
     * The scripture and AI notes layouts of a library from before 1.0.14,
     * made themes below (LAYOUTS_MERGED_IN), once. Settled first as their own
     * collection always was: fills cleared, retired ones handed on.
     */
    const merging = themes.version < LAYOUTS_MERGED_IN
    let legacyLayouts: DisplayLayout[] = merging ? layouts.records : []
    this.props = props.records
    this.trash = trash.records

    /*
     * The sample props, once.
     *
     * On a new library, and on one written before props existed: either way
     * there is no props file. A church that has since deleted every prop has an
     * empty file, and is not handed the samples again.
     */
    if (props.missing && this.props.length === 0) {
      this.props = sampleProps()
      this.markDirty('props')
    }
    /*
     * A props file from before samples were added to the set is given the
     * new ones, once, by id, and an untouched sample its standard name. The
     * ones it had are left as the church left them, deleted ones included.
     */
    if (!props.missing && props.version < versionOf('props')) {
      const settled = settleSamples(this.props, sampleProps(), props.version, PROPS_ADDED_IN, PROPS_RENAMED)
      this.props = settled.list
      this.markDirty('props')
      if (settled.added.length > 0) log.info(`library: added the sample props ${settled.added.join(', ')}`)
      if (settled.renamed.length > 0) log.info(`library: renamed the sample props ${settled.renamed.join(', ')}`)
    }
    // Messages and their themes the same way: once, when there is no file.
    this.messages = messages.records
    this.messageThemes = messageThemes.records
    if (messageThemes.missing && this.messageThemes.length === 0) {
      this.messageThemes = sampleMessageThemes()
      this.markDirty('messageThemes')
    }
    // And new sample message themes the same way as new sample props. Never new sample messages: those are the church's.
    if (!messageThemes.missing && messageThemes.version < versionOf('messageThemes')) {
      const settled = settleSamples(this.messageThemes, sampleMessageThemes(), messageThemes.version, MESSAGE_THEMES_ADDED_IN)
      this.messageThemes = settled.list
      this.markDirty('messageThemes')
      if (settled.added.length > 0) log.info(`library: added the sample message themes ${settled.added.join(', ')}`)
    }
    if (messages.missing && this.messages.length === 0) {
      this.messages = sampleMessages()
      this.markDirty('messages')
    }

    // Built-ins are seeded per collection, so a user who has cleared their
    // songs still gets the starter themes when a new install writes them.
    if (themes.missing && this.themes.length === 0) {
      this.themes = builtInThemes()
      this.markDirty('themes')
    }
    if (templates.missing && this.templates.length === 0) {
      this.templates = builtInTemplates()
      this.markDirty('templates')
    }
    /*
     * The categories themes are filed in: the ones that ship on a new
     * library, and on one from before categories. A church's own file keeps
     * what it has; System and My themes are always there (withFixed).
     */
    this.themeCategories = themeCategories.records
    if (themeCategories.missing && this.themeCategories.length === 0) {
      this.themeCategories = builtInCategories()
      this.markDirty('themeCategories')
    } else if (withFixed(this.themeCategories).length !== this.themeCategories.length) {
      this.themeCategories = withFixed(this.themeCategories)
      this.markDirty('themeCategories')
    }

    /*
     * Built-ins that did not exist when this library was first written.
     *
     * Seeding only covers an empty collection, so a church that has been using
     * the app since before a shipped theme existed would never see it — the
     * four screen themes and their layouts would be missing on every install
     * but a brand-new one. Adding by id is idempotent and leaves anything the
     * operator has edited exactly as they left it.
     */
    for (const theme of builtInThemes()) {
      // One the church deleted stays deleted.
      if (this.themes.some((existing) => existing.id === theme.id) || this.isRemoved('themes', theme.id)) continue
      this.themes.push(theme)
      this.markDirty('themes')
    }

    /*
     * Stage layouts the same way: the shipped ones on a new library and on
     * one written before stage screens existed, and any shipped since added
     * by id, leaving the ones a church has edited as they are.
     */
    this.stageLayouts = stageLayouts.records
    if (stageLayouts.missing && this.stageLayouts.length === 0) {
      this.stageLayouts = defaultStageLayouts()
      this.markDirty('stageLayouts')
    }
    for (const layout of defaultStageLayouts()) {
      if (this.stageLayouts.some((existing) => existing.id === layout.id) || this.isRemoved('stageLayouts', layout.id)) continue
      this.stageLayouts.push(layout)
      this.markDirty('stageLayouts')
    }

    /*
     * Macros, and the collections they are in. None ship: a library starts
     * with the empty Default collection, written only once there is something
     * in it. A collection file that lost a macro, or a macro whose collection
     * went, is put right here (settleMacroCollections), so every macro can be
     * found in the Macros tab.
     */
    this.macros = macros.records
    this.macroCollections = this.settledMacroCollections(macroCollections.records)

    /*
     * The timers, and the Session timer among them once: on a new library,
     * and on one from before it was a timer like the others, which holds what
     * the church had set (sessionTimerFrom). One deleted since stays deleted.
     */
    this.timers = timers.records
    if (timers.version < versionOf('timers')) {
      if (!this.getTimer(SESSION_TIMER_ID)) {
        const clock = await readJsonFile(join(this.ctx.paths.root, 'timer.json'))
        const stage = this.ctx.settings().display?.stageMessage as { auto?: unknown } | undefined
        this.timers.unshift(sessionTimerFrom(clock.ok ? clock.value : null, stage?.auto))
      }
      this.markDirty('timers')
    }

    /*
     * Built-ins that now ship with no fill, so a background from the media
     * dock shows behind them: every scripture and AI notes theme but the
     * livestream's green, and the Stage, Back screen and Audience slide
     * themes. A library written before holds the fills they shipped with
     * (SHIPPED_FILLS); each one still exactly that is cleared, and anything a
     * church chose stays.
     */
    const clearShipped = <T extends { id: Id; background: Background }>(list: T[], since: number): T[] =>
      list.map((entry) => {
        const shipped = SHIPPED_FILLS[entry.id]
        return shipped && since < shipped.clearedIn && sameFill(entry.background, shipped.fill)
          ? { ...entry, background: noFill() }
          : entry
      })
    if (themes.version < versionOf('themes')) {
      this.themes = clearShipped(this.themes, themes.version)
      this.markDirty('themes')
    }
    if (merging && !layouts.missing && layouts.version < RETIRED_IN.layouts) {
      legacyLayouts = clearShipped(legacyLayouts, layouts.version)
    }

    /*
     * Built-ins that no longer ship: the five starters that differed only in
     * colour, the Stage, Back screen, Livestream and Audience themes, and
     * the scripture and AI notes themes named after a screen. Once, on a
     * file written before; what the church is using or has restyled stays,
     * as its own, and what wore or named one that went now names the one
     * that took over from it (retired-builtins.ts). None of them is in
     * builtInThemes() or defaultLayouts() any more, so the adding-by-id
     * above cannot bring one back.
     */
    const retire = {
      themes: themes.version < RETIRED_IN.themes,
      layouts: merging && !layouts.missing && layouts.version < RETIRED_IN.layouts
    }
    if (retire.themes || retire.layouts) {
      const done = retireBuiltIns({
        themes: this.themes,
        layouts: legacyLayouts,
        items: this.items,
        settings: this.ctx.settings(),
        retire
      })
      this.themes = done.themes
      legacyLayouts = done.layouts
      if (retire.themes) this.markDirty('themes')
      if (done.moved > 0) {
        this.items = done.items
        this.markDirty('items')
      }
      for (const note of done.notes) log.info(`library: ${note}`)
      if (done.settings) {
        try {
          await this.ctx.patchSettings(done.settings)
        } catch (err) {
          log.warn('library: could not move the defaults off the retired themes', err)
        }
      }
    }

    /*
     * Every scripture and AI notes layout a theme now, with the same id, so
     * the screens, looks and settings that named it name its theme. Once, on
     * a themes file from before; a shipped one the church had deleted stays
     * deleted, and how verses read moves to Settings › Bible & AI.
     */
    if (merging) {
      const merged = mergeLayouts({ themes: this.themes, layouts: legacyLayouts, settings: this.ctx.settings() })
      this.themes = merged.themes
      this.markDirty('themes')
      for (const id of layouts.removed) if (SCRIPTURE_THEME_IDS.has(id)) this.markRemoved('themes', id)
      if (merged.converted.length > 0) log.info(`library: the layouts ${merged.converted.join(', ')} are themes now`)
      if (merged.skipped.length > 0) log.warn(`library: the layouts ${merged.skipped.join(', ')} share a theme's id; the theme was kept`)
      if (merged.verseFormat) {
        const { numbers, translation } = merged.verseFormat
        try {
          await this.ctx.patchSettings({ bible: { general: { verseNumbers: numbers, showTranslation: translation } } })
        } catch (err) {
          log.warn('library: could not keep how verses read', err)
        }
      }
    }
    /*
     * The scripture and AI notes themes that ship, as the slide themes are:
     * added by id when missing, one the church deleted left deleted. After
     * the layouts above, so a library's own restyled Full screen is the one
     * kept under that id.
     */
    for (const theme of builtInScriptureThemes()) {
      if (this.themes.some((existing) => existing.id === theme.id) || this.isRemoved('themes', theme.id)) continue
      this.themes.push(theme)
      this.markDirty('themes')
    }

    /*
     * ProPresenter songs and presentations imported before, wearing that
     * gradient: in ProPresenter they have no background, so the import gives
     * them none now, and these are given none too. Once, only on items the
     * import made, and only on slides still exactly that gradient — one a
     * church gave a background of its own keeps it.
     */
    if (items.version < 2) {
      let cleared = 0
      this.items = this.items.map((item) => {
        if (!item.tags.some((tag) => tag.startsWith('propresenter:'))) return item
        let changed = false
        const slides = item.slides.map((slide) => {
          if (!sameFill(slide.background, OLD_SLIDE_FILL)) return slide
          changed = true
          cleared += 1
          return { ...slide, background: noFill() }
        })
        return changed ? { ...item, slides } : item
      })
      this.markDirty('items')
      if (cleared > 0) log.info(`library: ${cleared} imported ProPresenter slide(s) given no fill`)
    }
    /*
     * Text boxes named for themes to find: each still called by its first
     * line becomes Text, Text 2…, so a theme's boxes style the songs and
     * slides already in the library without anybody renaming them one by one.
     */
    if (items.version < NAMED_IN.items && !items.missing) {
      let named = 0
      this.items = this.items.map((item) => {
        let changed = false
        const slides = item.slides.map((slide) => {
          const next = nameTextBoxes(slide)
          if (!next) return slide
          changed = true
          named += 1
          return next
        })
        return changed ? { ...item, slides } : item
      })
      this.markDirty('items')
      if (named > 0) log.info(`library: text boxes on ${named} slide(s) named for themes`)
    }

    /* The built-in themes' Title box, on a library written before they had one; one a church gave boxes of its own keeps them. */
    if (themes.version < NAMED_IN.themes && !themes.missing) {
      const shipped = new Map(builtInThemes().map((t) => [t.id, t]))
      this.themes = this.themes.map((theme) => {
        const slots = shipped.get(theme.id)?.textSlots
        return slots && !theme.textSlots?.length ? { ...theme, textSlots: slots } : theme
      })
      this.markDirty('themes')
    }

    const seedSchedule = schedules.missing && this.schedules.length === 0
    if (seedSchedule) {
      this.schedules = [sampleSchedule()]
      this.markDirty('schedules')
    }
    if (items.missing && playlists.missing && this.items.length === 0 && this.playlists.length === 0) {
      if (this.folders.length === 0) {
        this.folders = seedFolders()
        this.markDirty('folders')
      }
      const seeded = seedItems(this.folders)
      const playlist = seedPlaylist(seeded)
      this.items = seeded
      this.playlists = [playlist]
      // Only a sample schedule seeded alongside: never repoint a church's own.
      if (seedSchedule) this.schedules = this.schedules.map((schedule) => linkSamplePlaylist(linkSampleSermon(schedule, seeded), playlist))
      this.markDirty('items')
      this.markDirty('playlists')
      log.info('library: first run — seeded the sample service')
    }

    this.settleFolders()

    this.purgeExpired()
  }

  /**
   * Gives every item a folder, making one if the library has none that fits.
   *
   * A folder is where an item lives, so an item without one has no address:
   * it shows in "All items" and nowhere else, and every dialog asking where
   * to put something has to offer a "nowhere" it should not have. Libraries
   * from before folders were the entry point are settled here rather than
   * asking the operator to file a year of songs by hand.
   *
   * Items pointing at a folder that has since been deleted are settled the
   * same way — that was already possible, and left them equally homeless.
   */
  settleFolders(): void {
    const known = new Set(this.folders.map((f) => f.id))
    const homeless = this.items.filter((i) => !i.folderId || !known.has(i.folderId))
    if (homeless.length === 0) return

    const byName = new Map(this.folders.map((f) => [f.name.toLowerCase(), f]))
    const folderFor = (kind: ItemKind): Id => {
      const name = folderNameForKind(kind)
      const existing = byName.get(name.toLowerCase())
      if (existing) return existing.id
      const made: Folder = { id: makeId(), name, parentId: null }
      this.folders = [...this.folders, made]
      byName.set(name.toLowerCase(), made)
      this.markDirty('folders')
      return made.id
    }

    for (const item of homeless) item.folderId = folderFor(item.kind)
    // Named: a window refetches the items filed, not the whole library.
    this.markItemsDirty(homeless.map((item) => item.id))
    log.info(`library: filed ${homeless.length} item(s) that had no folder`)
  }

  /* ------------------------------------------------------------ writing */

  markDirty(...names: CollectionName[]): void {
    for (const name of names) this.dirty.add(name)
    // Items marked without saying which: any of them may have changed.
    if (names.includes('items')) this.changedItems = null
    this.index = null
    this.schedule()
  }

  /** What the app wrote here itself, put in other words (shared/starter-words.ts). What the church has changed stays. */
  putInOtherWords(was: StarterLibrary, is: StarterLibrary): void {
    const list = <T>(name: CollectionName, stored: T[], from: unknown[], to: unknown[]): T[] => {
      const next = inOtherWords(stored, from, to)
      if (next !== stored) this.markDirty(name)
      return next
    }
    this.themes = list('themes', this.themes, was.themes, is.themes)
    this.templates = list('templates', this.templates, was.templates, is.templates)
    this.themeCategories = list('themeCategories', this.themeCategories, was.themeCategories, is.themeCategories)
    this.schedules = list('schedules', this.schedules, was.schedules, is.schedules)
    this.props = list('props', this.props, was.props, is.props)
    this.messages = list('messages', this.messages, was.messages, is.messages)
    this.messageThemes = list('messageThemes', this.messageThemes, was.messageThemes, is.messageThemes)
    this.stageLayouts = list('stageLayouts', this.stageLayouts, was.stageLayouts, is.stageLayouts)
    this.macroCollections = list('macroCollections', this.macroCollections, was.macroCollections, is.macroCollections)
    this.timers = list('timers', this.timers, was.timers, is.timers)

    const changed: Id[] = []
    this.items = this.items.map((item) => {
      const i = was.items.findIndex((one) => one.kind === item.kind && one.name === item.name)
      const next = i < 0 ? item : inOtherWords(item, was.items[i], is.items[i])
      if (next !== item) changed.push(item.id)
      return next
    })
    if (changed.length > 0) this.markItemsDirty(changed)
    this.playlists = this.playlists.map((playlist) => {
      if (playlist.name !== was.playlists[0]!.name) return playlist
      this.markDirty('playlists')
      return { ...playlist, name: is.playlists[0]!.name }
    })
  }

  /** Items changed, by id: the change announced names them, and a window fetches just those. */
  markItemsDirty(ids: Iterable<Id>): void {
    this.dirty.add('items')
    if (this.changedItems) for (const id of ids) this.changedItems.add(id)
    this.index = null
    this.schedule()
  }

  private schedule(): void {
    if (this.timer || this.disposed) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, WRITE_DEBOUNCE_MS)
    this.timer.unref?.()
  }

  private snapshotOf(name: CollectionName): unknown[] {
    switch (name) {
      case 'items':
        return this.items
      case 'playlists':
        return this.playlists
      case 'folders':
        return this.folders
      case 'themes':
        return this.themes
      case 'themeCategories':
        return this.themeCategories
      case 'templates':
        return this.templates
      case 'schedules':
        return this.schedules
      case 'props':
        return this.props
      case 'messages':
        return this.messages
      case 'messageThemes':
        return this.messageThemes
      case 'stageLayouts':
        return this.stageLayouts
      case 'macros':
        return this.macros
      case 'macroCollections':
        return this.macroCollections
      case 'timers':
        return this.timers
      case 'playlistFolders':
        return this.playlistFolders
      default:
        return this.trash
    }
  }

  /**
   * Write every dirty collection atomically, then tell the other windows.
   *
   * One write at a time, and at most one waiting: a write that has not
   * started yet takes whatever is dirty when it does, so a burst of saves
   * behind a slow disk is one more write, not one each.
   */
  flush(): Promise<void> {
    if (this.dirty.size === 0 || this.queued) return this.chain
    this.queued = true
    this.chain = this.chain
      .then(() => this.write())
      .catch((err) => {
        log.error('library: write chain failed', err)
      })
    return this.chain
  }

  /** The next write tells no window: a restore says the whole library changed itself, once, when it is done. */
  private hushed = false

  /** Writes what is dirty without announcing it, for a change that announces itself. */
  flushQuietly(): Promise<void> {
    if (this.dirty.size === 0) return this.chain
    this.hushed = true
    return this.flush()
  }

  private async write(): Promise<void> {
    this.queued = false
    if (this.dirty.size === 0) return
    const hushed = this.hushed
    this.hushed = false
    const pending = [...this.dirty]
    this.dirty.clear()
    const itemIds = pending.includes('items') && this.changedItems ? [...this.changedItems] : null
    this.changedItems = new Set()

    let wrote = 0
    for (const name of pending) {
      try {
        if (name === 'items') {
          await this.writeItems(itemIds)
        } else {
          const removed = this.removed[name]
          // A copy: the list may change while the file is written a slice at a time.
          await writeRecordsAtomic(
            this.file(name),
            { version: versionOf(name), savedAt: nowStamp(), ...(removed?.size ? { removed: [...removed] } : {}) },
            [...this.snapshotOf(name)]
          )
        }
        wrote += 1
      } catch (err) {
        log.error(`library: could not write ${COLLECTION_FILES[name]}`, err)
        this.ctx.toast('error', tr('Could not save your {name}. Check disk space.', { name: COLLECTION_LABELS[name] }))
        // Keep it dirty so the next mutation retries the write, the items whole.
        this.dirty.add(name)
        if (name === 'items') this.changedItems = null
      }
    }
    /*
     * Named, so each window fetches what changed rather than the whole
     * library. What is in memory changed whether or not its write landed,
     * so every pending collection is named.
     */
    if (wrote > 0 && !hushed) {
      // Pictures an import or a sync took in come with the items that show them, so the windows read both at once.
      const gained: LibraryCollection[] = this.ctx.services.media?.takeGained?.() ? ['media'] : []
      this.ctx.emit({
        type: 'library:changed',
        collections: [...pending, ...gained],
        itemIds: pending.includes('items') ? itemIds : undefined
      })
    }
  }

  /**
   * Saves the items named, or all of them when `ids` is null.
   *
   * Named ones are appended to the journal: the items themselves, and the
   * order of every id when it changed (an item added, deleted or moved), each
   * line on the disk before the save is done. Anything else writes
   * items.json whole.
   */
  private async writeItems(ids: Id[] | null): Promise<void> {
    const base = this.itemsSavedAt
    const want = ids ? new Set(ids) : null
    const put = want ? this.items.filter((item) => want.has(item.id)) : []
    if (!want || base === null || !this.savedOrder || put.length > JOURNAL_MAX_ITEMS || this.journal.bytes > JOURNAL_LIMIT_BYTES) {
      await this.compactItems()
      return
    }
    const order = this.items.map((item) => item.id)
    const reordered = !sameIds(order, this.savedOrder)
    if (put.length === 0 && !reordered) return
    await this.journal.append(base, { at: nowStamp(), put, ...(reordered ? { order } : {}) })
    if (reordered) this.savedOrder = order
    this.scheduleCompact()
  }

  /**
   * Writes items.json whole, taking the journal in.
   *
   * From the items as they are when it starts, a slice at a time
   * (writeRecordsAtomic); what is saved meanwhile is journaled after it. The
   * journal goes only once the file that took it in is on the disk, and that
   * file names it (`absorbed`), so a crash between the two never has it
   * replayed a second time.
   */
  private async compactItems(): Promise<void> {
    const records = this.items.slice()
    const savedAt = Math.max(nowStamp(), (this.itemsSavedAt ?? 0) + 1)
    const removed = this.removed.items
    await writeRecordsAtomic(
      this.file('items'),
      {
        version: versionOf('items'),
        savedAt,
        ...(this.itemsSavedAt !== null ? { absorbed: this.itemsSavedAt } : {}),
        ...(removed?.size ? { removed: [...removed] } : {})
      },
      records
    )
    this.itemsSavedAt = savedAt
    this.savedOrder = records.map((item) => item.id)
    this.journalLeft = false
    try {
      await this.journal.clear()
    } catch (err) {
      log.warn(`library: could not remove the ${ITEMS_JOURNAL} taken in`, err)
    }
  }

  /** After a quiet spell, items.json takes the journal in: a launch then reads one file, and so does an older AutoSermon. */
  private scheduleCompact(): void {
    if (this.compactTimer) clearTimeout(this.compactTimer)
    this.compactTimer = setTimeout(() => {
      this.compactTimer = null
      if (this.disposed) return
      this.chain = this.chain
        .then(() => (this.journal.entries > 0 ? this.compactItems() : undefined))
        .catch((err) => log.error(`library: could not take ${ITEMS_JOURNAL} into items.json`, err))
    }, JOURNAL_IDLE_MS)
    this.compactTimer.unref?.()
  }

  async close(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.compactTimer) {
      clearTimeout(this.compactTimer)
      this.compactTimer = null
    }
    await this.flush()
    await this.chain
    // Taken in on the way out, so a clean exit leaves items.json whole.
    if (this.journal.entries > 0 || this.journalLeft) {
      try {
        await this.compactItems()
      } catch (err) {
        log.error(`library: could not take ${ITEMS_JOURNAL} into items.json; it is replayed at the next launch`, err)
      }
    }
    await this.journal.close()
    this.disposed = true
  }

  /* ------------------------------------------------------------- lookups */

  getItem(id: Id): ServiceItem | undefined {
    return this.items.find((item) => item.id === id)
  }

  getPlaylist(id: Id): Playlist | undefined {
    return this.playlists.find((playlist) => playlist.id === id)
  }

  getTheme(id: Id): Theme | undefined {
    return this.themes.find((theme) => theme.id === id)
  }

  getTemplate(id: Id): TextTemplate | undefined {
    return this.templates.find((template) => template.id === id)
  }

  getSchedule(id: Id): Schedule | undefined {
    return this.schedules.find((schedule) => schedule.id === id)
  }

  getProp(id: Id): Prop | undefined {
    return this.props.find((prop) => prop.id === id)
  }

  getMessage(id: Id): Message | undefined {
    return this.messages.find((message) => message.id === id)
  }

  getMessageTheme(id: Id): MessageTheme | undefined {
    return this.messageThemes.find((theme) => theme.id === id)
  }

  getTimer(id: Id): AppTimer | undefined {
    return this.timers.find((timer) => timer.id === id)
  }

  /**
   * A schedule new to this library. One whose timer is not here, since it was
   * made on another computer or the Session timer has been deleted, goes on
   * the one something new gets.
   */
  onOwnTimers(schedule: Schedule): Schedule {
    if (schedule.timerId === null || this.getTimer(timerIdOf(schedule.timerId))) return schedule
    const { timerId: _gone, ...rest } = schedule
    const usual = this.timers.length > 0 ? newTimerId(this.timers) : null
    return usual === undefined ? rest : { ...rest, timerId: usual }
  }

  getMacro(id: Id): Macro | undefined {
    return this.macros.find((macro) => macro.id === id)
  }

  /**
   * The collections kept to their rules against the macros there are now
   * (settleMacroCollections), and written when anything had to move. An
   * empty library's empty Default collection is not written: there is
   * nothing in it to keep.
   */
  settledMacroCollections(list: readonly MacroCollection[]): MacroCollection[] {
    const settled = settleMacroCollections(this.macros, list)
    if (settled.changed && (this.macros.length > 0 || list.length > 0)) this.markDirty('macroCollections')
    return settled.collections
  }

  getStageLayout(id: Id): StageLayout | undefined {
    return this.stageLayouts.find((layout) => layout.id === id)
  }

  /** A message's own theme, else the first one there is: a deleted theme leaves the message showable. */
  messageThemeFor(message: Message): MessageTheme | undefined {
    return (message.themeId ? this.getMessageTheme(message.themeId) : undefined) ?? this.messageThemes[0]
  }

  /** True when an incoming document's id already resolves here (built-in or not). */
  knowsId(id: Id): boolean {
    return Boolean(this.getTheme(id) ?? this.getTemplate(id))
  }

  /* -------------------------------------------------------------- trash */

  purgeExpired(): void {
    const days = this.ctx.settings().recovery.retentionDays
    if (!Number.isFinite(days) || days <= 0) return
    const cutoff = nowStamp() - days * DAY_MS
    const keep = this.trash.filter((entry) => entry.deletedAt >= cutoff)
    if (keep.length === this.trash.length) return
    log.info(`library: purged ${this.trash.length - keep.length} expired item(s) from recovery`)
    this.forget(this.trash.filter((entry) => entry.deletedAt < cutoff))
    this.trash = keep
    this.markDirty('trash')
  }

  /**
   * Media ids of items that have left Recovery for good, waiting for the
   * media store to remove the internal pictures nothing else uses.
   *
   * Only these are ever swept, never "every picture nothing uses": a restore
   * replaces the library and its safety copy carries no media, so a picture
   * the old library used has to survive in case that copy is restored.
   */
  private purgedAssets = new Set<Id>()

  /** Notes the pictures of Recovery entries being dropped for good. */
  forget(entries: TrashEntry[]): void {
    for (const entry of entries) {
      if (entry.item) for (const id of itemAssets(entry.item)) this.purgedAssets.add(id)
      for (const { item } of entry.folder?.items ?? []) for (const id of itemAssets(item)) this.purgedAssets.add(id)
    }
  }

  /** The pictures noted by `forget` since last asked, cleared as they are handed over. */
  takePurgedAssets(): Id[] {
    const out = [...this.purgedAssets]
    this.purgedAssets.clear()
    return out
  }

  /**
   * False when a collection could not be read this session, or there was no
   * items file to read: pictures only a parked or missing file uses would look
   * unused. See the media store's one-time PowerPoint migration.
   */
  private whole = true

  intact(): boolean {
    return this.whole
  }

  /** A restore replaced every collection, so what was unreadable is no longer the library. */
  markWhole(): void {
    this.whole = true
  }

  /** Everything that holds a media id, the items waiting in Recovery included, a deleted folder's too. */
  assetHolders(): AssetHolders {
    const deleted = this.trash.flatMap((entry) => [
      ...(entry.item ? [entry.item] : []),
      ...(entry.folder?.items.map(({ item }) => item) ?? [])
    ])
    return {
      items: [...this.items, ...deleted],
      recovery: new Set(deleted.map((item) => item.id)),
      themes: this.themes,
      props: this.props,
      messageThemes: this.messageThemes,
      macros: this.macros,
      timers: this.timers
    }
  }

  /**
   * Media ids the copies kept beside the library use: the one made before
   * each restore (pre-restore-….asbak), which carries no media of its own and
   * would come back without its pictures, and a file set aside as unreadable
   * or stale. Read when asked: they are looked at once in a long while.
   */
  async usedInCopies(): Promise<Set<Id>> {
    const out = new Set<Id>()
    const dir = this.ctx.paths.library
    for (const name of await readdir(dir).catch((): string[] => [])) {
      const file = join(dir, name)
      try {
        if (name.startsWith('pre-restore-') && name.endsWith(`.${DOC_EXTENSIONS.backup}`)) {
          const { body } = await readDocument(file)
          if (body.kind !== 'backup') continue
          const { items, themes, props = [], messageThemes = [], macros = [], timers = [] } = body.backup
          for (const id of assetsInUse({ items, themes, props, messageThemes, macros, timers })) out.add(id)
        } else if (/\.(corrupt|stale)-\d+$/.test(name)) {
          // Not JSON any more, perhaps: the ids are read out of the text.
          for (const [, id] of (await readFile(file, 'utf8')).matchAll(/"assetId"\s*:\s*"([^"\\]+)"/g)) out.add(id)
        }
      } catch (err) {
        log.warn(`library: could not read which media ${name} uses`, err)
      }
    }
    return out
  }

  /* ------------------------------------------------------------ snapshot */

  /**
   * Copies of the collection arrays, never the live ones: a snapshot crossing
   * IPC is cloned anyway, but `ctx.services.library.snapshot()` hands these
   * straight to another service, and no one else may reorder our state.
   */
  snapshot(): LibrarySnapshot {
    const media: MediaAsset[] = mediaStore()?.list() ?? []
    const mediaFolders: Folder[] = mediaStore()?.folders() ?? []
    return {
      items: [...this.items],
      playlists: [...this.playlists],
      folders: [...this.folders],
      themes: [...this.themes],
      themeCategories: [...this.themeCategories],
      templates: [...this.templates],
      schedules: [...this.schedules],
      media,
      mediaFolders,
      props: [...this.props],
      messages: [...this.messages],
      messageThemes: [...this.messageThemes],
      stageLayouts: [...this.stageLayouts],
      macros: [...this.macros],
      macroCollections: [...this.macroCollections],
      timers: [...this.timers],
      playlistFolders: [...this.playlistFolders],
      deleted: this.deletedList()
    }
  }

  /** Recovery's list. */
  private deletedList(): LibrarySnapshot['deleted'] {
    // Read with every named change of the items: one look-up per id, not a walk of the library each.
    const held = this.trash.some((entry) => entry.playlist) ? new Set(this.items.map((item) => item.id)) : null
    return this.trash.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      name: entry.name,
      deletedAt: entry.deletedAt,
      slides: entry.slides,
      // What a deleted playlist or schedule held, for the recovery list.
      ...(entry.playlist
        ? { count: entry.playlist.itemIds.filter((id) => held?.has(id)).length }
        : entry.schedule
          ? { count: entry.schedule.sessions.length }
          : entry.folder
            ? { count: entry.folder.items.length }
            : {})
    }))
  }

  /**
   * The collections a change named, copied as `snapshot` copies them. Items
   * named by id come as those items and the order of all of them.
   */
  parts(collections: readonly LibraryCollection[], itemIds: readonly Id[] | null): LibraryParts {
    const want = new Set(collections)
    const out: LibraryParts = {}
    if (want.has('items')) {
      if (itemIds) {
        const ids = new Set(itemIds)
        out.itemOrder = this.items.map((item) => item.id)
        out.changedItems = this.items.filter((item) => ids.has(item.id))
      } else {
        out.items = [...this.items]
      }
    }
    if (want.has('playlists')) out.playlists = [...this.playlists]
    if (want.has('folders')) out.folders = [...this.folders]
    if (want.has('themes')) out.themes = [...this.themes]
    if (want.has('templates')) out.templates = [...this.templates]
    if (want.has('schedules')) out.schedules = [...this.schedules]
    if (want.has('themeCategories')) out.themeCategories = [...this.themeCategories]
    if (want.has('props')) out.props = [...this.props]
    if (want.has('messages')) out.messages = [...this.messages]
    if (want.has('messageThemes')) out.messageThemes = [...this.messageThemes]
    if (want.has('stageLayouts')) out.stageLayouts = [...this.stageLayouts]
    if (want.has('macros')) out.macros = [...this.macros]
    if (want.has('macroCollections')) out.macroCollections = [...this.macroCollections]
    if (want.has('timers')) out.timers = [...this.timers]
    if (want.has('playlistFolders')) out.playlistFolders = [...this.playlistFolders]
    if (want.has('media')) {
      out.media = mediaStore()?.list() ?? []
      out.mediaFolders = mediaStore()?.folders() ?? []
    }
    // Recovery counts what deleted playlists still hold, so it follows the items and playlists too.
    if (want.has('trash') || want.has('items') || want.has('playlists')) out.deleted = this.deletedList()
    return out
  }

  /** What an audience window paints with; item names for all items, none, or the ones listed. */
  looks(names: boolean | readonly Id[] = true): LibraryLooks {
    const itemNames: Record<Id, string> = {}
    const wanted = Array.isArray(names) ? new Set(names) : null
    if (names !== false) {
      for (const item of this.items) if (!wanted || wanted.has(item.id)) itemNames[item.id] = item.name
    }
    return { themes: [...this.themes], stageLayouts: [...this.stageLayouts], itemNames }
  }

  /* -------------------------------------------------------------- search */

  private buildIndex(): SearchEntry[] {
    const entries: SearchEntry[] = []

    for (const item of this.items) {
      const sub = item.artist ?? trn(item.slides.length, '{n} slide', '{n} slides')
      const body = [item.artist ?? '', ...item.tags, item.ccli ?? ''].join(' ')
      entries.push({
        id: item.id,
        kind: 'item',
        title: item.name,
        sub,
        color: item.color,
        titleKey: folded(item.name),
        subKey: folded(sub),
        bodyKey: folded(body),
        boost: 30
      })

      item.slides.forEach((slide, slideIndex) => {
        const text = slideText(slide)
        if (!text.trim()) return
        const label = firstLine(text)
        const context = slide.group ? `${item.name} · ${slide.group}` : item.name
        entries.push({
          id: item.id,
          kind: 'slide',
          title: label,
          sub: context,
          color: item.color,
          slideIndex,
          titleKey: folded(label),
          subKey: folded(context),
          bodyKey: folded(text),
          boost: 0
        })
      })
    }

    for (const playlist of this.playlists) {
      const sub = trn(presentationCount(playlist), '{n} presentation', '{n} presentations')
      entries.push({
        id: playlist.id,
        kind: 'playlist',
        title: playlist.name,
        sub,
        color: '#8b9cf5',
        titleKey: folded(playlist.name),
        subKey: folded(sub),
        bodyKey: folded(playlist.notes ?? ''),
        boost: 22
      })
    }

    for (const theme of this.themes) {
      const sub = theme.system ? tr('Theme · built in') : tr('Theme')
      const color = theme.background.type === 'solid' ? theme.background.value : '#8b9cf5'
      entries.push({
        id: theme.id,
        kind: 'theme',
        title: theme.name,
        sub,
        color,
        titleKey: folded(theme.name),
        subKey: folded(sub),
        bodyKey: folded(theme.sampleText),
        boost: 14
      })
    }

    // The palette opens these on Settings → Text import templates.
    for (const template of this.templates) {
      const sub = tr('Text import template')
      entries.push({
        id: template.id,
        kind: 'template',
        title: template.name,
        sub,
        color: template.color || '#8b9cf5',
        titleKey: folded(template.name),
        subKey: folded(sub),
        bodyKey: '',
        boost: 10
      })
    }

    for (const schedule of this.schedules) {
      for (const session of schedule.sessions) {
        const sub = `${schedule.name}${session.start ? ` · ${session.start}` : ''}`
        entries.push({
          id: session.id,
          scheduleId: schedule.id,
          kind: 'session',
          title: session.name,
          sub,
          color: '#f0a24b',
          titleKey: folded(session.name),
          subKey: folded(sub),
          bodyKey: folded(`${session.minister ?? ''} ${session.notes ?? ''}`),
          boost: 12
        })
      }
    }

    return entries
  }

  /** The second lines of the results are the app's own words: they are written again. */
  languageChanged(): void {
    this.index = null
  }

  search(query: string): SearchHit[] {
    const tokens = folded(query).split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return []
    if (!this.index) this.index = this.buildIndex()

    /*
     * One row per item.
     *
     * Each slide was a row of its own, so a song sung in four lists came up
     * four times over and a chorus line once per slide it is on (7 Oct). An
     * item matched by its name, artist or tags is that row; one matched only
     * by its words is the same row, carrying its best line and that slide,
     * and ranked at half, so the songs named for the words come first, as
     * ProPresenter lists them.
     */
    const scored: Array<{ entry: SearchEntry; score: number; match?: SearchEntry }> = []
    const items = new Map<Id, { own: number; entry: SearchEntry | null; best: { entry: SearchEntry; score: number } | null }>()
    for (const entry of this.index) {
      const score = scoreEntry(entry, tokens)
      if (entry.kind === 'item' || entry.kind === 'slide') {
        const seen = items.get(entry.id) ?? { own: 0, entry: null, best: null }
        if (entry.kind === 'item') {
          seen.entry = entry
          seen.own = score
        } else if (score > 0 && (!seen.best || score > seen.best.score)) {
          seen.best = { entry, score }
        }
        items.set(entry.id, seen)
        continue
      }
      if (score > 0) scored.push({ entry, score })
    }
    for (const { own, entry, best } of items.values()) {
      if (!entry) continue
      if (own > 0) scored.push({ entry, score: own })
      else if (best) scored.push({ entry, score: best.score / 2, match: best.entry })
    }
    scored.sort((a, b) => b.score - a.score || a.entry.title.length - b.entry.title.length)

    return scored.slice(0, SEARCH_LIMIT).map(({ entry, match }) => {
      const hit: SearchHit = {
        id: entry.id,
        kind: entry.kind,
        title: entry.title,
        sub: entry.sub,
        color: entry.color
      }
      if (match) {
        hit.match = match.title
        if (match.slideIndex !== undefined) hit.slideIndex = match.slideIndex
      }
      if (entry.scheduleId !== undefined) hit.scheduleId = entry.scheduleId
      return hit
    })
  }
}

/** Trash rows are our own shape, so validate them here rather than in formats. */
const coerceTrashEntry = (value: unknown): TrashEntry | null => {
  if (!isRecord(value)) return null
  if (isRecord(value.folder) && Array.isArray(value.folder.folders)) {
    const folders = value.folder.folders.map(coerceFolder).filter((x): x is Folder => x !== null)
    const items = (Array.isArray(value.folder.items) ? value.folder.items : [])
      .map((entry: unknown) => {
        if (!isRecord(entry)) return null
        const item = coerceItem(entry.item)
        if (!item) return null
        // Each playlist with the index the item had there; an entry written before that names only the playlists.
        const places: ItemPlace[] = Array.isArray(entry.places)
          ? entry.places.flatMap((place: unknown) =>
              isRecord(place) && typeof place.playlistId === 'string'
                ? [{ playlistId: place.playlistId, ...(Number.isInteger(place.index) && (place.index as number) >= 0 ? { index: place.index as number } : {}) }]
                : []
            )
          : Array.isArray(entry.playlistIds)
            ? entry.playlistIds.filter((id): id is string => typeof id === 'string').map((playlistId) => ({ playlistId }))
            : []
        return { item, places }
      })
      .filter((x): x is { item: ServiceItem; places: ItemPlace[] } => x !== null)
    if (!folders[0]) return null
    return {
      id: folders[0].id,
      kind: 'folder',
      name: typeof value.name === 'string' ? value.name : folders[0].name,
      deletedAt: typeof value.deletedAt === 'number' ? value.deletedAt : nowStamp(),
      slides: items.reduce((n, { item }) => n + item.slides.length, 0),
      folder: { folders, items },
      playlistIds: []
    }
  }
  const playlist = isRecord(value.playlist) ? coercePlaylist(value.playlist) : null
  const schedule = !playlist && isRecord(value.schedule) ? coerceSchedule(value.schedule) : null
  const list = playlist ?? schedule
  if (list) {
    return {
      id: list.id,
      kind: playlist ? 'playlist' : 'schedule',
      name: typeof value.name === 'string' ? value.name : list.name,
      deletedAt: typeof value.deletedAt === 'number' ? value.deletedAt : nowStamp(),
      slides: 0,
      ...(playlist ? { playlist } : {}),
      ...(schedule ? { schedule } : {}),
      playlistIds: []
    }
  }
  const item = coerceItem(value.item)
  if (!item) return null
  return {
    id: typeof value.id === 'string' && value.id ? value.id : item.id,
    kind: typeof value.kind === 'string' ? value.kind : item.kind,
    name: typeof value.name === 'string' ? value.name : item.name,
    deletedAt: typeof value.deletedAt === 'number' ? value.deletedAt : nowStamp(),
    slides: typeof value.slides === 'number' ? value.slides : item.slides.length,
    item,
    playlistIds: Array.isArray(value.playlistIds)
      ? value.playlistIds.filter((id): id is string => typeof id === 'string')
      : []
  }
}

/* ------------------------------------------------------------- dialogues */

const openDialogFor = async (
  ctx: ServiceContext,
  options: Electron.OpenDialogOptions
): Promise<string[]> => {
  const win = ctx.mainWindow()
  const asked = { ...options, ...BOOKMARKED }
  const result = win ? await dialog.showOpenDialog(win, asked) : await dialog.showOpenDialog(asked)
  keepAccess(result.filePaths, result.bookmarks)
  return result.canceled ? [] : result.filePaths
}

/** The second argument of `doc:openDialog`, as its schema should now read. */
export type OpenDialogAsk = boolean | { multi?: boolean; directory?: boolean }

/**
 * What `doc:openDialog`'s second argument is asking the OS for.
 *
 * It started as "let them pick more than one", and every caller still passes a
 * plain boolean. It now also takes `{ directory: true }`, because a
 * ProPresenter workspace is a folder and the picker only ever offered files —
 * so the Integrations and recording pages both had a "Choose folder" button that
 * could not choose one. A dialog is files or folders, never both, so a folder
 * request also drops the file filters: they would sit there greyed out.
 *
 * The argument is `unknown` rather than `OpenDialogAsk` because it arrives from
 * the renderer over IPC and can be anything at all.
 */
export const openDialogRequest = (
  ask: unknown
): { properties: Array<'openFile' | 'openDirectory' | 'multiSelections'>; title: string; directory: boolean } => {
  const options = isRecord(ask) ? ask : null
  const directory = options?.directory === true
  const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> = [
    directory ? 'openDirectory' : 'openFile'
  ]
  if (ask === true || options?.multi === true) properties.push('multiSelections')
  return { properties, title: directory ? tr('Choose a folder') : tr('Choose a file'), directory }
}

/**
 * The open dialog under E2E: a spec hands it its answer as JSON paths in
 * AUTOSERMON_E2E_OPEN_PATHS (none is a cancel), and reads back in
 * AUTOSERMON_E2E_OPEN_ASKED what the OS would have been asked for — so a
 * "Browse" for a folder is proven to ask for a folder, not a file.
 */
export const e2eOpenDialog = (ask: ReturnType<typeof openDialogRequest>): OpenDialogResult => {
  process.env.AUTOSERMON_E2E_OPEN_ASKED = JSON.stringify(ask)
  let paths: string[] = []
  try {
    const stub = JSON.parse(process.env.AUTOSERMON_E2E_OPEN_PATHS ?? '[]') as unknown
    if (Array.isArray(stub)) paths = stub.filter((p): p is string => typeof p === 'string')
  } catch {
    paths = []
  }
  // A dialog that was not asked for several gives one, as the OS dialog
  // does: a spec staged for a multi-select case must not leak into a
  // single-file picker it never meant to answer.
  if (!ask.properties.includes('multiSelections')) paths = paths.slice(0, 1)
  return { canceled: paths.length === 0, paths }
}

/**
 * Ask where to save. Under E2E the OS dialog is replaced by a deterministic
 * temp path so the suite can drive exports end to end.
 */
const saveDialogFor = async (
  ctx: ServiceContext,
  options: Electron.SaveDialogOptions,
  e2ePath: string
): Promise<string | null> => {
  if (isE2E()) {
    await mkdir(e2eDir(), { recursive: true })
    return e2ePath
  }
  const win = ctx.mainWindow()
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  return result.canceled || !result.filePath ? null : result.filePath
}

/** What a whole service is sent as: the run sheet and the choir's lists. */
const SERVICE_FILTERS = [
  { get name() { return tr('Service documents') }, extensions: ['pdf', 'docx', 'txt', 'md', 'csv'] },
  { get name() { return tr('All files') }, extensions: ['*'] }
]

/* ------------------------------------------------------------ doc helpers */

/**
 * One service document, read into text and — where it has them — table cells.
 *
 * Cells only survive in a PDF, whose geometry says which numbers belonged to
 * which row. A Word table arrives as separate paragraphs with nothing joining
 * them, so a run sheet sent as .docx is read as prose.
 */
const readServiceDocument = async (file: string): Promise<SourceDocument> => {
  const name = basename(file)
  const buf = await readFile(file)
  const ext = extOf(file)
  if (ext === 'pdf') {
    const read = pdfText(new Uint8Array(buf))
    return { name, text: read.text, rows: read.rows.flat() }
  }
  if (ext === 'docx') return { name, text: docxText(new Uint8Array(buf)).text }
  return { name, text: buf.toString('utf8') }
}

const emptyCreated = (): ImportResult['created'] => ({
  items: [],
  playlists: [],
  themes: [],
  templates: [],
  schedules: []
})

/** Media goes into a document from its file, a piece at a time: a backup of hours of 4K video is never held in memory. */
const bundleSource = (): AssetBundleSource => ({
  locate: (id) => {
    const store = mediaStore()
    const asset = store?.get(id)
    if (!store || !asset) return null
    return {
      file: asset.file,
      mime: asset.mime,
      path: store.absPath(asset),
      name: asset.name,
      ...(asset.internal ? { internal: true } : {})
    }
  }
})

/** Past this much media an export or a restore says it has started: it takes some seconds. */
const LONG_COPY_BYTES = 500_000_000

/** "12 KB", "48.3 MB", "18.2 GB". */
const sizeText = (bytes: number): string =>
  bytes >= 1e9 ? inBytes(fixed(bytes / 1e9, 1), 3) : bytes >= 1e6 ? inBytes(fixed(bytes / 1e6, 1), 2) : inBytes(Math.max(1, Math.round(bytes / 1000)), 1)

/** "a.mp4, b.mp4 and 3 more": the files a toast names, a few of them. */
const someNames = (names: readonly string[]): string =>
  names.length <= 3
    ? names.join(', ')
    : trn(names.length - 3, '{names} and {n} more', '{names} and {n} more', { names: names.slice(0, 3).join(', ') })

/** Said when an export had to leave media out: a file the library lists that is gone from the disk or cannot be opened. */
const leftOutText = (names: readonly string[]): string =>
  trn(
    names.length,
    'A media file could not be read and was left out: {names}.',
    '{n} media files could not be read and were left out: {names}.',
    { names: someNames(names) }
  )

interface AbsorbedAssets {
  /** Document id → library id. */
  map: Map<Id, Id>
  /**
   * Files this import added that the document said nothing about — one
   * written before the internal flag. Its PowerPoint pictures are found by
   * which items use them, once those items are in (`markPowerPointOnly`).
   */
  unflagged: Set<Id>
  /** Document ids of the files the library did not have before this import. */
  added: Set<Id>
  /** The files in the document that could not be taken in. */
  failed: DocumentAsset[]
}

/** A file in a document past this is unpacked to disk and moved into the media folder, never held whole. */
const UNPACK_IN_MEMORY_BYTES = 64 * 1024 * 1024
/** The files the media folder takes from disk (importPaths); any other goes in from memory, as every one once did. */
const TAKEN_FROM_DISK = new Set([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS])
/** In the library folder: files on their way out of a document into the media folder, a folder each. */
const UNPACK_DIR = '.unpacking'

/**
 * One file from a document into the media library.
 *
 * A file's id is the SHA-256 of its bytes, so one whose id and size are here
 * already is the one here: it is handed back unread, as importBuffer would
 * after reading it, and restoring a backup on the computer it came from
 * copies none of its videos again. A small file goes in from memory; a large
 * one is unpacked to `scratch`, hashed on the way, and moved into the media
 * folder, so it is read once and never held whole.
 */
const takeAsset = async (store: MediaStore, asset: DocumentAsset, scratch: string): Promise<MediaAsset> => {
  const internal = asset.internal === true
  const here = store.get(asset.id)
  if (here && here.size === asset.size) return here
  if (asset.size <= UNPACK_IN_MEMORY_BYTES || !TAKEN_FROM_DISK.has(extOf(asset.file))) {
    return store.importBuffer(asset.file, await asset.read(), asset.mime, { internal })
  }
  const folder = join(scratch, randomUUID())
  await mkdir(folder, { recursive: true })
  try {
    const path = join(folder, basename(asset.file))
    const hash = await asset.unpack(path)
    const [imported] = await store.importPaths([path], { internal, hashes: new Map([[path, hash]]), move: true })
    if (!imported) throw new Error(tr('It could not be added to the media library.'))
    return imported
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Copy bundled media into the library; hashing means identical bytes keep their id.
 *
 * Each file keeps its internal flag, so restoring a backup or importing a
 * PowerPoint item does not put the deck's slide pictures into the dock.
 * Files are taken one at a time, so a backup's videos are never all in
 * memory at once; `scratch` is where a large one is unpacked on its way.
 */
const absorbAssets = async (assets: DocumentAsset[], scratch: string): Promise<AbsorbedAssets> => {
  const map = new Map<Id, Id>()
  const unflagged = new Set<Id>()
  const added = new Set<Id>()
  const failed: DocumentAsset[] = []
  const store = mediaStore()
  if (!store || assets.length === 0) return { map, unflagged, added, failed }
  const had = new Set(store.list().map((a) => a.id))
  for (const asset of assets) {
    try {
      const imported = await takeAsset(store, asset, scratch)
      map.set(asset.id, imported.id)
      if (!had.has(imported.id)) {
        added.add(asset.id)
        if (asset.internal === undefined) unflagged.add(imported.id)
      }
      had.add(imported.id)
    } catch (err) {
      failed.push(asset)
      log.warn(`library: bundled media "${asset.file}" could not be imported`, err)
    }
  }
  try {
    await store.flush()
  } catch (err) {
    log.warn('library: media index flush after import failed', err)
  }
  return { map, unflagged, added, failed }
}

/** Marks the unflagged files only the given PowerPoint items use as internal. */
const markPowerPointOnly = async (
  unflagged: Set<Id>,
  items: ServiceItem[],
  holders: AssetHolders
): Promise<void> => {
  const store = mediaStore()
  if (!store || unflagged.size === 0) return
  const marked = store.markInternal(powerPointOnly(unflagged, items, holders))
  if (marked > 0) {
    log.info(`library: ${marked} PowerPoint picture(s) from an older document made internal`)
    await store.flush()
  }
}

const retargetBackground = (background: Background, map: Map<Id, Id>): void => {
  if (!background.assetId) return
  const next = map.get(background.assetId)
  if (next) background.assetId = next
}

/** Rewrite asset references in place, without touching any other id. */
const retargetSlides = (slides: Slide[], map: Map<Id, Id>): void => {
  if (map.size === 0) return
  for (const slide of slides) {
    retargetBackground(slide.background, map)
    for (const layer of slide.layers) {
      if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) {
        const next = map.get(layer.assetId)
        if (next) layer.assetId = next
      }
    }
    for (const action of slide.actions ?? []) {
      if (action.kind !== 'media' && action.kind !== 'audio') continue
      const next = map.get(action.assetId)
      if (next) action.assetId = next
    }
  }
}

const retargetTheme = (theme: Theme, map: Map<Id, Id>): void => {
  if (map.size === 0) return
  retargetBackground(theme.background, map)
  for (const layer of theme.layers) {
    if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) {
      const next = map.get(layer.assetId)
      if (next) layer.assetId = next
    }
  }
}

/* -------------------------------------------------------- text to slides */

/** Optional richer surface the AI service may publish; absent in offline builds. */
type AiSlidesFn = (text: string, templateId: Id | null, hint?: string, draft?: TextTemplate) => Promise<Slide[]>

const aiSlideBridge = (ctx: ServiceContext): AiSlidesFn | null => {
  const ai: unknown = ctx.services.ai
  if (!isRecord(ai)) return null
  const fn = ai.slidesFromText
  return typeof fn === 'function' ? (fn as AiSlidesFn) : null
}

const AI_SLIDES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    slides: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          title: { type: 'string' },
          group: { type: 'string' }
        },
        required: ['text']
      }
    }
  },
  required: ['slides']
}

const parseLooseJson = (raw: string): unknown => {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const body = (fenced?.[1] ?? raw).trim()
  const start = body.search(/[[{]/)
  if (start < 0) return null
  try {
    return JSON.parse(body.slice(start)) as unknown
  } catch {
    return null
  }
}

/** Ask the configured model for slide splits; any wobble falls back to the splitter. */
const aiSlidesViaComplete = async (
  ctx: ServiceContext,
  text: string,
  template: TextTemplate
): Promise<SlideDraft[] | null> => {
  const ai = ctx.services.ai
  if (!ai?.configured()) return null

  const chosen = ai.defaults()
  const provider = template.aiProvider || chosen.provider
  const model = template.aiModel || (provider === chosen.provider ? chosen.model : '')

  try {
    const response = await ai.complete({
      provider,
      model,
      temperature: 0.2,
      json: AI_SLIDES_SCHEMA,
      messages: [
        {
          role: 'system',
          content: `${
            template.aiPrompt || 'Split the text into presentation slides.'
          }\nReply with JSON: {"slides":[{"text":"…","group":"…","title":"…"}]}. Keep the operator's wording.`
        },
        { role: 'user', content: text }
      ]
    })

    const parsed = parseLooseJson(response.text)
    const rows = Array.isArray(parsed) ? parsed : isRecord(parsed) ? parsed.slides : null
    if (!Array.isArray(rows)) return null

    const drafts = toDrafts(rows)
    return drafts.length > 0 ? drafts : null
  } catch (err) {
    log.warn('library: AI slide split failed, using the deterministic splitter', err)
    return null
  }
}

/* ------------------------------------------------------------------ module */

let store: LibraryStore | null = null

/** Stops watching the retention period; set while a library is open. */
let stopRetention: (() => void) | null = null

/** How often expired Recovery items are dropped while the app stays open. */
const RETENTION_SWEEP_MS = 60 * 60 * 1000

const mod: ServiceModule = {
  name: 'library',

  async register(ctx: ServiceContext): Promise<void> {
    /*
     * One library at a time. A second start over a first that was never
     * closed left the first's pending write running, and it landed later over
     * the files the new one had just read — the tests that restart a library
     * saw it as a layout that came back wrong one run in five.
     */
    if (store) await store.close().catch((err) => log.error('library: closing the previous library failed', err))
    stopRetention?.()
    const library = new LibraryStore(ctx)
    store = library

    try {
      await library.load()
    } catch (err) {
      log.error('library: failed to open the library', err)
      ctx.toast('error', tr('Your library could not be opened: {reason}', { reason: errorText(err) }))
    }
    // What a restore or an import was unpacking when the app last closed.
    void rm(join(ctx.paths.library, UNPACK_DIR), { recursive: true, force: true }).catch(() => undefined)

    /*
     * Recovery keeps deleted items for the period in Settings → Recovery. It
     * was applied only when the library opened, so a shorter period did
     * nothing until the next launch and a computer left on for weeks kept
     * items past their time. Now it is applied when the period changes and
     * once an hour.
     */
    const dropExpired = (): void => {
      const before = library.trash.length
      library.purgeExpired()
      if (library.trash.length === before) return
      // Written before the pictures go, as a purge by hand is: a crash between must not leave Recovery holding an item with no pictures.
      void library
        .flush()
        .then(() => ctx.services.media?.sweepInternal(library.takePurgedAssets()))
        .catch((err) => log.error('library: clearing expired items from recovery failed', err))
    }
    let days = ctx.settings().recovery.retentionDays
    const unsubscribe = ctx.onSettingsChanged((next) => {
      if (next.recovery.retentionDays === days) return
      days = next.recovery.retentionDays
      dropExpired()
    })
    const sweepMs = isE2E() ? Number(process.env.AUTOSERMON_E2E_RETENTION_SWEEP_MS) || RETENTION_SWEEP_MS : RETENTION_SWEEP_MS
    const sweeper = setInterval(dropExpired, sweepMs)
    sweeper.unref?.()
    stopRetention = () => {
      unsubscribe()
      clearInterval(sweeper)
      stopRetention = null
    }

    /* ------------------------------------------------- cross-service API */

    ctx.services.library = {
      snapshot: async () => library.snapshot(),
      getItem: (id) => library.getItem(id),
      saveItem: async (item) => saveItem(item),
      saveFolder: async (folder) => saveFolder(folder),
      savePlaylist: async (playlist) => savePlaylist(playlist),
      getTheme: (id) => library.getTheme(id),
      getTemplate: (id) => library.getTemplate(id),
      getSchedule: (id) => library.getSchedule(id),
      saveSchedule: async (schedule) => saveSchedule(schedule),
      getProp: (id) => library.getProp(id),
      getMessage: (id) => library.getMessage(id),
      getStageLayout: (id) => library.getStageLayout(id),
      getMacro: (id) => library.getMacro(id),
      macros: () => [...library.macros],
      putInOtherWords: (was, is) => library.putInOtherWords(was, is),
      timers: () => library.timers,
      saveTimer: (timer) => saveTimer(timer),
      macroCollections: () => [...library.macroCollections],
      messages: () => [...library.messages],
      messageThemeFor: (message) => library.messageThemeFor(message),
      rememberMessageValues: (id, values) => {
        const message = library.getMessage(id)
        if (!message || JSON.stringify(message.values) === JSON.stringify(values)) return
        message.values = { ...values }
        library.markDirty('messages')
      },
      assetHolders: () => library.assetHolders(),
      intact: () => library.intact(),
      usedInCopies: () => library.usedInCopies(),
      takePurgedAssets: () => library.takePurgedAssets()
    }

    /* ------------------------------------------------------------ items */

    function saveItem(raw: ServiceItem): ServiceItem {
      const incoming = coerceItem(raw)
      if (!incoming) throw new Error(tr('That presentation could not be saved.'))
      const existing = library.getItem(incoming.id)
      const saved: ServiceItem = {
        ...kindTold(incoming, library.folders),
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.items, saved)
      library.markItemsDirty([saved.id])
      // Nothing lives outside a folder, whoever saved it and however old the
      // caller is: an importer, a sync peer, a restored backup.
      library.settleFolders()
      return library.getItem(saved.id) ?? saved
    }

    /**
     * saveItem for several items at once: Move to folder, or a theme for a
     * selection. Each saveItem looks its item up and files the whole library
     * again, so a change to every song of a large library, sent one call an
     * item, was quadratic here. This is one pass, one filing and one write,
     * announced once with every id. Nothing is saved when one cannot be.
     * Resolves with the items as stored, in the order given.
     */
    function saveItems(raws: ServiceItem[]): ServiceItem[] {
      const incoming: ServiceItem[] = []
      for (const raw of raws) {
        const item = coerceItem(raw)
        if (!item) throw new Error(tr('Those presentations could not be saved.'))
        incoming.push(item)
      }
      if (incoming.length === 0) return []
      const stamp = nowStamp()
      const at = new Map(library.items.map((item, i) => [item.id, i]))
      for (const item of incoming) {
        const i = at.get(item.id)
        const existing = i === undefined ? undefined : library.items[i]
        const saved: ServiceItem = { ...kindTold(item, library.folders), createdAt: existing?.createdAt ?? item.createdAt, updatedAt: stamp }
        if (i === undefined) {
          at.set(saved.id, library.items.length)
          library.items.push(saved)
        } else {
          library.items[i] = saved
        }
      }
      library.markItemsDirty(incoming.map((item) => item.id))
      library.settleFolders()
      // Filing changes a record in place, so the places found above still hold.
      return incoming.map((item) => library.items[at.get(item.id)!]!)
    }

    ctx.handle('library:snapshot', async () => library.snapshot())
    ctx.handle('library:parts', async (collections: LibraryCollection[], itemIds?: Id[] | null) =>
      library.parts(Array.isArray(collections) ? collections : [], Array.isArray(itemIds) ? itemIds : null)
    )
    ctx.handle('library:looks', async (opts?: { names?: unknown }) => {
      const names = opts?.names
      return library.looks(names === false ? false : Array.isArray(names) ? names.filter((id): id is Id => typeof id === 'string') : true)
    })

    ctx.handle('library:saveItem', async (item) => saveItem(item))
    ctx.handle('library:saveItems', async (items) => saveItems(Array.isArray(items) ? items : []))

    ctx.handle('library:deleteItem', async (id) => {
      const item = library.getItem(id)
      if (!item) return
      const playlistIds: Id[] = []
      for (const playlist of library.playlists) {
        if (!playlist.itemIds.includes(id)) continue
        playlistIds.push(playlist.id)
        playlist.itemIds = playlist.itemIds.filter((entry) => entry !== id)
        playlist.updatedAt = nowStamp()
      }
      removeById(library.items, id)
      library.trash = library.trash.filter((entry) => entry.id !== id)
      library.trash.unshift({
        id: item.id,
        kind: item.kind,
        name: item.name,
        deletedAt: nowStamp(),
        slides: item.slides.length,
        item,
        playlistIds
      })
      // Named by id: a window drops it from the order and keeps every other item it holds.
      library.markItemsDirty([id])
      library.markDirty('playlists', 'trash')
      log.info(`library: "${item.name}" moved to recovery`)
    })

    ctx.handle('library:restoreItem', async (id) => {
      const at = library.trash.findIndex((entry) => entry.id === id)
      if (at < 0) {
        ctx.toast('warn', tr('That item is no longer in recovery.'))
        return
      }
      const [entry] = library.trash.splice(at, 1)
      if (entry.folder) {
        restoreFolder(entry.folder)
        ctx.toast('success', tr('“{name}” restored.', { name: entry.name }))
        return
      }
      if (entry.playlist || entry.schedule) {
        restoreList(entry)
        ctx.toast('success', tr('“{name}” restored.', { name: entry.name }))
        return
      }
      if (!entry.item) {
        library.markDirty('trash')
        return
      }
      upsert(library.items, entry.item)
      for (const playlistId of entry.playlistIds) {
        // As for a folder's items: a playlist waiting in Recovery takes it back there.
        const playlist = library.getPlaylist(playlistId) ?? library.trash.find((e) => e.playlist?.id === playlistId)?.playlist
        if (!playlist || playlist.itemIds.includes(entry.id)) continue
        playlist.itemIds.push(entry.id)
        playlist.updatedAt = nowStamp()
      }
      library.markItemsDirty([entry.id])
      library.markDirty('playlists', 'trash')
      // Its folder may have been deleted since: it is filed by kind rather than left in no folder.
      library.settleFolders()
      ctx.toast('success', tr('“{name}” restored.', { name: entry.name }))
    })

    /*
     * Gone for good, so a PowerPoint deck's pictures go with it — the ones no
     * other item, theme or screen still uses. Until now they were kept, since
     * an item in Recovery can be put back and must come back whole.
     */
    ctx.handle('library:purgeDeleted', async (id) => {
      if (typeof id === 'string' && id) {
        const before = library.trash.length
        library.forget(library.trash.filter((entry) => entry.id === id))
        library.trash = library.trash.filter((entry) => entry.id !== id)
        if (library.trash.length === before) return
        library.markDirty('trash')
        // Written first: a crash between the two must not leave Recovery holding an item whose pictures are gone.
        await library.flush()
        await ctx.services.media?.sweepInternal(library.takePurgedAssets())
        return
      }
      if (library.trash.length === 0) return
      const count = library.trash.length
      library.forget(library.trash)
      library.trash = []
      library.markDirty('trash')
      await library.flush()
      await ctx.services.media?.sweepInternal(library.takePurgedAssets())
      ctx.toast('info', trn(count, 'Removed {n} item permanently.', 'Removed {n} items permanently.'))
    })

    /** A presentation's copy, with ids of its own throughout. */
    const itemCopy = (source: ServiceItem, over: { name: string; folderId?: Id | null }): ServiceItem => {
      const copy = { ...structuredClone(source), ...over, id: makeId() }
      const slideIds = new Map<Id, Id>()
      // The original stays the one the ProPresenter sync keeps up to date.
      copy.tags = withoutOrigin(copy.tags)
      copy.createdAt = nowStamp()
      copy.updatedAt = copy.createdAt
      for (const slide of copy.slides) {
        const next = makeId()
        slideIds.set(slide.id, next)
        slide.id = next
        for (const layer of slide.layers) layer.id = makeId()
      }
      if (copy.arrangement) {
        copy.arrangement = copy.arrangement
          .map((slideId) => slideIds.get(slideId) ?? null)
          .filter((slideId): slideId is Id => slideId !== null)
      }
      return copy
    }

    /** A folder and every folder under it, that one first and each after the one it is in. */
    const folderTree = <T extends { id: Id; parentId: Id | null }>(folders: readonly T[], root: T): T[] => {
      const tree = [root]
      const inside = new Set([root.id])
      for (let at = 0; at < tree.length; at += 1) {
        for (const folder of folders) {
          if (folder.parentId !== tree[at]!.id || inside.has(folder.id)) continue
          inside.add(folder.id)
          tree.push(folder)
        }
      }
      return tree
    }

    /** Copies of a folder tree, by the id each is a copy of: the top one renamed beside the original, the rest named as they were. */
    const treeCopies = <T extends { id: Id; name: string; parentId: Id | null }>(folders: readonly T[], root: T): Map<Id, T> => {
      const copies = new Map<Id, T>()
      for (const folder of folderTree(folders, root)) {
        const top = folder === root
        copies.set(folder.id, {
          ...folder,
          id: makeId(),
          name: top
            ? copyName(
                folder.name,
                folders.filter((f) => f.parentId === folder.parentId).map((f) => f.name)
              )
            : folder.name,
          parentId: top ? folder.parentId : (copies.get(folder.parentId!)?.id ?? null)
        })
      }
      return copies
    }

    ctx.handle('library:duplicateItem', async (id) => {
      const source = library.getItem(id)
      if (!source) throw new Error(tr('That presentation is no longer in your library.'))
      const beside = library.items.filter((item) => (item.folderId ?? null) === (source.folderId ?? null))
      const copy = itemCopy(source, { name: copyName(source.name, beside.map((item) => item.name)) })

      const at = library.items.findIndex((item) => item.id === id)
      if (at >= 0) library.items.splice(at + 1, 0, copy)
      else library.items.push(copy)
      // Named: a window takes the copy and the order, not every item again.
      library.markItemsDirty([copy.id])
      return copy
    })

    /*
     * A folder beside the one it copies, with copies of the folders and the
     * presentations in it: last year's services as the start of this year's.
     * Saved and announced once, however much is in it.
     */
    ctx.handle('library:duplicateFolder', async (id) => {
      const root = library.folders.find((folder) => folder.id === id)
      if (!root) throw new Error(tr('That folder is no longer in your library.'))
      const folders = treeCopies(library.folders, root)
      const items = library.items.flatMap((item) => {
        const home = item.folderId ? folders.get(item.folderId) : undefined
        return home ? [itemCopy(item, { name: item.name, folderId: home.id })] : []
      })
      library.folders.push(...folders.values())
      library.markDirty('folders')
      if (items.length > 0) {
        library.items.push(...items)
        library.markItemsDirty(items.map((item) => item.id))
      }
      return { folders: [...folders.values()], items: items.map((item) => item.id) }
    })

    /* -------------------------------------------------------- playlists */

    function savePlaylist(raw: Playlist): Playlist {
      const incoming = coercePlaylist(raw)
      if (!incoming) throw new Error(tr('That service could not be saved.'))
      const existing = library.getPlaylist(incoming.id)
      const saved: Playlist = {
        ...incoming,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.playlists, saved)
      library.markDirty('playlists')
      return saved
    }

    ctx.handle('library:savePlaylist', async (playlist) => savePlaylist(playlist))

    /*
     * To Recovery, like an item.
     *
     * A playlist is a church's service order and a schedule its running order,
     * each of them an evening's work, and both used to go for good on one
     * click. Its items stay in the library either way.
     */
    ctx.handle('library:deletePlaylist', async (id) => {
      const playlist = removeById(library.playlists, id)
      if (!playlist) return
      toRecovery({ playlist })
      library.markDirty('playlists', 'trash')
      log.info(`library: playlist "${playlist.name}" moved to recovery`)
    })

    /* ---------------------------------------------------- playlist folders */

    ctx.handle('library:savePlaylistFolder', async (raw) => {
      const incoming = coercePlaylistFolder(raw)
      if (!incoming) throw new Error(tr('That folder could not be saved.'))
      // A folder may not go inside itself, or the list loops forever.
      for (let at: Id | null = incoming.parentId; at; at = library.playlistFolders.find((f) => f.id === at)?.parentId ?? null) {
        if (at === incoming.id) throw new Error(tr('A folder cannot go inside itself.'))
      }
      upsert(library.playlistFolders, incoming)
      library.markDirty('playlistFolders')
      return incoming
    })

    /** A playlist folder beside the one it copies, with copies of the folders and playlists in it. The presentations are not copied: a playlist names them. */
    ctx.handle('library:duplicatePlaylistFolder', async (id) => {
      const root = library.playlistFolders.find((folder) => folder.id === id)
      if (!root) throw new Error(tr('That folder is no longer in your library.'))
      const folders = treeCopies(library.playlistFolders, root)
      const now = nowStamp()
      const playlists = library.playlists.flatMap((playlist): Playlist[] => {
        const home = playlist.folderId ? folders.get(playlist.folderId) : undefined
        return home ? [{ ...structuredClone(playlist), id: makeId(), folderId: home.id, createdAt: now, updatedAt: now }] : []
      })
      // Right after the original: the two share a position when the list has been put in order.
      library.playlistFolders.splice(library.playlistFolders.indexOf(root) + 1, 0, ...folders.values())
      library.playlists.push(...playlists)
      library.markDirty('playlistFolders', ...(playlists.length > 0 ? (['playlists'] as const) : []))
      return { folders: [...folders.values()], playlists: playlists.map((playlist) => playlist.id) }
    })

    /*
     * A playlist folder goes with what is in it: the folders in it, and its
     * playlists to Recovery one by one, where each is restored to the top of
     * the list if its folder has gone.
     */
    ctx.handle('library:deletePlaylistFolder', async (id) => {
      if (!library.playlistFolders.some((f) => f.id === id)) return
      const inside = new Set([id])
      for (let grew = true; grew; ) {
        grew = false
        for (const f of library.playlistFolders) {
          if (f.parentId && inside.has(f.parentId) && !inside.has(f.id)) {
            inside.add(f.id)
            grew = true
          }
        }
      }
      const held = library.playlists.filter((p) => p.folderId && inside.has(p.folderId))
      for (const playlist of held) toRecovery({ playlist })
      library.playlists = library.playlists.filter((p) => !(p.folderId && inside.has(p.folderId)))
      library.playlistFolders = library.playlistFolders.filter((f) => !inside.has(f.id))
      library.markDirty('playlistFolders', ...(held.length ? (['playlists', 'trash'] as const) : []))
    })

    /** A drag in the playlist list: where each one moved now sits. */
    ctx.handle('library:arrangePlaylists', async (places) => {
      const folderIds = new Set(library.playlistFolders.map((f) => f.id))
      let playlists = false
      let folders = false
      for (const place of Array.isArray(places) ? places : []) {
        if (!place || typeof place.id !== 'string' || !Number.isFinite(place.position)) continue
        const parentId = typeof place.parentId === 'string' && folderIds.has(place.parentId) ? place.parentId : null
        if (place.kind === 'folder') {
          const folder = library.playlistFolders.find((f) => f.id === place.id)
          if (!folder) continue
          // Not inside itself or one of its own.
          let loops = false
          for (let at: Id | null = parentId; at; at = library.playlistFolders.find((f) => f.id === at)?.parentId ?? null) {
            if (at === folder.id) loops = true
            if (loops) break
          }
          if (loops) continue
          folder.parentId = parentId
          folder.position = place.position
          folders = true
        } else {
          const playlist = library.getPlaylist(place.id)
          if (!playlist) continue
          if (parentId) playlist.folderId = parentId
          else delete playlist.folderId
          playlist.position = place.position
          playlists = true
        }
      }
      if (folders) library.markDirty('playlistFolders')
      if (playlists) library.markDirty('playlists')
    })

    /** Files a deleted playlist or schedule in Recovery, newest first. */
    function toRecovery(what: { playlist: Playlist } | { schedule: Schedule }): void {
      const record = 'playlist' in what ? what.playlist : what.schedule
      library.trash = library.trash.filter((entry) => entry.id !== record.id)
      library.trash.unshift({
        id: record.id,
        kind: 'playlist' in what ? 'playlist' : 'schedule',
        name: record.name,
        deletedAt: nowStamp(),
        slides: 0,
        ...what,
        playlistIds: []
      })
    }

    /**
     * Puts a folder from Recovery back whole: its folders under their own ids
     * (at the top level when the folder above has gone since), its items, and
     * each item in the playlists it was in, where it stood.
     */
    function restoreFolder(trashed: TrashedFolder): void {
      const ids = new Set(trashed.folders.map((f) => f.id))
      for (const folder of trashed.folders) {
        const parentId = folder.parentId && (ids.has(folder.parentId) || library.folders.some((f) => f.id === folder.parentId)) ? folder.parentId : null
        upsert(library.folders, { ...folder, parentId })
      }
      const back: Array<{ itemId: Id; playlistId: Id; index: number }> = []
      for (const { item, places } of trashed.items) {
        upsert(library.items, item)
        for (const { playlistId, index } of places) back.push({ itemId: item.id, playlistId, index: index ?? Number.MAX_SAFE_INTEGER })
      }
      // Lowest index first: the items before each one are back by then, so each lands where it was.
      back.sort((a, b) => a.index - b.index)
      for (const { itemId, playlistId, index } of back) {
        // A playlist deleted since waits in Recovery: the item goes back into it there, and comes back with it.
        const playlist = library.getPlaylist(playlistId) ?? library.trash.find((e) => e.playlist?.id === playlistId)?.playlist
        if (!playlist || playlist.itemIds.includes(itemId)) continue
        playlist.itemIds.splice(Math.min(index, playlist.itemIds.length), 0, itemId)
        playlist.updatedAt = nowStamp()
      }
      if (trashed.items.length) library.markItemsDirty(trashed.items.map(({ item }) => item.id))
      library.markDirty('folders', 'playlists', 'trash')
    }

    /**
     * Puts a playlist or schedule from Recovery back, under its own id, so
     * whatever named it (an order of service's Songs, the Schedule page) finds it again.
     */
    function restoreList(entry: TrashEntry): void {
      if (entry.schedule) {
        upsert(library.schedules, { ...entry.schedule, updatedAt: nowStamp() })
        library.markDirty('schedules', 'trash')
        return
      }
      if (!entry.playlist) return
      const playlist = entry.playlist
      const headings = new Set((playlist.separators ?? []).map((sep) => sep.id))
      const itemIds: Id[] = []
      for (const [index, itemId] of playlist.itemIds.entries()) {
        if (headings.has(itemId) || library.getItem(itemId)) {
          itemIds.push(itemId)
          continue
        }
        // An item deleted since: it rejoins this playlist if it is restored too.
        const trashed = library.trash.find((other) => other.item && other.id === itemId)
        if (trashed) {
          if (!trashed.playlistIds.includes(playlist.id)) trashed.playlistIds.push(playlist.id)
          continue
        }
        // One that went with its folder rejoins where it stood when the folder is restored.
        const held = library.trash.flatMap((other) => other.folder?.items ?? []).find(({ item }) => item.id === itemId)
        if (held && !held.places.some((place) => place.playlistId === playlist.id)) held.places.push({ playlistId: playlist.id, index })
      }
      upsert(library.playlists, { ...playlist, itemIds, updatedAt: nowStamp() })
      library.markDirty('playlists', 'trash')
    }

    /* ---------------------------------------------------------- folders */

    function saveFolder(raw: Folder): Folder {
      const incoming = coerceFolder(raw)
      if (!incoming) throw new Error(tr('That folder could not be saved.'))
      // A folder may not become its own ancestor, or the sidebar loops forever.
      if (incoming.parentId === incoming.id) incoming.parentId = null
      let cursor = incoming.parentId
      const seen = new Set<Id>([incoming.id])
      while (cursor) {
        if (seen.has(cursor)) {
          incoming.parentId = null
          break
        }
        seen.add(cursor)
        cursor = library.folders.find((entry) => entry.id === cursor)?.parentId ?? null
      }
      upsert(library.folders, incoming)
      library.markDirty('folders')
      return incoming
    }

    ctx.handle('library:saveFolder', async (folder) => saveFolder(folder))

    /*
     * A folder goes with everything in it, into Recovery as one entry, as a
     * folder does in Finder or ProPresenter.
     *
     * Its items used to move up a level, and a top-level folder's went back to
     * the folder for their kind, which was made again if it had gone: deleting
     * Presentations or Service assets put the same folder straight back (12 Oct).
     */
    ctx.handle('library:deleteFolder', async (id) => {
      const root = library.folders.find((f) => f.id === id)
      if (!root) return
      const inside = new Set([id])
      for (let grew = true; grew; ) {
        grew = false
        for (const f of library.folders) {
          if (f.parentId && inside.has(f.parentId) && !inside.has(f.id)) {
            inside.add(f.id)
            grew = true
          }
        }
      }
      const folders = [root, ...library.folders.filter((f) => f.id !== id && inside.has(f.id))]
      const held = library.items.filter((item) => item.folderId && inside.has(item.folderId))
      const heldIds = new Set(held.map((item) => item.id))
      // Each item's index in each playlist, read before any of them leaves it, so a restore puts the service back in its order.
      const places = new Map<Id, ItemPlace[]>()
      for (const playlist of library.playlists) {
        if (!playlist.itemIds.some((entry) => heldIds.has(entry))) continue
        playlist.itemIds.forEach((entry, index) => {
          if (heldIds.has(entry)) places.set(entry, [...(places.get(entry) ?? []), { playlistId: playlist.id, index }])
        })
        playlist.itemIds = playlist.itemIds.filter((entry) => !heldIds.has(entry))
        playlist.updatedAt = nowStamp()
      }
      const items = held.map((item) => ({ item, places: places.get(item.id) ?? [] }))
      library.folders = library.folders.filter((f) => !inside.has(f.id))
      library.items = library.items.filter((item) => !(item.folderId && inside.has(item.folderId)))
      library.markDirty('folders')
      // An empty folder is simply gone; one that held something can be put back whole.
      if (items.length === 0 && folders.length === 1) return
      library.trash = library.trash.filter((entry) => entry.id !== id)
      library.trash.unshift({
        id,
        kind: 'folder',
        name: root.name,
        deletedAt: nowStamp(),
        slides: held.reduce((n, item) => n + item.slides.length, 0),
        folder: { folders, items },
        playlistIds: []
      })
      if (held.length) library.markItemsDirty(held.map((item) => item.id))
      library.markDirty('playlists', 'trash')
      log.info(`library: folder "${root.name}" moved to recovery with ${held.length} item(s)`)
    })

    /* ----------------------------------------------------------- themes */

    ctx.handle('library:saveTheme', async (theme) => {
      const incoming = coerceTheme(theme)
      if (!incoming) throw new Error(tr('That theme could not be saved.'))
      const existing = library.getTheme(incoming.id)
      const saved: Theme = {
        ...incoming,
        // The starter pack stays flagged as system however it is edited.
        system: existing?.system ?? incoming.system,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.themes, saved)
      library.unremove('themes', saved.id)
      library.markDirty('themes')
      // The browser display paints from memory: it takes the edit now, not after the write.
      ctx.services.server?.refreshDisplay?.()
      return saved
    })

    ctx.handle('library:deleteTheme', async (id) => {
      const theme = library.getTheme(id)
      if (!theme) return
      removeById(library.themes, id)
      // A built-in the church deletes stays deleted (load adds missing ones back).
      if (theme.system) library.markRemoved('themes', id)
      const touched: Id[] = []
      for (const item of library.items) {
        if (item.themeId !== id) continue
        item.themeId = null
        item.updatedAt = nowStamp()
        touched.push(item.id)
      }
      library.markDirty('themes')
      if (touched.length) library.markItemsDirty(touched)
      ctx.services.server?.refreshDisplay?.()
      /*
       * Nor may new items keep starting in a theme that is gone, nor the
       * screens set verses or AI notes in one: they take the ones that ship.
       */
      const settings = ctx.settings()
      const display: { scriptureLayoutId?: null; notesLayoutId?: null } = {}
      if (settings.display.scriptureLayoutId === id) display.scriptureLayoutId = null
      if (settings.display.notesLayoutId === id) display.notesLayoutId = null
      const clearsDefault = settings.ui.defaultThemeId === id
      if (clearsDefault || Object.keys(display).length > 0) {
        try {
          await ctx.patchSettings({
            ...(clearsDefault ? { ui: { defaultThemeId: null } } : {}),
            ...(Object.keys(display).length > 0 ? { display } : {})
          })
        } catch (err) {
          log.warn('library: could not clear the settings that named the theme', err)
        }
      }
    })

    /**
     * The theme new items start in, when it still exists.
     *
     * Items imported from words alone — lyrics, song sheets, text — are made
     * here rather than in the renderer, so they are given it here.
     */
    const defaultTheme = (): Theme | null => {
      const id = ctx.settings().ui.defaultThemeId
      return (id ? library.getTheme(id) : undefined) ?? null
    }

    /* -------------------------------------------------------- templates */

    ctx.handle('library:saveTemplate', async (template) => {
      const incoming = coerceTemplate(template)
      if (!incoming) throw new Error(tr('That template could not be saved.'))
      const existing = library.getTemplate(incoming.id)
      const saved: TextTemplate = {
        ...incoming,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.templates, saved)
      library.markDirty('templates')
      return saved
    })

    ctx.handle('library:deleteTemplate', async (id) => {
      if (!removeById(library.templates, id)) return
      library.markDirty('templates')
    })

    /* -------------------------------------------------------- schedules */

    ctx.handle('library:saveSchedule', async (schedule) => saveSchedule(schedule))

    function saveSchedule(raw: Schedule): Schedule {
      const incoming = coerceSchedule(raw)
      if (!incoming) throw new Error(tr('That schedule could not be saved.'))
      const existing = library.getSchedule(incoming.id)
      const saved: Schedule = {
        ...incoming,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      const settled = existing ? saved : library.onOwnTimers(saved)
      upsert(library.schedules, settled)
      library.markDirty('schedules')
      return settled
    }

    ctx.handle('library:deleteSchedule', async (id) => {
      const schedule = removeById(library.schedules, id)
      if (!schedule) return
      toRecovery({ schedule })
      library.markDirty('schedules', 'trash')
      log.info(`library: schedule "${schedule.name}" moved to recovery`)
    })

    /* ------------------------------------------------- theme categories */

    ctx.handle('library:saveThemeCategory', async (raw) => {
      const incoming = coerceThemeCategory(raw)
      if (!incoming) throw new Error(tr('A category needs a name.'))
      const existing = library.themeCategories.find((entry) => entry.id === incoming.id)
      // Two of one name could not be told apart in a menu: the second is "Christmas 2".
      const others = library.themeCategories.filter((entry) => entry.id !== incoming.id)
      const taken = others.some((entry) => entry.name.toLowerCase() === incoming.name.toLowerCase())
      const saved: ThemeCategory = {
        ...incoming,
        name: taken ? freeCategoryName(others, incoming.name) : incoming.name,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.themeCategories, saved)
      library.markDirty('themeCategories')
      return saved
    })

    ctx.handle('library:deleteThemeCategory', async (id) => {
      if (isFixedCategory(id)) throw new Error(tr('System and My themes cannot be deleted.'))
      if (!removeById(library.themeCategories, id)) return
      library.markDirty('themeCategories')
      // Never a theme with it: each goes back where it started, System for one that ships and My themes for the church's.
      let moved = false
      for (const theme of library.themes) {
        if (theme.categoryId !== id) continue
        delete theme.categoryId
        theme.updatedAt = nowStamp()
        moved = true
      }
      if (moved) library.markDirty('themes')
    })

    /* ----------------------------------------------------------- macros */

    ctx.handle('macros:save', async (raw, collectionId) => {
      const incoming = coerceMacro(raw)
      if (!incoming) throw new Error(tr('That macro could not be saved.'))
      const existing = library.getMacro(incoming.id)
      const saved: Macro = { ...incoming, createdAt: existing?.createdAt ?? incoming.createdAt, updatedAt: nowStamp() }
      upsert(library.macros, saved)
      library.markDirty('macros')
      if (!existing) {
        // A new one goes where it was made: the collection open in the Macros tab, else the first.
        const list = library.macroCollections
        const into = list.find((c) => c.id === collectionId) ?? list[0]
        library.macroCollections = library.settledMacroCollections(
          list.map((c) => (c === into && !c.macroIds.includes(saved.id) ? { ...c, macroIds: [...c.macroIds, saved.id] } : c))
        )
        library.markDirty('macroCollections')
      }
      return saved
    })

    ctx.handle('macros:delete', async (id) => {
      if (typeof id !== 'string' || !id) return
      if (!removeById(library.macros, id)) return
      library.markDirty('macros')
      library.macroCollections = library.settledMacroCollections(library.macroCollections)
      library.markDirty('macroCollections')
    })

    ctx.handle('macros:saveCollections', async (raw) => {
      if (!Array.isArray(raw)) throw new Error(tr('Those macro collections could not be saved.'))
      const list = raw.map(coerceMacroCollection).filter((c): c is MacroCollection => c !== null)
      library.macroCollections = library.settledMacroCollections(list)
      library.markDirty('macroCollections')
      return [...library.macroCollections]
    })

    /* ----------------------------------------------------------- timers */

    function saveTimer(raw: unknown): AppTimer {
      const incoming = coerceAppTimer(raw)
      if (!incoming) throw new Error(tr('That timer could not be saved.'))
      const existing = library.getTimer(incoming.id)
      const saved: AppTimer = {
        ...incoming,
        name: freeTimerName(library.timers, incoming.name, incoming.id),
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.timers, saved)
      library.markDirty('timers')
      // A message names the timer it shows ({Timer: Welcome}): it goes on showing it under its new name.
      if (existing && existing.name !== saved.name) {
        for (const message of library.messages) {
          const text = withTimerRenamed(message.text, existing.name, saved.name)
          if (text === message.text) continue
          message.text = text
          message.updatedAt = nowStamp()
          library.markDirty('messages')
          const theme = library.messageThemeFor(message)
          if (theme) ctx.services.program?.refreshMessage(message, theme)
        }
      }
      ctx.services.timers?.refresh()
      return saved
    }

    ctx.handle('timers:save', async (raw) => saveTimer(raw))

    ctx.handle('timers:delete', async (id) => {
      if (typeof id !== 'string' || !id) return
      if (!removeById(library.timers, id)) return
      library.markDirty('timers')
      ctx.services.timers?.refresh()
    })

    /* ------------------------------------------------------------ props */

    ctx.handle('props:list', async () => [...library.props])

    ctx.handle('props:save', async (raw) => {
      const incoming = coerceProp(raw)
      if (!incoming) throw new Error(tr('That prop could not be saved.'))
      const existing = library.getProp(incoming.id)
      const saved: Prop = {
        ...incoming,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.props, saved)
      library.markDirty('props')
      // Edited while it is up: the screens show what was saved, in the same place.
      ctx.services.program?.refreshProp(saved)
      return saved
    })

    ctx.handle('props:delete', async (id) => {
      if (typeof id !== 'string' || !id) return
      // Off the screens first: a prop that no longer exists cannot be taken down later.
      ctx.services.program?.hideProp(id)
      if (!removeById(library.props, id)) return
      library.markDirty('props')
    })

    /* --------------------------------------------------------- messages */

    ctx.handle('messages:save', async (raw) => {
      const incoming = coerceMessage(raw)
      if (!incoming) throw new Error(tr('That message could not be saved.'))
      const existing = library.getMessage(incoming.id)
      const saved: Message = {
        ...incoming,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.messages, saved)
      library.markDirty('messages')
      const theme = library.messageThemeFor(saved)
      if (theme) ctx.services.program?.refreshMessage(saved, theme)
      return saved
    })

    ctx.handle('messages:delete', async (id) => {
      if (typeof id !== 'string' || !id) return
      ctx.services.program?.hideMessage(id)
      if (!removeById(library.messages, id)) return
      library.markDirty('messages')
    })

    ctx.handle('messages:saveTheme', async (raw) => {
      const incoming = coerceMessageTheme(raw)
      if (!incoming) throw new Error(tr('That message theme could not be saved.'))
      const existing = library.getMessageTheme(incoming.id)
      const saved: MessageTheme = {
        ...incoming,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      upsert(library.messageThemes, saved)
      library.markDirty('messageThemes')
      // Messages up in this theme take the new look where they stand.
      for (const up of ctx.services.program?.state().messages ?? []) {
        const message = library.getMessage(up.id)
        if (message && library.messageThemeFor(message)?.id === saved.id) {
          ctx.services.program?.refreshMessage(message, saved)
        }
      }
      return saved
    })

    ctx.handle('messages:deleteTheme', async (id) => {
      if (typeof id !== 'string' || !id) return
      if (!removeById(library.messageThemes, id)) return
      library.markDirty('messageThemes')
      /*
       * Its messages keep pointing at it and are shown in the first theme
       * left (messageThemeFor), so none of them stops working; one that is up
       * now changes to that look.
       */
      for (const up of ctx.services.program?.state().messages ?? []) {
        const message = library.getMessage(up.id)
        const theme = message ? library.messageThemeFor(message) : undefined
        if (message && theme && message.themeId === id) ctx.services.program?.refreshMessage(message, theme)
      }
    })

    /* ---------------------------------------------------- stage layouts */

    ctx.handle('library:saveStageLayout', async (raw) => {
      const incoming = coerceStageLayout(raw)
      if (!incoming) throw new Error(tr('That stage layout could not be saved.'))
      const existing = library.getStageLayout(incoming.id)
      const saved: StageLayout = {
        ...incoming,
        createdAt: existing?.createdAt ?? incoming.createdAt,
        updatedAt: nowStamp()
      }
      // Shipped is a fact about the layout, not something a save can claim or drop.
      if (existing?.system) saved.system = true
      else delete saved.system
      upsert(library.stageLayouts, saved)
      library.unremove('stageLayouts', saved.id)
      library.markDirty('stageLayouts')
      return saved
    })

    ctx.handle('library:deleteStageLayout', async (id) => {
      if (typeof id !== 'string' || !id) return
      const layout = library.getStageLayout(id)
      if (!layout) return
      // One stays, so a stage screen always has a layout to fall back to (stageLayoutFor).
      if (library.stageLayouts.length <= 1) throw new Error(tr('At least one layout is required.'))
      removeById(library.stageLayouts, id)
      library.markDirty('stageLayouts')
      if (layout.system) library.markRemoved('stageLayouts', id)
    })

    ctx.handle('library:duplicateStageLayout', async (id) => {
      const source = typeof id === 'string' && id ? library.getStageLayout(id) : undefined
      if (!source) throw new Error(tr('That stage layout is no longer in the library.'))
      const copy = JSON.parse(JSON.stringify(source)) as StageLayout
      const now = nowStamp()
      copy.id = makeId()
      copy.name = copyName(source.name, library.stageLayouts.map((layout) => layout.name))
      copy.objects = copy.objects.map((object) => ({ ...object, id: makeId() }))
      copy.createdAt = now
      copy.updatedAt = now
      delete copy.system
      library.stageLayouts.push(copy)
      library.markDirty('stageLayouts')
      return copy
    })

    /* ----------------------------------------------------------- search */

    ctx.handle('library:search', async (q) => library.search(typeof q === 'string' ? q : ''))

    /* ------------------------------------------------------------ export */

    /** One item's file: the item, the theme it wears, and the media both use. */
    const itemDocument = (item: ServiceItem): { payload: unknown; assetIds: Id[] } => {
      const assetIds = new Set<Id>()
      const theme = item.themeId ? library.getTheme(item.themeId) : undefined
      const themes = theme ? [theme] : []
      collectItemAssets([item], assetIds)
      collectThemeAssets(themes, assetIds)
      return { payload: { item, themes }, assetIds: [...assetIds] }
    }

    /**
     * Several items picked in the library, one file each, into a folder asked
     * for once. A file already there is never written over: the new one takes
     * a number, as two items of the same name do.
     */
    const exportItems = async (items: ServiceItem[]): Promise<SaveDialogResult> => {
      const extension = DOC_EXTENSIONS.item
      let folder: string
      if (isE2E()) {
        // A fixed folder, emptied first, so a spec reads back exactly what this export wrote.
        folder = join(e2eDir(), 'items')
        await rm(folder, { recursive: true, force: true })
        await mkdir(folder, { recursive: true })
      } else {
        const [chosen] = await openDialogFor(ctx, {
          title: trn(items.length, 'Export {n} presentation', 'Export {n} presentations'),
          buttonLabel: tr('Export here'),
          properties: ['openDirectory', 'createDirectory']
        })
        if (!chosen) return { canceled: true, path: null }
        folder = chosen
      }

      // Lower case: Windows and macOS see "Grace.asitem" and "grace.asitem" as one file.
      const taken = new Set((await readdir(folder).catch(() => [] as string[])).map((entry) => entry.toLowerCase()))
      let written = 0
      const failed: Array<{ name: string; err: unknown }> = []
      const missing = new Set<string>()
      for (const item of items) {
        const stem = safeFileName(item.name, 'Presentation')
        let fileName = `${stem}.${extension}`
        for (let n = 2; taken.has(fileName.toLowerCase()); n += 1) fileName = `${stem} ${n}.${extension}`
        taken.add(fileName.toLowerCase())
        const { payload, assetIds } = itemDocument(item)
        try {
          const done = await writeDocument(join(folder, fileName), 'item', payload, assetIds, bundleSource(), { version: appVersion() })
          for (const name of done.missing) missing.add(name)
          written += 1
        } catch (err) {
          log.error(`library: export of "${item.name}" failed`, err)
          failed.push({ name: item.name, err })
        }
      }

      if (failed.length > 0) {
        const [first] = failed
        const said = { name: first.name, reason: errorText(first.err) }
        ctx.toast(
          'error',
          failed.length > 1
            ? trn(failed.length - 1, 'Could not export "{name}" and {n} more: {reason}', 'Could not export "{name}" and {n} more: {reason}', said)
            : tr('Could not export "{name}": {reason}', said)
        )
      }
      if (missing.size > 0) {
        log.warn(`library: media left out of the export, could not be read: ${[...missing].join(', ')}`)
        ctx.toast('warn', leftOutText([...missing]))
      }
      if (written === 0) return { canceled: true, path: null }
      ctx.toast('success', trn(written, 'Exported {n} presentation to {folder}', 'Exported {n} presentations to {folder}', { folder }))
      log.info(`library: exported ${written} items to ${folder}`)
      return { canceled: false, path: folder }
    }

    const exportDocument = async (kind: AutoSermonDocKind, ids: Id[], options: { media?: boolean } = {}): Promise<SaveDialogResult> => {
      const extension = DOC_EXTENSIONS[kind]
      const assetIds = new Set<Id>()
      let payload: unknown = null
      let name = 'AutoSermon'

      switch (kind) {
        case 'service': {
          const playlist =
            ids.map((id) => library.getPlaylist(id)).find((entry): entry is Playlist => Boolean(entry)) ??
            null
          const items = playlist
            ? playlist.itemIds
                .map((id) => library.getItem(id))
                .filter((item): item is ServiceItem => Boolean(item))
            : ids.map((id) => library.getItem(id)).filter((item): item is ServiceItem => Boolean(item))
          if (!playlist && items.length === 0) {
            ctx.toast('warn', tr('Select a playlist or some presentations to export first.'))
            return { canceled: true, path: null }
          }
          const at = nowStamp()
          const resolved: Playlist = playlist ?? {
            id: makeId(),
            name: tr('Exported service'),
            itemIds: items.map((item) => item.id),
            date: dateStamp(),
            createdAt: at,
            updatedAt: at
          }
          const themeIds = new Set(
            items.map((item) => item.themeId).filter((id): id is Id => typeof id === 'string')
          )
          const themes = [...themeIds]
            .map((id) => library.getTheme(id))
            .filter((theme): theme is Theme => Boolean(theme))
          const itemIdSet = new Set(items.map((item) => item.id))
          const schedule = library.schedules.find((entry) =>
            entry.sessions.some((session) => session.triggerItemId && itemIdSet.has(session.triggerItemId))
          )
          collectItemAssets(items, assetIds)
          collectThemeAssets(themes, assetIds)
          name = resolved.name
          payload = schedule
            ? { playlist: resolved, items, themes, schedule }
            : { playlist: resolved, items, themes }
          break
        }
        case 'item': {
          const items = [...new Set(ids)].map((id) => library.getItem(id)).filter((entry): entry is ServiceItem => Boolean(entry))
          const item = items[0]
          if (!item) {
            ctx.toast('warn', tr('Select a presentation to export first.'))
            return { canceled: true, path: null }
          }
          if (items.length > 1) return exportItems(items)
          const document = itemDocument(item)
          for (const id of document.assetIds) assetIds.add(id)
          name = item.name
          payload = document.payload
          break
        }
        case 'theme': {
          const theme = ids.map((id) => library.getTheme(id)).find((entry): entry is Theme => Boolean(entry))
          if (!theme) {
            ctx.toast('warn', tr('Select a theme to export first.'))
            return { canceled: true, path: null }
          }
          collectThemeAssets([theme], assetIds)
          name = theme.name
          payload = { theme }
          break
        }
        case 'template': {
          const templates = ids
            .map((id) => library.getTemplate(id))
            .filter((entry): entry is TextTemplate => Boolean(entry))
          if (templates.length === 0) {
            ctx.toast('warn', tr('Select a template to export first.'))
            return { canceled: true, path: null }
          }
          // `template` keeps the file readable by an older build; `templates`
          // is what makes "Export all" mean all of them.
          name = templates.length === 1 ? templates[0].name : `${templates.length} templates`
          payload = { template: templates[0], templates }
          break
        }
        case 'schedule': {
          const schedule = ids
            .map((id) => library.getSchedule(id))
            .find((entry): entry is Schedule => Boolean(entry))
          if (!schedule) {
            ctx.toast('warn', tr('Select a schedule to export first.'))
            return { canceled: true, path: null }
          }
          name = schedule.name
          payload = { schedule }
          break
        }
        case 'backup': {
          const media = mediaStore()?.list() ?? []
          // Without its files the backup still lists them: a restore names any the computer lacks.
          const withMedia = options.media !== false
          if (withMedia) for (const asset of media) assetIds.add(asset.id)
          name = `AutoSermon-backup-${dateStamp()}${withMedia ? '' : '-no-media'}`
          payload = backupPayload(ctx, library, media)
          break
        }
        default: {
          // Translations are installed, indexed and removed by the Bible
          // service; the library never holds their verse payload.
          ctx.toast('info', tr('Manage Bible translations in the Bible tab.'))
          return { canceled: true, path: null }
        }
      }

      const fileName = `${safeFileName(name)}.${extension}`
      const target = await saveDialogFor(
        ctx,
        {
          title: tr('Export {kind}', { kind: DOC_LABELS[kind] }),
          defaultPath: fileName,
          filters: [{ name: DOC_LABELS[kind], extensions: [extension] }]
        },
        join(e2eDir(), `${kind}.${extension}`)
      )
      if (!target) return { canceled: true, path: null }

      // Gigabytes of video take a while to copy: say it has started.
      const mediaBytes = [...assetIds].reduce((sum, id) => sum + (mediaStore()?.get(id)?.size ?? 0), 0)
      if (mediaBytes >= LONG_COPY_BYTES) ctx.toast('info', tr('Exporting {file} · {size} of media…', { file: basename(target), size: sizeText(mediaBytes) }))

      try {
        const written = await writeDocument(target, kind, payload, [...assetIds], bundleSource(), {
          version: appVersion()
        })
        ctx.toast(
          'success',
          written.assets > 0
            ? trn(written.assets, 'Exported {file} with {n} media file · {size}.', 'Exported {file} with {n} media files · {size}.', {
                file: basename(target),
                size: sizeText(written.bytes)
              })
            : tr('Exported {file} · {size}.', { file: basename(target), size: sizeText(written.bytes) })
        )
        // A backup without a video it should hold is found out on the day it is needed; say so now.
        if (written.missing.length > 0) {
          log.warn(`library: media left out of ${target}, could not be read: ${written.missing.join(', ')}`)
          ctx.toast('warn', leftOutText(written.missing))
        }
        log.info(`library: exported ${kind} to ${target}`)
        return { canceled: false, path: target }
      } catch (err) {
        log.error('library: export failed', err)
        ctx.toast('error', tr('Export failed: {reason}', { reason: errorText(err) }))
        return { canceled: true, path: null }
      }
    }

    ctx.handle('doc:export', async (kind, ids) => {
      const safeKind: AutoSermonDocKind = typeof kind === 'string' && kind in DOC_EXTENSIONS ? kind : 'item'
      const safeIds = Array.isArray(ids) ? ids.filter((id): id is Id => typeof id === 'string') : []
      return exportDocument(safeKind, safeIds)
    })

    ctx.handle('doc:backup', async (options) =>
      exportDocument('backup', [], { media: !(options && typeof options === 'object' && options.media === false) })
    )

    /* ------------------------------------------------------------ import */

    /** Where a document's large files are unpacked on their way into the media folder. */
    const unpackDir = join(ctx.paths.library, UNPACK_DIR)

    /** Merge one validated AutoSermon document into the library, re-idding it; gives how many of its media files could not be taken in. */
    const absorbDocument = async (
      document: ReadDocumentResult,
      created: ImportResult['created']
    ): Promise<number> => {
      const remap = createRemap()
      const absorbed = await absorbAssets(document.assets, unpackDir)
      for (const [oldId, newId] of absorbed.map) remap.keep(oldId, newId)
      const addedItems: ServiceItem[] = []

      const origins = originKeys(library.items)
      const importCtx: ImportContext = {
        remap,
        isBuiltIn: (id) => library.knowsId(id),
        hasAsset: (id) => mediaStore()?.has(id) ?? false,
        hasOrigin: (key) => origins.has(key)
      }

      const addThemes = (themes: Theme[]): void => {
        for (const theme of reidThemes(themes, importCtx)) {
          upsert(library.themes, theme)
          created.themes.push(theme.id)
        }
        if (themes.length > 0) library.markDirty('themes')
      }

      const addItems = (items: ServiceItem[], schedules: readonly Schedule[] = []): ServiceItem[] => {
        const cloned = reidItems(items, importCtx)
        // The sessions that came with them get their new ids first, so a slide's timer link follows its session.
        for (const schedule of schedules) for (const session of schedule.sessions) remap.assign(session.id)
        relinkItems(cloned, importCtx)
        for (const item of cloned) {
          upsert(library.items, item)
          created.items.push(item.id)
        }
        if (cloned.length > 0) library.markItemsDirty(cloned.map((item) => item.id))
        addedItems.push(...cloned)
        return cloned
      }

      const body = document.body
      switch (body.kind) {
        case 'service': {
          addThemes(body.service.themes)
          addItems(body.service.items, body.service.schedule ? [body.service.schedule] : [])
          const playlist = reidPlaylist(body.service.playlist, importCtx)
          upsert(library.playlists, playlist)
          created.playlists.push(playlist.id)
          library.markDirty('playlists')
          if (body.service.schedule) {
            const schedule = library.onOwnTimers(reidSchedule(body.service.schedule, importCtx))
            upsert(library.schedules, schedule)
            created.schedules.push(schedule.id)
            library.markDirty('schedules')
          }
          break
        }
        case 'item': {
          addThemes(body.item.themes)
          addItems([body.item.item])
          break
        }
        case 'theme': {
          addThemes([body.theme])
          break
        }
        case 'template': {
          // Prefer the list; fall back to the single one an older file has.
          const incoming = body.templates?.length ? body.templates : [body.template]
          for (const raw of incoming) {
            const template = reidTemplate(raw, importCtx)
            if (!template) continue
            upsert(library.templates, template)
            created.templates.push(template.id)
          }
          if (created.templates.length > 0) library.markDirty('templates')
          break
        }
        case 'schedule': {
          const schedule = library.onOwnTimers(reidSchedule(body.schedule, importCtx))
          upsert(library.schedules, schedule)
          created.schedules.push(schedule.id)
          library.markDirty('schedules')
          break
        }
        case 'layout': {
          // A scripture or AI notes layout exported before 1.0.14 comes in as the theme it is now.
          const layout = reidLayout(body.layout, importCtx)
          if (layout) {
            const theme = layoutTheme(layout)
            upsert(library.themes, theme)
            created.themes.push(theme.id)
            library.markDirty('themes')
          }
          break
        }
        case 'backup': {
          // Importing a backup merges it alongside the current library;
          // `doc:restore` is the one that replaces everything.
          const folders = reidFolders(body.backup.folders, importCtx)
          for (const folder of folders) upsert(library.folders, folder)
          if (folders.length > 0) library.markDirty('folders')

          addThemes(body.backup.themes)

          for (const raw of body.backup.templates) {
            const template = reidTemplate(raw, importCtx)
            if (!template) continue
            upsert(library.templates, template)
            created.templates.push(template.id)
            library.markDirty('templates')
          }
          // Its categories alongside the ones here, and the layouts of one from before 1.0.14 as the themes they are now.
          for (const category of body.backup.themeCategories ?? []) {
            if (library.themeCategories.some((entry) => entry.id === category.id)) continue
            library.themeCategories.push(category)
            library.markDirty('themeCategories')
          }
          for (const raw of body.backup.layouts ?? []) {
            const layout = reidLayout(raw, importCtx)
            if (!layout) continue
            const theme = layoutTheme(layout)
            upsert(library.themes, theme)
            created.themes.push(theme.id)
            library.markDirty('themes')
          }

          addItems(body.backup.items, body.backup.schedules)

          for (const raw of body.backup.playlists) {
            const playlist = reidPlaylist(raw, importCtx)
            upsert(library.playlists, playlist)
            created.playlists.push(playlist.id)
            library.markDirty('playlists')
          }
          for (const raw of body.backup.schedules) {
            const schedule = library.onOwnTimers(reidSchedule(raw, importCtx))
            upsert(library.schedules, schedule)
            created.schedules.push(schedule.id)
            library.markDirty('schedules')
          }
          break
        }
        default:
          throw new DocumentError(tr('Install Bible translations from the Bible tab.'))
      }
      await markPowerPointOnly(absorbed.unflagged, addedItems, library.assetHolders())
      return absorbed.failed.length
    }

    /**
     * A file that carries the ids of the library it came from gets new ones,
     * as the app's own documents do. Taken in as they were, a second import
     * of the same JSON file wrote over the first, edits and all. A folder, a
     * trigger item or a timer session it names that this library has is
     * still pointed at, and its pictures keep their ids, which are the files'
     * own: adding the same files later brings them back, as it always did.
     */
    const freshIds = (foreign: ForeignImport): ForeignImport => {
      if (!foreign.keepsIds) return foreign
      const origins = originKeys(library.items)
      const importCtx: ImportContext = {
        remap: createRemap(),
        isBuiltIn: (id) => library.knowsId(id),
        hasAsset: () => true,
        hasFolder: (id) => library.folders.some((folder) => folder.id === id),
        hasItem: (id) => Boolean(library.getItem(id)),
        hasSession: (id) => library.schedules.some((schedule) => schedule.sessions.some((session) => session.id === id)),
        hasOrigin: (key) => origins.has(key)
      }
      const items = reidItems(foreign.items, importCtx)
      // After the items, so a session triggered by one follows it; before the links, so a slide's timer follows its session.
      const schedules = foreign.schedules.map((schedule) => reidSchedule(schedule, importCtx))
      relinkItems(items, importCtx)
      return { ...foreign, items, schedules, keepsIds: false }
    }

    /**
     * Files the items an import made where the operator said. The window used
     * to do this after the import, saving every item a second time. A folder
     * this library has not got is passed over, and the items are filed by kind
     * as before.
     */
    const fileInto = (ids: Id[], into: { folderId?: unknown }): void => {
      const folderId = typeof into.folderId === 'string' && library.folders.some((f) => f.id === into.folderId) ? into.folderId : null
      if (!folderId) return
      const want = new Set(ids)
      for (const item of library.items) if (want.has(item.id)) item.folderId = folderId
      library.markItemsDirty(ids)
    }

    const importFiles = async (
      paths: string[],
      into?: { folderId?: unknown; powerPoint?: unknown }
    ): Promise<ImportResult> => {
      const powerPoint = isPowerPointImport(into?.powerPoint) ? into.powerPoint : (ctx.settings().ui.powerPointImport ?? 'images')
      const created = emptyCreated()
      /** The items made from other apps' files, which do not say what they are. */
      const foreignIds = new Set<Id>()
      const problems: string[] = []
      let lastKind: AutoSermonDocKind | undefined

      for (const file of paths) {
        const docKind = kindForFile(file)
        try {
          if (docKind) {
            const document = await readDocument(file)
            const failed = await absorbDocument(document, created)
            if (failed > 0) {
              problems.push(`${basename(file)}: ${trn(failed, '{n} media file in it could not be imported.', '{n} media files in it could not be imported.')}`)
            }
            lastKind = document.manifest.kind
          } else if (FOREIGN_EXTENSIONS.includes(extOf(file))) {
            // PowerPoint takes some seconds to open a deck and draw it; say it has started.
            if (PRESENTATION_EXTENSIONS.includes(extOf(file))) ctx.toast('info', tr('Importing {file}…', { file: basename(file) }))
            const foreign = freshIds(await importForeignFile(file, defaultTheme(), powerPoint))
            // Into the folder the file names, made if the library has none of that name.
            let folderId: Id | null = null
            if (foreign.folder) {
              const name = foreign.folder.trim()
              let folder = library.folders.find((f) => f.parentId === null && f.name.toLowerCase() === name.toLowerCase())
              if (!folder) {
                folder = { id: makeId(), name, parentId: null }
                upsert(library.folders, folder)
                library.markDirty('folders')
              }
              folderId = folder.id
            }
            for (const item of foreign.items) {
              upsert(library.items, folderId ? { ...item, folderId } : item)
              created.items.push(item.id)
              foreignIds.add(item.id)
            }
            for (const schedule of foreign.schedules) {
              upsert(library.schedules, library.onOwnTimers(schedule))
              created.schedules.push(schedule.id)
            }
            if (foreign.items.length > 0) library.markItemsDirty(foreign.items.map((item) => item.id))
            if (foreign.schedules.length > 0) library.markDirty('schedules')
            problems.push(...foreign.warnings)
            if (foreign.items.length === 0 && foreign.schedules.length === 0 && foreign.warnings.length === 0) {
              problems.push(`${basename(file)}: ${tr('nothing to import.')}`)
            }
          } else {
            problems.push(`${basename(file)}: ${tr('unsupported file type.')}`)
          }
        } catch (err) {
          const message = err instanceof DocumentError ? err.message : errorText(err)
          log.error(`library: import of ${file} failed`, err)
          problems.push(`${basename(file)}: ${message}`)
        }
      }
      if (into && created.items.length > 0) fileInto(created.items, into)
      // Lyrics or not, by their words and the folder they are now in; before those with no folder are filed by it.
      library.items.forEach((item, i) => {
        if (foreignIds.has(item.id)) library.items[i] = kindTold(item, library.folders)
      })
      if (foreignIds.size > 0) library.markItemsDirty(foreignIds)
      // An item from another library names a folder this one has not got: it is filed by kind, as at a launch.
      if (created.items.length > 0) library.settleFolders()

      const total =
        created.items.length +
        created.playlists.length +
        created.themes.length +
        created.templates.length +
        created.schedules.length

      // Nothing made and nothing said would leave the operator with no answer at all.
      if (total === 0 && problems.length === 0) problems.push(tr('Nothing could be imported from that file.'))
      if (total > 0) {
        const all = (made: readonly unknown[]): boolean => made.length === total
        ctx.toast(
          'success',
          all(created.items)
            ? trn(total, 'Imported {n} presentation.', 'Imported {n} presentations.')
            : all(created.playlists)
              ? trn(total, 'Imported {n} playlist.', 'Imported {n} playlists.')
              : all(created.themes)
                ? trn(total, 'Imported {n} theme.', 'Imported {n} themes.')
                : all(created.templates)
                  ? trn(total, 'Imported {n} template.', 'Imported {n} templates.')
                  : all(created.schedules)
                    ? trn(total, 'Imported {n} schedule.', 'Imported {n} schedules.')
                    : trn(total, 'Imported {n} item.', 'Imported {n} items.')
        )
      }
      for (const problem of problems.slice(0, 3)) ctx.toast('warn', problem)

      const result: ImportResult = { ok: total > 0, created }
      if (lastKind) result.kind = lastKind
      if (total === 0) result.error = problems[0] ?? tr('Nothing could be imported from that file.')
      return result
    }

    /**
     * A whole service, from the documents a church sends before it.
     *
     * The difference from importing the same files one at a time is that they
     * are read together, and the relationships between them survive: the run
     * sheet gives the order and the clock, each song sheet is matched to the
     * service and the part of the service it names, and each service comes out
     * as a playlist whose items sit in the order they will be needed with the
     * schedule pointing at them. Imported one by one they arrive as a schedule
     * pointing at nothing and a pile of unfiled songs.
     */
    ctx.handle('service:import', async (paths, options) => {
      let chosen = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
      if (chosen.length === 0) {
        // Under a spec the picker answers from the environment, so + Add content → Import a service… can be driven.
        chosen = isE2E()
          ? e2ePickedPaths()
          : await openDialogFor(ctx, {
              title: tr('Import a service'),
              properties: ['openFile', 'multiSelections'],
              filters: SERVICE_FILTERS
            })
      }
      if (chosen.length === 0) return { ok: false, created: emptyCreated(), warnings: ['Cancelled'] }

      const documents: SourceDocument[] = []
      const problems: string[] = []
      for (const file of chosen) {
        try {
          documents.push(await readServiceDocument(file))
        } catch (err) {
          problems.push(`${basename(file)}: ${errorText(err)}`)
        }
      }

      let built = buildService(documents, options?.linesPerSlide ?? undefined)

      /*
       * The AI reads the run sheets no parser could.
       *
       * The table parser is exact and is tried first — a hallucinated row is a
       * service running to the wrong clock — but it needs columns, and plenty
       * of churches send an order of service as a Word list or a PDF whose
       * table does not survive. Those arrive here as documents that were
       * neither a run sheet nor a song sheet, and asking a model to read one is
       * the difference between importing a service and importing some songs.
       */
      if (!built.schedules.length) {
        const unplaced = documents.filter(
          (doc) => doc.text.trim() && built.warnings.some((w) => w.startsWith(`${doc.name}:`))
        )
        for (const doc of unplaced) {
          const sessions = (await ctx.services.ai?.scheduleFromText(doc.text)) ?? []
          if (sessions.length < 3) continue
          built = {
            ...built,
            schedules: [
              ...built.schedules,
              {
                id: makeId(),
                name: basename(doc.name, extname(doc.name)),
                sessions,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                version: SCHEDULE_VERSION
              }
            ],
            warnings: built.warnings.filter((w) => !w.startsWith(`${doc.name}:`))
          }
          break
        }
      }

      const created = emptyCreated()

      // Songs read off a sheet are words only, so they take the default theme.
      const theme = defaultTheme()
      for (const item of built.items) {
        upsert(library.items, theme ? themedItem(item, theme) : item)
        created.items.push(item.id)
      }
      // Songs arrive with no folder; this files them where songs live, and is
      // the same pass that settles a library imported from anywhere else.
      library.settleFolders()
      for (const playlist of built.playlists) {
        upsert(library.playlists, playlist)
        created.playlists.push(playlist.id)
      }
      for (const schedule of built.schedules) {
        upsert(library.schedules, library.onOwnTimers(schedule))
        created.schedules.push(schedule.id)
      }
      if (built.items.length) library.markItemsDirty(created.items)
      if (built.playlists.length) library.markDirty('playlists')
      if (built.schedules.length) library.markDirty('schedules')
      // The write announces what it made, by name; a second, bare change sent every window the whole library.
      await library.flush()

      const warnings = [...problems, ...built.warnings]
      const ok = created.items.length + created.playlists.length + created.schedules.length > 0
      if (ok) {
        ctx.toast(
          'success',
          tr('Imported {services}, {playlists} and {songs}.', {
            services: trn(created.schedules.length, '{n} service', '{n} services'),
            playlists: trn(created.playlists.length, '{n} playlist', '{n} playlists'),
            songs: trn(created.items.length, '{n} song', '{n} songs')
          })
        )
      }
      for (const problem of warnings.slice(0, 3)) ctx.toast('warn', problem)
      return { ok, created, warnings }
    })

    ctx.handle('doc:import', async (paths, into) => {
      let chosen = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
      if (chosen.length === 0) {
        chosen = isE2E()
          ? e2eOpenPaths()
          : await openDialogFor(ctx, {
              title: tr('Import into your library'),
              properties: ['openFile', 'multiSelections'],
              filters: IMPORT_FILTERS
            })
      }
      if (chosen.length === 0) return { ok: false, created: emptyCreated(), error: 'Cancelled' }
      return importFiles(chosen, into && typeof into === 'object' ? into : undefined)
    })

    ctx.handle('doc:hasPowerPoint', () => hasPowerPoint())

    ctx.handle('doc:textIsLyrics', async (paths) => {
      let songs = 0
      let others = 0
      for (const file of Array.isArray(paths) ? paths : []) {
        if (typeof file !== 'string' || !isTextFile(file)) continue
        for (const item of (await importForeignFile(file)).items) {
          if (kindTold(item, []).kind === 'song') songs += 1
          else others += 1
        }
      }
      return songs > others
    })

    /* ----------------------------------------------------------- restore */

    ctx.handle('doc:restore', async (fromPath?: string) => {
      const created = emptyCreated()

      // An explicit path skips the picker. Beyond making the disaster-recovery
      // path testable, it serves an operator dropping a .asbak onto the window.
      let file = fromPath?.trim()
      if (!file) {
        const [picked] = isE2E()
          ? e2eOpenPaths()
          : await openDialogFor(ctx, {
              title: tr('Restore from a backup'),
              properties: ['openFile'],
              filters: [{ name: DOC_LABELS.backup, extensions: [DOC_EXTENSIONS.backup] }]
            })
        file = picked
      }
      if (!file) return { ok: false, created, error: 'Cancelled' }

      let document: ReadDocumentResult
      try {
        document = await readDocument(file)
      } catch (err) {
        const error = err instanceof DocumentError ? err.message : errorText(err)
        ctx.toast('error', error)
        return { ok: false, created, error }
      }

      if (document.body.kind !== 'backup') {
        const error = tr('That file is not an AutoSermon backup. Use Import instead.')
        ctx.toast('error', error)
        return { ok: false, created, error }
      }
      const backup = document.body.backup

      // Keep a copy of what is being replaced — a restore is irreversible otherwise.
      try {
        const safety = join(
          ctx.paths.library,
          `pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.${DOC_EXTENSIONS.backup}`
        )
        await writeDocument(safety, 'backup', backupPayload(ctx, library, mediaStore()?.list() ?? []), [], undefined, {
          version: appVersion()
        })
        log.info(`library: pre-restore snapshot written to ${safety}`)
      } catch (err) {
        log.warn('library: could not write the pre-restore snapshot', err)
      }

      const coming = document.assets.reduce((sum, asset) => sum + (mediaStore()?.get(asset.id)?.size === asset.size ? 0 : asset.size), 0)
      if (coming >= LONG_COPY_BYTES) ctx.toast('info', tr('Restoring {file} · {size} of media…', { file: basename(file), size: sizeText(coming) }))
      const absorbed = await absorbAssets(document.assets, unpackDir)
      const assetMap = absorbed.map
      for (const item of backup.items) retargetSlides(item.slides, assetMap)
      for (const theme of backup.themes) retargetTheme(theme, assetMap)
      for (const layout of backup.layouts ?? []) retargetBackground(layout.background, assetMap)
      for (const prop of backup.props ?? []) retargetSlides([prop.slide], assetMap)
      for (const theme of backup.messageThemes ?? []) retargetSlides([theme.slide], assetMap)

      library.clearRemoved()
      library.items = backup.items
      library.playlists = backup.playlists
      library.folders = backup.folders
      library.themes = backup.themes.length > 0 ? backup.themes : builtInThemes()
      library.templates = backup.templates.length > 0 ? backup.templates : builtInTemplates()
      library.schedules = backup.schedules
      // A backup from before categories says nothing about them: the ones here stay.
      if (backup.themeCategories) library.themeCategories = withFixed(backup.themeCategories)
      /*
       * A backup from before the old built-ins were retired brings them back
       * flagged built-in, and the file it is written to is already past the
       * version that retires them on load. So they are retired here, by the
       * same rules against what the backup uses — its items and settings
       * moved to the successors with them — and today's built-ins it
       * predates are added. A backup taken since holds only the ones kept
       * as the church's own, which this leaves alone.
       */
      const retired = retireBuiltIns({
        themes: library.themes,
        layouts: backup.layouts ?? [],
        items: library.items,
        settings: backup.settings ?? ctx.settings(),
        retire: { themes: true, layouts: true }
      })
      library.themes = retired.themes
      library.items = retired.items
      for (const note of retired.notes) log.info(`library: restore: ${note}`)
      /*
       * The layouts of a backup from before 1.0.14, each the theme it is now
       * (layouts-to-themes.ts), and how its verses read into its settings.
       */
      const merged = mergeLayouts({ themes: library.themes, layouts: retired.layouts, settings: backup.settings ?? ctx.settings() })
      library.themes = merged.themes
      if (merged.converted.length > 0) {
        log.info(`library: restore: the layouts ${merged.converted.join(', ')} are themes now`)
        // Filed where they ship, so their categories are here for them.
        for (const shipped of builtInCategories()) {
          if (shipped.id !== SCRIPTURE_CATEGORY_ID && shipped.id !== NOTES_CATEGORY_ID) continue
          if (!library.themeCategories.some((entry) => entry.id === shipped.id)) library.themeCategories.push(shipped)
        }
      }
      for (const theme of [...builtInThemes(), ...builtInScriptureThemes()]) {
        if (!library.themes.some((existing) => existing.id === theme.id)) library.themes.push(theme)
      }
      // A backup from before props existed says nothing about them: the ones here stay.
      if (backup.props) {
        /*
         * Its untouched samples under their standard names. Nothing is added:
         * a sample missing from a backup may be one the church deleted.
         */
        library.props = settleSamples(backup.props, sampleProps(), Infinity, PROPS_ADDED_IN, PROPS_RENAMED).list
        // Anything on the screens that the restored library no longer has comes down.
        const program = ctx.services.program
        for (const up of program?.state().props ?? []) {
          const kept = library.getProp(up.id)
          if (kept) program?.refreshProp(kept)
          else program?.hideProp(up.id)
        }
      }
      if (backup.messageThemes) library.messageThemes = backup.messageThemes
      if (backup.messages) library.messages = backup.messages
      if (backup.messages || backup.messageThemes) {
        const program = ctx.services.program
        for (const up of program?.state().messages ?? []) {
          const kept = library.getMessage(up.id)
          const theme = kept ? library.messageThemeFor(kept) : undefined
          if (kept && theme) program?.refreshMessage(kept, theme)
          else program?.hideMessage(up.id)
        }
      }
      // A backup from before playlist folders says nothing about them: the ones here stay.
      if (backup.playlistFolders) library.playlistFolders = backup.playlistFolders
      // A backup from before stage layouts says nothing about them: the ones here stay.
      if (backup.stageLayouts) {
        library.stageLayouts = backup.stageLayouts
        for (const layout of defaultStageLayouts()) {
          if (!library.stageLayouts.some((existing) => existing.id === layout.id)) library.stageLayouts.push(layout)
        }
      }
      // A backup from before macros says nothing about them: the ones here stay.
      if (backup.macros) {
        library.macros = backup.macros
        library.macroCollections = library.settledMacroCollections(backup.macroCollections ?? [])
      }
      // A backup from before there were timers says nothing about them: the ones here stay.
      if (backup.timers) library.timers = backup.timers
      ctx.services.timers?.refresh()
      library.trash = []

      /*
       * Media shelves come back with everything else. A backup taken before
       * shelves existed carries none, and the assets simply stay where the
       * import put them rather than being unfiled.
       */
      const shelves = backup.mediaFolders ?? []
      if (shelves.length > 0) {
        const store = mediaStore()
        if (store) for (const folder of shelves) store.saveFolder(folder)
      }
      /*
       * A file new to this computer came in named after its hash and on no
       * shelf: it takes the name, shelf and look the backup gave it. One the
       * library had already keeps what it has here. Before the PowerPoint
       * pass below, which takes a deck's pictures off their shelves again.
       */
      const listed = new Map(backup.media.map((asset) => [asset.id, asset]))
      const media = mediaStore()
      for (const id of media ? absorbed.added : []) {
        const was = listed.get(id)
        const now = assetMap.get(id)
        if (!media || !was || !now) continue
        const shelf = was.folderId && media.folders().some((folder) => folder.id === was.folderId) ? was.folderId : null
        media.update(now, {
          name: was.name,
          ...(was.internal ? {} : { folderId: shelf }),
          ...(typeof was.order === 'number' ? { order: was.order } : {}),
          tags: was.tags,
          ...(was.credit !== undefined ? { credit: was.credit } : {}),
          ...(was.fit !== undefined ? { fit: was.fit } : {}),
          ...(was.crop !== undefined ? { crop: was.crop } : {})
        })
      }
      // Every collection is the backup's now, whatever could not be read before.
      library.markWhole()
      // A backup from before the internal flag: its decks' pictures stay out of the dock all the same.
      await markPowerPointOnly(absorbed.unflagged, library.items, library.assetHolders())
      library.markDirty(
        'items',
        'playlists',
        'folders',
        'themes',
        'themeCategories',
        'templates',
        'schedules',
        'props',
        'messages',
        'messageThemes',
        'stageLayouts',
        'macros',
        'macroCollections',
        'timers',
        'playlistFolders',
        'trash'
      )
      // Announced once below, as the whole library: named here too, every window fetched all of it twice.
      await library.flushQuietly()

      created.items = library.items.map((entry) => entry.id)
      created.playlists = library.playlists.map((entry) => entry.id)
      created.themes = library.themes.map((entry) => entry.id)
      created.templates = library.templates.map((entry) => entry.id)
      created.schedules = library.schedules.map((entry) => entry.id)

      /*
       * The backup's settings, with its defaults moved off what was retired
       * and how its layouts read verses; without any, this computer's
       * defaults moved.
       */
      const verses = merged.verseFormat
        ? { bible: { general: { verseNumbers: merged.verseFormat.numbers, showTranslation: merged.verseFormat.translation } } }
        : null
      const moved = retired.settings
      const own = backup.settings ? withoutMachine(backup.settings) : null
      const settings = own
        ? {
            ...own,
            ...(moved ? { ui: { ...own.ui, ...moved.ui }, display: { ...own.display, ...moved.display } } : {}),
            ...(verses && own.bible ? { bible: { ...own.bible, general: { ...own.bible.general, ...verses.bible.general } } } : {})
          }
        : moved || verses
          ? { ...(moved ?? {}), ...(verses ?? {}) }
          : null
      if (settings) {
        try {
          await ctx.patchSettings(settings)
        } catch (err) {
          log.warn('library: the backup settings could not be applied', err)
        }
      }

      // Every collection is the backup's, the media with them: each window reads the whole library again.
      // That covers the files it took in, so the next save need not name the media again.
      ctx.services.media?.takeGained?.()
      ctx.emit({ type: 'library:changed' })
      ctx.toast('success', trn(created.items.length, 'Restored {n} presentation from {file}.', 'Restored {n} presentations from {file}.', { file: basename(file) }))
      if (absorbed.failed.length > 0) {
        const names = absorbed.failed.map((asset) => listed.get(asset.id)?.name || asset.file)
        log.warn(`library: media in ${file} could not be restored: ${names.join(', ')}`)
        ctx.toast(
          'warn',
          trn(names.length, 'A media file could not be restored: {names}.', '{n} media files could not be restored: {names}.', {
            names: someNames(names)
          })
        )
      }
      /*
       * What the restored library uses that this computer has not got: a
       * backup made without its media, restored where the files never were.
       * Said here, not found out at the service. Ids are content hashes, so
       * adding the same file to Media puts it back on every slide.
       */
      const failedIds = new Set(absorbed.failed.map((asset) => asset.id))
      const absent = media ? [...assetsInUse(library.assetHolders())].filter((id) => !media.has(id) && !failedIds.has(id)) : []
      if (absent.length > 0) {
        const names = absent.map((id) => listed.get(id)?.name).filter((name): name is string => Boolean(name))
        log.warn(`library: ${absent.length} media files the restored library uses are not on this computer`)
        ctx.toast(
          'warn',
          names.length > 0
            ? trn(
                absent.length,
                '{n} media file is missing: {names}. Add it to Media.',
                '{n} media files are missing: {names}. Add them to Media.',
                { names: someNames(names) }
              )
            : trn(absent.length, '{n} media file is missing. Add it to Media.', '{n} media files are missing. Add them to Media.')
        )
      }
      log.info(`library: restored from ${file}`)
      return { ok: true, kind: 'backup' as AutoSermonDocKind, created }
    })

    /* ------------------------------------------------------ slide images */

    ctx.handle('doc:exportSlideImages', async (itemId) => {
      const item = library.getItem(itemId)
      if (!item) {
        ctx.toast('warn', tr('That presentation is no longer in your library.'))
        return { canceled: true, path: null }
      }
      const ordered = orderedSlides(item)
      if (ordered.length === 0) {
        ctx.toast('warn', tr('"{name}" has no slides to export.', { name: item.name }))
        return { canceled: true, path: null }
      }

      let folder: string
      if (isE2E()) {
        folder = join(e2eDir(), 'slides', safeFileName(item.name))
        await mkdir(folder, { recursive: true })
      } else {
        const [chosen] = await openDialogFor(ctx, {
          title: tr('Export "{name}" as images', { name: item.name }),
          buttonLabel: tr('Export here'),
          properties: ['openDirectory', 'createDirectory']
        })
        if (!chosen) return { canceled: true, path: null }
        folder = join(chosen, safeFileName(item.name))
        await mkdir(folder, { recursive: true })
      }

      // Pro exports at twice the slide's size; every other plan at its size.
      const hd = ctx.services.account?.gate('aiImagesHd')?.allowed ?? false

      const renderer = new OffscreenRenderer()
      let written = 0
      /** Slides that had to be drawn without their pictures. */
      let bare = 0
      try {
        for (let index = 0; index < ordered.length; index += 1) {
          const slide = ordered[index]
          const page = sizeOf(slide)
          const scale = hd && Math.max(page.width, page.height) * EXPORT_SCALE_HD <= EXPORT_SIDE_MAX ? EXPORT_SCALE_HD : 1
          const width = page.width * scale
          const height = page.height * scale
          // From a page file, the pictures by address: nothing large goes into a URL.
          let drawn = await renderer.grab(slideDocument(slide, slideAssetUrls(slide), scale), width, height, SLIDE_RENDER_TIMEOUT_MS)
          if (!drawn.ok) {
            // Losing the artwork beats losing the slide, so it is drawn again with the text only.
            log.warn(`library: slide ${index + 1} drawn again without its media (${drawn.reason})`)
            drawn = await renderer.grab(slideDocument(slide, new Map(), scale), width, height, SLIDE_RENDER_TIMEOUT_MS)
            if (!drawn.ok) throw new Error(tr('Slide {number} could not be drawn.', { number: index + 1 }))
            bare += 1
          }
          const label = safeFileName(slide.title ?? firstLine(slideText(slide), 40), 'Slide')
          const file = join(folder, `${pad2(index + 1)} ${label}.png`)
          // Drawn at the screen's scale, and written at the slide's size whatever that is.
          const at = drawn.image.getSize()
          const image = at.width === width && at.height === height ? drawn.image : drawn.image.resize({ width, height, quality: 'best' })
          await writeFile(file, image.toPNG())
          written += 1
        }
      } catch (err) {
        log.error('library: slide image export failed', err)
        ctx.toast('error', tr('Could not export the slide images: {reason}', { reason: errorText(err) }))
        return written > 0 ? { canceled: false, path: folder } : { canceled: true, path: null }
      } finally {
        renderer.dispose()
      }

      // The one toast for an export (the desk's callers add none), and it says where they went.
      ctx.toast('success', trn(written, 'Exported {n} slide image to {folder}', 'Exported {n} slide images to {folder}', { folder }))
      if (bare > 0) {
        ctx.toast(
          'warn',
          trn(bare, '{n} slide was exported without pictures. Export again.', '{n} slides were exported without pictures. Export again.')
        )
      }
      log.info(`library: wrote ${written} slide images to ${folder}${bare > 0 ? `, ${bare} without their media` : ''}`)
      return { canceled: false, path: folder }
    })

    /* -------------------------------------------------------- text tools */

    ctx.handle('doc:importText', async (text, templateId, draftTemplate, options) => {
      const body = typeof text === 'string' ? text : ''
      if (!body.trim()) return { slides: [] }

      // The editor's preview hands in the template as it stands, saved or not.
      const draft = draftTemplate ? coerceTemplate(draftTemplate) : null
      const template =
        draft ?? (typeof templateId === 'string' && templateId ? library.getTemplate(templateId) : undefined)
      if (!template) {
        const lines = isRecord(options) && typeof options.linesPerSlide === 'number' ? options.linesPerSlide : undefined
        return { slides: slidesFromText(body, lines) }
      }

      const bible = scriptureSourceFrom(ctx)
      if (template.processing === 'ai') {
        const bridge = aiSlideBridge(ctx)
        if (bridge) {
          try {
            const slides = await bridge(body, template.id, undefined, draft ?? undefined)
            if (slides.length > 0) return { slides }
          } catch (err) {
            log.warn('library: the AI service could not split that text', err)
          }
        }
        const viaModel = await aiSlidesViaComplete(ctx, body, template)
        if (viaModel) return { slides: buildSlides(viaModel, template, bible) }
        // No provider, no internet, or a bad reply — the church still gets slides.
      }

      const made = await slidesFromTemplate(body, template, { runScript: runTemplateScript, bible })
      return {
        slides: made.slides.length > 0 ? made.slides : slidesFromText(body),
        ...(made.warning ? { warning: made.warning } : {})
      }
    })

    ctx.handle('doc:openDialog', async (filters, multi) => {
      if (isE2E()) return e2eOpenDialog(openDialogRequest(multi))
      const safeFilters = Array.isArray(filters)
        ? filters
            .filter((entry): entry is { name: string; extensions: string[] } => isRecord(entry))
            .map((entry) => ({
              name: typeof entry.name === 'string' ? entry.name : tr('Files'),
              extensions: Array.isArray(entry.extensions)
                ? entry.extensions.filter((ext): ext is string => typeof ext === 'string')
                : ['*']
            }))
        : []
      const ask = openDialogRequest(multi)
      const paths = await openDialogFor(ctx, {
        title: ask.title,
        properties: ask.properties,
        filters: ask.directory
          ? []
          : safeFilters.length > 0
            ? safeFilters
            : [{ name: tr('All files'), extensions: ['*'] }]
      })
      return { canceled: paths.length === 0, paths }
    })

    ctx.handle('doc:readTextFile', async (path) => {
      if (typeof path !== 'string' || !path) throw new Error(tr('No file was given to read.'))
      try {
        const buffer = await readFile(path)
        if (buffer.byteLength > MAX_TEXT_BYTES) {
          throw new Error(tr('That file is too large to open as text.'))
        }
        return buffer.toString('utf8')
      } catch (err) {
        const message = errorText(err)
        log.error(`library: could not read ${path}`, err)
        ctx.toast('error', tr('Could not read “{file}”: {reason}', { file: basename(path), reason: message }))
        throw new Error(tr('Could not read “{file}”: {reason}', { file: basename(path), reason: message }))
      }
    })
  },

  ready(): void {
    const library = store
    if (!library) return
    log.info(
      `library: ${library.items.length} item(s), ${library.playlists.length} service(s), ` +
        `${library.themes.length} theme(s), ${library.templates.length} template(s), ` +
        `${library.schedules.length} schedule(s), ${library.props.length} prop(s), ${library.macros.length} macro(s), ${library.trash.length} in recovery`
    )
  },

  languageChanged(): void {
    store?.languageChanged()
  },

  async dispose(): Promise<void> {
    stopRetention?.()
    const library = store
    store = null
    if (!library) return
    try {
      await library.close()
    } catch (err) {
      log.error('library: final flush failed', err)
    }
  }
}

/* --------------------------------------------------------------- helpers */

/** Playback order: the saved arrangement when there is one, else natural order. */
function orderedSlides(item: ServiceItem): Slide[] {
  if (!item.arrangement || item.arrangement.length === 0) return item.slides
  const byId = new Map(item.slides.map((slide) => [slide.id, slide]))
  const ordered = item.arrangement
    .map((id) => byId.get(id))
    .filter((slide): slide is Slide => slide !== undefined)
  return ordered.length > 0 ? ordered : item.slides
}

function backupPayload(ctx: ServiceContext, library: LibraryStore, media: MediaAsset[]): BackupPayload {
  return {
    savedAt: nowStamp(),
    appVersion: appVersion(),
    settings: ctx.settings(),
    items: library.items,
    playlists: library.playlists,
    folders: library.folders,
    themes: library.themes,
    templates: library.templates,
    schedules: library.schedules,
    themeCategories: library.themeCategories,
    media,
    // Without this a restore unfiles every asset and there is nothing left to
    // recover the arrangement from.
    mediaFolders: mediaStore()?.folders() ?? [],
    props: library.props,
    messages: library.messages,
    messageThemes: library.messageThemes,
    stageLayouts: library.stageLayouts,
    macros: library.macros,
    macroCollections: library.macroCollections,
    timers: library.timers,
    playlistFolders: library.playlistFolders
  }
}

/**
 * A backup's settings without the computer it was made on. The account block
 * is a machine's own (its device id and name, its check-in), as a settings
 * import already keeps it. A restore that took it over put two computers in
 * one seat against the device cap, and each dropped the other's program
 * updates on the network as its own echoes.
 */
const withoutMachine = (settings: Settings): Omit<Settings, 'account'> => {
  const { account: _machine, ...rest } = settings
  return rest
}

export default mod
