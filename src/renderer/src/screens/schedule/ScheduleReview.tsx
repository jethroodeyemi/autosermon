/**
 * What was read from a picture of a run sheet, before it becomes a schedule.
 *
 * A model reads a photograph, so what comes back can be wrong in ways the
 * operator is the only one placed to see: a missing item, a time misread. It
 * used to be saved at once under the same name every time. This shows the
 * rows and a name to give them, and saves nothing until Load schedule.
 */
import { tr, trn } from '@shared/i18n'
import React, { useEffect, useState } from 'react'
import type { Session } from '@shared/types'
import { Button, Input, Modal } from '@/components/ui'
import { minutes } from '@/lib/format'

export const ScheduleReview: React.FC<{
  open: boolean
  sessions: Session[]
  /** The name offered, which the operator can change. */
  defaultName: string
  onSubmit: (name: string) => void
  onClose: () => void
}> = ({ open, sessions, defaultName, onSubmit, onClose }) => {
  const [name, setName] = useState(defaultName)
  useEffect(() => {
    if (open) setName(defaultName)
  }, [open, defaultName])

  const submit = (): void => {
    if (!name.trim()) return
    onSubmit(name.trim())
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr('Schedule from image')}
      sub={trn(sessions.length, '{n} session read from the image', '{n} sessions read from the image')}
      width={520}
      footer={
        <>
          <Button onClick={onClose}>{tr('Cancel')}</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={submit}>
            {tr('Load schedule')}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--fg-muted)' }}>
          {tr('Schedule name')}
          <Input
            size="md"
            autoFocus
            aria-label={tr('Schedule name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {sessions.map((s) => (
            <div
              key={s.id}
              data-review-session={s.name}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                minHeight: 32,
                padding: '0 10px',
                border: '1px solid var(--border-strong)',
                borderRadius: 'var(--r)',
                background: 'var(--surface)',
                fontSize: 13
              }}
            >
              <span className="mono" style={{ width: 44, color: 'var(--fg-subtle)', fontSize: 12 }}>
                {s.start ?? ''}
              </span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.name}
              </span>
              {s.minister ? <span style={{ color: 'var(--fg-muted)', fontSize: 12 }}>{s.minister}</span> : null}
              <span className="mono" style={{ color: 'var(--fg-subtle)', fontSize: 12 }}>
                {minutes(s.duration)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}
