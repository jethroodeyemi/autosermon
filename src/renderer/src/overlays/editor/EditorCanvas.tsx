/**
 * The editor stage: a real direct-manipulation canvas.
 *
 * Everything on screen is measured in *document units* — the pixels of the
 * slide's own size (shared/sizes.ts), which is the space `Rect` is defined in
 * — so the numbers in the inspector always mean the same thing at any zoom.
 * Dragging, resizing, marquee selection, snapping and the entrance preview
 * all run against those units and hand finished layers back to the editor,
 * which owns undo.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Layer, Rect, Slide, SlideCanvas } from '@shared/types'
import { playSpan, transitionClass } from './MotionPreview'
import { SlideView } from '@/components/slide/SlideView'
import { SilentMedia } from '@/components/slide/MediaFrame'
import { VideoInputs } from '@/components/slide/LiveInput'
import { useStore } from '@/store'
import s from './editor.module.css'
import { angleAbout, centreOf, hitsTurned, resizeTurned, snapAngle, turnedBounds, type Point } from './rotate'
import { keepOnPage, snapBox, type SnapBox, type SnapGuide } from '@shared/snap'

export type ZoomMode = 'fit' | 0.5 | 1 | 2

/* ------------------------------------------------------------- geometry */

export const GRID = 10
/** Screen pixels within which an edge or centre jumps onto a guide, at any zoom. */
const SNAP_PX = 6
/** Document units of a layer that stay on the slide however far it is dragged: off the edge it could not be got back. */
export const KEEP_ON_PAGE = 40
const MIN_SIZE = 24
/** Screen pixels a press has to travel before it is a drag: a click with a hand that is not quite still moves nothing. */
const DRAG_SLOP = 3

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

const HANDLES: Array<{ id: HandleId; x: number; y: number; cursor: string }> = [
  { id: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { id: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
  { id: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { id: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
  { id: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
  { id: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
  { id: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { id: 'w', x: 0, y: 0.5, cursor: 'ew-resize' }
]

const round = (n: number): number => Math.round(n * 100) / 100
const snapTo = (n: number, on: boolean): number => (on ? Math.round(n / GRID) * GRID : round(n))

/** The upright box the layers cover on the slide, each as it is turned. */
export const boundsOf = (layers: Layer[]): Rect | null => {
  if (layers.length === 0) return null
  const boxes = layers.map((l) => turnedBounds(l.rect, l.rotation ?? 0))
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  const r = Math.max(...boxes.map((b) => b.x + b.w))
  const b = Math.max(...boxes.map((bx) => bx.y + bx.h))
  return { x, y, w: r - x, h: b - y }
}

const intersects = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

const withRect = (layer: Layer, rect: Rect): Layer => ({ ...layer, rect } as Layer)

/** The boxes guides line up with: the layers on the slide, as they are drawn. */
const guideBoxes = (layers: Layer[], keep: (l: Layer) => boolean): SnapBox[] =>
  layers.filter((l) => l.visible && keep(l)).map((l) => turnedBounds(l.rect, l.rotation ?? 0))

const sameGuides = (a: SnapGuide[], b: SnapGuide[]): boolean =>
  a.length === b.length &&
  a.every((g, i) => g.axis === b[i].axis && g.at === b[i].at && g.from === b[i].from && g.to === b[i].to)

/* ----------------------------------------------------------------- drag */

type Drag =
  | {
      kind: 'move'
      ids: string[]
      start: { x: number; y: number }
      /** Where the pointer went down on the screen, for the slop. */
      origin: { x: number; y: number }
      rects: Record<string, Rect>
      /** The box the moving layers fill as they are turned, where the press found them. */
      bounds: SnapBox | null
      /** Where the other layers are, for the guides: they do not move while this drag lasts. */
      others: SnapBox[]
      moved: boolean
      /** A Shift, Command or Ctrl click on a picked layer: taken out of the selection if it is not dragged. */
      takeOut?: boolean
      /** A Shift, Command or Ctrl click: the picked layers stay picked when it is not dragged. */
      adding?: boolean
    }
  | {
      kind: 'resize'
      id: string
      handle: HandleId
      start: { x: number; y: number }
      origin: { x: number; y: number }
      rect: Rect
      others: SnapBox[]
      moved: boolean
    }
  | {
      kind: 'rotate'
      id: string
      /** The layer's centre on the slide, which it turns about. */
      centre: Point
      origin: { x: number; y: number }
      moved: boolean
    }
  | { kind: 'marquee'; start: { x: number; y: number }; additive: boolean }
  | { kind: 'pan'; startX: number; startY: number; left: number; top: number }

export interface EditorCanvasProps {
  slide: Slide | null
  /** The slide's own size: the document's units. */
  page: SlideCanvas
  zoom: ZoomMode
  selection: string[]
  editingLayerId: string | null
  snap: boolean
  /** Edges and centres jump onto the slide's and the other layers' (not while Alt is held). */
  smartGuides?: boolean
  safeArea: boolean
  rulers: boolean
  hand: boolean
  resolveAsset: (id: string) => string | undefined
  /** Bumped by the Animations popover to replay the entrance preview. */
  playToken: number
  /** What Play plays: the layers' entrances, or their exits. */
  playMode?: 'in' | 'out'
  /** False where the screens play no slide transition (a theme, a prop, a message theme): the preview plays none either. */
  transitions?: boolean
  onSelect: (ids: string[]) => void
  onEditLayer: (id: string | null) => void
  onEditText: (id: string, text: string) => void
  onLayersChange: (layers: Layer[], coalesce?: string) => void
  onLayerContextMenu: (id: string, e: React.MouseEvent) => void
  onCanvasContextMenu: (e: React.MouseEvent) => void
  onZoomPercent: (percent: number) => void
  onAddSlide: () => void
}

export const EditorCanvas: React.FC<EditorCanvasProps> = ({
  slide,
  page,
  zoom,
  selection,
  editingLayerId,
  snap,
  smartGuides = true,
  safeArea,
  rulers,
  hand,
  resolveAsset,
  playToken,
  playMode = 'in',
  transitions = true,
  onSelect,
  onEditLayer,
  onEditText,
  onLayersChange,
  onLayerContextMenu,
  onCanvasContextMenu,
  onZoomPercent,
  onAddSlide
}) => {
  // The canvas shows a slide's video inputs live, as the screens will.
  const inputList = useStore((st) => st.settings?.inputs?.video)
  const liveInputs = useMemo(() => ({ inputs: inputList ?? [], live: true, showMissing: true }), [inputList])
  const scrollRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const [avail, setAvail] = useState({ w: 0, h: 0 })
  const [marquee, setMarquee] = useState<Rect | null>(null)
  const [guides, setGuides] = useState<SnapGuide[]>([])

  /* ------------------------------------------------------- measurement */

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) =>
      setAvail({ w: entry.contentRect.width, h: entry.contentRect.height })
    )
    ro.observe(el)
    setAvail({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const { width: pageW, height: pageH } = page
  /** The slide, for the guides and for what stays on it. */
  const bounds = useMemo(() => ({ w: pageW, h: pageH }), [pageW, pageH])

  const frameW = useMemo(() => {
    const pad = 80 + (rulers ? 24 : 0)
    const w = Math.max(240, avail.w - pad)
    const h = Math.max(160, avail.h - pad)
    // Fitted both ways; a very wide or a very tall slide still gets something to click.
    if (zoom === 'fit') return Math.max(Math.min(160, w), Math.min(w, (h * pageW) / pageH))
    return pageW * zoom
  }, [avail.w, avail.h, zoom, pageW, pageH, rulers])

  const frameH = (frameW * pageH) / pageW
  /** Document unit -> CSS pixel. */
  const scale = frameW / pageW

  useEffect(() => {
    onZoomPercent(Math.round(scale * 100))
  }, [scale, onZoomPercent])

  /* ------------------------------------------------- coordinate helpers */

  const toDoc = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const r = frameRef.current?.getBoundingClientRect()
      if (!r || scale === 0) return { x: 0, y: 0 }
      return {
        x: (clientX - r.left) / scale,
        y: (clientY - r.top) / scale
      }
    },
    [scale]
  )

  const layers = slide?.layers ?? []
  const layersRef = useRef(layers)
  layersRef.current = layers
  const selectionRef = useRef(selection)
  selectionRef.current = selection

  const hitTest = useCallback((pt: { x: number; y: number }): Layer | null => {
    const list = layersRef.current
    for (let i = list.length - 1; i >= 0; i--) {
      const l = list[i]
      if (!l.visible) continue
      // Where it is drawn: a turned layer is hit on its turned box.
      if (hitsTurned(pt, l.rect, l.rotation ?? 0)) return l
    }
    return null
  }, [])

  /* ---------------------------------------------------------- dragging */

  const endDrag = useCallback(() => {
    dragRef.current = null
    setMarquee(null)
    setGuides([])
  }, [])

  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const d = dragRef.current
      if (!d) return

      if (d.kind === 'pan') {
        const el = scrollRef.current
        if (!el) return
        el.scrollLeft = d.left - (e.clientX - d.startX)
        el.scrollTop = d.top - (e.clientY - d.startY)
        return
      }

      const pt = toDoc(e.clientX, e.clientY)

      if (d.kind === 'marquee') {
        setMarquee({
          x: Math.min(d.start.x, pt.x),
          y: Math.min(d.start.y, pt.y),
          w: Math.abs(pt.x - d.start.x),
          h: Math.abs(pt.y - d.start.y)
        })
        return
      }

      if (d.kind === 'move') {
        if (!d.moved && Math.hypot(e.clientX - d.origin.x, e.clientY - d.origin.y) < DRAG_SLOP) return
        d.moved = true
        let dx = pt.x - d.start.x
        let dy = pt.y - d.start.y
        // Alt moves freely: no grid, no guides.
        const free = e.altKey
        const anchor = d.rects[d.ids[0]]
        if (anchor && !free) {
          const nx = snapTo(anchor.x + dx, snap)
          const ny = snapTo(anchor.y + dy, snap)
          dx = nx - anchor.x
          dy = ny - anchor.y
        }
        let shown: SnapGuide[] = []
        if (d.bounds) {
          // The slide's edges and centre, and the other layers', win over the grid where one is near.
          if (smartGuides && !free) {
            const hit = snapBox({ ...d.bounds, x: d.bounds.x + dx, y: d.bounds.y + dy }, bounds, d.others, SNAP_PX / scale)
            dx += hit.dx
            dy += hit.dy
            shown = hit.guides
          }
          const kept = keepOnPage({ ...d.bounds, x: d.bounds.x + dx, y: d.bounds.y + dy }, bounds, KEEP_ON_PAGE)
          dx += kept.dx
          dy += kept.dy
        }
        setGuides((g) => (sameGuides(g, shown) ? g : shown))
        // Only a layer that is somewhere new is a change: the same place is not an undo step, or unsaved work.
        let changed = false
        const next = layersRef.current.map((l) => {
          const from = d.rects[l.id]
          if (!from) return l
          const x = round(from.x + dx)
          const y = round(from.y + dy)
          if (x === l.rect.x && y === l.rect.y) return l
          changed = true
          return withRect(l, { ...from, x, y })
        })
        if (changed) onLayersChange(next, `move:${d.ids.join(',')}`)
        return
      }

      if (d.kind === 'rotate') {
        if (!d.moved && Math.hypot(e.clientX - d.origin.x, e.clientY - d.origin.y) < DRAG_SLOP) return
        d.moved = true
        // Shift holds it to 15 degree steps, as the slide's own edges are found at 0 and 90.
        const angle = e.shiftKey ? snapAngle(angleAbout(pt, d.centre)) : Math.round(angleAbout(pt, d.centre) * 10) / 10
        const now = layersRef.current.find((l) => l.id === d.id)
        if (!now || (now.rotation ?? 0) === angle) return
        onLayersChange(
          layersRef.current.map((l) => (l.id === d.id ? ({ ...l, rotation: angle } as Layer) : l)),
          `rotate:${d.id}`
        )
        return
      }

      // resize
      if (!d.moved && Math.hypot(e.clientX - d.origin.x, e.clientY - d.origin.y) < DRAG_SLOP) return
      d.moved = true
      const r = d.rect
      const turned = layersRef.current.find((l) => l.id === d.id)?.rotation ?? 0
      // The grid and the guides are the slide's: a turned layer's edges are not on them, so it is not snapped.
      const free = e.altKey || !!turned
      const grid = snap && !free
      const lined: SnapGuide[] = []
      /** The dragged edge: onto a guide when one is near, else onto the grid. */
      const edge = (v: number, axis: 'x' | 'y'): number => {
        if (smartGuides && !free) {
          const probe: SnapBox = axis === 'x' ? { x: v, y: r.y, w: 0, h: r.h } : { x: r.x, y: v, w: r.w, h: 0 }
          const only = { left: axis === 'x', right: false, top: axis === 'y', bottom: false, centre: false }
          const hit = snapBox(probe, bounds, d.others, SNAP_PX / scale, only)
          const met = hit.guides.filter((g) => g.axis === axis)
          if (met.length > 0) {
            lined.push(...met)
            return round(v + (axis === 'x' ? hit.dx : hit.dy))
          }
        }
        return snapTo(v, grid)
      }
      const upright = (p: Point): Rect => {
        let { x, y, w, h } = r
        const right = r.x + r.w
        const bottom = r.y + r.h
        if (d.handle.includes('w')) {
          x = Math.min(edge(p.x, 'x'), right - MIN_SIZE)
          w = right - x
        }
        if (d.handle.includes('e')) {
          w = Math.max(MIN_SIZE, edge(p.x, 'x') - r.x)
        }
        if (d.handle.includes('n')) {
          y = Math.min(edge(p.y, 'y'), bottom - MIN_SIZE)
          h = bottom - y
        }
        if (d.handle.includes('s')) {
          h = Math.max(MIN_SIZE, edge(p.y, 'y') - r.y)
        }
        return { x, y, w, h }
      }
      const handle = HANDLES.find((hd) => hd.id === d.handle)!
      const sized = resizeTurned(r, turned, pt, { fx: 1 - handle.x, fy: 1 - handle.y }, upright)
      const rect: Rect = {
        x: round(sized.x),
        y: round(sized.y),
        w: round(sized.w),
        h: round(sized.h)
      }
      setGuides((g) => (sameGuides(g, lined) ? g : lined))
      const now = layersRef.current.find((l) => l.id === d.id)?.rect
      if (now && now.x === rect.x && now.y === rect.y && now.w === rect.w && now.h === rect.h) return
      onLayersChange(
        layersRef.current.map((l) => (l.id === d.id ? withRect(l, rect) : l)),
        `resize:${d.id}`
      )
    }

    const onUp = (e: PointerEvent): void => {
      const d = dragRef.current
      if (!d) return
      if (d.kind === 'marquee') {
        const box = {
          x: Math.min(d.start.x, toDoc(e.clientX, e.clientY).x),
          y: Math.min(d.start.y, toDoc(e.clientX, e.clientY).y),
          w: Math.abs(toDoc(e.clientX, e.clientY).x - d.start.x),
          h: Math.abs(toDoc(e.clientX, e.clientY).y - d.start.y)
        }
        if (box.w > 4 || box.h > 4) {
          const hits = layersRef.current
            .filter((l) => l.visible && !l.locked && intersects(turnedBounds(l.rect, l.rotation ?? 0), box))
            .map((l) => l.id)
          onSelect(d.additive ? Array.from(new Set([...selectionRef.current, ...hits])) : hits)
        }
      }
      if (d.kind === 'move' && !d.moved && d.takeOut) onSelect(selectionRef.current.filter((x) => x !== d.ids[0]))
      else if (d.kind === 'move' && !d.moved && !d.adding && d.ids.length > 1) onSelect([d.ids[0]])
      endDrag()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [toDoc, snap, smartGuides, scale, bounds, onLayersChange, onSelect, endDrag])

  // The layer a press has just been handled for: the click that follows it must not select again (see onSelectLayer below).
  const pressed = useRef<string | null>(null)

  const startLayerDrag = useCallback(
    (id: string, e: React.PointerEvent) => {
      pressed.current = null
      if (hand) return
      // Only the main button drags. A right press on one layer of a group is the layer menu's, and its release would otherwise narrow the group to that layer.
      if (e.button !== 0) return
      const layer = layersRef.current.find((l) => l.id === id)
      if (!layer || layer.locked || editingLayerId === id) return
      // Only stop propagation: preventing the pointerdown default would also
      // suppress the click/dblclick that select and open inline text editing.
      e.stopPropagation()
      pressed.current = id
      const already = selectionRef.current.includes(id)
      // Shift, Command or Ctrl adds a layer; on one already picked, a click that does not drag takes it out (see layer-select).
      const adding = e.shiftKey || e.metaKey || e.ctrlKey
      const ids = adding
        ? already
          ? selectionRef.current
          : [...selectionRef.current, id]
        : already
          ? selectionRef.current
          : [id]
      if (ids !== selectionRef.current) onSelect(ids)
      const rects: Record<string, Rect> = {}
      for (const l of layersRef.current) if (ids.includes(l.id) && !l.locked) rects[l.id] = { ...l.rect }
      dragRef.current = {
        kind: 'move',
        ids: [id, ...ids.filter((x) => x !== id)],
        start: toDoc(e.clientX, e.clientY),
        rects,
        bounds: boundsOf(layersRef.current.filter((l) => rects[l.id])),
        others: guideBoxes(layersRef.current, (l) => !rects[l.id]),
        moved: false,
        takeOut: adding && already,
        adding,
        origin: { x: e.clientX, y: e.clientY }
      }
    },
    [hand, editingLayerId, onSelect, toDoc]
  )

  const startRotate = (layer: Layer) => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    dragRef.current = {
      kind: 'rotate',
      id: layer.id,
      centre: centreOf(layer.rect),
      origin: { x: e.clientX, y: e.clientY },
      moved: false
    }
  }

  const startResize = (handle: HandleId, rect: Rect, id: string) => (e: React.PointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    dragRef.current = {
      kind: 'resize',
      id,
      handle,
      start: toDoc(e.clientX, e.clientY),
      rect: { ...rect },
      others: guideBoxes(layersRef.current, (l) => l.id !== id),
      moved: false,
      origin: { x: e.clientX, y: e.clientY }
    }
  }

  /*
   * A press on the stage that no layer took, on the slide or around it.
   * Around it matters: a slide's text box covers most of the slide, so a box
   * dragged over several layers has to be able to start off the slide.
   */
  const onFramePointerDown = (e: React.PointerEvent): void => {
    pressed.current = null
    if (e.button !== 0 || !slide) return
    // The stage's own controls (Add slide) keep their clicks.
    if ((e.target as HTMLElement).closest('button')) return
    if (hand) {
      const el = scrollRef.current
      if (!el) return
      dragRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        left: el.scrollLeft,
        top: el.scrollTop
      }
      return
    }
    if (editingLayerId) onEditLayer(null)
    const adding = e.shiftKey || e.metaKey || e.ctrlKey
    if (!adding) onSelect([])
    dragRef.current = {
      kind: 'marquee',
      start: toDoc(e.clientX, e.clientY),
      additive: adding
    }
    setMarquee({ ...toDoc(e.clientX, e.clientY), w: 0, h: 0 })
  }

  const onFrameDoubleClick = (e: React.MouseEvent): void => {
    const hit = hitTest(toDoc(e.clientX, e.clientY))
    if (hit && hit.kind === 'text' && !hit.locked) {
      onSelect([hit.id])
      onEditLayer(hit.id)
    }
  }

  const onFrameContextMenu = (e: React.MouseEvent): void => {
    const hit = hitTest(toDoc(e.clientX, e.clientY))
    if (hit) {
      if (!selection.includes(hit.id)) onSelect([hit.id])
      onLayerContextMenu(hit.id, e)
    } else {
      onCanvasContextMenu(e)
    }
  }

  /* ------------------------------------------------- entrance playback */

  /*
   * Play draws the slide as the screens do, entrances or exits and all, by
   * the same keyframes (shared/motion.ts), for as long as the slowest takes;
   * then it is the slide being edited again.
   */
  const [playing, setPlaying] = useState<'in' | 'out' | null>(null)
  useEffect(() => {
    if (!playToken || !slide) return
    setPlaying(playMode)
    const id = window.setTimeout(() => setPlaying(null), playSpan(slide, playMode) + 250)
    return () => {
      window.clearTimeout(id)
      setPlaying(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playToken])

  const previewSlide = slide

  /* ------------------------------------------------------------ render */

  const selected = layers.filter((l) => selection.includes(l.id))
  const selBounds = boundsOf(selected)
  const single = selected.length === 1 ? selected[0] : null

  const transClass = transitions ? transitionClass(slide) : undefined

  const tickStep = ((): number => {
    const options = [50, 100, 200, 500, 1000, 2000]
    return options.find((o) => o * scale >= 64) ?? 2000
  })()

  return (
    <div
      ref={scrollRef}
      className={s.stageScroll + (hand ? ` ${s.stageHand}` : '')}
      onPointerDown={onFramePointerDown}
    >
      {!slide ? (
        <div className={s.emptyStage}>
          <span style={{ fontSize: 28, opacity: 0.4 }}>▢</span>
          <strong style={{ color: 'var(--fg)', fontWeight: 600 }}>{tr('No slides yet')}</strong>
          <button type="button" className={s.textBtn} onClick={onAddSlide}>
            {tr('Add slide')}
          </button>
        </div>
      ) : (
        <div
          className={s.canvasHolder}
          style={{
            width: frameW,
            marginTop: rulers ? 20 : 0,
            marginLeft: rulers ? 20 : 0
          }}
        >
          {rulers && (
            <>
              <div className={`${s.ruler} ${s.rulerX}`} data-editor-ruler="x" aria-hidden>
                {Array.from({ length: Math.floor(pageW / tickStep) + 1 }, (_, i) => i * tickStep).map((v) => (
                  <React.Fragment key={v}>
                    <span
                      className={s.tick}
                      style={{
                        left: v * scale,
                        bottom: 0,
                        width: 1,
                        height: 5
                      }}
                    />
                    <span className={s.tickLabel} style={{ left: v * scale + 3, top: 3 }}>
                      {v}
                    </span>
                  </React.Fragment>
                ))}
              </div>
              <div className={`${s.ruler} ${s.rulerY}`} data-editor-ruler="y" aria-hidden>
                {Array.from({ length: Math.floor(pageH / tickStep) + 1 }, (_, i) => i * tickStep).map((v) => (
                  <React.Fragment key={v}>
                    <span className={s.tick} style={{ top: v * scale, right: 0, height: 1, width: 5 }} />
                    <span
                      className={s.tickLabel}
                      style={{ top: v * scale + 3, left: 2, writingMode: 'vertical-rl' }}
                    >
                      {v}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            </>
          )}

          <div
            ref={frameRef}
            className={s.frame}
            style={{ width: frameW, height: frameH }}
            onDoubleClick={onFrameDoubleClick}
            onContextMenu={(e) => {
              e.preventDefault()
              onFrameContextMenu(e)
            }}
          >
            <div className={s.frameClip}>
              <div
                key={`${slide.id}:${playToken}`}
                className={transClass}
                style={
                  {
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    '--trans-ms': `${slide.transition.duration}ms`
                  } as React.CSSProperties
                }
              >
                {/* A preview, as the desk's are: a clip with sound is heard from the audience screens alone. */}
                {previewSlide && (
                  <SilentMedia.Provider value>
                  <VideoInputs.Provider value={liveInputs}>
                  {/* The countdown is read by this slide alone, so a running timer redraws it and not the canvas around it. */}
                  <SlideView transparency
                    // A layer the screens hide by its Visibility still has to be seen here to be edited.
                    allLayers
                    entrances={playing === 'in'}
                    leaving={playing === 'out' ? {} : undefined}
                    slide={previewSlide}
                    width={frameW}
                    resolveAsset={resolveAsset}
                    selectedLayerId={single?.id ?? null}
                    onSelectLayer={
                      hand
                        ? undefined
                        : (id) => {
                            // The press already chose what is picked (a Ctrl-click may just have taken this layer out).
                            if (pressed.current === id) {
                              pressed.current = null
                              return
                            }
                            if (!selectionRef.current.includes(id)) onSelect([id])
                          }
                    }
                    onLayerPointerDown={hand ? undefined : startLayerDrag}
                    editingLayerId={editingLayerId}
                    onEditText={onEditText}
                  />
                  </VideoInputs.Provider>
                  </SilentMedia.Provider>
                )}
              </div>

              {/* guides, selection and grid live above the slide */}
              <div className={s.overlayLayer}>
                {snap && (
                  <div
                    className={s.gridOverlay}
                    data-editor-grid
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      right: 'auto',
                      bottom: 'auto',
                      width: frameW,
                      height: frameH,
                      backgroundImage:
                        'linear-gradient(to right, rgba(255,255,255,.07) 1px, transparent 1px),' +
                        'linear-gradient(to bottom, rgba(255,255,255,.07) 1px, transparent 1px)',
                      backgroundSize: `${GRID * 10 * scale}px ${GRID * 10 * scale}px`
                    }}
                  />
                )}

                {safeArea && (
                  <div
                    data-editor-safe-area
                    style={{
                      position: 'absolute',
                      left: frameW * 0.06,
                      top: frameH * 0.06,
                      width: frameW * 0.88,
                      height: frameH * 0.88,
                      border: '1px dashed rgba(255,255,255,.15)'
                    }}
                  />
                )}

                {guides.map((g) =>
                  g.axis === 'x' ? (
                    <span
                      key={`x${g.at}`}
                      data-editor-guide="v"
                      data-at={g.at}
                      className={s.guideV}
                      style={{ left: g.at * scale, top: g.from * scale, bottom: 'auto', height: (g.to - g.from) * scale }}
                    />
                  ) : (
                    <span
                      key={`y${g.at}`}
                      data-editor-guide="h"
                      data-at={g.at}
                      className={s.guideH}
                      style={{ top: g.at * scale, left: g.from * scale, right: 'auto', width: (g.to - g.from) * scale }}
                    />
                  )
                )}

                {/* One picked: outlined as it is drawn, turned with it. Several: the box they all fit in. */}
                {single ? (
                  <div
                    className={s.selBox}
                    style={{
                      left: single.rect.x * scale,
                      top: single.rect.y * scale,
                      width: single.rect.w * scale,
                      height: single.rect.h * scale,
                      transform: single.rotation ? `rotate(${single.rotation}deg)` : undefined
                    }}
                  />
                ) : (
                  selBounds && (
                    <div
                      className={`${s.selBox} ${s.selBoxMulti}`}
                      style={{
                        left: selBounds.x * scale,
                        top: selBounds.y * scale,
                        width: selBounds.w * scale,
                        height: selBounds.h * scale
                      }}
                    />
                  )
                )}

                {/* Several picked: each one outlined inside the group's dashed box, so it is plain which they are. */}
                {selected.length > 1 &&
                  selected.map((l) => (
                    <div
                      key={l.id}
                      data-editor-picked={l.id}
                      className={s.selBox}
                      style={{
                        left: l.rect.x * scale,
                        top: l.rect.y * scale,
                        width: l.rect.w * scale,
                        height: l.rect.h * scale,
                        transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined
                      }}
                    />
                  ))}

                {single && !single.locked && !editingLayerId && (
                  <div
                    style={{
                      position: 'absolute',
                      left: single.rect.x * scale,
                      top: single.rect.y * scale,
                      width: single.rect.w * scale,
                      height: single.rect.h * scale,
                      transform: single.rotation ? `rotate(${single.rotation}deg)` : undefined
                    }}
                  >
                    <span className={s.rotStem} aria-hidden />
                    <span
                      data-editor-rotate
                      className={s.rotHandle}
                      title={tr('Rotate (Shift for 15° steps)')}
                      onPointerDown={startRotate(single)}
                    />
                    {HANDLES.map((h) => (
                      <span
                        key={h.id}
                        data-editor-handle={h.id}
                        className={s.handle}
                        style={{
                          left: `${h.x * 100}%`,
                          top: `${h.y * 100}%`,
                          cursor: h.cursor
                        }}
                        onPointerDown={startResize(h.id, single.rect, single.id)}
                      />
                    ))}
                  </div>
                )}

              </div>
            </div>
          </div>

          {/* Outside the slide's clip: a box started beside the slide is drawn where it is. */}
          {marquee && (marquee.w > 2 || marquee.h > 2) && (
            <div
              className={s.marquee}
              data-editor-marquee
              style={{
                left: marquee.x * scale,
                top: marquee.y * scale,
                width: marquee.w * scale,
                height: marquee.h * scale
              }}
            />
          )}
        </div>
      )}
    </div>
  )
}
