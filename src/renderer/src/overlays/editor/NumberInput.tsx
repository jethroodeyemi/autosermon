/**
 * A number typed in place, for the inspectors.
 *
 * The text stays as typed while the field has focus and is applied each time
 * it is a number the field takes (see numberDraft.ts); leaving the field, or
 * Enter, applies what was typed pulled inside the limits and shows the value
 * applied. Empty means "auto" where the field allows it (Size).
 */
import React, { useState } from 'react'
import { draftValue, settledValue, shownValue } from './numberDraft'

export interface NumberInputProps {
  /** null shows the field empty, with its placeholder. */
  value: number | null
  onCommit: (n: number | null) => void
  min?: number
  max?: number
  /** Places shown when the field is not being typed in. */
  decimals?: number
  /** An emptied field applies null. */
  allowEmpty?: boolean
  className?: string
  style?: React.CSSProperties
  title?: string
  'aria-label'?: string
  placeholder?: string
  disabled?: boolean
  inputMode?: 'numeric' | 'decimal'
}

export const NumberInput: React.FC<NumberInputProps> = ({
  value,
  onCommit,
  min,
  max,
  decimals = 2,
  allowEmpty,
  inputMode = 'decimal',
  ...rest
}) => {
  const [text, setText] = useState<string | null>(null)
  const limits = { min, max }
  const settle = (raw: string): void => {
    if (allowEmpty && raw.trim() === '') {
      if (value !== null) onCommit(null)
      return
    }
    const n = settledValue(raw, limits)
    if (n !== null && n !== value) onCommit(n)
  }
  return (
    <input
      {...rest}
      inputMode={inputMode}
      value={text ?? (value === null ? '' : shownValue(value, decimals))}
      onChange={(e) => {
        const raw = e.target.value
        setText(raw)
        if (allowEmpty && raw.trim() === '') {
          if (value !== null) onCommit(null)
          return
        }
        const n = draftValue(raw, limits)
        if (n !== null && n !== value) onCommit(n)
      }}
      onBlur={() => {
        // Only what was typed: a field merely passed through changes nothing.
        if (text !== null) settle(text)
        setText(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}
