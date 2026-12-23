/**
 * A length of time, typed as h:mm:ss, m:ss or minutes, and taken when the box
 * is left or Enter is pressed. Something that is not a length puts the last
 * one back; Escape does too.
 */
import React, { useRef, useState } from 'react'
import { timerDisplay } from '@/lib/format'
import { TIMER_LENGTH_MAX } from '@shared/timers'

/** A length as typed: h:mm:ss, m:ss, or whole or decimal minutes; null when it is not one. `zero` lets 0 be one. */
export const parseLength = (text: string, zero = false): number | null => {
  const parts = text.trim().replace(',', '.').split(':')
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p.trim()))) return null
  const n = parts.map((p) => Number(p.trim()))
  const seconds = n.length === 1 ? n[0] * 60 : n.length === 2 ? n[0] * 60 + n[1] : n[0] * 3600 + n[1] * 60 + n[2]
  if (!Number.isFinite(seconds) || seconds < 0 || (seconds === 0 && !zero)) return null
  return Math.min(TIMER_LENGTH_MAX, Math.round(seconds))
}

export const LengthInput: React.FC<{
  /** Seconds. */
  value: number
  onCommit: (seconds: number) => void
  'aria-label': string
  className?: string
  /** 0:00 is a length too: a moment on a clock rather than how long one runs. */
  zero?: boolean
}> = ({ value, onCommit, 'aria-label': label, className, zero }) => {
  /** The length as it is being typed; null while it is not. */
  const [typed, setTyped] = useState<string | null>(null)
  /** Escape was pressed: the blur it causes is not a commit. */
  const dropped = useRef(false)
  return (
    <input
      className={className}
      aria-label={label}
      inputMode="numeric"
      value={typed ?? timerDisplay(value)}
      onFocus={(e) => {
        setTyped(timerDisplay(value))
        e.currentTarget.select()
      }}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={() => {
        const seconds = typed === null || dropped.current ? null : parseLength(typed, zero)
        dropped.current = false
        setTyped(null)
        if (seconds !== null && seconds !== value) onCommit(seconds)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          dropped.current = true
          e.currentTarget.blur()
        }
      }}
    />
  )
}
