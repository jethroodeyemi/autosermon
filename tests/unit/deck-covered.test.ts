/**
 * Once every line of the slide up has been said, the next slide needs less of
 * its own words to go on to (deck.ts COVERED_SHARE, COVERED_EVIDENCE). The
 * deck and the speech here are made up: what is tested is the rule, in the
 * follower's own terms.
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
 * "Mountain" is an everyday word in church speech, about a third of a rare
 * word's worth: with "harbour" after it, the next slide has a pair in its
 * order but less than the bar of about three uncommon words.
 */
const HARBOUR = imported('harbour', [
  'Opening Words\nWelcome to the series',
  'Lighthouse Keepers\nLamp burning through stormy nights',
  'Copper Anchors\nThe mountain harbour floor grip'
])

describe("the next slide's words after the slide up has all been said", () => {
  // On 2 Sep, with every line of the first slide said, the second went up 1.1 s sooner so.
  it('go on to it on less of them', () => {
    const deck = new DeckFollower(HARBOUR)
    deck.sync(1, 0)
    expect(preach(deck, 'lighthouse keepers lamp burning stormy nights', 1_000)).toEqual([])
    expect(preach(deck, 'mountain harbour', 16_000)).toEqual([{ to: 2, why: 'words' }])
  })

  it('not while a line of the slide up is still to be said', () => {
    const deck = new DeckFollower(HARBOUR)
    deck.sync(1, 0)
    expect(preach(deck, 'lighthouse keepers', 1_000)).toEqual([])
    expect(preach(deck, 'mountain harbour', 16_000)).toEqual([])
  })
})
