/**
 * The languages a service can be in: transcribed, and its verses, songs and
 * slides followed. One list, for Settings and setup.
 *
 * Each has the names of the 66 books and the way references are said
 * (main/services/bible/names.ts, spoken.ts).
 */
import { appLanguage, tr } from './i18n'

export const SERVICE_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'en', get label() { return tr('English (US)') } },
  { value: 'en-GB', get label() { return tr('English (UK)') } },
  { value: 'es', get label() { return tr('Spanish') } },
  { value: 'pt', get label() { return tr('Portuguese') } },
  { value: 'fr', get label() { return tr('French') } },
  { value: 'de', get label() { return tr('German') } },
  { value: 'it', get label() { return tr('Italian') } },
  { value: 'nl', get label() { return tr('Dutch') } },
  { value: 'pl', get label() { return tr('Polish') } },
  { value: 'ro', get label() { return tr('Romanian') } },
  { value: 'ru', get label() { return tr('Russian') } },
  { value: 'ko', get label() { return tr('Korean') } },
  { value: 'zh', get label() { return tr('Chinese (Mandarin)') } },
  { value: 'ja', get label() { return tr('Japanese') } },
  { value: 'vi', get label() { return tr('Vietnamese') } },
  { value: 'id', get label() { return tr('Indonesian') } },
  { value: 'tl', get label() { return tr('Filipino') } },
  { value: 'sw', get label() { return tr('Swahili') } }
]

export const serviceLanguageName = (code: string): string => SERVICE_LANGUAGES.find((l) => l.value === code)?.label ?? code

/** The ISO 639-1 code the speech engines take: "en-GB" is "en". */
export const baseLanguage = (code: string | undefined): string => (code?.trim().split('-')[0] || 'en').toLowerCase()

/**
 * The language the church preaches in: the one chosen, or the app's own until
 * one is (setup keeps a choice, so a church set up in one language is not
 * moved to another by an operator who reads the app in it).
 */
export const sermonLanguage = (settings: { transcription: { language: string } }): string => settings.transcription.language || appLanguage()
