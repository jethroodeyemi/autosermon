/**
 * One region of a stage layout, drawn on the stage layout editor's 16:9 stage.
 *
 * The box is dragged to move and has eight handles to resize. Every geometry
 * value it emits is a percentage of the canvas (LayoutRegion.rect is 0..100),
 * so what the operator arranges here is exactly what ProgramView paints on the
 * projector. Pointer deltas are converted through the live stage rect on every
 * move, values snap to whole percent, and the box grabs the canvas centre
 * lines so a "perfectly centred" layout really is centred.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LayoutRegion, Rect } from '@shared/types'
import { cx } from '@/components/ui'
import { fitFontSize } from '@/lib/fit'
import { fontCss } from '@shared/fonts'
import { snapAxis, type SnapBox, type SnapGuide } from '@shared/snap'
import s from './layout.module.css'

/** Which centre lines the current gesture is snapped to, and the other boxes' lines it meets. */
export interface SnapState {
  v: boolean
  h: boolean
  /** Lines of the other boxes this one sits on, in percent of the stage. */
  lines?: SnapGuide[]
}

export const NO_SNAP: SnapState = { v: false, h: false, lines: [] }

/** The other boxes' lines a dragged box sits on, over the stage they are percentages of. */
export const SnapLines: React.FC<{ lines?: SnapGuide[] }> = ({ lines }) => (
  <>
    {lines?.map((g) =>
      g.axis === 'x' ? (
        <span
          key={`x${g.at}`}
          className={s.lineV}
          data-snap-line="v"
          style={{ left: `${g.at}%`, top: `${g.from}%`, height: `${g.to - g.from}%` }}
        />
      ) : (
        <span
          key={`y${g.at}`}
          className={s.lineH}
          data-snap-line="h"
          style={{ top: `${g.at}%`, left: `${g.from}%`, width: `${g.to - g.from}%` }}
        />
      )
    )}
  </>
)

type HandleId = 'nw' | 'n' | 'ne' | 'w' | 'e' | 'sw' | 's' | 'se'

const HANDLES: Array<{ id: HandleId; x: number; y: number; cls: string; title: string }> = [
  { id: 'nw', x: 0, y: 0, cls: s.hNW, get title() { return tr('Resize top-left') } },
  { id: 'n', x: 50, y: 0, cls: s.hN, get title() { return tr('Resize top') } },
  { id: 'ne', x: 100, y: 0, cls: s.hNE, get title() { return tr('Resize top-right') } },
  { id: 'w', x: 0, y: 50, cls: s.hW, get title() { return tr('Resize left') } },
  { id: 'e', x: 100, y: 50, cls: s.hE, get title() { return tr('Resize right') } },
  { id: 'sw', x: 0, y: 100, cls: s.hSW, get title() { return tr('Resize bottom-left') } },
  { id: 's', x: 50, y: 100, cls: s.hS, get title() { return tr('Resize bottom') } },
  { id: 'se', x: 100, y: 100, cls: s.hSE, get title() { return tr('Resize bottom-right') } }
]

/** Smallest region the operator can make, in percent of the canvas. */
const MIN_W = 6
const MIN_H = 4
/** How close (in percent) a centre has to be before it snaps. */
const SNAP = 1.4
/** How far the pointer has to travel before a press becomes a drag, so a click that wobbles moves nothing. */
const DRAG_SLOP = 3
/** Screen pixels within which an edge or centre meets another box's. */
const SNAP_PX = 6
const STAGE = { w: 100, h: 100 }
/** The page's own lines are the centre guides and the edges the box is held inside: not drawn again. */
const objectLines = (lines: SnapGuide[]): SnapGuide[] => lines.filter((g) => g.at !== 0 && g.at !== 50 && g.at !== 100)

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

const NONE: Rect[] = []

/**
 * Sizes the sample text until it fits its region — by font size, exactly as
 * ProgramView does, so this preview cannot disagree with the projector.
 *
 * It used to scale with a transform, which is paint-only: the layout box stays
 * oversized, CSS alignment pins it to the start edge rather than centring it,
 * and the text paints below the box it was measured against. The editor is
 * where a layout is designed, so a preview that lies here is worse than one
 * that is merely small.
 */
const FitText: React.FC<{
  base: number
  align: string
  /** In ems of the fitted size, so it is set here rather than on the box around it. */
  letterSpacing?: React.CSSProperties['letterSpacing']
  /** Everything else the words are drawn with (the region's style, the stage's scale): a change to it fits them again. */
  fitKey: string
  children: React.ReactNode
}> = ({ base, align, letterSpacing, fitKey, children }) => {
  const outer = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(base)
  /** The size of the box the last fit was made in, so the observer's first report of that same size is not taken for a change. */
  const fittedAt = useRef<{ w: number; h: number } | null>(null)
  /** What the last fit was made for: the inputs and the words, with their markup (a verse number raised or inline is the same text). */
  const fittedFor = useRef<string | null>(null)

  const fit = (): void => {
    const el = outer.current
    const inner = el?.firstElementChild as HTMLElement | null
    if (!el || !inner || !el.clientWidth || !el.clientHeight) return
    setSize(fitFontSize(el, inner, base))
    const box = el.getBoundingClientRect()
    fittedAt.current = { w: box.width, h: box.height }
  }
  const latestFit = useRef(fit)
  latestFit.current = fit

  /*
   * Fitted again only when something it is drawn with changes. It used to fit
   * after every render, and set up its size watcher afresh each time: a drag
   * of one region drew the editor on every frame, which fitted every region
   * twice a frame, and the stage editor, drawn each second by the timer,
   * fitted all of its boxes each second too.
   */
  useLayoutEffect(() => {
    const inner = outer.current?.firstElementChild
    if (!inner) return
    const want = `${base}|${align}|${String(letterSpacing ?? '')}|${fitKey}|${inner.innerHTML}`
    if (want === fittedFor.current) return
    fittedFor.current = want
    fit()
  })

  // The box changing size (a region resized, the stage or the window), watched for as long as it is here.
  useLayoutEffect(() => {
    const el = outer.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect
      const at = fittedAt.current
      if (box && at && Math.abs(box.width - at.w) < 0.5 && Math.abs(box.height - at.h) < 0.5) return
      latestFit.current()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // And when a font arrives: the first fit in a face not loaded yet was measured in the fallback.
  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    if (!fonts?.addEventListener) return
    const refit = (): void => latestFit.current()
    fonts.addEventListener('loadingdone', refit)
    return () => fonts.removeEventListener('loadingdone', refit)
  }, [])

  return (
    <div ref={outer} className={s.regionFit} style={{ alignItems: align }}>
      <div className={s.fitInner} style={{ fontSize: size, letterSpacing }}>
        {children}
      </div>
    </div>
  )
}

export interface RegionBoxProps {
  region: LayoutRegion
  /** Human name shown on the tag above a selected box. */
  label: string
  selected: boolean
  /** Font size in px for auto-sized text at the current stage size. */
  base: number
  /** stageWidth / 1920 — scales padding, stroke and shadow like the projector. */
  scale: number
  /** The stage element the rect is a percentage of. */
  stage: HTMLElement | null
  /** With the event that selected it, so a caller can tell a Shift- or Ctrl-click (additive) from a plain one. */
  onSelect: (e?: React.PointerEvent | React.KeyboardEvent) => void
  onChange: (rect: Rect) => void
  onSnap: (snap: SnapState) => void
  onContextMenu: (e: React.MouseEvent) => void
  /** The grid a drag lands on, in percent of the canvas (1 when left out; 0 follows the pointer freely). */
  step?: number
  /** Keep the region's real (pixel) width:height ratio while a handle resizes it. */
  locked?: boolean
  /** The other boxes on the stage, in percent: edges and centres line up with theirs. */
  others?: Rect[]
  children: React.ReactNode
}

export const RegionBox: React.FC<RegionBoxProps> = ({
  region,
  label,
  selected,
  base,
  scale,
  stage,
  onSelect,
  onChange,
  onSnap,
  onContextMenu,
  step = 1,
  locked = false,
  others = NONE,
  children
}) => {
  const gesture = useRef<{
    handle: HandleId | null
    x: number
    y: number
    rect: Rect
    moved: boolean
    /** The region's real (pixel) width:height ratio at the start of a handle drag, or null when not resizing. */
    ratio: number | null
  } | null>(null)
  const [busy, setBusy] = useState(false)

  // Keep the live callbacks in a ref so the window listeners stay stable.
  const latest = useRef({ onChange, onSnap, stage, step, locked, others })
  latest.current = { onChange, onSnap, stage, step, locked, others }

  useEffect(() => {
    if (!busy) return

    const move = (e: PointerEvent): void => {
      const g = gesture.current
      const host = latest.current.stage
      if (!g || !host) return
      const box = host.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) return
      if (!g.moved) {
        if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < DRAG_SLOP) return
        g.moved = true
      }
      const dx = ((e.clientX - g.x) / box.width) * 100
      const dy = ((e.clientY - g.y) / box.height) * 100
      const snap: SnapState = { v: false, h: false, lines: [] }
      // Alt moves freely, as in the slide editor: no grid, no centre lines, no other boxes.
      const free = e.altKey
      const grid = (n: number): number => {
        const unit = latest.current.step
        return unit > 0 && !free ? Math.round(n / unit) * unit : n
      }
      const near = free ? NONE : latest.current.others
      // Six screen pixels, in percent of each side: a 16:9 stage is shorter than it is wide.
      const pull = { x: (SNAP_PX / box.width) * 100, y: (SNAP_PX / box.height) * 100 }
      /** A dragged edge onto the nearest line of another box, when one is that close. */
      const edgeTo = (v: number, axis: 'x' | 'y', at: SnapBox): number => {
        if (near.length === 0) return v
        const probe: SnapBox = axis === 'x' ? { x: v, y: at.y, w: 0, h: at.h } : { x: at.x, y: v, w: at.w, h: 0 }
        const only = { left: axis === 'x', right: false, top: axis === 'y', bottom: false, centre: false }
        const hit = snapAxis(probe, axis, STAGE, near, pull[axis], only)
        snap.lines!.push(...objectLines(hit.guides))
        return v + hit.delta
      }

      let next: Rect
      if (!g.handle) {
        let x = grid(g.rect.x + dx)
        let y = grid(g.rect.y + dy)
        if (!free && Math.abs(x + g.rect.w / 2 - 50) <= SNAP) {
          x = 50 - g.rect.w / 2
          snap.v = true
        }
        if (!free && Math.abs(y + g.rect.h / 2 - 50) <= SNAP) {
          y = 50 - g.rect.h / 2
          snap.h = true
        }
        // The other boxes' edges and centres, on an axis the centre line has not taken.
        if (near.length > 0) {
          const placed: SnapBox = { x, y, w: g.rect.w, h: g.rect.h }
          if (!snap.v) {
            const hit = snapAxis(placed, 'x', STAGE, near, pull.x)
            x += hit.delta
            snap.lines!.push(...objectLines(hit.guides))
          }
          if (!snap.h) {
            const hit = snapAxis({ ...placed, x }, 'y', STAGE, near, pull.y)
            y += hit.delta
            snap.lines!.push(...objectLines(hit.guides))
          }
        }
        next = {
          ...g.rect,
          x: clamp(x, 0, 100 - g.rect.w),
          y: clamp(y, 0, 100 - g.rect.h)
        }
      } else {
        let x = g.rect.x
        let y = g.rect.y
        let w = g.rect.w
        let h = g.rect.h
        const hx = g.handle.includes('w') ? -1 : g.handle.includes('e') ? 1 : 0
        const hy = g.handle.includes('n') ? -1 : g.handle.includes('s') ? 1 : 0

        if (hx === -1) {
          const right = x + w
          x = clamp(edgeTo(grid(x + dx), 'x', g.rect), 0, right - MIN_W)
          w = right - x
        } else if (hx === 1) {
          w = clamp(edgeTo(x + grid(w + dx), 'x', g.rect) - x, MIN_W, 100 - x)
        }
        if (hy === -1) {
          const bottom = y + h
          y = clamp(edgeTo(grid(y + dy), 'y', g.rect), 0, bottom - MIN_H)
          h = bottom - y
        } else if (hy === 1) {
          h = clamp(edgeTo(y + grid(h + dy), 'y', g.rect) - y, MIN_H, 100 - y)
        }

        // Grab the centre lines by nudging only the edge being dragged.
        if (!free && hx !== 0 && Math.abs(x + w / 2 - 50) <= SNAP) {
          if (hx === 1 && 2 * (50 - x) >= MIN_W) {
            w = 2 * (50 - x)
            snap.v = true
          } else if (hx === -1) {
            const right = x + w
            const nx = 100 - right
            if (nx >= 0 && right - nx >= MIN_W) {
              x = nx
              w = right - nx
              snap.v = true
            }
          }
        }
        if (!free && hy !== 0 && Math.abs(y + h / 2 - 50) <= SNAP) {
          if (hy === 1 && 2 * (50 - y) >= MIN_H) {
            h = 2 * (50 - y)
            snap.h = true
          } else if (hy === -1) {
            const bottom = y + h
            const ny = 100 - bottom
            if (ny >= 0 && bottom - ny >= MIN_H) {
              y = ny
              h = bottom - ny
              snap.h = true
            }
          }
        }

        /*
         * Lock ratio: percent-of-width and percent-of-height are not the same
         * size in real pixels (the canvas is 16:9, not square), so the ratio
         * to hold is computed in the host's own real pixels. The handle just
         * dragged drives one dimension; the other follows it, anchored on
         * whichever side that axis's own handle fixes (the opposite edge for
         * an axis the handle touches, the centre for one it never does).
         */
        if (latest.current.locked && g.ratio) {
          const drivesW = hx !== 0
          const drivesH = hy !== 0
          const dwPx = (Math.abs(w - g.rect.w) / 100) * box.width
          const dhPx = (Math.abs(h - g.rect.h) / 100) * box.height
          const driver: 'w' | 'h' = drivesW && drivesH ? (dwPx >= dhPx ? 'w' : 'h') : drivesW ? 'w' : 'h'
          if (driver === 'w') {
            const wPx = (w / 100) * box.width
            const newH = clamp(((wPx / g.ratio) / box.height) * 100, MIN_H, 100)
            y = hy === -1 ? g.rect.y + g.rect.h - newH : hy === 1 ? g.rect.y : g.rect.y + (g.rect.h - newH) / 2
            h = newH
            snap.h = false
          } else {
            const hPx = (h / 100) * box.height
            const newW = clamp(((hPx * g.ratio) / box.width) * 100, MIN_W, 100)
            x = hx === -1 ? g.rect.x + g.rect.w - newW : hx === 1 ? g.rect.x : g.rect.x + (g.rect.w - newW) / 2
            w = newW
            snap.v = false
          }
        }

        next = { x, y, w, h }
      }

      latest.current.onSnap(snap)
      latest.current.onChange(next)
    }

    const end = (): void => {
      gesture.current = null
      setBusy(false)
      latest.current.onSnap(NO_SNAP)
      document.body.style.userSelect = ''
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
    }
  }, [busy])

  const begin =
    (handle: HandleId | null) =>
    (e: React.PointerEvent): void => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      onSelect(e)
      const box = stage?.getBoundingClientRect()
      const ratio =
        handle && box && box.width > 0 && box.height > 0 && region.rect.h > 0
          ? ((region.rect.w / 100) * box.width) / ((region.rect.h / 100) * box.height)
          : null
      gesture.current = { handle, x: e.clientX, y: e.clientY, rect: { ...region.rect }, moved: false, ratio }
      document.body.style.userSelect = 'none'
      setBusy(true)
    }

  const st = region.style
  const decoration = [st.underline ? 'underline' : null, st.strikethrough ? 'line-through' : null]
    .filter(Boolean)
    .join(' ')

  const content: React.CSSProperties = {
    justifyContent: st.align === 'left' ? 'flex-start' : st.align === 'right' ? 'flex-end' : 'center',
    textAlign: st.align,
    color: st.color,
    fontFamily: fontCss(st.fontFamily),
    fontWeight: st.fontWeight,
    fontStyle: st.italic ? 'italic' : undefined,
    lineHeight: st.lineHeight,
    // Tracking is set on FitText's inner element instead (see below), where
    // the fitted font size actually lands.
    textTransform: st.textTransform === 'none' ? undefined : st.textTransform,
    textDecoration: decoration || undefined,
    padding: st.padding * scale,
    background: st.boxBackground ?? undefined,
    // Rounded corners belong to the fill: a box without one has none to round.
    borderRadius: st.boxBackground && st.boxRadius ? st.boxRadius * scale : undefined,
    WebkitTextStroke: st.stroke ? `${Math.max(0, st.stroke.width) * scale}px ${st.stroke.color}` : undefined,
    textShadow: st.shadow
      ? `${st.shadow.x * scale}px ${st.shadow.y * scale}px ${st.shadow.blur * scale}px ${st.shadow.color}`
      : undefined
  }

  const vAlign = st.verticalAlign === 'top' ? 'start' : st.verticalAlign === 'bottom' ? 'end' : 'center'

  return (
    <div
      className={cx(
        s.region,
        selected && s.regionOn,
        !region.visible && s.regionHidden,
        !busy && s.regionAnimated
      )}
      style={{
        left: `${region.rect.x}%`,
        top: `${region.rect.y}%`,
        width: `${region.rect.w}%`,
        height: `${region.rect.h}%`
      }}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={tr('{label} region', { label })}
      title={label}
      onPointerDown={begin(null)}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          // Space is also the live deck's next-slide key.
          e.preventDefault()
          e.stopPropagation()
          onSelect(e)
        }
      }}
    >
      {selected && <span className={s.regionTint} />}
      <div className={s.regionInner} style={content}>
        <FitText
          base={base}
          align={vAlign}
          letterSpacing={st.letterSpacing ? `${st.letterSpacing}em` : undefined}
          fitKey={`${scale}|${JSON.stringify(st)}`}
        >
          {children}
        </FitText>
      </div>
      {selected && <span className={s.regionTag}>{label}</span>}
      {selected &&
        HANDLES.map((h) => (
          <button
            key={h.id}
            type="button"
            className={cx(s.handle, h.cls)}
            style={{ left: `${h.x}%`, top: `${h.y}%` }}
            aria-label={h.title}
            onPointerDown={begin(h.id)}
          />
        ))}
    </div>
  )
}
