import type { Messages } from '../shared/i18n'
import type { AutoSermonApi } from '../shared/ipc'

declare global {
  interface Window {
    autosermon: AutoSermonApi
    /** The Mac App Store's copy. */
    autosermonAppStore?: boolean
    /** The app's language, and what it says in it. */
    autosermonLanguage?: { code: string; messages: Messages }
  }
}

export {}
