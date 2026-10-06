/**
 * What carries on from one slide to the next on the screens, and what fades.
 *
 * Every slide change used to drop the old slide and fade the new one in from
 * nothing: a theme's text box went with its words and came back, a
 * background dipped to whatever was under it, a video background started
 * again. In a song or a run of announcements most of the picture is the same
 * from slide to slide — the theme, its boxes, the background — and only the
 * words change.
 *
 * So the two slides are matched layer by layer. A layer drawn the same on
 * both carries on: the same element, untouched, a video still playing. A
 * text box that only has new words carries on too, its words swapped at once
 * — the box does not blink. Anything else fades: the new layer in over the
 * old, the old one out beneath it. The background carries on when it is the
 * same; when it is not, the new one fades in over the old, which stays whole
 * until it is covered, so the screen never dips on the way.
 */
import type { Background, Layer, Slide, TextLayer } from '@shared/types'

export interface Handover {
  /** The element each of the new slide's layers is drawn as: the one an old layer it carries on was drawn as, else its own. */
  keys: Map<string, string>
  /** New layers that fade in. */
  fadeIn: Set<string>
  /** Old layers that fade out, beneath the new ones. */
  fadeOut: Set<string>
  /** The background changes: the new one fades in over the old. */
  background: boolean
}

/** JSON with every object's keys in order, so two equal values always read the same. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v
  )

/** How a layer looks, without what it is called. */
const look = (layer: Layer): string => {
  const { id: _id, name: _name, ...rest } = layer as Layer & { name?: string }
  return stable(rest)
}

/** How a text box looks, without its words: two of these alike are one box with new words. */
const box = (layer: Layer): string | null => {
  if (layer.kind !== 'text') return null
  const { id: _id, name: _name, text: _text, highlights: _h, linkedKey: _k, ...rest } = layer as TextLayer & {
    highlights?: unknown
    linkedKey?: unknown
  }
  return stable(rest)
}

export const sameBackground = (a: Background, b: Background): boolean => stable(a) === stable(b)

/**
 * Matches the new slide's layers to the old one's.
 *
 * By id first: a theme's layers are stamped with the same id on every slide
 * that wears it. Then by look, for a slide's own layers, which have their own
 * ids on every slide: an unused old layer drawn the same, or a text box the
 * same but for its words. `oldKeys` is how the old slide's layers were drawn.
 */
export function planHandover(from: Slide | null, to: Slide, oldKeys: ReadonlyMap<string, string> = new Map()): Handover {
  const keys = new Map<string, string>()
  const fadeIn = new Set<string>()
  const fadeOut = new Set<string>()
  const shown = (s: Slide): Layer[] => s.layers.filter((l) => l.visible !== false)
  const next = shown(to)
  if (!from) {
    for (const l of next) {
      keys.set(l.id, l.id)
      fadeIn.add(l.id)
    }
    return { keys, fadeIn, fadeOut, background: to.background.type !== 'none' }
  }
  const old = shown(from)
  const used = new Set<string>()
  const keyOf = (l: Layer): string => oldKeys.get(l.id) ?? l.id
  // A layer with an entrance makes it on every slide, as it always has: it never carries on.
  const carries = (n: Layer, o: Layer): boolean =>
    !n.entrance && (look(n) === look(o) || (box(n) !== null && box(n) === box(o)))

  const matched = new Map<string, Layer>()
  for (const n of next) {
    const o = old.find((x) => x.id === n.id)
    if (o && carries(n, o)) {
      matched.set(n.id, o)
      used.add(o.id)
    }
  }
  for (const n of next) {
    if (matched.has(n.id)) continue
    const o = n.entrance
      ? undefined
      : (old.find((x) => !used.has(x.id) && look(x) === look(n)) ??
        (box(n) !== null ? old.find((x) => !used.has(x.id) && box(x) === box(n)) : undefined))
    if (o) {
      matched.set(n.id, o)
      used.add(o.id)
    }
  }

  // The key each layer is drawn under, unique on the slide.
  const taken = new Set<string>()
  for (const n of next) {
    const o = matched.get(n.id)
    if (o) {
      const k = keyOf(o)
      keys.set(n.id, k)
      taken.add(k)
    }
  }
  for (const n of next) {
    if (matched.has(n.id)) continue
    let k = n.id
    for (let i = 2; taken.has(k); i++) k = `${n.id}~${i}`
    keys.set(n.id, k)
    taken.add(k)
    fadeIn.add(n.id)
  }
  for (const o of old) if (!used.has(o.id)) fadeOut.add(o.id)

  return { keys, fadeIn, fadeOut, background: !sameBackground(from.background, to.background) }
}

/** Whether a background covers what is under it: the old one can stay whole beneath it until this one has faded in. */
export const coversScreen = (bg: Background): boolean => {
  // A colour with its own transparency lets the old one show through, so the old one fades too.
  if (bg.type === 'solid' || bg.type === 'gradient') return !/transparent|rgba|hsla|#[0-9a-f]{8}\b|#[0-9a-f]{4}\b/i.test(bg.value)
  if (bg.type === 'image' || bg.type === 'video') return bg.fit === undefined || bg.fit === 'cover' || bg.fit === 'fill' || bg.fit === 'blur'
  return false
}
