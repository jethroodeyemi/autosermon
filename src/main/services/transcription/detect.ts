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
import { makeId } from '../../../shared/defaults'
import { booksHeardAs, repairHeardBooks } from './books-heard'
import { AMBIGUOUS_ALIASES, bookByIndex, bookNamePattern, findBook, normaliseBookKey, verseCount } from '../bible/books'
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
      const match = /^([^\w]*)([\w'’]*)(.*)$/.exec(piece)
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
      // 20 + 3, or 100 + 19; otherwise the numbers are separate (3, then 16).
      if ((current % 100 === 0 && value < 100) || (current % 10 === 0 && current < 100 && value < 10)) {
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
    const numeric = ONES[lower] ?? TENS[lower] ?? (lower === 'hundred' ? 100 : undefined) ?? ordinal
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
    else if (armed && JOIN_WORDS.has(lower)) armed = true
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

export const canonicaliseRefs = (text: string): string =>
  text
    .replace(
      /\bchapters?\s+(\d+)\s*,?\s*(?:and\s+|from\s+)?(?:verses?|versus)\s+(\d+)\s*(?:-|–|through|thru|to|until)\s*(\d+)/gi,
      '$1:$2-$3'
    )
    .replace(/\bchapters?\s+(\d+)\s*,?\s*(?:and\s+|from\s+)?(?:verses?|versus)\s+(\d+)/gi, '$1:$2')
    .replace(/\bchapters?\s+(\d+)/gi, '$1')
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
 * "twenty eighth". An ordinal only ever ends one — "first two" is a count, and
 * the run is what the number pass would read, so that it reads the same value.
 */
const NUMBER_TOKEN = String.raw`${CARDINAL_WORDS}|hundred`
const WORD_RUN = String.raw`(?:${NUMBER_TOKEN})(?:(?<=\bhundred)[\s-]+and|[\s-]+(?:${NUMBER_TOKEN}))*(?:[\s-]+(?:${ORDINAL_WORDS}))?`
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
const SPOKEN_REF = new RegExp(
  String.raw`((?:the\s+)?(?:book|gospel|letter|epistle)\s+of\s+)?\b(${bookNamePattern()})\b[,\s]+(?:chapters?[,\s]+)?(${NUMBER_RUN})([,\s]+(?:verses?[,\s]+|first\s+)?)(${NUMBER_RUN})(?!\s*(?:${COUNTED_NOUNS}|${NUMBER_TOKEN}|${ORDINAL_WORDS}|\d)\b)`,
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
      // An everyday word for a name needs the phrase in front of it.
      if (!BOOK_WORDS.has(normaliseBookKey(name.trim())) && !lead) return whole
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
      const verse = spokenNumber(verseText)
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
      if (!/[,;:]|verses?|first/i.test(gap)) {
        const last = spokenNumbers(chapterText).slice(-1)[0] ?? Number.NaN
        if ((last % 10 === 0 && last < 100 && verse < 10) || (last % 100 === 0 && verse < 100)) return whole
      }
      if (!(chapter >= 1 && chapter <= book.chapters)) return whole
      if (!(verse >= 1 && verse <= verseCount(book.index, chapter))) return whole
      // Nor the front of a list of chapters (see countsOnFrom).
      if (!/verses?|first/i.test(gap) && countsOnFrom(book, chapter, verse, all.slice(offset + whole.length))) return whole
      return `${lead ?? ''}${name} ${chapter}:${verse}`
    }
  )

const joinSpokenVerse = (text: string): string =>
  text.replace(
    /(?<!(?:to|through|thru|until|[-–:])\s*)(\d{1,3})\s*[.,;:]\s*(?:and\s+|from\s+)?vv?ss?\.?|(?<!(?:to|through|thru|until|[-–:])\s*)(\d{1,3})\s*[.,;:]\s*(?:and\s+|from\s+)?(?:verses?|versus)\b\.?\s*(\d{1,3})/gi,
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
    (whole: string, name: string, digits: string) => {
      const book = findBook(name.trim())
      if (!book) return whole
      const asChapter = Number(digits)
      if (asChapter >= 1 && asChapter <= book.chapters) return whole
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
const renamedChapter = (text: string): string =>
  text.replace(RENAMED_CHAPTER, (whole: string, name: string, space: string, chapterText: string) => {
    const book = findBook(name.trim())
    if (!book || AMBIGUOUS_ALIASES.has(normaliseBookKey(name.trim()))) return whole
    const chapter = Number(chapterText)
    if (!(chapter >= 1 && chapter <= book.chapters)) return whole
    return `${name}${space}chapter ${chapter}`
  })

export const normaliseForDetection = (text: string, provisional = false): string =>
  splitRunTogetherRefs(
    correctedCitations(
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
      restatedChapter(
        canonicaliseRefs(
          repairRefSeparators(
            renamedChapter(
              versesBeforeBook(
                ordinalVerses(joinSpokenVerse(normaliseNumberWords(versesBeforeBook(misheardVerse(spokenRefInWords(text, provisional), provisional)))))
              )
            )
          )
        )
      )
    )
  )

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

const stem = (word: string): string => {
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
  for (const raw of text.split(/\s+/)) {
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
const FORMULA_WORDS = new Set(['let'].map(comparable))
const FORMULA_RUN = 3
const tells = (chunk: string, verseText: string): boolean => {
  const verse = contentTokens(verseText)
  const telling = new Set<string>()
  for (const token of contentTokens(chunk)) if (verse.has(token) && !PULPIT_WORDS.has(token)) telling.add(token)
  const own = [...telling].filter((token) => !FORMULA_WORDS.has(token)).length
  if (own >= TELLING_WORDS) return true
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
const runWords = (text: string): Array<{ word: string; content: string }> =>
  text
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter(Boolean)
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
  for (const token of contentTokens(chunk)) if (verse.has(token) && !PULPIT_WORDS.has(token)) telling.add(token)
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
  if (shared < 3 && !sharesPhrase(chunk, verseText)) return 0
  return ratio
}

/** Content words in the order they were said, for the phrase test above. */
const contentSequence = (text: string): string[] =>
  text
    .split(/\s+/)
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

/**
 * Every verse-sized piece of the window worth asking about, largest first.
 *
 * `maxChunkWords` still governs when the operator has set one; zero — which is
 * the default, and reads as "no limit" — now means the scales above rather
 * than one chunk of everything.
 *
 * Only pieces that reach into the newest line are returned. The window carries
 * the lines before it so a quotation split across two of them is still found
 * whole, but those lines were already asked about when they were new, and
 * asking again every line over a four-line window is four times the work for
 * the same answer — enough of it that the pass would still be running when the
 * next line superseded it.
 */
export const quoteChunks = (words: string[], min: number, max: number, from = 0): string[] => {
  const sizes = max > 0 ? [max] : [...QUOTE_WINDOWS].sort((a, b) => b - a)
  const floor = Math.max(1, min)
  if (words.length < floor) return []
  /*
   * Citations are taken out of the whole window and of the lines before it
   * separately, so the two word counts can disagree. Clamped here rather than
   * trusted from the caller: a count that overshot would drop every piece and
   * the pass would find nothing, silently.
   */
  const newest = Math.min(Math.max(0, from), Math.max(0, words.length - 1))
  const out = new Set<string>()
  for (const size of sizes) {
    for (const [start, end] of chunkRanges(words.length, Math.min(floor, size), size)) {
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
   */
  onProvisionalLine: (text: string, heardAt?: number) => void
  /** On-demand run over arbitrary text; emits nothing. */
  detectNow: (text: string) => Promise<Detection[]>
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
/** How long unsettled words that raised a verse may take to settle. */
const SETTLE_MS = 30_000
/** How long a citation whose book could not be read waits for its reading. */
const HEARD_CITATION_MS = 45_000
/**
 * How long a chapter stays the one a bare verse belongs to.
 *
 * Long enough to walk through a passage, short enough that a verse number
 * mentioned much later is not dragged back to a chapter nobody is reading any
 * more.
 */
const ANCHOR_MS = 180_000

/**
 * A verse named on its own, with the end of its range if one is given: "verse
 * 5", "verses 5 to 7", "verse 12 to verse 14".
 */
const VERSE_NAMED = /\bverses?\s+(\d{1,3})(?:\s*(?:[-–]|\s+(?:to|through|thru|till|until)\s+(?:verses?\s+)?|\s+and\s+)\s*(\d{1,3}))?/i
/** The same, "versus" counted as the word too. */
const VERSE_NAMED_OR_VERSUS =
  /\b(?:verses?|versus)\s+(\d{1,3})(?:\s*(?:[-–]|\s+(?:to|through|thru|till|until)\s+(?:verses?\s+)?|\s+and\s+)\s*(\d{1,3}))?/i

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
    .map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ''))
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
const opensWithBareNumber = (line: string): boolean => {
  // Numbers are spoken, so "verse one" reaches here as words. The same
  // normalisation the parser uses turns them back into digits.
  const text = normaliseNumberWords(line).trim()
  /*
   * A leading "verse" or "chapter" is the strongest possible evidence that
   * this line is the rest of a reference, so it is allowed to introduce the
   * number rather than disqualify it.
   */
  const match = /^[^\w]*(?:(verse|verses|vs|v|chapter|ch)\b\.?\s*)?(\d{1,3})\b(.*)$/i.exec(text)
  if (!match) return false
  if (match[1]) return true
  const rest = match[3].trim()
  if (!rest) return true
  // A word straight after the number means it was counting something.
  return !/^[a-z]{2,}/i.test(rest)
}

/**
 * Whether a line trails off on a book name with no chapter after it.
 *
 * That is an unfinished reference by definition, so the next line is allowed
 * to complete it however the recogniser punctuated the gap.
 */
const endsOnBookName = (line: string): boolean => {
  const words = normaliseNumberWords(line)
    .replace(/[^\w\s]/g, ' ')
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
      if (detection.verses.length === 1 && !isChapterOpener(detection)) lastCited = { verse: detection.verses[0], at: now, reading: '' }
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
    const places: Array<[number, number]> = [
      ...digitEdits(cited.verse.chapter).map((c): [number, number] => [c, cited.verse.verse]),
      ...digitEdits(cited.verse.verse).map((v): [number, number] => [cited.verse.chapter, v]),
      [cited.verse.verse, cited.verse.chapter]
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
  /** Arrivals: what each line added to the one before it. */
  let window: string[] = []
  /** The last line whole, to tell what the next one adds. */
  let lastLine = ''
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
  let heardCitations: Array<{ at: number; candidates: Verse[]; reading: string }> = []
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
  const remember = (ref: string): void => keep(recent, ref)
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
  const coversWholeChapter = (ref: VerseRef): boolean => {
    const bible = ctx.services.bible
    if (!bible) return false
    if (ref.verse !== 1 || ref.endVerse === undefined || ref.endVerse <= 1) return false
    if (ref.endChapter !== undefined && ref.endChapter !== ref.chapter) return false
    try {
      const past = bible.verses(translation(), {
        ...ref,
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
  const carriedVerse = (text: string, lead = ''): Detection[] => {
    const bible = ctx.services.bible
    const held = anchor
    if (!bible || !held) return []
    if (Date.now() - held.at > ANCHOR_MS) return []

    // "Verse 4, I mean, verse 14" is verse 14 (see correctedCitations).
    const normalised = correctedCitations(normaliseNumberWords(text))
    // A book of its own means this is not a continuation.
    for (const word of normalised.toLowerCase().split(/[^a-z]+/)) {
      if (BOOK_WORDS.has(word)) return []
    }
    const match = VERSE_NAMED.exec(normalised)
    if (!match) return []

    const verse = Number(match[1])
    const endVerse = match[2] ? Number(match[2]) : undefined
    if (!Number.isFinite(verse) || verse < 1) return []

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
     * Nor when a bare number stands in front of the verse: that is a chapter
     * too, given with a book the recogniser misheard. On the GPU run of s14 the
     * settled words read "Some's 23 verse 4" where the unsettled words a second
     * earlier had "Psalms 23 verse 4", and carried onto the chapter last named
     * it put Mark 10:4 on the screens while the congregation read Psalm 23.
     * "Verse 4, verse 5" is a walk through the passage, not a chapter.
     */
    if (/(?<!verses?\s+)\b\d{1,3}\s*[,.]?\s*verses?\s+\d/i.test(normalised)) return []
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
      const plain = (w: string): string => w.toLowerCase().replace(/[^a-z0-9]/g, '')
      const before = plain(words[words.length - 2] ?? '')
      if (!/[.!?;:]/.test(last) && NUMBER_WORD.test(plain(last)) && !CUE_WORDS.has(before) && !JOIN_WORDS.has(before)) {
        return []
      }
    }
    // Nor the end of the range just cited (see endsCitedRange).
    if (endsCitedRange(`${lead} ${normalised.slice(0, match.index)}`)) return []
    const chapter = held.chapter

    const ref: VerseRef = {
      book: held.book,
      bookIndex: held.bookIndex,
      chapter,
      verse,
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
   * Narrow on purpose. Only when the line yielded exactly one reference and
   * that reference is a bare chapter: a line that already found a verse has
   * been understood, and a line naming two books gives no way to say which of
   * them the loose verse belongs to. The chapter has to contain the verse,
   * which is the same canon check `carriedVerse` makes.
   */
  const verseLaterInLine = (text: string, found: Detection[]): Detection[] => {
    const bible = ctx.services.bible
    if (!bible || found.length !== 1) return found
    const [chapterOnly] = found
    if (!isChapterOpener(chapterOnly)) return found
    // The book off the reference itself, not off the verse behind it: what is
    // wanted is what the line named, and that is what the label holds.
    const named = /^(.+)\s+(\d{1,3}):/.exec(chapterOnly.ref)
    const book = named ? findBook(named[1]) : undefined
    if (!named || !book) return found

    /*
     * After the chapter, not anywhere in the line.
     *
     * Searching the whole line read the verse the speaker had just finished
     * with. "We finished at verse 12 last week, open your Bibles to John
     * chapter 6" put John 6:12 on the screens — verse 12 of the chapter
     * before, stapled to the chapter he was opening.
     */
    const normalised = normaliseNumberWords(text)
    const chapterAt = new RegExp(`\\b${named[2]}\\b`).exec(normalised)
    if (!chapterAt) return found
    const afterChapter = chapterAt.index + chapterAt[0].length
    const match = VERSE_NAMED_OR_VERSUS.exec(normalised.slice(afterChapter))
    if (!match) return found
    // "Exodus 33 to verse 14" ends a range at 14; it does not name 14 (see endsCitedRange).
    if (endsCitedRange(normalised.slice(0, afterChapter + match.index))) return found
    const verse = Number(match[1])
    const endVerse = match[2] ? Number(match[2]) : undefined
    if (!Number.isFinite(verse) || verse < 1) return found

    const ref: VerseRef = {
      book: book.name,
      bookIndex: book.index,
      chapter: Number(named[2]),
      verse,
      ...(endVerse && endVerse > verse ? { endVerse } : {})
    }
    const label = formatRef(ref)
    if (label === chapterOnly.ref) return found
    let verses: Verse[] = []
    try {
      verses = bible.verses(translation(), ref)
    } catch {
      return found
    }
    if (!verses.length) return found
    return [build('direct', label, verses, 100, text)]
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
      for (const raw of refs) {
        // A verse the chapter does not have was misheard — see VerseRef.pastTheEnd.
        if (raw.pastTheEnd) continue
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
        const opening = coversWholeChapter(raw)
        const ref: VerseRef = opening ? { ...raw, endVerse: undefined } : raw
        const label = formatRef(ref)
        const key = dedupeKey(label)
        if (local.has(key)) continue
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
    const chunks = quoteChunks(words, para.minChunkWords, para.maxChunkWords, priorWords)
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
       * A rival is a verse that could have been offered instead. Under strict
       * matching one that shares no wording with what was said never could:
       * "fear not, for I am with you, I will strengthen you and help you" is
       * Isaiah 41:10 at 77 with every word in it, and it was held back as a
       * near-tie with Daniel 10:19 at 76, which shares none of them.
       */
      const plausible = (h: (typeof ranked)[number]): boolean =>
        !para.strict || overlapScore(chunk, h.hit.verse.text) >= 0.25
      /*
       * Only for a clear quotation, though — half its words or more. "I was
       * twenty eight when I came to faith, and that was nineteen years ago"
       * passes the gate against Genesis 11:25 on "nineteen years" alone, at
       * 0.29, and the genealogies beside it are exactly the family of verses
       * the margin is for.
       */
      const clear = para.strict && overlapScore(chunk, best.hit.verse.text) >= 0.5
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
      out.push(build('paraphrase', label, [best.hit.verse], best.percent, sourceText))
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
        // Once each: the same words handed over again are not a second citation.
        const key = `${word.toLowerCase()} ${chapter}:${verse}`
        const lastHeard = citationsHeard.get(key)
        if (candidates.length && (lastHeard === undefined || now - lastHeard >= HEARD_CITATION_MS)) {
          citationsHeard.set(key, now)
          heardCitations.push({ at: now, candidates, reading: said.slice((m.index ?? 0) + m[0].length) })
        }
      }
    }

    heardCitations = heardCitations.filter((c) => {
      const scored = c.candidates
        .map((v) => ({ v, score: overlapScore(c.reading, v.text) }))
        .sort((a, b) => b.score - a.score)
      const best = scored[0]
      if (!best || best.score < READ_ALONG || (scored[1]?.score ?? 0) >= READ_ALONG) return true
      emit([build('direct', best.v.ref, [best.v], 100, c.reading.trim())])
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
    onProvisionalLine(text: string, heardAt?: number): void {
      const line = text.trim()
      if (!line) return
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
      const inLine = /\d{1,3}\s*:\s*\d{1,3}/.test(said) ? preferVerses(tier1(line, true)).filter(ownVerse) : []
      lastProvisional = { line, found: inLine, at: Date.now() }
      if (!inLine.length) return
      const namedNow = new Set(arrived ? preferVerses(tier1(arrived, true)).map((d) => d.ref) : [])
      const fresh = [
        ...newlySaid(inLine, before.found),
        ...inLine.filter((d) => namedNow.has(d.ref) && before.found.some((b) => b.ref === d.ref))
      ]
      for (const detection of fresh) {
        if (seen(detection.ref)) continue
        // Nor once the settled words have lost its units, and the words after them carry that on (see unitsLost).
        if (unitsLostFromUnsettled(detection.ref)) continue
        remember(detection.ref)
        awaitingSettle.set(dedupeKey(detection.ref), Date.now())
        onDetection({ ...detection, heardAt, settled: false })
      }
    },

    onFinalLine(text: string, heardAt?: number): void {
      const line = text.trim()
      if (!line) return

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
      const emit = (found: Detection[]): void => {
        for (const detection of found) {
          if (seen(detection.ref)) continue
          // The top of a chapter one of whose verses is already up — see versesUp.
          if (isChapterOpener(detection) && verseOfChapterUp(detection)) continue
          // The unsettled words' reference with its units lost — see unitsLost.
          if (unitsLostFromUnsettled(detection.ref)) continue
          remember(detection.ref)
          anchorOn(detection)
          onDetection({ ...detection, heardAt, settled: true })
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
        if (versesRaised > held.seq) return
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
      const inWindow = readLine(line)
      const before = lastLine ? readLine(lastLine) : []
      const namedNow = new Set(arrived ? readLine(arrived).map((d) => d.ref) : [])
      const saidNow = [
        ...newlySaid(inWindow, before),
        ...inWindow.filter((d) => namedNow.has(d.ref) && before.some((b) => b.ref === d.ref))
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
      const carried = arrived && !readLine(arrived).length ? carriedVerse(arrived, lead) : []
      const direct = [...parsed, ...carried.filter((c) => !parsed.some((p) => p.ref === c.ref))]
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
      const provisional = direct.filter((d) => isChapterOpener(d) && !verseSaid(d) && (trailing || nearEnd(d)))
      emit(direct.filter((d) => !provisional.includes(d)))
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
       * again and `priorChunks` is how many of them go along for context.
       */
      const priors = Math.max(0, ctx.settings().bible.paraphrase.priorChunks)
      lastLine = line
      if (arrived) window.push(arrived)
      if (window.length > priors + 1) window = window.slice(-(priors + 1))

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

    reset(): void {
      recent.clear()
      recentParaphrases.clear()
      window = []
      lastLine = ''
      lastProvisional = { line: '', found: [], at: 0 }
      awaitingSettle.clear()
      heardCitations = []
      citationsHeard.clear()
      generation++
      if (pendingTimer) clearTimeout(pendingTimer)
      pendingTimer = null
      pending = null
      anchor = null
      unresolved = []
      versesUp = []
      announcedTexts = []
      lastCited = null
      sungAt = -Infinity
    }
  }
}
