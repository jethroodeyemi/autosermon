/**
 * A colour swatch and a hex field that can be typed in.
 *
 * The shared ColorField hands every keystroke to its parent, which shows the
 * colour back through a fallback: a half-typed "#12" is replaced by the old
 * colour under the caret, and a stray letter is saved as the colour itself.
 * This one keeps what is being typed, passes on only a whole colour (#rgb or
 * #rrggbb, with or without the #), and puts the last good colour back when the
 * field is left on something that is not one.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui'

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

/** "#rrggbb" for a whole hex colour as typed, else null. */
export const parseHex = (text: string): string | null => {
  const v = text.trim().replace(/^#/, '')
  if (/^[0-9a-f]{6}$/i.test(v)) return `#${v.toLowerCase()}`
  if (/^[0-9a-f]{3}$/i.test(v)) {
    return `#${v
      .split('')
      .map((c) => c + c)
      .join('')
      .toLowerCase()}`
  }
  return null
}

export const HexField: React.FC<{
  value: string
  onChange: (hex: string) => void
  title?: string
  width?: number
}> = ({ value, onChange, title, width = 110 }) => {
  const [draft, setDraft] = useState(value)
  const editing = useRef(false)

  // A change from elsewhere (the swatch, undo, another object) replaces what is shown.
  useEffect(() => {
    if (!editing.current || parseHex(draft) !== value) setDraft(value)
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (): void => {
    editing.current = false
    setDraft(value)
  }

  return (
    <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <input
        type="color"
        value={value}
        title={title ?? tr('Pick a color')}
        aria-label={title ? tr('{title}, picker', { title }) : tr('Pick a color')}
        onChange={(e) => onChange(e.target.value)}
        style={{
          width: 28,
          height: 24,
          padding: 0,
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--r)',
          background: 'transparent',
          cursor: 'pointer'
        }}
      />
      <Input
        mono
        value={draft}
        title={title ?? tr('Hex color')}
        aria-label={title ?? tr('Hex color')}
        spellCheck={false}
        maxLength={7}
        onFocus={() => {
          editing.current = true
        }}
        onChange={(e) => {
          setDraft(e.target.value)
          const hex = parseHex(e.target.value)
          if (hex && hex !== value) onChange(hex)
        }}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        style={{ width, height: 24 }}
      />
    </span>
  )
}
