/**
 * What the room asks the desk for, and what the app makes of it.
 *
 * Every line quoted here was said in one of the fifteen recorded services
 * that this feature was built from, except the holds: nobody in those
 * recordings asks for a verse to be kept up, and the phrasings were asked
 * for, so they are written down here instead of measured.
 *
 * The grammar is pure, so these call it directly with a hand-built world.
 */
import { describe, expect, it } from 'vitest'
import { read, type World } from '../../src/main/services/transcription/requests/grammar'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { defaultSettings } from '../../src/shared/defaults'
import type { Verse, VerseRef } from '../../src/shared/types'

/** The canon decides what exists; nothing here needs a bible on disk. */
const chapterHas = (ref: VerseRef): boolean => {
  const book = bookByIndex(ref.bookIndex ?? -1) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return false
  return !ref.verse || (ref.verse >= 1 && ref.verse <= verseCount(book.index, ref.chapter))
}

const verse = (book: string, bookIndex: number, chapter: number, n: number): Verse => ({
  ref: `${book} ${chapter}:${n}`,
  bookIndex,
  book,
  chapter,
  verse: n,
  text: 'the words of that verse',
  translation: 'KJV'
})

/** The words of the verses these cases read out, as the KJV has them. */
const WORDS: Record<string, string> = {
  'Psalms 126:3': 'The LORD hath done great things for us; whereof we are glad.',
  'Psalms 24:4': 'He that hath clean hands, and a pure heart; who hath not lifted up his soul unto vanity, nor sworn deceitfully.'
}
const verseText = (ref: VerseRef): string => WORDS[`${ref.book} ${ref.chapter}:${ref.verse ?? 1}`] ?? 'the words of that verse'

const world = (over: Partial<World> = {}): World => ({
  live: null,
  liveIsOurs: false,
  liveAt: 0,
  history: [],
  recentRefs: [],
  installed: [{ id: 'KJV', name: 'King James Version' }],
  defaultTranslation: 'KJV',
  chapterHas,
  verseText,
  singing: false,
  now: 1_000_000,
  settings: { ...defaultSettings().voice.requests, mode: 'act' },
  ...over
})

/** A passage of Psalm 24 on the screens, put there by the app. */
const psalm24 = (first = 3, last = 4): World['live'] => ({
  kind: 'scripture',
  ref: { book: 'Psalms', bookIndex: 19, chapter: 24, verse: first },
  verses: Array.from({ length: last - first + 1 }, (_, i) => verse('Psalms', 19, 24, first + i)),
  translation: 'KJV'
})

/** The whole window is new, which is what a first hearing looks like. */
const heard = (text: string, over: Partial<World> = {}) => read(text, text, world(over))

describe('a reference wrapped in a request', () => {
  it('shows what the desk was asked for', () => {
    const cases: Array<[string, string]> = [
      ['Media, can you please give us uh Zechariah chapter 4 6-9?', 'Zechariah'],
      ['Psalm 126 verse two please.', 'Psalms'],
      ['>> Please can you help me with Psalm 125 as these ones remain standing.', 'Psalms'],
      ['say Zechariah 4:7 can you get this quickly Zechariah', 'Zechariah'],
      ['Song of Solomon chapter 3 please let us start from verse one.', 'Song of Solomon']
    ]
    for (const [said, book] of cases) {
      const reading = heard(said)
      expect(reading?.intent.do, said).toBe('show-ref')
      if (reading?.intent.do === 'show-ref') expect(reading.intent.ref.book, said).toContain(book)
    }
  })

  /*
   * The frame and the reference arrive in different breaths more often than
   * not — six of the sixteen plainest requests do this — which is why the
   * window is a join of settled paragraphs rather than one utterance.
   */
  it('joins a request to a reference said in the next breath', () => {
    const window = 'can we open the Book of Mark 11:23 Mark 11:23 very quickly please'
    const reading = read(window, '11:23 Mark 11:23 very quickly please', world())
    expect(reading?.intent.do).toBe('show-ref')
    if (reading?.intent.do === 'show-ref') {
      expect(reading.intent.ref.chapter).toBe(11)
      expect(reading.intent.ref.verse).toBe(23)
    }
  })

  it('says so when the passage is not in the bible', () => {
    const reading = heard('media can you give us Psalm 155 verse 2 please')
    expect(reading?.intent.do).toBe('notice')
  })

  it('gives more time instead of showing the same card again', () => {
    const reading = heard('thank you my dear can you put Psalm 24 verse 3 up please', {
      live: psalm24(3, 3),
      liveIsOurs: true
    })
    expect(reading?.rule).toBe('already-up')
    expect(reading?.intent.do).toBe('hold')
  })
})

describe('moving inside the passage that is up', () => {
  it('steps from the end of the range', () => {
    const reading = heard('the next verse', { live: psalm24(3, 4), liveIsOurs: true })
    expect(reading?.intent.do).toBe('verse-step')
    if (reading?.intent.do === 'verse-step') {
      expect(reading.intent.from).toBe(4)
      expect(reading.intent.delta).toBe(1)
    }
  })

  it('takes a number when somebody is addressed beside it', () => {
    const reading = heard('verse 24 sir knowing that of the Lord ye shall receive', {
      live: {
        kind: 'scripture',
        ref: { book: 'Ephesians', bookIndex: 49, chapter: 6, verse: 22 },
        verses: [verse('Ephesians', 49, 6, 22)],
        translation: 'KJV'
      },
      liveIsOurs: true
    })
    expect(reading?.intent.do).toBe('verse-goto')
    if (reading?.intent.do === 'verse-goto') expect(reading.intent.verse).toBe(24)
  })

  it('says so rather than jumping when the number is outside the passage', () => {
    const reading = heard('let us read verse 40 please', { live: psalm24(3, 4), liveIsOurs: true })
    expect(reading?.intent.do).toBe('notice')
  })

  it('takes a number anywhere in the passage being read, though one verse of it is up', () => {
    // Psalm 24:3-10 asked for goes up as 3 (shared/passage.ts); "verse 10" is still inside it.
    const live: World['live'] = { ...psalm24(3, 3)!, reading: { book: 'Psalms', bookIndex: 19, chapter: 24, verse: 3, endVerse: 10 } } as World['live']
    const reading = heard('let us go to verse 10 please', { live, liveIsOurs: true })
    expect(reading?.intent.do === 'verse-goto' && reading.intent.verse).toBe(10)
    // Without the reading, 10 is more than six past the one verse up.
    const alone = heard('let us go to verse 10 please', { live: psalm24(3, 3), liveIsOurs: true })
    expect(alone?.intent.do).toBe('notice')
  })

  it('takes the ways a reader moves through a passage', () => {
    // The user's own words (8 Dec): "go on to verse something", "next verse".
    const live: World['live'] = { ...psalm24(3, 3)!, reading: { book: 'Psalms', bookIndex: 19, chapter: 24, verse: 1, endVerse: 10 } } as World['live']
    const gotos: Array<[string, number]> = [
      ['Go on to verse 8.', 8],
      ['Skip to verse 8.', 8],
      ['Jump to verse 8.', 8],
      ['Drop down to verse 8.', 8],
      ['Go back to verse 1.', 1],
      ['Turn to verse 7.', 7]
    ]
    for (const [said, verse] of gotos) {
      const reading = heard(said, { live, liveIsOurs: true })
      expect(reading?.intent.do === 'verse-goto' && reading.intent.verse, said).toBe(verse)
    }
    for (const said of ['Go back one verse.', 'The verse before.']) {
      const reading = heard(said, { live, liveIsOurs: true })
      expect(reading?.intent.do === 'verse-step' && reading.intent.delta, said).toBe(-1)
    }
    // Preaching about a verse is not a move: the follower puts it up if it is then read.
    expect(heard('Now if you look at verse 2,', { live, liveIsOurs: true })).toBeNull()
    expect(heard('The verse before says he that hath clean hands.', { live, liveIsOurs: true })).toBeNull()
  })

  it('says so when the chapter has no such verse', () => {
    // Psalm 125 has five verses; two earlier designs put 125:6 and 125:7 up.
    const live: World['live'] = {
      kind: 'scripture',
      ref: { book: 'Psalms', bookIndex: 19, chapter: 125, verse: 2 },
      verses: [verse('Psalms', 19, 125, 2)],
      translation: 'KJV'
    }
    const reading = heard('verse 7 please', { live, liveIsOurs: true })
    expect(reading?.intent.do).toBe('notice')
    expect(reading?.intent.do === 'notice' && reading.intent.why).toContain('no verse 7')
  })

  it('will not move when nothing is up', () => {
    expect(heard('the next verse')?.intent.do).toBe('notice')
  })

  /*
   * s04 at 17:56, thirteen seconds after "Psalm 126 verse two please": the
   * instruction is two words wide, nothing in it addresses the desk, and what
   * follows it is the verse. The bible that is loaded is what says so.
   */
  it('follows a reader who gives the number and then reads it', () => {
    const live: World['live'] = {
      kind: 'scripture',
      ref: { book: 'Psalms', bookIndex: 19, chapter: 126, verse: 2 },
      verses: [verse('Psalms', 19, 126, 2)],
      translation: 'KJV'
    }
    const reading = heard('Verse three, the Lord has done great things for us whereof we are glad.', { live, liveIsOurs: true })
    expect(reading?.rule).toBe('verse-read')
    expect(reading?.intent.do === 'verse-goto' && reading.intent.verse).toBe(3)
  })

  it('reads a verse by where it sits', () => {
    // s04 at 67:09 and s05 at 60:16, both of them asking for the top of a chapter.
    expect(heard('from the first verse.', { live: psalm24(3, 4), liveIsOurs: true })?.intent.do === 'verse-goto').toBe(true)
    const team = heard('and technical if you can help us from the first verse quickly.', { live: psalm24(3, 4), liveIsOurs: true })
    expect(team?.intent.do === 'verse-goto' && team.intent.verse).toBe(1)
    // And the other end of it, which the user asked for. Psalm 24 has ten verses.
    const last = heard('show the last verse', { live: psalm24(3, 4), liveIsOurs: true })
    expect(last?.rule).toBe('verse-position')
    expect(last?.intent.do === 'verse-goto' && last.intent.verse).toBe(10)
  })

  /*
   * s04 at 38:53. The reference was two breaths back — "Joshua chapter 14
   * verse 6 to 14" — so the number is a move inside the passage that is up,
   * not a reference for rule A to read.
   */
  it('moves inside the passage when the reference was named a breath ago', () => {
    const live: World['live'] = {
      kind: 'scripture',
      ref: { book: 'Joshua', bookIndex: 6, chapter: 14, verse: 6 },
      verses: [verse('Joshua', 6, 14, 6)],
      translation: 'KJV'
    }
    const window = "we're going to read Joshua chapter 14 verse 6 to 14 but not from verse 6. I think we should start from verse 9 because of our time."
    const reading = read(window, 'I think we should start from verse 9 because of our time.', world({ live, liveIsOurs: true }))
    expect(reading?.intent.do === 'verse-goto' && reading.intent.verse).toBe(9)
  })
})

describe('the deck, the version and what was on before', () => {
  it('moves a live deck and refuses when there is none', () => {
    const live: World['live'] = { kind: 'slide', itemId: 'i1', index: 2, count: 7 }
    expect(heard('Next slide please.', { live, liveIsOurs: true })?.intent.do).toBe('slide-step')
    expect(heard('Please can we move on to the first slide please?', { live, liveIsOurs: true })?.intent.do).toBe('slide-goto')
    expect(heard('Next slide please.')?.intent.do).toBe('notice')
  })

  it('reports a version nobody has installed rather than guessing', () => {
    const reading = heard('can you give me good news testament GNT', { live: psalm24(), liveIsOurs: true })
    expect(reading?.intent.do).toBe('notice')
    expect(reading?.intent.do === 'notice' && reading.intent.why).toContain('GNT')
  })

  it('re-reads the verse that is up in a version that is installed', () => {
    const reading = heard('how does the Amplified Bible put it', {
      live: psalm24(),
      liveIsOurs: true,
      installed: [
        { id: 'KJV', name: 'King James Version' },
        { id: 'AMP', name: 'Amplified Bible' }
      ]
    })
    expect(reading?.intent.do).toBe('translation')
    if (reading?.intent.do === 'translation') {
      expect(reading.intent.id).toBe('AMP')
      expect(reading.intent.sticky).toBe(true)
    }
  })

  it('puts back what the screens moved off, and says when there is nothing', () => {
    const content = { type: 'scripture' as const, ref: 'Isaiah 60:1', translation: 'AMP', verses: [verse('Isaiah', 23, 60, 1)] }
    const put = heard('Bring it back, please.', { history: [{ content, at: 999_990 }] })
    expect(put?.intent.do).toBe('restore')
    expect(heard('Bring it back, please.')?.intent.do).toBe('notice')
  })
})

describe('keeping a verse up', () => {
  const up = { live: psalm24(), liveIsOurs: true }

  it('holds on the phrasings a preacher would use', () => {
    for (const said of [
      'media, keep that there please',
      'keep the verse on the screen please',
      'leave it up there',
      'let it stay',
      "don't take it off"
    ]) {
      expect(heard(said, up)?.intent.do, said).toBe('hold')
    }
  })

  it('does not hold when there is nothing of ours on the screens', () => {
    expect(heard('keep the verse on the screen please')?.intent.do).toBe('notice')
  })
})

describe('a request that names nothing', () => {
  it('waits, rather than guessing, when nothing has been named', () => {
    const reading = heard('Can I Can we have that scripture?')
    expect(reading?.intent.do).toBe('stand-by')
  })

  it('shows what was named a moment ago', () => {
    const reading = heard('media can you get that scripture', {
      recentRefs: [{ ref: { book: '2 Corinthians', bookIndex: 47, chapter: 10, verse: 4 }, at: 999_990 }]
    })
    expect(reading?.intent.do).toBe('show-ref')
  })
})

describe('reading the same paragraph again', () => {
  /*
   * The app hands the layer a settled paragraph every time it grows. One
   * spoken "the next verse" walked a congregation from Psalm 24:3 to 24:10
   * in seventeen seconds in a replay of a real service, because the phrase
   * was still in the window on every pass.
   */
  it('only fires on the words that have just arrived', () => {
    const window = 'we thank God for that word the next verse'
    const first = read(window, 'the next verse', world({ live: psalm24(3, 4), liveIsOurs: true }))
    expect(first?.intent.do).toBe('verse-step')
    const again = read(`${window} he who has clean hands`, 'he who has clean hands', world({ live: psalm24(4, 4), liveIsOurs: true }))
    expect(again).toBeNull()
  })
})

describe('the switches', () => {
  it('does nothing at all when requests are off', () => {
    expect(heard('Media, can you please give us Zechariah chapter 4 verse 7?', { settings: { ...defaultSettings().voice.requests, mode: 'off' } })).toBeNull()
  })

  it('leaves clearing the screen alone unless it is switched on', () => {
    const up = { live: psalm24(), liveIsOurs: true }
    expect(heard('media please take it down', up)).toBeNull()
    const on = { ...up, settings: { ...defaultSettings().voice.requests, mode: 'act' as const, takeDown: true } }
    expect(heard('media please take it down', on)?.intent.do).toBe('take-down')
  })
})

describe('a version asked for by name alone', () => {
  const amp = [
    { id: 'KJV', name: 'King James Version' },
    { id: 'AMP', name: 'Amplified Bible' }
  ]

  /*
   * "In the Amplified" is the example Settings gives for the Translations
   * switch, and it was never heard: with no "can you" in front of it, rule G
   * found no ask and stopped. A sentence that is only a version is the ask.
   */
  it('changes the version on "In the Amplified", said on its own', () => {
    for (const said of ['In the Amplified.', 'In the Amplified, please.', 'Now in the Amplified Bible.']) {
      const reading = heard(said, { live: psalm24(), liveIsOurs: true, installed: amp })
      expect(reading?.intent.do, said).toBe('translation')
      if (reading?.intent.do === 'translation') expect(reading.intent.id, said).toBe('AMP')
    }
  })

  it('says so when the version asked for is not installed', () => {
    const reading = heard('In the Amplified.', { live: psalm24(), liveIsOurs: true })
    expect(reading?.intent.do).toBe('notice')
    expect(reading?.intent.do === 'notice' && reading.intent.why).toBe('AMP is not installed')
  })

  /*
   * The whole of a version's name is not how anybody says it. The freshness
   * check used the full name, so "the New King James" never counted as said,
   * and the longest name wins so it is not read as the King James.
   */
  it('hears a version by the words that named it, and the longest name wins', () => {
    const reading = heard('Media, switch to the New King James.', {
      live: psalm24(),
      liveIsOurs: true,
      installed: [
        { id: 'KJV', name: 'King James Version' },
        { id: 'NKJV', name: 'New King James Version' }
      ]
    })
    expect(reading?.intent.do).toBe('translation')
    if (reading?.intent.do === 'translation') expect(reading.intent.id).toBe('NKJV')
  })
})

describe('a song asked of the band', () => {
  it('names the song, not the sentence it was asked in', () => {
    const reading = heard('Can the choir please give us Way Maker.')
    expect(reading?.intent.do).toBe('song')
    expect(reading?.intent.do === 'song' && reading.intent.title).toBe('way maker')
  })

  it('hears "can the band play" as well as the desk words', () => {
    const reading = heard('Could the band play Great Are You Lord for us please.')
    expect(reading?.intent.do === 'song' && reading.intent.title).toBe('great are you lord')
  })

  it('offers nothing when no song was named', () => {
    expect(heard('Choir, can you please give us a song.')).toBeNull()
  })
})
