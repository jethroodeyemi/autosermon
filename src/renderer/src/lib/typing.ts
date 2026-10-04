/** True when the user is typing, so shortcuts must not steal the keystroke. */
export const isTypingTarget = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

/** True while a modal dialog is open: a key pressed there is for the dialog. */
export const dialogOpen = (): boolean => document.querySelector('[role="dialog"][aria-modal="true"]') !== null

/** True when the key's target sits inside a modal dialog, such as a focused button in it. */
export const inModalDialog = (t: EventTarget | null): boolean =>
  typeof (t as Element | null)?.closest === 'function' && (t as Element).closest('[role="dialog"][aria-modal="true"]') !== null
