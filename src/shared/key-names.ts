/**
 * What a key is called where the app's language is spoken: a German keyboard
 * has Strg and Entf where an English one has Ctrl and Del. For what is shown
 * only; a shortcut is kept and matched by the key's own name (Mod, Delete).
 */
import { trx } from './i18n'

const NAMES: Record<string, () => string> = {
  Ctrl: () => trx('key', 'Ctrl'),
  Shift: () => trx('key', 'Shift'),
  Enter: () => trx('key', 'Enter'),
  Backspace: () => trx('key', 'Backspace'),
  Delete: () => trx('key', 'Delete'),
  Del: () => trx('key', 'Del'),
  Insert: () => trx('key', 'Insert'),
  Escape: () => trx('key', 'Esc'),
  Space: () => trx('key', 'Space'),
  PageUp: () => trx('key', 'PageUp'),
  PageDown: () => trx('key', 'PageDown'),
  Home: () => trx('key', 'Home'),
  End: () => trx('key', 'End'),
  Click: () => trx('key', 'Click')
}

/** "Delete" as "Entf"; a letter, a sign or F5 as it is. */
export const keyName = (key: string): string => NAMES[key]?.() ?? key
