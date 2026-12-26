/**
 * Keys in the app's language: named as the keyboards there print them, and the
 * menus' Alt letters, which come from the translated names.
 */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { menuLetter } from '../../src/shared/chrome'
import { DEFAULT_HOTKEYS } from '../../src/shared/defaults'
import { APP_LANGUAGES, setLanguage, tr } from '../../src/shared/i18n'
import { FIXED_CHORDS, hotkeyClash } from '../../src/shared/keyClash'
import { keyLabel } from '../../src/renderer/src/lib/chord'

const speak = (code: string): void => setLanguage(code, code === 'en' ? {} : JSON.parse(readFileSync(`resources/locales/${code}.json`, 'utf8')))

afterEach(() => speak('en'))

describe('a key’s name', () => {
  it('is the one printed on the keyboards of the language', () => {
    const names = (): string[] => ['Mod+Shift+Z', 'Delete', 'Escape', 'Space', 'PageUp', 'ArrowLeft', 'F5'].map((chord) => keyLabel(chord, false))
    expect(names()).toEqual(['Ctrl+Shift+Z', 'Delete', 'Esc', 'Space', 'PageUp', '←', 'F5'])
    speak('de')
    expect(names()).toEqual(['Strg+Umschalt+Z', 'Entf', 'Esc', 'Leertaste', 'Bild auf', '←', 'F5'])
    speak('fr')
    expect(names()).toEqual(['Ctrl+Maj+Z', 'Suppr', 'Échap', 'Espace', 'Page préc.', '←', 'F5'])
  })

  it('is a sign on a Mac, where the keys have one', () => {
    speak('de')
    expect(['Mod+Shift+Z', 'Mod+Backspace', 'Alt+Enter', 'Space'].map((chord) => keyLabel(chord, true))).toEqual(['⇧⌘Z', '⌘⌫', '⌥↵', 'Leertaste'])
  })
})

describe('the title bar’s menus', () => {
  const MENUS = (): string[] => [tr('&File'), tr('&Edit'), tr('&View'), tr('&Output'), tr('&Help')]

  it('each open on a letter of their own, in every language', () => {
    for (const { value } of APP_LANGUAGES) {
      speak(value)
      const letters = MENUS().map(menuLetter)
      expect(letters.every(Boolean), `${value}: ${MENUS().join(' ')}`).toBe(true)
      expect(new Set(letters).size, `${value}: ${letters.join(' ')}`).toBe(5)
      // And on none that a shortcut has as the app comes.
      for (const [id, b] of Object.entries(DEFAULT_HOTKEYS)) if (b.key) expect(hotkeyClash(id, b.key, { hotkeys: DEFAULT_HOTKEYS }, 'win32'), `${value}: ${id}`).toBeNull()
      const chords = FIXED_CHORDS.filter((f) => !f.platforms || f.platforms.includes('win32')).map((f) => f.chord.toLowerCase())
      expect(new Set(chords).size, value).toBe(chords.length)
    }
  })

  it('keep their letters from a shortcut in the language spoken', () => {
    const bindings = { hotkeys: DEFAULT_HOTKEYS }
    speak('de')
    expect(hotkeyClash('clearOutput', 'Alt+D', bindings, 'win32')).toEqual({ kind: 'fixed', use: 'Menü „Datei“' })
    expect(hotkeyClash('clearOutput', 'Alt+F', bindings, 'win32')).toBeNull()
    speak('ru')
    expect(hotkeyClash('clearOutput', 'Alt+Ф', bindings, 'win32')).toMatchObject({ kind: 'fixed' })
  })
})
