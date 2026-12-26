/**
 * The editor's document for each thing it edits: an item, a slide theme, a
 * prop or a message theme, as the library has it.
 *
 * Pure, and apart from the editor, so the recovery window (DraftRecoveryModal)
 * can tell a kept draft that holds only what the library already has without
 * loading the editor.
 */
import { tr } from '@shared/i18n'
import type { EditorDraftRecord, Id, Layer, MessageTheme, Prop, Rect, ServiceItem, Slide, SlideCanvas, TextLayer, Theme } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { resizeTextRect, sizeOf, withSize } from '@shared/sizes'
import { MAIN_SLOT_ID, mainName, stackKey, themeStack } from '@shared/text-slots'
import type { EditorDoc } from './drafts'

/** Where the sample words of a theme of `page`'s size sit when it leaves them where each slide has them. */
export const themeTextRect = (page: SlideCanvas): Rect =>
  resizeTextRect({ x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 }, CANVAS, page)

export const themeToSlide = (theme: Theme): Slide => withSize(sampleSlide(theme), theme.size)

const sampleSlide = (theme: Theme): Slide => ({
  id: `theme:${theme.id}`,
  kind: 'text',
  title: tr('Theme sample'),
  background: theme.background,
  transition: { kind: 'fade', duration: 220 },
  // In the order the screens draw them (Theme.stack): the theme's layers under its boxes unless put in front.
  layers: inStackOrder(theme, [
    ...(theme.textRemoved ? [] : [mainLayer(theme)]),
    // Its named boxes, each with its sample words where it puts them.
    ...(theme.textSlots ?? []).map(
      (slot): TextLayer => ({
        id: slotLayerId(theme.id, slot.id),
        kind: 'text',
        name: slot.name,
        rect: slot.rect ? { ...slot.rect } : themeTextRect(sizeOf(theme)),
        rotation: slot.rotation ?? 0,
        opacity: slot.opacity ?? 1,
        visible: !slot.hidden,
        locked: slot.locked === true,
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

export const mainLayerId = (themeId: string): string => `theme:${themeId}:text`

const mainLayer = (theme: Theme): TextLayer => ({
  id: mainLayerId(theme.id),
  kind: 'text',
  // The theme's main box, by the name a slide's words are matched with (shared/text-slots.ts).
  name: mainName(theme),
  // Where the theme puts the words, so a lower third is edited as one.
  rect: theme.textRect ? { ...theme.textRect } : themeTextRect(sizeOf(theme)),
  rotation: theme.textRotation ?? 0,
  opacity: theme.textOpacity ?? 1,
  visible: !theme.textHidden,
  locked: theme.textLocked === true,
  ...(theme.textEntrance ? { entrance: theme.textEntrance } : {}),
  ...(theme.textMotion ? { motion: theme.textMotion } : {}),
  text: theme.sampleText || tr('This is a line of text'),
  style: theme.textStyle,
  highlights: [],
  linkedKey: null
})

/** The editor's key for one of a theme's pieces in its stack (Theme.stack). */
export const stackKeyOf = (l: Layer): string => {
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

export const buildDoc = (item: ServiceItem | null, theme: Theme | null): EditorDoc =>
  theme
    ? { slides: [themeToSlide(theme)], name: theme.name, artist: '', copyright: '', ccli: '' }
    : {
        slides: item?.slides ?? [],
        ...(item?.size ? { size: item.size } : {}),
        name: item?.name ?? '',
        artist: item?.artist ?? '',
        copyright: item?.copyright ?? '',
        ccli: item?.ccli ?? ''
      }

/** A theme's main text box, found by the id themeToSlide gives it. */
export const isSampleLayer = (l: Layer): l is TextLayer => l.kind === 'text' && l.id.startsWith('theme:') && l.id.endsWith(':text')

/** A theme's named text boxes beside its main one: their ids carry the box's own id after this mark. */
const SLOT_MARK = ':slot:'
export const slotLayerId = (themeId: string, slotId: string): string => `theme:${themeId}${SLOT_MARK}${slotId}`
export const isSlotLayer = (l: Layer): l is TextLayer => l.kind === 'text' && l.id.startsWith('theme:') && l.id.includes(SLOT_MARK)
export const slotIdOf = (layerId: string): string => layerId.slice(layerId.indexOf(SLOT_MARK) + SLOT_MARK.length)
/** Every text box a theme styles slides' text boxes with: its main one and its named ones. */
export const isThemeBox = (l: Layer): l is TextLayer => isSampleLayer(l) || isSlotLayer(l)

/** A prop or a message theme as the editor's one-slide document. */
export const overlayDoc = (record: { name: string; slide: Slide; textLayerId?: string | null } | null): EditorDoc | null =>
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

/** What a draft is of, as the library has it now and the editor would open it; null when it is gone. */
export const docOf = (
  kind: EditorDraftRecord['kind'],
  id: Id,
  library: { items: readonly ServiceItem[]; themes: readonly Theme[]; props: readonly Prop[]; messageThemes: readonly MessageTheme[] }
): EditorDoc | null => {
  if (kind === 'prop') return overlayDoc(library.props.find((p) => p.id === id) ?? null)
  if (kind === 'messageTheme') return overlayDoc(library.messageThemes.find((t) => t.id === id) ?? null)
  if (kind === 'theme') {
    const theme = library.themes.find((t) => t.id === id)
    return theme ? buildDoc(null, theme) : null
  }
  const item = library.items.find((i) => i.id === id)
  return item ? buildDoc(item, null) : null
}
