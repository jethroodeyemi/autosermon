/**
 * Recovery.
 *
 * Retention plus the real deleted-item list from the library snapshot.
 */
import React, { useState } from 'react'
import { useStore } from '@/store'
import { Badge, Button, Card, ConfirmDialog, Empty, useToast } from '@/components/ui'
import { relativeDate } from '@/lib/format'
import { NoteRow, NumberRow, PageBusy, PageHead, Stack, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

type DeletedEntry = { id: string; kind: string; name: string; deletedAt: number; slides: number }

export const RecoveryPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const deleted = useStore((s) => s.deleted)
  const refreshLibrary = useStore((s) => s.refreshLibrary)
  const { push } = useToast()
  const [purging, setPurging] = useState<DeletedEntry | null>(null)
  const [emptyOpen, setEmptyOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!settings) return <PageBusy />

  const slides = deleted.reduce((n, d) => n + d.slides, 0)

  const restore = async (entry: DeletedEntry): Promise<void> => {
    setBusy(true)
    try {
      await window.autosermon['library:restoreItem'](entry.id)
      await refreshLibrary()
      push('success', `“${entry.name}” restored.`)
    } catch (err) {
      push('error', `Could not restore it. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const purge = async (id?: string): Promise<void> => {
    setBusy(true)
    try {
      await window.autosermon['library:purgeDeleted'](id)
      await refreshLibrary()
      push('info', id ? 'Item deleted permanently.' : 'Recovery emptied.')
    } catch (err) {
      push('error', `Could not delete it. ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHead
        id="recovery"
        actions={
          <Button
            variant="danger"
            disabled={deleted.length === 0 || busy}
            onClick={() => setEmptyOpen(true)}
            title="Permanently delete everything in recovery"
          >
            Empty recovery
          </Button>
        }
      />
      <Stack>
        <Card title="Retention">
          <NumberRow
            label="Keep deleted slide items"
            desc="After this many days a deleted item is removed for good."
            value={settings.recovery.retentionDays}
            min={1}
            max={3650}
            onCommit={(retentionDays) => void patchSettings({ recovery: { retentionDays } })}
            right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>days</span>}
          />
        </Card>

        <Card title="Deleted items">
          {deleted.length === 0 ? (
            <NoteRow>No deleted slide items are available. 0 items · 0 slides</NoteRow>
          ) : (
            <>
              <NoteRow>
                {deleted.length} item{deleted.length === 1 ? '' : 's'} · {slides} slide{slides === 1 ? '' : 's'}
              </NoteRow>
              {deleted.map((d) => (
                <div key={d.id} className={c.listRow}>
                  <span className={c.listMain}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {d.name}
                      <Badge>{d.kind}</Badge>
                    </span>
                    <span className={c.listSub}>
                      Deleted {relativeDate(d.deletedAt).toLowerCase()} · {d.slides} slide{d.slides === 1 ? '' : 's'}
                    </span>
                  </span>
                  <Button size="sm" disabled={busy} onClick={() => void restore(d)} title="Put this item back in the library">
                    Restore
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => setPurging(d)}
                    title="Delete permanently"
                  >
                    Delete permanently
                  </Button>
                </div>
              ))}
            </>
          )}
          {deleted.length === 0 ? (
            <div style={{ padding: '0 20px 16px' }}>
              <Empty dashed>Anything you delete from the library waits here until the retention window passes.</Empty>
            </div>
          ) : null}
        </Card>
      </Stack>

      <ConfirmDialog
        open={purging !== null}
        title="Delete permanently"
        danger
        confirmLabel="Delete"
        message={`“${purging?.name ?? ''}” and its ${purging?.slides ?? 0} slides cannot be recovered after this.`}
        onConfirm={() => {
          if (purging) void purge(purging.id)
        }}
        onClose={() => setPurging(null)}
      />

      <ConfirmDialog
        open={emptyOpen}
        title="Empty recovery"
        danger
        confirmLabel="Empty recovery"
        message={`${deleted.length} deleted item${deleted.length === 1 ? '' : 's'} will be removed for good.`}
        onConfirm={() => void purge()}
        onClose={() => setEmptyOpen(false)}
      />
    </>
  )
}
