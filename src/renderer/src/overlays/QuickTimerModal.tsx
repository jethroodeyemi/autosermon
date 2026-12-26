/**
 * Quick timer: a countdown started from any screen (Shift+Space by default).
 *
 * "Give me five minutes" is asked from the platform in the middle of a
 * service, while the operator is on the deck, not in the Timer tab. A length,
 * Start, and the timer is counting on every screen that shows it, without
 * leaving the slide that is up. It is the timer the session is on, unless
 * another is chosen, and it leaves whatever it was doing.
 */
import { tr } from '@shared/i18n'
import { shownValue } from './editor/numberDraft'
import React, { useEffect, useRef, useState } from 'react'
import type { Id } from '@shared/types'
import { newAppTimer, timerIdOf } from '@shared/timers'
import { useStore } from '@/store'
import { Button, Input, Modal, cx, useToast } from '@/components/ui'
import { TimerSelect } from '@/components/TimerSelect'
import { useAppTimer } from '@/lib/timers'
import s from './overlays.module.css'

const PRESETS = [1, 3, 5, 10]
const LAST_KEY = 'autosermon.quickTimer.minutes'
const MAX_MINUTES = 180

const lastMinutes = (): number => {
  try {
    const n = Number(window.localStorage.getItem(LAST_KEY))
    return Number.isFinite(n) && n > 0 && n <= MAX_MINUTES ? n : 5
  } catch {
    return 5
  }
}

/** Minutes as typed: a whole or half number from 0.5 to 180, or null when it is not one. */
const parseMinutes = (text: string): number | null => {
  const n = Number(text.trim().replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.min(MAX_MINUTES, Math.round(n * 2) / 2)
}

export const QuickTimerModal: React.FC = () => {
  const open = useStore((st) => st.quickTimerOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const timers = useStore((st) => st.timers)
  const saveTimer = useStore((st) => st.saveTimer)
  const { push } = useToast()
  const [timerId, setTimerId] = useState<Id | null>(null)
  const running = useAppTimer(timerId)?.running === true
  const [text, setText] = useState('5')
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setText(shownValue(lastMinutes(), 1))
    setTimerId(useStore.getState().timer.timerId ?? null)
    // Ready to type over: the length is the one thing asked.
    requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.select()
    })
  }, [open])

  const close = (): void => setOverlay({ quickTimerOpen: false })
  const minutes = parseMinutes(text)

  const start = async (): Promise<void> => {
    if (minutes === null) return
    try {
      window.localStorage.setItem(LAST_KEY, String(minutes))
    } catch {
      /* remembering is a convenience */
    }
    close()
    try {
      // A library with no timers gets one.
      const timer = timers.find((t) => t.id === timerId) ?? newAppTimer()
      const { id } = await saveTimer({ ...timer, mode: 'countdown', duration: Math.round(minutes * 60) })
      await window.autosermon['timers:reset'](id)
      await window.autosermon['timers:start'](id)
    } catch (err) {
      push('error', tr('Could not start the timer. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={tr('Quick timer')}
      width={380}
      footer={
        <>
          <Button onClick={close}>{tr('Cancel')}</Button>
          <Button variant="primary" disabled={minutes === null} onClick={() => void start()}>
            {tr('Start')}
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        <div className={s.quickTimerPresets} role="group" aria-label={tr('Length')}>
          {PRESETS.map((m) => (
            <button
              key={m}
              type="button"
              className={cx(s.quickTimerPreset, minutes === m && s.quickTimerPresetOn)}
              aria-pressed={minutes === m}
              onClick={() => setText(String(m))}
            >
              {tr('{minutes} min', { minutes: m })}
            </button>
          ))}
        </div>
        <label className={s.quickTimerField}>
          {tr('Minutes')}
          <Input
            ref={field}
            size="md"
            inputMode="decimal"
            aria-label={tr('Minutes')}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void start()
            }}
          />
        </label>
        {timers.length > 1 && (
          <label className={s.quickTimerField}>
            {tr('Timer')}
            <TimerSelect size="md" value={timerId} onChange={(id) => setTimerId(timerIdOf(id))} />
          </label>
        )}
        {running && <p className={s.quickTimerNote}>{tr('Replaces the running timer')}</p>}
      </div>
    </Modal>
  )
}
