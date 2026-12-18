/**
 * Three words in a row of a longer line of the next slide take the deck there
 * (deck.ts LINE_RUN), but hold it there less than the line said in full
 * (LINE_HELD_RUN): only against a verse of the slide before heard as the deck
 * moved, said before those words or with them (SAID_WITH_MS). The deck and the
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

// The third slide's line is five words; "mountain church children" is three of them in a row, everyday words, a line's worth together.
const PART = imported('keepers', [
  'Opening Words\nWelcome to the series',
  'Lighthouse Keepers\nPsalm 107:29',
  'Quiet Harbour\nThe mountain church children gather quietly',
  'Copper Anchors\nAnchors grip the harbour floor'
])

describe('three words in a row of a longer line of the next slide', () => {
  // On 7 Oct a verse of the sixth slide came the same second as three words of the seventh's line and took the deck back for 81 s.
  it('hold the slide against a verse of the slide before heard as the deck moved', () => {
    const deck = new DeckFollower(PART)
    deck.sync(1, 0)
    expect(preach(deck, 'and now the mountain church children', 70_000)).toEqual([{ to: 2, why: 'words' }])
    expect(deck.slideQuoting([PSALM])).toBe(null)
  })

  // In another of the 21 sermons three words of the tenth slide's line came while the ninth was preached; its verse, 6 s later, put the deck right.
  it('but not against one heard after newer words', () => {
    const deck = new DeckFollower(PART)
    deck.sync(1, 0)
    expect(preach(deck, 'and now the mountain church children', 70_000)).toEqual([{ to: 2, why: 'words' }])
    expect(preach(deck, 'so we read on together this morning', 74_000)).toEqual([])
    expect(deck.slideQuoting([PSALM])).toBe(1)
  })

  it('while four of them in a row hold it whenever the verse comes', () => {
    const deck = new DeckFollower(PART)
    deck.sync(1, 0)
    expect(preach(deck, 'and now the mountain church children gather', 70_000)).toEqual([{ to: 2, why: 'words' }])
    expect(preach(deck, 'so we read on together this morning', 74_000)).toEqual([])
    expect(deck.slideQuoting([PSALM])).toBe(null)
  })
})
