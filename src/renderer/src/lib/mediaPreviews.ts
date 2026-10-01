/**
 * Asking the main process for the posters and lengths of the tiles on screen.
 *
 * Each file is asked for once a session, a few at a time, one request after
 * another: the main process makes them one at a time anyway, and a reply that
 * comes back in small batches puts posters on screen as they are made rather
 * than all at the end. What comes back is folded into the store's media, which
 * re-renders only the tiles that changed (see MediaBinTile's memo).
 */
import type { Id } from '@shared/types'
import { useStore } from '@/store'
import { applyPreviews } from './mediaBin'

/** Asked for this session, whatever the answer: a file that gave no frame will not give one on the next scroll. */
const asked = new Set<Id>()
/** Answered: whatever the file has now is all it will have this session. */
const settled = new Set<Id>()
const listeners = new Set<() => void>()
const queue: Id[] = []
let running = false

/** Files per request: small, so the first posters arrive while the rest are still being made. */
const BATCH = 3

const pump = async (): Promise<void> => {
  if (running) return
  running = true
  try {
    while (queue.length > 0) {
      const batch = queue.splice(0, BATCH)
      try {
        const found = await window.autosermon['media:previews'](batch)
        const current = useStore.getState().media
        const media = applyPreviews(current, found)
        if (media !== current) useStore.setState({ media })
      } catch {
        // A file deleted meanwhile, or a window closing: the tile keeps what it has.
      }
      for (const id of batch) settled.add(id)
      for (const fn of listeners) fn()
    }
  } finally {
    running = false
  }
}

/** For useSyncExternalStore: told when a batch has been answered. */
export const subscribePreviews = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Whether the main process has answered for `id` this session. */
export const previewSettled = (id: Id): boolean => settled.has(id)

/** Asks for the previews of `ids` that have not been asked for yet. */
export const requestPreviews = (ids: readonly Id[]): void => {
  let added = false
  for (const id of ids) {
    if (asked.has(id)) continue
    asked.add(id)
    queue.push(id)
    added = true
  }
  if (added) void pump()
}
