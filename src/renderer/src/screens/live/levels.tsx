/**
 * The meters. Levels come many times a second while the page is open, so each
 * meter moves its own bars and React draws nothing.
 */
import React, { useEffect, useRef } from 'react'
import type { SwitcherLevels } from '@shared/switcher'
import css from './live.module.css'

const FLOOR = -60
const SILENT: [number, number] = [FLOOR, FLOOR]
/** A bar with nothing heard for this long is down: the channel, or the switcher, is gone. */
const QUIET_MS = 700

const listeners = new Set<(levels: SwitcherLevels) => void>()
let stop: (() => void) | null = null

const listen = (f: (levels: SwitcherLevels) => void): (() => void) => {
  listeners.add(f)
  stop ??= window.autosermon.on((e) => {
    if (e.type === 'stream:levels') listeners.forEach((l) => l(e.levels))
  })
  return () => {
    listeners.delete(f)
    if (listeners.size > 0) return
    stop?.()
    stop = null
  }
}

/** How far up a bar a level is, 0 to 1. */
const height = (db: number): number => Math.min(1, Math.max(0, (db - FLOOR) / -FLOOR))

/** `channel`: an audio channel's id, or null for the master. */
export const Meter: React.FC<{ channel: string | null; upright?: boolean; className?: string }> = ({ channel, upright, className }) => {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let quiet: ReturnType<typeof setTimeout> | undefined
    const show = ([left, right]: readonly [number, number]): void => {
      const el = ref.current
      if (!el) return
      el.style.setProperty('--left', String(height(left)))
      el.style.setProperty('--right', String(height(right)))
    }
    const off = listen((levels) => {
      show(channel === null ? levels.master : (levels.channels[channel] ?? SILENT))
      clearTimeout(quiet)
      quiet = setTimeout(() => show(SILENT), QUIET_MS)
    })
    return () => {
      off()
      clearTimeout(quiet)
    }
  }, [channel])
  return (
    <span ref={ref} className={`${css.meter} ${upright ? css.meterUpright : ''} ${className ?? ''}`} data-meter={channel ?? 'master'} aria-hidden>
      <i />
      <i />
    </span>
  )
}
