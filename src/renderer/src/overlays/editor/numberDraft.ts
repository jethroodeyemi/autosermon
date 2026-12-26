/**
 * A number field's text, read as it is typed.
 *
 * The inspectors applied every keystroke, clamped: typing 120 into Size went
 * "1", then "4", then "42", then "420", a decimal point or a leading minus was thrown
 * away, and Tracking (in ems, where the looks use 0.02) could hold nothing
 * between 0 and 1. A draft is applied only once it is a number the field
 * takes, and stays as typed until the field is left.
 */

import { decimalMark, typedNumber } from '@shared/units'

export interface NumberLimits {
  min?: number
  max?: number
}

/**
 * What a keystroke applies: the number, when the text is a whole one inside
 * the limits, else null (keep typing). "-", "0." and "" are not numbers yet,
 * and 1 on the way to 120 is not one a Size of at least 4 takes.
 */
export const draftValue = (text: string, { min = -Infinity, max = Infinity }: NumberLimits = {}): number | null => {
  const t = typedNumber(text)
  if (t === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null
  const n = Number(t)
  if (!Number.isFinite(n) || n < min || n > max) return null
  return n
}

/**
 * What leaving the field applies: the number pulled inside the limits, or
 * null when nothing usable was typed (the field goes back to its value).
 */
export const settledValue = (text: string, { min = -Infinity, max = Infinity }: NumberLimits = {}): number | null => {
  const t = typedNumber(text)
  if (t === '') return null
  const n = Number(t)
  if (!Number.isFinite(n)) return null
  return Math.min(max, Math.max(min, n))
}

/** A value as the field shows it: up to `decimals` places, no trailing zeros. */
export const shownValue = (n: number, decimals: number): string => {
  const k = 10 ** decimals
  const v = Math.round(n * k) / k
  return String(Object.is(v, -0) ? 0 : v).replace('.', decimalMark())
}
