/**
 * Following a presentation as it is preached: asked for, or preached into.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower, slideRequests } from '../../src/main/services/director/deck'
import { findBook } from '../../src/main/services/bible/books'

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

  /*
   * Words still arriving end wherever the recogniser has got to, mid-sentence
   * as often as not: "after service they go back" is about to be "…into their
   * old ways". A request is a sentence that has ended, and a short one.
   */
  it('takes "go back" and "move on" only as a short sentence that has ended', () => {
    expect(kinds('How many people go to church, and after service they go back')).toEqual([])
    expect(kinds('In the things you have failed before, God is telling you to go back.')).toEqual([])
    expect(kinds('Okay. Go back.')).toEqual(['back'])
    expect(kinds('Pastor, can you go back?')).toEqual(['back'])
    expect(kinds('In the interest of time, let us move on.')).toEqual(['next'])
  })

  it('counts two requests in one breath as two', () => {
    expect(kinds('next slide. Next slide again please.')).toEqual(['next', 'next'])
  })

  /*
   * "The next slide" in a sentence that goes on is the sermon talking about
   * a slide, not asking for one. On 2 Sep, with the third slide up, "we're
   * going to go into that the next slide. Work is good." came a minute and a
   * half before the fourth was asked for and begun; on 12 Jul "now the next
   * slide needs for foundation to be strong" read out the heading of the
   * slide asked for a moment before. Each took the deck a slide further on.
   */
  it('takes "the next slide" as a request only on its own or where the preacher goes', () => {
    expect(kinds("We're going to go into that the next slide. Work is good.")).toEqual([])
    expect(kinds('Now the next slide needs for foundation to be strong.')).toEqual([])
    expect(kinds('Now the next slide')).toEqual([])
    expect(kinds('Like I said earlier, if you look at this next slide, the first')).toEqual([])
    expect(kinds("That's the next slide.")).toEqual(['next'])
    expect(kinds('So on the next slide.')).toEqual(['next'])
    expect(kinds('Praise God. The Lord, the next slide, please')).toEqual(['next'])
    expect(kinds('Okay, next slide')).toEqual(['next'])
    expect(kinds('Let me quickly move to our next slide and then')).toEqual(['next'])
    expect(kinds('Give me the next slide and I read it out.')).toEqual(['next'])
    // The slides again after a verse, on 2 Sep: not the next one.
    expect(kinds("Sir, let's go back to the slide, please, quickly")).toEqual(['again'])
  })

  // On 20 May "minimum two hour, twenty two point four hours" took the deck to the fourth point.
  it('does not take a number with a decimal point for a point', () => {
    expect(kinds('Minimum two hour twenty two point four hours')).toEqual([])
    expect(kinds('Point number three, very quickly')).toEqual(['point'])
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
    deck.moved(1, 1_000, 'next')
    expect(deck.requests('p1', 'Okay, next slide please.')).toEqual([])
    expect(deck.requests('p1', 'Okay, next slide please. And next slide.')).toEqual([{ to: 2, why: 'next' }])
  })

  /*
   * A request the recogniser moves into the next paragraph as it settles is
   * the one already acted on. On 2 Sep "…in the mighty name of Jesus. Praise
   * God. The Lord, the next slide, please" settled as "…Praise God." and a
   * paragraph of its own, "Praise the Lord. The next slide, please.", and the
   * deck went on twice.
   */
  it('moves once for a request the recogniser carries into the next paragraph', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(0, 0)
    expect(deck.requests('p58', 'In the mighty name of Jesus. Praise God. The Lord, the next slide, please', 1_000)).toEqual([{ to: 1, why: 'next' }])
    deck.moved(1, 1_000, 'next')
    expect(deck.requests('p58', 'In the mighty name of Jesus. Praise God.', 3_000)).toEqual([])
    expect(deck.requests('p59', 'Praise the Lord. The next slide, please. Now we go into the topic.', 3_000)).toEqual([])
    expect(deck.requests('p60', 'Next slide.', 60_000)).toEqual([{ to: 2, why: 'next' }])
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
    expect(deck.hear('Jesus said, if you speak to this mountain', 20_000)).toBeNull()
    expect(deck.hear('and say be thou removed and be thou cast into the sea', 22_000)).toEqual({ to: 2, why: 'words' })
  })

  it('stays where it is while that slide is still being preached', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    expect(
      deck.hear('The disciples saw the fig tree, and it had withered away from the roots. Have faith in God', 20_000)
    ).toBeNull()
  })

  /*
   * Still being preached means in the last few seconds. Over the whole window
   * the slide just finished outweighs the one the preacher has gone on to.
   */
  it('goes on once the slide up is no longer being preached, though its words are recent', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    expect(
      deck.hear('The disciples saw the fig tree, and it had withered away from the roots. Have faith in God', 16_000)
    ).toBeNull()
    expect(deck.hear('speak to this mountain, be thou removed, be thou cast into the sea', 28_000)).toEqual({
      to: 2,
      why: 'words'
    })
  })

  /*
   * A sermon slide, once up, stays up a while: the words that carried the deck
   * to a slide are the ones most likely to carry it on again seconds later.
   */
  it('leaves a slide up fifteen seconds before the words move it again', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    expect(deck.hear('speak to this mountain, be thou removed and be thou cast into the sea', 10_000)).toBeNull()
    expect(deck.hear('whosoever shall say unto this mountain be thou removed', 16_000)).toEqual({ to: 2, why: 'words' })
  })

  /*
   * Anywhere but the next slide takes much more: the speaker quoting a verse
   * that a later slide also carries is not the speaker having skipped there.
   * Nor is it the next slide: a later slide's words are as often the slide up
   * preached in words the later one says again (see deck-following.test.ts).
   */
  it('goes no further than the next slide, and not even there on a clear run of a later one', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(0, 0)
    expect(deck.hear('we need to believe God', 20_000)).toBeNull()
    expect(
      deck.hear('what things soever ye desire when ye pray believe that ye receive them and ye shall have them', 22_000)
    ).toBeNull()
    expect(deck.hear('Jesus spoke to the fig tree. Have faith in God', 30_000)).toEqual({ to: 1, why: 'words' })
  })

  // Back, as far as the words say, to where the deck was lately: a wrong move is put right in one.
  it('goes back as far as a clear run of an earlier slide that was up lately', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    deck.moved(2, 20_000)
    deck.moved(3, 40_000)
    expect(
      deck.hear('Jesus spoke to the fig tree and the disciples saw it withered away from the roots. Have faith in God', 60_000)
    ).toEqual({ to: 1, why: 'words' })
  })

  // Not to one left minutes ago: that is the sermon looking back (see deck-services.test.ts).
  it('does not go back to a slide that was left long ago', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(1, 0)
    deck.moved(2, 20_000)
    deck.moved(3, 400_000)
    expect(
      deck.hear('Jesus spoke to the fig tree and the disciples saw it withered away from the roots. Have faith in God', 420_000)
    ).toBeNull()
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

describe('a verse the deck quotes', () => {
  const bookIndex = (name: string): number => findBook(name)!.index
  const deckOf = (texts: string[]): ServiceItem => ({
    id: 'quotes',
    kind: 'presentation',
    name: 'quotes',
    color: '#d97706',
    slides: texts.map((t) => textSlide(t, { notes: t })),
    tags: [],
    createdAt: 0,
    updatedAt: 0
  })
  const sermon = deckOf([
    'Faith That Moves Mountains\nMark 11:22-24',
    'Leviticus 6:12-13 (NKJV)\nAnd the fire on the altar shall be kept burning',
    'Speak to the mountain',
    'Bless the LORD, O my soul — Psalm 103:1-2',
    'Isaiah 60 is the chapter we are in'
  ])

  it('knows every verse its slides quote, and not a chapter merely named', () => {
    const deck = new DeckFollower(sermon)
    const lev = bookIndex('Leviticus')
    expect(deck.verses).toContain(`${lev}|6|12`)
    expect(deck.verses).toContain(`${lev}|6|13`)
    expect(deck.verses.some((v) => v.startsWith(`${bookIndex('Isaiah')}|60|`))).toBe(false)
  })

  it('goes onward to the slide quoting a verse read, in a deck preached in order', () => {
    const deck = new DeckFollower(sermon)
    deck.sync(0, 0)
    expect(deck.slideQuoting([{ bookIndex: bookIndex('Leviticus'), chapter: 6, verse: 13 }])).toBe(1)
    expect(deck.slideQuoting([{ bookIndex: bookIndex('Psalms'), chapter: 103, verse: 2 }])).toBe(3)
    expect(deck.slideQuoting([{ bookIndex: bookIndex('John'), chapter: 3, verse: 16 }])).toBeNull()
  })

  it('does not go back to the title for a verse it lists', () => {
    const deck = new DeckFollower(sermon)
    deck.sync(2, 0)
    expect(deck.slideQuoting([{ bookIndex: bookIndex('Mark'), chapter: 11, verse: 23 }])).toBeNull()
  })

  it('reads a chapter and verse the slide separated with a stop, or the reader with a speck', () => {
    const deck = new DeckFollower(
      deckOf([
        'Thank God for the Ignition — Psalm 103.•1-2',
        'Stir up the gift — 2 Timothy 1.6',
        'First Service @ 7.45am, Second Service @ 9.45am'
      ])
    )
    const ps = bookIndex('Psalms')
    expect(deck.verses).toEqual(expect.arrayContaining([`${ps}|103|1`, `${ps}|103|2`, `${bookIndex('2 Timothy')}|1|6`]))
    // A time on a slide is not a verse of anything.
    expect(deck.verses).toHaveLength(3)
  })

  it('takes an announcement quoting it, wherever it is in a deck shown in any order', () => {
    const deck = new DeckFollower(deckOf(['Our Year of Abundance', 'Born to shine (Isaiah 60: 1)', 'Bible Study']), { inOrder: false })
    deck.sync(2, 0)
    expect(deck.slideQuoting([{ bookIndex: bookIndex('Isaiah'), chapter: 60, verse: 1 }])).toBe(1)
  })
})
