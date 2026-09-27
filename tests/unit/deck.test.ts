/**
 * Following a presentation as it is preached: asked for, or preached into.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower, slideRequests } from '../../src/main/services/director/deck'

const sermon = (): ServiceItem => {
  const notes = [
    'Faith That Moves Mountains\nMark 11:22-24',
    'Have faith in God\nJesus spoke to the fig tree\nThe disciples saw it withered away from the roots',
    'Speak to the mountain\nWhosoever shall say unto this mountain, Be thou removed, and be thou cast into the sea\nand shall not doubt in his heart',
    'Believe that you receive\nWhat things soever ye desire, when ye pray, believe that ye receive them\nand ye shall have them',
    'Forgive\nAnd when ye stand praying, forgive, if ye have ought against any'
  ]
  return {
    id: 'deck',
    kind: 'presentation',
    name: 'faith-sermon',
    color: '#d97706',
    slides: notes.map((n) => textSlide(n.split('\n')[0] ?? '', { notes: n })),
    tags: [],
    createdAt: 0,
    updatedAt: 0
  }
}

const kinds = (text: string): string[] =>
  slideRequests(text).map((r) => (r.kind === 'goto' ? `goto ${r.slide}` : r.kind))

describe('what asking for a slide sounds like', () => {
  it('hears the ways a speaker asks to move on', () => {
    expect(kinds('Next slide please.')).toEqual(['next'])
    expect(kinds("All right, let's move on.")).toEqual(['next'])
    expect(kinds('And my next point is this')).toEqual(['next'])
    expect(kinds('Can we go to the next one')).toEqual(['next'])
    expect(kinds('Slide, please. Thank you.')).toEqual(['next'])
  })

  it('hears the ways a speaker asks to go back', () => {
    expect(kinds('Can you go back?')).toEqual(['back'])
    expect(kinds('the previous slide please')).toEqual(['back'])
    expect(kinds('go back one slide')).toEqual(['back'])
  })

  it('hears a slide asked for by number, in figures or words', () => {
    expect(kinds('go to slide 4')).toEqual(['goto 4'])
    expect(kinds('show slide number five')).toEqual(['goto 5'])
    expect(kinds('back to the first slide')).toEqual(['goto 1'])
  })

  /*
   * The same words mean something else in a sentence that carries on. A
   * sermon says "move on" and "go back" far more often than a speaker asks
   * for the deck to.
   */
  it('leaves the same words alone when they are the sermon', () => {
    expect(kinds('You have to move on from your past')).toEqual([])
    expect(kinds('Go back to Genesis chapter one with me')).toEqual([])
    expect(kinds('the Israelites wanted to go back to Egypt')).toEqual([])
  })

  it('counts two requests in one breath as two', () => {
    expect(kinds('next slide. Next slide again please.')).toEqual(['next', 'next'])
  })
})

describe('following what is asked for', () => {
  /*
   * The unsettled words and the settled words of one paragraph are the same
   * request: the deck moves once, as soon as it is heard.
   */
  it('moves once per request, however often the paragraph is handed over', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(0, 0)
    expect(deck.requests('p1', 'Okay, next slide')).toEqual([{ to: 1, why: 'next' }])
    deck.moved(1, 1_000)
    expect(deck.requests('p1', 'Okay, next slide please.')).toEqual([])
    expect(deck.requests('p1', 'Okay, next slide please. And next slide.')).toEqual([{ to: 2, why: 'next' }])
  })

  it('starts the deck when nothing of it is up, and stops at its ends', () => {
    const deck = new DeckFollower(sermon())
    expect(deck.requests('a', 'next slide')).toEqual([{ to: 0, why: 'next' }])
    deck.moved(0, 0)
    expect(deck.requests('b', 'go back')).toEqual([])
    deck.sync(4, 0)
    expect(deck.requests('c', 'next slide')).toEqual([])
    expect(deck.requests('d', 'go to slide 9')).toEqual([])
    expect(deck.requests('e', 'go to slide 2')).toEqual([{ to: 1, why: 'goto' }])
  })
})

describe('following what is preached', () => {
  it('goes on to the next slide when its words are being preached', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    expect(deck.hear('Jesus said, if you speak to this mountain', 10_000)).toBeNull()
    expect(deck.hear('and say be thou removed and be thou cast into the sea', 12_000)).toEqual({ to: 2, why: 'words' })
  })

  it('stays where it is while that slide is still being preached', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    expect(
      deck.hear('The disciples saw the fig tree, and it had withered away from the roots. Have faith in God', 10_000)
    ).toBeNull()
  })

  /*
   * Anywhere but the next slide takes much more: the speaker quoting a verse
   * that a later slide also carries is not the speaker having skipped there.
   */
  it('jumps ahead only on a clear run of another slide, and never on a passing phrase', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(0, 0)
    expect(deck.hear('we need to believe God', 10_000)).toBeNull()
    expect(
      deck.hear('what things soever ye desire when ye pray believe that ye receive them and ye shall have them', 12_000)
    ).toEqual({ to: 3, why: 'words' })
  })

  it('lets the words before a move stay with the slide they were said over', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    deck.hear('speak to this mountain be thou removed and be thou cast into the sea', 10_000)
    deck.moved(2, 10_500)
    // Right after moving, the same words must not carry it further.
    expect(deck.hear('whosoever shall say unto this mountain', 12_000)).toBeNull()
  })
})
