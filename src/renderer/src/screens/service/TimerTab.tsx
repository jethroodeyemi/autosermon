/**
 * Timer, in the rail pane.
 *
 * ProPresenter keeps its timers in a tab of the same panel as props and
 * messages, so a countdown is set and started without leaving the slides.
 * This is the app's timer as the Timer screen runs it: its type, its time,
 * whether it runs over and whether the screens show it, with Reset and
 * Start. A new type, length or target waits for Reset, shared with the Timer
 * screen (store timerDraft); below it, the loaded schedule's sessions, each started from its row.
 * Everything goes through the same timer, so the two places never disagree.
 */
import React, { useState } from 'react'
import type { TimerMode } from '@shared/types'
import { useStore } from '@/store'
import { Button, Select, cx, useToast } from '@/components/ui'
import { timerDisplay } from '@/lib/format'
import { TimeOfDayInput } from '@/components/TimeOfDayInput'
import { useLiveRemaining } from '@/lib/timerLive'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** A length as typed: h:mm:ss, m:ss, or whole or decimal minutes; null when it is not one. */
export const parseLength = (text: string): number | null => {
  const parts = text.trim().replace(',', '.').split(':')
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p.trim()))) return null
  const n = parts.map((p) => Number(p.trim()))
  const seconds = n.length === 1 ? n[0] * 60 : n.length === 2 ? n[0] * 60 + n[1] : n[0] * 3600 + n[1] * 60 + n[2]
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return Math.min(24 * 3600 - 1, Math.round(seconds))
}

/** "14:30" as this computer's clock writes it: 2:30 PM, or 14:30. */
const clockTime = (hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

const Icon: React.FC<{ d: string; fill?: boolean }> = ({ d, fill }) => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
const PLAY = 'M7 4l13 8-13 8z'
const PAUSE = 'M7 4h3v16H7zM14 4h3v16h-3z'
const RESET = 'M6 5v14M19 5L9 12l10 7z'
const CHEVRON = 'M6 9l6 6 6-6'

/**
 * The timer itself: its name, what it is set to and the time left, with
 * Reset and Start, and its settings under the arrow.
 *
 * In the Timer tab, and in a message whose words show {Timer}: ProPresenter
 * shows a message's timer in the message, so "The service begins in {Timer}"
 * is set and started where it is written, not from another tab.
 */
export const TimerCard: React.FC<{ startOpen?: boolean; where?: 'rail' | 'message' }> = ({ startOpen = true, where = 'rail' }) => {
  const timer = useStore((st) => st.timer)
  const refreshTimer = useStore((st) => st.refreshTimer)
  const { push } = useToast()
  const api = window.autosermon
  const [open, setOpen] = useState(startOpen)
  /** The length as it is being typed; null while it is not. */
  const [typed, setTyped] = useState<string | null>(null)
  const live = useLiveRemaining(timer.remaining, timer.running, timer.allowOverrun)
  const draft = useStore((st) => st.timerDraft)
  const editTimer = useStore((st) => st.editTimer)
  const resetClock = useStore((st) => st.resetTimer)
  const staged = {
    mode: draft?.mode ?? timer.mode,
    duration: draft?.duration ?? timer.duration,
    targetTime: draft?.targetTime ?? timer.targetTime
  }

  const act = (what: string, work: () => Promise<unknown>): void => {
    void work()
      .then(() => refreshTimer())
      .catch((err: unknown) => push('error', `Could not ${what}. ${errorText(err)}`))
  }
  const set = (patch: Parameters<(typeof api)['timer:set']>[0], what: string): void => act(what, () => api['timer:set'](patch))

  const commitLength = (): void => {
    if (typed === null) return
    const seconds = parseLength(typed)
    setTyped(null)
    if (seconds !== null) editTimer({ duration: seconds })
  }

  const summary = timer.mode === 'countto' ? `Countdown to ${clockTime(timer.targetTime)}` : `Countdown · ${timerDisplay(timer.duration)}`

  return (
        <div className={r.timerCard} data-rail-timer={where === 'rail' ? '' : undefined} data-message-timer={where === 'message' ? '' : undefined}>
          <div className={r.timerHead}>
            <button
              type="button"
              className={cx(r.rowEdit, !open && r.timerClosed)}
              aria-expanded={open}
              aria-label={open ? 'Hide the timer’s settings' : 'Show the timer’s settings'}
              onClick={() => setOpen(!open)}
            >
              <Icon d={CHEVRON} />
            </button>
            <span className={r.rowText}>
              <span className={r.rowName}>{timer.currentSessionName ?? 'Timer'}</span>
              <span className={r.rowSub}>
                {summary}
                {timer.hidden ? ' · hidden' : ''}
              </span>
            </span>
            <span className={cx(r.timerDigits, live < 0 && r.timerOver)} data-rail-timer-time="">
              {timerDisplay(live)}
            </span>
            <button
              type="button"
              className={cx(r.rowEdit, draft && r.timerRunning)}
              title={draft ? 'Reset, with the new time' : 'Reset'}
              aria-label="Reset the timer"
              data-timer-pending={draft ? '' : undefined}
              onClick={() => act('reset the timer', () => resetClock())}
            >
              <Icon d={RESET} />
            </button>
            <button
              type="button"
              className={cx(r.rowEdit, timer.running && r.timerRunning)}
              title={timer.running ? 'Pause' : 'Start'}
              aria-label={timer.running ? 'Pause the timer' : 'Start the timer'}
              onClick={() =>
                act(timer.running ? 'pause the timer' : 'start the timer', () => api[timer.running ? 'timer:pause' : 'timer:start']())
              }
            >
              <Icon d={timer.running ? PAUSE : PLAY} fill />
            </button>
          </div>

          {open && (
            <div className={r.timerFields}>
              <label className={r.timerField}>
                <span>Type</span>
                <Select
                  value={staged.mode}
                  aria-label="Timer type"
                  onChange={(e) => editTimer({ mode: e.target.value as TimerMode })}
                  options={[
                    { value: 'countdown', label: 'Countdown' },
                    { value: 'countto', label: 'Countdown to time' }
                  ]}
                />
              </label>
              <label className={r.timerField}>
                <span>Time</span>
                {staged.mode === 'countdown' ? (
                  <input
                    className={r.filter}
                    aria-label="Timer length"
                    inputMode="numeric"
                    value={typed ?? timerDisplay(staged.duration)}
                    onFocus={(e) => {
                      setTyped(timerDisplay(staged.duration))
                      e.currentTarget.select()
                    }}
                    onChange={(e) => setTyped(e.target.value)}
                    onBlur={commitLength}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') {
                        setTyped(null)
                        e.currentTarget.blur()
                      }
                    }}
                  />
                ) : (
                  <TimeOfDayInput
                    className={r.filter}
                    aria-label="Target time"
                    value={staged.targetTime}
                    onChange={(targetTime) => editTimer({ targetTime })}
                  />
                )}
              </label>
              {draft && <span className={r.rowSub}>Press Reset to use the new time</span>}
              <label className={r.timerCheck}>
                <input type="checkbox" checked={timer.allowOverrun} onChange={(e) => set({ allowOverrun: e.target.checked }, 'change overrun')} />
                Allows overrun
              </label>
              <label className={r.timerCheck}>
                <input
                  type="checkbox"
                  checked={!timer.hidden}
                  onChange={(e) => act(e.target.checked ? 'show the timer' : 'hide the timer', () => api['timer:hide'](!e.target.checked))}
                />
                Show on screens
              </label>
            </div>
          )}
        </div>
  )
}

export const TimerTab: React.FC = () => {
  const schedule = useStore((st) => st.schedule)
  const refreshTimer = useStore((st) => st.refreshTimer)
  const setScreen = useStore((st) => st.setScreen)
  const timer = useStore((st) => st.timer)
  const { push } = useToast()
  const api = window.autosermon
  const act = (what: string, work: () => Promise<unknown>): void => {
    void work()
      .then(() => refreshTimer())
      .catch((err: unknown) => push('error', `Could not ${what}. ${errorText(err)}`))
  }
  const sessions = schedule?.sessions ?? []

  return (
    <>
      <div className={r.toolbar}>
        <span className={r.toolbarLabel}>Timer</span>
        <button type="button" className={r.iconBtn} title="Open the Timer screen" onClick={() => setScreen('timer')}>
          Timer screen
        </button>
      </div>

      <div className={r.body}>
        <TimerCard />

        <div className={r.timerSchedule}>
          <span className={r.toolbarLabel}>{schedule?.name ?? 'Schedule'}</span>
          {sessions.length > 0 && (
            <button type="button" className={r.iconBtn} title="Start the next session" onClick={() => act('start the next session', () => api['timer:next']())}>
              Next
            </button>
          )}
        </div>
        {sessions.length === 0 ? (
          <div className={r.empty} data-rail-no-schedule="">
            <p style={{ margin: '0 0 10px' }}>No schedule loaded</p>
            <Button size="sm" onClick={() => setScreen('timer')}>
              Open Timer
            </Button>
          </div>
        ) : (
          <div className={r.list}>
            {sessions.map((session) => (
              <div
                key={session.id}
                className={cx(r.stageRow, session.id === timer.currentSessionId && r.rowSelected)}
                data-rail-session={session.id}
                data-current={session.id === timer.currentSessionId || undefined}
              >
                <span className={r.rowText}>
                  <span className={r.rowName}>{session.name}</span>
                  <span className={r.rowSub}>{[session.start ? clockTime(session.start) : null, timerDisplay(session.duration)].filter(Boolean).join(' · ')}</span>
                </span>
                <button
                  type="button"
                  className={r.rowEdit}
                  title={`Start ${session.name}`}
                  aria-label={`Start ${session.name}`}
                  onClick={() => act(`start “${session.name}”`, () => api['timer:startSession'](session.id))}
                >
                  <Icon d={PLAY} fill />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
