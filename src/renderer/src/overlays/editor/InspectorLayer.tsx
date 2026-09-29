/**
 * Layer inspector: geometry, fill and stroke, opacity, corner radius and the
 * media options. Shown for shapes, icons and media, and reachable for any
 * layer when you need exact numbers.
 */
import React from 'react'
import type { Layer, MediaAsset, MediaFit, Rect } from '@shared/types'
import { Badge, ColorField, cx, Input, Select } from '@/components/ui'
import { LAYER_GLYPH } from './LayerList'
import s from './editor.module.css'
import { keyLabel } from '@/lib/chord'

export interface InspectorLayerProps {
  layer: Layer | null
  media: MediaAsset[]
  onRect: (rect: Rect, coalesce?: string) => void
  onOpacity: (opacity: number) => void
  onFill: (color: string) => void
  onStroke: (stroke: { width: number; color: string } | null) => void
  onRadius: (radius: number) => void
  onMedia: (patch: { assetId?: string; fit?: MediaFit; loop?: boolean; autoplay?: boolean }) => void
  onPickMedia: (kind: 'image' | 'video') => void
  onDuplicate: () => void
  onDelete: () => void
}

const num = (v: string, fallback: number): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export const InspectorLayer: React.FC<InspectorLayerProps> = ({
  layer,
  media,
  onRect,
  onOpacity,
  onFill,
  onStroke,
  onRadius,
  onMedia,
  onPickMedia,
  onDuplicate,
  onDelete
}) => {
  if (!layer) {
    return (
      <div className={s.emptyPanel}>
        <span style={{ fontSize: 18, opacity: 0.5 }}>▢</span>
        <span>
          Nothing is selected. Click a layer on the canvas or in the layer list to set its exact position, size and
          fill.
        </span>
      </div>
    )
  }

  const fill =
    layer.kind === 'shape' ? layer.fill : layer.kind === 'icon' ? layer.color : layer.kind === 'text' || layer.kind === 'timer' ? layer.style.color : null
  const stroke = layer.kind === 'shape' ? layer.stroke : layer.kind === 'text' || layer.kind === 'timer' ? layer.style.stroke : null
  const strokeable = layer.kind === 'shape' || layer.kind === 'text' || layer.kind === 'timer'
  const radius = layer.kind === 'shape' || layer.kind === 'image' || layer.kind === 'video' ? layer.radius : null
  const isMedia = layer.kind === 'image' || layer.kind === 'video'
  const assets = media.filter((m) => m.kind === (layer.kind === 'video' ? 'video' : 'image'))

  const setRect = (patch: Partial<Rect>, key: string): void =>
    onRect({ ...layer.rect, ...patch }, `${key}:${layer.id}`)

  return (
    <>
      <div className={s.rowBetween}>
        <span style={{ fontWeight: 600, fontSize: 13 }} className="truncate">
          {layer.name}
        </span>
        <Badge mono title={`${layer.kind} layer`}>
          {LAYER_GLYPH[layer.kind]} {layer.kind}
        </Badge>
      </div>

      <div className={s.two}>
        {(
          [
            ['X', layer.rect.x, (v: number) => setRect({ x: v }, 'x'), 'Left edge in canvas units'],
            ['Y', layer.rect.y, (v: number) => setRect({ y: v }, 'y'), 'Top edge in canvas units'],
            ['Width', layer.rect.w, (v: number) => setRect({ w: Math.max(8, v) }, 'w'), 'Width in canvas units'],
            ['Height', layer.rect.h, (v: number) => setRect({ h: Math.max(8, v) }, 'h'), 'Height in canvas units']
          ] as Array<[string, number, (v: number) => void, string]>
        ).map(([label, value, set, title]) => (
          <label key={label} className={s.fieldLabel}>
            {label}
            <input
              className={s.numInput}
              inputMode="numeric"
              title={title}
              value={Math.round(value)}
              onChange={(e) => set(num(e.target.value, value))}
            />
          </label>
        ))}
      </div>

      {(fill !== null || strokeable) && (
        <div className={s.section}>
          <div className={s.secLabel}>Fill &amp; stroke</div>
          {fill !== null && (
            <ColorField
              value={fill === 'transparent' ? '#ffffff' : fill}
              title={layer.kind === 'icon' ? 'Icon color' : 'Fill color'}
              width={150}
              onChange={onFill}
            />
          )}
          {strokeable && (
            <>
              <label className={s.check} title="Outline the layer">
                <input
                  type="checkbox"
                  checked={stroke !== null}
                  onChange={(e) => onStroke(e.target.checked ? { width: 3, color: '#ffffff' } : null)}
                />
                Stroke
              </label>
              {stroke && (
                <div className={s.inline}>
                  <input
                    className={s.numInput}
                    style={{ width: 64 }}
                    inputMode="numeric"
                    title="Stroke width in canvas units"
                    aria-label="Stroke width"
                    value={stroke.width}
                    onChange={(e) => onStroke({ ...stroke, width: Math.max(0, num(e.target.value, stroke.width)) })}
                  />
                  <ColorField
                    value={stroke.color}
                    title="Stroke color"
                    width={96}
                    onChange={(hex) => onStroke({ ...stroke, color: hex })}
                  />
                </div>
              )}
            </>
          )}
          <div className={s.inline} style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>
            Opacity
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(layer.opacity * 100)}
              title="Layer opacity"
              aria-label="Layer opacity"
              onChange={(e) => onOpacity(Number(e.target.value) / 100)}
              style={{ flex: 1 }}
            />
            <span className={s.mono}>{Math.round(layer.opacity * 100)}%</span>
          </div>
          {radius !== null && (
            <label className={s.fieldLabel}>
              Corner radius
              <input
                className={s.numInput}
                inputMode="numeric"
                title="Corner radius in canvas units"
                value={radius}
                onChange={(e) => onRadius(Math.max(0, num(e.target.value, radius)))}
              />
            </label>
          )}
        </div>
      )}

      {!strokeable && fill === null && (
        <div className={s.section}>
          <div className={s.inline} style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>
            Opacity
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(layer.opacity * 100)}
              title="Layer opacity"
              aria-label="Layer opacity"
              onChange={(e) => onOpacity(Number(e.target.value) / 100)}
              style={{ flex: 1 }}
            />
            <span className={s.mono}>{Math.round(layer.opacity * 100)}%</span>
          </div>
          {radius !== null && (
            <label className={s.fieldLabel}>
              Corner radius
              <input
                className={s.numInput}
                inputMode="numeric"
                title="Corner radius in canvas units"
                value={radius}
                onChange={(e) => onRadius(Math.max(0, num(e.target.value, radius)))}
              />
            </label>
          )}
        </div>
      )}

      {isMedia && (
        <div className={s.section}>
          <div className={s.secLabel}>Media</div>
          {assets.length === 0 ? (
            <p className={s.note}>Nothing in the media library yet.</p>
          ) : (
            <Select
              value={layer.assetId ?? ''}
              title="Media library asset"
              onChange={(e) => onMedia({ assetId: e.target.value })}
              options={assets.map((a) => ({ value: a.id, label: a.name }))}
            />
          )}
          <div className={s.inline}>
            <button
              type="button"
              className={s.textBtn}
              title="Import or choose media"
              onClick={() => onPickMedia(layer.kind === 'video' ? 'video' : 'image')}
            >
              Choose media…
            </button>
            {layer.url && (
              <Input mono value={layer.url} readOnly title="Remote media URL" style={{ height: 28 }} />
            )}
          </div>
          <div className={s.secLabel} style={{ marginTop: 2 }}>
            Media fit
          </div>
          <div className={s.group}>
            {(
              [
                ['contain', 'Contain', 'Fit the whole frame inside the box'],
                ['cover', 'Cover', 'Fill the box, cropping the overflow'],
                ['fill', 'Fill', 'Stretch to the box']
              ] as Array<[MediaFit, string, string]>
            ).map(([value, label, title]) => (
              <button
                key={value}
                type="button"
                className={cx(s.groupBtn, layer.fit === value && s.groupBtnOn)}
                title={title}
                aria-pressed={layer.fit === value}
                onClick={() => onMedia({ fit: value })}
              >
                {label}
              </button>
            ))}
          </div>
          {layer.kind === 'video' && (
            <>
              <label className={s.check} title="Start playing as soon as the slide appears">
                <input type="checkbox" checked={layer.autoplay} onChange={(e) => onMedia({ autoplay: e.target.checked })} />
                Autoplay video
              </label>
              <label className={s.check} title="Repeat the clip while the slide is live">
                <input type="checkbox" checked={layer.loop} onChange={(e) => onMedia({ loop: e.target.checked })} />
                Loop
              </label>
            </>
          )}
        </div>
      )}

      <div className={s.actions}>
        <button type="button" className={s.actionBtn} title={`Duplicate layer (${keyLabel('Mod+D')})`} onClick={onDuplicate}>
          Duplicate
        </button>
        <button type="button" className={cx(s.actionBtn, s.actionDanger)} title="Delete layer (Del)" onClick={onDelete}>
          Delete
        </button>
      </div>
    </>
  )
}
