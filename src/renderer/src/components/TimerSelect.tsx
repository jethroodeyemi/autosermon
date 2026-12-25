/** Which timer something shows. */
import { tr } from '@shared/i18n'
import React from 'react'
import type { Id } from '@shared/types'
import { SESSION_TIMER_ID, timerIdOf } from '@shared/timers'
import { useStore } from '@/store'
import { Select } from '@/components/ui'

export const TimerSelect: React.FC<{
  /** Absent, or null, is the Session timer. */
  value: Id | null | undefined
  onChange: (timerId: Id | undefined) => void
  size?: 'sm' | 'md'
  'aria-label'?: string
  className?: string
  style?: React.CSSProperties
}> = ({ value, onChange, size, 'aria-label': label = tr('Timer'), className, style }) => {
  const timers = useStore((st) => st.timers)
  const picked = timerIdOf(value)
  return (
    <Select
      size={size}
      title={label}
      aria-label={label}
      className={className}
      value={picked}
      onChange={(e) => onChange(e.target.value === SESSION_TIMER_ID ? undefined : e.target.value)}
      options={[
        ...timers.map((t) => ({ value: t.id, label: t.name })),
        // One that has gone stays named rather than silently changing.
        ...(!timers.some((t) => t.id === picked) ? [{ value: picked, label: tr('Not available') }] : [])
      ]}
      style={style}
    />
  )
}
