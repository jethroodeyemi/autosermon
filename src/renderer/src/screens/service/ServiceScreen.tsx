/**
 * Service — the live-production workspace.
 *
 * Three resizable panes: the running order on the left, the slide deck in the
 * middle, and the program preview plus live transcription on the right. This
 * file owns the stage chrome (header, toolbar, footer), multi-selection, the
 * clipboard and every menu the design specifies for slides and service items;
 * the panes themselves live in their own components.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ItemKind, MediaAsset, ServiceItem, Slide, Theme } from '@shared/types'
import { PRESET_BACKGROUNDS, gradientBg, textSlide } from '@shared/defaults'
import { useAiEntitlement, useEntitlement } from '@/hooks/useEntitlement'
import { LockBadge } from '@/components/Locked'
import { AI_PROVIDER_NEEDED } from '@/components/AiProviderNeeded'
import { useAiProvider } from '@/hooks/useAiProvider'
import { useStore } from '@/store'
import { groupColor as GROUP_COLORS } from '@/theme/tokens'
import { liveSlideIndex, programSlideIndex } from '@/lib/live'
import { slideThemeId, themeItemSlide } from '@/lib/theme'
import { PanelGroup, useLocalPanelSizes, type PanelSpec } from '@/components/layout/Panels'
import {
  Badge,
  Button,
  ConfirmDialog,
  Dot,
  Empty,
  InputGroup,
  Modal,
  PromptDialog,
  SearchIcon,
  Segmented,
  Spinner,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { DestinationDialog, type Destination } from '@/overlays/DestinationDialog'
import { slideForAsset } from '@/components/media/shared'
import { MediaDock } from './MediaDock'
import { LibrarySidebar } from './LibrarySidebar'
import { TranscriptColumn } from './TranscriptColumn'
import { RAIL_PANEL, RightRail, useRailPanelSizes } from './RightRail'
import { SlideGrid, type SlideEntry } from './SlideGrid'
import { cloneSlide, slideText } from './SlideCard'
import { useStableCallback } from '@/lib/useStableCallback'
import { useSlideActionMenu } from './slideActions'
import { withActions } from '@shared/slide-actions'
import s from './service.module.css'
import { isMac, keyLabel } from '@/lib/chord'
import { sectionTarget } from '@/lib/sections'

const PANELS: PanelSpec[] = [
  { id: 'sidebar', defaultSize: 272, minSize: 200, maxSize: 420 },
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
  /*
   * The ceiling is deliberately well under the smallest supported window.
   * Panels clamp to pixels and never consult the container, so a taller
   * maximum would let the dock swallow the deck entirely at 1180x700 and
   * leave the operator with no slides and no obvious way back.
   */
  { id: 'mediaDock', defaultSize: 190, minSize: 96, maxSize: 380 }
]
const STAGE_PANEL_IDS = STAGE_PANELS.map((p) => p.id)

const QUICK_OUTPUTS = 'Quick outputs'

/** The colours the importers give a presentation and a song. */
const PRESENTATION_COLOR = '#8b9cf5'
const SONG_COLOR = '#e0407a'

/** Song files the importers read as songs; see importers.ts. */
const SONG_FILES = { name: 'Song files', extensions: ['txt', 'md', 'xml', 'pro', 'pro6', 'pro5', 'pdf', 'docx'] }

/** The two kinds an operator moves an item between; the rest are made by what imports them. */
const ITEM_TYPES: Array<{ kind: ItemKind; label: string }> = [
  { kind: 'song', label: 'Song' },
  { kind: 'presentation', label: 'Presentation' }
]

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

export const ServiceScreen: React.FC = () => {
  const slideBuilder = useAiEntitlement()
  const aiProvider = useAiProvider()
  /* ------------------------------------------------------------ store */
  /*
   * The settings this screen reads, section by section. The screen sits over
   * the whole deck, so subscribing to all of them re-rendered three hundred
   * thumbnails for a change to anything — a panel dragged on another screen.
   */
  const panels = useStore((st) => st.settings?.panels)
  const songs = useStore((st) => st.settings?.songs)
  const defaultThemeId = useStore((st) => st.settings?.ui.defaultThemeId ?? null)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const items = useStore((st) => st.items)
  const playlists = useStore((st) => st.playlists)
  const themes = useStore((st) => st.themes)
  const activeItemId = useStore((st) => st.activeItemId)
  const activePlaylistId = useStore((st) => st.activePlaylistId)
  const selectedSlideIndex = useStore((st) => st.selectedSlideIndex)
  const selectSlide = useStore((st) => st.selectSlide)
  const view = useStore((st) => st.view)
  const setView = useStore((st) => st.setView)
  const thumbWidth = useStore((st) => st.thumbWidth)
  const setThumbWidth = useStore((st) => st.setThumbWidth)
  const saveThumbWidth = useStore((st) => st.saveThumbWidth)
  const slideFilter = useStore((st) => st.slideFilter)
  const setSlideFilter = useStore((st) => st.setSlideFilter)
  const setOverlay = useStore((st) => st.setOverlay)
  const openEditor = useStore((st) => st.openEditor)
  const setScreen = useStore((st) => st.setScreen)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const setActiveItem = useStore((st) => st.setActiveItem)
  const createItem = useStore((st) => st.createItem)
  const updateItem = useStore((st) => st.updateItem)
  const savePlaylist = useStore((st) => st.savePlaylist)
  const deleteItem = useStore((st) => st.deleteItem)
  const addSlides = useStore((st) => st.addSlides)
  const addNewSlides = useStore((st) => st.addNewSlides)
  const updateSlide = useStore((st) => st.updateSlide)
  const updateSlides = useStore((st) => st.updateSlides)
  const removeSlide = useStore((st) => st.removeSlide)
  const moveSlide = useStore((st) => st.moveSlide)
  const applyTheme = useStore((st) => st.applyTheme)
  const goLiveSlide = useStore((st) => st.goLiveSlide)
  const setAudience = useStore((st) => st.setAudience)
  const refreshLibrary = useStore((st) => st.refreshLibrary)
  const setActivePlaylist = useStore((st) => st.setActivePlaylist)

  const { menu, openAt, openUnder } = useMenu()
  const slideActions = useSlideActionMenu()
  const { push } = useToast()
  const { initialSizes, onSizes } = useRailPanelSizes('service', PANEL_IDS)
  // Its own group id, so the dock's height is remembered apart from the
  // sidebar and rail widths.
  const stagePanels = useLocalPanelSizes('serviceStage', panels, savePanelSizes, STAGE_PANEL_IDS)

  const item = items.find((i) => i.id === activeItemId) ?? null
  const playlist = playlists.find((p) => p.id === activePlaylistId) ?? null

  /* ------------------------------------------------------- selection */
  const [selection, setSelection] = useState<number[]>([0])
  const anchor = useRef<number>(0)
  const stageRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSelection([0])
    anchor.current = 0
  }, [activeItemId])

  useEffect(() => {
    // Keep in step when something else (hotkeys, the assistant) moves the caret.
    setSelection((cur) => (cur.length === 1 && cur[0] === selectedSlideIndex ? cur : [selectedSlideIndex]))
    anchor.current = selectedSlideIndex
  }, [selectedSlideIndex])

  const onSelect = useCallback(
    (index: number, e: React.MouseEvent) => {
      if (e.shiftKey) {
        const from = Math.min(anchor.current, index)
        const to = Math.max(anchor.current, index)
        const range: number[] = []
        for (let i = from; i <= to; i += 1) range.push(i)
        setSelection(range)
        return
      }
      if (e.metaKey || e.ctrlKey) {
        setSelection((cur) => (cur.includes(index) ? cur.filter((i) => i !== index) : [...cur, index].sort((a, b) => a - b)))
        anchor.current = index
        return
      }
      anchor.current = index
      setSelection([index])
      selectSlide(index)
    },
    [selectSlide]
  )

  /* ------------------------------------------------------- filtering */
  const entries: SlideEntry[] = useMemo(() => {
    if (!item) return []
    const q = slideFilter.trim().toLowerCase()
    const all = item.slides.map((slide, index) => ({ slide, index }))
    if (!q) return all
    return all.filter(
      ({ slide }) =>
        slideText(slide).toLowerCase().includes(q) ||
        (slide.title ?? '').toLowerCase().includes(q) ||
        (slide.group ?? '').toLowerCase().includes(q)
    )
  }, [item, slideFilter])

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
  const liveIndex = useStore((st) => liveSlideIndex(st.program, itemId))
  // In the program but not on the wall: the output is off, or blacked out.
  const heldIndex = useStore((st) =>
    liveSlideIndex(st.program, itemId) === null ? programSlideIndex(st.program, itemId) : null
  )
  const heldWhy = useStore((st) => (st.program.blackout ? 'blacked out' : 'the output is off'))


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
  const [deleteTarget, setDeleteTarget] = useState<ServiceItem | null>(null)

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
    kind?: ItemKind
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
    if (!deleteTarget) return ''
    const slides = deleteTarget.slides.length
    const using = playlists.filter((p) => p.itemIds.includes(deleteTarget.id))
    const also =
      using.length > 0
        ? ` Also removed from ${using.length} playlist${using.length === 1 ? '' : 's'}: ${using
            .map((p) => p.name)
            .join(', ')}.`
        : ''
    return `Delete “${deleteTarget.name}” and its ${slides} slide${slides === 1 ? '' : 's'}?${also}`
  }, [deleteTarget, playlists])
  const [deleteSlides, setDeleteSlides] = useState<number[] | null>(null)

  /* ---------------------------------------------------- slide actions */

  const newSlide = useCallback(
    async (at?: number): Promise<void> => {
      if (!item) return
      // The preset only shows in an item with no theme; a themed item's own look replaces it.
      const slide = textSlide('New slide', {
        background: gradientBg(PRESET_BACKGROUNDS[item.slides.length % PRESET_BACKGROUNDS.length])
      })
      await addNewSlides(item.id, [slide], at)
      const index = at ?? item.slides.length
      setSelection([index])
      anchor.current = index
      selectSlide(index)
      stageRef.current?.focus()
    },
    [addNewSlides, item, selectSlide]
  )

  const copySlides = useCallback(
    (indices: number[]) => {
      if (!item) return
      const picked = indices.map((i) => item.slides[i]).filter(Boolean)
      if (picked.length === 0) return
      copySlideObjects(picked)
      push('info', picked.length === 1 ? 'Slide copied.' : `${picked.length} slides copied.`)
    },
    [item, push]
  )

  const pasteSlides = useCallback(
    async (at?: number): Promise<void> => {
      if (!item) return
      const text = clipboardText(await window.autosermon['system:clipboardRead']())
      /*
       * Copied slides win only while the clipboard still holds what they wrote.
       * Text copied from anywhere else since is what was meant, and used to be
       * ignored for the slides copied minutes before.
       */
      if (slideClipboard.length && text === slideClipboardText) {
        await addSlides(item.id, slideClipboard.map(cloneSlide), at)
        push('success', `Pasted ${slideClipboard.length} slide${slideClipboard.length === 1 ? '' : 's'}.`)
        return
      }
      if (!text) {
        push('info', 'Nothing to paste.')
        return
      }
      // Copied slides keep their look; plain text becomes a new slide of this item.
      await addNewSlides(item.id, [textSlide(text)], at)
      push('success', 'Pasted as a new slide.')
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
    async (indices: number[]): Promise<void> => {
      if (!item) return
      const ordered = [...new Set(indices)].sort((a, b) => a - b)
      const copies = ordered.map((i) => item.slides[i]).filter(Boolean).map((sl) => cloneSlide(sl))
      if (copies.length === 0) return

      const at = ordered[ordered.length - 1] + 1
      await addSlides(item.id, copies, at)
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
    async (indices: number[]): Promise<void> => {
      if (!item) return
      const ordered = [...new Set(indices)].sort((a, b) => b - a)
      let split = 0
      let produced = 0

      await updateItem(item.id, (it) => {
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
        push('info', 'Nothing to split.')
        return
      }
      push('success', `Split ${split} slide${split === 1 ? '' : 's'} into ${produced}.`)
    },
    [item, push, updateItem]
  )

  const addToQuickOutputs = useCallback(
    async (index: number): Promise<void> => {
      const slide = item?.slides[index]
      if (!slide) return
      const existing = items.find((i) => i.name === QUICK_OUTPUTS)
      /*
       * A library-only container: not filed into whatever running order is
       * open, and not switched to on the deck. The first use of this used to
       * do both, so sending a slide to quick outputs mid-service silently
       * added the container to that Sunday's order and moved the deck to it.
       */
      const target =
        existing ??
        (await createItem(
          { name: QUICK_OUTPUTS, kind: 'assets', color: '#f0a24b', playlistId: null },
          { activate: false }
        ))
      await addSlides(target.id, [cloneSlide(slide)])
      push('success', `Added to “${QUICK_OUTPUTS}”.`)
    },
    [addSlides, createItem, item, items, push]
  )

  const confirmDeleteSlides = useCallback(async (): Promise<void> => {
    if (!item || !deleteSlides) return
    const doomed = new Set(deleteSlides)
    await updateItem(item.id, (it) => ({ ...it, slides: it.slides.filter((_, i) => !doomed.has(i)) }))
    const next = Math.max(0, Math.min(...deleteSlides) - 1)
    setSelection([next])
    anchor.current = next
    selectSlide(next)
    push('success', `Deleted ${doomed.size} slide${doomed.size === 1 ? '' : 's'}.`)
  }, [deleteSlides, item, push, selectSlide, updateItem])

  const askDelete = useCallback(
    (index: number) => {
      const indices = selection.length > 1 && selection.includes(index) ? selection : [index]
      if (indices.length === 1) {
        if (!item) return
        void removeSlide(item.id, indices[0])
        return
      }
      setDeleteSlides(indices)
    },
    [item, removeSlide, selection]
  )

  /* ----------------------------------------------------------- menus */

  /**
   * A Theme submenu: the themes ticked "Show in menus" in Settings → Themes,
   * and the one ticked here even if it is not, so the tick still says what it
   * is. The theme new items start with is tagged. Built-ins used to read
   * "(default)", every one of them, which said nothing about which was.
   */
  const themeRows = useCallback(
    (ticked: string | null, pick: (t: Theme) => void): MenuItemSpec[] => {
      const shown = themes.filter((t) => t.active || t.id === ticked)
      const rows: MenuItemSpec[] = shown.length
        ? shown.map((t: Theme) => ({
            label:
              t.id === defaultThemeId ? (
                <>
                  {t.name} <Badge title="New items start with this theme">Default</Badge>
                </>
              ) : (
                t.name
              ),
            checked: ticked === t.id,
            onSelect: () => pick(t)
          }))
        : [{ label: 'No themes yet', disabled: true }]
      return [...rows, { sep: true }, { label: 'Manage themes…', onSelect: () => setSettingsPage('themes') }]
    },
    [defaultThemeId, setSettingsPage, themes]
  )

  /** The whole item: every slide, and the theme recorded on it. */
  const themeItems = useCallback(
    (target: ServiceItem | null): MenuItemSpec[] =>
      themeRows(target?.themeId ?? null, (t) => {
        if (!target) return
        void applyTheme(target.id, t.id).then(() => push('success', `Applied “${t.name}”.`))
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
            indices.length === 1 ? `Applied “${t.name}” to the slide.` : `Applied “${t.name}” to ${indices.length} slides.`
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
        push('error', `Could not export images. ${err instanceof Error ? err.message : ''}`.trim())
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
        push('error', `Could not export “${target.name}”. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push]
  )

  /**
   * A media file becomes a slide on the open item.
   *
   * Double-clicking a tile in the dock, or its "Add as slide" entry, both land
   * here. With nothing open there is nothing to add to, so it says so rather
   * than inventing an item behind the operator's back — see DestinationDialog
   * for why that guess is the wrong one.
   */
  /** A slide per asset, in the order given: a dock tile, or the dock's selection. */
  const addMediaSlides = useCallback(
    (assets: MediaAsset[]) => {
      if (assets.length === 0) return
      if (!item) {
        push('warn', 'Open a service item first.')
        return
      }
      void addSlides(item.id, assets.map(slideForAsset))
      push('success', assets.length === 1 ? `“${assets[0].name}” added as a slide.` : `Added ${assets.length} slides.`)
    },
    [addSlides, item, push]
  )

  const itemMenuFor = useCallback(
    (target: ServiceItem, opts?: { canDelete?: boolean }): MenuItemSpec[] => [
      {
        label: 'Copy slides',
        onSelect: () => {
          copySlideObjects(target.slides)
          push('info', `${target.slides.length} slides copied.`)
        }
      },
      { label: 'Download slide images', onSelect: () => void downloadImages(target) },
      // One item as a .asitem file. File → Export… exports the open playlist instead.
      { label: 'Export…', onSelect: () => void exportItem(target) },
      { label: 'Edit service item', onSelect: () => openEditor(target.id, 0) },
      { label: 'Edit name', onSelect: () => setRenameTarget(target) },
      /*
       * Song or presentation, changed after the fact.
       *
       * Only a song is followed while the service runs, and before this the
       * kind was fixed by whatever made the item — so lyrics pasted through
       * Quick import were a presentation for good, and nothing said so.
       */
      {
        label: 'Type',
        items: ITEM_TYPES.map((t) => ({
          label: t.label,
          checked: target.kind === t.kind,
          onSelect: () => {
            if (target.kind === t.kind) return
            void updateItem(target.id, (it) => ({ ...it, kind: t.kind })).then(() =>
              push('success', `“${target.name}” is now a ${t.label.toLowerCase()}.`)
            )
          }
        }))
      },
      { label: 'Theme', items: themeItems(target) },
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
            { label: 'Delete from library', danger: true, onSelect: () => setDeleteTarget(target) }
          ]),
    ],
    [downloadImages, exportItem, openEditor, push, themeItems, updateItem]
  )

  /**
   * Imports files, then files what came back where the operator said.
   *
   * The importer writes the items in the main process, which cannot know
   * which folder this church wanted them in — so everything landed by kind
   * and the operator went looking. Now the answer is taken first and applied
   * to whatever the import produced.
   */
  const importDocuments = useCallback(
    async (destination?: Destination, only?: { name: string; extensions: string[] }, kind?: ItemKind): Promise<void> => {
      try {
        // A kind of file asked for by name gets a picker showing only that kind.
        let paths: string[] | undefined
        if (only) {
          const picked = await window.autosermon['doc:openDialog']([only], true)
          if (picked.canceled || picked.paths.length === 0) return
          paths = picked.paths
        }
        // The import says what went wrong itself, in a toast of its own.
        const res = await window.autosermon['doc:import'](paths)
        if (!res.ok) return
        // The new items first: updateItem skips one it has not loaded, so filing
        // before this left every import in its default folder.
        await refreshLibrary()
        /*
         * Song files are songs. A lyrics file without section labels is read as
         * a presentation, and only a song is followed while the service runs.
         */
        if (kind === 'song') {
          for (const id of res.created.items) {
            await updateItem(id, (it) =>
              it.kind === 'song' ? it : { ...it, kind: 'song', color: it.color === PRESENTATION_COLOR ? SONG_COLOR : it.color }
            )
          }
        }
        if (destination) {
          for (const id of res.created.items) {
            await updateItem(id, (it) => ({ ...it, folderId: destination.folderId }))
          }
          if (destination.playlistId) {
            const pl = useStore.getState().playlists.find((p) => p.id === destination.playlistId)
            if (pl) {
              const fresh = res.created.items.filter((id) => !pl.itemIds.includes(id))
              if (fresh.length) await savePlaylist({ ...pl, itemIds: [...pl.itemIds, ...fresh] })
            }
          }
        }
        // The import already said what it made; a second toast here repeated it.
        if (res.created.items[0]) setActiveItem(res.created.items[0])
      } catch (err) {
        push('error', `Import failed. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push, refreshLibrary, savePlaylist, setActiveItem, updateItem]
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
      await refreshLibrary()
      if (!res.ok) {
        const [why] = res.warnings
        if (why && why !== 'Cancelled') push('error', why)
        return
      }
      // Land the operator in the first service that was read, ready to run it.
      const playlist = res.created.playlists[0]
      if (playlist) setActivePlaylist(playlist)
    } catch (err) {
      push('error', `That service could not be imported. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }, [push, refreshLibrary, setActivePlaylist])

  /** Asks where imported files go, then runs the import. */
  const askThenImport = useCallback(
    (kind: ItemKind, only?: { name: string; extensions: string[] }) =>
      setPlacing({
        title: 'Import into',
        what: 'Imported',
        kind,
        run: (destination) => importDocuments(destination, only, kind)
      }),
    [importDocuments]
  )

  /*
   * The web display is a Standard feature: the Display page and the program panel
   * both check, and the page itself is refused below the plan, so starting the
   * server here only opened a browser tab onto a refusal. And the main handler
   * answers a refused port with running: false rather than throwing, which this
   * announced as success.
   */
  const webGate = useEntitlement('webOutput')
  const startWebDisplay = useCallback(async (): Promise<void> => {
    if (!webGate.allowed) {
      push('info', webGate.message)
      return
    }
    try {
      const status = await window.autosermon['server:start']()
      if (!status.running) {
        push('error', 'Live slides could not start. Check the port in Settings → Network.')
        return
      }
      push(
        'success',
        status.displayUrl ? `Live slides available at ${status.displayUrl}` : 'Live slides started.'
      )
      if (status.displayUrl) void window.autosermon['app:openExternal'](status.displayUrl)
    } catch (err) {
      push('error', `Could not start live slides. ${err instanceof Error ? err.message : ''}`.trim())
    }
  }, [push, webGate])

  const [networkOpen, setNetworkOpen] = useState(false)
  const [networkBusy, setNetworkBusy] = useState(false)
  const [networkError, setNetworkError] = useState<string | null>(null)
  const [networkSources, setNetworkSources] = useState<Array<{ name: string; url: string }>>([])

  const scanNetwork = useCallback(async (): Promise<void> => {
    setNetworkBusy(true)
    setNetworkError(null)
    try {
      setNetworkSources(await window.autosermon['server:scan']())
    } catch (err) {
      setNetworkSources([])
      setNetworkError(err instanceof Error ? err.message : 'The network could not be reached.')
    } finally {
      setNetworkBusy(false)
    }
  }, [])

  const openNetwork = useCallback(() => {
    setNetworkOpen(true)
    void scanNetwork()
  }, [scanNetwork])

  const newPresentation = useCallback(
    () =>
      setPlacing({
        title: 'New presentation',
        what: 'Untitled item',
        kind: 'presentation',
        run: async (d) => {
          const made = await createItem({
            name: d.newItemName,
            kind: 'presentation',
            folderId: d.folderId,
            playlistId: d.playlistId,
            slides: [textSlide('Click to add text')]
          })
          setActiveItem(made.id)
        }
      }),
    [createItem, setActiveItem]
  )

  // File ▸ New item in the menu bar, the same as a blank presentation here.
  const menuRequest = useStore((st) => st.menuRequest)
  useEffect(() => {
    if (menuRequest !== 'item:new') return
    setOverlay({ menuRequest: null })
    newPresentation()
  }, [menuRequest, newPresentation, setOverlay])

  /*
   * One entry per thing it does. Three song entries used to open the same
   * file picker, and Quick import sat here twice under two names.
   */
  const addContentItems = useCallback(
    (): MenuItemSpec[] => [
      { label: 'New song', onSelect: () => setOverlay({ quickImportOpen: 'song' }) },
      { label: 'New presentation', onSelect: newPresentation },
      { label: 'Quick import', right: keyLabel('Shift+I'), onSelect: () => setOverlay({ quickImportOpen: true }) },
      { sep: true },
      {
        label: 'Import a service…',
        onSelect: () => void importService()
      },
      {
        label: 'PowerPoint…',
        onSelect: () =>
          askThenImport('presentation', { name: 'PowerPoint', extensions: ['pptx', 'ppsx', 'ppt', 'pps'] })
      },
      { label: 'Song files…', onSelect: () => askThenImport('song', SONG_FILES) },
      { sep: true },
      { label: 'Media', onSelect: () => setOverlay({ mediaModal: 'media' }) },
      { label: 'Bible verse', onSelect: () => setScreen('verses') },
      { label: 'Live slides', onSelect: () => void startWebDisplay() },
      { label: 'From network', onSelect: openNetwork }
    ],
    [askThenImport, importService, newPresentation, openNetwork, setOverlay, setScreen, startWebDisplay]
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
    (key: string): boolean => sectionTarget(songs, item, { key, ctrlKey: false, metaKey: false, altKey: false }) !== null,
    [item, songs]
  )

  const groupOptions = useMemo(
    () =>
      songs?.groups.map((g) => ({ name: g.name, color: g.color })) ??
      Object.entries(GROUP_COLORS).map(([name, color]) => ({ name, color })),
    [songs?.groups]
  )

  const slideMenu = useCallback(
    (index: number): MenuItemSpec[] => {
      if (!item) return []
      const slide = item.slides[index]
      if (!slide) return []
      const many = selection.length > 1 && selection.includes(index)
      /**
       * Every action below acts on the whole selection when the right-click
       * landed inside it. Operating on the clicked slide alone silently
       * ignored the other selected slides, which looked like the menu had
       * simply not worked.
       */
      const targets = many ? selection : [index]
      const count = targets.length
      const forEach = (mutate: (s: Slide) => Slide): void => {
        void updateSlides(item.id, targets, mutate)
      }
      return [
        {
          label: 'Quick edit',
          right: '↵',
          // Text only, in place. The full editor is a separate item below so
          // the fast path stays fast — see QuickEditModal.
          onSelect: () => setOverlay({ quickEdit: { itemId: item.id, slideIndex: index } })
        },
        // E belongs to a song's Ending while section keys are on; F2 always opens the editor.
        { label: 'Edit slide', right: isSectionKey('e') ? 'F2' : 'E', onSelect: () => openEditor(item.id, index) },
        { label: 'Go live', right: keyLabel('Shift+Enter'), onSelect: () => void goLiveSlide(item.id, index) },
        { label: many ? `Copy ${selection.length} slides` : 'Copy slide', right: keyLabel('Mod+C'), onSelect: () => copySlides(many ? selection : [index]) },
        { label: 'Add to quick outputs', onSelect: () => void addToQuickOutputs(index) },
        { sep: true },
        // What the slides do as they go live, as ProPresenter's Add Action and Add Media Action.
        ...slideActions.entries(item, targets),
        { sep: true },
        {
          label: many ? `Group ${count} slides` : 'Group',
          items: [
            {
              label: 'Ungroup',
              onSelect: () => forEach((sl) => ({ ...sl, group: undefined }))
            },
            ...groupOptions.map((g) => ({
              label: g.name,
              dot: g.color,
              // With a mixed selection the tick means "all of them", not "one".
              checked: targets.every((i) => item.slides[i]?.group === g.name),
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
        { label: 'Theme', items: slideThemeItems(item, targets) },
        { sep: true },
        {
          label: many ? `Duplicate ${count} slides` : 'Duplicate',
          right: keyLabel('Mod+D'),
          onSelect: () => void duplicateSlides(targets)
        },
        {
          label: many ? `Split ${count} slides` : 'Split',
          onSelect: () => void splitSlides(targets)
        },
        {
          label: many ? `Delete ${selection.length} slides` : 'Delete',
          right: isMac ? keyLabel('Mod+Backspace') : 'Delete',
          danger: true,
          onSelect: () => askDelete(index)
        }
      ]
    },
    [
      addToQuickOutputs,
      askDelete,
      copySlides,
      duplicateSlides,
      goLiveSlide,
      groupOptions,
      isSectionKey,
      item,
      openEditor,
      selection,
      setOverlay,
      slideActions,
      slideThemeItems,
      splitSlides,
      updateSlides
    ]
  )

  const gridMenu = useCallback(
    (): MenuItemSpec[] => [
      { label: 'New slide', onSelect: () => void newSlide() },
      { label: 'Paste slide', right: keyLabel('Mod+V'), onSelect: () => void pasteSlides() },
      { label: 'Insert media', onSelect: () => setOverlay({ mediaModal: 'media' }) },
      { sep: true },
      {
        label: 'Select all',
        right: keyLabel('Mod+A'),
        // Only what the filter shows: the rest is not on screen to select.
        onSelect: () => setSelection(entries.map((en) => en.index))
      }
    ],
    [entries, item, newSlide, pasteSlides, setOverlay]
  )

  /* -------------------------------------------------------- keyboard */

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return
      /*
       * The media dock lives inside this section, so its tiles are focusable
       * children of the deck's key handler. Without this, Delete on a media
       * tile opened the "delete these slides" dialog for the deck above it,
       * and Space sent the next slide live from a panel that has no slides.
       */
      if (el.closest('[data-media-dock]')) return
      if (!item) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      /*
       * The slide Enter, E and F2 act on: the card with focus, else the one
       * selected. Every key is handled here and only here — the card used to
       * open the editor on Enter while the same key, bubbling on, opened Quick
       * edit, so both came up at once. A button inside a card keeps Enter.
       */
      const card = el.closest<HTMLElement>('[data-slide-index]')
      const focused = card ? Number(card.dataset.slideIndex) : NaN
      const target = Number.isInteger(focused) ? focused : selection.length === 1 ? selection[0] : null
      const onButton = el !== card && el.closest('button, a, select') !== null

      /*
       * Delete, or ⌘⌫ on a Mac, as in Finder: a Mac's own ⌫ is Backspace,
       * which is the previous-slide key, and pressed to delete a selected
       * slide it put the slide before it on the screens instead.
       */
      if ((e.key === 'Delete' || (isMac && e.metaKey && e.key === 'Backspace')) && selection.length > 0) {
        /*
         * Only slides that still exist. A fresh, empty item starts with [0]
         * selected — there being nothing else to select — and Delete on it
         * used to show "Deleted 1 slide." without removing anything.
         */
        const valid = selection.filter((i) => i < item.slides.length)
        if (valid.length > 0) {
          e.preventDefault()
          e.stopPropagation()
          // One slide is removed at once, as the right-click menu's Delete
          // does; several ask first. The key used to always ask, which a
          // single Delete from the menu never did.
          if (valid.length === 1) void removeSlide(item.id, valid[0])
          else setDeleteSlides(valid)
        }
      } else if (e.key === 'Enter' && !mod && target !== null && !onButton) {
        e.preventDefault()
        e.stopPropagation()
        // Enter matches the context menu: Shift+Enter goes live, Enter is the
        // quick text edit. F2, or E, opens the full editor.
        if (e.shiftKey) void goLiveSlide(item.id, target)
        else setOverlay({ quickEdit: { itemId: item.id, slideIndex: target } })
      } else if (mod && key === 'a') {
        e.preventDefault()
        e.stopPropagation()
        // Only what the filter shows: the rest is not on screen to select.
        setSelection(entries.map((en) => en.index))
      } else if (mod && key === 'c' && selection.length > 0) {
        e.stopPropagation()
        copySlides(selection)
      } else if (mod && key === 'd' && selection.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        void duplicateSlides(selection)
      } else if (mod && key === 'x' && selection.length > 0) {
        // Edit ▸ Cut: copied, then deleted as Delete does, which asks first.
        e.preventDefault()
        e.stopPropagation()
        copySlides(selection)
        setDeleteSlides(selection)
      } else if (mod && key === 'v') {
        e.stopPropagation()
        void pasteSlides()
      } else if (
        !mod &&
        !e.altKey &&
        target !== null &&
        // A section key is the song's: left to bubble to the app-wide handler.
        (e.key === 'F2' || (key === 'e' && !isSectionKey('e')))
      ) {
        e.preventDefault()
        e.stopPropagation()
        openEditor(item.id, target)
      }
    },
    [copySlides, duplicateSlides, entries, goLiveSlide, isSectionKey, item, openEditor, pasteSlides, removeSlide, selection, setOverlay]
  )

  /* ---------------------------------------------------------- render */

  const present = useCallback(() => {
    if (!item || item.slides.length === 0) {
      push('info', 'Add a slide before presenting.')
      return
    }
    void goLiveSlide(item.id, 0)
      .then(() => setAudience(true))
      .catch((err: unknown) => push('error', `Could not present. ${err instanceof Error ? err.message : ''}`.trim()))
  }, [goLiveSlide, item, push, setAudience])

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
  const editAt = useStableCallback((i: number) => {
    if (item) openEditor(item.id, i)
  })
  const slideContext = useStableCallback((i: number, e: React.MouseEvent) => {
    if (!selection.includes(i)) {
      anchor.current = i
      setSelection([i])
      selectSlide(i)
    }
    openAt(e, slideMenu(i))
  })
  const backgroundContext = useStableCallback((e: React.MouseEvent) => openAt(e, gridMenu()))
  const newSlideAtEnd = useStableCallback(() => void newSlide())
  const moveSlideTo = useStableCallback((from: number, to: number) => {
    if (item) void moveSlide(item.id, from, to)
  })
  const clearFilter = useStableCallback(() => setSlideFilter(''))
  const addContentAt = useStableCallback((e: React.MouseEvent) => openAddContent(e))
  const dropMedia = useStableCallback((assetIds: string[]) => {
    // Read when dropped: the screen does not re-render for every media change.
    const byId = new Map(useStore.getState().media.map((a) => [a.id, a]))
    addMediaSlides(assetIds.flatMap((id) => byId.get(id) ?? []))
  })
  const selectAt = useStableCallback(onSelect)
  const addMedia = useStableCallback(addMediaSlides)
  const menuForItem = useStableCallback(itemMenuFor)
  const contentItems = useStableCallback(addContentItems)

  /*
   * The left column as one element for as long as nothing it is given
   * changes, so the transcript beside the library (TranscriptColumn) does not
   * re-render with the deck.
   */
  const sidebar = useMemo(
    () => <LibrarySidebar onAddContent={addContentAt} itemMenuFor={menuForItem} addContentItems={contentItems} />,
    [addContentAt, menuForItem, contentItems]
  )

  const stage = (
    <section
      className={s.stage}
      ref={stageRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      aria-label="Slide deck"
    >
      <div className={s.stageHeader}>
        <div className={s.titleWrap}>
          <span className={s.itemName} title={item?.name}>
            {item?.name ?? 'No service item'}
          </span>
          <span className={s.itemMeta}>
            {item ? `${item.slides.length} slides` : '0 slides'}
            {playlist ? ` · in ${playlist.name}` : ''}
          </span>
        </div>
        <Button onClick={openAddContent}>
          + Add content <span style={{ color: 'var(--fg-subtle)' }}>▾</span>
        </Button>
        <Button
          title={!slideBuilder.allowed ? slideBuilder.message : aiProvider.ready ? undefined : AI_PROVIDER_NEEDED}
          onClick={() => setOverlay({ quickImportOpen: 'ai' })}
        >
          <Dot color={slideBuilder.allowed && aiProvider.ready ? 'var(--accent)' : 'var(--fg-ghost)'} />
          AI slide builder
          <LockBadge gate={slideBuilder} />
        </Button>
        <Button disabled={!item} onClick={(e) => openUnder(e, themeItems(item))}>
          Theme <span style={{ color: 'var(--fg-subtle)' }}>▾</span>
        </Button>
        <Button disabled={!item} onClick={() => item && openEditor(item.id, selection[0] ?? 0)}>
          Edit slide
        </Button>
        <Button
          icon
          variant="subtle"
          title="Item options"
          aria-label="Service item options"
          disabled={!item}
          onClick={(e) => item && openUnder(e, itemMenuFor(item))}
        >
          ···
        </Button>
      </div>

      <div className={s.toolbar}>
        <InputGroup style={{ width: 240 }}>
          <SearchIcon size={12} color="var(--fg-subtle)" />
          <input
            value={slideFilter}
            placeholder="Filter slides"
            aria-label="Filter slides"
            onChange={(e) => setSlideFilter(e.target.value)}
          />
          {slideFilter && (
            <button
              type="button"
              className={s.iconX}
              title="Clear filter"
              aria-label="Clear slide filter"
              onClick={() => setSlideFilter('')}
            >
              ×
            </button>
          )}
        </InputGroup>
        <span className="spacer" />
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'grid', label: 'Grid' },
            { value: 'list', label: 'List' }
          ]}
        />
        <span className={s.sizeLabel}>Size</span>
        <input
          type="range"
          min={180}
          max={420}
          value={thumbWidth}
          aria-label="Thumbnail size"
          /*
           * The deck follows the thumb as it moves; the size is saved once,
           * when it is let go. Saving at every step wrote settings and
           * re-sent them to every window dozens of times a drag.
           */
          onChange={(e) => setThumbWidth(Number(e.target.value), false)}
          onPointerUp={saveThumbWidth}
          onKeyUp={saveThumbWidth}
          onBlur={saveThumbWidth}
          style={{ width: 100 }}
        />
        <Button size="md" style={{ marginLeft: 8 }} title="Present from the first slide" onClick={present}>
          ▶ Present
        </Button>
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
        {item ? (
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
          onEdit={editAt}
          onSlideContext={slideContext}
          onBackgroundContext={backgroundContext}
          onNewSlide={newSlideAtEnd}
          onMove={moveSlideTo}
          onClearFilter={clearFilter}
          onAddContent={addContentAt}
          onDropMedia={dropMedia}
          />
        ) : (
          <div className={s.stageEmpty}>
          <Empty dashed>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <p style={{ margin: 0, maxWidth: 380, lineHeight: 1.6 }} className="pretty">
                {items.length === 0 ? 'Your library is empty' : 'No service item selected'}
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="primary" size="md" onClick={openAddContent}>
                  + Add content
                </Button>
                {items[0] && (
                  <Button size="md" onClick={() => setActiveItem(items[0].id)}>
                    Open “{items[0].name}”
                  </Button>
                )}
              </div>
            </div>
          </Empty>
          </div>
        )}

        <MediaDock onAddSlides={addMedia} />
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
        {/* The library, above the transcript of the service it is being shown in. */}
        <TranscriptColumn>{sidebar}</TranscriptColumn>
        {stage}
        <RightRail className={s.rail} />
      </PanelGroup>

      <PromptDialog
        open={renameTarget !== null}
        title="Rename service item"
        label="Name"
        defaultValue={renameTarget?.name ?? ''}
        confirmLabel="Rename"
        onSubmit={(value) => {
          if (renameTarget) void updateItem(renameTarget.id, (it) => ({ ...it, name: value }))
        }}
        onClose={() => setRenameTarget(null)}
      />

      <DestinationDialog
        open={placing !== null}
        title={placing?.title ?? ''}
        what={placing?.what ?? ''}
        kind={placing?.kind}
        confirmLabel="Continue"
        onConfirm={(destination) => {
          const pending = placing
          if (pending) void pending.run(destination)
        }}
        onClose={() => setPlacing(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        danger
        title="Delete from library"
        confirmLabel="Delete"
        message={deleteMessage}
        onConfirm={() => {
          if (deleteTarget) void deleteItem(deleteTarget.id)
        }}
        onClose={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={deleteSlides !== null}
        danger
        title="Delete slides"
        confirmLabel="Delete"
        message={
          deleteSlides && item
            ? `Delete ${deleteSlides.length} slide${deleteSlides.length === 1 ? '' : 's'} from “${item.name}”?`
            : ''
        }
        onConfirm={() => void confirmDeleteSlides()}
        onClose={() => setDeleteSlides(null)}
      />

      <Modal
        open={networkOpen}
        onClose={() => setNetworkOpen(false)}
        title="Add from network"
        width={480}
        footer={
          <>
            <Button onClick={() => setSettingsPage('network')}>Network settings…</Button>
            <span className="spacer" />
            <Button onClick={() => void scanNetwork()} disabled={networkBusy}>
              {networkBusy ? 'Scanning…' : 'Scan again'}
            </Button>
          </>
        }
      >
        {networkBusy ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--fg-subtle)' }}>
            <Spinner />
            Scanning…
          </div>
        ) : networkError ? (
          <p style={{ margin: 0, color: 'var(--danger)', lineHeight: 1.6 }} className="pretty">
            {networkError}
          </p>
        ) : networkSources.length === 0 ? (
          <Empty dashed>
            <p style={{ margin: 0, maxWidth: 340 }} className="pretty">
              No computers found. Turn on the network server on the other computer.
            </p>
          </Empty>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {networkSources.map((source) => (
              <div
                key={source.url}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 12px',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 'var(--r-lg)',
                  background: 'var(--surface)'
                }}
              >
                <Dot color="var(--success)" />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 500 }}>{source.name}</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--fg-subtle)' }}>
                    {source.url}
                  </span>
                </span>
                <Button
                  size="md"
                  title="Open in browser"
                  onClick={() => void window.autosermon['app:openExternal'](source.url)}
                >
                  Open
                </Button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {slideActions.dialogs}
      {menu}
    </>
  )
}
