/**
 * Asking the main process for the posters and lengths of the tiles on screen.
 *
 * A few files at a time, one request after another: the main process makes
 * them one at a time anyway, and a reply that comes back in small batches
 * puts posters on screen as they are made rather than all at the end. Each
 * file is answered once a session.
 *
 * What waits to be sent is what is on screen now. Each ask replaces the files
 * not yet sent: scrolling through a shelf of videos with no posters queued
 * every row paused on ahead of where the operator stopped, and the tiles in
 * front of them stayed film icons for minutes while the hidden window drew
 * clips nobody was looking at. A file scrolled past before it was sent is
 * asked for again when it is back on screen.
 *
 * What comes back is folded into the store's media at most four times a
 * second. Each reply replaced the whole media list, and everything that reads
 * it drew again, several times a second while posters came in. Only the tiles
 * that changed draw again (see MediaBinTile's memo).
 */
import type { MediaPreview } from '@shared/ipc'
import type { Id } from '@shared/types'
import { useStore } from '@/store'
import { applyPreviews } from './mediaBin'

/** Answered and shown: whatever the file has now is all it will have this session. */
const settled = new Set<Id>()
/** Answered, waiting for the next fold into the store. */
const answered = new Set<Id>()
/** Sent, not answered yet. */
const sending = new Set<Id>()
/** On screen and not sent yet, in the order the tiles are. */
const wanted: Id[] = []
/** Replies waiting for the next fold. */
const found: MediaPreview[] = []
const listeners = new Set<() => void>()
let running = false
let foldTimer: ReturnType<typeof setTimeout> | null = null
let foldedAt = 0

/** Files per request: small, so the first posters arrive while the rest are still being made. */
const BATCH = 3
/** The least time between two folds into the store. */
const FOLD_MS = 250

/** Puts the replies so far into the store's media, and tells the tiles they are answered. */
const fold = (): void => {
  foldTimer = null
  foldedAt = Date.now()
  if (found.length > 0) {
    const current = useStore.getState().media
    const media = applyPreviews(current, found.splice(0))
    if (media !== current) useStore.setState({ media })
  }
  for (const id of answered) settled.add(id)
  answered.clear()
  for (const fn of listeners) fn()
}

/** The first reply shows at once; the ones close behind it wait for the next fold. */
const foldSoon = (): void => {
  if (foldTimer) return
  const wait = FOLD_MS - (Date.now() - foldedAt)
  if (wait <= 0) fold()
  else foldTimer = setTimeout(fold, wait)
}

const pump = async (): Promise<void> => {
  if (running) return
  running = true
  try {
    while (wanted.length > 0) {
      const batch = wanted.splice(0, BATCH)
      for (const id of batch) sending.add(id)
      try {
        found.push(...(await window.autosermon['media:previews'](batch)))
      } catch {
        // A file deleted meanwhile, or a window closing: the tile keeps what it has.
      }
      for (const id of batch) {
        sending.delete(id)
        answered.add(id)
      }
      foldSoon()
    }
  } finally {
    running = false
  }
}

/** For useSyncExternalStore: told when answers have been put into the store. */
export const subscribePreviews = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Whether the main process has answered for `id` this session. */
export const previewSettled = (id: Id): boolean => settled.has(id)

/**
 * Asks for the previews of the tiles on screen, `ids`, in place of whatever
 * an earlier ask left unsent. Files answered or on their way are not asked
 * again.
 */
export const requestPreviews = (ids: readonly Id[]): void => {
  const next = [...new Set(ids)].filter((id) => !settled.has(id) && !answered.has(id) && !sending.has(id))
  wanted.splice(0, wanted.length, ...next)
  if (next.length > 0) void pump()
}

/** For the unit test only: forget everything. */
export const resetPreviews = (): void => {
  settled.clear()
  answered.clear()
  sending.clear()
  wanted.length = 0
  found.length = 0
  listeners.clear()
  running = false
  if (foldTimer) clearTimeout(foldTimer)
  foldTimer = null
  foldedAt = 0
}
