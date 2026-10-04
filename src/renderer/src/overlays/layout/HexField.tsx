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
import React, { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui'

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
        title={title ?? 'Pick a color'}
        aria-label={title ? `${title}, picker` : 'Pick a color'}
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
        title={title ?? 'Hex color'}
        aria-label={title ?? 'Hex color'}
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
