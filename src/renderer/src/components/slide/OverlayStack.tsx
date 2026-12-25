/**
 * The props and messages layers: things that sit over the slides.
 *
 * Each entry comes up and goes by the transition chosen for its layer
 * (shared/overlay-transition.ts). One that has come down is kept on screen,
 * going, until that is over — the program no longer has it, so this component
 * remembers it for that long.
 *
 * Entries are keyed on their id and the moment they went up, never on their
 * contents: a prop edited while it is up, or a message whose timer ticks,
 * re-renders in place, and a ticker inside it keeps running.
 *
 * One whose layers move by themselves (shared/motion.ts) — a lower third
 * that wipes in and slides away — has no transition as a whole: its layers
 * play their own entrances and exits, those with none fading over the
 * transition's length, and it is kept until the slowest exit is over.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { OverlayTransition, Slide, SlideCanvas } from '@shared/types'
import { overlayMotion, overlayMove, transitionMs } from '@shared/overlay-transition'

export interface OverlayEntry {
  id: string
  at: number
  slide: Slide
}

interface Shown<T> {
  key: string
  entry: T
  /** When it was first drawn here. */
  cameAt: number
  /** When it came down, while it goes; null while it is up. */
  leftAt: number | null
  /** What it came up with, and once it has come down, what it goes with: one chosen while it is up is for the next, not played on this. */
  transition: OverlayTransition
  /** Taken down before it was all the way up: it goes back the way it came, from where it is, instead of jumping to its place first. */
  turned?: boolean
}

const keyOf = (e: OverlayEntry): string => `${e.id}:${e.at}`

/** How an entry is drawn: as it comes up and stays, or as it goes; `ms` is how long its transition takes. */
export interface OverlayPhase {
  leaving: boolean
  ms: number
  /** Its layers move by themselves: the entry has no transition as a whole. */
  own: boolean
}

/** What is on screen next: everything up, in the order it went up, plus what is still going. */
const settle = <T extends OverlayEntry>(
  before: Shown<T>[],
  entries: readonly T[],
  transition: OverlayTransition,
  keepLeaving: boolean
): Shown<T>[] => {
  const now = Date.now()
  const was = new Map(before.map((s) => [s.key, s]))
  const up: Shown<T>[] = entries.map((entry) => {
    const key = keyOf(entry)
    const held = was.get(key)
    return { key, entry, cameAt: held?.cameAt ?? now, leftAt: null, transition: held?.transition ?? transition }
  })
  const keys = new Set(up.map((s) => s.key))
  const leaving = keepLeaving
    ? before
        .filter((s) => !keys.has(s.key))
        .map((s) => {
          if (s.leftAt !== null) return s
          const turned = now - s.cameAt < transitionMs(s.transition) && !overlayMotion(s.entry.slide).own
          return { ...s, leftAt: now, turned, transition: turned ? s.transition : transition }
        })
    : []
  // A later one paints over an earlier one; one that is going keeps its place in that order.
  return [...up, ...leaving].sort((a, b) => a.entry.at - b.entry.at)
}

/** How long one that has come down is kept: its transition, or its slowest exit; one that turned back, as long as it had been coming. */
const keepFor = (s: Shown<OverlayEntry>): number =>
  s.turned && s.leftAt !== null ? s.leftAt - s.cameAt : Math.max(transitionMs(s.transition), overlayMotion(s.entry.slide).exitMs)

/** The box one entry is drawn in. */
const OverlayBox: React.FC<{ turned: boolean; style: React.CSSProperties; children: React.ReactNode }> = ({ turned, children, ...rest }) => {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // Not reverse(), which starts one that has not begun from its end: all of it would show for a moment.
    if (turned) for (const move of box.current?.getAnimations() ?? []) move.playbackRate = -1
  }, [turned])
  return (
    <div ref={box} {...rest}>
      {children}
    </div>
  )
}

export function OverlayStack<T extends OverlayEntry>({
  entries,
  transition,
  scale,
  screen,
  instant,
  hidden,
  kind,
  render
}: {
  entries: readonly T[]
  /** How each comes up and goes. */
  transition: OverlayTransition
  /** How large the screen is drawn. */
  scale: number
  /** The screen's size. */
  screen: SlideCanvas
  /** The operator's preview: changes land at once, the way the preview shows slides. */
  instant?: boolean
  /** Blacked out: hidden, but left running so nothing starts over when it comes back. */
  hidden: boolean
  kind: 'prop' | 'message'
  render: (entry: T, phase: OverlayPhase) => React.ReactNode
}): React.ReactElement | null {
  const [shown, setShown] = useState<Shown<T>[]>(() => settle([], entries, transition, false))
  const [seen, setSeen] = useState(entries)

  /*
   * Adjusted while rendering rather than in an effect, so a prop that comes
   * down is never missing from a committed frame: in an effect it would be
   * dropped from the DOM and put back a moment later, restarting whatever
   * was moving inside it.
   */
  if (seen !== entries) {
    setSeen(entries)
    setShown((before) => settle(before, entries, transition, !instant).filter((s) => s.leftAt === null || keepFor(s) > 0))
  }

  // Drops each one that has finished going.
  const nextGone = shown.reduce<number | null>((soonest, s) => {
    if (s.leftAt === null) return soonest
    const end = s.leftAt + keepFor(s)
    return soonest === null || end < soonest ? end : soonest
  }, null)
  useEffect(() => {
    if (nextGone === null) return
    const wait = Math.max(0, nextGone - Date.now())
    const id = window.setTimeout(() => {
      const now = Date.now()
      setShown((list) => list.filter((s) => s.leftAt === null || now - s.leftAt < keepFor(s)))
    }, wait + 16)
    return () => window.clearTimeout(id)
  }, [nextGone])

  if (shown.length === 0) return null

  return (
    <div
      data-program-overlays={kind}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', visibility: hidden ? 'hidden' : undefined }}
    >
      {shown.map((s) => {
        const own = !instant && overlayMotion(s.entry.slide).own
        const leaving = s.leftAt !== null
        const { 'transform-origin': transformOrigin, ...move } =
          own || instant ? {} : overlayMove(s.transition, s.entry.slide, leaving && !s.turned, scale, screen)
        return (
          <OverlayBox
            key={s.key}
            {...{ [`data-program-${kind}`]: s.entry.id }}
            data-leaving={leaving || undefined}
            turned={s.turned === true}
            style={{
              position: 'absolute',
              inset: 0,
              transformOrigin,
              ...move
            }}
          >
            {render(s.entry, { leaving, ms: instant ? 0 : transitionMs(s.transition), own })}
          </OverlayBox>
        )
      })}
    </div>
  )
}
