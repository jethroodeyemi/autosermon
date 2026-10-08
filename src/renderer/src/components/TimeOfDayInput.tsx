/**
 * A time of day typed into a time field, handed on only once it is a time.
 *
 * A time field reads empty while one of its parts is half typed. Given a
 * value back then (00:00, or the time it had), it lost what was being typed,
 * so Countdown to time could only be set from the popout (8 Oct). What is
 * typed stays here until it is a whole time, and until the field is left.
 */
import React, { useState } from 'react'

export const TimeOfDayInput: React.FC<{
  value: string
  onChange: (hhmm: string) => void
  className?: string
  'aria-label': string
}> = ({ value, onChange, className, 'aria-label': label }) => {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <input
      type="time"
      className={className}
      aria-label={label}
      value={typed ?? value}
      onChange={(e) => {
        const next = e.target.value
        setTyped(next)
        if (/^\d{2}:\d{2}/.test(next)) onChange(next.slice(0, 5))
      }}
      onBlur={() => setTyped(null)}
    />
  )
}
