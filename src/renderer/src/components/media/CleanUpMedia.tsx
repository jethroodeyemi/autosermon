/**
 * Clean up media (Settings › General), as ProPresenter's Clean Up Media: the
 * files nothing uses and no list shows, moved to the Recycle Bin together.
 *
 * They are left by a picture swapped on a slide, a cue deleted in the media
 * dock, a restore. Main says which they are, and asks again as they go.
 */
import { tr, trn } from '@shared/i18n'
import React, { useEffect, useMemo, useState } from 'react'
import type { Id, MediaAsset, UnusedMedia } from '@shared/types'
import { assetSrc } from '@shared/media'
import { useStore } from '@/store'
import { Button, ConfirmDialog, Modal, Spinner, useToast } from '@/components/ui'
import { MOVE_TO_TRASH, RECYCLE_BIN } from '@/lib/trash'
import { bytes } from './shared'
import s from './media.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))


const sizeOf = (list: readonly MediaAsset[]): number => list.reduce((sum, a) => sum + a.size, 0)

export const CleanUpMediaDialog: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const media = useStore((st) => st.media)
  const { push } = useToast()
  const [found, setFound] = useState<UnusedMedia | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<Id>>(new Set())
  const [busy, setBusy] = useState(false)
  /** The Recycle Bin would not take them: asked whether to delete them for good. */
  const [refused, setRefused] = useState(false)

  useEffect(() => {
    if (!open) return
    let alive = true
    setFound(null)
    setError(null)
    window.autosermon['media:unused']().then(
      (unused) => {
        if (!alive) return
        const kept = new Set(unused.beforeRestore)
        setFound(unused)
        setPicked(new Set(unused.ids.filter((id) => !kept.has(id))))
      },
      (err: unknown) => {
        if (alive) setError(errorText(err))
      }
    )
    return () => {
      alive = false
    }
  }, [open])

  /** The largest first: what frees the most is at the top. */
  const list = useMemo(() => {
    const ids = new Set(found?.ids ?? [])
    return media.filter((a) => ids.has(a.id)).sort((a, b) => b.size - a.size)
  }, [media, found])
  const earlier = useMemo(() => new Set(found?.beforeRestore ?? []), [found])
  const chosen = list.filter((a) => picked.has(a.id))

  const pick = (id: Id, on: boolean): void =>
    setPicked((was) => {
      const next = new Set(was)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const clean = async (permanently: boolean): Promise<void> => {
    setBusy(true)
    try {
      const done = await window.autosermon['media:cleanUp'](
        chosen.map((a) => a.id),
        permanently
      )
      if (done.refused) {
        setRefused(true)
        return
      }
      push(
        'success',
        permanently
          ? trn(done.files, '{n} file ({size}) deleted.', '{n} files ({size}) deleted.', { size: bytes(done.bytes) })
          : RECYCLE_BIN
            ? trn(done.files, '{n} file ({size}) moved to the Recycle Bin.', '{n} files ({size}) moved to the Recycle Bin.', { size: bytes(done.bytes) })
            : trn(done.files, '{n} file ({size}) moved to the Trash.', '{n} files ({size}) moved to the Trash.', { size: bytes(done.bytes) })
      )
      onClose()
    } catch (err) {
      push('error', tr('Could not clean up. {reason}', { reason: errorText(err) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={tr('Clean up media')}
        width={560}
        footer={
          list.length > 0 ? (
            <>
              <Button autoFocus onClick={onClose}>
                {tr('Cancel')}
              </Button>
              <Button variant="danger" disabled={busy || chosen.length === 0} onClick={() => void clean(false)}>
                {busy ? <Spinner /> : null}
                {MOVE_TO_TRASH}
              </Button>
            </>
          ) : (
            <Button variant="primary" autoFocus onClick={onClose}>
              {tr('Done')}
            </Button>
          )
        }
      >
        {error ? (
          <p className={s.ask}>{error}</p>
        ) : !found ? (
          <Spinner />
        ) : list.length === 0 ? (
          <p className={s.ask}>{tr('No unused files')}</p>
        ) : (
          <>
            <label className={s.all}>
              <input
                type="checkbox"
                aria-label={tr('Select all')}
                checked={chosen.length === list.length}
                ref={(el) => {
                  if (el) el.indeterminate = chosen.length > 0 && chosen.length < list.length
                }}
                onChange={(e) => setPicked(e.target.checked ? new Set(list.map((a) => a.id)) : new Set())}
              />
              <span style={{ flex: 1 }}>
                {trn(list.length, '{chosen} of {n} selected', '{chosen} of {n} selected', { chosen: chosen.length })}
              </span>
              <span>{bytes(sizeOf(chosen))}</span>
            </label>
            <div className={s.list} data-unused-media={list.length}>
              {list.map((a) => (
                <label key={a.id} className={s.row} data-unused={a.id}>
                  <input type="checkbox" checked={picked.has(a.id)} onChange={(e) => pick(a.id, e.target.checked)} />
                  <span className={s.thumb}>
                    {a.thumb || a.kind === 'image' ? (
                      <img src={a.thumb ?? assetSrc(a)} alt="" loading="lazy" decoding="async" draggable={false} />
                    ) : a.kind === 'video' ? (
                      '▶'
                    ) : (
                      '♪'
                    )}
                  </span>
                  <span className={s.words}>
                    <span className={s.name} title={a.name}>
                      {a.name}
                    </span>
                    {earlier.has(a.id) && <span className={s.sub}>{tr('Used before the last restore')}</span>}
                  </span>
                  <span className={s.size}>{bytes(a.size)}</span>
                </label>
              ))}
            </div>
          </>
        )}
      </Modal>
      <ConfirmDialog
        open={refused}
        title={tr('Delete permanently?')}
        danger
        confirmLabel={tr('Delete permanently')}
        message={
          RECYCLE_BIN
            ? trn(chosen.length, "{n} file can't be moved to the Recycle Bin", "{n} files can't be moved to the Recycle Bin")
            : trn(chosen.length, "{n} file can't be moved to the Trash", "{n} files can't be moved to the Trash")
        }
        onConfirm={() => void clean(true)}
        onClose={() => setRefused(false)}
      />
    </>
  )
}
