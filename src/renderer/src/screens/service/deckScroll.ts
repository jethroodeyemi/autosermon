/**
 * The deck's scrolling: who is doing it, and keeping the live slide in view.
 *
 * A deck scrolls for two reasons. The operator scrolls it — the wheel, the
 * scroll bar, a touch screen, the keys — to look ahead or behind. The app
 * scrolls it to follow the slide on the screens, or to an item opened from
 * its row. The second must never fight the first: a deck that jumped back to
 * the live slide while the operator was reading the next song would be
 * worse than one that never moved.
 */
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { nearestScroll } from './deckSections'

/** How long after the last wheel turn, touch or key the operator still counts as scrolling. */
export const SETTLE_MS = 900

/** Keys that scroll a focused scroller of themselves. Page Up and Down are Previous and Next here (useHotkeys). */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End'])

export interface OperatorScroll {
  /** The operator is scrolling the deck, or was a moment ago. */
  busy: () => boolean
  /** Forgets it: the operator has just asked for a place (a row clicked), and the deck goes there. */
  settle: () => void
}

/**
 * Watches `ref` for the operator scrolling it. A scroll event says only that
 * the deck moved, not who moved it, so the gestures that move it are what is
 * watched: a wheel, a touch, a press on the scroller itself (its scroll bar or
 * the space around the cards, not a card), and the scrolling keys.
 */
export function useOperatorScroll(ref: RefObject<HTMLElement>): OperatorScroll {
  const until = useRef(0)
  const holding = useRef(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const touch = (): void => {
      until.current = performance.now() + SETTLE_MS
    }
    const up = (): void => {
      holding.current = false
      touch()
      window.removeEventListener('pointerup', up, true)
    }
    const down = (e: PointerEvent): void => {
      if (e.target !== el) return
      holding.current = true
      touch()
      window.addEventListener('pointerup', up, true)
    }
    const key = (e: KeyboardEvent): void => {
      if (SCROLL_KEYS.has(e.key)) touch()
    }
    el.addEventListener('wheel', touch, { passive: true })
    el.addEventListener('touchmove', touch, { passive: true })
    el.addEventListener('pointerdown', down)
    el.addEventListener('keydown', key)
    return () => {
      el.removeEventListener('wheel', touch)
      el.removeEventListener('touchmove', touch)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('keydown', key)
      window.removeEventListener('pointerup', up, true)
    }
  }, [ref])
  return useMemo(
    () => ({
      busy: () => holding.current || performance.now() < until.current,
      settle: () => {
        until.current = 0
        holding.current = false
      }
    }),
    []
  )
}

/** How far `deck` must scroll for `el` in it to be in view, the least it can; null when it is. */
export const revealIn = (deck: HTMLElement, el: HTMLElement): number | null => {
  const view = deck.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  const by = nearestScroll(box.top - view.top, box.bottom - view.top, deck.clientHeight)
  return by === null ? null : deck.scrollTop + by
}

/** What else a deck's own scrolling asks of the live slide's (useFollowLive). */
export interface FollowOptions {
  /**
   * Counts the times the deck is sent to an item by name (PlaylistDeck's
   * reveal). The live slide is not followed in the draw that sends it: the
   * live song's row clicked from another part of the deck opened it with its
   * live slide, and the two smooth scrolls fought, the deck gliding to the
   * slide and then jumping to the bar.
   */
  told?: number
  /** Drops a scroll of the deck's own still under way, before the live slide is followed. */
  cancel?: () => void
  /**
   * The operator has scrolled a playlist's deck into another item to read it
   * (the store's deckReading). The live slide moving on in the song up does
   * not take them back from it; it is followed again as it moves once they
   * are back in the open item, or have chosen another.
   */
  away?: boolean
}

/**
 * Keeps the live slide in view as it changes: `selector` finds its card in
 * the deck, and null says none of the deck's slides is live. Brought into
 * view the least it can, so a slide already showing moves nothing — a click
 * on a card never scrolls — and not at all while the operator is scrolling,
 * or reading another item (`away`). The deck as it opens is left where it
 * is. From far off it jumps to a view away first, so a playlist's deck does
 * not draw every item on the way past.
 */
export function useFollowLive(
  ref: RefObject<HTMLElement>,
  selector: string | null,
  operator: OperatorScroll,
  options: FollowOptions = {}
): void {
  const last = useRef(selector)
  const told = useRef(options.told)
  const cancel = useRef(options.cancel)
  cancel.current = options.cancel
  useEffect(() => {
    const sent = options.told !== told.current
    told.current = options.told
    if (selector === last.current) return
    last.current = selector
    const deck = ref.current
    if (sent || options.away || !selector || !deck || deck.clientHeight === 0 || operator.busy()) return
    const card = deck.querySelector<HTMLElement>(selector)
    if (!card) return
    const to = revealIn(deck, card)
    if (to === null) return
    cancel.current?.()
    if (Math.abs(to - deck.scrollTop) > 2 * deck.clientHeight) {
      deck.scrollTop = to > deck.scrollTop ? to - deck.clientHeight : to + deck.clientHeight
    }
    deck.scrollTo({ top: to, behavior: 'smooth' })
  }, [ref, selector, operator, options.told, options.away])
}
