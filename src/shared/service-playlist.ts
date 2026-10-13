/**
 * The playlist an order of service sings from as a whole.
 *
 * Auto follows songs out of one list at a time. An item that names its own
 * list under Songs sings from that one; every other item sings from this, the
 * service's playlist, which is always one the order of service points at.
 *
 * It used to fall back to the library's first playlist, and the session
 * editor offered it as "Service playlist (…)": a list nothing in the service
 * had chosen, which read as attached at random (12 Oct). The editor now
 * offers None or a playlist, and nothing is followed from a list the service
 * does not name.
 */
import type { Playlist, Session } from './types'

/**
 * In order:
 *  1. a playlist an item of the service names — the church saying outright
 *     what the service sings;
 *  2. otherwise the playlist holding whatever the items put on screen when
 *     they start (their triggers).
 *
 * Library order decides between several candidates, not the order of the
 * items. Undefined when the service points at no playlist.
 */
export const servicePlaylist = (
  schedule: { sessions: Array<Pick<Session, 'playlistId' | 'triggerItemId'>> } | null | undefined,
  playlists: Playlist[]
): Playlist | undefined => {
  if (!schedule) return undefined
  return (
    playlists.find((p) => schedule.sessions.some((x) => x.playlistId === p.id)) ??
    playlists.find((p) => {
      const ids = new Set(p.itemIds)
      return schedule.sessions.some((x) => x.triggerItemId && ids.has(x.triggerItemId))
    })
  )
}
