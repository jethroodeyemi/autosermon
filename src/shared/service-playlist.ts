/**
 * The playlist an order of service sings from as a whole.
 *
 * Auto follows songs out of one list at a time. An item that names its own
 * list under Songs sings from that one; every other item sings from this, the
 * service's playlist. The director picks it and the session editor labels its
 * Songs option with it, and both call this so they cannot disagree about which
 * list that is.
 */
import type { Playlist, Session } from './types'

/**
 * In order:
 *  1. a playlist an item of the service names — the church saying outright
 *     what the service sings;
 *  2. otherwise the playlist holding whatever the items put on screen when
 *     they start (their triggers);
 *  3. otherwise the first playlist in the library.
 *
 * Library order decides between several candidates, not the order of the
 * items. With no order of service there is only the third. Undefined when the
 * library has no playlists at all.
 */
export const servicePlaylist = (
  schedule: { sessions: Array<Pick<Session, 'playlistId' | 'triggerItemId'>> } | null | undefined,
  playlists: Playlist[]
): Playlist | undefined => {
  const owned = schedule
    ? (playlists.find((p) => schedule.sessions.some((x) => x.playlistId === p.id)) ??
      playlists.find((p) => {
        const ids = new Set(p.itemIds)
        return schedule.sessions.some((x) => x.triggerItemId && ids.has(x.triggerItemId))
      }))
    : undefined
  return owned ?? playlists[0]
}
