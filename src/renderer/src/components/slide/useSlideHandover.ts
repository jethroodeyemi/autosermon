/**
 * A screen's slide change as it happens: what carries on, what fades in, and
 * the last slide fading out beneath it until the transition has run. See
 * handover.ts for what carries on and why.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { Background, Slide } from '@shared/types'
import { backgroundKey, changeBackdrop, coversScreen, planHandover, type Handover } from './handover'
import { exitsOf, exitSpan } from '@shared/motion'

export interface SlideHandover {
  /** The element each layer of the slide on screen is drawn as. */
  keys: ReadonlyMap<string, string>
  /** Its layers fading in, and whether its background is. */
  fadeIn: ReadonlySet<string>
  background: boolean
  /**
   * Its background is a picture or a video not yet decoded: it is held unseen,
   * and the last one stays whole beneath it, until it can be seen (`ready`).
   * A new video's box was black until its first frame, and that black faded in
   * over the old background, or cut to it.
   */
  waiting: boolean
  /** The last slide, while it fades out: its layers that do not carry on, and the background beneath the new one. */
  outgoing: {
    slide: Slide
    /** The elements its layers were drawn as, so the ones fading out stay those elements. */
    keys: ReadonlyMap<string, string>
    layers: ReadonlySet<string>
    /**
     * The background that was showing, whole beneath the new one until that
     * has come in; null when the new one carries on from it. Not always the
     * last slide's: stepped on while that one's was still unseen, it is the
     * one before, which the screen still shows (changeBackdrop).
     */
    backdrop: Background | null
    backgroundFades: boolean
    /** When it went up (its own clock, not the new slide's). */
    at: number | undefined
  } | null
  /** Says the background named (backgroundKey) can be seen. */
  ready: (background: string) => void
}

/** How long a new background is waited for before it comes in regardless. */
export const FRAME_WAIT_MS = 2500

const NONE = new Set<string>()

interface Held {
  key: string | null
  slide: Slide | null
  keys: ReadonlyMap<string, string>
  at: number | undefined
  shown: Omit<SlideHandover, 'ready'>
  /** How long after the background is seen the last slide goes: the fade and a frame or two, or nothing for a cut. */
  hold: number
  /** Bumped with each change that animates, so its end clears that change and no later one. */
  turn: number
  /** When the background waited for was first waited for: stepping on to more slides with it does not wait longer. */
  waitedFrom: number
}

const EMPTY: Held['shown'] = { keys: new Map(), fadeIn: NONE, background: false, waiting: false, outgoing: null }

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/**
 * `key` names the slide (its item and position); `slide` is how it is drawn
 * here; `at` is when it went up. `animate` is false for a cut (Transition:
 * none) and the operator's previews: everything still carries on, nothing
 * fades, and a new picture or video is still waited for, so a cut lands on
 * it rather than on black.
 */
export function useSlideHandover(
  slide: Slide | null,
  key: string,
  animate: boolean,
  ms: number,
  at?: number
): SlideHandover {
  const held = useRef<Held>({ key: null, slide: null, keys: new Map(), at: undefined, shown: EMPTY, hold: 0, turn: 0, waitedFrom: 0 })
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const h = held.current

  if (!slide) {
    // Off the screen: the next slide comes from nothing.
    if (h.slide) held.current = { key: null, slide: null, keys: new Map(), at: undefined, shown: EMPTY, hold: 0, turn: h.turn + 1, waitedFrom: 0 }
  } else if (key !== h.key) {
    const fades = animate && ms > 0
    const plan: Handover = planHandover(h.slide, slide, h.keys, fades ? 'fade' : 'cut')
    /*
     * Against what the screen shows, which is not the last slide's background
     * while that is still unseen: the one before it is. The same picture or
     * video restyled is one element: it changes in place and keeps playing.
     */
    const unseen = h.shown.waiting ? (h.slide?.background ?? null) : null
    const showing = unseen ? (h.shown.outgoing?.backdrop ?? null) : (h.slide?.background ?? null)
    const bg = changeBackdrop(showing, unseen, slide.background)
    const changes = bg.changes
    const waits = bg.waiting
    /*
     * The old layers that play an exit of their own as they go
     * (shared/motion.ts): on a cut as on a fade, since the app's own shows
     * cut. The new slide is up at once over them; they only take longer to go.
     */
    const leaving = h.slide ? h.slide.layers.filter((l) => plan.fadeOut.has(l.id) && exitsOf(l).length > 0) : []
    const exits = leaving.length > 0
    const outgoing =
      h.slide && ((fades && (plan.fadeOut.size > 0 || changes)) || waits || exits)
        ? {
            slide: h.slide,
            keys: h.keys,
            // A cut takes the old layers off at once, but for those that play an exit; only the background is held.
            layers: fades ? plan.fadeOut : exits ? new Set(leaving.map((l) => l.id)) : NONE,
            backdrop: bg.going,
            backgroundFades: fades && changes && !coversScreen(slide.background),
            at: h.at
          }
        : null
    held.current = {
      key,
      slide,
      keys: plan.keys,
      at,
      shown: {
        keys: plan.keys,
        fadeIn: fades ? plan.fadeIn : NONE,
        background: fades && changes,
        waiting: waits,
        outgoing
      },
      hold: Math.max(fades ? ms + 60 : 0, exits ? exitSpan(leaving) + 60 : 0),
      turn: h.turn + 1,
      // The same background still unseen keeps the time it has been waited for.
      waitedFrom: waits && unseen && backgroundKey(unseen) === backgroundKey(slide.background) ? h.waitedFrom : now()
    }
  } else if (slide !== h.slide) {
    // The same slide, changed where it stands (an edit, a theme): drawn as it is now, at once.
    const plan = planHandover(h.slide, slide, h.keys, 'same')
    // Its layers the new look has no place for play their exits as they go (shared/motion.ts); the rest are gone at once.
    const leaving = h.slide ? h.slide.layers.filter((l) => plan.fadeOut.has(l.id) && exitsOf(l).length > 0) : []
    held.current =
      leaving.length > 0 && h.slide
        ? {
            ...h,
            slide,
            keys: plan.keys,
            shown: {
              ...h.shown,
              keys: plan.keys,
              outgoing: {
                slide: h.slide,
                keys: h.keys,
                layers: new Set(leaving.map((l) => l.id)),
                backdrop: null,
                backgroundFades: false,
                at: h.at
              }
            },
            hold: exitSpan(leaving) + 60,
            turn: h.turn + 1
          }
        : { ...h, slide, keys: plan.keys, shown: { ...h.shown, keys: plan.keys } }
  }

  const ready = useCallback((background: string): void => {
    const cur = held.current
    if (!cur.shown.waiting || !cur.slide || backgroundKey(cur.slide.background) !== background) return
    held.current = { ...cur, shown: { ...cur.shown, waiting: false } }
    rerender()
  }, [])

  const { shown, turn, hold, waitedFrom } = held.current
  const animating = shown.fadeIn.size > 0 || shown.background || shown.outgoing !== null || shown.waiting
  useEffect(() => {
    if (!animating) return
    if (shown.waiting) {
      // A file that will not open, or takes too long, is not waited for forever.
      const giveUp = window.setTimeout(
        () => {
          const cur = held.current
          if (cur.turn !== turn || !cur.shown.waiting) return
          held.current = { ...cur, shown: { ...cur.shown, waiting: false } }
          rerender()
        },
        Math.max(0, FRAME_WAIT_MS - (now() - waitedFrom))
      )
      return () => window.clearTimeout(giveUp)
    }
    // Once it has run, the slide stands on its own: the faded-out one goes, and nothing is left mid-animation.
    const done = window.setTimeout(() => {
      if (held.current.turn !== turn) return
      held.current = { ...held.current, shown: { ...EMPTY, keys: held.current.keys } }
      rerender()
    }, hold)
    return () => window.clearTimeout(done)
  }, [turn, animating, shown.waiting, hold, waitedFrom])

  return { ...shown, ready }
}
