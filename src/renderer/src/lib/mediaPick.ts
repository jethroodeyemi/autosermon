/**
 * Choosing one picture or video from the media library for something else.
 *
 * The media window opened as `mediaModal: 'pick'` hands the asset it was
 * asked for to whoever asked, instead of making a slide of it: a slide's media
 * action. The same shape as the slide editor's receiver (editor/media-pick.ts),
 * for a pick that is not going into the editor.
 */
import type { Id } from '@shared/types'

type Receiver = (assetId: Id) => void

let receiver: Receiver | null = null

/** Waits for the next pick. A later call replaces an earlier one that was never answered. */
export const awaitMediaPick = (fn: Receiver): void => {
  receiver = fn
}

/** Hands a pick to whoever is waiting for one. False when nobody is. */
export const sendMediaPick = (assetId: Id): boolean => {
  const fn = receiver
  receiver = null
  if (!fn) return false
  fn(assetId)
  return true
}
