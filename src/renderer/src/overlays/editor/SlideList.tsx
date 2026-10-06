/**
 * Left rail: every slide in the item, with a live thumbnail rendered by the
 * one true slide renderer. Rows drag to reorder and right-click for the slide
 * menu; the header carries the export-images and add-slide controls.
 */
import React, { useState } from 'react'
import type { Slide } from '@shared/types'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { groupColor } from '@/theme/tokens'
import { cx, Empty, Spinner } from '@/components/ui'
import s from './editor.module.css'

export interface SlideListProps {
  slides: Slide[]
  index: number
  /** Slide index currently on the audience output, for the red outline. */
  liveIndex: number | null
  themeMode: boolean
  timerSeconds: number
  timerLabel?: string
  timerActive: boolean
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
  slide.title || slide.group || (slide.kind === 'timer' ? 'Timer' : `Slide ${i + 1}`)

export const SlideList: React.FC<SlideListProps> = ({
  slides,
  index,
  liveIndex,
  themeMode,
  timerSeconds,
  timerLabel,
  timerActive,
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
        <span className={s.secLabel}>{themeMode ? 'Theme slide' : `Slides (${slides.length})`}</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={s.miniBtn}
            disabled={themeMode || slides.length === 0 || exporting}
            title="Export slide images (PNG)"
            aria-label="Export slide images"
            onClick={onExport}
          >
            {exporting ? <Spinner /> : '↓'}
          </button>
          <button
            type="button"
            className={s.miniBtn}
            disabled={themeMode}
            title="Add slide"
            aria-label="Add slide"
            onClick={onAdd}
            style={{ fontSize: 14 }}
          >
            +
          </button>
        </div>
      </div>

      <div className={s.slidesScroll} data-editor-slides="" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        {slides.length === 0 ? (
          <Empty dashed>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
              <span>No slides</span>
              <button type="button" className={s.textBtn} onClick={onAdd}>
                Add slide
              </button>
            </div>
          </Empty>
        ) : (
          slides.map((slide, i) => (
            <div
              key={slide.id}
              data-editor-slide={slide.id}
              data-index={i}
              data-selected={i === index || undefined}
              data-live={liveIndex === i || undefined}
              className={cx(
                s.slideRow,
                i === index && s.slideRowOn,
                drag === i && s.dragging,
                over?.i === i && (over.after ? s.dropAfter : s.dropBefore)
              )}
              title={labelFor(slide, i)}
              onClick={() => onSelect(i)}
              onContextMenu={(e) => onContextMenu(i, e)}
              draggable={!themeMode}
              onDragStart={(e) => {
                setDrag(i)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect()
                setOver({ i, after: e.clientY > r.top + r.height / 2 })
              }}
              onDragEnd={() => {
                setDrag(null)
                setOver(null)
              }}
            >
              <span
                className={s.slideRowLabel}
                data-slide-name=""
                onDoubleClick={onRename && !themeMode ? () => onRename(i) : undefined}
              >
                {slide.group && <span className={s.groupDot} style={{ background: groupColor[slide.group] ?? 'var(--fg-ghost)' }} />}
                <span className="truncate">{labelFor(slide, i)}</span>
              </span>
              <div className={s.slideGrid}>
                <span className={s.grip} aria-hidden>
                  ⋮⋮
                </span>
                <div className={cx(s.thumb, i === index && s.thumbOn, liveIndex === i && s.thumbLive)}>
                  <SlideViewAuto transparency still
                    slide={slide}
                    timerSeconds={timerSeconds}
                    timerLabel={timerLabel}
                    timerActive={timerActive}
                    resolveAsset={resolveAsset}
                  />
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  )
}
