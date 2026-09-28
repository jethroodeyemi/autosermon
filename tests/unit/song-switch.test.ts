/**
 * When a settled line may switch songs on two word pairs.
 *
 * `SongEntry` asks three fresh pairs of any line that would put a song up, and
 * a worship set moving on to its next song mostly produces two. `switchesSooner`
 * lets two be enough for a switch only: while the sheet sings, the gate hears
 * music, the song up has gone fifteen seconds without a settled line's own new
 * words agreeing, and under forty-five without any line agreeing at all. Each
 * guard is one row here, at its edge.
 */
import { describe, expect, it } from 'vitest'
import { SWITCH_AFTER_MS, SongEntry, switchesSooner, type SongMatch } from '../../src/main/services/director/songs'

/** The director's SONG_STALE_MS, which it passes as the cap. */
const SONG_STALE_MS = 45_000

const line = (fresh: number, cover: number): SongMatch => ({
  itemId: 'next-song',
  slideIndex: 2,
  confidence: 80,
  margin: 30,
  pairs: fresh,
  fresh,
  cover,
  hits: 4
})

const passing = { worth: true, singing: true, sung: 15_000, since: 15_000, voiced: 0.5, fresh: 2, cover: 0.2 }
type Case = typeof passing
const switches = (c: Case): boolean =>
  switchesSooner(line(c.fresh, c.cover), c.worth, c.sung, c.since, SONG_STALE_MS, c.singing, c.voiced)

describe('switching songs on two word pairs', () => {
  it('switches at the edge of every guard', () => {
    expect(switches(passing)).toBe(true)
    expect(switches({ ...passing, sung: 44_999, since: 44_999 })).toBe(true)
  })

  it('hears the choir stop on the new words, while old words still name the song up', () => {
    // s16, 7637 s: One Thing named with two pairs; My God Is a Good God last sung 39 s before, named 3 s before.
    expect(switches({ ...passing, sung: 39_000, since: 3_000 })).toBe(true)
  })

  it.each([
    ['a line under the per-line bar', { worth: false }],
    ['an item the sheet does not sing', { singing: false }],
    ['a song up sung under fifteen seconds ago', { sung: 14_999 }],
    ['a song up gone forty-five seconds, which the model path answers', { sung: 45_000, since: 45_000 }],
    ['a song up sung long ago but agreed with forty-five seconds ago', { sung: 120_000, since: 45_000 }],
    ['the gate under half voiced', { voiced: 0.49 }],
    ['one fresh pair', { fresh: 1 }],
    ['under a fifth of the line in the slide', { cover: 0.19 }]
  ] as Array<[string, Partial<Case>]>)('refuses %s', (_, change) => {
    expect(switches({ ...passing, ...change })).toBe(false)
  })

  it('is the only way in for such a line: the entry bar still refuses it', () => {
    const m = line(2, 0.3)
    expect(new SongEntry().observe(m.itemId, 0, true, m.fresh, m.cover, m.hits)).toBe(false)
    expect(switchesSooner(m, true, SWITCH_AFTER_MS, SWITCH_AFTER_MS, SONG_STALE_MS, true, 0.5)).toBe(true)
  })
})
