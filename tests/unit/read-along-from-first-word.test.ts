/**
 * A verse heard from its very first word is followed on fewer of its words:
 * two of its own in the range named, its opening past it (17 Dec 2026, zero
 * latency).
 *
 * Past the range the reader may be done, and the verse ahead is often what a
 * preacher says next about the one shown, so a move there asked for more of
 * its words. A reader begins a verse at its first word, and a preacher saying
 * it about the verse shown takes it up further in: over 28 services the larger
 * bars held twelve verses 0.5 to 3.3 s, and two the reader skipped on to
 * 0.6 and 6.7 s.
 *
 * The verses here are made up; only their words matter to the follower.
 */
import { describe, expect, it } from 'vitest'
import { ReadAlong, type ReadAlongMove, type ReadAlongVerse } from '../../src/main/services/bible/read-along'

const MADE_UP: ReadAlongVerse[] = [
  { verse: 1, text: 'Harbour lanterns glimmer over quiet copper water beside the old stone pier.' },
  { verse: 2, text: 'Morning travellers gather bright saddles beside marble gates before the long road north.' },
  { verse: 3, text: 'Evening shepherds carry woven baskets toward distant hills.' }
]

// Words that are in none of the verses, for longer than the close of a verse counts as just heard.
const TALK =
  'now notice what happens here because every family wants something solid when trouble comes and nobody plans for difficult seasons ' +
  'so consider your own household today whatever anybody promised you earlier this year remains possible through patience prayer and steady obedience friends'

interface Heard extends ReadAlongMove {
  /** The words said when it moved. */
  at: string
}

/** A paragraph said a word at a time, a third of a second a word, then settled. */
const say = (follower: ReadAlong, id: string, text: string, clock: { now: number }): Heard[] => {
  const words = text.split(/\s+/)
  const moves: Heard[] = []
  for (let i = 1; i <= words.length; i += 1) {
    clock.now += 330
    const said = words.slice(0, i).join(' ')
    const move = follower.hear(id, said, false, clock.now)
    if (move) moves.push({ ...move, at: said })
  }
  clock.now += 500
  const move = follower.hear(id, text, true, clock.now)
  if (move) moves.push({ ...move, at: text })
  return moves
}

/** Verse 1 up for the range given, `first` read of it, a while of talk about it, and then `words`. */
const afterTalk = (last: number, first: string, words: string): Heard[] => {
  const follower = new ReadAlong(MADE_UP, { first: 1, last }, 1)
  const clock = { now: 0 }
  expect(say(follower, 'p1', first, clock)).toEqual([])
  expect(say(follower, 'p2', TALK, clock)).toEqual([])
  return say(follower, 'p3', words, clock)
}

const VERSE_1 = 'harbour lanterns glimmer over quiet copper water beside the old stone pier'

describe('a verse heard from its first word', () => {
  it('past the range is followed on its opening', () => {
    const moves = afterTalk(1, VERSE_1, 'morning travellers gather bright saddles beside marble gates')
    expect(moves.map((m) => [m.verse, m.why])).toEqual([[2, 'next']])
    expect(moves[0]!.at).toBe('morning travellers gather')
  })

  it('in the range on two of its own words', () => {
    // Verse 1 read only in part, so its close does not take the screens on.
    const moves = afterTalk(3, 'harbour lanterns glimmer over quiet', 'morning travellers gather bright saddles beside marble gates')
    expect(moves.map((m) => [m.verse, m.why])).toEqual([[2, 'next']])
    expect(moves[0]!.at).toBe('morning travellers')
  })

  it('but heard from further in still asks for more past the range', () => {
    expect(afterTalk(1, VERSE_1, 'and they gather bright saddles every day')).toEqual([])
  })

  it('further on is taken up on the opening the next verse asks for', () => {
    // Verse 2 skipped.
    const moves = afterTalk(1, VERSE_1, 'evening shepherds carry woven baskets toward distant hills')
    expect(moves.map((m) => [m.verse, m.why])).toEqual([[3, 'jump']])
    expect(moves[0]!.at).toBe('evening shepherds carry')
  })
})
