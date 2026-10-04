/**
 * Quick timer: a countdown started from any screen (Shift+Space by default).
 *
 * "Give me five minutes" is asked from the platform in the middle of a
 * service, while the operator is on the deck, not the Timer screen. A length,
 * Start, and the timer is counting on every screen that shows it, without
 * leaving the slide that is up. It replaces whatever the timer was doing, as
 * the Timer screen's own Start would.
 */
import React, { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store'
import { Button, Input, Modal, cx } from '@/components/ui'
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
  const n = Number(text.replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.min(MAX_MINUTES, Math.round(n * 2) / 2)
}

export const QuickTimerModal: React.FC = () => {
  const open = useStore((st) => st.quickTimerOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const running = useStore((st) => st.timer.running)
  const [text, setText] = useState('5')
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setText(String(lastMinutes()))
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
    await window.autosermon['timer:set']({ mode: 'countdown', duration: Math.round(minutes * 60) })
    await window.autosermon['timer:start']()
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Quick timer"
      width={380}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={minutes === null} onClick={() => void start()}>
            Start
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        <div className={s.quickTimerPresets} role="group" aria-label="Length">
          {PRESETS.map((m) => (
            <button
              key={m}
              type="button"
              className={cx(s.quickTimerPreset, minutes === m && s.quickTimerPresetOn)}
              aria-pressed={minutes === m}
              onClick={() => setText(String(m))}
            >
              {m} min
            </button>
          ))}
        </div>
        <label className={s.quickTimerField}>
          Minutes
          <Input
            ref={field}
            size="md"
            inputMode="decimal"
            aria-label="Minutes"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void start()
            }}
          />
        </label>
        {running && <p className={s.quickTimerNote}>Replaces the timer that is running</p>}
      </div>
    </Modal>
  )
}
