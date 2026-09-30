/**
 * Which playlist an order of service sings from, when an item names none.
 *
 * The director follows songs from it, and the session editor's Songs menu
 * names it as "Service playlist (…)". Both call servicePlaylist, and these
 * pin the order the director has always used: a list an item names, then the
 * list holding what the items trigger, then the library's first.
 */
import { describe, expect, it } from 'vitest'
import { servicePlaylist } from '../../src/shared/service-playlist'
import type { Playlist, Session } from '../../src/shared/types'

const list = (id: string, itemIds: string[] = []): Playlist => ({ id, name: `List ${id}`, itemIds }) as Playlist

const item = (over: Partial<Session>): Pick<Session, 'playlistId' | 'triggerItemId'> => ({
  playlistId: null,
  triggerItemId: null,
  ...over
})

describe('servicePlaylist', () => {
  const library = [list('old', ['song-a']), list('sunday', ['song-b', 'song-c']), list('evening', ['song-d'])]

  it('takes a playlist an item of the service names', () => {
    const schedule = { sessions: [item({}), item({ playlistId: 'evening' }), item({})] }
    expect(servicePlaylist(schedule, library)?.id).toBe('evening')
  })

  it('decides between named lists by library order, not by the order of the items', () => {
    const schedule = { sessions: [item({ playlistId: 'evening' }), item({ playlistId: 'sunday' })] }
    expect(servicePlaylist(schedule, library)?.id).toBe('sunday')
  })

  it('prefers a named list over one that only holds a trigger', () => {
    const schedule = { sessions: [item({ triggerItemId: 'song-b' }), item({ playlistId: 'evening' })] }
    expect(servicePlaylist(schedule, library)?.id).toBe('evening')
  })

  it('falls back to the list holding what the items trigger', () => {
    const schedule = { sessions: [item({}), item({ triggerItemId: 'song-c' })] }
    expect(servicePlaylist(schedule, library)?.id).toBe('sunday')
  })

  it('ignores a named list the library no longer has', () => {
    const schedule = { sessions: [item({ playlistId: 'deleted' }), item({ triggerItemId: 'song-d' })] }
    expect(servicePlaylist(schedule, library)?.id).toBe('evening')
  })

  it('falls back to the first playlist in the library', () => {
    expect(servicePlaylist({ sessions: [item({}), item({ triggerItemId: 'not-in-any-list' })] }, library)?.id).toBe('old')
    expect(servicePlaylist({ sessions: [] }, library)?.id).toBe('old')
  })

  it('with no order of service, is the first playlist', () => {
    expect(servicePlaylist(null, library)?.id).toBe('old')
    expect(servicePlaylist(undefined, library)?.id).toBe('old')
  })

  it('is nothing when the library has no playlists', () => {
    expect(servicePlaylist({ sessions: [item({ playlistId: 'sunday' })] }, [])).toBeUndefined()
    expect(servicePlaylist(null, [])).toBeUndefined()
  })
})
