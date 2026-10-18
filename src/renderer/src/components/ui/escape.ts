/**
 * Every menu, dialog, popover and open list that Escape closes.
 *
 * Each used to hear Escape on the window for itself, and stopping the key there
 * does not stop the other listeners on the window: Esc in "Delete this media
 * file?" closed the Media window under it too, and Esc in a menu closed the
 * dialog it was opened from. One listener now closes only the newest layer.
 */
import { keyCaptureActive } from '@/lib/keyCapture'

export interface EscapeLayer {
  /** When it opened, counted at render, so a layer opened inside another in the same pass still comes after it. */
  order: number
  close: () => void
}

const layers: EscapeLayer[] = []
let counted = 0

/** The next opening's place in the order. */
export const nextEscapeOrder = (): number => ++counted

/** The layer Escape closes now: the newest one open. */
export const topEscapeLayer = (): EscapeLayer | null => {
  let top: EscapeLayer | null = null
  for (const layer of layers) if (!top || layer.order > top.order) top = layer
  return top
}

export const onEscapeKey = (e: KeyboardEvent): void => {
  // A key something before this has answered, and a Set button waiting for a key, are not a layer's.
  if (e.key !== 'Escape' || e.defaultPrevented || keyCaptureActive()) return
  const top = topEscapeLayer()
  if (!top) return
  e.preventDefault()
  e.stopImmediatePropagation()
  top.close()
}

/**
 * Opens a layer and returns what closes it again.
 *
 * Heard on the window, in the capture phase, from the moment the first layer
 * opens until the last one closes. A handler of its own that was listening
 * before that (the title bar's menus, an editor that leaves Escape to its
 * dialogs) still hears the key first, as it did when every layer listened.
 */
export function addEscapeLayer(layer: EscapeLayer): () => void {
  if (layers.length === 0) window.addEventListener('keydown', onEscapeKey, true)
  layers.push(layer)
  return () => {
    const at = layers.indexOf(layer)
    if (at < 0) return
    layers.splice(at, 1)
    if (layers.length === 0) window.removeEventListener('keydown', onEscapeKey, true)
  }
}
