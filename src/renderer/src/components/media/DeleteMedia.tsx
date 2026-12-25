/**
 * What Delete asks about media files: in the media dock, the media window and
 * the Audio tab.
 *
 * ProPresenter's media bin gives two answers, and so does this: Delete cue
 * takes a file off the list and leaves it to whatever uses it, and Move to
 * Recycle Bin takes the file away too. A file nothing uses has only the
 * second: kept off every list, it would be a file nobody could find again.
 */
import { tr, trn } from '@shared/i18n'
import React, { useEffect, useState } from 'react'
import type { MediaAsset, MediaDeletion, MediaUses } from '@shared/types'
import { usersText } from '@shared/media'
import { Button, ConfirmDialog, Modal, useToast } from '@/components/ui'
import { MOVE_TO_TRASH, RECYCLE_BIN } from '@/lib/trash'
import s from './media.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** One file goes by its name, several by how many. */
const goneText = (list: readonly MediaAsset[], how: MediaDeletion): string => {
  const n = list.length
  if (n === 1) {
    const { name } = list[0]!
    if (how === 'cue') return tr('{name} deleted.', { name })
    if (how === 'permanently') return tr('{name} deleted permanently.', { name })
    return RECYCLE_BIN ? tr('{name} moved to the Recycle Bin.', { name }) : tr('{name} moved to the Trash.', { name })
  }
  if (how === 'cue') return trn(n, '{n} file deleted.', '{n} files deleted.')
  if (how === 'permanently') return trn(n, '{n} file deleted permanently.', '{n} files deleted permanently.')
  return RECYCLE_BIN
    ? trn(n, '{n} file moved to the Recycle Bin.', '{n} files moved to the Recycle Bin.')
    : trn(n, '{n} file moved to the Trash.', '{n} files moved to the Trash.')
}

const refusedText = (list: readonly MediaAsset[]): string => {
  const n = list.length
  if (n === 1) {
    const { name } = list[0]!
    return RECYCLE_BIN ? tr("“{name}” can't be moved to the Recycle Bin", { name }) : tr("“{name}” can't be moved to the Trash", { name })
  }
  return RECYCLE_BIN
    ? trn(n, "{n} file can't be moved to the Recycle Bin", "{n} files can't be moved to the Recycle Bin")
    : trn(n, "{n} file can't be moved to the Trash", "{n} files can't be moved to the Trash")
}

export const DeleteMediaDialog: React.FC<{
  /** The files asked about; null while nothing is. */
  assets: readonly MediaAsset[] | null
  /** Runs before a file goes, not a cue: the Audio tab stops the track it is playing. */
  before?: (assets: readonly MediaAsset[]) => Promise<void>
  onDeleted?: () => void
  onClose: () => void
}> = ({ assets, before, onDeleted, onClose }) => {
  const { push } = useToast()
  const [asked, setAsked] = useState<{ assets: readonly MediaAsset[]; uses: MediaUses } | null>(null)
  /** Files the Recycle Bin would not take, waiting on "Delete permanently?". */
  const [refused, setRefused] = useState<readonly MediaAsset[]>([])

  // It comes up with what uses the files already in it, rather than changing under the pointer.
  const key = assets?.map((a) => a.id).join() ?? ''
  useEffect(() => {
    setAsked(null)
    if (!assets || !key) return
    let alive = true
    window.autosermon['media:uses'](assets.map((a) => a.id)).then(
      (uses) => {
        if (alive) setAsked({ assets, uses })
      },
      (err: unknown) => {
        if (!alive) return
        const reason = errorText(err)
        push(
          'error',
          assets.length === 1
            ? tr('Could not delete {name}. {reason}', { name: assets[0]!.name, reason })
            : trn(assets.length, 'Could not delete {n} file. {reason}', 'Could not delete {n} files. {reason}', { reason })
        )
        onClose()
      }
    )
    return () => {
      alive = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async (list: readonly MediaAsset[], how: MediaDeletion): Promise<void> => {
    try {
      if (how !== 'cue') await before?.(list)
      const done = await window.autosermon['media:delete'](
        list.map((a) => a.id),
        how
      )
      const left = list.filter((a) => done.refused.includes(a.id))
      const gone = list.filter((a) => !done.refused.includes(a.id))
      setRefused(left)
      if (gone.length === 0) return
      onDeleted?.()
      push('info', goneText(gone, how))
    } catch (err) {
      /*
       * Main deletes what it can and refuses only the files on the screens or
       * playing; for several, its message says whether the rest went, so it
       * is shown as it is. The deleted ones leave the list when main announces
       * the change; the kept ones stay picked, ready to delete once cleared.
       */
      push('error', list.length === 1 ? tr('Could not delete that file. {reason}', { reason: errorText(err) }) : errorText(err))
    }
  }

  const answer = (how: MediaDeletion): void => {
    if (asked) void remove(asked.assets, how)
    onClose()
  }

  const count = asked?.assets.length ?? 0
  const used = asked?.uses.used.length ?? 0
  const one = count === 1

  return (
    <>
      <Modal
        open={asked !== null}
        onClose={onClose}
        title={one ? tr('Delete “{name}”?', { name: asked!.assets[0]!.name }) : trn(count, 'Delete {n} file?', 'Delete {n} files?')}
        width={440}
        zIndex={95}
        footer={
          <>
            {/* Enter answers it, but never with a deletion. */}
            <Button autoFocus onClick={onClose}>
              {tr('Cancel')}
            </Button>
            {used > 0 && <Button onClick={() => answer('cue')}>{one ? tr('Delete cue') : tr('Delete cues')}</Button>}
            <Button variant="danger" onClick={() => answer('file')}>
              {MOVE_TO_TRASH}
            </Button>
          </>
        }
      >
        {asked && used > 0 && (
          <p className={s.ask}>
            {used === count
              ? tr('Used in {places}', { places: usersText(asked.uses.by) })
              : tr('{used} of {count} used in {places}', { used, count, places: usersText(asked.uses.by) })}
          </p>
        )}
      </Modal>
      <ConfirmDialog
        open={refused.length > 0}
        title={tr('Delete permanently?')}
        danger
        confirmLabel={tr('Delete permanently')}
        message={refusedText(refused)}
        onConfirm={() => void remove(refused, 'permanently')}
        onClose={() => setRefused([])}
      />
    </>
  )
}
