/**
 * Choosing how media sits in its frame: the five modes by ProPresenter's
 * names, and Custom Fit's size and place.
 *
 * One control for every place fit is chosen — a picture layer, a slide's
 * background, an output theme's background, a file in the media dock — so the
 * same choice reads the same everywhere.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useRef, useState } from 'react'
import type { MediaCrop, MediaFit } from '@shared/types'
import { CROP_LIMITS, DEFAULT_CROP, MEDIA_FITS, MEDIA_FIT_LABELS, cropOf } from '@shared/media-fit'
import { Button, Input, Select } from '@/components/ui'

/** A change of fit, with the crop it needs when it is Custom Fit. */
export interface FitPatch {
  fit: MediaFit
  crop?: MediaCrop
}

const FIELD: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: 11,
  color: 'var(--fg-subtle)',
  minWidth: 0
}

const options = (): Array<{ value: (typeof MEDIA_FITS)[number]; label: string }> =>
  MEDIA_FITS.map((value) => ({ value, label: MEDIA_FIT_LABELS[value] }))

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** Up to one decimal place, without a trailing ".0". */
const show = (n: number): string => String(Math.round(n * 10) / 10)

/**
 * A number typed in place. What is typed stays as typed while the field has
 * focus — a half-typed "-" or an emptied field is not a value yet — and is
 * applied the moment it is one. Leaving the field shows the value applied.
 */
const NumField: React.FC<{
  label: string
  value: number
  min: number
  max: number
  step: number
  onCommit: (n: number) => void
}> = ({ label, value, min, max, step, onCommit }) => {
  const [text, setText] = useState(show(value))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(show(value))
  }, [value])
  return (
    <label style={FIELD}>
      {label}
      <Input
        type="number"
        inputMode="decimal"
        mono
        aria-label={label}
        value={text}
        min={min}
        max={max}
        step={step}
        style={{ height: 28, width: '100%' }}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={() => {
          focused.current = false
          setText(show(value))
        }}
        onChange={(e) => {
          const raw = e.target.value
          setText(raw)
          const n = Number(raw)
          if (raw.trim() !== '' && Number.isFinite(n)) onCommit(clamp(n, min, max))
        }}
      />
    </label>
  )
}

/** Custom Fit's Scale, X and Y, as percentages, and Reset. */
export const CropFields: React.FC<{
  crop: MediaCrop | undefined
  /** `coalesce` names the field, so typing a number is one undo step. */
  onChange: (crop: MediaCrop, coalesce?: string) => void
}> = ({ crop, onChange }) => {
  const c = cropOf(crop)
  return (
    <div data-crop-fields="" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        <NumField
          label={tr('Scale (%)')}
          value={c.scale * 100}
          min={CROP_LIMITS.scaleMin * 100}
          max={CROP_LIMITS.scaleMax * 100}
          step={5}
          onCommit={(n) => onChange({ ...c, scale: n / 100 }, 'crop:scale')}
        />
        <NumField
          label="X (%)"
          value={c.x}
          min={-CROP_LIMITS.offset}
          max={CROP_LIMITS.offset}
          step={1}
          onCommit={(n) => onChange({ ...c, x: n }, 'crop:x')}
        />
        <NumField
          label="Y (%)"
          value={c.y}
          min={-CROP_LIMITS.offset}
          max={CROP_LIMITS.offset}
          step={1}
          onCommit={(n) => onChange({ ...c, y: n }, 'crop:y')}
        />
      </div>
      <Button
        size="sm"
        style={{ alignSelf: 'flex-start' }}
        disabled={c.scale === DEFAULT_CROP.scale && c.x === DEFAULT_CROP.x && c.y === DEFAULT_CROP.y}
        onClick={() => onChange({ ...DEFAULT_CROP })}
      >
        {tr('Reset')}
      </Button>
    </div>
  )
}

/** The fit, and Custom Fit's fields when that is the one chosen. */
export const FitControls: React.FC<{
  fit: MediaFit
  crop?: MediaCrop
  onChange: (patch: FitPatch, coalesce?: string) => void
  /** The field's caption, and the select's name. */
  label?: string
}> = ({ fit, crop, onChange, label = tr('Fit') }) => (
  <div data-fit-controls="" style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
    <label style={FIELD}>
      {label}
      <Select
        value={fit}
        aria-label={label}
        style={{ height: 28 }}
        options={options()}
        onChange={(e) => {
          const next = e.target.value as MediaFit
          // Custom Fit always carries its crop; the other modes leave a saved one where it is.
          onChange(next === 'custom' ? { fit: next, crop: cropOf(crop) } : { fit: next })
        }}
      />
    </label>
    {fit === 'custom' && <CropFields crop={crop} onChange={(next, coalesce) => onChange({ fit: 'custom', crop: next }, coalesce)} />}
  </div>
)
