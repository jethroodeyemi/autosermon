/**
 * The next slide's own words, a pair of them in its order, well past the bar
 * go on to it even while the slide up's words still lead the last ten seconds
 * (deck.ts LATELY_SPARE). The deck and the speech here are made up: what is
 * tested is the rule, in the follower's own terms.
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

const HARBOUR = imported('harbour', [
  'Opening Words\nWelcome to the series',
  'Lighthouse Keepers\nLamp burning through stormy nights',
  'Copper Anchors\nAnchors grip the harbour floor'
])

describe("the next slide's own words while the slide up's still lead the last ten seconds", () => {
  /*
   * A preacher going on often ties the new point to the one before it in the
   * same breath. On 14 Oct the twelfth slide's own words, with a pair,
   * reached 2.5 as its point began, while the eleventh's still led the last
   * ten seconds, and the deck waited 7 s more.
   */
  it('go on to it when there are a lot of them, with a pair', () => {
    const deck = new DeckFollower(HARBOUR)
    deck.sync(1, 0)
    expect(preach(deck, 'lighthouse keepers lamp burning stormy nights copper harbour floor grip', 16_000)).toEqual([{ to: 2, why: 'words' }])
  })

  it('not on a few', () => {
    const deck = new DeckFollower(HARBOUR)
    deck.sync(1, 0)
    expect(preach(deck, 'lighthouse keepers lamp burning stormy nights harbour floor', 16_000)).toEqual([])
  })
})
