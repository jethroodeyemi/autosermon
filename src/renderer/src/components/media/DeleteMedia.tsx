/**
 * What Delete asks about media files: in the media dock, the media window and
 * the Audio tab.
 *
 * ProPresenter's media bin gives two answers, and so does this: Delete cue
 * takes a file off the list and leaves it to whatever uses it, and Move to
 * Recycle Bin takes the file away too. A file nothing uses has only the
 * second: kept off every list, it would be a file nobody could find again.
 */
import React, { useEffect, useState } from 'react'
import type { MediaAsset, MediaDeletion, MediaUses } from '@shared/types'
import { usersText } from '@shared/media'
import { Button, ConfirmDialog, Modal, useToast } from '@/components/ui'
import { TRASH } from '@/lib/trash'
import s from './media.module.css'

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const files = (list: readonly MediaAsset[]): string => (list.length === 1 ? list[0]!.name : `${list.length} files`)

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
        push('error', `Could not delete ${files(assets)}. ${errorText(err)}`)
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
      push('info', `${files(gone)} ${how === 'file' ? `moved to the ${TRASH}` : how === 'cue' ? 'deleted' : 'deleted permanently'}.`)
    } catch (err) {
      /*
       * Main deletes what it can and refuses only the files on the screens or
       * playing; for several, its message says whether the rest went, so it
       * is shown as it is. The deleted ones leave the list when main announces
       * the change; the kept ones stay picked, ready to delete once cleared.
       */
      push('error', list.length === 1 ? `Could not delete that file. ${errorText(err)}` : errorText(err))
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
        title={one ? `Delete “${asked!.assets[0]!.name}”?` : `Delete ${count} files?`}
        width={440}
        zIndex={95}
        footer={
          <>
            {/* Enter answers it, but never with a deletion. */}
            <Button autoFocus onClick={onClose}>
              Cancel
            </Button>
            {used > 0 && <Button onClick={() => answer('cue')}>{one ? 'Delete cue' : 'Delete cues'}</Button>}
            <Button variant="danger" onClick={() => answer('file')}>
              Move to {TRASH}
            </Button>
          </>
        }
      >
        {asked && used > 0 && (
          <p className={s.ask}>
            {used === count ? 'Used' : `${used} of ${count} used`} in {usersText(asked.uses.by)}
          </p>
        )}
      </Modal>
      <ConfirmDialog
        open={refused.length > 0}
        title="Delete permanently?"
        danger
        confirmLabel="Delete permanently"
        message={`${refused.length === 1 ? `“${refused[0]!.name}”` : `${refused.length} files`} can't be moved to the ${TRASH}`}
        onConfirm={() => void remove(refused, 'permanently')}
        onClose={() => setRefused([])}
      />
    </>
  )
}
