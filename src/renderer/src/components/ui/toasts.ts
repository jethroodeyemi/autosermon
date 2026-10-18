/**
 * What the toast stack holds (ToastProvider in ./index.tsx).
 *
 * It had no limit: an import of 200 files onto a full disk stacked 200 error
 * toasts up past the top of the window, and for four seconds the controls
 * under that strip on the right could not be clicked. The same words said
 * again now count up on the toast already up, and only the newest few show.
 */

export interface Toast {
  id: string
  level: 'info' | 'success' | 'warn' | 'error'
  message: string
  /** How many times these words were said while it was up. */
  count: number
}

/** How many toasts show at once; the rest are counted in a "more" line above them. */
export const TOAST_SHOWN = 4
/** How many are kept at all, shown or not. */
export const TOAST_HELD = 50
/** How long each stays after it was last said. */
export const TOAST_MS = 4200

/**
 * The toasts held once `message` is said: an identical one already held
 * counts up and becomes the newest, keeping its id; anything else is added
 * under `id`. The oldest go past TOAST_HELD.
 */
export function addToast(held: readonly Toast[], level: Toast['level'], message: string, id: string): Toast[] {
  const same = held.find((t) => t.level === level && t.message === message)
  const said: Toast = same ? { ...same, count: same.count + 1 } : { id, level, message, count: 1 }
  const rest = same ? held.filter((t) => t !== same) : held
  return [...rest, said].slice(-TOAST_HELD)
}
