/**
 * How soon after a move the words may move a sermon's deck again (deck.ts
 * SERMON_SLIDE_MS). The deck and the speech here are made up: what is tested
 * is the rule, in the follower's own terms.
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

describe('a sermon slide just put up', () => {
  // The next slide's heading said as written twelve and a half seconds after a move: the preacher has gone on.
  it('gives way to the next after twelve seconds', () => {
    const deck = new DeckFollower(ANCHORS)
    deck.sync(0, 0)
    expect(preach(deck, 'copper anchors', 12_500)).toEqual([{ to: 1, why: 'words' }])
  })

  // The operator never changed a sermon slide sooner than this, but to put a slip right.
  it('not before', () => {
    const deck = new DeckFollower(ANCHORS)
    deck.sync(0, 0)
    expect(preach(deck, 'copper anchors', 11_000)).toEqual([])
  })
})
