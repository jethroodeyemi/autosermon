/**
 * The Library tab, folded together from the Playlist and Library tabs.
 *
 * Folders and playlists share the upper list, the chosen one's items fill the
 * lower, and the divider between them is the operator's to drag. These pin the
 * rules that need no screen: that a request for the old Playlist tab still
 * lands on the running order, what the lower list falls back to, and that the
 * divider can never squeeze either list out of sight.
 */
import { describe, expect, it } from 'vitest'
import {
  SPLIT_DEFAULT,
  SPLIT_KEY,
  SPLIT_MIN_BOTTOM,
  SPLIT_MIN_TOP,
  clampSplit,
  leftTabFrom,
  nudgeSplit,
  readSplit,
  shownList
} from '../../src/renderer/src/lib/librarySidebar'
import type { Folder, Playlist } from '../../src/shared/types'

const playlist: Playlist = { id: 'pl', name: 'Sample Service', itemIds: ['a', 'b'], createdAt: 1, updatedAt: 1 }
const songs: Folder = { id: 'songs', name: 'Songs', parentId: null }

describe('which tab a request means', () => {
  it('sends the old Playlist tab to Library, showing the open playlist', () => {
    expect(leftTabFrom('playlist')).toEqual({ leftTab: 'library', libraryView: { kind: 'playlist' } })
  })

  it('leaves the two tabs that exist alone, and what they list', () => {
    expect(leftTabFrom('library')).toEqual({ leftTab: 'library' })
    expect(leftTabFrom('notes')).toEqual({ leftTab: 'notes' })
  })

  it('treats anything else as Library', () => {
    expect(leftTabFrom('verses')).toEqual({ leftTab: 'library' })
    expect(leftTabFrom(undefined)).toEqual({ leftTab: 'library' })
    expect(leftTabFrom(null)).toEqual({ leftTab: 'library' })
  })
})

describe('what the lower list shows', () => {
  it('is the open playlist when that is chosen', () => {
    expect(shownList({ kind: 'playlist' }, playlist, [songs])).toEqual({ kind: 'playlist', playlist })
  })

  it('is nothing when the playlist view has no open playlist to show', () => {
    expect(shownList({ kind: 'playlist' }, null, [songs])).toEqual({ kind: 'none' })
  })

  it('is a folder when one is chosen, and nothing once it is gone', () => {
    expect(shownList({ kind: 'folder', id: 'songs' }, playlist, [songs])).toEqual({ kind: 'folder', folder: songs })
    expect(shownList({ kind: 'folder', id: 'deleted' }, playlist, [songs])).toEqual({ kind: 'none' })
  })

  it('is nothing when nothing is chosen: never every item in the library at once', () => {
    expect(shownList({ kind: 'none' }, playlist, [songs])).toEqual({ kind: 'none' })
  })
})

describe('the divider', () => {
  const total = 800

  it('keeps a share that leaves both lists their room', () => {
    expect(clampSplit(0.5, total)).toBe(0.5)
    expect(clampSplit(0.01, total) * total).toBeCloseTo(SPLIT_MIN_TOP)
    expect((1 - clampSplit(0.99, total)) * total).toBeCloseTo(SPLIT_MIN_BOTTOM)
  })

  it('shares a height too short for both minimums in proportion, rather than hiding one', () => {
    const short = SPLIT_MIN_TOP + SPLIT_MIN_BOTTOM - 20
    const r = clampSplit(0.9, short)
    expect(r).toBeCloseTo(SPLIT_MIN_TOP / (SPLIT_MIN_TOP + SPLIT_MIN_BOTTOM))
    expect(r * short).toBeGreaterThan(0)
    expect((1 - r) * short).toBeGreaterThan(0)
  })

  it('with no height to measure, only keeps the share between 0 and 1', () => {
    expect(clampSplit(0.3, 0)).toBe(0.3)
    expect(clampSplit(1.4, 0)).toBe(1)
    expect(clampSplit(-1, 0)).toBe(0)
  })

  it('falls back to the default for a share that is not a number', () => {
    expect(clampSplit(Number.NaN, total)).toBe(SPLIT_DEFAULT)
  })

  it('moves by pixels from the keyboard, and stops at the limits', () => {
    expect(nudgeSplit(0.5, 80, total)).toBeCloseTo(0.6)
    expect(nudgeSplit(0.5, -80, total)).toBeCloseTo(0.4)
    expect(nudgeSplit(0.5, -10_000, total) * total).toBeCloseTo(SPLIT_MIN_TOP)
    expect((1 - nudgeSplit(0.5, 10_000, total)) * total).toBeCloseTo(SPLIT_MIN_BOTTOM)
  })

  it('starts from the saved share, or the default when there is none worth using', () => {
    expect(readSplit({ [SPLIT_KEY]: [0.6] })).toBe(0.6)
    expect(readSplit(undefined)).toBe(SPLIT_DEFAULT)
    expect(readSplit({})).toBe(SPLIT_DEFAULT)
    // A pixel size, or nonsense, is not a share of the height.
    expect(readSplit({ [SPLIT_KEY]: [272] })).toBe(SPLIT_DEFAULT)
    expect(readSplit({ [SPLIT_KEY]: [0] })).toBe(SPLIT_DEFAULT)
    expect(readSplit({ [SPLIT_KEY]: [] })).toBe(SPLIT_DEFAULT)
  })
})
