/**
 * The Playlists list with folders (lib/playlistTree.ts): its order, what is
 * in each folder, and where things land when one is dragged.
 */
import { describe, expect, it } from 'vitest'
import { nextPosition, placesAfterDrop, playlistTree, siblingsIn } from '../../src/shared/playlist-tree'
import type { Playlist, PlaylistFolder } from '../../src/shared/types'

const pl = (id: string, over: Partial<Playlist> = {}): Playlist => ({ id, name: id, itemIds: [], createdAt: 0, updatedAt: 0, ...over })
const folder = (id: string, over: Partial<PlaylistFolder> = {}): PlaylistFolder => ({ id, name: id, parentId: null, ...over })
const ids = (rows: ReturnType<typeof playlistTree>): string[] => rows.map((r) => (r.kind === 'folder' ? `[${r.folder.id}]` : r.playlist.id))

describe('the order shown', () => {
  it('keeps the order made, folders first, until something is dragged', () => {
    const rows = playlistTree([pl('a'), pl('b')], [folder('F')], new Set())
    expect(ids(rows)).toEqual(['[F]', 'a', 'b'])
  })

  it('puts each playlist in its folder, a step in, and counts what each folder holds', () => {
    const rows = playlistTree(
      [pl('a', { folderId: 'F' }), pl('b'), pl('c', { folderId: 'G' })],
      [folder('F'), folder('G', { parentId: 'F' })],
      new Set()
    )
    expect(ids(rows)).toEqual(['[F]', '[G]', 'c', 'a', 'b'])
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 1, 0])
    expect(rows.find((r) => r.kind === 'folder' && r.folder.id === 'F')).toMatchObject({ count: 2 })
  })

  it('hides what is in a closed folder', () => {
    const rows = playlistTree([pl('a', { folderId: 'F' }), pl('b')], [folder('F')], new Set(['F']))
    expect(ids(rows)).toEqual(['[F]', 'b'])
    expect(rows[0]).toMatchObject({ open: false, count: 1 })
  })

  it('shows a playlist whose folder has gone at the top, and a folder loop at the top too', () => {
    const rows = playlistTree([pl('a', { folderId: 'gone' })], [folder('X', { parentId: 'Y' }), folder('Y', { parentId: 'X' })], new Set())
    expect(ids(rows).sort()).toEqual(['[X]', '[Y]', 'a'])
  })
})

describe('dragging', () => {
  const lists = [pl('a'), pl('b'), pl('c')]

  it('puts a playlist before another, numbering the list it lands in', () => {
    const places = placesAfterDrop(lists, [], { kind: 'playlist', id: 'c' }, { kind: 'playlist', id: 'a' }, 'before')!
    expect(places.map((p) => [p.id, p.position, p.parentId])).toEqual([
      ['c', 0, null],
      ['a', 1, null],
      ['b', 2, null]
    ])
  })

  it('puts a playlist after another', () => {
    const places = placesAfterDrop(lists, [], { kind: 'playlist', id: 'a' }, { kind: 'playlist', id: 'b' }, 'after')!
    expect(places.map((p) => p.id)).toEqual(['b', 'a', 'c'])
  })

  it('puts a playlist into a folder at its end', () => {
    const places = placesAfterDrop([pl('a'), pl('b', { folderId: 'F', position: 0 })], [folder('F')], { kind: 'playlist', id: 'a' }, { kind: 'folder', id: 'F' }, 'into')!
    expect(places.map((p) => [p.id, p.parentId, p.position])).toEqual([
      ['b', 'F', 0],
      ['a', 'F', 1]
    ])
  })

  it('takes a playlist out of a folder when it is dropped beside one outside it', () => {
    const places = placesAfterDrop([pl('a', { folderId: 'F' }), pl('b')], [folder('F')], { kind: 'playlist', id: 'a' }, { kind: 'playlist', id: 'b' }, 'after')!
    expect(places.find((p) => p.id === 'a')).toMatchObject({ parentId: null })
  })

  it('goes nowhere onto itself, or a folder into itself or one of its own', () => {
    const folders = [folder('F'), folder('G', { parentId: 'F' })]
    expect(placesAfterDrop(lists, folders, { kind: 'playlist', id: 'a' }, { kind: 'playlist', id: 'a' }, 'before')).toBeNull()
    expect(placesAfterDrop(lists, folders, { kind: 'folder', id: 'F' }, { kind: 'folder', id: 'F' }, 'into')).toBeNull()
    expect(placesAfterDrop(lists, folders, { kind: 'folder', id: 'F' }, { kind: 'folder', id: 'G' }, 'into')).toBeNull()
  })

  it('is the order shown afterwards', () => {
    const places = placesAfterDrop(lists, [], { kind: 'playlist', id: 'c' }, { kind: 'playlist', id: 'a' }, 'before')!
    const moved = lists.map((p) => ({ ...p, position: places.find((x) => x.id === p.id)!.position }))
    expect(siblingsIn(moved, [], null).map((n) => n.id)).toEqual(['c', 'a', 'b'])
  })
})

describe('a new playlist or folder', () => {
  it('has no place in a list nothing was dragged in, and goes after the last in one that was', () => {
    expect(nextPosition([pl('a'), pl('b')], [], null)).toBeUndefined()
    expect(nextPosition([pl('a', { position: 0 }), pl('b', { position: 4 })], [], null)).toBe(5)
    expect(nextPosition([pl('a', { position: 3, folderId: 'F' })], [folder('F')], 'F')).toBe(4)
  })
})
