/**
 * Slide inspector: the fields that belong to the service item (title, artist,
 * copyright, CCLI) and the slide's own background and highlight colour.
 *
 * When a theme is being edited the item fields collapse to the theme name,
 * because that is what Save writes.
 */
import React, { useState } from 'react'
import type { Background, MediaAsset, MediaFit, Slide } from '@shared/types'
import { PRESET_BACKGROUNDS } from '@shared/defaults'
import { ColorField, cx, Input, Select } from '@/components/ui'
import s from './editor.module.css'

export interface SlideMeta {
  name: string
  artist: string
  copyright: string
  ccli: string
}

export interface InspectorSlideProps {
  themeMode: boolean
  meta: SlideMeta
  slide: Slide | null
  media: MediaAsset[]
  highlightColor: string
  hasTextLayer: boolean
  onMeta: (patch: Partial<SlideMeta>, coalesce?: string) => void
  onBackground: (bg: Background) => void
  onHighlight: (color: string) => void
  onPickMedia: (kind: 'image' | 'video') => void
}

const FIELDS: Array<{ key: keyof SlideMeta; label: string; ph: string }> = [
  { key: 'name', label: 'Title', ph: 'Untitled' },
  { key: 'artist', label: 'Artist', ph: 'Artist or worship team' },
  { key: 'copyright', label: 'Copyright', ph: '©' },
  { key: 'ccli', label: 'CCLI #', ph: '' }
]

const isHex = (v: string): boolean => /^#[0-9a-f]{3,8}$/i.test(v.trim())

export const InspectorSlide: React.FC<InspectorSlideProps> = ({
  themeMode,
  meta,
  slide,
  media,
  highlightColor,
  hasTextLayer,
  onMeta,
  onBackground,
  onHighlight,
  onPickMedia
}) => {
  const bg = slide?.background
  const [lastFilled, setLastFilled] = useState<Background>(
    bg && bg.value !== 'transparent' ? bg : { type: 'gradient', value: PRESET_BACKGROUNDS[0] }
  )

  if (!slide) {
    return (
      <div className={s.emptyPanel}>
        <span>This item has no slides yet, so there is nothing to style. Add a slide from the left rail.</span>
      </div>
    )
  }

  // Both spellings are "no fill": 'none' is what a theme writes, and
  // solid/transparent is what this checkbox wrote before 'none' existed.
  const filled = !(bg?.type === 'none' || (bg?.type === 'solid' && bg.value === 'transparent'))
  const kind = bg?.type ?? 'solid'
  const assets = media.filter((m) => m.kind === (kind === 'video' ? 'video' : 'image'))

  const setKind = (next: Background['type']): void => {
    if (next === 'solid') onBackground({ type: 'solid', value: isHex(bg?.value ?? '') ? (bg as Background).value : '#000000' })
    else if (next === 'gradient') onBackground({ type: 'gradient', value: PRESET_BACKGROUNDS[0] })
    else {
      const first = media.find((m) => m.kind === (next === 'video' ? 'video' : 'image'))
      onBackground({
        type: next,
        value: '',
        assetId: first?.id,
        fit: 'cover',
        dim: bg?.dim ?? 0,
        ...(next === 'video' ? { loop: true, autoplay: true, muted: true } : {})
      })
      if (!first) onPickMedia(next === 'video' ? 'video' : 'image')
    }
  }

  return (
    <>
      {themeMode ? (
        <div className={s.section}>
          <label className={cx(s.fieldLabel, s.fieldLabelCaps)}>
            Theme name
            <Input
              size="md"
              value={meta.name}
              placeholder="Untitled theme"
              title="The name shown in the theme picker"
              style={{ textTransform: 'none', letterSpacing: 0 }}
              onChange={(e) => onMeta({ name: e.target.value }, 'meta:name')}
            />
          </label>
          <p className={s.note}>
            Save writes this theme: the background below and the style of the text box on the canvas become the
            theme’s defaults, and any extra layers ship with it.
          </p>
        </div>
      ) : (
        FIELDS.map((f) => (
          <label key={f.key} className={cx(s.fieldLabel, s.fieldLabelCaps)}>
            {f.label}
            <Input
              size="md"
              value={meta[f.key]}
              placeholder={f.ph}
              title={`${f.label} — saved on the service item, not the slide`}
              style={{ textTransform: 'none', letterSpacing: 0 }}
              onChange={(e) => onMeta({ [f.key]: e.target.value } as Partial<SlideMeta>, `meta:${f.key}`)}
            />
          </label>
        ))
      )}

      <div className={s.section}>
        <div className={cx(s.rowBetween, s.secLabel)}>
          Background
          <label
            className={s.check}
            style={{ textTransform: 'none', letterSpacing: 0 }}
            title="Turn the fill off to leave the slide transparent — useful for keyed output"
          >
            <input
              type="checkbox"
              checked={filled}
              onChange={(e) => {
                if (e.target.checked) onBackground(lastFilled)
                else {
                  if (bg) setLastFilled(bg)
                  onBackground({ type: 'solid', value: 'transparent' })
                }
              }}
            />
            Fill
          </label>
        </div>

        <div className={s.group}>
          {(
            [
              ['solid', 'Solid', 'Solid color'],
              ['gradient', 'Gradient', 'Gradient'],
              ['image', 'Image', 'Image from the media library'],
              ['video', 'Video', 'Looping video background']
            ] as Array<[Background['type'], string, string]>
          ).map(([value, label, title]) => (
            <button
              key={value}
              type="button"
              className={cx(s.groupBtn, kind === value && filled && s.groupBtnOn)}
              title={title}
              aria-pressed={kind === value}
              disabled={!filled}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>

        {filled && kind === 'solid' && (
          <ColorField
            value={isHex(bg?.value ?? '') ? (bg as Background).value : '#000000'}
            title="Background color"
            width={150}
            onChange={(hex) => onBackground({ type: 'solid', value: hex })}
          />
        )}

        {filled && kind === 'gradient' && (
          <Input
            mono
            value={bg?.value ?? ''}
            title="Any CSS gradient — the presets below fill this in"
            placeholder="linear-gradient(…)"
            onChange={(e) => onBackground({ type: 'gradient', value: e.target.value })}
          />
        )}

        {filled && (kind === 'image' || kind === 'video') && (
          <>
            {assets.length === 0 ? (
              <p className={s.note}>
                No {kind === 'video' ? 'videos' : 'images'} in the media library yet.
              </p>
            ) : (
              <Select
                value={bg?.assetId ?? ''}
                title={`${kind === 'video' ? 'Video' : 'Image'} from the media library`}
                onChange={(e) => onBackground({ ...(bg as Background), assetId: e.target.value })}
                options={assets.map((a) => ({ value: a.id, label: a.name }))}
              />
            )}
            <div className={s.two}>
              <label className={s.fieldLabel}>
                Fit
                <Select
                  value={bg?.fit ?? 'cover'}
                  title="How the media fills the slide"
                  style={{ height: 28 }}
                  onChange={(e) => onBackground({ ...(bg as Background), fit: e.target.value as MediaFit })}
                  options={[
                    { value: 'cover', label: 'Cover' },
                    { value: 'contain', label: 'Contain' },
                    { value: 'fill', label: 'Fill' }
                  ]}
                />
              </label>
              <button
                type="button"
                className={s.textBtn}
                style={{ alignSelf: 'flex-end', height: 28 }}
                title="Import or choose media"
                onClick={() => onPickMedia(kind === 'video' ? 'video' : 'image')}
              >
                Choose media…
              </button>
            </div>
            <div className={s.fieldLabel}>
              <div className={s.rowBetween}>
                Dim
                <span className={s.mono}>{Math.round((bg?.dim ?? 0) * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round((bg?.dim ?? 0) * 100)}
                title="Darken the media so text stays readable"
                aria-label="Background dim"
                onChange={(e) => onBackground({ ...(bg as Background), dim: Number(e.target.value) / 100 })}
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
              title="Apply preset background"
              aria-label="Apply preset background"
              onClick={() => {
                setLastFilled({ type: 'gradient', value: preset })
                onBackground({ type: 'gradient', value: preset })
              }}
            />
          ))}
        </div>
      </div>

      <div className={s.section}>
        <div className={s.secLabel}>Highlight</div>
        <p className={s.note}>
          {hasTextLayer
            ? 'Colour used for highlighted phrases in this slide’s text boxes.'
            : 'Add a text box to use highlights on this slide.'}
        </p>
        <ColorField value={highlightColor} title="Highlight color" width={150} onChange={onHighlight} />
      </div>
    </>
  )
}
