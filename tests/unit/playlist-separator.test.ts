/**
 * Headings an operator puts into a running order.
 *
 * They ride in `itemIds` under their own id, which is what lets them be
 * dragged, reordered and removed by the machinery that already moves songs
 * about. The cost of that choice is that everything which reads a playlist has
 * to survive an id it cannot resolve to a song — so this is mostly about what
 * happens at the edges: saved and read back, imported into another library,
 * and the record left behind when the heading is taken out.
 */
import { describe, expect, it } from 'vitest'
import { coercePlaylist, createRemap, reidPlaylist } from '../../src/main/services/formats'
import type { Playlist } from '../../src/shared/types'

const playlist = (over: Partial<Playlist> = {}): Playlist => ({
  id: 'pl1',
  name: 'Sunday morning',
  itemIds: ['sep1', 'song-a', 'song-b', 'sep2', 'song-c'],
  separators: [
    { id: 'sep1', name: 'Praise & Worship' },
    { id: 'sep2', name: 'Thanksgiving Celebration' }
  ],
  createdAt: 1,
  updatedAt: 1,
  ...over
})

describe('a heading in a running order', () => {
  it('comes back after a restart', () => {
    /*
     * The failure this guards. A schedule's session kinds and a theme's text
     * rectangle were both dropped by their own coercion, so the app forgot
     * where the service was and where the words went on every restart, and
     * nothing said so.
     */
    const read = coercePlaylist(JSON.parse(JSON.stringify(playlist())))
    expect(read?.separators).toHaveLength(2)
    expect(read?.separators?.[1].name).toBe('Thanksgiving Celebration')
    expect(read?.itemIds).toEqual(['sep1', 'song-a', 'song-b', 'sep2', 'song-c'])
  })

  it('keeps its place in the order rather than a position of its own', () => {
    // Moved by the same drag that moves a song: rewrite the one list.
    const moved = coercePlaylist({
      ...playlist(),
      itemIds: ['song-a', 'sep1', 'song-b', 'sep2', 'song-c']
    })
    expect(moved?.itemIds?.[1]).toBe('sep1')
    expect(moved?.separators).toHaveLength(2)
  })

  it('leaves nothing behind when it is taken out', () => {
    // Removing a heading removes its id from the order; the record goes too,
    // rather than sitting in the file forever against a place that is gone.
    const removed = coercePlaylist({
      ...playlist(),
      itemIds: ['song-a', 'song-b', 'sep2', 'song-c']
    })
    expect(removed?.separators?.map((s) => s.id)).toEqual(['sep2'])
  })

  it('survives being imported into another library', () => {
    /*
     * An import renumbers everything so two churches' ids cannot collide, and
     * drops any id nothing was imported for. A heading has to be renumbered
     * with the rest or that filter would take every one of them out.
     */
    const remap = createRemap()
    for (const id of ['song-a', 'song-b', 'song-c']) remap.assign(id)
    const next = reidPlaylist(playlist(), { remap } as never)

    expect(next.separators).toHaveLength(2)
    expect(next.separators?.[0].id).not.toBe('sep1')
    expect(next.itemIds).toHaveLength(5)
    expect(next.itemIds[0], 'the heading was dropped by the import').toBe(next.separators?.[0].id)
  })

  it('is content with a playlist that has none', () => {
    const plain = coercePlaylist({ id: 'p', name: 'Plain', itemIds: ['a'] })
    expect(plain?.separators).toBeUndefined()
  })
})
