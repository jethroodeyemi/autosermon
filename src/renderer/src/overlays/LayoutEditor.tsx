/**
 * Scripture theme editor (and AI notes theme, on the other side of its switch).
 *
 * A full-screen overlay that edits the real DisplayLayout records in the store
 * — the "scripture" and "notes" targets — so whatever the operator arranges on
 * this stage is exactly what ProgramView paints on the projector. Edits happen
 * on a working copy; Save writes through store.saveLayout, Cancel throws the
 * copy away.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DisplayLayout, LayoutRegion, LayoutRegionKind, MediaAsset, Rect, TextStyle ,
  Output
} from '@shared/types'
import { CANVAS, defaultLayouts } from '@shared/defaults'
import { useStore } from '@/store'
import { useUnsavedWork } from '@/hooks/useUnsavedWork'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import {
  Badge,
  Button,
  ConfirmDialog,
  Segmented,
  Spinner,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { NO_SNAP, RegionBox, SnapLines, type SnapState } from './layout/RegionBox'
import { LayoutInspector } from './layout/LayoutInspector'
import s from './layout/layout.module.css'
import { regionFontBase } from '@/lib/fit'
import { backgroundSizeOf, layeredFit } from '@shared/media-fit'
import { MediaFrame } from '@/components/slide/MediaFrame'
import { discardAndLeave } from './editor/leave'

type Target = 'scripture' | 'notes'
type Drafts = Record<Target, DisplayLayout>

const TARGETS: Array<{ value: Target; label: string }> = [
  { value: 'scripture', label: 'Scripture' },
  { value: 'notes', label: 'AI notes' }
]

const REGION_LABEL: Record<LayoutRegionKind, string> = {
  scripture: 'Scripture text',
  reference: 'Reference',
  note: 'AI note',
  timer: 'Timer',
  message: 'Message'
}

/** The documented preset positions, in percent of the canvas. */
const PRESET_RECTS: Record<'lower' | 'full', Partial<Record<LayoutRegionKind, Rect>>> = {
  lower: {
    scripture: { x: 6, y: 60, w: 88, h: 24 },
    reference: { x: 6, y: 86, w: 88, h: 11 },
    note: { x: 6, y: 72, w: 88, h: 18 },
    timer: { x: 6, y: 60, w: 88, h: 24 },
    message: { x: 6, y: 60, w: 88, h: 24 }
  },
  full: {
    scripture: { x: 6, y: 30, w: 88, h: 40 },
    reference: { x: 6, y: 72, w: 88, h: 11 },
    note: { x: 6, y: 40, w: 88, h: 20 },
    timer: { x: 6, y: 30, w: 88, h: 40 },
    message: { x: 6, y: 30, w: 88, h: 40 }
  }
}

/** Sample content, so the operator arranges boxes around real-looking text. */
const SAMPLE_VERSE =
  'For God so loved the world that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'
const SAMPLE_REF = 'John 3:16'
const SAMPLE_NOTE = 'Prayer changes the atmosphere.'

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** Inputs nothing is typed into, so the editor's undo and redo still work while one has focus. */
const UNTYPED = new Set(['range', 'checkbox', 'radio', 'color', 'button'])

/**
 * The layout one output paints a content family with.
 *
 * Most outputs inherit the shared default; an output that has been given its
 * own carries the id. Resolution is the same order ProgramView uses, so the
 * editor and the screen cannot show different things.
 */
const layoutFor = (layouts: DisplayLayout[], target: Target, output: Output | null): DisplayLayout => {
  const wanted = output ? (target === 'scripture' ? output.scriptureLayoutId : output.notesLayoutId) : null
  if (wanted) {
    const own = layouts.find((l) => l.id === wanted)
    if (own) return clone(own)
  }
  const found = layouts.find((l) => l.target === target)
  if (found) return clone(found)
  const defs = defaultLayouts()
  return clone(defs.find((l) => l.target === target) ?? defs[0])
}

export const LayoutEditor: React.FC = () => {
  const open = useStore((st) => st.layoutOpen)
  if (!open) return null
  return <Editor />
}

const Editor: React.FC = () => {
  const layouts = useStore((st) => st.layouts)
  const themes = useStore((st) => st.themes)
  const media = useStore((st) => st.media)
  const panels = useStore((st) => st.settings?.panels)
  const translation = useStore((st) => st.translation)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const saveLayout = useStore((st) => st.saveLayout)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const refreshLibrary = useStore((st) => st.refreshLibrary)

  const toast = useToast()
  const { menu, openAt } = useMenu()

  /*
   * A library of themes, not one look per screen.
   *
   * The rail used to list the screens, which meant a theme could only ever
   * belong to the screen it was made on. A church wants the other way round:
   * a handful of looks kept side by side — a plain one, a Christmas one, a
   * stage one — and any of them put on any screen, changed at any time. So
   * the rail is the themes, and a theme is attached to screens rather than
   * owned by one.
   */
  const allOutputs = useStore((st) => st.program.outputs)
  // Scripture and notes themes are an audience screen's: a stage screen paints its stage layout instead.
  const outputs = React.useMemo(() => allOutputs.filter((o) => o.role !== 'stage'), [allOutputs])
  const displays = useStore((st) => st.displays)

  /*
   * A particular theme asked for (the header's Themes menu, the assistant),
   * taken once as the editor opens and then let go, so the next opening lands
   * where it always has.
   */
  const [asked] = useState(() => {
    const id = useStore.getState().layoutThemeId
    return id ? (layouts.find((l) => l.id === id) ?? null) : null
  })
  useEffect(() => {
    if (useStore.getState().layoutThemeId) setOverlay({ layoutThemeId: null })
  }, [setOverlay])
  const [target, setTarget] = useState<Target>(asked?.target ?? 'scripture')
  /** Themes for the family being edited, newest additions last. */
  const family = layouts.filter((l) => l.target === target)
  /*
   * Opened from a screen, the editor lands on that screen's theme.
   *
   * Editing "Display 2" from Settings is a shortcut into this editor, not a
   * different one — so the theme it is already wearing is the one in view.
   */
  const openedFor = useStore((st) => st.layoutOutputId)
  const defaultIds = useStore((st) => st.settings?.display)
  /**
   * The theme of a kind that is in view when the editor lands on that kind:
   * the screen's own, then the default for every screen, then the first.
   * The same order ProgramView paints with, so the editor opens on what the
   * screen is actually showing.
   */
  const themeIdFor = (t: Target): string | null => {
    const from = outputs.find((o) => o.id === openedFor)
    const candidates = [
      asked?.target === t ? asked.id : null,
      from ? (t === 'scripture' ? from.scriptureLayoutId : from.notesLayoutId) : null,
      t === 'scripture' ? defaultIds?.scriptureLayoutId : defaultIds?.notesLayoutId
    ]
    for (const id of candidates) {
      if (id && layouts.some((l) => l.id === id && l.target === t)) return id
    }
    return layouts.find((l) => l.target === t)?.id ?? null
  }
  const [themeId, setThemeId] = useState<string | null>(() => themeIdFor(asked?.target ?? 'scripture'))

  const themeOf = (id: string | null, t: Target): DisplayLayout => {
    // The store's list now, not this render's: a copy saved a moment ago is in it.
    const stored = useStore.getState().layouts
    const found = stored.find((l) => l.id === id && l.target === t)
    if (found) return clone(found)
    const first = stored.find((l) => l.target === t)
    if (first) return clone(first)
    const defs = defaultLayouts()
    return clone(defs.find((l) => l.target === t) ?? defs[0])
  }

  /*
   * The working copy and its undo history. Loading a theme starts a fresh
   * history; every edit goes through setLayout, which keeps the one before.
   */
  const [hist, setHist] = useState<{ past: DisplayLayout[]; present: DisplayLayout; future: DisplayLayout[] }>(() => ({
    past: [],
    present: themeOf(themeId, asked?.target ?? 'scripture'),
    future: []
  }))
  const draft = hist.present
  const setDraft = (next: DisplayLayout): void => {
    coalesceRef.current = null
    setHist({ past: [], present: next, future: [] })
  }
  const baseline = useRef<DisplayLayout | null>(null)
  if (baseline.current === null) baseline.current = clone(draft)

  /** Load a theme into the editor, discarding nothing that was saved. */
  const loadTheme = (next: DisplayLayout, t: Target = next.target): void => {
    setThemeId(next.id)
    setTarget(t)
    setDraft(next)
    baseline.current = clone(next)
  }
  const openTheme = (id: string | null, t: Target = target): void => loadTheme(themeOf(id, t), t)

  const [kinds, setKinds] = useState<Record<Target, LayoutRegionKind>>({
    scripture: 'scripture',
    notes: 'note'
  })
  const [snap, setSnap] = useState<SnapState>(NO_SNAP)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** What waits on "Discard changes?": leaving the editor, opening another theme, switching to the other kind. */
  const [discardThen, setDiscardThen] = useState<(() => void) | null>(null)
  /** The theme waiting on "Delete?". */
  const [deleting, setDeleting] = useState<DisplayLayout | null>(null)
  /** The window is being closed (or the app quit) over unsaved edits. */
  const [leaving, setLeaving] = useState<{ quit: boolean } | null>(null)
  const confirmOpen = discardThen !== null || deleting !== null || leaving !== null
  /** Does what discards the open theme's changes, after asking when there are some. */
  const guard = (go: () => void): void => {
    if (anyDirty) setDiscardThen(() => go)
    else go()
  }
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  // Backgrounds imported here this session: kept out of the media library list, which names the others.
  const [ownMedia, setOwnMedia] = useState<MediaAsset[]>([])
  const pickable = React.useMemo(() => (ownMedia.length ? [...media, ...ownMedia] : media), [media, ownMedia])
  const [assetUrl, setAssetUrl] = useState<string | null>(null)
  const [fadeKey, setFadeKey] = useState(0)

  /*
   * Scripture and AI notes are different themes, so switching between them
   * loads one of the other kind.
   *
   * The switch used to change the list on the left and leave the scripture
   * theme loaded: "Attached to" then put a scripture theme on a screen as its
   * notes theme — and that screen showed no AI notes at all — and Reset
   * followed by Save wrote a notes layout over the scripture theme.
   */
  const switchKind = (t: Target): void => {
    if (t === draft.target) return
    guard(() => openTheme(themeIdFor(t), t))
  }

  /** Which of an output's fields holds a theme of this kind. */
  const fieldFor = (t: Target): 'scriptureLayoutId' | 'notesLayoutId' =>
    t === 'scripture' ? 'scriptureLayoutId' : 'notesLayoutId'

  /** The outputs a theme is currently painting. */
  const attachedTo = (l: DisplayLayout): Output[] => outputs.filter((o) => o[fieldFor(l.target)] === l.id)

  /** Put a theme on an output, or take it off and fall back to the default. */
  const attach = async (l: DisplayLayout, outputId: string, on: boolean): Promise<void> => {
    try {
      await window.autosermon['program:updateOutput'](outputId, { [fieldFor(l.target)]: on ? l.id : null })
    } catch (err) {
      toast.push('error', `Could not ${on ? 'attach' : 'detach'} “${l.name}”. ${errorText(err)}`)
    }
  }

  /**
   * A new theme starts as a copy of one: the one open, with its unsaved
   * changes, or the one right-clicked in the list.
   */
  const addTheme = async (source: DisplayLayout = draft): Promise<void> => {
    const from = source.id === draft.id ? draft : source
    const copy: DisplayLayout = {
      ...clone(from),
      id: `layout-${Date.now().toString(36)}`,
      name: `${from.name} copy`
    }
    try {
      await saveLayout(copy)
      await refreshLibrary(['layouts'])
      // The copy in hand: this render's list of themes was read before it was saved.
      loadTheme(clone(copy))
    } catch (err) {
      toast.push('error', `Could not duplicate “${from.name}”. ${errorText(err)}`)
    }
  }

  const themeMenu = (l: DisplayLayout): MenuItemSpec[] => [
    { label: 'Attach to', header: true },
    ...outputs.map((o) => ({
      label: o.name,
      checked: o[fieldFor(l.target)] === l.id,
      onSelect: () => void attach(l, o.id, o[fieldFor(l.target)] !== l.id)
    })),
    { sep: true },
    // The copy opens, so the changes in the theme that is open now would go: ask first, unless it is the one copied.
    { label: 'Duplicate', onSelect: () => (l.id === draft.id ? void addTheme(l) : guard(() => void addTheme(l))) },
    // As a .aslayout file, which File → Import… reads back.
    {
      label: 'Export…',
      onSelect: () =>
        void window.autosermon['doc:export']('layout', [l.id]).catch((err: unknown) =>
          toast.push('error', `Could not export “${l.name}”. ${err instanceof Error ? err.message : ''}`.trim())
        )
    },
    {
      label: 'Delete',
      danger: true,
      // The last theme of a family cannot go: something has to paint scripture.
      disabled: family.length <= 1,
      title: family.length <= 1 ? 'A screen needs a theme for this. Make another before deleting this one.' : undefined,
      onSelect: () => setDeleting(l)
    }
  ]

  /**
   * Deletes a theme, and hands back whatever was wearing it.
   *
   * An output pointed at a theme that no longer exists would fall through to
   * the shared default anyway, but leaving the dangling id behind means the
   * card still shows a look that is gone. So the outputs are released first.
   */
  const removeTheme = async (l: DisplayLayout): Promise<void> => {
    if (family.length <= 1) return
    try {
      for (const o of attachedTo(l)) {
        await window.autosermon['program:updateOutput'](o.id, { [fieldFor(l.target)]: null })
      }
      await window.autosermon['library:deleteLayout'](l.id)
      await refreshLibrary(['layouts'])
    } catch (err) {
      toast.push('error', `Could not delete “${l.name}”. ${errorText(err)}`)
      return
    }
    if (themeId === l.id) openTheme(family.find((x) => x.id !== l.id)?.id ?? null, l.target)
    toast.push('info', `“${l.name}” deleted`)
  }

  const layout = draft
  const regionKind = kinds[target]
  const region = layout.regions.find((r) => r.kind === regionKind) ?? layout.regions[0] ?? null

  /* ------------------------------------------------------- geometry */

  const stageRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 })

  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return undefined
    const read = (): void => setStageSize({ w: el.clientWidth, h: el.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const scale = stageSize.w > 0 ? stageSize.w / CANVAS.width : 0.5

  /* -------------------------------------------------------- editing */

  /** Rapid edits under one key (a drag, a slider, arrow presses) are one undo step. */
  const coalesceRef = useRef<{ key: string; at: number } | null>(null)

  const setLayout = useCallback(
    (mutate: (l: DisplayLayout) => DisplayLayout, coalesce?: string): void => {
      const now = Date.now()
      const prev = coalesceRef.current
      const merge = !!coalesce && !!prev && prev.key === coalesce && now - prev.at < 500
      coalesceRef.current = coalesce ? { key: coalesce, at: now } : null
      setHist((h) => {
        const next = mutate(h.present)
        if (next === h.present) return h
        return { past: merge ? h.past : [...h.past, h.present].slice(-100), present: next, future: [] }
      })
    },
    []
  )

  const undo = useCallback((): void => {
    coalesceRef.current = null
    setHist((h) =>
      h.past.length
        ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1]!, future: [h.present, ...h.future] }
        : h
    )
  }, [])

  const redo = useCallback((): void => {
    coalesceRef.current = null
    setHist((h) =>
      h.future.length ? { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) } : h
    )
  }, [])

  const setStyle = useCallback(
    (patch: Partial<TextStyle>): void => {
      setLayout(
        (l) => ({
          ...l,
          regions: l.regions.map((r) => (r.kind === regionKind ? { ...r, style: { ...r.style, ...patch } } : r))
        }),
        `style:${regionKind}`
      )
    },
    [setLayout, regionKind]
  )

  const setRect = useCallback(
    (kind: LayoutRegionKind, rect: Rect): void => {
      setLayout(
        (l) => ({
          ...l,
          preset: 'custom',
          regions: l.regions.map((r) => (r.kind === kind ? { ...r, rect } : r))
        }),
        `rect:${kind}`
      )
    },
    [setLayout]
  )

  const applyPreset = useCallback(
    (preset: 'lower' | 'full'): void => {
      setLayout((l) => ({
        ...l,
        preset,
        regions: l.regions.map((r) => ({ ...r, rect: PRESET_RECTS[preset][r.kind] ?? r.rect }))
      }))
    },
    [setLayout]
  )

  const setRegionKind = (kind: LayoutRegionKind): void =>
    setKinds((prev) => (target === 'scripture' ? { ...prev, scripture: kind } : { ...prev, notes: kind }))

  const nudge = (dx: number, dy: number): void => {
    if (!region) return
    const r = region.rect
    setRect(region.kind, {
      ...r,
      x: clamp(r.x + dx, 0, 100 - r.w),
      y: clamp(r.y + dy, 0, 100 - r.h)
    })
  }

  const resetTarget = (): void => {
    // The theme's own kind, never the switch's: a notes layout must not be written over a scripture theme.
    const def = defaultLayouts().find((l) => l.target === draft.target)
    if (!def) return
    setLayout((l) => ({ ...clone(def), id: l.id, name: l.name, target: l.target }))
    setFadeKey((k) => k + 1)
    toast.push('info', `“${draft.name}” reset to the default`)
  }

  /* ---------------------------------------------------- dirty state */

  const anyDirty = JSON.stringify(draft) !== JSON.stringify(baseline.current)

  /*
   * Closing the window, Exit, or the assistant closing windows over unsaved
   * edits asks first, as the slide editor does (hooks/useUnsavedWork.ts). The
   * draft agreed to be discarded is let go, and an edit after it holds again.
   */
  const [released, setReleased] = useState<DisplayLayout | null>(null)
  useUnsavedWork(
    'layout-editor',
    anyDirty && draft !== released,
    useCallback((quit: boolean) => {
      setDiscardThen(null)
      setDeleting(null)
      setLeaving({ quit })
    }, [])
  )

  const close = useCallback((): void => setOverlay({ layoutOpen: false }), [setOverlay])

  const requestClose = (): void => guard(close)

  /** Saves and closes; with `stay` (Ctrl+S), saves and keeps editing. */
  const save = async (stay = false): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      if (!anyDirty) {
        toast.push('info', 'No changes to save')
        if (!stay) close()
        return
      }
      await saveLayout(draft)
      baseline.current = clone(draft)
      toast.push('success', `“${draft.name}” saved`)
      if (!stay) close()
    } catch (err) {
      setError(`Could not save the theme. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setSaving(false)
    }
  }

  /* ------------------------------------------------------- keyboard */

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent): void => {
    const el = e.target as HTMLElement | null
    const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
    // A slider, a tick box, a colour well or a list has no typing of its own to undo: Ctrl+Z there is the theme's.
    const textEntry =
      typing && !!el && !(el.tagName === 'SELECT' || (el instanceof HTMLInputElement && UNTYPED.has(el.type)))
    // A menu, dialog or popover owns the keyboard while it is open.
    const blocked =
      popoverOpen || confirmOpen || document.querySelector('[role="menu"],[role="dialog"]') !== null

    const mod = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()

    if (e.key === 'Escape') {
      // Not cancelled: the popover, menu or dialog on top closes on it, and only it (components/ui/escape.ts).
      if (blocked) return
      e.preventDefault()
      e.stopPropagation()
      requestClose()
      return
    }
    if (blocked) {
      /*
       * The editor's keys wait, and so do the app's: an arrow or Shift+B with
       * a menu or a dialog open is not the live deck's. A field's typing and
       * the palette and Settings pass, and the key is not cancelled, so Tab
       * and a focused button still work.
       */
      if (!typing && !(mod && (key === 'k' || e.key === ','))) e.stopImmediatePropagation()
      return
    }
    // The slide editor's keys, where they apply: save, undo and redo.
    if (mod && key === 's') {
      e.preventDefault()
      e.stopImmediatePropagation()
      void save(true)
      return
    }
    if (mod && (key === 'z' || key === 'y') && !textEntry) {
      e.preventDefault()
      e.stopImmediatePropagation()
      if (key === 'y' || e.shiftKey) redo()
      else undo()
      return
    }
    if (typing) return
    const step = e.shiftKey ? 5 : 1
    const delta =
      e.key === 'ArrowLeft'
        ? [-step, 0]
        : e.key === 'ArrowRight'
          ? [step, 0]
          : e.key === 'ArrowUp'
            ? [0, -step]
            : e.key === 'ArrowDown'
              ? [0, step]
              : null
    if (!delta) {
      /*
       * Nothing else reaches the app's own shortcuts while a theme is being
       * designed — an arrow or Shift+B here is not the live deck's — except
       * the command palette and Settings, as in the slide editor.
       */
      if (!(mod && (key === 'k' || e.key === ','))) e.stopImmediatePropagation()
      return
    }
    e.preventDefault()
    e.stopPropagation()
    nudge(delta[0], delta[1])
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyRef.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /* ---------------------------------------------------------- media */

  useEffect(() => {
    let alive = true
    const bg = layout.background
    if ((bg.type === 'image' || bg.type === 'video') && bg.assetId) {
      window.autosermon['media:url'](bg.assetId)
        .then((url) => {
          if (alive) setAssetUrl(url)
        })
        .catch(() => {
          if (alive) setAssetUrl(null)
        })
    } else {
      setAssetUrl(null)
    }
    return () => {
      alive = false
    }
  }, [layout.background.assetId, layout.background.type]) // eslint-disable-line react-hooks/exhaustive-deps

  const importMedia = async (): Promise<void> => {
    setImporting(true)
    try {
      // The look's own background, kept out of the media dock like a slide's pictures.
      const added = await window.autosermon['media:import'](undefined, { forSlides: true })
      await refreshLibrary(['media'])
      const own = added.filter((a) => a.internal)
      if (own.length) setOwnMedia((was) => [...was, ...own])
      // A picture or a video, either: the file sets which the background is.
      const first = added.find((a) => a.kind === 'image' || a.kind === 'video')
      if (first) {
        const type = first.kind === 'video' ? 'video' : 'image'
        setLayout((l) => ({
          ...l,
          background: {
            ...l.background,
            type,
            assetId: first.id,
            ...(type === 'video' && l.background.type !== 'video' ? { loop: true, autoplay: true, muted: true } : {})
          }
        }))
      } else if (added.length === 0) toast.push('info', 'Nothing was imported')
      else toast.push('warn', 'That file is not a picture or a video')
    } catch (err) {
      toast.push('error', `Could not import media. ${err instanceof Error ? err.message : ''}`.trim())
    } finally {
      setImporting(false)
    }
  }

  /* --------------------------------------------------------- render */

  const onPopoverChange = useCallback((v: boolean) => setPopoverOpen(v), [])

  const regionMenu = (r: LayoutRegion): MenuItemSpec[] => [
    { label: REGION_LABEL[r.kind], header: true },
    {
      label: 'Center horizontally',
      onSelect: () => setRect(r.kind, { ...r.rect, x: (100 - r.rect.w) / 2 })
    },
    {
      label: 'Center vertically',
      onSelect: () => setRect(r.kind, { ...r.rect, y: (100 - r.rect.h) / 2 })
    },
    { label: 'Fill width', onSelect: () => setRect(r.kind, { ...r.rect, x: 6, w: 88 }) },
    {
      label: 'Reset position',
      onSelect: () => {
        const preset = layout.preset === 'lower' ? 'lower' : 'full'
        setRect(r.kind, PRESET_RECTS[preset][r.kind] ?? r.rect)
      }
    },
    { sep: true },
    {
      label: r.visible ? 'Hide region' : 'Show region',
      onSelect: () =>
        setLayout((l) => ({
          ...l,
          regions: l.regions.map((x) => (x.kind === r.kind ? { ...x, visible: !x.visible } : x))
        }))
    }
  ]

  const stageMenu: MenuItemSpec[] = [
    { label: 'Lower third preset', onSelect: () => applyPreset('lower') },
    { label: 'Full screen / center preset', onSelect: () => applyPreset('full') },
    { sep: true },
    { label: 'Reset to default', onSelect: resetTarget },
    { label: 'Output settings…', onSelect: () => setSettingsPage('display') }
  ]

  const bg = layout.background
  const needsMedia = (bg.type === 'image' || bg.type === 'video') && !assetUrl
  const dim = bg.dim ?? 0

  /*
   * The stage promises to be exactly what the projector paints, so "no fill"
   * has to preview as nothing. Rendering it as black would tell the operator
   * their theme covers the media layer when it does not.
   */
  // A video, or a picture in Scale + Blur or Custom Fit, is painted by MediaFrame on the stage, as on the screens.
  const framedBg: 'image' | 'video' | null = !assetUrl
    ? null
    : bg.type === 'video'
      ? 'video'
      : bg.type === 'image' && layeredFit(bg.fit)
        ? 'image'
        : null
  const fill: React.CSSProperties =
    bg.type === 'none' || bg.value === 'transparent'
      ? {}
      : bg.type === 'image' && assetUrl && !framedBg
      ? {
          backgroundImage: `url("${assetUrl}")`,
          backgroundSize: backgroundSizeOf(bg.fit),
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
          backgroundColor: '#000'
        }
      : { background: bg.type === 'video' || framedBg ? '#000' : bg.value || '#000' }

  const baseFor = (r: LayoutRegion): number => regionFontBase(r, stageSize.h || 480, scale)

  const sampleFor = (r: LayoutRegion): React.ReactNode => {
    switch (r.kind) {
      case 'scripture':
        return (
          <span>
            {layout.showVerseNumber && layout.verseNumberStyle !== 'hidden' ? (
              layout.verseNumberStyle === 'superscript' ? (
                <sup style={{ fontSize: '.5em', color: '#a1a1a1', marginRight: '.3em' }}>16</sup>
              ) : (
                <span style={{ color: '#a1a1a1', marginRight: '.35em' }}>16</span>
              )
            ) : null}
            {SAMPLE_VERSE}
          </span>
        )
      case 'reference':
        return (
          <span>
            {SAMPLE_REF}
            {layout.showTranslationName ? ` (${translation})` : ''}
          </span>
        )
      case 'note':
        return (
          <span>
            {layout.showNoteType && (
              <span style={{ opacity: 0.6, marginRight: '.5em', textTransform: 'uppercase', fontSize: '.6em' }}>
                point
              </span>
            )}
            {SAMPLE_NOTE}
          </span>
        )
      case 'timer':
        return <span className="mono">05:00</span>
      default:
        return <span>Sample message</span>
    }
  }

  const { initialSizes, onSizes } = useLocalPanelSizes('layout', panels, savePanelSizes, ['inspector'])

  return (
    <div className={s.overlay} data-screen-label="Output theme editor">
      <header className={s.header}>
        <Button variant="subtle" title="Back (Esc)" onClick={requestClose}>
          ← Back
        </Button>
        <span className={s.title}>{target === 'scripture' ? 'Scripture theme' : 'AI notes theme'}</span>
        {anyDirty && <Badge>Unsaved</Badge>}
        <span className="spacer" />
        <Segmented value={target} options={TARGETS} onChange={switchKind} />
        <span className="spacer" />
        <Button variant="subtle" title="Reset to default" onClick={resetTarget}>
          Reset
        </Button>
        <Button variant="subtle" title="Discard changes" onClick={requestClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={saving} onClick={() => void save()}>
          {saving ? <Spinner /> : null}
          {saving ? 'Saving…' : 'Save theme'}
        </Button>
      </header>

      {error && (
        <div className={s.errorBar} role="alert">
          <span style={{ flex: 1 }}>{error}</span>
          <Button size="md" variant="subtle" onClick={() => void save()}>
            Try again
          </Button>
          <Button size="md" variant="subtle" icon title="Dismiss" onClick={() => setError(null)}>
            ×
          </Button>
        </div>
      )}

      <PanelGroup
        id="layout"
        panels={[
          { id: 'screens', defaultSize: 190, minSize: 150, maxSize: 300 },
          { id: 'stage', flex: true },
          { id: 'inspector', defaultSize: 320, minSize: 260, maxSize: 560 }
        ]}
        initialSizes={initialSizes}
        onSizes={onSizes}
      >
        {/*
          The screens, as a rail. Each entry is one output — the same list the
          Program panel and Settings › Outputs show — because every screen can
          look different and this is where that is decided.
        */}
        {/*
          The themes, as a rail. A church keeps a few looks side by side — a
          plain one, a Christmas one, a stage one — and puts whichever it wants
          on whichever screen. The rail used to list the screens, which meant a
          look belonged to the screen it was made on and could not be reused.
        */}
        <aside className={s.screens} aria-label="Themes">
          <div className={s.screensHeadRow}>
            <span className={s.screensHead}>THEMES ({family.length})</span>
            <button
              type="button"
              className={s.themeAdd}
              title="Duplicate theme"
              onClick={() => void addTheme()}
            >
              +
            </button>
          </div>
          {family.map((l) => {
            const on = attachedTo(l)
            return (
              <button
                key={l.id}
                type="button"
                className={l.id === themeId ? s.screenOn : s.screen}
                aria-pressed={l.id === themeId}
                title={l.name}
                onClick={() => {
                  // The open one is already in front; opening it again would drop its changes.
                  if (l.id !== themeId) guard(() => openTheme(l.id))
                }}
                onContextMenu={(e) => openAt(e, themeMenu(l))}
              >
                <span className={s.screenName}>{l.name}</span>
                <span className={s.screenSub}>
                  {on.length ? on.map((o) => o.name).join(', ') : 'Not in use'}
                </span>
              </button>
            )
          })}
        </aside>

        <section className={s.stageWrap}>
          <div
            ref={stageRef}
            className={s.stage}
            style={fill}
            onContextMenu={(e) => openAt(e, stageMenu)}
          >
            {framedBg && assetUrl && (
              <MediaFrame
                kind={framedBg}
                src={assetUrl}
                fit={bg.fit}
                crop={bg.crop}
                autoPlay
                loop={bg.loop !== false}
                muted={bg.muted !== false}
                style={{ position: 'absolute', inset: 0 }}
                tag="theme"
              />
            )}
            {dim > 0 && <div className={s.stageDim} style={{ opacity: dim }} />}
            {needsMedia && (
              <span className={s.stageEmpty}>
                No {bg.type} chosen — pick one under Background
              </span>
            )}

            {layout.regions.map((r) => (
              <RegionBox
                key={r.kind}
                region={r}
                label={REGION_LABEL[r.kind]}
                selected={r.kind === regionKind}
                base={baseFor(r)}
                scale={scale}
                stage={stageRef.current}
                onSelect={() => setRegionKind(r.kind)}
                onChange={(rect) => setRect(r.kind, rect)}
                onSnap={setSnap}
                others={layout.regions.filter((o) => o.kind !== r.kind && o.visible !== false).map((o) => o.rect)}
                onContextMenu={(e) => openAt(e, regionMenu(r))}
              >
                <span
                  key={`${fadeKey}-${layout.showVerseNumber}-${layout.verseNumberStyle}-${layout.showTranslationName}-${layout.showNoteType}`}
                  className={layout.fadeOnChange ? 'fade-in' : undefined}
                >
                  {sampleFor(r)}
                </span>
              </RegionBox>
            ))}

            {snap.v && <span className={s.guideV} />}
            {snap.h && <span className={s.guideH} />}
            <SnapLines lines={snap.lines} />
          </div>

          <p className={s.caption}>
            {region && (
              <span className={s.captionKeys}>
                {`x ${Math.round(region.rect.x)}% y ${Math.round(region.rect.y)}% w ${Math.round(
                  region.rect.w
                )}% h ${Math.round(region.rect.h)}%`}
              </span>
            )}
          </p>
        </section>

        <LayoutInspector
          attachments={outputs.map((o) => ({
            id: o.id,
            name: o.name,
            kind: o.windowed ? ('placeholder' as const) : ('display' as const),
            on: o[fieldFor(draft.target)] === draft.id
          }))}
          onAttach={(outputId, on) => void attach(draft, outputId, on)}
          layout={layout}
          regionKind={region ? region.kind : regionKind}
          regionOptions={layout.regions.map((r) => ({ value: r.kind, label: REGION_LABEL[r.kind] }))}
          onRegionKind={setRegionKind}
          onLayout={setLayout}
          onStyle={setStyle}
          onPreset={applyPreset}
          media={pickable}
          importing={importing}
          onImportMedia={() => void importMedia()}
          onPopoverChange={onPopoverChange}
        />
      </PanelGroup>

      <ConfirmDialog
        open={discardThen !== null}
        title="Discard changes?"
        confirmLabel="Discard"
        danger
        onConfirm={() => {
          const go = discardThen
          setDiscardThen(null)
          go?.()
        }}
        onClose={() => setDiscardThen(null)}
      />
      <ConfirmDialog
        open={leaving !== null}
        title="Discard unsaved changes?"
        confirmLabel={leaving?.quit ? 'Discard and quit' : 'Discard and close'}
        danger
        onConfirm={() => {
          const quit = leaving?.quit ?? true
          setLeaving(null)
          setReleased(draft)
          discardAndLeave('layout-editor', quit)
        }}
        onClose={() => setLeaving(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.name ?? ''}”?`}
        message="Screens using it go back to the default"
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          const l = deleting
          setDeleting(null)
          if (l) void removeTheme(l)
        }}
        onClose={() => setDeleting(null)}
      />

      {menu}
    </div>
  )
}
