/**
 * Recovery.
 *
 * Retention plus the real deleted list from the library snapshot: items,
 * playlists and schedules.
 */
import React, { useState } from 'react'
import { useStore } from '@/store'
import { Badge, Button, Card, ConfirmDialog, Empty, useToast } from '@/components/ui'
import { relativeDate } from '@/lib/format'
import { NoteRow, NumberRow, PageBusy, PageHead, Stack, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

type DeletedEntry = { id: string; kind: string; name: string; deletedAt: number; slides: number; count?: number }

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** What a deleted entry held: slides, presentations for a playlist or folder, sessions for a schedule. */
const contents = (d: DeletedEntry): string => {
  if (d.kind === 'playlist' || d.kind === 'folder') return plural(d.count ?? 0, 'presentation')
  if (d.kind === 'schedule') return plural(d.count ?? 0, 'session')
  return plural(d.slides, 'slide')
}

/*
 * The Delete permanently confirm. A folder's slides are its items' slides,
 * and a folder holding only folders read "and its 0 slides"; it goes with
 * everything in it, so it says that.
 */
const purgeMessage = (d: DeletedEntry): string => {
  if (d.kind === 'playlist' || d.kind === 'schedule') return `“${d.name}” cannot be recovered after this.`
  if (d.kind === 'folder') return `“${d.name}” and everything in it cannot be recovered after this.`
  return `“${d.name}” and its ${plural(d.slides, 'slide')} cannot be recovered after this.`
}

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
      /*
       * Only what a restore can bring back. A folder's items are not this
       * window's yet, and the refresh reads everything by itself for them.
       * The library says it is back, or that it was already gone, so no
       * second toast here.
       */
      await refreshLibrary(['items', 'folders', 'playlists', 'schedules', 'trash'], [entry.id])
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
      await refreshLibrary(['trash'])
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
          >
            Empty recovery
          </Button>
        }
      />
      <Stack>
        <Card title="Retention">
          <NumberRow
            label="Keep deleted items for"
            value={settings.recovery.retentionDays}
            min={1}
            max={3650}
            onCommit={(retentionDays) => void patchSettings({ recovery: { retentionDays } })}
            right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>days</span>}
          />
        </Card>

        <Card title="Deleted items">
          {deleted.length === 0 ? (
            <div style={{ padding: '16px 20px' }}>
              <Empty dashed>No deleted items</Empty>
            </div>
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
                      Deleted {relativeDate(d.deletedAt).toLowerCase()} · {contents(d)}
                    </span>
                  </span>
                  <Button size="sm" disabled={busy} onClick={() => void restore(d)}>
                    Restore
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => setPurging(d)}
                  >
                    Delete permanently
                  </Button>
                </div>
              ))}
            </>
          )}
        </Card>
      </Stack>

      <ConfirmDialog
        open={purging !== null}
        title="Delete permanently"
        danger
        confirmLabel="Delete"
        message={purging ? purgeMessage(purging) : undefined}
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
