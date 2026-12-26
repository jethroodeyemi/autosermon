/**
 * Transcript history: every stored transcript session, its lines with
 * timestamps, the scripture it detected and the notes it captured. Sessions
 * export to txt / srt / json, turn into recap slides (Pro), and can be deleted.
 *
 * One name everywhere — this window, the switch that keeps it, the menus. It
 * used to be "Sermon history" here and "Keep sermon history" in Settings while
 * every menu said "Transcript history".
 */
import { appLocale, tr, trn, trx } from '@shared/i18n'
import { shownRef } from '@shared/book-name'
import React, { useCallback, useEffect, useState } from 'react'
import type { AiNote, Id, TranscriptSession , TranscriptExportFormat } from '@shared/types'
import { useStore } from '@/store'
import { useAiEntitlement } from '@/hooks/useEntitlement'
import { LockBadge, LockNote } from '@/components/Locked'
import { Badge, Button, ConfirmDialog, Modal, Spinner, useMenu, useToast, cx } from '@/components/ui'
import { ms, relativeDate } from '@/lib/format'
import s from './overlays.module.css'

interface SessionRow {
  id: Id
  title: string
  startedAt: number
  lines: number
}

const NOTE_TYPE: Record<AiNote['type'], string> = {
  get point() { return tr('point') },
  get quote() { return tr('quote') },
  get application() { return trx('sermon note', 'application') },
  get summary() { return tr('summary') }
}

export const TranscriptHistoryModal: React.FC = () => {
  const open = useStore((st) => st.transcriptHistoryOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const keepHistory = useStore((st) => st.settings?.transcription.keepHistory ?? true)
  const createItem = useStore((st) => st.createItem)
  /*
   * Pro, but only where the recap would spend AutoSermon's own AI: a church on
   * its own key pays that bill directly (see useAiEntitlement).
   */
  const recapGate = useAiEntitlement('recapSlides')
  const { menu, openUnder } = useMenu()
  const { push } = useToast()

  const [rows, setRows] = useState<SessionRow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<Id | null>(null)
  const [detail, setDetail] = useState<TranscriptSession | null>(null)
  const [detailBusy, setDetailBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<SessionRow | null>(null)
  const [reload, setReload] = useState(0)
  const [recapping, setRecapping] = useState(false)
  /** The plan note, shown once the operator reaches for a recap they cannot make. */
  const [showRecapLock, setShowRecapLock] = useState(false)

  const close = useCallback(() => setOverlay({ transcriptHistoryOpen: false }), [setOverlay])

  useEffect(() => {
    if (!open) setShowRecapLock(false)
  }, [open])

  useEffect(() => {
    if (!open || !keepHistory) return
    let alive = true
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const list = await window.autosermon['transcribe:sessions']()
        if (!alive) return
        const sorted = list.slice().sort((a, b) => b.startedAt - a.startedAt)
        setRows(sorted)
        setSelectedId((cur) => cur ?? sorted[0]?.id ?? null)
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, keepHistory, reload])

  useEffect(() => {
    if (!open || !selectedId) {
      setDetail(null)
      return
    }
    let alive = true
    setDetailBusy(true)
    void (async () => {
      try {
        const found = await window.autosermon['transcribe:session'](selectedId)
        if (alive) setDetail(found)
      } catch {
        if (alive) setDetail(null)
      } finally {
        if (alive) setDetailBusy(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, selectedId])

  const exportSession = useCallback(
    async (id: Id, format: TranscriptExportFormat) => {
      try {
        const res = await window.autosermon['transcribe:exportSession'](id, format)
        if (!res.canceled && res.path) push('success', tr('Exported to {path}', { path: res.path }))
      } catch (err) {
        push('error', tr('Export failed. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  const deleteSession = useCallback(
    async (row: SessionRow) => {
      try {
        const { live } = await window.autosermon['transcribe:deleteSession'](row.id)
        setRows((list) => list.filter((r) => r.id !== row.id))
        setSelectedId((cur) => (cur === row.id ? null : cur))
        // The service starts a fresh session in this case (see its own
        // comment), but what the transcript and detected-scripture panels
        // were showing for the one just deleted is not that fresh session's
        // — the same clearing "+ New session" does.
        if (live) useStore.setState({ transcript: [], detections: [], aiNotes: [], requests: [] })
        push('info', tr('“{title}” deleted.', { title: row.title }))
      } catch (err) {
        push('error', tr('Could not delete that transcript. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  /*
   * Recap slides, saved as a new presentation in the library.
   *
   * No folder is named, so the library files it where every presentation goes
   * (library.ts, settleFolders); no running order is touched either, because
   * a recap is made for later, not for the service in progress. When there is
   * nothing to recap, main has already said why.
   */
  const recap = useCallback(
    async (row: SessionRow) => {
      if (!recapGate.allowed) {
        setShowRecapLock(true)
        return
      }
      setRecapping(true)
      try {
        const slides = await window.autosermon['ai:recapSlides'](row.id)
        if (slides.length === 0) return
        const name = tr('{title} recap', { title: row.title })
        const saved = await createItem({ name, kind: 'presentation', slides, playlistId: null })
        const folder = useStore.getState().folders.find((f) => f.id === saved.folderId)?.name ?? tr('Presentations')
        push('success', tr('Saved “{name}” to {folder}.', { name, folder }))
      } catch (err) {
        push('error', tr('Could not make recap slides. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      } finally {
        setRecapping(false)
      }
    },
    [recapGate.allowed, createItem, push]
  )

  const selected = rows.find((r) => r.id === selectedId) ?? null

  return (
    <>
      <Modal
        open={open}
        onClose={close}
        width={720}
        title={tr('Transcript history')}
        bodyPadding="0"
        footer={
          <>
            {selected && (
              <>
                <Button variant="danger" onClick={() => setConfirmDelete(selected)}>
                  {tr('Delete')}
                </Button>
                <span className="spacer" />
                <Button
                  disabled={recapping}
                  title={recapGate.allowed ? undefined : recapGate.message}
                  onClick={() => void recap(selected)}
                >
                  {recapping ? <Spinner /> : null}
                  {tr('Recap slides')}
                  <LockBadge gate={recapGate} />
                </Button>
                <Button
                  onClick={(e) =>
                    openUnder(e, [
                      {
                        label: tr('Service summary (.md)'),
                        // Pro. Main refuses and says why on any other plan, so
                        // the item is offered rather than hidden.
                        onSelect: () => void exportSession(selected.id, 'summary')
                      },
                      { sep: true },
                      { label: tr('Plain text (.txt)'), onSelect: () => void exportSession(selected.id, 'txt') },
                      { label: tr('Subtitles (.srt)'), onSelect: () => void exportSession(selected.id, 'srt') },
                      { label: tr('Data (.json)'), onSelect: () => void exportSession(selected.id, 'json') }
                    ])
                  }
                >
                  {tr('Export ▾')}
                </Button>
              </>
            )}
            <Button onClick={close} title={tr('Close (Esc)')}>
              {tr('Close')}
            </Button>
          </>
        }
      >
        {!keepHistory ? (
          <div className={s.histEmpty}>
            <p className={s.copy}>{tr('Transcript history is turned off')}</p>
            <Button
              variant="primary"
              onClick={() => {
                setSettingsPage('transcription')
                close()
              }}
            >
              {tr('Open transcription settings')}
            </Button>
          </div>
        ) : (
          <div className={s.histGrid}>
            <div className={s.histList}>
              {loading && (
                <div className={s.busyRow}>
                  <Spinner />
                  {tr('Loading…')}
                </div>
              )}
              {!loading && error && (
                <div className={s.errorBox} style={{ margin: 8 }}>
                  <span style={{ flex: 1 }}>{error}</span>
                  <Button size="xs" onClick={() => setReload((n) => n + 1)}>
                    {tr('Retry')}
                  </Button>
                </div>
              )}
              {!loading && !error && rows.length === 0 && (
                <div className={s.palState}>
                  <span>{tr('No transcripts yet')}</span>
                </div>
              )}
              {rows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={cx(s.sessRow, r.id === selectedId && s.sessRowOn)}
                  title={new Date(r.startedAt).toLocaleString(appLocale())}
                  onClick={() => setSelectedId(r.id)}
                >
                  <span className={s.sessTitle}>{r.title}</span>
                  <span className={s.sessMeta}>
                    {relativeDate(r.startedAt)} · {trn(r.lines, '{n} line', '{n} lines')}
                  </span>
                </button>
              ))}
            </div>

            <div className={s.histPane}>
              {detailBusy && (
                <div className={s.busyRow}>
                  <Spinner />
                  {tr('Loading…')}
                </div>
              )}
              {!detailBusy && !detail && rows.length > 0 && (
                <div className={s.palState}>
                  <span>{tr('Select a transcript')}</span>
                </div>
              )}
              {showRecapLock && !recapGate.allowed ? <LockNote gate={recapGate} /> : null}
              {!detailBusy && detail && (
                <>
                  <div className={s.rowBetween}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 500 }}>{detail.title}</div>
                      <div className={s.sessMeta}>
                        {new Date(detail.startedAt).toLocaleString(appLocale())}
                        {detail.endedAt ? ` · ${ms(Math.round((detail.endedAt - detail.startedAt) / 1000))}` : ` · ${tr('in progress')}`}
                      </div>
                    </div>
                    <Badge mono>
                      {trn(detail.lines.length, '{n} lines', '{n} lines')}
                    </Badge>
                  </div>

                  {detail.lines.length === 0 && (
                    <div className={`${s.noteBox} ${s.noteBoxDashed}`}>{tr('No speech recorded')}</div>
                  )}

                  <div>
                    {detail.lines.map((line) => (
                      <div key={line.id} className={s.lineRow}>
                        <span className={s.lineTime}>{ms(line.t)}</span>
                        <span>{line.text}</span>
                      </div>
                    ))}
                  </div>

                  {detail.detections.length > 0 && (
                    <>
                      <div className={s.sectionLabel}>{tr('Detected scripture')}</div>
                      <div className={s.stack}>
                        {detail.detections.map((d) => (
                          <div key={d.id} className={s.detRow}>
                            <span
                              className={s.palDot}
                              style={{ background: d.kind === 'direct' ? 'var(--success)' : 'var(--warning)' }}
                            />
                            <span style={{ fontWeight: 500 }}>{shownRef(d.ref, d.verses)}</span>
                            <span style={{ flex: 1, color: 'var(--fg-subtle)' }} className="truncate">
                              {d.sourceText}
                            </span>
                            <span className="mono" style={{ color: 'var(--fg-faint)', fontSize: 11 }}>
                              {Math.round(d.confidence)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}

                  {detail.notes.length > 0 && (
                    <>
                      <div className={s.sectionLabel}>{tr('AI notes')}</div>
                      <div className={s.stack}>
                        {detail.notes.map((n) => (
                          <div key={n.id} className={s.detRow}>
                            <Badge mono>{NOTE_TYPE[n.type]}</Badge>
                            <span style={{ flex: 1 }}>{n.text}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmDelete !== null}
        title={tr('Delete “{name}”?', { name: confirmDelete?.title ?? '' })}
        danger
        confirmLabel={tr('Delete')}
        onConfirm={() => {
          if (confirmDelete) void deleteSession(confirmDelete)
        }}
        onClose={() => setConfirmDelete(null)}
      />

      {menu}
    </>
  )
}
