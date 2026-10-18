/**
 * The Stream page's multiview.
 *
 * With this computer as the switcher it is built here: Preview and Program
 * big on top — Program with the overlay screen's layers over it, as the
 * stream has it — and every source below. With an ATEM it is the switcher's
 * own multiview, from its USB webcam or a capture card, with each window
 * clickable over the picture; without one, a grid of its inputs.
 *
 * Click a source to put it on Preview; double-click to cut it to air.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Output, StreamSettings, StreamSourceKey, StreamState } from '@shared/types'
import { isStageOutput } from '@shared/stage'
import { multiviewTiles } from '@shared/atem-multiview'
import { useShallow } from 'zustand/react/shallow'
import { ProgramView } from '@/components/slide/ProgramView'
import { SilentMedia } from '@/components/slide/MediaFrame'
import { useAssetResolver } from '@/lib/assets'
import { useStore } from '@/store'
import { cx } from '@/components/ui'
import { feedKey } from '@/stream/feeds'
import type { FeedState } from './useFeeds'
import css from './stream.module.css'

/** The width an element is drawn at, as it changes. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

const Video: React.FC<{ stream: MediaStream }> = ({ stream }) => {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.srcObject = stream
    void v.play().catch(() => undefined)
  }, [stream])
  return <video ref={ref} muted playsInline />
}

const FeedView: React.FC<{ feed: FeedState | undefined }> = ({ feed }) => {
  if (!feed) return <div className={css.tileState}>Opening…</div>
  if ('error' in feed) return <div className={css.tileState}>{feed.error === 'missing' ? 'Not plugged in' : 'Cannot open'}</div>
  return <Video stream={feed.stream} />
}

/**
 * What the program paints with, from the store, for the slides and the
 * overlay: the timer by the fields a slide shows, so a picture is drawn again
 * when the clock it shows changes, not whenever the timer's state is sent.
 */
const useProgramLooks = (): Omit<React.ComponentProps<typeof ProgramView>, 'width' | 'output'> => {
  const program = useStore((s) => s.program)
  const layouts = useStore((s) => s.layouts)
  const themes = useStore((s) => s.themes)
  const timer = useStore(
    useShallow((s) => ({ remaining: s.timer.remaining, running: s.timer.running, name: s.timer.currentSessionName, hidden: s.timer.hidden }))
  )
  const resolveAsset = useAssetResolver()
  return {
    state: program,
    layouts,
    themes,
    timerSeconds: timer.remaining,
    timerActive: timer.running,
    timerLabel: timer.name ?? undefined,
    timerHidden: timer.hidden,
    resolveAsset
  }
}

/**
 * One source's picture: a camera, or the slides as the main screen shows them.
 *
 * Silent: a clip with sound plays it from the audience's screens alone, not
 * again from each picture of it here (MediaFrame's SilentMedia), and it keeps
 * its transitions, which a preview would cut. Drawn again only when what it
 * shows changes, not with each change to the stream's state.
 */
const SourcePicture = React.memo(function SourcePicture({
  source,
  settings,
  feeds,
  width,
  overlay
}: {
  source: StreamSourceKey
  settings: StreamSettings
  feeds: Map<string, FeedState>
  width: number
  overlay?: Output | null
}) {
  const looks = useProgramLooks()
  const outputs = looks.state.outputs
  const slides =
    outputs.find((o) => !isStageOutput(o) && o.enabled && o.id !== settings.overlayOutputId) ?? outputs.find((o) => !isStageOutput(o)) ?? null
  const camera = settings.cameras.find((c) => `cam:${c.id}` === source)
  // The same object while the overlay screen is unchanged: made anew each time, it drew the overlay again with every tick of the timer.
  const clearOverlay = useMemo(() => (overlay ? { ...overlay, background: 'transparent' } : null), [overlay])
  return (
    <SilentMedia.Provider value>
      {source === 'slides' ? (
        width > 0 && <ProgramView {...looks} width={width} output={slides} />
      ) : camera ? (
        <FeedView feed={feeds.get(feedKey(camera.device, camera.deviceIndex ?? 0))} />
      ) : (
        <div className={css.tileState}>No signal</div>
      )}
      {clearOverlay && width > 0 && (
        <div className={css.overlayLayer}>
          <ProgramView {...looks} width={width} output={clearOverlay} />
        </div>
      )}
    </SilentMedia.Provider>
  )
})

const SignalBadges: React.FC<{ signal: StreamState['auto']['signals'][string] | undefined }> = ({ signal }) =>
  signal ? (
    <div className={css.tileSignal}>
      {signal.people !== null && (
        <span title="People">
          <svg width="8" height="9" viewBox="0 0 8 9" aria-hidden="true" style={{ marginRight: 2, verticalAlign: -1 }}>
            <circle cx="4" cy="2" r="2" fill="currentColor" />
            <path d="M0 9c0-2.5 1.8-4 4-4s4 1.5 4 4z" fill="currentColor" />
          </svg>
          {signal.people}
        </span>
      )}
      <span title="Movement">{Math.round(signal.motion * 100)}%</span>
    </div>
  ) : null

/* ---------------------------------------------------------- this computer */

export const AppMultiview: React.FC<{
  state: StreamState
  settings: StreamSettings
  feeds: Map<string, FeedState>
  onPreview: (s: StreamSourceKey) => void
  onProgram: (s: StreamSourceKey) => void
}> = ({ state, settings, feeds, onPreview, onProgram }) => {
  const [monRef, monWidth] = useWidth<HTMLDivElement>()
  const [tileRef, tileWidth] = useWidth<HTMLDivElement>()
  const outputs = useStore((s) => s.program.outputs)
  const overlay = outputs.find((o) => o.id === settings.overlayOutputId && !isStageOutput(o)) ?? null
  const half = Math.max(0, (monWidth - 8) / 2)
  return (
    <div className={css.multiview}>
      <div className={css.monitors} ref={monRef}>
        <div
          className={cx(css.tile, css.tilePreview)}
          data-monitor="preview"
          title={state.preview ? 'Double-click to cut to air' : undefined}
          onDoubleClick={() => state.preview && onProgram(state.preview)}
        >
          {state.preview && <SourcePicture source={state.preview} settings={settings} feeds={feeds} width={half} />}
          <span className={cx(css.monitorTitle, css.monitorTitlePreview)}>PREVIEW</span>
        </div>
        <div className={cx(css.tile, css.tileProgram)} data-monitor="program">
          {state.program && (
            <SourcePicture
              source={state.program}
              settings={settings}
              feeds={feeds}
              width={half}
              overlay={state.overlay && state.program !== 'slides' ? overlay : null}
            />
          )}
          <span className={cx(css.monitorTitle, css.monitorTitleProgram)}>PROGRAM</span>
        </div>
      </div>
      <div className={css.sources}>
        {state.sources.map((src, i) => (
          <div
            key={src.key}
            ref={i === 0 ? tileRef : undefined}
            className={cx(css.tile, src.key === state.program && css.tileProgram, src.key === state.preview && css.tilePreview)}
            data-source={src.key}
            title={`${src.name}: click for Preview, double-click to cut to air`}
            onClick={() => onPreview(src.key)}
            onDoubleClick={() => onProgram(src.key)}
          >
            <SourcePicture source={src.key} settings={settings} feeds={feeds} width={tileWidth} />
            <SignalBadges signal={state.auto.signals[src.key]} />
            <span className={css.tileLabel}>{src.name}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- ATEM */

export const AtemMultiview: React.FC<{
  state: StreamState
  feed: FeedState | undefined
  hasDevice: boolean
  onPreview: (s: StreamSourceKey) => void
  onProgram: (s: StreamSourceKey) => void
}> = ({ state, feed, hasDevice, onPreview, onProgram }) => {
  const atem = state.atem
  const mv = atem.multiview
  const names = new Map(atem.inputs.map((i) => [i.id, i]))
  // The switcher's own multiview, its windows clickable over it.
  if (hasDevice && mv && feed && 'stream' in feed) {
    const tiles = multiviewTiles(mv.windowCount, mv.layout, mv.swapped)
    return (
      <div className={css.multiview}>
        <div className={css.mvFrame} data-multiview="">
          <Video stream={feed.stream} />
          {tiles.map((t) => {
            const source = mv.windows.find((w) => w.index === t.window)?.source
            const input = source === undefined ? undefined : names.get(source)
            if (!input) return null
            const key = `atem:${input.id}`
            return (
              <button
                key={t.window}
                type="button"
                data-window={t.window}
                data-source={key}
                className={cx(css.mvWindow, key === state.program && css.mvWindowProgram, key === state.preview && css.mvWindowPreview)}
                style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%`, width: `${t.w * 100}%`, height: `${t.h * 100}%` }}
                title={`${input.long}: click for Preview, double-click to cut to air`}
                onClick={() => onPreview(key)}
                onDoubleClick={() => onProgram(key)}
              />
            )
          })}
        </div>
      </div>
    )
  }
  // No multiview picture: the inputs as tiles, with their tally.
  return (
    <div className={css.multiview}>
      <div className={css.sources}>
        {state.sources.map((src) => (
          <div
            key={src.key}
            className={cx(css.tile, src.key === state.program && css.tileProgram, src.key === state.preview && css.tilePreview)}
            data-source={src.key}
            onClick={() => onPreview(src.key)}
            onDoubleClick={() => onProgram(src.key)}
          >
            <div className={css.tileState}>{src.name}</div>
            <SignalBadges signal={state.auto.signals[src.key]} />
            <span className={css.tileLabel}>{names.get(Number(src.key.slice(5)))?.short ?? src.name}</span>
          </div>
        ))}
      </div>
      {hasDevice && feed && 'error' in feed && <p className={css.muted}>The multiview’s capture device is {feed.error === 'missing' ? 'not plugged in' : 'not answering'}.</p>}
    </div>
  )
}
