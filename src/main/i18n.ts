/**
 * The app's language. index.ts imports this before anything else, so what is
 * said while the app starts is already in it.
 *
 * The choice is `appLanguage` in settings.json, read here on its own because
 * the settings service starts later. Without one, the computer's language.
 * A change is taken up as it is made (`setAppLanguage`): nothing keeps a text
 * past the moment it is shown, so nothing has to start again.
 */
import { app, ipcMain } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_LANGUAGES, languageFor, setLanguage, type Messages } from '../shared/i18n'

const forced = process.env.AUTOSERMON_LANGUAGE ?? 'sw'

/** The language a setting stands for: its own, or the computer's. */
const languageOf = (setting: unknown): string =>
  forced ?? (APP_LANGUAGES.some((l) => l.value === setting) ? (setting as string) : languageFor(app.getPreferredSystemLanguages()))

const stored = (): unknown => {
  try {
    return (JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')) as { appLanguage?: unknown }).appLanguage
  } catch {
    return null
  }
}

/** A language's texts; null when its file cannot be read. */
const textsOf = (code: string): Messages | null => {
  if (code === 'en') return {}
  for (const root of [join(process.resourcesPath ?? '', 'resources'), join(app.getAppPath(), 'resources'), join(process.cwd(), 'resources')]) {
    try {
      return JSON.parse(readFileSync(join(root, 'locales', `${code}.json`), 'utf8')) as Messages
    } catch {
      // Not there: the next place.
    }
  }
  return null
}

let spoken: { code: string; messages: Messages } = { code: 'en', messages: {} }

/** What the app is in now, as the windows are given it. */
export const spokenNow = (): { code: string; messages: Messages } => spoken

/** Puts the app in the language a setting stands for. False when it is in it already, or that language cannot be read. */
export const setAppLanguage = (setting: unknown): boolean => {
  const code = languageOf(setting)
  if (code === spoken.code) return false
  const messages = textsOf(code)
  if (!messages) return false
  spoken = { code, messages }
  setLanguage(code, messages)
  return true
}

/** What `make` gives in another language; null when that language cannot be read. */
export const inLanguage = <T>(code: string, make: () => T): T | null => {
  const messages = textsOf(code)
  if (!messages) return null
  setLanguage(code, messages)
  try {
    return make()
  } finally {
    setLanguage(spoken.code, spoken.messages)
  }
}

setAppLanguage(stored())

/** Each window asks as its preload runs, before its page. */
ipcMain.on('i18n', (event) => {
  event.returnValue = spoken
})
