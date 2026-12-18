/**
 * Which other slides keep the next slide back when its own words are there
 * (deck.ts `hear`, the next rule's rivals): one the preacher looks back to
 * still does; one further on, which the words never take the deck to, does
 * not. The deck and the speech here are made up: what is tested is the rule,
 * in the follower's own terms.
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

const VALLEY = imported('valley', [
  'Opening Words\nWelcome to the series',
  'Lighthouse Keepers\nLamp burning through stormy nights',
  'Copper Anchors\nAnchors grip the harbour floor',
  'Granite Valley\nRiver meadow orchard cedar willow lantern'
])

describe("the next slide's own words, while another slide's lead them", () => {
  /*
   * On 3 Jun and 8 Nov a slide further on led the next one while the next was
   * being preached, and the deck waited for it: the preacher had said what was
   * coming, in words a later slide puts up.
   */
  it('go on to it when the slide that leads is further on', () => {
    const deck = new DeckFollower(VALLEY)
    deck.sync(1, 0)
    expect(preach(deck, 'granite river meadow orchard cedar willow copper harbour floor', 16_000)).toEqual([{ to: 2, why: 'words' }])
  })

  // A slide before the one up leading is the preacher looking back, and the deck stays.
  it('not when it is a slide before', () => {
    const deck = new DeckFollower(VALLEY)
    deck.sync(2, 0)
    expect(preach(deck, 'lighthouse keepers lamp burning stormy nights river meadow cedar', 16_000)).toEqual([])
  })
})
