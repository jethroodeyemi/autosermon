/**
 * Layer stack for the current slide. The list order *is* the z-order in
 * `slide.layers`: the last row draws on top, dragging a row rewrites the
 * array, and the eye really removes the layer from the render.
 */
import React, { useState } from 'react'
import type { Layer, LayerKind } from '@shared/types'
import { cx } from '@/components/ui'
import s from './editor.module.css'

export const LAYER_GLYPH: Record<LayerKind, string> = {
  text: 'T',
  timer: '◷',
  html: '</>',
  icon: '✦',
  shape: '▢',
  image: '▣',
  video: '▶'
}

export interface LayerListProps {
  layers: Layer[]
  selection: string[]
  onSelect: (id: string, additive: boolean) => void
  onToggleVisible: (id: string) => void
  onReorder: (from: number, to: number) => void
  onContextMenu: (id: string, e: React.MouseEvent) => void
}

export const LayerList: React.FC<LayerListProps> = ({
  layers,
  selection,
  onSelect,
  onToggleVisible,
  onReorder,
  onContextMenu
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
    <div className={s.layersWrap}>
      <div className={s.sectionHead}>
        <span className={s.secLabel}>Layers ({layers.length})</span>
        <span style={{ fontSize: 10, color: 'var(--fg-ghost)' }} title="The bottom row is the back of the slide">
          back → front
        </span>
      </div>
      <div className={s.layersScroll} onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        {layers.length === 0 ? (
          <p className={s.note} style={{ padding: '4px 4px 0' }}>
            No layers on this slide. Use the toolbar above to add a text box, timer, shape or HTML layer.
          </p>
        ) : (
          layers.map((l, i) => (
            <div
              key={l.id}
              className={cx(
                s.layerRow,
                selection.includes(l.id) && s.layerRowOn,
                !l.visible && s.layerHidden,
                drag === i && s.dragging,
                over?.i === i && (over.after ? s.dropAfter : s.dropBefore)
              )}
              onContextMenu={(e) => onContextMenu(l.id, e)}
              draggable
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
              <span className={s.grip} aria-hidden>
                ⋮⋮
              </span>
              <button
                type="button"
                className={s.eyeBtn}
                title={l.visible ? 'Hide layer' : 'Show layer'}
                aria-label={l.visible ? `Hide ${l.name}` : `Show ${l.name}`}
                aria-pressed={!l.visible}
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleVisible(l.id)
                }}
              >
                {l.visible ? '◉' : '◌'}
              </button>
              <button
                type="button"
                className={s.layerMain}
                title={`${l.name} · right-click for options · drag to reorder`}
                onClick={(e) => onSelect(l.id, e.shiftKey)}
              >
                <span className={s.layerGlyph}>{LAYER_GLYPH[l.kind]}</span>
                <span className={s.layerName}>{l.name}</span>
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
