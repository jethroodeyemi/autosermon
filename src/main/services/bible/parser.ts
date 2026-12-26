/**
 * Deterministic scripture reference parsing.
 *
 * This is the zero-latency tier of detection: it runs on every transcript
 * chunk and on every keystroke in the search box, so it is a hand-written
 * scanner over a cached book-name regex rather than a pile of backtracking
 * patterns. It understands written references ("Rom 8:1-4", "Matt 5:3-12; 6:9")
 * and spoken ones ("second Timothy three sixteen") alike, because spoken
 * numbers are folded to digits before scanning.
 */
import type { BibleBook, VerseRef } from '../../../shared/types'
import {
  AMBIGUOUS_ALIASES,
  bookByIndex,
  bookByPrefix,
  bookNamePattern,
  findBook,
  isEverydayWord,
  normaliseBookKey,
  verseCount
} from './books'
import { appLanguage } from '../../../shared/i18n'
import { namedLanguage } from './names'
import { heardLanguage, typedInEnglish, typedReadings, writtenInEnglish } from './spoken'

/* -------------------------------------------------------- number words */

type NumberTable = Record<string, number | undefined>

const ONES: NumberTable = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19
}

const TENS: NumberTable = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90
}

const ORDINALS: NumberTable = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8,
  ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14,
  fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19,
  twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50, hundredth: 100
}

const NUMBER_WORDS: string[] = [
  ...Object.keys(ONES),
  ...Object.keys(TENS),
  ...Object.keys(ORDINALS),
  'hundred',
  'and'
].sort((a, b) => b.length - a.length)

/** Matches a whole run of adjacent number words, e.g. "one hundred and nineteen". */
const NUMBER_RUN = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}_])(?:${NUMBER_WORDS.join('|')})(?:[\\s-]+(?:${NUMBER_WORDS.join('|')}))*(?![\\p{L}\\p{M}\\p{N}_])`,
  'giu'
)

interface ReadNumber {
  value: number
  next: number
}

const unitAt = (words: string[], i: number): number | undefined => {
  const w = words[i]
  if (w === undefined) return undefined
  return ONES[w] ?? ORDINALS[w]
}

/**
 * Reads one number starting at `i`. Adjacent values that cannot legally
 * combine stay separate, which is what makes "John three sixteen" land on
 * 3 and 16 rather than 316.
 */
const readNumber = (words: string[], i: number): ReadNumber | null => {
  const w = words[i]
  if (w === undefined) return null

  const ordinal = ORDINALS[w]
  if (ordinal !== undefined) return { value: ordinal, next: i + 1 }

  if (w === 'hundred') return { value: 100, next: i + 1 }

  const tens = TENS[w]
  if (tens !== undefined) {
    const unit = unitAt(words, i + 1)
    if (unit !== undefined && unit >= 1 && unit <= 9) return { value: tens + unit, next: i + 2 }
    return { value: tens, next: i + 1 }
  }

  const one = ONES[w]
  if (one === undefined) return null

  let j = i + 1
  if (words[j] !== 'hundred' || one < 1 || one > 9) return { value: one, next: j }

  let value = one * 100
  j += 1
  if (words[j] === 'and') j += 1

  const tens2 = words[j] === undefined ? undefined : TENS[words[j]]
  if (tens2 !== undefined) {
    value += tens2
    j += 1
    const unit2 = unitAt(words, j)
    if (unit2 !== undefined && unit2 >= 1 && unit2 <= 9) {
      value += unit2
      j += 1
    }
    return { value, next: j }
  }

  const unit2 = unitAt(words, j)
  if (unit2 !== undefined && unit2 >= 1) {
    value += unit2
    j += 1
  }
  return { value, next: j }
}

/** The words after a number run that make an ordinal a number: "the fourteenth verse". */
const MARKS_A_NUMBER = /^[ \t]*(?:verses?|versus|chapters?)\b/i

/**
 * Folds spoken numbers into digits: "first John four eight" -> "first John 4 8",
 * "chapter one hundred and nineteen" -> "chapter 119". Words that only look
 * like part of a number ("and") are passed through untouched.
 *
 * An ordinal is folded only when the word after it is "verse" or "chapter"
 * ("Ephesians 5 fourteenth verse", "twenty first verse"). Anywhere else it is
 * left as the word: after a chapter it was being read as the verse —
 * "Jeremiah 33 first time" parsed as Jeremiah 33:1, which went up on the GPU
 * run of s14 while 33:3 was read — and in front of a book the book table
 * already knows it ("first John", "second Timothy").
 */
export function normaliseNumberWords(s: string): string {
  if (!s) return s
  return s.replace(NUMBER_RUN, (run: string, offset: number, whole: string) => {
    const tokens = run.split(/[\s-]+/).filter(Boolean)
    const lower = tokens.map((t) => t.toLowerCase())
    const marked = MARKS_A_NUMBER.test(whole.slice(offset + run.length))
    const out: string[] = []
    /** Folds tokens [from, to) as one stretch; `readNumber` cannot see past `to`. */
    const fold = (from: number, to: number): void => {
      const words = lower.slice(0, to)
      let i = from
      while (i < to) {
        const num = readNumber(words, i)
        if (num) {
          out.push(String(num.value))
          i = num.next
        } else {
          out.push(tokens[i])
          i += 1
        }
      }
    }
    let start = 0
    for (let i = 0; i < tokens.length; i += 1) {
      if (ORDINALS[lower[i]] === undefined) continue
      // The run ends on an ordinal that "verse" or "chapter" follows: fold it with the rest.
      if (i === tokens.length - 1 && marked) break
      // A unit ordinal after a tens word finishes it: "twenty eighth" is 28, not "20 eighth".
      const unit = ORDINALS[lower[i]] ?? 0
      const afterTens = i > start && TENS[lower[i - 1]] !== undefined && unit >= 1 && unit <= 9
      // And "one hundred and fifth" is 105.
      const afterHundred =
        i > start &&
        unit >= 1 &&
        unit < 100 &&
        (lower[i - 1] === 'hundred' || (lower[i - 1] === 'and' && i - 1 > start && lower[i - 2] === 'hundred'))
      if (afterTens || afterHundred) {
        fold(start, i + 1)
        start = i + 1
        continue
      }
      fold(start, i)
      out.push(tokens[i])
      start = i + 1
    }
    fold(start, tokens.length)
    return out.join(' ')
  })
}

/* ------------------------------------------------------------ scanning */

/** Cached: building the alternation costs more than a whole parse. */
let bookRe: RegExp | null = null
const bookRegex = (): RegExp => {
  if (!bookRe) bookRe = new RegExp(`\\b(${bookNamePattern()})\\b\\.?`, 'gi')
  return bookRe
}

const WS = /[ \t]*/y
const SPACE = /[ \t]+/y
/*
 * A number of one to three digits, and not the front of a longer one. "Psalm
 * 1338" — NVIDIA's "Psalm one three eight, eight" on s14 of 2 October — was
 * read as Psalm 133 and put up over the Psalm 138:8 it followed. A run the
 * detector could not cut into a chapter and verse (see splitRunTogetherRefs)
 * names nothing.
 */
const INT = /\d{1,3}(?!\d)/y
const CHAPTER_WORD = /(?:chapters|chapter|chapt|chaps|chap|chs|ch)\b\.?/iy
const VERSE_WORD = /(?:verses|verse|vss|vs|vv|v)\b\.?/iy
const COLON = /[ \t]*[:.][ \t]*/y
const DASH = /[ \t]*(?:-|through\b|thru\b|to\b)[ \t]*/iy
/*
 * "to verse 14": the end of a range given with its own word for verse.
 *
 * On s01 of 2 October the preacher said "Exodus 33, verse 12 to verse 14",
 * and the range stopped at 12, because DASH wants the number straight after
 * "to". The word makes the number a verse, never a chapter, so nothing after
 * it is read as one. And "to verse" opens no sentence, so a full stop or comma
 * the recogniser put where the speaker drew breath does not end the range:
 * NVIDIA settled that line as "Exodus 33, verse 12. to verse 14." "Till" and
 * "until" are allowed only here, with the word, where they can mean nothing
 * else.
 */
const RANGE_WORD = /[ \t]*[.,]?[ \t]*(?:-|through\b|thru\b|to\b|till\b|until\b)[ \t]*/iy
/*
 * "Verses 3 to the end": the rest of the chapter. On 30 Aug "Psalm 127 verses
 * 3 to the end" went up as 127:3 alone, and the last two verses read were past
 * its end. "To the end of the chapter" and "to the last verse" as well.
 */
const TO_END =
  /[ \t]*[.,]?[ \t]*(?:to|till|until|through)[ \t]+the[ \t]+(?:end\b(?:[ \t]+of[ \t]+(?:the[ \t]+)?chapter\b)?|last(?:[ \t]+verse)?\b)/iy
/** How many chapters on a range said aloud may end: with the word "chapter" (or the book said again), and without. */
const CROSS_NAMED = 3
const CROSS_UNNAMED = 2
const COMMA = /[ \t]*,[ \t]*/y
/*
 * Between a chapter and its "verse": a space, or a comma. "Exodus 33, verse
 * 12." read as the whole of Exodus 33 for want of the space.
 */
const BEFORE_VERSE_WORD = /[ \t]*,[ \t]*|[ \t]+/y
const AND = /[ \t]*,?[ \t]*and\b[ \t]*/iy

/** What a number counts, and never follows a chapter or a verse: "John 5 minutes ago", "in Acts 3 thousand people were saved". */
const MEASURES =
  "hundred|thousand|million|billion|percent|per cent|minutes?|hours?|days|nights|weeks?|months?|years?|decades|centuries|times|dollars|pounds|euros|miles|cubits|shekels|o'clock"
/**
 * And what it counts in the telling: "in Luke 17, ten lepers were healed", "in
 * Romans 12, 3 things". Not a word a verse opens with, "Colossians 3, 18 wives
 * submit", nor one of these as a verse opens with it ("Luke 21, 26 men's hearts
 * failing them"). Straight after a book the number is still the chapter, "in
 * Acts 2 people were filled": a chapter alone puts nothing on the screens.
 */
const TOLD =
  "people|persons|men(?!['’,]| (?:and brethren|shall|will|do|groan|that have|of israel)\\b)|women(?! received)|boys|girls|souls|sons|daughters|tribes|nations|kingdoms|disciples|apostles|angels|elders|prophets|priests|levites|" +
  "kings(?!['’]| of (?:armies|the earth))|judges(?! and officers)|virgins|bridesmaids|lepers|spies|demons|soldiers|horsemen|chariots|thieves|robbers|" +
  'sheep|goats|oxen|bulls|cows|camels|donkeys|horses|pigs|birds|sparrows|ravens|frogs|fish|fishes|loaves|baskets|jars|waterpots|coins|pieces|talents|minas|stones|trumpets|lamps|lampstands|candlesticks|seals|bowls|vials|churches|plagues|commandments|gates|pillars|feet|' +
  'things|points|words|steps|ways|reasons|keys|lessons|principles|truths|promises|types|kinds|parts|stages|parables|miracles|signs|visions|dreams|questions|others(?! (?:said|mocking))|more(?= (?:people|men|women|[a-z]*[^isu]s)\\b)|' +
  'were(?! (?:not|they|it|there|you)\\b)|are(?! (?:not|they|ye|you|we|all|the|thy|your|there|these)\\b)'
/** What may stand between the two, "six water jars": words no verse opens with, unlike "young men" and "great men". */
const SUCH =
  '(?:(?:water|golden|gold|silver|bronze|smooth|foolish|barley|small|little|white|fat|lean|blind|sick|unclean|false|empty|full|new|other|different|important|simple|practical|main|key|powerful|big|whole|long|short|armed|mighty|hungry|righteous)[ \\t]+)?'
const MEASURED = new RegExp(String.raw`^[ \t]+(?:${MEASURES})\b`)
/** What makes the number before it a count, as the start of a pattern: a space and what is counted. */
export const COUNTED_NEXT = String.raw`[ \t]+${SUCH}(?:${MEASURES}|${TOLD})\b`
const COUNTED = new RegExp(`^${COUNTED_NEXT}`)
/** Whether the number before `after` counts what follows, or is a year: "Romans 146 years", "Romans 146 BC". */
export const isCountBefore = (after: string): boolean => COUNTED.test(after) || ERA.test(after)
/** "And 2 of them", but not "and 18 of the same chapter". */
const OF_THEM = /^[ \t]+of (?!(?:(?:the|that|this) )?(?:same|chapters?|bible|book|gospel|letter|epistle|\d)\b)/
/** "In Isaiah 700 BC", "Romans 57 AD": a year. */
const ERA = /^[ \t]+(?:B\.?C\.?(?:E\.?)?|A\.?D\.?|C\.?E\.?)(?![A-Za-z])/i
/** "In Acts 3,000 people", "24/7": a number with more to it than a chapter. */
const LONGER = /^(?:[.,]\d{3}(?!\d)|\/7\b)/
/** Words a sentence, or the verse itself, goes on with after its number: "and 17 he says", "and 17 for God so loved". */
const GOES_ON = new Set(
  (
    'a an the this that these those my your his her its our their he she it we they i you who whom whose which what when where while why how if for so but and or nor as at by in into on onto of off to from with without within unto upon about after before ' +
    'is was are were be been has had have does do did will shall should would may might must can could let lets not no yes now then here there also again because thus therefore wherefore ' +
    'says say said saying reads read reading tells tell told teaches teach shows show talks talk speaks speak goes go gives give makes make means mean explains describes reveals reminds declares begins starts ends continues deals brings puts takes comes calls helps gets points refers warns promises commands encourages challenges mentions states adds follows introduces records contains includes verse verses vs chapter chapters'
  ).split(' ')
)
const PLURAL = /[^isu]s$/

/**
 * Whether the number ending at `end` counts the words after it, and is no
 * verse: "John 3:1 and 3 things I want to show you", "and 4 great reasons",
 * "to 5 thousand people". Lower case only: the recogniser writes a capital
 * where the verse's own words begin.
 */
const counts = (s: string, end: number): boolean => {
  const after = s.slice(end, end + 60)
  if (COUNTED.test(after) || OF_THEM.test(after)) return true
  const [, one = '', two = ''] = /^[ \t]+([a-z]+)(?:[ \t]+([a-z]+))?/.exec(after) ?? []
  if (!one || GOES_ON.has(one)) return false
  return PLURAL.test(one) || (two !== '' && !GOES_ON.has(two) && PLURAL.test(two))
}

/** A book name starting exactly here — its own regex, so the scan's position is left alone. */
let bookHereRe: RegExp | null = null
const bookStartsAt = (s: string, pos: number): boolean => {
  if (!bookHereRe) bookHereRe = new RegExp(`(${bookNamePattern()})\\b`, 'iy')
  bookHereRe.lastIndex = pos
  const m = bookHereRe.exec(s)
  return m !== null && findBook(m[1] ?? '') !== undefined
}
const SEMI = /[ \t]*;[ \t]*/y

/** Sticky match at exactly `pos`; returns the end offset, or -1 for no match. */
const at = (re: RegExp, s: string, pos: number): number => {
  re.lastIndex = pos
  return re.exec(s) === null ? -1 : re.lastIndex
}

/** Sticky integer match at exactly `pos`; -1 for no match. `INT.lastIndex` holds the end. */
const intAt = (s: string, pos: number): number => {
  INT.lastIndex = pos
  const m = INT.exec(s)
  return m === null ? -1 : Number(m[0])
}

/**
 * Whether the number after a full stop starts the next sentence.
 *
 * "3.16" and "3. 16" are how chapter and verse are written, and a recogniser
 * cutting "Judges 4." from "1." is still the verse. But the detector reads
 * whole paragraphs now, so "…in Genesis chapter 3. 16 people were there that
 * evening." arrives as one string, and the full stop was reading as the colon
 * of a Genesis 3:16 nobody said. A number that the sentence carries on from
 * is a new sentence; one that stands alone is the verse.
 *
 * Lower case only: a recogniser capitalises the word that opens a sentence,
 * so "John 3. 16 For God so loved the world" is still the verse read out.
 */
const opensSentence = (s: string, sepStart: number, numberStart: number, numberEnd: number): boolean =>
  /^[ \t]*\.[ \t]+$/.test(s.slice(sepStart, numberStart)) && /^[ \t]+[a-z]/.test(s.slice(numberEnd))

const isVerse = (book: BibleBook, chapter: number, verse: number): boolean =>
  chapter >= 1 && chapter <= book.chapters && verse >= 1 && verse <= verseCount(book.index, chapter)

const MAX_REFS = 64

interface Body {
  refs: VerseRef[]
  end: number
  /** True when the reference was explicit (a colon, or the word chapter/verse). */
  strict: boolean
}

/**
 * Parses everything that follows a book name: chapter, verse lists, ranges,
 * cross-chapter ranges and `;`-separated groups.
 */
const parseBody = (s: string, pos: number, book: BibleBook): Body | null => {
  const refs: VerseRef[] = []
  let i = at(WS, s, pos)
  let strict = false

  const push = (chapter: number, verse: number, endChapter?: number, endVerse?: number): void => {
    if (refs.length >= MAX_REFS) return
    if (chapter < 1 || chapter > book.chapters) return
    const max = verseCount(book.index, chapter)
    if (max === 0) return
    const v = Math.min(Math.max(verse, 1), max)

    let ec = endChapter
    if (ec !== undefined) {
      if (ec <= chapter) ec = undefined
      else if (ec > book.chapters) ec = book.chapters
    }

    const ref: VerseRef = { book: book.name, bookIndex: book.index, chapter, verse: v }
    // Clamped, and said so — see VerseRef.pastTheEnd.
    if (verse > max) ref.pastTheEnd = true
    if (ec !== undefined) {
      const endMax = verseCount(book.index, ec)
      ref.endChapter = ec
      ref.endVerse = endVerse === undefined ? endMax : Math.min(Math.max(endVerse, 1), endMax)
    } else if (endVerse !== undefined) {
      const clamped = Math.min(Math.max(endVerse, 1), max)
      if (clamped > v) ref.endVerse = clamped
      // Ended before it began — see VerseRef.backwards.
      else if (endVerse < verse) ref.backwards = true
    }
    refs.push(ref)
  }

  const wholeChapter = (chapter: number): void => {
    push(chapter, 1, undefined, verseCount(book.index, chapter))
  }

  /**
   * "Genesis 1 verse 1 to chapter 2 verse 3", "to 2 verse 3", "to chapter 2":
   * a range said aloud into a later chapter, which DASH reads only as "1:1 to
   * 2:3". A number without the word is a chapter only close by: "John 3 verse
   * 16 to 18 verse 17 says" is a range and the next sentence run together.
   */
  const toChapterVerse = (chapter: number): { endChapter: number; endVerse?: number; end: number } | null => {
    const word = at(RANGE_WORD, s, i)
    if (word < 0) return null
    const chapterWord = at(CHAPTER_WORD, s, word)
    const a = intAt(s, chapterWord >= 0 ? at(WS, s, chapterWord) : word)
    if (a < 0) return null
    const afterA = INT.lastIndex
    if (a <= chapter || a > book.chapters || a > chapter + (chapterWord >= 0 ? CROSS_NAMED : CROSS_UNNAMED)) return null
    const gap = at(BEFORE_VERSE_WORD, s, afterA)
    const verseWord = gap < 0 ? -1 : at(VERSE_WORD, s, gap)
    const b = verseWord < 0 ? -1 : intAt(s, at(WS, s, verseWord))
    if (b >= 0) return { endChapter: a, endVerse: b, end: INT.lastIndex }
    return chapterWord >= 0 ? { endChapter: a, end: afterA } : null
  }

  /** Verse list for `chapter`, continuing from an already-read first verse. */
  const verseSequence = (startChapter: number, startVerse: number): void => {
    let chapter = startChapter
    let verse = startVerse
    /** The end of a range an "and" has just joined onto the verse before. */
    let joined: number | undefined
    for (;;) {
      let endChapter: number | undefined
      let endVerse: number | undefined = joined
      joined = undefined

      // "to chapter 2 verse 3" (see toChapterVerse): into a later chapter.
      const cross = toChapterVerse(chapter)
      // "to the end" (see TO_END): the chapter's last verse.
      const toEnd = cross ? -1 : at(TO_END, s, i)
      // "to verse 14" (see RANGE_WORD): a verse, whatever follows it.
      const rangeWordEnd = cross || toEnd >= 0 ? -1 : at(RANGE_WORD, s, i)
      const toVerseWord = rangeWordEnd < 0 ? -1 : at(VERSE_WORD, s, rangeWordEnd)
      const toVerse = toVerseWord < 0 ? -1 : intAt(s, at(WS, s, toVerseWord))
      const dashEnd = cross || toVerse >= 0 || toEnd >= 0 ? -1 : at(DASH, s, i)
      if (cross) {
        endChapter = cross.endChapter
        endVerse = cross.endVerse
        i = cross.end
      } else if (toEnd >= 0) {
        endVerse = verseCount(book.index, chapter)
        i = toEnd
      } else if (toVerse >= 0) {
        endVerse = toVerse
        i = INT.lastIndex
      } else if (dashEnd >= 0) {
        const a = intAt(s, dashEnd)
        if (a >= 0 && !COUNTED.test(s.slice(INT.lastIndex))) {
          let after = INT.lastIndex
          const colonEnd = at(COLON, s, after)
          if (colonEnd >= 0) {
            const b = intAt(s, colonEnd)
            /*
             * A full stop and a space before a number that is a chapter and
             * verse of its own, or that a sentence carries on from, ends the
             * sentence, not the range: a preacher giving the passage twice,
             * "Luke. 17:11-19. 17:11-19.", went on the screens as Luke
             * 17:11-19:17.
             */
            const numberEnd = INT.lastIndex
            /*
             * Nor is a number past the book's last chapter a chapter to end
             * at: s13's "Mark 9:23 to 24. Nine twenty three…" read 24 as one,
             * clamped it to 16, and Mark 9:23-16:9 went on the screens.
             */
            /*
             * And at a range's end a full stop with a space after it is never
             * the colon. A recogniser writes "2:3" for a chapter and verse;
             * "19. 17" is a sentence ending and the next one starting — and the
             * engine settles in pieces, so the piece can end on that 17 with
             * nothing after it to tell by: Luke 17:11-19:17 went up again from
             * "…11 to 19. Chapter 17", cut there.
             */
            const stopped = b >= 0 && (a > book.chapters || /^[ \t]*\.[ \t]+$/.test(s.slice(after, colonEnd)))
            if (stopped) {
              endVerse = a
            } else if (b >= 0) {
              endChapter = a
              endVerse = b
              after = INT.lastIndex
            } else {
              endVerse = a
            }
          } else {
            endVerse = a
          }
          i = after
        }
      }

      push(chapter, verse, endChapter, endVerse)
      if (refs.length >= MAX_REFS) return

      const commaEnd = at(COMMA, s, i)
      /*
       * Not the number of a book's name. "1 John chapter 1 verse 9, 1 John
       * chapter 1 verse 9", said twice on 11 Oct, read the second "1" as
       * verse 1 and the rest as John 1:9, and John 1:9 went up; "John 3:16,
       * 2 Corinthians 5:17" lost 2 Corinthians. As after "and", below.
       */
      if (commaEnd >= 0 && bookStartsAt(s, commaEnd)) return
      const next = commaEnd < 0 ? -1 : intAt(s, commaEnd)
      if (next < 0) {
        /*
         * "Verse 1 and 2" is the pair, and it is how a preacher says it far
         * more often than "1 to 2": on 27 Sep "Psalm 103 verse 1 and 2" went up
         * as 103:1-2 from the unsettled words and then fell back to 103:1 when
         * they settled, because the settled reading stopped at "and".
         *
         * The next verse joins the range. A later one is a verse of its own, as
         * after a comma. Anything else is the sentence going on — "verse 16 and
         * 3 things" (see counts), "Genesis 1:1 and 2 Timothy" — and ends the list.
         */
        const andEnd = at(AND, s, i)
        if (andEnd < 0 || bookStartsAt(s, andEnd)) return
        const also = intAt(s, andEnd)
        if (also < 0) return
        const afterAlso = INT.lastIndex
        if (counts(s, afterAlso)) return
        const last = refs[refs.length - 1]
        if (!last || last.chapter !== chapter || last.endChapter !== undefined) return
        // "and 4:2" is another chapter; "and 2." is only the end of the sentence.
        const colonAfter = at(COLON, s, afterAlso)
        if (colonAfter >= 0 && intAt(s, colonAfter) >= 0) return
        const upTo = last.endVerse ?? last.verse
        if (also <= upTo || also > verseCount(book.index, chapter)) return
        i = afterAlso
        if (also === upTo + 1) {
          refs.pop()
          verse = last.verse
          joined = also
        } else {
          verse = also
        }
        continue
      }
      const afterNext = INT.lastIndex
      if (counts(s, afterNext)) return

      const colonEnd = at(COLON, s, afterNext)
      if (colonEnd >= 0) {
        const nextVerse = intAt(s, colonEnd)
        if (nextVerse >= 0) {
          // "John 3:16, 4:2" - the comma introduced a new chapter.
          chapter = next
          verse = nextVerse
          i = INT.lastIndex
          continue
        }
      }
      verse = next
      i = afterNext
    }
  }

  // Optional leading "chapter".
  const chapterWordEnd = at(CHAPTER_WORD, s, i)
  if (chapterWordEnd >= 0) {
    const afterWord = at(WS, s, chapterWordEnd)
    if (intAt(s, afterWord) >= 0) {
      strict = true
      i = afterWord
    }
  }

  // "Jude, verse 24", "Philemon v. 6": a book of one chapter is cited by its verse.
  let alone = false
  if (book.chapters === 1 && !strict) {
    const gapEnd = at(BEFORE_VERSE_WORD, s, i)
    const wordEnd = gapEnd < 0 ? -1 : at(VERSE_WORD, s, gapEnd)
    const verseAt = wordEnd < 0 ? -1 : at(WS, s, wordEnd)
    if (verseAt >= 0 && isVerse(book, 1, intAt(s, verseAt))) {
      alone = true
      i = verseAt
    }
  }

  const first = intAt(s, i)
  if (first < 0) return null
  i = INT.lastIndex
  if (alone) strict = true
  if (!strict && (MEASURED.test(s.slice(i)) || ERA.test(s.slice(i)))) return null
  const longer = LONGER.exec(s.slice(i))?.[0]
  // "Psalm 119,105" is a chapter and a verse it has.
  if (longer && (longer[0] === '/' ? first === 24 : !isVerse(book, first, Number(longer.slice(1))))) return null

  if (alone) verseSequence(1, first)
  else if (book.chapters === 1 && !strict) {
    /*
     * Jude 3 / Philemon 6 / 3 John 4 name a verse, not a chapter.
     *
     * "Jude 1:9" is the other half of that. It is the ordinary citation form
     * for a one-chapter book — it is how every cross-reference and most study
     * bibles print it — and it means chapter 1, verse 9. This branch used to
     * take the 1 as the verse and leave ":9" on the floor, so an operator
     * asking for Jude 9 was shown Jude 1. The same applied to Obadiah 1:12,
     * Philemon 1:6, 2 John 1:4 and 3 John 1:5.
     */
    let handled = false
    const soloColon = at(COLON, s, i)
    if (soloColon >= 0) {
      const v = intAt(s, soloColon)
      if (v >= 0 && first === 1) {
        i = INT.lastIndex
        strict = true
        verseSequence(1, v)
        handled = true
      }
    }
    if (!handled) verseSequence(1, first)
  } else {
    const chapter = first
    let verse = -1
    let done = false

    const colonEnd = at(COLON, s, i)
    if (colonEnd >= 0) {
      const v = intAt(s, colonEnd)
      /*
       * Nor when the number after a spaced full stop has a chapter and verse
       * of its own: s14's "Mark chapter 11. Chapter 11, verse 22" came out
       * "Mark 11. 11:22", and Mark 11:11 went on the screens.
       */
      /*
       * And only when the reference said again is one the book has. s08's
       * "Psalm 118. 1:8 verses 10 to 12" is the chapter's digits said again,
       * garbled, and Psalm 1 has six verses: read again it named nothing, and
       * the 10 to 12 the speaker gave after it was lost with it.
       */
      const restated = /^[ \t]*[:.](\d{1,3})(?!\d)/.exec(s.slice(INT.lastIndex))
      const ownReference =
        /^[ \t]*\.[ \t]+$/.test(s.slice(i, colonEnd)) &&
        restated !== null &&
        v >= 1 &&
        v <= book.chapters &&
        Number(restated[1]) >= 1 &&
        Number(restated[1]) <= verseCount(book.index, v)
      // The speaker said the reference again, the book left off: read it from there.
      if (v >= 0 && ownReference) return parseBody(s, colonEnd, book)
      /*
       * Nor the number in front of a book's name. "2 Kings chapter 7. 2 Kings
       * chapter 7 is a situation…" (8 Dec audit) read the full stop as the
       * colon and the 2 of the second "2 Kings" as the verse, and 2 Kings 7:2
       * was on the screens for thirteen seconds before a word of it was read.
       */
      const nextBook = /^[ \t]*\.[ \t]*$/.test(s.slice(i, colonEnd)) && bookStartsAt(s, colonEnd)
      if (v >= 0 && !nextBook && !opensSentence(s, i, colonEnd, INT.lastIndex)) {
        verse = v
        i = INT.lastIndex
        strict = true
      }
    }

    if (verse < 0) {
      const spaceEnd = at(BEFORE_VERSE_WORD, s, i)
      if (spaceEnd >= 0) {
        const verseWordEnd = at(VERSE_WORD, s, spaceEnd)
        if (verseWordEnd >= 0) {
          const v = intAt(s, at(WS, s, verseWordEnd))
          if (v >= 0) {
            verse = v
            i = INT.lastIndex
            strict = true
          }
        }
      }
    }

    if (verse < 0) {
      // Chapter range with no verses: "John 3-4".
      const dashEnd = at(DASH, s, i)
      if (dashEnd >= 0) {
        const endChapter = intAt(s, dashEnd)
        if (endChapter > chapter && endChapter <= book.chapters) {
          i = INT.lastIndex
          push(chapter, 1, endChapter, verseCount(book.index, endChapter))
          done = true
        }
      }
    }

    if (!done && verse < 0) {
      // Spoken form: "John 3 16". Only accepted when the number really is a
      // verse of that chapter, so "Psalm 23 1000 years ago" stays whole-chapter,
      // and not the number of the next book, "Romans 8 1 Corinthians 13".
      const spaceEnd = at(SPACE, s, i)
      if (spaceEnd >= 0 && !bookStartsAt(s, spaceEnd)) {
        const v = intAt(s, spaceEnd)
        if (isVerse(book, chapter, v) && !COUNTED.test(s.slice(INT.lastIndex)) && !/^,\d{3}(?!\d)/.test(s.slice(INT.lastIndex))) {
          verse = v
          i = INT.lastIndex
        }
      }
    }

    if (!done) {
      if (verse < 0) wholeChapter(chapter)
      else verseSequence(chapter, verse)
    }
  }

  // "; 6:9" or "; 6" continues with another chapter of the same book.
  for (;;) {
    if (refs.length >= MAX_REFS) break
    const semiEnd = at(SEMI, s, i)
    // "John 3:16; 1 John 4:8" is another book, not John 1 (see the comma, above).
    if (semiEnd < 0 || bookStartsAt(s, semiEnd)) break
    const chapter = intAt(s, semiEnd)
    if (chapter < 0) break
    const afterChapter = INT.lastIndex
    const colonEnd = at(COLON, s, afterChapter)
    if (colonEnd >= 0) {
      const v = intAt(s, colonEnd)
      if (v < 0) break
      i = INT.lastIndex
      strict = true
      verseSequence(chapter, v)
    } else {
      i = afterChapter
      wholeChapter(chapter)
    }
  }

  return { refs, end: i, strict }
}

/** Dashes, exotic spaces and full-width punctuation folded to ASCII. */
const prepare = (text: string): string =>
  normaliseNumberWords(
    text
      .replace(/[‐-―−]/g, '-')
      .replace(/[   ]/g, ' ')
      .replace(/：/g, ':')
  )

/**
 * Every scripture reference in `text`, in the order they appear. Chapters that
 * do not exist are dropped; verses past the end of a chapter are clamped to the
 * last verse. A chapter-only reference ("Psalm 23") comes back as the whole
 * chapter: verse 1 through `endVerse`.
 */
export function parseReferences(text: string): VerseRef[] {
  if (!text) return []
  const s = prepare(text)
  const re = bookRegex()
  re.lastIndex = 0

  const out: VerseRef[] = []
  const seen = new Set<string>()
  let m: RegExpExecArray | null

  while ((m = re.exec(s)) !== null) {
    if (out.length >= MAX_REFS) break
    // The end of a word in another language, or of one held apart (spoken.ts): "și Ioan" is "and John", not 1 John ("i John").
    if (m.index > 0 && s[m.index - 1]! > '\u007f' && /[\p{L}\p{M}\u2060]/u.test(s[m.index - 1]!)) {
      re.lastIndex = m.index + 1
      continue
    }
    const key = normaliseBookKey(m[1])
    const book = findBook(key)
    if (!book) continue

    const body = parseBody(s, re.lastIndex, book)
    if (!body || body.refs.length === 0) continue
    // "The numbers chapter 6 verse 24" is the book all the same.
    if (!body.strict && isEverydayWord(s, m.index, m[1]!)) continue

    /*
     * An alias that is also an English word needs more than a colon.
     *
     * "is", "am", "so" and "no" are book abbreviations and everyday words, and
     * ordinary sentences carry the separator too: "that is chapter 3 of the
     * story" became Isaiah 3, "the pay rise is 5:1 against" became Isaiah 5:1,
     * and "am chapter 4 of my life" became Amos 4 — each a wrong verse in
     * front of the congregation with Auto live on.
     *
     * What tells the two apart is not the separator but the surroundings. A
     * reference someone TYPED is the whole of what they typed; one the
     * transcriber heard sits inside a sentence. So a lower-case ambiguous
     * alias is honoured only when the reference is the entire input, and a
     * capitalised one — "Is 5:1", which nobody writes by accident — always is.
     */
    if (AMBIGUOUS_ALIASES.has(key)) {
      const writtenAsAName = /^[A-Z]/.test(m[1].trim())
      const isWholeInput =
        s.slice(0, m.index).trim() === '' && s.slice(body.end).replace(/[\s.,;:!?)\]]+/g, '') === ''
      if (!body.strict || !(writtenAsAName || isWholeInput)) continue
    }

    const end = rangeOnToSameBook(s, body, book)
    for (const ref of body.refs) {
      const id = refKey(ref)
      if (seen.has(id)) continue
      seen.add(id)
      out.push(ref)
      if (out.length >= MAX_REFS) break
    }
    if (end > re.lastIndex) re.lastIndex = end
  }

  return out
}

let sameBookRe: RegExp | null = null

/**
 * "Psalm 146 verse 10 to Psalm 147 verse 2": the book said again for the end
 * of a range. The last reference read runs on to it, and the scan resumes
 * after it; the end of the body otherwise. Only a later verse of the same
 * book, a few chapters on at most.
 */
const rangeOnToSameBook = (s: string, body: Body, book: BibleBook): number => {
  const last = body.refs[body.refs.length - 1]
  const word = last && last.endChapter === undefined ? at(RANGE_WORD, s, body.end) : -1
  if (word < 0) return body.end
  if (!sameBookRe) sameBookRe = new RegExp(`(${bookNamePattern()})\\b`, 'iy')
  sameBookRe.lastIndex = word
  const m = sameBookRe.exec(s)
  if (!m || findBook(normaliseBookKey(m[1] ?? ''))?.index !== book.index) return body.end
  const then = parseBody(s, sameBookRe.lastIndex, book)
  const to = then?.refs.length === 1 ? then.refs[0]! : null
  if (!then || !to) return body.end
  const upTo = last.endVerse ?? last.verse
  if (to.chapter > last.chapter && to.chapter <= last.chapter + CROSS_NAMED) {
    last.endChapter = to.endChapter ?? to.chapter
    last.endVerse = to.endVerse ?? to.verse
  } else if (to.chapter === last.chapter && to.endChapter === undefined && to.verse > upTo) {
    last.endVerse = to.endVerse ?? to.verse
  } else return body.end
  return then.end
}

/** A typed reference split at its first digit: the book as typed, then the rest. */
const TYPED_BOOK = /^\s*((?:[1-3]\s*)?[a-z][a-z\s.']*?)\s*(\d[\s\S]*)$/i

const endOf = (ref: VerseRef): number => (ref.endChapter ?? ref.chapter) * 1000 + (ref.endVerse ?? ref.verse)
/** "Genesis 1:1 to 2:3" in a Spanish app, where the name is the same and "to" is not: the same references, going as far as English takes them. */
const asFarAsEnglish = (refs: VerseRef[], text: string): VerseRef[] => {
  const english = parseReferences(text)
  const same = english.length === refs.length && english.every((ref, i) => ref.bookIndex === refs[i]!.bookIndex && ref.chapter === refs[i]!.chapter && ref.verse === refs[i]!.verse)
  return same && english.some((ref, i) => endOf(ref) > endOf(refs[i]!)) ? english : refs
}

/** A reference typed in a language other than English: its first reading that is in the Bible, else its first. */
const typedIn = (text: string, language: string | null, begun = true): VerseRef[] => {
  let past: VerseRef[] = []
  for (const english of language ? typedReadings(text, language, begun) : []) {
    const refs = asFarAsEnglish(parseReferences(english), text).map((ref) => ({ ...ref, shortForm: true }))
    if (refs.length > 0 && !refs[0]!.pastTheEnd) return refs
    if (past.length === 0) past = refs
  }
  return past
}

/** The app's language and the sermon's, null where that is English. */
const ownLanguages = (): [string | null, string | null] => [namedLanguage(appLanguage()), namedLanguage(heardLanguage())]

/** The references in a search, which may be only words, as the app's language or the sermon's writes them, or English. */
export const searchedReferences = (text: string): VerseRef[] => {
  for (const language of new Set(ownLanguages())) {
    const refs = typedIn(text, language, false)
    if (refs.length > 0) return refs
  }
  return parseReferences(text)
}

/**
 * The references in text written in the app's language or the sermon's, as on
 * a slide. The books' English names are read in any of them; what English
 * shortens them to is not, or "Am 3.12." would be Amos and not a date.
 */
export const writtenReferences = (text: string): VerseRef[] => {
  const own = new Set(ownLanguages().filter((language) => language !== null))
  for (const language of own) {
    const refs = parseReferences(writtenInEnglish(text, language))
    if (refs.length > 0) return asFarAsEnglish(refs, text)
  }
  return own.size > 0 ? [] : parseReferences(text)
}

/**
 * A reference someone typed: the chapter browser, the command palette, the
 * assistant. The whole input is the reference, so the book may be written any
 * way a person types it, not only the ways a heard sentence is trusted with.
 * "Songs 2" is an alias that is also a word, which a sentence has to earn with
 * a colon; "ez 3" is the start of a name, read as the first book it starts
 * (Ezra before Ezekiel). Anything parseReferences reads is read the same.
 *
 * In an app in Spanish it is Spanish before it is English: "Ez 3" is Ezequiel.
 */
export function parseTypedReference(text: string): VerseRef[] {
  if (!text) return []
  const [app, sermon] = ownLanguages()
  const own = typedIn(text, app)
  if (own.length > 0 && !own[0]!.pastTheEnd) return own
  const refs = parseReferences(text)
  // The Italian "1 Re 3" holds the English "Re 3": English only when the whole name typed is an English one.
  const named = TYPED_BOOK.exec(prepare(text))
  if (refs.length > 0 && (!named || findBook(named[1]))) return own.length > 0 && refs[0]!.pastTheEnd ? own : refs
  const preached = sermon === app ? [] : typedIn(text, sermon)
  if (preached.length > 0) return preached
  if (own.length > 0) return own
  // In another language: "Juan 3:16", "Johannes 3,16", "요한복음 3장 16절".
  // Only when the whole name typed is one: "1 jo 4:8" is a start of "1 John", not a 1 and the Portuguese Job.
  const english = typedInEnglish(text.normalize('NFKC'), (t) => {
    const whole = TYPED_BOOK.exec(prepare(t))
    return Boolean(whole && findBook(whole[1])) && parseReferences(t).length > 0
  })
  if (english) return parseReferences(english).map((ref) => ({ ...ref, shortForm: true }))
  if (refs.length > 0 || !named) return refs
  const book = findBook(named[1]) ?? bookByPrefix(named[1])
  return book ? parseReferences(`${book.name} ${named[2]}`).map((ref) => ({ ...ref, shortForm: true })) : []
}

/** Human form of a reference: "John 3:16", "Romans 8:1-4", "Psalm 23". */
export function formatRef(ref: VerseRef): string {
  const book = bookByIndex(ref.bookIndex)
  const name = book?.name ?? ref.book
  const { chapter, verse, endChapter, endVerse } = ref

  if (endChapter !== undefined && endChapter > chapter) {
    const end = endVerse ?? verseCount(ref.bookIndex, endChapter)
    return `${name} ${chapter}:${verse}-${endChapter}:${end}`
  }

  if (book && book.chapters === 1) {
    return endVerse !== undefined && endVerse > verse
      ? `${name} ${verse}-${endVerse}`
      : `${name} ${verse}`
  }

  const max = verseCount(ref.bookIndex, chapter)
  if (verse === 1 && max > 0 && endVerse === max) return `${name} ${chapter}`
  return endVerse !== undefined && endVerse > verse
    ? `${name} ${chapter}:${verse}-${endVerse}`
    : `${name} ${chapter}:${verse}`
}

/** Stable identity for a reference, used for de-duplication across services. */
export function refKey(ref: VerseRef): string {
  return `${ref.bookIndex}|${ref.chapter}|${ref.verse}|${ref.endChapter ?? ''}|${ref.endVerse ?? ''}`
}
