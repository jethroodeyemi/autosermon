/**
 * Left rail for a prop, a message theme or a slide theme: every one of its
 * kind, so the editor moves between them without closing.
 *
 * Each row is a live thumbnail of the entry as it stands in the editor, its
 * draft where it has one, and its name. The one being edited is marked and
 * kept in view; one with unsaved changes carries a dot until Save. A
 * right-click opens the entry's own menu, open or not.
 */
import React, { useLayoutEffect, useRef, useState } from 'react'
import type { Slide } from '@shared/types'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { useAssetResolver } from '@/lib/assets'
import { cx, Spinner } from '@/components/ui'
import s from './editor.module.css'

/** What a dragged layer row carries (LayerList), so an entry in the rail can take a copy. */
export const LAYERS_DRAG = 'application/x-autosermon-layers'

export interface EntryRow {
  id: string
  name: string
  slide: Slide
  dirty: boolean
}

export interface EntryListProps {
  /** The kind, plural: "Props". */
  heading: string
  entries: EntryRow[]
  currentId: string
  /** "New prop", for the add button; absent, there is none. */
  addLabel?: string
  adding?: boolean
  timerSeconds: number
  timerLabel?: string
  timerActive: boolean
  onSelect: (id: string) => void
  /** Right-click: the entry's own menu, whether or not it is the one open. */
  onContextMenu?: (id: string, e: React.MouseEvent) => void
  onAdd?: () => void
  /** Layers of the entry being edited, dropped on another: copies go there. */
  onDropLayers?: (id: string, layerIds: string[]) => void
}

export const EntryList: React.FC<EntryListProps> = ({
  heading,
  entries,
  currentId,
  addLabel,
  adding,
  timerSeconds,
  timerLabel,
  timerActive,
  onSelect,
  onContextMenu,
  onAdd,
  onDropLayers
}) => {
  const resolveAsset = useAssetResolver()
  /** The entry a dragged layer is over. */
  const [dropOn, setDropOn] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const opened = useRef(false)

  /*
   * The entry being edited is in view: centred when the editor opens, and
   * scrolled to the nearest edge when it changes after that. Done on the
   * list itself rather than with scrollIntoView, which would also scroll the
   * panes around it.
   */
  useLayoutEffect(() => {
    const reveal = (centre: boolean): void => {
      const box = scroller.current
      const row = box?.querySelector<HTMLElement>(`[data-editor-entry="${CSS.escape(currentId)}"]`)
      if (!box || !row) return
      const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
      const bottom = top + row.offsetHeight
      if (centre) box.scrollTop = Math.max(0, top - (box.clientHeight - row.offsetHeight) / 2)
      else if (top < box.scrollTop) box.scrollTop = top - 8
      else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8
    }
    const centre = !opened.current
    opened.current = true
    reveal(centre)
    if (!centre) return undefined
    // Once more after the first paint, when the panes have taken their sizes.
    const frame = requestAnimationFrame(() => reveal(true))
    return () => cancelAnimationFrame(frame)
  }, [currentId])

  return (
    <>
      <div className={s.sectionHead} style={{ padding: '12px 12px 0' }}>
        <span className={s.secLabel}>
          {heading} ({entries.length})
        </span>
        {onAdd && addLabel && (
          <button
            type="button"
            className={s.miniBtn}
            disabled={adding}
            title={addLabel}
            aria-label={addLabel}
            onClick={onAdd}
            style={{ fontSize: 14 }}
          >
            {adding ? <Spinner /> : '+'}
          </button>
        )}
      </div>

      <div ref={scroller} className={s.slidesScroll} data-editor-entries>
        {entries.map((entry) => {
          const on = entry.id === currentId
          return (
            <button
              key={entry.id}
              type="button"
              className={cx(s.slideRow, s.entryRow, on && s.slideRowOn)}
              data-editor-entry={entry.id}
              data-dirty={entry.dirty || undefined}
              data-drop-target={dropOn === entry.id || undefined}
              aria-current={on || undefined}
              aria-label={entry.name}
              title={entry.name}
              onClick={() => onSelect(entry.id)}
              onContextMenu={onContextMenu ? (e) => onContextMenu(entry.id, e) : undefined}
              onDragOver={(e) => {
                if (on || !onDropLayers || !e.dataTransfer.types.includes(LAYERS_DRAG)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                setDropOn(entry.id)
              }}
              onDragLeave={() => setDropOn((cur) => (cur === entry.id ? null : cur))}
              onDrop={(e) => {
                setDropOn(null)
                const raw = e.dataTransfer.getData(LAYERS_DRAG)
                if (!raw || !onDropLayers) return
                e.preventDefault()
                try {
                  onDropLayers(entry.id, JSON.parse(raw) as string[])
                } catch {
                  // Not ours.
                }
              }}
            >
              <span className={s.slideRowLabel}>
                <span className="truncate">{entry.name}</span>
                {entry.dirty && <span className={s.entryDirty} title="Unsaved changes" />}
              </span>
              <span className={cx(s.thumb, s.entryThumb, on && s.thumbOn)}>
                <SlideViewAuto
                  transparency
                  still
                  slide={entry.slide}
                  timerSeconds={timerSeconds}
                  timerLabel={timerLabel}
                  timerActive={timerActive}
                  resolveAsset={resolveAsset}
                />
              </span>
            </button>
          )
        })}
      </div>
    </>
  )
}
