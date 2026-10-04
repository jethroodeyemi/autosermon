/**
 * A chord from Settings → Hotkeys ("Mod+Shift+K") as the menu spells a
 * shortcut ("CmdOrCtrl+Shift+K").
 *
 * The menu has two entries that are also hotkeys — Find Slide and Settings —
 * and each shows, and answers to, the key the operator has set, not the one it
 * shipped with. A chord the menu cannot spell comes back null: the entry then
 * has no shortcut, and the window still answers to the key itself.
 *
 * Strict on purpose: the menu refuses to build with a shortcut it cannot parse,
 * and a menu that does not build is no menu at all.
 */

const NAMED: Record<string, string> = {
  Enter: 'Return',
  Space: 'Space',
  Escape: 'Esc',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  '+': 'Plus',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert'
}

/** The punctuation a key can be, as the accelerator spells it. */
const PUNCTUATION = ',./;\'[]\\-=`'

const MODIFIERS: Record<string, string> = { Mod: 'CmdOrCtrl', Shift: 'Shift', Alt: 'Alt' }

export function chordToAccelerator(chord: string | null | undefined): string | null {
  if (!chord) return null
  const mods: string[] = []
  let rest = chord
  // The modifiers come first and never repeat; what is left is the key, which may itself be "+".
  for (;;) {
    const name = Object.keys(MODIFIERS).find((m) => rest.startsWith(`${m}+`) && rest.length > m.length + 1)
    if (!name) break
    const spelled = MODIFIERS[name]
    if (mods.includes(spelled)) return null
    mods.push(spelled)
    rest = rest.slice(name.length + 1)
  }
  if (!rest) return null

  let key: string | null = null
  if (/^[A-Za-z0-9]$/.test(rest)) key = rest.toUpperCase()
  else if (/^F([1-9]|1\d|2[0-4])$/i.test(rest)) key = rest.toUpperCase()
  else if (rest.length === 1 && PUNCTUATION.includes(rest)) key = rest
  else if (NAMED[rest]) key = NAMED[rest]
  if (!key) return null

  // A letter or a space on its own, or with Shift, is typing: a menu entry must not answer to it.
  if (!mods.includes('CmdOrCtrl') && !mods.includes('Alt') && !/^F\d+$/.test(key)) return null
  return [...mods, key].join('+')
}
