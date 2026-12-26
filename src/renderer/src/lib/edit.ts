import { tr } from '@shared/i18n'
import type { EditCommand } from '@shared/chrome'
import { isMac } from '@/lib/chord'
import { isTypingTarget } from '@/lib/typing'

/** The key each Edit command is, which the editors and the deck already answer to. */
const KEYS: Record<EditCommand, { key: string; shift?: boolean; mod: boolean }> = {
  undo: { key: 'z', mod: true },
  redo: { key: 'z', shift: true, mod: true },
  cut: { key: 'x', mod: true },
  copy: { key: 'c', mod: true },
  paste: { key: 'v', mod: true },
  delete: { key: 'Delete', mod: false },
  selectAll: { key: 'a', mod: true }
}

/**
 * Edit ▸ Undo, Cut, Paste and the rest, done on whatever has the focus.
 *
 * In a text box the window's own command runs, as it does for the keys. Anywhere
 * else the key itself is sent to what is in front, so the slide editor, the stage
 * layout editor and the deck each do it their own way and nothing is written
 * twice: a menu that picks Select All is the same as pressing Ctrl+A.
 */
export function runEdit(command: EditCommand): void {
  const active = document.activeElement
  // A field whose undo is its editor's (the reflow editor's, where slides are split and joined): the key goes to it.
  const ownUndo = (command === 'undo' || command === 'redo') && !!active?.closest('[data-own-undo]')
  if (isTypingTarget(active) && !ownUndo) {
    void window.autosermon['app:edit'](command)
    return
  }
  const { key, shift, mod } = KEYS[command]
  // The deck on the page showing: Presentation is kept, hidden, while another page shows (App.tsx Freeze).
  const deck = document.querySelector<HTMLElement>(`section[aria-label=${JSON.stringify(tr('Slide deck'))}]`)
  const shown = deck?.checkVisibility() ? deck : null
  const target = active && active !== document.body ? active : (shown ?? document.body)
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      shiftKey: shift === true,
      ctrlKey: mod && !isMac,
      metaKey: mod && isMac,
      bubbles: true,
      cancelable: true
    })
  )
}
