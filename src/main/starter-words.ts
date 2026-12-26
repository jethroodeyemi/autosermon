/**
 * What follows the app into another language: what it wrote into the library
 * and the settings itself — starter themes, the sample sermon, "Main screen"
 * (shared/starter-words.ts) — and the question which language the sermons are
 * in. `libraryLanguage` is the one it was last in; a library from before
 * there was one is in English.
 */
import { inLanguage, spokenNow } from './i18n'
import { log } from './log'
import { starterLibrary } from './services/library'
import { baseLanguage, sermonLanguage } from '../shared/languages'
import { settingsInOtherWords, starterNames } from '../shared/starter-words'
import type { ServiceContext } from './context'

export const settleStarterWords = (ctx: ServiceContext): void => {
  const to = spokenNow().code
  const from = ctx.settings().libraryLanguage || 'en'
  if (from === to) return
  const was = inLanguage(from, () => ({ library: starterLibrary(), names: starterNames() }))
  if (!was) return
  const is = starterLibrary()
  ctx.services.library?.putInOtherWords(was.library, is)
  ctx.services.timer?.putInOtherWords?.(was.library.schedules, is.schedules)
  const settings = ctx.settings()
  void ctx
    .patchSettings({
      ...settingsInOtherWords(settings, was.names, starterNames()),
      libraryLanguage: to,
      // Setup asks for the sermon's language, the app's to begin with; past it, a window does (SermonLanguageModal).
      transcription: settings.ui.onboardingDone ? { askLanguage: baseLanguage(sermonLanguage(settings)) !== to } : { language: '' }
    })
    .catch((err: unknown) => log.warn('language: the names the app gave could not be saved in the new one', err))
}
