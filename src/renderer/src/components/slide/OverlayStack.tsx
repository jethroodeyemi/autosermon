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
  render
}: {
  entries: readonly T[]
  /** How long each fades in and out; 0 cuts. */
  fadeMs: number
  /** The operator's preview: changes land at once, the way the preview shows slides. */
  instant?: boolean
  /** Blacked out: hidden, but left running so nothing starts over when it comes back. */
  hidden: boolean
  kind: 'prop' | 'message'
  render: (entry: T) => React.ReactNode
}): React.ReactElement | null {
  const fade = instant ? 0 : Math.max(0, fadeMs)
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
    setShown((before) => settle(before, entries, fade > 0))
  }

  // Drops each one that has finished fading out.
  const fading = shown.filter((s) => s.leftAt !== null)
  const nextGone = fading.reduce<number | null>(
    (soonest, s) => (s.leftAt !== null && (soonest === null || s.leftAt < soonest) ? s.leftAt : soonest),
    null
  )
  useEffect(() => {
    if (nextGone === null) return
    const wait = Math.max(0, nextGone + fade - Date.now())
    const id = window.setTimeout(() => {
      const now = Date.now()
      setShown((list) => list.filter((s) => s.leftAt === null || now - s.leftAt < fade))
    }, wait + 16)
    return () => window.clearTimeout(id)
  }, [nextGone, fade])

  if (shown.length === 0) return null

  return (
    <div
      data-program-overlays={kind}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', visibility: hidden ? 'hidden' : undefined }}
    >
      {shown.map((s) => (
        <div
          key={s.key}
          {...{ [`data-program-${kind}`]: s.entry.id }}
          data-leaving={s.leftAt !== null || undefined}
          style={{
            position: 'absolute',
            inset: 0,
            animation: fade > 0 ? `${s.leftAt !== null ? 'overlayOut' : 'overlayIn'} ${fade}ms ease both` : undefined
          }}
        >
          {render(s.entry)}
        </div>
      ))}
    </div>
  )
}
