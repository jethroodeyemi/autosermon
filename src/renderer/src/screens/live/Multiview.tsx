/**
 * The Live page's multiview: Preview and Program side by side, and every
 * source below them.
 *
 * With this computer as the switcher it is drawn here, from the same numbers
 * as the picture that goes out (live/Composite). With an ATEM it is the
 * switcher's own multiview, from its USB webcam or a capture card, with each
 * window clickable over the picture; without one it is laid out as this
 * computer's, with the sources' names, and the program's picture where a
 * device brings that.
 *
 * Click a source to put it on Preview; double-click to cut it to air.
 */
import { tr } from '@shared/i18n'
import React from 'react'
import type { StreamState } from '@shared/types'
import type { SwitcherView } from '@shared/switcher'
import { multiviewTiles } from '@shared/atem-multiview'
import { cx } from '@/components/ui'
import { useBox } from '@/live/Composite'
import { DeviceVideo, Windows } from '@/live/Windows'
import type { Feed } from '@/stream/feeds'
import { Meter } from './levels'
import { useLive } from './live'
import css from './live.module.css'

const RATIO = 9 / 16

const People: React.FC<{ signal: StreamState['auto']['signals'][string] | undefined }> = ({ signal }) =>
  signal ? (
    <span className={css.signal}>
      {signal.people !== null && (
        <span title={tr('People')}>
          <svg width="8" height="9" viewBox="0 0 8 9" aria-hidden>
            <circle cx="4" cy="2" r="2" fill="currentColor" />
            <path d="M0 9c0-2.5 1.8-4 4-4s4 1.5 4 4z" fill="currentColor" />
          </svg>
          {signal.people}
        </span>
      )}
      <span title={tr('Movement')}>{Math.round(signal.motion * 100)}%</span>
    </span>
  ) : null

/** The switcher's own multiview, its windows clickable over the picture. */
const AtemMultiview: React.FC<{ stream: MediaStream; of: NonNullable<SwitcherView['multiview']> }> = ({ stream, of }) => {
  const { view, act } = useLive()
  const [ref, box] = useBox<HTMLDivElement>()
  const byKey = new Map(view.sources.map((s) => [s.key, s]))
  return (
    <div ref={ref} className={css.multiview}>
      <div className={css.whole} style={{ width: Math.min(box.width, box.height / RATIO) }} data-multiview="">
        <DeviceVideo stream={stream} fit="fill" />
        {multiviewTiles(of.windowCount, of.layout, of.swapped).map((t) => {
          const source = byKey.get(of.windows.find((w) => w.index === t.window)?.source ?? '')
          if (!source) return null
          return (
            <button
              key={t.window}
              type="button"
              data-window={t.window}
              data-source={source.key}
              className={cx(css.window, source.key === view.program ? css.onProgram : source.key === view.preview && css.onPreview)}
              style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%`, width: `${t.w * 100}%`, height: `${t.h * 100}%` }}
              title={tr('{source}: click for Preview, double-click to cut to air', { source: source.long })}
              onClick={() => act({ kind: 'preview', source: source.key })}
              onDoubleClick={() => act({ kind: 'program', source: source.key })}
            />
          )
        })}
      </div>
    </div>
  )
}

export const Multiview: React.FC<{ feeds: ReadonlyMap<string, Feed> }> = ({ feeds }) => {
  const { view, act, state } = useLive()
  const stream = feeds.get('multiview')?.stream
  if (view.kind === 'atem' && view.multiview && stream) return <AtemMultiview stream={stream} of={view.multiview} />
  return (
    <Windows
      view={view}
      act={act}
      program={feeds.get('program')?.stream}
      className={css.multiview}
      over={(source) => {
        if (!source) return <Meter channel={null} upright className={css.monitorMeter} />
        const channel = view.audio?.channels.find((c) => c.source === source.key && c.mix !== 'off')
        return (
          <>
            <People signal={state.auto.signals[source.key]} />
            {channel && <Meter channel={channel.id} upright className={css.tileMeter} />}
          </>
        )
      }}
    />
  )
}
