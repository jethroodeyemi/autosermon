/**
 * Which order of service belongs to which running order.
 *
 * A church ends up with several of both — this week's and last week's, the
 * eight o'clock and the ten — and nothing in a playlist names its schedule.
 * What links them is that a schedule's items trigger items in the playlist, so
 * that is what is asked here.
 *
 * Shared because two things need the same answer and must not disagree: the
 * running order draws its segment headings from it, and the director runs the
 * service by it. When they disagreed, the sidebar labelled the ten o'clock
 * correctly while the director followed the eight.
 */
import type { Id, Playlist, Schedule } from '@shared/types'

/**
 * The schedule that belongs to a playlist, or null when none does.
 *
 * Null is the honest answer for a playlist nobody has built an order of
 * service for, and the caller has to handle it: the director cannot run a
 * service it has no order for, and saying so is better than running the wrong
 * one.
 */
export const scheduleForPlaylist = (
  playlist: Playlist | null,
  schedules: Schedule[]
): Schedule | null => {
  if (!playlist) return null
  const inPlaylist = new Set(playlist.itemIds)

  let best: { schedule: Schedule; hits: number } | null = null
  for (const schedule of schedules) {
    const hits = schedule.sessions.filter((s) => s.triggerItemId && inPlaylist.has(s.triggerItemId)).length
    if (hits > 0 && (!best || hits > best.hits)) best = { schedule, hits }
  }
  return best?.schedule ?? null
}

/**
 * Why the app cannot run this service by itself, in one sentence, or null.
 *
 * Checked before anything is handed over rather than discovered during it. An
 * operator who presses "Run service" and watches nothing happen for a quarter
 * of an hour has been failed by the app, not by the choir — and every reason
 * below is one the app knows in advance.
 */
export const cannotRun = (
  playlist: Playlist | null,
  schedule: Schedule | null,
  songCount: number
): string | null => {
  if (!playlist) return 'Choose a service playlist first.'
  if (!schedule) {
    return `“${playlist.name}” has no order of service. Import one, or build a schedule in Timer.`
  }
  if (!schedule.sessions.some((s) => s.kind && s.kind !== 'other')) {
    return `“${schedule.name}” does not say which part of the service each item is. Import an order of service to get that.`
  }
  if (songCount === 0) return `“${playlist.name}” has no songs, so there is nothing to follow.`
  return null
}

/** A playlist by id, for callers holding only the id. */
export const playlistById = (playlists: Playlist[], id: Id | null): Playlist | null =>
  playlists.find((p) => p.id === id) ?? null
