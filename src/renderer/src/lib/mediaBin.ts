/**
 * The media bin's rules that need no screen: where the operator is, where
 * each tile goes and which are on screen, what a filter keeps, how a length
 * reads, and what is remembered between runs.
 *
 * The bin is laid out by hand rather than by CSS wrapping, so that the grid
 * knows where every tile is without asking the page: a box dragged across it
 * is hit-tested in arithmetic, and a shelf of several hundred files puts only
 * the rows on screen into the page at all.
 */
import { tr, trn } from '@shared/i18n'
import type { MediaPreview } from '@shared/ipc'
import type { Folder, Id, MediaAsset, MediaFit } from '@shared/types'

/* -------------------------------------------------------------- places */

/** What the grid shows: every file, one shelf, or the stock search. */
export type BinPlace = { kind: 'all' } | { kind: 'shelf'; id: Id } | { kind: 'stock' } | { kind: 'inputs' }

export const ALL_MEDIA: BinPlace = { kind: 'all' }
export const STOCK: BinPlace = { kind: 'stock' }
/** The cameras and capture cards of Settings → Inputs, live. */
export const INPUTS: BinPlace = { kind: 'inputs' }
export const shelfPlace = (id: Id): BinPlace => ({ kind: 'shelf', id })

export const samePlace = (a: BinPlace, b: BinPlace): boolean =>
  a.kind === b.kind && (a.kind !== 'shelf' || (b.kind === 'shelf' && a.id === b.id))

/** A string for a place, to key effects on. */
export const placeKey = (place: BinPlace): string => (place.kind === 'shelf' ? `shelf:${place.id}` : place.kind)

/** The header's path to where the grid is: `Shelves ▸ Backgrounds`. */
export const crumbsFor = (place: BinPlace, folders: readonly Folder[]): string[] => {
  if (place.kind === 'stock') return [tr('Stock')]
  if (place.kind === 'inputs') return [tr('Video inputs')]
  if (place.kind === 'shelf') {
    const folder = folders.find((f) => f.id === place.id)
    if (folder) return [tr('Shelves'), folder.name]
  }
  return [tr('All media')]
}

/** Back and forward through the places visited, as a file browser's are. */
export interface PlaceHistory {
  back: BinPlace[]
  at: BinPlace
  forward: BinPlace[]
}

const HISTORY_LIMIT = 40

export const startHistory = (at: BinPlace = ALL_MEDIA): PlaceHistory => ({ back: [], at, forward: [] })

/** Going somewhere new: what was ahead is gone, as in a browser. The same place is no visit. */
export const visit = (history: PlaceHistory, place: BinPlace): PlaceHistory =>
  samePlace(history.at, place)
    ? history
    : { back: [...history.back, history.at].slice(-HISTORY_LIMIT), at: place, forward: [] }

export const goBack = (history: PlaceHistory): PlaceHistory => {
  const to = history.back[history.back.length - 1]
  return to ? { back: history.back.slice(0, -1), at: to, forward: [history.at, ...history.forward] } : history
}

export const goForward = (history: PlaceHistory): PlaceHistory => {
  const to = history.forward[0]
  return to ? { back: [...history.back, history.at], at: to, forward: history.forward.slice(1) } : history
}

/**
 * The history once shelves are deleted: their visits go, a shelf that was
 * open becomes All media, and two visits that now sit side by side to the
 * same place become one. The same object when nothing changed.
 */
export const forgetShelves = (history: PlaceHistory, exists: (id: Id) => boolean): PlaceHistory => {
  const alive = (p: BinPlace): boolean => p.kind !== 'shelf' || exists(p.id)
  if (alive(history.at) && history.back.every(alive) && history.forward.every(alive)) return history
  const squeeze = (list: BinPlace[]): BinPlace[] =>
    list.filter(alive).filter((p, i, all) => i === 0 || !samePlace(p, all[i - 1]))
  const at = alive(history.at) ? history.at : ALL_MEDIA
  const back = squeeze(history.back)
  const forward = squeeze(history.forward)
  while (back.length && samePlace(back[back.length - 1], at)) back.pop()
  while (forward.length && samePlace(forward[0], at)) forward.shift()
  return { back, at, forward }
}

/* -------------------------------------------------------------- filter */

/** Lower case and without accents, so “Église” is found by “eglise”. */
const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/**
 * The items whose name holds every word of `text`, in their own order. A
 * blank filter hands back the same list, so nothing downstream re-renders.
 */
export const filterByName = <T>(list: readonly T[], text: string, nameOf: (item: T) => string): readonly T[] => {
  const words = fold(text).split(/\s+/).filter(Boolean)
  if (words.length === 0) return list
  return list.filter((item) => {
    const name = fold(nameOf(item))
    return words.every((w) => name.includes(w))
  })
}

export const filterMedia = (list: readonly MediaAsset[], text: string): readonly MediaAsset[] =>
  filterByName(list, text, (a) => a.name)

/* ------------------------------------------------------------- lengths */

/** A length as a clock reads it: 0:07, 1:45, 1:02:03. Blank when there is none. */
export const formatDuration = (seconds: number | null | undefined): string => {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return ''
  // Never 0:00 for something that has a length: a half-second clip is 0:01.
  const total = Math.max(1, Math.round(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** The fit a tile is marked with, short enough for a badge; none for Scale to Fill, which is every file's unless chosen. */
export const FIT_BADGES: Readonly<Partial<Record<MediaFit, string>>> = {
  contain: tr('Fit'),
  fill: tr('Stretch'),
  blur: tr('Blur'),
  custom: tr('Custom')
}

/* -------------------------------------------------------------- layout */

export type BinView = 'grid' | 'list'

/** Space around the tiles, inside the scrolling area. */
export const BIN_PAD = 8
/** Between tiles, both ways. */
export const BIN_GAP = 8
/** The tile's own inset, which keeps the selection ring inside it. */
export const TILE_INSET = 2
/** The number-and-name line under a tile's picture. */
export const LABEL_H = 17
/** A row of the list view. */
export const ROW_H = 30
export const ROW_GAP = 2

export const TILE_MIN = 72
export const TILE_MAX = 240
export const TILE_DEFAULT = 112

/** Above this many files the grid puts only the rows on screen into the page. */
export const WINDOW_FROM = 150
/** Rows drawn beyond the visible ones, so a quick scroll does not show blanks. */
export const OVERSCAN_ROWS = 2
/**
 * The rows a long shelf puts into the page move this many at a time. Moved
 * at every row, a quick scroll changed the page on every frame; in steps, it
 * changes once every few rows and the frames between only scroll.
 */
export const WINDOW_STEP = 4

export const clampTile = (n: number): number =>
  Number.isFinite(n) ? Math.min(TILE_MAX, Math.max(TILE_MIN, Math.round(n))) : TILE_DEFAULT

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface BinLayout {
  view: BinView
  count: number
  cols: number
  rows: number
  cellW: number
  cellH: number
  /** From one column's left edge to the next. */
  pitchX: number
  /** From one row's top to the next. */
  pitchY: number
  /** The whole of the content, padding included; nought when there is nothing. */
  height: number
}

/**
 * Where the tiles go in a scrolling area `width` pixels wide.
 *
 * Grid tiles are the size the slider says, as many to a row as fit, the rest
 * of the row left empty rather than stretched — so the slider moves smoothly
 * instead of in jumps — and never wider than the area. The picture is 16:9
 * with the name line under it. List rows take the whole width.
 */
export const binLayout = (view: BinView, width: number, tile: number, count: number): BinLayout => {
  const avail = Math.max(1, Math.floor(width) - BIN_PAD * 2)
  const height = (rows: number, cellH: number, gap: number): number =>
    rows > 0 ? BIN_PAD * 2 + rows * cellH + (rows - 1) * gap : 0
  if (view === 'list') {
    return {
      view,
      count,
      cols: 1,
      rows: count,
      cellW: avail,
      cellH: ROW_H,
      pitchX: avail,
      pitchY: ROW_H + ROW_GAP,
      height: height(count, ROW_H, ROW_GAP)
    }
  }
  const cellW = Math.max(1, Math.min(clampTile(tile), avail))
  const cols = Math.max(1, Math.floor((avail + BIN_GAP) / (cellW + BIN_GAP)))
  const cellH = Math.round(((cellW - TILE_INSET * 2) * 9) / 16) + TILE_INSET * 2 + LABEL_H
  const rows = Math.ceil(count / cols)
  return {
    view,
    count,
    cols,
    rows,
    cellW,
    cellH,
    pitchX: cellW + BIN_GAP,
    pitchY: cellH + BIN_GAP,
    height: height(rows, cellH, BIN_GAP)
  }
}

/** Where item `i` sits in the content. */
export const rectOf = (layout: BinLayout, i: number): Rect => ({
  x: BIN_PAD + (i % layout.cols) * layout.pitchX,
  y: BIN_PAD + Math.floor(i / layout.cols) * layout.pitchY,
  w: layout.cellW,
  h: layout.cellH
})

/** The items in the rows that reach between `top` and `bottom` of the content, `extra` rows either side: [start, end). */
export const itemsBetween = (
  layout: BinLayout,
  top: number,
  bottom: number,
  extra = 0
): { start: number; end: number } => {
  if (layout.count === 0 || bottom < top) return { start: 0, end: 0 }
  const first = Math.max(0, Math.floor((top - BIN_PAD) / layout.pitchY) - extra)
  const last = Math.min(layout.rows - 1, Math.floor((bottom - BIN_PAD) / layout.pitchY) + extra)
  if (last < first) return { start: 0, end: 0 }
  return { start: first * layout.cols, end: Math.min(layout.count, (last + 1) * layout.cols) }
}

/** The first row on screen when the content is scrolled `scrollTop` down. */
export const rowAt = (layout: BinLayout, scrollTop: number): number =>
  Math.max(0, Math.floor((scrollTop - BIN_PAD) / layout.pitchY))

/**
 * Where the rows a long shelf puts into the page start, with `top` the first
 * row on screen: at least OVERSCAN_ROWS above it, on a WINDOW_STEP boundary,
 * so it is the same for every row of a step.
 */
export const windowRow = (top: number): number =>
  Math.floor(Math.max(0, top - OVERSCAN_ROWS) / WINDOW_STEP) * WINDOW_STEP

/**
 * The files a long shelf puts into the page, [from, to), from `first` (a
 * windowRow) with `rowsOnScreen` showing: the rows on screen anywhere in the
 * step, and at least OVERSCAN_ROWS either side of them.
 */
export const windowItems = (layout: BinLayout, first: number, rowsOnScreen: number): { from: number; to: number } => ({
  from: Math.min(layout.count, first * layout.cols),
  to: Math.min(layout.count, (first + WINDOW_STEP + rowsOnScreen + OVERSCAN_ROWS * 2) * layout.cols)
})

const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Every item a box drawn over the content touches, in order. */
export const itemsInBox = (layout: BinLayout, box: Rect): number[] => {
  const { start, end } = itemsBetween(layout, box.y, box.y + box.h)
  const hit: number[] = []
  for (let i = start; i < end; i += 1) if (overlaps(box, rectOf(layout, i))) hit.push(i)
  return hit
}

/* ---------------------------------------------------------- remembered */

/**
 * Where the bin's choices are kept: settings.panels, as
 * `[tile size, 1 for the list or 0 for the grid, 1 with the sidebar or 0 without]`.
 */
export const BIN_PREFS_KEY = 'mediaBin'

export interface BinPrefs {
  tile: number
  view: BinView
  sidebar: boolean
}

export const DEFAULT_BIN_PREFS: BinPrefs = Object.freeze({ tile: TILE_DEFAULT, view: 'grid', sidebar: true })

export const readBinPrefs = (panels: Record<string, number[]> | undefined): BinPrefs => {
  const saved = panels?.[BIN_PREFS_KEY]
  if (!Array.isArray(saved)) return DEFAULT_BIN_PREFS
  const [tile, list, sidebar] = saved
  return {
    tile: typeof tile === 'number' ? clampTile(tile) : TILE_DEFAULT,
    view: list === 1 ? 'list' : 'grid',
    sidebar: sidebar !== 0
  }
}

export const binPrefsToPanel = (prefs: BinPrefs): number[] => [
  clampTile(prefs.tile),
  prefs.view === 'list' ? 1 : 0,
  prefs.sidebar ? 1 : 0
]

export const sameBinPrefs = (a: BinPrefs, b: BinPrefs): boolean =>
  a.tile === b.tile && a.view === b.view && a.sidebar === b.sidebar

/* ------------------------------------------------------------ previews */

/** Whether a tile still waits on the main process for its picture, or a video for its length. */
export const wantsPreview = (asset: MediaAsset): boolean => {
  if (asset.internal) return false
  if (asset.kind === 'video') return !asset.thumb || !(typeof asset.duration === 'number' && asset.duration > 0)
  if (asset.kind === 'image') return !asset.thumb
  return false
}

/**
 * The media with what came back folded in. Only a field a file lacked is
 * taken, and the same array comes back when nothing changed, so a reply with
 * nothing new re-renders nothing.
 */
export const applyPreviews = (media: MediaAsset[], found: readonly MediaPreview[]): MediaAsset[] => {
  const byId = new Map(found.map((p) => [p.id, p]))
  if (byId.size === 0) return media
  let changed = false
  const next = media.map((a) => {
    const p = byId.get(a.id)
    if (!p) return a
    const thumb = !a.thumb && p.thumb ? p.thumb : undefined
    const duration =
      a.kind === 'video' && !(typeof a.duration === 'number' && a.duration > 0) && p.duration && p.duration > 0
        ? p.duration
        : undefined
    if (!thumb && !duration) return a
    changed = true
    return { ...a, ...(thumb ? { thumb } : {}), ...(duration ? { duration } : {}) }
  })
  return changed ? next : media
}

/* ----------------------------------------------------- desktop drops */

/** The part of a drop's DataTransfer this reads, so a test can hand in a plain object. */
export interface DroppedData {
  files: ArrayLike<File>
  items?: ArrayLike<{ kind: string; webkitGetAsEntry?: () => { isDirectory: boolean; name: string } | null }>
}

/**
 * What a drop from the desktop carries: the files' paths, and the names of
 * any folders. The importer passes over a folder without a word, so the
 * caller says so itself rather than import nothing in silence. Read during
 * the drop event: the browser empties `items` once it returns.
 */
export const droppedFiles = (
  data: DroppedData,
  pathFor: (file: File) => string
): { paths: string[]; folders: string[] } => {
  const folders = new Set<number>()
  const names: string[] = []
  const items = Array.from(data.items ?? []).filter((it) => it.kind === 'file')
  // Files and file items come in the same order, so an item's place names its file.
  items.forEach((it, i) => {
    const entry = it.webkitGetAsEntry?.()
    if (entry?.isDirectory) {
      folders.add(i)
      names.push(entry.name)
    }
  })
  const paths = Array.from(data.files)
    .filter((_, i) => !folders.has(i))
    .map(pathFor)
    .filter(Boolean)
  return { paths, folders: names }
}

/** The warning for folders dropped in with, or instead of, files. */
export const folderDropWarning = (folders: readonly string[]): string =>
  folders.length === 1
    ? tr('{folder} is a folder. Add the files inside it.', { folder: folders[0]! })
    : trn(
        folders.length,
        '{n} folder was skipped. Add the files inside it.',
        '{n} folders were skipped. Add the files inside them.'
      )
