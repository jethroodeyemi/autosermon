/**
 * Left sidebar: the library, with the service running order in it, and live AI notes.
 *
 * The Library tab is two lists with a divider between them. Above, one scroll
 * holds the folders and then the playlists; below, in its own scroll, are the
 * items of whichever folder or playlist is chosen — a playlist's in its running
 * order, reorderable by drag — or every item when nothing is. The operator
 * drags the divider to give either list more room, and the split is kept.
 *
 * There used to be a Playlist tab beside Library, and moving an item into the
 * running order meant dragging it across to that tab and waiting for it to
 * open. Now the playlists sit above the folder being browsed, so an item is
 * dropped straight onto the playlist it belongs in.
 */
import { tr, trn, trx } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Folder, Id, Playlist, PlaylistFolder, PlaylistSeparator, ServiceItem } from '@shared/types'
import { useStore, type LeftTab } from '@/store'
import { newId } from '@/lib/id'
import { scheduleForPlaylist } from '@/lib/service'
import { entryAt, liveEntryIn } from '@/lib/runningOrder'
import { folderTree, indentedName } from '@/lib/folders'
import { isMac, keyLabel } from '@/lib/chord'
import { isTypingTarget } from '@/lib/typing'
import { nextPosition, placesAfterDrop, playlistTree, type PlaylistNode } from '@shared/playlist-tree'
import { copyName } from '@shared/copy-name'
import { presentationCount } from '@shared/running-order'
import {
  SPLIT_DEFAULT,
  SPLIT_KEY,
  SPLIT_STEP,
  clampSplit,
  nudgeSplit,
  readSplit,
  shownList
} from '@/lib/librarySidebar'
import { Button, ConfirmDialog, FolderIcon, PromptDialog, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { useStableCallback } from '@/lib/useStableCallback'
import { AiNotesPanel } from './AiNotesPanel'
import { updateItemsWith, type InPlaylist } from './itemEdits'
import { LIST_GAP, ROW_PITCH, WINDOW_FROM } from './listWindow'
import { carryKeys, entryKeys, moveEntries, removeEntries, type OrderEdit } from './orderEdits'
import { WindowedList, type WindowedListHandle } from './WindowedList'
import s from './service.module.css'

/** The key that deletes the rows picked in the list: ⌫ on a Mac (see onListKey). */
const pickedDeleteKey = (): string => keyLabel(isMac ? 'Backspace' : 'Delete')
/** And the one row selected when none are picked, where a Mac's ⌫ alone is the previous slide. */
const rowDeleteKey = (): string => keyLabel(isMac ? 'Mod+Backspace' : 'Delete')
const ITEM_DRAG = 'application/x-autosermon-playlist-item'
const LIB_DRAG = 'application/x-autosermon-library-item'
/** A playlist or playlist folder being moved in the Playlists list. */
const PL_DRAG = 'application/x-autosermon-playlist'
/** The playlist folders closed in this window, a convenience kept here only. */
const CLOSED_KEY = 'autosermon.playlistFolders.closed'
const readClosed = (): Set<Id> => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

const TABS: Array<{ id: LeftTab; label: string }> = [
  { id: 'library', get label() { return tr('Library') } },
  { id: 'notes', get label() { return tr('AI notes') } }
]

type PromptKind =
  | 'newPlaylist'
  | 'renamePlaylist'
  | 'newFolder'
  | 'renameFolder'
  | 'newSeparator'
  | 'renameSeparator'
  | 'newPlaylistFolder'
  | 'renamePlaylistFolder'
interface PromptState {
  kind: PromptKind
  id?: Id
  value: string
}
const PROMPT_TITLES: Record<PromptKind, string> = {
  get newPlaylist() { return tr('New playlist') },
  get renamePlaylist() { return tr('Rename playlist') },
  get newFolder() { return tr('New folder') },
  get renameFolder() { return tr('Rename folder') },
  get newSeparator() { return tr('New section heading') },
  get renameSeparator() { return tr('Rename section heading') },
  get newPlaylistFolder() { return tr('New playlist folder') },
  get renamePlaylistFolder() { return tr('Rename playlist folder') }
}

const PROMPT_LABELS: Record<PromptKind, string> = {
  get newPlaylist() { return tr('Playlist name') },
  get renamePlaylist() { return tr('Playlist name') },
  get newFolder() { return tr('Folder name') },
  get renameFolder() { return tr('Folder name') },
  get newSeparator() { return tr('Heading') },
  get renameSeparator() { return tr('Heading') },
  get newPlaylistFolder() { return tr('Folder name') },
  get renamePlaylistFolder() { return tr('Folder name') }
}

interface ConfirmState {
  kind: 'playlist' | 'folder' | 'playlistFolder'
  id: Id
  name: string
}

/**
 * A line of the running order: a song or the operator's own heading.
 *
 * `at` is its entry in the playlist's itemIds, which can hold the same item
 * twice; `key` tells two such copies apart, and `segment` is the part of the
 * service the order of service starts at this item.
 */
type Row =
  | { kind: 'item'; id: Id; item: ServiceItem; at: number; key: string; segment?: string }
  | { kind: 'separator'; id: Id; separator: PlaylistSeparator; at: number; key: string }

/**
 * An item row of the list below, as picking and dragging see it: `key` names
 * the row (one copy of a song twice in the running order), and `at` is its
 * entry in the running order, or its place in the folder.
 */
interface ListRow {
  key: string
  id: Id
  at: number
}

/*
 * Heights the CSS gives a heading in the running order (.segmentMark), for
 * placing rows in a long list: its margins, and its own height until one has
 * been measured on screen. The first line of a list has no top margin.
 */
const HEADING_MARGIN_TOP = 10
const HEADING_MARGIN_BOTTOM = 2
const HEADING_GUESS = { own: 19, mark: 13 }
const NO_KEYS: readonly string[] = []

/** The disclosure mark on a folder or playlist row: turned down when its items are the ones listed below. */
const Chevron: React.FC<{ open: boolean }> = ({ open }) => (
  <span className={cx(s.chevron, open && s.chevronOpen)}>
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--fg-subtle)" strokeWidth={2.5} aria-hidden>
      <path d="m9 6 6 6-6 6" />
    </svg>
  </span>
)

/** What a row in the list below hands back: which row it is, and the event. */
interface RowHandlers {
  onClick?: (id: Id, at: number, e: React.MouseEvent) => void
  onMenu: (id: Id, at: number, e: React.MouseEvent) => void
  onDragStart: (id: Id, at: number, e: React.DragEvent) => void
  onDragOver?: (id: Id, at: number, e: React.DragEvent) => void
  onDrop?: (id: Id, at: number, e: React.DragEvent) => void
  onDragEnd: () => void
}

type DropMark = 'above' | 'below' | null
const dropClass = (drop: DropMark): string | false => !!drop && (drop === 'below' ? s.rowDropBelow : s.rowDropAbove)

interface LibraryRowProps {
  id: Id
  /** Its place in the list as drawn. */
  index: number
  /** Its place in what is listed: its entry in the running order, or its row in the folder. */
  at: number
  name: string
  title: string
  count: number
  on: boolean
  live: boolean
  picked: boolean
  dragging: boolean
  drop: DropMark
  /** The part of the service that starts here, from the order of service. */
  segment?: string
  handlers: RowHandlers
}

/**
 * One item in the list below.
 *
 * Plain values and handlers that never change, behind a memo: a click, a song
 * going up or a drag across the playlists draws again the rows it changes,
 * not every song in the folder.
 */
const LibraryRow = React.memo(function LibraryRow({
  id,
  index,
  at,
  name,
  title,
  count,
  on,
  live,
  picked,
  dragging,
  drop,
  segment,
  handlers: h
}: LibraryRowProps) {
  return (
    <>
      {/*
        The heading is not a row: it cannot be clicked, dragged or removed,
        because it is not in the playlist. It is the order of service
        showing through.
      */}
      {segment && (
        <div className={s.segmentMark} title={segment} data-heading="mark">
          {segment}
        </div>
      )}
      <button
        type="button"
        className={cx(
          s.libRow,
          on && s.navRowOn,
          live && s.libRowLive,
          picked && s.libRowPicked,
          dragging && s.dragging,
          dropClass(drop)
        )}
        title={title}
        data-lib-item={id}
        data-row-at={index}
        data-picked={picked || undefined}
        aria-selected={picked || on}
        draggable
        onDragStart={(e) => h.onDragStart(id, at, e)}
        onDragOver={h.onDragOver && ((e) => h.onDragOver?.(id, at, e))}
        onDrop={h.onDrop && ((e) => h.onDrop?.(id, at, e))}
        onDragEnd={h.onDragEnd}
        onClick={(e) => h.onClick?.(id, at, e)}
        onContextMenu={(e) => h.onMenu(id, at, e)}
      >
        <span className={s.rowName}>{name}</span>
        <span className={s.rowCount}>{count}</span>
      </button>
    </>
  )
})

interface HeadingRowProps {
  id: Id
  index: number
  at: number
  name: string
  dragging: boolean
  drop: DropMark
  handlers: RowHandlers
}

/**
 * A heading the operator put there: an entry in the running order like any
 * other, so it drags, reorders and is removed the same way. The one drawn
 * above a row, from the order of service, is not — it is the schedule
 * showing through.
 */
const HeadingRow = React.memo(function HeadingRow({ id, index, at, name, dragging, drop, handlers: h }: HeadingRowProps) {
  return (
    <div
      className={cx(s.segmentMark, s.segmentMarkOwn, dragging && s.dragging, dropClass(drop))}
      title={name}
      data-heading="own"
      data-row-at={index}
      draggable
      onDragStart={(e) => h.onDragStart(id, at, e)}
      onDragOver={(e) => h.onDragOver?.(id, at, e)}
      onDrop={(e) => h.onDrop?.(id, at, e)}
      onDragEnd={h.onDragEnd}
      onContextMenu={(e) => h.onMenu(id, at, e)}
    >
      {name}
    </div>
  )
})

export interface LibrarySidebarProps {
  /** Opens the shared "+ Add content" dropdown owned by the screen. */
  onAddContent: (e: React.MouseEvent) => void
  /** A presentation's right-click menu, built once by the screen. */
  itemMenuFor: (item: ServiceItem, opts?: { canDelete?: boolean; at?: InPlaylist }) => MenuItemSpec[]
  /** The same for several picked at once: their theme, copies, export and delete. */
  itemsMenuFor: (items: ServiceItem[], opts?: { canDelete?: boolean; at?: InPlaylist }) => MenuItemSpec[]
  /** Asks before deleting these items from the library, as the menu's Delete does. */
  askDelete: (items: ServiceItem[]) => void
  /** The same entries the "+ Add content" button shows, for blank-space menus. */
  addContentItems: () => MenuItemSpec[]
}

const LibrarySidebarView: React.FC<LibrarySidebarProps> = ({ onAddContent, itemMenuFor, itemsMenuFor, askDelete, addContentItems }) => {
  const leftTab = useStore((st) => st.leftTab)
  const setLeftTab = useStore((st) => st.setLeftTab)
  const libraryView = useStore((st) => st.libraryView)
  const setLibraryView = useStore((st) => st.setLibraryView)
  const duplicateFolder = useStore((st) => st.duplicateFolder)
  const duplicatePlaylistFolder = useStore((st) => st.duplicatePlaylistFolder)
  const showPlaylist = useStore((st) => st.showPlaylist)
  const playlists = useStore((st) => st.playlists)
  const playlistFolders = useStore((st) => st.playlistFolders)
  const savePlaylistFolder = useStore((st) => st.savePlaylistFolder)
  const deletePlaylistFolder = useStore((st) => st.deletePlaylistFolder)
  const arrangePlaylists = useStore((st) => st.arrangePlaylists)
  const activePlaylistId = useStore((st) => st.activePlaylistId)
  const setActivePlaylist = useStore((st) => st.setActivePlaylist)
  const items = useStore((st) => st.items)
  const folders = useStore((st) => st.folders)
  const activeItemId = useStore((st) => st.activeItemId)
  const activeEntry = useStore((st) => st.activeEntry)
  const deckReading = useStore((st) => st.deckReading)
  // The song on the screens, marked apart from the one open: Auto moves the first without the second when the operator is elsewhere.
  const liveItemId = useStore((st) => (st.program.content?.type === 'slide' ? st.program.content.itemId : null))
  const liveCopy = useStore((st) => st.liveCopy)
  const setActiveItem = useStore((st) => st.setActiveItem)
  const showOpenItem = useStore((st) => st.showOpenItem)
  const createPlaylist = useStore((st) => st.createPlaylist)
  const savePlaylist = useStore((st) => st.savePlaylist)
  const deletePlaylist = useStore((st) => st.deletePlaylist)
  const schedules = useStore((st) => st.schedules)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)

  const { menu, openAt } = useMenu()
  const { push } = useToast()

  const [prompt, setPrompt] = useState<PromptState | null>(null)

  // File ▸ New playlist in the menu bar asks for the name here, as the sidebar's own button does.
  const menuRequest = useStore((st) => st.menuRequest)
  useEffect(() => {
    if (menuRequest !== 'playlist:new') return
    useStore.getState().setOverlay({ menuRequest: null })
    setPrompt({ kind: 'newPlaylist', value: '' })
  }, [menuRequest])
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  /** The running-order row picked up, by its entry: a song can be in the order twice. */
  const [dragAt, setDragAt] = useState<number | null>(null)
  /** Everything a drag is carrying, by entry: the picked rows when the row picked up is one of them, else that row. */
  const dragGroup = useRef<number[]>([])
  /** The same, to ask of each row whether it is carried. */
  const dragCarried = useRef<Set<number>>(new Set())
  /** The row picked up, by its key in the list. */
  const dragKey = useRef<string | null>(null)
  const [dropRow, setDropRow] = useState<{ at: number; after: boolean } | null>(null)
  const [libDragActive, setLibDragActive] = useState(false)
  /** The library rows a drag from a folder is carrying. */
  const [libDragGroup, setLibDragGroup] = useState<ReadonlySet<Id>>(() => new Set())
  const libDragKey = useRef<string | null>(null)
  /** The library folder a dragged item is held over, to be moved into. */
  const [dropFolder, setDropFolder] = useState<Id | null>(null)
  /** The playlist a library item is being held over, to be dropped into. */
  const [dropPlaylist, setDropPlaylist] = useState<Id | null>(null)
  /** A playlist or folder being moved in the Playlists list, and where it would land. */
  const [plDrag, setPlDrag] = useState<PlaylistNode | null>(null)
  const [plDrop, setPlDrop] = useState<{ node: PlaylistNode; where: 'before' | 'after' | 'into' } | null>(null)
  const playlistListRef = useRef<HTMLDivElement>(null)
  const [closed, setClosed] = useState<Set<Id>>(readClosed)
  const toggleFolder = (id: Id): void =>
    setClosed((was) => {
      const next = new Set(was)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      try {
        localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]))
      } catch {
        /* storage disabled: closed for this session only */
      }
      return next
    })
  const playlistRows = useMemo(() => playlistTree(playlists, playlistFolders, closed), [playlists, playlistFolders, closed])

  const playlist = playlists.find((p) => p.id === activePlaylistId) ?? null
  const shown = shownList(libraryView, playlist, folders)
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])

  /**
   * Where each part of the service starts, by the item that starts it.
   *
   * A Sunday's playlist is one flat list of thirty-five songs, and nothing in
   * it said that number twenty-five is where the Thanksgiving Celebration
   * begins — so an operator looking for the thanksgiving songs concluded they
   * had not been imported. The schedule already knows: each session names the
   * item it triggers. This is that, turned round.
   */
  const segmentStarts = useMemo(() => {
    const marks = new Map<Id, string>()
    /*
     * The same answer the director runs the service by.
     *
     * Shared rather than worked out twice: when the two disagreed the sidebar
     * labelled one service's running order while the director followed
     * another's, and nothing on screen said so.
     */
    const owning = scheduleForPlaylist(playlist, schedules)
    if (!playlist || !owning) return marks

    const inPlaylist = new Set(playlist.itemIds)
    for (const session of owning.sessions) {
      if (session.triggerItemId && inPlaylist.has(session.triggerItemId) && !marks.has(session.triggerItemId)) {
        marks.set(session.triggerItemId, session.name)
      }
    }
    return marks
  }, [playlist, schedules])

  /**
   * The running order as it is shown: songs and the operator's own headings.
   *
   * One walk over `itemIds`, because that list is the order — a heading is an
   * entry in it like anything else, which is what lets it be dragged about and
   * removed without a second set of rules for doing so.
   */
  const rows = useMemo<Row[]>(() => {
    if (!playlist) return []
    const seps = new Map((playlist.separators ?? []).map((sep) => [sep.id, sep]))
    // The same song twice is two rows: the second copy is keyed apart from the first.
    const keys = entryKeys(playlist.itemIds)
    const out: Row[] = []
    playlist.itemIds.forEach((id, at) => {
      const key = keys[at]!
      const sep = seps.get(id)
      if (sep) {
        out.push({ kind: 'separator', id, separator: sep, at, key })
        return
      }
      const item = itemById.get(id)
      if (!item) return
      // A part of the service starts at the first copy of its song, not at each.
      out.push({ kind: 'item', id, item, at, key, segment: key === id ? segmentStarts.get(id) : undefined })
    })
    return out
  }, [playlist, itemById, segmentStarts])

  /*
   * Where each line of a long running order sits, for drawing only those on
   * screen. A song is a row; a heading is as tall as one measured on screen,
   * with its margins, which the first line of the list does not have.
   */
  const [headings, setHeadings] = useState(HEADING_GUESS)
  const orderPitch = useMemo(
    () =>
      (i: number): number => {
        const row = rows[i]
        const above = i === 0 ? 0 : HEADING_MARGIN_TOP
        if (!row) return ROW_PITCH
        if (row.kind === 'separator') return above + headings.own + HEADING_MARGIN_BOTTOM + LIST_GAP
        return row.segment ? above + headings.mark + HEADING_MARGIN_BOTTOM + LIST_GAP + ROW_PITCH : ROW_PITCH
      },
    [rows, headings]
  )
  const measureHeadings = useCallback((list: HTMLDivElement): void => {
    const own = list.querySelector('[data-heading="own"]')?.getBoundingClientRect().height ?? 0
    const mark = list.querySelector('[data-heading="mark"]')?.getBoundingClientRect().height ?? 0
    setHeadings((was) => {
      const next = { own: own > 0 ? own : was.own, mark: mark > 0 ? mark : was.mark }
      return Math.abs(next.own - was.own) < 0.25 && Math.abs(next.mark - was.mark) < 0.25 ? was : next
    })
  }, [])

  /*
   * No search box here.
   *
   * The header's search already covers folders, playlists, songs, verses and
   * slides in one place, so a second field that could only find items by name
   * inside this one tab was a narrower answer to a question already answered
   * better a few pixels away.
   */
  const shownFolderId = shown.kind === 'folder' ? shown.folder.id : null
  const folderItems = useMemo(
    () => (shownFolderId ? items.filter((i) => i.folderId === shownFolderId) : []),
    [items, shownFolderId]
  )
  const folderRows = useMemo(() => folderTree(folders), [folders])
  /** How many items each folder holds, counted once per change of the library rather than once per folder per draw. */
  const folderCounts = useMemo(() => {
    const counts = new Map<Id, number>()
    for (const item of items) if (item.folderId) counts.set(item.folderId, (counts.get(item.folderId) ?? 0) + 1)
    return counts
  }, [items])

  /*
   * The open item's row in view, as an item opened from search lands in a long
   * folder (revealItem). Nearest, so a click on a row that shows moves nothing.
   */
  const shownKey = shown.kind === 'folder' ? shown.folder.id : shown.kind === 'playlist' ? shown.playlist.id : ''

  /*
   * Several rows picked at once, as the slide grid and ProPresenter's library
   * do: Shift-click for a range, Ctrl-click (⌘ on a Mac) to add or take one
   * out. Neither opens anything; a plain click opens the row and picks just
   * it. A right-click or a drag on a picked row takes all of them.
   */
  /** Picked rows by key: in a running order that holds a song twice, one copy can be picked without the other. */
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const anchor = useRef<string | null>(null)
  useEffect(() => {
    setPicked((cur) => (cur.size ? new Set() : cur))
    anchor.current = null
  }, [shownKey])
  /** The item rows of the list below, in order: what a range runs over. */
  const listRows = useMemo<ListRow[]>(
    () =>
      shown.kind === 'playlist'
        ? rows.flatMap((r) => (r.kind === 'item' ? [{ key: r.key, id: r.id, at: r.at }] : []))
        : folderItems.map((it, at) => ({ key: it.id, id: it.id, at })),
    [shown.kind, rows, folderItems]
  )
  /** A row by its `at`, as a row's handlers name it, and a row's place in the list by its key. */
  const rowAt = useMemo(() => new Map(listRows.map((r) => [r.at, r])), [listRows])
  const placeOf = useMemo(() => new Map(listRows.map((r, i) => [r.key, i])), [listRows])

  /*
   * The open row. In a running order that holds the open song twice, the copy
   * it was opened from (or Next rolled onto), not every copy of it.
   */
  const openEntry = shown.kind === 'playlist' && playlist && activeItemId ? entryAt(playlist, activeItemId, activeEntry) : -1
  /*
   * The row shown selected: the item the deck has been scrolled to, while the
   * operator reads it there (the store's deckReading), else the open one. The
   * list's own keys act on it, as on any selected row.
   */
  const onEntry = deckReading !== null && openEntry >= 0 && rowAt.has(deckReading) ? deckReading : openEntry
  // The copy on the screens, which need not be the copy open: the song's other copy may have been opened since.
  const liveEntry = shown.kind === 'playlist' ? liveEntryIn(playlist, liveItemId, liveCopy) : -1
  const onKey =
    shown.kind === 'playlist'
      ? rowAt.get(onEntry)?.key ?? null
      : activeItemId && placeOf.has(activeItemId)
        ? activeItemId
        : null

  /** The picked rows in list order; a row that is not picked stands alone. */
  const groupFor = (row: ListRow): ListRow[] =>
    picked.has(row.key) && picked.size > 1 ? listRows.filter((r) => picked.has(r.key)) : [row]
  /** The items of some rows, each once: two copies of a song are one item to theme, file or export. */
  const idsOf = (group: ListRow[]): Id[] => [...new Set(group.map((r) => r.id))]
  const itemsOf = (ids: Id[]): ServiceItem[] => ids.flatMap((id) => itemById.get(id) ?? [])

  /**
   * A click on a row. `at` is the row's entry in the running order, which says
   * which copy is open when the same song is in it twice, or its place in a
   * folder.
   */
  const pickRow = (id: Id, at: number, e: React.MouseEvent): void => {
    const key = rowAt.get(at)?.key ?? id
    const toggle = isMac ? e.metaKey : e.ctrlKey
    if (e.shiftKey) {
      const from = placeOf.get(anchor.current ?? onKey ?? key) ?? -1
      const to = placeOf.get(key) ?? -1
      const range = from < 0 || to < 0 ? [key] : listRows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.key)
      setPicked((cur) => new Set(toggle ? [...cur, ...range] : range))
      return
    }
    if (toggle) {
      setPicked((cur) => {
        // The row shown selected is part of what is picked until something else is.
        const next = new Set(cur.size ? cur : onKey ? [onKey] : [])
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
      anchor.current = key
      return
    }
    setPicked((cur) => (cur.size ? new Set() : cur))
    anchor.current = key
    /*
     * The open row clicked again keeps the slide the operator is on. Opening
     * it again put the selection back on the first slide, so an operator on
     * slide 7 who clicked the song's row lost their place, and Enter acted on
     * slide 1. The deck still goes to it: a playlist's row scrolls the deck
     * back to the item, and a folder's shows it on its own, as a first click
     * on either does (showOpenItem).
     */
    const entry = shown.kind === 'playlist' ? at : null
    if (id === activeItemId && (entry === null || entry === openEntry)) {
      showOpenItem(shown.kind === 'folder')
      return
    }
    // From a folder an item is shown on its own, as ProPresenter shows a library's; from a playlist, among the rest of it.
    setActiveItem(id, entry, shown.kind === 'folder' ? 'folder' : undefined)
  }

  /** Keys on the list: Ctrl+A picks every row, Esc lets them go, Delete takes them out. */
  const onListKey = (e: React.KeyboardEvent): void => {
    const mod = isMac ? e.metaKey : e.ctrlKey
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      e.stopPropagation()
      setPicked(new Set(listRows.map((r) => r.key)))
      return
    }
    if (e.key === 'Escape' && picked.size) {
      e.preventDefault()
      e.stopPropagation()
      setPicked(new Set())
      return
    }
    /*
     * Delete, or Ctrl/⌘+Backspace. A Mac's own ⌫ is Backspace (fn-⌫ is
     * Delete), and a Mac operator who picked songs and pressed it got nothing
     * (12 Dec): ⌫ alone takes out the rows picked. With none picked it stays
     * the previous-slide key, so a song clicked to open it is not taken out
     * by going back a slide. Not in a box being typed in, where the keys are
     * the text's.
     */
    const back = e.key === 'Backspace' && (mod || (isMac && picked.size > 0))
    if ((e.key === 'Delete' || back) && !isTypingTarget(e.target)) {
      const chosen = listRows.filter((r) => (picked.size ? picked.has(r.key) : r.key === onKey))
      if (!chosen.length) return
      e.preventDefault()
      e.stopPropagation()
      if (shown.kind === 'playlist') removeEntriesAt(chosen.map((r) => r.at))
      else askDelete(itemsOf(idsOf(chosen)))
    }
  }
  /*
   * The row shown selected, found in the list rather than the page: a long
   * list holds only the rows on screen, and the one to scroll to may not be
   * one. In a running order that holds it twice, the copy that was opened, or
   * the one the deck has been scrolled to: the list keeps up with the deck.
   */
  const listRef = useRef<WindowedListHandle>(null)
  const onRow = useRef<() => number>(() => -1)
  onRow.current = () => {
    if (!activeItemId) return -1
    if (shown.kind !== 'playlist') return folderItems.findIndex((i) => i.id === activeItemId)
    return rows.findIndex((r) => r.at === onEntry)
  }
  /*
   * By the selected row's key, not its place: a drag or a remove above the
   * open song moves it down or up a row, and snapping the list back to it took
   * the operator away from where they were dropping. The last row revealed is
   * kept too, as a save lands in two draws (the order, then the open entry)
   * and the first can briefly name the other copy of a song held twice.
   */
  const revealed = useRef('')
  useEffect(() => {
    if (!activeItemId) {
      revealed.current = ''
      return
    }
    const target = `${shownKey}\n${onKey ?? activeItemId}`
    const frame = requestAnimationFrame(() => {
      if (target === revealed.current) return
      const index = onRow.current()
      if (index < 0) return
      revealed.current = target
      listRef.current?.reveal(index)
    })
    return () => cancelAnimationFrame(frame)
  }, [activeItemId, onKey, shownKey])

  /* --------------------------------------------------------- playlists */

  /**
   * Saves a changed running order. The open copy of a song, the copy on the
   * screens, the entry the deck has been scrolled to, and the picked rows
   * follow their entries to where the change put them: Next steps on from the
   * copy the operator is on, wherever it now is.
   */
  const persistOrder = (edit: OrderEdit, patch: Partial<Playlist> = {}): Promise<void> => {
    if (!playlist) return Promise.resolve()
    const st = useStore.getState()
    const mine = st.activePlaylistId === playlist.id
    // Only a known entry is followed: an unknown one is the first copy, wherever that goes.
    const placeOf = (id: Id | null | undefined, entry: number | null | undefined): number =>
      mine && id && entry !== null && entry !== undefined ? entryAt(playlist, id, entry) : -1
    const open = st.activeItemId
    const was = placeOf(open, st.activeEntry)
    const now = was >= 0 ? edit.moved(was) : -1
    const live = st.liveCopy
    const liveWas = placeOf(live?.itemId, live?.entry)
    const reading = st.deckReading
    const readingWas = mine && reading !== null ? reading : -1
    const atOf = new Map(listRows.map((r) => [r.key, r.at]))
    return savePlaylist({ ...playlist, ...patch, itemIds: edit.itemIds, updatedAt: Date.now() }).then(() => {
      if (was >= 0 && now !== was) {
        useStore.setState((cur) =>
          cur.activeItemId === open && cur.activePlaylistId === playlist.id ? { activeEntry: now >= 0 ? now : null } : cur
        )
      }
      const liveNow = liveWas >= 0 ? edit.moved(liveWas) : -1
      if (live && liveWas >= 0 && liveNow !== liveWas) {
        useStore.setState((cur) =>
          cur.liveCopy === live && cur.activePlaylistId === playlist.id
            ? { liveCopy: { itemId: live.itemId, entry: liveNow >= 0 ? liveNow : null } }
            : cur
        )
      }
      // Taken out of the order, the entry being read leaves the highlight to the open item's row.
      const readingNow = readingWas >= 0 ? edit.moved(readingWas) : -1
      if (readingWas >= 0 && readingNow !== readingWas) {
        useStore.setState((cur) =>
          cur.deckReading === reading && cur.activePlaylistId === playlist.id ? { deckReading: readingNow >= 0 ? readingNow : null } : cur
        )
      }
      /*
       * The picks as they are when the save lands, not when it was asked for:
       * a remove from a right-click on an unpicked row has let them go by then,
       * and they stay gone.
       */
      setPicked((cur) => carryKeys(cur, atOf, edit))
    })
  }
  const saveOrder = (edit: OrderEdit): void => {
    void persistOrder(edit).catch((err: unknown) =>
      push('error', tr('Could not save that order. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    )
  }

  /**
   * Takes rows out of the running order, leaving the library alone.
   *
   * A playlist holds references to library items: the same object, so editing
   * it in the running order edits the saved song. Removing it is the one place
   * that has to be different — the item stays in the library, ready for next
   * week. The only menu entry here used to be "Delete", which deleted the
   * song itself and every other playlist's reference to it along with it.
   *
   * By entry: a song in the order twice loses only the copy taken out.
   */
  const removeEntriesAt = (ats: number[]): void => {
    if (!playlist || ats.length === 0) return
    setPicked(new Set())
    saveOrder(removeEntries(playlist.itemIds, ats))
  }

  /**
   * Files an item into a named playlist, which may not be the open one.
   *
   * The running order is a per-service thing, so "add this song" is a question
   * about WHICH service. This used to answer it with "the one you happen to
   * have open", and greyed itself out when none was — leaving no way to build
   * next week's order while this week's is on screen.
   */
  const addItemTo = useCallback(
    (target: Playlist, itemId: Id) => {
      const itemIds = target.itemIds.filter((x) => x !== itemId)
      itemIds.push(itemId)
      void savePlaylist({ ...target, itemIds, updatedAt: Date.now() })
        .then(() => push('success', tr('Added to “{name}”.', { name: target.name })))
        .catch((err: unknown) =>
          push('error', tr('Could not add to “{name}”. {reason}', { name: target.name, reason: err instanceof Error ? err.message : '' }).trim())
        )

      /*
       * Filing into the running order that is open follows the item, because
       * that is what the operator is looking at. Filing into a DIFFERENT one
       * does not: switching the active playlist mid-service would swap the
       * order on screen — and `setActivePlaylist` also resets the selected
       * item to that playlist's first — so an operator building next week's
       * order between songs would lose their place in this week's.
       *
       * Neither changes what the list below shows. The playlist is in view
       * above, with its count, and an operator filing several songs from a
       * folder would otherwise be taken out of the folder after each one.
       */
      if (target.id === activePlaylistId) setActiveItem(itemId, itemIds.length - 1)
    },
    [activePlaylistId, push, savePlaylist, setActiveItem]
  )

  /** Several items into a playlist at once, in the order they are listed; any already in it stay where they are. */
  const addItemsTo = (target: Playlist, ids: Id[]): void => {
    const fresh = ids.filter((id) => !target.itemIds.includes(id))
    if (fresh.length === 0) {
      push('info', tr('Already in “{name}”.', { name: target.name }))
      return
    }
    void savePlaylist({ ...target, itemIds: [...target.itemIds, ...fresh], updatedAt: Date.now() })
      .then(() => push('success', fresh.length === 1 ? tr('Added to “{name}”.', { name: target.name }) : trn(fresh.length, 'Added {n} presentation to “{name}”.', 'Added {n} presentations to “{name}”.', { name: target.name })))
      .catch((err: unknown) => push('error', tr('Could not add to “{name}”. {reason}', { name: target.name, reason: err instanceof Error ? err.message : '' }).trim()))
  }

  /** Files items in another library folder. */
  const moveItemsTo = (folder: Folder, ids: Id[]): void => {
    const moving = ids.filter((id) => itemById.get(id)?.folderId !== folder.id)
    if (moving.length === 0) return
    // Saved together, so the list draws once for the lot (itemEdits.ts).
    void updateItemsWith(moving, (it) => (it.folderId === folder.id ? it : { ...it, folderId: folder.id }))
      .then(() => push('success', moving.length === 1 ? tr('Moved to “{name}”.', { name: shownName(folder.name) }) : trn(moving.length, 'Moved {n} presentation to “{name}”.', 'Moved {n} presentations to “{name}”.', { name: shownName(folder.name) })))
      .catch((err: unknown) => push('error', tr('Could not move them. {reason}', { reason: err instanceof Error ? err.message : '' }).trim()))
    setPicked(new Set())
  }

  /** "Add to playlist" and "Move to folder" for one row or several. */
  const addToPlaylistMenu = (ids: Id[]): MenuItemSpec => ({
    label: tr('Add to playlist'),
    items: playlists.length
      ? playlists.map((p) => {
          const all = ids.every((id) => p.itemIds.includes(id))
          return { label: p.name, checked: all, disabled: all, onSelect: () => (ids.length === 1 ? addItemTo(p, ids[0]) : addItemsTo(p, ids)) }
        })
      : [{ label: tr('No playlists yet'), disabled: true }]
  })
  const moveToFolderMenu = (ids: Id[]): MenuItemSpec => {
    const homes = new Set(ids.map((id) => itemById.get(id)?.folderId ?? null))
    return {
      label: tr('Move to folder'),
      items: folders.length
        ? folderRows.map((row) => {
            const here = homes.size === 1 && homes.has(row.folder.id)
            return { label: indentedName(row), checked: here, disabled: here, onSelect: () => moveItemsTo(row.folder, ids) }
          })
        : [{ label: tr('No folders yet'), disabled: true }]
    }
  }

  const exportPlaylist = useCallback(
    async (p: Playlist): Promise<void> => {
      try {
        // Main names the file and its size when it is written.
        await window.autosermon['doc:export']('service', [p.id])
      } catch (err) {
        push('error', tr('Export failed. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  /** Makes a copy of something in the list by the name it has there, and says so. */
  const duplicate = useCallback(
    async (name: string, make: () => Promise<unknown>): Promise<void> => {
      try {
        await make()
        push('success', tr('Duplicated “{name}”.', { name }))
      } catch (err) {
        push('error', tr('Could not duplicate “{name}”. {reason}', { name, reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  const duplicatePlaylist = useCallback(
    (p: Playlist): void => {
      const beside = playlists.filter((other) => (other.folderId ?? null) === (p.folderId ?? null)).map((other) => other.name)
      const now = Date.now()
      void duplicate(p.name, () => savePlaylist({ ...p, id: newId(), name: copyName(p.name, beside), createdAt: now, updatedAt: now }))
    },
    [duplicate, playlists, savePlaylist]
  )

  /** Moves a playlist or folder to the end of a folder, or of the list (null), from a menu. */
  const moveTo = useCallback(
    (node: PlaylistNode, folderId: Id | null): void => {
      const target = folderId ? ({ kind: 'folder', id: folderId } as const) : null
      const places = placesAfterDrop(playlists, playlistFolders, node, target, 'into')
      if (places) void arrangePlaylists(places)
    },
    [arrangePlaylists, playlists, playlistFolders]
  )

  /** "Move to" for a playlist or folder: the top of the list and every folder it can go in. */
  const moveToMenu = (node: PlaylistNode, current: Id | null): MenuItemSpec => ({
    label: tr('Move to'),
    items: [
      { label: tr('Playlists'), checked: current === null, disabled: current === null, onSelect: () => moveTo(node, null) },
      ...playlistFolders
        .filter((f) => placesAfterDrop(playlists, playlistFolders, node, { kind: 'folder', id: f.id }, 'into') !== null)
        .map((f) => ({ label: f.name, checked: current === f.id, disabled: current === f.id, onSelect: () => moveTo(node, f.id) }))
    ]
  })

  const playlistFolderMenu = (f: PlaylistFolder): MenuItemSpec[] => [
    { label: tr('New playlist'), onSelect: () => setPrompt({ kind: 'newPlaylist', id: f.id, value: '' }) },
    { label: tr('New playlist folder'), onSelect: () => setPrompt({ kind: 'newPlaylistFolder', id: f.id, value: '' }) },
    { label: tr('Rename'), onSelect: () => setPrompt({ kind: 'renamePlaylistFolder', id: f.id, value: f.name }) },
    { label: tr('Duplicate'), onSelect: () => void duplicate(f.name, () => duplicatePlaylistFolder(f.id)) },
    moveToMenu({ kind: 'folder', id: f.id }, f.parentId),
    { sep: true },
    { label: tr('Delete'), danger: true, onSelect: () => setConfirm({ kind: 'playlistFolder', id: f.id, name: f.name }) }
  ]

  const playlistMenu = useCallback(
    (p: Playlist | null): MenuItemSpec[] => [
      { label: tr('New playlist'), onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
      { label: tr('New playlist folder'), onSelect: () => setPrompt({ kind: 'newPlaylistFolder', value: '' }) },
      {
        label: tr('Rename'),
        disabled: !p,
        onSelect: () => p && setPrompt({ kind: 'renamePlaylist', id: p.id, value: p.name })
      },
      { label: tr('Duplicate'), disabled: !p, onSelect: () => p && duplicatePlaylist(p) },
      { label: tr('Export playlist'), disabled: !p, onSelect: () => p && void exportPlaylist(p) },
      ...(p && playlistFolders.length ? [moveToMenu({ kind: 'playlist', id: p.id }, p.folderId ?? null)] : []),
      { sep: true },
      {
        label: tr('Delete'),
        danger: true,
        disabled: !p,
        onSelect: () => p && setConfirm({ kind: 'playlist', id: p.id, name: p.name })
      }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [duplicatePlaylist, exportPlaylist, playlistFolders, playlists]
  )

  /**
   * Shows a playlist's running order below, opening it if it is not the open one.
   *
   * Choosing the one already listed goes back to every item, as a folder does.
   * Choosing the open playlist when a folder is listed only lists it: opening
   * it again would put the selected item back to its first, mid-service.
   */
  const choosePlaylist = (p: Playlist): void => {
    if (shown.kind === 'playlist' && shown.playlist.id === p.id) setLibraryView({ kind: 'none' })
    else if (p.id !== activePlaylistId) setActivePlaylist(p.id)
    else setLibraryView({ kind: 'playlist' })
  }

  /** Takes a heading out of the running order, record and all. */
  const removeSeparator = async (id: Id): Promise<void> => {
    if (!playlist) return
    try {
      const at = playlist.itemIds.flatMap((x, i) => (x === id ? [i] : []))
      await persistOrder(removeEntries(playlist.itemIds, at), {
        separators: (playlist.separators ?? []).filter((sep) => sep.id !== id)
      })
    } catch (err) {
      push('error', tr('Could not remove that heading. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    }
  }

  /* ----------------------------------------------------------- folders */

  const chooseFolder = (f: Folder): void =>
    setLibraryView(shown.kind === 'folder' && shown.folder.id === f.id ? { kind: 'none' } : { kind: 'folder', id: f.id })

  const folderMenu = useCallback(
    (f: Folder): MenuItemSpec[] => [
      { label: trx('verb', 'Open'), onSelect: () => setLibraryView({ kind: 'folder', id: f.id }) },
      { label: tr('Rename'), onSelect: () => setPrompt({ kind: 'renameFolder', id: f.id, value: f.name }) },
      { label: tr('Duplicate'), onSelect: () => void duplicate(f.name, () => duplicateFolder(f.id)) },
      { label: tr('New folder inside'), onSelect: () => setPrompt({ kind: 'newFolder', id: f.id, value: '' }) },
      { sep: true },
      { label: tr('Delete'), danger: true, onSelect: () => setConfirm({ kind: 'folder', id: f.id, name: f.name }) }
    ],
    [duplicate, duplicateFolder, setLibraryView]
  )

  /* ------------------------------------------------------ blank space */

  /**
   * The menus for the empty space around the rows.
   *
   * Right-clicking a row has always offered its options; right-clicking the
   * space around them offered nothing, so the one gesture an operator reaches
   * for when they want to ADD something was the one gesture that did nothing.
   */
  const topMenu = (): MenuItemSpec[] => [
    { label: tr('New folder'), onSelect: () => setPrompt({ kind: 'newFolder', value: '' }) },
    { label: tr('New playlist'), onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
    { label: tr('New playlist folder'), onSelect: () => setPrompt({ kind: 'newPlaylistFolder', value: '' }) },
    { sep: true },
    { label: tr('Add content'), items: addContentItems() }
  ]

  const bottomMenu = (): MenuItemSpec[] => [
    { label: tr('Add content'), items: addContentItems() },
    ...(shown.kind === 'playlist'
      ? [{ label: tr('Section heading…'), onSelect: () => setPrompt({ kind: 'newSeparator', value: '' }) }]
      : [])
  ]

  /** Opens `build`'s menu only for a right-click on the element itself, so a row's own menu wins. */
  const onBlank = (build: () => MenuItemSpec[]) => (e: React.MouseEvent) => {
    // A long list's spacers take no pointer, so a click there is on the list itself.
    if (e.target !== e.currentTarget) return
    openAt(e, build())
  }

  /* ----------------------------------------------------------- dialogs */

  const submitPrompt = useCallback(
    async (value: string): Promise<void> => {
      if (!prompt) return
      try {
        if (prompt.kind === 'newPlaylist') {
          const made = await createPlaylist(value)
          // Made inside a folder, or at the end of a list that has been put in order.
          const folderId = prompt.id ?? null
          const position = nextPosition(playlists, playlistFolders, folderId)
          if (folderId || position !== undefined) {
            await savePlaylist({ ...made, ...(folderId ? { folderId } : {}), ...(position !== undefined ? { position } : {}) })
          }
          // From File ▸ New playlist the sidebar may be on AI notes; show what was made.
          showPlaylist()
          push('success', tr('Created “{name}”.', { name: value }))
        } else if (prompt.kind === 'newPlaylistFolder') {
          const parentId = prompt.id ?? null
          const position = nextPosition(playlists, playlistFolders, parentId)
          await savePlaylistFolder({ id: newId(), name: value, parentId, ...(position !== undefined ? { position } : {}) })
        } else if (prompt.kind === 'renamePlaylistFolder') {
          const target = playlistFolders.find((x) => x.id === prompt.id)
          if (target) await savePlaylistFolder({ ...target, name: value })
        } else if (prompt.kind === 'renamePlaylist') {
          const target = playlists.find((p) => p.id === prompt.id)
          if (target) await savePlaylist({ ...target, name: value, updatedAt: Date.now() })
        } else if (prompt.kind === 'newFolder') {
          await window.autosermon['library:saveFolder']({ id: newId(), name: value, parentId: prompt.id ?? null })
          // Only the folders: the whole library read again sent every song across for one name.
          await refreshLibrary(['folders'])
        } else if (prompt.kind === 'newSeparator') {
          if (playlist) {
            const sep = { id: newId(), name: value }
            await savePlaylist({
              ...playlist,
              // Appended, then dragged where it belongs — the same as a song.
              itemIds: [...playlist.itemIds, sep.id],
              separators: [...(playlist.separators ?? []), sep],
              updatedAt: Date.now()
            })
          }
        } else if (prompt.kind === 'renameSeparator') {
          if (playlist) {
            await savePlaylist({
              ...playlist,
              separators: (playlist.separators ?? []).map((sep) =>
                sep.id === prompt.id ? { ...sep, name: value } : sep
              ),
              updatedAt: Date.now()
            })
          }
        } else {
          const target = folders.find((f) => f.id === prompt.id)
          if (target) {
            await window.autosermon['library:saveFolder']({ ...target, name: value })
            await refreshLibrary(['folders'])
          }
        }
      } catch (err) {
        push('error', tr('Could not save. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [createPlaylist, folders, playlist, playlists, playlistFolders, prompt, push, refreshLibrary, savePlaylist, savePlaylistFolder, showPlaylist]
  )

  /** What deleting a folder takes with it, as library:deleteFolder does: everything in it, to Recovery. */
  const folderDeleteTitle = (id: Id, name: string): string => {
    const inside = new Set([id])
    for (let grew = true; grew; ) {
      grew = false
      for (const f of folders) {
        if (f.parentId && inside.has(f.parentId) && !inside.has(f.id)) {
          inside.add(f.id)
          grew = true
        }
      }
    }
    const held = items.filter((i) => i.folderId && inside.has(i.folderId)).length
    if (held === 0 && inside.size === 1) return tr('Delete “{name}”?', { name })
    return held
      ? trn(held, 'Delete “{name}” and its {n} presentation?', 'Delete “{name}” and its {n} presentations?', { name })
      : tr('Delete “{name}” and the folders in it?', { name })
  }

  /** What deleting a playlist folder takes: the folders and playlists in it, the playlists to Recovery. */
  const playlistFolderDeleteTitle = (id: Id, name: string): string => {
    const count = playlistRows.find((r) => r.kind === 'folder' && r.folder.id === id)
    const held = count?.kind === 'folder' ? count.count : 0
    return held
      ? trn(held, 'Delete “{name}” and its {n} playlist?', 'Delete “{name}” and its {n} playlists?', { name })
      : tr('Delete “{name}”?', { name })
  }

  const runConfirm = useCallback(async (): Promise<void> => {
    if (!confirm) return
    try {
      if (confirm.kind === 'playlist') {
        await deletePlaylist(confirm.id)
        push('success', tr('Deleted “{name}”.', { name: confirm.name }))
      } else if (confirm.kind === 'playlistFolder') {
        await deletePlaylistFolder(confirm.id)
        push('success', tr('Deleted “{name}”.', { name: confirm.name }))
      } else {
        await window.autosermon['library:deleteFolder'](confirm.id)
        const view = useStore.getState().libraryView
        if (view.kind === 'folder' && view.id === confirm.id) setLibraryView({ kind: 'none' })
        // No item ids: only the library's order is read, so the items it took drop out and the rest are kept.
        await refreshLibrary(['folders', 'items', 'playlists', 'trash'], [])
        push('success', tr('Deleted folder “{name}”.', { name: confirm.name }))
      }
    } catch (err) {
      push('error', tr('Delete failed. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    }
  }, [confirm, deletePlaylist, deletePlaylistFolder, push, refreshLibrary, setLibraryView])

  /* -------------------------------------------------------------- drag */

  /*
   * A running-order row picked up, and the rows it carries, by their entries:
   * the order can hold a song twice, and by id a drag took every copy of it
   * out of the order and put one back.
   */
  const onItemDragStart = (id: Id, at: number, e: React.DragEvent): void => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(ITEM_DRAG, id)
    // A heading is not a row a range picks: it goes alone.
    const row = rowAt.get(at)
    dragGroup.current = row ? groupFor(row).map((r) => r.at) : [at]
    dragCarried.current = new Set(dragGroup.current)
    // Kept in the page while the list scrolls under the drag, so its drag still ends.
    dragKey.current = rows.find((r) => r.at === at)?.key ?? null
    setDragAt(at)
  }

  const endItemDrag = (): void => {
    setDragAt(null)
    setDropRow(null)
  }

  /** The entries a drop carries: the drag's, or, with none known, the first copy of the id it holds. */
  const carriedBy = (e: React.DragEvent): number[] => {
    if (dragAt !== null) return dragGroup.current
    const id = e.dataTransfer.getData(ITEM_DRAG)
    const at = id && playlist ? playlist.itemIds.indexOf(id) : -1
    return at < 0 ? [] : [at]
  }

  const onRowDragOver = (_id: Id, at: number, e: React.DragEvent): void => {
    if (dragAt === null) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = e.clientY > r.top + r.height / 2
    setDropRow((prev) => (prev && prev.at === at && prev.after === after ? prev : { at, after }))
  }

  const onRowDrop = (_id: Id, at: number, e: React.DragEvent): void => {
    e.preventDefault()
    /*
     * The row sits inside the list, and the list has its own drop handler for
     * drops on the empty space below the rows — which appends to the end.
     * Without this the two ran on the same drop: the row worked out where the
     * operator aimed, and the list immediately overwrote it with "last". The
     * indicator drew in the right place and the running order ignored it.
     */
    e.stopPropagation()
    const after = dropRow?.at === at ? dropRow.after : false
    const moving = carriedBy(e)
    endItemDrag()
    if (!playlist) return
    // Null when dropped on one of the rows it carries: nowhere new to go.
    const edit = moveEntries(playlist.itemIds, moving, at, after)
    if (edit) saveOrder(edit)
  }

  const onListDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    const moving = carriedBy(e)
    endItemDrag()
    if (!playlist) return
    const edit = moveEntries(playlist.itemIds, moving, null, false)
    if (edit) saveOrder(edit)
  }

  const endLibDrag = (): void => {
    setLibDragActive(false)
    setLibDragGroup((cur) => (cur.size ? new Set() : cur))
    libDragKey.current = null
    setDropPlaylist(null)
    setDropFolder(null)
  }

  /** A row of a folder picked up: moved into a folder or copied into a playlist, the picked rows going together. */
  const onLibDragStart = (id: Id, at: number, e: React.DragEvent): void => {
    const row = rowAt.get(at)
    const group = row ? idsOf(groupFor(row)) : [id]
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData(LIB_DRAG, group.join('\n'))
    libDragKey.current = id
    setLibDragGroup(new Set(group))
    setLibDragActive(true)
  }

  /*
   * The rows' handlers, made once: each calls the latest closure, so the memo
   * on a row holds through every render of the sidebar around it.
   */
  const clickRow = useStableCallback(pickRow)
  const startOrderDrag = useStableCallback(onItemDragStart)
  const overOrderRow = useStableCallback(onRowDragOver)
  const dropOnOrderRow = useStableCallback(onRowDrop)
  const endOrderDrag = useStableCallback(endItemDrag)
  const startFolderDrag = useStableCallback(onLibDragStart)
  const endFolderDrag = useStableCallback(endLibDrag)

  const orderRowMenu = useStableCallback((id: Id, at: number, e: React.MouseEvent) => {
    const it = itemById.get(id)
    const row = rowAt.get(at)
    if (!it || !row) return
    const group = groupFor(row)
    if (!picked.has(row.key)) setPicked((cur) => (cur.size ? new Set() : cur))
    /** Where in this running order some items are, by the row picked for each. */
    const placed = (of: readonly Id[]): { at?: InPlaylist } =>
      playlist ? { at: { playlistId: playlist.id, entries: of.map((one) => group.find((r) => r.id === one)?.at ?? at) } } : {}
    if (group.length > 1) {
      // Rows come out by entry; the songs they are, each once, are what the rest act on.
      const ids = idsOf(group)
      openAt(e, [
        { label: trn(group.length, 'Remove {n} from playlist', 'Remove {n} from playlist'), right: pickedDeleteKey(), onSelect: () => removeEntriesAt(group.map((r) => r.at)) },
        { sep: true },
        addToPlaylistMenu(ids),
        moveToFolderMenu(ids),
        { sep: true },
        ...(ids.length > 1
          ? itemsMenuFor(itemsOf(ids), { canDelete: false, ...placed(itemsOf(ids).map((one) => one.id)) })
          : itemMenuFor(it, { canDelete: false, ...placed([id]) }))
      ])
      return
    }
    openAt(e, [
      // Removes the reference; the item stays in the library, and any other copy of it in this order stays.
      { label: tr('Remove from playlist'), right: rowDeleteKey(), onSelect: () => removeEntriesAt([at]) },
      moveToFolderMenu([id]),
      { sep: true },
      /*
       * No "Delete from library" here. In a running order the
       * destructive-looking entry an operator reaches for means
       * "take it out of this service", and it used to mean "delete
       * the song and strip it from every other service too". The
       * folder lists keep it.
       */
      ...itemMenuFor(it, { canDelete: false, ...placed([id]) })
    ])
  })

  const headingMenu = useStableCallback((id: Id, _at: number, e: React.MouseEvent) => {
    const sep = playlist?.separators?.find((x) => x.id === id)
    e.preventDefault()
    if (!sep) return
    openAt(e, [
      { label: tr('Rename heading…'), onSelect: () => setPrompt({ kind: 'renameSeparator', id: sep.id, value: sep.name }) },
      { label: tr('Remove heading'), onSelect: () => void removeSeparator(sep.id) }
    ])
  })

  const folderRowMenu = useStableCallback((id: Id, at: number, e: React.MouseEvent) => {
    const it = itemById.get(id)
    const row = rowAt.get(at)
    if (!it || !row) return
    const group = idsOf(groupFor(row))
    if (!picked.has(row.key)) setPicked((cur) => (cur.size ? new Set() : cur))
    openAt(
      e,
      group.length > 1
        ? [addToPlaylistMenu(group), moveToFolderMenu(group), { sep: true }, ...itemsMenuFor(itemsOf(group))]
        : [addToPlaylistMenu([id]), moveToFolderMenu([id]), { sep: true }, ...itemMenuFor(it)]
    )
  })

  const orderHandlers = useMemo<RowHandlers>(
    () => ({
      onClick: clickRow,
      onMenu: orderRowMenu,
      onDragStart: startOrderDrag,
      onDragOver: overOrderRow,
      onDrop: dropOnOrderRow,
      onDragEnd: endOrderDrag
    }),
    [clickRow, orderRowMenu, startOrderDrag, overOrderRow, dropOnOrderRow, endOrderDrag]
  )
  const headingHandlers = useMemo<RowHandlers>(
    () => ({
      onMenu: headingMenu,
      onDragStart: startOrderDrag,
      onDragOver: overOrderRow,
      onDrop: dropOnOrderRow,
      onDragEnd: endOrderDrag
    }),
    [headingMenu, startOrderDrag, overOrderRow, dropOnOrderRow, endOrderDrag]
  )
  const folderHandlers = useMemo<RowHandlers>(
    () => ({ onClick: clickRow, onMenu: folderRowMenu, onDragStart: startFolderDrag, onDragEnd: endFolderDrag }),
    [clickRow, folderRowMenu, startFolderDrag, endFolderDrag]
  )

  /** A library item held over a playlist row goes into that playlist, at the end. */
  /** Where a playlist or folder held over a row would land: above, below, or (a folder's middle) inside it. */
  const placeFor = (e: React.DragEvent, node: PlaylistNode): 'before' | 'after' | 'into' => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const at = (e.clientY - box.top) / Math.max(1, box.height)
    if (node.kind === 'folder' && at > 0.25 && at < 0.75) return 'into'
    return at < 0.5 ? 'before' : 'after'
  }

  /*
   * Where a drop on a row lands, as its line shows it. The line under an open
   * folder is the line over its first row, and lands there: taken as "after
   * the folder", the playlist went below everything in the folder.
   */
  const dropAt = (e: React.DragEvent, node: PlaylistNode): { node: PlaylistNode; where: 'before' | 'after' | 'into' } => {
    const where = placeFor(e, node)
    if (where !== 'after' || node.kind !== 'folder') return { node, where }
    const i = playlistRows.findIndex((r) => r.kind === 'folder' && r.folder.id === node.id)
    const row = playlistRows[i]
    const first = playlistRows[i + 1]
    if (!row || !first || first.depth <= row.depth) return { node, where }
    const firstNode: PlaylistNode = first.kind === 'folder' ? { kind: 'folder', id: first.folder.id } : { kind: 'playlist', id: first.playlist.id }
    return { node: firstNode, where: 'before' }
  }

  /** A playlist or folder row as something to drag, and somewhere to drop one. */
  const playlistMoveProps = (node: PlaylistNode) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData(PL_DRAG, JSON.stringify(node))
      setPlDrag(node)
    },
    onDragEnd: () => {
      setPlDrag(null)
      setPlDrop(null)
    }
  })

  const playlistMoveOver = (e: React.DragEvent, node: PlaylistNode): boolean => {
    if (!plDrag || !e.dataTransfer.types.includes(PL_DRAG)) return false
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const to = dropAt(e, node)
    if (plDrop?.node.id !== to.node.id || plDrop.node.kind !== to.node.kind || plDrop.where !== to.where) setPlDrop(to)
    return true
  }

  const playlistMoveDrop = (e: React.DragEvent, node: PlaylistNode | null): boolean => {
    if (!plDrag || !e.dataTransfer.types.includes(PL_DRAG)) return false
    e.preventDefault()
    e.stopPropagation()
    const to = node ? dropAt(e, node) : { node: null, where: 'into' as const }
    const places = placesAfterDrop(playlists, playlistFolders, plDrag, to.node, to.where)
    setPlDrag(null)
    setPlDrop(null)
    if (places) void arrangePlaylists(places)
    return true
  }

  /** The line or highlight a drop would make on this row. */
  const dropMark = (node: PlaylistNode): string | false => {
    if (!plDrop || plDrop.node.id !== node.id || plDrop.node.kind !== node.kind) return false
    return plDrop.where === 'into' ? s.folderRowDrop : plDrop.where === 'after' ? s.rowDropBelow : s.rowDropAbove
  }

  /*
   * Below the last playlist row: the end of the top list. The gaps between
   * rows and the indent of a row in a folder are the list's own box too, and
   * a drop there went to the end of the list with no line to say so. Only
   * below the rows does now; anywhere else no row takes, the drop is refused.
   */
  const belowPlaylists = (e: React.DragEvent): boolean => {
    const last = playlistListRef.current?.lastElementChild
    return !!last && e.clientY > last.getBoundingClientRect().bottom
  }
  const playlistEndProps = {
    onDragOver: (e: React.DragEvent) => {
      if (e.target !== e.currentTarget || !plDrag || !e.dataTransfer.types.includes(PL_DRAG)) return
      setPlDrop(null)
      if (belowPlaylists(e)) e.preventDefault()
    },
    onDrop: (e: React.DragEvent) => {
      if (e.target === e.currentTarget && belowPlaylists(e)) playlistMoveDrop(e, null)
    }
  }

  const playlistDropProps = (p: Playlist) => ({
    onDragOver: (e: React.DragEvent) => {
      if (playlistMoveOver(e, { kind: 'playlist', id: p.id })) return
      if (!libDragActive) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      if (dropPlaylist !== p.id) setDropPlaylist(p.id)
    },
    onDragLeave: (e: React.DragEvent) => {
      if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return
      setDropPlaylist((cur) => (cur === p.id ? null : cur))
    },
    onDrop: (e: React.DragEvent) => {
      if (playlistMoveDrop(e, { kind: 'playlist', id: p.id })) return
      e.preventDefault()
      e.stopPropagation()
      const ids = e.dataTransfer.getData(LIB_DRAG).split('\n').filter(Boolean)
      endLibDrag()
      if (ids.length === 0) return
      if (ids.length > 1) return addItemsTo(p, ids)
      // Not moved to the end: the operator put it where it is.
      if (p.itemIds.includes(ids[0])) push('info', tr('Already in “{name}”.', { name: p.name }))
      else addItemTo(p, ids[0])
    }
  })

  /* ------------------------------------------------------------- split */

  const splitRef = useRef<HTMLDivElement>(null)
  const [split, setSplit] = useState(() => readSplit(panels))
  const [splitTotal, setSplitTotal] = useState(0)
  const [splitting, setSplitting] = useState(false)
  /** Where a drag has taken the divider, read when it is let go. */
  const splitNow = useRef(split)
  const splitDrag = useRef<{ top: number; height: number } | null>(null)

  // Settings can arrive after the first render; the saved split is taken once.
  const splitAdopted = useRef(false)
  useEffect(() => {
    if (splitAdopted.current || !panels) return
    splitAdopted.current = true
    setSplit(readSplit(panels))
  }, [panels])

  // The height is watched so the limits hold as the window is resized, not only while dragging.
  useEffect(() => {
    const el = splitRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // Hidden with its page (App.tsx Freeze) it measures nothing: the last height stands.
    const measure = (): void => {
      const height = el.getBoundingClientRect().height
      if (height > 0) setSplitTotal(height)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [leftTab])

  const saveSplit = useCallback(
    (ratio: number) => savePanelSizes(SPLIT_KEY, [Math.round(ratio * 1000) / 1000]),
    [savePanelSizes]
  )

  useEffect(() => {
    if (!splitting) return
    const move = (e: PointerEvent): void => {
      const d = splitDrag.current
      if (!d) return
      // Kept in the ref as well, so a release before the next render saves where it was let go.
      splitNow.current = clampSplit((e.clientY - d.top) / d.height, d.height)
      setSplit(splitNow.current)
    }
    const end = (): void => {
      splitDrag.current = null
      setSplitting(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      saveSplit(splitNow.current)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [saveSplit, splitting])

  const shownSplit = clampSplit(split, splitTotal)

  const onSplitPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    const box = splitRef.current?.getBoundingClientRect()
    if (!box || box.height <= 0) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).focus()
    splitDrag.current = { top: box.top, height: box.height }
    splitNow.current = shownSplit
    setSplit(shownSplit)
    setSplitting(true)
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
  }

  /** Arrows move the divider, Shift further; Home puts it back, as a double-click does. */
  const onSplitKey = (e: React.KeyboardEvent): void => {
    const step = e.shiftKey ? SPLIT_STEP * 4 : SPLIT_STEP
    let next: number
    if (e.key === 'ArrowUp') next = nudgeSplit(shownSplit, -step, splitTotal)
    else if (e.key === 'ArrowDown') next = nudgeSplit(shownSplit, step, splitTotal)
    else if (e.key === 'Home') next = clampSplit(SPLIT_DEFAULT, splitTotal)
    else return
    e.preventDefault()
    setSplit(next)
    saveSplit(next)
  }

  const resetSplit = (): void => {
    setSplit(SPLIT_DEFAULT)
    saveSplit(SPLIT_DEFAULT)
  }

  /* ------------------------------------------------------------ render */

  const listTitle =
    shown.kind === 'playlist' ? shown.playlist.name : shown.kind === 'folder' ? shownName(shown.folder.name) : ''
  const listCount = listRows.length

  const renderOrderRow = (i: number): React.ReactNode => {
    const row = rows[i]!
    const drop: DropMark = dropRow?.at === row.at ? (dropRow.after ? 'below' : 'above') : null
    const dragging = dragAt !== null && dragCarried.current.has(row.at)
    if (row.kind === 'separator') {
      return (
        <HeadingRow
          key={row.key}
          id={row.id}
          index={i}
          at={row.at}
          name={row.separator.name}
          dragging={dragging}
          drop={drop}
          handlers={headingHandlers}
        />
      )
    }
    const it = row.item
    return (
      <LibraryRow
        key={row.key}
        id={it.id}
        index={i}
        at={row.at}
        name={it.name}
        title={it.name}
        count={it.slides.length}
        // Of a song in the order twice, the copy shown selected (open, or scrolled to) and the copy that is up: not always the same one.
        on={row.at === onEntry}
        live={row.at === liveEntry}
        picked={picked.has(row.key)}
        dragging={dragging}
        drop={drop}
        segment={row.segment}
        handlers={orderHandlers}
      />
    )
  }

  const renderFolderRow = (i: number): React.ReactNode => {
    const it = folderItems[i]!
    return (
      <LibraryRow
        key={it.id}
        id={it.id}
        index={i}
        at={i}
        name={it.name}
        title={`${it.name}${it.artist ? ` · ${it.artist}` : ''}`}
        count={it.slides.length}
        on={it.id === activeItemId}
        live={it.id === liveItemId}
        picked={picked.has(it.id)}
        dragging={libDragGroup.has(it.id)}
        drop={null}
        handlers={folderHandlers}
      />
    )
  }

  const renderEmptyList = (): React.ReactNode => {
    if (shown.kind === 'playlist') {
      return (
        <div className={s.dashed} style={{ padding: 16, gap: 8 }}>
          <p className={s.dashedText} style={{ fontSize: 12 }}>
            {tr('This playlist is empty')}
          </p>
          <Button size="xs" onClick={onAddContent}>
            {tr('+ Add content')}
          </Button>
        </div>
      )
    }
    if (shown.kind === 'none' && items.length > 0) {
      return (
        <p className={s.dashedText} data-library-pick style={{ fontSize: 12, padding: 16, margin: 0 }}>
          {tr('Select a folder or playlist')}
        </p>
      )
    }
    return (
      <div className={s.dashed} style={{ padding: 16, gap: 8 }}>
        <p className={s.dashedText} style={{ fontSize: 12 }}>
          {items.length === 0 ? tr('Your library is empty') : tr('This folder is empty')}
        </p>
        <Button size="xs" onClick={onAddContent}>
          {tr('+ Add content')}
        </Button>
      </div>
    )
  }

  const listEmpty = shown.kind === 'playlist' ? rows.length === 0 : folderItems.length === 0

  return (
    <aside className={s.sidebar}>
      <div className={s.tabsRow}>
        <div className={s.sideTabs} role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={leftTab === t.id}
              className={cx(s.sideTab, leftTab === t.id && s.sideTabOn)}
              onClick={() => setLeftTab(t.id)}
            >
              {t.label}
              {leftTab === t.id && <span className={s.sideTabUnderline} />}
            </button>
          ))}
        </div>
      </div>

      {leftTab === 'library' && (
        <div className={s.libSplit} ref={splitRef} data-tour="library">
          <div
            className={s.libTop}
            style={{ flex: `${shownSplit} 1 0px` }}
            data-library-region="top"
            onContextMenu={onBlank(topMenu)}
            {...playlistEndProps}
          >
            <div className={s.sectionHead} style={{ paddingBottom: 0 }}>
              <span className="label">{tr('Folders')}</span>
              <button
                type="button"
                className={s.plusBtn}
                title={tr('New folder')}
                aria-label={tr('New folder')}
                onClick={() => setPrompt({ kind: 'newFolder', value: '' })}
              >
                +
              </button>
            </div>

            {folders.length === 0 ? (
              <p className={s.subtleNote}>{tr('No folders yet')}</p>
            ) : (
              <div className={s.rowList}>
                {/* Each folder under its parent, indented a step per level. */}
                {folderRows.map(({ folder: f, depth }) => {
                  const on = shown.kind === 'folder' && shown.folder.id === f.id
                  return (
                    <div
                      key={f.id}
                      className={cx(s.folderRow, on && s.folderRowOn, dropFolder === f.id && s.folderRowDrop)}
                      data-folder-depth={depth}
                      data-listed={on || undefined}
                      data-library-folder={f.id}
                      style={{ marginLeft: depth * 16 }}
                      onContextMenu={(e) => openAt(e, folderMenu(f))}
                      // Library items dropped here are filed in this folder.
                      onDragOver={(e) => {
                        if (!libDragActive) return
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        if (dropFolder !== f.id) setDropFolder(f.id)
                      }}
                      onDragLeave={(e) => {
                        if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return
                        setDropFolder((cur) => (cur === f.id ? null : cur))
                      }}
                      onDrop={(e) => {
                        if (!libDragActive) return
                        e.preventDefault()
                        e.stopPropagation()
                        const ids = e.dataTransfer.getData(LIB_DRAG).split('\n').filter(Boolean)
                        endLibDrag()
                        if (ids.length) moveItemsTo(f, ids)
                      }}
                    >
                      <button
                        type="button"
                        className={s.folderName}
                        title={on ? tr('Close') : tr('Show {name}', { name: shownName(f.name) })}
                        aria-pressed={on}
                        onClick={() => chooseFolder(f)}
                      >
                        <Chevron open={on} />
                        <span className={s.rowName}>{shownName(f.name)}</span>
                      </button>
                      {/*
                        No delete button on the row.

                        Deleting a folder re-files everything in it, and a one-click
                        × sitting a few pixels from the name it labels is far too
                        easy to hit by accident. Delete lives in the right-click
                        menu with the rest of the folder actions, behind a confirm.
                      */}
                      <span className={s.rowCount}>{folderCounts.get(f.id) ?? 0}</span>
                    </div>
                  )
                })}
              </div>
            )}

            <div className={s.sectionHead} style={{ paddingTop: 12, paddingBottom: 0 }}>
              <span className="label">{tr('Playlists')}</span>
              <button
                type="button"
                className={s.plusBtn}
                title={tr('New playlist or folder')}
                aria-label={tr('New playlist or folder')}
                onClick={(e) =>
                  openAt(e, [
                    { label: tr('New playlist'), onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
                    { label: tr('New playlist folder'), onSelect: () => setPrompt({ kind: 'newPlaylistFolder', value: '' }) }
                  ])
                }
              >
                +
              </button>
            </div>

            {playlistRows.length === 0 ? (
              <p className={s.subtleNote}>{tr('No playlists yet')}</p>
            ) : (
              <div ref={playlistListRef} className={s.rowList} data-playlist-list {...playlistEndProps}>
                {playlistRows.map((row) => {
                  if (row.kind === 'folder') {
                    const f = row.folder
                    const node = { kind: 'folder', id: f.id } as const
                    return (
                      <div
                        key={`folder:${f.id}`}
                        className={cx(s.folderRow, dropMark(node), plDrag?.id === f.id && s.dragging)}
                        title={shownName(f.name)}
                        data-playlist-folder-row={f.id}
                        data-folder-depth={row.depth}
                        style={{ marginLeft: row.depth * 16 }}
                        onContextMenu={(e) => openAt(e, playlistFolderMenu(f))}
                        {...playlistMoveProps(node)}
                        onDragOver={(e) => void playlistMoveOver(e, node)}
                        onDrop={(e) => void playlistMoveDrop(e, node)}
                      >
                        {/* Draggable itself: on a Mac a drag begun on a button never reaches the draggable row around it. */}
                        <button
                          type="button"
                          draggable
                          className={s.folderName}
                          aria-expanded={row.open}
                          title={row.open ? tr('Close {name}', { name: shownName(f.name) }) : tr('Open {name}', { name: shownName(f.name) })}
                          onClick={() => toggleFolder(f.id)}
                        >
                          <Chevron open={row.open} />
                          <FolderIcon size={13} color="var(--fg-subtle)" />
                          <span className={s.rowName}>{shownName(f.name)}</span>
                        </button>
                        <span className={s.rowCount}>{row.count}</span>
                      </div>
                    )
                  }
                  const p = row.playlist
                  const node = { kind: 'playlist', id: p.id } as const
                  const on = shown.kind === 'playlist' && shown.playlist.id === p.id
                  const open = p.id === activePlaylistId
                  return (
                    <div
                      key={p.id}
                      className={cx(
                        s.folderRow,
                        on && s.folderRowOn,
                        open && s.folderRowOpen,
                        dropPlaylist === p.id && s.folderRowDrop,
                        dropMark(node),
                        plDrag?.id === p.id && s.dragging
                      )}
                      title={p.name}
                      data-playlist-row={p.id}
                      data-listed={on || undefined}
                      aria-current={open ? 'true' : undefined}
                      style={row.depth ? { marginLeft: row.depth * 16 } : undefined}
                      onContextMenu={(e) => openAt(e, playlistMenu(p))}
                      {...playlistMoveProps(node)}
                      {...playlistDropProps(p)}
                    >
                      <button
                        type="button"
                        draggable
                        className={s.folderName}
                        aria-pressed={on}
                        onClick={() => choosePlaylist(p)}
                      >
                        <Chevron open={on} />
                        <span className={s.rowName}>{p.name}</span>
                      </button>
                      <span className={s.rowCount}>{presentationCount(p)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={tr('Resize library lists')}
            aria-valuemin={Math.round(clampSplit(0, splitTotal) * 100)}
            aria-valuemax={Math.round(clampSplit(1, splitTotal) * 100)}
            aria-valuenow={Math.round(shownSplit * 100)}
            tabIndex={0}
            className={cx(s.splitHandle, splitting && s.splitHandleActive)}
            title={tr('Drag to resize · double-click to reset')}
            data-library-split
            onPointerDown={onSplitPointerDown}
            onDoubleClick={resetSplit}
            onKeyDown={onSplitKey}
          />

          <div
            className={s.libBottom}
            style={{ flex: `${1 - shownSplit} 1 0px` }}
            data-library-region="bottom"
            data-shows={shown.kind}
            onContextMenu={onBlank(bottomMenu)}
          >
            <div className={s.sectionHead} style={{ paddingBottom: 0 }}>
              <span className={cx('label', s.listTitle)} data-library-list-title>
                <span className="truncate">{listTitle}</span>{' '}
                {shown.kind !== 'none' && <span className={s.listCount}>· {listCount}</span>}
              </span>
              <button
                type="button"
                className={s.plusBtn}
                title={tr('Add content')}
                aria-label={tr('Add content')}
                onClick={(e) => {
                  /*
                   * A heading is only offered where one can go. Outside a
                   * playlist there is no running order to put it in.
                   */
                  if (shown.kind !== 'playlist') {
                    onAddContent(e)
                    return
                  }
                  openAt(e, [
                    ...addContentItems(),
                    { sep: true },
                    {
                      label: tr('Section heading…'),
                      onSelect: () => setPrompt({ kind: 'newSeparator', value: '' })
                    }
                  ])
                }}
              >
                +
              </button>
            </div>

            {listEmpty ? (
              renderEmptyList()
            ) : shown.kind === 'playlist' ? (
              <WindowedList
                // A list of its own for each playlist or folder: it opens at its top, not where the last one was.
                key={`playlist:${shownKey}`}
                ref={listRef}
                className={cx(s.rowList, s.paneScroll)}
                spacerClassName={s.listSpacer}
                role="listbox"
                aria-label={tr('Running order')}
                aria-multiselectable
                count={rows.length}
                pitch={orderPitch}
                rowKey={(i) => rows[i]?.key ?? ''}
                renderRow={renderOrderRow}
                pinnedKeys={dragAt !== null && dragKey.current ? [dragKey.current] : NO_KEYS}
                onDraw={rows.length > WINDOW_FROM ? measureHeadings : undefined}
                onKeyDown={onListKey}
                onDragOver={(e) => {
                  if (dragAt !== null) e.preventDefault()
                }}
                onDrop={onListDrop}
                onContextMenu={onBlank(bottomMenu)}
              />
            ) : (
              <WindowedList
                key={`folder:${shownKey}`}
                ref={listRef}
                className={cx(s.rowList, s.paneScroll)}
                spacerClassName={s.listSpacer}
                role="listbox"
                aria-label={tr('Presentations in this folder')}
                aria-multiselectable
                count={folderItems.length}
                rowKey={(i) => folderItems[i]?.id ?? ''}
                renderRow={renderFolderRow}
                pinnedKeys={libDragActive && libDragKey.current ? [libDragKey.current] : NO_KEYS}
                onKeyDown={onListKey}
                onContextMenu={onBlank(bottomMenu)}
              />
            )}
          </div>
        </div>
      )}

      {leftTab === 'notes' && <AiNotesPanel />}

      <PromptDialog
        open={prompt !== null}
        title={PROMPT_TITLES[prompt?.kind ?? 'newPlaylist']}
        label={PROMPT_LABELS[prompt?.kind ?? 'newPlaylist']}
        defaultValue={prompt?.value ?? ''}
        placeholder={
          prompt?.kind === 'newPlaylist'
            ? tr('Sunday morning')
            : prompt?.kind === 'newSeparator'
              ? tr('Praise & Worship')
              : undefined
        }
        confirmLabel={prompt?.kind.startsWith('new') ? tr('Create') : tr('Rename')}
        onSubmit={(v) => void submitPrompt(v)}
        onClose={() => setPrompt(null)}
      />

      <ConfirmDialog
        open={confirm !== null}
        danger
        title={
          confirm?.kind === 'playlist'
            ? tr('Delete playlist “{name}”?', { name: confirm.name })
            : confirm?.kind === 'playlistFolder'
              ? playlistFolderDeleteTitle(confirm.id, confirm.name)
              : confirm
                ? folderDeleteTitle(confirm.id, confirm.name)
                : ''
        }
        confirmLabel={tr('Delete')}
        onConfirm={() => void runConfirm()}
        onClose={() => setConfirm(null)}
      />

      {menu}
    </aside>
  )
}

/** Memoised: the Presentation screen re-renders with its deck, and this has nothing to redraw then. */
export const LibrarySidebar = React.memo(LibrarySidebarView)
