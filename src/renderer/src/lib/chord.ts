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
