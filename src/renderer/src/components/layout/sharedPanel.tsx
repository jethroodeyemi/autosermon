/**
 * A panel the Presentation and Bible screens both show: the right column, and
 * the media dock.
 *
 * One panel, not one for each screen. It lives in an element of its own that
 * is moved into the screen that opens, so it is as the operator left it on
 * either: the folder a dock is in, what is typed in a filter, how far a list
 * is scrolled. Built with each screen, all of that was the other screen's
 * own; and a video in the column's preview started a new decoder at every
 * switch, which stalled the audience screen's copy of it while the graphics
 * card caught up.
 *
 * A screen lays out the Slot. The app renders the Host once, beside the
 * screens, and it draws the panel into the element.
 */
import React, { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

const FILL = 'flex:1;display:flex;flex-direction:column;min-height:0;min-width:0;height:100%;width:100%'

/** Out of sight but on the page, where a camera's picture in the panel plays on. */
let shelf: HTMLDivElement | null = null
const outOfSight = (): HTMLDivElement => {
  if (!shelf) {
    shelf = document.createElement('div')
    shelf.hidden = true
    document.body.appendChild(shelf)
  }
  return shelf
}

/** Moved, an element and all in it scroll back to the top. Returns what puts each list back where it was. */
const rememberScroll = (panel: HTMLElement): (() => void) => {
  const lists = new Map<Element, { top: number; left: number }>()
  const forget = (): void => {
    for (const list of lists.keys()) if (!panel.contains(list)) lists.delete(list)
  }
  panel.addEventListener(
    'scroll',
    (e) => {
      const list = e.target
      if (!(list instanceof Element)) return
      if (!lists.has(list)) forget()
      lists.set(list, { top: list.scrollTop, left: list.scrollLeft })
    },
    { capture: true, passive: true }
  )
  return () => {
    forget()
    for (const [list, at] of lists) {
      list.scrollTop = at.top
      list.scrollLeft = at.left
    }
  }
}

/**
 * Makes a shared panel of `View`. `attribute` names its element. With `keep`
 * the panel stays built while neither screen shows it; without, it goes then,
 * and lets go of the videos in it.
 */
export function sharedPanel(
  attribute: string,
  View: React.ComponentType,
  { keep = false }: { keep?: boolean } = {}
): { Slot: React.FC<{ className?: string }>; Host: React.FC } {
  // Memoised: a switch of screen moves the panel, and has nothing to draw in it.
  const Panel = React.memo(View)
  let element: HTMLDivElement | null = null
  let putScrollBack = (): void => undefined
  const panel = (): HTMLDivElement => {
    if (!element) {
      element = document.createElement('div')
      element.setAttribute(attribute, '')
      element.style.cssText = FILL
      putScrollBack = rememberScroll(element)
    }
    return element
  }

  /** How many screens are showing it: one, or none between screens that have it. */
  let slots = 0
  const listeners = new Set<() => void>()
  const countSlots = (by: number): void => {
    slots += by
    listeners.forEach((listen) => listen())
  }
  const subscribe = (listen: () => void): (() => void) => {
    listeners.add(listen)
    return () => listeners.delete(listen)
  }

  /*
   * The one element is moved in as a screen opens: the old screen gives it up
   * and the new one takes it in the same task, so a video playing in it
   * carries on rather than pausing.
   */
  const Slot: React.FC<{ className?: string }> = ({ className }) => {
    const ref = useRef<HTMLDivElement>(null)
    useLayoutEffect(() => {
      const slot = ref.current
      if (!slot) return
      const el = panel()
      slot.appendChild(el)
      putScrollBack()
      countSlots(1)
      return () => {
        if (el.parentElement === slot) {
          if (keep) outOfSight().appendChild(el)
          else slot.removeChild(el)
        }
        countSlots(-1)
      }
    }, [])
    return <div ref={ref} className={className} style={className ? undefined : { flex: 1, minHeight: 0, minWidth: 0, display: 'flex' }} />
  }

  const Host: React.FC = () => {
    const shown = useSyncExternalStore(subscribe, () => slots > 0)
    const opened = useRef(false)
    if (shown) opened.current = true
    return shown || (keep && opened.current) ? createPortal(<Panel />, panel()) : null
  }

  // Memoised: the Presentation screen re-renders with its deck, and this has nothing to redraw then.
  return { Slot: React.memo(Slot), Host }
}
