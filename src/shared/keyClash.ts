/**
 * Which keys are taken before an operator binds one.
 *
 * Settings → Hotkeys used to compare a new chord with the other hotkeys only.
 * It then accepted Ctrl+N, which the File menu answers first, Alt+F, which the
 * title bar opens a menu with, and a bare C, which a song's Chorus key had
 * already: each was listed as working and never fired. The Hotkeys page, the
 * Songs page and the assistant ask here, so what one refuses the others do.
 *
 * Chords are the recorder's own: "Mod+Shift+Alt+Key", Mod being Ctrl, or ⌘ on a
 * Mac (renderer/lib/chord.ts).
 */
import { menuLetter } from './chrome'
import { tr } from './i18n'

export type KeyPlatform = 'win32' | 'darwin' | 'linux'

/** A key the app answers to whatever Settings says. */
export interface FixedChord {
  chord: string
  /** What it does, as the page names it: "New Presentation", "the File menu". */
  use: string
  /** The hotkey it belongs to: Next slide may be set to →, the key that already means it. */
  owner?: string
  /** Where it applies; every platform when left out. */
  platforms?: KeyPlatform[]
}

const NOT_MAC: KeyPlatform[] = ['win32', 'linux']

/** Alt and the letter a menu of the title bar opens on, which is the language's own: Alt+D for the Datei menu. */
const menuChord = (label: string): string => `Alt+${menuLetter(label)}`

/*
 * The application menu's shortcuts (main/menu.ts), the title bar's Alt+letter
 * mnemonics, and the keys the window answers to itself (useHotkeys.ts and the
 * deck's own handler). Find Slide and Settings are not here: they are hotkeys,
 * and show the key set for them. tests/e2e/121-menu-keys.spec.ts compares this
 * list with the menu as it is built, so a new shortcut added there and not here
 * fails.
 */
export const FIXED_CHORDS: FixedChord[] = [
  { chord: 'Mod+Shift+N', get use() { return tr('New Playlist') } },
  { chord: 'Mod+N', get use() { return tr('New Presentation') } },
  { chord: 'Mod+O', get use() { return tr('Import') } },
  { chord: 'Mod+Shift+E', get use() { return tr('Export') } },
  { chord: 'Mod+Alt+B', get use() { return tr('Back Up') }, platforms: ['darwin'] },
  { chord: 'Mod+Z', get use() { return tr('Undo') } },
  { chord: 'Mod+Y', get use() { return tr('Redo') }, platforms: ['win32'] },
  { chord: 'Mod+Shift+Z', get use() { return tr('Redo') }, platforms: ['darwin', 'linux'] },
  { chord: 'Mod+X', get use() { return tr('Cut') } },
  { chord: 'Mod+C', get use() { return tr('Copy') } },
  { chord: 'Mod+V', get use() { return tr('Paste') } },
  // macOS's own ⌥⇧⌘V, which Electron gives the role.
  { chord: 'Mod+Shift+Alt+V', get use() { return tr('Paste and Match Style') }, platforms: ['darwin'] },
  { chord: 'Mod+A', get use() { return tr('Select All') } },
  { chord: 'Mod+0', get use() { return tr('Actual Size') } },
  { chord: 'Mod+=', get use() { return tr('Zoom In') } },
  { chord: 'Mod++', get use() { return tr('Zoom In') } },
  { chord: 'Mod+Shift++', get use() { return tr('Zoom In') } },
  { chord: 'Mod+-', get use() { return tr('Zoom Out') } },
  { chord: 'F11', get use() { return tr('Toggle Full Screen') }, platforms: NOT_MAC },
  { chord: 'Mod+Enter', get use() { return tr('Audience On') } },
  { chord: 'Mod+Shift+X', get use() { return tr('Clear Output') } },
  { chord: 'Mod+/', get use() { return tr('Keyboard Shortcuts') } },
  { chord: 'Mod+Q', get use() { return tr('Quit') }, platforms: ['darwin', 'linux'] },
  { chord: 'Mod+H', get use() { return tr('Hide') }, platforms: ['darwin'] },
  { chord: 'Mod+Alt+H', get use() { return tr('Hide Others') }, platforms: ['darwin'] },
  { chord: 'Mod+M', get use() { return tr('Minimize') }, platforms: ['darwin'] },

  // The title bar's menus, opened with Alt and the letter (Windows and Linux).
  { get chord() { return menuChord(tr('&File')) }, get use() { return tr('the File menu') }, platforms: NOT_MAC },
  { get chord() { return menuChord(tr('&Edit')) }, get use() { return tr('the Edit menu') }, platforms: NOT_MAC },
  { get chord() { return menuChord(tr('&View')) }, get use() { return tr('the View menu') }, platforms: NOT_MAC },
  { get chord() { return menuChord(tr('&Output')) }, get use() { return tr('the Output menu') }, platforms: NOT_MAC },
  { get chord() { return menuChord(tr('&Help')) }, get use() { return tr('the Help menu') }, platforms: NOT_MAC },

  // The window's own keys.
  { chord: 'Shift+?', get use() { return tr('the shortcut sheet') } },
  { chord: '?', get use() { return tr('the shortcut sheet') } },
  { chord: 'Escape', get use() { return tr('closing a window') } },
  { chord: 'Tab', get use() { return tr('moving between controls') } },
  { chord: 'Shift+Tab', get use() { return tr('moving between controls') } },
  { chord: 'ArrowRight', get use() { return tr('Next slide') }, owner: 'nextSlide' },
  { chord: 'PageDown', get use() { return tr('Next slide') }, owner: 'nextSlide' },
  { chord: 'ArrowLeft', get use() { return tr('Previous slide') }, owner: 'prevSlide' },
  { chord: 'PageUp', get use() { return tr('Previous slide') }, owner: 'prevSlide' },

  // The deck's, with slides selected.
  { chord: 'Enter', get use() { return tr('Quick edit') } },
  { chord: 'Shift+Enter', get use() { return tr('Go live') } },
  // ProPresenter's Open Edit Mode (Ctrl+E); F2 is its Clear Slide.
  { chord: 'Mod+E', get use() { return tr('Edit slide') } },
  { chord: 'E', get use() { return tr('Edit slide') } },
  { chord: 'Mod+R', get use() { return tr('Reflow') } },
  { chord: 'Delete', get use() { return tr('Delete slides') } },
  { chord: 'Mod+Backspace', get use() { return tr('Delete slides') }, platforms: ['darwin'] },
  { chord: 'Mod+D', get use() { return tr('Duplicate slides') } }
]

/** What has a chord already. */
export type Clash =
  | { kind: 'hotkey'; id: string }
  | { kind: 'fixed'; use: string }
  | { kind: 'section'; name: string }

/**
 * A chord as the recorder writes it. The assistant is told "Ctrl+Shift+K" or
 * "Cmd+K", and a chord stored in those words never matched a key press, which
 * is always read as Mod, Shift, Alt, then the key.
 */
export function normaliseChord(chord: string): string {
  const { mods, key } = split(chord.replace(/\b(Ctrl|Control|Cmd|Command|Meta|CmdOrCtrl|CommandOrControl)\+/gi, 'Mod+'))
  const held = ['Mod', 'Shift', 'Alt'].filter((m) => mods.some((x) => same(x, m)))
  const named = key.length === 1 || /^f\d+$/i.test(key) ? key.toUpperCase() : key
  return [...held, named].join('+')
}

/** What has the chord, named for the toast: "Chorus", "New Presentation", or the hotkey's label. */
export const clashName = (clash: Clash, hotkeyName: (id: string) => string): string =>
  clash.kind === 'hotkey' ? hotkeyName(clash.id) : clash.kind === 'fixed' ? clash.use : clash.name

/** The slice of settings the checks read. */
export interface KeyBindings {
  hotkeys: Record<string, { key: string; enabled: boolean }>
  songs?: { groups: Array<{ name: string; key: string; enabled: boolean }> }
}

/** The hotkey whose key is a voice setting, not a key. */
const VOICE_KEY = 'voiceSlideControl'

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** A chord taken apart: the modifiers held, and the key itself ("Mod+Shift++" is Mod, Shift and "+"). */
const split = (chord: string): { mods: string[]; key: string } => {
  const mods: string[] = []
  let rest = chord
  for (;;) {
    const m = /^(Mod|Shift|Alt)\+(.+)$/.exec(rest)
    if (!m) return { mods, key: rest }
    mods.push(m[1])
    rest = m[2]
  }
}

/**
 * A chord the operator would also be typing: a letter, a digit, Space or an
 * arrow with only Shift (or nothing) held. Find Slide and Settings answer
 * inside text boxes, so they need Ctrl, Alt or a function key, or typing a K
 * would open the search.
 */
export function isTypingChord(chord: string): boolean {
  const { mods, key } = split(chord)
  return !mods.includes('Mod') && !mods.includes('Alt') && !/^F([1-9]|1\d|2[0-4])$/i.test(key)
}

/** The hotkeys that must not be a typing chord: they work with a text box focused. */
export const NEEDS_MODIFIER: readonly string[] = ['slideSearch', 'openSettings']

/** Who already has `chord`, if it were bound to hotkey `id`; null when it is free. */
export function hotkeyClash(id: string, chord: string, bindings: KeyBindings, platform: KeyPlatform): Clash | null {
  if (!chord) return null
  for (const [other, b] of Object.entries(bindings.hotkeys)) {
    if (other !== id && other !== VOICE_KEY && b.enabled && b.key && same(b.key, chord)) return { kind: 'hotkey', id: other }
  }
  const fixed = FIXED_CHORDS.find(
    (f) => f.owner !== id && same(f.chord, chord) && (!f.platforms || f.platforms.includes(platform))
  )
  if (fixed) return { kind: 'fixed', use: fixed.use }
  // A bare key is a song section's when one has it: the hotkeys come first, so the section would never fire.
  const group = bindings.songs?.groups.find((g) => g.enabled && g.key.length === 1 && same(g.key, chord))
  if (group) return { kind: 'section', name: group.name }
  return null
}

/**
 * Who already has `key`, if it were group `index`'s section key; null when it is free.
 * `key` is as the Songs page records it: one character, a space being " " where
 * a hotkey calls it "Space".
 */
export function sectionKeyClash(index: number, key: string, bindings: KeyBindings): Clash | null {
  const group = bindings.songs?.groups.find((g, i) => i !== index && g.enabled && g.key.length === 1 && same(g.key, key))
  if (group) return { kind: 'section', name: group.name }
  const named = key === ' ' ? 'Space' : key
  for (const [id, b] of Object.entries(bindings.hotkeys)) {
    if (id !== VOICE_KEY && b.enabled && b.key && same(b.key, named)) return { kind: 'hotkey', id }
  }
  if (key === '?') return { kind: 'fixed', use: tr('the shortcut sheet') }
  return null
}
