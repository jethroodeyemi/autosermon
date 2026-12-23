/**
 * What a session is linked to: a playlist or one presentation, whatever is in
 * it (22 Dec 2026). Auto follows it, what is sung as it is sung and what is
 * spoken as it is spoken.
 *
 * A session used to name its songs and its presentation apart, so to set one
 * up was to know which of the two a thing went under. It still keeps them in
 * two fields: `playlistId` for a playlist, `presentationId` for one item of
 * the library, a song or any other. A schedule from before can have both, and
 * both are followed until something else is linked.
 */
import type { Id, Playlist, SegmentKind, ServiceItem, Session } from './types'
import { segmentKind } from './types'

export type SessionLink = Pick<Session, 'playlistId' | 'presentationId'>

/** The items a session is linked to: its playlist's in their order, and the one it names. */
export const linkedIds = (session: SessionLink, playlists: ReadonlyArray<Pick<Playlist, 'id' | 'itemIds'>>): Id[] => {
  const list = session.playlistId ? playlists.find((p) => p.id === session.playlistId)?.itemIds : undefined
  return [...new Set([...(list ?? []), ...(session.presentationId ? [session.presentationId] : [])])]
}

/** Whether all that a session is linked to is sung: one song, or a playlist of songs and nothing else. */
export const linkIsSung = (
  session: SessionLink,
  playlists: ReadonlyArray<Pick<Playlist, 'id' | 'itemIds'>>,
  item: (id: Id) => Pick<ServiceItem, 'kind'> | undefined
): boolean => {
  const linked = linkedIds(session, playlists).flatMap((id) => item(id) ?? [])
  return linked.length > 0 && linked.every((it) => it.kind === 'song')
}

/**
 * The type of a session nobody chose one for: what its name says, and where
 * the name says nothing, singing when all it is linked to is sung.
 */
export const guessedKind = (name: string, sung: boolean): SegmentKind => {
  const kind = segmentKind(name)
  return kind === 'other' && sung ? 'praise' : kind
}
