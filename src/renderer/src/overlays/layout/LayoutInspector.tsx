/**
 * The display-layout inspector.
 *
 * Every control here writes straight into the working DisplayLayout, so the
 * stage next door repaints as the operator drags. Text controls act on the
 * region chosen in "Editing"; the background controls act on the layout.
 */
import React, { useEffect, useRef, useState } from 'react'
import type {
  Background,
  DisplayLayout,
  LayoutRegionKind,
  MediaAsset,
  TextAlign,
  TextStyle,
  Theme,
  VerticalAlign
} from '@shared/types'
import { PRESET_BACKGROUNDS } from '@shared/defaults'
import { isBrowsable } from '@shared/media'
import {
  Button,
  Empty,
  Input,
  Popover,
  Segmented,
  Select,
  Spinner,
  cx,
  useMenu,
  type MenuItemSpec
} from '@/components/ui'
import { FitControls } from '@/components/media/FitControls'
import { FONTS } from '../editor/InspectorText'
import { HexField } from './HexField'
import s from './layout.module.css'

/** The five swatches the design shows, in the design's order. */
const SWATCHES = [4, 1, 0, 2, 3].map((i) => PRESET_BACKGROUNDS[i])

/** The slide editor's fonts: the ones the app carries, then ones every computer has. */
const FONT_VALUES = FONTS.map((f) => f.value)

/** Sensible starting point when the operator switches Size to Custom. */
const CUSTOM_SIZE: Record<LayoutRegionKind, number> = {
  scripture: 80,
  reference: 48,
  note: 54,
  timer: 120,
  message: 90
}

const GRADIENT = (accent: string, depth: string): string =>
  `radial-gradient(ellipse at 30% 30%,${accent},${depth} 70%)`

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** Best-effort hex for a colour that may already be rgb()/rgba(). */
export const toHex = (color: string | null | undefined, fallback = '#000000'): string => {
  if (!color) return fallback
  const v = color.trim()
  const six = v.match(/^#([0-9a-f]{6})$/i)
  if (six) return `#${six[1].toLowerCase()}`
  const three = v.match(/^#([0-9a-f]{3})$/i)
  if (three) {
    return `#${three[1]
      .split('')
      .map((c) => c + c)
      .join('')
      .toLowerCase()}`
  }
  const rgb = v.match(/rgba?\(([^)]+)\)/i)
  if (rgb) {
    const parts = rgb[1].split(',').map((p) => Number(p.trim()))
    return `#${parts
      .slice(0, 3)
      .map((n) => clamp(Math.round(Number.isFinite(n) ? n : 0), 0, 255).toString(16).padStart(2, '0'))
      .join('')}`
  }
  return fallback
}

/** Rewrites a colour with a new alpha so box opacity survives a round-trip. */
export const withAlpha = (color: string | null | undefined, alpha: number): string => {
  const a = Math.round(clamp(alpha, 0, 1) * 100) / 100
  const hex = toHex(color, '#020617')
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** Pulls the two colours out of a preset gradient so the fields stay live. */
const gradientColors = (value: string): { accent: string; depth: string } => {
  const found = value.match(/#[0-9a-fA-F]{3,8}/g)
  return {
    accent: toHex(found?.[0], '#059669'),
    depth: toHex(found?.[1], '#064e3b')
  }
}

/**
 * The font size in pixels, typed: kept as typed while the field is in use and
 * clamped when it is left, so the "5" on the way to "50" is not made an 8.
 */
const SizeInput: React.FC<{ value: number; onChange: (n: number) => void }> = ({ value, onChange }) => {
  const [draft, setDraft] = useState(String(value))
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setDraft(String(value))
  }, [value])
  const valid = (text: string): number | null => {
    const n = Number(text)
    return text.trim() !== '' && Number.isFinite(n) && n >= 8 && n <= 400 ? Math.round(n) : null
  }
  return (
    <Input
      mono
      type="number"
      min={8}
      max={400}
      aria-label="Font size in pixels"
      value={draft}
      onFocus={() => {
        editing.current = true
      }}
      onChange={(e) => {
        setDraft(e.target.value)
        const n = valid(e.target.value)
        if (n !== null && n !== value) onChange(n)
      }}
      onBlur={() => {
        editing.current = false
        const n = Number(draft)
        const next = draft.trim() === '' || !Number.isFinite(n) ? value : clamp(Math.round(n), 8, 400)
        setDraft(String(next))
        if (next !== value) onChange(next)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      style={{ height: 28, width: '100%' }}
    />
  )
}

const Label: React.FC<{ children: React.ReactNode; value?: React.ReactNode }> = ({ children, value }) => (
  <div className={s.label}>
    <span>{children}</span>
    {value !== undefined && <span className={s.labelValue}>{value}</span>}
  </div>
)

const Check: React.FC<{
  label: React.ReactNode
  checked: boolean
  onChange: (next: boolean) => void
  title?: string
  disabled?: boolean
}> = ({ label, checked, onChange, title, disabled }) => (
  <label className={cx(s.check, disabled && s.checkDisabled)} title={title}>
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
    {label}
  </label>
)

const Range: React.FC<{
  value: number
  min: number
  max: number
  step?: number
  label: React.ReactNode
  read: string
  title: string
  onChange: (n: number) => void
}> = ({ value, min, max, step = 1, label, read, title, onChange }) => (
  <div className={s.rangeRow}>
    <span>{label}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      title={title}
      aria-label={title}
      onChange={(e) => onChange(Number(e.target.value))}
    />
    <span className="mono" style={{ color: 'var(--fg-muted)', minWidth: 38, textAlign: 'right' }}>
      {read}
    </span>
  </div>
)

export interface LayoutInspectorProps {
  layout: DisplayLayout
  regionKind: LayoutRegionKind
  regionOptions: Array<{ value: LayoutRegionKind; label: string }>
  onRegionKind: (kind: LayoutRegionKind) => void
  /** `coalesce` keys a run of edits into one undo step: a dragged slider or colour is one. */
  onLayout: (mutate: (l: DisplayLayout) => DisplayLayout, coalesce?: string) => void
  onStyle: (patch: Partial<TextStyle>) => void
  onPreset: (preset: 'lower' | 'full') => void
  media: MediaAsset[]
  importing: boolean
  onImportMedia: () => void
  /** Every surface this theme could be put on, and whether it is on it. */
  attachments: Array<{ id: string; name: string; on: boolean; kind: 'display' | 'placeholder' }>
  onAttach: (outputId: string, on: boolean) => void
  /** Raised while a popover owns the Escape key. */
  onPopoverChange: (open: boolean) => void
}

export const LayoutInspector: React.FC<LayoutInspectorProps> = ({
  layout,
  regionKind,
  regionOptions,
  onRegionKind,
  onLayout,
  onStyle,
  onPreset,
  media,
  importing,
  onImportMedia,
  attachments,
  onAttach,
  onPopoverChange
}) => {
  const { menu, openUnder } = useMenu()
  const [strokeOpen, setStrokeOpen] = useState(false)
  const [shadowOpen, setShadowOpen] = useState(false)

  useEffect(() => {
    onPopoverChange(strokeOpen || shadowOpen)
  }, [strokeOpen, shadowOpen, onPopoverChange])

  const region = layout.regions.find((r) => r.kind === regionKind) ?? layout.regions[0]

  if (!region) {
    return (
      <aside className={s.inspector}>
        <Empty dashed>
          No regions
          <Button size="md" onClick={() => onPreset(layout.preset === 'lower' ? 'lower' : 'full')}>
            Restore regions
          </Button>
        </Empty>
      </aside>
    )
  }

  const st = region.style
  const bg = layout.background
  const grad = gradientColors(bg.type === 'gradient' ? bg.value : '')
  const isScripture = layout.target === 'scripture'
  const boxOn = st.boxBackground !== null

  const setBackground = (patch: Partial<Background>, coalesce?: string): void =>
    onLayout((l) => ({ ...l, background: { ...l.background, ...patch } }), coalesce)

  // Pictures and videos are one choice, Media, as in the slide editor: the file chosen sets which.
  const isMedia = bg.type === 'image' || bg.type === 'video'
  const pool = media.filter((m) => (m.kind === 'image' || m.kind === 'video') && (isBrowsable(m) || m.id === bg.assetId))
  const chosen = pool.find((m) => m.id === bg.assetId) ?? null
  const mediaItems: MenuItemSpec[] = [
    ...(pool.length === 0
      ? [{ label: 'No pictures or videos in the media library', header: true } as MenuItemSpec]
      : pool.slice(0, 40).map<MenuItemSpec>((m) => ({
          label: m.name,
          checked: m.id === bg.assetId,
          onSelect: () =>
            setBackground({
              assetId: m.id,
              type: m.kind === 'video' ? 'video' : 'image',
              ...(m.kind === 'video' && bg.type !== 'video' ? { loop: true, autoplay: true, muted: true } : {})
            })
        }))),
    { sep: true },
    { label: 'Import media…', onSelect: onImportMedia }
  ]

  return (
    <aside className={s.inspector}>
      {/* --------------------------------------------- attached to */}
      <div className={s.section}>
        <Label>Attached to</Label>
        {/*
          A theme is a look, not a screen's property: the same one can be on
          the projector and the foyer at once, and swapped for another
          whenever. Ticking a screen here puts this theme on it; unticking
          gives that screen the shared default back.
        */}
        {attachments.length === 0 ? (
          <span className={s.hint}>No outputs yet — add one in Settings → Outputs</span>
        ) : (
          attachments.map((a) => (
            <Check
              key={a.id}
              label={a.kind === 'placeholder' ? `${a.name} · placeholder` : a.name}
              checked={a.on}
              onChange={(on) => onAttach(a.id, on)}
            />
          ))
        )}
      </div>

      {/* ------------------------------------------------ editing */}
      <div className={s.section}>
        <Label>Editing</Label>
        {regionOptions.length > 1 && (
          <Segmented
            fill
            value={regionKind}
            options={regionOptions}
            onChange={(v) => onRegionKind(v)}
          />
        )}
        <Check
          label="Show on output"
          checked={region.visible}
          onChange={(visible) =>
            onLayout((l) => ({
              ...l,
              regions: l.regions.map((r) => (r.kind === regionKind ? { ...r, visible } : r))
            }))
          }
        />
      </div>

      {/*
        There is no "choose a theme" control here.
        The BACKGROUND section below is where a background is made — solid,
        gradient, image or video, with presets — so borrowing one from the
        slide-theme library was a second way to do the same job, and it sent
        the operator out of this screen to "manage themes" to do it.
      */}

      {/* ------------------------------------------- layout preset */}
      <div className={s.section}>
        <Label value={layout.preset === 'custom' ? <span className={s.presetHint}>Custom</span> : undefined}>
          Layout preset
        </Label>
        <Segmented
          fill
          value={layout.preset}
          options={[
            { value: 'lower', label: 'Lower third' },
            { value: 'full', label: 'Full screen / center' }
          ]}
          onChange={(v) => onPreset(v === 'lower' ? 'lower' : 'full')}
        />
      </div>

      {/* --------------------------------------------------- font */}
      <div className={s.section}>
        <Label>Font</Label>
        <Select
          title="Font family"
          value={st.fontFamily}
          onChange={(e) => onStyle({ fontFamily: e.target.value })}
          // A theme saved with a font no longer offered keeps showing it.
          options={FONT_VALUES.includes(st.fontFamily) ? FONTS : [{ value: st.fontFamily, label: st.fontFamily }, ...FONTS]}
          style={{ width: '100%', height: 32 }}
        />
      </div>

      {/* ------------------------------------- size / line height */}
      <div className={s.grid2}>
        <div className={s.section}>
          <Label>Size</Label>
          <Segmented
            fill
            value={st.fontSize === null ? 'auto' : 'custom'}
            options={[
              { value: 'auto', label: 'Auto', title: 'Shrink to fit the box' },
              { value: 'custom', label: 'Custom' }
            ]}
            onChange={(v) =>
              onStyle({
                fontSize: v === 'auto' ? null : (st.fontSize ?? CUSTOM_SIZE[region.kind]),
                autofit: v === 'auto' ? 'shrink' : 'off'
              })
            }
          />
          {st.fontSize !== null && (
            <div className={s.sizeField}>
              <SizeInput value={st.fontSize} onChange={(fontSize) => onStyle({ fontSize })} />
              <span>px</span>
            </div>
          )}
        </div>
        <div className={s.section}>
          <Label value={st.lineHeight.toFixed(2)}>Line height</Label>
          <input
            type="range"
            min={1}
            max={2}
            step={0.05}
            value={st.lineHeight}
            aria-label="Line height"
            onChange={(e) => onStyle({ lineHeight: Number(e.target.value) })}
            style={{ width: '100%', marginTop: 6 }}
          />
        </div>
      </div>

      {/* ---------------------------------------------- alignment */}
      <div className={s.section}>
        <Label>Alignment</Label>
        <div className={s.split}>
          <Segmented
            fill
            value={st.align}
            options={[
              { value: 'left' as TextAlign, label: 'L', title: 'Left' },
              { value: 'center' as TextAlign, label: 'C', title: 'Center' },
              { value: 'right' as TextAlign, label: 'R', title: 'Right' }
            ]}
            onChange={(align) => onStyle({ align })}
          />
          <Segmented
            fill
            value={st.verticalAlign}
            options={[
              { value: 'top' as VerticalAlign, label: '↑', title: 'Top' },
              { value: 'middle' as VerticalAlign, label: '·', title: 'Middle' },
              { value: 'bottom' as VerticalAlign, label: '↓', title: 'Bottom' }
            ]}
            onChange={(verticalAlign) => onStyle({ verticalAlign })}
          />
        </div>
      </div>

      {/* --------------------------------------------- appearance */}
      <div className={s.section}>
        <Label>Appearance</Label>
        <div className={s.inline}>
          <HexField
            value={toHex(st.color, '#ffffff')}
            width={92}
            title="Text color"
            onChange={(color) => onStyle({ color })}
          />
          <Check label="Bold" checked={st.fontWeight >= 600} onChange={(on) => onStyle({ fontWeight: on ? 600 : 400 })} />
          <Check label="Italic" checked={st.italic} onChange={(italic) => onStyle({ italic })} />
        </div>
      </div>

      {/* ------------------------------------------------ options */}
      <div className={s.section}>
        <Label>Options</Label>
        {isScripture ? (
          <>
            <Check
              label="Show translation name"
              checked={layout.showTranslationName}
              onChange={(showTranslationName) => onLayout((l) => ({ ...l, showTranslationName }))}
            />
            <Check
              label="Show verse number"
              checked={layout.showVerseNumber}
              onChange={(on) =>
                onLayout((l) => ({
                  ...l,
                  showVerseNumber: on,
                  verseNumberStyle: on ? (l.verseNumberStyle === 'hidden' ? 'superscript' : l.verseNumberStyle) : 'hidden'
                }))
              }
            />
            {layout.showVerseNumber && (
              <Segmented
                fill
                size="xs"
                value={layout.verseNumberStyle === 'inline' ? 'inline' : 'superscript'}
                options={[
                  { value: 'superscript', label: 'Superscript' },
                  { value: 'inline', label: 'Inline' }
                ]}
                onChange={(v) =>
                  onLayout((l) => ({ ...l, verseNumberStyle: v === 'inline' ? 'inline' : 'superscript' }))
                }
              />
            )}
          </>
        ) : (
          <Check
            label="Show AI note type"
            checked={layout.showNoteType}
            title="Point, quote or application"
            onChange={(showNoteType) => onLayout((l) => ({ ...l, showNoteType }))}
          />
        )}
        <Check
          label="Fade when content changes"
          title="Verses shown automatically always cut"
          checked={layout.fadeOnChange}
          onChange={(fadeOnChange) => onLayout((l) => ({ ...l, fadeOnChange }))}
        />
      </div>

      {/* ------------------------------------------------ effects */}
      <div className={s.section}>
        <Label>Effects</Label>
        <button
          type="button"
          className={s.effectBtn}
          aria-expanded={strokeOpen}
          onClick={() => {
            setShadowOpen(false)
            setStrokeOpen(true)
          }}
        >
          Stroke / outline
          <span className={s.effectMeta}>
            {st.stroke ? `${st.stroke.width}px` : 'Off'}
            <span style={{ color: 'var(--fg-subtle)' }}>›</span>
          </span>
        </button>
        <Popover
          open={strokeOpen}
          onClose={() => setStrokeOpen(false)}
          className={s.popover}
          style={{ left: 0, top: 58 }}
        >
          <div className={s.popTitle}>
            Stroke / outline
            <span style={{ flex: 1 }} />
            <Button
              size="xs"
              variant="subtle"
              title="Close"
              icon
              onClick={() => setStrokeOpen(false)}
            >
              ×
            </Button>
          </div>
          <Check
            label="Enabled"
            checked={!!st.stroke}
            onChange={(on) => onStyle({ stroke: on ? { width: 2, color: '#000000' } : null })}
          />
          {st.stroke && (
            <>
              <Range
                label="Width"
                title="Stroke width"
                value={st.stroke.width}
                min={0}
                max={16}
                step={0.5}
                read={`${st.stroke.width}px`}
                onChange={(width) => onStyle({ stroke: { width, color: st.stroke?.color ?? '#000000' } })}
              />
              <div className={s.popRow}>
                <span>Color</span>
                <HexField
                  value={toHex(st.stroke.color, '#000000')}
                  width={92}
                  title="Stroke color"
                  onChange={(color) => onStyle({ stroke: { width: st.stroke?.width ?? 2, color } })}
                />
              </div>
            </>
          )}
        </Popover>

        <button
          type="button"
          className={s.effectBtn}
          aria-expanded={shadowOpen}
          onClick={() => {
            setStrokeOpen(false)
            setShadowOpen(true)
          }}
        >
          Text shadow
          <span className={s.effectMeta}>
            {st.shadow ? `${st.shadow.x}/${st.shadow.y}/${st.shadow.blur}` : 'Off'}
            <span style={{ color: 'var(--fg-subtle)' }}>›</span>
          </span>
        </button>
        <Popover
          open={shadowOpen}
          onClose={() => setShadowOpen(false)}
          className={s.popover}
          style={{ left: 0, top: 96 }}
        >
          <div className={s.popTitle}>
            Text shadow
            <span style={{ flex: 1 }} />
            <Button size="xs" variant="subtle" icon title="Close" onClick={() => setShadowOpen(false)}>
              ×
            </Button>
          </div>
          <Check
            label="Enabled"
            checked={!!st.shadow}
            onChange={(on) =>
              onStyle({ shadow: on ? { x: 0, y: 2, blur: 12, color: 'rgba(0,0,0,.75)' } : null })
            }
          />
          {st.shadow && (
            <>
              <Range
                label="X"
                title="Shadow X offset"
                value={st.shadow.x}
                min={-40}
                max={40}
                read={`${st.shadow.x}px`}
                onChange={(x) => onStyle({ shadow: { ...(st.shadow ?? { x: 0, y: 2, blur: 12, color: '#000' }), x } })}
              />
              <Range
                label="Y"
                title="Shadow Y offset"
                value={st.shadow.y}
                min={-40}
                max={40}
                read={`${st.shadow.y}px`}
                onChange={(y) => onStyle({ shadow: { ...(st.shadow ?? { x: 0, y: 2, blur: 12, color: '#000' }), y } })}
              />
              <Range
                label="Blur"
                title="Shadow blur"
                value={st.shadow.blur}
                min={0}
                max={80}
                read={`${st.shadow.blur}px`}
                onChange={(blur) =>
                  onStyle({ shadow: { ...(st.shadow ?? { x: 0, y: 2, blur: 12, color: '#000' }), blur } })
                }
              />
              <div className={s.popRow}>
                <span>Color</span>
                <HexField
                  value={toHex(st.shadow.color, '#000000')}
                  width={92}
                  title="Shadow color"
                  onChange={(color) =>
                    onStyle({ shadow: { ...(st.shadow ?? { x: 0, y: 2, blur: 12, color: '#000' }), color } })
                  }
                />
              </div>
            </>
          )}
        </Popover>
      </div>

      {/* ----------------------------------------------- text box */}
      <div className={s.section}>
        <Label>Text box</Label>
        <Check
          label="Box background"
          checked={boxOn}
          onChange={(on) => onStyle({ boxBackground: on ? withAlpha('#020617', st.boxOpacity / 100) : null })}
        />
        {boxOn && (
          <HexField
            value={toHex(st.boxBackground, '#020617')}
            width={92}
            title="Box color"
            onChange={(color) => onStyle({ boxBackground: withAlpha(color, st.boxOpacity / 100) })}
          />
        )}
        <Range
          label="Opacity"
          title="Box opacity"
          value={st.boxOpacity}
          min={0}
          max={100}
          read={`${st.boxOpacity}%`}
          onChange={(boxOpacity) =>
            onStyle({
              boxOpacity,
              boxBackground: boxOn ? withAlpha(st.boxBackground, boxOpacity / 100) : null
            })
          }
        />
        {/* The box's corners, as a slide's text box has them (Text tab › Corner radius). */}
        {boxOn && (
          <Range
            label="Corner radius"
            title="Box corner radius"
            value={st.boxRadius ?? 0}
            min={0}
            max={200}
            read={`${st.boxRadius ?? 0}px`}
            onChange={(boxRadius) => onStyle({ boxRadius })}
          />
        )}
      </div>

      {/* --------------------------------------------- background */}
      <div className={s.section}>
        <Label>Background</Label>
        <Segmented
          fill
          value={isMedia ? 'media' : bg.type}
          options={[
            {
              value: 'none' as Background['type'] | 'media',
              label: 'None',
              // Without this the media layer can never be seen behind
              // scripture: every other option paints edge to edge.
              title: 'No fill'
            },
            { value: 'solid', label: 'Solid' },
            { value: 'gradient', label: 'Gradient' },
            { value: 'media', label: 'Media' }
          ]}
          onChange={(type) => {
            if (type === 'none') setBackground({ type, value: '' })
            else if (type === 'solid') setBackground({ type, value: grad.depth })
            else if (type === 'gradient') setBackground({ type, value: GRADIENT(grad.accent, grad.depth) })
            else if (!isMedia) {
              // The picture or video kept from before, else none yet: the list below chooses one.
              const kept = media.find((m) => m.id === bg.assetId)
              setBackground({ type: kept?.kind === 'video' ? 'video' : 'image', fit: bg.fit ?? 'cover', loop: true, autoplay: true, muted: true })
            }
          }}
        />
        {bg.type === 'none' && (
          <p className={s.hint}>The media layer shows behind the text</p>
        )}

        <div className={s.swatchGrid}>
          {SWATCHES.map((preset, i) => (
            <button
              key={preset}
              type="button"
              className={cx(s.swatch, bg.value === preset && s.swatchOn)}
              style={{ background: preset }}
              title={`Apply background preset ${i + 1}`}
              aria-label={`Apply background preset ${i + 1}`}
              onClick={() => setBackground({ type: 'gradient', value: preset, assetId: undefined })}
            />
          ))}
        </div>

        {bg.type === 'solid' && (
          <label className={s.numField}>
            Color
            <HexField
              value={toHex(bg.value, '#000000')}
              width={92}
              title="Background color"
              onChange={(value) => setBackground({ value }, 'bg:color')}
            />
          </label>
        )}

        {bg.type === 'gradient' && (
          <div className={s.grid2}>
            <label className={s.numField}>
              Accent
              <HexField
                value={grad.accent}
                width={70}
                title="Accent color"
                onChange={(accent) => setBackground({ value: GRADIENT(accent, grad.depth) }, 'bg:accent')}
              />
            </label>
            <label className={s.numField}>
              Depth
              <HexField
                value={grad.depth}
                width={70}
                title="Depth color"
                onChange={(depth) => setBackground({ value: GRADIENT(grad.accent, depth) }, 'bg:depth')}
              />
            </label>
          </div>
        )}

        {isMedia && (
          <div className={s.stack}>
            <button
              type="button"
              className={s.mediaBtn}
              onClick={(e) => openUnder(e, mediaItems, 240)}
            >
              {importing ? <Spinner /> : <span style={{ color: 'var(--fg-subtle)' }}>▣</span>}
              {/* A background imported for this look alone is not in the media library's list. */}
              <span className={s.mediaName}>
                {chosen ? chosen.name : bg.assetId ? `Own ${bg.type === 'video' ? 'video' : 'picture'}` : 'Choose media…'}
              </span>
              <span style={{ color: 'var(--fg-subtle)' }}>▾</span>
            </button>
            {pool.length === 0 && (
              <p className={s.hint}>No pictures or videos in the media library</p>
            )}
            <FitControls fit={bg.fit ?? 'cover'} crop={bg.crop} onChange={(patch) => setBackground(patch, 'bg:fit')} />
            {bg.type === 'video' && (
              <div className={s.inline}>
                <Check label="Loop" checked={bg.loop !== false} onChange={(loop) => setBackground({ loop })} />
                <Check label="Muted" checked={bg.muted !== false} onChange={(muted) => setBackground({ muted })} />
              </div>
            )}
            <Range
              label="Dim"
              title="Background dim"
              value={Math.round((bg.dim ?? 0) * 100)}
              min={0}
              max={90}
              read={`${Math.round((bg.dim ?? 0) * 100)}%`}
              onChange={(n) => setBackground({ dim: n / 100 }, 'bg:dim')}
            />
          </div>
        )}
      </div>

      {menu}
    </aside>
  )
}
