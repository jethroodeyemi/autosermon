/**
 * The next slide's own words, a lot of them, said in no order of the slide's
 * (deck.ts NEXT_ALONE; zero-latency round, 18 Dec 2026). The deck and the
 * speech here are made up: what is tested is the rule, in the follower's own
 * terms.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower, type DeckMove } from '../../src/main/services/director/deck'

/** A deck as the PowerPoint importer gives it: each slide's notes are its words; its title the first line. */
const imported = (name: string, slides: string[]): ServiceItem => ({
  id: name,
  kind: 'presentation',
  name,
  color: '#d97706',
  slides: slides.map((notes) => textSlide(notes.split('\n')[0] ?? '', { notes })),
  tags: ['powerpoint'],
  createdAt: 0,
  updatedAt: 0
})

/** Words arriving a few at a time, a second apart, from `at`; the moves the follower makes, each one taken. */
const preach = (deck: DeckFollower, text: string, at: number): DeckMove[] => {
  const words = text.split(/\s+/).filter(Boolean)
  const moves: DeckMove[] = []
  for (let i = 0; i < words.length; i += 4) {
    const when = at + (i / 4) * 1_000
    const move = deck.hear(words.slice(i, i + 4).join(' '), when)
    if (move) {
      moves.push(move)
      deck.moved(move.to, when, move.why)
    }
  }
  return moves
}

const ANCHORS = imported('anchors', [
  'Opening Words\nWelcome to the series',
  'Copper Anchors\nAnchors grip the harbour floor',
  'Lighthouse Keepers\nLamp burning through stormy nights'
])

describe("the next slide's own words in no order of its", () => {
  /*
   * A preacher who puts a point in their own words says its words, not its
   * pairs. Over 21 recorded sermons (18 Dec) no next slide previewed before it
   * was preached reached 3.5 of its own words without a pair in its order;
   * four slides being preached reached 4 while the pair waited, up to 26 s.
   */
  it('take the deck there when there are a lot of them', () => {
    const deck = new DeckFollower(ANCHORS)
    deck.sync(0, 0)
    expect(preach(deck, 'the floor of every harbour and how the grip of anchors made of copper holds', 20_000)).toEqual([{ to: 1, why: 'words' }])
  })

  it('not a few', () => {
    const deck = new DeckFollower(ANCHORS)
    deck.sync(0, 0)
    expect(preach(deck, 'the floor of every harbour made of copper holds', 20_000)).toEqual([])
  })
})
