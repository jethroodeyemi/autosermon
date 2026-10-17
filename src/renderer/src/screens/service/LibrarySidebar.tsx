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
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Folder, Id, Playlist, PlaylistFolder, PlaylistSeparator, ServiceItem } from '@shared/types'
import { SCHEDULE_VERSION } from '@shared/types'
import { useStore, type LeftTab } from '@/store'
import { newId } from '@/lib/id'
import { scheduleForPlaylist } from '@/lib/service'
import { folderTree, indentedName } from '@/lib/folders'
import { isMac } from '@/lib/chord'
import { nextPosition, placesAfterDrop, playlistTree, type PlaylistNode } from '@shared/playlist-tree'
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
import { AiNotesPanel } from './AiNotesPanel'
import s from './service.module.css'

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
  { id: 'library', label: 'Library' },
  { id: 'notes', label: 'AI notes' }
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
  newPlaylist: 'New playlist',
  renamePlaylist: 'Rename playlist',
  newFolder: 'New folder',
  renameFolder: 'Rename folder',
  newSeparator: 'New section heading',
  renameSeparator: 'Rename section heading',
  newPlaylistFolder: 'New playlist folder',
  renamePlaylistFolder: 'Rename playlist folder'
}

const PROMPT_LABELS: Record<PromptKind, string> = {
  newPlaylist: 'Playlist name',
  renamePlaylist: 'Playlist name',
  newFolder: 'Folder name',
  renameFolder: 'Folder name',
  newSeparator: 'Heading',
  renameSeparator: 'Heading',
  newPlaylistFolder: 'Folder name',
  renamePlaylistFolder: 'Folder name'
}

interface ConfirmState {
  kind: 'playlist' | 'folder' | 'playlistFolder'
  id: Id
  name: string
}

type Row = { kind: 'item'; item: ServiceItem } | { kind: 'separator'; separator: PlaylistSeparator }

/** The disclosure mark on a folder or playlist row: turned down when its items are the ones listed below. */
const Chevron: React.FC<{ open: boolean }> = ({ open }) => (
  <span className={cx(s.chevron, open && s.chevronOpen)}>
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--fg-subtle)" strokeWidth={2.5} aria-hidden>
      <path d="m9 6 6 6-6 6" />
    </svg>
  </span>
)

export interface LibrarySidebarProps {
  /** Opens the shared "+ Add content" dropdown owned by the screen. */
  onAddContent: (e: React.MouseEvent) => void
  /** The design's service-item context menu, built once by the screen. */
  itemMenuFor: (item: ServiceItem, opts?: { canDelete?: boolean }) => MenuItemSpec[]
  /** The same for several items picked at once: their type, theme, export and delete. */
  itemsMenuFor: (items: ServiceItem[], opts?: { canDelete?: boolean }) => MenuItemSpec[]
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
  // The song on the screens, marked apart from the one open: Auto moves the first without the second when the operator is elsewhere.
  const liveItemId = useStore((st) => (st.program.content?.type === 'slide' ? st.program.content.itemId : null))
  const setActiveItem = useStore((st) => st.setActiveItem)
  const updateItem = useStore((st) => st.updateItem)
  const createPlaylist = useStore((st) => st.createPlaylist)
  const savePlaylist = useStore((st) => st.savePlaylist)
  const deletePlaylist = useStore((st) => st.deletePlaylist)
  const saveSchedule = useStore((st) => st.saveSchedule)
  const schedule = useStore((st) => st.schedule)
  const schedules = useStore((st) => st.schedules)
  const setScreen = useStore((st) => st.setScreen)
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
  const [dragItem, setDragItem] = useState<Id | null>(null)
  /** Everything a drag is carrying: the picked rows when the row picked up is one of them, else that row. */
  const dragGroup = useRef<Id[]>([])
  const [dropRow, setDropRow] = useState<{ id: Id; after: boolean } | null>(null)
  const [libDragActive, setLibDragActive] = useState(false)
  /** The library rows a drag from a folder is carrying. */
  const [libDragGroup, setLibDragGroup] = useState<Id[]>([])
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
    return playlist.itemIds
      .map((id): Row | null => {
        const sep = seps.get(id)
        if (sep) return { kind: 'separator', separator: sep }
        const item = items.find((i) => i.id === id)
        return item ? { kind: 'item', item } : null
      })
      .filter((row): row is Row => row !== null)
  }, [playlist, items])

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
  const [picked, setPicked] = useState<Set<Id>>(() => new Set())
  const anchor = useRef<Id | null>(null)
  useEffect(() => {
    setPicked((cur) => (cur.size ? new Set() : cur))
    anchor.current = null
  }, [shownKey])
  /** The rows of the list below, in order: what a range runs over. */
  const listIds = useMemo(
    () => (shown.kind === 'playlist' ? rows.flatMap((r) => (r.kind === 'item' ? [r.item.id] : [])) : folderItems.map((i) => i.id)),
    [shown.kind, rows, folderItems]
  )
  /** The picked items in list order; a row that is not picked stands alone. */
  const groupFor = (id: Id): Id[] => (picked.has(id) && picked.size > 1 ? listIds.filter((x) => picked.has(x)) : [id])
  const itemsOf = (ids: Id[]): ServiceItem[] => ids.flatMap((id) => items.find((i) => i.id === id) ?? [])

  const pickRow = (id: Id, e: React.MouseEvent): void => {
    const toggle = isMac ? e.metaKey : e.ctrlKey
    if (e.shiftKey) {
      const from = listIds.indexOf(anchor.current ?? activeItemId ?? id)
      const to = listIds.indexOf(id)
      const range = from < 0 || to < 0 ? [id] : listIds.slice(Math.min(from, to), Math.max(from, to) + 1)
      setPicked((cur) => new Set(toggle ? [...cur, ...range] : range))
      return
    }
    if (toggle) {
      setPicked((cur) => {
        // The open row is part of what is picked until something else is.
        const next = new Set(cur.size ? cur : activeItemId && listIds.includes(activeItemId) ? [activeItemId] : [])
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
      anchor.current = id
      return
    }
    setPicked((cur) => (cur.size ? new Set() : cur))
    anchor.current = id
    setActiveItem(id)
  }

  /** Keys on the list: Ctrl+A picks every row, Esc lets them go, Delete takes them out. */
  const onListKey = (e: React.KeyboardEvent): void => {
    const mod = isMac ? e.metaKey : e.ctrlKey
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      e.stopPropagation()
      setPicked(new Set(listIds))
      return
    }
    if (e.key === 'Escape' && picked.size) {
      e.preventDefault()
      e.stopPropagation()
      setPicked(new Set())
      return
    }
    if (e.key === 'Delete' || (mod && e.key === 'Backspace')) {
      const ids = picked.size ? listIds.filter((x) => picked.has(x)) : activeItemId && listIds.includes(activeItemId) ? [activeItemId] : []
      if (!ids.length) return
      e.preventDefault()
      e.stopPropagation()
      if (shown.kind === 'playlist') removeManyFromPlaylist(ids)
      else askDelete(itemsOf(ids))
    }
  }
  useEffect(() => {
    if (!activeItemId) return
    const frame = requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-lib-item="${CSS.escape(activeItemId)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [activeItemId, shownKey])

  const slideCounts = useMemo(() => new Map(items.map((i) => [i.id, i.slides.length])), [items])
  const itemCount = (id: Id): number => slideCounts.get(id) ?? 0

  /* --------------------------------------------------------- playlists */

  const persistOrder = useCallback(
    (itemIds: Id[]) => {
      if (!playlist) return
      void savePlaylist({ ...playlist, itemIds, updatedAt: Date.now() }).catch((err: unknown) =>
        push('error', `Could not save that order. ${err instanceof Error ? err.message : ''}`.trim())
      )
    },
    [playlist, push, savePlaylist]
  )

  /**
   * Takes an item out of the running order, leaving the library alone.
   *
   * A playlist holds references to library items: the same object, so editing
   * it in the running order edits the saved song. Removing it is the one place
   * that has to be different — the item stays in the library, ready for next
   * week. The only menu entry here used to be "Delete", which deleted the
   * song itself and every other playlist's reference to it along with it.
   */
  const removeFromPlaylist = useCallback(
    (itemId: Id) => {
      if (!playlist) return
      persistOrder(playlist.itemIds.filter((x) => x !== itemId))
    },
    [persistOrder, playlist]
  )

  /** Several rows out of the running order at once; the items stay in the library. */
  const removeManyFromPlaylist = (ids: Id[]): void => {
    if (!playlist) return
    const gone = new Set(ids)
    persistOrder(playlist.itemIds.filter((x) => !gone.has(x)))
    setPicked(new Set())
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
        .then(() => push('success', `Added to “${target.name}”.`))
        .catch((err: unknown) =>
          push('error', `Could not add to “${target.name}”. ${err instanceof Error ? err.message : ''}`.trim())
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
      if (target.id === activePlaylistId) setActiveItem(itemId)
    },
    [activePlaylistId, push, savePlaylist, setActiveItem]
  )

  /** Several items into a playlist at once, in the order they are listed; any already in it stay where they are. */
  const addItemsTo = (target: Playlist, ids: Id[]): void => {
    const fresh = ids.filter((id) => !target.itemIds.includes(id))
    if (fresh.length === 0) {
      push('info', `Already in “${target.name}”.`)
      return
    }
    void savePlaylist({ ...target, itemIds: [...target.itemIds, ...fresh], updatedAt: Date.now() })
      .then(() => push('success', fresh.length === 1 ? `Added to “${target.name}”.` : `Added ${fresh.length} items to “${target.name}”.`))
      .catch((err: unknown) => push('error', `Could not add to “${target.name}”. ${err instanceof Error ? err.message : ''}`.trim()))
  }

  /** Files items in another library folder. */
  const moveItemsTo = (folder: Folder, ids: Id[]): void => {
    const moving = ids.filter((id) => items.find((i) => i.id === id)?.folderId !== folder.id)
    if (moving.length === 0) return
    void Promise.all(moving.map((id) => updateItem(id, (it) => ({ ...it, folderId: folder.id }))))
      .then(() => push('success', moving.length === 1 ? `Moved to “${folder.name}”.` : `Moved ${moving.length} items to “${folder.name}”.`))
      .catch((err: unknown) => push('error', `Could not move them. ${err instanceof Error ? err.message : ''}`.trim()))
    setPicked(new Set())
  }

  /** "Add to playlist" and "Move to folder" for one row or several. */
  const addToPlaylistMenu = (ids: Id[]): MenuItemSpec => ({
    label: 'Add to playlist',
    items: playlists.length
      ? playlists.map((p) => {
          const all = ids.every((id) => p.itemIds.includes(id))
          return { label: p.name, checked: all, disabled: all, onSelect: () => (ids.length === 1 ? addItemTo(p, ids[0]) : addItemsTo(p, ids)) }
        })
      : [{ label: 'No playlists yet', disabled: true }]
  })
  const moveToFolderMenu = (ids: Id[]): MenuItemSpec => {
    const homes = new Set(ids.map((id) => items.find((i) => i.id === id)?.folderId ?? null))
    return {
      label: 'Move to folder',
      items: folders.length
        ? folderTree(folders).map((row) => {
            const here = homes.size === 1 && homes.has(row.folder.id)
            return { label: indentedName(row), checked: here, disabled: here, onSelect: () => moveItemsTo(row.folder, ids) }
          })
        : [{ label: 'No folders yet', disabled: true }]
    }
  }

  const loadIntoSchedule = useCallback(
    async (p: Playlist): Promise<void> => {
      try {
        const sessions = await window.autosermon['timer:sessionFromPlaylist'](p.id)
        if (sessions.length === 0) {
          push('warn', `“${p.name}” has nothing to schedule.`)
          return
        }
        const now = Date.now()
        /*
         * A new schedule, never over the loaded one.
         *
         * This used to keep the loaded schedule's id and replace every session
         * in it, so a church that had built its order of service — the times,
         * the ministers, what part of the service each item is, what each may
         * put on the screens by itself — lost all of it to one click on a
         * playlist, with nothing to undo it. The Timer screen's own version of
         * this was fixed; this one was not.
         */
        await saveSchedule({
          id: newId(),
          // Named apart from the playlist so the two never read as one thing
          // in a list of schedules.
          name: `${p.name} (songs)`,
          sessions,
          createdAt: now,
          updatedAt: now,
          version: SCHEDULE_VERSION
        })
        setScreen('timer')
        push('success', `Built ${sessions.length} sessions from “${p.name}”.`)
      } catch (err) {
        push('error', `Could not build a schedule. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, saveSchedule, schedule, setScreen]
  )

  const exportPlaylist = useCallback(
    async (p: Playlist): Promise<void> => {
      try {
        // Main names the file and its size when it is written.
        await window.autosermon['doc:export']('service', [p.id])
      } catch (err) {
        push('error', `Export failed. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push]
  )

  const duplicatePlaylist = useCallback(
    async (p: Playlist): Promise<void> => {
      try {
        const now = Date.now()
        await savePlaylist({ ...p, id: newId(), name: `${p.name} Copy`, createdAt: now, updatedAt: now })
        push('success', `Duplicated “${p.name}”.`)
      } catch (err) {
        push('error', `Could not duplicate “${p.name}”. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, savePlaylist]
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
    label: 'Move to',
    items: [
      { label: 'Playlists', checked: current === null, disabled: current === null, onSelect: () => moveTo(node, null) },
      ...playlistFolders
        .filter((f) => placesAfterDrop(playlists, playlistFolders, node, { kind: 'folder', id: f.id }, 'into') !== null)
        .map((f) => ({ label: f.name, checked: current === f.id, disabled: current === f.id, onSelect: () => moveTo(node, f.id) }))
    ]
  })

  const playlistFolderMenu = (f: PlaylistFolder): MenuItemSpec[] => [
    { label: 'New playlist', onSelect: () => setPrompt({ kind: 'newPlaylist', id: f.id, value: '' }) },
    { label: 'New playlist folder', onSelect: () => setPrompt({ kind: 'newPlaylistFolder', id: f.id, value: '' }) },
    { label: 'Rename', onSelect: () => setPrompt({ kind: 'renamePlaylistFolder', id: f.id, value: f.name }) },
    moveToMenu({ kind: 'folder', id: f.id }, f.parentId),
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setConfirm({ kind: 'playlistFolder', id: f.id, name: f.name }) }
  ]

  const playlistMenu = useCallback(
    (p: Playlist | null): MenuItemSpec[] => [
      { label: 'New playlist', onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
      { label: 'New playlist folder', onSelect: () => setPrompt({ kind: 'newPlaylistFolder', value: '' }) },
      {
        label: 'Rename',
        disabled: !p,
        onSelect: () => p && setPrompt({ kind: 'renamePlaylist', id: p.id, value: p.name })
      },
      { label: 'Duplicate', disabled: !p, onSelect: () => p && void duplicatePlaylist(p) },
      { label: 'Export playlist', disabled: !p, onSelect: () => p && void exportPlaylist(p) },
      { label: 'Load into timer schedule', disabled: !p, onSelect: () => p && void loadIntoSchedule(p) },
      ...(p && playlistFolders.length ? [moveToMenu({ kind: 'playlist', id: p.id }, p.folderId ?? null)] : []),
      { sep: true },
      {
        label: 'Delete',
        danger: true,
        disabled: !p,
        onSelect: () => p && setConfirm({ kind: 'playlist', id: p.id, name: p.name })
      }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [duplicatePlaylist, exportPlaylist, loadIntoSchedule, playlistFolders, playlists]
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

  /** How many things a playlist actually holds. Headings ride in the same list, so they are taken off. */
  const contentCount = (p: Playlist): number => p.itemIds.length - (p.separators?.length ?? 0)

  /** Takes a heading out of the running order, record and all. */
  const removeSeparator = useCallback(
    async (id: Id): Promise<void> => {
      if (!playlist) return
      try {
        await savePlaylist({
          ...playlist,
          itemIds: playlist.itemIds.filter((x) => x !== id),
          separators: (playlist.separators ?? []).filter((sep) => sep.id !== id),
          updatedAt: Date.now()
        })
      } catch (err) {
        push('error', `Could not remove that heading. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [playlist, push, savePlaylist]
  )

  /* ----------------------------------------------------------- folders */

  const chooseFolder = (f: Folder): void =>
    setLibraryView(shown.kind === 'folder' && shown.folder.id === f.id ? { kind: 'none' } : { kind: 'folder', id: f.id })

  const folderMenu = useCallback(
    (f: Folder): MenuItemSpec[] => [
      { label: 'Open', onSelect: () => setLibraryView({ kind: 'folder', id: f.id }) },
      { label: 'Rename', onSelect: () => setPrompt({ kind: 'renameFolder', id: f.id, value: f.name }) },
      { label: 'New folder inside', onSelect: () => setPrompt({ kind: 'newFolder', id: f.id, value: '' }) },
      { sep: true },
      { label: 'Delete', danger: true, onSelect: () => setConfirm({ kind: 'folder', id: f.id, name: f.name }) }
    ],
    [setLibraryView]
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
    { label: 'New folder', onSelect: () => setPrompt({ kind: 'newFolder', value: '' }) },
    { label: 'New playlist', onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
    { label: 'New playlist folder', onSelect: () => setPrompt({ kind: 'newPlaylistFolder', value: '' }) },
    { sep: true },
    { label: 'Add content', items: addContentItems() }
  ]

  const bottomMenu = (): MenuItemSpec[] => [
    { label: 'Add content', items: addContentItems() },
    ...(shown.kind === 'playlist'
      ? [{ label: 'Section heading…', onSelect: () => setPrompt({ kind: 'newSeparator', value: '' }) }]
      : [])
  ]

  /** Opens `build`'s menu only for a right-click on the element itself, so a row's own menu wins. */
  const onBlank = (build: () => MenuItemSpec[]) => (e: React.MouseEvent) => {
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
          push('success', `Created “${value}”.`)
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
          await refreshLibrary()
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
            await refreshLibrary()
          }
        }
      } catch (err) {
        push('error', `Could not save. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [createPlaylist, folders, playlist, playlists, playlistFolders, prompt, push, refreshLibrary, savePlaylist, savePlaylistFolder, showPlaylist]
  )

  /** What deleting a folder takes with it, as library:deleteFolder does: everything in it, to Recovery. */
  const folderDeleteMessage = (id: Id, name: string): string => {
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
    if (held === 0 && inside.size === 1) return `Delete “${name}”?`
    const what = held ? `its ${held} item${held === 1 ? '' : 's'}` : 'the folders in it'
    return `Delete “${name}” and ${what}? You can restore it from Settings → Recovery.`
  }

  /** What deleting a playlist folder takes: the folders and playlists in it, the playlists to Recovery. */
  const playlistFolderDeleteMessage = (id: Id, name: string): string => {
    const count = playlistRows.find((r) => r.kind === 'folder' && r.folder.id === id)
    const held = count?.kind === 'folder' ? count.count : 0
    return held
      ? `Delete “${name}” and its ${held} playlist${held === 1 ? '' : 's'}? You can restore them from Settings → Recovery.`
      : `Delete “${name}”?`
  }

  const runConfirm = useCallback(async (): Promise<void> => {
    if (!confirm) return
    try {
      if (confirm.kind === 'playlist') {
        await deletePlaylist(confirm.id)
        push('success', `Deleted “${confirm.name}”.`)
      } else if (confirm.kind === 'playlistFolder') {
        await deletePlaylistFolder(confirm.id)
        push('success', `Deleted “${confirm.name}”.`)
      } else {
        await window.autosermon['library:deleteFolder'](confirm.id)
        const view = useStore.getState().libraryView
        if (view.kind === 'folder' && view.id === confirm.id) setLibraryView({ kind: 'none' })
        await refreshLibrary()
        push('success', `Deleted folder “${confirm.name}”.`)
      }
    } catch (err) {
      push('error', `Delete failed. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }, [confirm, deletePlaylist, deletePlaylistFolder, push, refreshLibrary, setLibraryView])

  /* -------------------------------------------------------------- drag */

  const onItemDragStart = (id: Id) => (e: React.DragEvent) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(ITEM_DRAG, id)
    dragGroup.current = groupFor(id)
    setDragItem(id)
  }

  const endItemDrag = (): void => {
    setDragItem(null)
    setDropRow(null)
  }

  const onRowDragOver = (id: Id) => (e: React.DragEvent) => {
    if (!dragItem) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = e.clientY > r.top + r.height / 2
    setDropRow((prev) => (prev && prev.id === id && prev.after === after ? prev : { id, after }))
  }

  const onRowDrop = (id: Id) => (e: React.DragEvent) => {
    e.preventDefault()
    /*
     * The row sits inside the list, and the list has its own drop handler for
     * drops on the empty space below the rows — which appends to the end.
     * Without this the two ran on the same drop: the row worked out where the
     * operator aimed, and the list immediately overwrote it with "last". The
     * indicator drew in the right place and the running order ignored it.
     */
    e.stopPropagation()
    const target = dropRow?.id === id ? dropRow : { id, after: false }
    const from = dragItem ?? e.dataTransfer.getData(ITEM_DRAG)
    const moving = dragItem && dragGroup.current.includes(dragItem) ? dragGroup.current : from ? [from] : []
    endItemDrag()
    // Dropped on one of the rows it carries: nowhere new to go.
    if (!playlist || moving.length === 0 || moving.includes(id)) return
    const without = playlist.itemIds.filter((x) => !moving.includes(x))
    const at = without.indexOf(id)
    without.splice(at < 0 ? without.length : at + (target.after ? 1 : 0), 0, ...moving)
    persistOrder(without)
  }

  const onListDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    const from = dragItem ?? e.dataTransfer.getData(ITEM_DRAG)
    const moving = dragItem && dragGroup.current.includes(dragItem) ? dragGroup.current : from ? [from] : []
    endItemDrag()
    if (moving.length === 0 || !playlist) return
    const without = playlist.itemIds.filter((x) => !moving.includes(x))
    without.push(...moving)
    persistOrder(without)
  }

  const endLibDrag = (): void => {
    setLibDragActive(false)
    setLibDragGroup([])
    setDropPlaylist(null)
    setDropFolder(null)
  }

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
      if (p.itemIds.includes(ids[0])) push('info', `Already in “${p.name}”.`)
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
    shown.kind === 'playlist' ? shown.playlist.name : shown.kind === 'folder' ? shown.folder.name : ''
  const listCount =
    shown.kind === 'playlist' ? rows.filter((r) => r.kind === 'item').length : folderItems.length

  const renderPlaylistRows = (): React.ReactNode =>
    rows.map((row) => {
      /*
       * A heading the operator put there: an entry in the running order like
       * any other, so it drags, reorders and is removed the same way. The one
       * below it, from the order of service, is not — it is the schedule
       * showing through.
       */
      if (row.kind === 'separator') {
        const sep = row.separator
        const droppingHere = dropRow?.id === sep.id
        return (
          <div
            key={sep.id}
            className={cx(
              s.segmentMark,
              s.segmentMarkOwn,
              dragItem === sep.id && s.dragging,
              droppingHere && (dropRow?.after ? s.rowDropBelow : s.rowDropAbove)
            )}
            title={sep.name}
            draggable
            onDragStart={onItemDragStart(sep.id)}
            onDragOver={onRowDragOver(sep.id)}
            onDrop={onRowDrop(sep.id)}
            onDragEnd={endItemDrag}
            onContextMenu={(e) => {
              e.preventDefault()
              openAt(e, [
                {
                  label: 'Rename heading…',
                  onSelect: () => setPrompt({ kind: 'renameSeparator', id: sep.id, value: sep.name })
                },
                { label: 'Remove heading', onSelect: () => void removeSeparator(sep.id) }
              ])
            }}
          >
            {sep.name}
          </div>
        )
      }
      const it = row.item
      const dropping = dropRow?.id === it.id
      const startsSegment = segmentStarts.get(it.id)
      return (
        <React.Fragment key={it.id}>
          {/*
            The heading is not a row: it cannot be clicked, dragged or removed,
            because it is not in the playlist. It is the order of service
            showing through.
          */}
          {startsSegment && (
            <div className={s.segmentMark} title={startsSegment}>
              {startsSegment}
            </div>
          )}
          <button
            type="button"
            className={cx(
              s.libRow,
              it.id === activeItemId && s.navRowOn,
              it.id === liveItemId && s.libRowLive,
              picked.has(it.id) && s.libRowPicked,
              (dragItem === it.id || (dragItem !== null && dragGroup.current.includes(it.id))) && s.dragging,
              dropping && (dropRow?.after ? s.rowDropBelow : s.rowDropAbove)
            )}
            title={it.name}
            data-lib-item={it.id}
            data-picked={picked.has(it.id) || undefined}
            aria-selected={picked.has(it.id) || it.id === activeItemId}
            draggable
            onDragStart={onItemDragStart(it.id)}
            onDragOver={onRowDragOver(it.id)}
            onDrop={onRowDrop(it.id)}
            onDragEnd={endItemDrag}
            onClick={(e) => pickRow(it.id, e)}
            onContextMenu={(e) => {
              const group = groupFor(it.id)
              if (!picked.has(it.id)) setPicked((cur) => (cur.size ? new Set() : cur))
              if (group.length > 1) {
                openAt(e, [
                  { label: `Remove ${group.length} from playlist`, onSelect: () => removeManyFromPlaylist(group) },
                  { sep: true },
                  addToPlaylistMenu(group),
                  moveToFolderMenu(group),
                  { sep: true },
                  ...itemsMenuFor(itemsOf(group), { canDelete: false })
                ])
                return
              }
              openAt(e, [
                // Removes the reference; the item stays in the library.
                { label: 'Remove from playlist', onSelect: () => removeFromPlaylist(it.id) },
                moveToFolderMenu([it.id]),
                { sep: true },
                /*
                 * No "Delete from library" here. In a running order the
                 * destructive-looking entry an operator reaches for means
                 * "take it out of this service", and it used to mean "delete
                 * the song and strip it from every other service too". The
                 * folder lists keep it.
                 */
                ...itemMenuFor(it, { canDelete: false })
              ])
            }}
          >
            <span className={s.rowName}>{it.name}</span>
            <span className={s.rowCount}>{it.slides.length}</span>
          </button>
        </React.Fragment>
      )
    })

  const renderLibraryRows = (): React.ReactNode =>
    folderItems.map((it) => (
      <button
        key={it.id}
        type="button"
        className={cx(
          s.libRow,
          it.id === activeItemId && s.navRowOn,
          it.id === liveItemId && s.libRowLive,
          picked.has(it.id) && s.libRowPicked,
          libDragGroup.includes(it.id) && s.dragging
        )}
        title={`${it.name}${it.artist ? ` · ${it.artist}` : ''}`}
        data-lib-item={it.id}
        data-picked={picked.has(it.id) || undefined}
        aria-selected={picked.has(it.id) || it.id === activeItemId}
        draggable
        onDragStart={(e) => {
          const group = groupFor(it.id)
          // Moved into a folder or copied into a playlist: the picked rows go together.
          e.dataTransfer.effectAllowed = 'copyMove'
          e.dataTransfer.setData(LIB_DRAG, group.join('\n'))
          setLibDragGroup(group)
          setLibDragActive(true)
        }}
        onDragEnd={endLibDrag}
        onClick={(e) => pickRow(it.id, e)}
        onContextMenu={(e) => {
          const group = groupFor(it.id)
          if (!picked.has(it.id)) setPicked((cur) => (cur.size ? new Set() : cur))
          openAt(
            e,
            group.length > 1
              ? [addToPlaylistMenu(group), moveToFolderMenu(group), { sep: true }, ...itemsMenuFor(itemsOf(group))]
              : [addToPlaylistMenu([it.id]), moveToFolderMenu([it.id]), { sep: true }, ...itemMenuFor(it)]
          )
        }}
      >
        <span className={s.rowName}>{it.name}</span>
        <span className={s.rowCount}>{itemCount(it.id)}</span>
      </button>
    ))

  const renderEmptyList = (): React.ReactNode => {
    if (shown.kind === 'playlist') {
      return (
        <div className={s.dashed} style={{ padding: 16, gap: 8 }}>
          <p className={s.dashedText} style={{ fontSize: 12 }}>
            This playlist is empty
          </p>
          <Button size="xs" onClick={onAddContent}>
            + Add content
          </Button>
        </div>
      )
    }
    if (shown.kind === 'none' && items.length > 0) {
      return (
        <p className={s.dashedText} data-library-pick style={{ fontSize: 12, padding: 16, margin: 0 }}>
          Select a folder or playlist
        </p>
      )
    }
    return (
      <div className={s.dashed} style={{ padding: 16, gap: 8 }}>
        <p className={s.dashedText} style={{ fontSize: 12 }}>
          {items.length === 0 ? 'Your library is empty' : 'This folder is empty'}
        </p>
        <Button size="xs" onClick={onAddContent}>
          + Add content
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
              <span className="label">Folders</span>
              <button
                type="button"
                className={s.plusBtn}
                title="New folder"
                aria-label="New folder"
                onClick={() => setPrompt({ kind: 'newFolder', value: '' })}
              >
                +
              </button>
            </div>

            {folders.length === 0 ? (
              <p className={s.subtleNote}>No folders yet</p>
            ) : (
              <div className={s.rowList}>
                {/* Each folder under its parent, indented a step per level. */}
                {folderTree(folders).map(({ folder: f, depth }) => {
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
                        title={on ? 'Close' : `Show ${f.name}`}
                        aria-pressed={on}
                        onClick={() => chooseFolder(f)}
                      >
                        <Chevron open={on} />
                        <span className={s.rowName}>{f.name}</span>
                      </button>
                      {/*
                        No delete button on the row.

                        Deleting a folder re-files everything in it, and a one-click
                        × sitting a few pixels from the name it labels is far too
                        easy to hit by accident. Delete lives in the right-click
                        menu with the rest of the folder actions, behind a confirm.
                      */}
                      <span className={s.rowCount}>{items.filter((i) => i.folderId === f.id).length}</span>
                    </div>
                  )
                })}
              </div>
            )}

            <div className={s.sectionHead} style={{ paddingTop: 12, paddingBottom: 0 }}>
              <span className="label">Playlists</span>
              <button
                type="button"
                className={s.plusBtn}
                title="New playlist or folder"
                aria-label="New playlist or folder"
                onClick={(e) =>
                  openAt(e, [
                    { label: 'New playlist', onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
                    { label: 'New playlist folder', onSelect: () => setPrompt({ kind: 'newPlaylistFolder', value: '' }) }
                  ])
                }
              >
                +
              </button>
            </div>

            {playlistRows.length === 0 ? (
              <p className={s.subtleNote}>No playlists yet</p>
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
                        title={f.name}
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
                          title={row.open ? `Close ${f.name}` : `Open ${f.name}`}
                          onClick={() => toggleFolder(f.id)}
                        >
                          <Chevron open={row.open} />
                          <FolderIcon size={13} color="var(--fg-subtle)" />
                          <span className={s.rowName}>{f.name}</span>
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
                      <span className={s.rowCount}>{contentCount(p)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize library lists"
            aria-valuemin={Math.round(clampSplit(0, splitTotal) * 100)}
            aria-valuemax={Math.round(clampSplit(1, splitTotal) * 100)}
            aria-valuenow={Math.round(shownSplit * 100)}
            tabIndex={0}
            className={cx(s.splitHandle, splitting && s.splitHandleActive)}
            title="Drag to resize · double-click to reset"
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
                title="Add service item"
                aria-label="Add service item"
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
                      label: 'Section heading…',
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
              <div
                className={cx(s.rowList, s.paneScroll)}
                role="listbox"
                aria-label="Running order"
                aria-multiselectable
                onKeyDown={onListKey}
                onDragOver={(e) => {
                  if (dragItem) e.preventDefault()
                }}
                onDrop={onListDrop}
                onContextMenu={onBlank(bottomMenu)}
              >
                {renderPlaylistRows()}
              </div>
            ) : (
              <div
                className={cx(s.rowList, s.paneScroll)}
                role="listbox"
                aria-label="Folder items"
                aria-multiselectable
                onKeyDown={onListKey}
                onContextMenu={onBlank(bottomMenu)}
              >
                {renderLibraryRows()}
              </div>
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
            ? 'Sunday morning'
            : prompt?.kind === 'newSeparator'
              ? 'Praise & Worship'
              : undefined
        }
        confirmLabel={prompt?.kind.startsWith('new') ? 'Create' : 'Rename'}
        onSubmit={(v) => void submitPrompt(v)}
        onClose={() => setPrompt(null)}
      />

      <ConfirmDialog
        open={confirm !== null}
        danger
        title={confirm?.kind === 'playlist' ? 'Delete playlist' : confirm?.kind === 'playlistFolder' ? 'Delete playlist folder' : 'Delete folder'}
        confirmLabel="Delete"
        message={
          confirm?.kind === 'playlist'
            ? `Delete “${confirm.name}”? Its items stay in the library.`
            : confirm?.kind === 'playlistFolder'
              ? playlistFolderDeleteMessage(confirm.id, confirm.name)
              : folderDeleteMessage(confirm?.id ?? '', confirm?.name ?? '')
        }
        onConfirm={() => void runConfirm()}
        onClose={() => setConfirm(null)}
      />

      {menu}
    </aside>
  )
}

/** Memoised: the Presentation screen re-renders with its deck, and this has nothing to redraw then. */
export const LibrarySidebar = React.memo(LibrarySidebarView)
