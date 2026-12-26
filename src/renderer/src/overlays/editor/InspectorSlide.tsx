/**
 * Slide inspector: the fields that belong to the service item (title, artist,
 * copyright, CCLI) and the slide's own background and highlight colour.
 *
 * When a theme is being edited the item fields collapse to the theme name,
 * because that is what Save writes.
 */
import { tr } from '@shared/i18n'
import React, { useState } from 'react'
import type { Background, MediaAsset, Slide, SlideAction } from '@shared/types'
import { PRESET_BACKGROUNDS } from '@shared/defaults'
import { isBrowsable } from '@shared/media'
import { ColorField, cx, Input } from '@/components/ui'
import { FitControls } from '@/components/media/FitControls'
import { useStableCallback } from '@/lib/useStableCallback'
import { InspectorActions } from './InspectorActions'
import { AssetSelect } from './AssetSelect'
import s from './editor.module.css'

export interface SlideMeta {
  name: string
  artist: string
  copyright: string
  ccli: string
}

export interface InspectorSlideProps {
  themeMode: boolean
  /** The name field for a prop or a message theme, in place of the theme's. */
  nameField?: { label: string; placeholder: string }
  meta: SlideMeta
  slide: Slide | null
  media: MediaAsset[]
  highlightColor: string
  /** Whether any text box on the slide has a phrase to colour (only AI-made slides do). */
  hasHighlights: boolean
  onMeta: (patch: Partial<SlideMeta>, coalesce?: string) => void
  /** `coalesce` keys a run of edits into one undo step. */
  onBackground: (bg: Background, coalesce?: string) => void
  onHighlight: (color: string) => void
  onPickMedia: (kind: 'image' | 'video' | 'media') => void
  /** The slide's actions; only an item's slides have them, so a theme, prop or message theme passes nothing. */
  onActions?: (actions: SlideAction[]) => void
  /** A section of the caller's after the slide's own (a theme's Verses). */
  after?: React.ReactNode
}

const FIELDS: Array<{ key: keyof SlideMeta; label: string; ph: string }> = [
  { key: 'name', get label() { return tr('Title') }, get ph() { return tr('Untitled') } },
  { key: 'artist', get label() { return tr('Artist') }, get ph() { return tr('Artist or worship team') } },
  { key: 'copyright', get label() { return tr('Copyright') }, ph: '©' },
  { key: 'ccli', get label() { return tr('CCLI #') }, ph: '' }
]

const isHex = (v: string): boolean => /^#[0-9a-f]{3,8}$/i.test(v.trim())

/** Whether the browser takes this as a background (a half-typed gradient is not one). */
const isCssBackground = (v: string): boolean =>
  v.trim() !== '' && typeof CSS !== 'undefined' && CSS.supports('background', v.trim())

/**
 * The gradient's CSS as typed: it is applied each time it is a gradient the
 * browser takes, so a half-typed one never paints the slide with nothing, and
 * the field is not rewritten under the cursor.
 */
const GradientField: React.FC<{ value: string; onChange: (css: string) => void }> = ({ value, onChange }) => {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Input
      mono
      value={draft ?? value}
      title={tr('CSS gradient')}
      aria-label={tr('CSS gradient')}
      placeholder="linear-gradient(…)"
      onChange={(e) => {
        setDraft(e.target.value)
        if (isCssBackground(e.target.value)) onChange(e.target.value.trim())
      }}
      onBlur={() => setDraft(null)}
    />
  )
}

export const InspectorSlide: React.FC<InspectorSlideProps> = ({
  themeMode,
  nameField,
  meta,
  slide,
  media,
  highlightColor,
  hasHighlights,
  onMeta,
  onBackground,
  onHighlight,
  onPickMedia,
  onActions,
  after
}) => {
  const bg = slide?.background
  // What the Fill box turns back on: the fill it turned off, on this slide, else the first preset.
  const [stash, setStash] = useState<{ slide: string; bg: Background } | null>(null)
  // One Media background: a video chosen from the list makes it a video, and back.
  const pickAsset = useStableCallback((assetId: string) => {
    const was = bg as Background
    const file = media.find((m) => m.id === assetId)
    const type = file?.kind === 'image' || file?.kind === 'video' ? file.kind : was.type
    onBackground({ ...was, type, assetId, ...(type === 'video' && was.type !== 'video' ? { loop: true, autoplay: true, muted: true } : {}) })
  })

  if (!slide) {
    return (
      <div className={s.emptyPanel}>
        <span>{tr('No slides yet')}</span>
      </div>
    )
  }

  // Both spellings are "no fill": 'none' is what a theme writes, and
  // solid/transparent is what this checkbox wrote before 'none' existed.
  const filled = !(bg?.type === 'none' || (bg?.type === 'solid' && bg.value === 'transparent'))
  // An unfilled slide shows no kind as chosen; the buttons are off until Fill is.
  const kind = bg?.type ?? 'solid'
  // Pictures and videos are one choice, Media, as on a layer.
  const choice = kind === 'image' || kind === 'video' ? 'media' : kind
  const restore: Background =
    stash && stash.slide === slide.id ? stash.bg : { type: 'gradient', value: PRESET_BACKGROUNDS[0] }

  const setKind = (next: 'solid' | 'gradient' | 'media'): void => {
    // Pressing the kind already chosen changes nothing: it used to reset the gradient and the picture.
    if (next === choice && filled) return
    if (next === 'solid') onBackground({ type: 'solid', value: bg?.type === 'solid' && bg.value !== 'transparent' ? bg.value : '#000000' })
    else if (next === 'gradient') onBackground({ type: 'gradient', value: PRESET_BACKGROUNDS[0] })
    else {
      // The library's first picture, else its first video (one that plays unasked is a surprise); with neither, the media window.
      const first = media.find((m) => m.kind === 'image' && isBrowsable(m)) ?? media.find((m) => m.kind === 'video' && isBrowsable(m))
      const type = first?.kind === 'video' ? 'video' : 'image'
      onBackground({
        type,
        value: '',
        assetId: first?.id,
        fit: 'cover',
        dim: bg?.dim ?? 0,
        ...(type === 'video' ? { loop: true, autoplay: true, muted: true } : {})
      })
      if (!first) onPickMedia('media')
    }
  }

  return (
    <>
      {nameField ? (
        <div className={s.section}>
          <label className={cx(s.fieldLabel, s.fieldLabelCaps)}>
            {nameField.label}
            <Input
              size="md"
              value={meta.name}
              placeholder={nameField.placeholder}
              aria-label={nameField.label}
              style={{ textTransform: 'none', letterSpacing: 0 }}
              onChange={(e) => onMeta({ name: e.target.value }, 'meta:name')}
            />
          </label>
        </div>
      ) : themeMode ? (
        <div className={s.section}>
          <label className={cx(s.fieldLabel, s.fieldLabelCaps)}>
            {tr('Theme name')}
            <Input
              size="md"
              value={meta.name}
              placeholder={tr('Untitled theme')}
              style={{ textTransform: 'none', letterSpacing: 0 }}
              onChange={(e) => onMeta({ name: e.target.value }, 'meta:name')}
            />
          </label>
        </div>
      ) : (
        FIELDS.map((f) => (
          <label key={f.key} className={cx(s.fieldLabel, s.fieldLabelCaps)}>
            {f.label}
            <Input
              size="md"
              value={meta[f.key]}
              placeholder={f.ph}
              style={{ textTransform: 'none', letterSpacing: 0 }}
              onChange={(e) => onMeta({ [f.key]: e.target.value } as Partial<SlideMeta>, `meta:${f.key}`)}
            />
          </label>
        ))
      )}

      <div className={s.section}>
        <div className={cx(s.rowBetween, s.secLabel)}>
          {tr('Background')}
          <label
            className={s.check}
            style={{ textTransform: 'none', letterSpacing: 0 }}
            title={tr('Off leaves the slide transparent')}
          >
            <input
              type="checkbox"
              checked={filled}
              onChange={(e) => {
                if (e.target.checked) onBackground(restore)
                else {
                  if (bg && filled) setStash({ slide: slide.id, bg })
                  onBackground({ type: 'solid', value: 'transparent' })
                }
              }}
            />
            {tr('Fill')}
          </label>
        </div>

        <div className={s.group}>
          {(
            [
              ['solid', tr('Solid')],
              ['gradient', tr('Gradient')],
              ['media', tr('Media')]
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={cx(s.groupBtn, choice === value && filled && s.groupBtnOn)}
              aria-pressed={choice === value}
              disabled={!filled}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>

        {filled && kind === 'solid' && (
          <ColorField
            value={bg?.type === 'solid' ? bg.value : '#000000'}
            title={tr('Background color')}
            width={150}
            onChange={(hex) => onBackground({ type: 'solid', value: hex }, 'bg:color')}
          />
        )}

        {filled && kind === 'gradient' && (
          <GradientField
            value={bg?.value ?? ''}
            onChange={(css) => onBackground({ type: 'gradient', value: css }, 'bg:gradient')}
          />
        )}

        {filled && (kind === 'image' || kind === 'video') && (
          <>
            {/* What a person browses, and the picture this slide already has even when it is a deck's own. */}
            <AssetSelect
              media={media}
              kind="media"
              value={bg?.assetId ?? null}
              title={tr('Background from the media library')}
              empty={tr('No pictures or videos in the media library')}
              onPick={pickAsset}
            />
            <button
              type="button"
              className={s.textBtn}
              style={{ alignSelf: 'flex-start', height: 28 }}
              onClick={() => onPickMedia('media')}
            >
              {tr('Choose media…')}
            </button>
            <FitControls
              fit={bg?.fit ?? 'cover'}
              crop={bg?.crop}
              onChange={(patch, coalesce) => onBackground({ ...(bg as Background), ...patch }, coalesce && `bg:${coalesce}`)}
            />
            {kind === 'video' && (
              <>
                <label className={s.check}>
                  <input
                    type="checkbox"
                    checked={bg?.autoplay !== false}
                    onChange={(e) => onBackground({ ...(bg as Background), autoplay: e.target.checked })}
                  />
                  {tr('Autoplay video')}
                </label>
                <label className={s.check}>
                  <input
                    type="checkbox"
                    checked={bg?.loop !== false}
                    onChange={(e) => onBackground({ ...(bg as Background), loop: e.target.checked })}
                  />
                  {tr('Loop')}
                </label>
                <label className={s.check} title={tr('Audience screens only')}>
                  <input
                    type="checkbox"
                    checked={bg?.muted === false}
                    onChange={(e) => onBackground({ ...(bg as Background), muted: !e.target.checked })}
                  />
                  {tr('Play sound')}
                </label>
              </>
            )}
            <div className={s.fieldLabel}>
              <div className={s.rowBetween}>
                {tr('Dim')}
                <span className={s.mono}>{Math.round((bg?.dim ?? 0) * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round((bg?.dim ?? 0) * 100)}
                aria-label={tr('Background dim')}
                onChange={(e) => onBackground({ ...(bg as Background), dim: Number(e.target.value) / 100 }, 'bg:dim')}
                style={{ width: '100%' }}
              />
            </div>
          </>
        )}

        <div className={s.presetGrid}>
          {PRESET_BACKGROUNDS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={cx(s.presetSwatch, filled && bg?.value === preset && s.presetSwatchOn)}
              style={{ background: preset }}
              title={tr('Apply preset background')}
              aria-label={tr('Apply preset background')}
              onClick={() => onBackground({ type: 'gradient', value: preset })}
            />
          ))}
        </div>
      </div>

      <div className={s.section}>
        <div className={s.secLabel}>{tr('Highlight')}</div>
        {!hasHighlights && <p className={s.note}>{tr('No highlighted phrases on this slide')}</p>}
        <ColorField value={highlightColor} title={tr('Highlight color')} width={150} onChange={onHighlight} />
      </div>

      {onActions && <InspectorActions actions={slide.actions ?? []} onChange={onActions} />}
      {after}
    </>
  )
}
