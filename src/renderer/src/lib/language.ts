import { pageLanguage, setLanguage, tr, type Messages } from '@shared/i18n'

/** Puts the window in the app's language: what is drawn from here on is in it. */
export const speak = ({ code, messages }: { code: string; messages: Messages }): void => {
  setLanguage(code, messages)
  document.documentElement.lang = pageLanguage()
}

/** The codes a system's own list of languages has no good name for, or has in lower case. */
const LANGUAGES: Record<string, string> = {
  eng: 'English',
  en: 'English',
  spa: 'Español',
  es: 'Español',
  fra: 'Français',
  fr: 'Français',
  deu: 'Deutsch',
  de: 'Deutsch',
  por: 'Português',
  pt: 'Português',
  swa: 'Kiswahili',
  yor: 'Yorùbá',
  hau: 'Hausa',
  ibo: 'Igbo',
  get grc() { return tr('Greek (Koine)') },
  get heb() { return tr('Hebrew') },
  get lat() { return tr('Latin') }
}

/** A language by its own name: "Русский". A code no system knows is shown as it is. */
export const languageName = (code: string): string => {
  const known = LANGUAGES[code.toLowerCase()]
  if (known) return known
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code)
    return name ? name[0].toLocaleUpperCase(code) + name.slice(1) : code
  } catch {
    return code
  }
}
