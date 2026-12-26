/**
 * Service — the live-production workspace.
 *
 * Three resizable panes: the running order on the left, the slide deck in the
 * middle, and the program preview on the right. This
 * file owns the stage chrome (header, toolbar, footer), multi-selection, the
 * clipboard and every menu for slides and presentations;
 * the panes themselves live in their own components.
 */
import { tr, trn, trx } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ServiceItem, Slide, SlideCanvas, Theme } from '@shared/types'
import { POWERPOINT_FILTERS, type FileFilter } from '@shared/import-files'
import { namesText } from '@shared/media'
import { DECK_SIZES, PRESET_BACKGROUNDS, gradientBg, textSlide } from '@shared/defaults'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { LockBadge } from '@/components/Locked'
import { aiProviderNeeded } from '@/components/AiProviderNeeded'
import { useAiProvider } from '@/hooks/useAiProvider'
import { useStore } from '@/store'
import { groupColor as GROUP_COLORS } from '@/theme/tokens'
import { liveSlideIndex, programSlideIndex } from '@/lib/live'
import { slideThemeId, themeItemSlide } from '@/lib/theme'
import { PanelGroup, type PanelSpec } from '@/components/layout/Panels'
import {
  Badge,
  Button,
  ClockIcon,
  ConfirmDialog,
  Empty,
  InputGroup,
  PromptDialog,
  SearchIcon,
  Segmented,
  cx,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { DestinationDialog, type Destination } from '@/overlays/DestinationDialog'
import { IMPORTED, pickAndImport } from '@/lib/importFiles'
import { MediaDock } from './MediaDock'
import { useAddMediaSlides } from './addMediaSlides'
import { HeardRail } from './HeardRail'
import { LibrarySidebar } from './LibrarySidebar'
import { LEFT_COLUMN, MEDIA_DOCK, RAIL_PANEL, RightRail, useDockSizes, useRailPanelSizes } from './RightRail'
import { SlideGrid, type SlideEntry } from './SlideGrid'
import { PlaylistDeck, type DeckHandlers, type DeckMark } from './PlaylistDeck'
import { cloneSlide, slideMatches, slideText } from './SlideCard'
import { deckScale } from './deckSize'
import { DECK_PAD, fittedCardWidth, lastDeckWidth, subscribeDeckWidth } from './deckSections'
import { shiftRange, shownSelection, toggleSlide } from './deckSelection'
import { useStableCallback } from '@/lib/useStableCallback'
import { useSlideActionMenu } from './slideActions'
import { goToNextTime, useGoToNextMenu } from './goToNext'
import { withActions } from '@shared/slide-actions'
import s from './service.module.css'
import { isMac, keyLabel } from '@/lib/chord'
import { sectionTarget } from '@/lib/sections'
import { deckEntry, firstItemOf, itemLookup, liveEntryIn } from '@/lib/runningOrder'
import { duplicateItems, updateItemsWith, type InPlaylist } from './itemEdits'
import { SizeDialog, sizeMenuItems } from '@/components/SizePicker'
import { itemSize, resizeItem, sameSize, sizeOf } from '@shared/sizes'
import { folded } from '@shared/words'
import { themeMenuItems } from '@/components/ThemePicker'

const PANELS: PanelSpec[] = [
  // The left column, as wide as the Bible screen's: see RightRail.
  { id: 'sidebar', ...LEFT_COLUMN },
  { id: 'stage', flex: true },
  // The right column, shared with the Bible screen: see RightRail.
  RAIL_PANEL
]
const PANEL_IDS = PANELS.map((p) => p.id)

/**
 * The stage splits vertically: the deck above, the media dock below.
 *
 * The dock is the fixed panel and the deck is flexible, which is what makes
 * the seam grow the dock when it is dragged upward — see Panels.tsx, where the
 * handle targets the next non-flex panel with a negative sign. The order of
 * these entries is load-bearing: persisted sizes are stored positionally.
 */
const STAGE_PANELS: PanelSpec[] = [
  { id: 'deck', flex: true },
  // As tall as the Bible screen's, under the same ceiling: see RightRail.
  MEDIA_DOCK
]
const STAGE_PANEL_IDS = STAGE_PANELS.map((p) => p.id)

/**
 * Whether the deck's key handler acts on a key (ServiceScreen onKeyDown): the
 * keys a card with the focus answers, which open its item when it is not the
 * open one.
 */
const deckKey = (e: React.KeyboardEvent): boolean => {
  const key = e.key.toLowerCase()
  if (e.metaKey || e.ctrlKey) return ['a', 'c', 'd', 'x', 'v', 'r', 'e', 'backspace'].includes(key)
  return e.key === 'Delete' || e.key === 'Enter' || key === 'e'
}

/** Slides copied inside the app keep their full fidelity, unlike text on the OS clipboard. */
let slideClipboard: Slide[] = []
/** What that copy wrote to the OS clipboard: a different clipboard now means something newer was copied. */
let slideClipboardText = ''

const clipboardText = (text: string): string => text.replace(/\r\n/g, '\n').trim()

/** Copies slides: whole inside the app, as their text for everything else. */
function copySlideObjects(slides: Slide[]): void {
  slideClipboard = slides
  const text = slides.map(slideText).filter(Boolean).join('\n\n')
  slideClipboardText = clipboardText(text)
  // The OS clipboard is for pasting elsewhere; failing it is not a failed copy.
  void window.autosermon['system:clipboardWrite'](text).catch(() => undefined)
}

const replaceFirstText = (slide: Slide, text: string): Slide => {
  let done = false
  return {
    ...slide,
    layers: slide.layers.map((l) => {
      if (done || l.kind !== 'text') return l
      done = true
      return { ...l, text }
    })
  }
}

/**
 * The deck's Size slider.
 *
 * While the thumb is held the cards are resized by CSS alone: --deck-k on the
 * deck scales each picture as it was drawn (service.module.css). The size is
 * set when the thumb is let go, and only then is every thumbnail drawn and
 * its words fitted again, once. Set at every step, a long deck drew and
 * refitted every card dozens of times a drag and the thumb lagged behind.
 *
 * Its right end is the deck's width, one slide across, and it saves
 * DECK_SIZES.fill there so the slide still fills a deck made wider later. It
 * ran to a fixed 1200 px, and with the cards filling their rows one slide was
 * across a quarter of the way along, the rest of the slider doing nothing
 * (user, 9 Dec 2026).
 */
/** The slider's right end before any deck has been measured. */
const THUMB_MAX_UNMEASURED = 1200

const SizeSlider: React.FC<{ deck: React.RefObject<HTMLDivElement> }> = ({ deck }) => {
  const thumbWidth = useStore((st) => st.thumbWidth)
  const setThumbWidth = useStore((st) => st.setThumbWidth)
  const saveThumbWidth = useStore((st) => st.saveThumbWidth)
  const view = useStore((st) => st.view)
  const room = useSyncExternalStore(subscribeDeckWidth, lastDeckWidth)
  const max = room > 0 ? Math.max(DECK_SIZES.min + 1, Math.floor(room)) : THUMB_MAX_UNMEASURED
  const maxRef = useRef(max)
  maxRef.current = max
  // Where the thumb is while it is held, and null when it is not. The ref is read by
  // the native change listener, which can run before React has drawn the state.
  const [held, setHeld] = useState<number | null>(null)
  const heldRef = useRef<number | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const unscale = useCallback(() => {
    const el = deck.current
    if (!el) return
    el.style.removeProperty('--deck-k')
    el.removeAttribute('data-sizing')
  }, [deck])

  // Heard more than once for one change (the change event, then pointerup or keyup): the first acts.
  const letGo = useCallback(() => {
    const to = heldRef.current
    if (to === null) return
    heldRef.current = null
    setHeld(null)
    // Unscaled in the same task as the size is set: no frame shows the cards scaled twice,
    // and they are fitted again at their new size, unscaled.
    unscale()
    setThumbWidth(to >= maxRef.current ? DECK_SIZES.fill : to, false)
    // Saved once, when it is let go: saving at every step wrote settings and
    // re-sent them to every window dozens of times a drag.
    saveThumbWidth()
  }, [saveThumbWidth, setThumbWidth, unscale])

  // The browser's own end of a change: a drag let go, a key pressed, a value set from outside.
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.addEventListener('change', letGo)
    return () => el.removeEventListener('change', letGo)
  }, [letGo])

  return (
    <input
      ref={input}
      type="range"
      min={DECK_SIZES.min}
      max={max}
      value={Math.min(held ?? thumbWidth, max)}
      aria-label={tr('Thumbnail size')}
      onChange={(e) => {
        const to = Number(e.target.value)
        heldRef.current = to
        setHeld(to)
        const el = deck.current
        if (!el) return
        // A card is drawn at the size asked for, no wider than the deck.
        const width = el.clientWidth - 2 * DECK_PAD
        const drawn = (asked: number): number => (view === 'grid' ? fittedCardWidth(width, asked) : asked)
        el.style.setProperty('--deck-k', String(deckScale(drawn(to), drawn(thumbWidth))))
        el.setAttribute('data-sizing', '')
      }}
      onPointerUp={letGo}
      onKeyUp={letGo}
      onBlur={letGo}
      style={{ width: 100 }}
    />
  )
}

export const ServiceScreen: React.FC = () => {
  const slideBuilder = useAiEntitlement()
  const aiProvider = useAiProvider()
  /* ------------------------------------------------------------ store */
  /*
   * The settings this screen reads, section by section. The screen sits over
   * the whole deck, so subscribing to all of them re-rendered three hundred
   * thumbnails for a change to anything — a panel dragged on another screen.
   */
  const songs = useStore((st) => st.settings?.songs)
  const defaultThemeId = useStore((st) => st.settings?.ui.defaultThemeId ?? null)
  const items = useStore((st) => st.items)
  const playlists = useStore((st) => st.playlists)
  const themes = useStore((st) => st.themes)
  const themeCategories = useStore((st) => st.themeCategories)
  const activeItemId = useStore((st) => st.activeItemId)
  const activePlaylistId = useStore((st) => st.activePlaylistId)
  const activeEntry = useStore((st) => st.activeEntry)
  const shownAlone = useStore((st) => st.shownAlone)
  const deckReveal = useStore((st) => st.deckReveal)
  const deckReading = useStore((st) => st.deckReading)
  const setDeckReading = useStore((st) => st.setDeckReading)
  const selectedSlideIndex = useStore((st) => st.selectedSlideIndex)
  const selectSlide = useStore((st) => st.selectSlide)
  const view = useStore((st) => st.view)
  const setView = useStore((st) => st.setView)
  const thumbWidth = useStore((st) => st.thumbWidth)
  const slideFilter = useStore((st) => st.slideFilter)
  const setSlideFilter = useStore((st) => st.setSlideFilter)
  const setOverlay = useStore((st) => st.setOverlay)
  const openEditor = useStore((st) => st.openEditor)
  const openReflowEditor = useStore((st) => st.openReflowEditor)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const setActiveItem = useStore((st) => st.setActiveItem)
  const createItem = useStore((st) => st.createItem)
  const updateItem = useStore((st) => st.updateItem)
  const deleteItem = useStore((st) => st.deleteItem)
  const deleteItems = useStore((st) => st.deleteItems)
  const addSlides = useStore((st) => st.addSlides)
  const addMediaSlides = useAddMediaSlides()
  const addNewSlides = useStore((st) => st.addNewSlides)
  const updateSlide = useStore((st) => st.updateSlide)
  const updateSlides = useStore((st) => st.updateSlides)
  const removeSlide = useStore((st) => st.removeSlide)
  const moveSlide = useStore((st) => st.moveSlide)
  const applyTheme = useStore((st) => st.applyTheme)
  const goLiveSlide = useStore((st) => st.goLiveSlide)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  const setActivePlaylist = useStore((st) => st.setActivePlaylist)

  const { menu, openAt, openUnder } = useMenu()
  const slideActions = useSlideActionMenu()
  const goToNext = useGoToNextMenu()
  const { push } = useToast()
  const { initialSizes, onSizes } = useRailPanelSizes('service', PANEL_IDS, 'sidebar')
  // Its own group id, so the dock's height is remembered apart from the
  // sidebar and rail widths.
  const stagePanels = useDockSizes('serviceStage', STAGE_PANEL_IDS)

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const item = (activeItemId ? itemById.get(activeItemId) : undefined) ?? null
  const nextTime = goToNextTime(item)
  const playlist = playlists.find((p) => p.id === activePlaylistId) ?? null
  /*
   * Where the deck shows the open item: among the rest of the open playlist,
   * one after another as ProPresenter shows a playlist (PlaylistDeck), or on
   * its own (-1) — opened from a library folder, or not in the playlist.
   */
  const openEntry = deckEntry(playlist, item?.id ?? null, activeEntry, shownAlone)
  const continuous = playlist !== null && openEntry >= 0
  /*
   * What the empty deck offers to open: the first song of the open running
   * order, past any heading at its top, rather than the library's first item.
   */
  const offered = useMemo((): { item: ServiceItem; at: number | null } | null => {
    if (item) return null
    const lookup = itemLookup(items)
    const first = firstItemOf(playlist, lookup)
    const opening = first ? lookup(first.id) : undefined
    if (opening && first) return { item: opening, at: first.at }
    return items[0] ? { item: items[0], at: null } : null
  }, [item, items, playlist])

  /* ------------------------------------------------------- filtering */
  const entries: SlideEntry[] = useMemo(() => {
    if (!item) return []
    const q = folded(slideFilter.trim())
    const all = item.slides.map((slide, index) => ({ slide, index }))
    if (!q) return all
    return all.filter(({ slide }) => slideMatches(slide, q))
  }, [item, slideFilter])
  /** The slides the filter shows, by their place in the deck, in order; null when it hides none. */
  const shownSlides = useMemo(
    () => (item && entries.length < item.slides.length ? entries.map((en) => en.index) : null),
    [entries, item]
  )
  // Read by the click handler, which is made once.
  const shownRef = useRef(shownSlides)
  shownRef.current = shownSlides

  /* ------------------------------------------------------- selection */
  /*
   * The slide the store has selected, from the first paint. Started at the
   * first slide and moved after it, the outline slid across the deck each
   * time the screen was opened.
   *
   * Every slide selected, those the filter hides included. `selection` is
   * what the filter shows of it, and the only part anything acts on.
   */
  const [allSelected, setSelection] = useState<number[]>(() => [useStore.getState().selectedSlideIndex])
  /*
   * Another item opened, or another copy of it in the running order: the
   * slide it was opened on, its first unless it was opened at one (a slide
   * clicked in another item of a playlist's deck). Not on opening the screen,
   * which keeps the slide selected. Read from the store in the draw that
   * opens it, so the item opened is never drawn for a frame with the last
   * one's selection.
   */
  const openedKey = `${activeItemId}:${openEntry}`
  const openedItem = useRef(openedKey)
  const opening = openedItem.current !== openedKey
  const selection = useMemo(
    () => shownSelection(opening ? [selectedSlideIndex] : allSelected, shownSlides),
    [allSelected, opening, selectedSlideIndex, shownSlides]
  )
  const anchor = useRef<number>(useStore.getState().selectedSlideIndex)
  const stageRef = useRef<HTMLDivElement>(null)
  // The deck's scroller, which the Size slider scales while it is held.
  const deckRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (openedItem.current === openedKey) return
    openedItem.current = openedKey
    const at = useStore.getState().selectedSlideIndex
    setSelection([at])
    anchor.current = at
  }, [openedKey])

  // The store's selected slide as last taken in here (handOver).
  const seenIndex = useRef(selectedSlideIndex)
  useEffect(() => {
    if (seenIndex.current === selectedSlideIndex) return
    seenIndex.current = selectedSlideIndex
    // Keep in step when something else (hotkeys, the assistant) moves the caret.
    setSelection((cur) => (cur.length === 1 && cur[0] === selectedSlideIndex ? cur : [selectedSlideIndex]))
    anchor.current = selectedSlideIndex
  }, [selectedSlideIndex])

  /*
   * The item just opened, with its selection set here rather than left to the
   * two effects above, which would put it back on the one slide opened a draw
   * later: Ctrl+A on a card of another item of a playlist's deck opened it
   * with that card alone selected.
   */
  const handOver = (): void => {
    const st = useStore.getState()
    const pl = st.playlists.find((p) => p.id === st.activePlaylistId)
    openedItem.current = `${st.activeItemId}:${deckEntry(pl, st.activeItemId, st.activeEntry, st.shownAlone)}`
    seenIndex.current = st.selectedSlideIndex
  }

  const onSelect = useCallback(
    (index: number, e: React.MouseEvent) => {
      if (e.shiftKey) {
        // The slides shown between the two, not those the filter hides.
        setSelection(shiftRange(shownRef.current, anchor.current, index))
        return
      }
      if (e.metaKey || e.ctrlKey) {
        setSelection((cur) => toggleSlide(cur, shownRef.current, index))
        anchor.current = index
        return
      }
      anchor.current = index
      setSelection([index])
      selectSlide(index)
    },
    [selectSlide]
  )

  /*
   * Which slide of this item is on the wall.
   *
   * Read from the program, not from `liveKey` — that records what THIS window
   * last sent and survives everything that takes the slide down again: Clear,
   * the output being switched off, a blackout, or another window sending
   * something else. The grid went on outlining a slide the congregation could
   * not see.
   */
  /*
   * Read as numbers, not as the program: the program changes with every push
   * — a prop, a message, another screen's slide — and this screen re-renders
   * the whole deck when what it reads changes.
   */
  const itemId = item?.id ?? null
  // Found by id among the item's slides: played through an arrangement, the program's index is the place in the arrangement.
  const itemSlides = item?.slides
  const liveIndex = useStore((st) => liveSlideIndex(st.program, itemId, itemSlides))
  // In the program but not on the wall: the output is off, or blacked out.
  const heldIndex = useStore((st) =>
    liveSlideIndex(st.program, itemId, itemSlides) === null ? programSlideIndex(st.program, itemId, itemSlides) : null
  )
  const heldWhy = useStore((st) => (st.program.blackout ? tr('hidden while blacked out') : tr('hidden while the audience screens are off')))
  /*
   * The same, for a playlist's deck, which shows the slide on the program
   * wherever it is in the running order and not only in the open item.
   */
  const programItemId = useStore((st) => (st.program.content?.type === 'slide' ? st.program.content.itemId : null))
  const programSlides = programItemId ? itemById.get(programItemId)?.slides : undefined
  const programLive = useStore((st) => liveSlideIndex(st.program, programItemId, programSlides))
  const programHeld = useStore((st) =>
    liveSlideIndex(st.program, programItemId, programSlides) === null
      ? programSlideIndex(st.program, programItemId, programSlides)
      : null
  )
  // In the copy it went up from, which need not be the copy open: the song's other copy may have been opened since.
  const liveCopy = useStore((st) => st.liveCopy)
  const programEntry = liveEntryIn(playlist, programItemId, liveCopy)
  const deckLive = useMemo(
    (): DeckMark | null =>
      programItemId && programLive !== null ? { itemId: programItemId, index: programLive, entry: programEntry } : null,
    [programEntry, programItemId, programLive]
  )
  const deckHeld = useMemo(
    (): DeckMark | null =>
      programItemId && programHeld !== null ? { itemId: programItemId, index: programHeld, entry: programEntry } : null,
    [programEntry, programItemId, programHeld]
  )

  const groupColorOf = useCallback(
    (group: string | undefined): string | undefined => {
      if (!group) return undefined
      const fromSettings = songs?.groups.find((g) => g.name === group)?.color
      return fromSettings ?? GROUP_COLORS[group]
    },
    [songs?.groups]
  )

  /* --------------------------------------------------------- dialogs */
  const [renameTarget, setRenameTarget] = useState<ServiceItem | null>(null)
  /** The presentations a custom size is being typed for. */
  const [sizeTarget, setSizeTarget] = useState<ServiceItem[] | null>(null)
  /** The items a Delete from library is asking about: one, or several picked in the library. */
  const [deleteTarget, setDeleteTarget] = useState<ServiceItem[] | null>(null)

  /*
   * Anything that creates library content asks first.
   *
   * The library is the entry point — an item lives in a folder — so "Blank
   * presentation" and every importer have to know which folder before they
   * run, and whether this Sunday's running order wants it. They used to file
   * into whatever was open and leave the operator to find it later.
   */
  const [placing, setPlacing] = useState<{
    title: string
    what: string
    run: (destination: Destination) => Promise<void>
  } | null>(null)

  /*
   * Deleting reaches every playlist, so the dialog counts them.
   *
   * An operator clearing one item out of this Sunday's order should be told
   * before they take it out of the three services that also use it — and
   * pointed at the entry that does what they meant.
   */
  const deleteMessage = useMemo(() => {
    if (!deleteTarget?.length) return undefined
    const ids = new Set(deleteTarget.map((t) => t.id))
    const using = playlists.filter((p) => p.itemIds.some((id) => ids.has(id)))
    return using.length > 0 ? tr('Used in {names}', { names: namesText(using.map((p) => `“${p.name}”`)) }) : undefined
  }, [deleteTarget, playlists])
  /** The slides a Delete is asking about, and the item they are in. */
  const [deleteSlides, setDeleteSlides] = useState<{ itemId: string; indices: number[] } | null>(null)
  /** The slide whose name is being changed, by position in the item. */
  const [slideRename, setSlideRename] = useState<number | null>(null)
  const renamingSlide = slideRename !== null ? item?.slides[slideRename] : undefined

  /* ---------------------------------------------------- slide actions */

  /*
   * What the slide actions below act on: the open item, unless they are handed
   * another — an item of a playlist's deck right-clicked, whose menu was made
   * before it became the open one.
   */
  const newSlide = useCallback(
    async (at?: number, target: ServiceItem | null = item): Promise<void> => {
      if (!target) return
      // The preset only shows in an item with no theme; a themed item's own look replaces it.
      const slide = textSlide(tr('New slide'), {
        background: gradientBg(PRESET_BACKGROUNDS[target.slides.length % PRESET_BACKGROUNDS.length])
      })
      await addNewSlides(target.id, [slide], at)
      const index = at ?? target.slides.length
      setSelection([index])
      anchor.current = index
      selectSlide(index)
      stageRef.current?.focus()
    },
    [addNewSlides, item, selectSlide]
  )

  const copySlides = useCallback(
    (indices: number[], target: ServiceItem | null = item) => {
      if (!target) return
      const picked = indices.map((i) => target.slides[i]).filter(Boolean)
      if (picked.length === 0) return
      copySlideObjects(picked)
      push('info', picked.length === 1 ? tr('Slide copied.') : trn(picked.length, '{n} slide copied.', '{n} slides copied.'))
    },
    [item, push]
  )

  const pasteSlides = useCallback(
    async (at?: number, target: ServiceItem | null = item): Promise<void> => {
      if (!target) return
      const text = clipboardText(await window.autosermon['system:clipboardRead']())
      /*
       * Copied slides win only while the clipboard still holds what they wrote.
       * Text copied from anywhere else since is what was meant, and used to be
       * ignored for the slides copied minutes before.
       */
      if (slideClipboard.length && text === slideClipboardText) {
        await addSlides(target.id, slideClipboard.map(cloneSlide), at)
        push('success', trn(slideClipboard.length, 'Pasted {n} slide.', 'Pasted {n} slides.'))
        return
      }
      if (!text) {
        push('info', tr('Nothing to paste.'))
        return
      }
      // Copied slides keep their look; plain text becomes a new slide of this item.
      await addNewSlides(target.id, [textSlide(text)], at)
      push('success', tr('Pasted as a new slide.'))
    },
    [addNewSlides, addSlides, item, push]
  )

  /**
   * Duplicates a whole selection in one insert.
   *
   * The copies land together after the last selected slide rather than each
   * one after its own original — inserting in place would shift every later
   * index as it went, so the second copy would land in the wrong spot.
   */
  const duplicateSlides = useCallback(
    async (indices: number[], target: ServiceItem | null = item): Promise<void> => {
      if (!target) return
      const ordered = [...new Set(indices)].sort((a, b) => a - b)
      const copies = ordered.map((i) => target.slides[i]).filter(Boolean).map((sl) => cloneSlide(sl))
      if (copies.length === 0) return

      const at = ordered[ordered.length - 1] + 1
      await addSlides(target.id, copies, at)
      setSelection(copies.map((_, n) => at + n))
      anchor.current = at
    },
    [addSlides, item]
  )

  /**
   * Splits several slides in one write.
   *
   * Works from the last index backwards so that each splice cannot shift the
   * indices of the slides still to be handled.
   */
  const splitSlides = useCallback(
    async (indices: number[], target: ServiceItem | null = item): Promise<void> => {
      if (!target) return
      const ordered = [...new Set(indices)].sort((a, b) => b - a)
      let split = 0
      let produced = 0

      await updateItem(target.id, (it) => {
        const slides = it.slides.slice()
        for (const index of ordered) {
          const slide = slides[index]
          if (!slide) continue
          /*
           * Only a slide with one text layer has a single story to split.
           * With two or more — a title over a body, say — the paragraphs
           * came from every layer joined together, and there is no sound way
           * to hand each part back to just one of them: the old code always
           * replaced the first layer and left the rest as they were, so the
           * body repeated on every slide the split produced.
           */
          if (slide.layers.filter((l) => l.kind === 'text').length > 1) continue
          const text = slideText(slide)
          const raw = text.includes('\n\n') ? text.split(/\n\s*\n/) : text.split(/\n/)
          const parts = raw.map((p) => p.trim()).filter(Boolean)
          if (parts.length < 2) continue
          // The slide's actions stay with its first part: one slide shown in three goes is still one cue.
          const made = parts.map((p, i) => {
            const part = replaceFirstText(cloneSlide(slide), p)
            return i === 0 ? part : withActions(part, [])
          })
          slides.splice(index, 1, ...made)
          split += 1
          produced += made.length
        }
        return { ...it, slides }
      })

      if (split === 0) {
        push('info', tr('Nothing to split.'))
        return
      }
      push('success', trn(split, 'Split {n} slide into {parts}.', 'Split {n} slides into {parts}.', { parts: produced }))
    },
    [item, push, updateItem]
  )

  const confirmDeleteSlides = useCallback(async (): Promise<void> => {
    if (!deleteSlides) return
    const { itemId, indices } = deleteSlides
    const doomed = new Set(indices)
    await updateItem(itemId, (it) => ({ ...it, slides: it.slides.filter((_, i) => !doomed.has(i)) }))
    const next = Math.max(0, Math.min(...indices) - 1)
    setSelection([next])
    anchor.current = next
    selectSlide(next)
    push('success', trn(doomed.size, 'Deleted {n} slide.', 'Deleted {n} slides.'))
  }, [deleteSlides, push, selectSlide, updateItem])

  const askDelete = useCallback(
    (index: number, target: ServiceItem | null = item, sel: number[] = selection) => {
      if (!target) return
      const indices = sel.length > 1 && sel.includes(index) ? sel : [index]
      if (indices.length === 1) {
        void removeSlide(target.id, indices[0])
        return
      }
      setDeleteSlides({ itemId: target.id, indices })
    },
    [item, removeSlide, selection]
  )

  /* ----------------------------------------------------------- menus */

  /**
   * A Theme submenu: the categories, each with its themes ticked "Show in
   * menus" in Settings → Themes (ThemePicker.tsx), and the one ticked here
   * even if it is not, so the tick still says what it is. The theme new items
   * start with is tagged. Built-ins used to read "(default)", every one of
   * them, which said nothing about which was.
   */
  const themeRows = useCallback(
    (ticked: string | null, pick: (t: Theme) => void): MenuItemSpec[] => [
      ...themeMenuItems({
        themes,
        categories: themeCategories,
        current: ticked,
        onPick: pick,
        decorate: (t) =>
          t.id === defaultThemeId
            ? {
                label: (
                  <>
                    {t.name} <Badge title={tr('New presentations start with this theme')}>{tr('Default')}</Badge>
                  </>
                )
              }
            : {}
      }),
      { sep: true },
      { label: tr('Manage themes…'), onSelect: () => setSettingsPage('themes') }
    ],
    [defaultThemeId, setSettingsPage, themeCategories, themes]
  )

  /** The whole item: every slide, and the theme recorded on it. */
  const themeItems = useCallback(
    (target: ServiceItem | null): MenuItemSpec[] =>
      themeRows(target?.themeId ?? null, (t) => {
        if (!target) return
        void applyTheme(target.id, t.id).then(() => push('success', tr('Applied “{name}”.', { name: t.name })))
      }),
    [applyTheme, push, themeRows]
  )

  /**
   * Just these slides. The item keeps its theme, so the slides made in it
   * later still take the item's look, not this one.
   *
   * The tick is the theme the slides are wearing, when all of them wear the
   * same one and it can be told (see slideThemeId); otherwise nothing is.
   */
  const slideThemeItems = useCallback(
    (target: ServiceItem, indices: number[]): MenuItemSpec[] => {
      const worn = indices.map((i) => (target.slides[i] ? slideThemeId(target.slides[i], themes, target.themeId) : null))
      const shared = worn.length > 0 && worn.every((id) => id !== null && id === worn[0]) ? worn[0] : null
      return themeRows(shared, (t) => {
        void updateSlides(target.id, indices, (sl) => themeItemSlide(sl, t)).then(() =>
          push(
            'success',
            indices.length === 1 ? tr('Applied “{name}” to the slide.', { name: t.name }) : trn(indices.length, 'Applied “{name}” to {n} slide.', 'Applied “{name}” to {n} slides.', { name: t.name })
          )
        )
      })
    },
    [push, themeRows, themes, updateSlides]
  )

  const downloadImages = useCallback(
    async (target: ServiceItem): Promise<void> => {
      try {
        // The export says where it went in its own toast.
        await window.autosermon['doc:exportSlideImages'](target.id)
      } catch (err) {
        push('error', tr('Could not export images. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  /** Saves one item as a .asitem file; the main process says where it went. */
  const exportItem = useCallback(
    async (target: ServiceItem): Promise<void> => {
      try {
        await window.autosermon['doc:export']('item', [target.id])
      } catch (err) {
        push('error', tr('Could not export “{name}”. {reason}', { name: target.name, reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  const duplicate = useCallback(
    async (targets: ServiceItem[], at?: InPlaylist): Promise<void> => {
      const name = targets.length === 1 ? targets[0]!.name : null
      try {
        await duplicateItems(targets, at)
        push('success', name !== null ? tr('Duplicated “{name}”.', { name }) : trn(targets.length, 'Duplicated {n} presentation.', 'Duplicated {n} presentations.'))
      } catch (err) {
        const reason = err instanceof Error ? err.message : ''
        push(
          'error',
          (name !== null
            ? tr('Could not duplicate “{name}”. {reason}', { name, reason })
            : trn(targets.length, 'Could not duplicate {n} presentation. {reason}', 'Could not duplicate {n} presentations. {reason}', { reason })
          ).trim()
        )
      }
    },
    [push]
  )

  const resizeItems = useCallback(
    (targets: ServiceItem[], size: SlideCanvas): void => {
      void updateItemsWith(targets.map((t) => t.id), (it) => resizeItem(it, size)).catch((err: unknown) =>
        push('error', tr('Could not change the size. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      )
    },
    [push]
  )

  /** The Size menu: every slide of these presentations. */
  const sizeItems = useCallback(
    (targets: ServiceItem[]): MenuItemSpec[] => {
      const size = itemSize(targets[0]!)
      const shared = targets.every((t) => sameSize(itemSize(t), size))
      return sizeMenuItems(shared ? size : null, useStore.getState().program.outputs, (to) => resizeItems(targets, to), () => setSizeTarget(targets))
    },
    [resizeItems]
  )

  /**
   * `toolbar` is the menu above the slides, beside its own Theme, Edit slide
   * and Reflow buttons. `at` is the playlist it was opened in, if it was.
   */
  const itemMenuFor = useCallback(
    (target: ServiceItem, opts?: { canDelete?: boolean; toolbar?: boolean; at?: InPlaylist }): MenuItemSpec[] => [
      {
        label: tr('Copy slides'),
        onSelect: () => {
          copySlideObjects(target.slides)
          push('info', trn(target.slides.length, '{n} slide copied.', '{n} slides copied.'))
        }
      },
      { label: tr('Download slide images'), onSelect: () => void downloadImages(target) },
      // One item as a .asitem file. File → Export… exports the open playlist instead.
      { label: tr('Export…'), onSelect: () => void exportItem(target) },
      ...(opts?.toolbar
        ? []
        : [
            { label: tr('Edit slide'), onSelect: () => openEditor(target.id, 0) },
            // Every slide's words in one list, as ProPresenter's Reflow.
            { label: tr('Reflow'), onSelect: () => openReflowEditor(target.id, 0) }
          ]),
      { label: tr('Edit name'), onSelect: () => setRenameTarget(target) },
      { label: tr('Duplicate'), onSelect: () => void duplicate([target], opts?.at) },
      ...(opts?.toolbar ? [] : [{ label: tr('Theme'), items: themeItems(target) }]),
      { label: tr('Size'), items: sizeItems([target]) },
      /*
       * Named for what it does, and only offered where it makes sense.
       *
       * Inside a running order this sat next to nothing else and read as
       * "take it off this service" — it deleted the song from the library and
       * out of every other playlist that used it. The separator travels with
       * it, or the playlist menu ends on a bare divider.
       */
      ...(opts?.canDelete === false
        ? []
        : [
            { sep: true },
            { label: tr('Delete from library'), right: keyLabel(isMac ? 'Mod+Backspace' : 'Delete'), danger: true, onSelect: () => setDeleteTarget([target]) }
          ]),
    ],
    [downloadImages, duplicate, exportItem, openEditor, openReflowEditor, push, sizeItems, themeItems, updateItem]
  )

  /**
   * The same menu for several items picked in the library: their theme set
   * together, copied, exported as one file each, or deleted together.
   */
  const itemsMenuFor = useCallback(
    (targets: ServiceItem[], opts?: { canDelete?: boolean; at?: InPlaylist }): MenuItemSpec[] => {
      const shared = (pick: (t: ServiceItem) => string | null): string | null =>
        targets.every((t) => pick(t) === pick(targets[0]!)) ? pick(targets[0]!) : null
      return [
        {
          label: tr('Theme'),
          // What the store's applyTheme does to one item, done to all of them in one update.
          items: themeRows(shared((t) => t.themeId ?? null), (theme) => {
            void updateItemsWith(
              targets.map((x) => x.id),
              (it) => ({ ...it, themeId: theme.id, slides: it.slides.map((sl) => themeItemSlide(sl, theme)) })
            ).then(() => push('success', trn(targets.length, 'Applied “{name}” to {n} presentation.', 'Applied “{name}” to {n} presentations.', { name: theme.name })))
          })
        },
        { label: tr('Size'), items: sizeItems(targets) },
        { label: trn(targets.length, 'Duplicate {n} presentation', 'Duplicate {n} presentations'), onSelect: () => void duplicate(targets, opts?.at) },
        {
          label: tr('Export…'),
          onSelect: () =>
            void window.autosermon['doc:export']('item', targets.map((t) => t.id)).catch((err: unknown) =>
              push('error', tr('Could not export them. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
            )
        },
        ...(opts?.canDelete === false
          ? []
          : [
              { sep: true },
              { label: trn(targets.length, 'Delete {n} presentation from library', 'Delete {n} presentations from library'), right: keyLabel(isMac ? 'Backspace' : 'Delete'), danger: true, onSelect: () => setDeleteTarget(targets) }
            ])
      ]
    },
    [duplicate, push, sizeItems, themeRows]
  )

  /** Files of this kind, or any Import reads: picked, then asked about (ImportDialog). */
  const importPicked = useCallback(
    (filters?: FileFilter[]): void => {
      void pickAndImport(filters).catch((err: unknown) => push('error', tr('Import failed. {reason}', { reason: err instanceof Error ? err.message : '' }).trim()))
    },
    [push]
  )

  /**
   * Imports a whole service: the run sheet and the choir's song sheets at once.
   *
   * Deliberately not routed through the "import into" dialog. There is no one
   * folder or playlist to put this in — it makes a playlist per service and
   * fills each one — so asking would only offer a choice that does not apply.
   */
  const importService = useCallback(async (): Promise<void> => {
    try {
      const res = await window.autosermon['service:import']()
      // What it made, before the first service is opened: its playlist has to be here to open.
      if (res.ok) await refreshLibrary(IMPORTED, res.created.items)
      if (!res.ok) {
        const [why] = res.warnings
        if (why && why !== 'Cancelled') push('error', why)
        return
      }
      // Land the operator in the first service that was read, ready to run it.
      const playlist = res.created.playlists[0]
      if (playlist) setActivePlaylist(playlist)
    } catch (err) {
      push('error', tr('That service could not be imported. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    }
  }, [push, refreshLibrary, setActivePlaylist])

  const newPresentation = useCallback(
    () =>
      setPlacing({
        title: tr('New presentation'),
        what: tr('Untitled presentation'),
        run: async (d) => {
          const made = await createItem({
            name: d.newItemName,
            folderId: d.folderId,
            playlistId: d.playlistId,
            slides: [textSlide(tr('Click to add text'))]
          })
          setActiveItem(made.id)
        }
      }),
    [createItem, setActiveItem]
  )

  // File ▸ New Presentation in the menu bar, the same as New presentation here.
  const menuRequest = useStore((st) => st.menuRequest)
  useEffect(() => {
    if (menuRequest !== 'item:new') return
    setOverlay({ menuRequest: null })
    newPresentation()
  }, [menuRequest, newPresentation, setOverlay])

  /*
   * One entry per thing it does, and only what adds content here. New song
   * and Quick import were one window under two names, Song files took any
   * text, and Bible verse only went to the Bible page (22 Dec).
   */
  const addContentItems = useCallback(
    (): MenuItemSpec[] => [
      { label: tr('New presentation'), onSelect: newPresentation },
      { sep: true },
      { label: tr('Import text…'), right: keyLabel('Shift+I'), onSelect: () => setOverlay({ quickImportOpen: true }) },
      { label: tr('Import files…'), onSelect: () => importPicked() },
      { label: tr('Import PowerPoint…'), onSelect: () => importPicked(POWERPOINT_FILTERS) },
      { label: tr('Import a service…'), onSelect: () => void importService() },
      { sep: true },
      { label: tr('Media…'), onSelect: () => setOverlay({ mediaModal: 'media' }) }
    ],
    [importPicked, importService, newPresentation, setOverlay]
  )

  const openAddContent = useCallback(
    (e: React.MouseEvent) => openUnder(e, addContentItems()),
    [addContentItems, openUnder]
  )

  /**
   * Whether a letter is a song section key for the open item right now.
   *
   * Section keys are handled app-wide (useHotkeys), and a slide card with
   * focus sits inside this screen's own key handler, which got the key first:
   * E opened the editor there instead of jumping to the Ending. A key a
   * section owns is left to it.
   */
  const isSectionKey = useCallback(
    (key: string, target: ServiceItem | null = item): boolean =>
      sectionTarget(songs, target, { key, ctrlKey: false, metaKey: false, altKey: false }) !== null,
    [item, songs]
  )

  const groupOptions = useMemo(
    () =>
      songs?.groups.map((g) => ({ name: g.name, color: g.color })) ??
      Object.entries(GROUP_COLORS).map(([name, color]) => ({ name, color })),
    [songs?.groups]
  )

  /**
   * A slide's menu. `target` is the item it is in and `sel` the slides
   * selected in it, handed in rather than read from the render: a slide
   * right-clicked in another item of a playlist's deck opens that item, and
   * its menu is made before the screen has drawn it as the open one.
   */
  const slideMenu = useCallback(
    (target: ServiceItem, index: number, sel: number[]): MenuItemSpec[] => {
      const slide = target.slides[index]
      if (!slide) return []
      const many = sel.length > 1 && sel.includes(index)
      /**
       * Every action below acts on the whole selection when the right-click
       * landed inside it. Operating on the clicked slide alone silently
       * ignored the other selected slides, which looked like the menu had
       * simply not worked.
       */
      const targets = many ? sel : [index]
      const count = targets.length
      const forEach = (mutate: (s: Slide) => Slide): void => {
        void updateSlides(target.id, targets, mutate)
      }
      return [
        {
          label: tr('Quick edit'),
          right: '↵',
          // Text only, in place. The full editor is a separate item below so
          // the fast path stays fast — see QuickEditModal.
          onSelect: () => setOverlay({ quickEdit: { itemId: target.id, slideIndex: index } })
        },
        // E belongs to a song's Ending while section keys are on; Ctrl+E (⌘E) always opens the editor.
        { label: tr('Edit slide'), right: isSectionKey('e', target) ? keyLabel('Mod+E') : 'E', onSelect: () => openEditor(target.id, index) },
        { label: many ? trn(sel.length, 'Copy {n} slide', 'Copy {n} slides') : tr('Copy slide'), right: keyLabel('Mod+C'), onSelect: () => copySlides(many ? sel : [index], target) },
        { label: tr('Rename…'), onSelect: () => setSlideRename(index) },
        // As ProPresenter's: with a selection part disabled, Disable takes the rest too, and then Enable is offered.
        targets.every((i) => target.slides[i]?.disabled)
          ? { label: many ? trn(count, 'Enable {n} slide', 'Enable {n} slides') : tr('Enable'), onSelect: () => forEach(({ disabled: _off, ...sl }) => sl) }
          : { label: many ? trn(count, 'Disable {n} slide', 'Disable {n} slides') : tr('Disable'), onSelect: () => forEach((sl) => ({ ...sl, disabled: true })) },
        { sep: true },
        // What the slides do as they go live, as ProPresenter's Add Action.
        ...slideActions.entries(target, targets),
        goToNext.slideEntry(target, targets),
        { sep: true },
        {
          label: many ? trn(count, 'Group {n} slide', 'Group {n} slides') : trx('slide', 'Group'),
          items: [
            {
              label: tr('Ungroup'),
              onSelect: () => forEach((sl) => ({ ...sl, group: undefined }))
            },
            ...groupOptions.map((g) => ({
              label: shownName(g.name),
              dot: g.color,
              // With a mixed selection the tick means "all of them", not "one".
              checked: targets.every((i) => target.slides[i]?.group === g.name),
              onSelect: () => forEach((sl) => ({ ...sl, group: g.name }))
            }))
          ]
        },
        /*
         * No Timer or Presentation default here any more. Timer bound a
         * session to the slide and only ever changed a label on its
         * thumbnail; Presentation default was saved on the item and read by
         * nothing. Both looked like settings and did nothing on a Sunday.
         */
        // These slides only; the Theme button and the item's menu restyle the whole item.
        { label: tr('Theme'), items: slideThemeItems(target, targets) },
        { sep: true },
        {
          label: many ? trn(count, 'Duplicate {n} slide', 'Duplicate {n} slides') : tr('Duplicate'),
          right: keyLabel('Mod+D'),
          onSelect: () => void duplicateSlides(targets, target)
        },
        {
          label: many ? trn(count, 'Split {n} slide', 'Split {n} slides') : tr('Split'),
          onSelect: () => void splitSlides(targets, target)
        },
        {
          label: many ? trn(sel.length, 'Delete {n} slide', 'Delete {n} slides') : tr('Delete'),
          right: keyLabel(isMac ? 'Mod+Backspace' : 'Delete'),
          danger: true,
          onSelect: () => askDelete(index, target, sel)
        }
      ]
    },
    [
      askDelete,
      copySlides,
      duplicateSlides,
      goToNext,
      groupOptions,
      isSectionKey,
      openEditor,
      setOverlay,
      slideActions,
      slideThemeItems,
      splitSlides,
      updateSlides
    ]
  )

  /** The menu of the space around the slides: of the open item, or of the item of a playlist's deck right-clicked. */
  const gridMenu = useCallback(
    (target: ServiceItem | null, shown: number[]): MenuItemSpec[] => [
      { label: tr('New slide'), onSelect: () => void newSlide(undefined, target) },
      { label: tr('Paste slide'), right: keyLabel('Mod+V'), onSelect: () => void pasteSlides(undefined, target) },
      { label: tr('Insert media'), onSelect: () => setOverlay({ mediaModal: 'media' }) },
      { sep: true },
      {
        label: tr('Select all'),
        right: keyLabel('Mod+A'),
        // Only what the filter shows: the rest is not on screen to select.
        onSelect: () => setSelection(shown)
      }
    ],
    [newSlide, pasteSlides, setOverlay]
  )

  /** Whether `entry` of the running order is the open item, as the store has it now. */
  const isOpenEntry = (entry: number, target: ServiceItem): boolean => {
    const st = useStore.getState()
    const pl = st.playlists.find((p) => p.id === st.activePlaylistId)
    return st.activeItemId === target.id && deckEntry(pl, st.activeItemId, st.activeEntry, st.shownAlone) === entry
  }
  /**
   * Opens `entry` of a playlist's deck with slide `index` selected, unless it
   * is open already, as a click or a key on a card of another item does. True
   * when it was opened. Either way the operator is working in it, and the
   * library's highlight is its row again.
   */
  const openWithSlide = useStableCallback((entry: number, target: ServiceItem, index: number): boolean => {
    if (isOpenEntry(entry, target)) {
      setDeckReading(null)
      return false
    }
    setActiveItem(target.id, entry, 'deck')
    selectSlide(index)
    anchor.current = index
    setSelection([index])
    handOver()
    return true
  })

  /* -------------------------------------------------------- keyboard */

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      /*
       * The item the keys act on, and its selected slides: the open item's, or
       * those of another item of a playlist's deck whose card has the focus.
       * That item is opened first, with the card selected, as a click on the
       * card would have done.
       */
      const away = deckKey(e) ? el.closest<HTMLElement>('[data-section-slide-index]') : null
      const opened = ((): { item: ServiceItem; index: number } | null => {
        if (!away || !playlist) return null
        const entry = Number(away.closest<HTMLElement>('[data-section-entry]')?.dataset.sectionEntry)
        const other = itemById.get(playlist.itemIds[entry] ?? '')
        const index = Number(away.dataset.sectionSlideIndex)
        if (!other || !Number.isInteger(index)) return null
        openWithSlide(entry, other, index)
        return { item: other, index }
      })()
      const on = opened?.item ?? item
      if (!on) return
      const sel = opened ? [opened.index] : selection
      const q = folded(slideFilter.trim())
      const shown = opened ? on.slides.flatMap((sl, i) => (!q || slideMatches(sl, q) ? [i] : [])) : entries.map((en) => en.index)
      /*
       * The slide Enter, E and Ctrl+E act on: the card with focus, else the one
       * selected. Every key is handled here and only here — the card used to
       * open the editor on Enter while the same key, bubbling on, opened Quick
       * edit, so both came up at once. A button inside a card keeps Enter.
       */
      const card = el.closest<HTMLElement>('[data-slide-index]') ?? away
      const focused = card ? Number(card.dataset.slideIndex ?? card.dataset.sectionSlideIndex) : NaN
      const target = Number.isInteger(focused) ? focused : sel.length === 1 ? sel[0] : null
      const onButton = el !== card && el.closest('button, a, select') !== null

      /*
       * Delete, or ⌘⌫ on a Mac, as in Finder: a Mac's own ⌫ is Backspace,
       * which is the previous-slide key, and pressed to delete a selected
       * slide it put the slide before it on the screens instead.
       */
      if ((e.key === 'Delete' || (isMac && e.metaKey && e.key === 'Backspace')) && sel.length > 0) {
        /*
         * Only slides that still exist. A fresh, empty item starts with [0]
         * selected — there being nothing else to select — and Delete on it
         * used to show "Deleted 1 slide." without removing anything.
         */
        const valid = sel.filter((i) => i < on.slides.length)
        if (valid.length > 0) {
          e.preventDefault()
          e.stopPropagation()
          // One slide is removed at once, as the right-click menu's Delete
          // does; several ask first. The key used to always ask, which a
          // single Delete from the menu never did.
          if (valid.length === 1) void removeSlide(on.id, valid[0])
          else setDeleteSlides({ itemId: on.id, indices: valid })
        }
      } else if (e.key === 'Enter' && !mod && target !== null && !onButton) {
        e.preventDefault()
        e.stopPropagation()
        // Enter matches the context menu: Shift+Enter goes live, Enter is the
        // quick text edit. E, or Ctrl+E (⌘E), opens the full editor.
        if (e.shiftKey) void goLiveSlide(on.id, target)
        else setOverlay({ quickEdit: { itemId: on.id, slideIndex: target } })
      } else if (mod && key === 'a') {
        e.preventDefault()
        e.stopPropagation()
        // Only what the filter shows: the rest is not on screen to select.
        setSelection(shown)
      } else if (mod && key === 'c' && sel.length > 0) {
        e.stopPropagation()
        copySlides(sel, on)
      } else if (mod && key === 'd' && sel.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        void duplicateSlides(sel, on)
      } else if (mod && key === 'x' && sel.length > 0) {
        // Edit ▸ Cut: copied, then deleted as Delete does, which asks first.
        e.preventDefault()
        e.stopPropagation()
        copySlides(sel, on)
        setDeleteSlides({ itemId: on.id, indices: sel })
      } else if (mod && key === 'v') {
        e.stopPropagation()
        void pasteSlides(undefined, on)
      } else if (mod && !e.shiftKey && !e.altKey && key === 'r') {
        // ProPresenter's key for Reflow; held here, so it never reaches the window's own Reload.
        e.preventDefault()
        e.stopPropagation()
        openReflowEditor(on.id, target ?? sel[0] ?? 0)
      } else if (
        !e.altKey &&
        !e.shiftKey &&
        target !== null &&
        key === 'e' &&
        /*
         * Ctrl+E (⌘E, or Control+E on a Mac) as ProPresenter's Open Edit Mode,
         * whatever the section keys; E alone unless it is the song's Ending
         * key, left to bubble to the app-wide handler. F2 was the other key
         * until it became Clear Slide, as in ProPresenter (13 Dec).
         */
        (mod || !isSectionKey('e', on))
      ) {
        e.preventDefault()
        e.stopPropagation()
        openEditor(on.id, target)
      }
    },
    [
      copySlides,
      duplicateSlides,
      entries,
      goLiveSlide,
      isSectionKey,
      item,
      itemById,
      openEditor,
      openReflowEditor,
      openWithSlide,
      pasteSlides,
      playlist,
      removeSlide,
      selection,
      setOverlay,
      slideFilter
    ]
  )

  /* ---------------------------------------------------------- render */

  /*
   * The deck's handlers, each one function for the life of the screen.
   *
   * Every card in the grid is memoised, and a new arrow here on each render
   * reached all of them: three hundred thumbnails re-rendered for a click on
   * one. These always run the latest code, so nothing they close over goes
   * stale.
   */
  const goLiveAt = useStableCallback((i: number) => {
    if (item) void goLiveSlide(item.id, i)
  })
  const slideContext = useStableCallback((i: number, e: React.MouseEvent) => {
    if (!item) return
    const kept = selection.includes(i)
    if (!kept) {
      anchor.current = i
      setSelection([i])
      selectSlide(i)
    }
    openAt(e, slideMenu(item, i, kept ? selection : [i]))
  })
  const backgroundContext = useStableCallback((e: React.MouseEvent) => openAt(e, gridMenu(item, entries.map((en) => en.index))))
  const newSlideAtEnd = useStableCallback(() => void newSlide())
  const moveSlideTo = useStableCallback((from: number, to: number) => {
    if (item) void moveSlide(item.id, from, to)
  })
  const clearFilter = useStableCallback(() => setSlideFilter(''))
  const addContentAt = useStableCallback((e: React.MouseEvent) => openAddContent(e))
  /** Media dropped on the deck, or on an item of a playlist's deck, as slides of that item. */
  const dropMediaOn = (assetIds: string[], target: ServiceItem | null): void => {
    // Read when dropped: the screen does not re-render for every media change.
    const byId = new Map(useStore.getState().media.map((a) => [a.id, a]))
    addMediaSlides(assetIds.flatMap((id) => byId.get(id) ?? []), target?.id)
  }
  const dropMedia = useStableCallback((assetIds: string[]) => dropMediaOn(assetIds, item))

  /*
   * A playlist's deck (PlaylistDeck): the same, for whichever item of the
   * running order the card, bar or space is in. Acting on another item than
   * the open one opens it first — the deck's own open, which leaves the scroll
   * where it is — so the toolbar, the keys and the selection follow the
   * operator to it. Acting on the open one brings the library's highlight
   * back to it, from an item the deck was only scrolled to.
   */
  const deckOpen = useStableCallback((entry: number, target: ServiceItem) => {
    if (isOpenEntry(entry, target)) setDeckReading(null)
    else setActiveItem(target.id, entry, 'deck')
  })
  // Scrolled into, an item is highlighted in the library, and that is all: the open item stays the one the operator chose.
  const deckScrolledTo = useStableCallback((entry: number, target: ServiceItem) => {
    setDeckReading(isOpenEntry(entry, target) ? null : entry)
  })
  const deckSelect = useStableCallback((entry: number, target: ServiceItem, index: number, e: React.MouseEvent) => {
    // In another item a click picks that one slide, whatever is held: a selection does not reach across items.
    if (!openWithSlide(entry, target, index)) onSelect(index, e)
  })
  const deckGoLive = useStableCallback((entry: number, target: ServiceItem, index: number) => {
    void goLiveSlide(target.id, index, entry)
  })
  const deckSlideContext = useStableCallback((entry: number, target: ServiceItem, index: number, e: React.MouseEvent) => {
    if (openWithSlide(entry, target, index)) {
      openAt(e, slideMenu(target, index, [index]))
      return
    }
    slideContext(index, e)
  })
  const deckSectionContext = useStableCallback((entry: number, target: ServiceItem, e: React.MouseEvent) => {
    deckOpen(entry, target)
    const q = folded(slideFilter.trim())
    openAt(e, gridMenu(target, target.slides.flatMap((sl, i) => (!q || slideMatches(sl, q) ? [i] : []))))
  })
  const deckItemMenu = useStableCallback((entry: number, target: ServiceItem, e: React.MouseEvent) => {
    // Its menu opened, the item is the one being worked in, as with a right-click beside its slides.
    deckOpen(entry, target)
    // Inside a running order, as in the library's: no Delete from library here (see itemMenuFor).
    const menuItems = itemMenuFor(target, { canDelete: false, ...(playlist ? { at: { playlistId: playlist.id, entries: [entry] } } : {}) })
    if (e.type === 'contextmenu') openAt(e, menuItems)
    else openUnder(e, menuItems)
  })
  const deckMove = useStableCallback((_entry: number, target: ServiceItem, from: number, to: number) => {
    void moveSlide(target.id, from, to)
  })
  const deckDropMedia = useStableCallback((_entry: number, target: ServiceItem, assetIds: string[]) =>
    dropMediaOn(assetIds, target)
  )
  const deckNewSlide = useStableCallback((entry: number, target: ServiceItem) => {
    deckOpen(entry, target)
    void newSlide(undefined, target)
  })
  const deckAddContent = useStableCallback((entry: number, target: ServiceItem, e: React.MouseEvent) => {
    deckOpen(entry, target)
    openAddContent(e)
  })
  const deckHandlers = useMemo(
    (): DeckHandlers => ({
      onOpen: deckOpen,
      onScrolledTo: deckScrolledTo,
      onSelect: deckSelect,
      onGoLive: deckGoLive,
      onSlideContext: deckSlideContext,
      onSectionContext: deckSectionContext,
      onItemMenu: deckItemMenu,
      onMove: deckMove,
      onDropMedia: deckDropMedia,
      onNewSlide: deckNewSlide,
      onAddContent: deckAddContent
    }),
    [
      deckAddContent,
      deckDropMedia,
      deckGoLive,
      deckItemMenu,
      deckMove,
      deckNewSlide,
      deckOpen,
      deckScrolledTo,
      deckSectionContext,
      deckSelect,
      deckSlideContext
    ]
  )
  const selectAt = useStableCallback(onSelect)
  const menuForItem = useStableCallback(itemMenuFor)
  const menuForItems = useStableCallback(itemsMenuFor)
  const askDeleteItems = useStableCallback((targets: ServiceItem[]) => {
    if (targets.length) setDeleteTarget(targets)
  })
  const contentItems = useStableCallback(addContentItems)

  /*
   * The left column as one element for as long as nothing it is given
   * changes, so the library does not re-render with the deck.
   */
  const sidebar = useMemo(
    () => (
      <LibrarySidebar
        onAddContent={addContentAt}
        itemMenuFor={menuForItem}
        itemsMenuFor={menuForItems}
        askDelete={askDeleteItems}
        addContentItems={contentItems}
      />
    ),
    [addContentAt, menuForItem, menuForItems, askDeleteItems, contentItems]
  )

  const stage = (
    <section
      className={s.stage}
      ref={stageRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      aria-label={tr('Slide deck')}
    >
      <div className={s.stageHeader}>
        <div className={s.titleWrap}>
          <span className={s.itemName} title={item?.name}>
            {item?.name ?? tr('No presentation')}
          </span>
          {/* Each whole or not at all: what does not fit the row goes to a line below, out of sight. */}
          <span className={s.itemMeta}>{trn(item?.slides.length ?? 0, '{n} slide', '{n} slides')}</span>
          {playlist && <span className={s.itemMeta}>{tr('· in {name}', { name: playlist.name })}</span>}
        </div>
        <Button onClick={openAddContent}>
          {tr('+ Add content')} <span style={{ color: 'var(--fg-subtle)' }}>▾</span>
        </Button>
        <Button
          title={!slideBuilder.allowed ? slideBuilder.message : aiProvider.ready ? undefined : aiProviderNeeded()}
          onClick={() => setOverlay({ quickImportOpen: 'ai' })}
        >
          {tr('AI slide builder')}
          <LockBadge gate={slideBuilder} />
        </Button>
        <Button disabled={!item} onClick={(e) => openUnder(e, themeItems(item))}>
          {tr('Theme')} <span style={{ color: 'var(--fg-subtle)' }}>▾</span>
        </Button>
        {/* The selected slide, else the first the filter shows, else the selected one it hides. */}
        <Button
          disabled={!item}
          onClick={() => item && openEditor(item.id, selection[0] ?? entries[0]?.index ?? allSelected[0] ?? 0)}
        >
          {tr('Edit slide')}
        </Button>
        <Button
          disabled={!item}
          title={tr('Every slide’s words in one list ({key})', { key: keyLabel('Mod+R') })}
          onClick={() => item && openReflowEditor(item.id, selection[0] ?? entries[0]?.index ?? allSelected[0] ?? 0)}
        >
          {tr('Reflow')}
        </Button>
        <Button
          icon
          variant="subtle"
          title={tr('Presentation options')}
          aria-label={tr('Presentation options')}
          disabled={!item}
          onClick={(e) =>
            item &&
            openUnder(
              e,
              itemMenuFor(item, {
                toolbar: true,
                ...(continuous && playlist ? { at: { playlistId: playlist.id, entries: [openEntry] } } : {})
              })
            )
          }
        >
          ···
        </Button>
      </div>

      <div className={s.toolbar}>
        <InputGroup className={s.slideFilter}>
          <SearchIcon size={12} color="var(--fg-subtle)" />
          <input
            value={slideFilter}
            placeholder={tr('Filter slides')}
            aria-label={tr('Filter slides')}
            onChange={(e) => setSlideFilter(e.target.value)}
          />
          {slideFilter && (
            <button
              type="button"
              className={s.iconX}
              title={tr('Clear filter')}
              aria-label={tr('Clear slide filter')}
              onClick={() => setSlideFilter('')}
            >
              ×
            </button>
          )}
        </InputGroup>
        <span className="spacer" />
        <Button
          disabled={!item || item.slides.length === 0}
          title={tr('Go to next timer')}
          aria-label={nextTime ? tr('Go to next: {time}', { time: nextTime }) : tr('Go to next')}
          onClick={(e) => item && openUnder(e, goToNext.itemEntries(item), 200)}
        >
          <ClockIcon />
          <span className={s.toolWords}>{nextTime ? tr('Go to next:') : tr('Go to next')}</span>
          {nextTime}
          <span style={{ color: 'var(--fg-subtle)' }}>▾</span>
        </Button>
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'grid', label: tr('Grid') },
            { value: 'list', label: tr('List') }
          ]}
        />
        <span className={cx(s.sizeLabel, s.toolWords)}>{tr('Size')}</span>
        <SizeSlider deck={deckRef} />
      </div>

      {/*
        The deck and the media dock share the space below the toolbar, split by
        a handle the operator drags upward for more media. The ternary yields
        exactly one node either way, which is what the panel group requires.
      */}
      <PanelGroup
        id="serviceStage"
        direction="vertical"
        panels={STAGE_PANELS}
        initialSizes={stagePanels.initialSizes}
        onSizes={stagePanels.onSizes}
      >
        {item && continuous && playlist ? (
          <PlaylistDeck
            // Another running order is another deck, placed at its open item rather than scrolled there from this one.
            key={playlist.id}
            playlist={playlist}
            itemById={itemById}
            filter={folded(slideFilter.trim())}
            view={view}
            thumbWidth={thumbWidth}
            openEntry={openEntry}
            reading={deckReading}
            selection={selection}
            live={deckLive}
            held={deckHeld}
            heldWhy={heldWhy}
            groupColorOf={groupColorOf}
            reveal={deckReveal}
            handlers={deckHandlers}
            onBackgroundContext={backgroundContext}
            onClearFilter={clearFilter}
            deckRef={deckRef}
          />
        ) : item ? (
          <SlideGrid
          item={item}
          entries={entries}
          view={view}
          thumbWidth={thumbWidth}
          selection={selection}
          liveIndex={liveIndex}
          heldIndex={heldIndex}
          heldWhy={heldWhy}
          filtering={slideFilter.trim().length > 0}
          groupColorOf={groupColorOf}
          onSelect={selectAt}
          onGoLive={goLiveAt}
          onSlideContext={slideContext}
          onBackgroundContext={backgroundContext}
          onNewSlide={newSlideAtEnd}
          onMove={moveSlideTo}
          onClearFilter={clearFilter}
          onAddContent={addContentAt}
          onDropMedia={dropMedia}
          deckRef={deckRef}
          />
        ) : (
          <div className={s.stageEmpty}>
          <Empty dashed>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <p style={{ margin: 0, maxWidth: 380, lineHeight: 1.6 }} className="pretty">
                {items.length === 0 ? tr('Your library is empty') : tr('No presentation selected')}
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="primary" size="md" onClick={openAddContent}>
                  {tr('+ Add content')}
                </Button>
                {offered && (
                  <Button size="md" onClick={() => setActiveItem(offered.item.id, offered.at)}>
                    {tr('Open “{name}”', { name: offered.item.name })}
                  </Button>
                )}
              </div>
            </div>
          </Empty>
          </div>
        )}

        <MediaDock />
      </PanelGroup>
    </section>
  )

  return (
    <>
      <PanelGroup
        id="service"
        panels={PANELS}
        initialSizes={initialSizes}
        onSizes={onSizes}
        className={s.screen}
      >
        {/*
          The library and playlists, with the items under them. The transcript
          is on the Bible screen; what the room asks the desk for stays here
          too, under the library, while there is any (HeardRail). It was in the
          transcript, and went with it.
        */}
        <div className={s.libraryColumn}>
          {sidebar}
          <HeardRail />
        </div>
        {stage}
        <RightRail className={s.rail} />
      </PanelGroup>

      <PromptDialog
        open={renameTarget !== null}
        title={tr('Rename presentation')}
        label={tr('Name')}
        defaultValue={renameTarget?.name ?? ''}
        confirmLabel={tr('Rename')}
        onSubmit={(value) => {
          if (renameTarget) void updateItem(renameTarget.id, (it) => ({ ...it, name: value }))
        }}
        onClose={() => setRenameTarget(null)}
      />

      <SizeDialog
        open={sizeTarget !== null}
        value={sizeOf(sizeTarget?.[0])}
        onSubmit={(size) => sizeTarget && resizeItems(sizeTarget, size)}
        onClose={() => setSizeTarget(null)}
      />

      <PromptDialog
        open={renamingSlide !== undefined}
        title={tr('Rename slide')}
        label={tr('Slide name')}
        defaultValue={renamingSlide?.title ?? ''}
        placeholder={shownName(renamingSlide?.group ?? '') || (slideRename !== null ? tr('Slide {n}', { n: slideRename + 1 }) : '')}
        confirmLabel={tr('Rename')}
        allowEmpty
        onSubmit={(value) => {
          const at = slideRename
          // Cleared, it is named by its group or its number again.
          if (item && at !== null) void updateSlide(item.id, at, (sl) => ({ ...sl, title: value || undefined }))
        }}
        onClose={() => setSlideRename(null)}
      />

      <DestinationDialog
        open={placing !== null}
        title={placing?.title ?? ''}
        what={placing?.what ?? ''}
        confirmLabel={tr('Continue')}
        onConfirm={(destination) => {
          const pending = placing
          if (pending) void pending.run(destination)
        }}
        onClose={() => setPlacing(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        danger
        title={
          deleteTarget?.length === 1
            ? tr('Delete “{name}” from the library?', { name: deleteTarget[0]!.name })
            : trn(deleteTarget?.length ?? 0, 'Delete {n} presentation from the library?', 'Delete {n} presentations from the library?')
        }
        confirmLabel={tr('Delete')}
        message={deleteMessage}
        onConfirm={() => {
          if (deleteTarget?.length === 1) void deleteItem(deleteTarget[0].id)
          else if (deleteTarget?.length) void deleteItems(deleteTarget.map((t) => t.id))
        }}
        onClose={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={deleteSlides !== null}
        danger
        title={trn(deleteSlides?.indices.length ?? 0, 'Delete {n} slide?', 'Delete {n} slides?')}
        confirmLabel={tr('Delete')}
        onConfirm={() => void confirmDeleteSlides()}
        onClose={() => setDeleteSlides(null)}
      />

      {slideActions.dialogs}
      {goToNext.dialogs}
      {menu}
    </>
  )
}
