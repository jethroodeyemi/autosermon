/**
 * The voice gate's say over two of the song follower's weakest doors: a
 * settled line moving the song up on no word order, and a whole-line entry.
 *
 * Both used to take any line the words carried. While the gate is reporting and
 * hears speech, a line naming the song up now needs a word pair, and the
 * whole-line branch of SongEntry does not enter at all. While it hears music,
 * or reports nothing, nothing changes.
 */
import { describe, expect, it } from 'vitest'
import {
  SPOKEN_FOLLOW_PAIRS,
  SWITCH_VOICED_SHARE,
  SongEntry,
  followsSongUp,
  type SongMatch
} from '../../src/main/services/director/songs'

const line = (pairs: number): SongMatch => ({
  itemId: 'song-up',
  slideIndex: 3,
  confidence: 40,
  margin: 10,
  pairs,
  fresh: 0,
  novel: 0,
  stock: 0,
  cover: 0.3,
  hits: 2
})

describe('a line naming the song up, while the gate hears speech', () => {
  it('moves the song only on a word pair', () => {
    expect(followsSongUp(line(SPOKEN_FOLLOW_PAIRS), true, 0)).toBe(true)
    expect(followsSongUp(line(0), true, 0)).toBe(false)
    expect(followsSongUp(line(0), true, SWITCH_VOICED_SHARE - 0.01)).toBe(false)
  })

  it('asks nothing more while the gate hears music', () => {
    expect(followsSongUp(line(0), true, SWITCH_VOICED_SHARE)).toBe(true)
  })

  it('asks nothing more when no gate is reporting', () => {
    expect(followsSongUp(line(0), false, 0)).toBe(true)
  })
})

describe('a whole-line entry', () => {
  // Two fresh pairs over 0.7 of the line with five words: the whole-line branch, not the three-pair one.
  const enters = (share?: number): boolean => new SongEntry().observe('song', 0, true, 2, 0.7, 5, share)

  it('enters while the gate hears music', () => {
    expect(enters(SWITCH_VOICED_SHARE)).toBe(true)
    expect(enters(1)).toBe(true)
  })

  it('does not enter while the gate hears speech', () => {
    expect(enters(SWITCH_VOICED_SHARE - 0.01)).toBe(false)
    expect(enters(0)).toBe(false)
  })

  it('enters as before when no gate is reporting', () => {
    expect(enters(undefined)).toBe(true)
  })

  it('leaves the three-pair branch to the words alone', () => {
    expect(new SongEntry().observe('song', 0, true, 3, 0.2, 3, 0)).toBe(true)
  })
})
