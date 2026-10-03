/**
 * Room for a Mac's three window buttons.
 *
 * In a window, macOS draws them over the top-left corner of the app header,
 * and in full screen it hides them. The header and every editor that covers
 * it leave `--mac-lights` of room (global.css), which is 72px only while
 * `data-mac-lights` is on. Nothing set it, so on a MacBook in a window the
 * buttons sat on the AutoSermon logo and on each editor's Back button.
 */
import { isMac } from './chord'

/** Sets `data-mac-lights` from whether the window is in full screen now. */
export const syncMacLights = async (): Promise<void> => {
  if (!isMac) return
  let full = false
  try {
    full = await window.autosermon['window:isFullScreen']()
  } catch {
    full = false
  }
  document.documentElement.dataset.macLights = full ? 'off' : 'on'
}
