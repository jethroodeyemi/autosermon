/**
 * Two-tier verse detection.
 *
 * Tier 1 is a zero-latency reference parse of every final line, run against both
 * the raw text and a spoken-number normalisation of it ("John chapter three
 * verse sixteen" -> "john 3:16"). Tier 2 is the optional paraphrase pass: a
 * rolling window of recent lines is split into word chunks and matched
 * semantically. Tier 2 always runs off the hot path and is abandoned as soon as
 * a newer line arrives, so it can never delay a direct hit.
 */
import { isCommonWord, isLatin, isNumberWord, isUnspaced, letters, lettersAndDigits, otherScriptWord, paired, pulpitWords, spaced } from '../../../shared/words'
import { makeId } from '../../../shared/defaults'
import { booksHeardAs, repairHeardBooks } from './books-heard'
import { AMBIGUOUS_ALIASES, BOOKS, bookByIndex, bookNamePattern, findBook, isEverydayWord, normaliseBookKey, verseCount } from '../bible/books'
import { COUNTED_NEXT, isCountBefore } from '../bible/parser'
import type { ServiceContext } from '../../context'
import type { Detection, Verse, VerseRef } from '../../../shared/types'

/* ------------------------------------------------- spoken-number handling */

const ONES: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19
}

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40, // common ASR spelling
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90
}

/**
 * Ordinals, which are a number only where the speaker marked them as one.
 *
 * They used to sit in the tables above, so after a book and chapter "first"
 * was a verse: "every single prayer Jeremiah 33 first time" became Jeremiah
 * 33:1 on the GPU run of s14 and stayed on the screens for ninety seconds
 * while the preacher read 33:3. What sermons actually say is "the 14th verse",
 * "Psalm 102, 13th verse", "the 60th chapter" — an ordinal is a chapter or a
 * verse when the next word says so, and otherwise it is an English word
 * ("first time", "first of all") or the front of a book ("first
 * Corinthians"), which the book table reads as a word.
 */
const ORDINALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  thirtieth: 30,
  fortieth: 40,
  fiftieth: 50,
  sixtieth: 60,
  seventieth: 70,
  eightieth: 80,
  ninetieth: 90
}

/** The cardinal number words, as a regex alternation. */
const CARDINAL_WORDS = [...Object.keys(ONES), ...Object.keys(TENS)].filter((w) => w !== 'zero').join('|')
/** The number words, for a word the recogniser cut off on its way to one ("sevent"). */
const NUMBER_WORD_LIST = [...Object.keys(ONES), ...Object.keys(TENS)].filter((w) => w !== 'zero')
/** The ordinals, longest first so the alternation cannot stop at "eight" inside "eighteenth". */
const ORDINAL_WORDS = Object.keys(ORDINALS)
  .sort((a, b) => b.length - a.length)
  .join('|')

/**
 * Book words that arm number-word conversion. Deliberately excludes book names
 * that are also everyday English (Acts, Numbers, Job, Mark, James, Song, Kings,
 * Judges, Ruth, Titus) — spoken digits still reach tier 1 through the raw pass,
 * and leaving them out keeps "he acts three times" from minting a reference.
 */
const BOOK_WORDS = new Set([
  'genesis',
  'exodus',
  'leviticus',
  'deuteronomy',
  'joshua',
  'samuel',
  'chronicles',
  'ezra',
  'nehemiah',
  'esther',
  'psalm',
  'psalms',
  'proverbs',
  'ecclesiastes',
  'solomon',
  'isaiah',
  'jeremiah',
  'lamentations',
  'ezekiel',
  'daniel',
  'hosea',
  'joel',
  'amos',
  'obadiah',
  'jonah',
  'micah',
  'nahum',
  'habakkuk',
  'zephaniah',
  'haggai',
  'zechariah',
  'malachi',
  'matthew',
  'luke',
  'john',
  'romans',
  'corinthians',
  'galatians',
  'ephesians',
  'philippians',
  'colossians',
  'thessalonians',
  'timothy',
  'philemon',
  'hebrews',
  'peter',
  'jude',
  'revelation',
  'revelations',
  'gen',
  'ex',
  'lev',
  'deut',
  'josh',
  'ps',
  'prov',
  'eccl',
  'isa',
  'jer',
  'lam',
  'ezek',
  'dan',
  'matt',
  'lk',
  'jn',
  'rom',
  'cor',
  'gal',
  'eph',
  'phil',
  'col',
  'thess',
  'tim',
  'phlm',
  'heb',
  'pet',
  'rev'
])

/**
 * Whether some words name a book in any form the parser knows, an everyday
 * word among them; not the two-letter forms, words in every sentence ("is").
 *
 * For a chapter said with no book (see chapterNamedAgain), which is the book
 * in hand's only if no other book was named. On 8 Dec "How do I know? Act of
 * the apostle. Chapter one verse eight" (Acts 1:8) put up 2 Timothy 1:8, the
 * book in hand: "act" is no number-word cue, so it was not looked for.
 */
const namesAnyBook = (words: string): boolean =>
  words
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .some((word) => BOOK_WORDS.has(word) || (word.length >= 3 && findBook(word) !== undefined))

/**
 * The words that announce a chapter or a verse.
 *
 * "versus" is one of them. It is what the recogniser writes when a preacher
 * says "verses" — "Let's look at, I saw 49 versus 11" for Isaiah 49:11 — and
 * the spelling appeared nowhere in the app, so every reference given that way
 * was read as a chapter on its own.
 *
 * It is not free, because "3 versus 1" then becomes "3:1" and a colon is
 * enough to licence a book repair. Of the 1,545 commonest words in the KJV,
 * 213 turn into a book in a bare "<word> 3 versus 1" line — "even", "about",
 * "work", "number". The scores a sermon actually contains came through clean
 * ("the score was 3 versus 1", "Chelsea beat Arsenal 3 versus 1", "we lost 4
 * versus 2"), because what stands against the number there is a verb or a
 * name. If that stops being true, gate the bare-number form on a book word
 * the way the "John three sixteen" rule below is gated.
 */
const CUE_WORDS = new Set(['chapter', 'chapters', 'verse', 'verses', 'versus'])

/** Number words a spoken reference can be built from, for citation stripping. */
const SPOKEN_NUMBER_WORDS: readonly string[] = [
  'one','two','three','four','five','six','seven','eight','nine','ten',
  'eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen',
  'twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety','hundred',
  'first','second','third','and'
]
const JOIN_WORDS = new Set(['and', 'through', 'thru', 'to', 'until'])

/** Anything that is no part of a word, in any alphabet: `\\W` is every letter of Russian, Korean and Chinese. */
const APART = String.raw`[^\p{L}\p{M}\p{N}_]`

/** A number as the comparison stems it: "nineteen", "twenties", "fourscore", "40". */
const NUMBER_WORD =
  /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|score|fourscore|threescore|twenti|thirti|forti|fifti|sixti|seventi|eighti|nineti)$/

interface Token {
  word: string
  /** Punctuation that followed the word, e.g. "," or "." */
  tail: string
}

const tokenize = (text: string): Token[] => {
  const out: Token[] = []
  for (const raw of text.split(/\s+/)) {
    if (!raw) continue
    // Hyphenated compounds ("twenty-three") are two number words.
    for (const piece of raw.split('-').filter(Boolean)) {
      // A word in any alphabet: by the letters a to z a Russian one was no word at all, and "él" came out as "lé".
      // An invisible join is part of it, and keeps its number a word (see countAfterChapter).
      const match = /^([^\p{L}\p{M}\p{N}_\u2060]*)([\p{L}\p{M}\p{N}_'’\u2060]*)(.*)$/u.exec(piece)
      if (!match) continue
      const word = match[2] ?? ''
      const tail = `${match[1] ?? ''}${match[3] ?? ''}`
      if (word) out.push({ word, tail })
    }
  }
  return out
}

const BREAKS_CONTEXT = /[.,;:!?]/

/**
 * Converts spelled numbers to digits, but only inside a scripture context — a
 * book name, a chapter/verse cue, or a running reference. Sentence punctuation
 * closes the context so "John, three of us went" is left alone.
 */
export const normaliseNumberWords = (text: string): string => {
  const tokens = tokenize(text)
  const parts: string[] = []
  let armed = false
  let run: number[] = []
  let runTail = ''

  const flushRun = (): void => {
    if (!run.length) return
    /*
     * Digits with a zero among them are one number said a digit at a time:
     * "Psalm 119 verse one oh five" is 119:105, and "Psalm one oh three" is
     * Psalm 103. On s12 (13 Dec) the unsettled words read "verse one oh five"
     * as verse 1 and a stray "oh five", Psalm 119:1 went up, and 119:105 came
     * four seconds later from the settled words. "One zero five" lost its zero
     * and was "1 5".
     */
    if (run.length > 1 && run.includes(0) && run.every((value) => value <= 9)) {
      parts.push(String(Number(run.join(''))) + runTail)
      run = []
      runTail = ''
      return
    }
    // "one hundred nineteen" -> 119, "twenty three" -> 23, "three sixteen" -> 3 16
    const emitted: number[] = []
    let current = 0
    for (const value of run) {
      if (value === 100) {
        current = (current || 1) * 100
        continue
      }
      if (current === 0) {
        current = value
        continue
      }
      /*
       * 20 + 3, or 100 + 19, or 120 + 5; otherwise the numbers are separate
       * (3, then 16). The units after a hundred and a tens are part of it:
       * "Psalm one hundred twenty five" was "120 5", and Psalm 120:5 went up
       * for four seconds before 125:2 (8 Dec audit). "One hundred ten five"
       * is still two numbers, as "ten five" is.
       */
      if (
        (current % 100 === 0 && value < 100) ||
        (current % 10 === 0 && current < 100 && value < 10) ||
        (current > 100 && current % 100 >= 20 && current % 10 === 0 && value < 10)
      ) {
        current += value
        continue
      }
      emitted.push(current)
      current = value
    }
    if (current) emitted.push(current)
    parts.push(emitted.map((n) => String(n)).join(' ') + runTail)
    run = []
    runTail = ''
  }

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    const lower = token.word.toLowerCase()
    // An ordinal counts only where the next word marks it: "Ephesians 5 fourteenth verse". See ORDINALS.
    const next = tokens[index + 1]?.word.toLowerCase() ?? ''
    // Or where it finishes a tens word: "twenty eighth" is 28 whatever follows it, never "20 eighth".
    // And "one hundred and fifth" is 105.
    const before = run.length > 0 ? run[run.length - 1] : 0
    const value = ORDINALS[lower] ?? 0
    const completesTens =
      armed &&
      ((value >= 1 && value <= 9 && before >= 20 && before < 100 && before % 10 === 0) ||
        (value >= 1 && value < 100 && before === 100))
    const ordinal = (!BREAKS_CONTEXT.test(token.tail) && CUE_WORDS.has(next)) || completesTens ? ORDINALS[lower] : undefined
    // "Oh" is a zero only between two digits of a number being said: "one oh five", not "verse one, oh how he loved".
    const zero = (lower === 'oh' || lower === 'o') && before >= 1 && before <= 9 && (ONES[next] ?? 10) <= 9
    const numeric = ONES[lower] ?? TENS[lower] ?? (lower === 'hundred' ? 100 : undefined) ?? ordinal ?? (zero ? 0 : undefined)
    const isDigits = /^\d+$/.test(lower)

    if (armed && numeric !== undefined) {
      run.push(numeric)
      runTail = token.tail
      if (BREAKS_CONTEXT.test(token.tail)) {
        flushRun()
        armed = false
      }
      continue
    }

    /*
     * "one hundred AND nineteen" is one number, not two.
     *
     * "and" is not a numeral, so it ended the run: [1, 100] was emitted as
     * "100" and "nineteen" began a fresh one. "Turn to Psalm one hundred and
     * nineteen" became "Psalm 100 and 19" and raised Psalm 100 as a second
     * detection alongside the correct Psalm 119 — which, with Auto live on,
     * could put the wrong psalm in front of the congregation.
     *
     * Only the hundreds form joins. After a bare number "and" still separates,
     * so "Psalm 1 and 2" is still two references.
     */
    if (armed && lower === 'and' && run[run.length - 1] === 100) {
      if (BREAKS_CONTEXT.test(token.tail)) {
        flushRun()
        armed = false
      }
      continue
    }

    flushRun()
    parts.push(token.word + token.tail)

    if (BOOK_WORDS.has(lower) || CUE_WORDS.has(lower) || isDigits) armed = true
    // "Matthew 22 from thirty seven to forty" too (see chapterFromTo).
    else if (armed && (JOIN_WORDS.has(lower) || lower === 'from')) armed = true
    else armed = false

    if (BREAKS_CONTEXT.test(token.tail) && !CUE_WORDS.has(lower)) armed = false
  }
  flushRun()
  return parts.join(' ')
}

/**
 * Rewrites spoken reference grammar into the canonical "Book 3:16-18" form.
 *
 * The little words in front of "verse" are part of how a passage is announced
 * and were not allowed for. "From verse three to five" is the ordinary way to
 * give a range aloud — eight of them across four recorded services, and a
 * teaching service where the whole hour is passages — and "Psalms 115 and
 * verse 1" is the same sentence with the word "chapter" left out, which the
 * chapter form already permitted and the bare-number form did not.
 *
 * What made these worth finding is that they did not fail quietly. The book
 * and chapter still parsed, so what reached the screens was the entire
 * chapter: "Second Corinthians chapter 10 from verse 3 to 5" put eighteen
 * verses up, and "Psalms 115 and verse 1" put eighteen up in place of one.
 *
 * Allowing the words is safe in a way that phonetic repair is not. Nothing new
 * is invented: the book and the chapter were already read, and this only says
 * which verses of that chapter were asked for.
 */
/**
 * Three numbers after a book, read the one way they can be.
 *
 * "Psalm chapter one three eight verse" is Psalm 138 said a digit at a time,
 * and "Philippians four four nineteen" is 4:19 with the chapter said twice.
 * Read as their first two, chapter and verse, they put Psalm 1:3 and
 * Philippians 4:4 on the screens on s14 of 2 October, a second before the
 * verse that was meant — from the unsettled words, and on another run from
 * the settled ones. Three single digits that make a chapter of the book are
 * that chapter; a chapter said twice and then a verse of it is that verse.
 * Anything else is left for the rules after this, so "2 Peter 3 9 6", a word
 * still being revised on its way to "3 9 says", is still 3:9.
 */
const threeNumbers = (whole: string, name: string, a: string, b: string, c: string, offset: number, all: string): string => {
  if (!BOOK_WORDS.has(name.toLowerCase().replace(/\./g, ''))) return whole
  const book = findBook(name)
  if (!book) return whole
  const digits = `${a}${b}${c}`
  if (digits.length === 3 && Number(digits) >= 100 && Number(digits) <= book.chapters) return `${name} ${digits}`
  const chapter = Number(a)
  const verse = Number(c)
  /*
   * Not when a verse is named after them: "Psalms 107 107 7 verse 29" is the
   * chapter said three times and verse 29, and the 7 is no verse.
   */
  const named = /^\s*,?\s*(?:verses?|versus)\b|^\s*[:\-–]\s*\d/i.test(all.slice(offset + whole.length))
  if (a === b && !named && chapter >= 1 && chapter <= book.chapters && verse >= 1 && verse <= verseCount(book.index, chapter)) {
    return `${name} ${chapter}:${verse}`
  }
  return whole
}

/**
 * "Psalm 1 1 4" is Psalm 114, as threeNumbers reads it, for the readings that
 * see the number words as digits before canonicaliseRefs has run: the verse
 * named a few words after the chapter (verseLaterInLine). On 9 Aug (verse
 * audit, 8 Dec night) "Psalm one one four, if you get home you can read
 * verses one to eight" was read there as chapter 1, and nothing went up until
 * the words settled, five seconds on.
 */
const DIGIT_BY_DIGIT = /\b([A-Za-z][A-Za-z.']{1,14})\s+(\d)\s+(\d)\s+(\d)\b/g
const chapterByDigits = (text: string): string =>
  text.replace(DIGIT_BY_DIGIT, (whole: string, name: string, a: string, b: string, c: string) => {
    if (!BOOK_WORDS.has(name.toLowerCase().replace(/\./g, ''))) return whole
    const book = findBook(name)
    const chapter = Number(`${a}${b}${c}`)
    return book && chapter >= 100 && chapter <= book.chapters ? `${name} ${chapter}` : whole
  })

/**
 * Whether the words give a whole chapter as its verses, first to last ("Psalm
 * 114:1-8", "Psalm 114:1 to eight"), rather than the chapter alone, which
 * parses to the same verses. Only that one range: another verse of the
 * chapter named elsewhere in the words says nothing about this reference.
 */
const versesSaidWhole = (text: string, ref: VerseRef): boolean => {
  if (ref.endChapter !== undefined || ref.endVerse === undefined) return false
  const range = new RegExp(String.raw`\b${ref.chapter}\s*:\s*1\s*(?:-|–|to|through|thru|until)\s*(${NUMBER_RUN})`, 'gi')
  for (const m of text.matchAll(range)) if (spokenNumber(m[1] ?? '') === ref.endVerse) return true
  return false
}

/**
 * "Psalm one fifteen" is Psalm 115.
 *
 * A psalm over a hundred is said as "one" and the rest: "Psalm one fifteen
 * verse one", "Psalm one forty six verses seven to eight" (8 Dec audit). The
 * number reader keeps "one" and "fifteen" apart, as it must ("three sixteen"
 * is 3:16), so they came out as Psalm 1 and a stray 15, and nothing went up
 * from the unsettled words; the settled ones wrote the digits 4 and 8.5 s
 * later. Psalm 1 has six verses, so "Psalm 1" followed by a number from ten to
 * fifty can only be the psalm a hundred more.
 */
const PSALM_ONE_HUNDRED = /\b(psalms?|ps\.?)\s+1\s+([1-4]\d|50)\b/gi

/**
 * "Psalm 119 verse one sixty five" is 119:165.
 *
 * Its verses past a hundred are said as the psalms past a hundred are (see
 * PSALM_ONE_HUNDRED), "one" and the rest, and came out as verse 1 and a
 * stray 65. Only where the chapter has the verse: Psalm 119 is the one
 * chapter with more than a hundred.
 */
const VERSE_ONE_HUNDRED = /\b([A-Za-z][A-Za-z.']{1,14})\s+(\d{1,3}):1\s+(\d{2})\b(?!\s*:)/g
const verseOneHundred = (whole: string, name: string, chapter: string, rest: string): string => {
  const book = BOOK_WORDS.has(name.toLowerCase().replace(/\./g, '')) ? findBook(name) : undefined
  const verse = Number(`1${rest}`)
  return book && Number(chapter) <= book.chapters && verse <= verseCount(book.index, Number(chapter)) ? `${name} ${chapter}:${verse}` : whole
}

/**
 * "Proverbs 18 8 17 8 17" is Proverbs 8:17: a chapter and verse said twice at
 * the end of a run of numbers is the citation, and what came before it the
 * speaker stumbling into it (8 Dec audit; see spokenRefInWords for the words).
 */
const PAIR_SAID_TWICE = /\b([A-Za-z][A-Za-z.']{1,14})((?:\s+\d{1,3}){4,})\b(?!\s*[:.]\s*\d)/g
const pairSaidTwice = (whole: string, name: string, run: string): string => {
  if (!BOOK_WORDS.has(name.toLowerCase().replace(/\./g, ''))) return whole
  const book = findBook(name)
  if (!book) return whole
  const [p, q, r, s] = run.trim().split(/\s+/).map(Number).slice(-4)
  if (p === undefined || q === undefined || p !== r || q !== s) return whole
  if (!(p >= 1 && p <= book.chapters && q >= 1 && q <= verseCount(book.index, p))) return whole
  return `${name} ${p}:${q}`
}

/**
 * "Proverbs 18:7, 8:17, 8:17" is Proverbs 8:17 too, as the settled words write
 * it: the citation said twice in a row puts right the one in front of it.
 */
const CITATION_SAID_TWICE =
  /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+\d{1,3}:\d{1,3}(?:\s*,\s*\d{1,3}:\d{1,3})*?\s*,\s*(\d{1,3}):(\d{1,3})\s*,\s*(\d{1,3}):(\d{1,3})\b(?!\s*[-–]\s*\d)/gi
const citationSaidTwice = (text: string): string =>
  text.replace(CITATION_SAID_TWICE, (whole: string, name: string, c1: string, v1: string, c2: string, v2: string) => {
    if (c1 !== c2 || v1 !== v2) return whole
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const chapter = Number(c1)
    const verse = Number(v1)
    if (!(chapter >= 1 && chapter <= book.chapters && verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
    return `${name} ${chapter}:${verse}`
  })

export const canonicaliseRefs = (text: string): string =>
  text
    // "Chapter 3 in verse 13" as well (8 Dec audit: "1 Corinthians chapter 3 in the 13th verse").
    .replace(
      /\bchapters?\s+(\d+)\s*,?\s*(?:and\s+|from\s+|in\s+)?(?:verses?|versus)\s+(\d+)\s*(?:-|–|through|thru|to|until)\s*(\d+)/gi,
      '$1:$2-$3'
    )
    .replace(/\bchapters?\s+(\d+)\s*,?\s*(?:and\s+|from\s+|in\s+)?(?:verses?|versus)\s+(\d+)/gi, '$1:$2')
    .replace(/\bchapters?\s+(\d+)/gi, '$1')
    .replace(PSALM_ONE_HUNDRED, '$1 1$2')
    .replace(PAIR_SAID_TWICE, pairSaidTwice)
    .replace(/\b([A-Za-z][A-Za-z.']{1,14})\s+(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\b/g, threeNumbers)
    /*
     * And not onto a reference already built, which is how a preacher saying
     * it twice lost it.
     *
     * "We can look at Psalm 24 verse 3 to 4. Verse 3 to 4." is one sentence
     * off a recorded service, and saying it again is the most ordinary thing
     * a preacher does. The first half became "Psalm 24:3-4" and then the
     * second half attached itself to the "4" of that range — "Psalm
     * 24:3-4:3 to 4" — and what the parser could still read out of it was
     * Psalm 24:3. The repeat, which is the speaker being clearer, made the
     * app less right.
     *
     * A digit that already sits behind a colon or a dash is part of a
     * reference and is not a chapter number, so it cannot take a verse.
     */
    .replace(
      /(?<![:\-])(\d+)\s*,?\s*(?:and\s+|from\s+)?(?:verses?|versus)\s+(\d+)\s*(?:-|–|through|thru|to|until)\s*(\d+)/gi,
      '$1:$2-$3'
    )
    .replace(/(?<![:\-])(\d+)\s*,?\s*(?:and\s+|from\s+)?(?:verses?|versus)\s+(\d+)/gi, '$1:$2')
    // "John three sixteen" once the numbers are digits.
    .replace(/\b([A-Za-z][A-Za-z.']{1,14})\s+(\d{1,3})\s+(\d{1,3})\b/g, (whole, book: string, c: string, v: string) =>
      BOOK_WORDS.has(book.toLowerCase().replace(/\./g, '')) ? `${book} ${c}:${v}` : whole
    )
    .replace(VERSE_ONE_HUNDRED, verseOneHundred)
    .replace(/(\d+:\d+)\s*(?:-|–|through|thru|to|until)\s*(\d+)/gi, '$1-$2')

/**
 * A verse given as its own sentence still belongs to the chapter before it.
 *
 * "So they use Zechariah chapter four. Verse six, God is telling us here." is
 * how a reference is actually spoken, and the recogniser puts a full stop
 * where the speaker drew breath. The parser stops at that full stop, so the
 * chapter was found and the verse thrown away — the operator got Zechariah 4:1
 * for a sentence that named 4:6.
 *
 * "From verse six" is the same sentence and was not joined, because only "and"
 * was allowed to stand in front of the verse. "The passage we are looking at
 * today. Deuteronomy chapter 6. from verse six to nine" put the whole of
 * Deuteronomy 6 on the screens — twenty-five verses where four were read.
 *
 * Only ever joins a number to a number: the words between them must be a
 * "verse" and nothing else, so a chapter followed by a real sentence that
 * happens to start with a number is untouched.
 *
 * And never onto a reference already built, which is how a preacher saying it
 * twice lost it. "We can look at Psalm 24 verse 3 to 4. Verse 3 to 4." is one
 * sentence off a recorded service, and saying it again is the most ordinary
 * thing a preacher does. By the time this ran the first half was already
 * "Psalm 24:3-4", and the repeat glued itself onto the 4 of that range —
 * "Psalm 24:3-4:3" — leaving the parser able to read only Psalm 24:3. The
 * repeat, which is the speaker being clearer, made the app less right.
 *
 * The 4 it took is the far end of "verse 3 to 4", and the end of a range is
 * never a chapter. So a digit standing behind "to", "through", "until", a dash
 * or a colon cannot take a verse, and the second reading is left for the
 * parser to read as the reference it already is.
 */
/**
 * "in the book of Mark, nine, twenty three" is Mark 9:23.
 *
 * A recogniser that punctuates breaks a spoken reference into pieces the
 * number-word pass cannot cross, because a comma closes the scripture context
 * that lets "nineteen" become 19. Whisper writes "Revelation 1911" and never
 * trips this; Moonshine, which punctuates and spells its numbers out, tripped
 * it five times in fifteen minutes of one recorded sermon — Revelation 19:11
 * arrived as 19:1, Mark 11:24 as 11:1, and Mark 9:23, the verse the whole
 * sermon was built on, as the top of the chapter.
 *
 * Names that are also everyday English — Acts, Numbers, Job, Mark, James,
 * Song, Kings, Judges, Ruth, Titus — are kept out of the number-word pass on
 * purpose, or "he acts three times" would mint a reference. So they are only
 * read here behind a phrase that can mean nothing else: nobody says "the book
 * of" about anything but a book.
 *
 * Held to the same canon veto the other separator repairs answer to, and it
 * only ever writes a reference it can complete. A chapter with no verse after
 * it is left in the words it arrived in — "the book of Mark eleven," is how a
 * line that was cut mid-reference ends, and the rest of it is a second away.
 */
/**
 * A number as a reference gives it: 9, "twenty three", "one hundred and five",
 * "one oh five", "twenty eighth". An ordinal only ever ends one — "first two"
 * is a count, and the run is what the number pass would read, so that it
 * reads the same value: "oh" only between two digits (see normaliseNumberWords).
 */
const NUMBER_TOKEN = String.raw`${CARDINAL_WORDS}|hundred`
const DIGIT_WORD = 'zero|one|two|three|four|five|six|seven|eight|nine'
const WORD_RUN = String.raw`(?:${NUMBER_TOKEN})(?:(?<=\bhundred)[\s-]+and|(?<=\b(?:${DIGIT_WORD}))[\s-]+(?:oh?|zero)(?=[\s-]+(?:${DIGIT_WORD})\b)|[\s-]+(?:${NUMBER_TOKEN}))*(?:[\s-]+(?:${ORDINAL_WORDS}))?`
const NUMBER_RUN = String.raw`(?:\d{1,3}|${WORD_RUN})\b`
/** The numbers in a run, read with a cue word in front so the number pass is armed for them. */
const spokenNumbers = (words: string): number[] =>
  (normaliseNumberWords(`verse ${words}`).match(/\d+/g) ?? []).map(Number)
const spokenNumber = (words: string): number => spokenNumbers(words)[0] ?? Number.NaN

/**
 * "Revelation chapter 1, 2, 3" is three chapters, not 1:2.
 *
 * On s01 of 2 October the preacher sent the church to the seven letters,
 * "Revelation chapter one, two, three. Please take your time to study those
 * three chapters", and the comma between the first two numbers was read as
 * the one between a chapter and its verse: Revelation 1:2 went up from the
 * unsettled words and 1:3 from the settled ones. Numbers that count up by one
 * through three or more, each a chapter of the book, with no "verse" among
 * them, are a list of chapters, left in their words for `chaptersListed`. Two
 * numbers are still a chapter and its verse ("Romans chapter 8, 28", "John 3,
 * 16"), and so is any run a "verse" is said in.
 */
const COUNTED_ON = new RegExp(String.raw`^\s*(?:,\s*(?:and\s+)?|\s+and\s+)(${NUMBER_RUN})`, 'i')
const countsOnFrom = (book: { chapters: number }, chapter: number, verse: number, rest: string): boolean => {
  if (verse !== chapter + 1 || verse + 1 > book.chapters) return false
  const next = COUNTED_ON.exec(rest)
  return next !== null && spokenNumber(next[1] ?? '') === verse + 1
}

/**
 * The chapters a line names as a list of chapters, as `bookIndex|chapter`.
 *
 * "Revelation chapter 1, 2, 3. Please take your time to study those three
 * chapters" and, a minute later, "All the churches in Revelation chapter 2
 * and 3 that Jesus wrote to were all in Turkey" — s01 of 2 October. Read as a
 * chapter, the first number of each opened at its first verse, and Revelation
 * 2:1 went up over the 3:1 being preached. A list of chapters points the
 * church at a stretch of the book; it is not a passage to put up. Numbers
 * counting up by one, each a chapter of the book, three or more, or two joined
 * by "and", each with its own "chapter" or not; not one a verse or another
 * book is said after ("Genesis 1 and 2 Timothy").
 */
const LIST_JOIN = String.raw`(?:\s*,\s*(?:and\s+)?|\s+and\s+)(?:chapters?\s+)?`
const CHAPTER_LIST = new RegExp(
  String.raw`\b(${bookNamePattern()})\b\.?[,\s]+(?:chapters?[,\s]+)?(${NUMBER_RUN}(?:(?:${LIST_JOIN})${NUMBER_RUN})+)`,
  'gi'
)
const BOOK_AHEAD = new RegExp(String.raw`^\s*(${bookNamePattern()})\b`, 'i')
const chaptersListed = (text: string): Set<string> => {
  const out = new Set<string>()
  for (const m of text.matchAll(CHAPTER_LIST)) {
    const book = findBook(m[1] ?? '')
    if (!book) continue
    const rest = text.slice((m.index ?? 0) + m[0].length)
    if (/^\s*(?:[:.]\s*\d|verses?\b|versus\b)/i.test(rest)) continue
    const run = m[2] ?? ''
    const pieces = run.split(new RegExp(LIST_JOIN, 'i'))
    const joins = run.match(new RegExp(LIST_JOIN, 'gi')) ?? []
    const numbers = pieces.map((p) => spokenNumber(p))
    // The last number is the front of a book's name: "Genesis 1 and 2 Timothy".
    const ahead = BOOK_AHEAD.exec(rest)
    if (ahead && findBook(`${numbers[numbers.length - 1]} ${ahead[1]}`)) {
      numbers.pop()
      joins.pop()
    }
    if (numbers.length < 2 || (numbers.length === 2 && !/^\s+and\s+(?:chapters?\s+)?$/i.test(joins[0] ?? ''))) continue
    if (!numbers.every((n, i) => n >= 1 && n <= book.chapters && (i === 0 || n === numbers[i - 1] + 1))) continue
    for (const n of numbers) out.add(`${book.index}|${n}`)
  }
  return out
}

/** What a number can be counting instead of naming: "first three verses", "two thousand years ago". */
const COUNTED_NOUNS = String.raw`verses?|versus|chapters?|days?|things?|words?|times?|years?|months?|weeks?|hours?|people|men|women|points?|commandments?|thousand|million|of`
/*
 * Nor a second number with "verse" said after it, across a pause: that one is
 * the chapter, the first begun and left. "I love Deuteronomy chapter 2, 28,
 * verse 1 to 2" (12 Apr) is 28:1-2 (see chapterRestarted), not 2:28.
 */
const SPOKEN_REF = new RegExp(
  String.raw`((?:the\s+)?(?:book|gospel|letter|epistle)\s+of\s+)?\b(${bookNamePattern()})\b[,\s]+(?:chapters?[,\s]+)?(${NUMBER_RUN})([,\s]+(?:verses?[,\s]+|first\s+)?)(${NUMBER_RUN})(?!\s*(?:${COUNTED_NOUNS}|${NUMBER_TOKEN}|${ORDINAL_WORDS}|\d)\b)(?!\s*,\s*(?:verses?|versus)\b)`,
  'gi'
)
const spokenRefInWords = (text: string, provisional = false): string =>
  text.replace(
    SPOKEN_REF,
    (
      whole: string,
      lead: string | undefined,
      name: string,
      chapterText: string,
      gap: string,
      verseText: string,
      offset: number,
      all: string
    ) => {
      const book = findBook(name.trim())
      if (!book) return whole
      /*
       * An everyday word for a name needs the phrase in front of it, or the
       * capital the recogniser gives a name. Without it "Second Kings four
       * four", "James four three says" and "Numbers twenty three nineteen"
       * could not go up from the unsettled words, and waited 3 to 9 seconds
       * for the settled ones to write the digits (8 Dec audit). "He acts
       * three times" is lower case; "twenty four seven" is never a verse.
       */
      const key = normaliseBookKey(name.trim())
      const everyday = !BOOK_WORDS.has(key)
      // A name, not an abbreviation that is a word too: "Is 5 first 3 better than one?"
      const capitalised = /^[A-Z1-3]/.test(name.trim()) && !AMBIGUOUS_ALIASES.has(key) && key.replace(/^(?:[1-3]|first|second|third)/, '').length >= 4
      if (everyday && !lead && !capitalised) return whole
      /*
       * Never off the end of words still arriving.
       *
       * The number at the tail is the one the recogniser is still revising,
       * and it is not always a verse: "Romans 12 first two" is the front of
       * "the first two verses". Whisper, which writes its numbers as digits,
       * put "the book of Mark 11 21" up for a fifth of a second on the way to
       * Mark 11:24. One more word decides it, and it is a pass away.
       */
      if (provisional && /^[\s.,;:!?"'”’)\]]*$/.test(all.slice(offset + whole.length))) return whole
      let chapter = spokenNumber(chapterText)
      let verse = spokenNumber(verseText)
      /*
       * "Psalm chapter one three eight verse eight" is Psalm 138:8.
       *
       * A chapter over a hundred is often read out a digit at a time, and
       * where the speaker then says "verse", everything before it is the
       * chapter — so the run is not a chapter followed by stray numbers. It
       * was read as its first digit: NVIDIA's streaming model heard this
       * request on s14 word for word and the app put up Psalm 1:3. Digits
       * only; any other run that says "verse" after it is not a chapter this
       * can read, and is left alone.
       */
      if (/verses?/i.test(gap)) {
        const run = spokenNumbers(chapterText)
        if (run.length > 1) {
          if (!run.every((n) => n >= 0 && n <= 9)) return whole
          chapter = Number(run.join(''))
        }
        // And a verse past a hundred said as "one" and the rest: "Psalm 119 verse one sixty five" (see VERSE_ONE_HUNDRED).
        const [front, tail, more] = spokenNumbers(verseText)
        const hundred = front === 1 && tail !== undefined && tail >= 10 && tail < 100 && more === undefined ? 100 + tail : Number.NaN
        if (chapter >= 1 && chapter <= book.chapters && hundred <= verseCount(book.index, chapter)) verse = hundred
      }
      /*
       * "Jeremiah, thirty three," is chapter 33, not chapter 30 verse 3.
       *
       * Where the speaker put nothing between the two numbers — no comma, no
       * "verse" — the only thing that separates them is this reading, and a
       * tens word and the ones word after it are one number in every other
       * part of the app. So a split the number pass would not make is not
       * made here either. "Philippians four, four nineteen" still divides,
       * because a four cannot swallow a nineteen.
       */
      let tensAndOnes = false
      let joined: number[] | null = null
      if (!/[,;:]|verses?|first/i.test(gap)) {
        const said = spokenNumbers(chapterText)
        const last = said.slice(-1)[0] ?? Number.NaN
        /*
         * So where a number comes before that tens, the tens and its ones are
         * the verse: "Mark eleven twenty three says" is Mark 11:23, not 11:20
         * and a stray 3. It went up only once the settled words wrote the
         * digits, three seconds after it was said (8 Dec verse audit).
         */
        if (said.length === 2 && last >= 20 && last < 100 && last % 10 === 0 && verse < 10) {
          chapter = said[0] ?? Number.NaN
          verse = last + verse
          tensAndOnes = true
        } else if (said.length > 2 && last >= 20 && last < 100 && last % 10 === 0 && verse < 10) {
          /*
           * Or more numbers before it, which the pattern cut inside one of
           * them: "James one twenty two twenty three to twenty five" is 1:22
           * and 23 to 25, read whole (see below). On s12 (13 Dec) nothing went
           * up from the unsettled words, and James 1:22 waited for the settled
           * ones; "Romans" said the same way was read, its name being no
           * everyday word.
           */
          joined = [...said.slice(0, -1), last + verse]
        } else if (
          // Nor "one hundred twenty five", which is 125 to the number pass too (8 Dec audit).
          (last % 10 === 0 && last < 100 && verse < 10) ||
          (last % 100 === 0 && verse < 100) ||
          (last > 100 && last % 100 >= 20 && last % 10 === 0 && verse < 10)
        )
          return whole
      }
      /*
       * More numbers than a chapter and its verse.
       *
       * The run is read as one: on 8 Dec "Proverbs eighteen eight seventeen
       * eight seventeen" — the speaker stumbling into 8:17 and saying it twice —
       * came out as its first number and its last, 18:17, and "John three
       * sixteen seventeen" as 3:17 (verse audit). A pair said twice at the end
       * is the citation; "four four nineteen" is a chapter said twice and its
       * verse; any other run is its first two, with the rest left as numbers.
       */
      let rest = ''
      if (!/verses?/i.test(gap) && !tensAndOnes) {
        const run = joined ?? [...spokenNumbers(chapterText), ...spokenNumbers(verseText)]
        /*
         * Three digits that make a chapter of the book are that chapter, as
         * threeNumbers reads them once they are digits: "Psalm one one four
         * particularly" is Psalm 114, not Psalm 1 said twice and verse 4. On
         * 9 Aug (verse audit, 8 Dec night) Psalm 1:4 went up from the
         * unsettled words on the way to "Psalm 114, ... verses 1 to 8". Its
         * verse is still to come.
         */
        if (run.length === 3 && run.every((n) => n >= 0 && n <= 9)) {
          const digits = Number(run.join(''))
          if (digits >= 100 && digits <= book.chapters) return `${lead ?? ''}${name} ${digits}`
        }
        const [p, q, r, s] = run.slice(-4)
        if (run.length >= 4 && p === r && q === s && p !== undefined && q !== undefined) {
          chapter = p
          verse = q
        } else if (run.length === 3 && run[0] === run[1]) {
          chapter = run[0] ?? Number.NaN
          verse = run[2] ?? Number.NaN
        } else if (run.length > 2) {
          chapter = run[0] ?? Number.NaN
          verse = run[1] ?? Number.NaN
          rest = ` ${run.slice(2).join(' ')}`
        }
      }
      if (!(chapter >= 1 && chapter <= book.chapters)) return whole
      if (!(verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
      if (everyday && !lead && chapter === 24 && verse === 7) return whole
      // Nor the front of a list of chapters (see countsOnFrom).
      if (!/verses?|first/i.test(gap) && countsOnFrom(book, chapter, verse, all.slice(offset + whole.length))) return whole
      return `${lead ?? ''}${name} ${chapter}:${verse}${rest}`
    }
  )

/*
 * A whole number only: without the boundary the end of a range, "to 18. Verse
 * 17 says", was joined from its last digit, "8. Verse 17", past the guard
 * that keeps a range's end out of it, and John 3:16-18:17 was the passage.
 */
const joinSpokenVerse = (text: string): string =>
  text.replace(
    /(?<!(?:to|through|thru|until|[-–:])\s*)\b(\d{1,3})\s*[.,;:]\s*(?:and\s+|from\s+)?vv?ss?\.?|(?<!(?:to|through|thru|until|[-–:])\s*)\b(\d{1,3})\s*[.,;:]\s*(?:and\s+|from\s+)?(?:verses?|versus)\b\.?\s*(\d{1,3})/gi,
    (whole, _a, chapter, verse) => (chapter && verse ? `${chapter}:${verse}` : whole)
  )

/**
 * "Luke 181" is Luke 18:1.
 *
 * The recogniser hears "Luke eighteen one" and writes the digits with no colon
 * between them; "Philippians four nineteen" comes back as `Philippians 419`.
 * Every service in the sample had several, and not one of them reached the
 * screens — the number is not a chapter any book has, so the reference simply
 * disappeared.
 *
 * The canon decides where to cut, so this never guesses. A number that already
 * names a chapter of that book is left exactly as it is, which is what keeps
 * Psalm 119 out of it. Otherwise the run is cut at every position and a cut is
 * only kept if the chapter exists and the verse exists inside it: Luke 1 stops
 * at verse 80, so `Luke 181` cannot be 1:81, and Philippians has four
 * chapters, so `419` cannot be 41:9. Both leave one answer.
 *
 * Where two cuts are both real the number is left alone. A reference nobody
 * asked for on the screens is worse than one that never arrives.
 */
const splitRunTogetherRefs = (text: string): string =>
  text.replace(
    /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{2,4})\b(?!\s*[:.]\s*\d)/gi,
    (whole: string, name: string, digits: string, offset: number, all: string) => {
      const book = findBook(name.trim())
      if (!book) return whole
      const asChapter = Number(digits)
      if (asChapter >= 1 && asChapter <= book.chapters) return whole
      /*
       * Nor the front of a range of verses whose chapter was lost: "Mark 21 to
       * 24 and 35 to 43" (6 Dec) was Mark 5:21-24, the 5 never heard, and cut
       * into 2:1 it put twenty-four verses of Mark 2 up for Jairus's daughter.
       * A range that runs on from the whole number is the whole number's.
       */
      const range = /^\s*(?:-|–|to|through|thru|until)\s*(\d{1,3})\b/i.exec(all.slice(offset + whole.length))
      if (range && Number(range[1]) > asChapter) return whole
      // Nor a count or a year: "for the Romans 146 years".
      if (isCountBefore(all.slice(offset + whole.length))) return whole
      /*
       * Nor ten to nineteen: each is one word said ("fourteen"), not a chapter
       * and a verse said a digit at a time. On 14 Jun (verse audit, 8 Dec
       * night) "The book of Hebrews 14. Fourteen uh four four four sixteen
       * says, Let us therefore come boldly" was Hebrews 4:14 and 4:16 with a
       * four lost, and cut into 1:4 it went up. Over the settled words of 30
       * services no two-digit run past a book's end was a chapter and verse.
       */
      if (digits.length === 2 && digits[0] === '1') return whole
      const cuts: Array<[number, number]> = []
      for (let at = 1; at < digits.length; at += 1) {
        // "108" is not chapter 1 verse 8: nobody says the nought.
        if (digits[at] === '0') continue
        const chapter = Number(digits.slice(0, at))
        const verse = Number(digits.slice(at))
        if (chapter < 1 || chapter > book.chapters) continue
        if (verse < 1 || verse > verseCount(book.index, chapter)) continue
        cuts.push([chapter, verse])
      }
      return cuts.length === 1 ? `${name} ${cuts[0][0]}:${cuts[0][1]}` : whole
    }
  )

/**
 * The other marks the recogniser puts between a chapter and its verse.
 *
 * It writes what it hears a pause as, and a colon is only one of the answers:
 * real services gave "Hebrews 13/8", "we will go first to Matthew 17, 20" and
 * "Zechariah chapter 4, 6 to 9". Each of those parsed as the chapter alone, so
 * the congregation got the top of the chapter instead of the verse that was
 * read — seventeen of the thirty-five wrong verses in the sample were a
 * chapter's first verse standing in for the one nobody could parse.
 *
 * The canon vetoes the reading, which is what makes a comma safe to take as a
 * separator: "Psalm 23, 24 and 25" is three psalms, and Psalm 23 has six
 * verses, so 23:24 is impossible and the text is left alone.
 */
const repairRefSeparators = (text: string): string =>
  text.replace(
    /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(?:chapters?\s+)?(\d{1,3})\s*[/,]\s*(?:and\s+)?(?:verses?\s+)?(\d{1,3})\b/gi,
    (whole: string, name: string, chapterText: string, verseText: string, offset: number, all: string) => {
      const book = findBook(name.trim())
      if (!book) return whole
      const chapter = Number(chapterText)
      const verse = Number(verseText)
      if (chapter < 1 || chapter > book.chapters) return whole
      if (verse < 1 || verse > verseCount(book.index, chapter)) return whole
      // "On the job 24/7", and "the numbers 1, 2 and 4".
      if (/24\s*\/\s*7$/.test(whole) || (!/chapter|verse/i.test(whole) && isEverydayWord(all, offset, name))) return whole
      // A list of chapters: "Revelation chapter 1, 2, 3" (see countsOnFrom).
      if (!/verse/i.test(whole) && countsOnFrom(book, chapter, verse, all.slice(offset + whole.length))) return whole
      return `${name} ${chapter}:${verse}`
    }
  )

/**
 * "Psalm 11. 119, verse 11" is Psalm 119:11.
 *
 * The speaker started the chapter, stopped, and said it again whole: on s12 of
 * 2 October "Psalm 11." settled, then "119, verse 11 said, I have hidden your
 * word in my heart". The chapter and verse that follow have no book of their
 * own, so the parser gave them to Psalm 11 and threw them away, Psalm 11
 * having seven verses; what went up was Psalm 11:1, and never Psalm 119:11.
 *
 * Read as the book said again only when that is the one reading there is:
 * straight after the first number, both numbers chapters of the book, the
 * verse in the second, and the second too large to be a verse of the first —
 * "John 3. 16" is still John 3:16.
 */
/**
 * "Philippians 4:4:13" is Philippians 4:13.
 *
 * The chapter said twice, the second time with its verse: on 8 Dec the
 * settled words wrote it so, and 4:4 replaced the 4:13 the unsettled words
 * had right, for 54 seconds. And "Matthew 40 | Fourteen verse thirty" came
 * out "Matthew 40:14:30", a chapter Matthew does not have in front of 14:30,
 * and nothing went up. Read as the last two numbers where the first is the
 * second again or no chapter of the book; otherwise left to the parser, which
 * reads the first two.
 */
const CHAPTER_TWICE = /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3}):(\d{1,3}):(\d{1,3})\b/gi
/**
 * A chapter begun and then said whole: "Psalms 1 121 verses 1 to 2" is Psalm
 * 121:1-2, the "one" of "one twenty-one" written down on its own (8 Dec
 * audit: the settled words put Psalm 1:1-2 over the 121:1-2 the unsettled
 * words had right). Only when the second number carries the first's digits,
 * the book has that chapter, and the first chapter has no such verse.
 *
 * Or a pause between them, and "chapter" before the first: on 12 Apr "I love
 * Deuteronomy chapter 2, 28, verse 1 to 2" was Deuteronomy 28:1-2, its
 * blessings read straight after, and Deuteronomy 2:1-2 went up from "Verse 1
 * to 2" carried onto 2 (verse audit, 8 Dec night). A verse of the first
 * chapter has no "verse" said after it.
 */
const CHAPTER_RESTARTED =
  /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(chapters?\s+)?(\d{1,2})(\s*,\s*|\s+)(\d{2,3})(?=\s*,?\s*(?:verses?|versus)\b)/gi
/**
 * "Titus chapter 2, from verse. From verse 11 to 12" is Titus 2:11-12: the
 * word begun with no number, and said again with it. On 11 Oct the settled
 * words read only the chapter from it, and "verse 11 to 12" in the next
 * paragraph went to the chapter named a minute and a half before, Ephesians
 * 2, over the Titus being read (verse audit, 8 Dec night). The first is
 * dropped, and only in front of "verse" and its number.
 */
const VERSE_RESTARTED = /\b(?:from\s+)?(?:verses?|versus)\s*[.,;]?\s+(?=(?:from\s+)?(?:verses?|versus)\s+\d)/gi
const verseRestarted = (text: string): string => text.replace(VERSE_RESTARTED, '')

const chapterRestarted = (text: string): string =>
  text.replace(CHAPTER_RESTARTED, (whole: string, name: string, word: string | undefined, begunText: string, gap: string, chapterText: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const begun = Number(begunText)
    const chapter = Number(chapterText)
    if (!chapterText.startsWith(begunText) || chapter > book.chapters || begun < 1 || begun > book.chapters) return whole
    const paused = Boolean(word) && gap.includes(',')
    if (!paused && (word || chapter <= verseCount(book.index, begun))) return whole
    // "Psalm 1 15" is "one fifteen", Psalm 115 (see flushRun): the two together are a chapter.
    if (Number(`${begunText}${chapterText}`) <= book.chapters) return whole
    return `${name} ${chapter}`
  })

const chapterSaidTwice = (text: string): string =>
  text.replace(CHAPTER_TWICE, (whole: string, name: string, firstText: string, chapterText: string, verseText: string) => {
    const book = findBook(name.trim())
    if (!book) return whole
    const first = Number(firstText)
    const chapter = Number(chapterText)
    const verse = Number(verseText)
    /*
     * Or the verse said again, the first one being none the chapter has:
     * "Isaiah chapter one verse fifty nine verse nineteen, like I said" is
     * Isaiah 1:19 (8 Dec audit), and nothing went up for it.
     */
    if (first >= 1 && first <= book.chapters && first !== chapter) {
      const count = verseCount(book.index, first)
      if (chapter > count && verse >= 1 && verse <= count) return `${name} ${first}:${verse}`
    }
    if (first !== chapter && first <= book.chapters) return whole
    if (!(chapter >= 1 && chapter <= book.chapters && verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
    return `${name} ${chapter}:${verse}`
  })

/**
 * "Matthew 14 to 30" is Matthew 14:30.
 *
 * Matthew has 28 chapters, so the range cannot be chapters 14 to 30, and the
 * parser read the chapter alone (8 Dec audit: "The first one is in Matthew 14
 * to 30. God intervenes when you are sinking", Peter's "Lord, save me"). A
 * range of chapters the book has is still a range of chapters.
 */
const RANGE_PAST_THE_BOOK = /(?<![:\d]\s*)\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3})\s*(?:-|–|to)\s*(\d{1,3})\b(?!\s*[:.]\s*\d)/gi
const rangePastTheBook = (text: string): string =>
  text.replace(RANGE_PAST_THE_BOOK, (whole: string, name: string, chapterText: string, verseText: string, offset: number, all: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim())) || isEverydayWord(all, offset, name)) return whole
    const chapter = Number(chapterText)
    const verse = Number(verseText)
    if (verse <= book.chapters || !(chapter >= 1 && chapter <= book.chapters)) return whole
    if (!(verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
    return `${name} ${chapter}:${verse}`
  })

/**
 * "Matthew 22 from 37 to 40" is Matthew 22:37-40: a range said straight after
 * a chapter is its verses. Both have to be verses of it.
 */
const CHAPTER_FROM_TO =
  /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3})\s*,?\s+from\s+(\d{1,3})\s*(?:-|–|to|through|thru|until)\s*(\d{1,3})\b(?!\s*[:.]\s*\d)/gi
const chapterFromTo = (text: string): string =>
  text.replace(CHAPTER_FROM_TO, (whole: string, name: string, chapterText: string, fromText: string, toText: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const chapter = Number(chapterText)
    const first = Number(fromText)
    const last = Number(toText)
    if (!(chapter >= 1 && chapter <= book.chapters)) return whole
    if (!(first >= 1 && last > first && last <= verseCount(book.index, chapter))) return whole
    return `${name} ${chapter}:${first}-${last}`
  })

/**
 * "from verse 20 of that same Daniel 6" is Daniel 6:20.
 *
 * The verse first, then the chapter it is in (8 Dec audit): nothing went up,
 * and the reading follower reached 6:20 46 seconds after it was named.
 * `versesBeforeBook` reads a range given first; this is the single verse, or
 * the range, followed by "of" or "in" and the book and chapter. The book has
 * to have the chapter and the chapter the verse.
 */
const VERSE_OF_BOOK =
  /\bverses?\s+(\d{1,3})(?:\s*(?:-|–|to|through)\s*(\d{1,3}))?\s+(?:of|in)\s+(?:(?:that|the|this)\s+)?(?:same\s+)?(?:book\s+of\s+)?((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(?:chapters?\s+)?(\d{1,3})\b(?!\s*[:.]\s*\d)/gi
const verseOfBook = (text: string): string =>
  text.replace(VERSE_OF_BOOK, (whole: string, verseText: string, endText: string | undefined, name: string, chapterText: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const chapter = Number(chapterText)
    const verse = Number(verseText)
    const end = endText === undefined ? undefined : Number(endText)
    if (!(chapter >= 1 && chapter <= book.chapters)) return whole
    const count = verseCount(book.index, chapter)
    if (!(verse >= 1 && verse <= count)) return whole
    if (end !== undefined && !(end > verse && end <= count)) return whole
    return `${name} ${chapter}:${verse}${end !== undefined ? ` to ${end}` : ''}`
  })

const restatedChapter = (text: string): string =>
  text.replace(
    /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3})\s*[.,;]\s*(\d{1,3}):(\d{1,3})\b/gi,
    (whole: string, name: string, firstText: string, chapterText: string, verseText: string) => {
      const book = findBook(name.trim())
      if (!book) return whole
      const first = Number(firstText)
      const chapter = Number(chapterText)
      const verse = Number(verseText)
      if (first < 1 || first > book.chapters || chapter < 1 || chapter > book.chapters) return whole
      if (verse < 1 || verse > verseCount(book.index, chapter)) return whole
      if (chapter <= verseCount(book.index, first)) return whole
      return `${name} ${chapter}:${verse}`
    }
  )

/**
 * "read from 39 to 44, John 11" is John 11:39-44.
 *
 * Preachers give a reading both ways round, and only one of them was
 * understood. In one recorded service the passage the whole sermon was built
 * on — Lazarus at the tomb — was announced as "I want us to read from 39-44
 * John 11", and what reached the screens was John 11, the chapter, opening at
 * its first verse. The verses were said, plainly, and thrown away for being
 * said first.
 *
 * Kept honest by the canon: the book has to exist, the chapter has to be in
 * it, and both verses have to be in that chapter. "From 10 to 15 people 20"
 * has no book in it and is left alone.
 */
const versesBeforeBook = (text: string): string =>
  text.replace(
    // The book's ordinal may be a word: an ordinal is no longer folded to a digit in front of a book.
    /\b(?:from\s+)?(\d{1,3})\s*(?:-|–|to)\s*(\d{1,3})\s*,?\s+((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3})\b/gi,
    (whole: string, fromText: string, toText: string, name: string, chapterText: string) => {
      const book = findBook(name.trim())
      if (!book) return whole
      const chapter = Number(chapterText)
      const first = Number(fromText)
      const last = Number(toText)
      if (chapter < 1 || chapter > book.chapters) return whole
      if (last < first) return whole
      const verses = verseCount(book.index, chapter)
      if (first < 1 || last > verses) return whole
      /*
       * "to" rather than a hyphen, because this runs before the tokeniser
       * that splits hyphens apart to read "twenty-three". Writing the range
       * with a dash here loses it two steps later; writing it in words is
       * what `joinSpokenVerse` already turns into one.
       */
      return `${name} ${chapter}:${first} to ${last}`
    }
  )

/**
 * "the 14th verse" is verse 14.
 *
 * Preaching names a verse both ways round, and only one of them was understood.
 * A service that had just given the chapter went on to "the 14th verse", the
 * verse was dropped, and Ephesians 5:1 went up instead of 5:14.
 */
const ordinalVerses = (text: string): string =>
  text.replace(/\b(\d{1,3})(?:st|nd|rd|th)\s+verse\b/gi, 'verse $1')

/**
 * "the tenth verse" is verse 10, and "the twenty-fifth chapter" chapter 25.
 *
 * The verse audit of 8 Dec found nine readings named this way over three
 * services and none put up as named. `ordinalVerses` read only the digit form
 * and only straight after the chapter, so "Psalm 51 the 10th verse" (a "the"
 * between them), "Isaiah chapter sixty, the third verse" (the word),
 * "Jeremiah chapter 17, the 10th verse", "from verse 1 to the 10th verse" and
 * "Second Chronicles. The twenty-fifth chapter" were each the top of the
 * chapter or nothing; and "the twenty-third and the twenty-fourth word" after
 * "John chapter 4" was John 4:23-24 read out.
 *
 * Only where a reference is being given: a number, a book or the word
 * "chapter" or "verse" in the few words before it. "Let us sing the first
 * verse again" and "the second chapter of my life" stay words. A pair only
 * counts up ("the twenty-third and the twenty-fourth"), and "word" is taken
 * for "verse" only in a pair: a single "first word" is a word.
 */
const ORDINAL_NUMBER = String.raw`(?:(?:twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)[\s-]+)?(?:${ORDINAL_WORDS})|\d{1,3}(?:st|nd|rd|th)`
const ORDINAL_REF = new RegExp(
  String.raw`\b(?:the\s+)?(${ORDINAL_NUMBER})(?:\s+(?:and|to|through)\s+(?:the\s+)?(${ORDINAL_NUMBER}))?\s+(verses?|chapters?|word)\b`,
  'gi'
)
/**
 * The same at the very start of some words, which is how the rest of a reference cut off after its chapter begins:
 * "And the first verse" too, after "Isaiah the 60th chapter." (8 Dec audit).
 */
const OPENS_WITH_ORDINAL = new RegExp(
  String.raw`^${APART}*(?:and\s+)?(?:the\s+)?(?:${ORDINAL_NUMBER})(?:\s+(?:and|to|through)\s+(?:the\s+)?(?:${ORDINAL_NUMBER}))?\s+(?:verses?|word)\b`,
  'iu'
)
const ordinalValue = (text: string): number => {
  const digits = /^(\d{1,3})/.exec(text)
  if (digits) return Number(digits[1])
  const parts = text.toLowerCase().split(/[\s-]+/).filter(Boolean)
  const unit = ORDINALS[parts[parts.length - 1] ?? ''] ?? Number.NaN
  return parts.length > 1 ? (TENS[parts[0] ?? ''] ?? Number.NaN) + unit : unit
}
/** Words that say a reference is being given: a digit, "chapter" or "verse", or a book. */
const CITING = new RegExp(String.raw`\d|\b(?:chapters?|verses?|versus|${[...BOOK_WORDS].join('|')})\b`, 'i')
const ORDINAL_CONTEXT_WORDS = 8
/** `cited`: the words are already known to follow a reference (see verseAfterChapter), however many words back. */
const ordinalRefs = (text: string, cited = false): string =>
  text.replace(ORDINAL_REF, (whole: string, first: string, second: string | undefined, noun: string, offset: number, all: string) => {
    if (/^word$/i.test(noun) && second === undefined) return whole
    // At the very start of the words nothing says this is a reference; `opensWithBareNumber` reads it there.
    const before = all.slice(0, offset).split(/\s+/).filter(Boolean).slice(-ORDINAL_CONTEXT_WORDS).join(' ')
    if (!cited && !CITING.test(before)) return whole
    const a = ordinalValue(first)
    if (!(a >= 1)) return whole
    const kind = /^chapter/i.test(noun) ? 'chapter' : 'verse'
    if (second === undefined) return `${kind} ${a}`
    const b = ordinalValue(second)
    if (kind !== 'verse' || !(b > a)) return whole
    return `verses ${a} to ${b}`
  })

/**
 * "Jeremiah 33 first three says" is Jeremiah 33:3.
 *
 * The recogniser writes "verse" as "first" often enough to matter. The
 * preacher on s14 said "Jeremiah 33:3" and all four GPU runs wrote "Jeremiah
 * 33 first three" or "Jeremiah 33, first 3"; an older run of s04 wrote "Psalm
 * 126, first two" for Psalm 126:2. Once an ordinal stopped being a verse on
 * its own (see ORDINALS) these would fall back to the chapter, so a "first"
 * standing between a chapter and a number is read as the word it was.
 *
 * Kept honest the way `repairRefSeparators` is: the book has to exist, the
 * chapter has to be in it and the verse in the chapter. And never before
 * "verses" or "chapters", which is a count: "Genesis 1, first three verses".
 */
const MISHEARD_VERSE = new RegExp(
  String.raw`\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)(\s+(?:chapters?\s+)?)(\d{1,3})(\s*,?\s+)first\s+(?=(\d{1,3}|(?:${CARDINAL_WORDS})(?:[\s-]+(?:${CARDINAL_WORDS}))*)\b)`,
  'gi'
)
const misheardVerse = (text: string, provisional = false): string =>
  text.replace(
    MISHEARD_VERSE,
    (
      whole: string,
      name: string,
      gap: string,
      chapterText: string,
      separator: string,
      numberText: string,
      offset: number,
      all: string
    ) => {
      const book = findBook(name.trim())
      if (!book) return whole
      // Not an alias that is also an English word: "Is 5 first 3 better than one?"
      if (AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
      const chapter = Number(chapterText)
      if (chapter < 1 || chapter > book.chapters) return whole
      const rest = all.slice(offset + whole.length + numberText.length)
      // Not at the tail: the word after the number is not heard yet, and it may be "verses".
      // Unsettled words only: a settled paragraph that ends there has been heard to its end.
      if (provisional && /^[\s.,;:!?"'”’)\]]*$/.test(rest)) return whole
      // Nor before what it counts: "first three verses", "first three days", "first four commandments".
      if (
        /^\s*,?\s*(?:verses?|versus|chapters?|days?|things?|words?|times?|years?|months?|weeks?|hours?|people|men|women|points?|commandments?|thousand|million|of)\b/i.test(
          rest
        )
      )
        return whole
      const verse = /^\d/.test(numberText)
        ? Number(numberText)
        : Number(/\d+/.exec(normaliseNumberWords(`verse ${numberText}`))?.[0] ?? Number.NaN)
      if (!(verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
      return `${name}${gap}${chapterText}${separator}verse `
    }
  )

/**
 * "Ephesians chapter 5, verse 4. I mean, sorry, verse 14" is Ephesians 5:14.
 *
 * On s01 of 2 October the preacher gave Ephesians 5:4, put himself right on
 * the next breath and read 5:14, "Awake, thou that sleepest". 5:4 went up from
 * the unsettled words, and the correction moved nothing: the screens held the
 * wrong verse for twelve seconds, until the reading itself named 5:14. A
 * correction said straight after a citation — "I mean", "sorry", "rather",
 * "no,", "correction", "pardon me" — and then a verse, or a chapter and verse,
 * is the citation now, in place of the one before it. Only a verse the
 * chapter has. "To verse 14" after a citation is the other thing a following
 * verse can be: the end of its range (see endsCitedRange), and it moves
 * nothing.
 */
const CORRECTION = String.raw`(?:i\s+mean|i'?m\s+sorry|sorry|(?:or\s+)?rather|correction|pardon(?:\s+me)?|my\s+mistake|no(?=\s*[,.]))`
const CORRECTION_GAP = String.raw`[\s.,;:!?–-]*(?:${CORRECTION}[\s.,;:!?–-]*)+`
const CORRECTED_CITATION = new RegExp(
  String.raw`\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)(\s+)(\d{1,3}):\d{1,3}(?:\s*[-–]\s*\d{1,3})?${CORRECTION_GAP}(?:(?:verses?|versus)\s+(\d{1,3})|(\d{1,3})\s*:\s*(\d{1,3}))\b`,
  'gi'
)
/* And a verse walked on to, corrected the same way: "verse 4, I mean, verse 14". */
const CORRECTED_VERSE = new RegExp(String.raw`\b(?:verses?|versus)\s+\d{1,3}${CORRECTION_GAP}((?:verses?|versus)\s+\d{1,3})\b`, 'gi')
const correctedCitations = (text: string): string =>
  text
    .replace(
      CORRECTED_CITATION,
      (whole: string, name: string, space: string, chapterText: string, verseText?: string, newChapter?: string, newVerse?: string) => {
        const book = findBook(name.trim())
        if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
        const chapter = Number(newChapter ?? chapterText)
        const verse = Number(newVerse ?? verseText)
        if (!(chapter >= 1 && chapter <= book.chapters)) return whole
        if (!(verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
        return `${name}${space}${chapter}:${verse}`
      }
    )
    .replace(CORRECTED_VERSE, '$1')

/**
 * "Matthew chapter 6. Chapter 7" is Matthew 7.
 *
 * On s01 of 2 October the preacher said "Jesus spoke about two ways in
 * Matthew chapter 6. Chapter seven: the narrow way and the broad way", and the
 * second chapter was read as the verse of the first: Matthew 6:7 went up until
 * "Matthew chapter seven from verse thirteen" came. A chapter named again
 * straight after a chapter is the chapter put right, never the verse of the
 * one before. "Matthew chapter 6, 7", with no second "chapter", is still 6:7,
 * and "chapter 8, chapters 9 to 11" or "John chapter 1, chapter 2, chapter 3"
 * is a list, left alone.
 */
const RENAMED_CHAPTER = new RegExp(
  String.raw`\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)(\s+)(?:chapters?\s+)?\d{1,3}(?:${CORRECTION_GAP}|[\s.,;:!?]+)chapters?\s+(\d{1,3})\b(?!\s*(?:[-–]|to\b|through\b|thru\b|and\b)\s*\d|[\s.,;]*(?:and\s+)?chapters?\s+\d)`,
  'gi'
)
/**
 * "2 Kings, chapter 1" is 2 Kings 1.
 *
 * The recogniser writes the breath after a book as a comma, and with "chapter"
 * dropped the parser read "2 Kings, 1" as no reference at all. On 29 Nov "In
 * the book of 2 Kings, chapter 1. Chapter 4 from verse 8 to 37." put nothing
 * up for the Shunammite woman. Only with "chapter" said after the comma, which
 * nothing but a reference does.
 *
 * And "in" there too: "Second Timothy in chapter 1, verse 7" (6 Dec) put
 * nothing up either.
 */
const BOOK_COMMA_CHAPTER = new RegExp(
  String.raw`\b((?:[1-3]\s*|first\s+|second\s+|third\s+)?(?:${bookNamePattern()}))(?:\s*,\s*(?:in\s+)?|\s+in\s+)(?=chapters?\s+(?:\d|${CARDINAL_WORDS}))`,
  'gi'
)
/**
 * And a full stop for that breath, before a chapter given with its verse:
 * "Zachariah. Four verse seven" in a list of texts (8 Dec verse audit) is
 * Zechariah 4:7, and the number pass leaves a chapter in words after a stop
 * alone, so it went up only once the settled words wrote the digits. Only
 * with "verse" and its number after the chapter, which nothing but a
 * reference says.
 */
const BOOK_STOP_CHAPTER = new RegExp(
  String.raw`\b((?:[1-3]\s*|first\s+|second\s+|third\s+)?(?:${bookNamePattern()}))\.\s+(?=(?:\d{1,3}|${WORD_RUN})\s*,?\s+(?:verses?|versus)\s+(?:\d|${CARDINAL_WORDS}))`,
  'gi'
)
const bookCommaChapter = (text: string): string =>
  text
    .replace(BOOK_COMMA_CHAPTER, (whole: string, name: string) => (findBook(name.trim()) ? `${name} ` : whole))
    .replace(BOOK_STOP_CHAPTER, (whole: string, name: string) =>
      findBook(name.trim()) && !AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim())) ? `${name} ` : whole
    )

/**
 * "Daniel's chapter five" is Daniel 5.
 *
 * On 8 Dec "in the book of Daniel's chapter five twenty five to twenty eight"
 * named no book, and Daniel 5:25-28 went up 8 to 10 seconds late, from the
 * settled words (verse audit). Only before "chapter" or a chapter and its
 * verse: "John's three children" is still John's.
 */
const POSSESSIVE_BOOK = new RegExp(
  String.raw`\b((?:[1-3]\s*|first\s+|second\s+|third\s+)?(?:${bookNamePattern()}))['’]s(?:\s+(?:gospel|letter|epistle)\b\s*,?)?(?=\s+(?:chapters?\b|(?:\d{1,3}|${CARDINAL_WORDS})[\s,]+(?:verses?\b|\d|${CARDINAL_WORDS})))`,
  'gi'
)
const possessiveBook = (text: string): string =>
  text.replace(POSSESSIVE_BOOK, (whole: string, name: string) => (findBook(name.trim()) ? name : whole))

const renamedChapter = (text: string): string =>
  text.replace(RENAMED_CHAPTER, (whole: string, name: string, space: string, chapterText: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const chapter = Number(chapterText)
    if (!(chapter >= 1 && chapter <= book.chapters)) return whole
    return `${name}${space}chapter ${chapter}`
  })

/**
 * "Psalm 18:4. Eighteen from verse 44" is Psalm 18:44.
 *
 * A speaker who puts the verse right says the chapter again and leaves the
 * book out, and the chapter in words after a full stop is no reference to the
 * parser. On 29 Nov "Psalm eighteen from verse four. Psalm 18 from verse 44."
 * reached the unsettled words as "...verse four. Eighteen from verse forty
 * four", and nothing but the first verse could go up from them. Only the
 * chapter just named, straight after it, and a verse it has.
 */
const RESTATED_VERSE = new RegExp(
  String.raw`\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3}):(\d{1,3}(?:-\d{1,3})?)([.,;!?]\s+)(?:(${NUMBER_RUN})\s*,?\s*(?:from\s+|and\s+)?(?:verses?|versus)\s+(\d{1,3})|(\d{1,3}):(\d{1,3}))\b`,
  'gi'
)
const restatedVerse = (text: string): string =>
  text.replace(
    RESTATED_VERSE,
    (whole: string, name: string, chapterText: string, firstVerse: string, gap: string, againText?: string, verseText?: string, againDigits?: string, verseDigits?: string) => {
      const book = findBook(name.trim())
      if (!book) return whole
      const chapter = Number(chapterText)
      const verse = Number(verseText ?? verseDigits)
      if ((againText !== undefined ? spokenNumber(againText) : Number(againDigits)) !== chapter) return whole
      if (!(verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
      return `${name} ${chapter}:${firstVerse}${gap}${name.trim()} ${chapter}:${verse}`
    }
  )

/**
 * "Job 3:20. Twenty five" is Job 3:25, and "Leviticus chapter 6, verse 2.
 * Twelve and Thirteen" is 6:12-13.
 *
 * The settled words cut a verse in two at a full stop: the tens of
 * "twenty-five", or the front of "twelve", ends one paragraph and the whole
 * number opens the next (8 Dec audit). Job 3:20 stood five seconds and
 * Leviticus 6:2 two minutes over the verses read. Only a round tens followed
 * by a number of that ten, or a units followed by its teen, straight after
 * the stop and counting nothing; and verses the chapter has.
 */
const VERSE_CUT_AT_THE_STOP = new RegExp(
  String.raw`\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3}):(\d{1,3})[.,;]\s+(${NUMBER_RUN})(?:\s*(and|to|through|thru|-|–)\s*(${NUMBER_RUN}))?(?!\s*(?:[:.]\s*\d|(?:${COUNTED_NOUNS})\b))`,
  'gi'
)
/**
 * "Isaiah 40 verse 3 Verse 31." is Isaiah 40:31: the verse begun, and said
 * again whole after the word. On 30 Aug (verse audit, 9 Dec) the settled words
 * cut "thirty-one" so, and Isaiah 40:3 went up in a list of texts. The second
 * number carries the first's digits, or is its teen ("8. Verse 18"), or is a
 * number of its tens ("20. Verse 24"); and the chapter has it.
 */
const VERSE_SAID_LONGER = /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(\d{1,3}):(\d{1,2})[.,;]?\s+(?:verses?|versus)\s+(\d{2,3})\b(?!\s*[:.]\s*\d)/gi
const verseSaidLonger = (text: string): string =>
  text.replace(VERSE_SAID_LONGER, (whole: string, name: string, chapterText: string, cutText: string, verseText: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const chapter = Number(chapterText)
    const cut = Number(cutText)
    const verse = Number(verseText)
    const longer = verseText.startsWith(cutText) || (cut >= 1 && cut <= 9 && verse === cut + 10) || (cut >= 20 && cut % 10 === 0 && verse > cut && verse < cut + 10)
    if (!longer || !(verse > cut && verse <= verseCount(book.index, chapter))) return whole
    return `${name} ${chapter}:${verse}`
  })

const verseCutAtTheStop = (text: string): string =>
  text.replace(
    VERSE_CUT_AT_THE_STOP,
    (whole: string, name: string, chapterText: string, cutText: string, verseText: string, join?: string, endText?: string) => {
      const book = findBook(name.trim())
      if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
      const chapter = Number(chapterText)
      const cut = Number(cutText)
      const verse = spokenNumber(verseText)
      const tensAgain = cut >= 20 && cut % 10 === 0 && verse > cut && verse < cut + 10
      const teen = cut >= 1 && cut <= 9 && verse === cut + 10
      if (!tensAgain && !teen) return whole
      const count = verseCount(book.index, chapter)
      if (!(verse >= 1 && verse <= count)) return whole
      if (endText === undefined) return `${name} ${chapter}:${verse}`
      const end = spokenNumber(endText)
      if (!(end > verse && end <= count) || (join?.toLowerCase() === 'and' && end !== verse + 1)) return whole
      return `${name} ${chapter}:${verse}-${end}`
    }
  )

/**
 * "Matthew 40:30" is Matthew 14:30: a tens the book has no chapter for, heard
 * for the teen it has.
 *
 * "Fourteen" and "forty" are a sound apart. On 8 Dec the unsettled words had
 * "one of the texts in Matthew 40 Verse thirty says that", and Matthew 14:30
 * went up only when the settled words put the chapter right six seconds later
 * (verse audit). Matthew has 28 chapters, so 40 names nothing. Only a round
 * tens past the book's last chapter, for a teen with the verse.
 */
const TENS_PAST_THE_BOOK = /\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+([3-9]0):(\d{1,3})\b/gi
const teenHeardAsTens = (text: string): string =>
  text.replace(TENS_PAST_THE_BOOK, (whole: string, name: string, tensText: string, verseText: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const tens = Number(tensText)
    const teen = tens / 10 + 10
    const verse = Number(verseText)
    if (tens <= book.chapters || teen > book.chapters) return whole
    if (!(verse >= 1 && verse <= verseCount(book.index, teen))) return whole
    return `${name} ${teen}:${verse}`
  })

/**
 * "1st Corinthians" is 1 Corinthians. The parser reads it, but the rewrites
 * here know a book's number only as "1" or "first". On 28 Jun "1st
 * Corinthians chapter 9 verse 20. 24 to 27" (9:24-27, its tens cut off at
 * the stop; see verseCutAtTheStop) left 9:20 up through the reading (verse
 * audit, 8 Dec night).
 */
const NUMBERED_ORDINAL = /\b([1-3])(?:st|nd|rd)\s+([A-Za-z]{2,})\b/gi
const numberedOrdinal = (text: string): string =>
  text.replace(NUMBERED_ORDINAL, (whole: string, digit: string, name: string) => {
    const book = findBook(`${digit} ${name}`)
    return book && findBook(whole)?.index === book.index ? `${digit} ${name}` : whole
  })

/**
 * "2 Chronicles chapter 7, the 14th." is 2 Chronicles 7:14, the word "verse"
 * left unsaid. On 5 Jul (verse audit, 8 Dec night) one preacher gave three
 * so: "chapter 7, the 14th.", "Proverbs chapter 3, the fifth." and "James
 * chapter four, the sixth to seven."; the first and the last never went up,
 * and the second put Proverbs 6:6 up. Only an ordinal the sentence stops at,
 * or a range of them: "the third day" and "the first time" go on with what
 * they count.
 */
const ORDINAL_AFTER_CHAPTER = new RegExp(
  String.raw`\b((?:[1-3]\s+|first\s+|second\s+|third\s+)?[A-Za-z]{2,}\.?)\s+(?:chapters?\s+)?(\d{1,3})\s*,?\s*(?:and\s+)?the\s+(${ORDINAL_NUMBER})(?:\s*(?:to|through|-|and)\s*(?:the\s+)?(${ORDINAL_NUMBER}|\d{1,3}|${CARDINAL_WORDS}))?(?=\s*(?:[.,;:!?]|$))`,
  'gi'
)
const ordinalAfterChapter = (text: string): string =>
  text.replace(ORDINAL_AFTER_CHAPTER, (whole: string, name: string, chapterText: string, firstText: string, endText: string | undefined) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const chapter = Number(chapterText)
    if (!(chapter >= 1 && chapter <= book.chapters)) return whole
    const count = verseCount(book.index, chapter)
    const verse = ordinalValue(firstText)
    if (!(verse >= 1 && verse <= count)) return whole
    const end = endText === undefined ? Number.NaN : ordinalValue(endText) || spokenNumber(endText)
    return end > verse && end <= count ? `${name} ${chapter}:${verse}-${end}` : `${name} ${chapter}:${verse}`
  })

/**
 * "The first letter of Paul to the Corinthians" is 1 Corinthians, "the second
 * book of Kings" 2 Kings, and "John's first letter" 1 John.
 *
 * As a reading is announced in many churches, and none of them was read; "the
 * first epistle of John, chapter 4, verse 8" was John 4:8, and "the Revelation
 * of John, chapter 3, verse 20" John 3:20 (26 Dec). The last of the names in a
 * title is not the book.
 */
const NUMBERED_NAMES = 'samuel|kings|chronicles|corinthians|thessalonians|timothy|peter|john'
const HOLY = String.raw`(?:(?:the\s+)?(?:holy|apostle|saint|st\.?)\s+){0,2}`
const NTH_LETTER = String.raw`(first|second|third|1st|2nd|3rd)\s+(?:letter|epistle|book)`
const LETTER_IN_FULL = new RegExp(
  String.raw`\b(?:the\s+)?(?:${HOLY}paul['’]s\s+)?${NTH_LETTER}\s+(?:(?:of|from|by)\s+${HOLY}paul\s+)?(?:(?:of|to|from|by)\s+)?(?:the\s+)?${HOLY}(${NUMBERED_NAMES})\b`,
  'gi'
)
const HIS_LETTER = new RegExp(String.raw`\b${HOLY}(peter|john)['’]s\s+${NTH_LETTER}\b`, 'gi')
const REVELATION_IN_FULL = new RegExp(String.raw`\b(revelations?)\s+(?:of\s+jesus\s+christ\s+)?(?:of|to|by)\s+${HOLY}john\b(?!['’])`, 'gi')
const numberedInFull = (whole: string, nth: string, name: string): string => {
  const book = findBook(`${ordinalValue(nth)} ${name}`)
  return book ? book.name : whole
}
const booksInFull = (text: string): string =>
  text
    .replace(LETTER_IN_FULL, numberedInFull)
    .replace(HIS_LETTER, (whole: string, name: string, nth: string) => numberedInFull(whole, nth, name))
    .replace(REVELATION_IN_FULL, 'Revelation')

/**
 * "Jude verse 24" is Jude 1:24, and "Philemon, from verse 4 to 7" Philemon
 * 1:4-7: a book of one chapter is cited by its verse. With "verse" said
 * nothing read them, in any language (26 Dec); "Jude 24" the parser knows.
 */
const VERSE_OF_ONE_CHAPTER = new RegExp(
  String.raw`\b((?:[1-3]\s*|first\s+|second\s+|third\s+)?(?:${bookNamePattern()}))\b\.?\s*,?\s+(?:and\s+)?(?:(?:from|in|at)\s+)?(?:the\s+)?(?=(?:verses?|versus)\s+\d)`,
  'gi'
)
const verseOfOneChapter = (text: string): string =>
  text.replace(VERSE_OF_ONE_CHAPTER, (whole: string, name: string) => (findBook(name.trim())?.chapters === 1 ? `${name.trim()} 1 ` : whole))

/**
 * "The third chapter of John", "chapter 3, verse 16 of John's Gospel", "verse
 * 16 of the third chapter of John" and "the 23rd Psalm": the chapter said
 * before the book it is in.
 *
 * Nothing read them (26 Dec): the parser takes the numbers after a name for
 * that name's, and there are none. Put in the usual order here, with whatever
 * the book is called on the way to its name. "The first chapter of my life"
 * names no book, "the first two chapters of Acts" is no one chapter, and "the
 * third chapter of Job's story" is about Job.
 */
const ITS_BOOK = String.raw`(?:(?:the|paul's|st\.?|saint|holy|same|that|this|book|books|gospel|letter|epistle|prophet|prophecy|apostle|of|to|from|by|according)\s+){0,8}`
const BOOK_LAST = String.raw`${ITS_BOOK}((?:[1-3]\s*|first\s+|second\s+|third\s+)?(?:${bookNamePattern()}))\b(?:['’]s\s+(?:gospel|letter|epistle|book)\b)?(?!['’])(?!\s*,?\s*(?:chapters?\s+)?(?:\d|(?:${CARDINAL_WORDS})\b))`
/** Words that end on the chapter of a verse named before it: "verse seven of Psalm seventy". */
const CHAPTER_LAST = new RegExp(String.raw`\bverses?\s+${NUMBER_RUN}(?:\s*(?:-|–|to|through|and)\s*${NUMBER_RUN})?\s+(?:of|in|from)\s+(?:(?!\bverses?\b)[^.!?;:])*$`, 'i')
const VERSES_SAID = String.raw`verses?\s+${NUMBER_RUN}(?:\s*(?:-|–|to|through|and)\s*${NUMBER_RUN})?|(?:the\s+)?(?:${ORDINAL_NUMBER})\s+verse`
const CHAPTER_OF_BOOK = new RegExp(
  String.raw`\b(?:(${VERSES_SAID})\s+(?:of|in|from)\s+)?(?:(?:the\s+)?(${ORDINAL_NUMBER})\s+chapter|chapter\s+(${NUMBER_RUN}))(?:\s*,?\s+(?:and\s+|from\s+)?(${VERSES_SAID})\s*,?)?\s+(?:of|in|from)\s+${BOOK_LAST}`,
  'gi'
)
const PSALM_BY_NUMBER = new RegExp(String.raw`\b(?:the\s+)?(${ORDINAL_NUMBER})\s+psalm\b(?!['’])(?!\s*,?\s*(?:number\s+)?(?:\d|(?:${CARDINAL_WORDS})\b))(?=(\s*,?\s*(?:from\s+)?(?:the\s+)?(?:verses?\b|(?:${ORDINAL_NUMBER})\s+verse\b))?)`, 'gi')
/** A book's name as it is said: no abbreviation, which is another word in a sentence ("of Dan", and the Dutch "in de"). */
const isNameSaid = (name: string): boolean => {
  const letters = name.toLowerCase().replace(/^\s*(?:[1-3]|first\b|second\b|third\b)/, '').replace(/[^a-z]/g, '')
  return (letters.length > 3 || letters === 'job') && !AMBIGUOUS_ALIASES.has(normaliseBookKey(name))
}
const ENDS_ON_BOOK = new RegExp(String.raw`\b(?:${bookNamePattern()})\b[\s,.]*$`, 'i')
const chapterOfBook = (text: string): string =>
  text
    .replace(CHAPTER_OF_BOOK, (whole: string, before: string | undefined, nth: string | undefined, figure: string | undefined, after: string | undefined, name: string, offset: number, all: string) => {
      const book = isNameSaid(name) ? findBook(name.trim()) : null
      const chapter = nth ? ordinalValue(nth) : spokenNumber(figure!)
      if (!book || !(chapter >= 1 && chapter <= book.chapters)) return whole
      // The chapter has its book already: "John chapter 3 verse 1, in Daniel we see".
      if (ENDS_ON_BOOK.test(all.slice(Math.max(0, offset - 40), offset))) return whole
      const verses = (before ?? after)?.replace(new RegExp(String.raw`^(?:the\s+)?(${ORDINAL_NUMBER})\s+verse$`, 'i'), (_, n: string) => `verse ${ordinalValue(n)}`)
      return `${book.name} chapter ${chapter}${verses ? ` ${verses}` : ''}`
    })
    .replace(PSALM_BY_NUMBER, (whole: string, nth: string, verse: string | undefined, offset: number, all: string) => {
      const psalm = ordinalValue(nth)
      // "The second psalm" may be the second one sung, unless a verse of it is named.
      if (!(psalm >= 1 && psalm <= 150) || (psalm < 4 && !verse && !/verses?\s+\S+(?:\s+\S+)?\s+(?:of|in|from)\s+$/i.test(all.slice(0, offset)))) return whole
      return `Psalm ${psalm}`
    })

/**
 * "In Acts 2, 3,000 people were saved" is Acts 2, and "in Luke 17, ten lepers
 * were healed" Luke 17.
 *
 * A preacher tells a story by its chapter and goes straight on to how many
 * there were, and every step below that joins a chapter to the number after it
 * made that Acts 2:3 and Luke 17:10, sent to the screens (26 Dec). Held apart
 * with an invisible join, which none of them reads across. A verse said
 * outright, "Luke 17:10" or "Luke 17 verse 10", has nothing here to match, and
 * "Psalm twenty three people" is one number and no count.
 */
const COUNT_AFTER_CHAPTER = new RegExp(
  String.raw`\b(${bookNamePattern()})\b[,\s]+(?:chapters?[,\s]+)?(\d{1,3}|${WORD_RUN})([,\s]+)(?=\d|(?:${CARDINAL_WORDS})\b)`,
  'gi'
)
const COUNT_SAID = new RegExp(String.raw`^(${NUMBER_RUN})(?:,(\d{3})(?!\d)|${COUNTED_NEXT}|[ \t]+of (?:them|us|you|those|these)\b)`, 'i')
/**
 * Whether the text opens with a book that has a number: "Romans 8, 2
 * Corinthians 5" put Romans 8:2 on the screens (26 Dec). John, Peter, Samuel
 * and Timothy are people too, "Acts 3, 1 Peter and John went up": the book
 * only with its chapter after it, or while nothing has been said after it.
 */
const NUMBERED_BOOK = new RegExp(String.raw`^([1-3]|one|two|three)\s+([A-Za-z]{2,})(\s*$|[,\s]+(?:chapters?\b|\d|(?:${CARDINAL_WORDS})\b))?`, 'i')
const opensNumberedBook = (text: string): boolean => {
  const [, number, name, chapter] = NUMBERED_BOOK.exec(text) ?? []
  if (!number || !name || !findBook(`${spokenNumber(number)} ${name}`)) return false
  return chapter !== undefined || !/^(?:john|peter|samuel|timothy)$/i.test(name)
}
const countAfterChapter = (text: string): string =>
  text.replace(COUNT_AFTER_CHAPTER, (whole: string, name: string, chapterText: string, gap: string, offset: number, all: string) => {
    const book = findBook(name.trim())
    const after = all.slice(offset + whole.length)
    if (book && opensNumberedBook(after)) return whole.replace(/\s*$/, '\u2060 ')
    const [, countText, thousands] = COUNT_SAID.exec(after) ?? []
    if (!book || !countText || countText !== new RegExp(`^${NUMBER_RUN}`, 'i').exec(after)?.[0]) return whole
    // A capital opens the verse read out: "Luke 21, 26 Men's hearts failing them".
    if (/^[ \t]+[A-Z]/.test(after.slice(countText.length))) return whole
    if (!gap.includes(',') && !/\d/.test(chapterText) && spokenNumbers(`${chapterText} ${countText}`).length < 2) return whole
    // "Psalm 119, 97,105" is two verses of it.
    if (thousands && Number(thousands) >= 1 && Number(thousands) <= verseCount(book.index, spokenNumber(chapterText))) return whole
    return `${whole}\u2060`
  })

export const normaliseForDetection = (text: string, provisional = false): string => {
  let said = ordinalRefs(numberedOrdinal(chapterOfBook(booksInFull(countAfterChapter(text)))))
  said = possessiveBook(said)
  said = bookCommaChapter(said)
  said = spokenRefInWords(said, provisional)
  said = misheardVerse(said, provisional)
  /*
   * Read for a reversed reference twice: once on the words as they arrived,
   * and once after the number words have become digits.
   *
   * The tokeniser splits on the hyphen so that "twenty-three" is two number
   * words, which is right and costs the range marker in "39-44 John 11". So
   * the digit form is caught before that happens and the spoken form —
   * "thirty nine to forty four, John eleven" — after. The rewrite does not
   * match its own output, so running it twice changes nothing else.
   */
  said = versesBeforeBook(said)
  said = normaliseNumberWords(said)
  said = verseRestarted(said)
  said = verseOfOneChapter(said)
  said = ordinalAfterChapter(said)
  said = chapterRestarted(said)
  said = joinSpokenVerse(said)
  said = ordinalVerses(said)
  said = versesBeforeBook(said)
  said = verseOfBook(said)
  said = renamedChapter(said)
  said = repairRefSeparators(said)
  said = canonicaliseRefs(said)
  said = chapterSaidTwice(said)
  said = citationSaidTwice(said)
  said = chapterFromTo(said)
  said = rangePastTheBook(said)
  said = restatedChapter(said)
  said = correctedCitations(said)
  said = restatedVerse(said)
  said = verseCutAtTheStop(said)
  said = verseSaidLonger(said)
  said = teenHeardAsTens(said)
  return splitRunTogetherRefs(said)
}

/** Every book's name, with the number in front of it: "2 Kings", "First John". */
const BOOK_NAMES = new RegExp(String.raw`\b(?:[1-3]\s*|first\s+|second\s+|third\s+)?(?:${bookNamePattern()})\b`, 'gi')

/** Every number one digit away from `n`: a digit dropped, a digit added, or two neighbours swapped. */
const digitEdits = (n: number): number[] => {
  const s = String(n)
  const out = new Set<number>()
  for (let i = 0; i < s.length; i++) out.add(Number(s.slice(0, i) + s.slice(i + 1)))
  for (let i = 0; i <= s.length; i++) for (const d of '0123456789') out.add(Number(s.slice(0, i) + d + s.slice(i)))
  for (let i = 0; i + 1 < s.length; i++) out.add(Number(s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2)))
  out.delete(n)
  return [...out].filter((x) => Number.isFinite(x) && x >= 1)
}

/** The numbers with one digit of `n` heard as another: 61 gives 11, 21 … 60, 62 …. */
const digitsHeardAsOthers = (n: number): number[] => {
  const s = String(n)
  const out = new Set<number>()
  for (let i = 0; i < s.length; i++) for (const d of '0123456789') out.add(Number(s.slice(0, i) + d + s.slice(i + 1)))
  out.delete(n)
  return [...out].filter((x) => Number.isFinite(x) && x >= 1)
}

/* ------------------------------------------------------------ ref helpers */

export const formatRef = (ref: VerseRef): string => {
  const chapter = `${ref.book} ${ref.chapter}`
  if (!ref.verse) return chapter
  const base = `${chapter}:${ref.verse}`
  if (ref.endChapter && ref.endChapter !== ref.chapter) {
    return `${base}-${ref.endChapter}:${ref.endVerse ?? 1}`
  }
  if (ref.endVerse && ref.endVerse !== ref.verse) return `${base}-${ref.endVerse}`
  return base
}

const dedupeKey = (ref: string): string => ref.toLowerCase().replace(/\s+/g, ' ').trim()

/* ------------------------------------------------------ overlap (strict mode) */

const STOPWORDS = new Set([
  'the','a','an','and','or','but','if','of','to','in','on','at','for','with','as','is','are','was','were','be','been',
  'am','it','its','this','that','these','those','he','she','they','we','you','i','him','her','them','us','my','your',
  'his','their','our','not','no','so','then','there','here','shall','will','would','can','could','may','might','do',
  'does','did','have','has','had','from','by','all','any','who','whom','which','what','when','where','how','because',
  'unto','thee','thou','thy','ye','hath','doth','saith','also','into','upon','out','up','down','one','than','said'
])

/** A word in the letters a to z, whatever quotation marks and dashes it is written with. */
const ASCII_WORD = /^[\x00-\x7f\u2010-\u2027]*$/

const stem = (word: string): string => {
  if (!ASCII_WORD.test(word)) {
    const own = letters(word)
    if (!isLatin(own)) return own
    word = own
  }
  const w = word.toLowerCase().replace(/[^a-z']/g, '')
  if (w.length > 4 && w.endsWith('ing')) return w.slice(0, -3)
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2)
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}

/**
 * One word as the comparison sees it, or '' for a word it ignores.
 *
 * The default translation is the King James, and preachers quote it in the
 * English they speak. "My help comes from the Lord" and "my help cometh from
 * the LORD" share only "help" and "Lord" as the stemmer left them — under the
 * three-word floor, and "help come" is not "help cometh" — so Psalm 121:2, the
 * best match by a clear eleven points, scored an overlap of nought and was
 * thrown away. So the old endings go ("cometh", "lovest") and so does a final
 * e, which is what makes "comes" and "cometh" one word. Only after the
 * stopword test, or "there" and "have" would stop being stopwords.
 */
export const comparable = (raw: string): string => {
  let word = stem(raw)
  if (isCommonWord(word) || isNumberWord(word)) return ''
  const other = otherScriptWord(word)
  if (other !== null) return isCommonWord(other) ? '' : other
  if (word.length <= 2 || STOPWORDS.has(word)) return ''
  /*
   * Nor a number. In preaching they are ages, counts and dates, and the verses
   * made of them are genealogies and reigns: "I was twenty eight when I came
   * to faith, and that was nineteen years ago" matched Genesis 11:25 at half
   * its words on "nineteen years", and 2 Kings 10:36 on "twenty eight". A
   * number that names scripture is a reference, and that is tier 1's.
   */
  if (NUMBER_WORD.test(word)) return ''
  if (word.length > 5 && (word.endsWith('eth') || word.endsWith('est'))) word = word.slice(0, -3)
  if (word.length > 3 && word.endsWith('e')) word = word.slice(0, -1)
  return word
}

const contentTokens = (text: string): Set<string> => {
  const out = new Set<string>()
  for (const raw of paired(spaced(text).split(/\s+/))) {
    const word = comparable(raw)
    if (word) out.add(word)
  }
  return out
}

/**
 * The pulpit's own vocabulary: words a church says whatever is being preached.
 *
 * Measured over 9,349 six-second caption paragraphs from 15 services, the
 * names and titles of God and the words of worship lead every list — "God" is
 * in 19% of them, "Lord" 11%, "Jesus" 10.5%, "name" 8.7%, "pray" 5%, "thank"
 * 4.9% — and so do "this morning" and "the word of God says". A great many
 * verses are made of the same words, so a sentence of prayer or welcome
 * matched one: "church, listen to what the word of God says here this
 * morning" raised Ezekiel 12:8 ("in the morning came the word of the LORD unto
 * me, saying") at 80; "we bless you Jesus, we glorify you" raised Ephesians
 * 1:3; the offering prayer, Colossians 1:3.
 *
 * Only formula, not every frequent word: "life", "way", "heart", "love",
 * "thing" and "through" are frequent too, and they are what John 14:6 and
 * Philippians 4:13 are recognised by. Folded as `comparable` folds the words
 * they are compared with.
 */
const PULPIT_WORDS = new Set(
  [
    'god', 'lord', 'jesus', 'christ', 'father', 'spirit', 'holy', 'ghost', 'name',
    'pray', 'prayer', 'praise', 'glory', 'glorify', 'glorified', 'bless', 'blessing',
    'thank', 'hallelujah', 'amen', 'mighty', 'church', 'word', 'say', 'saying', 'morning', 'today', 'grace'
  ].map(comparable)
)

/**
 * Whether a verse shares with the words at least two that are not the
 * pulpit's own — words that say which verse this is. A quotation always does:
 * Romans 10:9 by "confess" and "mouth", Psalm 23:6 by "goodness" and "mercy",
 * Psalm 121:2 by "help" and "cometh".
 *
 * One used to be enough, and one is what a stock phrase leaves. On s08 of 2
 * October NVIDIA settled "…with the word of the Lord. That says, Touch", the
 * quotation cut after its first word, and Jeremiah 21:11 ("And touching the
 * house of the king of Judah, say, Hear ye the word of the LORD") scored 85
 * on "word", "Lord" and "say" and the one word "touch" — over the auto-live
 * bar, while the words that followed were Psalm 105:15 almost whole. On s12
 * "if God permits, we will" put Hebrews 6:3 up on "permit".
 *
 * Measured over fourteen services' heard paragraphs, settled in pieces the
 * way NVIDIA settles them, with the renderer's auto-live rule: paraphrases on
 * the screens 52 to 44, every one of the eight gone wrong ("Praise the Lord,
 * living souls" as Psalm 146:1, "that song" as the Song of Solomon, "God loves
 * me" as 1 John 4:8 twice), all thirteen right ones kept, no reading lost. In
 * the panel, 654 paraphrases to 495, right ones 63 to 61 (Ezekiel 37:1 at 77
 * on "carried", Romans 10:17 at 79 on "faith").
 */
const TELLING_WORDS = 2
/*
 * Words of a verse's wording that cannot say which verse it is: grammar every
 * sentence of prayer has. One of them with one word of the verse's own is not
 * two; it takes a run of the verse's words, three of them, between the one
 * word's four and the two words' none.
 *
 * "Let" is in 3.7% of the caption paragraphs above, as many as "word" and
 * "church" — "let us pray", "let your light shine", "let every work of
 * darkness be exposed". On s01 of 2 October the closing prayer "send forth
 * your light. Let your belt. A light in my life. Let your light" put Genesis
 * 1:3 ("And God said, Let there be light: and there was light") on the screens
 * at 85, told by "let" and "light". Read as the verse is, it still is: "And
 * God said, Let ye be light" on s12, and "God said, let Fear belight" on s16,
 * where "God said let" is the run.
 */
/** The same words in the language the service is in, folded as `comparable` folds them. */
let pulpitFrom: ReadonlySet<string> | null = null
let servicePulpit: ReadonlySet<string> = new Set()
const inServicePulpit = (word: string): boolean => {
  const now = pulpitWords()
  if (now !== pulpitFrom) {
    pulpitFrom = now
    servicePulpit = new Set([...now].map(comparable).filter(Boolean))
  }
  return servicePulpit.has(word)
}
const isPulpitWord = (word: string): boolean => PULPIT_WORDS.has(word) || inServicePulpit(word)
/** Characters to a word, in Chinese and Japanese. */
const perWord = (text: string): number => (isUnspaced(text) ? 2 : 1)
/** Pairs of characters to a word that says something: a Chinese name is two or three of them; Japanese has kana between, and about one. */
const pairsPerWord = (text: string): number => (isUnspaced(text) && !/\p{Script=Hiragana}/u.test(text) ? 2 : 1)
const FORMULA_WORDS = new Set(['let'].map(comparable))
const FORMULA_RUN = 3
const tells = (chunk: string, verseText: string): boolean => {
  const verse = contentTokens(verseText)
  const telling = new Set<string>()
  for (const token of contentTokens(chunk)) if (verse.has(token) && !isPulpitWord(token)) telling.add(token)
  const own = [...telling].filter((token) => !FORMULA_WORDS.has(token)).length
  if (own >= TELLING_WORDS * pairsPerWord(chunk)) return true
  if (own === 1 && telling.size > own) return quotedRun(chunk, verseText, telling) >= FORMULA_RUN
  return telling.size === 1 && quotedRun(chunk, verseText, telling) >= QUOTED_RUN
}

/**
 * One telling word is enough inside the verse's own words in the verse's own
 * order: "the Lord is my shepherd" is Psalm 23:1, said as it is written, and
 * "shepherd" is its only word that is not the pulpit's. "The word of the Lord.
 * That says, Touch" has a run of four too, but "touch" is not in it.
 */
const QUOTED_RUN = 4
/** The King James's own forms, as the English they are said in. */
const SPOKEN_FORM: Record<string, string> = {
  thy: 'your', thine: 'your', thee: 'you', thou: 'you', ye: 'you', hath: 'has', doth: 'does', art: 'are', shalt: 'shall', saith: 'says', unto: 'to'
}
/** Every word, small ones too, folded as `comparable` folds the ones it keeps, with the word as `comparable` reads it. */
const NOT_A_WORD = /[^\p{L}\p{M}']+/u
const runWords = (text: string): Array<{ word: string; content: string }> =>
  paired(spaced(text).toLowerCase().split(NOT_A_WORD).filter(Boolean))
    .map((raw) => {
      let word = stem(SPOKEN_FORM[raw] ?? raw)
      if (word.length > 5 && (word.endsWith('eth') || word.endsWith('est'))) word = word.slice(0, -3)
      if (word.length > 3 && word.endsWith('e')) word = word.slice(0, -1)
      return { word, content: comparable(raw) }
    })
    .filter((w) => w.word)
/** The longest run of words the chunk and the verse share in order that holds one of `telling`. */
const quotedRun = (chunk: string, verseText: string, telling: Set<string>): number => {
  const said = runWords(chunk)
  const written = runWords(verseText)
  let longest = 0
  for (let i = 0; i < said.length; i++) {
    for (let j = 0; j < written.length; j++) {
      let k = 0
      let told = false
      while (i + k < said.length && j + k < written.length && said[i + k].word === written[j + k].word) {
        told ||= telling.has(said[i + k].content)
        k++
      }
      if (told && k > longest) longest = k
    }
  }
  return longest
}

/**
 * A verse said word for word scores as the quotation it is.
 *
 * The verse index scores a sentence against a verse by the words they share,
 * not by whether they come in the verse's order, so a quotation said near
 * whole can score under one that only shares its vocabulary. On s12 "the man
 * that looks into the perfect law of liberty" put James 2:12 ("judged by the
 * law of liberty") at 75 over James 1:25 at 69, the verse being quoted; on
 * s02 "after the same manner also he took the cup … this cup is the new"
 * went up as Mark 14:24 at 91 and not 1 Corinthians 11:25; "Remember now your
 * Creator in the days of your youth" scored Ecclesiastes 12:1 at 79, under
 * the auto-live bar.
 *
 * Seven words or more of the verse said in its own order (thy and thee as your
 * and you), holding at least three of its telling words (see `tells`), are a
 * quotation: the verse scores at least QUOTED_SCORE.
 *
 * Over fourteen services' heard paragraphs, settled the way NVIDIA settles
 * them, it put 23 more verses on the screens and took one wrong one off
 * (Mark 14:24 for 1 Corinthians 11:25), and every one was the words being
 * quoted: James 1:25, Ecclesiastes 12:1, 2 Kings 7:4, 7:6 and 7:18 as they
 * were read, Psalm 23:4 twice, Genesis 1:1, Matthew 19:26, 1 Peter 2:2. The
 * truth files counted 14 of them right and 9 wrong, and those 9 are
 * quotations the files do not record — Hebrews 11:6 "without faith it is
 * impossible to please God", 1 John 5:4, Luke 10:19, Mark 9:23. Readings
 * found went from 187 to 196 of 289. Six words in a row found one more
 * reading and three more shows the truth counts wrong; five, nine more,
 * some of them no quotation at all (Numbers 29:40, Haggai 2:10).
 */
const QUOTED_WORDS = 7
const QUOTED_TELLING = 3
const QUOTED_SCORE = 90
const quotedScore = (chunk: string, verseText: string): number => {
  const verse = contentTokens(verseText)
  const telling = new Set<string>()
  for (const token of contentTokens(chunk)) if (verse.has(token) && !isPulpitWord(token)) telling.add(token)
  if (telling.size < QUOTED_TELLING) return 0
  const said = runWords(chunk)
  const written = runWords(verseText)
  for (let i = 0; i < said.length; i++) {
    for (let j = 0; j < written.length; j++) {
      let k = 0
      const told = new Set<string>()
      while (i + k < said.length && j + k < written.length && said[i + k].word === written[j + k].word) {
        if (telling.has(said[i + k].content)) told.add(said[i + k].content)
        k++
      }
      if (k >= QUOTED_WORDS && told.size >= QUOTED_TELLING) return QUOTED_SCORE
    }
  }
  return 0
}

/**
 * How far the best paraphrase match must stand above the runner-up.
 *
 * Measured, not guessed: borrowed vocabulary ties within a point (75/75/74),
 * real paraphrases lead by nine or more (77/68, 82/65). Five sits between the
 * two populations with room on either side.
 */
const DECISIVE_MARGIN = 5

/**
 * How far below the bar the search still has to look.
 *
 * Only so the margin above has a runner-up to compare against — nothing under
 * the operator's threshold is ever shown. Far enough below any usable setting
 * to catch the near-ties that the margin exists to reject.
 */
const RECALL_FLOOR = 40

/** Strict paraphrase mode: the chunk must genuinely share wording with the verse. */
export const overlapScore = (chunk: string, verseText: string): number => {
  const a = contentTokens(chunk)
  const b = contentTokens(verseText)
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared++
  const ratio = shared / Math.min(a.size, b.size)
  /*
   * Two words in common is a coincidence unless they came in the same order.
   *
   * The ratio has no floor and is measured against the shorter side, so a long
   * stretch of preaching sharing two words with a short verse scores a quarter
   * and passes. Over a recorded service that put Exodus 32:29 on the screen
   * from the words "every mountain", and John 1:10 from a closing "praise the
   * Lord" — verses nobody had read.
   *
   * Counting shared words more strictly is the obvious fix and the wrong one:
   * it also threw away Hebrews 13:8, which the preacher gave as "God is the
   * same yesterday today and forever" — the same verse, said without its two
   * most distinctive words, so only two of them matched.
   *
   * What separates the two is not how many words are shared but whether they
   * arrived in the verse's order. "same yesterday" is a quotation; "every" and
   * "mountain" landing in the same paragraph is not.
   */
  if (shared < 3 * pairsPerWord(chunk) && (isUnspaced(chunk) || !sharesPhrase(chunk, verseText))) return 0
  return ratio
}

/** Content words in the order they were said, for the phrase test above. */
const contentSequence = (text: string): string[] =>
  paired(spaced(text).split(/\s+/))
    .map(comparable)
    .filter(Boolean)

/** Whether two texts share an adjacent pair of content words, in order. */
const sharesPhrase = (chunk: string, verseText: string): boolean => {
  const verse = contentSequence(verseText)
  if (verse.length < 2) return false
  const pairs = new Set<string>()
  for (let i = 1; i < verse.length; i += 1) pairs.add(`${verse[i - 1]} ${verse[i]}`)
  const said = contentSequence(chunk)
  for (let i = 1; i < said.length; i += 1) {
    if (pairs.has(`${said[i - 1]} ${said[i]}`)) return true
  }
  return false
}

/* ----------------------------------------------------------- chunk window */

/** Half-overlapping spans of `total` words, as `[from, to)` pairs. */
const chunkRanges = (total: number, min: number, max: number): Array<[number, number]> => {
  const floor = Math.max(1, min)
  if (total < floor) return []
  if (max <= 0 || total <= max) return [[0, total]]
  const step = Math.max(1, Math.floor(max / 2))
  const out: Array<[number, number]> = []
  for (let i = 0; i < total; i += step) {
    const to = Math.min(total, i + max)
    if (to - i < floor) break
    out.push([i, to])
    if (i + max >= total) break
  }
  return out
}

export const chunkWords = (words: string[], min: number, max: number): string[] =>
  chunkRanges(words.length, min, max).map(([from, to]) => words.slice(from, to).join(' '))

/**
 * The window sizes a quotation is looked for at.
 *
 * A quoted verse is drowned by the speech around it. "My help comes from the
 * Lord" names Psalm 121:2 at 98 on its own; inside the sentence it was said in
 * it scores 66 and the psalm is not in the top six, and the window handed to
 * the matcher is four recogniser lines — two hundred words and more — embedded
 * whole as a single vector. That is why passages quoted almost verbatim
 * produced nothing: not the index, which is good, but that nobody ever asked
 * it about the quotation by itself.
 *
 * One size cannot do it. Short quotations need a tight window to stand out —
 * Psalm 121:2 reaches the bar only in eight words — while a longer one needs
 * room to be itself, "train up a child in the way they should go" scoring 87
 * across fifteen words and 70 across eleven. So the window is asked at three
 * scales and the best answer wins. Measured at 8 ms a query on this machine,
 * which is what makes asking three times affordable.
 */
const QUOTE_WINDOWS: readonly number[] = [8, 14, 22]

/** The fewest words worth matching: a shorter stretch fits half the Bible. */
const QUOTE_MIN_WORDS = 6

/** Earlier lines read with the newest, for a quotation split by a pause. */
const PRIOR_LINES = 3

/**
 * Every verse-sized piece of the window worth asking about, largest first.
 *
 * Only pieces that reach into the newest line are returned. The window carries
 * the lines before it so a quotation split across two of them is still found
 * whole, but those lines were already asked about when they were new, and
 * asking again every line over a four-line window is four times the work for
 * the same answer — enough of it that the pass would still be running when the
 * next line superseded it.
 */
export const quoteChunks = (words: string[], from = 0): string[] => {
  // Characters, in Chinese and Japanese: about two to a word.
  const each = perWord(words.join(' '))
  const least = QUOTE_MIN_WORDS * each
  const sizes = QUOTE_WINDOWS.map((size) => size * each).sort((a, b) => b - a)
  if (words.length < least) return []
  /*
   * Citations are taken out of the whole window and of the lines before it
   * separately, so the two word counts can disagree. Clamped here rather than
   * trusted from the caller: a count that overshot would drop every piece and
   * the pass would find nothing, silently.
   */
  const newest = Math.min(Math.max(0, from), Math.max(0, words.length - 1))
  const out = new Set<string>()
  for (const size of sizes) {
    for (const [start, end] of chunkRanges(words.length, least, size)) {
      if (end <= newest) continue
      out.add(words.slice(start, end).join(' '))
    }
  }
  return [...out]
}

/**
 * The words `line` adds to `previous`.
 *
 * The longest run that ends `previous` and begins `line` is what the two
 * share: all of `previous` when a paragraph grew, its later paragraphs when the
 * oldest one left the window. What follows that run is new. Lines that share
 * nothing — a recogniser handing over one window at a time — are new whole.
 * Compared without case or punctuation, because a settled paragraph can differ
 * from its provisional reading by a capital or a comma; the words returned are
 * the line's own.
 */
export const newWordsOf = (previous: string, line: string): string => {
  const next = line.split(/\s+/).filter(Boolean)
  if (!previous) return next.join(' ')
  const key = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const before = previous.split(/\s+/).filter(Boolean).map(key)
  const after = next.map(key)
  for (let k = Math.min(before.length, after.length); k > 0; k--) {
    let same = true
    for (let i = 0; i < k && same; i++) same = before[before.length - k + i] === after[i]
    if (same) return next.slice(k).join(' ')
  }
  return next.join(' ')
}

/**
 * What an unsettled line adds to the one before it.
 *
 * An unsettled line is the paragraph so far, and the recogniser revises its
 * last words as it goes — "a white stall" becomes "a white stallion". To
 * `newWordsOf` a changed last word means the two lines share no run at all, so
 * the whole paragraph came back as new and every verse in it was named again:
 * on a replay of s14 that put Revelation 19:11 up a second time fifteen
 * seconds after it was read. Whatever follows the longest opening the two
 * share is what changed; the shorter of that and `newWordsOf` is right both
 * for a paragraph that grew and for a window that moved on.
 */
export const arrivedWords = (previous: string, line: string): string => {
  const grown = newWordsOf(previous, line)
  if (!previous) return grown
  const key = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const before = previous.split(/\s+/).filter(Boolean).map(key)
  const next = line.split(/\s+/).filter(Boolean)
  let shared = 0
  while (shared < before.length && shared < next.length && before[shared] === key(next[shared] as string)) shared++
  const revised = next.slice(shared).join(' ')
  return revised.length < grown.length ? revised : grown
}

/**
 * The references in `now` that `before` did not already hold, counted: a
 * reference `now` holds twice and `before` once was said again, and is new.
 */
export const newlySaid = <T extends { ref: string }>(now: T[], before: Array<{ ref: string }>): T[] => {
  const held = new Map<string, number>()
  for (const d of before) held.set(d.ref, (held.get(d.ref) ?? 0) + 1)
  const out: T[] = []
  for (const d of now) {
    const left = held.get(d.ref) ?? 0
    if (left > 0) held.set(d.ref, left - 1)
    else out.push(d)
  }
  return out
}

/* -------------------------------------------------------------- detector */

export interface Detector {
  /**
   * Runs both tiers for a newly finalised transcript line.
   *
   * `heardAt` is when the newest audio behind the line arrived. Everything it
   * raises carries it, which is where a verse's trip to the screens starts.
   */
  onFinalLine: (text: string, heardAt?: number) => void
  /**
   * Tier 1 over words the recogniser has not settled on yet.
   *
   * A preacher names the passage and then reads it, so the verse has to be up
   * before he is a sentence in — and until now the detector was never shown a
   * word until it had settled, which costs `COMMIT_LAG_SECONDS`. Measured over
   * a worship set, that is the whole difference between the two paths: slides
   * moved on unsettled text in 0.95s and everything settled took 1.67s.
   *
   * Only a citation that is complete. "In Ezekiel 37" is what the middle of an
   * utterance looks like, and acting on it would put a chapter up and then
   * correct it; a reference carrying its own verse is one the speaker has
   * finished saying. Tier 2 is not run at all here — a paraphrase is a guess
   * about wording, and wording is exactly what is still changing.
   *
   * `quiet` is how many seconds of audio the recogniser had heard after the
   * newest word began, where it says: a number the words end on with enough
   * quiet after it is whole, and goes up without waiting for the next update.
   *
   * `becomes` is what the number they end on may still become, in a service
   * in another language, where it is said (mayBecome in bible/spoken.ts).
   */
  onProvisionalLine: (text: string, heardAt?: number, quiet?: number, becomes?: number | null) => void
  /** On-demand run over arbitrary text; emits nothing. */
  detectNow: (text: string) => Promise<Detection[]>
  /**
   * The screens moved on the words just handed over, by another path: a
   * request from the room, the reading followed on, a voice command. A verse
   * held for the words after it (see onFinalLine) is then older than what is
   * up, and is let go to the panel only (Detection.overtaken).
   */
  screensMoved: () => void
  /** Clears the rolling window and the dedupe ring (new session). */
  reset: () => void
}

const RECENT_LIMIT = 20
/**
 * How long one utterance keeps echoing through the detector.
 *
 * This is not a rule about repeating yourself — a passage can be recalled at
 * any point in a service and must produce a card every time. It exists because
 * one spoken reference is read more than once on the way through: the line it
 * lands on, the join of that line with the one before it, and the pass that
 * waits to see whether a chapter is about to be given a verse. Those all
 * happen within a window or two of each other, so a few seconds covers the
 * echo and nothing else.
 *
 * It used to be a ring of twenty that never forgot, which is how a preacher
 * who opened on Genesis 1:1, worked through Exodus and came back to Genesis
 * 1:1 got nothing the second time.
 */
const RECENT_MS = 10_000
/** How long a round tens at the end of the unsettled words waits for its units before it counts as the number. */
const UNFINISHED_MS = 700
/** Units heard as the front of their teen and tens ("four" of "fourteen" and "forty"), which wait the same way. */
const GROWING_UNITS = new Set([4, 6, 7, 8, 9])
/**
 * Seconds of audio heard after a units word began with nothing after it, by
 * which it is the whole number: a teen's "teen" is part of the same word.
 *
 * Waiting for the next update cost a quarter of the references named over
 * five services 0.6 s (12 Dec: the 560 ms stream's partials through this
 * detector, p75 1.70 s against 1.10 s for the raw parse); a number that came
 * early in its chunk is known whole when it arrives. With the stream's own
 * word times (zz-stream-detect.test.ts, QUIET=1): up within 1.5 s 41 -> 45%
 * of 132 references on those five services, 45 -> 45% of 84 on six others,
 * and no reference raised that was not named on either.
 */
const UNITS_WHOLE_QUIET = 0.4
/** The same for a round tens, which may be followed by its units as a word of their own ("forty | four"). */
const TENS_WHOLE_QUIET = 0.7
/** How long unsettled words that raised a verse may take to settle. */
const SETTLE_MS = 30_000
/** How long a citation whose book could not be read waits for its reading. */
const HEARD_CITATION_MS = 45_000
/** How long a verse raised keeps its numbers from going up from the unsettled words under another book (see underAnotherName). */
const SAME_NUMBERS_MS = 60_000
/**
 * How long a chapter stays the one a bare verse belongs to.
 *
 * Long enough to walk through a passage, short enough that a verse number
 * mentioned much later is not dragged back to a chapter nobody is reading any
 * more.
 */
const ANCHOR_MS = 180_000
/** The book of Psalms, by its place in the canon. */
const PSALMS = 19
/** "The first half of the psalm": the one being read, in English and in the two languages that write the word the same way. */
const THE_PSALM = /\b(?:this|that|the|same|whole|de|deze|die|dezelfde|hele|der|den|dem|dieser|dieses|diesen|diesem|des|ganze|ganzen) psalms?\b(?!\s*,?\s*\d)/gi
/** How many words before a bare verse are read for another chapter named just before it (see carriedVerse). */
const EARLIER_WORDS = 10
/** How much of the end of the settled line finds it in the unsettled words that go on from it (see onProvisionalLine). */
const SETTLED_TAIL_CHARS = 40
/**
 * Whether `words` name the book and chapter of a misheard verse (see
 * VerseRef.pastTheEnd, VerseRef.backwards) again after naming it: the parser
 * keeps the misheard one at the chapter's last verse, so it is found as the
 * naming whose verse the chapter lacks, or the one a backwards range opens at.
 */
const namedAgain = (words: string, wrong: VerseRef): boolean => {
  const book = wrong.book.replace(/s$/i, '').split(/\s+/).join(String.raw`\s+`)
  const naming = new RegExp(String.raw`\b${book}s?\s+(?:chapter\s+)?${wrong.chapter}\b(?::(\d+))?`, 'gi')
  let found = false
  for (const m of words.matchAll(naming)) {
    if (found) return true
    const verse = Number(m[1] ?? 0)
    found = wrong.pastTheEnd ? verse > verseCount(wrong.bookIndex, wrong.chapter) : verse === wrong.verse
  }
  return false
}
/** How long a verse the settled words end on waits for the words after it (see onFinalLine). */
const TAIL_HOLD_MS = 4_000
/**
 * The words of a provisional line after the settled words it repeats: after
 * the longest end of `settled` (SETTLED_TAIL_CHARS at most, TAIL_MATCH_MIN at
 * least) the line holds. The settled line is the whole window and the
 * provisional one can hold only the paragraph the window ended with: on one
 * Sunday (verse audit, 9 Dec) the settled words ended "… 6, verse 2." and the
 * next came as "… 6, verse 2. Twelve", which holds none of the window's last
 * forty characters, so the held verse went up as if the words were new.
 */
const wordsAfter = (settled: string, line: string): string => {
  for (let n = Math.min(SETTLED_TAIL_CHARS, settled.length); n >= TAIL_MATCH_MIN; n -= 1) {
    const at = line.lastIndexOf(settled.slice(-n))
    if (at >= 0) return line.slice(at + n).trim()
  }
  return line.trim()
}
const TAIL_MATCH_MIN = 8
/**
 * Whether the words open with the held verse's number said again, whole:
 * "verse 2. Verse two or three" is the speaker repeating it, not the front of
 * another number (verse audit, 9 Dec: Psalm 125:2 waited four seconds for it).
 */
const NUMBER_AND_WORD = new RegExp(String.raw`^${APART}*(?:(?:verses?|versus)${APART}+)?(\d{1,3})\b${APART}*([\p{L}\p{M}]+)`, 'iu')
const saysAgain = (rest: string, held: Detection[]): boolean => {
  const said = NUMBER_AND_WORD.exec(normaliseNumberWords(rest))
  if (!said || new RegExp(String.raw`^(?:${CARDINAL_WORDS}|hundred)$`, 'i').test(said[2] ?? '')) return false
  return held.some((d) => d.verses[d.verses.length - 1]?.verse === Number(said[1]))
}
/**
 * The number words end on, as a verse is read from them ("verse seven" and
 * "verse 7." both end on 7), from their `last` words: spelled out, a number is
 * read as one only near the word verse ("verse one to two").
 */
const NUMBER_AT_END = new RegExp(String.raw`(\d{1,3})${APART}*$`, 'u')
const endNumber = (words: string, last = 3): string | undefined =>
  NUMBER_AT_END.exec(normaliseNumberWords(words.split(/\s+/).filter(Boolean).slice(-last).join(' ')))?.[1]
/** Words that open with a number, said as words or digits, after "verse" or "and" or not. */
const STARTS_WITH_NUMBER = new RegExp(String.raw`^${APART}*(?:(?:and|to|from|yes)${APART}+)*(?:(?:verses?|versus)${APART}+)?(?:\d{1,3}|${CARDINAL_WORDS})\b`, 'iu')

/**
 * A verse named on its own, with the end of its range if one is given: "verse
 * 5", "verses 5 to 7", "verse 12 to verse 14".
 */
const VERSE_NAMED = /\bverses?\s+(\d{1,3})(?:\s*(?:[-–]|\s+(?:to|through|thru|till|until)\s+(?:verses?\s+)?|\s+and\s+)\s*(\d{1,3}))?/i
/** The same, "versus" counted as the word too. */
const VERSE_NAMED_OR_VERSUS =
  /\b(?:verses?|versus)\s+(\d{1,3})(?:\s*(?:[-–]|\s+(?:to|through|thru|till|until)\s+(?:verses?\s+)?|\s+and\s+)\s*(\d{1,3}))?/i
/**
 * "From verse, let's take it from 15 to 18": the word said without its
 * number, and the range a few words on with only "from" in front of it. On
 * 28 Jun "2 Kings chapter 6 from verse, let's take it from 15 to 18" held the
 * chapter for the operator, and none of the four verses read went up (verse
 * audit, 8 Dec night). A match shaped as VERSE_NAMED_OR_VERSUS's, for
 * verseAfterChapter; only a range, which counts nothing after it.
 */
const FROM_RANGE = new RegExp(
  String.raw`\bfrom\s+(\d{1,3})\s*(?:-|–|to|through|thru|till|until)\s*(\d{1,3})\b(?!\s*(?:[:.]\s*\d|(?:${COUNTED_NOUNS})\b))`,
  'i'
)
const rangeAfterVerseWord = (stretch: string): RegExpExecArray | null => {
  const word = /\b(?:verses?|versus)\b/i.exec(stretch)
  if (!word) return null
  const range = FROM_RANGE.exec(stretch.slice(word.index))
  if (!range || Number(range[2]) <= Number(range[1])) return null
  range.index += word.index
  return range
}
/** A verse named by its place: "the first verse", "the 10th verse" (see verseAfterChapter). */
const ORDINAL_VERSE = new RegExp(String.raw`\b(?:${ORDINAL_NUMBER})\s+verses?\b`, 'i')

/**
 * Whether one reference is the other with the units of a number lost: "Luke
 * 10:30-42" for "Luke 10:38-42".
 *
 * On a s01 slice of 3 October the unsettled words were "In Luke chapter ten
 * verse thirty eight to forty two", and Luke 10:38-42 went up; they settled as
 * "In Luke chapter 10, verse 30 to 42", and the screens moved to Luke 10:30-42.
 * The settled pass drops short words; an engine seldom adds a units word it
 * never heard. So a settled reference that differs from one the unsettled
 * words raised a moment before only by a round ten where they had the tens and
 * units — same book and chapter, the other end the same — is that reference,
 * and the number heard in full stands. Over every log the other way round
 * never happened: each round ten in the unsettled words was a number still
 * being said ("verse twenty" before "one"), which the next words finished.
 */
const REF_PARTS = /^(.*) (\d+):(\d+)(?:-(\d+))?$/
const unitsLost = (lost: string, heard: string): boolean => {
  const a = REF_PARTS.exec(lost)
  const b = REF_PARTS.exec(heard)
  if (!a || !b || a[1] !== b[1] || a[2] !== b[2]) return false
  const roundOf = (round?: string, full?: string): boolean => {
    const r = Number(round)
    const f = Number(full)
    return round !== undefined && full !== undefined && r >= 20 && r % 10 === 0 && f > r && f < r + 10
  }
  return (a[4] === b[4] && roundOf(a[3], b[3])) || (a[3] === b[3] && roundOf(a[4], b[4]))
}

/** The words that end a range: "to verse 14", "through verse 14", "till verse 14". */
const RANGE_END_WORDS = new Set(['to', 'through', 'thru', 'till', 'until'])

/**
 * Whether the "verse" after these words ends the range just cited.
 *
 * On s01 of 2 October the preacher gave "Exodus 33, verse 12 to verse 14",
 * and it settled in two pieces, "…verse 12." and "to verse 14." The second
 * piece names no book, so it was read as a verse walked on to in the chapter
 * last named, and Exodus 33:14 went up two seconds after 33:12, before a word
 * of the reading. A "verse" behind "to", "through" or "till", straight after a
 * number, is where the passage just given stops, never a verse to show; "go
 * on to verse 14" is still a walk through the passage.
 */
const endsCitedRange = (before: string): boolean => {
  const words = before
    .split(/\s+/)
    .map(lettersAndDigits)
    .filter(Boolean)
  let k = words.length - 1
  if (!RANGE_END_WORDS.has(words[k] ?? '')) return false
  k -= 1
  // "12 up to verse 14".
  if (words[k] === 'up') k -= 1
  return NUMBER_WORD.test(words[k] ?? '')
}

/**
 * A detection that is only a chapter's opening verse — "Judges 4:1".
 *
 * Since a chapter named without a verse now resolves to its first verse, that
 * is what a bare "Judges four" looks like, and it is the thing that might yet
 * be given a verse by the next window.
 *
 * This used to ask whether the reference spanned a whole chapter, by looking
 * for a range beginning at verse one. That caught every range beginning at
 * verse one — "Genesis 1:1-5" was held back as an unfinished chapter and never
 * reached the panel at all, while "Genesis 1:2-5" was fine.
 */
const isChapterOpener = (detection: Detection): boolean =>
  detection.verses.length === 1 && /:\s*1\s*$/.test(detection.ref)

/** "Genesis 1:5" and "Genesis 1:1" are both in Genesis 1. */
const sameChapter = (a: Detection, b: Detection): boolean =>
  a.ref.split(':')[0].trim().toLowerCase() === b.ref.split(':')[0].trim().toLowerCase()

/**
 * Drops a chapter opener when a verse inside it was found in the same breath.
 *
 * "Genesis one, verse five" parses twice over — once as the chapter, because
 * "Genesis one" is a reference on its own, and once as the verse. Without this
 * every reference arrived with the top of its chapter stapled to it.
 */
const preferVerses = (found: Detection[]): Detection[] => {
  const specific = found.filter((d) => !isChapterOpener(d))
  const kept = specific.length
    ? found.filter((d) => !isChapterOpener(d) || !specific.some((s) => sameChapter(s, d)))
    : found

  /*
   * And a lone verse that is only the front of a passage already found.
   *
   * "Romans 8:28-30" is read once as the passage and once, by the pass that
   * normalises spoken numbers, as its opening verse. Both are right; only one
   * is worth a card, and it is the one the speaker asked for.
   */
  const start = (d: Detection): string => d.ref.split('-')[0].trim().toLowerCase()
  return kept.filter(
    (d) =>
      d.verses.length > 1 ||
      !kept.some((other) => other !== d && other.verses.length > 1 && start(other) === start(d))
  )
}

/**
 * Whether a line opens with a bare number, as the tail of a spoken reference
 * does.
 *
 * "Judges four." lands in one window and "one." in the next, so the second
 * window has to be recognised as the rest of the first. "16 people were there"
 * also opens with a number and is not: a number followed by a word is a
 * sentence, a number followed by punctuation or another number is a verse.
 */
const BARE_NUMBER = new RegExp(String.raw`^${APART}*(?:(verse|verses|vs|v|chapter|ch)\b\.?\s*)?(\d{1,3})\b(.*)$`, 'iu')
/** One character is a word in Chinese, Japanese and Korean: "3번" is three times. */
const COUNTS = /^(?:[\p{L}\p{M}]{2,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/u
const opensWithBareNumber = (line: string): boolean => {
  // Numbers are spoken, so "verse one" reaches here as words. The same
  // normalisation the parser uses turns them back into digits.
  const text = normaliseNumberWords(line).trim()
  // "The second verse." after "2 Chronicles chapter 25." (8 Dec audit; see ordinalRefs).
  if (OPENS_WITH_ORDINAL.test(text)) return true
  /*
   * A leading "verse" or "chapter" is the strongest possible evidence that
   * this line is the rest of a reference, so it is allowed to introduce the
   * number rather than disqualify it.
   */
  const match = BARE_NUMBER.exec(text)
  if (!match) return false
  if (match[1]) return true
  const rest = match[3].trim()
  if (!rest) return true
  // A word straight after the number means it was counting something.
  return !COUNTS.test(rest)
}

/**
 * Whether a line trails off on a book name with no chapter after it.
 *
 * That is an unfinished reference by definition, so the next line is allowed
 * to complete it however the recogniser punctuated the gap.
 */
const endsOnBookName = (line: string): boolean => {
  const words = normaliseNumberWords(line)
    .replace(/[^\p{L}\p{M}\p{N}_\s]/gu, ' ')
    .trim()
    .split(/\s+/)
  if (!words.length) return false
  const tail = words.slice(-3).join(' ')
  const last = words[words.length - 1]
  if (/^\d+$/.test(last)) return false
  // Two words, so "song of solomon" and "1 john" are seen whole.
  return Boolean(findBook(last) || findBook(words.slice(-2).join(' ')) || findBook(tail))
}

/** How long a chapter-only reference waits to see if a verse follows it. */
const PENDING_MS = 2_500

/**
 * Words that stop on a chapter, as a reference still being given does: on its
 * number, or on its number and the word that announces the verse.
 *
 * Only a number at the very end used to count. NVIDIA's recogniser settles a
 * paragraph in pieces while the speaker is mid-sentence, and on s08 it settled
 * "Psalm 150 verse" and "Exodus chapter. 14 verse" a second before the verse
 * came. A line that ends on "verse" is the least finished reference there is,
 * and both chapters went up at their first verse, over the verse being named.
 * The words of a range count the same way: "verses 10 to" has not finished.
 */
const OPEN_ENDED = /\b\d{1,3}\s*[.,!?]?(?:\s*(?:chapters?|verses?|versus|to|through|thru|until|and|[-–]))?\s*[.,:!?]?\s*$/i

/**
 * How long, at most, a chapter waits while the speaker is still saying it.
 *
 * The wait above is a guess at how long a verse takes to follow its chapter,
 * and on s08 the speaker took longer: "Matthew chapter 17." settled, and the
 * newest words 2.5 s later were "Twenty Matthew chapter seventeen" — the
 * reference said again, its verse half a second away. The chapter went up at
 * its first verse for that half second. While the newest unsettled words still
 * end on the same chapter, the wait goes on, a pass at a time, up to this.
 * Silence, or anything else said, ends it where it always ended.
 */
const PENDING_SAYING_MS = 6_000
/** How soon a chapter still being said is looked at again: about one pass. */
const PENDING_RECHECK_MS = 500
/** How near the end of a settled line a chapter has to be named to wait for its verse: "Genesis chapter 8, now it says." */
const CHAPTER_TAIL_WORDS = 6

/**
 * How much of a verse's wording the new words must share for it to be the
 * verse being read — the requests layer's bar for the same question.
 */
const READ_ALONG = 0.5

/**
 * How long the paraphrase pass stays shut after the room was last singing.
 *
 * Tier 2 does not match the sentence that has just arrived. It matches a
 * rolling window — the last three paragraphs, up to ninety seconds of them —
 * so asking the director whether the room is singing *now* asks about the
 * wrong words: the lyrics are still in the window long after the app has
 * stopped believing anybody is singing.
 *
 * Both ways of stopping believing were caught on one recorded service. The
 * choir sang "How Great Is Our God" from 2450s to 2611s. At 2521s the app
 * heard "And my heart will sing how praise be to God" and its own follower had
 * not put a slide up for two and a half minutes, so the twenty-second memory
 * behind `singingNow` had long since lapsed. Then at about 2550s the printed
 * times moved the service into the Prayer Session, which clears the follower's
 * place and takes `singingNow` false outright — eleven seconds after the app
 * had put a song slide on the screens. The pass ran over a window still full
 * of that lyric and put "Psalms 47:6" — "Sing praises to God, sing praises" —
 * in front of the congregation, and "Psalms 138:1" twenty seconds later.
 * Nothing had been read: the truth for that morning has Isaiah 49:11 at 2556s
 * and Zechariah 4:7 at 2614s, and no psalm at all.
 *
 * Ninety seconds because that is the window itself — `DETECT_WINDOW_MS` in the
 * transcription service, which is what decides how long a heard paragraph is
 * still handed to this. The guard covers the words it is guarding and not a
 * second more, so a passage the preacher reads after the singing has stopped
 * is still tier 2's to find.
 *
 * The director's own `singingNow` is left exactly as it is. The screens hold
 * verses and notes back on it, and lengthening it there would keep the
 * congregation from a reference the preacher genuinely read half a minute
 * after the last chorus.
 */
const SUNG_WORDS_LINGER_MS = 90_000

export const createDetector = (
  ctx: ServiceContext,
  deliver: (detection: Detection) => void
): Detector => {
  const recent = new Map<string, number>()

  /*
   * Verses raised lately, by chapter, whichever path raised them.
   *
   * preferVerses drops the top of a chapter found in the same breath as one of
   * its verses, but the two paths do not share a breath: on the second GPU run
   * of s14 the unsettled words raised Matthew 19:26, then the settled words of
   * the same stretch named "Matthew 19" on its own, which reads as the
   * chapter's first verse, and Matthew 19:1 went up over the verse being read.
   * A minute and a half, because a preacher coming back to a chapter much
   * later may well mean its top.
   */
  const OPENER_AFTER_VERSE_MS = 90_000
  let versesUp: Array<{ chapter: string; at: number }> = []
  const chapterOf = (ref: string): string => ref.split(':')[0].trim().toLowerCase()
  /*
   * Or of a chapter this one is the front of, a moment ago: "Psalm chapter
   * one", settled on s14 just after Psalm 138:8 went up, is "one three eight"
   * said again and cut, not Psalm 1.
   */
  const CHAPTER_FRONT_MS = 15_000
  const verseOfChapterUp = (detection: Detection): boolean => {
    const chapter = chapterOf(detection.ref)
    const front = /^(.*\D)(\d+)$/.exec(chapter)
    return versesUp.some((v) => {
      const age = Date.now() - v.at
      if (v.chapter === chapter) return age < OPENER_AFTER_VERSE_MS
      if (!front || age >= CHAPTER_FRONT_MS) return false
      const other = /^(.*\D)(\d+)$/.exec(v.chapter)
      return !!other && other[1] === front[1] && other[2].length > front[2].length && other[2].startsWith(front[2])
    })
  }
  /*
   * The passages tier 1 raised lately, with their words, so tier 2 can tell a
   * reading of one of them from another verse that happens to share its words.
   * See where tier 2 asks.
   */
  const READ_AFTER_ANNOUNCED_MS = 90_000
  let announcedTexts: Array<{ ref: string; refs: string[]; text: string; verses: Verse[]; at: number }> = []
  /*
   * The last single verse a speaker cited, so the reading after it can show
   * that the chapter was a slip. See `slipCorrected`.
   */
  const SLIP_MS = 20_000
  /** How many words after a citation are its reading: a verse is read straight after it is named. */
  const SLIP_READING_WORDS = 40
  /*
   * The words after the citation, as the parser reads them. A line holds what
   * was said before the citation too, and twenty seconds of a sermon gather
   * enough of any verse's words: on s07 "2 Kings chapter 7. 2 … a great
   * mountain before the people of the Lord", and the minute of the lepers'
   * story after it, read as 2 Kings 17:2 ("…the kings of Israel that were
   * before him").
   */
  const afterCitation = (text: string, verse: Verse): string => {
    const said = normaliseForDetection(text)
    let end = -1
    for (const m of said.matchAll(new RegExp(`\\b${verse.chapter}:${verse.verse}\\b`, 'g'))) end = (m.index ?? 0) + m[0].length
    return end >= 0 ? said.slice(end) : text
  }
  let lastCited: { verse: Verse; at: number; reading: string } | null = null
  /*
   * Words that cannot, on their own, make a verse more than the reading.
   *
   * A chunk is cut from three paragraphs joined together, so it can carry a
   * word from the sentence beside the reading. On the GPU run of s14 of 11
   * September, "a God from here to there and it will move. Nothing will be
   * impossible" put Luke 1:37 up at 88 while Matthew 17:20 was being read: the
   * "God" was the end of "we have a God that is in the mountain moving
   * business", Matthew 17:20 has no "God" in it, and so the verse looked like
   * it said more than the reading. The names of God are in a sermon's every
   * other sentence and in a great many verses, and say nothing about which
   * verse this is. Left out of the test over 8 follower logs, 24 runs' settled
   * lines and 15 services' captions, they removed that Luke 1:37 and another
   * at 77, and changed nothing else. A verse sharing nothing but a name of God
   * with the words is still one the reading explains.
   */
  const NAMES_OF_GOD = new Set(['god', 'lord', 'jesus', 'christ'])
  /** Whether every telling word the chunk shares with a verse is also the announced passage's: the verse adds nothing the reading does not explain. */
  const explainedBy = (chunk: string, verseText: string, announcedText: string): boolean => {
    const verse = contentTokens(verseText)
    const announced = contentTokens(announcedText)
    const why = [...contentTokens(chunk)].filter((w) => verse.has(w))
    const telling = why.filter((w) => !NAMES_OF_GOD.has(w))
    return why.length > 0 && telling.every((w) => announced.has(w))
  }
  const onDetection = (detection: Detection): void => {
    if (detection.kind === 'direct' && !isChapterOpener(detection)) versesRaised += 1
    if (!isChapterOpener(detection)) {
      const now = Date.now()
      versesUp = [
        ...versesUp.filter((v) => now - v.at < OPENER_AFTER_VERSE_MS),
        { chapter: chapterOf(detection.ref), at: now }
      ].slice(-12)
    }
    if (detection.kind === 'direct') {
      const now = Date.now()
      announcedTexts = [
        ...announcedTexts.filter((a) => now - a.at < READ_AFTER_ANNOUNCED_MS && a.ref !== detection.ref),
        {
          ref: detection.ref,
          refs: detection.verses.map((v) => v.ref),
          text: detection.verses.map((v) => v.text).join(' '),
          verses: detection.verses,
          at: now
        }
      ].slice(-12)
      /*
       * The same verse raised again inside the slip window is the citation it
       * already is, not a new one, and its reading runs on from the first. On
       * 14 Jun (verse audit, 8 Dec night) "A love that reflects 1 John 4:18. No
       * fear in love" was a long paragraph; its unsettled words raised 4:18
       * again eighteen seconds on, the reading started over from "and gray
       * together baby ... who love and serve the Lord ... with all of my love",
       * and that put 1 John 4:8 ("God is love") up as the verse the citation
       * was a slip for.
       */
      const first = detection.verses[0]
      const again = lastCited !== null && first !== undefined && lastCited.verse.ref === first.ref && now - lastCited.at < SLIP_MS
      if (first && detection.verses.length === 1 && !isChapterOpener(detection) && !again) lastCited = { verse: first, at: now, reading: '' }
    }
    deliver(detection)
  }

  /**
   * The verse a cited chapter was a slip for, once the reading says so.
   *
   * On s08 the preacher announced Luke 17:11-19, and eighteen seconds later
   * said "In Luke 11 19, the Bible says, Jesus said, thy faith has made thee
   * whole" — 17:19, with the chapter misspoken. Luke 11:19 went up as said and
   * stayed for over a minute, while the passage he was reading could not come
   * back: the app had put it up itself not two minutes before.
   *
   * What the words alone cannot settle, the reading can. Only the shape of
   * that slip: a single verse cited in the last twenty seconds whose own words
   * are not what is being read, a passage of the same book announced in the
   * last ninety seconds holding a verse of the same number, and the words
   * arriving now reading that verse — half its wording or more, the bar the
   * reading of an announced passage has to clear (READ_ALONG). The chapter
   * number is never guessed at; the reading has to name the verse.
   */
  /*
   * Whether the words read are this verse: half its wording, and told by
   * words of its own and not the pulpit's (see `tells`). On s08 "Zechariah
   * chapter 4 verse 7 … The word of the Lord came" read as Zechariah 7:4 ("Then
   * came the word of the LORD of hosts unto me") on "word", "Lord" and "came"
   * before the preacher reached "O great mountain"; told by stock words alone,
   * it is not a reading of anything.
   */
  const readsAs = (words: string, verse: Verse): boolean =>
    overlapScore(words, verse.text) >= READ_ALONG && tells(words, verse.text)
  const slipCorrected = (): Detection[] => {
    const cited = lastCited
    if (!cited || Date.now() - cited.at > SLIP_MS || !cited.reading.trim()) return []
    // Without the citations or the books named in it: "2 Kings" is not the word "kings" read out of 2 Kings 17:2.
    const words = withoutCitations(cited.reading)
      .replace(BOOK_NAMES, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, SLIP_READING_WORDS)
      .join(' ')
    if (overlapScore(words, cited.verse.text) > 0) return []
    for (const a of announcedTexts) {
      if (Date.now() - a.at >= READ_AFTER_ANNOUNCED_MS) continue
      const meant = a.verses.find(
        (v) => v.bookIndex === cited.verse.bookIndex && v.verse === cited.verse.verse && v.chapter !== cited.verse.chapter
      )
      if (!meant || !readsAs(words, meant)) continue
      lastCited = null
      return [build('direct', meant.ref, [meant], 100, words)]
    }
    /*
     * Or a number misheard: the recogniser drops, adds or swaps a digit.
     *
     * On the s12 re-play of 2 October the engine wrote "Psalm 19, verse 11
     * said, I have hidden your word in my heart. That I may not sin against
     * you" — Psalm 119:11, read near word for word, with a digit lost. Psalm
     * 19:11 went up, faithful to the words and wrong. The same test as above,
     * over the verses one digit away: the chapter or the verse with a digit
     * dropped, added or two swapped, or the two numbers the other way round.
     * Exactly one of them has to be what is being read.
     *
     * Over 55 follower logs, slips and digits together raised ten verses:
     * Luke 17:19 for "Luke 11 19" on two engines' s08, Romans 10:9 for
     * "Romans 10 19 says, that if thou shalt confess" on six runs of s14, 1
     * Corinthians 2:12 on s12, Psalm 119:11 on the s12 re-play — each the verse
     * being read, and no citation the speaker went on to read was replaced.
     * The truth for s14 records the 10:19 that was said, so the ruler counts
     * its 10:9 wrong.
     */
    const bible = ctx.services.bible
    if (!bible) return []
    const book =
      (Number.isInteger(cited.verse.bookIndex) ? bookByIndex(cited.verse.bookIndex) : undefined) ??
      (typeof cited.verse.book === 'string' ? findBook(cited.verse.book) : undefined)
    if (!book || !Number.isInteger(cited.verse.chapter) || !Number.isInteger(cited.verse.verse)) return []
    /*
     * And, for a verse its chapter does not have (see citedPastTheEnd), a digit
     * heard as another: one of the numbers is wrong for certain then, and "61"
     * for 60 is one way it is wrong (8 Dec verse audit: Psalm 61:11 for 60:11).
     * Only there: a verse that exists keeps the edits measured above.
     */
    const past = cited.verse.text === ''
    const places: Array<[number, number]> = [
      ...digitEdits(cited.verse.chapter).map((c): [number, number] => [c, cited.verse.verse]),
      ...digitEdits(cited.verse.verse).map((v): [number, number] => [cited.verse.chapter, v]),
      [cited.verse.verse, cited.verse.chapter],
      ...(past ? digitsHeardAsOthers(cited.verse.chapter).map((c): [number, number] => [c, cited.verse.verse]) : []),
      ...(past ? digitsHeardAsOthers(cited.verse.verse).map((v): [number, number] => [cited.verse.chapter, v]) : [])
    ]
    const read: Verse[] = []
    const tried = new Set<string>()
    for (const [chapter, verse] of places) {
      if (chapter < 1 || chapter > book.chapters || verse < 1 || verse > verseCount(book.index, chapter)) continue
      const key = `${chapter}:${verse}`
      if (tried.has(key) || (chapter === cited.verse.chapter && verse === cited.verse.verse)) continue
      tried.add(key)
      let found: Verse[] = []
      try {
        found = bible.verses(translation(), { book: book.name, bookIndex: book.index, chapter, verse })
      } catch {
        found = []
      }
      const v = found[0]
      if (v && readsAs(words, v)) read.push(v)
    }
    if (read.length !== 1) return []
    lastCited = null
    return [build('direct', read[0].ref, read, 100, words)]
  }
  /**
   * A single verse these words cite past the end of its chapter, as said: the
   * citation the reading after it places (see slipCorrected), with no words
   * of its own. Null where there is none.
   *
   * On 8 Dec (verse audit) "the book of Jeremiah chapter 11 and verse 29" was
   * Jeremiah 29:11, read straight after it ("I know the thoughts I have for
   * you … to give you an expected end"), and "Psalm 61, verse 11 and 12" was
   * Psalm 60:11 ("give us help from trouble"). A verse the chapter does not
   * have is dropped as misheard (VerseRef.pastTheEnd), so nothing went up for
   * either while the church read them.
   */
  const citedPastTheEnd = (text: string): Verse | null => {
    const bible = ctx.services.bible
    if (!bible) return null
    const said = normaliseForDetection(text)
    let refs: VerseRef[] = []
    try {
      refs = bible.parse(said)
    } catch {
      return null
    }
    for (const r of refs) {
      if (!r.pastTheEnd || r.endChapter !== undefined) continue
      const book = (Number.isInteger(r.bookIndex) ? bookByIndex(r.bookIndex as number) : undefined) ?? findBook(r.book)
      if (!book) continue
      const verse = Number(new RegExp(String.raw`\b${r.chapter}\s*:\s*(\d{1,3})\b`).exec(said)?.[1])
      if (!(verse > verseCount(book.index, r.chapter))) continue
      return { ref: `${book.name} ${r.chapter}:${verse}`, book: book.name, bookIndex: book.index, chapter: r.chapter, verse, text: '', translation: translation() }
    }
    return null
  }
  /** Arrivals: what each line added to the one before it. */
  let window: string[] = []
  /** The last line whole, to tell what the next one adds. */
  let lastLine = ''
  /** What the last line read, for the unsettled words that go on from it (see the end of onProvisionalLine). */
  let lastLineRefs = new Set<string>()
  /** A reference as a line read it: verse 1 said outright is not the chapter held for its verse, though both are "Ezekiel 37:1". */
  const readAs = (d: Detection): string => `${d.ref}|${isChapterOpener(d) && d.chapterOpening !== false ? 'opening' : 'verse'}`
  /** The last provisional line, what it named and when, for the same question there. */
  let lastProvisional: { line: string; found: Detection[]; at: number } = { line: '', found: [], at: 0 }
  /**
   * References raised from unsettled words, until those words settle.
   *
   * The settled reading of a paragraph can arrive well after the echo guard
   * has forgotten the verse it raised — a long paragraph settles as a whole,
   * thirteen seconds later on a replay of s14 — and it named the verse again:
   * Jeremiah 33:3 went up at 3:24 and again at 3:37, over whatever followed.
   */
  const awaitingSettle = new Map<string, number>()
  /** A reference the unsettled words raised lately, in full, of which this is the copy with units lost (see unitsLost). */
  const unitsLostFromUnsettled = (ref: string): boolean => {
    const key = dedupeKey(ref)
    for (const [heard, at] of awaitingSettle) if (Date.now() - at < SETTLE_MS && unitsLost(key, heard)) return true
    return false
  }
  /**
   * Psalms over a hundred the unsettled words gave a digit at a time, and when.
   *
   * On 8 Dec the unsettled words were "turn to Psalm one three six" and the
   * settled ones wrote "Psalm 13:6", which went up and stayed on the screens
   * for two minutes; the preacher said "Psalm 136" again twenty seconds later
   * and read it. The settled words' chapter and verse, read as the digits they
   * are, are the psalm the unsettled words made of them, and go up as that
   * chapter's opening.
   */
  const psalmsByDigits = new Map<number, number>()
  const PSALM_DIGITS = /\bpsalms?\s+(?:chapter\s+)?one\s+(one|two|three|four|five)\s+(zero|one|two|three|four|five|six|seven|eight|nine)\b/gi
  const hearPsalmDigits = (line: string): void => {
    for (const m of line.matchAll(PSALM_DIGITS)) {
      const chapter = 100 + 10 * (ONES[(m[1] ?? '').toLowerCase()] ?? 0) + (ONES[(m[2] ?? '').toLowerCase()] ?? 0)
      if (chapter <= 150) psalmsByDigits.set(chapter, Date.now())
    }
  }
  const asPsalmByDigits = (detection: Detection): Detection | null => {
    const first = detection.verses[0]
    const bible = ctx.services.bible
    if (!bible || !first || detection.verses.length !== 1 || !psalmsByDigits.size) return null
    const psalms = findBook('Psalms')
    if (!psalms || first.bookIndex !== psalms.index) return null
    const chapter = Number(`${first.chapter}${first.verse}`)
    const at = psalmsByDigits.get(chapter)
    if (at === undefined || Date.now() - at > SETTLE_MS) return null
    const ref: VerseRef = { book: psalms.name, bookIndex: psalms.index, chapter, verse: 1 }
    let verses: Verse[] = []
    try {
      verses = bible.verses(translation(), ref)
    } catch {
      return null
    }
    return verses.length ? { ...build('direct', formatRef(ref), verses, 100, detection.sourceText), chapterOpening: true } : null
  }
  /**
   * The chapter the words gave first, when words a moment later give the same
   * verse of the same book in a chapter that sounds like it.
   *
   * On 8 Dec (verse audit) the unsettled words heard "Isaiah sixty verse one"
   * and the settled ones wrote "Isaiah 16, verse 1", which stayed up two
   * minutes; "Genesis forty nine verse twenty five" was followed by "Twenty
   * nine, twenty five to twenty six", and 29:25-26 stood 44 seconds where
   * 49:25-26 was read. Every such pair in the fourteen services had the first
   * one right. A teen for its tens, or another tens before the same units,
   * inside twenty seconds and with no "sorry" or "I mean" in the words, is
   * the chapter heard first.
   */
  const CHAPTER_KEPT_MS = 20_000
  const CORRECTED_WORDS = new RegExp(String.raw`\b${CORRECTION}`, 'i')
  const soundsLike = (a: number, b: number): boolean =>
    (a >= 13 && a <= 19 && b === (a - 10) * 10) ||
    (b >= 13 && b <= 19 && a === (b - 10) * 10) ||
    (a > 20 && a < 100 && b > 20 && b < 100 && a % 10 === b % 10 && a % 10 !== 0)
  const chapterHeardFirst = (detection: Detection, words: string): Detection | null => {
    const first = detection.verses[0]
    const last = detection.verses[detection.verses.length - 1]
    const bible = ctx.services.bible
    if (detection.kind !== 'direct' || !bible || !first || !last || last.chapter !== first.chapter || CORRECTED_WORDS.test(words)) return null
    const mine = REF_PARTS.exec(dedupeKey(detection.ref))
    if (!mine) return null
    const now = Date.now()
    for (const [key, at] of raisedAt) {
      if (now - at > CHAPTER_KEPT_MS) continue
      const was = REF_PARTS.exec(key)
      if (!was || was[1] !== mine[1] || was[3] !== mine[3] || !soundsLike(Number(was[2]), Number(mine[2]))) continue
      const ref: VerseRef = { book: first.book, bookIndex: first.bookIndex, chapter: Number(was[2]), verse: first.verse }
      if (last.verse !== first.verse) ref.endVerse = last.verse
      let verses: Verse[] = []
      try {
        verses = bible.verses(translation(), ref)
      } catch {
        return null
      }
      if (verses.length !== detection.verses.length) return null
      return build('direct', formatRef(ref), verses, detection.confidence, detection.sourceText)
    }
    return null
  }
  /**
   * Citations whose chapter and verse were heard and whose book was not.
   *
   * On 27 Sep the preacher put Genesis 33:7 up, then said "No — Deuteronomy
   * 33 verse 7", and it arrived as "No, did not Ditalomita 3 verse 7". No
   * repair can take that word to Deuteronomy without taking half the sermon
   * with it, and the chapter lost a digit on the way. But he then read the
   * verse — "he said to Judah … Lord, hear the voice of Judah" — and the
   * reading is what names it: of every verse 7 in a chapter carrying a 3 in a
   * book that sounds like "Ditalomita", only Deuteronomy 33:7 says that.
   *
   * So each one keeps its candidates and the words said since, and the first
   * candidate the reading clearly matches goes up as the citation it was.
   * The paraphrase matcher found the same verse a minute later at 75 — which
   * is under the bar for the screens, and would have needed it to be on.
   */
  /*
   * And two more that only the reading can confirm (8 Dec audit), each with
   * the one verse it can be: a chapter held for the operator whose first verse
   * is then read ("in that Psalm 136. He said, oh, give thanks unto the Lord"),
   * and a citation with no book whose chapter only Psalms has ("114 verse 4
   * says, The mountains…", "103, verse 1 and 2 says, Blessed…"). `passage` is
   * what goes up when it is: the range named, where one was.
   */
  let heardCitations: Array<{ at: number; candidates: Verse[]; reading: string; passage?: Detection; opening?: boolean; seq?: number }> = []
  /** Chapters held as openings lately, so their first verse may still go up once it is read. */
  const openingsHeld = new Map<string, number>()
  /**
   * While the reading of a held chapter's first verse is going up: only that
   * may pass the echo of the opening. Not anything else with the chapter's
   * first verse in it, such as the same chapter waiting for its verse and let
   * go after the line ("Number twenty-five" and then "In Numbers chapter 25,
   * the people sinned against God" put Numbers 25:1 up, 8 Dec).
   */
  let confirmingOpening = false
  /** A chapter held for the operator: its first verse goes up once that verse is read (see heardCitations). */
  /** Or that first verse said outright, "from the first verse": the verse now, not the held chapter's echo (see verseAfterChapter). */
  const saidOutright = (detection: Detection): boolean => {
    const heldAt = openingsHeld.get(dedupeKey(detection.ref))
    return detection.chapterOpening === false && heldAt !== undefined && Date.now() - heldAt < HEARD_CITATION_MS
  }
  /** What chapterHeardFirst or asPsalmByDigits made of a detection, still said outright if it was. */
  const keepOutright = (said: Detection, detection: Detection): Detection =>
    said.chapterOpening === false && detection.chapterOpening !== false ? { ...detection, chapterOpening: false } : detection
  const armOpening = (detection: Detection): void => {
    const first = detection.verses[0]
    if (!detection.chapterOpening || !first) return
    const now = Date.now()
    for (const [held, at] of openingsHeld) if (now - at >= HEARD_CITATION_MS) openingsHeld.delete(held)
    openingsHeld.set(dedupeKey(detection.ref), now)
    heardCitations.push({ at: now, candidates: [first], reading: '', opening: true, seq: versesRaised })
  }
  /** When each unreadable citation was last taken up, by its words and numbers. */
  const citationsHeard = new Map<string, number>()
  let generation = 0
  let queue: Promise<void> = Promise.resolve()
  /*
   * A chapter-only reference that arrived at the end of a window.
   *
   * "Turn to Judges four, verse one" is cut by the recogniser into "Judges 4."
   * and "1.", and the first half on its own is a valid reference — to the
   * whole chapter. Emitting it immediately puts twenty-four verses on the
   * screen and the verse that was actually asked for nowhere, so it waits to
   * see whether the next window finishes the sentence.
   */
  let pending: {
    detections: Detection[]
    line: string
    /** When the words that named it settled. */
    since: number
    /** `versesRaised` when it began to wait. */
    seq: number
    /** The emit of the line that named it, so it carries that line's heardAt. */
    emit: (found: Detection[]) => void
  } | null = null
  /*
   * How many verses have been raised, so a chapter still waiting can tell that
   * a verse went up after it was named.
   *
   * A chapter held back and then let go goes up after whatever was raised
   * while it waited, and takes the screens from it. On s12 "Psalm 11." waited,
   * "119, verse 11" was read two seconds later as Psalm 119:11, and letting
   * the chapter go after that would have put Psalm 11:1 over the verse the
   * speaker had corrected himself to. The screens have moved past a chapter
   * once a verse has gone up after it, so it is dropped.
   */
  let versesRaised = 0
  let pendingTimer: NodeJS.Timeout | null = null
  /**
   * A verse the settled words ended on, held for the words after it (see
   * onFinalLine): the number may be the front of the one said next.
   */
  let tailHeld: { detections: Detection[]; line: string; seq: number; emit: (found: Detection[]) => void; overtaken?: boolean } | null = null
  let tailTimer: NodeJS.Timeout | null = null
  /** The number the newest provisional words ended on, if they did (see onFinalLine). */
  let endedOn: string | undefined
  /** Lets the held verse go (`send`, unless a verse went up meanwhile, which put it right) or drops it. */
  const releaseTail = (send: boolean): void => {
    if (tailTimer) clearTimeout(tailTimer)
    tailTimer = null
    const held = tailHeld
    tailHeld = null
    if (send && held && versesRaised === held.seq) held.emit(held.overtaken ? held.detections.map((d) => ({ ...d, overtaken: true })) : held.detections)
  }
  /** A verse whose tens may still be growing, let go if no update follows (see onProvisionalLine). */
  let unfinishedTimer: NodeJS.Timeout | null = null
  /**
   * The chapter last named out loud, so a bare verse can be placed in it.
   *
   * Preaching walks through a passage: the book and chapter are given once and
   * everything after that is "verse five", "verse six", "and the next verse".
   * Every one of those was thrown away, because on its own it names nothing.
   */
  let anchor: { book: string; bookIndex: number; chapter: number; at: number } | null = null

  /**
   * References that parsed but whose words could not be fetched.
   *
   * A reference with no verse text behind it used to be dropped where it was
   * found, silently and for good. That is the wrong response to the one thing
   * that actually goes wrong here: the bible is loaded in the background so
   * the window can open, and until it is, every lookup comes back empty.
   * Measured on a recorded service, the first several minutes of a sermon were
   * parsed correctly and thrown away — "Genesis 1 verse 1" reached the
   * detector twice, was understood, and vanished, with no error anywhere and
   * nothing on the screens to say so.
   *
   * So a reference that cannot be resolved is kept and tried again on the next
   * line. The words arrive late rather than not at all, which is what an
   * operator would do.
   */
  let unresolved: Array<{ ref: VerseRef; label: string; text: string; at: number }> = []
  /** How long an unresolved reference is worth carrying. */
  const RESOLVE_WINDOW_MS = 90_000

  /** When the director last said the room was singing, as a line came in. */
  let sungAt = -Infinity

  /**
   * Whether the room is singing, as the director sees it.
   *
   * A church running without the service director, or with it stopped, has no
   * answer to give and the guess stands on its own merits.
   */
  const roomIsSinging = (): boolean => {
    try {
      return ctx.services.director?.state().singingNow === true
    } catch {
      return false
    }
  }

  /*
   * The echo guard, kept apart for what was said and what was only
   * recognised.
   *
   * A reference the preacher says outranks a resemblance the app noticed,
   * and the resemblance often comes first: on s14 of 2 October the
   * announcements read "The fruit of the righteous is a tree of life … he
   * that winneth souls is wise. Proverbs 11:30", tier 2 raised the verse at
   * 3179 s under the auto-live bar, and eight seconds later the citation
   * itself was thrown away as its echo, so Proverbs 11:30 never went up. A
   * citation is silenced only by a citation; a paraphrase by either.
   */
  const recentParaphrases = new Map<string, number>()
  const within = (memory: Map<string, number>, ref: string): boolean => {
    const at = memory.get(dedupeKey(ref))
    return at !== undefined && Date.now() - at < RECENT_MS
  }
  const seen = (ref: string): boolean => within(recent, ref)
  const seenAsParaphrase = (ref: string): boolean => within(recent, ref) || within(recentParaphrases, ref)

  const keep = (memory: Map<string, number>, ref: string): void => {
    memory.set(dedupeKey(ref), Date.now())
    if (memory.size > RECENT_LIMIT) {
      // Oldest first; Map keeps insertion order and every write is a re-insert.
      for (const key of memory.keys()) {
        memory.delete(key)
        if (memory.size <= RECENT_LIMIT) break
      }
    }
  }
  /*
   * The order references were raised in, for `revisedAway`.
   */
  let raisedLast: { key: string; chapter: string; at: number } | null = null
  const raisedAt = new Map<string, number>()
  const returned = new Set<string>()
  const chapterKey = (ref: string): string => dedupeKey(ref).split(':')[0] ?? ''
  const remember = (ref: string): void => {
    keep(recent, ref)
    const key = dedupeKey(ref)
    raisedLast = { key, chapter: chapterKey(ref), at: Date.now() }
    raisedAt.set(key, raisedLast.at)
    if (raisedAt.size > RECENT_LIMIT) raisedAt.delete(raisedAt.keys().next().value as string)
  }
  /**
   * A verse raised in the last minute whose chapter and verse these are,
   * under another book's name.
   *
   * The stream mishears a book more often than its numbers. On s01 (13 Dec)
   * the preacher said "Song of Solomon chapter three verse one" again
   * seventeen seconds after it went up, the unsettled words heard "Psalms one
   * chapter three verse one", and Psalm 3:1 went up over it. The settled words
   * had the book right, but theirs was the verse raised moments before, so
   * nothing put it back, and Psalm 3:1 stood for two minutes. Such a verse is
   * left to the settled words, which hear the book better; a second book with
   * the same numbers (John 3:16, then 1 John 3:16) goes up when they settle.
   */
  const underAnotherName = (ref: string): boolean => {
    const parts = REF_PARTS.exec(dedupeKey(ref))
    if (!parts) return false
    const now = Date.now()
    for (const [key, at] of raisedAt) {
      if (now - at > SAME_NUMBERS_MS) continue
      const other = REF_PARTS.exec(key)
      if (other && other[1] !== parts[1] && other[2] === parts[2] && other[3] === parts[3]) return true
    }
    return false
  }
  /**
   * A verse that another verse of its chapter replaced within seconds, said
   * again: its number was being revised, not the sermon moving on.
   *
   * On 29 Nov the preacher said "Psalm eighteen from verse four. Psalm 18 from
   * verse 44." The unsettled words heard "verse forty four" and raised 18:44;
   * the settled words a second later read "verse four" and raised 18:4; and
   * when he said 44 again the echo guard held it as the verse just raised. The
   * screens kept 18:4 while the church read 18:44. Once per verse, so two
   * readings of one number cannot take turns.
   */
  const REVISED_MS = 5_000
  const revisedAway = (ref: string): boolean => {
    const key = dedupeKey(ref)
    const mine = raisedAt.get(key)
    const last = raisedLast
    if (mine === undefined || !last || last.key === key || returned.has(key)) return false
    if (last.chapter !== chapterKey(ref) || last.at - mine > REVISED_MS) return false
    returned.add(key)
    // And the verse it displaces cannot come back the same way: one return per wobble.
    returned.add(last.key)
    return true
  }

  /**
   * The verse raised lately whose numbers a citation with an unreadable book
   * may be correcting the book of (see readHeardCitations): the same verse,
   * and a chapter carrying the digits heard, since "thirty three" can come
   * out as "3".
   */
  const CORRECTING_MS = 60_000
  const verseCorrected = (chapter: number, verse: number): { bookIndex: number; chapter: number } | null => {
    const now = Date.now()
    let best: { bookIndex: number; chapter: number; at: number } | null = null
    for (const [key, at] of raisedAt) {
      if (now - at > CORRECTING_MS) continue
      const was = REF_PARTS.exec(key)
      const book = was ? findBook(was[1] ?? '') : undefined
      if (!was || !book || Number(was[3]) !== verse || !String(was[2]).includes(String(chapter))) continue
      if (!best || at > best.at) best = { bookIndex: book.index, chapter: Number(was[2]), at }
    }
    return best
  }
  /** Raised a moment ago, so not to be raised again (see `revisedAway` for the one exception). */
  /*
   * And the first verse of a passage just raised, said again on its own: the
   * same words settling. On 8 Dec (verse audit) "In Psalm 146, verses 7 to 8"
   * went up as the passage, the reading moved on to verse 8, and the settled
   * words' "Psalms 146:7" took the screens back to verse 7 for five seconds.
   */
  const opensPassageSeen = (ref: string): boolean => {
    const key = dedupeKey(ref)
    const now = Date.now()
    for (const [was, at] of recent) {
      if (now - at >= RECENT_MS) continue
      const parts = REF_PARTS.exec(was)
      if (parts?.[4] !== undefined && `${parts[1]} ${parts[2]}:${parts[3]}` === key) return true
    }
    return false
  }
  const echo = (ref: string): boolean => (seen(ref) || opensPassageSeen(ref)) && !revisedAway(ref)
  const rememberParaphrase = (ref: string): void => keep(recentParaphrases, ref)

  const translation = (): string => ctx.settings().bible.defaultTranslation || 'KJV'

  const build = (
    kind: Detection['kind'],
    ref: string,
    verses: Verse[],
    confidence: number,
    sourceText: string
  ): Detection => ({
    id: makeId(),
    kind,
    ref,
    verses,
    confidence: Math.max(0, Math.min(100, Math.round(confidence))),
    sourceText,
    at: Date.now(),
    starred: false,
    read: false,
    wentLive: false
  })

  /** Tier 1 — synchronous reference parse. Never touches the network. */
  /**
   * Whether a reference is a whole chapter rather than a passage inside one.
   *
   * "Judges four" parses to all of Judges 4, and so does an explicit "Judges
   * 4:1-24" — both are collapsed, because neither fits on a screen. "Romans
   * 8:28-30" is a passage somebody asked for and is left alone, so the test is
   * that it starts at the first verse and there is nothing after its last.
   */
  /*
   * Whole chapters too: "The book of Numbers | Thirteen to fourteen … we will
   * not go through it" (8 Dec audit) put Numbers 13:1-14:45 on the screens for
   * two minutes. Chapters named are a place to start, as one chapter is.
   */
  const coversWholeChapter = (ref: VerseRef): boolean => {
    const bible = ctx.services.bible
    if (!bible) return false
    if (ref.verse !== 1 || ref.endVerse === undefined) return false
    if (ref.endChapter !== undefined && ref.endChapter < ref.chapter) return false
    const lastChapter = ref.endChapter ?? ref.chapter
    if (lastChapter === ref.chapter && ref.endVerse <= 1) return false
    try {
      const past = bible.verses(translation(), {
        ...ref,
        chapter: lastChapter,
        verse: ref.endVerse + 1,
        endVerse: undefined,
        endChapter: undefined
      })
      return past.length === 0
    } catch {
      return false
    }
  }

  /**
   * A verse given with no book, placed in the chapter last named.
   *
   * "And if we go to verse five of that same chapter" is a reference, and the
   * only thing missing from it is what the speaker had already said. Guarded
   * three ways: the line must name no book of its own, the chapter must have
   * been given recently, and the verse must exist in it.
   */
  /**
   * "In chapter 25. Verse 1" in a sermon comparing two chapters of one book.
   *
   * On 8 Dec (verse audit) the preacher set 2 Chronicles 25 beside 2
   * Chronicles 29 — "Second Chronicles, the twenty-fifth chapter … with Second
   * Chronicles 29" — and then went between them by chapter alone: "The Bible
   * says in chapter 25. Verse 1", "And if you go to verse 2 | In chapter 25".
   * A chapter named here carries nothing (see carriedVerse), so 29:1-2 stayed
   * up through 25:1, and "verse 2" was read in 29. A chapter given with its
   * verse and no book is the book in hand's when that book and chapter were
   * named together lately; and "in chapter 25" straight after a verse carried
   * puts that verse in it.
   */
  const CHAPTERS_NAMED_MS = 10 * 60_000
  /*
   * How lately a chapter has to have been named for a paraphrase of one of its
   * verses to be the passage in hand (see Detection.outsidePassage). Over 19
   * services checked by hand (8 Dec night) the paraphrases that were being read
   * came 10 to 116 s after their chapter was named, and of the 60 that nobody
   * had asked for, one did.
   */
  const PASSAGE_IN_HAND_MS = 120_000
  /**
   * Each chapter said aloud in the settled words with a book named in the few
   * words before it, whether or not the reference could be read: "Zachariah
   * from chap chapter four from the sixth verse" (2 Aug) names Zechariah 4 to
   * anyone listening, and the parser finds nothing in it. For the passage in
   * hand (see Detection.outsidePassage) and the chapter a bare verse belongs
   * to (see carriedVerse).
   */
  let chaptersSaid: Array<{ bookIndex: number; chapter: number; at: number }> = []
  const CHAPTER_SAID_WORDS = 4
  const noteChaptersSaid = (text: string): void => {
    const now = Date.now()
    chaptersSaid = chaptersSaid.filter((c) => now - c.at < CHAPTERS_NAMED_MS)
    const said = normaliseNumberWords(text)
    for (const m of said.matchAll(/\bchapters?\s+(\d{1,3})\b/gi)) {
      const words = said.slice(0, m.index ?? 0).split(/\s+/).filter(Boolean).slice(-CHAPTER_SAID_WORDS)
      let book: ReturnType<typeof findBook> = undefined
      for (let k = words.length - 1; k >= 0 && !book; k -= 1) {
        const word = (words[k] ?? '').replace(/[^A-Za-z]/g, '')
        const numbered = k > 0 ? `${words[k - 1]} ${word}` : ''
        const found = (numbered && findBook(numbered)) || (word.length >= 3 && !AMBIGUOUS_ALIASES.has(normaliseBookKey(word)) ? findBook(word) : undefined)
        if (found) book = found
      }
      const chapter = Number(m[1])
      if (book && chapter >= 1 && chapter <= book.chapters) chaptersSaid.push({ bookIndex: book.index, chapter, at: now })
    }
  }
  const chaptersNamed = new Map<string, number>()
  const noteChapters = (detection: Detection): void => {
    const now = Date.now()
    for (const v of detection.verses) chaptersNamed.set(`${v.bookIndex}|${v.chapter}`, now)
    for (const [key, at] of chaptersNamed) if (now - at > CHAPTERS_NAMED_MS) chaptersNamed.delete(key)
  }
  let lastCarried: { bookIndex: number; verse: number; endVerse?: number; at: number } | null = null
  const CARRY_PLACED_MS = 15_000
  const CHAPTER_THEN_VERSE = /\bchapters?\s+(\d{1,3})\s*[,.;]?\s*(?:and\s+|in\s+)?(?:verses?|versus)\s+(\d{1,3})(?:\s*(?:-|–|to|and)\s*(\d{1,3}))?/i
  // "Verse 2 in chapter 29", "verse 2 of chapter 29", and "the verse, 2 of 29".
  // The chapter may still be in words: the number pass reads "of twenty nine" as no reference's.
  // And "verse 22 of that same chapter 28" (21 Jun, verse audit, 8 Dec night): held as a quotation, six minutes after Genesis 28 was named.
  const VERSE_IN_CHAPTER = new RegExp(
    String.raw`\b(?:verses?|versus)\s*,?\s+(\d{1,3})\s*[,.;]?\s*(?:in\s+chapters?|of(?:\s+(?:that|the|this))?(?:\s+same)?(?:\s+chapters?)?)\s+(${NUMBER_RUN})`,
    'i'
  )
  const CHAPTER_ALONE = new RegExp(String.raw`^${APART}*(?:and\s+)?(?:in\s+)?chapters?\s+(\d{1,3})\b(?!\s*[,.;]?\s*(?:and\s+|in\s+)?(?:verses?|versus)\b)`, 'iu')
  const chapterNamedAgain = (text: string, lead = ''): Detection[] => {
    const bible = ctx.services.bible
    const held = anchor
    if (!bible || !held || Date.now() - held.at > CHAPTERS_NAMED_MS) return []
    // "Verse 4, I mean, verse 14" is verse 14 (see correctedCitations).
    const normalised = correctedCitations(normaliseNumberWords(text))
    if (namesAnyBook(normalised)) return []
    let chapter: number
    let verse: number
    let endVerse: number | undefined
    /*
     * Or the chapter closing the words before these, its verse opening them:
     * "The Bible says in chapter 25." settled, and the next words were "Verse
     * one he said" (8 Dec verse audit).
     */
    const before = lead ? correctedCitations(normaliseNumberWords(lead)) : ''
    const across = before && !namesAnyBook(before) && /\bchapters?\s+\d{1,3}\s*[,.;]?\s*$/i.test(before) ? CHAPTER_THEN_VERSE.exec(`${before} ${normalised}`) : null
    const given = CHAPTER_THEN_VERSE.exec(normalised) ?? (across && across.index < before.length ? across : null)
    const after = VERSE_IN_CHAPTER.exec(normalised)
    const alone = CHAPTER_ALONE.exec(normalised)
    if (given) {
      chapter = Number(given[1])
      verse = Number(given[2])
      endVerse = given[3] === undefined ? undefined : Number(given[3])
    } else if (after) {
      chapter = spokenNumber(after[2] ?? '')
      verse = Number(after[1])
    } else if (alone && lastCarried && lastCarried.bookIndex === held.bookIndex && Date.now() - lastCarried.at < CARRY_PLACED_MS) {
      chapter = Number(alone[1])
      verse = lastCarried.verse
      endVerse = lastCarried.endVerse
    } else return []
    const named = chaptersNamed.get(`${held.bookIndex}|${chapter}`)
    if (named === undefined || Date.now() - named > CHAPTERS_NAMED_MS) return []
    const count = verseCount(held.bookIndex, chapter)
    if (!(verse >= 1 && verse <= count)) return []
    if (endVerse !== undefined && !(endVerse > verse && endVerse <= count)) endVerse = undefined
    const ref: VerseRef = { book: held.book, bookIndex: held.bookIndex, chapter, verse }
    if (endVerse !== undefined) ref.endVerse = endVerse
    let verses: Verse[] = []
    try {
      verses = bible.verses(translation(), ref)
    } catch {
      return []
    }
    // A verse said outright, so not the top of its chapter even when it is verse 1 (see versesUp).
    return verses.length ? [{ ...build('direct', formatRef(ref), verses, 100, text), chapterOpening: false }] : []
  }

  /**
   * `moved`: only a verse the second number takes to another chapter (see below), as the unsettled words read it.
   * `earlier`: the words before these, a sentence or so (see the chapter named just before, below).
   */
  const carriedVerse = (text: string, lead = '', moved = false, earlier = lead): Detection[] => {
    const bible = ctx.services.bible
    const held = anchor
    if (!bible || !held) return []
    if (Date.now() - held.at > ANCHOR_MS) return []

    // "Verse 4, I mean, verse 14" is verse 14 (see correctedCitations).
    const normalised = correctedCitations(normaliseNumberWords(text))
    // A book of its own means this is not a continuation. "The psalm", with one in hand, is that one and no other.
    const named = held.bookIndex === PSALMS ? normalised.replace(THE_PSALM, ' ') : normalised
    for (const word of named.toLowerCase().split(/[^\p{L}\p{M}]+/u)) {
      if (BOOK_WORDS.has(word)) return []
    }
    const match = VERSE_NAMED.exec(normalised)
    if (!match) return []

    const verse = Number(match[1])
    const endVerse = match[2] ? Number(match[2]) : undefined
    // Nor a range that runs backwards (see VerseRef.backwards).
    if (!Number.isFinite(verse) || verse < 1 || (endVerse !== undefined && endVerse < verse)) return []

    /*
     * A chapter named here means the speaker has moved, so nothing is carried.
     *
     * What this exists for is walking a passage — "verse five", "now verse
     * six" — where the book and chapter are already in hand and only the verse
     * changes. "In chapter three, verse nineteen" is not that: it is a new
     * location, and a preacher naming a chapter almost always names the book
     * with it. Guessing the book from whatever was last detected put Mark 9:19
     * and then Mark 3:19 in front of a congregation who had been asked for
     * First Samuel — the book had been said, and misheard, in the line before.
     *
     * Carrying a chapter is cheap to get right and expensive to get wrong, so
     * it is only done when the speaker gave nothing but a verse.
     */
    if (/\bchapters?\s+\d{1,3}/i.test(normalised)) return []
    /*
     * Nor when the words just before named another chapter, or a chapter with
     * another book, whether or not it could be read. On 7 Jun "Galatians in
     * chapter 12 in verse 1" settled (the Revelation 12:11 about to be named,
     * misheard), then "verse 11.", and Exodus 33:11 went up, carried onto the
     * chapter preached on two minutes before (verse audit, 8 Dec night).
     */
    const chapterBefore = /(?:\b([A-Za-z]{2,})[\s,]+(?:in\s+)?(?:the\s+)?)?\bchapters?\s+(\d{1,3})\b(?![\s\S]*\bchapters?\s+\d)/i.exec(
      normaliseNumberWords(earlier)
    )
    const nameBefore = chapterBefore?.[1]
    const bookBefore = nameBefore && !AMBIGUOUS_ALIASES.has(normaliseBookKey(nameBefore)) ? findBook(nameBefore) : undefined
    if (chapterBefore && (Number(chapterBefore[2]) !== held.chapter || (bookBefore && bookBefore.index !== held.bookIndex))) return []
    // Nor past a chapter said with its book since this one was placed, read or not (see chaptersSaid).
    if (chaptersSaid.some((c) => c.at > held.at && (c.bookIndex !== held.bookIndex || c.chapter !== held.chapter))) return []
    /*
     * Nor when a bare number stands in front of the verse: that is a chapter
     * too, given with a book the recogniser misheard. On the GPU run of s14 the
     * settled words read "Some's 23 verse 4" where the unsettled words a second
     * earlier had "Psalms 23 verse 4", and carried onto the chapter last named
     * it put Mark 10:4 on the screens while the congregation read Psalm 23.
     * "Verse 4, verse 5" is a walk through the passage, not a chapter.
     */
    // "12 and verse 1" too: on 29 Nov "Ruman is to platform. 12 and verse 1" (Romans 12:1) put up Luke 18:1.
    if (/(?<!verses?\s+)\b\d{1,3}\s*[,.]?\s*(?:and\s+)?verses?\s+\d/i.test(normalised)) return []
    /*
     * The same, when the number is still in words, or came in the words
     * before these. On s12 "One One Nine verse 11" — Psalm 119, the book not
     * said — is not a scripture context to the number reader, so it stayed in
     * words, and carried onto Deuteronomy 6, named two minutes earlier, it put
     * up Deuteronomy 6:11. A number after "verse", "to" or "and" is a walk
     * through the passage, and one a full stop closed in the words before
     * belongs to that sentence.
     */
    {
      const words = `${lead} ${normalised.slice(0, match.index)}`.split(/\s+/).filter(Boolean)
      const last = words[words.length - 1] ?? ''
      const plain = lettersAndDigits
      const before = plain(words[words.length - 2] ?? '')
      if (!/[.!?;:]/.test(last) && NUMBER_WORD.test(plain(last)) && !CUE_WORDS.has(before) && !JOIN_WORDS.has(before)) {
        return []
      }
    }
    // Nor the end of the range just cited (see endsCitedRange).
    if (endsCitedRange(`${lead} ${normalised.slice(0, match.index)}`)) return []
    let chapter = held.chapter
    let first = verse
    /*
     * "Verse 17, 28" where the chapter has no verse 28 is chapter 17, verse
     * 28: on 8 Dec, after 1 Samuel 16:7, "And in verse 17, 28, we see the
     * reason why God rejected him" was Eliab's anger in 1 Samuel 17:28, and
     * 16:17 went up for 66 seconds (verse audit). A chapter that has the
     * second number keeps the walk on: "verse 17, 18" is still 16:17.
     *
     * And "verse 2 25", where 25 is a chapter of the book in hand named
     * lately, is verse 2 of chapter 25, as "verse 2 of 25" is (see
     * chapterNamedAgain). On 8 Dec, in 2 Chronicles 29 beside 25, "But what
     * happened in the second stage? Of verse two twenty five" put 29:2 up, and
     * 25:2 came only from its reading four seconds on (verse audit). A chapter
     * named lately says more than a verse the chapter lacks, so the unsettled
     * words do not wait for the word after it; only a round tens at their end,
     * which may grow ("twenty", and then "twenty five").
     */
    let followed = false
    if (endVerse === undefined) {
      const after = normalised.slice(match.index + match[0].length)
      const second = new RegExp(String.raw`^\s*,?\s*(\d{1,3})\b(?!\s*(?:[:.]\s*\d|${COUNTED_NOUNS})\b)`, 'i').exec(after)
      const book = bookByIndex(held.bookIndex)
      const other = second ? Number(second[1]) : Number.NaN
      const rest = after.slice(second?.[0].length ?? 0)
      const named = chaptersNamed.get(`${held.bookIndex}|${other}`)
      // Not the next number up, which is the walk on: "verse 24, 25" is two verses.
      const walk = other === verse + 1
      if (book && !walk && other !== held.chapter && named !== undefined && Date.now() - named <= CHAPTERS_NAMED_MS && verse <= verseCount(held.bookIndex, other)) {
        chapter = other
        first = verse
        followed = /\S/.test(rest) || other % 10 !== 0
      } else if (
        book &&
        other > verseCount(held.bookIndex, held.chapter) &&
        verse <= book.chapters &&
        other >= 1 &&
        other <= verseCount(held.bookIndex, verse)
      ) {
        chapter = verse
        first = other
        followed = /\p{L}/u.test(rest)
      }
    }
    /*
     * The unsettled words take only these two, and "verse 17, 28" once a word
     * has come after the second number, which may yet count something ("verse
     * 17, 28 people"). On 8 Dec "And in Verse seventeen twenty eight we see"
     * was in them 2.7 s before it settled (verse audit). A bare verse they
     * leave to the settled words, as they always have.
     */
    if (moved && (chapter === held.chapter || !followed)) return []

    const ref: VerseRef = {
      book: held.book,
      bookIndex: held.bookIndex,
      chapter,
      verse: first,
      ...(endVerse && endVerse > verse ? { endVerse } : {})
    }
    let verses: Verse[] = []
    try {
      verses = bible.verses(translation(), ref)
    } catch {
      return []
    }
    if (!verses.length) {
      const label = formatRef(ref)
      if (!unresolved.some((u) => u.label === label)) {
        unresolved = [...unresolved, { ref, label, text, at: Date.now() }].slice(-8)
      }
      return []
    }
    return [build('direct', formatRef(ref), verses, 100, text)]
  }

  /**
   * The verse a line names after it has already named the book and chapter.
   *
   * "John chapter 6, I'm reading it. I'm reading from verse 53. And Jesus said
   * unto them" is one line of transcript and one reference, and neither half
   * of the detector could read it: the parser wants the chapter and the verse
   * next to each other, and `carriedVerse` refuses any line that names a book
   * of its own — which this one does, three words before the verse. So John 6
   * went up at its first verse while the preacher read 53.
   *
   * Narrow on purpose. Only for a reference that is a bare chapter: one that
   * already found a verse has been understood. The chapter has to contain the
   * verse, which is the same canon check `carriedVerse` makes.
   *
   * A line naming another reference as well used to give up, for want of a
   * way to say which of them a loose verse belongs to. It belongs to the
   * chapter it follows, up to the next reference: on 8 Dec "In Daniel 3:15,
   * Nebuchadnezzar asked … In Matthew 27, and I think verse 43, it says, He
   * trusted in God" held Matthew 27 as a chapter, and "Matthew chapter 18 …
   * sorry Luke chapter 18 the Bible is speaking from verse 11" never raised
   * Luke 18:11 (verse audit).
   */
  const verseLaterInLine = (text: string, found: Detection[]): Detection[] => {
    const bible = ctx.services.bible
    if (!bible || !found.some(isChapterOpener)) return found
    const normalised = chapterByDigits(normaliseNumberWords(ordinalRefs(text)))
    const out: Detection[] = []
    for (const detection of found) {
      const placed = isChapterOpener(detection) ? verseAfterChapter(normalised, text, detection, found.length === 1) : null
      if (placed && !out.some((d) => d.ref === placed.ref)) out.push(placed)
      else if (!placed) out.push(detection)
    }
    return out
  }

  /** Where each book is named with a number after it: the references of a line, in order, for `verseAfterChapter`. */
  const namedReferences = (normalised: string): Array<{ bookIndex: number; chapter: number; colon: boolean; start: number; end: number }> => {
    const out: Array<{ bookIndex: number; chapter: number; colon: boolean; start: number; end: number }> = []
    for (const m of normalised.matchAll(BOOK_NAMES)) {
      const name = m[0]
      const book = findBook(name.trim())
      if (!book) continue
      const start = m.index ?? 0
      const rest = normalised.slice(start + name.length)
      const chapter = /^\.?\s*,?\s*(?:in\s+)?(?:chapters?\s+)?(\d{1,3})\b(\s*[:.]\s*\d)?/i.exec(rest)
      if (!chapter) continue
      // An everyday word for a book is a reference only with its verse: "the answer is 3" names nothing.
      if (AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim())) && !chapter[2]) continue
      out.push({
        bookIndex: book.index,
        chapter: Number(chapter[1]),
        colon: Boolean(chapter[2]),
        start,
        end: start + name.length + chapter[0].length - (chapter[2]?.length ?? 0)
      })
    }
    return out
  }

  /**
   * The verse named after a bare chapter, before the next reference begins, as
   * a detection of its own; null where there is none.
   *
   * After the chapter, not anywhere in the line. Searching the whole line read
   * the verse the speaker had just finished with: "We finished at verse 12 last
   * week, open your Bibles to John chapter 6" put John 6:12 on the screens —
   * verse 12 of the chapter before, stapled to the chapter he was opening.
   */
  const verseAfterChapter = (normalised: string, text: string, chapterOnly: Detection, alone: boolean): Detection | null => {
    const bible = ctx.services.bible
    // The book off the reference itself, not off the verse behind it: what is
    // wanted is what the line named, and that is what the label holds.
    const named = /^(.+)\s+(\d{1,3}):/.exec(chapterOnly.ref)
    const book = named ? findBook(named[1]) : undefined
    if (!bible || !named || !book) return null
    const chapter = Number(named[2])
    const refs = namedReferences(normalised)
    /* Each place this chapter is named, from the last back: the stretch after it, up to the next reference. */
    const stretches: Array<[number, number]> = []
    refs.forEach((r, k) => {
      if (r.bookIndex !== book.index || r.chapter !== chapter || r.colon) return
      // Not the last of a list of chapters, "Genesis 1 and John 6, reading from verse 53": nothing says whose verse it is.
      const before = refs[k - 1]
      if (before && !before.colon && /^[\s,]*(?:and|&)?[\s,]*$/i.test(normalised.slice(before.end, r.start))) return
      stretches.unshift([r.end, refs[k + 1]?.start ?? normalised.length])
    })
    /*
     * The book named in a way this cannot find (a name the repair gave back):
     * the one reference of the line, and the first place its number is said.
     */
    if (!stretches.length && alone) {
      const chapterAt = new RegExp(`\\b${chapter}\\b`).exec(normalised)
      if (chapterAt) stretches.push([chapterAt.index + chapterAt[0].length, normalised.length])
    }
    for (const [from, to] of stretches) {
      /*
       * Or by its place, however far after the chapter: "Ezekiel the 37th
       * chapter. And technical, if you can help us from the first verse"
       * (8 Dec verse audit). The ordinal pass reads one only with a reference
       * in the eight words before it; here the chapter is the reference.
       */
      const stretch = ordinalRefs(normalised.slice(from, to), true)
      const match = VERSE_NAMED_OR_VERSUS.exec(stretch) ?? rangeAfterVerseWord(stretch)
      if (!match) continue
      // "Exodus 33 to verse 14" ends a range at 14; it does not name 14 (see endsCitedRange).
      if (endsCitedRange(normalised.slice(0, from) + stretch.slice(0, match.index))) continue
      const verse = Number(match[1])
      const endVerse = match[2] ? Number(match[2]) : undefined
      if (!Number.isFinite(verse) || verse < 1) continue
      /*
       * A number said just before the verse is its chapter, said again — the
       * one named first was misheard. On 8 Dec (verse audit) the unsettled
       * words read "2 Kings, chapter 1. Four from verse eight to thirty seven"
       * (2 Kings 4:8-37), and 2 Kings 1:8-30 went up, a chapter of 18 verses;
       * "Romans 2. Twelve verse two" (Romans 12:2) put up Romans 2:2; and on
       * s13 of 2 October "In Genesis chapter 8, now it says. Eighteen verse
       * twelve" was Genesis 18:12. A number anywhere else between them, or a
       * verse past the end of the chapter, says nothing certain: no verse.
       */
      const between = stretch.slice(0, match.index)
      const restated = new RegExp(String.raw`(?:^|[^\p{L}\p{M}\p{N}_-])(${NUMBER_RUN})${APART}*(?:(?:from|in|at|and)${APART}+)*$`, 'iu').exec(between)
      const said = restated ? spokenNumber(restated[1] ?? '') : chapter
      if (!restated && /\d/.test(between)) continue
      if (!(said >= 1 && said <= book.chapters)) continue
      const count = verseCount(book.index, said)
      // Nor a range that runs backwards (see VerseRef.backwards).
      if (verse > count || (endVerse !== undefined && (endVerse > count || endVerse < verse))) continue
      const ref: VerseRef = {
        book: book.name,
        bookIndex: book.index,
        chapter: said,
        verse,
        ...(endVerse && endVerse > verse ? { endVerse } : {})
      }
      const label = formatRef(ref)
      let verses: Verse[] = []
      try {
        verses = bible.verses(translation(), ref)
      } catch {
        return null
      }
      /*
       * Verse 1 too, though it is the reference a bare chapter reads as: said
       * outright, it is the verse asked for, not the chapter held for the
       * operator. On 8 Dec "Ezekiel the 37th chapter … if you can help us
       * from the first verse" held the chapter until the reading confirmed
       * it, eight seconds after the verse was asked for (verse audit).
       */
      if (label === chapterOnly.ref) return verses.length ? { ...build('direct', label, verses, 100, text), chapterOpening: false } : null
      return verses.length ? build('direct', label, verses, 100, text) : null
    }
    return null
  }

  const tier1 = (text: string, provisional = false): Detection[] => {
    const bible = ctx.services.bible
    if (!bible) return []
    const out: Detection[] = []
    const local = new Set<string>()
    /*
     * Also what it probably meant.
     *
     * The recogniser turns "Chronicles" into "Kronikus" and "Revelation" into
     * "Revolution" while getting the numbers around them exactly right, so the
     * operator watches a reference they clearly said fail to appear. The
     * repair only rewrites a word standing directly in front of a chapter
     * number, and only when it is phonetically all but identical to a book.
     */
    /*
     * And normalised again once the book has its name back.
     *
     * Normalising before repairing the name was the wrong way round, because
     * every rewrite inside `normaliseForDetection` is gated on recognising the
     * book — so one misheard name vetoes all of them at once. The recogniser
     * wrote Zechariah as "Secreia", the comma in "Secreia 4, 7" survived, the
     * line parsed as the bare chapter, and Zechariah 4:1 went up twice to a
     * congregation that had just been read 4:7.
     *
     * It costs one more parse, and only on the lines a repair actually
     * changed, which is very few. Over the recorded transcripts the detections
     * are otherwise identical — nothing new appears, because a line the repair
     * leaves alone never reaches this at all.
     */
    const normalised = new Set([normaliseForDetection(text, provisional)])
    const verbatim = new Set([text])
    for (const seed of [text, ...normalised]) {
      const repaired = repairHeardBooks(seed)
      if (repaired === seed) continue
      verbatim.add(repaired)
      normalised.add(normaliseForDetection(repaired, provisional))
    }
    const t = translation()
    /*
     * The normalised words first, and where they read a verse of a book, the
     * words as they arrived do not get to read that book differently.
     *
     * The verbatim pass is there for the forms normalisation leaves alone, and
     * the parser reads spoken numbers its own way: "Psalm chapter one three
     * eight verse eight" is Psalm 138:8 once normalised and Psalm 1:3 to the
     * parser, and both went up. A recogniser that spells its numbers out —
     * NVIDIA's, Moonshine — says every reference in a form the two can
     * disagree about; the normalised reading is the one built for it.
     */
    const readVerse = new Map<string, string>()
    const passes: Array<[string, boolean]> = [
      ...[...normalised].map((c): [string, boolean] => [c, true]),
      ...[...verbatim].filter((c) => !normalised.has(c)).map((c): [string, boolean] => [c, false])
    ]

    for (const [candidate, isNormalised] of passes) {
      let refs: VerseRef[] = []
      try {
        refs = bible.parse(candidate)
      } catch {
        continue
      }
      const listed = chaptersListed(candidate)
      /*
       * And the list that follows one in its chapter. On 13 Sep (verse audit,
       * 9 Dec) Isaiah 58:8-9 was up from the unsettled words, and the settled
       * words wrote "Isaiah 8:58, 8 to 9": 8:58 is no verse, and the 8 to 9
       * after it went up as Isaiah 8:8-9 for seven seconds. Until the book and
       * chapter are named again: "Isaiah chapter 26, verse 23, Isaiah, Isaiah
       * chapter 26 verse 3" is the speaker putting it right.
       */
      const misheard = new Map<string, VerseRef>()
      for (const raw of refs) {
        // A verse the chapter does not have was misheard — see VerseRef.pastTheEnd; so was one of a range that runs backwards (VerseRef.backwards).
        if (raw.pastTheEnd || raw.backwards) {
          misheard.set(`${raw.bookIndex}|${raw.chapter}`, raw)
          continue
        }
        const wrong = misheard.get(`${raw.bookIndex}|${raw.chapter}`)
        if (wrong !== undefined && !namedAgain(candidate, wrong)) continue
        // A chapter named in a list of chapters (see chaptersListed): nothing to put up.
        if (
          listed.has(`${raw.bookIndex}|${raw.chapter}`) &&
          raw.endChapter === undefined &&
          raw.verse === 1 &&
          raw.endVerse === verseCount(raw.bookIndex, raw.chapter)
        )
          continue
        const where = `${raw.chapter}:${raw.verse ?? ''}`
        if (isNormalised) {
          if (raw.verse && !readVerse.has(raw.book)) readVerse.set(raw.book, where)
        } else if (readVerse.has(raw.book) && readVerse.get(raw.book) !== where) {
          continue
        }
        /*
         * A chapter opens at its first verse.
         *
         * "Turn to Judges four" parses to the whole of Judges 4, and a card
         * holding twenty-four verses is no use to anybody: it cannot go on a
         * screen and it cannot be read in the panel. What the operator wants
         * from it is the place to start, and the next-verse control takes them
         * on from there.
         */
        /*
         * Unless its verses were said, first to last. "Psalm one one four
         * verses one to eight" asks for all eight verses of Psalm 114, and a
         * colon is in the words only where a verse was said or written; held
         * as the chapter alone it waited for the settled words, which put it
         * up as verse 1 of 1-8 (9 Aug, verse audit of 8 Dec night).
         */
        const opening = coversWholeChapter(raw) && !versesSaidWhole(candidate, raw)
        const ref: VerseRef = opening ? { ...raw, endVerse: undefined, endChapter: undefined } : raw
        const label = formatRef(ref)
        const key = dedupeKey(label)
        if (local.has(key)) {
          /*
           * Its first verse said outright after the chapter was named alone:
           * "Romans chapter eight. Romans eight from verse one" asks for verse
           * 1, not the chapter held for the operator (see
           * Detection.chapterOpening). The chapter came first in the words, so
           * the verse was dropped as the same reference, and Auto live held it
           * as an opening until the settled words put it up: 3.7 s late on one
           * of 28 services (17 Dec audit).
           */
          if (!opening) {
            const i = out.findIndex((d) => dedupeKey(d.ref) === key && d.chapterOpening === true)
            if (i >= 0) out[i] = { ...out[i]!, chapterOpening: false }
          }
          continue
        }
        local.add(key)
        let verses: Verse[] = []
        try {
          verses = bible.verses(t, ref)
        } catch {
          verses = []
        }
        if (!verses.length) {
          // Understood, but its words are not available yet. Kept for the pass
          // at the top of the next line rather than thrown away here.
          if (!unresolved.some((u) => u.label === label)) {
            unresolved = [...unresolved, { ref, label, text, at: Date.now() }].slice(-8)
          }
          continue
        }
        // Only the chapter was said: its first verse is the place to start, for the operator to send (Detection.chapterOpening).
        out.push(opening ? { ...build('direct', label, verses, 100, text), chapterOpening: true } : build('direct', label, verses, 100, text))
      }
    }
    return out
  }

  /** Tier 1 over one line, including a verse it names away from its chapter. */
  const readLine = (text: string): Detection[] => verseLaterInLine(text, preferVerses(tier1(text)))

  /**
   * The verse unsettled words give a chapter left waiting (see `pending`), or
   * nothing: read with the end of the words that named the chapter.
   *
   * Three ways the next words finish it. After "verse", whatever number comes
   * first ("Acts chapter 1 in verse." and "Eight he said"). A units word in
   * front of "from" or "verse" after a chapter in round tens is the rest of
   * that chapter ("Matthew 20." and "Two from thirty seven to forty" is
   * Matthew 22:37-40). Otherwise only what finishes it on the settled path: a
   * bare number, or "verse" and a number (see opensWithBareNumber) — "Twelve
   * men were chosen" is counting. Never off a number at the very end, which
   * may still grow and has not yet said what it counts.
   */
  const FINISHED_PENDING_TAIL = 12
  const ENDS_ON_NUMBER = new RegExp(String.raw`(?:\d|\b(?:${NUMBER_TOKEN}))${APART}*$`, 'iu')
  const UNITS_FIRST = new RegExp(String.raw`^${APART}*(one|two|three|four|five|six|seven|eight|nine|[1-9])\s+(?=from\b|verses?\b)`, 'iu')
  const finishedPending = (held: { detections: Detection[]; line: string }, line: string): Detection[] => {
    const after = newWordsOf(held.line, line).trim()
    if (!after || ENDS_ON_NUMBER.test(after)) return []
    const tail = held.line.trim().split(/\s+/).slice(-FINISHED_PENDING_TAIL).join(' ')
    let joined: string | null = null
    let chapter: number | null = null
    const tens = /\b(\d*[1-9]0)\s*[.,]?\s*$/.exec(tail)
    const units = UNITS_FIRST.exec(after)
    if (/\b(?:verses?|versus)\s*[.,:;]?\s*$/i.test(tail)) joined = `${tail.replace(/[.,:;]\s*$/, '')} ${after}`
    else if (tens && units) {
      chapter = Number(tens[1]) + (ONES[(units[1] ?? '').toLowerCase()] ?? Number(units[1]))
      joined = `${tail.slice(0, tens.index)}${chapter} ${after.slice(units[0].length)}`
    } else if (opensWithBareNumber(after)) joined = `${tail} ${after}`
    if (!joined) return []
    /*
     * Read as a verse named after its chapter is (see verseLaterInLine), so
     * verse 1 named by its place goes up as said: "Isaiah the 60th chapter."
     * and then "And the first verse" (8 Dec audit), which the settled words
     * heard as "And the first was".
     */
    return verseLaterInLine(joined, preferVerses(tier1(joined, true))).filter((c) => {
      const v = c.verses[0]
      if (!v || (isChapterOpener(c) && c.chapterOpening !== false)) return false
      return held.detections.some((h) => h.verses[0]?.bookIndex === v.bookIndex && (chapter ?? h.verses[0]?.chapter) === v.chapter)
    })
  }

  /**
   * Whether the speaker is still giving a chapter that is waiting for its
   * verse. See PENDING_SAYING_MS.
   *
   * Asked of the unsettled words heard since the chapter settled: the few
   * that came after it, when they carry on with numbers or "verse" — "Twenty
   * Matthew chapter seventeen", "verse", "One nine verse eleven said" — or,
   * where the chapter cannot be found in them, words that still end on that
   * same chapter. Anything else said, or nothing said at all, and it is not.
   * Read with the parser alone, so asking fetches no verses and leaves
   * nothing behind.
   */
  const STILL_SAYING_WORDS = 8
  const stillSaying = (held: { detections: Detection[]; line: string; since: number }): boolean => {
    const bible = ctx.services.bible
    const newest = lastProvisional
    if (!bible || !newest.line || newest.at <= held.since) return false
    if (Date.now() - held.since >= PENDING_SAYING_MS) return false
    const key = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
    const said = newest.line.split(/\s+/).filter(Boolean)
    const saidKeys = said.map(key)
    const heldKeys = held.line.split(/\s+/).filter(Boolean).map(key).filter(Boolean).slice(-4)
    // Where the words that settled end in the words still arriving.
    for (let i = saidKeys.length - heldKeys.length; heldKeys.length && i >= 0; i--) {
      if (!heldKeys.every((k, j) => saidKeys[i + j] === k)) continue
      const after = said.slice(i + heldKeys.length)
      if (!after.length) return false
      // Read as numbers whether or not a book armed them: "One nine" is a chapter still being said.
      const spoken = normaliseNumberWords(`verse ${after.join(' ')}`).replace(/^verse\s+/i, '')
      /*
       * A verse named straight after it, whether or not anything has read it
       * yet. On s12 "Psalm 11." settled and the next words were "One nine verse
       * eleven said, I have hidden your word" — Psalm 119:11, its chapter
       * garbled, which only the settled reading two seconds later could read.
       * The chapter on its own is not what was asked for.
       */
      if (/^(?:\S+\s+){0,3}(?:verses?|versus)\s+\d/i.test(spoken)) return true
      if (after.length > STILL_SAYING_WORDS) return false
      return /\b(?:\d{1,3}|verses?|versus|chapters?)\b/i.test(spoken)
    }
    if (!OPEN_ENDED.test(normaliseNumberWords(newest.line))) return false
    const tail = said.slice(-8).join(' ')
    let refs: VerseRef[] = []
    try {
      refs = bible.parse(normaliseForDetection(tail, true))
    } catch {
      return false
    }
    return refs.some(
      (r) =>
        !r.pastTheEnd &&
        held.detections.some((h) => h.verses[0]?.bookIndex === r.bookIndex && h.verses[0]?.chapter === r.chapter)
    )
  }

  /**
   * Anything that reads as a scripture reference.
   *
   * Two forms. Written — "Romans 8:28", "1 Cor 13:4-7". And spoken, which the
   * transcriber gives us verbatim — "chapter eight verse twenty eight" — taken
   * as a whole run of number words rather than one, because stripping only
   * "twenty" leaves "eight" behind and that is the token that did the damage.
   */
  /*
   * The names of the translations themselves.
   *
   * "Let's see that in the New Living Translation" came back as Hebrews 11:5 at
   * eighty-one per cent, because that verse says "translated" three times and
   * "translation" once, and the word is rare enough to carry the match on its
   * own. With Auto live on, naming a translation put a verse about Enoch on the
   * screen. Naming the book you are reading from is not a paraphrase of it.
   */
  const TRANSLATION_NAMES =
    /\b(?:the\s+)?(?:new\s+)?(?:king\s+james(?:\s+version)?|american\s+standard(?:\s+version)?|revised\s+standard(?:\s+version)?|standard\s+version|living\s+translation|international\s+version|english\s+standard(?:\s+version)?|christian\s+standard(?:\s+bible)?|amplified(?:\s+bible)?|good\s+news(?:\s+translation|\s+bible)?|the\s+message|douay[\s-]rheims|young'?s\s+literal(?:\s+translation)?|webster'?s(?:\s+bible)?|kjv|nkjv|niv|nlt|esv|nasb|nrsv|rsv|asv|csb|hcsb|msg|amp|gnt|ylt|wbs|web|bbe|dbt?|erv)\b/gi

  const CITATIONS: readonly RegExp[] = [
    TRANSLATION_NAMES,
    /\b(?:[1-3]\s*)?[A-Za-z]+\.?\s+\d+\s*[:.]\s*\d+(?:\s*[-–]\s*\d+)?/gi,
    /\b(?:chapter|verse|verses)(?:\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|first|second|third|and))+/gi,
    /*
     * A book name and a number, with no "chapter" to announce it.
     *
     * "Turn with me to Psalm one hundred and nineteen" left the number words
     * behind for the paraphrase matcher, which found them a home in a
     * genealogy: Genesis 11:25 arrived at 72% beside the psalm the preacher
     * had actually named. Naming a book is announcement enough.
     */
    new RegExp(
      String.raw`\b(?:[1-3]\s*|first\s+|second\s+|third\s+)?(?:` +
        [...BOOK_WORDS].join('|') +
        String.raw`)\b(?:\s+(?:\d+|` +
        SPOKEN_NUMBER_WORDS.join('|') +
        String.raw`))+(?:\s*[:.]\s*\d+(?:\s*[-–]\s*\d+)?)?`,
      'gi'
    )
  ]

  /** The same text with every reference taken out. */
  const withoutCitations = (text: string): string =>
    CITATIONS.reduce((acc, re) => acc.replace(re, ' '), text)
      .replace(/\s+/g, ' ')
      .trim()

  /** Tier 2 — paraphrase matching over a rolling window of recent lines. */
  const tier2 = async (lines: string[], sourceText: string): Promise<Detection[]> => {
    const settings = ctx.settings().bible
    const para = settings.paraphrase
    const bible = ctx.services.bible
    if (!para.enabled || !bible?.semantic) return []

    /*
     * And never while the room is singing.
     *
     * Tier 2 asks which verse a sentence resembles, and a worship lyric is the
     * case it cannot refuse: the words are scriptural because the song was
     * written out of scripture. Over one recorded worship set it offered
     * Luke 1:50 for "your mercy endureth forever" and Joshua 23:15 and
     * Proverbs 4:2 for "you are good" — three wrong references, again and
     * again, through eighteen minutes in which nothing at all was read. On
     * another recording the same thing raised Isaiah 38:4 and it reached the
     * screens.
     *
     * This is the mirror of the rule that keeps the song namer off a reading,
     * and it is answered by the same thing the screens already use to hold
     * notes back while the choir sings. A passage genuinely read out during a
     * worship set still arrives: it is announced, and an announced reference
     * is tier 1's, not this one's.
     *
     * Asked here of the moment, because this is also the path the operator
     * takes when he asks the app about a piece of text himself, and what he
     * handed over is the only thing being matched. The rolling window needs
     * the longer answer; see `SUNG_WORDS_LINGER_MS` where it is fed.
     */
    if (roomIsSinging()) return []

    /*
     * Take the citations out before matching on wording.
     *
     * Tier 1 has already handled any reference in this text. Leaving it in
     * hands the matcher a chapter and verse number to match on, and "Romans
     * 8:28" duly raised Nehemiah 7:27 and Ezra 2:41 alongside the right verse
     * — wrong scripture on the screen next to the one the preacher named.
     */
    const words = withoutCitations(lines.join(' ')).split(/\s+/).filter(Boolean)
    /*
     * Where the newest line starts, so the pass only asks about what is new.
     * The lines before it are still there for a quotation that straddles them.
     */
    const priorWords =
      lines.length > 1 ? withoutCitations(lines.slice(0, -1).join(' ')).split(/\s+/).filter(Boolean).length : 0
    const chunks = quoteChunks(words, priorWords)
    if (!chunks.length) return []

    const t = translation()
    const out: Detection[] = []
    const local = new Set<string>()

    for (const chunk of chunks) {
      let hits
      try {
        /*
         * Asked for below the bar on purpose.
         *
         * The margin test underneath needs to see the runner-up, and the
         * threshold was being passed down as the search's own recall floor —
         * so a close second sitting just under the bar was never returned and
         * the best went out unopposed. Raising the bar therefore *added*
         * detections: over one sermon, 60 to 70 took the count from 37 to 39.
         * The bar is applied here, where it belongs.
         */
        // Five, so a quotation the index ranks fourth or fifth (James 1:25 behind James 2:12) is still seen.
        hits = await bible.semantic(chunk, t, Math.min(para.threshold, RECALL_FLOOR), 5)
      } catch {
        continue
      }
      /*
       * One verse, and only when the wording actually points at it.
       *
       * A paraphrase restates one verse. Speech that merely borrows biblical
       * vocabulary fits a whole family of verses equally well, and that shows
       * up as a dead heat: "please stand as we sing the next song of praise to
       * the lord together" scored Psalms 96:1 at 75, 137:4 at 75 and 149:1 at
       * 74, and all three went to the congregation. A real paraphrase stands
       * clear of its runner-up — John 3:16 at 77 over 68, Psalm 23:1 at 82
       * over 65 — because the wording names one verse and not its neighbours.
       *
       * So the best hit has to win by a margin, and it is the only one shown.
       * A genuine near-tie (a synoptic parallel) now yields nothing rather
       * than a guess: with Auto live on, only one verse can be on screen, and
       * the wrong one is worse than none.
       */
      /*
       * Ranked before the bar is applied, not after.
       *
       * The margin below is what stops a phrase that fits a family of verses
       * equally well from being offered as one of them. It was being given
       * only the hits that already cleared the confidence bar, so a close
       * runner-up sitting just under the bar was invisible and the match went
       * out unopposed — which made raising the bar *add* detections. Measured
       * over a forty-five minute sermon, moving the threshold from 60 to 70
       * took the count from 37 to 39.
       */
      const ranked = hits
        // A quotation said word for word scores as one (see quotedScore).
        .map((hit) => ({ hit, percent: Math.max(hit.score <= 1 ? hit.score * 100 : hit.score, quotedScore(chunk, hit.verse.text)) }))
        .sort((x, y) => y.percent - x.percent)

      const best = ranked[0]
      if (!best || best.percent < para.threshold) continue
      /*
       * A rival is a verse that could have been offered instead. One that
       * shares no wording with what was said never could:
       * "fear not, for I am with you, I will strengthen you and help you" is
       * Isaiah 41:10 at 77 with every word in it, and it was held back as a
       * near-tie with Daniel 10:19 at 76, which shares none of them.
       */
      const plausible = (h: (typeof ranked)[number]): boolean =>
        overlapScore(chunk, h.hit.verse.text) >= 0.25
      /*
       * Only for a clear quotation, though — half its words or more. "I was
       * twenty eight when I came to faith, and that was nineteen years ago"
       * passes the gate against Genesis 11:25 on "nineteen years" alone, at
       * 0.29, and the genealogies beside it are exactly the family of verses
       * the margin is for.
       */
      const clear = overlapScore(chunk, best.hit.verse.text) >= 0.5
      const runnerUp = clear ? ranked.slice(1).find(plausible) : ranked[1]
      if (runnerUp && best.percent - runnerUp.percent < DECISIVE_MARGIN) continue
      if (!plausible(best)) continue
      /*
       * And not on the pulpit's own words alone (see PULPIT_WORDS). The whole
       * chunk goes, not the hit: dropping only the best let its runner-up
       * through unopposed, which over two services added more wrong verses
       * than it removed.
       */
      if (!tells(chunk, best.hit.verse.text)) continue
      /*
       * Not another verse that only restates a passage just announced.
       *
       * Tier 2 is skipped while the window holds a reference tier 1 raised, but
       * the window is three paragraphs, and a preacher goes on reading after the
       * paragraph that named the passage has left it. On two GPU runs of s14,
       * "Matthew 17:20 ... nothing will be impossible for you" came round again
       * once the "Matthew 1720" paragraph had gone, and Luke 1:37, "for with God
       * nothing shall be impossible", scored 86 against Luke 18:27's 81: past
       * the margin, past the auto-live bar, on the screens while Matthew was read.
       *
       * So a verse is dropped when every word it shares with the chunk, the
       * names of God aside (see NAMES_OF_GOD), is also a word of a passage
       * announced in the last ninety seconds: it adds nothing the reading does
       * not already explain. A verse of the announced passage
       * itself is never dropped, and neither is one whose words go beyond it,
       * which is what the next verse read, or one in an announced range, does.
       *
       * Measured over 45 inputs (7 follower logs, 23 services' settled lines, 15
       * services' captions) in two independent harnesses, against the detector
       * without it: 48 detections removed, every one a verse renamed from the
       * passage being read — Luke 1:37, Exodus 16:30 at up to 93 over Genesis
       * 2:2, Job 24:17 over Psalm 23:4, Psalms 1:2 over Joshua 1:8, John 8:34 at
       * 87 — none added, and every verse being read kept: 2 Kings 7:2-6 and 7:18,
       * Exodus 23:25-27, Psalm 23:4-6, John 6:54-55, John 11:41-44. Dropping
       * every overlap with the announced passage instead lost 24 true verses and
       * lifted unquoted ones over the bar (Ephesians 5:22 to 91); exempting only
       * the announced chapter lost Psalm 95:6 at 88, which was being quoted.
       */
      if (
        announcedTexts.some(
          (a) =>
            Date.now() - a.at < READ_AFTER_ANNOUNCED_MS &&
            a.ref !== best.hit.verse.ref &&
            !a.refs.includes(best.hit.verse.ref) &&
            overlapScore(chunk, a.text) > 0 &&
            explainedBy(chunk, best.hit.verse.text, a.text)
        )
      )
        continue


      const label =
        best.hit.verse.ref || `${best.hit.verse.book} ${best.hit.verse.chapter}:${best.hit.verse.verse}`
      const key = dedupeKey(label)
      if (local.has(key)) continue
      local.add(key)
      const found = build('paraphrase', label, [best.hit.verse], best.percent, sourceText)
      // In the panel, and not for Auto live, unless its chapter was named lately (see Detection.outsidePassage).
      const named = chaptersNamed.get(`${best.hit.verse.bookIndex}|${best.hit.verse.chapter}`)
      const v = best.hit.verse
      const inHand =
        (named !== undefined && Date.now() - named < PASSAGE_IN_HAND_MS) ||
        chaptersSaid.some((c) => c.bookIndex === v.bookIndex && c.chapter === v.chapter && Date.now() - c.at < PASSAGE_IN_HAND_MS)
      out.push(inHand ? found : { ...found, outsidePassage: true })
    }
    return out
  }

  /**
   * Remembers each citation in the words that just arrived whose book was not
   * understood, and puts one up once the words read after it clearly match
   * one of its candidates — see `heardCitations`.
   *
   * A candidate is a verse of the number heard, in a chapter sharing the
   * heard chapter's digits ("3" for 33 lost one), of a book that sounds like
   * the word. Two candidates that both fit are no answer, and the citation
   * waits for more of the reading or runs out.
   */
  const readHeardCitations = (arrived: string, understood: Detection[], emit: (found: Detection[]) => void): void => {
    const now = Date.now()
    heardCitations = heardCitations.filter((c) => now - c.at < HEARD_CITATION_MS)
    for (const c of heardCitations) c.reading = `${c.reading} ${arrived}`

    const bible = ctx.services.bible
    const said = normaliseForDetection(arrived)
    if (bible) {
      for (const m of said.matchAll(/\b([A-Za-z][A-Za-z']{3,})\s+(\d{1,3}):(\d{1,3})\b/g)) {
        const word = m[1] ?? ''
        const chapter = Number(m[2])
        const verse = Number(m[3])
        const books = booksHeardAs(word)
        /*
         * Read after all, if a reference in the window has these numbers and a
         * book the word could be. Not any book: "No — Deuteronomy 33:7" said
         * over Genesis 33:7 has the numbers of the verse it is correcting.
         */
        const read = (v: Verse): boolean =>
          v.chapter === chapter &&
          v.verse === verse &&
          (books.some((b) => b.index === v.bookIndex) || v.book.toLowerCase().includes(word.toLowerCase()))
        if (understood.some((d) => d.verses.some(read))) continue
        const candidates: Verse[] = []
        for (const book of books) {
          for (let c = 1; c <= book.chapters; c += 1) {
            if (!String(c).includes(String(chapter)) && !String(chapter).includes(String(c))) continue
            if (verse > verseCount(book.index, c)) continue
            try {
              candidates.push(...bible.verses(translation(), { book: book.name, bookIndex: book.index, chapter: c, verse }))
            } catch {
              /* the bible has not loaded; nothing to compare against */
            }
          }
        }
        /*
         * And the verse just raised, in every other book, when the word is no
         * book's name: the book corrected aloud over the numbers of the verse
         * up can come out as a word that sounds like none of them. On 8 Dec
         * (verse audit) "Ditanometer 3 verse 7" was Deuteronomy 33:7, said
         * over Genesis 33:7, and Genesis stayed up for two minutes of the
         * blessing of Judah being read. Only the reading says which book.
         */
        const corrected = findBook(word) ? null : verseCorrected(chapter, verse)
        for (const book of corrected ? BOOKS : []) {
          if (!corrected || book.index === corrected.bookIndex || corrected.chapter > book.chapters) continue
          if (verse > verseCount(book.index, corrected.chapter)) continue
          if (candidates.some((v) => v.bookIndex === book.index && v.chapter === corrected.chapter)) continue
          try {
            candidates.push(...bible.verses(translation(), { book: book.name, bookIndex: book.index, chapter: corrected.chapter, verse }))
          } catch {
            /* the bible has not loaded; nothing to compare against */
          }
        }
        // Once each: the same words handed over again are not a second citation.
        const key = `${word.toLowerCase()} ${chapter}:${verse}`
        const lastHeard = citationsHeard.get(key)
        if (candidates.length && (lastHeard === undefined || now - lastHeard >= HEARD_CITATION_MS)) {
          citationsHeard.set(key, now)
          heardCitations.push({ at: now, candidates, reading: said.slice((m.index ?? 0) + m[0].length) })
        }
      }
      /*
       * A chapter only Psalms has, given with no book (see heardCitations). At
       * the start of the words or of a sentence, so "hymn 114 verse 4" is not
       * one; and only once its reading matches.
       */
      const psalms = findBook('Psalms')
      for (const m of psalms ? said.matchAll(/(?:^\s*|[.!?;,]\s*)(\d{2,3}):(\d{1,3})(?:\s*(?:-|–|to|and)\s*(\d{1,3}))?\b/g) : []) {
        if (!psalms) break
        const chapter = Number(m[1])
        const verse = Number(m[2])
        if (chapter <= 66 || chapter > psalms.chapters || verse < 1 || verse > verseCount(psalms.index, chapter)) continue
        if (understood.some((d) => d.verses.some((v) => v.bookIndex === psalms.index && v.chapter === chapter && v.verse === verse))) continue
        const key = `psalms ${chapter}:${verse}`
        const lastHeard = citationsHeard.get(key)
        if (lastHeard !== undefined && now - lastHeard < HEARD_CITATION_MS) continue
        let verses: Verse[] = []
        let passage: Detection | undefined
        try {
          verses = bible.verses(translation(), { book: psalms.name, bookIndex: psalms.index, chapter, verse })
          const end = m[3] === undefined ? Number.NaN : Number(m[3])
          if (end > verse && end <= verseCount(psalms.index, chapter)) {
            const range: VerseRef = { book: psalms.name, bookIndex: psalms.index, chapter, verse, endVerse: end }
            const all = bible.verses(translation(), range)
            if (all.length) passage = build('direct', formatRef(range), all, 100, arrived)
          }
        } catch {
          continue
        }
        if (!verses.length) continue
        citationsHeard.set(key, now)
        heardCitations.push({ at: now, candidates: verses, reading: said.slice((m.index ?? 0) + m[0].length), passage })
      }
    }

    heardCitations = heardCitations.filter((c) => {
      /*
       * Not a chapter held as an opening once another verse has gone up: the
       * speaker moved on from it. On 13 Sep (verse audit, 9 Dec) Isaiah 60 was
       * mentioned in passing, Isaiah 58:8-9 went up and was read, and its
       * "glory of the Lord" and "arise" confirmed Isaiah 60:1 over it for a
       * minute and three quarters.
       */
      if (c.opening && c.seq !== undefined && versesRaised > c.seq) return false
      const scored = c.candidates
        .map((v) => ({ v, score: overlapScore(c.reading, v.text) }))
        .sort((a, b) => b.score - a.score)
      const best = scored[0]
      if (!best || best.score < READ_ALONG || (scored[1]?.score ?? 0) >= READ_ALONG) return true
      /*
       * A chapter's first verse is often a formula, the Lord and his prophet
       * speaking, so the words that named the chapter and a sermon's own "Lord"
       * and "says" can match it. On 23wua (8 Dec) "the book of Jeremiah chapter
       * 11 and verse 29. He says…" and 45 s of preaching put Jeremiah 11:1 up
       * ("The word that came to Jeremiah from the LORD, saying") on
       * "Jeremiah", "says" and "Lord". It goes up on the words that tell it,
       * as the paraphrase pass's verses do.
       */
      if (c.opening && !tells(c.reading, best.v.text)) return true
      confirmingOpening = c.opening === true
      try {
        emit([c.passage ?? build('direct', best.v.ref, [best.v], 100, c.reading.trim())])
      } finally {
        confirmingOpening = false
      }
      return false
    })
  }

  return {
    /*
     * The same emit as the settled path, minus the anchor.
     *
     * A detection here is allowed to reach the screens and nothing else: it
     * must not become the chapter that `carriedVerse` reads a bare "verse 4"
     * against, because the book it names may still be revised, and one wrong
     * book propagating into the next reference is how "1 Samuel 24:3-4" was
     * followed by "1 Samuel 24:4" on a morning the preacher read Psalm 24.
     */
    onProvisionalLine(text: string, heardAt?: number, quiet?: number, becomes?: number | null): void {
      const line = text.trim()
      if (!line) return
      hearPsalmDigits(line)
      // The settled words' last verse, held for these (see onFinalLine): let go once they open with anything but a number.
      if (tailHeld) {
        const rest = wordsAfter(tailHeld.line, line)
        if (rest && (!STARTS_WITH_NUMBER.test(rest) || saysAgain(rest, tailHeld.detections))) releaseTail(true)
      }
      endedOn = endNumber(line, 6)
      /*
       * Only where the speaker actually named a verse.
       *
       * Not `isChapterOpener`, which cannot tell them apart: it reads the
       * reference, and "Romans 8:1" is what both "Romans chapter 8 verse 1"
       * and a bare "Romans 8" come out as. Reading the words instead is exact
       * — a colon appears in the normalised line only where a verse was said
       * or written. A bare chapter cannot get past it, which is the whole
       * point: that is what the middle of an utterance looks like.
       */
      const said = normaliseForDetection(line, true)
      /*
       * Only what the newest words said, as on the settled path.
       *
       * The provisional line is the whole paragraph so far, again on every
       * update, so a reference from its first sentence came round once the
       * echo guard lapsed: on 27 Sep "Isaiah 60 verse 1" opened a paragraph
       * that went on to "Matthew 5:14 says, you are the light", and Isaiah
       * was raised again eleven and twenty-one seconds later — over the verse
       * being read. The previous update's references are what this one is
       * measured against.
       */
      /*
       * And the verse has to be each reference's own.
       *
       * The test above reads the whole paragraph, so a paragraph that had
       * already cited a verse let every later chapter through with it. On
       * the GPU run of s14 the preacher read Philippians 4:19 and went on
       * "the book of Romans 10" — a bare chapter parses as its first verse —
       * and Romans 10:1 went up a second before he said 13.
       */
      const ownVerse = (detection: Detection): boolean => {
        const first = detection.verses[0]
        return !!first && new RegExp(`\\b${first.chapter}\\s*:\\s*${first.verse}\\b`).test(said)
      }
      const before = lastProvisional
      const arrived = arrivedWords(before.line, line)
      /*
       * Held only once it could have gone up. A reference whose verse has not
       * arrived yet is not one this line said, so it is new on the update that
       * completes it.
       */
      /*
       * Nor a verse whose number is still being said. "Psalm eighteen from
       * verse forty" is the front of "forty four", and the update that ended
       * there put 18:40 up for a beat before 18:44. A round tens at the very
       * end of the words, with nothing closing it, waits one update.
       *
       * So does a units word on its own that a teen or a tens may grow from.
       * On 27 Sep the unsettled words read "Matthew five four" half a second
       * before "Matthew five fourteen says", and 5:4 went up for that half
       * second. "Three", "five" and "two" are not the front of their teens and
       * tens as heard; after a tens ("forty four") the number is whole.
       */
      let frontOfHundred = false
      /*
       * The least verse a units word or a round tens at the end could still
       * grow into: the units' teen ("four", "fourteen"; its tens are further
       * on still), the tens' first units ("forty", "forty one"). A chapter
       * without that verse has the number whole as it was said: Isaiah 58 has
       * fourteen verses, so "Isaiah fifty eight verse eight" cannot become
       * 58:18, and waiting an update for it cost 0.5 to 1.1 s each time. Over
       * 28 services (17 Dec) seventeen verses went up 0.5 to 0.7 s sooner,
       * seven more of the named ones within a second, and nothing else changed.
       */
      let growsInto: number | null = null
      const growing = ((): number | null => {
        if (/[.!?,;:]["')\]]*\s*$/.test(line)) return null
        const words = line.split(/\s+/)
        const last = (words.pop() ?? '').toLowerCase()
        /*
         * And the start of a range, or a run of numbers still going (8 Dec
         * audit). "Proverbs chapter three from verses five" is the front of
         * "five to six", and 3:5 went up between 3:6 and 3:5-6; "Proverbs
         * eighteen eight seventeen", and then "eight sevent", is a speaker
         * stumbling into 8:17, and 18:8 went up on the way. A number after a
         * chapter and verse, or a number word cut off, waits one update.
         */
        // "Verses", which says more than one; "from verse forty four" is the whole verse at once.
        const range = new RegExp(String.raw`\bverses\s+(${NUMBER_RUN})\s*$`, 'i').exec(line)
        const start = range ? spokenNumber(range[1] ?? '') : Number.NaN
        /*
         * Not while a passage goes up a verse at a time (Settings → Bible →
         * Reading), which shows the range as its first verse: that verse up on
         * its own an update sooner is the same screen. It then waits only as
         * any verse number does, where it may still grow ("verses four",
         * "fourteen"), or ends on "hundred". On 28 services (17 Dec audit) the
         * wait held ten range starts that could not grow 0.5 to 1.3 s, five of
         * them heard within a second.
         */
        const versesUpOneAtATime = ctx.settings().bible.general?.followReading !== false
        const startAsAnyVerse = versesUpOneAtATime && (ONES[last] !== undefined || TENS[last] !== undefined || /^\d{1,3}$/.test(last))
        if (start >= 1 && !startAsAnyVerse) return start
        const cut = becomes === undefined && /^[a-z]{3,}$/.test(last) && ONES[last] === undefined && TENS[last] === undefined && NUMBER_WORD_LIST.some((w) => w.startsWith(last))
        const body = cut ? said.replace(/\s*\S+\s*$/, '') : said
        const run = (cut ? /(\d{1,3}):(\d{1,3})(?:\s+\d{1,3})*\s*$/ : /(\d{1,3}):(\d{1,3})(?:\s+\d{1,3})+\s*$/).exec(body)
        if (run) return Number(run[2])
        // A verse in digits, alone or after its chapter: "40", "18:40".
        const digits = /^(?:\d{1,3}:)?(\d{1,2})$/.exec(last)?.[1]
        const value = TENS[last] ?? (digits !== undefined ? Number(digits) : Number.NaN)
        // Whole once quiet has followed it long enough (UNITS_WHOLE_QUIET, TENS_WHOLE_QUIET).
        const heardWhole = (enough: number): boolean => quiet !== undefined && quiet >= enough
        // In another language its own numbers say what grows: "zwei" is the front of "zweiundzwanzig".
        if (becomes !== undefined) {
          if (becomes === null || digits === undefined || heardWhole(TENS_WHOLE_QUIET)) return null
          growsInto = becomes
          return value
        }
        if (value >= 20 && value < 100 && value % 10 === 0) {
          if (heardWhole(TENS_WHOLE_QUIET)) return null
          growsInto = value + 1
          return value
        }
        const units = ONES[last] ?? (digits?.length === 1 ? Number(digits) : Number.NaN)
        /*
         * And a digit after "Psalm one": on 8 Dec "Psalm one three" went up as
         * Psalm 1:3 half a second before "six" made it Psalm 136.
         */
        const [third, second, first] = words.slice(-3).map(lettersAndDigits)
        const psalm = second === 'chapter' ? third : second
        if (units >= 1 && units <= 9 && (first === 'one' || first === '1') && /^(?:psalms?|ps)$/.test(psalm ?? '')) return units
        const afterTens = TENS[(words.pop() ?? '').toLowerCase()] !== undefined
        // And "one", the front of "one oh five" and "one sixty five" in a chapter past a hundred verses (see unfinished).
        frontOfHundred = units === 1 && !afterTens && !heardWhole(UNITS_WHOLE_QUIET)
        if (!GROWING_UNITS.has(units) || afterTens || heardWhole(UNITS_WHOLE_QUIET)) return null
        growsInto = 10 + units
        return units
      })()
      /*
       * Not one the update before had already: its number was said whole
       * before these words, and the one at the end that may still grow is
       * another. On 14 Jun (verse audit, 8 Dec night) "In Genesis chapter 4,
       * verse 4. Verse 2 to 7. ... Genesis chapter four" ended on a "four"
       * that was the chapter named again; 4:4 dropped out of what that update
       * had found, came back new with "two to seven", and went up over the
       * passage being read.
       */
      const unfinished = (d: Detection): boolean => {
        const end = d.verses[d.verses.length - 1]
        if (!end || before.found.some((b) => b.ref === d.ref)) return false
        // Unless the chapter has no verse it could grow into (see growsInto).
        if (growing !== null && end.verse === growing) return growsInto === null || growsInto <= verseCount(end.bookIndex, end.chapter)
        // Said the other way round, the chapter is what grows: "verse seven of Psalm seventy", and then "eight".
        if (growing !== null && end.chapter === growing && CHAPTER_LAST.test(line)) return growsInto === null || growsInto <= (bookByIndex(end.bookIndex)?.chapters ?? 0)
        /*
         * Psalm 119 is the one chapter with verses past a hundred. On s12 (13
         * Dec) the unsettled words read "Psalm one one nine verse one" half a
         * second before "one oh five", and 119:1 went up for four seconds.
         */
        return frontOfHundred && end.verse === 1 && verseCount(end.bookIndex, end.chapter) >= 100
      }
      const colon =/\d{1,3}\s*:\s*\d{1,3}/.test(said)
      /*
       * And a verse named a few words after its chapter, as the settled path
       * reads it (see verseLaterInLine).
       *
       * On 8 Dec the unsettled words had "Matthew twenty seven, and I think
       * verse forty three it says" and "Luke chapter eighteen the Bible is
       * speaking from verse eleven that two people" two and three seconds
       * before they settled; no colon comes of words between the chapter and
       * the verse, so nothing went up until they did (verse audit). The verse
       * is the chapter's own by construction: the one named after it, before
       * the next reference.
       */
      const verseWord = VERSE_NAMED_OR_VERSUS.test(said) || ORDINAL_VERSE.test(said) || rangeAfterVerseWord(said) !== null
      const tiered = colon || verseWord ? preferVerses(tier1(line, true)) : []
      const ownColon = colon ? tiered.filter(ownVerse) : []
      // Verse 1 said outright is the bare chapter's reference, and new all the same (see verseAfterChapter).
      const outright = (d: Detection): boolean => d.chapterOpening === false && !tiered.includes(d) && !ownColon.some((t) => t.ref === d.ref)
      const later = verseWord
        ? verseLaterInLine(line, tiered).filter((d) => outright(d) || (!isChapterOpener(d) && ![...tiered, ...ownColon].some((t) => t.ref === d.ref)))
        : []
      const named = [...ownColon, ...later]
      /*
       * Or a chapter of the book in hand named again with its verse (see
       * chapterNamedAgain), in the sentence still being said or across the stop
       * before it: "Chapter Twenty Nine Verse Two", "If you look at the verse,
       * Two of twenty nine", "in chapter 25. | Verse one he said" (8 Dec verse
       * audit, each up only once settled, or not at all).
       */
      {
        const sentences = line.split(/(?<=[.!?])\s+/)
        const before = sentences[sentences.length - 2] ?? ''
        // Not after a sentence that names a book: "Let's go to Romans. Chapter 8 verse 1" is Romans.
        const bookBefore = namesAnyBook(before)
        const again = bookBefore ? [] : chapterNamedAgain(sentences[sentences.length - 1] ?? '', before.split(/\s+/).slice(-3).join(' '))
        named.push(...again.filter((d) => !named.some((n) => n.ref === d.ref)))
        /*
         * And "verse 17, 28" where the chapter in hand has no verse 28, or
         * "verse 2 25" where chapter 25 was named lately (see carriedVerse).
         * Not while a verse these words raised in another book has yet to
         * settle: the book in hand is the settled words', and may be behind.
         */
        const last = sentences[sentences.length - 1] ?? ''
        const inHand = anchor?.book.toLowerCase()
        const unsettledUp = [...awaitingSettle].some(([key, at]) => Date.now() - at < SETTLE_MS && REF_PARTS.exec(key)?.[1] !== inHand)
        const moved =
          bookBefore || again.length || unsettledUp || namesAnyBook(last)
            ? []
            : carriedVerse(last, before.split(/\s+/).slice(-3).join(' '), true, before.split(/\s+/).slice(-EARLIER_WORDS).join(' '))
        named.push(...moved.filter((d) => !named.some((n) => n.ref === d.ref)))
      }
      const inLine = named.filter((d) => !unfinished(d))
      lastProvisional = { line, found: inLine, at: Date.now() }
      const raise = (found: Detection[]): void => {
        for (const said of found) {
          /*
           * The chapter heard first, when these words change only how it
           * sounded (see chapterHeardFirst). And a psalm heard a digit at a
           * time, as on the settled path (see asPsalmByDigits): the settled
           * "Psalm 13:6?" goes on as the paragraph grows, and was raised again
           * from it as Psalm 13:6 (8 Dec audit).
           */
          const detection = keepOutright(said, asPsalmByDigits(said) ?? chapterHeardFirst(said, arrived) ?? said)
          if (echo(detection.ref) && !saidOutright(detection)) continue
          // Nor once the settled words have lost its units, and the words after them carry that on (see unitsLost).
          if (unitsLostFromUnsettled(detection.ref)) continue
          // Nor a verse raised lately, said again under another book's name (see underAnotherName).
          if (underAnotherName(detection.ref)) continue
          openingsHeld.delete(dedupeKey(detection.ref))
          remember(detection.ref)
          awaitingSettle.set(dedupeKey(detection.ref), Date.now())
          if (detection.kind === 'direct') noteChapters(detection)
          onDetection({ ...detection, heardAt, settled: false })
          armOpening(detection)
        }
      }
      /*
       * A tens that nothing follows for a moment was the whole number: the
       * speaker drew breath after "verse twenty", and no update came to say so.
       */
      if (unfinishedTimer) clearTimeout(unfinishedTimer)
      unfinishedTimer = null
      const waiting = named.filter(unfinished)
      if (waiting.length) {
        unfinishedTimer = setTimeout(() => {
          unfinishedTimer = null
          if (lastProvisional.line !== line) return
          lastProvisional = { ...lastProvisional, found: [...lastProvisional.found, ...waiting] }
          raise(waiting)
        }, UNFINISHED_MS)
        unfinishedTimer.unref?.()
      }
      /*
       * A chapter the settled words left waiting for its verse, finished by
       * the unsettled words of the next paragraph.
       *
       * On 8 Dec "Acts chapter 1 in verse." settled and the next words were
       * "Eight he said, and you will receive"; Acts 1:8 waited 3.6 s for them
       * to settle. "Matthew 20." and then "Two from thirty seven to forty" was
       * Matthew 22:37-40, its twenty-two cut in half, and waited 7 s (verse
       * audit). The book and chapter are the settled words', so the chapter
       * is what a bare verse after it belongs to, as on the settled path.
       */
      if (!inLine.length && pending) {
        const held = pending
        const finished = finishedPending(held, line).filter((d) => !unfinished(d))
        if (finished.length) {
          if (pendingTimer) clearTimeout(pendingTimer)
          pendingTimer = null
          pending = null
          lastProvisional = { ...lastProvisional, found: finished }
          raise(finished)
          const first = finished[0]?.verses[0]
          if (first) anchor = { book: first.book, bookIndex: first.bookIndex, chapter: first.chapter, at: Date.now() }
          return
        }
      }
      if (!inLine.length) return
      const namedNow = new Set(arrived ? preferVerses(tier1(arrived, true)).map((d) => d.ref) : [])
      /*
       * Nor one the settled words these go on from read, and these do not
       * read again: the settled path has had it, and put it up, held it or
       * passed it over. On 12 Apr (verse audit, 8 Dec night) the unsettled
       * words had "Philippians chapter two verse five" and 2:5 went up; the
       * paragraph settled as "Philippians chapter 2, verse 3:5 says,
       * Philippians 2:5 says", and the next words to arrive, "And it was",
       * raised 2:3 from it over the verse being read.
       */
      const settledEnd = lastLine ? line.lastIndexOf(lastLine.slice(-SETTLED_TAIL_CHARS)) : -1
      const tail = settledEnd >= 0 ? line.slice(settledEnd + Math.min(SETTLED_TAIL_CHARS, lastLine.length)) : ''
      let tailRead: Set<string> | null = null
      const readBefore = (d: Detection): boolean => {
        if (settledEnd < 0 || !lastLineRefs.has(readAs(d))) return false
        /*
         * Not a chapter's first verse these words now ask for outright: "In
         * chapter eight." settled and held the chapter for the operator, and
         * "And verse one" came after it. The verse went up from the settled
         * words instead, 4.5 s late on one of 28 services (17 Dec audit).
         */
        const first = d.verses[0]
        if (first && isChapterOpener(d) && new RegExp(String.raw`\bverses?\s+${first.verse}\b`, 'i').test(normaliseNumberWords(tail))) return false
        tailRead ??= new Set(tail.trim() ? preferVerses(tier1(tail, true)).map((t) => t.ref) : [])
        return !tailRead.has(d.ref)
      }
      raise([
        ...newlySaid(inLine, before.found).filter((d) => !readBefore(d)),
        ...inLine.filter((d) => namedNow.has(d.ref) && before.found.some((b) => b.ref === d.ref))
      ])
    },

    onFinalLine(text: string, heardAt?: number): void {
      const line = text.trim()
      if (!line) return

      /*
       * The verse the last settled words ended on, now the words after it
       * have settled: put right by them (another verse of its chapter, its
       * number in these words), or let go before what they say.
       */
      if (tailHeld) {
        const held = tailHeld
        const first = held.detections[0]?.verses[0]
        const said = normaliseNumberWords(newWordsOf(lastLine, line))
        const putRight =
          first !== undefined &&
          readLine(line).some(
            (d) =>
              d.ref !== held.detections[0]?.ref &&
              d.verses[0]?.bookIndex === first.bookIndex &&
              d.verses[0]?.chapter === first.chapter &&
              new RegExp(`\\b${d.verses[0]?.verse}\\b`).test(said)
          )
        releaseTail(!putRight)
      }

      /*
       * Everything raised from this line carries when it was heard. A chapter
       * held back for its verse is measured from these words too, so its wait
       * counts; one resolved only once the bible has loaded is measured from
       * the line that let it through, which understates it, and happens only
       * in the first seconds after the app starts.
       */
      const anchorOn = (detection: Detection): void => {
        const first = detection.verses[0]
        if (detection.kind === 'direct' && first) {
          anchor = {
            book: first.book,
            bookIndex: first.bookIndex,
            chapter: first.chapter,
            at: Date.now()
          }
        }
      }
      /** References these words name again in their own words, not the settling of an unsettled raise (see Detection.saidNow). */
      let saidNowHere = new Set<string>()
      const emit = (found: Detection[]): void => {
        for (const said of found) {
          // A psalm the unsettled words gave a digit at a time (see psalmsByDigits), or the chapter heard first (see chapterHeardFirst).
          const kept = chapterHeardFirst(said, newWordsOf(lastLine, line))
          const detection = keepOutright(said, asPsalmByDigits(said) ?? kept ?? said)
          const key = dedupeKey(detection.ref)
          // The first verse of a chapter held for the operator is not its echo: it is the verse now (see heardCitations).
          const heldAt = openingsHeld.get(key)
          const opened = (confirmingOpening && !detection.chapterOpening && heldAt !== undefined && Date.now() - heldAt < HEARD_CITATION_MS) || saidOutright(detection)
          if (echo(detection.ref) && !opened) {
            // Still the chapter a bare verse after it belongs to, as a settled echo is (see settling).
            if (kept) anchorOn(kept)
            continue
          }
          // The top of a chapter one of whose verses is already up — see versesUp.
          if (isChapterOpener(detection) && detection.chapterOpening !== false && verseOfChapterUp(detection)) continue
          // The unsettled words' reference with its units lost — see unitsLost.
          if (unitsLostFromUnsettled(detection.ref)) continue
          openingsHeld.delete(key)
          remember(detection.ref)
          anchorOn(detection)
          if (detection.kind === 'direct') noteChapters(detection)
          onDetection({ ...detection, heardAt, settled: true, ...(saidNowHere.has(detection.ref) ? { saidNow: true } : {}) })
          /*
           * A chapter held for the operator goes up as its first verse once that
           * verse is read (8 Dec audit: "in that Psalm 136. He said, oh, give
           * thanks unto the Lord" was held and never went up).
           */
          armOpening(detection)
        }
      }

      /*
       * Anything understood earlier whose words were not available then.
       *
       * Tried before this line is read, so a reference recovers as soon as the
       * bible has finished loading rather than waiting for the preacher to say
       * it again — which he will not.
       */
      if (unresolved.length) {
        const now = Date.now()
        const still: typeof unresolved = []
        for (const held of unresolved) {
          if (now - held.at > RESOLVE_WINDOW_MS) continue
          let verses: Verse[] = []
          try {
            verses = ctx.services.bible?.verses(translation(), held.ref) ?? []
          } catch {
            verses = []
          }
          if (verses.length) emit([build('direct', held.label, verses, 100, held.text)])
          else still.push(held)
        }
        unresolved = still
      }

      const clearPending = (): void => {
        if (pendingTimer) clearTimeout(pendingTimer)
        pendingTimer = null
        pending = null
      }

      /* A chapter that waited goes up, unless a verse went up while it waited (see versesRaised). */
      const letGo = (held: NonNullable<typeof pending>): void => {
        // Nor while a verse these words ended on is held a moment (see the hold below): it is what the chapter waited for.
        if (versesRaised > held.seq || tailHeld !== null) return
        held.emit(held.detections)
      }

      /*
       * A chapter waiting for its verse: let go after `ms`, unless the speaker
       * is still saying it then, in which case it waits a pass more.
       */
      const hold = (held: NonNullable<typeof pending>, ms: number): void => {
        if (pendingTimer) clearTimeout(pendingTimer)
        pending = held
        pendingTimer = setTimeout(() => {
          pendingTimer = null
          if (pending !== held) return
          if (stillSaying(held)) {
            hold(held, PENDING_RECHECK_MS)
            return
          }
          pending = null
          letGo(held)
        }, ms)
        pendingTimer.unref?.()
      }

      /*
       * Finish the reference the last window started, if this one does.
       *
       * Only when the words after it open with a bare number: the whole point
       * is that the recogniser split "Judges four verse one" across the cut,
       * not that any two lines may be glued together.
       *
       * The words after it, and not this line. The line is the last three
       * paragraphs and opens on the oldest of them, so it almost never opened
       * with the number, and gluing it to the held line put the cut between
       * two paragraphs that were never said one after the other.
       */
      /* A chapter this line did not finish, let go once the line's own references are out. */
      let waited: NonNullable<typeof pending> | null = null
      if (pending) {
        const held = pending
        clearPending()
        let completed = false
        const after = newWordsOf(held.line, line)
        if (opensWithBareNumber(after)) {
          const joined = preferVerses(tier1(`${held.line} ${after}`))
          const better = joined.filter(
            (candidate) =>
              !isChapterOpener(candidate) &&
              held.detections.some((chapter) => candidate.ref.split(':')[0] === chapter.ref.split(':')[0])
          )
          if (better.length) {
            emit(better)
            completed = true
          } else if (
            /*
             * Or put right: "Matthew chapter 6." waiting, and then "Chapter
             * seven" (see renamedChapter). The chapter it was is not one to go
             * up after the one it became.
             */
            joined.some(
              (candidate) =>
                isChapterOpener(candidate) &&
                held.detections.some(
                  (chapter) =>
                    chapter.verses[0]?.bookIndex === candidate.verses[0]?.bookIndex &&
                    chapter.verses[0]?.chapter !== candidate.verses[0]?.chapter
                )
            )
          ) {
            completed = true
          }
        }
        // Nothing finished it, so the chapter was what was meant after all — unless it is still being said.
        if (!completed) {
          if (stillSaying(held)) hold(held, PENDING_RECHECK_MS)
          else waited = held
        }
      }

      /*
       * Only what the new words said.
       *
       * The line is the last three paragraphs, so it holds every reference of
       * the last minute and a half, and the echo guard forgets one after ten
       * seconds. So a paragraph arriving later raised them all again: "and
       * back to Genesis 1 verse 1" brought Exodus 1:1, said eleven seconds
       * before it, up after Genesis — the last card, and with Auto live on the
       * verse left on the screens. A reference is new when the words that just
       * arrived name it — read as the window reads it, which has the book a
       * bare number belongs to — or when the window holds it and the line
       * before did not, which is a reference the cut had split in two.
       */
      const arrived = newWordsOf(lastLine, line)
      if (arrived) noteChaptersSaid(arrived)
      const inWindow = readLine(line)
      const before = lastLine ? readLine(lastLine) : []
      const namedNow = new Set(arrived ? readLine(arrived).map((d) => d.ref) : [])
      const saidNow = [
        ...newlySaid(inWindow, before),
        ...inWindow.filter((d) => namedNow.has(d.ref) && before.some((b) => b.ref === d.ref)),
        // Verse 1 said outright where the line before held only its chapter (see verseAfterChapter).
        ...inWindow.filter((d) => d.chapterOpening === false && before.some((b) => b.ref === d.ref && b.chapterOpening !== false))
      ]
      /*
       * Or it is being read out now.
       *
       * The reference an earlier paragraph named comes round again when the
       * words arriving are its verse: "can we have that scripture, 2
       * Corinthians chapter 10, verse five" said while a song still held the
       * screens, and then "bringing every thought into captivity to the
       * obedience of Christ" once it had gone. That is the moment the verse
       * belongs on the screens, and the only thing that ever put it there was
       * the stale re-raise above, which put up anything in the window —
       * Mark 11:2 and 11:23 by turns, every few seconds, while Mark 11:23 was
       * read. Now only the one whose words are being spoken.
       */
      const beingRead = arrived
        ? inWindow.filter(
            (d) =>
              !saidNow.some((s) => s.ref === d.ref) &&
              d.verses.length > 0 &&
              overlapScore(arrived, d.verses.map((v) => v.text).join(' ')) >= READ_ALONG
          )
        : []
      /*
       * The settled reading of words already acted on is not the verse said
       * again. It is what the chapter a bare "verse 5" belongs to is taken
       * from, which the unsettled path deliberately leaves alone.
       */
      const settling = saidNow.filter((d) => {
        const key = dedupeKey(d.ref)
        const at = awaitingSettle.get(key)
        if (at === undefined) return false
        awaitingSettle.delete(key)
        return Date.now() - at < SETTLE_MS
      })
      for (const detection of settling) anchorOn(detection)
      /*
       * Named in the words that just settled, and not the settling of the
       * unsettled words' own raise: said again. On 19 Jul (verse audit, 9 Dec)
       * the texts were listed, "1 Corinthians 3:11, Psalm 11:3, Matthew 7:24 to
       * 27", and then each read under its name; the unsettled words had
       * nothing new for the second naming (the first was ten seconds before),
       * and Auto live refused the settled one as a repeat while Matthew 7 was
       * on the screens. Marked, it may go up again (see Detection.saidNow).
       */
      {
        const firstOf = (ref: string): string => ref.replace(/-\d+$/, '')
        const settled = new Set(settling.map((d) => firstOf(d.ref)))
        saidNowHere = new Set([...namedNow].filter((ref) => !settled.has(firstOf(ref))))
      }
      /*
       * A verse cited a moment ago whose reading names another verse of the
       * same number (see slipCorrected) — in place of the passage it belongs
       * to coming round again, which says less.
       */
      const citedBefore = lastCited
      if (citedBefore && arrived) citedBefore.reading = citedBefore.reading ? `${citedBefore.reading} ${arrived}` : afterCitation(arrived, citedBefore.verse)
      const corrected = arrived ? slipCorrected().filter((c) => !saidNow.some((d) => d.ref === c.ref)) : []
      const parsed = [
        ...beingRead.filter((d) => !corrected.some((c) => d.verses.some((v) => v.ref === c.ref))),
        ...corrected,
        ...saidNow.filter((d) => !settling.includes(d))
      ]
      /*
       * Nothing named in the words that just arrived, but a verse number given
       * on its own belongs to whatever chapter was last named out loud.
       *
       * Asked of those words and not of the line, because the line is the last
       * three paragraphs: it always holds the chapter that was named, so the
       * carry never ran, and its first "verse five" would have been read
       * before the "verse six" just said. Walking Romans 8 verse by verse
       * stopped at the first verse. Per arrival it is the rule it always was.
       */
      const lineWords = line.split(/\s+/).filter(Boolean)
      const fresh = arrived.split(/\s+/).filter(Boolean).length
      const lead = lineWords.slice(Math.max(0, lineWords.length - fresh - 3), lineWords.length - fresh).join(' ')
      const earlier = lineWords.slice(Math.max(0, lineWords.length - fresh - EARLIER_WORDS), lineWords.length - fresh).join(' ')
      // Or a chapter of the book in hand named again with its verse (see chapterNamedAgain).
      const placed = arrived && !readLine(arrived).length && !saidNow.length ? chapterNamedAgain(arrived, lead) : []
      /*
       * Not the verses of a reference these words finished. On 11 Oct "Titus
       * chapter 2, from verse." settled, and then "From verse 11 to 12": the
       * line read Titus 2:11-12, and the same numbers carried onto the chapter
       * last placed put Ephesians 2:11-12 up after it (verse audit, 8 Dec
       * night).
       */
      const numbers = (d: Detection): string => `${d.verses[0]?.verse}-${d.verses[d.verses.length - 1]?.verse}`
      const carried = (placed.length ? placed : arrived && !readLine(arrived).length ? carriedVerse(arrived, lead, false, earlier) : []).filter(
        (c) => !saidNow.some((d) => !isChapterOpener(d) && numbers(d) === numbers(c))
      )
      if (carried.length && !placed.length) {
        const first = carried[0]?.verses[0]
        const last = carried[0]?.verses[carried[0].verses.length - 1]
        if (first) lastCarried = { bookIndex: first.bookIndex, verse: first.verse, endVerse: last && last.verse !== first.verse ? last.verse : undefined, at: Date.now() }
      }
      /*
       * Never a reference said before one the unsettled words already put up.
       *
       * On 29 Nov the preacher said "Psalm eighteen from verse four. Psalm 18
       * from verse 44.", putting himself right in one breath. The unsettled
       * words raised 18:44; when the paragraph settled, 18:4 was new in it and
       * went up over the verse he was reading, and Auto live then kept 18:44
       * off as a repeat. A reference the unsettled words raised marks where
       * the speaker is in the settled ones, and what they name before it he
       * has moved past.
       */
      const passed = ((): Set<string> => {
        const raised = new Set(settling.map((d) => d.ref))
        if (!raised.size || !arrived || !parsed.some((d) => !raised.has(d.ref))) return new Set()
        const words = arrived.split(/\s+/).filter(Boolean)
        let from = -1
        for (let k = words.length - 1; k > 0 && from < 0; k -= 1) {
          if (readLine(words.slice(k).join(' ')).some((d) => raised.has(d.ref))) from = k
        }
        if (from <= 0) return new Set()
        const after = new Set(readLine(words.slice(from).join(' ')).map((d) => d.ref))
        return new Set(readLine(words.slice(0, from).join(' ')).map((d) => d.ref).filter((ref) => !after.has(ref) && !raised.has(ref)))
      })()
      const direct = [...parsed, ...carried.filter((c) => !parsed.some((p) => p.ref === c.ref))].filter((d) => !passed.has(d.ref))
      /*
       * A chapter-only reference at the very end of a line is provisional; one
       * in the middle is not, because the speaker moved on without giving a
       * verse. The end of a line is its number, or its number and "verse"
       * (see OPEN_ENDED).
       */
      // Normalised, because "Genesis one" ends on a number that is a word.
      const trailing = OPEN_ENDED.test(normaliseNumberWords(line))
      /*
       * Nor has a speaker moved on who has said a few words after the chapter.
       * On s13 of 2 October NVIDIA settled "In Genesis chapter 8, now it says."
       * and the next words were "Eighteen verse twelve" — Genesis 18:12, the
       * chapter misheard — and Genesis 8:1 went up for the second before it.
       * A chapter named in the last few words of the line waits like one at
       * its very end, and the words after it decide (see stillSaying).
       */
      const nearEnd = (d: Detection): boolean => {
        const bible = ctx.services.bible
        const first = d.verses[0]
        if (!bible || !first) return false
        const tail = line.split(/\s+/).filter(Boolean).slice(-CHAPTER_TAIL_WORDS).join(' ')
        try {
          return bible.parse(normaliseForDetection(tail)).some((r) => r.bookIndex === first.bookIndex && r.chapter === first.chapter)
        } catch {
          return false
        }
      }
      /*
       * Not a verse one the speaker named. `isChapterOpener` reads the
       * reference, and "Genesis 1 verse 1" comes out as the same Genesis 1:1 a
       * bare "Genesis 1" does; the words tell them apart, as on the unsettled
       * path (see onProvisionalLine), because a colon is in the normalised
       * words only where a verse was said. Held, a named verse one was let go
       * only if no other verse went up while it waited, so "Turn to Genesis 1
       * verse 1" followed by another citation within the wait never reached
       * the panel.
       */
      const verseSaid = (d: Detection): boolean => {
        const first = d.verses[0]
        if (!first) return false
        const tail = line.split(/\s+/).filter(Boolean).slice(-CHAPTER_TAIL_WORDS).join(' ')
        return new RegExp(`\\b${first.chapter}\\s*:\\s*${first.verse}\\b`).test(normaliseForDetection(tail))
      }
      const provisional = direct.filter((d) => isChapterOpener(d) && d.chapterOpening !== false && !verseSaid(d) && (trailing || nearEnd(d)))
      /*
       * Held for its verse, a chapter is still the one last named out loud,
       * as it is once it goes up. On 11 Oct "Titus chapter 2, from verse."
       * was held, a verse went up from the unsettled words meanwhile so it
       * never did, and the next "verse 11 to 12" went to Ephesians 2, named a
       * minute and a half before (verse audit, 8 Dec night).
       */
      for (const d of provisional) anchorOn(d)
      /*
       * Nor, for a moment, a verse new in these words that they end on: the
       * number may be the front of the one said next. On 19 Jul, 28 Jun and
       * 27 Sep (verse audit, 9 Dec) "verse 8." was the front of eighteen,
       * "verse 20." of twenty-four and "verse 2." of twelve, and each went up
       * for half a second to a second and a half. Held until the words after
       * it open with anything but a number, or settle (see the top of this
       * function), or TAIL_HOLD_MS.
       */
      // The words as said, not as the rewrites order them: "verse 3 to 4, Psalm 114." ends on the chapter said again.
      const tailNumber = endNumber(line)
      /*
       * Unless the words before these already ended on it: the number stood
       * through an update, so the speaker stopped there. "Isaiah 41, verse 7"
       * and "to verse 9" each ended the unsettled words a second before they
       * settled, and holding them only made them late (verse audit, 9 Dec).
       */
      const stood = tailNumber !== undefined && endedOn === tailNumber
      // Only a number another may grow from: a units ("8", "eighteen"; "3", "thirty-one") or a round tens ("20", "twenty-four").
      const mayGrow = (n: number): boolean => (n >= 1 && n <= 9) || (n >= 20 && n % 10 === 0)
      const endsOn = (d: Detection): boolean => {
        const last = d.verses[d.verses.length - 1]
        return tailNumber !== undefined && !stood && d.kind === 'direct' && !isChapterOpener(d) && last !== undefined && last.verse === Number(tailNumber) && mayGrow(last.verse)
      }
      const toSend = direct.filter((d) => !provisional.includes(d))
      const tail = toSend.filter(endsOn)
      emit(toSend.filter((d) => !tail.includes(d)))
      if (tail.length) {
        releaseTail(true)
        tailHeld = { detections: tail, line, seq: versesRaised, emit }
        tailTimer = setTimeout(() => releaseTail(true), TAIL_HOLD_MS)
        tailTimer.unref?.()
      }
      if (arrived) readHeardCitations(arrived, [...inWindow, ...direct], emit)

      /*
       * A reference the recogniser split in half.
       *
       * Lines arrive one recogniser window at a time, and a window is cut on a
       * pause — which can land in the middle of "Revelation ten verse two",
       * leaving "Revelation ten" in one line and "verse two" in the next.
       * Neither half parses, so a reference the preacher said perfectly
       * clearly was never detected. Joined with the line before it, it is.
       *
       * Only across a boundary that was not the end of a sentence: whisper
       * punctuates what it believes to be a full stop, and joining across one
       * of those is how "…in chapter 3." and "16 people were there" would
       * become a phantom 3:16.
       */
      const previous = lastLine
      /*
       * Joining across the cut.
       *
       * Normally not across a sentence end — that is how "…in chapter 3." and
       * "16 people were there" would become a phantom 3:16. But a line that
       * ends on a book name with no number after it is an unfinished
       * reference whatever punctuation the recogniser put on it: "Revelations."
       * followed by "One verse one." is one sentence that was cut in half, and
       * whisper ends almost every window with a full stop.
       *
       * Joined to the words that arrived after it, not to this line. The line
       * is the last three paragraphs and opens on the oldest of them, so the
       * join put the end of the window before next to the start of one said a
       * minute earlier. On s08 the previous window ended "we are going to thank
       * him again in Luke." and this one opened on "One minute of God
       * withdrawing that edge" — "Luke. One" — and Luke 1:1 went up while the
       * preacher was announcing Luke 17:11-19.
       */
      const unfinished = previous ? endsOnBookName(previous) : false
      if (previous && arrived && (unfinished || !/[.!?]["')\]]*\s*$/.test(previous))) {
        /*
         * A chapter the join reads at the end of these words waits for its
         * verse like one the line reads there (see `provisional`). The join
         * put it straight up: on the s13 re-play of 2 October "we have a" /
         * "We have example of Sarah in Genesis chapter 8." went up as Genesis
         * 8:1 five seconds before the Genesis 18:12 being said.
         */
        const joined = newlySaid(preferVerses(tier1(`${previous} ${arrived}`)), before)
        const waits = (d: Detection): boolean =>
          isChapterOpener(d) && !verseSaid(d) && (provisional.some((p) => p.ref === d.ref) || trailing || nearEnd(d))
        for (const d of joined) if (waits(d) && !provisional.some((p) => p.ref === d.ref)) provisional.push(d)
        emit(joined.filter((d) => !waits(d)))
      }

      // Or one it cited past the end of its chapter, when no verse went up from it (see citedPastTheEnd).
      if (arrived && lastCited === citedBefore) {
        const slipped = citedPastTheEnd(arrived)
        if (slipped) lastCited = { verse: slipped, at: Date.now(), reading: '' }
      }
      // A verse this line cited, read in the words it was cited in (see slipCorrected).
      if (lastCited && lastCited !== citedBefore && arrived) {
        lastCited.reading = afterCitation(arrived, lastCited.verse)
        emit(slipCorrected())
      }

      // The chapter the last line left waiting, now that this line's own references are out; then this line's.
      if (waited) letGo(waited)
      /*
       * Not a chapter the echo guard has just seen: held, it would outlast
       * the guard and go up again. On s12 "John chapter six" went up, and nine
       * seconds later "John chapter 6 I'm ready" waited and came back.
       */
      const waiting = provisional.filter((d) => !seen(d.ref))
      if (waiting.length) hold({ detections: waiting, line, since: Date.now(), seq: versesRaised, emit }, PENDING_MS)


      /*
       * Only what is new in this line joins the window.
       *
       * The app hands over the last three paragraphs joined, again each time
       * one grows, so consecutive lines are mostly the same words. Kept whole,
       * the window held each sentence three and four times over, the pass
       * asked about stale text, and the start of "what is new" landed in the
       * wrong place — so reading more earlier chunks made a quotation split by
       * a pause score lower, John 3:16 at 80 where the newest line alone gave
       * 96. Reduced to what each line added, the window is a list of arrivals
       * again and PRIOR_LINES is how many of them go along for context.
       */
      lastLine = line
      lastLineRefs = new Set(inWindow.map(readAs))
      if (arrived) window.push(arrived)
      if (window.length > PRIOR_LINES + 1) window = window.slice(-(PRIOR_LINES + 1))

      /*
       * And nothing to guess at where the speaker announced what he is reading.
       *
       * Tier 2 asks which verse this text resembles. When tier 1 has already
       * parsed a chapter and verse out of the same text there is no question
       * left to ask, and the answer is a second, different reference drawn
       * from the words of the first one. Watched on a recorded service: the
       * preacher said "Isaiah 59 verse 1", tier 1 got it exactly, and tier 2
       * offered Isaiah 38:4 from the same sentence — which went to the
       * screens, because the duplicate guard only ever compared references to
       * each other and these two were not the same reference.
       *
       * Per line, not per service: a passage read on after its announcement
       * arrives in later lines, and those are still tier 2's to find.
       *
       * A list of chapters is an announcement too, though it puts nothing up
       * (see chaptersListed): "Song of Solomon chapter 1 and two, they started
       * singing their song of love" is not a sentence to find a verse in.
       */
      const announced =
        inWindow.length > 0 || direct.length > 0 || provisional.length > 0 || chaptersListed(normaliseForDetection(line)).size > 0

      /*
       * Read now, while the words are arriving, not when the pass gets round
       * to them: the whole point is that the window outlives the singing.
       */
      if (roomIsSinging()) sungAt = Date.now()
      const sung = Date.now() - sungAt < SUNG_WORDS_LINGER_MS

      // The same paragraph handed over again adds nothing to ask about, and must
      // not supersede the pass that is already asking about it.
      if (!arrived) return

      const gen = ++generation
      const snapshot = [...window]
      queue = queue
        .then(async () => {
          // A newer line has already superseded this window — drop the work.
          if (gen !== generation) return
          const found = announced || sung ? [] : await tier2(snapshot, line)
          if (gen !== generation) return
          for (const detection of found) {
            if (seenAsParaphrase(detection.ref)) continue
            rememberParaphrase(detection.ref)
            onDetection({ ...detection, heardAt, settled: true })
          }
        })
        .catch(() => undefined)
    },

    async detectNow(text: string): Promise<Detection[]> {
      const line = text.trim()
      if (!line) return []
      const direct = readLine(line)
      const taken = new Set(direct.map((d) => dedupeKey(d.ref)))
      const paraphrase = await tier2([line], line)
      return [...direct, ...paraphrase.filter((d) => !taken.has(dedupeKey(d.ref)))]
    },

    screensMoved(): void {
      if (tailHeld) tailHeld.overtaken = true
    },

    reset(): void {
      recent.clear()
      recentParaphrases.clear()
      raisedLast = null
      raisedAt.clear()
      returned.clear()
      window = []
      lastLine = ''
      lastLineRefs = new Set()
      lastProvisional = { line: '', found: [], at: 0 }
      awaitingSettle.clear()
      heardCitations = []
      citationsHeard.clear()
      openingsHeld.clear()
      chaptersNamed.clear()
      chaptersSaid = []
      lastCarried = null
      generation++
      if (pendingTimer) clearTimeout(pendingTimer)
      pendingTimer = null
      pending = null
      if (unfinishedTimer) clearTimeout(unfinishedTimer)
      unfinishedTimer = null
      releaseTail(false)
      anchor = null
      unresolved = []
      versesUp = []
      announcedTexts = []
      lastCited = null
      sungAt = -Infinity
    }
  }
}
