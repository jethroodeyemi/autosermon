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

  if (update.state !== 'available' && update.state !== 'downloading' && update.state !== 'ready') return null

  const version = update.version ? ` ${update.version}` : ''
  const label =
    update.state === 'ready'
      ? 'Restart to update'
      : update.state === 'downloading'
        ? `Downloading${typeof update.percent === 'number' ? ` ${Math.round(update.percent)}%` : '…'}`
        : 'Update available'

  return (
    <button
      type="button"
      className={`no-drag ${s.button}`}
      title={`AutoSermon${version} — see what's new`}
      onClick={() => setOverlay({ updateOpen: true })}
    >
      <span className={s.dot} aria-hidden />
      {label}
    </button>
  )
}
