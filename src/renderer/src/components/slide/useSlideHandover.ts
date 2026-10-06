/**
 * A screen's slide change as it happens: what carries on, what fades in, and
 * the last slide fading out beneath it until the transition has run. See
 * handover.ts for what carries on and why.
 */
import { useEffect, useReducer, useRef } from 'react'
import type { Slide } from '@shared/types'
import { coversScreen, planHandover, type Handover } from './handover'

export interface SlideHandover {
  /** The element each layer of the slide on screen is drawn as. */
  keys: ReadonlyMap<string, string>
  /** Its layers fading in, and whether its background is. */
  fadeIn: ReadonlySet<string>
  background: boolean
  /** The last slide, while it fades out: its layers that do not carry on, and its background when it is replaced. */
  outgoing: { slide: Slide; layers: ReadonlySet<string>; background: boolean; backgroundFades: boolean } | null
}

const EMPTY: SlideHandover = { keys: new Map(), fadeIn: new Set(), background: false, outgoing: null }

interface Held {
  key: string | null
  slide: Slide | null
  keys: ReadonlyMap<string, string>
  shown: SlideHandover
  /** Bumped with each change that animates, so its end clears that change and no later one. */
  turn: number
}

/**
 * `key` names the slide (its item and position); `slide` is how it is drawn
 * here. `animate` is false for a cut (Transition: none) and the operator's
 * previews: everything still carries on, and nothing fades.
 */
export function useSlideHandover(slide: Slide | null, key: string, animate: boolean, ms: number): SlideHandover {
  const held = useRef<Held>({ key: null, slide: null, keys: new Map(), shown: EMPTY, turn: 0 })
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const h = held.current

  if (!slide) {
    // Off the screen: the next slide comes from nothing.
    if (h.slide) held.current = { key: null, slide: null, keys: new Map(), shown: EMPTY, turn: h.turn + 1 }
  } else if (key !== h.key) {
    const plan: Handover = planHandover(h.slide, slide, h.keys)
    const fades = animate && ms > 0
    const outgoing =
      fades && h.slide && (plan.fadeOut.size > 0 || plan.background)
        ? {
            slide: h.slide,
            layers: plan.fadeOut,
            background: plan.background,
            backgroundFades: plan.background && !coversScreen(slide.background)
          }
        : null
    held.current = {
      key,
      slide,
      keys: plan.keys,
      shown: fades ? { keys: plan.keys, fadeIn: plan.fadeIn, background: plan.background, outgoing } : { ...EMPTY, keys: plan.keys },
      turn: h.turn + 1
    }
  } else if (slide !== h.slide) {
    // The same slide, changed where it stands (an edit, a theme): drawn as it is now, at once.
    const plan = planHandover(h.slide, slide, h.keys)
    held.current = { ...h, slide, keys: plan.keys, shown: { ...h.shown, keys: plan.keys } }
  }

  const { shown, turn } = held.current
  const animating = shown.fadeIn.size > 0 || shown.background || shown.outgoing !== null
  useEffect(() => {
    if (!animating) return
    // Once it has run, the slide stands on its own: the faded-out one goes, and nothing is left mid-animation.
    const done = window.setTimeout(() => {
      if (held.current.turn !== turn) return
      held.current = { ...held.current, shown: { ...EMPTY, keys: held.current.keys } }
      rerender()
    }, ms + 60)
    return () => window.clearTimeout(done)
  }, [turn, animating, ms])

  return shown
}
