/**
 * Sermon history: every stored transcript session, its lines with timestamps,
 * the scripture it detected and the notes it captured. Sessions export to
 * txt / srt / json and can be deleted.
 */
import React, { useCallback, useEffect, useState } from 'react'
import type { Id, TranscriptSession , TranscriptExportFormat } from '@shared/types'
import { useStore } from '@/store'
import { Badge, Button, ConfirmDialog, Modal, Spinner, useMenu, useToast, cx } from '@/components/ui'
import { ms, relativeDate } from '@/lib/format'
import s from './overlays.module.css'

interface SessionRow {
  id: Id
  title: string
  startedAt: number
  lines: number
}

export const TranscriptHistoryModal: React.FC = () => {
  const open = useStore((st) => st.transcriptHistoryOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const keepHistory = useStore((st) => st.settings?.transcription.keepHistory ?? true)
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

  const close = useCallback(() => setOverlay({ transcriptHistoryOpen: false }), [setOverlay])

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
        if (!res.canceled && res.path) push('success', `Exported to ${res.path}`)
      } catch (err) {
        push('error', `Export failed. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push]
  )

  const deleteSession = useCallback(
    async (row: SessionRow) => {
      try {
        await window.autosermon['transcribe:deleteSession'](row.id)
        setRows((list) => list.filter((r) => r.id !== row.id))
        setSelectedId((cur) => (cur === row.id ? null : cur))
        push('info', `“${row.title}” deleted.`)
      } catch (err) {
        push('error', `Could not delete that session. ${err instanceof Error ? err.message : ''}`.trim())
      }
    },
    [push]
  )

  const selected = rows.find((r) => r.id === selectedId) ?? null

  return (
    <>
      <Modal
        open={open}
        onClose={close}
        width={720}
        title="Sermon history"
        sub="Transcripts stored on this computer"
        bodyPadding="0"
        footer={
          <>
            {selected && (
              <>
                <Button
                  variant="danger"
                  title={`Delete “${selected.title}”`}
                  onClick={() => setConfirmDelete(selected)}
                >
                  Delete
                </Button>
                <span className="spacer" />
                <Button
                  title="Export this transcript"
                  onClick={(e) =>
                    openUnder(e, [
                      {
                        label: 'Service summary (.md)',
                        // Pro. Main refuses and says why on any other plan, so
                        // the item is offered rather than hidden.
                        onSelect: () => void exportSession(selected.id, 'summary')
                      },
                      { sep: true },
                      { label: 'Plain text (.txt)', onSelect: () => void exportSession(selected.id, 'txt') },
                      { label: 'Subtitles (.srt)', onSelect: () => void exportSession(selected.id, 'srt') },
                      { label: 'Data (.json)', onSelect: () => void exportSession(selected.id, 'json') }
                    ])
                  }
                >
                  Export ▾
                </Button>
              </>
            )}
            <Button onClick={close} title="Close (Esc)">
              Close
            </Button>
          </>
        }
      >
        {!keepHistory ? (
          <div className={s.histEmpty}>
            <p className={s.copy}>
              Sermon history is turned off, so transcripts are not stored. Turn “Keep sermon history” on to build a
              searchable archive of every service.
            </p>
            <Button
              variant="primary"
              title="Open the transcription settings"
              onClick={() => {
                setSettingsPage('transcription', 'Advanced')
                close()
              }}
            >
              Open transcription settings
            </Button>
          </div>
        ) : (
          <div className={s.histGrid}>
            <div className={s.histList}>
              {loading && (
                <div className={s.busyRow}>
                  <Spinner />
                  Loading…
                </div>
              )}
              {!loading && error && (
                <div className={s.errorBox} style={{ margin: 8 }}>
                  <span style={{ flex: 1 }}>{error}</span>
                  <Button size="xs" onClick={() => setReload((n) => n + 1)} title="Try again">
                    Retry
                  </Button>
                </div>
              )}
              {!loading && !error && rows.length === 0 && (
                <div className={s.palState}>
                  <span>No sermons recorded yet.</span>
                  <span style={{ color: 'var(--fg-faint)' }}>
                    Start transcription on the Bible screen and this list fills up.
                  </span>
                </div>
              )}
              {rows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={cx(s.sessRow, r.id === selectedId && s.sessRowOn)}
                  title={new Date(r.startedAt).toLocaleString()}
                  onClick={() => setSelectedId(r.id)}
                >
                  <span className={s.sessTitle}>{r.title}</span>
                  <span className={s.sessMeta}>
                    {relativeDate(r.startedAt)} · {r.lines} line{r.lines === 1 ? '' : 's'}
                  </span>
                </button>
              ))}
            </div>

            <div className={s.histPane}>
              {detailBusy && (
                <div className={s.busyRow}>
                  <Spinner />
                  Opening the transcript…
                </div>
              )}
              {!detailBusy && !detail && (
                <div className={s.palState}>
                  <span>{rows.length ? 'Select a sermon to read it.' : 'Nothing to read yet.'}</span>
                </div>
              )}
              {!detailBusy && detail && (
                <>
                  <div className={s.rowBetween}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 500 }}>{detail.title}</div>
                      <div className={s.sessMeta}>
                        {new Date(detail.startedAt).toLocaleString()}
                        {detail.endedAt ? ` · ${ms(Math.round((detail.endedAt - detail.startedAt) / 1000))}` : ' · in progress'}
                      </div>
                    </div>
                    <Badge mono title="Lines in this transcript">
                      {detail.lines.length} lines
                    </Badge>
                  </div>

                  {detail.lines.length === 0 && (
                    <div className={`${s.noteBox} ${s.noteBoxDashed}`}>This session recorded no speech.</div>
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
                      <div className={s.sectionLabel}>Detected scripture</div>
                      <div className={s.stack}>
                        {detail.detections.map((d) => (
                          <div key={d.id} className={s.detRow}>
                            <span
                              className={s.palDot}
                              style={{ background: d.kind === 'direct' ? 'var(--success)' : 'var(--warning)' }}
                            />
                            <span style={{ fontWeight: 500 }}>{d.ref}</span>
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
                      <div className={s.sectionLabel}>AI notes</div>
                      <div className={s.stack}>
                        {detail.notes.map((n) => (
                          <div key={n.id} className={s.detRow}>
                            <Badge mono>{n.type}</Badge>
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
        title="Delete this sermon?"
        danger
        confirmLabel="Delete"
        message={
          confirmDelete
            ? `“${confirmDelete.title}” and its ${confirmDelete.lines} transcript lines will be removed from this computer. This cannot be undone.`
            : ''
        }
        onConfirm={() => {
          if (confirmDelete) void deleteSession(confirmDelete)
        }}
        onClose={() => setConfirmDelete(null)}
      />

      {menu}
    </>
  )
}
