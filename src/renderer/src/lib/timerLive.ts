/**
 * The timer's seconds as they tick, between the main process's updates.
 *
 * Main sends the timer's state when it changes, not every second; this
 * counts on from the last one four times a second while it runs, so a clock
 * drawn from it moves smoothly. Shared by the Timer screen and the Timer tab
 * of the right column.
 */
import { useEffect, useRef, useState } from 'react'

export function useLiveRemaining(remaining: number, running: boolean, allowOverrun: boolean): number {
  const [, bump] = useState(0)
  const base = useRef({ remaining, at: Date.now() })

  useEffect(() => {
    base.current = { remaining, at: Date.now() }
  }, [remaining, running])

  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => bump((n) => (n + 1) % 1000), 250)
    return () => window.clearInterval(id)
  }, [running])

  if (!running) return remaining
  const live = base.current.remaining - Math.floor((Date.now() - base.current.at) / 1000)
  return allowOverrun ? live : Math.max(0, live)
}
