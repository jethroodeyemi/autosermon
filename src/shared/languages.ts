/**
 * The languages a service can be in: transcribed, and its verses, songs and
 * slides followed. One list, for Settings and setup.
 *
 * Each has the names of the 66 books and the way references are said
 * (main/services/bible/names.ts, spoken.ts).
 */
import { tr } from './i18n'
export const SERVICE_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'en', label: tr('English (US)') },
  { value: 'en-GB', label: tr('English (UK)') },
  { value: 'es', label: tr('Spanish') },
  { value: 'pt', label: tr('Portuguese') },
  { value: 'fr', label: tr('French') },
  { value: 'de', label: tr('German') },
  { value: 'it', label: tr('Italian') },
  { value: 'nl', label: tr('Dutch') },
  { value: 'pl', label: tr('Polish') },
  { value: 'ro', label: tr('Romanian') },
  { value: 'ru', label: tr('Russian') },
  { value: 'ko', label: tr('Korean') },
  { value: 'zh', label: tr('Chinese') },
  { value: 'ja', label: tr('Japanese') },
  { value: 'vi', label: tr('Vietnamese') },
  { value: 'id', label: tr('Indonesian') },
  { value: 'tl', label: tr('Filipino') },
  { value: 'sw', label: tr('Swahili') }
]

export const serviceLanguageName = (code: string): string => SERVICE_LANGUAGES.find((l) => l.value === code)?.label ?? code
