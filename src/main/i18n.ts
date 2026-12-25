/**
 * Sets the app's language. index.ts imports this before anything else, so
 * every label made as a module loads is already in it.
 *
 * The choice is `appLanguage` in settings.json, read here on its own because
 * the settings service starts later. Without one, the computer's language.
 */
import { app, ipcMain } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_LANGUAGES, languageFor, setLanguage, type Messages } from '../shared/i18n'

const chosen = (): string | null => {
  const forced = process.env.AUTOSERMON_LANGUAGE
  if (forced) return forced
  try {
    const stored = JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')) as { appLanguage?: unknown }
    return APP_LANGUAGES.some((l) => l.value === stored.appLanguage) ? (stored.appLanguage as string) : null
  } catch {
    return null
  }
}

const read = (code: string): Messages | null => {
  for (const root of [join(process.resourcesPath ?? '', 'resources'), join(app.getAppPath(), 'resources'), join(process.cwd(), 'resources')]) {
    try {
      return JSON.parse(readFileSync(join(root, 'locales', `${code}.json`), 'utf8')) as Messages
    } catch {
      // Not there: the next place.
    }
  }
  return null
}

let code = chosen() ?? languageFor(app.getPreferredSystemLanguages())
const messages = code === 'en' ? {} : read(code)
if (!messages) code = 'en'
setLanguage(code, messages ?? {})

/** Each window asks as its preload runs, before its page. */
ipcMain.on('i18n', (event) => {
  event.returnValue = { code, messages: messages ?? {} }
})
