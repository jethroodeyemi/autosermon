/**
 * Keys, as every keyboard types them. Imported ahead of everything else that
 * listens, by each window that takes keys.
 *
 * A word being composed (Korean, Japanese, Chinese, an accent on a Mac) keeps
 * its keys: the Enter that picks a word was also heard as the dialog's Enter,
 * and the Escape that lets one go as its Cancel.
 *
 * And a shortcut is the letter the key has on a Latin keyboard: Ctrl+K typed
 * on a Russian one is Ctrl+Л, which no shortcut was.
 */
import { isTypingTarget } from './typing'

/** The keys that carry a letter in some alphabets and a sign in the Latin one. */
const SIGNS: Record<string, string> = {
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/'
}

/** The key's Latin letter or sign, where it typed a letter of another alphabet; otherwise null. */
export const latinKey = (e: Pick<KeyboardEvent, 'key' | 'code'>): string | null => {
  if (!/^\p{L}$/u.test(e.key) || /\p{Script=Latin}/u.test(e.key)) return null
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1]
  if (letter) return e.key === e.key.toLowerCase() ? letter.toLowerCase() : letter
  return SIGNS[e.code] ?? null
}

const readKey = (e: KeyboardEvent): void => {
  if (e.isComposing || e.keyCode === 229) {
    e.stopImmediatePropagation()
    return
  }
  const held = e.ctrlKey || e.metaKey
  // Typed into a box, or a menu's own letter ("Файл" opens on Alt+Ф).
  if (!held && (e.altKey || isTypingTarget(e.target))) return
  const key = latinKey(e)
  if (key) Object.defineProperty(e, 'key', { value: key })
}

window.addEventListener('keydown', readKey, true)
