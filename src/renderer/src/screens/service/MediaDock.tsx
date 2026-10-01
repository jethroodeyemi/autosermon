/**
 * The media library, docked along the bottom of the Service stage.
 *
 * Media used to live behind a modal, which is the wrong shape for it: putting
 * a background on a slide is something an operator does while looking at the
 * deck, not something worth covering the deck to do. This sits under the
 * slides, resizes upward when more room is wanted, and hands assets to the
 * deck by dragging.
 *
 * Shelves are optional. A church with forty backgrounds and no filing system
 * still gets a working dock — unlike the library's item folders, which are
 * mandatory because an item with no folder has no address at all.
 *
 * Tiles select the way files do in a file manager: a click selects one,
 * Ctrl/⌘-click adds or removes one, Shift-click takes the range, and a drag
 * across the empty space around them draws a box that selects every tile it
 * touches. The operator could not select more than one file at all, so
 * clearing out a shelf or filing a batch of backgrounds was one file at a
 * time. A plain click still puts the file on the media layer, as it always
 * has; the modifiers only select, as they do on the slide grid.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Folder, Id, MediaAsset } from '@shared/types'
import { browsableMedia } from '@shared/media'
import { useStore } from '@/store'
import { newId } from '@/lib/id'
import { isMac, keyLabel } from '@/lib/chord'
import {
  Button,
  ConfirmDialog,
  FolderIcon,
  GlobeIcon,
  PromptDialog,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import {
  IMAGE_EXT,
  MEDIA_DRAG,
  VIDEO_EXT,
  assetUrl,
  backgroundForAsset,
  bytes,
  mediaDragIds,
  slideForAsset
} from '@/components/media/shared'
import { StockShelf } from './StockShelf'
import s from './service.module.css'

export interface MediaDockProps {
  /** Adds a slide per asset to the open item, at the end, in the order given. */
  onAddSlides: (assets: MediaAsset[]) => void
}

interface PromptState {
  kind: 'newFolder' | 'renameFolder'
  id?: Id
  value: string
}

/** A rectangle in the grid's scrolled content, in CSS pixels. */
interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** A drag across the empty space, while it is in progress. */
interface Marquee {
  /** Where it started, in content coordinates, so scrolling does not move it. */
  start: { x: number; y: number }
  /** The pointer now, in client coordinates; re-read after every scroll. */
  client: { x: number; y: number }
  /** What was selected before, kept when Ctrl, ⌘ or Shift started the drag. */
  base: Set<Id>
  additive: boolean
  moved: boolean
  pointerId: number
}

/** How far a press has to travel before it is a drag rather than a click. */
const MARQUEE_SLOP = 4
/** How near the top or bottom edge the pointer scrolls the grid while drawing. */
const EDGE = 28

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const sameSet = (a: ReadonlySet<Id>, b: ReadonlySet<Id>): boolean =>
  a.size === b.size && [...a].every((id) => b.has(id))

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export const MediaDock: React.FC<MediaDockProps> = ({ onAddSlides }) => {
  const allMedia = useStore((st) => st.media)
  const folders = useStore((st) => st.mediaFolders)
  const program = useStore((st) => st.program)
  const showMedia = useStore((st) => st.showMedia)
  const clearMediaLayer = useStore((st) => st.clearMedia)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  const setOverlay = useStore((st) => st.setOverlay)
  const { menu, openAt } = useMenu()
  const { push } = useToast()

  /*
   * A PowerPoint deck's slide pictures are the slides' own, not media anyone
   * chose, and are left out of the dock, its counts and All media.
   */
  const media = useMemo(() => browsableMedia(allMedia), [allMedia])

  /**
   * `STOCK` is a shelf that holds nothing of the operator's.
   *
   * It is renderer-local state, never a real folder in media.json — there is
   * nothing to store until they save something, at which point it becomes an
   * ordinary asset on whichever shelf they had open.
   */
  const [shelf, setShelf] = useState<Id | null>(null)
  const [stockOpen, setStockOpen] = useState(false)
  const [prompt, setPrompt] = useState<PromptState | null>(null)
  const [confirm, setConfirm] = useState<Folder | null>(null)
  /** Files waiting on "Delete this media file?": one, or a selection. */
  const [doomed, setDoomed] = useState<MediaAsset[] | null>(null)
  /** The files a tile drag is carrying: the selection, or the one tile. */
  const [dragIds, setDragIds] = useState<Id[] | null>(null)
  const [dropOn, setDropOn] = useState<{ id: Id; after: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const hoverShelf = useRef<number | null>(null)

  const [selected, setSelected] = useState<Set<Id>>(() => new Set())
  /** Where a Shift-click range starts: the last tile clicked without Shift. */
  const anchor = useRef<Id | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const marquee = useRef<Marquee | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const scrollFrame = useRef<number | null>(null)

  /*
   * Audio is left out on purpose: this dock exists to put something on a
   * screen, and an audio file has nothing to show. It is still reachable
   * through the media modal.
   */
  const shown = useMemo(
    /*
     * "All media" is every file, not the ones nobody has filed.
     *
     * It used to be the null-folder bucket — an ordinary shelf wearing the
     * name of the whole library — so filing a picture onto a shelf took it
     * *out* of All media, and the one place an operator could rely on to hold
     * everything held only the leftovers. Its own tooltip said "Everything,
     * filed or not" while the filter said otherwise.
     */
    () => media.filter((a) => a.kind !== 'audio' && (shelf === null || (a.folderId ?? null) === shelf)),
    [media, shelf]
  )

  /** The selected tiles on this shelf, in the order the shelf shows them. */
  const picked = useMemo(() => shown.filter((a) => selected.has(a.id)), [shown, selected])

  // Another shelf is another list: what was selected on this one is not carried over.
  useEffect(() => {
    setSelected(new Set())
    anchor.current = null
  }, [shelf, stockOpen])

  // A file deleted or moved off this shelf leaves the selection with it.
  useEffect(() => {
    setSelected((cur) => {
      const here = new Set(shown.map((a) => a.id))
      const kept = new Set([...cur].filter((id) => here.has(id)))
      return kept.size === cur.size ? cur : kept
    })
  }, [shown])

  /** The asset on the media layer right now, if the audience can see it. */
  const liveMediaId =
    program.live && !program.blackout && program.media ? program.media.assetId ?? null : null
  /*
   * On the media layer but not on the wall: the output is off, or blacked out.
   * Marked the way the slide grid marks a held slide, so an operator can see
   * what will appear the moment the output goes on.
   */
  const heldMediaId = !liveMediaId && program.media ? program.media.assetId ?? null : null
  const heldWhy = program.blackout ? 'blacked out' : 'the output is off'

  const countIn = useCallback(
    (id: Id | null) =>
      media.filter((a) => a.kind !== 'audio' && (id === null || (a.folderId ?? null) === id)).length,
    [media]
  )

  /* ------------------------------------------------------------ import */

  const importFiles = useCallback(async () => {
    setBusy(true)
    try {
      const chosen = await window.autosermon['doc:openDialog'](
        [{ name: 'Media', extensions: [...IMAGE_EXT, ...VIDEO_EXT] }],
        true
      )
      if (chosen.canceled || chosen.paths.length === 0) return
      const added = await window.autosermon['media:import'](chosen.paths)
      // Straight onto the shelf that is open, which is where the operator is
      // looking — otherwise every import lands at the root and has to be moved.
      if (shelf && added.length) await window.autosermon['media:move'](added.map((a) => a.id), shelf)
      await refreshLibrary()
      push('success', `Added ${plural(added.length, 'file')}.`)
    } catch (err) {
      push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setBusy(false)
    }
  }, [push, refreshLibrary, shelf])

  /**
   * Files dragged in from the desktop.
   *
   * The obvious gesture for "put this picture in my library", and it did
   * nothing: the dock only listened for its own tiles. Electron removed
   * `File.path`, so the paths come from the preload bridge — the importer
   * copies the original file rather than re-encoding bytes the renderer read.
   */
  const [fileOver, setFileOver] = useState(false)

  const carriesFiles = (e: React.DragEvent): boolean =>
    Array.from(e.dataTransfer.types).includes('Files')

  const onFileDragOver = (e: React.DragEvent): void => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setFileOver(true)
  }

  const onFileDrop = (e: React.DragEvent): boolean => {
    if (!carriesFiles(e)) return false
    e.preventDefault()
    e.stopPropagation()
    setFileOver(false)
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.autosermon.pathForFile(f))
      .filter(Boolean)
    if (paths.length === 0) {
      push('warn', 'Could not read that file. Use Add media instead.')
      return true
    }
    void (async () => {
      try {
        const added = await window.autosermon['media:import'](paths)
        if (shelf && added.length) await window.autosermon['media:move'](added.map((a) => a.id), shelf)
        await refreshLibrary()
        push('success', `Added ${plural(added.length, 'file')}.`)
      } catch (err) {
        push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
      }
    })()
    return true
  }

  /* -------------------------------------------------------- selection */

  const selectAll = useCallback(() => {
    setSelected(new Set(shown.map((a) => a.id)))
    anchor.current = shown[0]?.id ?? null
  }, [shown])

  const clearSelection = useCallback(() => {
    setSelected((cur) => (cur.size === 0 ? cur : new Set()))
    anchor.current = null
  }, [])

  /** The tiles from the anchor to `id`, in shelf order. */
  const rangeTo = (id: Id): Id[] => {
    const ids = shown.map((a) => a.id)
    const to = ids.indexOf(id)
    const from = anchor.current ? ids.indexOf(anchor.current) : -1
    if (to < 0) return []
    if (from < 0) return [id]
    return ids.slice(Math.min(from, to), Math.max(from, to) + 1)
  }

  /**
   * A click on a tile.
   *
   * Plain: that tile alone, and onto the media layer, as a click always did.
   * Ctrl/⌘ adds or removes it, and Shift takes the run from the last tile
   * clicked — neither puts anything on the screens, the same rule the slide
   * grid keeps so selecting never surprises the congregation.
   */
  const onCellClick = (a: MediaAsset, e: React.MouseEvent): void => {
    const mod = e.metaKey || e.ctrlKey
    if (e.shiftKey) {
      const run = rangeTo(a.id)
      setSelected((cur) => new Set([...(mod ? cur : []), ...run]))
      return
    }
    if (mod) {
      setSelected((cur) => {
        const next = new Set(cur)
        if (next.has(a.id)) next.delete(a.id)
        else next.add(a.id)
        return next
      })
      anchor.current = a.id
      return
    }
    anchor.current = a.id
    setSelected(new Set([a.id]))
    sendToOutput(a)
  }

  /** From client coordinates to the grid's scrolled content. */
  const toContent = (grid: HTMLElement, x: number, y: number): { x: number; y: number } => {
    const r = grid.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(grid.scrollWidth, x - r.left - grid.clientLeft + grid.scrollLeft)),
      y: Math.max(0, Math.min(grid.scrollHeight, y - r.top - grid.clientTop + grid.scrollTop))
    }
  }

  /** Redraws the box and selects every tile it touches, as the pointer or the scroll moves. */
  const updateMarquee = (): void => {
    const grid = gridRef.current
    const m = marquee.current
    if (!grid || !m) return
    const at = toContent(grid, m.client.x, m.client.y)
    const next: Box = {
      x: Math.min(m.start.x, at.x),
      y: Math.min(m.start.y, at.y),
      w: Math.abs(at.x - m.start.x),
      h: Math.abs(at.y - m.start.y)
    }
    setBox(next)
    const hit = new Set(m.base)
    for (const el of grid.querySelectorAll<HTMLElement>('[data-asset-id]')) {
      const tile: Box = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }
      if (overlaps(next, tile) && el.dataset.assetId) hit.add(el.dataset.assetId)
    }
    setSelected((cur) => (sameSet(cur, hit) ? cur : hit))
  }

  /** Scrolls the grid while the pointer is held near its top or bottom edge. */
  const autoScroll = (): void => {
    scrollFrame.current = null
    const grid = gridRef.current
    const m = marquee.current
    if (!grid || !m || !m.moved) return
    const r = grid.getBoundingClientRect()
    let step = 0
    if (m.client.y < r.top + EDGE) step = -Math.min(20, Math.ceil((r.top + EDGE - m.client.y) / 2))
    else if (m.client.y > r.bottom - EDGE) step = Math.min(20, Math.ceil((m.client.y - (r.bottom - EDGE)) / 2))
    if (step) {
      const before = grid.scrollTop
      grid.scrollTop = before + step
      if (grid.scrollTop !== before) updateMarquee()
    }
    scrollFrame.current = requestAnimationFrame(autoScroll)
  }

  const endMarquee = (): void => {
    const m = marquee.current
    marquee.current = null
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
    scrollFrame.current = null
    setBox(null)
    const grid = gridRef.current
    if (m && grid?.hasPointerCapture(m.pointerId)) grid.releasePointerCapture(m.pointerId)
  }

  useEffect(() => () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
  }, [])

  /*
   * Only the empty space starts a box. A press on a tile is the tile's own:
   * it is how a tile is dragged to reorder it, onto a shelf, or onto the deck.
   */
  const onGridPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const grid = gridRef.current
    if (!grid || (e.target as HTMLElement).closest('[data-asset-id]')) return
    // A press on the scrollbar scrolls; it does not draw.
    const r = grid.getBoundingClientRect()
    if (e.clientX - r.left - grid.clientLeft >= grid.clientWidth) return
    if (e.clientY - r.top - grid.clientTop >= grid.clientHeight) return
    grid.focus({ preventScroll: true })
    const additive = e.ctrlKey || e.metaKey || e.shiftKey
    marquee.current = {
      start: toContent(grid, e.clientX, e.clientY),
      client: { x: e.clientX, y: e.clientY },
      base: additive ? new Set(selected) : new Set(),
      additive,
      moved: false,
      pointerId: e.pointerId
    }
    grid.setPointerCapture(e.pointerId)
  }

  const onGridPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const m = marquee.current
    if (!m || e.pointerId !== m.pointerId) return
    m.client = { x: e.clientX, y: e.clientY }
    if (!m.moved) {
      const grid = gridRef.current
      if (!grid) return
      const at = toContent(grid, e.clientX, e.clientY)
      if (Math.hypot(at.x - m.start.x, at.y - m.start.y) < MARQUEE_SLOP) return
      m.moved = true
    }
    updateMarquee()
    if (scrollFrame.current === null) scrollFrame.current = requestAnimationFrame(autoScroll)
  }

  const onGridPointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    const m = marquee.current
    if (!m || e.pointerId !== m.pointerId) return
    endMarquee()
    // A click on the empty space, not a drag: it clears, as a file manager's does.
    if (!m.moved && !m.additive) clearSelection()
  }

  const onGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      e.stopPropagation()
      selectAll()
    } else if (e.key === 'Escape') {
      if (marquee.current) endMarquee()
      clearSelection()
    } else if ((e.key === 'Delete' || (isMac && e.metaKey && e.key === 'Backspace')) && picked.length > 0) {
      // ⌘⌫ on a Mac, as in Finder: a Mac's own ⌫ is Backspace, the previous-slide key.
      e.preventDefault()
      e.stopPropagation()
      setDoomed(picked)
    }
  }

  /* ------------------------------------------------------- reordering */

  /**
   * Writes the shelf's order after a drop, then lets the snapshot catch up.
   *
   * All media is every shelf at once, so its order is written without a shelf
   * and every file stays where it is filed.
   */
  const commitOrder = useCallback(
    async (ids: Id[]) => {
      try {
        await window.autosermon['media:reorder'](ids, shelf ?? undefined)
        await refreshLibrary()
      } catch (err) {
        push('error', `Could not save that order. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, refreshLibrary, shelf]
  )

  /**
   * A tile picked up: the whole selection comes with it when it is part of
   * one, in shelf order. A tile outside the selection is picked up alone, and
   * becomes the selection, as a file manager does.
   */
  const onCellDragStart = (a: MediaAsset) => (e: React.DragEvent) => {
    const carrying = selected.has(a.id) && picked.length > 1 ? picked.map((x) => x.id) : [a.id]
    if (!selected.has(a.id)) {
      setSelected(new Set([a.id]))
      anchor.current = a.id
    }
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData(MEDIA_DRAG, carrying.join('\n'))
    if (carrying.length > 1) dragBadge(e, carrying.length)
    setDragIds(carrying)
  }

  const onCellDragOver = (id: Id) => (e: React.DragEvent) => {
    if (!dragIds || dragIds.includes(id)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = e.clientX > r.left + r.width / 2
    setDropOn((prev) => (prev && prev.id === id && prev.after === after ? prev : { id, after }))
  }

  /** The ids a tile drag carries, from state or, failing that, from the payload. */
  const carried = (e: React.DragEvent): Id[] => dragIds ?? mediaDragIds(e.dataTransfer.getData(MEDIA_DRAG))

  /**
   * The carried files, kept in their order, go in beside the tile dropped on.
   *
   * They may come from another shelf — hovering a shelf mid-drag opens it —
   * which is why they are inserted rather than looked up in this one.
   */
  const onCellDrop = (id: Id) => (e: React.DragEvent) => {
    if (onFileDrop(e)) return
    e.preventDefault()
    // The grid has its own drop handler for the empty space after the last
    // cell. Without this both would run and the second would win.
    e.stopPropagation()
    const from = carried(e)
    const target = dropOn?.id === id ? dropOn : { id, after: false }
    setDragIds(null)
    setDropOn(null)
    if (from.length === 0 || from.includes(id)) return

    const moving = new Set(from)
    const rest = shown.map((a) => a.id).filter((x) => !moving.has(x))
    const anchorAt = rest.indexOf(id)
    if (anchorAt < 0) return
    rest.splice(anchorAt + (target.after ? 1 : 0), 0, ...from)
    void commitOrder(rest)
  }

  const onGridDrop = (e: React.DragEvent): void => {
    if (onFileDrop(e)) return
    e.preventDefault()
    const from = carried(e)
    setDragIds(null)
    setDropOn(null)
    if (from.length === 0) return
    const moving = new Set(from)
    void commitOrder([...shown.map((a) => a.id).filter((x) => !moving.has(x)), ...from])
  }

  /* ---------------------------------------------------------- shelves */

  /** Hovering a shelf mid-drag opens it, so a cross-shelf move is one gesture. */
  const onShelfDragOver = (id: Id | null) => (e: React.DragEvent) => {
    if (!dragIds) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (shelf === id || hoverShelf.current !== null) return
    hoverShelf.current = window.setTimeout(() => {
      hoverShelf.current = null
      setShelf(id)
    }, 350)
  }

  const clearHover = (): void => {
    if (hoverShelf.current !== null) window.clearTimeout(hoverShelf.current)
    hoverShelf.current = null
  }

  /** Files the carried tiles onto a shelf in one write. */
  const moveTo = useCallback(
    async (ids: Id[], folderId: Id | null) => {
      try {
        await window.autosermon['media:move'](ids, folderId)
        await refreshLibrary()
      } catch (err) {
        push('error', `Could not move ${ids.length === 1 ? 'that file' : 'those files'}. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, refreshLibrary]
  )

  const onShelfDrop = (id: Id | null) => (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    clearHover()
    const from = carried(e)
    setDragIds(null)
    setDropOn(null)
    if (from.length === 0) return
    void moveTo(from, id)
  }

  const saveFolder = useCallback(
    async (folder: Folder) => {
      try {
        await window.autosermon['media:saveFolder'](folder)
        await refreshLibrary()
      } catch (err) {
        push('error', `Could not save that shelf. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, refreshLibrary]
  )

  /* ------------------------------------------------------------- menus */

  const deleteKey = isMac ? keyLabel('Mod+Backspace') : 'Delete'

  /** Right-clicking the space around the tiles, not a tile. */
  const blankMenu = (): MenuItemSpec[] => [
    { label: 'Add media…', onSelect: () => void importFiles() },
    { label: 'New shelf', onSelect: () => setPrompt({ kind: 'newFolder', value: '' }) },
    { sep: true },
    { label: 'Select all', right: keyLabel('Mod+A'), disabled: shown.length === 0, onSelect: selectAll },
    {
      label: 'Clear media layer',
      disabled: !program.media,
      onSelect: () => void clearMediaLayer()
    },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'media' }) }
  ]

  const shelfMenu = (f: Folder): MenuItemSpec[] => [
    { label: 'Open', onSelect: () => setShelf(f.id) },
    { label: 'Rename', onSelect: () => setPrompt({ kind: 'renameFolder', id: f.id, value: f.name }) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setConfirm(f) }
  ]

  /**
   * Sends the asset to the program's media layer.
   *
   * This is the layer under the slides, so a background put up here stays up
   * while verses and slides come and go on top of it — the same split
   * ProPresenter draws between Media and Slide.
   */
  const sendToOutput = useCallback(
    (a: MediaAsset) => {
      /*
       * Idempotent on purpose — never a toggle.
       *
       * Chromium fires click, click, dblclick for a double click. If clicking
       * took the media back off, double-clicking a tile to make a slide would
       * send the background and instantly retract it. Taking it down is an
       * explicit action instead: the tile's menu, the dock's own menu, or
       * Clear ▾ in the Program panel.
       */
      void showMedia(backgroundForAsset(a))
    },
    [showMedia]
  )

  /** The shelves to file `list` onto, ticked where every one of them already is. */
  const shelfItems = (list: MediaAsset[]): MenuItemSpec[] => {
    const ids = list.map((a) => a.id)
    return [
      {
        label: 'Unfiled',
        checked: list.every((a) => (a.folderId ?? null) === null),
        onSelect: () => void moveTo(ids, null)
      },
      ...folders.map((f) => ({
        label: f.name,
        checked: list.every((a) => a.folderId === f.id),
        onSelect: () => void moveTo(ids, f.id)
      }))
    ]
  }

  const assetMenu = (a: MediaAsset): MenuItemSpec[] => [
    // It used to call sendToOutput either way, so "Take off" put the media straight back up.
    program.media?.assetId === a.id
      ? { label: 'Take off the media layer', onSelect: () => void clearMediaLayer() }
      : { label: 'Send to media layer', onSelect: () => sendToOutput(a) },
    { label: 'Add as slide', onSelect: () => onAddSlides([a]) },
    { label: 'Move to', items: shelfItems([a]) },
    { label: 'Show in folder', onSelect: () => void window.autosermon['media:reveal'](a.id) },
    { sep: true },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'media' }) },
    { sep: true },
    {
      label: 'Delete',
      right: deleteKey,
      danger: true,
      // After asking, as the media window does: slides using it lose their background.
      onSelect: () => setDoomed([a])
    }
  ]

  /**
   * The menu for a selection of several: what makes sense for many at once.
   * The media layer holds one file, and Show in folder opens one window, so
   * those stay on a single tile's menu.
   */
  const selectionMenu = (list: MediaAsset[]): MenuItemSpec[] => [
    { label: `Add ${list.length} as slides`, onSelect: () => onAddSlides(list) },
    { label: `Move ${list.length} files to`, items: shelfItems(list) },
    { sep: true },
    { label: 'Select all', right: keyLabel('Mod+A'), onSelect: selectAll },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'media' }) },
    { sep: true },
    { label: `Delete ${list.length} files`, right: deleteKey, danger: true, onSelect: () => setDoomed(list) }
  ]

  /* ----------------------------------------------------------- render */

  const doomedOne = doomed?.length === 1 ? doomed[0] : null

  return (
    <div
      className={cx(s.dock, fileOver && s.dockFileOver)}
      data-media-dock
      onDragOver={onFileDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileOver(false)
      }}
      onDrop={onFileDrop}
    >
      <div className={s.dockHead}>
        <span className="label">Media</span>
        {/*
          Shelves pan sideways on purpose when a church has more of them than
          fit — data-hscroll is how the resize audit is told the difference
          between that and a row that simply does not fit.
        */}
        <div className={s.dockShelves} data-hscroll onDragLeave={clearHover}>
          {/*
            Stock comes first: it is what a church has before it has anything
            of its own, so it is the shelf they need on their first Sunday.
          */}
          <button
            type="button"
            className={cx(s.shelf, s.shelfStock, stockOpen && s.shelfOn)}
            title="Free images and video"
            onClick={() => setStockOpen(true)}
          >
            <GlobeIcon size={10} />
            Stock
          </button>
          {/* The shelves after this one hold the church's own files. */}
          <span className={s.shelfDivide} aria-hidden />
          <button
            type="button"
            className={cx(s.shelf, !stockOpen && shelf === null && s.shelfOn)}
            onClick={() => {
              setStockOpen(false)
              setShelf(null)
            }}
            onDragOver={onShelfDragOver(null)}
            onDrop={onShelfDrop(null)}
          >
            All media
            <span className={s.shelfCount}>{countIn(null)}</span>
          </button>
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              className={cx(s.shelf, !stockOpen && shelf === f.id && s.shelfOn)}
              onClick={() => {
                setStockOpen(false)
                setShelf(f.id)
              }}
              onContextMenu={(e) => openAt(e, shelfMenu(f))}
              onDragOver={onShelfDragOver(f.id)}
              onDrop={onShelfDrop(f.id)}
            >
              <FolderIcon size={11} />
              {f.name}
              <span className={s.shelfCount}>{countIn(f.id)}</span>
            </button>
          ))}
          <button
            type="button"
            className={s.shelfAdd}
            title="New shelf"
            aria-label="New media shelf"
            onClick={() => setPrompt({ kind: 'newFolder', value: '' })}
          >
            +
          </button>
        </div>
        <span className="spacer" />
        <Button size="xs" disabled={busy} onClick={() => void importFiles()}>
          Add media
        </Button>
      </div>

      {stockOpen ? (
        <StockShelf />
      ) : shown.length === 0 ? (
        <div className={s.dockEmpty} onContextMenu={(e) => openAt(e, blankMenu())}>
          <p className={s.dockEmptyText}>{media.length === 0 ? 'No media yet' : 'This shelf is empty'}</p>
        </div>
      ) : (
        <div
          ref={gridRef}
          className={cx(s.dockGrid, 'scroll')}
          role="listbox"
          aria-label="Media"
          aria-multiselectable
          tabIndex={-1}
          data-dock-grid
          onPointerDown={onGridPointerDown}
          onPointerMove={onGridPointerMove}
          onPointerUp={onGridPointerUp}
          onPointerCancel={endMarquee}
          onLostPointerCapture={() => {
            if (marquee.current) endMarquee()
          }}
          onScroll={() => {
            if (marquee.current?.moved) updateMarquee()
          }}
          onKeyDown={onGridKeyDown}
          onDragOver={(e) => {
            if (carriesFiles(e)) onFileDragOver(e)
            else if (dragIds) e.preventDefault()
          }}
          onDrop={onGridDrop}
          onContextMenu={(e) => {
            // Only the space around the tiles; a tile's own menu wins.
            if (e.target !== e.currentTarget) return
            openAt(e, blankMenu())
          }}
        >
          {shown.map((a) => {
            const on = selected.has(a.id)
            return (
              <button
                key={a.id}
                type="button"
                role="option"
                aria-selected={on}
                className={cx(
                  s.dockCell,
                  on && s.dockCellSelected,
                  dragIds?.includes(a.id) && s.dockCellDragging,
                  dropOn?.id === a.id && (dropOn.after ? s.dockCellDropAfter : s.dockCellDropBefore),
                  // The slide grid's marks: solid when the congregation is
                  // looking at it, dashed when it is up but not showing.
                  liveMediaId === a.id && s.dockCellLive,
                  heldMediaId === a.id && s.dockCellHeld
                )}
                title={
                  heldMediaId === a.id
                    ? `${a.name} · on the media layer, but ${heldWhy}`
                    : `${a.name} · ${a.kind} · ${bytes(a.size)}`
                }
                data-media-live={liveMediaId === a.id || undefined}
                data-media-held={heldMediaId === a.id || undefined}
                data-asset-id={a.id}
                draggable
                onDragStart={onCellDragStart(a)}
                onDragOver={onCellDragOver(a.id)}
                onDrop={onCellDrop(a.id)}
                onDragEnd={() => {
                  setDragIds(null)
                  setDropOn(null)
                  clearHover()
                }}
                onClick={(e) => onCellClick(a, e)}
                /*
                 * No double-click to add a slide. A click puts a background on
                 * the media layer, and clicking it twice in a hurry quietly
                 * added slides the operator never meant to make; Add as slide
                 * and dragging onto the deck are both deliberate.
                 */
                onContextMenu={(e) => {
                  /*
                   * Inside a selection of several, the menu is the selection's.
                   * Outside it, the tile becomes the selection first, as on the
                   * slide grid — so what the menu acts on is what is marked.
                   */
                  const many = on && picked.length > 1
                  if (!on) {
                    setSelected(new Set([a.id]))
                    anchor.current = a.id
                  }
                  openAt(e, many ? selectionMenu(picked) : assetMenu(a))
                }}
              >
                <span className={s.dockThumb}>
                  {a.thumb ? (
                    <img src={a.thumb} alt="" draggable={false} />
                  ) : a.kind === 'video' ? (
                    <video src={assetUrl(a)} muted playsInline preload="metadata" />
                  ) : (
                    <img src={assetUrl(a)} alt="" draggable={false} />
                  )}
                </span>
                <span className={s.dockName}>{a.name}</span>
              </button>
            )
          })}
          {box && (box.w > 0 || box.h > 0) && (
            <div
              className={s.dockMarquee}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
              aria-hidden
              data-dock-marquee
            />
          )}
        </div>
      )}

      <PromptDialog
        open={prompt !== null}
        title={prompt?.kind === 'renameFolder' ? 'Rename shelf' : 'New shelf'}
        label="Name"
        defaultValue={prompt?.value ?? ''}
        confirmLabel={prompt?.kind === 'renameFolder' ? 'Rename' : 'Create'}
        onSubmit={(value) => {
          if (!prompt) return
          const id = prompt.kind === 'renameFolder' ? prompt.id! : newId()
          void saveFolder({ id, name: value, parentId: null }).then(() => {
            if (prompt.kind === 'newFolder') setShelf(id)
          })
        }}
        onClose={() => setPrompt(null)}
      />

      <ConfirmDialog
        open={confirm !== null}
        title="Delete shelf"
        confirmLabel="Delete"
        danger
        message={`Delete “${confirm?.name ?? ''}”? Its media stays in All media.`}
        onConfirm={() => {
          if (!confirm) return
          void (async () => {
            await window.autosermon['media:deleteFolder'](confirm.id)
            await refreshLibrary()
            setShelf((cur) => (cur === confirm.id ? null : cur))
          })()
        }}
        onClose={() => setConfirm(null)}
      />
      {/* The same question, in the same words, as the media window's Delete; counted for a selection. */}
      <ConfirmDialog
        open={doomed !== null}
        title={doomedOne ? 'Delete this media file?' : `Delete ${doomed?.length ?? 0} media files?`}
        danger
        confirmLabel="Delete"
        message={
          doomedOne
            ? `${doomedOne.name} will be removed from the media library. Slides using it will lose their background.`
            : `${doomed?.length ?? 0} files will be removed from the media library. Slides using them will lose their background.`
        }
        onConfirm={() => {
          if (!doomed) return
          const assets = doomed
          void (async () => {
            try {
              await window.autosermon['media:delete'](assets.map((a) => a.id))
              await refreshLibrary()
              clearSelection()
              push('info', assets.length === 1 ? `${assets[0].name} deleted.` : `${assets.length} files deleted.`)
            } catch (err) {
              push(
                'error',
                `Could not delete ${assets.length === 1 ? 'that file' : 'those files'}. ${err instanceof Error ? err.message : ''}`.trim()
              )
            }
          })()
        }}
        onClose={() => setDoomed(null)}
      />
      {menu}
    </div>
  )
}

/**
 * The drag image for several tiles: a count, so the operator can see the
 * selection is travelling rather than the one tile under the pointer.
 */
const dragBadge = (e: React.DragEvent, count: number): void => {
  const badge = document.createElement('div')
  badge.textContent = `${count} files`
  Object.assign(badge.style, {
    position: 'fixed',
    top: '-100px',
    left: '-100px',
    padding: '4px 8px',
    borderRadius: '6px',
    background: 'var(--surface, #1a1a1a)',
    border: '1px solid var(--border-strong, #444)',
    color: 'var(--fg, #fff)',
    font: '600 12px/1.2 system-ui, sans-serif',
    whiteSpace: 'nowrap'
  })
  document.body.appendChild(badge)
  e.dataTransfer.setDragImage(badge, -8, -8)
  // The image is taken when the drag starts; the element is not needed after.
  window.setTimeout(() => badge.remove(), 0)
}

/** What a dropped asset becomes on the deck. Exported so the screen can use it. */
export { slideForAsset }
