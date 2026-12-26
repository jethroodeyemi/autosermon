/**
 * Left rail: every slide in the item, with a thumbnail rendered by the one
 * true slide renderer. Rows drag to reorder and right-click for the slide
 * menu; the header carries the export-images and add-slide controls.
 *
 * A row is drawn again only when its own slide or marks change, so typing, a
 * drag on the canvas or a running timer redraws one thumbnail rather than the
 * deck; and only the rows near the view draw their slide (rail-view.ts). The
 * slide being edited is kept in view.
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useMemo, useRef, useState } from 'react'
import type { Slide } from '@shared/types'
import { groupColor } from '@/theme/tokens'
import { cx, DisabledIcon, Empty, Spinner } from '@/components/ui'
import { useStableCallback } from '@/lib/useStableCallback'
import { RailThumb } from './RailThumb'
import { useRail } from './rail-view'
import s from './editor.module.css'

export interface SlideListProps {
  slides: Slide[]
  index: number
  /** Slide index currently on the audience output, for the red outline. */
  liveIndex: number | null
  themeMode: boolean
  resolveAsset: (id: string) => string | undefined
  exporting: boolean
  onSelect: (index: number) => void
  onReorder: (from: number, to: number) => void
  onContextMenu: (index: number, e: React.MouseEvent) => void
  /** Double-click on a slide's name. */
  onRename?: (index: number) => void
  onAdd: () => void
  onExport: () => void
}

const labelFor = (slide: Slide, i: number): string =>
  slide.title || shownName(slide.group ?? '') || (slide.kind === 'timer' ? tr('Timer') : tr('Slide {number}', { number: i + 1 }))

interface SlideRowProps {
  slide: Slide
  index: number
  selected: boolean
  live: boolean
  themeMode: boolean
  dragging: boolean
  /** Where a dragged row would land, beside this one. */
  drop: 'before' | 'after' | null
  /** Near the view, so its slide is drawn. */
  near: boolean
  renamable: boolean
  resolveAsset: (id: string) => string | undefined
  /* The handlers keep their identity (useStableCallback), and take the row's index. */
  onSelect: (index: number) => void
  onContextMenu: (index: number, e: React.MouseEvent) => void
  onRename: (index: number) => void
  onDragStart: (index: number, e: React.DragEvent) => void
  onDragOver: (index: number, e: React.DragEvent) => void
  onDragEnd: () => void
}

const SlideRowView: React.FC<SlideRowProps> = ({
  slide,
  index: i,
  selected,
  live,
  themeMode,
  dragging,
  drop,
  near,
  renamable,
  resolveAsset,
  onSelect,
  onContextMenu,
  onRename,
  onDragStart,
  onDragOver,
  onDragEnd
}) => (
  <div
    data-editor-slide={slide.id}
    data-index={i}
    data-selected={selected || undefined}
    data-live={live || undefined}
    data-slide-disabled={slide.disabled || undefined}
    className={cx(
      s.slideRow,
      selected && s.slideRowOn,
      dragging && s.dragging,
      drop && (drop === 'after' ? s.dropAfter : s.dropBefore)
    )}
    title={slide.disabled ? tr('{slide} · Disabled', { slide: labelFor(slide, i) }) : labelFor(slide, i)}
    onClick={() => onSelect(i)}
    onContextMenu={(e) => onContextMenu(i, e)}
    draggable={!themeMode}
    onDragStart={(e) => onDragStart(i, e)}
    onDragOver={(e) => onDragOver(i, e)}
    onDragEnd={onDragEnd}
  >
    <span
      className={s.slideRowLabel}
      data-slide-name=""
      onDoubleClick={renamable ? () => onRename(i) : undefined}
    >
      {slide.group && <span className={s.groupDot} style={{ background: groupColor[slide.group] ?? 'var(--fg-ghost)' }} />}
      <span className="truncate">{labelFor(slide, i)}</span>
      {slide.disabled && <DisabledIcon />}
    </span>
    <div className={s.slideGrid}>
      <span className={s.grip} aria-hidden>
        ⋮⋮
      </span>
      {/* The frame the thumbnail's text fit watches to know when it is near view (SlideView deferFit). */}
      <div className={cx(s.thumb, selected && s.thumbOn, live && s.thumbLive, slide.disabled && s.thumbOff)} data-fit-cell="">
        <RailThumb slide={slide} near={near} resolveAsset={resolveAsset} />
      </div>
    </div>
  </div>
)

/** Memoised: a row is drawn again when its slide, its marks or its place change, not when the deck does. */
const SlideRow = React.memo(SlideRowView)

const SlideListView: React.FC<SlideListProps> = ({
  slides,
  index,
  liveIndex,
  themeMode,
  resolveAsset,
  exporting,
  onSelect,
  onReorder,
  onContextMenu,
  onRename,
  onAdd,
  onExport
}) => {
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const order = useMemo(() => slides.map((sl) => sl.id).join('\n'), [slides])
  const isNear = useRail(scroller, 'data-editor-slide', slides[index]?.id ?? null, order, drag !== null)

  const select = useStableCallback((i: number) => onSelect(i))
  const menu = useStableCallback((i: number, e: React.MouseEvent) => onContextMenu(i, e))
  const rename = useStableCallback((i: number) => onRename?.(i))
  const dragStart = useStableCallback((i: number, e: React.DragEvent) => {
    setDrag(i)
    e.dataTransfer.effectAllowed = 'move'
  })
  const dragOver = useStableCallback((i: number, e: React.DragEvent) => {
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    const after = e.clientY > r.top + r.height / 2
    // The same place again is no change: dragover fires many times a second.
    setOver((cur) => (cur && cur.i === i && cur.after === after ? cur : { i, after }))
  })
  const dragEnd = useStableCallback(() => {
    setDrag(null)
    setOver(null)
  })

  const drop = (): void => {
    if (drag === null || !over) {
      setDrag(null)
      setOver(null)
      return
    }
    const to = over.after ? over.i + 1 : over.i
    const target = to > drag ? to - 1 : to
    if (target !== drag) onReorder(drag, target)
    setDrag(null)
    setOver(null)
  }

  return (
    <>
      <div className={s.sectionHead} style={{ padding: '12px 12px 0' }}>
        <span className={s.secLabel}>{themeMode ? tr('Theme slide') : tr('Slides ({count})', { count: slides.length })}</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={s.miniBtn}
            disabled={themeMode || slides.length === 0 || exporting}
            title={tr('Export slide images (PNG)')}
            aria-label={tr('Export slide images')}
            onClick={onExport}
          >
            {exporting ? <Spinner /> : '↓'}
          </button>
          <button
            type="button"
            className={s.miniBtn}
            disabled={themeMode}
            title={tr('Add slide')}
            aria-label={tr('Add slide')}
            onClick={onAdd}
            style={{ fontSize: 14 }}
          >
            +
          </button>
        </div>
      </div>

      <div
        ref={scroller}
        className={s.slidesScroll}
        data-editor-slides=""
        // The thumbnails fit their text as they near this scroller's view (SlideView deferFit).
        data-fit-root=""
        onDragOver={(e) => e.preventDefault()}
        onDrop={drop}
      >
        {slides.length === 0 ? (
          <Empty dashed>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
              <span>{tr('No slides')}</span>
              <button type="button" className={s.textBtn} onClick={onAdd}>
                {tr('Add slide')}
              </button>
            </div>
          </Empty>
        ) : (
          slides.map((slide, i) => (
            <SlideRow
              key={slide.id}
              slide={slide}
              index={i}
              selected={i === index}
              live={liveIndex === i}
              themeMode={themeMode}
              dragging={drag === i}
              drop={over?.i === i ? (over.after ? 'after' : 'before') : null}
              near={isNear(slide.id)}
              renamable={Boolean(onRename) && !themeMode}
              resolveAsset={resolveAsset}
              onSelect={select}
              onContextMenu={menu}
              onRename={rename}
              onDragStart={dragStart}
              onDragOver={dragOver}
              onDragEnd={dragEnd}
            />
          ))
        )}
      </div>
    </>
  )
}

/** Memoised: the editor drawing again (an edit elsewhere, a timer tick) leaves the rail alone unless its slides changed. */
export const SlideList = React.memo(SlideListView)
