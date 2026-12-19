/**
 * The props and messages layers: things that sit over the slides.
 *
 * Each entry fades in when it goes up and out when it comes down, over the
 * program's prop transition. One that has come down is kept on screen, fading,
 * until its fade is over — the program no longer has it, so this component
 * remembers it for that long.
 *
 * Entries are keyed on their id and the moment they went up, never on their
 * contents: a prop edited while it is up, or a message whose timer ticks,
 * re-renders in place, and a ticker inside it keeps running.
 *
 * One whose layers move by themselves (shared/motion.ts) — a lower third
 * that wipes in and slides away — is not faded as a whole: its layers play
 * their own entrances and exits, those with none fading at the same pace, and
 * it is kept until the slowest exit is over (`exitMs`).
 */
import React, { useEffect, useState } from 'react'

export interface OverlayEntry {
  id: string
  at: number
}

interface Shown<T> {
  key: string
  entry: T
  /** When it came down, while it fades; null while it is up. */
  leftAt: number | null
}

const keyOf = (e: OverlayEntry): string => `${e.id}:${e.at}`

/** How an entry is drawn: as it comes up and stays, or as it goes; `fade` is the stack's fade, in ms. */
export interface OverlayPhase {
  leaving: boolean
  fade: number
  /** Its layers move by themselves: the entry is not faded as a whole. */
  own: boolean
}

/** What is on screen next: everything up, in the order it went up, plus what is still fading out. */
const settle = <T extends OverlayEntry>(before: Shown<T>[], entries: readonly T[], keepLeaving: boolean): Shown<T>[] => {
  const now = Date.now()
  const up: Shown<T>[] = entries.map((entry) => ({ key: keyOf(entry), entry, leftAt: null }))
  const keys = new Set(up.map((s) => s.key))
  const leaving = keepLeaving
    ? before.filter((s) => !keys.has(s.key)).map((s) => (s.leftAt === null ? { ...s, leftAt: now } : s))
    : []
  // A later one paints over an earlier one; one fading out keeps its place in that order.
  return [...up, ...leaving].sort((a, b) => a.entry.at - b.entry.at)
}

export function OverlayStack<T extends OverlayEntry>({
  entries,
  fadeMs,
  instant,
  hidden,
  kind,
  render,
  motion
}: {
  entries: readonly T[]
  /** How long each fades in and out; 0 cuts. */
  fadeMs: number
  /** The operator's preview: changes land at once, the way the preview shows slides. */
  instant?: boolean
  /** Blacked out: hidden, but left running so nothing starts over when it comes back. */
  hidden: boolean
  kind: 'prop' | 'message'
  render: (entry: T, phase: OverlayPhase) => React.ReactNode
  /**
   * Whether an entry's layers move by themselves, and how long its slowest
   * exit takes, in ms. Absent, every entry fades as a whole.
   */
  motion?: (entry: T) => { own: boolean; exitMs: number }
}): React.ReactElement | null {
  const fade = instant ? 0 : Math.max(0, fadeMs)
  // How long each one that has come down is kept: its fade, or its slowest exit.
  const keepFor = (entry: T): number => (instant ? 0 : Math.max(fade, motion?.(entry).exitMs ?? 0))
  const [shown, setShown] = useState<Shown<T>[]>(() => settle([], entries, false))
  const [seen, setSeen] = useState(entries)

  /*
   * Adjusted while rendering rather than in an effect, so a prop that comes
   * down is never missing from a committed frame: in an effect it would be
   * dropped from the DOM and put back a moment later, restarting whatever
   * was moving inside it.
   */
  if (seen !== entries) {
    setSeen(entries)
    setShown((before) => settle(before, entries, !instant).filter((s) => s.leftAt === null || keepFor(s.entry) > 0))
  }

  // Drops each one that has finished going.
  const fading = shown.filter((s) => s.leftAt !== null)
  const nextGone = fading.reduce<number | null>((soonest, s) => {
    if (s.leftAt === null) return soonest
    const end = s.leftAt + keepFor(s.entry)
    return soonest === null || end < soonest ? end : soonest
  }, null)
  useEffect(() => {
    if (nextGone === null) return
    const wait = Math.max(0, nextGone - Date.now())
    const id = window.setTimeout(() => {
      const now = Date.now()
      setShown((list) => list.filter((s) => s.leftAt === null || now - s.leftAt < keepFor(s.entry)))
    }, wait + 16)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextGone, fade])

  if (shown.length === 0) return null

  return (
    <div
      data-program-overlays={kind}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', visibility: hidden ? 'hidden' : undefined }}
    >
      {shown.map((s) => {
        const own = !instant && (motion?.(s.entry).own ?? false)
        const leaving = s.leftAt !== null
        return (
          <div
            key={s.key}
            {...{ [`data-program-${kind}`]: s.entry.id }}
            data-leaving={leaving || undefined}
            style={{
              position: 'absolute',
              inset: 0,
              animation: fade > 0 && !own ? `${leaving ? 'overlayOut' : 'overlayIn'} ${fade}ms ease both` : undefined
            }}
          >
            {render(s.entry, { leaving, fade, own })}
          </div>
        )
      })}
    </div>
  )
}
