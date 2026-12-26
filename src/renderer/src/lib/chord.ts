/**
 * One description of a keyboard chord.
 *
 * The Hotkeys page recorded a chord in one modifier order and the dispatcher
 * compared against another — Alt before Shift on one side, Shift before Alt on
 * the other. A shortcut using both was written into settings, listed on the
 * page as if it worked, and never fired. Both sides call this now, so the two
 * cannot drift apart again.
 *
 * The order is Mod, Shift, Alt, then the key. It is arbitrary; being shared is
 * what matters.
 */
import { keyName } from '@shared/key-names'

export const chordFromEvent = (e: KeyboardEvent): string | null => {
  // A modifier on its own is not a chord, it is the operator still typing one.
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return null
  const parts: string[] = []
  if (e.metaKey || e.ctrlKey) parts.push('Mod')
  if (e.shiftKey) parts.push('Shift')
  if (e.altKey) parts.push('Alt')
  const key = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key
  parts.push(key)
  return parts.join('+')
}

/** Case-insensitive chord comparison, for matching a binding from settings. */
export const sameChord = (a: string | null, b: string | null): boolean =>
  a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/** A Mac, where ⌘ does what Ctrl does everywhere else. */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)

/** Which computer's menu and title bar the keys are checked against (shared/keyClash.ts). */
export const keyPlatform: 'win32' | 'darwin' | 'linux' = isMac
  ? 'darwin'
  : typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent)
    ? 'win32'
    : 'linux'

const ARROWS: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }
/** The signs a Mac has on its keys. */
const MAC_SIGNS: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Enter: '↵', Backspace: '⌫' }
/** A Mac's own order for its modifiers. */
const MAC_ORDER = ['Alt', 'Shift', 'Mod']

/**
 * A chord as this computer's keyboard labels it: "Mod+Shift+Z" reads ⇧⌘Z on a
 * Mac and Ctrl+Shift+Z on Windows and Linux. Every shortcut hint goes through
 * this, so no one is told to press a key their keyboard does not have.
 */
export const keyLabel = (chord: string, mac: boolean = isMac): string => {
  const parts = chord.split('+').map((p) => p.trim())
  const named = (p: string): string => ARROWS[p] ?? keyName(p)
  if (!mac) return parts.map((p) => (p === 'Mod' ? keyName('Ctrl') : named(p))).join('+')
  const rank = (p: string): number => (MAC_ORDER.includes(p) ? MAC_ORDER.indexOf(p) : MAC_ORDER.length)
  return [...parts]
    .sort((a, b) => rank(a) - rank(b))
    .map((p) => MAC_SIGNS[p] ?? named(p))
    .join('')
}
