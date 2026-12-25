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
import { entrancesOf } from '@shared/motion'
import { sameSize, sizeOf } from '@shared/sizes'

/**
 * A layer that plays its entrance on every slide it is on, never carrying on:
 * the older kind of entrance (shared/entrance.ts), and one set to build again
 * with every slide (a lower third that goes and builds afresh for each
 * point). One with motion of its own (shared/motion.ts) otherwise carries on
 * when the next slide has the same layer — a theme's lower-third bar stays up
 * from line to line rather than building in again with each — and plays it
 * when it is new.
 */
const replays = (l: Layer): boolean => (!l.motion && Boolean(l.entrance)) || l.motion?.again === true

/** A layer that comes in with an entrance of either kind. */
const enters = (l: Layer): boolean => replays(l) || entrancesOf(l).length > 0

export interface Handover {
  /** The element each of the new slide's layers is drawn as: the one an old layer it carries on was drawn as, else one of its own. */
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
 * What a background is drawn from: its picture or video, or its colour. Two
 * backgrounds with the same one are one element on the screens, restyled in
 * place when their fit or dim differs, so a video carries on playing.
 */
export const backgroundKey = (bg: Background | null | undefined): string =>
  !bg || bg.type === 'none' || bg.value === 'transparent' ? '' : `${bg.type}|${bg.assetId ?? bg.value}`

/** A background that is not seen until a file is read and decoded: a picture or a video. */
export const needsFrame = (bg: Background): boolean =>
  (bg.type === 'image' || bg.type === 'video') && backgroundKey(bg) !== ''

/**
 * How the new slide's layers are drawn: `fade`, the old ones going beneath
 * them; `cut`, the old ones gone at once; `same`, the slide on screen changed
 * where it stands (an edit, a theme, any publish while it is up).
 */
export type HandoverMode = 'fade' | 'cut' | 'same'

/**
 * Matches the new slide's layers to the old one's.
 *
 * By id first: a theme's layers are stamped with the same id on every slide
 * that wears it. Then by look, for a slide's own layers, which have their own
 * ids on every slide: an unused old layer drawn the same, or a text box the
 * same but for its words. `oldKeys` is how the old slide's layers were drawn.
 *
 * A new layer that carries nothing on is a new element, under a key no old
 * layer was drawn under, when the old one is still drawn going beneath it or
 * it has an entrance to play: drawn as the old element, an entrance did not
 * play again, and the copy fading out beneath it was the same element.
 * On a cut a layer with its id on both is still that element, restyled where
 * it stands, so a camera or a video in it is not opened again. And the same
 * slide changed where it stands keeps every layer the element it was, one
 * with an entrance included, or any publish while it was up played it again.
 *
 * Between slides of two sizes nothing carries on through a fade: the same
 * box is elsewhere on the screen.
 */
export function planHandover(
  from: Slide | null,
  to: Slide,
  oldKeys: ReadonlyMap<string, string> = new Map(),
  mode: HandoverMode = 'fade'
): Handover {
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
  const moves = mode === 'fade' && !sameSize(sizeOf(from), sizeOf(to))
  const keyOf = (l: Layer): string => oldKeys.get(l.id) ?? l.id
  // A layer with an older entrance makes it on every slide, as it always has: it never carries on to the next.
  const carries = (n: Layer, o: Layer): boolean =>
    mode === 'same' ||
    (!moves &&
      !replays(n) && (mode === 'cut' || look(n) === look(o) || (box(n) !== null && box(n) === box(o))))

  const matched = new Map<string, Layer>()
  for (const n of next) {
    const o = old.find((x) => x.id === n.id)
    if (o && carries(n, o)) {
      matched.set(n.id, o)
      used.add(o.id)
    }
  }
  /*
   * The same thing on screen in a new look — the screen's theme changed, say
   * from a verse full screen to the verse beside the camera: a layer of the
   * same name and kind in both is the same element, moved where the new look
   * has it (SlideView animates the move), so a camera is not opened again
   * and a panel slides into its new place rather than cutting.
   */
  if (mode === 'same') {
    for (const n of next) {
      if (matched.has(n.id)) continue
      const o = old.find((x) => !used.has(x.id) && x.kind === n.kind && x.name.trim() !== '' && x.name === n.name)
      if (o) {
        matched.set(n.id, o)
        used.add(o.id)
      }
    }
  }
  for (const n of next) {
    if (matched.has(n.id)) continue
    // One with an entrance is new unless it is the very layer (by id) that was up.
    const o = moves || enters(n)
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
  const drawn = new Set(old.map(keyOf))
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
    const fresh = mode === 'fade' || enters(n)
    let k = n.id
    for (let i = 2; taken.has(k) || (fresh && drawn.has(k)); i++) k = `${n.id}~${i}`
    keys.set(n.id, k)
    taken.add(k)
    fadeIn.add(n.id)
  }
  for (const o of old) if (!used.has(o.id)) fadeOut.add(o.id)

  return { keys, fadeIn, fadeOut, background: !sameBackground(from.background, to.background) }
}

/** A slide's background as the next slide comes up: what stays whole beneath it, and whether it is waited for. */
export interface BackdropChange {
  /** It is not the one showing: it comes in over that one. */
  changes: boolean
  /** The one showing, drawn beneath it until it has come in; null when there is nothing to draw. */
  going: Background | null
  /** It is a picture or a video not yet seen: held unseen until it can be. */
  waiting: boolean
}

/**
 * The next slide's background, `next`, against what the screen shows.
 * `showing` is the background seen now; `unseen`, one still held unseen over
 * it, when the operator stepped on before it could be seen. That one was
 * never seen, so it is not what stays beneath the next: it went black there,
 * or empty, where the one showing had been.
 */
export function changeBackdrop(showing: Background | null, unseen: Background | null, next: Background): BackdropChange {
  const key = backgroundKey(next)
  // The one showing, restyled or come back to: that element, with nothing to wait for.
  if (key === backgroundKey(showing)) return { changes: false, going: null, waiting: false }
  const going = showing && backgroundKey(showing) !== '' ? showing : null
  // The one still unseen, again: the same element, still waited for over the one showing.
  if (unseen && key === backgroundKey(unseen)) return { changes: true, going, waiting: true }
  return { changes: true, going, waiting: needsFrame(next) }
}

/** Whether a background covers what is under it: the old one can stay whole beneath it until this one has faded in. */
export const coversScreen = (bg: Background): boolean => {
  // A colour with its own transparency lets the old one show through, so the old one fades too.
  if (bg.type === 'solid' || bg.type === 'gradient') return !/transparent|rgba|hsla|#[0-9a-f]{8}\b|#[0-9a-f]{4}\b/i.test(bg.value)
  if (bg.type === 'image' || bg.type === 'video') return bg.fit === undefined || bg.fit === 'cover' || bg.fit === 'fill' || bg.fit === 'blur'
  return false
}

/** What is up on a screen's media layer, and the clock it plays to. */
export interface MediaUp {
  /** What it is drawn from (backgroundKey): the same picture or video refitted is the same element. */
  key: string
  media: Background
  /** When it went up, and where it stands paused (ProgramState.mediaAt, mediaPausedAt). */
  at: number | undefined
  pausedAt: number | undefined
}

/**
 * A screen's media layer as one background gives way to the next.
 *
 * The new one was added in the same frame the old one was taken away, and a
 * picture or video shows nothing until it is decoded: the screen cut to black
 * under the words for a frame, or a few hundred milliseconds for a large
 * photo or a video. So the new one is held unseen (`waiting`) and the old one
 * stays whole beneath it (`going`), as it was, until the new one can be seen;
 * then the old one goes.
 */
export interface MediaHandover {
  up: MediaUp | null
  going: MediaUp | null
  waiting: boolean
}

export const NO_MEDIA: MediaHandover = { up: null, going: null, waiting: false }

/** The media layer once `next` is up. A clear is at once: nothing is waited for, and nothing stays. */
export function changeMedia(held: MediaHandover, next: MediaUp | null): MediaHandover {
  if (!next) return NO_MEDIA
  // The same one, restyled or moved on its clock: it changes where it stands.
  if (held.up?.key === next.key) return { ...held, up: next }
  // What the screen shows now: while the last change is still unseen, the one before it.
  const showing = held.waiting ? held.going : held.up
  // Back to what is showing: that is the element it is, with nothing to wait for.
  if (showing?.key === next.key) return { up: next, going: null, waiting: false }
  const waits = needsFrame(next.media)
  return { up: next, going: waits ? showing : null, waiting: waits }
}

/** The media layer once the background named (backgroundKey) can be seen. */
export function mediaSeen(held: MediaHandover, key: string): MediaHandover {
  if (!held.waiting || held.up?.key !== key) return held
  return { ...held, going: null, waiting: false }
}
