/**
 * What the app says, in the operator's language.
 *
 * The English is the key: `tr('Add media')` reads as it always did, and shows
 * English wherever a language has no entry. The other languages are in
 * resources/locales/<code>.json, written from the list `npm run locales`
 * takes out of the source.
 *
 * The language can change while the app runs (main/i18n.ts, renderer/src/i18n.ts),
 * so a text is read as it is shown, never kept: a table of labels has getters
 * (`get label() { return tr('Left') }`) and a list is a function. A unit test
 * holds every module to it (tests/unit/locales.test.ts).
 *
 * Only what AutoSermon says goes through here. What a church typed (titles,
 * names, lyrics) never does, nor what is compared, stored as an id or sent
 * to a model.
 */

/** One entry: the text, or a form for each of the language's plurals. */
export type Entry = string | Partial<Record<Intl.LDMLPluralRule, string>>
export type Messages = Record<string, Entry>
export type Values = Record<string, string | number>

/** The languages the app itself comes in, each by its own name. */
export const APP_LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'pt', label: 'Português' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'it', label: 'Italiano' },
  { value: 'nl', label: 'Nederlands' },
  { value: 'pl', label: 'Polski' },
  { value: 'ro', label: 'Română' },
  { value: 'ru', label: 'Русский' },
  { value: 'ko', label: '한국어' },
  { value: 'zh', label: '简体中文' },
  { value: 'ja', label: '日本語' },
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'id', label: 'Bahasa Indonesia' },
  { value: 'tl', label: 'Filipino' },
  { value: 'sw', label: 'Kiswahili' }
] as const

let messages: Messages = {}
let language = 'en'
let plurals = new Intl.PluralRules('en')

export const setLanguage = (code: string, entries: Messages): void => {
  language = code
  messages = entries
  plurals = new Intl.PluralRules(code)
}

/** The app's language: 'en', 'es'. */
export const appLanguage = (): string => language

/** As a page's `lang` says it, which Chinese and Japanese letters are drawn by. */
export const pageLanguage = (): string => (language === 'zh' ? 'zh-Hans' : language)

/**
 * For dates and numbers: the computer's own way where it writes the app's
 * language (Mexico's 12-hour clock in Spanish), else that language's.
 */
export const appLocale = (): string | undefined =>
  language === 'en' || new Intl.DateTimeFormat().resolvedOptions().locale.split('-')[0] === language ? undefined : language

const filled = (text: string, values: Values | undefined): string =>
  values ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole)) : text

/** `tr('Delete "{name}"?', { name })` */
export const tr = (text: string, values?: Values): string => {
  const entry = messages[text]
  return filled(typeof entry === 'string' ? entry : text, values)
}

/** The same English with two meanings: `trx('verb', 'Open')`. The context is for the translator. */
export const trx = (context: string, text: string, values?: Values): string => {
  const entry = messages[`${text}##${context}`] ?? messages[text]
  return filled(typeof entry === 'string' ? entry : text, values)
}

/** `trn(count, '{n} slide', '{n} slides')`; `{n}` is the count. */
export const trn = (count: number, one: string, other: string, values?: Values): string => {
  const entry = messages[other]
  const rule = plurals.select(count)
  const text = entry && typeof entry === 'object' ? (entry[rule] ?? entry.other) : entry
  return filled(text ?? (count === 1 ? one : other), { n: count, ...values })
}

/** The first of the computer's languages the app comes in. 'pt-BR' is 'pt'; Filipino is 'fil' to a computer. */
export const languageFor = (wanted: readonly string[]): string => {
  for (const tag of wanted) {
    const code = tag.toLowerCase().split(/[-_]/)[0]
    const own = code === 'fil' ? 'tl' : code === 'in' ? 'id' : code
    if (APP_LANGUAGES.some((l) => l.value === own)) return own
  }
  return 'en'
}
