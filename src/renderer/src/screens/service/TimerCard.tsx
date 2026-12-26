/**
 * A timer, as a card: in the rail's Timer tab, and in a message whose words
 * show it.
 *
 * As a row of ProPresenter's Timers panel: its name, what it is set to and
 * what it reads, with Reset and Start, and its settings under the arrow. A
 * new type, length or time on one that is running waits for Reset. While a
 * session of the schedule is on it, the card says which. A timer can also act
 * by itself: at a moment on its clock it puts a slide up, or does anything a
 * slide's or a macro's action does.
 */
import { appLocale, tr, trn, trx } from '@shared/i18n'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { AppTimer, AppTimerMode, AppTimerState, Id, SlideActionDraft, TimerCue, TimerCueAction } from '@shared/types'
import { makeId } from '@shared/defaults'
import { describeSlideAction, newAction } from '@shared/slide-actions'
import { APP_TIMER_MODES, APP_TIMER_MODE_LABELS, TIMER_NAME_MAX, timerName } from '@shared/timers'
import { useStore } from '@/store'
import { PromptDialog, Select, cx, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { SearchSelect } from '@/components/ui/SearchSelect'
import { LengthInput } from '@/components/LengthInput'
import { TimeOfDayInput } from '@/components/TimeOfDayInput'
import { timerDisplay } from '@/lib/format'
import { awaitMediaPick } from '@/lib/mediaPick'
import { useAppTimer } from '@/lib/timers'
import { itemOptions, slideLabel } from '@/screens/schedule/SessionDialog'
import { useActionChoices, useActionNames } from './slideActions'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const Icon: React.FC<{ d: string; fill?: boolean }> = ({ d, fill }) => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
const PLAY = 'M7 4l13 8-13 8z'
const PAUSE = 'M7 4h3v16H7zM14 4h3v16h-3z'
const RESET = 'M6 5v14M19 5L9 12l10 7z'
const CHEVRON = 'M6 9l6 6 6-6'

/** A time of day as this computer's clock writes it: 2:30 PM, or 14:30. */
const clockTime = (at: Date): string => at.toLocaleTimeString(appLocale(), { hour: 'numeric', minute: '2-digit' })

const countdownTo = (hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number)
  return tr('Countdown to {time}', { time: clockTime(new Date(2000, 0, 1, h, m)) })
}

/** The session running on a timer, or what it is set to: "Sermon", "Countdown · 5:00 · 1 action". */
const summaryOf = (timer: AppTimer, state: AppTimerState | undefined): string => {
  if (state?.session) return state.session.name
  const what =
    timer.mode === 'elapsed'
      ? APP_TIMER_MODE_LABELS.elapsed
      : timer.mode === 'countto'
        ? countdownTo(timer.targetTime)
        : `${tr('Countdown')} · ${timerDisplay(timer.duration)}`
  const actions = timer.cues.length === 0 ? null : trn(timer.cues.length, '{n} action', '{n} actions')
  return [what, actions].filter(Boolean).join(' · ')
}

/* -------------------------------------------------------------- actions */

/** The slide a timer puts up: its presentation, then which of its slides. */
const SlidePicker: React.FC<{ action: TimerCueAction | null; onChange: (action: TimerCueAction | null) => void }> = ({ action, onChange }) => {
  const items = useStore((st) => st.items)
  const folders = useStore((st) => st.folders)
  const picked = action?.kind === 'slide' ? action : null
  const item = items.find((i) => i.id === picked?.itemId)
  const itemChoices = useMemo(() => itemOptions(items, folders), [items, folders])
  const slideChoices = useMemo(() => (item?.slides ?? []).map((slide, i) => ({ value: slide.id, label: slideLabel(slide, i) })), [item])
  const gone = tr('No longer in the library')
  return (
    <>
      <SearchSelect
        size="sm"
        aria-label={tr('Presentation')}
        value={picked?.itemId ?? ''}
        placeholder={picked ? gone : tr('Choose a presentation')}
        options={itemChoices}
        onChange={(itemId) => {
          const first = items.find((i) => i.id === itemId)?.slides[0]
          onChange(first ? { kind: 'slide', itemId, slideId: first.id } : null)
        }}
      />
      {item && (
        <SearchSelect
          size="sm"
          aria-label={tr('Slide')}
          value={picked?.slideId ?? ''}
          placeholder={gone}
          options={slideChoices}
          onChange={(slideId) => onChange({ kind: 'slide', itemId: item.id, slideId })}
        />
      )}
    </>
  )
}

/** One thing a timer does at a moment on its clock. One with no slide chosen yet has no action. */
const CueRow: React.FC<{
  cue: TimerCue
  mode: AppTimerMode
  onChange: (cue: TimerCue) => void
  onRemove: () => void
  /** Opens the actions to choose another. */
  onPick: (e: React.MouseEvent) => void
}> = ({ cue, mode, onChange, onRemove, onPick }) => {
  const names = useActionNames()
  const { action } = cue
  const label = action === null || action.kind === 'slide' ? tr('Show slide') : describeSlideAction(newAction(action), names)
  return (
    <div className={r.timerCue} data-timer-cue={cue.id}>
      <span className={r.timerCueAt}>
        {trx('before a time on a timer', 'At')}
        <LengthInput className={r.filter} aria-label={tr('Action time')} zero value={cue.at} onCommit={(at) => onChange({ ...cue, at })} />
        {mode === 'elapsed' ? trx('after a time on a timer', 'elapsed') : trx('after a time on a timer', 'left')}
        <button type="button" className={r.rowEdit} title={tr('Remove')} aria-label={tr('Remove the action')} onClick={onRemove}>
          ×
        </button>
      </span>
      <button type="button" className={r.timerCuePick} title={label} aria-label={tr('Action: {label}', { label })} aria-haspopup="menu" onClick={onPick}>
        <span>{label}</span>
        <Icon d={CHEVRON} />
      </button>
      {(action === null || action.kind === 'slide') && <SlidePicker action={action} onChange={(next) => onChange({ ...cue, action: next })} />}
    </div>
  )
}

/** A timer's actions, each at its time, and Add action: the menu a slide's and a macro's have, with Show slide first. */
const Cues: React.FC<{ timer: AppTimer; edit: (change: (timer: AppTimer) => AppTimer) => void }> = ({ timer, edit }) => {
  const choices = useActionChoices()
  const setOverlay = useStore((st) => st.setOverlay)
  const { menu, openUnder } = useMenu()
  /** The stage message being typed, and the action it changes; null adds one. */
  const [asking, setAsking] = useState<{ cueId: Id | null; text: string } | null>(null)

  /** Gives an action to the cue, or to a new one. */
  const give = (cueId: Id | null, action: TimerCueAction | null): void =>
    edit((t) => ({
      ...t,
      cues: cueId === null ? [...t.cues, { id: makeId(), at: 0, action }] : t.cues.map((c) => (c.id === cueId ? { ...c, action } : c))
    }))

  const entries = (cue: TimerCue | null): MenuItemSpec[] => {
    const cueId = cue?.id ?? null
    const said = cue?.action?.kind === 'stage-message' ? (cue.action.text ?? '') : ''
    return [
      { label: tr('Show slide'), onSelect: () => give(cueId, null) },
      { sep: true },
      ...choices({
        to: (draft: SlideActionDraft) => () => give(cueId, draft),
        pickMedia: () => {
          awaitMediaPick((assetId) => give(cueId, { kind: 'media', assetId }))
          setOverlay({ mediaModal: 'pick' })
        },
        askStageMessage: () => setAsking({ cueId, text: said }),
        clearsSlide: true
      })
    ]
  }

  return (
    <>
      {timer.cues.map((cue) => (
        <CueRow
          key={cue.id}
          cue={cue}
          mode={timer.mode}
          onChange={(next) => edit((t) => ({ ...t, cues: t.cues.map((c) => (c.id === next.id ? next : c)) }))}
          onRemove={() => edit((t) => ({ ...t, cues: t.cues.filter((c) => c.id !== cue.id) }))}
          onPick={(e) => openUnder(e, entries(cue), 220)}
        />
      ))}
      <span>
        <button type="button" className={r.iconBtn} onClick={(e) => openUnder(e, entries(null), 220)}>
          {tr('+ Add action')}
        </button>
      </span>
      {menu}
      <PromptDialog
        open={asking !== null}
        title={tr('Stage message')}
        label={tr('Message')}
        defaultValue={asking?.text ?? ''}
        confirmLabel={asking?.cueId ? tr('Save') : tr('Add')}
        onSubmit={(text) => {
          if (asking) give(asking.cueId, { kind: 'stage-message', text })
        }}
        onClose={() => setAsking(null)}
      />
    </>
  )
}

/* ---------------------------------------------------------------- card */

/** Changes a timer as the library has it now and saves it, one change after another. */
const useTimerEdits = (id: Id): ((change: (timer: AppTimer) => AppTimer) => void) => {
  const { push } = useToast()
  const saveTimer = useStore((st) => st.saveTimer)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  return (change) => {
    queue.current = queue.current.then(async () => {
      const latest = useStore.getState().timers.find((t) => t.id === id)
      if (!latest) return
      try {
        await saveTimer(change(latest))
      } catch (err) {
        push('error', tr('Could not save “{name}”. {reason}', { name: latest.name, reason: errorText(err) }))
      }
    })
  }
}

export const TimerCard: React.FC<{
  timer: AppTimer
  open: boolean
  onOpen: (open: boolean) => void
  where?: 'list' | 'message'
  onMenu?: (e: React.MouseEvent) => void
}> = ({ timer, open, onOpen, where = 'list', onMenu }) => {
  const state = useAppTimer(timer.id)
  const { push } = useToast()
  const api = window.autosermon
  const edit = useTimerEdits(timer.id)
  const [name, setName] = useState(timer.name)
  useEffect(() => setName(timer.name), [timer.name])

  const seconds = state?.seconds ?? 0
  const running = state?.running ?? false
  const pending = state?.pending === true
  const set = (patch: Partial<AppTimer>): void => edit((t) => ({ ...t, ...patch }))
  const act = (op: 'start' | 'pause' | 'reset'): void => {
    void api[`timers:${op}`](timer.id).catch((err: unknown) => {
      const values = { name: timer.name, reason: errorText(err) }
      push(
        'error',
        op === 'start'
          ? tr('Could not start “{name}”. {reason}', values)
          : op === 'pause'
            ? tr('Could not pause “{name}”. {reason}', values)
            : tr('Could not reset “{name}”. {reason}', values)
      )
    })
  }
  const summary = summaryOf(timer, state)

  return (
    <div className={r.timerCard} data-app-timer={timer.id} data-running={running || undefined} data-message-timer={where === 'message' ? '' : undefined}>
      <div className={r.timerHead} onContextMenu={onMenu}>
        <button
          type="button"
          className={cx(r.rowEdit, !open && r.timerClosed)}
          aria-expanded={open}
          aria-label={open ? tr('Hide the settings of {name}', { name: timer.name }) : tr('Show the settings of {name}', { name: timer.name })}
          onClick={() => onOpen(!open)}
        >
          <Icon d={CHEVRON} />
        </button>
        <span className={r.rowText}>
          <span className={r.rowName}>{timer.name}</span>
          <span className={r.rowSub} title={summary}>
            {summary}
          </span>
        </span>
        <span className={cx(r.timerDigits, seconds < 0 && r.timerOver)} data-app-timer-time="">
          {timerDisplay(seconds)}
        </span>
        <button
          type="button"
          className={cx(r.rowEdit, pending && r.timerRunning)}
          title={pending ? tr('Reset, with the new time') : tr('Reset')}
          aria-label={tr('Reset {name}', { name: timer.name })}
          data-timer-pending={pending ? '' : undefined}
          onClick={() => act('reset')}
        >
          <Icon d={RESET} />
        </button>
        <button
          type="button"
          className={cx(r.rowEdit, running && r.timerRunning)}
          title={running ? tr('Pause') : tr('Start')}
          aria-label={running ? tr('Pause {name}', { name: timer.name }) : tr('Start {name}', { name: timer.name })}
          onClick={() => act(running ? 'pause' : 'start')}
        >
          <Icon d={running ? PAUSE : PLAY} fill />
        </button>
      </div>

      {open && (
        <div className={r.timerFields}>
          <label className={r.timerField}>
            <span>{tr('Name')}</span>
            <input
              className={r.filter}
              aria-label={tr('Timer name')}
              maxLength={TIMER_NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                const next = timerName(name, timer.name)
                setName(next)
                if (next !== timer.name) set({ name: next })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </label>
          <label className={r.timerField}>
            <span>{tr('Type')}</span>
            <Select
              value={timer.mode}
              aria-label={tr('Timer type')}
              onChange={(e) => set({ mode: e.target.value as AppTimerMode })}
              options={APP_TIMER_MODES.map((mode) => ({ value: mode, label: APP_TIMER_MODE_LABELS[mode] }))}
            />
          </label>
          {timer.mode !== 'elapsed' && (
            <label className={r.timerField}>
              <span>{tr('Time')}</span>
              {timer.mode === 'countdown' ? (
                <LengthInput className={r.filter} aria-label={tr('Timer length')} value={timer.duration} onCommit={(duration) => set({ duration })} />
              ) : (
                <TimeOfDayInput className={r.filter} aria-label={tr('Target time')} value={timer.targetTime} onChange={(targetTime) => set({ targetTime })} />
              )}
            </label>
          )}
          {pending && <span className={r.rowSub}>{tr('Press Reset to use the new time')}</span>}
          {timer.mode !== 'elapsed' && (
            <label className={r.timerCheck}>
              <input type="checkbox" checked={timer.allowOverrun} onChange={(e) => set({ allowOverrun: e.target.checked })} />
              {tr('Allows overrun')}
            </label>
          )}
          {where === 'list' && <Cues timer={timer} edit={edit} />}
        </div>
      )}
    </div>
  )
}
