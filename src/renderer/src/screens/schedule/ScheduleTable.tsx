/**
 * The service schedule table.
 *
 * Rows are drag-reorderable, the minister cell edits in place, and every row
 * carries the right-click menu the design specifies (Start / Edit / Duplicate /
 * Move up / Move down / Delete). The session running has what its timer reads
 * beside its length.
 */
import { tr } from '@shared/i18n'
import React, { useState } from 'react'
import type { Id, Session } from '@shared/types'
import { AUTO_LIVE_KINDS, SEGMENT_KIND_NAMES, segmentKind, type AutoLiveKind } from '@shared/types'
import { cx, useMenu } from '@/components/ui'
import { minutes, pad, timeRange, timerDisplay } from '@/lib/format'
import { useAppTimers } from '@/lib/timers'
import css from './schedule.module.css'
import { isMac } from '@/lib/chord'

/** The kinds of AUTO_LIVE_KINDS inside a sentence. */
const AUTO_LIVE_WORDS: Record<AutoLiveKind, string> = {
  get song() { return tr('slides') },
  get verse() { return tr('verses') },
  get point() { return tr('points') },
  get application() { return tr('applications') },
  get quote() { return tr('quotes') },
  get summary() { return tr('summaries') }
}

export interface ScheduleTableProps {
  sessions: Session[]
  /** The session running, tinted green. */
  currentSessionId: Id | null
  /** True when a session's trigger is armed and will fire on start. */
  triggerArmed: (session: Session) => boolean
  onStart: (session: Session) => void
  onEdit: (session: Session) => void
  onDuplicate: (session: Session) => void
  onDelete: (session: Session) => void
  onMove: (from: number, to: number) => void
  onMinister: (session: Session, minister: string) => void
}

/** What the timer a session is running on reads, on its own so that only it turns with the seconds. */
const SessionTime: React.FC<{ sessionId: Id }> = ({ sessionId }) => {
  const timer = useAppTimers().find((t) => t.session?.id === sessionId)
  return timer ? (
    <span className={cx(css.sessionTime, timer.seconds < 0 && css.sessionTimeOver)} data-session-time="">
      {timerDisplay(timer.seconds)}
    </span>
  ) : null
}

export const ScheduleTable: React.FC<ScheduleTableProps> = ({
  sessions,
  currentSessionId,
  triggerArmed,
  onStart,
  onEdit,
  onDuplicate,
  onDelete,
  onMove,
  onMinister
}) => {
  const { menu, openAt } = useMenu()
  const [editing, setEditing] = useState<Id | null>(null)
  const [ministerDraft, setMinisterDraft] = useState('')
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)

  const commitMinister = (session: Session): void => {
    setEditing(null)
    const next = ministerDraft.trim()
    if (next !== (session.minister ?? '')) onMinister(session, next)
  }

  const move = (from: number, to: number): void => {
    if (to < 0 || to >= sessions.length || from === to) return
    onMove(from, to)
  }

  const rowMenu = (e: React.MouseEvent, session: Session, i: number): void =>
    openAt(e, [
      { label: tr('Start'), onSelect: () => onStart(session) },
      { label: tr('Edit'), onSelect: () => onEdit(session) },
      { label: tr('Duplicate'), onSelect: () => onDuplicate(session) },
      { sep: true },
      { label: tr('Move up'), disabled: i === 0, onSelect: () => move(i, i - 1) },
      { label: tr('Move down'), disabled: i === sessions.length - 1, onSelect: () => move(i, i + 1) },
      { sep: true },
      { label: tr('Delete'), danger: true, onSelect: () => onDelete(session) }
    ])

  return (
    <div role="table" aria-label={tr('Service schedule')}>
      <div className={css.thead} role="row">
        <span role="columnheader" aria-label={tr('Position')} />
        <span role="columnheader">{tr('Session')}</span>
        <span role="columnheader">{tr('Time')}</span>
        <span role="columnheader">{tr('Duration')}</span>
        <span role="columnheader">{tr('Minister')}</span>
        <span role="columnheader" className={css.theadRight}>
          {tr('Actions')}
        </span>
      </div>

      {sessions.map((s, i) => {
        const current = s.id === currentSessionId
        const armed = triggerArmed(s)
        const dropBefore = dropIndex === i && dragIndex !== null && dragIndex > i
        const dropAfter = dropIndex === i && dragIndex !== null && dragIndex < i
        return (
          <div
            key={s.id}
            role="row"
            tabIndex={0}
            draggable={editing !== s.id}
            title={tr('Drag or {keys} to reorder', { keys: `${isMac ? '⌥' : 'Alt+'}↑/↓` })}
            className={cx(
              css.row,
              current && css.rowCurrent,
              dragIndex === i && css.rowDragging,
              dropBefore && css.rowDropBefore,
              dropAfter && css.rowDropAfter
            )}
            onContextMenu={(e) => rowMenu(e, s, i)}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', s.id)
              setDragIndex(i)
            }}
            onDragOver={(e) => {
              if (dragIndex === null) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              setDropIndex(i)
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (dragIndex !== null) move(dragIndex, i)
              setDragIndex(null)
              setDropIndex(null)
            }}
            onDragEnd={() => {
              setDragIndex(null)
              setDropIndex(null)
            }}
            onKeyDown={(e) => {
              if (e.altKey && e.key === 'ArrowUp') {
                e.preventDefault()
                move(i, i - 1)
              } else if (e.altKey && e.key === 'ArrowDown') {
                e.preventDefault()
                move(i, i + 1)
              } else if (e.key === 'Enter' && e.currentTarget === e.target) {
                e.preventDefault()
                onStart(s)
              }
            }}
          >
            <span role="cell" className={cx(css.num, current && css.numCurrent)}>
              {pad(i + 1)}
            </span>

            <span role="cell" className={css.nameCell}>
              <span className={css.name}>{s.name}</span>
              {/*
                * What the app will do here, shown because it decides whether a
                * whole session is followed for songs — and because the guess it
                * makes from the name is sometimes wrong in a way only the
                * operator can see.
                */}
              <span className={css.kindTag} title={tr('Session type')}>
                {SEGMENT_KIND_NAMES[s.kind ?? segmentKind(s.name)]}
              </span>
              {/*
                * Only when this item overrode the church's setting.
                *
                * Silent otherwise, because nearly every item inherits and a tag
                * on all of them would say nothing. The one that matters is an
                * item nothing goes live in: that is invisible during a service
                * and looks like the app having stopped working.
                */}
              {s.autoLive && (
                <span
                  className={cx(css.kindTag, s.autoLive.length === 0 && css.kindTagQuiet)}
                  title={
                    s.autoLive.length === 0
                      ? tr('Nothing goes live automatically')
                      : tr('Only {kinds} go live automatically', {
                          kinds: AUTO_LIVE_KINDS.filter((k) => s.autoLive?.includes(k.kind)).map((k) => AUTO_LIVE_WORDS[k.kind]).join(', ')
                        })
                  }
                >
                  {s.autoLive.length === 0 ? tr('Auto: none') : tr('Auto: {count}', { count: s.autoLive.length })}
                </span>
              )}
              {s.triggerItemId && (
                <span
                  className={cx(css.trigger, !armed && css.triggerSpent)}
                  title={
                    armed
                      ? tr('Slide trigger armed')
                      : tr('Slide trigger already used')
                  }
                >
                  {tr('◈ trigger')}
                </span>
              )}
            </span>

            <span role="cell" className={css.cellMono} title={s.start ? undefined : tr('No fixed start time')}>
              {s.start ? timeRange(s.start, s.duration) : '—'}
            </span>

            <span role="cell" className={css.cellMono}>
              {minutes(s.duration)}
              {current && <SessionTime sessionId={s.id} />}
            </span>

            <span role="cell" style={{ minWidth: 0 }}>
              {editing === s.id ? (
                <input
                  className={css.ministerInput}
                  autoFocus
                  value={ministerDraft}
                  aria-label={tr('Minister for {name}', { name: s.name })}
                  onChange={(e) => setMinisterDraft(e.target.value)}
                  onBlur={() => commitMinister(s)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitMinister(s)
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setEditing(null)
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className={cx(css.minister, !s.minister && css.ministerEmpty)}
                  title={tr('Edit minister')}
                  onClick={() => {
                    setMinisterDraft(s.minister ?? '')
                    setEditing(s.id)
                  }}
                >
                  {s.minister || tr('Add minister')}
                </button>
              )}
            </span>

            <span role="cell" className={css.rowActions}>
              <button type="button" className={css.rowBtn} onClick={() => onStart(s)}>
                {tr('Start')}
              </button>
              <button type="button" className={css.rowBtnMuted} onClick={() => onEdit(s)}>
                {tr('Edit')}
              </button>
              <button
                type="button"
                className={css.rowDel}
                title={tr('Delete session')}
                aria-label={tr('Delete {name}', { name: s.name })}
                onClick={() => onDelete(s)}
              >
                ×
              </button>
            </span>
          </div>
        )
      })}

      {menu}
    </div>
  )
}
