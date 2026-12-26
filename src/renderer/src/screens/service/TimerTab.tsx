/**
 * Timer, in the rail pane: every timer there is, as ProPresenter's Timers
 * panel lists them.
 *
 * Each is made, named, set, run and deleted here, the Session timer a library
 * starts with like any other. What a slide, a prop, a message or a stage
 * layout shows is one of these. The schedule has a screen of its own, where
 * the timer its sessions run on is chosen.
 */
import { tr } from '@shared/i18n'
import React, { useState } from 'react'
import type { AppTimer, Id } from '@shared/types'
import { makeId } from '@shared/defaults'
import { freeTimerName, newAppTimer } from '@shared/timers'
import { useStore } from '@/store'
import { ConfirmDialog, useMenu, useToast, type MenuItemSpec } from '@/components/ui'
import { TimerCard } from './TimerCard'
import { isIdList, usePref } from './railPrefs'
import r from './rail.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export const TimerTab: React.FC = () => {
  const timers = useStore((st) => st.timers)
  const saveTimer = useStore((st) => st.saveTimer)
  const deleteTimer = useStore((st) => st.deleteTimer)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  /** The timers whose settings show: still open when the tab is come back to. */
  const [open, setOpen] = usePref<Id[]>('autosermon.timers.open', [], isIdList)
  const [deleting, setDeleting] = useState<AppTimer | null>(null)

  const show = (id: Id, on: boolean): void =>
    setOpen((was) => [...was.filter((other) => other !== id), ...(on ? [id] : [])])

  const create = (timer: AppTimer): void => {
    void saveTimer(timer)
      .then((saved) => show(saved.id, true))
      .catch((err: unknown) => push('error', tr('Could not create a timer. {reason}', { reason: errorText(err) })))
  }

  const menuFor = (timer: AppTimer): MenuItemSpec[] => [
    {
      label: tr('Duplicate'),
      onSelect: () =>
        create({
          ...newAppTimer(freeTimerName(timers, timer.name)),
          mode: timer.mode,
          duration: timer.duration,
          targetTime: timer.targetTime,
          allowOverrun: timer.allowOverrun,
          cues: timer.cues.map((cue) => ({ ...cue, id: makeId() }))
        })
    },
    { sep: true },
    { label: tr('Delete'), danger: true, onSelect: () => setDeleting(timer) }
  ]

  return (
    <>
      <div className={r.toolbar}>
        <span className={r.toolbarLabel}>{tr('Timers')}</span>
        <button type="button" className={r.iconBtn} onClick={() => create(newAppTimer(freeTimerName(timers, tr('Timer'))))}>
          {tr('+ New timer')}
        </button>
      </div>
      <div className={r.body} data-app-timers="">
        {timers.length === 0 && <div className={r.empty}>{tr('No timers')}</div>}
        {timers.map((timer) => (
          <TimerCard
            key={timer.id}
            timer={timer}
            open={open.includes(timer.id)}
            onOpen={(on) => show(timer.id, on)}
            onMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              openAt(e, menuFor(timer))
            }}
          />
        ))}
      </div>
      {menu}
      <ConfirmDialog
        open={deleting !== null}
        title={tr('Delete “{name}”?', { name: deleting?.name ?? '' })}
        confirmLabel={tr('Delete')}
        danger
        onConfirm={() => {
          if (!deleting) return
          const gone = deleting
          void deleteTimer(gone.id)
            .then(() => show(gone.id, false))
            .catch((err: unknown) => push('error', tr('Could not delete “{name}”. {reason}', { name: gone.name, reason: errorText(err) })))
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  )
}
