/**
 * Decimals and units as the app's language writes them: "1.5 s" and "2.3 MB",
 * "1,5 s" and "2,3 Mo" in French.
 */
import { appLanguage, appLocale, tr } from './i18n'

/** `n` with exactly `digits` decimals. */
export const fixed = (n: number, digits: number): string =>
  appLanguage() === 'en'
    ? n.toFixed(digits)
    : n.toLocaleString(appLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false })

/** The mark before the decimals. */
export const decimalMark = (): string =>
  appLanguage() === 'en' ? '.' : (new Intl.NumberFormat(appLocale()).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.')

/** A number typed by hand, ready for Number(): a decimal comma is one where the language writes commas. */
export const typedNumber = (text: string): string => {
  const t = text.trim()
  return decimalMark() === ',' ? t.replace(',', '.') : t
}

export const inSeconds = (n: number | string): string => tr('{n} s', { n })
export const inMs = (n: number | string): string => tr('{n} ms', { n })
export const inFps = (n: number | string): string => tr('{n} fps', { n })
/** A bit rate given in kbit/s. */
export const inMbps = (kbps: number): string => tr('{n} Mb/s', { n: fixed(kbps / 1000, 1) })

/** A size already counted in one of the units. */
export const inBytes = (n: number | string, unit: number): string =>
  [tr('{n} B', { n }), tr('{n} KB', { n }), tr('{n} MB', { n }), tr('{n} GB', { n }), tr('{n} TB', { n })][Math.min(4, Math.max(0, unit))]
