/**
 * Full-screen slide editor.
 *
 * The editor takes a detached copy of the item (or the theme) it was opened
 * for, edits that copy through an undo stack, and writes it back on Save. That
 * is what makes Discard, "Unsaved changes" and Ctrl+Z honest: nothing reaches
 * the library until the operator asks for it.
 *
 * Layout is a resizable three-pane PanelGroup — slides, stage, inspector —
 * persisted per booth via settings.panels.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type {
  Background,
  HtmlLayer,
  IconLayer,
  Layer,
  MediaLayer,
  Rect,
  ServiceItem,
  ShapeLayer,
  ShapeName,
  Slide,
  TextLayer,
  TextStyle,
  Theme,
  TimerLayer,
  TransitionKind
} from '@shared/types'
import { CANVAS, PRESET_BACKGROUNDS, defaultTextStyle, textSlide } from '@shared/defaults'
import { useStore } from '@/store'
import { newId } from '@/lib/id'
import { liveSlideIndex } from '@/lib/live'
import { GROUPS } from '@/theme/tokens'
import {
  Badge,
  Button,
  ConfirmDialog,
  cx,
  Dot,
  Popover,
  PromptDialog,
  Select,
  useMenu,
  useToast,
  type MenuItemSpec
} from '@/components/ui'
import { PanelGroup, useLocalPanelSizes } from '@/components/layout/Panels'
import { EditorCanvas, ENTRANCES, SURFACES, surfaceById, type Entrance, type SurfaceId, type ZoomMode } from './editor/EditorCanvas'
import { SlideList } from './editor/SlideList'
import { LAYER_GLYPH, LayerList } from './editor/LayerList'
import { InspectorText } from './editor/InspectorText'
import { InspectorSlide } from './editor/InspectorSlide'
import { InspectorLayer } from './editor/InspectorLayer'
import { InspectorHtml } from './editor/InspectorHtml'
import { InspectorCanvas } from './editor/InspectorCanvas'
import { useEditorHistory, type EditorDoc } from './editor/useEditorHistory'
import { receiveEditorMedia, type EditorMediaPick } from './editor/media-pick'
import { copiedLayerId, themeById, themeNewSlides } from '@/lib/theme'
import s from './editor/editor.module.css'
import { NOTES_MAX_HEIGHT, NOTES_MIN_HEIGHT, SlideNotes } from './editor/SlideNotes'
import { keyLabel } from '@/lib/chord'

/* ------------------------------------------------------------ constants */

type Panel = 'text' | 'html' | 'layer' | 'slide' | 'canvas'

const PANEL_OPTIONS: Array<{ value: Panel; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'html', label: 'HTML' },
  { value: 'layer', label: 'Layer' },
  { value: 'slide', label: 'Slide' },
  { value: 'canvas', label: 'Canvas' }
]

const ICONS: Array<[string, string]> = [
  ['☆', 'star'], ['♡', 'heart'], ['✦', 'sparkle'], ['⚡', 'bolt'], ['—', 'dash'], ['|', 'bar'],
  ['→', 'arrow right'], ['←', 'arrow left'], ['↑', 'arrow up'], ['↓', 'arrow down'], ['☼', 'sun'],
  ['♪', 'note'], ['🎙', 'microphone'], ['◉', 'dot'], ['⌂', 'home'], ['✚', 'plus'], ['☎', 'phone'],
  ['✉', 'mail'], ['⚑', 'flag'], ['◷', 'clock'], ['☺', 'smile'], ['✋', 'hand'], ['♬', 'music'],
  ['▶', 'play'], ['▭', 'frame'], ['⌾', 'target'], ['☁', 'cloud'], ['✈', 'plane'], ['⚙', 'gear'],
  ['◈', 'diamond'], ['♜', 'rook'], ['✿', 'flower']
]

const SHAPES: Array<{ name: string; shape: ShapeName; radius: string; corner: number }> = [
  { name: 'Rectangle', shape: 'rectangle', radius: '0', corner: 0 },
  { name: 'Rounded box', shape: 'rounded', radius: '4px', corner: 32 },
  { name: 'Circle', shape: 'circle', radius: '50%', corner: 0 },
  { name: 'Ellipse', shape: 'ellipse', radius: '50%', corner: 0 },
  { name: 'Triangle', shape: 'triangle', radius: '0', corner: 0 },
  { name: 'Star', shape: 'star', radius: '0', corner: 0 },
  { name: 'Arrow', shape: 'arrow', radius: '0', corner: 0 }
]

const TRANSITIONS: Array<{ value: TransitionKind; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade' },
  { value: 'slide', label: 'Slide' },
  { value: 'zoom', label: 'Zoom' }
]

const DEFAULT_HTML =
  '<div style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;' +
  'text-align:center;font-size:48px;font-weight:600;">Edit HTML in the inspector</div>'

const PANEL_IDS = ['slides', 'inspector']

const panelForKind = (kind: Layer['kind']): Panel =>
  kind === 'html' ? 'html' : kind === 'text' || kind === 'timer' ? 'text' : 'layer'

/* ------------------------------------------------------- local prefs */

interface Prefs {
  surface: SurfaceId
  safeArea: boolean
  snap: boolean
  rulers: boolean
  /** Height of the notes under the canvas, in pixels. */
  notesHeight: number
}

const PREFS_KEY = 'autosermon.editor.prefs'

const readPrefs = (): Prefs => {
  const fallback: Prefs = { surface: 'hd', safeArea: true, snap: true, rulers: false, notesHeight: 120 }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Prefs>
    return {
      surface: SURFACES.some((x) => x.id === parsed.surface) ? (parsed.surface as SurfaceId) : fallback.surface,
      safeArea: parsed.safeArea ?? fallback.safeArea,
      snap: parsed.snap ?? fallback.snap,
      rulers: parsed.rulers ?? fallback.rulers,
      notesHeight:
        typeof parsed.notesHeight === 'number' && Number.isFinite(parsed.notesHeight)
          ? Math.min(NOTES_MAX_HEIGHT, Math.max(NOTES_MIN_HEIGHT, parsed.notesHeight))
          : fallback.notesHeight
    }
  } catch {
    return fallback
  }
}

const writePrefs = (p: Prefs): void => {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* private mode — the editor simply forgets the preference */
  }
}

/* ------------------------------------------------------ doc <-> model */

const themeToSlide = (theme: Theme): Slide => ({
  id: `theme:${theme.id}`,
  kind: 'text',
  title: 'Theme sample',
  background: theme.background,
  transition: { kind: 'fade', duration: 220 },
  layers: [
    {
      id: `theme:${theme.id}:text`,
      kind: 'text',
      name: 'Sample text',
      rect: { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text: theme.sampleText || 'This is a line of text',
      style: theme.textStyle,
      highlights: [],
      linkedKey: null
    },
    ...theme.layers
  ]
})

const buildDoc = (item: ServiceItem | null, theme: Theme | null): EditorDoc =>
  theme
    ? { slides: [themeToSlide(theme)], name: theme.name, artist: '', copyright: '', ccli: '' }
    : {
        slides: item?.slides ?? [],
        name: item?.name ?? '',
        artist: item?.artist ?? '',
        copyright: item?.copyright ?? '',
        ccli: item?.ccli ?? ''
      }

const themeFrom = (base: Theme, doc: EditorDoc): Theme => {
  const slide = doc.slides[0]
  const primary = slide?.layers.find((l): l is TextLayer => l.kind === 'text')
  return {
    ...base,
    name: doc.name.trim() || base.name,
    background: slide?.background ?? base.background,
    textStyle: primary?.style ?? base.textStyle,
    sampleText: primary?.text ?? base.sampleText,
    layers: (slide?.layers ?? []).filter((l) => l.id !== primary?.id),
    updatedAt: Date.now()
  }
}

/* --------------------------------------------------- layer factories */

const centred = (w: number, h: number): Rect => ({
  x: Math.round((CANVAS.width - w) / 2),
  y: Math.round((CANVAS.height - h) / 2),
  w,
  h
})

const makeText = (): TextLayer => ({
  id: newId(),
  kind: 'text',
  name: 'New text',
  rect: centred(1200, 300),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text: 'New text',
  style: defaultTextStyle({ fontSize: 96, autofit: 'shrink' }),
  highlights: [],
  linkedKey: null
})

const makeTimer = (): TimerLayer => ({
  id: newId(),
  kind: 'timer',
  name: 'Timer',
  rect: centred(1200, 400),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  format: 'ms',
  showSessionName: false,
  hideWhenInactive: false,
  onEnd: 'zero',
  onOverrun: 'color',
  style: defaultTextStyle({ fontFamily: 'Geist Mono', fontSize: 220 })
})

const makeHtml = (): HtmlLayer => ({
  id: newId(),
  kind: 'html',
  name: 'HTML',
  rect: centred(1200, 400),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  html: DEFAULT_HTML,
  css: ''
})

const makeIcon = (glyph: string, name: string): IconLayer => ({
  id: newId(),
  kind: 'icon',
  name: `Icon ${name}`,
  rect: centred(300, 300),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  glyph,
  color: '#ffffff'
})

const makeShape = (spec: (typeof SHAPES)[number]): ShapeLayer => ({
  id: newId(),
  kind: 'shape',
  name: spec.name,
  rect: centred(600, 400),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  shape: spec.shape,
  fill: 'rgba(255,255,255,.12)',
  stroke: { width: 4, color: '#ffffff' },
  radius: spec.corner
})

const makeMedia = (kind: 'image' | 'video', assetId: string | null, url: string | null = null): MediaLayer => ({
  id: newId(),
  kind,
  name: kind === 'image' ? 'Image' : 'Video',
  rect: centred(960, 540),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  assetId,
  url,
  fit: 'cover',
  loop: true,
  autoplay: true,
  muted: true,
  radius: 0
})

/** What a pick from the media window is for; see the round-trip in the editor. */
type MediaPurpose = 'layer' | 'layerFile' | 'background'

const cloneLayer = (l: Layer): Layer => ({
  ...l,
  id: newId(),
  name: `${l.name} copy`,
  rect: { ...l.rect, x: l.rect.x + 24, y: l.rect.y + 24 }
})

/* ============================================================== shell */

export const SlideEditor: React.FC = () => {
  const open = useStore((st) => st.editorOpen)
  if (!open) return null
  return <EditorShell />
}

/**
 * The same editor, on a prop or a message theme.
 *
 * One slide, usually with no fill, so the canvas's checkerboard shows where
 * the slides and media will show through; Save writes the prop or the theme.
 */
export const OverlayEditor: React.FC = () => {
  const target = useStore((st) => st.overlayEditor)
  if (!target) return null
  return <EditorShell key={`${target.kind}:${target.id}`} overlay={target} />
}

type OverlayTarget = { kind: 'prop' | 'messageTheme'; id: string }

/** A prop or a message theme as the editor's one-slide document. */
const overlayDoc = (record: { name: string; slide: Slide; textLayerId?: string | null } | null): EditorDoc | null =>
  record
    ? {
        slides: [record.slide],
        name: record.name,
        artist: '',
        copyright: '',
        ccli: '',
        ...(record.textLayerId !== undefined ? { messageTextLayerId: record.textLayerId } : {})
      }
    : null

const EditorShell: React.FC<{ overlay?: OverlayTarget }> = ({ overlay }) => {
  const allItems = useStore((st) => st.items)
  const allThemes = useStore((st) => st.themes)
  const props = useStore((st) => st.props)
  const messageThemes = useStore((st) => st.messageThemes)
  const saveProp = useStore((st) => st.saveProp)
  const saveMessageTheme = useStore((st) => st.saveMessageTheme)
  const closeOverlayEditor = useStore((st) => st.closeOverlayEditor)
  // A prop or a message theme is edited on its own: no item, no slide theme.
  const items = overlay ? [] : allItems
  const themes = overlay ? [] : allThemes
  const prop = overlay?.kind === 'prop' ? (props.find((p) => p.id === overlay.id) ?? null) : null
  const messageTheme =
    overlay?.kind === 'messageTheme' ? (messageThemes.find((t) => t.id === overlay.id) ?? null) : null
  const overlayMode = overlay !== undefined
  const overlayRecord = prop ?? messageTheme
  const media = useStore((st) => st.media)
  const settings = useStore((st) => st.settings)
  const timer = useStore((st) => st.timer)
  const schedule = useStore((st) => st.schedule)
  const program = useStore((st) => st.program)
  const editorItemId = useStore((st) => st.editorItemId)
  const editorThemeId = useStore((st) => st.editorThemeId)
  const storeSlideIndex = useStore((st) => st.selectedSlideIndex)
  const setOverlay = useStore((st) => st.setOverlay)
  const closeOverlays = useStore((st) => st.closeOverlays)
  const updateItem = useStore((st) => st.updateItem)
  const saveTheme = useStore((st) => st.saveTheme)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const selectSlide = useStore((st) => st.selectSlide)
  const goLive = useStore((st) => st.goLive)

  const item = items.find((i) => i.id === editorItemId) ?? null
  const theme = themes.find((t) => t.id === editorThemeId) ?? null
  const themeMode = theme !== null
  // One slide, with no deck around it: a theme, a prop or a message theme.
  const single = themeMode || overlayMode
  // The item's theme, which a slide made here takes. A theme being edited has no item.
  const itemTheme = themeMode ? null : themeById(themes, item?.themeId)
  const { push } = useToast()
  const { menu, openAt, openUnder, close: closeMenu, isOpen: menuOpen } = useMenu()
  /** Closes this editor: a prop or message theme editor closes on its own. */
  const close = overlayMode ? closeOverlayEditor : closeOverlays
  const editorTitle =
    overlay?.kind === 'prop' ? 'Props editor' : overlay?.kind === 'messageTheme' ? 'Message theme editor' : 'Slide editor'

  /* ------------------------------------------------------- document */

  const [seed] = useState<EditorDoc>(() => overlayDoc(overlayRecord) ?? buildDoc(item, theme))
  const history = useEditorHistory(seed)
  const { doc, commit, dirty } = history
  const slides = doc.slides

  const [slideIndex, setSlideIndex] = useState(() =>
    single ? 0 : Math.max(0, Math.min(storeSlideIndex, (item?.slides.length ?? 1) - 1))
  )
  const [selection, setSelection] = useState<string[]>([])
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(themeMode ? 'slide' : 'text')
  const [zoom, setZoom] = useState<ZoomMode>('fit')
  const [zoomPercent, setZoomPercent] = useState(100)
  const [hand, setHand] = useState(false)
  const [prefs, setPrefsState] = useState<Prefs>(readPrefs)
  const [pop, setPop] = useState<null | 'icon' | 'shape' | 'anim'>(null)
  const [iconQuery, setIconQuery] = useState('')
  const [entrances, setEntrances] = useState<Record<string, Entrance>>({})
  const [playToken, setPlayToken] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [themePrompt, setThemePrompt] = useState(false)
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({})

  const clipboard = useRef<Slide | null>(null)
  const slide: Slide | null = slides[slideIndex] ?? null
  const layers = slide?.layers ?? []
  const selectedLayers = layers.filter((l) => selection.includes(l.id))
  const primaryLayer = selectedLayers.length === 1 ? selectedLayers[0] : null

  const setPrefs = (patch: Partial<Prefs>): void => {
    setPrefsState((p) => {
      const next = { ...p, ...patch }
      writePrefs(next)
      return next
    })
  }

  /* -------------------------------------------------- external sync */

  const externalRef = useRef(item?.slides)
  useEffect(() => {
    if (themeMode || !item) return
    if (item.slides === externalRef.current) return
    externalRef.current = item.slides
    if (!dirty) {
      history.reset(buildDoc(item, null))
    } else {
      push('warn', 'This item changed outside the editor — saving here will overwrite those changes.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.slides])

  /* -------------------------------------------------- media resolve */

  useEffect(() => {
    const ids = new Set<string>()
    for (const sl of slides) {
      if (sl.background.assetId) ids.add(sl.background.assetId)
      for (const l of sl.layers) if ((l.kind === 'image' || l.kind === 'video') && l.assetId) ids.add(l.assetId)
    }
    const missing = [...ids].filter((id) => !(id in assetUrls))
    if (missing.length === 0) return
    let cancelled = false
    void Promise.all(
      missing.map(async (id) => {
        try {
          return [id, await window.autosermon['media:url'](id)] as const
        } catch {
          return [id, ''] as const
        }
      })
    ).then((pairs) => {
      if (!cancelled) setAssetUrls((prev) => ({ ...prev, ...Object.fromEntries(pairs) }))
    })
    return () => {
      cancelled = true
    }
  }, [slides, assetUrls])

  const resolveAsset = useCallback((id: string): string | undefined => assetUrls[id] || undefined, [assetUrls])

  /* ---------------------------------------- media window round-trip */

  /*
   * The media window hands its pick here and writes nothing itself (see
   * editor/media-pick.ts), and this says what the pick is for: a new layer,
   * the selected picture's file, or the slide's background. The tools used to
   * wait for the library to grow and insert a layer of their own, while the
   * window wrote another into the saved item — so an upload added the
   * picture twice, and "Choose media…" added a layer where it meant replace.
   */
  const mediaFor = useRef<MediaPurpose>('layer')
  const takePick = useRef<(pick: EditorMediaPick) => void>(() => undefined)
  useEffect(() => receiveEditorMedia((pick) => takePick.current(pick)), [])
  const pickMedia = (kind: 'image' | 'video', purpose: MediaPurpose): void => {
    mediaFor.current = purpose
    setOverlay({ mediaModal: kind })
  }

  /* ------------------------------------------------ doc mutation api */

  const commitSlides = useCallback(
    (fn: (list: Slide[]) => Slide[], coalesce?: string) => {
      commit((d) => ({ ...d, slides: fn(d.slides) }), coalesce)
    },
    [commit]
  )

  const updateSlideAt = useCallback(
    (index: number, fn: (sl: Slide) => Slide, coalesce?: string) => {
      commitSlides((list) => {
        if (!list[index]) return list
        const next = list.slice()
        next[index] = fn(next[index])
        return next
      }, coalesce)
    },
    [commitSlides]
  )

  const setLayers = useCallback(
    (next: Layer[], coalesce?: string) => updateSlideAt(slideIndex, (sl) => ({ ...sl, layers: next }), coalesce),
    [slideIndex, updateSlideAt]
  )

  /** Edits one layer, mirroring the change onto every linked text box. */
  const updateLayer = useCallback(
    (id: string, fn: (l: Layer) => Layer, coalesce?: string) => {
      commit((d) => {
        const cur = d.slides[slideIndex]
        const target = cur?.layers.find((l) => l.id === id)
        if (!cur || !target) return d
        const next = fn(target)
        const list = d.slides.slice()
        list[slideIndex] = { ...cur, layers: cur.layers.map((l) => (l.id === id ? next : l)) }
        const key = next.kind === 'text' ? next.linkedKey : null
        if (key) {
          for (let i = 0; i < list.length; i++) {
            if (i === slideIndex) continue
            let changed = false
            const mirrored = list[i].layers.map((l) => {
              if (l.kind === 'text' && l.linkedKey === key) {
                changed = true
                // Only text layers carry the text and style a linked box mirrors.
                if (next.kind !== 'text') return l
                return { ...l, text: next.text, style: next.style }
              }
              return l
            })
            if (changed) list[i] = { ...list[i], layers: mirrored }
          }
        }
        return { ...d, slides: list }
      }, coalesce)
    },
    [commit, slideIndex]
  )

  const insertLayer = useCallback(
    (layer: Layer) => {
      const target = slides.length === 0 ? 0 : Math.min(slideIndex, slides.length - 1)
      commitSlides((list) => {
        const next = list.length === 0 ? themeNewSlides([textSlide('')], itemTheme) : list.slice()
        next[target] = { ...next[target], layers: [...next[target].layers, layer] }
        return next
      })
      setSlideIndex(target)
      setSelection([layer.id])
      setEditingLayerId(null)
      setPanel(panelForKind(layer.kind))
      setPop(null)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [commitSlides, itemTheme, slideIndex, slides.length]
  )

  // Renewed every render, so a pick lands on the slide and layer selected now.
  takePick.current = (pick: EditorMediaPick): void => {
    const purpose = mediaFor.current
    mediaFor.current = 'layer'
    // A player from a YouTube or Vimeo link can only be a layer, whatever it was picked for.
    if (!pick.embed && purpose === 'background' && slide) {
      updateSlideAt(slideIndex, (sl) => ({
        ...sl,
        background: {
          ...sl.background,
          type: pick.kind,
          value: pick.assetId ? '' : (pick.url ?? ''),
          assetId: pick.assetId,
          fit: sl.background.fit ?? 'cover',
          ...(pick.kind === 'video' ? { loop: true, autoplay: true, muted: true } : {})
        }
      }))
      return
    }
    const picture = primaryLayer
    if (!pick.embed && purpose === 'layerFile' && picture && (picture.kind === 'image' || picture.kind === 'video')) {
      updateLayer(
        picture.id,
        (l) => ({ ...l, assetId: pick.assetId ?? null, url: pick.assetId ? null : (pick.url ?? null) }) as Layer
      )
      return
    }
    insertLayer(
      pick.embed ? pick.layer : makeMedia(pick.kind, pick.assetId ?? null, pick.assetId ? null : (pick.url ?? null))
    )
  }

  const addSlide = useCallback(() => {
    const at = slides.length
    commitSlides((list) => [
      ...list,
      // In the item's theme; the preset shows only in an item without one.
      ...themeNewSlides(
        [
          textSlide('New slide', {
            background: { type: 'gradient', value: PRESET_BACKGROUNDS[list.length % PRESET_BACKGROUNDS.length] }
          })
        ],
        itemTheme
      )
    ])
    setSlideIndex(at)
    setSelection([])
  }, [commitSlides, itemTheme, slides.length])

  const removeSlide = useCallback(
    (index: number) => {
      commitSlides((list) => list.filter((_, i) => i !== index))
      setSlideIndex((i) => Math.max(0, Math.min(i, slides.length - 2)))
      setSelection([])
    },
    [commitSlides, slides.length]
  )

  const duplicateSlide = useCallback(
    (index: number) => {
      commitSlides((list) => {
        const copy: Slide = {
          ...list[index],
          id: newId(),
          layers: list[index].layers.map((l) => ({ ...l, id: copiedLayerId(l, newId) }))
        }
        const next = list.slice()
        next.splice(index + 1, 0, copy)
        return next
      })
      setSlideIndex(index + 1)
    },
    [commitSlides]
  )

  const moveSlide = useCallback(
    (from: number, to: number) => {
      commitSlides((list) => {
        const next = list.slice()
        const [moved] = next.splice(from, 1)
        if (!moved) return list
        next.splice(to, 0, moved)
        return next
      })
      setSlideIndex(to)
    },
    [commitSlides]
  )

  /** Splits the slide's first text box on blank lines into one slide each. */
  const splitSlide = useCallback(
    (index: number) => {
      commitSlides((list) => {
        const src = list[index]
        const text = src.layers.find((l): l is TextLayer => l.kind === 'text')
        if (!text) return list
        const parts = text.text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
        if (parts.length < 2) return list
        const made = parts.map((part) => ({
          ...src,
          id: newId(),
          layers: src.layers.map((l) =>
            l.id === text.id ? ({ ...l, id: newId(), text: part } as Layer) : { ...l, id: copiedLayerId(l, newId) }
          )
        }))
        const next = list.slice()
        next.splice(index, 1, ...made)
        return next
      })
    },
    [commitSlides]
  )

  const deleteSelection = useCallback(() => {
    if (selection.length === 0) return
    setLayers(layers.filter((l) => !selection.includes(l.id)))
    setSelection([])
    setEditingLayerId(null)
  }, [layers, selection, setLayers])

  const duplicateSelection = useCallback(() => {
    if (selection.length === 0) return
    const copies = selectedLayers.map(cloneLayer)
    setLayers([...layers, ...copies])
    setSelection(copies.map((c) => c.id))
  }, [layers, selection.length, selectedLayers, setLayers])

  const nudge = useCallback(
    (dx: number, dy: number) => {
      if (selection.length === 0) return
      setLayers(
        layers.map((l) =>
          selection.includes(l.id) && !l.locked
            ? ({ ...l, rect: { ...l.rect, x: l.rect.x + dx, y: l.rect.y + dy } } as Layer)
            : l
        ),
        `nudge:${selection.join(',')}`
      )
    },
    [layers, selection, setLayers]
  )

  const reorderLayer = useCallback(
    (from: number, to: number) => {
      const next = layers.slice()
      const [moved] = next.splice(from, 1)
      if (!moved) return
      next.splice(Math.max(0, Math.min(to, next.length)), 0, moved)
      setLayers(next)
    },
    [layers, setLayers]
  )

  /* ---------------------------------------------------------- select */

  const selectLayer = useCallback(
    (ids: string[]) => {
      setSelection(ids)
      if (ids.length === 1) {
        const l = layers.find((x) => x.id === ids[0])
        if (l) setPanel(panelForKind(l.kind))
      } else if (ids.length > 1) {
        setPanel('layer')
      }
    },
    [layers]
  )

  const selectSlideAt = useCallback(
    (i: number) => {
      setSlideIndex(i)
      setSelection([])
      setEditingLayerId(null)
      if (!single) selectSlide(i)
    },
    [selectSlide, single]
  )

  // Keep the index inside the deck as slides come and go.
  useEffect(() => {
    if (slideIndex > slides.length - 1) setSlideIndex(Math.max(0, slides.length - 1))
  }, [slides.length, slideIndex])

  /* ------------------------------------------------------------ save */

  const saveNow = useCallback(
    async (thenClose: boolean) => {
      setSaving(true)
      try {
        if (overlayMode && doc.slides[0] && (prop || messageTheme)) {
          const name = doc.name.trim()
          if (prop) {
            await saveProp({ ...prop, name: name || prop.name, slide: doc.slides[0], updatedAt: Date.now() })
            push('success', `Saved “${name || prop.name}”`)
          } else if (messageTheme) {
            await saveMessageTheme({
              ...messageTheme,
              name: name || messageTheme.name,
              slide: doc.slides[0],
              textLayerId: doc.messageTextLayerId ?? null,
              updatedAt: Date.now()
            })
            push('success', `Saved “${name || messageTheme.name}”`)
          }
        } else if (themeMode && theme) {
          await saveTheme(themeFrom(theme, doc))
          push('success', `Saved theme “${doc.name || theme.name}”`)
        } else if (item) {
          await updateItem(item.id, (it) => ({
            ...it,
            name: doc.name.trim() || it.name,
            artist: doc.artist,
            copyright: doc.copyright,
            ccli: doc.ccli,
            slides: doc.slides
          }))
          externalRef.current = doc.slides
          push('success', `Saved ${doc.slides.length} slide${doc.slides.length === 1 ? '' : 's'}`)
        } else {
          push('warn', 'Nothing to save')
          return
        }
        history.markSaved()
        if (thenClose) close()
      } catch (err) {
        push('error', `Could not save: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setSaving(false)
      }
    },
    [
      close,
      doc,
      history,
      item,
      messageTheme,
      overlayMode,
      prop,
      push,
      saveMessageTheme,
      saveProp,
      saveTheme,
      theme,
      themeMode,
      updateItem
    ]
  )

  const saveAsTheme = useCallback(
    async (name: string) => {
      const src = slide
      const primary = src?.layers.find((l): l is TextLayer => l.kind === 'text')
      const now = Date.now()
      const next: Theme = {
        id: newId(),
        name,
        system: false,
        active: true,
        background: src?.background ?? { type: 'gradient', value: PRESET_BACKGROUNDS[0] },
        textStyle: primary?.style ?? defaultTextStyle(),
        layers: (src?.layers ?? []).filter((l) => l.id !== primary?.id),
        sampleText: primary?.text || 'This is a line of text',
        createdAt: now,
        updatedAt: now
      }
      try {
        await saveTheme(next)
        push('success', `Theme “${name}” created from this slide`)
      } catch (err) {
        push('error', `Could not save the theme: ${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [push, saveTheme, slide]
  )

  const attemptClose = useCallback(() => {
    if (dirty) setConfirmClose(true)
    else close()
  }, [close, dirty])

  const exportImages = useCallback(async () => {
    if (!item) return
    setExporting(true)
    try {
      // The exporter reads the library, so unsaved edits are written first —
      // otherwise the PNGs would not match what is on the canvas.
      if (dirty) await saveNow(false)
      const res = await window.autosermon['doc:exportSlideImages'](item.id)
      if (!res.canceled && res.path) push('success', `Slide images written to ${res.path}`)
    } catch (err) {
      push('error', `Export failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExporting(false)
    }
  }, [dirty, item, push, saveNow])

  /* -------------------------------------------------------- keyboard */

  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = (e: KeyboardEvent): void => {
    const st = useStore.getState()
    // Anything stacked above the editor owns the keyboard.
    if (st.mediaModal || st.searchOpen || confirmClose || confirmDiscard || renaming || themePrompt) return

    const el = e.target as HTMLElement | null
    const typing =
      !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
    const mod = e.metaKey || e.ctrlKey
    const stop = (): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }

    if (e.key === 'Escape' && menuOpen) {
      stop()
      closeMenu()
      return
    }

    if (e.key === 'Escape') {
      stop()
      if (editingLayerId) setEditingLayerId(null)
      else if (pop) setPop(null)
      else if (selection.length) setSelection([])
      else attemptClose()
      return
    }

    if (mod && e.key.toLowerCase() === 's') {
      stop()
      void saveNow(false)
      return
    }

    if (typing) return

    if (mod && e.key.toLowerCase() === 'z') {
      stop()
      if (e.shiftKey) history.redo()
      else history.undo()
      return
    }
    if (mod && e.key.toLowerCase() === 'd') {
      stop()
      if (selection.length) duplicateSelection()
      // A prop or a theme is one slide; there is no second to make.
      else if (slide && !single) duplicateSlide(slideIndex)
      return
    }
    if (mod && e.key.toLowerCase() === 'c' && slide) {
      stop()
      clipboard.current = slide
      push('info', 'Slide copied')
      return
    }
    if (mod && e.key.toLowerCase() === 'v' && clipboard.current && !single) {
      stop()
      const src = clipboard.current
      commitSlides((list) => {
        const copy: Slide = { ...src, id: newId(), layers: src.layers.map((l) => ({ ...l, id: copiedLayerId(l, newId) })) }
        const next = list.slice()
        next.splice(slideIndex + 1, 0, copy)
        return next
      })
      setSlideIndex(slideIndex + 1)
      return
    }
    if (mod && e.key.toLowerCase() === 'a') {
      stop()
      setSelection(layers.filter((l) => !l.locked).map((l) => l.id))
      setPanel('layer')
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      stop()
      deleteSelection()
      return
    }
    if (e.key.startsWith('Arrow')) {
      if (selection.length) {
        stop()
        const step = (prefs.snap ? 10 : 1) * (e.shiftKey ? 10 : 1)
        nudge(
          e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
          e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        )
        return
      }
      // No selection: walk the deck instead of advancing the live output.
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        stop()
        if (slideIndex > 0) selectSlideAt(slideIndex - 1)
        return
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        stop()
        if (slideIndex < slides.length - 1) selectSlideAt(slideIndex + 1)
        return
      }
    }
    if (e.key.toLowerCase() === 'h') {
      stop()
      setHand((v) => !v)
      return
    }
    // T adds a text box, as Add text box on the canvas menu says.
    if (e.key.toLowerCase() === 't' && !mod && !e.altKey && (item || theme || overlayRecord)) {
      stop()
      insertLayer(makeText())
      return
    }
    if (e.key === 'Enter' && e.shiftKey && item && slide) {
      stop()
      void goLive({ type: 'slide', itemId: item.id, slideIndex, slide }, `${item.id}:${slideIndex}`)
      return
    }
    if (e.key === 'Enter' && primaryLayer?.kind === 'text') {
      stop()
      setEditingLayerId(primaryLayer.id)
      return
    }
    // The command palette and settings shortcuts stay global; swallow the rest so
    // service hotkeys (space, arrows, song letters) cannot fire from the editor.
    if (mod && (e.key.toLowerCase() === 'k' || e.key === ',')) return
    e.stopImmediatePropagation()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyHandler.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /* ----------------------------------------------------------- menus */

  const slideMenuItems = (i: number): MenuItemSpec[] => {
    const target = slides[i]
    const canSplit = !!target?.layers.some(
      (l) => l.kind === 'text' && l.text.split(/\n\s*\n/).filter((p) => p.trim()).length > 1
    )
    return [
      {
        label: 'Go live',
        right: keyLabel('Shift+Enter'),
        disabled: !item,
        onSelect: () => {
          if (item && target) void goLive({ type: 'slide', itemId: item.id, slideIndex: i, slide: target }, `${item.id}:${i}`)
        }
      },
      { label: 'Copy slide', right: keyLabel('Mod+C'), onSelect: () => { clipboard.current = target ?? null } },
      { label: 'Duplicate', right: keyLabel('Mod+D'), disabled: single, onSelect: () => duplicateSlide(i) },
      { sep: true },
      {
        label: 'Group',
        items: [
          { label: 'Ungroup', onSelect: () => updateSlideAt(i, (sl) => ({ ...sl, group: undefined })) },
          ...GROUPS.map(([name, color]) => ({
            label: name,
            dot: color,
            checked: target?.group === name,
            onSelect: () => updateSlideAt(i, (sl) => ({ ...sl, group: name }))
          }))
        ]
      },
      {
        label: 'Transition',
        items: TRANSITIONS.map((t) => ({
          label: t.label,
          checked: target?.transition.kind === t.value,
          onSelect: () =>
            updateSlideAt(i, (sl) => ({ ...sl, transition: { ...sl.transition, kind: t.value } }))
        }))
      },
      { sep: true },
      { label: 'Move up', disabled: i === 0, onSelect: () => moveSlide(i, i - 1) },
      { label: 'Move down', disabled: i >= slides.length - 1, onSelect: () => moveSlide(i, i + 1) },
      {
        label: 'Split on blank lines',
        disabled: !canSplit || single,
        onSelect: () => splitSlide(i)
      },
      { sep: true },
      { label: 'Delete slide', danger: true, disabled: single, onSelect: () => removeSlide(i) }
    ]
  }

  const layerMenuItems = (id: string): MenuItemSpec[] => {
    const index = layers.findIndex((l) => l.id === id)
    const l = layers[index]
    if (!l) return []
    return [
      { label: 'Rename', onSelect: () => setRenaming({ id, name: l.name }) },
      {
        label: 'Duplicate',
        right: keyLabel('Mod+D'),
        onSelect: () => {
          const copy = cloneLayer(l)
          const next = layers.slice()
          next.splice(index + 1, 0, copy)
          setLayers(next)
          setSelection([copy.id])
        }
      },
      { label: 'Bring forward', disabled: index >= layers.length - 1, onSelect: () => reorderLayer(index, index + 1) },
      { label: 'Send backward', disabled: index <= 0, onSelect: () => reorderLayer(index, index - 1) },
      {
        label: l.visible ? 'Hide' : 'Show',
        onSelect: () => updateLayer(id, (x) => ({ ...x, visible: !x.visible } as Layer))
      },
      { sep: true },
      {
        label: 'Delete',
        danger: true,
        right: '⌫',
        onSelect: () => {
          setLayers(layers.filter((x) => x.id !== id))
          setSelection((sel) => sel.filter((x) => x !== id))
        }
      }
    ]
  }

  const canvasMenuItems = (): MenuItemSpec[] => [
    { label: 'Add text box', right: 'T', onSelect: () => insertLayer(makeText()) },
    { label: 'Add timer', onSelect: () => insertLayer(makeTimer()) },
    { label: 'Add HTML layer', onSelect: () => insertLayer(makeHtml()) },
    { sep: true },
    {
      label: 'Paste slide',
      right: keyLabel('Mod+V'),
      disabled: !clipboard.current || single,
      onSelect: () => {
        const src = clipboard.current
        if (!src) return
        commitSlides((list) => {
          const copy: Slide = { ...src, id: newId(), layers: src.layers.map((l) => ({ ...l, id: copiedLayerId(l, newId) })) }
          const next = list.slice()
          next.splice(slideIndex + 1, 0, copy)
          return next
        })
        setSlideIndex(slideIndex + 1)
      }
    },
    {
      label: 'Select all layers',
      right: keyLabel('Mod+A'),
      disabled: layers.length === 0,
      onSelect: () => {
        setSelection(layers.map((l) => l.id))
        setPanel('layer')
      }
    },
    { label: 'Deselect', disabled: selection.length === 0, onSelect: () => setSelection([]) },
    { sep: true },
    { label: 'Slide properties', onSelect: () => setPanel('slide') }
  ]

  const saveMenuItems: MenuItemSpec[] = [
    // No shortcut: Ctrl+S is Save, and keeps the editor open.
    { label: 'Save and close', onSelect: () => void saveNow(true) },
    ...(overlayMode ? [] : [{ label: 'Save as theme…', onSelect: () => setThemePrompt(true) }]),
    { sep: true },
    { label: 'Discard changes', danger: true, disabled: !dirty, onSelect: () => setConfirmDiscard(true) }
  ]

  /* ---------------------------------------------------------- panels */

  const { initialSizes, onSizes } = useLocalPanelSizes('editor', settings?.panels, savePanelSizes, PANEL_IDS)

  const surface = surfaceById(prefs.surface)
  // What is on the wall, not what this window last sent: see lib/live.ts.
  const liveIndex = liveSlideIndex(program, item?.id ?? null)
  const sessionName = schedule?.sessions.find((x) => x.id === timer.currentSessionId)?.name

  const tools: Array<{ glyph: string; title: string; onClick: (e: React.MouseEvent) => void; on?: boolean }> = [
    { glyph: 'T', title: 'Text box', onClick: () => insertLayer(makeText()) },
    { glyph: '◷', title: 'Timer', onClick: () => insertLayer(makeTimer()) },
    // A picture or a video as a layer on this slide, which is what these do; not a slide of their own.
    { glyph: '▣', title: 'Image', onClick: () => pickMedia('image', 'layer') },
    { glyph: '▶', title: 'Video', onClick: () => pickMedia('video', 'layer') },
    { glyph: '✦', title: 'Insert icon', on: pop === 'icon', onClick: () => setPop((p) => (p === 'icon' ? null : 'icon')) },
    { glyph: '▢', title: 'Insert shape', on: pop === 'shape', onClick: () => setPop((p) => (p === 'shape' ? null : 'shape')) },
    { glyph: '</>', title: 'HTML layer', onClick: () => insertLayer(makeHtml()) }
  ]

  const iconMatches = ICONS.filter(([, name]) => name.includes(iconQuery.trim().toLowerCase()))

  /* ------------------------------------------------------ inspectors */

  const styleOf = (l: Layer | null): TextStyle | null =>
    l && (l.kind === 'text' || l.kind === 'timer') ? l.style : null

  const patchStyle = (patch: Partial<TextStyle>, coalesce?: string): void => {
    if (!primaryLayer || !styleOf(primaryLayer)) return
    updateLayer(
      primaryLayer.id,
      (l) => (l.kind === 'text' || l.kind === 'timer' ? ({ ...l, style: { ...l.style, ...patch } } as Layer) : l),
      coalesce
    )
  }

  const highlightColor =
    layers.find((l): l is TextLayer => l.kind === 'text')?.style.highlightColor ?? '#8b9cf5'

  const inspector = ((): React.ReactNode => {
    if (panel === 'text')
      return (
        <InspectorText
          layer={primaryLayer}
          onStyle={patchStyle}
          onTimer={(patch) => {
            if (primaryLayer?.kind !== 'timer') return
            updateLayer(primaryLayer.id, (l) => ({ ...l, ...patch } as Layer))
          }}
          onLinked={(linked) => {
            if (primaryLayer?.kind !== 'text') return
            // Boxes link by their slot on the slide, so the first text box on
            // every slide shares one key ("main") and mirrors across the deck.
            const slot = layers.filter((l) => l.kind === 'text').findIndex((l) => l.id === primaryLayer.id)
            const key = slot <= 0 ? 'main' : `box${slot}`
            updateLayer(primaryLayer.id, (l) =>
              l.kind === 'text' ? ({ ...l, linkedKey: linked ? key : null } as Layer) : l
            )
          }}
          onDuplicate={duplicateSelection}
          onDelete={deleteSelection}
          onAddText={() => insertLayer(makeText())}
          onScroll={(scroll, coalesce) => {
            if (primaryLayer?.kind !== 'text') return
            updateLayer(primaryLayer.id, (l) => (l.kind === 'text' ? ({ ...l, scroll } as Layer) : l), coalesce)
          }}
          messageText={
            overlay?.kind === 'messageTheme' && primaryLayer?.kind === 'text'
              ? {
                  // The box it names, else the first text box: the same rule the screens use.
                  on:
                    (layers.find((l) => l.kind === 'text' && l.id === doc.messageTextLayerId) ??
                      layers.find((l) => l.kind === 'text'))?.id === primaryLayer.id,
                  onChange: (on) => commit((d) => ({ ...d, messageTextLayerId: on ? primaryLayer.id : null }))
                }
              : undefined
          }
        />
      )
    if (panel === 'html')
      return (
        <InspectorHtml
          layer={primaryLayer}
          onHtml={(html) => primaryLayer && updateLayer(primaryLayer.id, (l) => ({ ...l, html } as Layer), `html:${primaryLayer.id}`)}
          onCss={(css) => primaryLayer && updateLayer(primaryLayer.id, (l) => ({ ...l, css } as Layer), `css:${primaryLayer.id}`)}
          onDuplicate={duplicateSelection}
          onDelete={deleteSelection}
          onAddHtml={() => insertLayer(makeHtml())}
        />
      )
    if (panel === 'layer')
      return (
        <InspectorLayer
          layer={primaryLayer}
          media={media}
          onRect={(rect, coalesce) =>
            primaryLayer && updateLayer(primaryLayer.id, (l) => ({ ...l, rect } as Layer), coalesce)
          }
          onOpacity={(opacity) => primaryLayer && updateLayer(primaryLayer.id, (l) => ({ ...l, opacity } as Layer), `op:${primaryLayer.id}`)}
          onFill={(color) => {
            if (!primaryLayer) return
            updateLayer(primaryLayer.id, (l) => {
              if (l.kind === 'shape') return { ...l, fill: color }
              if (l.kind === 'icon') return { ...l, color }
              if (l.kind === 'text' || l.kind === 'timer') return { ...l, style: { ...l.style, color } } as Layer
              return l
            }, `fill:${primaryLayer.id}`)
          }}
          onStroke={(stroke) => {
            if (!primaryLayer) return
            updateLayer(primaryLayer.id, (l) => {
              if (l.kind === 'shape') return { ...l, stroke }
              if (l.kind === 'text' || l.kind === 'timer') return { ...l, style: { ...l.style, stroke } } as Layer
              return l
            })
          }}
          onRadius={(radius) =>
            primaryLayer && updateLayer(primaryLayer.id, (l) =>
              l.kind === 'shape' || l.kind === 'image' || l.kind === 'video' ? ({ ...l, radius } as Layer) : l
            )
          }
          onMedia={(patch) =>
            primaryLayer &&
            updateLayer(primaryLayer.id, (l) => (l.kind === 'image' || l.kind === 'video' ? ({ ...l, ...patch } as Layer) : l))
          }
          onPickMedia={(kind) => pickMedia(kind, 'layerFile')}
          onDuplicate={duplicateSelection}
          onDelete={deleteSelection}
        />
      )
    if (panel === 'slide')
      return (
        <InspectorSlide
          themeMode={themeMode}
          nameField={
            overlay?.kind === 'prop'
              ? { label: 'Prop name', placeholder: 'Untitled prop' }
              : overlay?.kind === 'messageTheme'
                ? { label: 'Theme name', placeholder: 'Untitled message theme' }
                : undefined
          }
          meta={{ name: doc.name, artist: doc.artist, copyright: doc.copyright, ccli: doc.ccli }}
          slide={slide}
          media={media}
          highlightColor={highlightColor}
          hasTextLayer={layers.some((l) => l.kind === 'text')}
          onMeta={(patch, coalesce) => commit((d) => ({ ...d, ...patch }), coalesce)}
          onBackground={(background: Background) => updateSlideAt(slideIndex, (sl) => ({ ...sl, background }))}
          onHighlight={(highlight) =>
            updateSlideAt(slideIndex, (sl) => ({
              ...sl,
              layers: sl.layers.map((l) =>
                l.kind === 'text' ? ({ ...l, style: { ...l.style, highlightColor: highlight } } as Layer) : l
              )
            }), 'highlight')
          }
          onPickMedia={(kind: 'image' | 'video') => pickMedia(kind, 'background')}
        />
      )
    return (
      <InspectorCanvas
        surfaceId={prefs.surface}
        safeArea={prefs.safeArea}
        snap={prefs.snap}
        onSurface={(id) => setPrefs({ surface: id })}
        onSafeArea={(on) => setPrefs({ safeArea: on })}
        onSnap={(on) => setPrefs({ snap: on })}
      />
    )
  })()

  /* ----------------------------------------------------------- render */

  const noTarget = !item && !theme && !overlayRecord

  return (
    <div className={s.overlay} data-screen-label={editorTitle}>
      <header className={s.header}>
        <button type="button" className={s.ghostBtn} title="Back (Esc)" onClick={attemptClose}>
          ← Back
        </button>
        <div className={s.titleWrap}>
          <span className={s.title}>{editorTitle}</span>
          <span className={cx(s.sub, 'truncate')}>
            {overlay?.kind === 'prop'
              ? doc.name || 'Untitled prop'
              : overlay?.kind === 'messageTheme'
                ? doc.name || 'Untitled message theme'
                : themeMode
                  ? doc.name || 'Untitled theme'
                  : doc.name || 'Untitled item'}
          </span>
        </div>
        {themeMode && (
          <span className={s.themePill}>
            <Dot color="var(--warning)" />
            Editing theme · {doc.name}
          </span>
        )}

        <div className="spacer" />

        <div className={s.toolGroup}>
          {tools.map((t) => (
            <button
              key={t.glyph}
              type="button"
              className={cx(s.toolBtn, t.on && s.toolBtnOn)}
              title={t.title}
              aria-label={t.title}
              disabled={noTarget}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={t.onClick}
            >
              {t.glyph}
            </button>
          ))}

          <Popover
            open={pop === 'icon'}
            onClose={() => setPop(null)}
            className={s.pop}
            style={{ top: 36, left: '50%', transform: 'translateX(-50%)', width: 300, zIndex: 80 }}
          >
            <div className={s.popTitle}>
              Insert icon
              <input
                className={s.popSearch}
                placeholder="Search"
                value={iconQuery}
                aria-label="Search icons"
                onChange={(e) => setIconQuery(e.target.value)}
              />
            </div>
            <div className={s.iconGrid}>
              {iconMatches.map(([glyph, name]) => (
                <button
                  key={glyph}
                  type="button"
                  className={s.iconCell}
                  title={`Insert ${name}`}
                  aria-label={`Insert ${name}`}
                  onClick={() => insertLayer(makeIcon(glyph, name))}
                >
                  {glyph}
                </button>
              ))}
              {iconMatches.length === 0 && (
                <p className={s.note} style={{ gridColumn: '1 / -1' }}>
                  No icon matches “{iconQuery}”
                </p>
              )}
            </div>
          </Popover>

          <Popover
            open={pop === 'shape'}
            onClose={() => setPop(null)}
            className={s.pop}
            style={{ top: 36, left: '50%', transform: 'translateX(-50%)', width: 280, zIndex: 80 }}
          >
            <div className={s.popTitle}>Insert shape</div>
            <div className={s.shapeGrid}>
              {SHAPES.map((sh) => (
                <button
                  key={sh.name}
                  type="button"
                  className={s.shapeBtn}
                  onClick={() => insertLayer(makeShape(sh))}
                >
                  <span className={s.shapeSwatch} style={{ borderRadius: sh.radius }} />
                  {sh.name}
                </button>
              ))}
            </div>
          </Popover>
        </div>

        <div className={s.toolGroup} style={{ marginLeft: 8 }}>
          <button
            type="button"
            className={s.toolBtn}
            title={`Undo (${keyLabel('Mod+Z')})`}
            aria-label="Undo"
            disabled={!history.canUndo}
            onClick={history.undo}
          >
            ↶
          </button>
          <button
            type="button"
            className={s.toolBtn}
            title={`Redo (${keyLabel('Mod+Shift+Z')})`}
            aria-label="Redo"
            disabled={!history.canRedo}
            onClick={history.redo}
          >
            ↷
          </button>
        </div>

        <div style={{ position: 'relative', marginLeft: 8 }}>
          <button
            type="button"
            className={cx(s.textBtn, pop === 'anim' && s.textBtnOn)}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setPop((p) => (p === 'anim' ? null : 'anim'))}
          >
            Animations
          </button>
          <Popover
            open={pop === 'anim'}
            onClose={() => setPop(null)}
            className={s.pop}
            style={{ top: 36, right: 0, width: 300, zIndex: 80 }}
          >
            <div className={s.popTitle}>Slide transition</div>
            <div className={s.group}>
              {TRANSITIONS.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  className={cx(s.groupBtn, slide?.transition.kind === t.value && s.groupBtnOn)}
                  disabled={!slide}
                  onClick={() =>
                    updateSlideAt(slideIndex, (sl) => ({ ...sl, transition: { ...sl.transition, kind: t.value } }))
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className={s.fieldLabel} style={{ marginTop: 10 }}>
              <div className={s.rowBetween}>
                Duration
                <span className={s.mono}>{slide?.transition.duration ?? 0}ms</span>
              </div>
              <input
                type="range"
                min={0}
                max={1500}
                step={20}
                value={slide?.transition.duration ?? 220}
                aria-label="Transition duration"
                disabled={!slide}
                onChange={(e) =>
                  updateSlideAt(
                    slideIndex,
                    (sl) => ({ ...sl, transition: { ...sl.transition, duration: Number(e.target.value) } }),
                    'trans'
                  )
                }
                style={{ width: '100%' }}
              />
            </div>

            <div className={s.popTitle} style={{ paddingTop: 12 }}>
              Layer entrance
            </div>
            {layers.length === 0 ? (
              <p className={s.note}>No layers</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 180, overflow: 'auto' }}>
                {layers.map((l) => (
                  <div key={l.id} className={s.inline}>
                    <span className={s.layerGlyph}>{LAYER_GLYPH[l.kind]}</span>
                    <span className={cx(s.layerName, 'truncate')} style={{ fontSize: 12 }}>
                      {l.name}
                    </span>
                    <Select
                      value={entrances[l.id] ?? 'none'}
                      title={`Entrance for ${l.name}`}
                      style={{ height: 26, width: 110 }}
                      onChange={(e) => setEntrances((prev) => ({ ...prev, [l.id]: e.target.value as Entrance }))}
                      options={ENTRANCES.map((x) => ({ value: x.value, label: x.label }))}
                    />
                  </div>
                ))}
              </div>
            )}
            <p className={s.note} style={{ paddingTop: 8 }}>
              Entrances preview in the editor only
            </p>
            <Button block size="md" style={{ marginTop: 8 }} onClick={() => setPlayToken((t) => t + 1)}>
              ▶ Play preview
            </Button>
          </Popover>
        </div>

        <div className="spacer" />

        {dirty && (
          <span className={s.unsaved}>Unsaved changes</span>
        )}
        <button type="button" className={s.ghostBtn} onClick={attemptClose}>
          Close
        </button>
        <div className={s.saveWrap}>
          <button
            type="button"
            className={s.saveBtn}
            title={`Save (${keyLabel('Mod+S')})`}
            disabled={saving || noTarget}
            onClick={() => void saveNow(false)}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className={s.saveCaret}
            title="Save options"
            aria-label="Save options"
            disabled={saving || noTarget}
            onClick={(e) => openUnder(e, saveMenuItems, 200)}
          >
            ▾
          </button>
        </div>
      </header>

      {noTarget ? (
        <div className={s.errorPane}>
          <div className={s.errorCard}>
            <Badge mono>Nothing to edit</Badge>
            <p className={s.note}>
              {overlayMode ? 'It may have been deleted' : 'This item or theme may have been deleted'}
            </p>
            <Button variant="primary" onClick={close}>
              {overlayMode ? 'Back' : 'Back to service'}
            </Button>
          </div>
        </div>
      ) : (
        <PanelGroup
          id="editor"
          className={s.body}
          panels={[
            { id: 'slides', defaultSize: 220, minSize: 180, maxSize: 420 },
            { id: 'stage', flex: true },
            { id: 'inspector', defaultSize: 320, minSize: 260, maxSize: 520 }
          ]}
          initialSizes={initialSizes}
          onSizes={onSizes}
        >
          <aside className={s.leftPane}>
            <SlideList
              slides={slides}
              index={slideIndex}
              liveIndex={liveIndex}
              themeMode={single}
              label={overlay?.kind === 'prop' ? 'Prop' : overlay?.kind === 'messageTheme' ? 'Message theme' : undefined}
              timerSeconds={timer.remaining}
              timerLabel={sessionName}
              timerActive={timer.running}
              resolveAsset={resolveAsset}
              exporting={exporting}
              onSelect={selectSlideAt}
              onReorder={moveSlide}
              onContextMenu={(i, e) => {
                selectSlideAt(i)
                openAt(e, slideMenuItems(i))
              }}
              onAdd={addSlide}
              onExport={() => void exportImages()}
            />
            <LayerList
              layers={layers}
              selection={selection}
              onSelect={(id, additive) =>
                selectLayer(additive ? (selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id]) : [id])
              }
              onToggleVisible={(id) => updateLayer(id, (l) => ({ ...l, visible: !l.visible } as Layer))}
              onReorder={reorderLayer}
              onContextMenu={(id, e) => {
                if (!selection.includes(id)) selectLayer([id])
                openAt(e, layerMenuItems(id))
              }}
            />
          </aside>

          <section className={s.stage}>
            <EditorCanvas
              slide={slide}
              surface={surface}
              zoom={zoom}
              selection={selection}
              editingLayerId={editingLayerId}
              snap={prefs.snap}
              safeArea={prefs.safeArea}
              rulers={prefs.rulers}
              hand={hand}
              timerSeconds={timer.remaining}
              timerLabel={sessionName}
              timerActive={timer.running}
              resolveAsset={resolveAsset}
              playToken={playToken}
              entrances={entrances}
              onSelect={selectLayer}
              onEditLayer={setEditingLayerId}
              onEditText={(id, text) =>
                updateLayer(id, (l) => (l.kind === 'text' ? ({ ...l, text } as Layer) : l), `text:${id}`)
              }
              onLayersChange={setLayers}
              onLayerContextMenu={(id, e) => openAt(e, layerMenuItems(id))}
              onCanvasContextMenu={(e) => openAt(e, canvasMenuItems())}
              onZoomPercent={setZoomPercent}
              onAddSlide={addSlide}
            />

            {!single && (
              <SlideNotes
                value={slide ? (slide.notes ?? '') : null}
                height={prefs.notesHeight}
                onHeight={(notesHeight) => setPrefs({ notesHeight })}
                onChange={(text) =>
                  updateSlideAt(
                    slideIndex,
                    (sl) => ({ ...sl, notes: text === '' ? undefined : text }),
                    `notes:${slide?.id ?? ''}`
                  )
                }
              />
            )}

            <div className={s.footer}>
              <span>Zoom</span>
              <div className={s.toolGroup} style={{ padding: 0, border: 0, gap: 4 }}>
                {(
                  [
                    ['fit', 'Fit'],
                    [0.5, '50%'],
                    [1, '100%'],
                    [2, '200%']
                  ] as Array<[ZoomMode, string]>
                ).map(([value, label]) => (
                  <button
                    key={String(value)}
                    type="button"
                    className={cx(s.footBtn, zoom === value && s.footBtnOn)}
                    aria-pressed={zoom === value}
                    onClick={() => setZoom(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className={s.zoomPill}>
                {zoom === 'fit' ? 'Fit' : 'Manual'} · {zoomPercent}%
              </span>

              <span className="spacer" />

              <button
                type="button"
                className={cx(s.footBtn, prefs.rulers && s.footBtnOn)}
                aria-pressed={prefs.rulers}
                onClick={() => setPrefs({ rulers: !prefs.rulers })}
              >
                Rulers
              </button>
              <button
                type="button"
                className={cx(s.footBtn, hand && s.footBtnOn)}
                title="Hand tool (H)"
                aria-pressed={hand}
                onClick={() => setHand((v) => !v)}
              >
                Hand
              </button>
              <span className={s.dims} title="Canvas size">
                {surface.width}×{surface.height}
              </span>
            </div>
          </section>

          <aside className={s.rightPane}>
            <div className={s.group}>
              {PANEL_OPTIONS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  className={cx(s.groupBtn, panel === p.value && s.groupBtnOn)}
                  aria-pressed={panel === p.value}
                  onClick={() => setPanel(p.value)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {inspector}
          </aside>
        </PanelGroup>
      )}

      {menu}

      <ConfirmDialog
        open={confirmClose}
        title="Discard unsaved changes?"
        message={
          overlayMode
            ? `Your changes to “${doc.name || 'this'}” will be lost.`
            : `Your changes to ${themeMode ? 'this theme' : `“${doc.name || 'this item'}”`} will be lost.`
        }
        confirmLabel="Discard and close"
        danger
        onConfirm={close}
        onClose={() => setConfirmClose(false)}
      />

      <ConfirmDialog
        open={confirmDiscard}
        title="Discard changes?"
        message="All edits since the last save will be lost."
        confirmLabel="Discard changes"
        danger
        onConfirm={() => {
          history.reset(overlayDoc(overlayRecord) ?? buildDoc(item, theme))
          setSelection([])
          setEditingLayerId(null)
          push('info', 'Changes discarded')
        }}
        onClose={() => setConfirmDiscard(false)}
      />

      <PromptDialog
        open={renaming !== null}
        title="Rename layer"
        label="Layer name"
        defaultValue={renaming?.name ?? ''}
        placeholder="Layer name"
        onSubmit={(name) => {
          if (renaming) updateLayer(renaming.id, (l) => ({ ...l, name } as Layer))
        }}
        onClose={() => setRenaming(null)}
      />

      <PromptDialog
        open={themePrompt}
        title="Save as theme"
        label="Theme name"
        defaultValue={`${doc.name || 'Untitled'} theme`}
        placeholder="Theme name"
        confirmLabel="Create theme"
        onSubmit={(name) => void saveAsTheme(name)}
        onClose={() => setThemePrompt(false)}
      />
    </div>
  )
}
