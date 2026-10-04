/**
 * The header's update button: there while a new build is on offer, until it
 * is installed.
 *
 * It only ever reflects the `update:status` the updater in `services/app.ts`
 * pushes, and it opens the What's new dialog rather than acting itself — an
 * update restarts the app, which an operator should choose with the release's
 * notes in front of them, not with one stray click in the header mid-service.
 */
import React from 'react'
import { useStore } from '@/store'
import s from './update.module.css'

export const UpdateButton: React.FC = () => {
  const update = useStore((st) => st.update)
  const setOverlay = useStore((st) => st.setOverlay)

  // A failed check has no update to come back to; a failed download does, and its button is the way back.
  const failed = update.state === 'error' && Boolean(update.version)
  if (!failed && update.state !== 'available' && update.state !== 'downloading' && update.state !== 'ready' && update.state !== 'installing') {
    return null
  }

  const label =
    failed
      ? 'Update failed'
      : update.state === 'installing'
      ? 'Restarting…'
      : update.state === 'ready'
        ? 'Restart to update'
        : update.state === 'downloading'
          ? `Downloading${typeof update.percent === 'number' ? ` ${Math.round(update.percent)}%` : '…'}`
          : update.state === 'error'
            // The dialog's own "Try again" is one click further; this is
            // the only way back to it once the button itself has gone.
            ? 'Update failed'
            : 'Update available'

  return (
    <button
      type="button"
      className={`no-drag ${s.button}`}
      title={update.state === 'error' ? 'Try again' : update.version ? `What's new in ${update.version}` : "What's new"}
      onClick={() => setOverlay({ updateOpen: true })}
    >
      <span className={s.dot} aria-hidden />
      {label}
    </button>
  )
}
