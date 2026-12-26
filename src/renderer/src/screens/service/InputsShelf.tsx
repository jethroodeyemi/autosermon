/**
 * The media dock's Video inputs: the cameras and capture cards of Settings →
 * Inputs, live, as ProPresenter's media bin has them. A click puts one on the
 * video input layer, beneath the media; Clear video input, or Clear, takes it
 * down.
 */
import { tr } from '@shared/i18n'
import { folded } from '@shared/words'
import React, { useMemo } from 'react'
import { useStore } from '@/store'
import { Button, cx, useMenu, useToast } from '@/components/ui'
import { LiveInput, VideoInputs } from '@/components/slide/LiveInput'
import s from './mediaBin.module.css'

export const InputsShelf: React.FC<{ nav: React.ReactNode; filter: string }> = ({ nav, filter }) => {
  const video = useStore((st) => st.settings?.inputs?.video)
  const up = useStore((st) => st.program.videoInput?.inputId ?? null)
  const setSettingsPage = useStore((st) => st.setSettingsPage)
  const { push } = useToast()
  const { menu, openAt } = useMenu()
  const live = useMemo(() => ({ inputs: video ?? [], live: true, showMissing: true }), [video])
  const q = folded(filter.trim())
  const all = video ?? []
  const shown = all.filter((v) => !q || folded(v.name).includes(q))

  const show = (id: string): void => {
    void window.autosermon['program:showVideoInput'](id).catch((err: unknown) =>
      push('error', tr('Could not show it. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    )
  }

  return (
    <>
      <div className={s.binHead}>{nav}</div>
      {shown.length === 0 ? (
        <div className={s.dockEmpty}>
          <div>
            <p className={s.dockEmptyText}>{all.length === 0 ? tr('No video inputs yet') : tr('Nothing matches “{text}”', { text: filter.trim() })}</p>
            {all.length === 0 && (
              <Button size="xs" onClick={() => setSettingsPage('inputs')}>
                {tr('Settings → Inputs')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <VideoInputs.Provider value={live}>
          <div className={cx(s.dockGrid, s.stockGrid)} role="listbox" aria-label={tr('Video inputs')} data-inputs-shelf="">
            {shown.map((v) => (
              <button
                key={v.id}
                type="button"
                role="option"
                aria-selected={up === v.id}
                className={cx(s.dockCell, s.stockCell)}
                data-video-input-tile={v.id}
                title={tr('Show {name}', { name: v.name })}
                onClick={() => show(v.id)}
                onContextMenu={(e) =>
                  openAt(e, [
                    { label: tr('Show'), onSelect: () => show(v.id) },
                    { label: tr('Clear video input'), disabled: up === null, onSelect: () => void window.autosermon['program:clearVideoInput']() },
                    { sep: true },
                    { label: tr('Settings → Inputs…'), onSelect: () => setSettingsPage('inputs') }
                  ])
                }
              >
                <span className={s.dockThumb} style={{ containerType: 'size' } as React.CSSProperties}>
                  <LiveInput inputId={v.id} fit="cover" />
                  {up === v.id && <span className={s.stockDuration}>{tr('LIVE')}</span>}
                </span>
                <span className={s.dockName}>{v.name}</span>
              </button>
            ))}
          </div>
        </VideoInputs.Provider>
      )}
      {menu}
    </>
  )
}
