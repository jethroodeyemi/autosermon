/**
 * The strip above the header that appears when a new build is waiting.
 *
 * The updater in `services/app.ts` pushes `update:status`; this only ever
 * reflects that state. Downloading and installing are one click each, and the
 * banner stays dismissed per version so it cannot nag between releases.
 */
import React from 'react'
import { useStore } from '@/store'
import { Button, Spinner } from '@/components/ui'
import s from './updateBanner.module.css'

export const UpdateBanner: React.FC = () => {
  const update = useStore((st) => st.update)
  const dismissed = useStore((st) => st.updateDismissed)
  const dismissUpdate = useStore((st) => st.dismissUpdate)

  const version = update.version ?? 'unknown'
  const showFor: Array<typeof update.state> = ['available', 'downloading', 'ready']
  if (!showFor.includes(update.state)) return null
  if (dismissed === version) return null

  const download = (): void => {
    void window.autosermon['app:downloadUpdate']()
  }
  const install = (): void => {
    void window.autosermon['app:installUpdate']()
  }

  return (
    <div className={s.bar} role="status" aria-live="polite">
      {update.state === 'downloading' ? (
        <>
          <Spinner />
          <span className={s.text}>
            Downloading AutoSermon {version}
            {typeof update.percent === 'number' && (
              <span className={s.pct}> · {Math.round(update.percent)}%</span>
            )}
          </span>
          <span className={s.track} aria-hidden>
            <span className={s.fill} style={{ width: `${Math.max(2, Math.round(update.percent ?? 0))}%` }} />
          </span>
        </>
      ) : (
        <>
          <span className={s.dot} aria-hidden />
          <span className={s.text}>
            {update.state === 'ready'
              ? `AutoSermon ${version} is ready to install.`
              : `AutoSermon ${version} is available.`}
          </span>
          <Button
            size="sm"
            variant="primary"
            title={
              update.state === 'ready'
                ? 'Restart and install the update'
                : 'Download this update in the background'
            }
            onClick={update.state === 'ready' ? install : download}
          >
            {update.state === 'ready' ? 'Restart and install' : 'Download update'}
          </Button>
        </>
      )}
      <button
        type="button"
        className={s.close}
        title="Hide until the next release"
        aria-label="Hide this update notice"
        onClick={dismissUpdate}
      >
        ×
      </button>
    </div>
  )
}
