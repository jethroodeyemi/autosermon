/**
 * Preaching that sounds like an instruction, and must not be treated as one.
 *
 * Every line here was said in one of the fifteen recorded services and picked
 * deliberately because a plausible rule fires on it: a verse number read
 * aloud, a preacher counting points, "go back", "keep it up", a version named
 * in passing, "can we…". Two earlier designs were refuted on exactly these,
 * and the loose readings they replaced cost 115 and 174 false screen changes
 * a fortnight.
 *
 * The bar is not "no rule matched". It is that nothing a congregation can see
 * changes: a strip line for the operator is allowed, a screen is not.
 */
import { describe, expect, it } from 'vitest'
import { read, type Intent, type World } from '../../src/main/services/transcription/requests/grammar'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { defaultSettings } from '../../src/shared/defaults'
import type { Verse, VerseRef } from '../../src/shared/types'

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

/** The worst case for a false action: a verse of ours up, a deck loaded. */
const world = (over: Partial<World> = {}): World => ({
  live: {
    kind: 'scripture',
    ref: { book: 'Psalms', bookIndex: 19, chapter: 24, verse: 3 },
    verses: [verse('Psalms', 19, 24, 3), verse('Psalms', 19, 24, 4)],
    translation: 'KJV'
  },
  liveIsOurs: true,
  liveAt: 999_000,
  history: [
    { content: { type: 'scripture', ref: 'Isaiah 60:1', translation: 'KJV', verses: [verse('Isaiah', 23, 60, 1)] }, at: 999_900 }
  ],
  recentRefs: [],
  installed: [
    { id: 'KJV', name: 'King James Version' },
    { id: 'NLT', name: 'New Living Translation' }
  ],
  defaultTranslation: 'KJV',
  chapterHas,
  /** The words of the verse a rule may check what was read against. */
  verseText: (ref: VerseRef): string =>
    ref.book === 'Psalms' && ref.chapter === 24 && ref.verse === 4
      ? 'He that hath clean hands, and a pure heart; who hath not lifted up his soul unto vanity, nor sworn deceitfully.'
      : 'the words of that verse',
  singing: false,
  now: 1_000_000,
  settings: { ...defaultSettings().voice.requests, mode: 'act', takeDown: true },
  ...over
})

const MOVES_A_SCREEN: Array<Intent['do']> = [
  'show-ref',
  'verse-step',
  'verse-goto',
  'chapter-step',
  'slide-step',
  'slide-goto',
  'restore',
  'take-down',
  'translation'
]

const quiet = (said: string, over: Partial<World> = {}): void => {
  const reading = read(said, said, world(over))
  const what = reading?.intent.do
  expect(what && MOVES_A_SCREEN.includes(what) ? `${what} on "${said}"` : 'quiet').toBe('quiet')
}

describe('a verse number read aloud is not a request', () => {
  for (const said of [
    'Verse two says though darkness covers the people.',
    'Verse 7.',
    'Now look at what she said in verse three.',
    'And now verse 11 says, "As yet I am as strong this day"',
    "the next verse says you can't receive anything from God",
    'And the next verse, we see that the Lord is good.',
    'That is the last verse in the book of Psalms.',
    "2 Kings chapter 7, I'll read from verses 1 to 6 and I'll read verse 18."
  ]) {
    it(said.slice(0, 54), () => quiet(said))
  }
})

/*
 * The two rules that read a verse without being addressed — a number the
 * reader then reads out, and a verse named by where it sits — are the loosest
 * in the file, so these are the sentences they must sit still through.
 */
describe('reading about a verse is not asking for one', () => {
  for (const said of [
    'We read from the first verse last week and it changed me.',
    'The first verse of that psalm is where I live.',
    'He said in verse 4, he who has clean hands.',
    'Verse 4 and then we all went home and slept well.',
    'In the last verse of his life he was still praising.'
  ]) {
    it(said.slice(0, 54), () => quiet(said))
  }

  it('a verse number with words that are not that verse', () => {
    // Psalm 24 is up; verse 4 is about clean hands, and this is not.
    quiet('verse 4 is where the money changers came into the temple')
  })
})

describe('counting points is not moving slides', () => {
  for (const said of [
    'Then the last one.',
    'the next one.',
    'And then the next one says, he will perfect everything.',
    'The next question here says, "How do I know the will of God?"',
    'Next one, let my home be filled with peace.',
    "I'll just keep following my slide so I don't lose track."
  ]) {
    it(said.slice(0, 54), () => quiet(said, { live: { kind: 'slide', itemId: 'i1', index: 2, count: 9 } }))
  }
})

describe('"go back" in a sermon is not a restore', () => {
  for (const said of [
    'You can go back and watch it.',
    'Teach us as we go back to school in the mighty name of Jesus.',
    'you can go back to your seat',
    "Let's go back to meditation.",
    'We will go back and also search the scriptures.'
  ]) {
    it(said.slice(0, 54), () => quiet(said))
  }
})

describe('keeping and taking are figures of speech', () => {
  for (const said of [
    "Beloved, don't take it for granted.",
    "Please don't take that for granted.",
    'Keep it up, brethren, keep it up.',
    'Hold on to God\'s word even when circumstances disagree.',
    'Keep clapping for them.',
    'leave the work one day or the work will leave you.',
    'as a shepherd, the pastor has a responsibility to keep praying for you'
  ]) {
    it(said.slice(0, 54), () => quiet(said))
  }
})

describe('a version named in passing does not change the version', () => {
  for (const said of [
    'I read in the NLT translation',
    'In Jeremiah 1:10, Jeremiah 1:10 in New Living Translation,',
    'if some refuse to obey the good news',
    'every time you hear from us, it will be good news.',
    'There is a version of you that the world is waiting for.',
    'That is social media.'
  ]) {
    it(said.slice(0, 54), () => {
      const reading = read(said, said, world())
      const what = reading?.intent.do
      expect(what === 'translation' ? `changed version on "${said}"` : 'quiet').toBe('quiet')
      expect(what && MOVES_A_SCREEN.includes(what) ? `${what} on "${said}"` : 'quiet').toBe('quiet')
    })
  }
})

describe('asking the room is not asking the desk', () => {
  for (const said of [
    'Can we give the Lord a clap offering tonight?',
    'Can I have the next person, please?',
    'Can we have a microphone?',
    'Please pay attention.',
    'Father, you would bring it to completion.',
    'please get it behind me Satan.',
    'what can you bring to God that God cannot solve',
    'Please come and help me push this car.',
    'help us on this journey'
  ]) {
    it(said.slice(0, 54), () => quiet(said))
  }
})

describe('quoting somebody else is not an instruction', () => {
  it('reported speech naming the desk', () => {
    quiet('Last Sunday I told them, media, can you give us Isaiah 60 verse 1?')
  })

  it('a prayer that asks God for something', () => {
    quiet('Lift your voice and say, Father, I thank you for preserving me')
  })
})

describe('a version named inside a sentence is not a bare request', () => {
  for (const said of [
    'In the NLT it says the Lord is my shepherd.',
    'In the New Living Translation the word is different.',
    'In the message of the cross we find life.'
  ]) {
    it(said.slice(0, 54), () => {
      const reading = read(said, said, world())
      expect(reading?.intent.do === 'translation' ? `changed version on "${said}"` : 'quiet').toBe('quiet')
    })
  }
})
