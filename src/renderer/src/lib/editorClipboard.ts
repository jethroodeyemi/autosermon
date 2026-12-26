/**
 * The editors' clipboard: what Copy (Ctrl+C) takes in one editor, Paste
 * (Ctrl+V) puts into any other, for as long as the app is open.
 *
 * Asked for from the desk, to build a new theme from pieces of others: a box
 * copied in one theme, pasted into another, a prop, a message theme or a
 * slide. Each editor kept its own clipboard and lost it when it closed, so
 * that only worked between entries of one editor.
 *
 * A slide's layers and a stage layout's objects are different things. Text
 * boxes go between them — a slide's text box is a stage layout's Text object
 * with the same box, style and words — and a slide's shape goes onto a stage
 * layout as a box of its colour. Pictures, and the stage's live objects (the
 * clock, the current slide), have nothing to be on the other side, so they
 * stay with their own kind of editor.
 */
import { tr } from '@shared/i18n'
import type { Layer, SlideCanvas, StageObject } from '@shared/types'
import { CANVAS, makeId, textSlide } from '@shared/defaults'
import { newStageObject } from '@shared/stage'
import { boxFill } from '@shared/box-fill'
import { resizeLayers, resizeObjects } from '@shared/sizes'

/** `page` is the size of the slide or the layout they were copied from: pasted on one of another size, they take to it as its own do. */
type Clip = { from: string | null; page: SlideCanvas } & ({ kind: 'layers'; items: Layer[] } | { kind: 'stage'; items: StageObject[] })

let clip: Clip | null = null
/** What the slide editors' Ctrl+V pastes: layers, or the slide copied last. */
let last: 'layers' | 'slide' = 'slide'

const clone = <T>(v: T): T => structuredClone(v)

/** Layers copied in a slide, theme, prop or message theme editor; `from` is the slide they were on. */
export const copyLayers = (items: readonly Layer[], from: string | null, page: SlideCanvas = CANVAS): void => {
  if (items.length === 0) return
  clip = { kind: 'layers', items: clone([...items]), from, page }
  last = 'layers'
}

/** Objects copied in the stage layout editor; `from` is the layout. */
export const copyStageObjects = (items: readonly StageObject[], from: string | null, page: SlideCanvas = CANVAS): void => {
  if (items.length === 0) return
  clip = { kind: 'stage', items: clone([...items]), from, page }
  last = 'layers'
}

/** A slide copied whole in a slide editor: its Ctrl+V pastes the slide, not the layers. */
export const noteSlideCopied = (): void => {
  last = 'slide'
}
export const pastesLayers = (): boolean => last === 'layers' && (clipLayers()?.length ?? 0) > 0

/** Where what is on the clipboard was copied: a paste back into the same place lands a step on. */
export const clipFrom = (): string | null => clip?.from ?? null

const layerFromObject = (o: StageObject): Layer | null => {
  if (o.kind !== 'text') return null
  const base = textSlide('').layers[0] as Layer & { kind: 'text' }
  return {
    ...base,
    id: makeId(),
    name: tr('Text'),
    rect: { ...o.rect },
    rotation: o.rotation ?? 0,
    opacity: o.opacity ?? 1,
    visible: o.visible,
    locked: false,
    text: o.text ?? '',
    // A stage box keeps its fill's opacity in the colour, and its corners on the object.
    style: { ...clone(o.style), boxOpacity: 100, ...(o.radius ? { boxRadius: o.radius } : {}) }
  } as Layer
}

const objectFromLayer = (l: Layer): StageObject | null => {
  const base = newStageObject('text')
  const shared = { ...base, id: makeId(), rect: { ...l.rect }, rotation: l.rotation || undefined, opacity: l.opacity, visible: l.visible }
  if (l.kind === 'text') {
    // The fill at its Box opacity, which a stage box carries in the colour itself.
    const fill = l.style.boxBackground ? (boxFill(l.style) ?? null) : null
    return { ...shared, style: { ...clone(l.style), boxBackground: fill, boxOpacity: 100 }, text: l.text, radius: l.style.boxRadius || undefined }
  }
  if (l.kind === 'shape') {
    return {
      ...shared,
      text: '',
      style: { ...base.style, boxBackground: l.fill, boxOpacity: 100 },
      radius: l.radius || undefined,
      border: l.stroke ? { ...l.stroke } : null
    }
  }
  return null
}

/** The clipboard as layers of a slide of `page`'s size, or null when nothing on it can be one. */
export const clipLayers = (page: SlideCanvas = CANVAS): Layer[] | null => {
  if (!clip) return null
  const items = clip.kind === 'layers' ? clone(clip.items) : clip.items.map(layerFromObject).filter((l): l is Layer => l !== null)
  return items.length ? resizeLayers(items, clip.page, page) : null
}

/** The clipboard as objects of a stage layout of `page`'s size, or null when nothing on it can be one. */
export const clipStageObjects = (page: SlideCanvas = CANVAS): StageObject[] | null => {
  if (!clip) return null
  const items = clip.kind === 'stage' ? clone(clip.items) : clip.items.map(objectFromLayer).filter((o): o is StageObject => o !== null)
  return items.length ? resizeObjects(items, clip.page, page) : null
}

/** For tests: an empty clipboard. */
export const clearClipboard = (): void => {
  clip = null
  last = 'slide'
}
