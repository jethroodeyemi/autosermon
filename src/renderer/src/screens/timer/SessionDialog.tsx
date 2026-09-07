/**
 * Create / edit one schedule session.
 *
 * Beyond the obvious fields this owns the "Trigger" picker: a service item plus
 * a slide index that is pushed to the audience display the moment the session
 * starts, which is how the design wires the schedule to the program output.
 */
import React, { useEffect, useMemo, useState } from 'react'
import type { Session, SegmentKind, ServiceItem, Slide } from '@shared/types'
import { SEGMENT_KINDS, SEGMENT_KIND_NAMES, segmentKind } from '@shared/types'
import { makeId } from '@shared/defaults'
import { Button, Input, Modal, Select, Textarea } from '@/components/ui'
import { minutes, timeRange } from '@/lib/format'
import css from './timer.module.css'

export interface SessionDialogProps {
  open: boolean
  /** null creates a new session. */
  session: Session | null
  /** Library items offered by the trigger picker. */
  items: ServiceItem[]
  onClose: () => void
  onSubmit: (session: Session) => void
}

interface Draft {
  name: string
  /**
   * What part of the service this is.
   *
   * Empty means "read it from the name", which is what the app has always done
   * and is right nearly always. It is a field because a name can defeat any
   * reading of it: a sermon called "Work as Worship" is not a singing item, and
   * a singing item called "Choir Ministration" was followed for songs by
   * nothing until an operator could say so.
   */
  kind: SegmentKind | ''
  start: string
  durationMin: string
  minister: string
  notes: string
  triggerItemId: string
  triggerSlideIndex: number
}

const emptyDraft = (): Draft => ({
  name: '',
  kind: '',
  start: '',
  durationMin: '5',
  minister: '',
  notes: '',
  triggerItemId: '',
  triggerSlideIndex: 0
})

const toDraft = (s: Session | null): Draft =>
  s
    ? {
        name: s.name,
        kind: s.kind ?? '',
        start: s.start ?? '',
        durationMin: String(Math.max(1, Math.round(s.duration / 60))),
        minister: s.minister ?? '',
        notes: s.notes ?? '',
        triggerItemId: s.triggerItemId ?? '',
        triggerSlideIndex: s.triggerSlideIndex ?? 0
      }
    : emptyDraft()

/** A readable one-line label for a slide inside the trigger picker. */
export const slideLabel = (slide: Slide, index: number): string => {
  const text = slide.layers.find((l): l is Extract<Slide['layers'][number], { kind: 'text' }> =>
    l.kind === 'text' && l.text.trim().length > 0
  )
  const raw = slide.title ?? slide.group ?? (text ? text.text.replace(/\s+/g, ' ').trim() : '')
  const label = raw.length > 46 ? `${raw.slice(0, 46)}…` : raw
  return `${index + 1}. ${label || slide.kind}`
}

export const SessionDialog: React.FC<SessionDialogProps> = ({ open, session, items, onClose, onSubmit }) => {
  const [draft, setDraft] = useState<Draft>(() => toDraft(session))
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (open) {
      setDraft(toDraft(session))
      setTouched(false)
    }
  }, [open, session])

  const patch = (p: Partial<Draft>): void => setDraft((d) => ({ ...d, ...p }))

  const triggerItem = useMemo(
    () => items.find((i) => i.id === draft.triggerItemId) ?? null,
    [items, draft.triggerItemId]
  )

  const durationSeconds = Math.max(60, Math.round(Number(draft.durationMin) || 0) * 60)
  const nameError = touched && !draft.name.trim() ? 'Give the session a name.' : null
  const durationError =
    touched && (!Number(draft.durationMin) || Number(draft.durationMin) < 1) ? 'At least one minute.' : null
  const valid = !!draft.name.trim() && Number(draft.durationMin) >= 1

  const submit = (): void => {
    setTouched(true)
    if (!valid) return
    const next: Session = {
      id: session?.id ?? makeId(),
      name: draft.name.trim(),
      /*
       * Always written, never dropped.
       *
       * The dialog used to carry no kind at all, so editing a session to move
       * its start time silently threw away what part of the service it was and
       * the app stopped following songs through it.
       */
      kind: draft.kind || segmentKind(draft.name.trim()),
      start: draft.start.trim() ? draft.start.trim() : undefined,
      duration: durationSeconds,
      minister: draft.minister.trim() ? draft.minister.trim() : undefined,
      notes: draft.notes.trim() ? draft.notes.trim() : undefined,
      triggerItemId: triggerItem ? triggerItem.id : null,
      triggerSlideIndex: triggerItem ? draft.triggerSlideIndex : null,
      // Re-arm the trigger whenever the target changed.
      triggered:
        session?.triggered === true &&
        session.triggerItemId === (triggerItem ? triggerItem.id : null) &&
        session.triggerSlideIndex === (triggerItem ? draft.triggerSlideIndex : null)
    }
    onSubmit(next)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={560}
      title={session ? 'Edit session' : 'Add session'}
      sub={
        draft.start
          ? `${timeRange(draft.start, durationSeconds)} · ${minutes(durationSeconds)}`
          : `${minutes(durationSeconds)} · no fixed start time`
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!draft.name.trim()}>
            {session ? 'Save session' : 'Add session'}
          </Button>
        </>
      }
    >
      <div
        className={css.form}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
        }}
      >
        <label className={css.formField}>
          <span className={css.formLabel}>Session</span>
          <Input
            size="md"
            autoFocus
            value={draft.name}
            placeholder="Worship & Praise"
            title="Session name"
            onChange={(e) => patch({ name: e.target.value })}
          />
          {nameError && <span className={css.formError}>{nameError}</span>}
        </label>

        <label className={css.formField}>
          <span className={css.formLabel}>What this is</span>
          <Select
            size="md"
            title="What the app should be doing during this session"
            value={draft.kind}
            onChange={(e) => patch({ kind: e.target.value as SegmentKind | '' })}
          >
            <option value="">
              {`From the name — ${SEGMENT_KIND_NAMES[segmentKind(draft.name.trim() || 'x')]}`}
            </option>
            {SEGMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {SEGMENT_KIND_NAMES[k]}
              </option>
            ))}
          </Select>
          <span className={css.formHint}>
            Songs are followed through a singing item; scripture and notes are watched for where somebody is
            speaking.
          </span>
        </label>

        <div className={css.formRow}>
          <label className={css.formField}>
            <span className={css.formLabel}>Start time</span>
            <Input
              size="md"
              type="time"
              value={draft.start}
              title="Clock time this session is due to start (optional)"
              onChange={(e) => patch({ start: e.target.value })}
            />
            <span className={css.formHint}>Leave empty for a session that simply follows the previous one.</span>
          </label>
          <label className={css.formField}>
            <span className={css.formLabel}>Duration (minutes)</span>
            <Input
              size="md"
              type="number"
              min={1}
              max={600}
              value={draft.durationMin}
              title="How long the session should run"
              onChange={(e) => patch({ durationMin: e.target.value })}
            />
            {durationError && <span className={css.formError}>{durationError}</span>}
          </label>
        </div>

        <label className={css.formField}>
          <span className={css.formLabel}>Minister</span>
          <Input
            size="md"
            value={draft.minister}
            placeholder="Add minister"
            title="Who is leading this session"
            onChange={(e) => patch({ minister: e.target.value })}
          />
        </label>

        <div className={css.triggerBox}>
          <div className={css.formField}>
            <span className={css.formLabel}>Trigger</span>
            <span className={css.formHint}>
              Sends a slide to the audience display the moment this session starts.
            </span>
          </div>
          {items.length === 0 ? (
            <span className={css.formHint}>
              No service items in the library yet — add a song or presentation on the Service screen and it will
              show up here.
            </span>
          ) : (
            <div className={css.formRow}>
              <label className={css.formField}>
                <span className={css.formLabel}>Service item</span>
                <Select
                  size="md"
                  title="Service item to send live"
                  value={draft.triggerItemId}
                  onChange={(e) => patch({ triggerItemId: e.target.value, triggerSlideIndex: 0 })}
                >
                  <option value="">No trigger</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className={css.formField}>
                <span className={css.formLabel}>Slide</span>
                <Select
                  size="md"
                  title="Slide sent live when the session starts"
                  disabled={!triggerItem || triggerItem.slides.length === 0}
                  value={String(draft.triggerSlideIndex)}
                  onChange={(e) => patch({ triggerSlideIndex: Number(e.target.value) })}
                >
                  {!triggerItem || triggerItem.slides.length === 0 ? (
                    <option value="0">{triggerItem ? 'This item has no slides' : 'Pick an item first'}</option>
                  ) : (
                    triggerItem.slides.map((sl, i) => (
                      <option key={sl.id} value={String(i)}>
                        {slideLabel(sl, i)}
                      </option>
                    ))
                  )}
                </Select>
              </label>
            </div>
          )}
        </div>

        <label className={css.formField}>
          <span className={css.formLabel}>Notes</span>
          <Textarea
            rows={3}
            value={draft.notes}
            placeholder="Anything the operator should know…"
            title="Session notes"
            onChange={(e) => patch({ notes: e.target.value })}
          />
        </label>
      </div>
    </Modal>
  )
}
