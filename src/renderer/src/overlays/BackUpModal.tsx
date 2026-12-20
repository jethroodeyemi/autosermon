/**
 * File → Back Up…: the library and settings in one file, and whether the
 * media files go in with them.
 *
 * The media is most of a backup: hours of video make one of gigabytes. Moving
 * changes to a computer that already has the same media needs none of it.
 * Left out, the backup still lists every file, and a restore names any the
 * computer it lands on does not have. The switch starts on each time: a
 * backup to keep holds everything.
 */
import React, { useEffect, useState } from 'react'
import { useStore } from '@/store'
import { Button, Modal, Toggle } from '@/components/ui'
import { bytes } from '@/lib/format'
import s from './overlays.module.css'

export const BackUpModal: React.FC = () => {
  const open = useStore((st) => st.backupOpen)
  const setOverlay = useStore((st) => st.setOverlay)
  const media = useStore((st) => st.media)
  const [withMedia, setWithMedia] = useState(true)

  useEffect(() => {
    if (open) setWithMedia(true)
  }, [open])

  const close = (): void => setOverlay({ backupOpen: false })
  const total = media.reduce((sum, asset) => sum + (asset.size || 0), 0)

  const run = (): void => {
    close()
    // The save dialog and the toasts after it are the main process's.
    void window.autosermon['doc:backup']({ media: withMedia })
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Back Up"
      width={420}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={run}>
            Back Up…
          </Button>
        </>
      }
    >
      <div className={s.stack}>
        <label className={s.backupRow}>
          <Toggle checked={withMedia} onChange={setWithMedia} aria-label="Include media files" />
          <span className={s.backupLabel}>Include media files</span>
          <span className={s.backupSize}>
            {media.length} {media.length === 1 ? 'file' : 'files'} · {bytes(total)}
          </span>
        </label>
        <p className={s.quickTimerNote}>Turn off when the other computer already has the same media.</p>
      </div>
    </Modal>
  )
}
