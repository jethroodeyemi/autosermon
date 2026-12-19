/**
 * Full-screen slide editor.
 *
 * The editor takes a detached copy of the item (or the theme) it was opened
 * for, edits that copy through an undo stack, and writes it back on Save. That
 * is what makes Discard, "Unsaved changes" and Ctrl+Z honest: nothing reaches
 * the library until the operator asks for it.
 *
 * On a prop, a message theme or a slide theme the rail lists every one of its
 * kind, and a click moves to another without closing. Each one opened keeps
 * its own copy and undo stack (editor/drafts.ts); Save writes every one that
 * changed, and Close asks once for them all.
 *
 * Layout is a resizable three-pane PanelGroup — slides, stage, inspector —
 * persisted per booth via settings.panels.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Background,
  QrLayer,
  HtmlLayer,
  IconLayer,
  Layer,
  MediaLayer,
  VideoInputLayer,
  MessageTheme,
  Prop,
  Rect,
  ServiceItem,
  ShapeLayer,
  ShapeName,
  Slide,
  TextLayer,
  TextStyle,
  Theme,
  ThemeTextSlot,
  TimerLayer,
  TransitionKind,
  EditorDraftRecord
} from '@shared/types'
import { CANVAS, PRESET_BACKGROUNDS, defaultTextStyle, textSlide } from '@shared/defaults'
import { MAIN_SLOT, MAIN_SLOT_ID, TEXT_NAMES, freeName, isPlainStack, normalName, roleOf, stackKey, themeStack } from '@shared/text-slots'
import { withActions } from '@shared/slide-actions'
import type { LookMove, SlideAction } from '@shared/types'
import { useStore } from '@/store'
import { markUnsavedWork, useUnsavedWork } from '@/hooks/useUnsavedWork'
import { newId } from '@/lib/id'
import { liveSlideIndex } from '@/lib/live'
import { useStableCallback } from '@/lib/useStableCallback'
import { GROUPS } from '@/theme/tokens'
import {
  Badge,
  Button,
  CameraIcon,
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
import { boundsOf as canvasBoundsOf, EditorCanvas, KEEP_ON_PAGE, PAGE, SURFACE, type ZoomMode } from './editor/EditorCanvas'
import { MotionPanel } from './editor/MotionPanel'
import { MotionPreview, type MotionPlay, type PlayMode } from './editor/MotionPreview'
import { withPatch } from './editor/InspectorLayer'
import { keepOnPage } from '@shared/snap'
import { SlideList } from './editor/SlideList'
import { EntryList, type EntryRow } from './editor/EntryList'
import { LAYER_GLYPH, LayerList } from './editor/LayerList'
import { pickLayers } from './editor/layer-select'
import { InspectorText } from './editor/InspectorText'
import { InspectorSlide } from './editor/InspectorSlide'
import { ThemeVerses } from './editor/ThemeVerses'
import { InspectorLayer, InspectorLayers } from './editor/InspectorLayer'
import { InspectorHtml } from './editor/InspectorHtml'
import { InspectorCanvas } from './editor/InspectorCanvas'
import { useEditorHistory, type EditorDoc } from './editor/useEditorHistory'
import { discardAndLeave } from './editor/leave'
import { titleBarKey } from './editor/titleBarKey'
import { aligned, restacked, type Restack } from './editor/layer-order'
import { receiveEditorMedia, type EditorMediaPick, type PickOutcome } from './editor/media-pick'
import { copiedLayerId, newSlideTheme, themeById, themeNewSlides } from '@/lib/theme'
import { clipLayers, copyLayers, noteSlideCopied, pastesLayers } from '@/lib/editorClipboard'
import { blankMessageTheme, blankProp, copyMessageTheme, copyProp } from '@/lib/overlays'
import { newTheme } from '@/screens/settings/pages/ThemesPage'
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
  { name: 'Arrow', shape: 'arrow', radius: '0', corner: 0 },
  { name: 'Parallelogram', shape: 'parallelogram', radius: '0', corner: 0 }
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
  safeArea: boolean
  snap: boolean
  /** Layers line up with the slide's edges and centre, and with each other, as they move. */
  guides: boolean
  rulers: boolean
  /** Height of the notes under the canvas, in pixels. */
  notesHeight: number
}

const PREFS_KEY = 'autosermon.editor.prefs'

const readPrefs = (): Prefs => {
  const fallback: Prefs = { safeArea: true, snap: true, guides: true, rulers: false, notesHeight: 120 }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Prefs>
    return {
      safeArea: parsed.safeArea ?? fallback.safeArea,
      snap: parsed.snap ?? fallback.snap,
      guides: parsed.guides ?? fallback.guides,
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

/** Where a theme's sample words sit when the theme leaves them where each slide has them. */
const THEME_TEXT_RECT: Rect = { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 }

const themeToSlide = (theme: Theme): Slide => ({
  id: `theme:${theme.id}`,
  kind: 'text',
  title: 'Theme sample',
  background: theme.background,
  transition: { kind: 'fade', duration: 220 },
  // In the order the screens draw them (Theme.stack): the theme's layers under its boxes unless put in front.
  layers: inStackOrder(theme, [
    {
      id: `theme:${theme.id}:text`,
      kind: 'text',
      // The theme's main box, by the name a slide's words are matched with (shared/text-slots.ts).
      name: MAIN_SLOT,
      // Where the theme puts the words, so a lower third is edited as one.
      rect: theme.textRect ? { ...theme.textRect } : { ...THEME_TEXT_RECT },
      rotation: theme.textRotation ?? 0,
      opacity: theme.textOpacity ?? 1,
      visible: true,
      locked: false,
      ...(theme.textEntrance ? { entrance: theme.textEntrance } : {}),
      ...(theme.textMotion ? { motion: theme.textMotion } : {}),
      text: theme.sampleText || 'This is a line of text',
      style: theme.textStyle,
      highlights: [],
      linkedKey: null
    },
    // Its named boxes, each with its sample words where it puts them.
    ...(theme.textSlots ?? []).map(
      (slot): TextLayer => ({
        id: slotLayerId(theme.id, slot.id),
        kind: 'text',
        name: slot.name,
        rect: slot.rect ? { ...slot.rect } : { ...THEME_TEXT_RECT },
        rotation: slot.rotation ?? 0,
        opacity: slot.opacity ?? 1,
        visible: true,
        locked: false,
        ...(slot.entrance ? { entrance: slot.entrance } : {}),
        ...(slot.motion ? { motion: slot.motion } : {}),
        text: slot.sampleText || slot.name,
        style: slot.style,
        highlights: [],
        linkedKey: null
      })
    ),
    ...theme.layers
  ])
})

/** The editor's key for one of a theme's pieces in its stack (Theme.stack). */
const stackKeyOf = (l: Layer): string => {
  const id = l.id
  if (isSampleLayer(l)) return stackKey.text(MAIN_SLOT_ID)
  return isSlotLayer(l) ? stackKey.text(slotIdOf(id)) : stackKey.layer(id)
}

/** A theme's pieces as the editor shows them, back to front in the theme's stack. */
const inStackOrder = (theme: Theme, layers: Layer[]): Layer[] => {
  const at = new Map(themeStack(theme).map((k, i) => [k, i]))
  return layers
    .map((l, i) => ({ l, i, z: at.get(stackKeyOf(l)) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.z - b.z || a.i - b.i)
    .map((x) => x.l)
}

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

/** A theme's own words: the one text box every theme has, found by the id themeToSlide gives it. */
const isSampleLayer = (l: Layer): l is TextLayer => l.kind === 'text' && l.id.startsWith('theme:') && l.id.endsWith(':text')

/** A theme's named text boxes beside its main one: their ids carry the box's own id after this mark. */
const SLOT_MARK = ':slot:'
const slotLayerId = (themeId: string, slotId: string): string => `theme:${themeId}${SLOT_MARK}${slotId}`
const isSlotLayer = (l: Layer): l is TextLayer => l.kind === 'text' && l.id.startsWith('theme:') && l.id.includes(SLOT_MARK)
const slotIdOf = (layerId: string): string => layerId.slice(layerId.indexOf(SLOT_MARK) + SLOT_MARK.length)
/** Every text box a theme styles slides' text boxes with: its main one and its named ones. */
const isThemeBox = (l: Layer): l is TextLayer => isSampleLayer(l) || isSlotLayer(l)

/** The name a new theme text box gets: Title, Subtitle and Reference while the theme has none of each, then Text 2… */
const nextBoxName = (layers: readonly Layer[]): string => {
  const boxes = layers.filter(isThemeBox)
  for (const name of [TEXT_NAMES.title, TEXT_NAMES.subtitle, TEXT_NAMES.reference]) {
    if (!boxes.some((b) => roleOf(b.name) === roleOf(name) || normalName(b.name) === normalName(name))) return name
  }
  return freeName(TEXT_NAMES.text, boxes.map((b) => b.name))
}

/** The theme's named boxes from the editor's slide: each keeps its name, style, place, opacity, turn, entrance and words. */
const slotsFrom = (layers: readonly Layer[]): ThemeTextSlot[] | undefined => {
  const slots = layers.filter(isSlotLayer).map(
    (l): ThemeTextSlot => ({
      id: slotIdOf(l.id),
      name: l.name.trim() || TEXT_NAMES.title,
      style: l.style,
      rect: { ...l.rect },
      opacity: l.opacity,
      rotation: l.rotation,
      ...(l.entrance ? { entrance: l.entrance } : {}),
      ...(l.motion ? { motion: l.motion } : {}),
      sampleText: l.text
    })
  )
  return slots.length ? slots : undefined
}

/**
 * A theme keeps its text boxes' words, style, place, opacity, turn and
 * entrance, its background and its extra layers, and nothing else: no
 * transition, and no text box of its can be hidden, locked, linked,
 * highlighted, scrolled or given a Visibility (nor its main one, Text,
 * renamed). An edit to those
 * was shown, marked unsaved, "saved" and gone on reopening, so a theme
 * document is held to what a theme can store after every edit.
 */
const settledTheme = (doc: EditorDoc): EditorDoc => {
  let changed = false
  const slides = doc.slides.map((sl) => {
    const layers = sl.layers.map((l) => {
      if (!isThemeBox(l)) return l
      const main = isSampleLayer(l)
      const whole =
        (!main || l.name === MAIN_SLOT) &&
        l.visible &&
        !l.locked &&
        l.linkedKey === null &&
        l.highlights.length === 0 &&
        !l.scroll &&
        !l.showWhen
      if (whole) return l
      changed = true
      const { scroll: _scroll, showWhen: _showWhen, ...rest } = l
      return { ...rest, ...(main ? { name: MAIN_SLOT } : {}), visible: true, locked: false, linkedKey: null, highlights: [] } as Layer
    })
    const fade = sl.transition.kind === 'fade' && sl.transition.duration === 220
    if (!fade) changed = true
    const same = layers.every((l, i) => l === sl.layers[i])
    return same && fade ? sl : { ...sl, layers: same ? sl.layers : layers, transition: { kind: 'fade' as const, duration: 220 } }
  })
  return changed ? { ...doc, slides } : doc
}

const themeFrom = (base: Theme, doc: EditorDoc): Theme => {
  const slide = doc.slides[0]
  const primary = slide?.layers.find(isSampleLayer)
  /*
   * Where the words go. A theme that places them keeps the place they were
   * moved to; one that leaves them where each slide has them goes on doing
   * so, until its sample words are moved, which places them.
   */
  const placed = primary && (base.textRect || !sameRect(primary.rect, THEME_TEXT_RECT))
  return {
    ...base,
    name: doc.name.trim() || base.name,
    background: slide?.background ?? base.background,
    textStyle: primary?.style ?? base.textStyle,
    sampleText: primary?.text ?? base.sampleText,
    ...(placed ? { textRect: { ...primary.rect } } : {}),
    /*
     * The words' opacity, turn and entrance: kept as the theme's once its
     * sample shows one, so a theme that never set them goes on leaving each
     * slide its own.
     */
    ...wordsFrom(base, primary),
    textSlots: slotsFrom(slide?.layers ?? []),
    layers: (slide?.layers ?? []).filter((l) => !isThemeBox(l)),
    // The order as the layer list has it, kept only where a layer is in front of a text box (Theme.stack).
    stack: stackFrom(slide?.layers ?? []),
    updatedAt: Date.now()
  }
}

/** The theme's stack from the editor's layers: none when every layer is under every text box, as a theme is without one. */
const stackFrom = (layers: readonly Layer[]): string[] | undefined => {
  const stack = layers.map(stackKeyOf)
  return isPlainStack(stack) ? undefined : stack
}

const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** The theme's word fields from its sample: set where the sample shows one, or the theme already had one. */
const wordsFrom = (base: Theme, sample: TextLayer | undefined): Partial<Theme> => {
  if (!sample) return {}
  return {
    textOpacity: typeof base.textOpacity === 'number' || sample.opacity !== 1 ? sample.opacity : undefined,
    textRotation: typeof base.textRotation === 'number' || sample.rotation !== 0 ? sample.rotation : undefined,
    textEntrance: sample.entrance,
    textMotion: sample.motion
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
  // Sound on: a video put on a slide is there to be played (user, Nov 2026); a background stays quiet.
  muted: kind !== 'video',
  radius: 0
})

/**
 * One Media layer: a file of the other kind makes a picture a video, and
 * back, keeping its place and look. A name the editor gave follows the kind.
 */
const asKind = (l: MediaLayer, kind: 'image' | 'video'): MediaLayer =>
  l.kind === kind
    ? l
    : ({
        ...l,
        kind,
        ...(l.name === 'Image' || l.name === 'Video' ? { name: kind === 'image' ? 'Image' : 'Video' } : {}),
        muted: kind !== 'video'
      } as MediaLayer)

/** A live camera or capture card in a box (Settings → Inputs): the first input, or none yet. */
const makeVideoInput = (inputId: string | null): VideoInputLayer => ({
  id: newId(),
  kind: 'videoInput',
  name: 'Video input',
  rect: centred(960, 540),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  inputId,
  fit: 'cover',
  radius: 0
})

/** A QR code: a link a phone pointed at the stream or the screen can open. */
const makeQr = (): QrLayer => ({
  id: newId(),
  kind: 'qr',
  name: 'QR code',
  rect: centred(360, 360),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text: 'https://example.org',
  color: '#000000',
  background: '#ffffff',
  margin: 2
})

/** What a pick from the media window is for; see the round-trip in the editor. */
type MediaPurpose = 'layer' | 'layerFile' | 'background'

const cloneLayer = (l: Layer): Layer =>
  ({
    ...l,
    id: newId(),
    name: `${l.name} copy`,
    rect: { ...l.rect, x: l.rect.x + 24, y: l.rect.y + 24 },
    // A copy on the same slide is a second box, not the linked one: two boxes sharing a key would overwrite each other across the deck.
    ...(l.kind === 'text' ? { linkedKey: null } : {})
  }) as Layer

/**
 * A button, link or the like that Enter presses. Only when the keyboard
 * brought focus there (a Tab since the last click): a click leaves focus on a
 * button too, and Enter after a click is still the editor's, to start typing
 * in the box that was just made.
 */
const pressesControl = (el: HTMLElement | null, byKeyboard: boolean): boolean =>
  byKeyboard &&
  !!el &&
  el.matches('button, a[href], summary, [role="button"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], [role="option"]')

/** A text box's paragraphs: what is between blank lines. */
const paragraphs = (text: string): string[] => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)

/** The first text box on the slide with blank lines in it: the one "Split on blank lines" splits. */
const splittable = (slide: Slide): TextLayer | undefined =>
  slide.layers.find((l): l is TextLayer => l.kind === 'text' && paragraphs(l.text).length > 1)

/**
 * The slide copied whole (Ctrl+C with no layer picked, or Copy slide), for
 * as long as the app is open: kept by one editor, it was gone when that
 * editor closed, while Ctrl+V in the next still waited for it instead of the
 * layers. Slides are never changed in place, so the slide itself is kept.
 */
let copiedSlide: Slide | null = null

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

/**
 * What the rail lists when the editor is not on an item: every prop, every
 * message theme or every slide theme, so it moves between them without
 * closing. Each one opened keeps its own draft and undo history until Save.
 */
type EntryKind = 'prop' | 'messageTheme' | 'theme'

const ENTRY_COPY: Record<EntryKind, { heading: string; plural: string; add: string; noun: string }> = {
  prop: { heading: 'Props', plural: 'props', add: 'New prop', noun: 'prop' },
  messageTheme: { heading: 'Messages', plural: 'message themes', add: 'New message theme', noun: 'message theme' },
  theme: { heading: 'Themes', plural: 'themes', add: 'New theme', noun: 'theme' }
}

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
  const deleteProp = useStore((st) => st.deleteProp)
  const deleteMessageTheme = useStore((st) => st.deleteMessageTheme)
  const deleteTheme = useStore((st) => st.deleteTheme)
  const messages = useStore((st) => st.messages)
  const closeOverlayEditor = useStore((st) => st.closeOverlayEditor)
  const editorItemId = useStore((st) => st.editorItemId)
  const editorThemeId = useStore((st) => st.editorThemeId)
  // A prop or a message theme is edited on its own: no item, no slide theme.
  const items = overlay ? [] : allItems
  const themes = overlay ? [] : allThemes
  const overlayMode = overlay !== undefined
  /** The kind the rail lists, or null on an item, whose rail is its slides. */
  const kind: EntryKind | null = overlay?.kind ?? (editorThemeId !== null ? 'theme' : null)
  /** Every entry of that kind, in the order the app lists them elsewhere. */
  const entryRecords: Array<Prop | MessageTheme | Theme> =
    kind === 'prop' ? props : kind === 'messageTheme' ? messageThemes : kind === 'theme' ? allThemes : []
  /** An entry as the editor's document, from the library as it is now; null when it is gone. */
  const seedOf = (id: string): EditorDoc | null => {
    if (kind === 'prop') return overlayDoc(props.find((p) => p.id === id) ?? null)
    if (kind === 'messageTheme') return overlayDoc(messageThemes.find((t) => t.id === id) ?? null)
    if (kind === 'theme') {
      const found = allThemes.find((t) => t.id === id)
      return found ? buildDoc(null, found) : null
    }
    return null
  }
  const item = items.find((i) => i.id === editorItemId) ?? null

  /* ------------------------------------------------------- document */

  /** The entry the editor was opened on; the rail moves on from there. */
  const openedId = overlay?.id ?? editorThemeId
  const [seed] = useState<EditorDoc>(() => (openedId ? seedOf(openedId) : null) ?? buildDoc(item, null))
  const history = useEditorHistory(seed, (kind && openedId) || 'item')
  const { doc, commit: commitDoc, dirty, anyDirty } = history
  /** Every edit goes through here; a theme's is held to what a theme stores (settledTheme). */
  const commit = useCallback<typeof commitDoc>(
    (next, coalesce) =>
      commitDoc(
        (cur) => {
          const made = typeof next === 'function' ? next(cur) : next
          if (kind !== 'theme') return made
          // An edit the theme cannot hold snaps back to the very document it was made on: no step, nothing unsaved.
          const settled = settledTheme(made)
          return settled !== made && JSON.stringify(settled) === JSON.stringify(cur) ? cur : settled
        },
        coalesce
      ),
    [commitDoc, kind]
  )
  const slides = doc.slides
  /** The entry in view, while the editor is on props or themes. */
  const entryId = kind ? history.key : null

  /*
   * Opened on an entry this window has not been told of yet — a prop or a
   * theme the assistant made a moment ago — the editor started from nothing:
   * "Untitled", no slides, and a Save would have written that over the entry.
   * It takes the entry as soon as the library has it, unless something has
   * been changed since.
   */
  const [openedBlank] = useState(() => Boolean(kind && openedId && !seedOf(openedId)))
  const blankFilled = useRef(false)
  const openedArrived = Boolean(kind && openedId && entryRecords.some((r) => r.id === openedId))
  useEffect(() => {
    if (!openedBlank || blankFilled.current || !openedArrived || !openedId) return
    if (history.key !== openedId || dirty) return
    const start = seedOf(openedId)
    if (!start) return
    blankFilled.current = true
    history.reset(start)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedBlank, openedArrived, openedId, history.key, dirty])

  const prop = kind === 'prop' ? (props.find((p) => p.id === entryId) ?? null) : null
  const messageTheme = kind === 'messageTheme' ? (messageThemes.find((t) => t.id === entryId) ?? null) : null
  const overlayRecord = prop ?? messageTheme
  const media = useStore((st) => st.media)
  const settings = useStore((st) => st.settings)
  // No timer here: the slides that draw the countdown read it themselves (editor/clock.tsx).
  const storeSlideIndex = useStore((st) => st.selectedSlideIndex)
  const setOverlay = useStore((st) => st.setOverlay)
  const closeOverlays = useStore((st) => st.closeOverlays)
  const updateItem = useStore((st) => st.updateItem)
  const saveTheme = useStore((st) => st.saveTheme)
  const savePanelSizes = useStore((st) => st.savePanelSizes)
  const selectSlide = useStore((st) => st.selectSlide)
  const goLive = useStore((st) => st.goLive)

  const theme = kind === 'theme' ? (themes.find((t) => t.id === entryId) ?? null) : null
  const themeMode = theme !== null
  // One slide, with no deck around it: a theme, a prop or a message theme.
  const single = themeMode || overlayMode
  // The theme a slide made here takes: the item's, else the default. A theme being edited has no item.
  const defaultThemeId = useStore((st) => st.settings?.ui.defaultThemeId ?? null)
  const itemTheme = themeMode ? null : newSlideTheme(item?.themeId, defaultThemeId, (id) => themeById(themes, id))
  const { push } = useToast()
  const { menu, openAt, openUnder, close: closeMenu, isOpen: menuOpen } = useMenu()
  /*
   * A slide theme's Verses section (editor/ThemeVerses.tsx): the audience
   * screens that set their verses in it, changed at once as the Themes
   * window's "Attached to" is, and the theme a reading moves to, saved at once
   * on the library's record so the editor's own Save (themeFrom) keeps it.
   */
  const allOutputs = useStore((st) => st.program.outputs)
  const audience = useMemo(() => allOutputs.filter((o) => o.role !== 'stage'), [allOutputs])
  const attachVerses = async (outputId: string, target: 'scripture' | 'notes', on: boolean): Promise<void> => {
    if (!theme) return
    try {
      await window.autosermon['program:updateOutput'](outputId, { [target === 'notes' ? 'notesLayoutId' : 'scriptureLayoutId']: on ? theme.id : null })
    } catch (err) {
      push('error', `Could not ${on ? 'attach' : 'detach'} “${theme.name}”. ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const saveNext = async (next: Theme['next']): Promise<void> => {
    const rec = theme && useStore.getState().themes.find((t) => t.id === theme.id)
    if (!rec) return
    try {
      await saveTheme({ ...rec, next, updatedAt: Date.now() })
    } catch (err) {
      push('error', `Could not change “${rec.name}”. ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  /** A theme's Look change (Animations): how the layers it shares with the last look move in, saved at once on the library's record as Then move to is. */
  const saveMove = async (move: LookMove | null): Promise<void> => {
    const rec = theme && useStore.getState().themes.find((t) => t.id === theme.id)
    if (!rec) return
    try {
      await saveTheme({ ...rec, move, updatedAt: Date.now() })
    } catch (err) {
      push('error', `Could not change “${rec.name}”. ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  /** What this editor is called to the rest of the app while it holds unsaved edits (hooks/useUnsavedWork.ts). */
  const unsavedKey = overlayMode ? 'overlay-editor' : 'slide-editor'
  /** Closes this editor: a prop or message theme editor closes on its own. */
  const close = useCallback((): void => {
    // Whoever closes it has decided: the store keeps an editor with unsaved edits open otherwise.
    markUnsavedWork(unsavedKey, false)
    if (overlayMode) closeOverlayEditor()
    else closeOverlays()
  }, [closeOverlayEditor, closeOverlays, overlayMode, unsavedKey])
  const editorTitle =
    overlay?.kind === 'prop' ? 'Props editor' : overlay?.kind === 'messageTheme' ? 'Message theme editor' : 'Slide editor'

  const [slideIndex, setSlideIndex] = useState(() =>
    single ? 0 : Math.max(0, Math.min(storeSlideIndex, (item?.slides.length ?? 1) - 1))
  )
  const [selection, setSelection] = useState<string[]>([])
  // Where a Shift-click in the layer list runs from: the layer last clicked without Shift.
  const pickAnchor = useRef<string | null>(null)
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(themeMode ? 'slide' : 'text')
  const [zoom, setZoom] = useState<ZoomMode>('fit')
  const [zoomPercent, setZoomPercent] = useState(100)
  const [hand, setHand] = useState(false)
  const [prefs, setPrefsState] = useState<Prefs>(readPrefs)
  const [pop, setPop] = useState<null | 'icon' | 'shape' | 'anim'>(null)
  const [iconQuery, setIconQuery] = useState('')
  const [playToken, setPlayToken] = useState(0)
  // What the last Play played: the layers' entrances, or their exits.
  const [playMode, setPlayMode] = useState<'in' | 'out'>('in')
  // The Animations menu's own preview: played by its Play buttons, and again shortly after each change made in the menu.
  const [preview, setPreview] = useState<MotionPlay>({ mode: 'in', token: 0 })
  const replayTimer = useRef<number | undefined>(undefined)
  const playPreview = useCallback((mode: PlayMode): void => {
    window.clearTimeout(replayTimer.current)
    setPreview((p) => ({ mode, token: p.token + 1 }))
  }, [])
  const replaySoon = useCallback((mode: PlayMode): void => {
    window.clearTimeout(replayTimer.current)
    replayTimer.current = window.setTimeout(() => setPreview((p) => ({ mode, token: p.token + 1 })), 350)
  }, [])
  useEffect(() => () => window.clearTimeout(replayTimer.current), [])
  const [exporting, setExporting] = useState(false)
  const [saving, setSaving] = useState(false)
  /** A new prop or theme is being made from the rail. */
  const [adding, setAdding] = useState(false)
  /** A rail entry being renamed or deleted from its menu. */
  const [entryRename, setEntryRename] = useState<{ id: string; name: string } | null>(null)
  const [entryDelete, setEntryDelete] = useState<{ id: string; name: string } | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  /** The window is being closed (or the app quit) over unsaved edits. */
  const [leaving, setLeaving] = useState<{ quit: boolean } | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  /** The slide whose name is being changed, by position. */
  const [slideRename, setSlideRename] = useState<number | null>(null)
  const [themePrompt, setThemePrompt] = useState(false)
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({})

  /*
   * Layers copied or cut with Ctrl+C or Ctrl+X go on the editors' clipboard
   * (lib/editorClipboard.ts), which every editor shares: one theme's box goes
   * onto another theme, a prop, a message theme or a slide. Ctrl+V pastes
   * whichever was copied last, layers or a slide (copiedSlide, above).
   */
  const slide: Slide | null = slides[slideIndex] ?? null
  const layers = slide?.layers ?? []

  /**
   * A new text box. On a slide, named Text (Text 2 beside another) so a theme
   * styles it; in a theme, one of its named boxes: Title, Subtitle and
   * Reference while it has none, in the theme's own style.
   */
  const newTextBox = (): TextLayer => {
    const base = makeText()
    if (themeMode && theme) {
      const name = nextBoxName(layers)
      const main = layers.find(isSampleLayer)
      return { ...base, id: slotLayerId(theme.id, newId()), name, text: name, style: main ? { ...main.style } : base.style }
    }
    return { ...base, name: freeName(TEXT_NAMES.text, layers.map((l) => l.name)) }
  }

  /** A theme's text box made one of its named boxes (slides' boxes of its name take its look), or words shown on every slide. */
  const setThemeBox = (id: string, on: boolean): void => {
    const target = layers.find((l) => l.id === id)
    // The main box is always one; a box already as asked is left.
    const main = layers.some((l) => l.id === id && isSampleLayer(l))
    const already = layers.some((l) => l.id === id && isSlotLayer(l)) === on
    if (!theme || !target || target.kind !== 'text' || main || already) return
    const others = layers.filter((l) => l.id !== id)
    const taken = others.some((o) => isThemeBox(o) && normalName(o.name) === normalName(target.name))
    const name = on && (taken || !target.name.trim()) ? nextBoxName(others) : target.name
    const nextId = on ? slotLayerId(theme.id, newId()) : newId()
    setLayers(layers.map((l) => (l.id === id ? ({ ...l, id: nextId, name } as Layer) : l)))
    setSelection([nextId])
  }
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
  /**
   * The slides this editor last wrote, as the library stored them: its answer
   * to a save is not someone else's change. The library tidies what it stores,
   * so the text it sends back is not the editor's own, byte for byte.
   */
  const lastWritten = useRef<string | null>(null)
  /** While a save is under way, a change that arrives is looked at once the library has answered. */
  const saveInFlight = useRef(false)
  const [saveSettled, setSaveSettled] = useState(0)
  useEffect(() => {
    if (themeMode || !item || saveInFlight.current) return
    if (item.slides === externalRef.current) return
    const incoming = JSON.stringify(item.slides)
    // The library sending the same slides again (a refresh, a peer's identical save) is no change.
    const unchanged = incoming === JSON.stringify(externalRef.current)
    externalRef.current = item.slides
    if (unchanged) return
    // Our own save coming back keeps the undo history.
    if (lastWritten.current !== null && incoming === lastWritten.current) return
    if (!dirty) {
      history.reset(buildDoc(item, null))
    } else {
      push('warn', 'This item changed elsewhere; saving here overwrites those changes.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.slides, saveSettled])

  /* -------------------------------------------------- draft recovery */

  /*
   * Unsaved drafts are kept on disk as they change (main/services/app.ts), so
   * a window that crashes or an app that ends without its question answered
   * loses nothing: the next start offers them back. A Save or a Discard takes
   * them away at once; a kept one is written a moment after the edit, not at
   * every keystroke.
   */
  const itemId = item?.id ?? null
  const recoveryKey = useCallback(
    (key: string): string | null => (kind ? `${kind}:${key}` : itemId ? `item:${itemId}` : null),
    [kind, itemId]
  )
  const kept = useRef(new Set<string>())
  /** A draft left from before, offered back when its document comes into view. */
  const [offer, setOffer] = useState<EditorDraftRecord | null>(null)
  const dirtyList = history.dirtyKeys.join('|')
  useEffect(() => {
    const now = new Set(history.dirtyKeys.map(recoveryKey).filter((k): k is string => k !== null))
    for (const rk of [...kept.current]) {
      if (now.has(rk)) continue
      kept.current.delete(rk)
      // Saved, or undone back to the library's: the draft on disk, and any offer of it, go.
      setOffer((o) => (o && o.key === rk ? null : o))
      void window.autosermon['editor:dropDraft'](rk).catch(() => undefined)
    }
    if (now.size === 0) return
    // Counted at once, so a Save or a Discard before the write below still lets the one on disk go.
    for (const rk of now) kept.current.add(rk)
    const timer = window.setTimeout(() => {
      for (const key of history.dirtyKeys) {
        const rk = recoveryKey(key)
        const d = history.draft(key)
        if (!rk || !d) continue
        void window.autosermon['editor:keepDraft']({
          key: rk,
          kind: kind ?? 'item',
          id: kind ? key : (itemId ?? key),
          name: d.name.trim() || 'Untitled',
          doc: d,
          at: Date.now()
        }).catch(() => undefined)
      }
    }, 800)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirtyList, doc])
  /** Lets every kept draft go: the operator chose to discard them. */
  const dropKept = useCallback(async (): Promise<void> => {
    const all = [...kept.current]
    kept.current.clear()
    await Promise.all(all.map((rk) => window.autosermon['editor:dropDraft'](rk).catch(() => undefined)))
  }, [])

  useEffect(() => {
    setOffer(null)
    const rk = recoveryKey(history.key)
    if (!rk) return
    let gone = false
    void window.autosermon['editor:drafts']()
      .then((list) => {
        if (gone || kept.current.has(rk)) return
        const chosen = useStore.getState().recoverDraftKey === rk
        if (chosen) setOverlay({ recoverDraftKey: null })
        const found = list.find((d) => d.key === rk)
        if (!found) return
        // Nothing in it the library does not already hold: nothing to offer.
        if (JSON.stringify(found.doc) === JSON.stringify(history.draft(history.key))) {
          void window.autosermon['editor:dropDraft'](rk).catch(() => undefined)
          return
        }
        // Chosen in the recovery window: restored without asking again.
        if (chosen) commit(found.doc as EditorDoc)
        else setOffer(found)
      })
      .catch(() => undefined)
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.key, recoveryKey])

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
  const takePick = useRef<(pick: EditorMediaPick) => PickOutcome>(() => 'added')
  useEffect(() => receiveEditorMedia((pick) => takePick.current(pick)), [])
  const pickMedia = (kind: 'image' | 'video' | 'media', purpose: MediaPurpose): void => {
    mediaFor.current = purpose
    setOverlay({ mediaModal: kind })
  }

  /* ------------------------------------------------ doc mutation api */

  const commitSlides = useCallback(
    (fn: (list: Slide[]) => Slide[], coalesce?: string) => {
      // The same list back is no edit: nothing to undo, nothing unsaved.
      commit((d) => {
        const slides = fn(d.slides)
        return slides === d.slides ? d : { ...d, slides }
      }, coalesce)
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
    (next: Layer[], coalesce?: string) =>
      updateSlideAt(slideIndex, (sl) => (next === sl.layers ? sl : { ...sl, layers: next }), coalesce),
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
        if (next === target) return d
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
  takePick.current = (pick: EditorMediaPick): PickOutcome => {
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
      return 'background'
    }
    const picture = primaryLayer
    if (!pick.embed && purpose === 'layerFile' && picture && (picture.kind === 'image' || picture.kind === 'video')) {
      updateLayer(
        picture.id,
        (l) =>
          ({
            ...asKind(l as MediaLayer, pick.kind),
            assetId: pick.assetId ?? null,
            url: pick.assetId ? null : (pick.url ?? null)
          }) as Layer
      )
      return 'replaced'
    }
    insertLayer(
      pick.embed ? pick.layer : makeMedia(pick.kind, pick.assetId ?? null, pick.assetId ? null : (pick.url ?? null))
    )
    return 'added'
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
      if (from === to) return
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

  /** Splits the first text box with blank lines in it into one slide per paragraph, as the menu offers when there is one. */
  const splitSlide = useCallback(
    (index: number) => {
      commitSlides((list) => {
        const src = list[index]
        const text = src && splittable(src)
        if (!text) return list
        const parts = paragraphs(text.text)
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

  /** The layers a theme's document holds fixed: its sample words stay, and take no hide, rename or delete. */
  const heldIds = themeMode ? layers.filter(isSampleLayer).map((l) => l.id) : []
  /** A theme's text boxes, which are always shown and never locked: their eye and padlock are off. */
  const boxIds = themeMode ? layers.filter(isThemeBox).map((l) => l.id) : []

  const deleteLayers = useCallback(
    (ids: string[]) => {
      // A locked layer stays, as on the canvas; a theme's own words stay whatever is picked.
      const going = ids.filter((id) => {
        const l = layers.find((x) => x.id === id)
        return !!l && !l.locked && !(themeMode && isSampleLayer(l))
      })
      if (going.length === 0) return
      setLayers(layers.filter((l) => !going.includes(l.id)))
      setSelection([])
      setEditingLayerId(null)
    },
    [layers, setLayers, themeMode]
  )

  const deleteSelection = useCallback(() => deleteLayers(selection), [deleteLayers, selection])

  /** Copies of these layers on top of the stack, picked: what Ctrl+D and the layer menu's Duplicate both do. */
  const duplicateLayers = useCallback(
    (ids: string[]) => {
      const copies = layers.filter((l) => ids.includes(l.id)).map(cloneLayer)
      if (copies.length === 0) return
      setLayers([...layers, ...copies])
      setSelection(copies.map((c) => c.id))
    },
    [layers, setLayers]
  )

  const duplicateSelection = useCallback(() => duplicateLayers(selection), [duplicateLayers, selection])

  const nudge = useCallback(
    (dx: number, dy: number) => {
      // Locked layers stay put, and nothing to move is no edit.
      const moving = layers.filter((l) => selection.includes(l.id) && !l.locked)
      if (moving.length === 0) return
      // As far as the slide's edge and no further: a layer off the slide cannot be clicked to bring it back.
      const box = canvasBoundsOf(moving)
      if (box) {
        const kept = keepOnPage({ ...box, x: box.x + dx, y: box.y + dy }, PAGE, KEEP_ON_PAGE)
        dx += kept.dx
        dy += kept.dy
        if (dx === 0 && dy === 0) return
      }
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
      if (next.every((l, i) => l === layers[i])) return
      setLayers(next)
    },
    [layers, setLayers]
  )

  /** Ctrl+] and Ctrl+[, with Shift to the front or back: the selected layers, as one undo step. */
  const restack = useCallback(
    (how: Restack) => {
      if (selection.length === 0) return
      const next = restacked(layers, selection, how)
      if (next !== layers) setLayers(next)
    },
    [layers, selection, setLayers]
  )

  const copySelection = useCallback((): Layer[] => {
    const picked = layers.filter((l) => selection.includes(l.id))
    if (picked.length === 0) return picked
    copyLayers(picked, slide?.id ?? null)
    return picked
  }, [layers, selection])

  /**
   * Ctrl+V after Ctrl+C or Ctrl+X on layers: copies of them on this slide,
   * selected, as one undo step. Where they were copied from this very slide
   * they land a little down and right, so the copy is not hidden under the
   * original; anywhere else they keep their place.
   */
  const placeLayers = useCallback((src: Layer[] | null) => {
    if (!src?.length) return
    const target = slides.length === 0 ? 0 : Math.min(slideIndex, slides.length - 1)
    const here = new Set((slides[target]?.layers ?? []).map((l) => l.id))
    const shift = src.some((l) => here.has(l.id)) ? 24 : 0
    const copies = src.map(
      (l) =>
        ({
          ...structuredClone(l),
          id: newId(),
          rect: { ...l.rect, x: l.rect.x + shift, y: l.rect.y + shift },
          // Pasted beside the box it came from, it is not a second mirror of it across the deck.
          ...(l.kind === 'text' && here.has(l.id) ? { linkedKey: null } : {})
        }) as Layer
    )
    commitSlides((list) => {
      const next = list.length === 0 ? themeNewSlides([textSlide('')], itemTheme) : list.slice()
      next[target] = { ...next[target], layers: [...next[target].layers, ...copies] }
      return next
    })
    setSlideIndex(target)
    setSelection(copies.map((c) => c.id))
    setEditingLayerId(null)
    setPanel(copies.length === 1 ? panelForKind(copies[0].kind) : 'layer')
  }, [commitSlides, itemTheme, slideIndex, slides])
  const pasteLayers = useCallback(() => placeLayers(clipLayers()), [placeLayers])

  /** Ctrl+V after a slide was copied whole: a copy of it after this one, opened. A prop or a theme is one slide. */
  const pasteSlide = (): void => {
    const src = copiedSlide
    if (!src || single) return
    commitSlides((list) => {
      const copy: Slide = { ...src, id: newId(), layers: src.layers.map((l) => ({ ...l, id: copiedLayerId(l, newId) })) }
      const next = list.slice()
      next.splice(slideIndex + 1, 0, copy)
      return next
    })
    setSlideIndex(slideIndex + 1)
  }

  /* ---------------------------------------------------------- select */

  const selectLayer = useCallback(
    (ids: string[]) => {
      setSelection(ids)
      // Typing in one box ends when another is picked, in the list or on the canvas.
      setEditingLayerId((cur) => (cur && ids.length === 1 && ids[0] === cur ? cur : null))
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

  /* ------------------------------------------- rail: props and themes */

  // A theme's sample slide, made once per record: a new slide each render is every thumbnail refitting its words.
  const themeSlides = useMemo(
    () => new Map(kind === 'theme' ? allThemes.map((t) => [t, themeToSlide(t)]) : []),
    [allThemes, kind]
  )
  const dirtyIds = new Set(history.dirtyKeys)

  /** The rail's rows: each entry as it stands here, its draft where it has one. */
  const railEntries: EntryRow[] = entryRecords.map((r) => {
    const draft = r.id === entryId ? doc : history.draft(r.id)
    return {
      id: r.id,
      // What Save would call it.
      name: draft ? draft.name.trim() || r.name : r.name,
      slide: draft?.slides[0] ?? ('slide' in r ? r.slide : (themeSlides.get(r) ?? themeToSlide(r))),
      dirty: dirtyIds.has(r.id)
    }
  })
  /** On the discard prompts, which entries lose their changes, when it is more than the one in view. */
  const unsavedNote = railEntries.some((r) => r.dirty && r.id !== entryId)
    ? `Unsaved: ${railEntries
        .filter((r) => r.dirty)
        .map((r) => r.name)
        .join(', ')}`
    : undefined

  /**
   * Moves the editor to another entry. Its draft comes back as it was left;
   * one not opened yet starts from the library, or from `made` when it was
   * only just made and this render has not seen it.
   */
  const switchEntry = (id: string, made?: EditorDoc): void => {
    if (!kind || id === entryId) return
    const start = made ?? seedOf(id)
    if (!start) return
    history.open(id, () => start)
    setSlideIndex(0)
    setSelection([])
    setEditingLayerId(null)
    setPop(null)
  }

  /*
   * Layers copied into another theme, prop or message theme, which the editor
   * then moves to with the copies selected: from a layer's Copy to menu, or
   * dragged from the layer list onto an entry in the rail. They keep their
   * place, as a paste into another entry does; the entry left keeps its draft.
   */
  const carried = useRef<Layer[] | null>(null)
  const copyLayersTo = (target: string, ids: readonly string[]): void => {
    const picked = layers.filter((l) => ids.includes(l.id))
    if (!kind || picked.length === 0 || target === entryId || !seedOf(target)) return
    carried.current = structuredClone(picked)
    switchEntry(target)
  }
  // Once the editor is on the entry they were carried to, they go down there, selected.
  useEffect(() => {
    const src = carried.current
    if (!src) return
    carried.current = null
    placeLayers(src)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId])

  /** A new entry of the kind, made the way Settings › Themes makes one, and opened. */
  const addEntry = async (): Promise<void> => {
    if (!kind) return
    setAdding(true)
    try {
      if (kind === 'prop') {
        const saved = await saveProp(blankProp())
        switchEntry(saved.id, overlayDoc(saved) ?? undefined)
      } else if (kind === 'messageTheme') {
        const saved = await saveMessageTheme(blankMessageTheme())
        switchEntry(saved.id, overlayDoc(saved) ?? undefined)
      } else {
        const made = newTheme()
        await saveTheme(made)
        switchEntry(made.id, buildDoc(null, made))
      }
    } catch (err) {
      push('error', `Could not make a ${ENTRY_COPY[kind].noun}. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setAdding(false)
    }
  }

  /**
   * Writes one entry's draft over its record, as it is in the library now.
   * Returns the name it was saved as, or null when the record has gone.
   */
  const saveEntry = async (id: string, d: EditorDoc): Promise<string | null> => {
    const st = useStore.getState()
    const name = d.name.trim()
    if (kind === 'prop') {
      const rec = st.props.find((p) => p.id === id)
      if (!rec || !d.slides[0]) return null
      await saveProp({ ...rec, name: name || rec.name, slide: d.slides[0], updatedAt: Date.now() })
      return name || rec.name
    }
    if (kind === 'messageTheme') {
      const rec = st.messageThemes.find((t) => t.id === id)
      if (!rec || !d.slides[0]) return null
      await saveMessageTheme({
        ...rec,
        name: name || rec.name,
        slide: d.slides[0],
        textLayerId: d.messageTextLayerId ?? null,
        updatedAt: Date.now()
      })
      return name || rec.name
    }
    if (kind === 'theme') {
      const rec = st.themes.find((t) => t.id === id)
      if (!rec) return null
      await saveTheme(themeFrom(rec, d))
      return name || rec.name
    }
    return null
  }

  /* ------------------------------------------- rail: an entry's menu */

  /*
   * What the Props pane and Settings › Themes offer on each one, on any entry
   * in the rail, open or not. Rename, Show in menus and Delete act on the
   * library at once, as they do there. Duplicate copies the entry as it
   * stands here, unsaved changes and all, since that is what its thumbnail
   * shows; Export writes those changes first, as Export images does, because
   * the export reads the library.
   */

  /** A copy, saved, listed and opened. */
  const duplicateEntry = async (id: string): Promise<void> => {
    if (!kind) return
    const st = useStore.getState()
    const d = id === entryId ? doc : history.draft(id)
    const name = d?.name.trim()
    try {
      if (kind === 'prop') {
        const rec = st.props.find((p) => p.id === id)
        if (!rec) return
        const src = d?.slides[0] ? { ...rec, name: name || rec.name, slide: d.slides[0] } : rec
        const saved = await saveProp(copyProp(src))
        switchEntry(saved.id, overlayDoc(saved) ?? undefined)
      } else if (kind === 'messageTheme') {
        const rec = st.messageThemes.find((t) => t.id === id)
        if (!rec) return
        const src = d?.slides[0]
          ? { ...rec, name: name || rec.name, slide: d.slides[0], textLayerId: d.messageTextLayerId ?? null }
          : rec
        const saved = await saveMessageTheme(copyMessageTheme(src))
        switchEntry(saved.id, overlayDoc(saved) ?? undefined)
      } else {
        const rec = st.themes.find((t) => t.id === id)
        if (!rec) return
        const src = d ? themeFrom(rec, d) : rec
        // As Settings › Themes duplicates one: a theme of the church's own.
        const copy = newTheme({
          ...src,
          id: newId(),
          name: `${src.name} copy`,
          system: false,
          createdAt: Date.now(),
          updatedAt: Date.now()
        })
        await saveTheme(copy)
        switchEntry(copy.id, buildDoc(null, copy))
      }
    } catch (err) {
      push('error', `Could not duplicate. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const renameEntry = async (id: string, name: string): Promise<void> => {
    const st = useStore.getState()
    try {
      if (kind === 'prop') {
        const rec = st.props.find((p) => p.id === id)
        if (!rec) return
        await saveProp({ ...rec, name, updatedAt: Date.now() })
      } else if (kind === 'messageTheme') {
        const rec = st.messageThemes.find((t) => t.id === id)
        if (!rec) return
        await saveMessageTheme({ ...rec, name, updatedAt: Date.now() })
      } else if (kind === 'theme') {
        const rec = st.themes.find((t) => t.id === id)
        if (!rec) return
        await saveTheme({ ...rec, name, updatedAt: Date.now() })
      } else return
      // Its draft takes the name too, so Save does not put the old one back.
      history.rename(id, name)
    } catch (err) {
      push('error', `Could not rename. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /**
   * Deletes an entry, and its draft with it. The editor moves off it first,
   * to the next one or else the one before, so it never stands on a record
   * that has gone; deleting the last of its kind closes the editor.
   */
  const deleteEntry = async (id: string, name: string): Promise<void> => {
    if (!kind) return
    if (id === entryId) {
      const at = entryRecords.findIndex((r) => r.id === id)
      const neighbour = entryRecords[at + 1] ?? entryRecords[at - 1] ?? null
      if (neighbour) switchEntry(neighbour.id)
      else close()
    }
    try {
      if (kind === 'prop') await deleteProp(id)
      else if (kind === 'messageTheme') await deleteMessageTheme(id)
      else await deleteTheme(id)
      history.drop(id)
    } catch (err) {
      push('error', `Could not delete “${name}”. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const exportTheme = async (id: string): Promise<void> => {
    try {
      const d = id === entryId ? doc : history.draft(id)
      if (d && history.dirtyKeys.includes(id) && (await saveEntry(id, d)) !== null) history.markSaved({ [id]: d })
      // Main names the file and its size when it is written.
      await window.autosermon['doc:export']('theme', [id])
    } catch (err) {
      push('error', `Export failed. ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const entryMenuItems = (id: string): MenuItemSpec[] => {
    const row = railEntries.find((r) => r.id === id)
    if (!kind || !row) return []
    const items: MenuItemSpec[] = []
    if (kind === 'prop') {
      const up = (useStore.getState().program.props ?? []).some((p) => p.id === id)
      items.push(
        {
          label: up ? 'Hide' : 'Show',
          onSelect: () =>
            void window.autosermon['program:toggleProp'](id).catch((err: unknown) =>
              push('error', `Could not show “${row.name}”. ${err instanceof Error ? err.message : String(err)}`)
            )
        },
        { sep: true }
      )
    }
    const rec = kind === 'theme' ? allThemes.find((t) => t.id === id) : undefined
    items.push(
      { label: 'Rename', onSelect: () => setEntryRename({ id, name: row.name }) },
      { label: 'Duplicate', onSelect: () => void duplicateEntry(id) }
    )
    if (rec) {
      items.push(
        {
          label: 'Show in menus',
          checked: rec.active,
          onSelect: () =>
            void saveTheme({ ...rec, active: !rec.active, updatedAt: Date.now() }).catch((err: unknown) =>
              push('error', `Could not change “${row.name}”. ${err instanceof Error ? err.message : String(err)}`)
            )
        },
        { label: 'Export…', onSelect: () => void exportTheme(id) }
      )
    }
    items.push({ sep: true }, { label: 'Delete', danger: true, onSelect: () => setEntryDelete({ id, name: row.name }) })
    return items
  }

  /** What the delete prompt says, as the same prompt says it in Settings › Themes. */
  const deleteNote = ((): string | undefined => {
    if (!entryDelete || !kind) return undefined
    if (kind === 'prop') return 'If it is up, it comes off the screens.'
    if (kind === 'messageTheme') {
      const usedBy = messages.filter((m) => m.themeId === entryDelete.id).length
      if (usedBy > 0) return `${usedBy} message${usedBy === 1 ? '' : 's'} will use the first theme left.`
    }
    return 'This cannot be undone.'
  })()

  /* ------------------------------------------------------------ save */

  /** True when what was asked to be saved reached the library; false when it did not, after saying why. */
  const saveNow = useCallback(
    async (thenClose: boolean): Promise<boolean> => {
      setSaving(true)
      try {
        if (kind) {
          /*
           * Every entry with unsaved changes, in the rail's order; with none,
           * the one in view, as Save always has.
           */
          const changed = entryRecords.map((r) => r.id).filter((id) => history.dirtyKeys.includes(id))
          const ids = changed.length > 0 ? changed : [history.key]
          const written: Record<string, EditorDoc> = {}
          const names: string[] = []
          try {
            for (const id of ids) {
              const d = id === history.key ? doc : history.draft(id)
              if (!d) continue
              const name = await saveEntry(id, d)
              if (name === null) continue
              written[id] = d
              names.push(name)
            }
          } finally {
            // What reached the library is saved, even when a later one failed.
            history.markSaved(written)
          }
          if (names.length === 0) {
            push('warn', 'Nothing to save')
            return false
          }
          push(
            'success',
            names.length > 1
              ? `Saved ${names.length} ${ENTRY_COPY[kind].plural}`
              : kind === 'theme'
                ? `Saved theme “${names[0]}”`
                : `Saved “${names[0]}”`
          )
        } else if (item) {
          /*
           * What the store holds from the moment updateItem is called, not from
           * when the library answers: the sync effect above compares the item's
           * slides with this, and our own write would otherwise read as someone
           * else's.
           */
          externalRef.current = doc.slides
          lastWritten.current = JSON.stringify(doc.slides)
          saveInFlight.current = true
          try {
            const stored = await updateItem(item.id, (it) => ({
              ...it,
              name: doc.name.trim() || it.name,
              artist: doc.artist,
              copyright: doc.copyright,
              ccli: doc.ccli,
              slides: doc.slides
            }))
            if (stored) lastWritten.current = JSON.stringify(stored.slides)
          } finally {
            saveInFlight.current = false
            setSaveSettled((n) => n + 1)
          }
          push('success', `Saved ${doc.slides.length} slide${doc.slides.length === 1 ? '' : 's'}`)
          // What was written, not whatever the draft has become since.
          history.markSaved({ [history.key]: doc })
        } else {
          push('warn', 'Nothing to save')
          return false
        }
        if (thenClose) close()
        return true
      } catch (err) {
        push('error', `Could not save. ${err instanceof Error ? err.message : String(err)}`)
        return false
      } finally {
        setSaving(false)
      }
    },
    [close, doc, entryRecords, history, item, kind, push, saveEntry, updateItem]
  )

  const saveAsTheme = useCallback(
    async (name: string) => {
      const src = slide
      const texts = (src?.layers ?? []).filter((l): l is TextLayer => l.kind === 'text')
      // The words: the box named Text, or named as words ("points-text"), else the first.
      const primary =
        texts.find((l) => normalName(l.name) === normalName(MAIN_SLOT)) ?? texts.find((l) => roleOf(l.name) === 'text') ?? texts[0]
      /*
       * The slide's other text boxes become the theme's named boxes, so a
       * slide whose title and words a church has designed ("points-title",
       * "points-text") makes a theme that styles every slide named that way.
       */
      const taken: string[] = [MAIN_SLOT]
      const slots = texts
        .filter((l) => l.id !== primary?.id)
        .map((l): ThemeTextSlot => {
          const clash = !l.name.trim() || taken.some((t) => normalName(t) === normalName(l.name))
          const boxName = clash ? freeName(TEXT_NAMES.title, taken) : l.name.trim()
          taken.push(boxName)
          return {
            id: newId(),
            name: boxName,
            style: l.style,
            rect: { ...l.rect },
            opacity: l.opacity,
            rotation: l.rotation,
            ...(l.entrance ? { entrance: l.entrance } : {}),
            ...(l.motion ? { motion: l.motion } : {}),
            sampleText: l.text
          }
        })
      const now = Date.now()
      const next: Theme = {
        id: newId(),
        name,
        system: false,
        active: true,
        background: src?.background ?? { type: 'gradient', value: PRESET_BACKGROUNDS[0] },
        textStyle: primary?.style ?? defaultTextStyle(),
        ...(slots.length ? { textSlots: slots } : {}),
        layers: (src?.layers ?? []).filter((l) => l.kind !== 'text'),
        sampleText: primary?.text || 'This is a line of text',
        createdAt: now,
        updatedAt: now
      }
      try {
        await saveTheme(next)
        push('success', `Created theme “${name}”`)
      } catch (err) {
        push('error', `Could not save the theme. ${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [push, saveTheme, slide]
  )

  // Every entry opened counts: leaving drops all their drafts.
  const attemptClose = useCallback(() => {
    if (anyDirty) setConfirmClose(true)
    else close()
  }, [anyDirty, close])

  /*
   * Closing the window, or Exit, over unsaved edits: the same question as
   * leaving the editor, answered by quitting rather than by closing it. Main
   * holds the window until this has said so (main/closeGuard.ts). What was
   * agreed to be discarded is let go, and an edit after it holds again.
   */
  const [released, setReleased] = useState<EditorDoc | null>(null)
  useUnsavedWork(
    unsavedKey,
    anyDirty && doc !== released,
    useCallback((quit: boolean) => {
      setConfirmClose(false)
      setLeaving({ quit })
    }, [])
  )

  const exportImages = useCallback(async () => {
    if (!item) return
    setExporting(true)
    try {
      // The exporter reads the library, so unsaved edits are written first —
      // otherwise the PNGs would not match what is on the canvas. If that save
      // fails the export stops: it would write the old copy, and say it was this one.
      if (dirty && !(await saveNow(false))) return
      // The export says where it went in its own toast.
      await window.autosermon['doc:exportSlideImages'](item.id)
    } catch (err) {
      push('error', `Export failed. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExporting(false)
    }
  }, [dirty, item, push, saveNow])

  /* -------------------------------------------------------- keyboard */

  /** True from a Tab until the next click: focus on a button got there by the keyboard. */
  const tabbed = useRef(false)
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = (e: KeyboardEvent): void => {
    if (e.key === 'Tab') tabbed.current = true
    const st = useStore.getState()
    // Anything stacked above the editor owns the keyboard.
    if (
      st.mediaModal ||
      st.searchOpen ||
      confirmClose ||
      leaving ||
      confirmDiscard ||
      renaming ||
      themePrompt ||
      entryRename ||
      entryDelete
    )
      return

    if (titleBarKey(e)) return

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

    // Bold, italic and underline on the selected text box, as the Text inspector's buttons say; also while typing, as in the stage layout editor.
    const styleKey = e.key.toLowerCase()
    if (mod && !e.altKey && !e.shiftKey && (styleKey === 'b' || styleKey === 'i' || styleKey === 'u')) {
      const look = styleOf(primaryLayer)
      if (look) {
        stop()
        if (styleKey === 'b') patchStyle({ fontWeight: look.fontWeight >= 600 ? 400 : 700 })
        else if (styleKey === 'i') patchStyle({ italic: !look.italic })
        else patchStyle({ underline: !look.underline })
        return
      }
    }

    if (typing) return

    if (mod && e.key.toLowerCase() === 'z') {
      stop()
      if (e.shiftKey) history.redo()
      else history.undo()
      return
    }
    // Ctrl+Y redoes too, as it does in most Windows software and the stage layout editor.
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'y') {
      stop()
      history.redo()
      return
    }
    if (mod && e.key.toLowerCase() === 'x') {
      stop()
      // Copied, then deleted in one step, so one Ctrl+Z brings it back.
      if (copySelection().length > 0) deleteSelection()
      return
    }
    /*
     * Ctrl+] and Ctrl+[ step the selection up and down the stack; with Shift
     * ("}" and "{"), to the front or back. By the character, not the key's
     * place: on other layouts that place is another key, Ctrl++ among them.
     */
    const bracket = e.key === ']' || e.key === '}' ? 1 : e.key === '[' || e.key === '{' ? -1 : 0
    if (mod && !e.altKey && bracket !== 0) {
      stop()
      restack(bracket > 0 ? (e.shiftKey ? 'front' : 'forward') : e.shiftKey ? 'back' : 'backward')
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
      // The selected layers when there are any, else the whole slide.
      const copied = copySelection()
      if (copied.length > 0) {
        push('info', copied.length === 1 ? 'Layer copied' : `${copied.length} layers copied`)
        return
      }
      // A prop or a theme is its one slide, with nowhere to paste a copy of it.
      if (single) return
      copiedSlide = slide
      noteSlideCopied()
      push('info', 'Slide copied')
      return
    }
    if (mod && e.key.toLowerCase() === 'v' && pastesLayers()) {
      stop()
      pasteLayers()
      return
    }
    if (mod && e.key.toLowerCase() === 'v' && copiedSlide && !single) {
      stop()
      pasteSlide()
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
      // No selection on a prop or a theme: walk the rail, as on an item the arrows walk its slides.
      if (kind) {
        stop()
        const at = entryRecords.findIndex((r) => r.id === entryId)
        const step = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0
        const to = entryRecords[at + step]
        if (step !== 0 && at >= 0 && to) switchEntry(to.id)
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
    // Not with Alt: Alt+H opens the Help menu in the title bar.
    if (e.key.toLowerCase() === 'h' && !mod && !e.altKey) {
      stop()
      setHand((v) => !v)
      return
    }
    // T adds a text box, as Add text box on the canvas menu says.
    if (e.key.toLowerCase() === 't' && !mod && !e.altKey && (item || theme || overlayRecord)) {
      stop()
      insertLayer(newTextBox())
      return
    }
    // Enter on a button the keyboard has reached presses it, as it does everywhere.
    if (e.key === 'Enter' && pressesControl(el, tabbed.current)) return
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
    const onPointer = (): void => {
      tabbed.current = false
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [])

  /*
   * A dialog the editor has open, and the picture chooser, own the keyboard.
   * The handler above leaves them their keys, which used to let Space, the
   * arrows and the song letters on to the service's own hotkeys: an arrow
   * pressed in "Discard unsaved changes?" moved the live slide. Stopped at the
   * document, after the dialog's own handlers and before the window's, with
   * Ctrl and Cmd chords left alone (the palette and Settings stay global).
   */
  const dialogOpen = confirmClose || !!leaving || confirmDiscard || !!renaming || themePrompt || !!entryRename || !!entryDelete
  const dialogOpenRef = useRef(false)
  dialogOpenRef.current = dialogOpen
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey) return
      if (dialogOpenRef.current || useStore.getState().mediaModal) e.stopPropagation()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  /* ----------------------------------------------------------- menus */

  const slideMenuItems = (i: number): MenuItemSpec[] => {
    const target = slides[i]
    const canSplit = !!target && !!splittable(target)
    return [
      {
        label: 'Go live',
        right: keyLabel('Shift+Enter'),
        disabled: !item,
        onSelect: () => {
          if (item && target) void goLive({ type: 'slide', itemId: item.id, slideIndex: i, slide: target }, `${item.id}:${i}`)
        }
      },
      {
        label: 'Copy slide',
        right: keyLabel('Mod+C'),
        disabled: single || !target,
        onSelect: () => {
          if (!target) return
          copiedSlide = target
          noteSlideCopied()
        }
      },
      { label: 'Duplicate', right: keyLabel('Mod+D'), disabled: single, onSelect: () => duplicateSlide(i) },
      { label: 'Rename…', disabled: single, onSelect: () => setSlideRename(i) },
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
    const l = layers.find((x) => x.id === id)
    if (!l) return []
    // Right-clicking a picked layer keeps the whole selection, and the menu is for all of it, as its shortcuts are.
    const ids = selection.includes(id) ? selection : [id]
    const picked = layers.filter((x) => ids.includes(x.id))
    const stack = (how: Restack): (() => void) => () => setLayers(restacked(layers, ids, how))
    // Why an entry cannot be chosen, on hover: a theme's Text box styles slides' words, and a locked layer stays.
    const HELD = 'Every theme has a Text box: slides’ words take their style from it.'
    const boxes = picked.every((x) => boxIds.includes(x.id))
    return [
      {
        label: 'Rename',
        disabled: picked.length > 1 || heldIds.includes(id),
        title: heldIds.includes(id) ? HELD : picked.length > 1 ? 'Rename one layer at a time.' : undefined,
        onSelect: () => setRenaming({ id, name: l.name })
      },
      {
        label: 'Copy',
        right: keyLabel('Mod+C'),
        onSelect: () => {
          copyLayers(picked, slide?.id ?? null)
          push('info', picked.length === 1 ? 'Layer copied' : `${picked.length} layers copied`)
        }
      },
      { label: 'Paste', right: keyLabel('Mod+V'), disabled: !clipLayers(), onSelect: () => pasteLayers() },
      { label: 'Duplicate', right: keyLabel('Mod+D'), onSelect: () => duplicateLayers(ids) },
      {
        label: 'Bring forward',
        right: keyLabel('Mod+]'),
        disabled: restacked(layers, ids, 'forward') === layers,
        onSelect: stack('forward')
      },
      {
        label: 'Bring to front',
        right: keyLabel('Mod+Shift+]'),
        disabled: restacked(layers, ids, 'front') === layers,
        onSelect: stack('front')
      },
      {
        label: 'Send backward',
        right: keyLabel('Mod+['),
        disabled: restacked(layers, ids, 'backward') === layers,
        onSelect: stack('backward')
      },
      {
        label: 'Send to back',
        right: keyLabel('Mod+Shift+['),
        disabled: restacked(layers, ids, 'back') === layers,
        onSelect: stack('back')
      },
      (() => {
        // Hidden unless every one is showing, so a mixed pick is shown first and hidden by the next.
        const hide = picked.every((x) => x.visible)
        return {
          label: hide ? 'Hide' : 'Show',
          disabled: boxes,
          title: boxes ? 'A theme’s text boxes are always shown.' : undefined,
          onSelect: () =>
            setLayers(
              layers.map((x) =>
                ids.includes(x.id) && !boxIds.includes(x.id) && x.visible === hide ? ({ ...x, visible: !hide } as Layer) : x
              )
            )
        }
      })(),
      (() => {
        // Locked unless every one is: a mixed pick is locked first, and unlocked by the next.
        const unlock = picked.every((x) => x.locked)
        return {
          label: unlock ? 'Unlock' : 'Lock',
          disabled: boxes,
          title: boxes ? 'A theme’s text boxes are never locked.' : undefined,
          onSelect: () =>
            setLayers(
              layers.map((x) =>
                ids.includes(x.id) && !boxIds.includes(x.id) && x.locked === unlock ? ({ ...x, locked: !unlock } as Layer) : x
              )
            )
        }
      })(),
      { sep: true },
      {
        label: 'Delete',
        danger: true,
        right: '⌫',
        disabled: picked.every((x) => heldIds.includes(x.id) || x.locked),
        title: picked.every((x) => heldIds.includes(x.id) || x.locked)
          ? picked.some((x) => heldIds.includes(x.id))
            ? HELD
            : 'Locked. Unlock it to delete it.'
          : undefined,
        onSelect: () => deleteLayers(ids)
      }
    ]
  }

  // A new Video input layer shows the first input there is (Settings → Inputs).
  const firstInput = useStore.getState().settings?.inputs?.video[0]?.id ?? null

  const canvasMenuItems = (): MenuItemSpec[] => [
    { label: 'Add text box', right: 'T', onSelect: () => insertLayer(newTextBox()) },
    { label: 'Add timer', onSelect: () => insertLayer(makeTimer()) },
    { label: 'Add HTML layer', onSelect: () => insertLayer(makeHtml()) },
    { label: 'Add video input', onSelect: () => insertLayer(makeVideoInput(firstInput)) },
    { label: 'Add QR code', onSelect: () => insertLayer(makeQr()) },
    { sep: true },
    { label: 'Paste', right: keyLabel('Mod+V'), disabled: !clipLayers(), onSelect: () => pasteLayers() },
    {
      label: 'Paste slide',
      right: keyLabel('Mod+V'),
      disabled: !copiedSlide || single,
      onSelect: pasteSlide
    },
    {
      label: 'Select all layers',
      right: keyLabel('Mod+A'),
      disabled: layers.every((l) => l.locked),
      onSelect: () => {
        // The layers Ctrl+A picks: a locked one cannot be moved, so it is not swept up.
        setSelection(layers.filter((l) => !l.locked).map((l) => l.id))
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
    { label: 'Discard changes', danger: true, disabled: !anyDirty, onSelect: () => setConfirmDiscard(true) }
  ]

  /* ---------------------------------------------------------- panels */

  const { initialSizes, onSizes } = useLocalPanelSizes('editor', settings?.panels, savePanelSizes, PANEL_IDS)

  const surface = SURFACE
  // What is on the wall, not what this window last sent: see lib/live.ts. Only the index, so the rest of the program changing draws nothing here.
  // Found by id among the draft's slides: played through an arrangement, the program's index is the place in the arrangement.
  const liveIndex = useStore((st) => liveSlideIndex(st.program, itemId, slides))

  // The rails' handlers keep their identity, so an edit that leaves the rail's rows as they were does not draw it again.
  const railSelectEntry = useStableCallback((id: string) => switchEntry(id))
  const railEntryMenu = useStableCallback((id: string, e: React.MouseEvent) => openAt(e, entryMenuItems(id), 200))
  const railAddEntry = useStableCallback(() => void addEntry())
  const railDropLayers = useStableCallback((id: string, ids: string[]) => copyLayersTo(id, ids))
  const railSlideMenu = useStableCallback((i: number, e: React.MouseEvent) => {
    selectSlideAt(i)
    openAt(e, slideMenuItems(i))
  })
  const railExport = useStableCallback(() => void exportImages())

  const tools: Array<{ glyph: React.ReactNode; title: string; onClick: (e: React.MouseEvent) => void; on?: boolean }> = [
    { glyph: 'T', title: 'Text box', onClick: () => insertLayer(newTextBox()) },
    { glyph: '◷', title: 'Timer', onClick: () => insertLayer(makeTimer()) },
    // A picture or a video as a layer on this slide, not a slide of its own: one Media layer, as ProPresenter's, whichever file is picked.
    { glyph: '▣', title: 'Media', onClick: () => pickMedia('media', 'layer') },
    { glyph: '✦', title: 'Insert icon', on: pop === 'icon', onClick: () => setPop((p) => (p === 'icon' ? null : 'icon')) },
    { glyph: '▢', title: 'Insert shape', on: pop === 'shape', onClick: () => setPop((p) => (p === 'shape' ? null : 'shape')) },
    { glyph: '</>', title: 'HTML layer', onClick: () => insertLayer(makeHtml()) },
    { glyph: <CameraIcon size={14} />, title: 'Video input', onClick: () => insertLayer(makeVideoInput(firstInput)) },
    { glyph: '▦', title: 'QR code', onClick: () => insertLayer(makeQr()) }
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
          onAddText={() => insertLayer(newTextBox())}
          // A theme's text box takes slides' words as they come, so it keeps no scrolling of its own.
          onScroll={
            themeMode && primaryLayer && isThemeBox(primaryLayer)
              ? undefined
              : (scroll, coalesce) => {
                  if (primaryLayer?.kind !== 'text') return
                  updateLayer(primaryLayer.id, (l) => (l.kind === 'text' ? ({ ...l, scroll } as Layer) : l), coalesce)
                }
          }
          // One slide has no other slides for linked text to be shared with.
          hide={single ? { linked: true } : undefined}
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
    if (panel === 'layer' && selectedLayers.length > 1)
      return (
        <InspectorLayers
          layers={selectedLayers}
          onAlign={(edge) => {
            // The slide's own size: layers are placed in it whatever surface the canvas is drawn for.
            const next = aligned(layers, selection, edge, { w: CANVAS.width, h: CANVAS.height })
            if (next !== layers) setLayers(next)
          }}
          onOpacity={(opacity) =>
            setLayers(
              layers.map((l) => (selection.includes(l.id) ? ({ ...l, opacity } as Layer) : l)),
              `op:${selection.join(',')}`
            )
          }
          onDuplicate={duplicateSelection}
          onDelete={deleteSelection}
        />
      )
    if (panel === 'layer')
      return (
        <InspectorLayer
          layer={primaryLayer}
          media={media}
          // What a Visibility condition can name: a theme's boxes, or the slide's text boxes.
          boxNames={[...new Set(layers.filter((l) => l.kind === 'text' && (!themeMode || isThemeBox(l))).map((l) => l.name.trim()).filter(Boolean))]}
          onShowWhen={(showWhen) =>
            primaryLayer && updateLayer(primaryLayer.id, (l) => (showWhen ? ({ ...l, showWhen } as Layer) : (({ showWhen: _gone, ...rest }) => rest as Layer)(l)))
          }
          themeBox={
            themeMode && primaryLayer?.kind === 'text'
              ? {
                  on: isThemeBox(primaryLayer),
                  main: isSampleLayer(primaryLayer),
                  onChange: (on) => setThemeBox(primaryLayer.id, on)
                }
              : undefined
          }
          onRect={(rect, coalesce) =>
            primaryLayer && updateLayer(primaryLayer.id, (l) => ({ ...l, rect } as Layer), coalesce)
          }
          onRotation={(rotation, coalesce) =>
            primaryLayer && updateLayer(primaryLayer.id, (l) => ({ ...l, rotation } as Layer), coalesce)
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
          onStroke={(stroke, coalesce) => {
            if (!primaryLayer) return
            updateLayer(
              primaryLayer.id,
              (l) => {
                if (l.kind === 'shape') return { ...l, stroke }
                if (l.kind === 'text' || l.kind === 'timer') return { ...l, style: { ...l.style, stroke } } as Layer
                // A border round a picture, a video or a camera.
                if (l.kind === 'image' || l.kind === 'video' || l.kind === 'videoInput') return { ...l, stroke } as Layer
                return l
              },
              coalesce
            )
          }}
          onPatch={(patch, coalesce) =>
            primaryLayer && updateLayer(primaryLayer.id, (l) => withPatch(l, patch), coalesce)
          }
          onRadius={(radius, coalesce) =>
            primaryLayer &&
            updateLayer(
              primaryLayer.id,
              (l) => (l.kind === 'shape' || l.kind === 'image' || l.kind === 'video' || l.kind === 'videoInput' ? ({ ...l, radius } as Layer) : l),
              coalesce
            )
          }
          onMedia={(patch, coalesce) =>
            primaryLayer &&
            updateLayer(
              primaryLayer.id,
              (l) => {
                if (l.kind !== 'image' && l.kind !== 'video') return l
                // A video chosen from the list for a picture makes it a video, and back.
                const file = patch.assetId ? media.find((m) => m.id === patch.assetId) : undefined
                const kind = file?.kind === 'image' || file?.kind === 'video' ? file.kind : l.kind
                return { ...asKind(l, kind), ...patch } as Layer
              },
              coalesce
            )
          }
          onPickMedia={(kind) => pickMedia(kind, 'layerFile')}
          onVideoInput={(patch) =>
            primaryLayer && updateLayer(primaryLayer.id, (l) => (l.kind === 'videoInput' ? { ...l, ...patch } : l))
          }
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
          hasHighlights={layers.some((l) => l.kind === 'text' && l.highlights.length > 0)}
          onMeta={(patch, coalesce) => commit((d) => ({ ...d, ...patch }), coalesce)}
          onBackground={(background: Background, coalesce?: string) =>
            updateSlideAt(slideIndex, (sl) => ({ ...sl, background }), coalesce)
          }
          onHighlight={(highlight) =>
            updateSlideAt(slideIndex, (sl) => ({
              ...sl,
              layers: sl.layers.map((l) =>
                l.kind === 'text' ? ({ ...l, style: { ...l.style, highlightColor: highlight } } as Layer) : l
              )
            }), 'highlight')
          }
          onPickMedia={(kind) => pickMedia(kind, 'background')}
          // Only an item's slides go live, so only they have actions.
          onActions={
            item && !themeMode && !overlayMode
              ? (actions: SlideAction[]) => updateSlideAt(slideIndex, (sl) => withActions(sl, actions))
              : undefined
          }
          after={
            theme && (
              <ThemeVerses
                theme={theme}
                themes={allThemes}
                outputs={audience}
                onAttach={(outputId, target, on) => void attachVerses(outputId, target, on)}
                onNext={(next) => void saveNext(next)}
              />
            )
          }
        />
      )
    return (
      <InspectorCanvas
        safeArea={prefs.safeArea}
        snap={prefs.snap}
        guides={prefs.guides}
        onSafeArea={(on) => setPrefs({ safeArea: on })}
        onSnap={(on) => setPrefs({ snap: on })}
        onGuides={(on) => setPrefs({ guides: on })}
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
            Editing theme
          </span>
        )}

        <div className="spacer" />

        <div className={s.toolGroup}>
          {tools.map((t) => (
            <button
              key={t.title}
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
            style={{ top: 36, right: 0, width: 360, zIndex: 80 }}
          >
            <div className={s.motionHead}>
              <MotionPreview slide={slide} play={preview} transitions={!single} resolveAsset={resolveAsset} />
              <div className={s.two}>
                {(['in', 'out'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={s.groupBtn}
                    style={{ border: '1px solid var(--border-strong)', borderRadius: 'var(--r)' }}
                    disabled={!slide}
                    onClick={() => {
                      playPreview(mode)
                      setPlayMode(mode)
                      setPlayToken((t) => t + 1)
                    }}
                  >
                    ▶ {mode === 'in' ? 'Play entrance' : 'Play exit'}
                  </button>
                ))}
              </div>
            </div>
            {/* A theme has no transition to keep, and a prop or a message comes up at the screens' prop fade, so their editors offer none. */}
            {!single && (<>
            <div className={s.popTitle}>Slide transition</div>
            <div className={s.group}>
              {TRANSITIONS.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  className={cx(s.groupBtn, slide?.transition.kind === t.value && s.groupBtnOn)}
                  disabled={!slide}
                  onClick={() => {
                    updateSlideAt(slideIndex, (sl) => ({ ...sl, transition: { ...sl.transition, kind: t.value } }))
                    replaySoon('in')
                  }}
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
                onChange={(e) => {
                  updateSlideAt(
                    slideIndex,
                    (sl) => ({ ...sl, transition: { ...sl.transition, duration: Number(e.target.value) } }),
                    'trans'
                  )
                  replaySoon('in')
                }}
                style={{ width: '100%' }}
              />
            </div>
            </>)}

            <div className={s.popTitle} style={{ paddingTop: single ? 0 : 12 }}>
              Layer animations
            </div>
            <MotionPanel
              layers={layers}
              selectedId={selection[0] ?? null}
              onSelect={(id) => setSelection([id])}
              onChange={(id, next) => updateLayer(id, () => next)}
              onReplay={replaySoon}
              glyph={(l) => LAYER_GLYPH[l.kind]}
              look={theme ? { move: allThemes.find((t) => t.id === theme.id)?.move ?? null, onChange: (move) => void saveMove(move) } : undefined}
            />
          </Popover>
        </div>

        <div className="spacer" />

        {anyDirty && (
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

      {offer && !noTarget && (
        <div className={s.recoverBar} role="note" data-editor-recover>
          <span className={s.recoverText}>
            Unsaved changes from {new Date(offer.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} were kept
          </span>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              commit(offer.doc as EditorDoc)
              setOffer(null)
            }}
          >
            Restore
          </Button>
          <Button
            size="sm"
            onClick={() => {
              void window.autosermon['editor:dropDraft'](offer.key).catch(() => undefined)
              setOffer(null)
            }}
          >
            Discard
          </Button>
        </div>
      )}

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
            {kind && entryId ? (
              // Every prop, message theme or slide theme, so the editor moves between them.
              <EntryList
                heading={ENTRY_COPY[kind].heading}
                entries={railEntries}
                currentId={entryId}
                addLabel={ENTRY_COPY[kind].add}
                adding={adding}
                onSelect={railSelectEntry}
                onContextMenu={railEntryMenu}
                onAdd={railAddEntry}
                onDropLayers={railDropLayers}
              />
            ) : (
              <SlideList
                slides={slides}
                index={slideIndex}
                liveIndex={liveIndex}
                themeMode={single}
                resolveAsset={resolveAsset}
                exporting={exporting}
                onSelect={selectSlideAt}
                onReorder={moveSlide}
                onContextMenu={railSlideMenu}
                onRename={setSlideRename}
                onAdd={addSlide}
                onExport={railExport}
              />
            )}
            <LayerList
              layers={layers}
              selection={selection}
              onSelect={(id, how) => {
                selectLayer(pickLayers(layers.map((l) => l.id), selection, pickAnchor.current, id, how))
                if (how !== 'range') pickAnchor.current = id
              }}
              held={boxIds}
              onToggleVisible={(id) => updateLayer(id, (l) => ({ ...l, visible: !l.visible } as Layer))}
              onToggleLock={(id) => updateLayer(id, (l) => ({ ...l, locked: !l.locked } as Layer))}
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
              smartGuides={prefs.guides}
              safeArea={prefs.safeArea}
              rulers={prefs.rulers}
              hand={hand}
              resolveAsset={resolveAsset}
              playToken={playToken}
              playMode={playMode}
              transitions={!single}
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
            {/* Its own fields for each entry: nothing one leaves in an inspector carries to the next. */}
            <React.Fragment key={history.key}>{inspector}</React.Fragment>
          </aside>
        </PanelGroup>
      )}

      {menu}

      <ConfirmDialog
        open={confirmClose}
        title="Discard unsaved changes?"
        message={unsavedNote}
        confirmLabel="Discard and close"
        danger
        onConfirm={() => {
          void dropKept()
          close()
        }}
        onClose={() => setConfirmClose(false)}
      />

      <ConfirmDialog
        open={leaving !== null}
        title="Discard unsaved changes?"
        message={unsavedNote}
        confirmLabel={leaving?.quit ? 'Discard and quit' : 'Discard and close'}
        danger
        onConfirm={() => {
          const quit = leaving?.quit ?? true
          setReleased(doc)
          // Another editor holding edits asks next (editor/leave.ts).
          void dropKept().then(() => discardAndLeave(unsavedKey, quit))
        }}
        onClose={() => setLeaving(null)}
      />

      <ConfirmDialog
        open={confirmDiscard}
        title="Discard changes?"
        message={unsavedNote}
        confirmLabel="Discard changes"
        danger
        onConfirm={() => {
          // Every draft goes, and the entry in view starts again from the library.
          history.discardAll((kind && entryId ? seedOf(entryId) : null) ?? buildDoc(item, theme))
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
        onSubmit={(name) => {
          if (!renaming) return
          const target = layers.find((l) => l.id === renaming.id)
          // A theme's boxes are matched by name, so each name is one box's, and Text is the main one's.
          if (themeMode && target && isSlotLayer(target)) {
            const clash = layers.find((o) => o.id !== target.id && isThemeBox(o) && normalName(o.name) === normalName(name))
            if (clash) {
              push('error', `This theme already has a text box called “${clash.name}”.`)
              return
            }
          }
          updateLayer(renaming.id, (l) => ({ ...l, name } as Layer))
        }}
        onClose={() => setRenaming(null)}
      />

      {kind && (
        <>
          <PromptDialog
            open={entryRename !== null}
            title={`Rename ${ENTRY_COPY[kind].noun}`}
            label="Name"
            defaultValue={entryRename?.name ?? ''}
            confirmLabel="Rename"
            onSubmit={(name) => {
              const target = entryRename
              if (target && name.trim()) void renameEntry(target.id, name.trim())
            }}
            onClose={() => setEntryRename(null)}
          />
          <ConfirmDialog
            open={entryDelete !== null}
            title={`Delete “${entryDelete?.name ?? ''}”?`}
            message={deleteNote}
            confirmLabel="Delete"
            danger
            onConfirm={() => {
              const target = entryDelete
              if (target) void deleteEntry(target.id, target.name)
            }}
            onClose={() => setEntryDelete(null)}
          />
        </>
      )}

      <PromptDialog
        open={slideRename !== null}
        title="Rename slide"
        label="Slide name"
        defaultValue={(slideRename !== null && slides[slideRename]?.title) || ''}
        placeholder={slideRename !== null ? slides[slideRename]?.group || `Slide ${slideRename + 1}` : ''}
        confirmLabel="Rename"
        allowEmpty
        onSubmit={(name) => {
          const at = slideRename
          // Cleared, it is named by its group or its number again.
          if (at !== null) updateSlideAt(at, (sl) => ({ ...sl, title: name || undefined }))
        }}
        onClose={() => setSlideRename(null)}
      />

      <PromptDialog
        open={themePrompt}
        title="Save as theme"
        label="Theme name"
        defaultValue={`${doc.name || 'Untitled'} theme`}
        confirmLabel="Create theme"
        onSubmit={(name) => void saveAsTheme(name)}
        onClose={() => setThemePrompt(false)}
      />
    </div>
  )
}
