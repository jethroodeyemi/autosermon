/**
 * A line of the next slide said as written, three words of it in a row
 * (deck.ts LINE_RUN). The deck and the speech here are made up: what is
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

/*
 * "Mountain", "church" and "children" are everyday words in church speech
 * (about a third of a rare word's worth each): together a line's worth, and
 * no pair of them is evidence (PAIR_RARITY), so only the line said as
 * written can take the deck on them.
 */
const HARBOUR = imported('harbour', [
  'Opening Words\nWelcome to the series',
  'Quiet Harbour\nThe mountain church children gather quietly',
  'Copper Anchors\nAnchors grip the harbour floor'
])

describe('three words in a row of a longer line of the next slide, said as written', () => {
  // On 7 Oct three words in a row of the seventh slide's line were heard as its point began; other words took the deck there 82 s later.
  it('take the deck to it', () => {
    const deck = new DeckFollower(HARBOUR)
    deck.sync(0, 0)
    expect(preach(deck, 'so now brothers and sisters let me talk about the mountain church children', 20_000)).toEqual([{ to: 1, why: 'words' }])
  })

  it('not when the slide up says them too', () => {
    const deck = new DeckFollower(imported('harbour', ['Opening Words\nThe mountain church children', ...HARBOUR.slides.slice(1).map((s) => s.notes ?? '')]))
    deck.sync(0, 0)
    expect(preach(deck, 'so now brothers and sisters let me talk about the mountain church children', 20_000)).toEqual([])
  })
})
