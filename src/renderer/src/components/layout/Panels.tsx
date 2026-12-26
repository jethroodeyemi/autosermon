/**
 * Resizable panel groups.
 *
 * Every multi-pane screen in AutoSermon uses these instead of a fixed
 * grid-template so operators can size the sidebar, stage and inspector to
 * their booth. Sizes are stored per group id and persisted to settings, so a
 * layout survives restarts.
 *
 * Sizes are kept in pixels for fixed-ish side panels and expressed through
 * `flex` for the stage, which means the stage absorbs window resizes while
 * the sidebars keep the width the operator chose.
 */
import { appLanguage, tr } from '@shared/i18n'
import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import s from './panels.module.css'
import { cx } from '../ui'

export interface PanelSpec {
  /** Stable key inside the group; also the persistence key. */
  id: string
  /** Starting size in px. Ignored when `flex` is true. */
  defaultSize?: number
  /**
   * On the flex panel, the least it keeps: the other panels stop growing
   * there, and give way when the window is too small for both.
   */
  minSize?: number
  maxSize?: number
  /** The flexible pane. Exactly one panel per group should set this. */
  flex?: boolean
  /** Hidden panels are skipped, along with their adjacent handle. */
  hidden?: boolean
}

interface PanelGroupProps {
  /** Persistence key, e.g. "service" or "editor". */
  id: string
  direction?: 'horizontal' | 'vertical'
  panels: PanelSpec[]
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
  /** Called with the pixel sizes of the non-flex panels whenever they settle. */
  onSizes?: (sizes: Record<string, number>) => void
  /** The sizes settings hold, by panel: the ones it opens at, and follows when they change there. */
  initialSizes?: Record<string, number>
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** The sizes settings hold for these panels, within each one's bounds. */
const savedSizes = (panels: PanelSpec[], saved: Record<string, number> | undefined): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const p of panels) {
    const size = p.flex ? undefined : saved?.[p.id]
    if (typeof size === 'number') out[p.id] = clamp(size, p.minSize ?? 120, p.maxSize ?? 900)
  }
  return out
}

/**
 * `children` must contain exactly one node per non-hidden panel, in the same
 * order as `panels`.
 */
export const PanelGroup: React.FC<PanelGroupProps> = ({
  id,
  direction = 'horizontal',
  panels,
  children,
  className,
  style,
  onSizes,
  initialSizes
}) => {
  const horizontal = direction === 'horizontal'
  const visible = panels.filter((p) => !p.hidden)

  const [sizes, setSizes] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {}
    for (const p of panels) if (!p.flex) out[p.id] = p.defaultSize ?? 260
    return { ...out, ...savedSizes(panels, initialSizes) }
  })
  /*
   * The sizes as last set, drawn yet or not, which is what the handlers work
   * from and save. They used to be read, and saved, inside a setSizes updater.
   * React can run those while it draws: a handle let go of right after its
   * last move saved in the middle of the drawing, which started it again, and
   * the screen was drawn fifty times over before React stopped it with
   * "Maximum update depth exceeded".
   */
  const latest = useRef(sizes)
  const resize = (next: Record<string, number>): void => {
    latest.current = next
    setSizes(next)
  }

  /*
   * The sizes in settings are followed: taken when they load, and again when
   * one of them changes there. The Presentation screen stays built behind the
   * others and used to take them once, so a column or the media dock resized
   * on the Bible screen was still its old size here. Taken as the group is
   * drawn rather than after, so nothing moves once it is on screen.
   */
  const savedKey = panels.map((p) => (p.flex ? '' : (initialSizes?.[p.id] ?? ''))).join()
  const [taken, setTaken] = useState(savedKey)
  if (savedKey !== taken) {
    setTaken(savedKey)
    resize({ ...latest.current, ...savedSizes(panels, initialSizes) })
  }

  const containerRef = useRef<HTMLDivElement>(null)
  const flexPanel = visible.find((p) => p.flex)
  const shownSize = (panelId: string): number | null => {
    const el = containerRef.current?.querySelector<HTMLElement>(`:scope > [data-panel="${panelId}"]`)
    return el ? (horizontal ? el.offsetWidth : el.offsetHeight) : null
  }
  /**
   * The most a panel may grow to now: no more than the flex panel can give
   * up above its own minimum. Without one the flex panel was pressed to
   * nothing, and its header ran under the panel being dragged.
   */
  const roomFor = (current: number): number => {
    const flexMin = flexPanel?.minSize
    const flexSize = flexPanel ? shownSize(flexPanel.id) : null
    if (flexMin === undefined || flexSize === null) return Infinity
    return current + Math.max(0, flexSize - flexMin)
  }
  /** Where a resize starts from: the size on screen, which a small window can hold under the size kept. */
  const startOf = (panelId: string): number => {
    const kept = latest.current[panelId] ?? 260
    const shown = flexPanel?.minSize === undefined ? null : shownSize(panelId)
    return shown === null ? kept : Math.min(kept, shown)
  }
  const drag = useRef<{ panelId: string; start: number; startSize: number; sign: 1 | -1; room: number } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)

  const onPointerMove = useCallback((e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const pos = horizontal ? e.clientX : e.clientY
    const delta = (pos - d.start) * d.sign
    const spec = panels.find((p) => p.id === d.panelId)
    const min = spec?.minSize ?? 120
    const next = clamp(d.startSize + delta, min, Math.max(min, Math.min(spec?.maxSize ?? 900, d.room)))
    if (latest.current[d.panelId] !== next) resize({ ...latest.current, [d.panelId]: next })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [horizontal, panels])

  const endDrag = useCallback(() => {
    if (!drag.current) return
    drag.current = null
    setDragging(null)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    onSizes?.(latest.current)
  }, [onSizes])

  useEffect(() => {
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', endDrag)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', endDrag)
      window.removeEventListener('pointercancel', endDrag)
    }
  }, [onPointerMove, endDrag])

  const startDrag = (panelId: string, sign: 1 | -1) => (e: React.PointerEvent) => {
    e.preventDefault()
    const startSize = startOf(panelId)
    drag.current = {
      panelId,
      start: horizontal ? e.clientX : e.clientY,
      startSize,
      sign,
      room: roomFor(startSize)
    }
    setDragging(panelId)
    document.body.style.cursor = horizontal ? 'col-resize' : 'row-resize'
    document.body.style.userSelect = 'none'
  }

  /** Double-click a handle to restore that panel's default width. */
  const resetPanel = (panelId: string) => () => {
    const spec = panels.find((p) => p.id === panelId)
    if (!spec?.defaultSize) return
    resize({ ...latest.current, [panelId]: spec.defaultSize })
    onSizes?.(latest.current)
  }

  /** Keyboard resize for accessibility: arrows nudge, Home resets. */
  const onHandleKey = (panelId: string, sign: 1 | -1) => (e: React.KeyboardEvent) => {
    const spec = panels.find((p) => p.id === panelId)
    const step = e.shiftKey ? 40 : 10
    const dec = horizontal ? 'ArrowLeft' : 'ArrowUp'
    const inc = horizontal ? 'ArrowRight' : 'ArrowDown'
    if (e.key !== dec && e.key !== inc && e.key !== 'Home') return
    e.preventDefault()
    const cur = latest.current[panelId] === undefined ? (spec?.defaultSize ?? 260) : startOf(panelId)
    const raw =
      e.key === 'Home'
        ? spec?.defaultSize ?? 260
        : cur + (e.key === inc ? step : -step) * sign
    const min = spec?.minSize ?? 120
    resize({ ...latest.current, [panelId]: clamp(raw, min, Math.max(min, Math.min(spec?.maxSize ?? 900, roomFor(cur)))) })
    onSizes?.(latest.current)
  }

  const nodes = React.Children.toArray(children)

  return (
    <div
      ref={containerRef}
      className={cx(s.group, horizontal ? s.horizontal : s.vertical, className)}
      style={style}
      data-panel-group={id}
    >
      {visible.map((p, i) => {
        const child = nodes[i]
        const isLast = i === visible.length - 1
        // The handle belongs to whichever neighbouring panel is resizable.
        const nextPanel = visible[i + 1]
        const handleTarget = !p.flex ? { id: p.id, sign: 1 as const } : nextPanel && !nextPanel.flex ? { id: nextPanel.id, sign: -1 as const } : null

        return (
          <React.Fragment key={p.id}>
            <div
              className={cx(s.panel, p.flex && s.panelFlex)}
              style={
                p.flex
                  ? p.minSize === undefined
                    ? undefined
                    : horizontal
                      ? { minWidth: p.minSize }
                      : { minHeight: p.minSize }
                  : {
                      ...(horizontal
                        ? { width: sizes[p.id], minWidth: p.minSize, maxWidth: p.maxSize }
                        : { height: sizes[p.id], minHeight: p.minSize, maxHeight: p.maxSize }),
                      // A window made smaller than both: this gives way rather than the flex panel.
                      ...(flexPanel?.minSize !== undefined ? { flexShrink: 1 } : {})
                    }
              }
              data-panel={p.id}
            >
              {child}
            </div>
            {!isLast && handleTarget && (
              <div
                role="separator"
                aria-orientation={horizontal ? 'vertical' : 'horizontal'}
                aria-label={appLanguage() === 'en' ? `Resize ${handleTarget.id} panel` : tr('Resize panel')}
                tabIndex={0}
                className={cx(s.handle, horizontal ? s.handleV : s.handleH, dragging === handleTarget.id && s.handleActive)}
                onPointerDown={startDrag(handleTarget.id, handleTarget.sign)}
                onDoubleClick={resetPanel(handleTarget.id)}
                onKeyDown={onHandleKey(handleTarget.id, handleTarget.sign)}
                title={tr('Drag to resize · double-click to reset')}
              >
                <span className={s.handleLine} />
              </div>
            )}
            {!isLast && !handleTarget && <div className={cx(s.divider, horizontal ? s.dividerV : s.dividerH)} />}
          </React.Fragment>
        )
      })}
    </div>
  )
}

/**
 * Convenience wrapper that wires a PanelGroup to persisted settings.
 * `usePanelSizes` lives in the store; this keeps Panels dependency-free.
 */
export function useLocalPanelSizes(
  groupId: string,
  persisted: Record<string, number[]> | undefined,
  save: (groupId: string, sizes: number[]) => void,
  panelIds: string[]
): { initialSizes: Record<string, number>; onSizes: (sizes: Record<string, number>) => void } {
  const stored = persisted?.[groupId]
  const initialSizes: Record<string, number> = {}
  if (stored) panelIds.forEach((id, i) => { if (typeof stored[i] === 'number') initialSizes[id] = stored[i] })

  const onSizes = useCallback(
    (sizes: Record<string, number>) => save(groupId, panelIds.map((id) => sizes[id] ?? 0)),
    [groupId, save, panelIds.join('|')] // eslint-disable-line react-hooks/exhaustive-deps
  )
  return { initialSizes, onSizes }
}

/** A titled, scrollable pane body — the standard content shell inside a panel. */
export const Pane: React.FC<
  React.PropsWithChildren<{ className?: string; style?: React.CSSProperties; scroll?: boolean }>
> = ({ children, className, style, scroll }) => {
  const uid = useId()
  return (
    <div key={uid} className={cx(s.pane, scroll && 'scroll', className)} style={style}>
      {children}
    </div>
  )
}
