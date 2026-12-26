/**
 * Layer stack for the current slide. The list order *is* the z-order in
 * `slide.layers`: the last row draws on top, dragging a row rewrites the
 * array, the eye really removes the layer from the render, and the padlock
 * keeps it where it is on the canvas (no move, resize, rotate or Delete key).
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useState } from 'react'
import type { Layer, LayerKind } from '@shared/types'
import { CameraIcon, LockIcon, cx } from '@/components/ui'
import s from './editor.module.css'
import { LAYERS_DRAG } from './EntryList'
import { pickHow, type PickHow } from './layer-select'

export const LAYER_GLYPH: Record<LayerKind, React.ReactNode> = {
  text: 'T',
  timer: '◷',
  html: '</>',
  icon: '✦',
  shape: '▢',
  image: '▣',
  video: '▶',
  // An icon, not ◉: that is the row's own visibility mark.
  videoInput: <CameraIcon size={12} />,
  qr: '▦'
}

/** A layer's kind in words: "video input", not its stored name. */
export const LAYER_KIND_NAME: Record<LayerKind, string> = {
  get text() { return tr('text') },
  get timer() { return tr('timer') },
  html: 'html',
  get icon() { return tr('icon') },
  get shape() { return tr('shape') },
  get image() { return tr('image') },
  get video() { return tr('video') },
  get videoInput() { return tr('video input') },
  get qr() { return tr('QR code') }
}

export interface LayerListProps {
  layers: Layer[]
  selection: string[]
  /** Command or Ctrl toggles a layer, Shift takes a run of them: see layer-select. */
  onSelect: (id: string, how: PickHow) => void
  onToggleVisible: (id: string) => void
  onToggleLock: (id: string) => void
  onReorder: (from: number, to: number) => void
  onContextMenu: (id: string, e: React.MouseEvent) => void
}

export const LayerList: React.FC<LayerListProps> = ({
  layers,
  selection,
  onSelect,
  onToggleVisible,
  onToggleLock,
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
    <div className={s.layersWrap} data-editor-layers>
      <div className={s.sectionHead}>
        <span className={s.secLabel}>{tr('Layers ({count})', { count: layers.length })}</span>
        <span style={{ fontSize: 10, color: 'var(--fg-ghost)' }}>{tr('back → front')}</span>
      </div>
      <div className={s.layersScroll} onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        {layers.length === 0 ? (
          <p className={s.note} style={{ padding: '4px 4px 0' }}>
            {tr('No layers')}
          </p>
        ) : (
          layers.map((l, i) => (
            <div
              key={l.id}
              data-editor-layer={l.id}
              data-selected={selection.includes(l.id) || undefined}
              className={cx(
                s.layerRow,
                selection.includes(l.id) && s.layerRowOn,
                !l.visible && s.layerHidden,
                l.locked && s.layerLocked,
                drag === i && s.dragging,
                over?.i === i && (over.after ? s.dropAfter : s.dropBefore)
              )}
              onContextMenu={(e) => onContextMenu(l.id, e)}
              draggable
              onDragStart={(e) => {
                setDrag(i)
                e.dataTransfer.effectAllowed = 'copyMove'
                // Dropped on another theme, prop or message theme in the rail, it and the rest of the selection are copied there.
                e.dataTransfer.setData(LAYERS_DRAG, JSON.stringify(selection.includes(l.id) ? selection : [l.id]))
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
                title={l.visible ? tr('Hide layer') : tr('Show layer')}
                aria-label={l.visible ? tr('Hide {name}', { name: shownName(l.name) }) : tr('Show {name}', { name: shownName(l.name) })}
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
                title={shownName(l.name)}
                onClick={(e) => onSelect(l.id, pickHow(e))}
              >
                <span className={s.layerGlyph}>{LAYER_GLYPH[l.kind]}</span>
                <span className={s.layerName}>{shownName(l.name)}</span>
              </button>
              <button
                type="button"
                className={cx(s.lockBtn, l.locked && s.lockBtnOn)}
                title={l.locked ? tr('Unlock') : tr('Lock')}
                aria-label={l.locked ? tr('Unlock {name}', { name: shownName(l.name) }) : tr('Lock {name}', { name: shownName(l.name) })}
                aria-pressed={l.locked}
                onClick={(e) => {
                  e.stopPropagation()
                  onToggleLock(l.id)
                }}
              >
                <LockIcon open={!l.locked} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
