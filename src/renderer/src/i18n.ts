/** Sets the window's language to the app's. Each window's entry imports this first. */
import { setLanguage } from '@shared/i18n'

const from = window.autosermonLanguage
if (from) {
  setLanguage(from.code, from.messages)
  document.documentElement.lang = from.code
}
