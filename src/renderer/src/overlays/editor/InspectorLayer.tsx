/**
 * Layer inspector: geometry, fill and stroke, opacity, corner radius and the
 * media options. Shown for shapes, icons and media, and reachable for any
 * layer when you need exact numbers.
 */
import { tr, trn } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React from 'react'
import type { Layer, LayerCondition, LayerShadow, LayerShowWhen, MediaAsset, MediaCrop, MediaFit, Rect } from '@shared/types'
import { isGradientFill } from '@shared/shape-geometry'
import { QR_TEXT_MAX } from '@shared/qr'
import { Badge, ColorField, cx, Input, Select } from '@/components/ui'
import { FitControls } from '@/components/media/FitControls'
import { LAYER_GLYPH, LAYER_KIND_NAME } from './LayerList'
import s from './editor.module.css'
import { NumberInput } from './NumberInput'
import type { AlignEdge } from './layer-order'
import { keyLabel } from '@/lib/chord'
import { normaliseAngle } from './rotate'
import { useStore } from '@/store'
import { useStableCallback } from '@/lib/useStableCallback'
import { AssetSelect } from './AssetSelect'

/** The layer with some of its fields set; one set to undefined is taken off. */
export const withPatch = (layer: Layer, patch: Partial<Record<string, unknown>>): Layer => {
  const next: Record<string, unknown> = { ...layer }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k]
    else next[k] = v
  }
  return next as unknown as Layer
}

/** A two-color gradient as the inspector edits it, read from a shape's fill when it is one it wrote. */
const GRADIENT = /^linear-gradient\(\s*(-?\d+(?:\.\d+)?)deg\s*,\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\))\s*,\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\))\s*\)$/i
const gradientOf = (fill: string): { angle: number; from: string; to: string } | null => {
  const m = GRADIENT.exec(fill.trim())
  return m ? { angle: Number(m[1]), from: m[2], to: m[3] } : null
}
const gradientCss = (g: { angle: number; from: string; to: string }): string => `linear-gradient(${g.angle}deg, ${g.from}, ${g.to})`

export interface InspectorLayerProps {
  layer: Layer | null
  media: MediaAsset[]
  onRect: (rect: Rect, coalesce?: string) => void
  /** Degrees clockwise, in (-180, 180]. */
  onRotation: (deg: number, coalesce?: string) => void
  onOpacity: (opacity: number) => void
  onFill: (color: string) => void
  /** `coalesce` keys a run of edits into one undo step: a dragged colour or a typed width is one. */
  onStroke: (stroke: { width: number; color: string } | null, coalesce?: string) => void
  onRadius: (radius: number, coalesce?: string) => void
  /** `coalesce` keys a run of edits into one undo step, as onRect's does. */
  onMedia: (
    patch: { assetId?: string; fit?: MediaFit; crop?: MediaCrop; loop?: boolean; autoplay?: boolean; muted?: boolean },
    coalesce?: string
  ) => void
  onPickMedia: (kind: 'image' | 'video' | 'media') => void
  /** A Video input layer's input and fit. */
  onVideoInput?: (patch: { inputId?: string | null; fit?: 'contain' | 'cover' | 'fill' }) => void
  onDuplicate: () => void
  onDelete: () => void
  /**
   * In a theme, a text box's part in it: one of its boxes, which slides' text
   * boxes of its name take the look of, or words shown on every slide.
   * `main` is the theme's own box, Text, which is always one.
   */
  themeBox?: { on: boolean; onChange: (on: boolean) => void }
  /** In a theme, whether slides' own pictures and videos fit inside this layer (shared/slide-box.ts). */
  slideBox?: { on: boolean; onChange: (on: boolean) => void }
  /** The text boxes a Visibility condition can name: the slide's, or the theme's. */
  boxNames: string[]
  /** The layer's Visibility (shared/visibility.ts); null is Always. */
  onShowWhen: (next: LayerShowWhen | null) => void
  /** Any of the layer's own fields: its shadow, a camera's zoom, a QR code's link. Undefined takes one off. */
  onPatch?: (patch: Partial<Record<string, unknown>>, coalesce?: string) => void
}

export const InspectorLayer: React.FC<InspectorLayerProps> = ({
  layer,
  media,
  onRect,
  onRotation,
  onOpacity,
  onFill,
  onStroke,
  onRadius,
  onMedia,
  onPickMedia,
  themeBox,
  slideBox,
  boxNames,
  onShowWhen,
  onDuplicate,
  onDelete,
  onVideoInput,
  onPatch
}) => {
  const videoInputs = useStore((st) => st.settings?.inputs?.video) ?? []
  const pickAsset = useStableCallback((assetId: string) => onMedia({ assetId }))
  if (!layer) {
    return (
      <div className={s.emptyPanel}>
        <span style={{ fontSize: 18, opacity: 0.5 }}>▢</span>
        <span>{tr('No layer selected')}</span>
      </div>
    )
  }

  const fill =
    layer.kind === 'shape' ? layer.fill : layer.kind === 'icon' ? layer.color : layer.kind === 'text' || layer.kind === 'timer' ? layer.style.color : null
  const framed = layer.kind === 'image' || layer.kind === 'video' || layer.kind === 'videoInput'
  const stroke =
    layer.kind === 'shape'
      ? layer.stroke
      : layer.kind === 'text' || layer.kind === 'timer'
        ? layer.style.stroke
        : framed
          ? (layer.stroke ?? null)
          : null
  const strokeable = layer.kind === 'shape' || layer.kind === 'text' || layer.kind === 'timer' || framed
  // A shape's fill can be a gradient of two colors.
  const gradient = layer.kind === 'shape' && isGradientFill(layer.fill) ? gradientOf(layer.fill) : null
  const patch = (p: Partial<Record<string, unknown>>, key?: string): void => onPatch?.(p, key && `${key}:${layer.id}`)
  // Round shapes and outlines have no corners to round: a radius field there would do nothing.
  const radius =
    layer.kind === 'image' ||
    layer.kind === 'video' ||
    layer.kind === 'videoInput' ||
    (layer.kind === 'shape' && (layer.shape === 'rectangle' || layer.shape === 'rounded'))
      ? layer.radius
      : null
  const isMedia = layer.kind === 'image' || layer.kind === 'video'

  const setRect = (patch: Partial<Rect>, key: string): void =>
    onRect({ ...layer.rect, ...patch }, `${key}:${layer.id}`)

  const radiusField =
    radius !== null ? (
      <label className={s.fieldLabel}>
        {tr('Corner radius')}
        <NumberInput
          className={s.numInput}
          aria-label={tr('Corner radius')}
          value={radius}
          min={0}
          max={2000}
          decimals={1}
          onCommit={(n) => n !== null && onRadius(n, `radius:${layer.id}`)}
        />
      </label>
    ) : null

  return (
    <>
      <div className={s.rowBetween}>
        <span style={{ fontWeight: 600, fontSize: 13 }} className="truncate">
          {shownName(layer.name)}
        </span>
        <Badge mono>
          {LAYER_GLYPH[layer.kind]} {LAYER_KIND_NAME[layer.kind]}
        </Badge>
      </div>

      {themeBox && (
        <label
          className={s.check}
          title={tr('Applies to slide text boxes with the same name')}
        >
          <input
            type="checkbox"
            aria-label={tr('Styles slides’ text of this name')}
            checked={themeBox.on}
            onChange={(e) => themeBox.onChange(e.target.checked)}
          />
          {tr('Styles slides’ “{name}” text', { name: layer.name })}
        </label>
      )}

      {slideBox && (
        <label className={s.check} title={tr('Scales slide content to fit this layer')}>
          <input type="checkbox" aria-label={tr('Slides fit inside')} checked={slideBox.on} onChange={(e) => slideBox.onChange(e.target.checked)} />
          {tr('Slides fit inside')}
        </label>
      )}

      <div className={s.two}>
        {(
          [
            ['X', layer.rect.x, -20000, (v: number) => setRect({ x: v }, 'x')],
            ['Y', layer.rect.y, -20000, (v: number) => setRect({ y: v }, 'y')],
            [tr('Width'), layer.rect.w, 8, (v: number) => setRect({ w: v }, 'w')],
            [tr('Height'), layer.rect.h, 8, (v: number) => setRect({ h: v }, 'h')]
          ] as Array<[string, number, number, (v: number) => void]>
        ).map(([label, value, min, set]) => (
          <label key={label} className={s.fieldLabel}>
            {label}
            <NumberInput
              className={s.numInput}
              aria-label={label}
              title={layer.locked ? tr('Unlock the layer first') : undefined}
              disabled={layer.locked}
              value={value}
              min={min}
              max={20000}
              decimals={1}
              onCommit={(n) => n !== null && set(n)}
            />
          </label>
        ))}
        <label className={s.fieldLabel}>
          {tr('Rotation')}
          <NumberInput
            className={s.numInput}
            aria-label={tr('Rotation')}
            title={layer.locked ? tr('Unlock the layer first') : tr('Degrees, clockwise')}
            disabled={layer.locked}
            value={layer.rotation ?? 0}
            min={-360}
            max={360}
            decimals={1}
            onCommit={(n) => n !== null && onRotation(normaliseAngle(n), `rot:${layer.id}`)}
          />
        </label>
      </div>

      {(fill !== null || strokeable) && (
        <div className={s.section}>
          <div className={s.secLabel}>{tr('Fill & stroke')}</div>
          {layer.kind === 'shape' && onPatch && (
            <div className={s.group} role="group" aria-label={tr('Fill type')}>
              {(['color', 'gradient'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className={cx(s.groupBtn, (kind === 'gradient') === isGradientFill(layer.fill) && s.groupBtnOn)}
                  onClick={() => {
                    if (kind === 'gradient' && !isGradientFill(layer.fill))
                      patch({ fill: gradientCss({ angle: 90, from: /^#|^rgb/i.test(layer.fill) ? layer.fill : '#3b82f6', to: '#111827' }) })
                    if (kind === 'color' && isGradientFill(layer.fill)) patch({ fill: gradient?.from ?? '#ffffff' })
                  }}
                >
                  {kind === 'color' ? tr('Color') : tr('Gradient')}
                </button>
              ))}
            </div>
          )}
          {fill !== null && !(layer.kind === 'shape' && isGradientFill(layer.fill)) && (
            <ColorField
              value={fill === 'transparent' ? '#ffffff' : fill}
              title={layer.kind === 'icon' ? tr('Icon color') : tr('Fill color')}
              width={150}
              onChange={onFill}
            />
          )}
          {layer.kind === 'shape' && isGradientFill(layer.fill) && (
            gradient ? (
              <div className={s.inline}>
                <ColorField value={gradient.from} title={tr('Gradient start color')} width={80} onChange={(hex) => patch({ fill: gradientCss({ ...gradient, from: hex }) }, 'gradfrom')} />
                <ColorField value={gradient.to} title={tr('Gradient end color')} width={80} onChange={(hex) => patch({ fill: gradientCss({ ...gradient, to: hex }) }, 'gradto')} />
                <NumberInput
                  className={s.numInput}
                  style={{ width: 64 }}
                  title={tr('Gradient angle, degrees')}
                  aria-label={tr('Gradient angle')}
                  value={gradient.angle}
                  min={-360}
                  max={360}
                  decimals={0}
                  onCommit={(n) => n !== null && patch({ fill: gradientCss({ ...gradient, angle: n }) }, 'gradangle')}
                />
              </div>
            ) : (
              <Input mono value={layer.fill} aria-label={tr('Gradient')} title={tr('CSS gradient')} onChange={(e) => patch({ fill: e.target.value }, 'gradcss')} style={{ height: 28 }} />
            )
          )}
          {strokeable && (
            <>
              <label className={s.check}>
                <input
                  type="checkbox"
                  checked={stroke !== null}
                  onChange={(e) => onStroke(e.target.checked ? { width: framed ? 6 : 3, color: '#ffffff' } : null)}
                />
                {framed ? tr('Border') : tr('Stroke')}
              </label>
              {stroke && (
                <div className={s.inline}>
                  <NumberInput
                    className={s.numInput}
                    style={{ width: 64 }}
                    title={tr('Stroke width')}
                    aria-label={tr('Stroke width')}
                    value={stroke.width}
                    min={0}
                    max={500}
                    decimals={2}
                    onCommit={(n) => n !== null && onStroke({ ...stroke, width: n }, `strokew:${layer.id}`)}
                  />
                  <ColorField
                    value={stroke.color}
                    title={tr('Stroke color')}
                    width={96}
                    onChange={(hex) => onStroke({ ...stroke, color: hex }, `strokec:${layer.id}`)}
                  />
                </div>
              )}
            </>
          )}
          <div className={s.inline} style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>
            {tr('Opacity')}
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(layer.opacity * 100)}
              aria-label={tr('Layer opacity')}
              onChange={(e) => onOpacity(Number(e.target.value) / 100)}
              style={{ flex: 1 }}
            />
            <span className={s.mono}>{Math.round(layer.opacity * 100)}%</span>
          </div>
          {radiusField}
        </div>
      )}

      {!strokeable && fill === null && (
        <div className={s.section}>
          <div className={s.inline} style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>
            {tr('Opacity')}
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(layer.opacity * 100)}
              aria-label={tr('Layer opacity')}
              onChange={(e) => onOpacity(Number(e.target.value) / 100)}
              style={{ flex: 1 }}
            />
            <span className={s.mono}>{Math.round(layer.opacity * 100)}%</span>
          </div>
          {radiusField}
        </div>
      )}

      {isMedia && (
        <div className={s.section}>
          <div className={s.secLabel}>{tr('Media')}</div>
          {/* What a person browses, and the file this layer already shows even when it is a deck's own picture. */}
          <AssetSelect
            media={media}
            kind="media"
            value={layer.assetId}
            title={tr('Media library asset')}
            empty={tr('No pictures or videos in the media library')}
            onPick={pickAsset}
          />
          <div className={s.inline}>
            <button
              type="button"
              className={s.textBtn}
              // Either kind: a Media layer takes a picture or a video.
              onClick={() => onPickMedia('media')}
            >
              {tr('Choose media…')}
            </button>
            {layer.url && (
              <Input mono value={layer.url} readOnly title={tr('Remote media URL')} style={{ height: 28 }} />
            )}
          </div>
          <FitControls
            fit={layer.fit}
            crop={layer.crop}
            onChange={(patch, coalesce) => onMedia(patch, coalesce && `${coalesce}:${layer.id}`)}
          />
          {layer.kind === 'video' && (
            <>
              <label className={s.check}>
                <input type="checkbox" checked={layer.autoplay} onChange={(e) => onMedia({ autoplay: e.target.checked })} />
                {tr('Autoplay video')}
              </label>
              <label className={s.check}>
                <input type="checkbox" checked={layer.loop} onChange={(e) => onMedia({ loop: e.target.checked })} />
                {tr('Loop')}
              </label>
              <label className={s.check} title={tr('Audience screens only')}>
                <input type="checkbox" checked={!layer.muted} onChange={(e) => onMedia({ muted: !e.target.checked })} />
                {tr('Play sound')}
              </label>
            </>
          )}
        </div>
      )}

      {layer.kind === 'videoInput' && (
        <div className={s.section}>
          <div className={s.secLabel}>{tr('Video input')}</div>
          {videoInputs.length === 0 ? (
            <p className={s.note}>{tr('No video inputs yet. Add one in Settings → Inputs')}</p>
          ) : (
            <Select
              value={layer.inputId ?? ''}
              aria-label={tr('Video input')}
              onChange={(e) => onVideoInput?.({ inputId: e.target.value || null })}
              options={[
                ...(layer.inputId && !videoInputs.some((v) => v.id === layer.inputId) ? [{ value: layer.inputId, label: tr('Not available') }] : []),
                ...(!layer.inputId ? [{ value: '', label: tr('Choose an input') }] : []),
                ...videoInputs.map((v) => ({ value: v.id, label: v.name }))
              ]}
            />
          )}
          <label className={s.fieldLabel}>
            {tr('Fit')}
            <Select
              value={layer.fit}
              aria-label={tr('Fit')}
              onChange={(e) => onVideoInput?.({ fit: e.target.value as 'contain' | 'cover' | 'fill' })}
              options={[
                { value: 'cover', label: tr('Scale to Fill') },
                { value: 'contain', label: tr('Scale to Fit') },
                { value: 'fill', label: tr('Stretch to Fill') }
              ]}
            />
          </label>
        </div>
      )}

      {layer.kind === 'videoInput' && onPatch && (
        <div className={s.section}>
          <div className={s.secLabel}>{tr('Framing')}</div>
          <div className={s.two} style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            {(
              [
                [tr('Zoom'), 'scale', 1, 1, 8, 2],
                ['X %', 'x', 0, -100, 100, 1],
                ['Y %', 'y', 0, -100, 100, 1]
              ] as const
            ).map(([label, key, rest, min, max, places]) => (
              <label key={key} className={s.fieldLabel}>
                {label}
                <NumberInput
                  className={s.numInput}
                  aria-label={key === 'scale' ? tr('Camera zoom') : key === 'x' ? tr('Camera x') : tr('Camera y')}
                  value={layer.crop?.[key] ?? rest}
                  min={min}
                  max={max}
                  decimals={places}
                  onCommit={(n) => {
                    if (n === null) return
                    const crop: MediaCrop = { scale: 1, x: 0, y: 0, ...layer.crop, [key]: n }
                    patch({ crop: crop.scale === 1 && crop.x === 0 && crop.y === 0 ? undefined : crop }, 'crop')
                  }}
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {layer.kind === 'qr' && onPatch && (
        <div className={s.section}>
          <div className={s.secLabel}>{tr('QR code')}</div>
          <label className={s.fieldLabel}>
            {tr('Link or text')}
            <Input
              value={layer.text}
              maxLength={QR_TEXT_MAX}
              aria-label={tr('QR code link')}
              placeholder="https://"
              onChange={(e) => patch({ text: e.target.value }, 'qrtext')}
              style={{ height: 28 }}
            />
          </label>
          <div className={s.inline}>
            <ColorField value={layer.color} title={tr('Code color')} width={96} onChange={(hex) => patch({ color: hex }, 'qrcolor')} />
            <label className={s.check}>
              <input
                type="checkbox"
                checked={layer.background !== null}
                aria-label={tr('QR code background')}
                onChange={(e) => patch({ background: e.target.checked ? '#ffffff' : null })}
              />
              {tr('Background')}
            </label>
            {layer.background !== null && (
              <ColorField value={layer.background} title={tr('Background color')} width={96} onChange={(hex) => patch({ background: hex }, 'qrbg')} />
            )}
          </div>
          <label className={s.fieldLabel}>
            {tr('Margin (squares)')}
            <NumberInput className={s.numInput} aria-label={tr('QR code margin')} value={layer.margin} min={0} max={8} decimals={0} onCommit={(n) => n !== null && patch({ margin: n })} />
          </label>
        </div>
      )}

      {onPatch && <ShadowFields shadow={layer.shadow ?? null} onChange={(shadow, key) => patch({ shadow: shadow ?? undefined }, key)} />}

      {/* A theme's text box is where slides' words go, and shows with them: a theme keeps no Visibility for it. */}
      {!themeBox?.on && <LayerVisibility layer={layer} boxNames={boxNames} onShowWhen={onShowWhen} />}

      <div className={s.actions}>
        <button type="button" className={s.actionBtn} title={tr('Duplicate layer ({key})', { key: keyLabel('Mod+D') })} onClick={onDuplicate}>
          {tr('Duplicate')}
        </button>
        <button type="button" className={cx(s.actionBtn, s.actionDanger)} title={tr('Delete layer (Del)')} onClick={onDelete}>
          {tr('Delete')}
        </button>
      </div>
    </>
  )
}

/** A drop shadow that follows the layer's outline. */
const ShadowFields: React.FC<{ shadow: LayerShadow | null; onChange: (next: LayerShadow | null, coalesce?: string) => void }> = ({ shadow, onChange }) => (
  <div className={s.section}>
    <label className={s.check}>
      <input
        type="checkbox"
        aria-label={tr('Shadow')}
        checked={shadow !== null}
        onChange={(e) => onChange(e.target.checked ? { x: 0, y: 12, blur: 32, color: 'rgba(0,0,0,0.55)' } : null)}
      />
      {tr('Shadow')}
    </label>
    {shadow && (
      <>
        <div className={s.two} style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
          {(
            [
              ['X', 'x', -500, 500],
              ['Y', 'y', -500, 500],
              [tr('Blur'), 'blur', 0, 500]
            ] as const
          ).map(([label, key, min, max]) => (
            <label key={key} className={s.fieldLabel}>
              {label}
              <NumberInput
                className={s.numInput}
                aria-label={key === 'x' ? tr('Shadow x') : key === 'y' ? tr('Shadow y') : tr('Shadow blur')}
                value={shadow[key]}
                min={min}
                max={max}
                decimals={0}
                onCommit={(n) => n !== null && onChange({ ...shadow, [key]: n }, `shadow${key}`)}
              />
            </label>
          ))}
        </div>
        <ColorField value={shadow.color} title={tr('Shadow color')} width={150} onChange={(hex) => onChange({ ...shadow, color: hex }, 'shadowcolor')} />
      </>
    )}
  </div>
)

/**
 * Visibility, as ProPresenter's: the layer shows on the screens only while
 * its conditions hold, each naming a text box that has words or has none.
 * A theme's accent bar set to "Text has text" goes with the words.
 */
const LayerVisibility: React.FC<{
  layer: Layer
  boxNames: string[]
  onShowWhen: (next: LayerShowWhen | null) => void
}> = ({ layer, boxNames, onShowWhen }) => {
  const when = layer.showWhen ?? null
  // Its own name is no condition on itself.
  const others = boxNames.filter((n) => n !== layer.name)
  const first = others[0] ?? boxNames[0] ?? 'Text'
  const set = (next: LayerShowWhen | null): void => onShowWhen(next && next.conditions.length ? next : null)
  const change = (i: number, patch: Partial<LayerCondition>): void => {
    if (!when) return
    set({ ...when, conditions: when.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) })
  }
  return (
    <div className={s.section} data-layer-visibility="">
      <div className={s.secLabel}>{tr('Visibility')}</div>
      <Select
        title={tr('Shown')}
        aria-label={tr('Shown')}
        value={when ? when.match : 'always'}
        onChange={(e) => {
          const v = e.target.value
          if (v === 'always') set(null)
          else set({ match: v === 'any' ? 'any' : 'all', conditions: when?.conditions.length ? when.conditions : [{ box: first, test: 'has-text' }] })
        }}
        options={[
          { value: 'always', label: tr('Always') },
          { value: 'all', label: tr('When all of these are met') },
          { value: 'any', label: tr('When any of these is met') }
        ]}
      />
      {when?.conditions.map((c, i) => (
        <div key={i} className={s.inline} data-layer-condition={i}>
          <Select
            title={tr('Text box')}
            aria-label={tr('Text box')}
            value={c.box}
            onChange={(e) => change(i, { box: e.target.value })}
            // A box no longer on the slide stays listed, so the condition reads as it was set.
            options={[...new Set([...others, ...(others.includes(c.box) ? [] : [c.box])])].map((n) => ({ value: n, label: n }))}
            style={{ flex: 1, minWidth: 0 }}
          />
          <Select
            title={tr('Condition')}
            aria-label={tr('Condition')}
            value={c.test}
            onChange={(e) => change(i, { test: e.target.value === 'no-text' ? 'no-text' : 'has-text' })}
            options={[
              { value: 'has-text', label: tr('Has text') },
              { value: 'no-text', label: tr('Has no text') }
            ]}
            style={{ flex: 1, minWidth: 0 }}
          />
          <button
            type="button"
            className={s.miniBtn}
            title={tr('Remove condition')}
            aria-label={tr('Remove condition')}
            onClick={() => set({ ...when, conditions: when.conditions.filter((_, j) => j !== i) })}
          >
            ×
          </button>
        </div>
      ))}
      {when && (
        <button
          type="button"
          className={s.textBtn}
          onClick={() => set({ ...when, conditions: [...when.conditions, { box: first, test: 'has-text' }] })}
        >
          {tr('+ Condition')}
        </button>
      )}
    </div>
  )
}

const alignments = (): Array<[AlignEdge, string, string]> => [
  ['left', '⇤', tr('Align left')],
  ['center', '↔', tr('Align center')],
  ['right', '⇥', tr('Align right')],
  ['top', '⤒', tr('Align top')],
  ['middle', '↕', tr('Align middle')],
  ['bottom', '⤓', tr('Align bottom')]
]

export interface InspectorLayersProps {
  layers: Layer[]
  onAlign: (edge: AlignEdge) => void
  onOpacity: (opacity: number) => void
  onDuplicate: () => void
  onDelete: () => void
}

/** Several layers picked: what can be done to all of them at once. */
export const InspectorLayers: React.FC<InspectorLayersProps> = ({ layers, onAlign, onOpacity, onDuplicate, onDelete }) => {
  const opacity = Math.round((layers.reduce((sum, l) => sum + l.opacity, 0) / layers.length) * 100)
  const same = layers.every((l) => Math.round(l.opacity * 100) === Math.round(layers[0].opacity * 100))
  return (
    <>
      <div className={s.section}>
        <div className={s.secLabel}>{trn(layers.length, '{n} layers selected', '{n} layers selected')}</div>
        <div className={s.inline} role="group" aria-label={tr('Align')}>
          {alignments().map(([edge, glyph, label]) => (
            <button key={edge} type="button" className={s.actionBtn} title={label} aria-label={label} onClick={() => onAlign(edge)}>
              {glyph}
            </button>
          ))}
        </div>
        <div className={s.inline} style={{ fontSize: 12, color: 'var(--fg-subtle)' }}>
          {tr('Opacity')}
          <input
            type="range"
            min={0}
            max={100}
            value={opacity}
            aria-label={tr('Opacity of the selected layers')}
            onChange={(e) => onOpacity(Number(e.target.value) / 100)}
            style={{ flex: 1 }}
          />
          <span className={s.mono}>{same ? `${opacity}%` : tr('Mixed')}</span>
        </div>
      </div>
      <div className={s.actions}>
        <button type="button" className={s.actionBtn} title={tr('Duplicate layers ({key})', { key: keyLabel('Mod+D') })} onClick={onDuplicate}>
          {tr('Duplicate')}
        </button>
        <button type="button" className={cx(s.actionBtn, s.actionDanger)} title={tr('Delete layers (Del)')} onClick={onDelete}>
          {tr('Delete')}
        </button>
      </div>
    </>
  )
}
