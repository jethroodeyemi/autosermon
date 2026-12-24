/**
 * The media library, docked along the bottom of the Presentation and Bible
 * screens: one dock, moved between the two (sharedPanel.tsx).
 *
 * Media used to live behind a modal, which is the wrong shape for it: putting
 * a background on a slide is something an operator does while looking at the
 * deck, not something worth covering the deck to do. This sits under the
 * slides, resizes upward when more room is wanted, and hands assets to the
 * deck by dragging.
 *
 * It is laid out like ProPresenter's media bin, which most operators have
 * used: a sidebar of places — All media, the church's shelves, Stock — a
 * header with back and forward and where the grid is, the grid (or a list),
 * and a bar under it to add media, filter by name, switch the view and size
 * the tiles. The dock is often under 200px tall, so the bars are one short
 * row each and only the sidebar and the grid scroll.
 *
 * Shelves are optional. A church with forty backgrounds and no filing system
 * still gets a working dock — unlike the library's item folders, which are
 * mandatory because an item with no folder has no address at all.
 *
 * Tiles select the way files do in a file manager: a click selects one,
 * Ctrl/⌘-click adds or removes one, Shift-click takes the range, and a drag
 * across the empty space around them draws a box that selects every tile it
 * touches. A plain click still puts the file on the media layer, as it always
 * has; the modifiers only select, as they do on the slide grid.
 *
 * Built for a small computer with a few hundred files: tiles are pictures —
 * a video shows a poster made once (main/services/media-previews.ts), never
 * a decoder — each tile re-renders only when what it draws changes, and a
 * long shelf puts only the rows on screen into the page (lib/mediaBin.ts).
 */
import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Folder, Id, MediaAsset, MediaCrop, MediaFit } from '@shared/types'
import { browsableMedia } from '@shared/media'
import { MEDIA_FITS, MEDIA_FIT_LABELS, assetFit, cropOf } from '@shared/media-fit'
import { useStore } from '@/store'
import { sharedPanel } from '@/components/layout/sharedPanel'
import { newId } from '@/lib/id'
import { isMac, keyLabel } from '@/lib/chord'
import {
  Button,
  CameraIcon,
  ConfirmDialog,
  FolderIcon,
  GlobeIcon,
  InputGroup,
  Modal,
  PromptDialog,
  SearchIcon,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { CropFields } from '@/components/media/FitControls'
import {
  IMAGE_EXT,
  MEDIA_DRAG,
  VIDEO_EXT,
  backgroundForAsset,
  mediaDragIds
} from '@/components/media/shared'
import {
  ALL_MEDIA,
  BIN_PAD,
  BIN_PREFS_KEY,
  STOCK,
  INPUTS,
  TILE_MAX,
  TILE_MIN,
  WINDOW_FROM,
  binLayout,
  binPrefsToPanel,
  clampTile,
  crumbsFor,
  droppedFiles,
  filterMedia,
  folderDropWarning,
  forgetShelves,
  goBack,
  goForward,
  itemsInBox,
  placeKey,
  readBinPrefs,
  rectOf,
  rowAt,
  sameBinPrefs,
  shelfPlace,
  startHistory,
  visit,
  wantsPreview,
  windowItems,
  windowRow,
  type BinPlace,
  type BinPrefs,
  type Rect
} from '@/lib/mediaBin'
import { requestPreviews } from '@/lib/mediaPreviews'
import {
  AllMediaIcon,
  BackIcon,
  ForwardIcon,
  GridIcon,
  ListIcon,
  MediaBinTile,
  PlusIcon,
  SidebarIcon,
  type TileHandlers
} from './MediaBinTile'
import { StockShelf } from './StockShelf'
import { InputsShelf } from './InputsShelf'
import { useAddMediaSlides } from './addMediaSlides'
import { isTypingTarget } from '@/lib/typing'
import s from './mediaBin.module.css'

interface PromptState {
  kind: 'newFolder' | 'renameFolder'
  id?: Id
  value: string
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
/** How long the size slider rests before the size is saved: one write per drag, not one per pixel. */
const SIZE_SAVE_MS = 300
/** How long the grid rests on tiles before their posters are asked for. */
const PREVIEW_REST_MS = 120
/**
 * How long after a tile drag starts a mouse movement counts as its end. None
 * come during a drag, but one can as the drag picture is first drawn.
 */
const MOUSE_AFTER_DRAG_MS = 1000

/** A drag of the dock's own tiles. A slide, a song or text dragged over the dock is not one, whatever the dock last carried. */
const isTileDrag = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes(MEDIA_DRAG)

const sameSet = (a: ReadonlySet<Id>, b: ReadonlySet<Id>): boolean =>
  a.size === b.size && [...a].every((id) => b.has(id))

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

const MediaDockView: React.FC = () => {
  const allMedia = useStore((st) => st.media)
  const folders = useStore((st) => st.mediaFolders)
  /*
   * The program, a field at a time: it changes with every slide, and the
   * dock only cares which file is on the media layer and whether it shows.
   */
  const programLive = useStore((st) => st.program.live)
  const programBlackout = useStore((st) => st.program.blackout)
  const layerAssetId = useStore((st) => (st.program.media ? st.program.media.assetId ?? null : null))
  const layerUp = useStore((st) => st.program.media !== null)
  const panels = useStore((st) => st.settings?.panels)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const showMedia = useStore((st) => st.showMedia)
  const clearMediaLayerRaw = useStore((st) => st.clearMedia)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  const setOverlay = useStore((st) => st.setOverlay)
  const { menu, openAt } = useMenu()
  const { push } = useToast()
  const addAsSlides = useAddMediaSlides()
  const clearMediaLayer = useCallback(
    () =>
      void clearMediaLayerRaw().catch((err: unknown) =>
        push('error', `Could not clear the media layer. ${err instanceof Error ? err.message : ''}`.trim())
      ),
    [clearMediaLayerRaw, push]
  )

  /* ---------------------------------------------------- remembered */

  /*
   * Tile size, grid or list, and the sidebar: kept per booth in
   * settings.panels. Changed here at once and saved a moment later, so a
   * slider drag is one write; followed when they change there.
   */
  const saved = useMemo(() => readBinPrefs(panels), [panels])
  const savedKey = binPrefsToPanel(saved).join(',')
  const [prefs, setPrefs] = useState<BinPrefs>(saved)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  useEffect(() => {
    setPrefs((cur) => (sameBinPrefs(cur, saved) ? cur : saved))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey])

  const saveTimer = useRef<number | null>(null)
  const savePrefs = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = null
    savePanelSizes(BIN_PREFS_KEY, binPrefsToPanel(prefsRef.current))
  }, [savePanelSizes])
  const changePrefs = useCallback(
    (patch: Partial<BinPrefs>, wait = 0) => {
      const next = { ...prefsRef.current, ...patch }
      prefsRef.current = next
      setPrefs(next)
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      saveTimer.current = window.setTimeout(savePrefs, wait)
    },
    [savePrefs]
  )
  // A size still settling when the dock goes away is saved, not lost.
  useEffect(
    () => () => {
      if (saveTimer.current !== null) savePrefs()
    },
    [savePrefs]
  )

  /* -------------------------------------------------------- places */

  /**
   * Where the grid is, and where it has been.
   *
   * Stock is a place that holds nothing of the operator's. It is
   * renderer-local, never a real folder in media.json — there is nothing to
   * store until they save something, at which point it becomes an ordinary
   * asset in All media.
   */
  const [history, setHistory] = useState(() => startHistory())
  const place = history.at
  const placeId = placeKey(place)
  const shelf = place.kind === 'shelf' ? place.id : null
  const stockOpen = place.kind === 'stock'
  const inputsOpen = place.kind === 'inputs'
  const go = useCallback((to: BinPlace) => setHistory((h) => visit(h, to)), [])

  // A shelf deleted — here, in the media window or by a sync — leaves the history; if it was open, All media opens.
  useEffect(() => {
    setHistory((h) => forgetShelves(h, (id) => folders.some((f) => f.id === id)))
  }, [folders])

  const [prompt, setPrompt] = useState<PromptState | null>(null)
  const [confirm, setConfirm] = useState<Folder | null>(null)
  /** Files waiting on "Delete this media file?": one, or a selection. */
  const [doomed, setDoomed] = useState<MediaAsset[] | null>(null)
  /** Files whose Custom Fit is being set, and the size and place so far. */
  const [cropping, setCropping] = useState<{ assets: MediaAsset[]; crop: MediaCrop } | null>(null)
  /** The files a tile drag is carrying: the selection, or the one tile. */
  const [dragIds, setDragIds] = useState<Id[] | null>(null)
  const [dropOn, setDropOn] = useState<{ id: Id; after: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const hoverShelf = useRef<number | null>(null)

  /* --------------------------------------------------------- lists */

  /*
   * A PowerPoint deck's slide pictures are the slides' own, not media anyone
   * chose, and are left out of the dock, its counts and All media.
   */
  const media = useMemo(() => browsableMedia(allMedia), [allMedia])
  /*
   * Audio is left out on purpose: this dock exists to put something on a
   * screen, and an audio file has nothing to show. It is still reachable
   * through the media modal.
   */
  const visual = useMemo(() => media.filter((a) => a.kind !== 'audio'), [media])
  /*
   * "All media" is every file, not the ones nobody has filed.
   *
   * It used to be the null-folder bucket — an ordinary shelf wearing the
   * name of the whole library — so filing a picture onto a shelf took it
   * *out* of All media, and the one place an operator could rely on to hold
   * everything held only the leftovers.
   */
  const inShelf = useMemo(
    () => (shelf === null ? visual : visual.filter((a) => (a.folderId ?? null) === shelf)),
    [visual, shelf]
  )
  /** Each file's place on the shelf, from 1: what its tile is numbered, filtered or not. */
  const byId = useMemo(() => new Map(inShelf.map((a, i) => [a.id, { asset: a, number: i + 1 }])), [inShelf])

  const [filter, setFilter] = useState('')
  // Typing stays quick on a long shelf: the grid catches up between keystrokes.
  const filterText = useDeferredValue(filter)
  /** What the grid shows: the shelf, narrowed by the Filter. */
  const shown = useMemo(() => filterMedia(inShelf, filterText), [inShelf, filterText])

  /** Every shelf's count, and All media's under null, in one pass. */
  const counts = useMemo(() => {
    const out = new Map<Id | null, number>([[null, visual.length]])
    for (const a of visual) if (a.folderId) out.set(a.folderId, (out.get(a.folderId) ?? 0) + 1)
    return out
  }, [visual])

  /* ----------------------------------------------------- selection */

  const [selected, setSelected] = useState<Set<Id>>(() => new Set())
  /** Where a Shift-click range starts: the last tile clicked without Shift. */
  const anchor = useRef<Id | null>(null)
  const marquee = useRef<Marquee | null>(null)
  const [box, setBox] = useState<Rect | null>(null)
  const scrollFrame = useRef<number | null>(null)

  /** The selected tiles on this shelf, in the order the shelf shows them. */
  const picked = useMemo(() => shown.filter((a) => selected.has(a.id)), [shown, selected])
  /*
   * Whether the selection was picked as one (Ctrl/⌘ or Shift, a box drawn,
   * Select All) rather than left by a click that put a tile up. On a Mac ⌫
   * alone deletes only a selection picked as one: after a click it stays the
   * previous-slide key.
   */
  const pickedAsOne = useRef(false)

  // Another place is another list: what was selected in this one is not carried over, and it opens at its top.
  useEffect(() => {
    setSelected(new Set())
    anchor.current = null
    if (gridRef.current) gridRef.current.scrollTop = 0
  }, [placeId])

  // A file deleted, moved off this shelf or filtered out leaves the selection with it.
  useEffect(() => {
    setSelected((cur) => {
      const here = new Set(shown.map((a) => a.id))
      const kept = new Set([...cur].filter((id) => here.has(id)))
      return kept.size === cur.size ? cur : kept
    })
  }, [shown])

  /** The asset on the media layer right now, if the audience can see it. */
  const liveMediaId = programLive && !programBlackout ? layerAssetId : null
  /*
   * On the media layer but not on the wall: the output is off, or blacked out.
   * Marked the way the slide grid marks a held slide, so an operator can see
   * what will appear the moment the output goes on.
   */
  const heldMediaId = !liveMediaId ? layerAssetId : null
  const heldWhy = programBlackout ? 'blacked out' : 'the audience screens are off'

  /* -------------------------------------------------------- layout */

  const gridRef = useRef<HTMLDivElement | null>(null)
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null)
  const attachGrid = useCallback((el: HTMLDivElement | null) => {
    gridRef.current = el
    setGridEl(el)
  }, [])
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!gridEl) return
    const measure = (): void => {
      const width = gridEl.clientWidth
      const height = gridEl.clientHeight
      // Hidden with its page (App.tsx Freeze): nothing to lay out, and the tiles stay as they were.
      if (width === 0 && height === 0) return
      setViewport((v) => (v.width === width && v.height === height ? v : { width, height }))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(gridEl)
    return () => watch.disconnect()
  }, [gridEl])

  const layout = useMemo(
    () => binLayout(prefs.view, viewport.width, prefs.tile, shown.length),
    [prefs.view, prefs.tile, viewport.width, shown.length]
  )
  // Read by the box and the scroll handlers, which outlive the render that made them.
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const shownRef = useRef(shown)
  shownRef.current = shown

  /*
   * An import lands at the end of its shelf (media.ts nextOrder), below what
   * shows on a long one: the shelf scrolls down to the last file added, as far
   * as it must, once the list holds it. A file the Filter hides is not waited
   * for long.
   */
  const reveal = useRef<{ id: Id; until: number } | null>(null)
  const revealAdded = useCallback((added: MediaAsset[]) => {
    const last = added[added.length - 1]
    if (last) reveal.current = { id: last.id, until: Date.now() + 5000 }
  }, [])
  useLayoutEffect(() => {
    const want = reveal.current
    const grid = gridRef.current
    if (!want || !grid) return
    if (Date.now() > want.until) {
      reveal.current = null
      return
    }
    const i = shown.findIndex((a) => a.id === want.id)
    if (i < 0) return
    reveal.current = null
    const r = rectOf(layout, i)
    const bottom = r.y + r.h + BIN_PAD
    if (bottom > grid.scrollTop + grid.clientHeight) grid.scrollTop = bottom - grid.clientHeight
  }, [shown, layout])

  const rowsOnScreen = Math.max(1, Math.ceil(viewport.height / layout.pitchY) + 1)
  const rowsRef = useRef(rowsOnScreen)
  rowsRef.current = rowsOnScreen
  /*
   * A long shelf puts only the rows on screen, and a few either side, into
   * the page, moved a few rows at a time (lib/mediaBin.ts windowRow). A short
   * one is all there — the box, the keyboard and Playwright all see every
   * tile — and scrolling it changes nothing on the page at all.
   */
  const windowed = shown.length > WINDOW_FROM
  const windowedRef = useRef(windowed)
  windowedRef.current = windowed
  /** The first row on screen, kept as the grid scrolls; nothing re-renders for it. */
  const topRow = useRef(0)
  /** Where the rows in the page start: it changes, and the grid re-renders, only when a scroll crosses a step. */
  const [firstRow, setFirstRow] = useState(0)
  const drawn = windowed ? windowItems(layout, firstRow, rowsOnScreen) : { from: 0, to: shown.length }

  /** Off the grid, in Stock or Video inputs: the shelf behind wants no posters. */
  const offGrid = useRef(false)
  offGrid.current = stockOpen || inputsOpen
  const previewTimer = useRef<number | null>(null)
  /**
   * Posters and lengths for the tiles on screen that have none, once the
   * grid has rested on them a moment — the rows only scrolled past are not
   * asked for.
   */
  const askPreviews = useCallback(() => {
    if (previewTimer.current !== null) window.clearTimeout(previewTimer.current)
    previewTimer.current = window.setTimeout(() => {
      previewTimer.current = null
      if (offGrid.current) return
      const list = shownRef.current
      const cols = layoutRef.current.cols
      const start = Math.min(list.length, topRow.current * cols)
      const end = Math.min(list.length, (topRow.current + rowsRef.current) * cols)
      const ids = list
        .slice(start, end)
        .filter(wantsPreview)
        .map((a) => a.id)
      if (ids.length > 0) requestPreviews(ids)
    }, PREVIEW_REST_MS)
  }, [])
  // Asked again whenever what is on screen may have changed without a scroll.
  useEffect(() => askPreviews(), [shown, layout, rowsOnScreen, stockOpen, inputsOpen, askPreviews])
  useEffect(
    () => () => {
      if (previewTimer.current !== null) window.clearTimeout(previewTimer.current)
    },
    []
  )

  const syncScroll = useCallback(() => {
    const grid = gridRef.current
    if (!grid) return
    const row = rowAt(layoutRef.current, grid.scrollTop)
    if (windowedRef.current) setFirstRow(windowRow(row))
    if (row === topRow.current) return
    topRow.current = row
    askPreviews()
  }, [askPreviews])
  useLayoutEffect(syncScroll, [layout, gridEl, windowed, syncScroll])

  /* -------------------------------------------------------- import */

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
      revealAdded(added)
      // Nothing added: the import has already said why.
      if (added.length) push('success', `Added ${plural(added.length, 'file')}.`)
    } catch (err) {
      push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setBusy(false)
    }
  }, [push, shelf, revealAdded])

  /**
   * Files dragged in from the desktop.
   *
   * The obvious gesture for "put this picture in my library", and it did
   * nothing: the dock only listened for its own tiles. Electron removed
   * `File.path`, so the paths come from the preload bridge — the importer
   * copies the original file rather than re-encoding bytes the renderer read.
   */
  const [fileOver, setFileOver] = useState(false)

  const carriesFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

  const onFileDragOver = (e: React.DragEvent): void => {
    if (!carriesFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setFileOver(true)
  }

  /** Imports files and files them straight onto `folderId` (null: Unfiled / All media). */
  const importFilesTo = useCallback(
    async (paths: string[], folderId: Id | null) => {
      try {
        const added = await window.autosermon['media:import'](paths)
        if (folderId && added.length) await window.autosermon['media:move'](added.map((a) => a.id), folderId)
        // Dropped on the shelf open, or on All media: the new files are in this list.
        if (folderId === shelf || shelf === null) revealAdded(added)
        if (added.length) push('success', `Added ${plural(added.length, 'file')}.`)
      } catch (err) {
        push('error', `Could not add that media. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, shelf, revealAdded]
  )

  /**
   * The paths a desktop drop carries, once it has said what it cannot add: a
   * folder is passed over by the importer without a word, so it is named here.
   */
  const dropPaths = (e: React.DragEvent): string[] => {
    const { paths, folders } = droppedFiles(e.dataTransfer, (f) => window.autosermon.pathForFile(f))
    if (folders.length) push('warn', folderDropWarning(folders))
    else if (paths.length === 0) push('warn', 'Could not read that file. Use Add media instead.')
    return paths
  }

  const onFileDrop = (e: React.DragEvent): boolean => {
    if (!carriesFiles(e)) return false
    e.preventDefault()
    e.stopPropagation()
    setFileOver(false)
    const paths = dropPaths(e)
    if (paths.length) void importFilesTo(paths, shelf)
    return true
  }

  /* ----------------------------------------------- selecting tiles */

  const selectAll = useCallback(() => {
    pickedAsOne.current = true
    setSelected(new Set(shown.map((a) => a.id)))
    anchor.current = shown[0]?.id ?? null
  }, [shown])

  const clearSelection = useCallback(() => {
    pickedAsOne.current = false
    setSelected((cur) => (cur.size === 0 ? cur : new Set()))
    anchor.current = null
  }, [])

  /** The tiles from the anchor to `id`, in the order shown. */
  const rangeTo = (id: Id): Id[] => {
    const ids = shown.map((a) => a.id)
    const to = ids.indexOf(id)
    const from = anchor.current ? ids.indexOf(anchor.current) : -1
    if (to < 0) return []
    if (from < 0) return [id]
    return ids.slice(Math.min(from, to), Math.max(from, to) + 1)
  }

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
      void showMedia(backgroundForAsset(a)).catch((err: unknown) =>
        push('error', `Could not send that to the media layer. ${err instanceof Error ? err.message : ''}`.trim())
      )
    },
    [push, showMedia]
  )

  /**
   * A click on a tile.
   *
   * Plain: that tile alone, and onto the media layer, as a click always did.
   * Ctrl/⌘ adds or removes it, and Shift takes the run from the last tile
   * clicked — neither puts anything on the screens, the same rule the slide
   * grid keeps so selecting never surprises the congregation.
   */
  const onCellClick = (id: Id, e: React.MouseEvent): void => {
    const a = byId.get(id)?.asset
    if (!a) return
    const mod = e.metaKey || e.ctrlKey
    if (e.shiftKey) {
      const run = rangeTo(id)
      pickedAsOne.current = true
      setSelected((cur) => new Set([...(mod ? cur : []), ...run]))
      return
    }
    if (mod) {
      pickedAsOne.current = true
      setSelected((cur) => {
        const next = new Set(cur)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
      anchor.current = id
      return
    }
    anchor.current = id
    pickedAsOne.current = false
    setSelected(new Set([id]))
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

  /**
   * Redraws the box and selects every tile it touches, as the pointer or the
   * scroll moves. Hit-tested against the layout, not the page, so a tile a
   * long shelf has not put on the page yet is selected all the same.
   */
  const updateMarquee = (): void => {
    const grid = gridRef.current
    const m = marquee.current
    if (!grid || !m) return
    const at = toContent(grid, m.client.x, m.client.y)
    const next: Rect = {
      x: Math.min(m.start.x, at.x),
      y: Math.min(m.start.y, at.y),
      w: Math.abs(at.x - m.start.x),
      h: Math.abs(at.y - m.start.y)
    }
    setBox(next)
    const list = shownRef.current
    const hit = new Set(m.base)
    for (const i of itemsInBox(layoutRef.current, next)) {
      const a = list[i]
      if (a) hit.add(a.id)
    }
    pickedAsOne.current = true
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

  useEffect(
    () => () => {
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
    },
    []
  )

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
    } else if ((e.key === 'Delete' || (isMac && e.key === 'Backspace' && (e.metaKey || pickedAsOne.current))) && picked.length > 0 && !isTypingTarget(e.target)) {
      // A Mac's own ⌫ is Backspace: ⌘⌫, or ⌫ alone for a selection picked as one (pickedAsOne), deletes them rather than going back a slide.
      e.preventDefault()
      e.stopPropagation()
      setDoomed(picked)
    }
  }

  /* ---------------------------------------------------- reordering */

  /**
   * Writes the shelf's order after a drop.
   *
   * All media is every shelf at once, so its order is written without a shelf
   * and every file stays where it is filed.
   *
   * Nothing is read back here, nor after the dock's other changes: the media
   * service announces each one (library:changed, media) and the store reads
   * the media again for it. Reading it here as well sent the whole list
   * across twice for every drop, move and delete.
   */
  const commitOrder = useCallback(
    async (ids: Id[]) => {
      try {
        await window.autosermon['media:reorder'](ids, shelf ?? undefined)
      } catch (err) {
        push('error', `Could not save that order. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, shelf]
  )

  /**
   * A tile picked up: the whole selection comes with it when it is part of
   * one, in shelf order. A tile outside the selection is picked up alone, and
   * becomes the selection, as a file manager does.
   */
  const onCellDragStart = (id: Id, e: React.DragEvent): void => {
    const carrying = selected.has(id) && picked.length > 1 ? picked.map((x) => x.id) : [id]
    if (!selected.has(id)) {
      pickedAsOne.current = false
      setSelected(new Set([id]))
      anchor.current = id
    }
    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData(MEDIA_DRAG, carrying.join('\n'))
    if (carrying.length > 1) dragBadge(e, carrying.length)
    setDragIds(carrying)
    watchDragEnd(e.currentTarget as HTMLElement)
  }

  /*
   * A tile drag's end, heard from the window as well as from the tile.
   *
   * Hovering a shelf opens it mid-drag, and the tile the drag began on leaves
   * the page: React never heard its dragend, and the dock went on dimming the
   * files and carrying them into the next unrelated drop. A drop anywhere, a
   * dragend the window or the tile hears, and the first mouse movement once
   * the tile is gone all end it.
   */
  const stopWatching = useRef<(() => void) | null>(null)
  const watchDragEnd = (source: HTMLElement): void => {
    stopWatching.current?.()
    let mouseTimer: number | null = window.setTimeout(() => {
      mouseTimer = null
      window.addEventListener('mousemove', moved, true)
    }, MOUSE_AFTER_DRAG_MS)
    const stop = (): void => {
      if (mouseTimer !== null) window.clearTimeout(mouseTimer)
      window.removeEventListener('drop', endSoon, true)
      window.removeEventListener('dragend', endSoon, true)
      window.removeEventListener('mousemove', moved, true)
      source.removeEventListener('dragend', endSoon)
      if (stopWatching.current === stop) stopWatching.current = null
    }
    const end = (): void => {
      stop()
      setDragIds(null)
      setDropOn(null)
      if (hoverShelf.current !== null) window.clearTimeout(hoverShelf.current)
      hoverShelf.current = null
    }
    // Once the drop has been handled, which reads what the drag carries.
    function endSoon(): void {
      window.setTimeout(end, 0)
    }
    function moved(): void {
      if (!source.isConnected) end()
    }
    window.addEventListener('drop', endSoon, true)
    window.addEventListener('dragend', endSoon, true)
    source.addEventListener('dragend', endSoon)
    stopWatching.current = stop
  }
  useEffect(() => () => stopWatching.current?.(), [])

  const onCellDragOver = (id: Id, e: React.DragEvent): void => {
    if (!dragIds || !isTileDrag(e) || dragIds.includes(id)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    // Beside a tile in the grid; above or below a row in the list.
    const after = prefs.view === 'list' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2
    setDropOn((prev) => (prev && prev.id === id && prev.after === after ? prev : { id, after }))
  }

  /** The ids a tile drag carries, from state or, failing that, from the payload; none for any other drag. */
  const carried = (e: React.DragEvent): Id[] =>
    isTileDrag(e) ? (dragIds ?? mediaDragIds(e.dataTransfer.getData(MEDIA_DRAG))) : []

  /**
   * The carried files, kept in their order, go in beside the tile dropped on.
   *
   * They may come from another shelf — hovering a shelf mid-drag opens it —
   * which is why they are inserted rather than looked up in this one. The
   * order is the whole shelf's, so a drop while filtering moves the files
   * among those the filter hides too, rather than renumbering only the few
   * on screen.
   */
  const onCellDrop = (id: Id, e: React.DragEvent): void => {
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
    const rest = inShelf.map((a) => a.id).filter((x) => !moving.has(x))
    const anchorAt = rest.indexOf(id)
    if (anchorAt < 0) return
    rest.splice(anchorAt + (target.after ? 1 : 0), 0, ...from)
    void commitOrder(rest)
  }

  const onCellDragEnd = (): void => {
    setDragIds(null)
    setDropOn(null)
    clearHover()
  }

  const onGridDrop = (e: React.DragEvent): void => {
    if (onFileDrop(e)) return
    e.preventDefault()
    const from = carried(e)
    setDragIds(null)
    setDropOn(null)
    if (from.length === 0) return
    const moving = new Set(from)
    void commitOrder([...inShelf.map((a) => a.id).filter((x) => !moving.has(x)), ...from])
  }

  /* ------------------------------------------------------- shelves */

  /** Hovering a shelf mid-drag opens it, so a cross-shelf move is one gesture. */
  const onShelfDragOver = (id: Id | null) => (e: React.DragEvent) => {
    if (carriesFiles(e)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      return
    }
    /*
     * All media is every file already, not a place a tile can be filed onto
     * — accepting a tile drag here just to un-file it onto "Unfiled" is not
     * what dragging a tile onto this row looks like it does.
     */
    if (id === null || !dragIds || !isTileDrag(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (shelf === id || hoverShelf.current !== null) return
    hoverShelf.current = window.setTimeout(() => {
      hoverShelf.current = null
      go(shelfPlace(id))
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
      } catch (err) {
        push(
          'error',
          `Could not move ${ids.length === 1 ? 'that file' : 'those files'}. ${err instanceof Error ? err.message : ''}`.trim()
        )
      }
    },
    [push]
  )

  const onShelfDrop = (id: Id | null) => (e: React.DragEvent) => {
    if (carriesFiles(e)) {
      e.preventDefault()
      e.stopPropagation()
      const paths = dropPaths(e)
      if (paths.length) void importFilesTo(paths, id)
      return
    }
    // All media holds everything already; a tile dropped here has nowhere to go.
    if (id === null) return
    e.preventDefault()
    e.stopPropagation()
    clearHover()
    const from = carried(e)
    setDragIds(null)
    setDropOn(null)
    if (from.length === 0) return
    void moveTo(from, id)
  }

  /** Whether the shelf was actually saved — a caller that navigates to it needs to know. */
  const saveFolder = useCallback(
    async (folder: Folder): Promise<boolean> => {
      try {
        const isNew = !useStore.getState().mediaFolders.some((f) => f.id === folder.id)
        await window.autosermon['media:saveFolder'](folder)
        // A new shelf is opened straight after, so the store must hold it by then; a rename is read back as it is announced.
        if (isNew) await refreshLibrary(['media'])
        return true
      } catch (err) {
        push('error', `Could not save that shelf. ${err instanceof Error ? err.message : ''}`.trim())
        return false
      }
    },
    [push, refreshLibrary]
  )

  /* --------------------------------------------------------- menus */

  // ⌫ deletes a selection picked as one on a Mac; ⌘⌫ any.
  const deleteKey = isMac ? keyLabel('Mod+Backspace') : 'Delete'
  const pickedDeleteKey = isMac ? keyLabel('Backspace') : 'Delete'

  /** Right-clicking the space around the tiles, not a tile. */
  const blankMenu = (): MenuItemSpec[] => [
    { label: 'Add media…', onSelect: () => void importFiles() },
    { label: 'New shelf', onSelect: () => setPrompt({ kind: 'newFolder', value: '' }) },
    { sep: true },
    { label: 'Select all', right: keyLabel('Mod+A'), disabled: shown.length === 0, onSelect: selectAll },
    {
      label: 'Clear media layer',
      disabled: !layerUp,
      onSelect: () => void clearMediaLayer()
    },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'library' }) }
  ]

  const shelfMenu = (f: Folder): MenuItemSpec[] => [
    { label: 'Open', onSelect: () => go(shelfPlace(f.id)) },
    { label: 'Rename', onSelect: () => setPrompt({ kind: 'renameFolder', id: f.id, value: f.name }) },
    { sep: true },
    { label: 'Delete', danger: true, onSelect: () => setConfirm(f) }
  ]

  /**
   * Gives files a fit, which the media layer and slides made from them use.
   *
   * A file on the media layer right now takes it at once: choosing Scale +
   * Blur for the background that is up is asking to see it blurred.
   *
   * A selection is sent all at once, not each file after the last came back:
   * one after another, every file was its own write of the media index and
   * its own read of the whole list, and a large selection held up the dock
   * and the screens' commands for seconds. Together, the index is written
   * once or twice for the lot.
   */
  const setFit = useCallback(
    async (list: MediaAsset[], fit: MediaFit, crop?: MediaCrop) => {
      try {
        const live = useStore.getState().program.media
        const patch = crop ? { fit, crop } : { fit }
        const updated = await Promise.all(list.map((a) => window.autosermon['media:update'](a.id, patch)))
        const onAir = updated.find((u) => u !== null && u.id === live?.assetId) ?? null
        if (onAir && live) {
          // The crop goes with Custom Fit; any other mode leaves none behind on the layer.
          const { crop: _crop, ...rest } = live
          await showMedia({ ...rest, ...assetFit(onAir, 'cover') })
        }
      } catch (err) {
        push('error', `Could not change the fit. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, showMedia]
  )

  /** Fit ▸ the five modes, ticked where every one of `list` already has it; Custom Fit asks for its size and place. */
  const fitItems = (list: MediaAsset[]): MenuItemSpec[] =>
    MEDIA_FITS.map((fit) => ({
      label: fit === 'custom' ? `${MEDIA_FIT_LABELS[fit]}…` : MEDIA_FIT_LABELS[fit],
      checked: list.every((a) => (a.fit ?? 'cover') === fit),
      onSelect: () => {
        if (fit === 'custom') setCropping({ assets: list, crop: cropOf(list[0]?.crop) })
        else void setFit(list, fit)
      }
    }))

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
    layerAssetId === a.id
      ? { label: 'Clear media layer', onSelect: () => void clearMediaLayer() }
      : { label: 'Send to media layer', onSelect: () => sendToOutput(a) },
    { label: 'Add as slide', onSelect: () => addAsSlides([a]) },
    { label: 'Fit', items: fitItems([a]) },
    { label: 'Move to', items: shelfItems([a]) },
    {
      label: 'Show in folder',
      onSelect: () =>
        void window.autosermon['media:reveal'](a.id).catch((err: unknown) =>
          push('error', `Could not show that file. ${err instanceof Error ? err.message : ''}`.trim())
        )
    },
    { sep: true },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'library' }) },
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
    { label: `Add ${list.length} as slides`, onSelect: () => addAsSlides(list) },
    { label: 'Fit', items: fitItems(list) },
    { label: `Move ${list.length} files to`, items: shelfItems(list) },
    { sep: true },
    { label: 'Select all', right: keyLabel('Mod+A'), onSelect: selectAll },
    { label: 'Open media library…', onSelect: () => setOverlay({ mediaModal: 'library' }) },
    { sep: true },
    { label: `Delete ${list.length} files`, right: pickedDeleteKey, danger: true, onSelect: () => setDoomed(list) }
  ]

  /**
   * A tile's own menu. Inside a selection of several, the menu is the
   * selection's. Outside it, the tile becomes the selection first, as on the
   * slide grid — so what the menu acts on is what is marked.
   */
  const onCellMenu = (id: Id, e: React.MouseEvent): void => {
    const a = byId.get(id)?.asset
    if (!a) return
    const on = selected.has(id)
    const many = on && picked.length > 1
    if (!on) {
      pickedAsOne.current = false
      setSelected(new Set([id]))
      anchor.current = id
    }
    openAt(e, many ? selectionMenu(picked) : assetMenu(a))
  }

  /*
   * The tiles' handlers: one object for the life of the dock, so a memoised
   * tile never re-renders for a new function, reading this render's state
   * through the ref when they are called.
   */
  const handlers = useRef<TileHandlers | null>(null)
  handlers.current = {
    click: onCellClick,
    menu: onCellMenu,
    dragStart: onCellDragStart,
    dragOver: onCellDragOver,
    drop: onCellDrop,
    dragEnd: onCellDragEnd
  }
  const tileOn = useMemo<TileHandlers>(
    () => ({
      click: (id, e) => handlers.current?.click(id, e),
      menu: (id, e) => handlers.current?.menu(id, e),
      dragStart: (id, e) => handlers.current?.dragStart(id, e),
      dragOver: (id, e) => handlers.current?.dragOver(id, e),
      drop: (id, e) => handlers.current?.drop(id, e),
      dragEnd: () => handlers.current?.dragEnd()
    }),
    []
  )
  const dragging = useMemo(() => new Set(dragIds ?? []), [dragIds])

  /* -------------------------------------------------------- render */

  const doomedOne = doomed?.length === 1 ? doomed[0] : null
  const crumbs = crumbsFor(place, folders)
  const filtering = filterText.trim().length > 0
  /** Stock and Video inputs draw a grid of their own, sized by the slider, whatever view the shelves are in. */
  const gridOnly = stockOpen || inputsOpen
  const viewShown = gridOnly ? 'grid' : prefs.view

  /** Sidebar, back, forward and where the grid is: the header's left, here and in Stock. */
  const nav = (
    <>
      <button
        type="button"
        className={cx(s.binIconBtn, prefs.sidebar && s.binIconOn)}
        title={prefs.sidebar ? 'Hide sidebar' : 'Show sidebar'}
        aria-label={prefs.sidebar ? 'Hide media sidebar' : 'Show media sidebar'}
        aria-pressed={prefs.sidebar}
        onClick={() => changePrefs({ sidebar: !prefs.sidebar })}
      >
        <SidebarIcon size={14} />
      </button>
      <button
        type="button"
        className={s.binIconBtn}
        title="Back"
        aria-label="Back"
        disabled={history.back.length === 0}
        onClick={() => setHistory(goBack)}
      >
        <BackIcon size={13} />
      </button>
      <button
        type="button"
        className={s.binIconBtn}
        title="Forward"
        aria-label="Forward"
        disabled={history.forward.length === 0}
        onClick={() => setHistory(goForward)}
      >
        <ForwardIcon size={13} />
      </button>
      <div className={s.binCrumbs} data-bin-crumbs>
        {crumbs.map((crumb, i) => (
          <React.Fragment key={i}>
            {i > 0 && (
              <span className={s.binCrumbSep} aria-hidden>
                ▸
              </span>
            )}
            <span className={i === crumbs.length - 1 ? s.binCrumbHere : s.binCrumb}>{crumb}</span>
          </React.Fragment>
        ))}
      </div>
    </>
  )

  return (
    <div
      className={cx(s.dock, fileOver && s.dockFileOver)}
      data-media-dock
      style={{ '--tile': `${prefs.tile}px` } as React.CSSProperties}
      onDragOver={onFileDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileOver(false)
      }}
      onDrop={onFileDrop}
    >
      {prefs.sidebar && (
        <div className={s.binSide} role="navigation" aria-label="Media" data-bin-sidebar onDragLeave={clearHover}>
          <div className={s.binSideTitle}>Media</div>
          <button
            type="button"
            className={cx(s.shelf, place.kind === 'all' && s.shelfOn)}
            aria-current={place.kind === 'all' || undefined}
            onClick={() => go(ALL_MEDIA)}
            onDragOver={onShelfDragOver(null)}
            onDrop={onShelfDrop(null)}
          >
            <span className={s.sideIcon}>
              <AllMediaIcon size={12} />
            </span>
            <span className={s.sideName}>All media</span>
            <span className={s.shelfCount}>{counts.get(null) ?? 0}</span>
          </button>

          <div className={s.binGroup}>
            Shelves
            <button
              type="button"
              className={s.shelfAdd}
              title="New shelf"
              aria-label="New media shelf"
              onClick={() => setPrompt({ kind: 'newFolder', value: '' })}
            >
              <PlusIcon size={11} />
            </button>
          </div>
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              className={cx(s.shelf, shelf === f.id && s.shelfOn)}
              aria-current={shelf === f.id || undefined}
              title={f.name}
              data-shelf-id={f.id}
              onClick={() => go(shelfPlace(f.id))}
              onContextMenu={(e) => openAt(e, shelfMenu(f))}
              onDragOver={onShelfDragOver(f.id)}
              onDrop={onShelfDrop(f.id)}
            >
              <span className={s.sideIcon}>
                <FolderIcon size={12} color="currentColor" />
              </span>
              <span className={s.sideName}>{f.name}</span>
              <span className={s.shelfCount}>{counts.get(f.id) ?? 0}</span>
            </button>
          ))}

          {/* Somebody else's library, not the church's own: apart from the shelves. */}
          <div className={s.binRule} aria-hidden />
          <button
            type="button"
            className={cx(s.shelf, stockOpen && s.shelfOn)}
            aria-current={stockOpen || undefined}
            title="Free images and video"
            onClick={() => go(STOCK)}
          >
            <span className={s.sideIcon}>
              <GlobeIcon size={12} />
            </span>
            <span className={s.sideName}>Stock</span>
          </button>
          <button
            type="button"
            className={cx(s.shelf, inputsOpen && s.shelfOn)}
            aria-current={inputsOpen || undefined}
            title="Cameras and capture cards, live"
            data-shelf-inputs=""
            onClick={() => go(INPUTS)}
          >
            <span className={s.sideIcon}>
              <CameraIcon size={12} />
            </span>
            <span className={s.sideName}>Video inputs</span>
          </button>
        </div>
      )}

      <div className={s.binMain}>
        {stockOpen ? (
          <StockShelf nav={nav} filter={filterText} />
        ) : inputsOpen ? (
          <InputsShelf nav={nav} filter={filterText} />
        ) : (
          <>
            <div className={s.binHead}>{nav}</div>
            {shown.length === 0 ? (
              <div className={s.dockEmpty} onContextMenu={(e) => openAt(e, blankMenu())}>
                <p className={s.dockEmptyText}>
                  {media.length === 0
                    ? 'No media yet'
                    : filtering && inShelf.length > 0
                      ? `Nothing matches “${filterText.trim()}”`
                      : 'This shelf is empty'}
                </p>
              </div>
            ) : (
              <div
                ref={attachGrid}
                className={s.dockGrid}
                role="listbox"
                aria-label="Media"
                aria-multiselectable
                tabIndex={-1}
                data-dock-grid
                data-view={prefs.view}
                onPointerDown={onGridPointerDown}
                onPointerMove={onGridPointerMove}
                onPointerUp={onGridPointerUp}
                onPointerCancel={endMarquee}
                onLostPointerCapture={() => {
                  if (marquee.current) endMarquee()
                }}
                onScroll={() => {
                  if (marquee.current?.moved) updateMarquee()
                  syncScroll()
                }}
                onKeyDown={onGridKeyDown}
                onDragOver={(e) => {
                  if (carriesFiles(e)) onFileDragOver(e)
                  else if (dragIds && isTileDrag(e)) e.preventDefault()
                }}
                onDrop={onGridDrop}
                onContextMenu={(e) => {
                  // Only the space around the tiles; a tile's own menu wins.
                  if ((e.target as HTMLElement).closest('[data-asset-id]')) return
                  openAt(e, blankMenu())
                }}
              >
                <div className={s.dockCanvas} style={{ height: layout.height }}>
                  {shown.slice(drawn.from, drawn.to).map((a, k) => {
                    const i = drawn.from + k
                    const r = rectOf(layout, i)
                    const held = heldMediaId === a.id
                    return (
                      <MediaBinTile
                        key={a.id}
                        asset={a}
                        number={byId.get(a.id)?.number ?? i + 1}
                        view={prefs.view}
                        x={r.x}
                        y={r.y}
                        w={r.w}
                        h={r.h}
                        selected={selected.has(a.id)}
                        live={liveMediaId === a.id}
                        held={held}
                        heldWhy={held ? heldWhy : ''}
                        dragging={dragging.has(a.id)}
                        drop={dropOn?.id === a.id ? (dropOn.after ? 'after' : 'before') : null}
                        eager={windowed}
                        on={tileOn}
                      />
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
              </div>
            )}
          </>
        )}

        <div className={s.binFoot}>
          <Button size="xs" disabled={busy} onClick={() => void importFiles()}>
            <PlusIcon size={11} />
            Add media
          </Button>
          <InputGroup className={s.binFilter} style={{ height: 22, padding: '0 7px', gap: 6 }}>
            <SearchIcon size={11} color="var(--fg-subtle)" />
            <input
              value={filter}
              placeholder="Filter"
              aria-label="Filter media"
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && filter) {
                  e.stopPropagation()
                  setFilter('')
                }
              }}
            />
            {filter && (
              <button
                type="button"
                className={s.binFilterClear}
                title="Clear filter"
                aria-label="Clear media filter"
                onClick={() => setFilter('')}
              >
                ×
              </button>
            )}
          </InputGroup>
          {/* Stock and Video inputs are always a grid: there, Grid is what shows and List has nothing to switch. */}
          <div className={s.binViews} role="group" aria-label="View">
            <button
              type="button"
              className={cx(s.binIconBtn, viewShown === 'grid' && s.binIconOn)}
              title="Grid"
              aria-label="Grid view"
              aria-pressed={viewShown === 'grid'}
              disabled={gridOnly}
              onClick={() => changePrefs({ view: 'grid' })}
            >
              <GridIcon size={13} />
            </button>
            <button
              type="button"
              className={cx(s.binIconBtn, viewShown === 'list' && s.binIconOn)}
              title="List"
              aria-label="List view"
              aria-pressed={viewShown === 'list'}
              disabled={gridOnly}
              onClick={() => changePrefs({ view: 'list' })}
            >
              <ListIcon size={13} />
            </button>
          </div>
          <input
            type="range"
            className={s.binSize}
            min={TILE_MIN}
            max={TILE_MAX}
            step={2}
            value={prefs.tile}
            disabled={viewShown === 'list'}
            title="Tile size"
            aria-label="Media tile size"
            onChange={(e) => changePrefs({ tile: clampTile(Number(e.target.value)) }, SIZE_SAVE_MS)}
          />
        </div>
      </div>

      <PromptDialog
        open={prompt !== null}
        title={prompt?.kind === 'renameFolder' ? 'Rename shelf' : 'New shelf'}
        label="Name"
        defaultValue={prompt?.value ?? ''}
        confirmLabel={prompt?.kind === 'renameFolder' ? 'Rename' : 'Create'}
        onSubmit={(value) => {
          if (!prompt) return
          const id = prompt.kind === 'renameFolder' ? prompt.id! : newId()
          // A rename leaves a shelf where it is: one the assistant put inside another stays inside it.
          const parentId = prompt.kind === 'renameFolder' ? (folders.find((f) => f.id === id)?.parentId ?? null) : null
          void saveFolder({ id, name: value, parentId }).then((ok) => {
            // A failed save has nothing to open; the error toast already said so.
            if (ok && prompt.kind === 'newFolder') go(shelfPlace(id))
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
          const name = confirm.name
          void (async () => {
            try {
              // The history lets go of it when the shelves come back without it.
              await window.autosermon['media:deleteFolder'](confirm.id)
              push('success', `“${name}” deleted.`)
            } catch (err) {
              push('error', `Could not delete “${name}”. ${err instanceof Error ? err.message : ''}`.trim())
            }
          })()
        }}
        onClose={() => setConfirm(null)}
      />
      <Modal
        open={cropping !== null}
        onClose={() => setCropping(null)}
        title="Custom Fit"
        width={360}
        zIndex={95}
        footer={
          <>
            <Button onClick={() => setCropping(null)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (cropping) void setFit(cropping.assets, 'custom', cropping.crop)
                setCropping(null)
              }}
            >
              Apply
            </Button>
          </>
        }
      >
        {cropping && (
          <CropFields crop={cropping.crop} onChange={(crop) => setCropping((cur) => (cur ? { ...cur, crop } : cur))} />
        )}
      </Modal>
      {/* The same question, in the same words, as the media window's Delete; counted for a selection. */}
      <ConfirmDialog
        open={doomed !== null}
        title={doomedOne ? 'Delete this media file?' : `Delete ${doomed?.length ?? 0} media files?`}
        danger
        confirmLabel="Delete"
        message={
          doomedOne
            ? `${doomedOne.name} will also be removed from any slide that uses it.`
            : `${doomed?.length ?? 0} files will also be removed from any slide that uses them.`
        }
        onConfirm={() => {
          if (!doomed) return
          const assets = doomed
          void (async () => {
            try {
              await window.autosermon['media:delete'](assets.map((a) => a.id))
              clearSelection()
              push('info', assets.length === 1 ? `${assets[0].name} deleted.` : `${assets.length} files deleted.`)
            } catch (err) {
              /*
               * Main deletes what it can and refuses only the files on the
               * screens or playing; for several, its message says whether
               * the rest went, so it is shown as it is. The deleted files
               * leave the shelf, and the selection with them, when main
               * announces the change; the kept ones stay selected, ready to
               * delete once cleared.
               */
              const message = err instanceof Error ? err.message : ''
              push('error', assets.length === 1 ? `Could not delete that file. ${message}`.trim() : message || 'Could not delete those files.')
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

/** Kept while neither screen shows it, as Presentation is: its pictures are not loaded again at every visit. */
const shared = sharedPanel('data-dock-host', MediaDockView, { keep: true })

/** The media dock of a screen. */
export const MediaDock = shared.Slot

/** The dock itself, rendered once for both. */
export const MediaDockHost = shared.Host
