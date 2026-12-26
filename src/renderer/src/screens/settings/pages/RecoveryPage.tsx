/**
 * Recovery.
 *
 * Retention plus the real deleted list from the library snapshot: items,
 * playlists and schedules.
 */
import { appLocale, tr, trn } from '@shared/i18n'
import React, { useState } from 'react'
import { useStore } from '@/store'
import { Badge, Button, Card, ConfirmDialog, Empty, useToast } from '@/components/ui'
import { NoteRow, NumberRow, PageBusy, PageHead, Stack, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

type DeletedEntry = { id: string; kind: string; name: string; deletedAt: number; slides: number; count?: number }

const KIND_LABEL: Record<string, string> = {
  get song() { return tr('song') },
  get presentation() { return tr('presentation') },
  get scripture() { return tr('scripture') },
  get media() { return tr('media') },
  get assets() { return tr('assets') },
  get playlist() { return tr('playlist') },
  get schedule() { return tr('schedule') },
  get folder() { return tr('folder') }
}

const slideCount = (n: number): string => trn(n, '{n} slide', '{n} slides')

/** The same days as `relativeDate`, in a sentence of its own. */
const deletedWhen = (t: number): string => {
  const days = Math.floor((Date.now() - t) / 86_400_000)
  if (days <= 0) return tr('Deleted today')
  if (days === 1) return tr('Deleted yesterday')
  if (days < 7) return trn(days, 'Deleted {n} day ago', 'Deleted {n} days ago')
  return tr('Deleted {date}', { date: new Date(t).toLocaleDateString(appLocale()) })
}

/** What a deleted entry held: slides, presentations for a playlist or folder, sessions for a schedule. */
const contents = (d: DeletedEntry): string => {
  if (d.kind === 'playlist' || d.kind === 'folder') return trn(d.count ?? 0, '{n} presentation', '{n} presentations')
  if (d.kind === 'schedule') return trn(d.count ?? 0, '{n} session', '{n} sessions')
  return slideCount(d.slides)
}

/*
 * The Delete permanently confirm. A folder's slides are its items' slides,
 * and a folder holding only folders read "and its 0 slides"; it goes with
 * everything in it, so it says that.
 */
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
      push('error', tr('Could not restore it. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }

  const purge = async (id?: string): Promise<void> => {
    setBusy(true)
    try {
      await window.autosermon['library:purgeDeleted'](id)
      await refreshLibrary(['trash'])
      push('info', id ? tr('Item deleted permanently.') : tr('Recovery emptied.'))
    } catch (err) {
      push('error', tr('Could not delete it. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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
            {tr('Empty recovery')}
          </Button>
        }
      />
      <Stack>
        <Card title={tr('Retention')}>
          <NumberRow
            label={tr('Keep deleted items for')}
            value={settings.recovery.retentionDays}
            min={1}
            max={3650}
            onCommit={(retentionDays) => void patchSettings({ recovery: { retentionDays } })}
            right={<span style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>{tr('days')}</span>}
          />
        </Card>

        <Card title={tr('Deleted items')}>
          {deleted.length === 0 ? (
            <div style={{ padding: '16px 20px' }}>
              <Empty dashed>{tr('No deleted items')}</Empty>
            </div>
          ) : (
            <>
              <NoteRow>
                {trn(deleted.length, '{n} item', '{n} items')} · {slideCount(slides)}
              </NoteRow>
              {deleted.map((d) => (
                <div key={d.id} className={c.listRow}>
                  <span className={c.listMain}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {d.name}
                      <Badge>{KIND_LABEL[d.kind] ?? d.kind}</Badge>
                    </span>
                    <span className={c.listSub}>
                      {deletedWhen(d.deletedAt)} · {contents(d)}
                    </span>
                  </span>
                  <Button size="sm" disabled={busy} onClick={() => void restore(d)}>
                    {tr('Restore')}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => setPurging(d)}
                  >
                    {tr('Delete permanently')}
                  </Button>
                </div>
              ))}
            </>
          )}
        </Card>
      </Stack>

      <ConfirmDialog
        open={purging !== null}
        title={
          purging?.kind === 'folder'
            ? tr('Permanently delete “{name}” and its contents?', { name: purging.name })
            : tr('Permanently delete “{name}”?', { name: purging?.name ?? '' })
        }
        danger
        confirmLabel={tr('Delete')}
        onConfirm={() => {
          if (purging) void purge(purging.id)
        }}
        onClose={() => setPurging(null)}
      />

      <ConfirmDialog
        open={emptyOpen}
        title={trn(deleted.length, 'Permanently delete {n} item?', 'Permanently delete {n} items?')}
        danger
        confirmLabel={tr('Delete')}
        onConfirm={() => void purge()}
        onClose={() => setEmptyOpen(false)}
      />
    </>
  )
}
