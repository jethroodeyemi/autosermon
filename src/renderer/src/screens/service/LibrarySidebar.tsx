/**
 * Left sidebar: the service running order, the library, and live AI notes.
 *
 * The Playlist tab is the operator's running order — playlists at the top,
 * the selected playlist's service items below, reorderable by drag. The Library
 * tab is everything ever saved; dragging a library item onto the Playlist tab
 * drops it into the running order.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Folder, Id, Playlist, PlaylistSeparator, Schedule, ServiceItem } from '@shared/types'
import { useStore, type LeftTab } from '@/store'
import { newId } from '@/lib/id'
import { scheduleForPlaylist } from '@/lib/service'
import { KIND_FOLDER, folderTree } from '@/lib/folders'
import {
  Button,
  ConfirmDialog,
  Dot,
  FolderIcon,
  PromptDialog,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { AiNotesPanel } from './AiNotesPanel'
import s from './service.module.css'

const ITEM_DRAG = 'application/x-autosermon-playlist-item'
const LIB_DRAG = 'application/x-autosermon-library-item'

const TABS: Array<{ id: LeftTab; label: string }> = [
  { id: 'playlist', label: 'Playlist' },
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
  renameSeparator: 'Rename section heading'
}

const PROMPT_LABELS: Record<PromptKind, string> = {
  newPlaylist: 'Playlist name',
  renamePlaylist: 'Playlist name',
  newFolder: 'Folder name',
  renameFolder: 'Folder name',
  newSeparator: 'Heading',
  renameSeparator: 'Heading'
}

interface ConfirmState {
  kind: 'playlist' | 'folder'
  id: Id
  name: string
}

export interface LibrarySidebarProps {
  /** Opens the shared "+ Add content" dropdown owned by the screen. */
  onAddContent: (e: React.MouseEvent) => void
  /** The design's service-item context menu, built once by the screen. */
  itemMenuFor: (item: ServiceItem, opts?: { canDelete?: boolean }) => MenuItemSpec[]
  /** The same entries the "+ Add content" button shows, for blank-space menus. */
  addContentItems: () => MenuItemSpec[]
}

export const LibrarySidebar: React.FC<LibrarySidebarProps> = ({ onAddContent, itemMenuFor, addContentItems }) => {
  const leftTab = useStore((st) => st.leftTab)
  const setLeftTab = useStore((st) => st.setLeftTab)
  const playlists = useStore((st) => st.playlists)
  const activePlaylistId = useStore((st) => st.activePlaylistId)
  const setActivePlaylist = useStore((st) => st.setActivePlaylist)
  const items = useStore((st) => st.items)
  const folders = useStore((st) => st.folders)
  const activeItemId = useStore((st) => st.activeItemId)
  const setActiveItem = useStore((st) => st.setActiveItem)
  const createPlaylist = useStore((st) => st.createPlaylist)
  const savePlaylist = useStore((st) => st.savePlaylist)
  const deletePlaylist = useStore((st) => st.deletePlaylist)
  const saveSchedule = useStore((st) => st.saveSchedule)
  const schedule = useStore((st) => st.schedule)
  const schedules = useStore((st) => st.schedules)
  const setScreen = useStore((st) => st.setScreen)
  const refreshLibrary = useStore((st) => st.refreshLibrary)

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
  const [folderFilter, setFolderFilter] = useState<Id | null>(null)
  const [dragItem, setDragItem] = useState<Id | null>(null)
  const [dropRow, setDropRow] = useState<{ id: Id; after: boolean } | null>(null)
  const [libDragActive, setLibDragActive] = useState(false)
  const tabSwitch = useRef<number | null>(null)

  const playlist = playlists.find((p) => p.id === activePlaylistId) ?? null
  const playlistItems = useMemo(
    () =>
      playlist
        ? playlist.itemIds
            .map((id) => items.find((i) => i.id === id))
            .filter((x): x is ServiceItem => Boolean(x))
        : items,
    [playlist, items]
  )

  /**
   * The running order as it is shown: songs and the operator's own headings.
   *
   * One walk over `itemIds`, because that list is the order — a heading is an
   * entry in it like anything else, which is what lets it be dragged about and
   * removed without a second set of rules for doing so.
   */
  const rows = useMemo(() => {
    const seps = new Map((playlist?.separators ?? []).map((sep) => [sep.id, sep]))
    if (!playlist) return items.map((item) => ({ kind: 'item' as const, item }))
    return playlist.itemIds
      .map((id) => {
        const sep = seps.get(id)
        if (sep) return { kind: 'separator' as const, separator: sep }
        const item = items.find((i) => i.id === id)
        return item ? { kind: 'item' as const, item } : null
      })
      .filter((row): row is { kind: 'item'; item: ServiceItem } | { kind: 'separator'; separator: PlaylistSeparator } =>
        row !== null
      )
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

  const itemCount = (id: Id): number => items.find((i) => i.id === id)?.slides.length ?? 0

  /* --------------------------------------------------------- playlists */

  const persistOrder = useCallback(
    (itemIds: Id[]) => {
      if (!playlist) return
      void savePlaylist({ ...playlist, itemIds, updatedAt: Date.now() })
    },
    [playlist, savePlaylist]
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

  /**
   * Files an item into a named playlist, which may not be the open one.
   *
   * The running order is a per-service thing, so "add this song" is a question
   * about WHICH service. This used to answer it with "the one you happen to
   * have open", and greyed itself out when none was — leaving no way to build
   * next week's order while this week's is on screen.
   */
  const addItemTo = useCallback(
    (target: Playlist, itemId: Id, at?: number) => {
      const itemIds = target.itemIds.filter((x) => x !== itemId)
      itemIds.splice(at ?? itemIds.length, 0, itemId)
      void savePlaylist({ ...target, itemIds, updatedAt: Date.now() })

      /*
       * Filing into the running order that is open follows the item, because
       * that is what the operator is looking at. Filing into a DIFFERENT one
       * does not: switching the active playlist mid-service would swap the
       * order on screen — and `setActivePlaylist` also resets the selected
       * item to that playlist's first — so an operator building next week's
       * order between songs would lose their place in this week's.
       */
      if (target.id === activePlaylistId) {
        setActiveItem(itemId)
        setLeftTab('playlist')
        return
      }
      push('success', `Added to “${target.name}”.`)
    },
    [activePlaylistId, push, savePlaylist, setActiveItem, setLeftTab]
  )

  const addToPlaylist = useCallback(
    (itemId: Id, at?: number) => {
      if (!playlist) {
        push('warn', 'Create or select a playlist first.')
        return
      }
      addItemTo(playlist, itemId, at)
    },
    [addItemTo, playlist, push]
  )

  const loadIntoSchedule = useCallback(
    async (p: Playlist): Promise<void> => {
      try {
        const sessions = await window.autosermon['timer:sessionFromPlaylist'](p.id)
        if (sessions.length === 0) {
          push('warn', `“${p.name}” has nothing that can become a timed session.`)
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
          updatedAt: now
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
        const res = await window.autosermon['doc:export']('service', [p.id])
        if (!res.canceled && res.path) push('success', `Exported to ${res.path}`)
      } catch (err) {
        push('error', `Export failed. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push]
  )

  const duplicatePlaylist = useCallback(
    async (p: Playlist): Promise<void> => {
      const now = Date.now()
      await savePlaylist({ ...p, id: newId(), name: `${p.name} Copy`, createdAt: now, updatedAt: now })
      push('success', `Duplicated “${p.name}”.`)
    },
    [push, savePlaylist]
  )

  const playlistMenu = useCallback(
    (p: Playlist | null): MenuItemSpec[] => [
      { label: 'New playlist', onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
      {
        label: 'Rename',
        disabled: !p,
        onSelect: () => p && setPrompt({ kind: 'renamePlaylist', id: p.id, value: p.name })
      },
      { label: 'Duplicate', disabled: !p, onSelect: () => p && void duplicatePlaylist(p) },
      { label: 'Export playlist', disabled: !p, onSelect: () => p && void exportPlaylist(p) },
      { label: 'Load into timer schedule', disabled: !p, onSelect: () => p && void loadIntoSchedule(p) },
      { sep: true },
      {
        label: 'Delete',
        danger: true,
        disabled: !p,
        onSelect: () => p && setConfirm({ kind: 'playlist', id: p.id, name: p.name })
      }
    ],
    [duplicatePlaylist, exportPlaylist, loadIntoSchedule]
  )

  /* ----------------------------------------------------------- folders */

  /**
   * The menu for the empty space in a tab.
   *
   * Right-clicking a row has always offered its options; right-clicking the
   * space around them offered nothing, so the one gesture an operator reaches
   * for when they want to ADD something was the one gesture that did nothing.
   */
  const blankMenu = useCallback(
    (tab: 'playlist' | 'library'): MenuItemSpec[] =>
      tab === 'library'
        ? [
            { label: 'New folder', onSelect: () => setPrompt({ kind: 'newFolder', value: '' }) },
            { sep: true },
            { label: 'Add content', items: addContentItems() }
          ]
        : [
            { label: 'New playlist', onSelect: () => setPrompt({ kind: 'newPlaylist', value: '' }) },
            { sep: true },
            { label: 'Add content', items: addContentItems() },
            { label: 'Show library', onSelect: () => setLeftTab('library') }
          ],
    [addContentItems, setLeftTab]
  )

  const folderMenu = useCallback(
    (f: Folder): MenuItemSpec[] => [
      {
        label: 'Open',
        onSelect: () => {
          setFolderFilter(f.id)
          setLeftTab('library')
        }
      },
      { label: 'Rename', onSelect: () => setPrompt({ kind: 'renameFolder', id: f.id, value: f.name }) },
      { label: 'New folder inside', onSelect: () => setPrompt({ kind: 'newFolder', id: f.id, value: '' }) },
      { sep: true },
      { label: 'Delete', danger: true, onSelect: () => setConfirm({ kind: 'folder', id: f.id, name: f.name }) }
    ],
    [setLeftTab]
  )

  /**
   * How many things a playlist actually holds.
   *
   * Headings ride in the same list, so counting the list counts them — and a
   * playlist that read "6" beside a panel saying "4 service items" is a
   * playlist an operator would go looking for two missing songs in.
   */
  const contentCount = (p: Playlist): number => p.itemIds.length - (p.separators?.length ?? 0)

  /** Takes a heading out of the running order, record and all. */
  const removeSeparator = useCallback(
    async (id: Id): Promise<void> => {
      if (!playlist) return
      await savePlaylist({
        ...playlist,
        itemIds: playlist.itemIds.filter((x) => x !== id),
        separators: (playlist.separators ?? []).filter((sep) => sep.id !== id),
        updatedAt: Date.now()
      })
    },
    [playlist, savePlaylist]
  )

  const submitPrompt = useCallback(
    async (value: string): Promise<void> => {
      if (!prompt) return
      try {
        if (prompt.kind === 'newPlaylist') {
          await createPlaylist(value)
          push('success', `Created “${value}”.`)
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
        push('error', `That did not work. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [createPlaylist, folders, playlist, playlists, prompt, push, refreshLibrary, savePlaylist]
  )

  /**
   * Where a deleted folder's contents go, as library:deleteFolder moves them.
   *
   * It used to say "the top level", which is where nothing goes: a folder's
   * items and folders move up to its parent, and a top-level folder's items go
   * back to the folder for their kind while its folders become top-level ones.
   */
  const folderDeleteMessage = (id: Id, name: string): string => {
    const folder = folders.find((f) => f.id === id)
    const parent = folders.find((f) => f.id === folder?.parentId)
    const held = items.filter((i) => i.folderId === id)
    const nested = folders.some((f) => f.parentId === id)
    if (held.length === 0 && !nested) return `Delete “${name}”?`
    if (parent) return `Delete “${name}”? What it holds moves to “${parent.name}”.`
    const homes = [...new Set(held.map((i) => KIND_FOLDER[i.kind] ?? KIND_FOLDER.presentation))]
    const where = homes.length > 1 ? `${homes.slice(0, -1).join(', ')} and ${homes[homes.length - 1]}` : homes[0]
    const parts = [
      ...(held.length ? [`its items move to ${where}`] : []),
      ...(nested ? [held.length ? 'its folders to the top level' : 'its folders move to the top level'] : [])
    ]
    const said = parts.join(', and ')
    return `Delete “${name}”? ${said.charAt(0).toUpperCase()}${said.slice(1)}.`
  }

  const runConfirm = useCallback(async (): Promise<void> => {
    if (!confirm) return
    try {
      if (confirm.kind === 'playlist') {
        await deletePlaylist(confirm.id)
        push('success', `Deleted “${confirm.name}”.`)
      } else {
        await window.autosermon['library:deleteFolder'](confirm.id)
        if (folderFilter === confirm.id) setFolderFilter(null)
        await refreshLibrary()
        push('success', `Deleted folder “${confirm.name}”.`)
      }
    } catch (err) {
      push('error', `Delete failed. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }, [confirm, deletePlaylist, folderFilter, push, refreshLibrary])

  /* -------------------------------------------------------------- drag */

  const onItemDragStart = (id: Id) => (e: React.DragEvent) => {
    if (!playlist) {
      e.preventDefault()
      return
    }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(ITEM_DRAG, id)
    setDragItem(id)
  }

  const onRowDragOver = (id: Id) => (e: React.DragEvent) => {
    if (!dragItem && !libDragActive) return
    e.preventDefault()
    e.dataTransfer.dropEffect = dragItem ? 'move' : 'copy'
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
    const libId = e.dataTransfer.getData(LIB_DRAG)
    const target = dropRow?.id === id ? dropRow : { id, after: false }
    setDropRow(null)
    setLibDragActive(false)
    if (!playlist) return
    const baseIds = playlist.itemIds
    const anchor = baseIds.indexOf(id)
    const insertAt = anchor < 0 ? baseIds.length : anchor + (target.after ? 1 : 0)

    if (libId) {
      setDragItem(null)
      addToPlaylist(libId, insertAt)
      return
    }
    const from = dragItem ?? e.dataTransfer.getData(ITEM_DRAG)
    setDragItem(null)
    if (!from) return
    const without = baseIds.filter((x) => x !== from)
    const shift = baseIds.indexOf(from) < insertAt ? 1 : 0
    without.splice(Math.max(0, insertAt - shift), 0, from)
    persistOrder(without)
  }

  const onListDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    const libId = e.dataTransfer.getData(LIB_DRAG)
    setDropRow(null)
    setLibDragActive(false)
    if (libId) {
      addToPlaylist(libId)
      return
    }
    const from = dragItem ?? e.dataTransfer.getData(ITEM_DRAG)
    setDragItem(null)
    if (!from || !playlist) return
    const without = playlist.itemIds.filter((x) => x !== from)
    without.push(from)
    persistOrder(without)
  }

  /** Hovering the Playlist tab mid-drag switches to it, so a cross-tab drop works. */
  const onTabDragOver = (id: LeftTab) => (e: React.DragEvent) => {
    if (!libDragActive && !dragItem) return
    e.preventDefault()
    if (leftTab === id || tabSwitch.current !== null) return
    tabSwitch.current = window.setTimeout(() => {
      tabSwitch.current = null
      setLeftTab(id)
    }, 250)
  }
  const clearTabSwitch = (): void => {
    if (tabSwitch.current !== null) {
      window.clearTimeout(tabSwitch.current)
      tabSwitch.current = null
    }
  }

  /* ---------------------------------------------------------- library */

  /*
   * No search box here.
   *
   * The header's search already covers folders, playlists, songs, verses and
   * slides in one place, so a second field that could only find items by name
   * inside this one tab was a narrower answer to a question already answered
   * better a few pixels away.
   */
  const libraryItems = useMemo(
    () => items.filter((i) => !folderFilter || i.folderId === folderFilter),
    [items, folderFilter]
  )

  /* ------------------------------------------------------------ render */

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
              onDragOver={onTabDragOver(t.id)}
              onDragLeave={clearTabSwitch}
            >
              {t.label}
              {leftTab === t.id && <span className={s.sideTabUnderline} />}
            </button>
          ))}
        </div>
      </div>

      {leftTab === 'playlist' && (
        <div
          className={cx(s.tabBody, s.tabBodySplit)}
          data-tour="playlist"
          onContextMenu={(e) => {
            // Only the blank space: a row's own menu wins where there is one.
            if (e.target !== e.currentTarget) return
            openAt(e, blankMenu('playlist'))
          }}
        >
          <section className={cx(s.pane, s.panePlaylists)}>
            <div className={s.sectionHead}>
              <span className="label">Playlists</span>
              <button
                type="button"
                className={s.plusBtn}
                title="New playlist"
                aria-label="New playlist"
                onClick={() => setPrompt({ kind: 'newPlaylist', value: '' })}
              >
                +
              </button>
            </div>
            {playlists.length === 0 ? (
              <div className={s.dashed} style={{ padding: 16, gap: 8 }}>
                <p className={s.dashedText} style={{ fontSize: 12 }}>
                  No playlists yet
                </p>
                <Button size="xs" onClick={() => setPrompt({ kind: 'newPlaylist', value: '' })}>
                  New playlist
                </Button>
              </div>
            ) : (
              <div className={cx(s.rowList, s.paneScroll)}>
                {playlists.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={cx(s.navRow, p.id === activePlaylistId && s.navRowOn)}
                    title={p.name}
                    onClick={() => setActivePlaylist(p.id)}
                    onContextMenu={(e) => openAt(e, playlistMenu(p))}
                  >
                    <FolderIcon size={14} />
                    <span className={s.rowName}>{p.name}</span>
                    <span className={s.rowCount}>{contentCount(p)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className={cx(s.pane, s.paneItems)}>
            <div className={s.sectionHead}>
              <div className={s.sectionTitles}>
                <span className="label truncate">{playlist?.name ?? 'All items'}</span>
                <span className={s.sectionSub}>
                  {playlistItems.length} service item{playlistItems.length === 1 ? '' : 's'}
                </span>
              </div>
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
                  if (!playlist) {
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

            {playlistItems.length === 0 ? (
              <div
                className={cx(s.dashed, libDragActive && s.dropZone)}
                style={{ padding: 16, gap: 8 }}
                onDragOver={(e) => {
                  if (libDragActive) e.preventDefault()
                }}
                onDrop={onListDrop}
              >
                <p className={s.dashedText} style={{ fontSize: 12 }}>
                  This playlist is empty
                </p>
                <Button size="xs" onClick={onAddContent}>
                  + Add content
                </Button>
              </div>
            ) : (
              <div
                className={cx(s.rowList, s.paneScroll, libDragActive && s.dropZone)}
                onDragOver={(e) => {
                  if (libDragActive || dragItem) e.preventDefault()
                }}
                onDrop={onListDrop}
              >
                {rows.map((row) => {
                  /*
                   * A heading the operator put there: an entry in the running
                   * order like any other, so it drags, reorders and is removed
                   * the same way. The one below it, from the order of service,
                   * is not — it is the schedule showing through.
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
                        onDragEnd={() => {
                          setDragItem(null)
                          setDropRow(null)
                        }}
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
                        The heading is not a row: it cannot be clicked, dragged
                        or removed, because it is not in the playlist. It is the
                        order of service showing through.
                      */}
                      {startsSegment && (
                        <div className={s.segmentMark} title={startsSegment}>
                          {startsSegment}
                        </div>
                      )}
                    <button
                      type="button"
                      className={cx(
                        s.navRow,
                        it.id === activeItemId && s.navRowOn,
                        dragItem === it.id && s.dragging,
                        dropping && (dropRow?.after ? s.rowDropBelow : s.rowDropAbove)
                      )}
                      title={it.name}
                      draggable={Boolean(playlist)}
                      onDragStart={onItemDragStart(it.id)}
                      onDragOver={onRowDragOver(it.id)}
                      onDrop={onRowDrop(it.id)}
                      onDragEnd={() => {
                        setDragItem(null)
                        setDropRow(null)
                      }}
                      onClick={() => setActiveItem(it.id)}
                      onContextMenu={(e) =>
                        openAt(e, [
                          ...(playlist
                            ? [
                                // Removes the reference; the item stays in the Library.
                                { label: 'Remove from playlist', onSelect: () => removeFromPlaylist(it.id) },
                                { sep: true }
                              ]
                            : []),
                          /*
                           * No "Delete from library" here. In a running order
                           * the destructive-looking entry an operator reaches
                           * for means "take it out of this service", and it
                           * used to mean "delete the song and strip it from
                           * every other service too". The Library tab keeps it.
                           *
                           * With no playlist selected this tab lists the whole
                           * library, so there it stays.
                           */
                          ...itemMenuFor(it, { canDelete: !playlist })
                        ])
                      }
                    >
                      <span className={s.itemDot} style={{ background: it.color }} />
                      <span className={s.rowName}>{it.name}</span>
                      <span className={s.rowCount}>{it.slides.length}</span>
                    </button>
                    </React.Fragment>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {leftTab === 'library' && (
        <div
          className={s.tabBody}
          style={{ gap: 8 }}
          onContextMenu={(e) => {
            if (e.target !== e.currentTarget) return
            openAt(e, blankMenu('library'))
          }}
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
              {folderTree(folders).map(({ folder: f, depth }) => (
                <div
                  key={f.id}
                  className={s.folderRow}
                  data-folder-depth={depth}
                  style={{
                    marginLeft: depth * 16,
                    ...(folderFilter === f.id ? { borderColor: 'var(--border-strong)' } : {})
                  }}
                  onContextMenu={(e) => openAt(e, folderMenu(f))}
                >
                  <button
                    type="button"
                    className={s.folderName}
                    title={folderFilter === f.id ? 'Show all items' : `Show only ${f.name}`}
                    onClick={() => setFolderFilter((cur) => (cur === f.id ? null : f.id))}
                    style={{ display: 'flex', alignItems: 'center', gap: 10 }}
                  >
                    <span style={{ display: 'inline-flex', transform: folderFilter === f.id ? 'rotate(90deg)' : undefined }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--fg-subtle)" strokeWidth={2.5} aria-hidden>
                        <path d="m9 6 6 6-6 6" />
                      </svg>
                    </span>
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
              ))}
            </div>
          )}

          <div className={s.sectionHead} style={{ paddingTop: 12, paddingBottom: 0 }}>
            <span className="label">
              {folders.find((f) => f.id === folderFilter)?.name ?? 'All items'}
            </span>
            <span className={s.rowCount}>{libraryItems.length}</span>
          </div>

          {libraryItems.length === 0 ? (
            <div className={s.dashed} style={{ padding: 16, gap: 8, flex: 'none' }}>
              <p className={s.dashedText} style={{ fontSize: 12 }}>
                {items.length === 0 ? 'Your library is empty' : 'This folder is empty'}
              </p>
              {items.length === 0 ? (
                <Button size="xs" onClick={onAddContent}>
                  + Add content
                </Button>
              ) : (
                <Button size="xs" onClick={() => setFolderFilter(null)}>
                  Show all items
                </Button>
              )}
            </div>
          ) : (
            <div className={s.rowList}>
              {libraryItems.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className={cx(s.libRow, it.id === activeItemId && s.navRowOn)}
                  title={`${it.name}${it.artist ? ` · ${it.artist}` : ''}`}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'copy'
                    e.dataTransfer.setData(LIB_DRAG, it.id)
                    setLibDragActive(true)
                  }}
                  onDragEnd={() => {
                    setLibDragActive(false)
                    setDropRow(null)
                    clearTabSwitch()
                  }}
                  onClick={() => setActiveItem(it.id)}
                  onContextMenu={(e) =>
                    openAt(e, [
                      {
                        label: 'Add to playlist',
                        items: playlists.length
                          ? playlists.map((p) => ({
                              label: p.name,
                              checked: p.itemIds.includes(it.id),
                              disabled: p.itemIds.includes(it.id),
                              onSelect: () => addItemTo(p, it.id)
                            }))
                          : [{ label: 'No playlists yet', disabled: true }]
                      },
                      { sep: true },
                      ...itemMenuFor(it)
                    ])
                  }
                >
                  <Dot color={it.color} />
                  <span className={s.rowName}>{it.name}</span>
                  <span className={s.rowCount}>{itemCount(it.id)}</span>
                </button>
              ))}
            </div>
          )}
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
        title={confirm?.kind === 'playlist' ? 'Delete playlist' : 'Delete folder'}
        confirmLabel="Delete"
        message={
          confirm?.kind === 'playlist'
            ? `Delete “${confirm.name}”? Its items stay in the library.`
            : folderDeleteMessage(confirm?.id ?? '', confirm?.name ?? '')
        }
        onConfirm={() => void runConfirm()}
        onClose={() => setConfirm(null)}
      />

      {menu}
    </aside>
  )
}
