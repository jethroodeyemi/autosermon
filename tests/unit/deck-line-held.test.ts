/**
 * A slide the deck went to on a line of it said as written stays up: the
 * preacher read it out. Neither the slide before's words nor a verse it
 * carries take the deck back from it, and that verse does not take the deck
 * on to another slide quoting it either (deck.ts `lined`). The decks and the
 * speech here are made up: what is tested is the rule, in the follower's own
 * terms.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower, type DeckMove } from '../../src/main/services/director/deck'
import { findBook } from '../../src/main/services/bible/books'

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

const PSALM = { bookIndex: findBook('Psalms')!.index, chapter: 107, verse: 29 }

// The third slide's second line is three everyday words: said as written, they take the deck there, and they are all it has heard of it.
const KEEPERS = imported('keepers', [
  'Opening Words\nWelcome to the series',
  'Lighthouse Keepers\nLamp burning through stormy nights',
  'Quiet Harbour\nMountain church children\nGather quietly in the evening',
  'Copper Anchors\nAnchors grip the harbour floor'
])
const QUOTED = imported('keepers', [
  'Opening Words\nWelcome to the series',
  'Lighthouse Keepers\nPsalm 107:29',
  'Quiet Harbour\nMountain church children\nGather quietly in the evening',
  'Copper Anchors\nAnchors grip the harbour floor'
])
// The same verse again two slides on, as a deck that comes back to its text carries it.
const QUOTED_AGAIN = imported('keepers', [
  'Opening Words\nWelcome to the series',
  'Lighthouse Keepers\nPsalm 107:29',
  'Quiet Harbour\nMountain church children\nGather quietly in the evening',
  'Copper Anchors\nAnchors grip the harbour floor',
  'Lantern Compass\nPsalm 107:29'
])

describe('a slide the deck went to on a line of it said as written', () => {
  /*
   * The slide before preached again, plainly and at length, is the preacher
   * looking back: on 2 Aug the words took the deck back a minute into the
   * fourth slide, read out as it went up, and the fifth then waited two
   * minutes for a verse while the deck sat a slide behind.
   */
  it('is not taken back by the words of the slide before', () => {
    const deck = new DeckFollower(KEEPERS)
    deck.sync(1, 0)
    expect(preach(deck, 'and now the mountain church children', 20_000)).toEqual([{ to: 2, why: 'words' }])
    expect(preach(deck, 'lighthouse keepers lamp burning through stormy nights lighthouse keepers lamp burning', 40_000)).toEqual([])
    expect(deck.slide).toBe(2)
  })

  // On 12 Jul and 13 Sep a verse of the slide before, read again, took the deck back from a slide read out as it went up.
  it('nor by a verse the slide before carries', () => {
    const deck = new DeckFollower(QUOTED)
    deck.sync(1, 0)
    expect(preach(deck, 'and now the mountain church children', 70_000)).toEqual([{ to: 2, why: 'words' }])
    expect(deck.slideQuoting([PSALM])).toBe(null)
  })

  // On 12 Jul the sixth and the ninth slides carried the verse: kept from going back, it took the deck on to the ninth, ten minutes early.
  it('nor on to another slide carrying that verse', () => {
    const deck = new DeckFollower(QUOTED_AGAIN)
    deck.sync(1, 0)
    expect(preach(deck, 'and now the mountain church children', 70_000)).toEqual([{ to: 2, why: 'words' }])
    expect(deck.slideQuoting([PSALM])).toBe(null)
  })

  // A move on other words is still put right by the verse, as before.
  it('but a slide reached on other words is', () => {
    const deck = new DeckFollower(QUOTED_AGAIN)
    deck.sync(1, 0)
    deck.moved(2, 70_000, 'words')
    expect(deck.slideQuoting([PSALM])).toBe(1)
  })
})
