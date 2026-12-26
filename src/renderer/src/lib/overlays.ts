/**
 * New and copied props, messages and message themes.
 *
 * Made in one place so the pane on the Presentation screen and Settings ›
 * Themes make them the same way.
 */
import { tr } from '@shared/i18n'
import type { Layer, Message, MessageTheme, Prop, Slide, TextLayer } from '@shared/types'
import { copyName } from '@shared/copy-name'
import { CANVAS, defaultTextStyle } from '@shared/defaults'
import { newId } from './id'

/** The others of its kind, whose names a copy does not take. */
type Beside = ReadonlyArray<{ name: string }>
const nameOfCopy = (name: string, beside: Beside): string => copyName(name, beside.map((one) => one.name))

const textBox = (text: string, rect: Layer['rect'], size: number): TextLayer => ({
  id: newId(),
  kind: 'text',
  name: tr('Text'),
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle({ fontSize: size, autofit: 'shrink' }),
  highlights: [],
  linkedKey: null
})

/** A slide with no fill of its own, so whatever is beneath shows through. */
const clearSlide = (layers: Layer[]): Slide => ({
  id: newId(),
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'fade', duration: 600 },
  layers
})

/** A new prop: one line of text across the lower part of the screen. */
export const blankProp = (): Prop => {
  const now = Date.now()
  return {
    id: newId(),
    name: tr('New prop'),
    slide: clearSlide([textBox(tr('New prop'), { x: 160, y: CANVAS.height - 260, w: CANVAS.width - 320, h: 160 }, 72)]),
    createdAt: now,
    updatedAt: now
  }
}

/** A slide's copy with ids of its own, and a map from the old layer ids to the new. */
const copySlide = (slide: Slide): { slide: Slide; ids: Map<string, string> } => {
  const ids = new Map<string, string>()
  const layers = slide.layers.map((l) => {
    const id = newId()
    ids.set(l.id, id)
    return { ...structuredClone(l), id } as Layer
  })
  return { slide: { ...structuredClone(slide), id: newId(), layers }, ids }
}

export const copyProp = (prop: Prop, beside: Beside): Prop => {
  const now = Date.now()
  return { ...prop, id: newId(), name: nameOfCopy(prop.name, beside), slide: copySlide(prop.slide).slide, createdAt: now, updatedAt: now }
}

/** A new message theme: a bar across the bottom with the words in it. */
export const blankMessageTheme = (): MessageTheme => {
  const now = Date.now()
  const words = textBox(tr('Message text'), { x: 60, y: CANVAS.height - 130, w: CANVAS.width - 120, h: 110 }, 52)
  return {
    id: newId(),
    name: tr('New message theme'),
    textLayerId: words.id,
    slide: clearSlide([
      {
        id: newId(),
        kind: 'shape',
        name: tr('Bar'),
        rect: { x: 0, y: CANVAS.height - 140, w: CANVAS.width, h: 140 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        shape: 'rectangle',
        fill: 'rgba(0,0,0,.8)',
        stroke: null,
        radius: 0
      },
      words
    ]),
    createdAt: now,
    updatedAt: now
  }
}

export const copyMessageTheme = (theme: MessageTheme, beside: Beside): MessageTheme => {
  const now = Date.now()
  const { slide, ids } = copySlide(theme.slide)
  return {
    ...theme,
    id: newId(),
    name: nameOfCopy(theme.name, beside),
    slide,
    textLayerId: theme.textLayerId ? (ids.get(theme.textLayerId) ?? null) : null,
    createdAt: now,
    updatedAt: now
  }
}

export const blankMessage = (themeId: string | null): Message => {
  const now = Date.now()
  return {
    id: newId(),
    name: tr('New message'),
    text: '',
    themeId,
    dismiss: 'manual',
    values: {},
    createdAt: now,
    updatedAt: now
  }
}

export const copyMessage = (message: Message, beside: Beside): Message => {
  const now = Date.now()
  return { ...message, id: newId(), name: nameOfCopy(message.name, beside), values: { ...message.values }, createdAt: now, updatedAt: now }
}
