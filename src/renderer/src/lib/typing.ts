/** True when the user is typing, so shortcuts must not steal the keystroke. */
export const isTypingTarget = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/** The <input> types a person types text into. The rest (a checkbox, a slider, a colour) are controls. */
const TEXT_INPUTS = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number', 'date', 'datetime-local', 'month', 'time', 'week'])

/** The keys that move a slider's or a list's value. */
const MOVING_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'])

/** What Ctrl or ⌘ does in a box of text: select, copy, cut, paste, undo, redo, bold, italic, underline, and the moves and deletes by word or line. */
const EDITING_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'b', 'i', 'u', 'Backspace', 'Delete', 'Enter', ...MOVING_KEYS])

/**
 * A key that types nothing and edits nothing in a box: a function key, or
 * Ctrl or ⌘ with a key that is no editing command. Not with Alt: Ctrl+Alt is
 * AltGr on many keyboards, which types.
 */
export const typesNothing = (e: KeyboardEvent): boolean => {
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.key)) return true
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false
  return !EDITING_KEYS.has(e.key.length === 1 ? e.key.toLowerCase() : e.key)
}

/**
 * Whether the focused element keeps a key rather than a shortcut taking it.
 *
 * A box being typed in keeps every key that types or edits, and gives up only
 * those that cannot (typesNothing). A control keeps only the keys it works
 * with: Space and Enter, and the arrows on a slider, a list or a radio
 * button. Every <input> used to keep every key, so after a volume slider or a
 * switch was used the clear keys, Space and the arrows did nothing until
 * something else was clicked (13 Dec).
 */
export const fieldKeepsKey = (e: KeyboardEvent): boolean => {
  const el = e.target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  const tag = el.tagName
  const input = tag === 'INPUT' ? (el as HTMLInputElement) : null
  if (el.isContentEditable || tag === 'TEXTAREA' || (input && TEXT_INPUTS.has(input.type))) return !typesNothing(e)
  // A list box picks an option by its first letter, as typed: a chord with Shift, Ctrl or Alt is a shortcut.
  const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
  if (tag === 'SELECT') return MOVING_KEYS.has(e.key) || e.key === ' ' || e.key === 'Enter' || (plain && e.key.length === 1)
  if (!input) return false
  if (input.type === 'range') return MOVING_KEYS.has(e.key)
  if (input.type === 'radio') return MOVING_KEYS.has(e.key) || e.key === ' '
  return e.key === ' ' || e.key === 'Enter'
}

/** True while a modal dialog is open: a key pressed there is for the dialog. */
export const dialogOpen = (): boolean => document.querySelector('[role="dialog"][aria-modal="true"]') !== null

/** True when the key's target sits inside a modal dialog, such as a focused button in it. */
export const inModalDialog = (t: EventTarget | null): boolean =>
  typeof (t as Element | null)?.closest === 'function' && (t as Element).closest('[role="dialog"][aria-modal="true"]') !== null
