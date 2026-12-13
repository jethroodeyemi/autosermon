/**
 * Following a reading (src/main/services/bible/read-along.ts), off the verse
 * audit of 8 Dec 2026, on the words the recogniser gave.
 *
 * Twice the screens went back a verse and on again in five seconds: the
 * reader finished Zechariah 4:7, the screens went on to 4:8, and the settled
 * words of 4:7, handed over as a paragraph of their own, took them back to 4:7
 * (Psalm 127:5, 4, 5 the same). And four times "verse 7" was said for the next
 * verse and the screens waited 3 to 5 seconds more for its words.
 */
import { describe, expect, it } from 'vitest'
import { ReadAlong, type ReadAlongVerse } from '../../src/main/services/bible/read-along'

const ZECHARIAH_4: ReadAlongVerse[] = [
  {
    verse: 6,
    text: 'Then he answered and spake unto me, saying, This is the word of the LORD unto Zerubbabel, saying, Not by might, nor by power, but by my spirit, saith the LORD of hosts.'
  },
  {
    verse: 7,
    text: 'Who art thou, O great mountain? before Zerubbabel thou shalt become a plain: and he shall bring forth the headstone thereof with shoutings, crying, Grace, grace unto it.'
  },
  { verse: 8, text: 'Moreover the word of the LORD came unto me, saying,' },
  {
    verse: 9,
    text: 'The hands of Zerubbabel have laid the foundation of this house; his hands shall also finish it; and thou shalt know that the LORD of hosts hath sent me unto you.'
  }
]
const PSALM_127: ReadAlongVerse[] = [
  { verse: 3, text: 'Lo, children are an heritage of the LORD: and the fruit of the womb is his reward.' },
  { verse: 4, text: 'As arrows are in the hand of a mighty man; so are children of the youth.' },
  {
    verse: 5,
    text: 'Happy is the man that hath his quiver full of them: they shall not be ashamed, but they shall speak with the enemies in the gate.'
  }
]
const JOHN_5: ReadAlongVerse[] = [
  { verse: 5, text: 'And a certain man was there, which had an infirmity thirty and eight years.' },
  {
    verse: 6,
    text: 'When Jesus saw him lie, and knew that he had been now a long time in that case, he saith unto him, Wilt thou be made whole?'
  },
  {
    verse: 7,
    text: 'The impotent man answered him, Sir, I have no man, when the water is troubled, to put me into the pool: but while I am coming, another steppeth down before me.'
  },
  { verse: 8, text: 'Jesus saith unto him, Rise, take up thy bed, and walk.' }
]

/** A paragraph growing a word at a time, unsettled, a third of a second a word; the moves it made. */
const grow = (follower: ReadAlong, id: string, from: string, words: string, clock: { now: number }): Array<{ verse: number; at: string }> => {
  const all = words.split(/\s+/)
  const moves: Array<{ verse: number; at: string }> = []
  for (let i = 1; i <= all.length; i += 1) {
    clock.now += 330
    const said = `${from} ${all.slice(0, i).join(' ')}`.trim()
    const move = follower.hear(id, said, false, clock.now)
    if (move) moves.push({ verse: move.verse, at: said })
  }
  return moves
}

describe('a verse read past the one named', () => {
  /*
   * 12 Dec: taking a verse put up on its opening back to the one before, when
   * no more of its words came, took nine verses really read back (John 1:37,
   * Luke 8:44, Deuteronomy 28:2...), most for two minutes, to keep Zechariah
   * 4:8, quoted in the preaching, from staying up 24 s.
   */
  it('stays up while it is preached on, its close not heard', () => {
    const follower = new ReadAlong(ZECHARIAH_4, { first: 7, last: 7 }, 7)
    const clock = { now: 0 }
    grow(follower, 'p1', '', 'who art thou O great mountain before Zerubbabel thou shalt become a plain and he shall bring forth the headstone thereof with shoutings crying grace grace unto it', clock)
    clock.now += 2_000
    expect(follower.hear('p2', 'Moreover the word of the Lord came unto me', true, clock.now)).toEqual({ verse: 8, why: 'next' })
    expect(grow(follower, 'p3', '', 'so whatever you are facing today he has already spoken over it and it will not stand', clock)).toEqual([])
    clock.now += 10_000
    expect(follower.hear('p4', 'and so whatever you are facing today he has spoken', true, clock.now)).toBeNull()
    expect(follower.shown).toBe(8)
  })
})

describe('the settled words of a verse just finished', () => {
  it('do not take the screens back to it (Zechariah 4:7-8)', () => {
    const follower = new ReadAlong(ZECHARIAH_4, { first: 6, last: 9 }, 7)
    const clock = { now: 0 }
    const before = 'This is the word of the Lord unto Zerubbabel, saying, Not by might, nor by power, but by my spirit, saith the Lord of hosts. Thou hast'
    const moves = grow(
      follower,
      'p109',
      before,
      'Who art thou, O great mountain before Zerubbabel thou shalt become a plain and he shall bring forth the headstone thereof with shouting, crying grace, grace unto',
      clock
    )
    expect(moves.map((m) => m.verse)).toEqual([8])
    // The recogniser settles the paragraph short, and hands the verse over again as one of its own.
    clock.now += 1_500
    expect(follower.hear('p109', before, true, clock.now)).toBeNull()
    expect(
      follower.hear(
        'p110',
        'Who art thou, O great mountain, before Zerubbabel? Thou shalt become a plain, and he shall bring forth the headstone thereof with shouting, crying, grace, grace unto it.',
        true,
        clock.now
      )
    ).toBeNull()
    expect(follower.shown).toBe(8)
    // And on to 4:9 as the reader finishes 4:8, never back.
    expect(grow(follower, 'p111', '', 'Moreover, the one Of the Lord came unto me saying', clock).map((m) => m.verse)).toEqual([9])
  })

  it('do not take the screens back to it (Psalm 127:4-5)', () => {
    const follower = new ReadAlong(PSALM_127, { first: 3, last: 5 }, 4)
    const clock = { now: 0 }
    const before = 'The Bible tells us children are the heritage of the Lord. And the fruit of the womb is his reward.'
    const moves = grow(follower, 'p137', before, 'Arrows are in the hand of a mighty hand so are the children of the youth', clock)
    expect(moves.map((m) => m.verse)).toEqual([5])
    clock.now += 1_500
    expect(follower.hear('p137', before, true, clock.now)).toBeNull()
    expect(follower.hear('p138', 'As arrows are in the hand of a mighty hand, so are the children of the youth.', true, clock.now)).toBeNull()
    expect(follower.shown).toBe(5)
  })

  it('still follow a reader who goes back to it later, or names it', () => {
    const later = new ReadAlong(PSALM_127, { first: 3, last: 5 }, 4)
    const clock = { now: 0 }
    expect(grow(later, 'p1', '', 'as arrows are in the hand of a mighty man so are the children of the youth', clock).map((m) => m.verse)).toEqual([5])
    clock.now += 15_000
    expect(later.hear('p2', 'Let me read that again. As arrows are in the hand of a mighty man, so are the children', true, clock.now)).toEqual({
      verse: 4,
      why: 'jump'
    })

    const named = new ReadAlong(PSALM_127, { first: 3, last: 5 }, 4)
    const again = { now: 0 }
    expect(grow(named, 'p1', '', 'as arrows are in the hand of a mighty man so are the children of the youth', again).map((m) => m.verse)).toEqual([5])
    again.now += 2_000
    expect(named.hear('p2', 'Verse 4 again. As arrows are in the hand of a mighty man.', true, again.now)).toEqual({ verse: 4, why: 'jump' })
  })
})

describe('"verse 7" said for the next verse', () => {
  it('moves the screens on as soon as a word follows the number (John 5:6-7)', () => {
    const follower = new ReadAlong(JOHN_5, { first: 6, last: 6 }, 6)
    const clock = { now: 0 }
    follower.skip('p52', 'John chapter 5, reading from verse 6.')
    expect(
      follower.hear(
        'p53',
        'The Bible says. when Jesus saw him lie and knew that he had been now a long time in that case, he said. unto him, Will die.',
        true,
        (clock.now += 1_000)
      )
    ).toBeNull()
    expect(follower.hear('p54', 'thou be made whole?', true, (clock.now += 1_000))).toBeNull()
    expect(follower.hear('p54', 'thou be made whole? First seven.', true, (clock.now += 1_000))).toBeNull()
    const moves = grow(follower, 'p54', 'thou be made whole? First seven.', 'Verse seven the Bible says the importeth man answered', clock)
    expect(moves).toEqual([{ verse: 7, at: 'thou be made whole? First seven. Verse seven the' }])
  })

  it('waits for the number to be whole, and is not another chapter\'s verse or a verse further on', () => {
    const whole = new ReadAlong(JOHN_5, { first: 6, last: 6 }, 6)
    expect(whole.hear('p1', 'and now verse seven', false, 1_000)).toBeNull()

    const cited = new ReadAlong(JOHN_5, { first: 6, last: 6 }, 6)
    expect(cited.hear('p1', 'as Romans chapter 5 verse 7 says about a righteous man', false, 1_000)).toBeNull()

    const further = new ReadAlong(JOHN_5, { first: 6, last: 6 }, 6)
    expect(further.hear('p1', 'and then in verse 8 he says', false, 1_000)).toBeNull()
  })
})
