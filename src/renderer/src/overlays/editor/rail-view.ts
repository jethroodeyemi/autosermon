/**
 * What a rail of thumbnails draws, and where it is scrolled to.
 *
 * A rail holds a row for every slide, so a three-hundred-slide sermon is three
 * hundred rows, but only the dozen or so near the view draw their slide: the
 * rest are frames of the same size, so the list scrolls and measures as if
 * they were drawn. The editor used to draw every one before it could open,
 * fitting each box's words and opening each video as it went, and a drag of
 * the rail's edge fitted them all again on every frame.
 *
 * The row being edited is kept in view: centred when the editor opens, and
 * scrolled to the nearest edge when it changes after that.
 */
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** How far beyond the visible part of the rail a row is drawn, so a scroll finds it ready. */
export const AHEAD_PX = 400
/** How far a drawn row may go before it is let go, so scrolling back and forth does not draw it again each time. */
export const KEEP_PX = 1200

export interface Span {
  top: number
  bottom: number
}

/** The rows to draw: those within AHEAD_PX of the view, and those drawn already while within KEEP_PX. */
export function railNear(view: Span, rows: ReadonlyArray<Span & { key: string }>, was: ReadonlySet<string>): Set<string> {
  const out = new Set<string>()
  for (const r of rows) {
    const reach = was.has(r.key) ? KEEP_PX : AHEAD_PX
    if (r.bottom >= view.top - reach && r.top <= view.bottom + reach) out.add(r.key)
  }
  return out
}

/**
 * Where the list scrolls to show a row whose top is `top` in the list's own
 * coordinates: centred, or just past the nearest edge. Null when it is in
 * view already and nothing needs to move.
 */
export function revealTo(
  list: { scrollTop: number; clientHeight: number },
  row: { top: number; height: number },
  centre: boolean
): number | null {
  const bottom = row.top + row.height
  if (centre) return Math.max(0, row.top - (list.clientHeight - row.height) / 2)
  if (row.top < list.scrollTop) return Math.max(0, row.top - 8)
  if (bottom > list.scrollTop + list.clientHeight) return bottom - list.clientHeight + 8
  return null
}

export const sameKeys = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((k) => b.has(k))

/**
 * A rail's rows: which are near enough to the view to draw (by the value of
 * their `attr`), with the row `current` kept in view.
 *
 * `order` is the rows' keys in order, as one string: the rows are watched
 * afresh when it changes. While `hold` is true (a row is being dragged) the
 * view stays where the operator has it.
 */
export function useRail(
  scroller: RefObject<HTMLElement>,
  attr: string,
  current: string | null,
  order: string,
  hold = false
): (key: string) => boolean {
  // Without an IntersectionObserver there is no telling when a row comes into view: every one is drawn.
  const watch = typeof IntersectionObserver !== 'undefined'
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set())
  const nearRef = useRef(near)
  const held = useRef(hold)
  held.current = hold

  const measure = useCallback((): void => {
    const box = scroller.current
    if (!box) return
    const view = box.getBoundingClientRect()
    // A rail not laid out (hidden, or not sized yet) says nothing about what is in view.
    if (view.height === 0) return
    const rows = Array.from(box.querySelectorAll<HTMLElement>(`[${attr}]`), (el) => {
      const r = el.getBoundingClientRect()
      return { key: el.getAttribute(attr) ?? '', top: r.top, bottom: r.bottom }
    })
    const next = railNear(view, rows, nearRef.current)
    if (sameKeys(next, nearRef.current)) return
    nearRef.current = next
    setNear(next)
  }, [scroller, attr])

  /** Scrolls the list to show the current row; false when the row is not in the list (yet). */
  const reveal = (centre: boolean): boolean => {
    const box = scroller.current
    if (!box || current === null) return true
    if (held.current) return true
    const row = box.querySelector<HTMLElement>(`[${attr}="${CSS.escape(current)}"]`)
    if (!row) return false
    // Set on the list itself rather than with scrollIntoView, which would also scroll the panes around it.
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    const to = revealTo(box, { top, height: row.offsetHeight }, centre)
    if (to !== null) box.scrollTop = to
    return true
  }
  const latestReveal = useRef(reveal)
  latestReveal.current = reveal
  /** The current row was asked for before its row was in the list (one just made): shown when it arrives. */
  const missed = useRef(false)

  const opened = useRef(false)
  useLayoutEffect(() => {
    const centre = !opened.current
    opened.current = true
    missed.current = !reveal(centre)
    // Drawn before it is seen: the rows around the one just revealed are drawn in this same frame.
    measure()
    if (!centre) return undefined
    // Once more after the first paint, when the panes have taken their sizes.
    const frame = requestAnimationFrame(() => {
      latestReveal.current(true)
      measure()
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])

  useLayoutEffect(() => {
    if (missed.current) missed.current = !latestReveal.current(false)
    const box = scroller.current
    if (!box || !watch) return undefined
    // A row crossing the edge of the drawn band is what changes the rows to draw, on a scroll or a resize alike.
    const io = new IntersectionObserver(() => measure(), { root: box, rootMargin: `${AHEAD_PX}px 0px` })
    for (const row of box.querySelectorAll(`[${attr}]`)) io.observe(row)
    measure()
    return () => io.disconnect()
  }, [scroller, attr, order, measure, watch])

  return useCallback((key: string) => !watch || near.has(key), [near, watch])
}
