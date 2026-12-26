/**
 * A switcher's multiview, drawn here: Preview and Program side by side, and
 * every source below them. The Live page's, where a click switches, and a
 * Live screen's (Settings → Outputs), which only shows.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useRef } from 'react'
import type { SwitcherCommand, SwitcherSource, SwitcherView } from '@shared/switcher'
import { onAirShares } from '@shared/switcher-picture'
import { SilentMedia } from '@/components/slide/MediaFrame'
import { cx } from '@/components/ui'
import { nameOf } from '@/screens/live/live'
import { Composite, Source, useBox } from './Composite'
import css from './windows.module.css'

const GAP = 4
const RATIO = 9 / 16

/**
 * The widest the pictures can be in a box: two on top, `count` below them in
 * as many rows as makes them biggest. Another row that costs the two next to
 * nothing is taken, for bigger windows below: on a whole screen that is an
 * ATEM's own arrangement, two over two rows of four.
 */
const arrange = (width: number, height: number, count: number): { width: number; columns: number } => {
  let best = { width: 0, columns: Math.max(1, count) }
  for (let rows = 1; rows <= 3; rows++) {
    const columns = Math.max(4, Math.ceil(count / rows))
    const gaps = GAP * (count > 0 ? rows : 0)
    const w = Math.min(width, (height - gaps) / (RATIO * (0.5 + (count > 0 ? rows / columns : 0))))
    if (w > best.width + 1 || (columns < best.columns && w > best.width * 0.97)) best = { width: Math.floor(w), columns }
    if (count === 0) break
  }
  return best
}

/** The sources with a picture of their own: colours and black are not worth a window. */
const shownSources = (view: SwitcherView): SwitcherSource[] =>
  view.sources.filter((s) => s.kind === 'input' || s.kind === 'slides' || s.kind === 'media' || s.kind === 'super')

/** What a capture device brings in, filling its box. */
export const DeviceVideo: React.FC<{ stream: MediaStream; fit?: 'cover' | 'fill' }> = ({ stream, fit = 'cover' }) => {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.srcObject = stream
    void v.play().catch(() => undefined)
  }, [stream])
  return <video ref={ref} muted playsInline style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: fit }} />
}

export interface WindowsProps {
  view: SwitcherView
  /** An ATEM's program, from its capture device. */
  program?: MediaStream | null
  /** On the operator's page: a click puts a source on Preview, a double-click cuts it to air. */
  act?: (command: SwitcherCommand) => void
  /** What lies over a source's window there, or over Program's (null). */
  over?: (source: SwitcherSource | null) => React.ReactNode
  /** Its box, where that is not all there is. */
  className?: string
}

const Monitor: React.FC<WindowsProps & { of: 'preview' | 'program' }> = ({ view, of, program, act, over }) => {
  const [ref, box] = useBox<HTMLDivElement>()
  const source = view[of]
  return (
    <div
      className={cx(css.monitor, of === 'program' ? css.onProgram : css.onPreview)}
      data-monitor={of}
      data-source={source ?? ''}
      onDoubleClick={act && of === 'preview' && source ? () => act({ kind: 'program', source }) : undefined}
    >
      <div ref={ref} className={css.picture}>
        {view.kind === 'app' ? (
          box.width > 0 && <Composite view={view} of={of} width={box.width} height={box.height} keep="cameras" />
        ) : of === 'program' && program ? (
          <DeviceVideo stream={program} />
        ) : (
          source && <span className={css.said}>{nameOf(view, source)}</span>
        )}
      </div>
      {of === 'program' && over?.(null)}
      <span className={css.label}>{of === 'program' ? tr('Program') : tr('Preview')}</span>
    </div>
  )
}

const Tile: React.FC<WindowsProps & { source: SwitcherSource; onAir: boolean }> = ({ view, source, onAir, act, over }) => {
  const [ref, box] = useBox<HTMLDivElement>()
  const own = view.kind === 'app'
  return (
    <div
      className={cx(css.tile, act && css.clickable, onAir ? css.onProgram : view.preview === source.key && css.onPreview)}
      data-source={source.key}
      title={act ? tr('{source}: click for Preview, double-click to cut to air', { source: source.long }) : undefined}
      onClick={act && (() => act({ kind: 'preview', source: source.key }))}
      onDoubleClick={act && (() => act({ kind: 'program', source: source.key }))}
    >
      <div ref={ref} className={css.picture}>
        {own && box.width > 0 && (
          <SilentMedia.Provider value>
            <Source view={view} source={source.key} width={box.width} height={box.height} />
          </SilentMedia.Provider>
        )}
        {!own && <span className={css.said}>{source.long}</span>}
      </div>
      {over?.(source)}
      {own && <span className={css.label}>{source.long}</span>}
    </div>
  )
}

export const Windows: React.FC<WindowsProps> = (props) => {
  const { view, className } = props
  const [ref, box] = useBox<HTMLDivElement>()
  const sources = shownSources(view)
  const { width, columns } = arrange(box.width, box.height, sources.length)
  const shares = onAirShares(view, Date.now())
  return (
    <div ref={ref} className={className ?? css.fill}>
      {width > 0 && (
        <div className={css.windows} style={{ width, gap: GAP }}>
          <div className={css.monitors} style={{ gap: GAP }}>
            <Monitor {...props} of="preview" />
            <Monitor {...props} of="program" />
          </div>
          <div className={css.tiles} style={{ gap: GAP, gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
            {sources.map((s) => (
              <Tile key={s.key} {...props} source={s} onAir={(shares[s.key] ?? 0) > 0} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
