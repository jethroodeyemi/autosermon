import { pageLanguage, setLanguage, type Messages } from '@shared/i18n'

/** Puts the window in the app's language: what is drawn from here on is in it. */
export const speak = ({ code, messages }: { code: string; messages: Messages }): void => {
  setLanguage(code, messages)
  document.documentElement.lang = pageLanguage()
}
