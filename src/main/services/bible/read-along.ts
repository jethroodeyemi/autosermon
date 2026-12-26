/**
 * Following a reading, verse by verse.
 *
 * A passage asked for as a range ("Romans 8 from verse 28 to 39") used to go
 * up whole: twelve verses in one box, in type too small to read from the back
 * of the room. A church's operator shows one verse at a time and moves on as
 * the reader does, so the app now does too (8 Dec 2026): the first verse of
 * the range goes up, and this decides when the reader has moved on — to the
 * next verse, to one further on, or past the end of the range.
 *
 * What the recordings say a reading sounds like (13 services, 20 ranges):
 * - read straight through, the end of one verse running into the next
 *   (Psalm 146:7-8, 1 Nov);
 * - read in two versions at once, a phrase of the King James and the same
 *   phrase again from the NIV (Revelation 3:1-3, 25 Oct);
 * - announced and then preached rather than read (Luke 18:9-14, 4 Oct): the
 *   passage's words come back scattered, never in order;
 * - one verse asked for and the reader going on from a modern version
 *   (Matthew 7:7, 6 Dec: "For everyone who asks receives"), or quoting the
 *   next verse from its middle (Daniel 6:20, 25 Oct).
 *
 * So a move needs a verse's own words heard in order and close together,
 * which is reading and not talking about it; versions are compared by stems
 * (thee and you, saith and says, loveth and loves); and the further a move
 * goes from the verse shown, the more of the new verse it needs.
 *
 * Pure: the wiring (transcription/index.ts) owns the screens and the clock.
 */
import { folded, isCommonWord, isLatin, lettersAndDigits, spaced } from '@shared/words'
import { normaliseNumberWords } from '../transcription/detect'
import { calledAs, plain } from './spoken'

/** A verse of the chapter being read. */
export interface ReadAlongVerse {
  verse: number
  text: string
}

export interface ReadAlongMove {
  verse: number
  /**
   * `end`: the reader reached the last words of the verse shown, and the next
   * one in the range goes up as they finish it. `next`: they started the next
   * verse, or read a long run of it. `jump`: they went somewhere else in the
   * chapter.
   */
  why: 'end' | 'next' | 'jump' | 'back'
}

/** Words a reading leans on less: they are in every verse. */
const LIGHT = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'as', 'is', 'are', 'was',
  'were', 'be', 'been', 'am', 'it', 'its', 'this', 'that', 'these', 'those', 'he', 'she', 'they', 'we', 'you', 'i',
  'him', 'her', 'them', 'us', 'my', 'your', 'his', 'their', 'our', 'not', 'no', 'so', 'then', 'there', 'shall',
  'will', 'would', 'can', 'may', 'do', 'have', 'from', 'by', 'all', 'who', 'which', 'what', 'when', 'say', 'me',
  'also', 'into', 'upon', 'up', 'out', 'one', 'than', 'let', 'o', 'oh', 'now', 'even', 'thing', 'every'
])

/** The King James's forms and the modern ones, as one word. */
const SAME: Record<string, string> = {
  thee: 'you',
  thou: 'you',
  ye: 'you',
  thy: 'your',
  thine: 'your',
  hath: 'have',
  has: 'have',
  had: 'have',
  hast: 'have',
  doth: 'do',
  does: 'do',
  did: 'do',
  dost: 'do',
  art: 'are',
  shalt: 'shall',
  wilt: 'will',
  saith: 'say',
  says: 'say',
  said: 'say',
  sayeth: 'say',
  unto: 'to',
  spake: 'speak',
  spoke: 'speak',
  spoken: 'speak',
  wast: 'was',
  wert: 'were',
  lo: 'behold',
  shew: 'show',
  shewed: 'show',
  whoso: 'whoever',
  whosoever: 'whoever'
}

/** A word as a reading is compared: its stem, the King James's forms made modern. */
export const readingWord = (raw: string): string => {
  const word = lettersAndDigits(raw)
  if (!word) return ''
  if (SAME[word]) return SAME[word]
  if (/^\d+$/.test(word) || !isLatin(word)) return word
  let s = word
  if (s.length > 5 && (s.endsWith('eth') || s.endsWith('est'))) s = s.slice(0, -3)
  else if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3)
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2)
  else if (s.length > 4 && s.endsWith('es')) s = s.slice(0, -2)
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1)
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1)
  return s
}

/**
 * Words the King James writes as two and modern versions as one: "For every
 * one that asketh receiveth" is read "For everyone who asks receives"
 * (Matthew 7:8, 6 Dec).
 */
const JOINED: Record<string, string> = {
  everyone: 'every one',
  anyone: 'any one',
  someone: 'some one',
  everything: 'every thing',
  anything: 'any thing',
  something: 'some thing',
  forever: 'for ever',
  forevermore: 'for evermore',
  today: 'to day',
  tomorrow: 'to morrow'
}
const JOINED_WORD = new RegExp(`\\b(?:${Object.keys(JOINED).join('|')})\\b`, 'g')

/** The words of a stretch of text, in order, as a reading is compared. */
export const readingWords = (text: string): string[] =>
  folded(normaliseNumberWords(spaced(text).replace(/[’']/g, '')))
    .replace(JOINED_WORD, (word) => JOINED[word]!)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map(readingWord)
    .filter(Boolean)

const weightOf = (word: string): number => (LIGHT.has(word) || isCommonWord(word) || /^\d+$/.test(word) ? 0.4 : 1)

const isNumber = (word: string | undefined): word is string => word !== undefined && /^\d+$/.test(word)

const ONES_SAID = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS_SAID = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
/** A verse number as it may be written: its digits, or its words ("three", "twenty-one"). The number pass leaves "Three" after a stop as a word. */
const numberSaid = (n: number): string => {
  if (n < 20) return `${n}|${ONES_SAID[n]}`
  if (n < 100) {
    const tens = TENS_SAID[Math.floor(n / 10)]
    return n % 10 ? `${n}|${tens}[\\s-]+${ONES_SAID[n % 10]}` : `${n}|${tens}`
  }
  return String(n)
}
/** Whether one heard word is this number: its digits, or its one word as the words heard are stemmed. */
const saysNumber = (word: string | undefined, n: number): boolean =>
  word !== undefined && (word === String(n) || (n < 20 && word === readingWord(ONES_SAID[n]!)) || (n >= 20 && n < 100 && n % 10 === 0 && word === readingWord(TENS_SAID[n / 10]!)))

/** One letter out, in a long word: "prisoner" heard for "prisoners" is stemmed already; "loosed" for "looseth" is this. */
const near = (a: string, b: string): boolean => {
  if (a === b) return true
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1
      j += 1
      continue
    }
    edits += 1
    if (edits > 1) return false
    if (a.length > b.length) i += 1
    else if (b.length > a.length) j += 1
    else {
      i += 1
      j += 1
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

/** How far apart two words read in order may be: a word added or dropped, or two. */
const GAP = 2
/** A chain counts as what is being read now only if it reaches the last few words heard. */
const RECENT = 3

interface Chain {
  /** Weighted words matched in order. */
  score: number
  /** Of them, the words that are not in every verse. */
  content: number
  /** Where in the verse it began and ended (word indexes). */
  startJ: number
  endJ: number
  /** Where in the words heard it ended. */
  endI: number
}

const NONE: Chain = { score: 0, content: 0, startJ: -1, endJ: -1, endI: -1 }

/**
 * Where a verse's close is: its last word that is not in every verse. "The
 * LORD looseth the prisoners" closes on "prisoners", and a reader who has said
 * "the LORD looseth the" has not finished it.
 */
const closeOf = (verse: readonly string[]): number => {
  for (let j = verse.length - 1; j >= 0; j -= 1) if (weightOf(verse[j]!) === 1) return j
  return verse.length - 1
}

/**
 * Where a reader may be heard beginning a verse: its first few words, or its
 * first word that is not in every verse, since versions word the small ones
 * before it differently ("For every one that asketh", "For everyone who asks").
 */
const startOf = (verse: readonly string[]): number => {
  const first = verse.findIndex((w) => weightOf(w) === 1)
  return Math.max(START_SLACK, first)
}

/**
 * The best run of the verse's words heard in order, ending in the last few
 * words heard (`recent`): matched words no more than GAP apart on either
 * side. And the best one anywhere in the words heard that reaches the verse's
 * close (`close`), for where the reader finished it. Words before `from` are
 * not looked at.
 */
const chainsOf = (heard: readonly string[], verse: readonly string[], from = 0): { recent: Chain; close: Chain } => {
  const n = heard.length
  const m = verse.length
  if (!n || !m) return { recent: NONE, close: NONE }
  const closing = closeOf(verse)
  const at: Array<Array<Chain | null>> = Array.from({ length: n }, () => new Array<Chain | null>(m).fill(null))
  let recent = NONE
  let close = NONE
  for (let i = Math.max(0, from); i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      if (!near(heard[i]!, verse[j]!)) continue
      const w = weightOf(verse[j]!)
      let prev: Chain | null = null
      for (let pi = Math.max(from, i - GAP - 1); pi < i; pi += 1)
        for (let pj = Math.max(0, j - GAP - 1); pj < j; pj += 1) {
          const c = at[pi]![pj]
          if (c && (!prev || c.score > prev.score)) prev = c
        }
      const chain: Chain = prev
        ? { score: prev.score + w, content: prev.content + (w === 1 ? 1 : 0), startJ: prev.startJ, endJ: j, endI: i }
        : { score: w, content: w === 1 ? 1 : 0, startJ: j, endJ: j, endI: i }
      at[i]![j] = chain
      if (i >= n - RECENT && chain.score > recent.score) recent = chain
      if (j >= closing && chain.score > close.score) close = chain
    }
  }
  return { recent, close }
}

const chainOf = (heard: readonly string[], verse: readonly string[], from = 0): Chain => chainsOf(heard, verse, from).recent

const weightSum = (words: readonly string[]): number => words.reduce((a, w) => a + weightOf(w), 0)

/** The most words of a verse's opening a move asks for, and the most of its close. */
const OPENING = 2.4
const CLOSING = 2.4
/** After the close of the verse shown, this much of the next one's opening is enough. */
const AFTER_CLOSE = 1.4
/** A verse further away, or past the range, asks for more. */
const FAR = 4
const FAR_CONTENT = 3
const PAST_RANGE = 3.4
/** How long the close of the verse shown counts as just heard. */
const CLOSE_MS = 12_000
/** Where in a verse a reader starts it: its first few words. */
const START_SLACK = 3
/** Words heard that are looked at: a long verse read again, from its opening. */
const HEARD = 24
/** A run this long is the verse being read wherever in it the reader began. */
const LONG_RUN = 6
const LONG_RUN_CONTENT = 4
/**
 * How long a verse put up on the close of the one before waits for any of its
 * own words before the screens go back to the verse that was read.
 *
 * The close of a verse puts the next one up as the reader finishes, but a
 * reader often stops a verse short of the range they named, and the next verse
 * then stayed up while they preached on the last one read: Proverbs 3:5-6,
 * 1 Peter 5:5-6, Psalm 24:1-5 and Luke 18:10-14 (28 services, 12 Dec), 10 to
 * 120 s each, 315 s in all. Every verse rightly put up so had words of its own
 * heard within 4 s (at 3 s one read within a second was taken back), so at
 * 5 s three of those four are up 6 s each (the fourth stays 10 s, its verse
 * still being quoted) and nothing else changes. Waiting for the last verse's
 * own opening instead cost 12 of the 38 reads up within a second.
 *
 * Not a verse put up on its own opening. Zechariah 4:8 went up on "the word
 * of the Lord came unto me" in the preaching on 4:7 and stayed 24 s, but
 * taking such verses back when no more of their words came took nine verses
 * really read back to the one before, most for two minutes: the words that
 * put a verse up are spent by the move, and what follows a verse read is
 * often preaching on it (verse-readings.mjs, "behind").
 */
const TAKE_BACK_MS = 5000

export class ReadAlong {
  private readonly words = new Map<number, string[]>()
  private readonly order: number[]
  private shownVerse: number
  private closedAt = -Infinity
  /** The verse whose close last moved the screen on, and when. */
  private ended: { verse: number; at: number } | null = null
  /** The paragraph being said, by id, its words, and the words of the ones before it. */
  private paragraph = ''
  private paragraphWords: string[] = []
  /** The paragraph being said as it was written: for a verse called by its number (see calledNext). */
  private paragraphText = ''
  private before: string[] = []
  /** Words of the paragraph being said that a move has already used. */
  private spent = 0
  /** When the reading was last heard, for a caller deciding whether a reading is under way. */
  private heardAt = -Infinity
  /** Whether the verse shown has been heard from its opening since it went up (see its close, below). */
  private opened = false
  /** The verse put up at `at` on the close of `from` (TAKE_BACK_MS), until its own words are heard. */
  private endMove: { from: number; to: number; at: number } | null = null

  constructor(
    verses: readonly ReadAlongVerse[],
    private readonly range: { first: number; last: number },
    shown: number
  ) {
    for (const v of verses) this.words.set(v.verse, readingWords(v.text))
    this.order = verses.map((v) => v.verse).sort((a, b) => a - b)
    this.shownVerse = shown
  }

  get shown(): number {
    return this.shownVerse
  }

  /** The time a verse of the chapter was last heard being read; -Infinity before. */
  get lastHeard(): number {
    return this.heardAt
  }

  /**
   * Something else moved the screen to this verse (an operator, a request, the
   * detector): read on from there, against the words said after it.
   */
  moved(verse: number): void {
    if (verse === this.shownVerse) return
    this.shownVerse = verse
    this.closedAt = -Infinity
    this.ended = null
    this.endMove = null
    this.opened = false
    this.before = []
    this.spent = this.paragraphWords.length
  }

  /**
   * The words of the paragraph `id` said before the verse went up — the
   * reference itself, and as often the end of the verse before it — which are
   * not read against it. On James 5 (15 Nov) the detector put 5:15 up on
   * "verse 15", and the end of 5:14, just read, took the screen back to 14.
   */
  skip(id: string, text: string): void {
    this.paragraph = id
    this.paragraphWords = readingWords(text)
    this.spent = this.paragraphWords.length
    this.before = []
  }

  /**
   * The words of the paragraph being said, `id` naming it; `final` once the
   * recogniser has settled them. Returns where the screen should go, or null.
   */
  hear(id: string, text: string, final: boolean, now: number): ReadAlongMove | null {
    if (id !== this.paragraph) {
      // A new paragraph: the last one's words still lead into it.
      this.before = [...this.before, ...this.paragraphWords.slice(this.spent)].slice(-HEARD)
      this.paragraph = id
      /*
       * One closed on the words settled so far has the rest of its words said
       * again as they settle, in this one, and those a move has used are still
       * used: John 3:3 went up on its opening, and 3:2, settling as a
       * paragraph of its own, took the screens back for a moment.
       */
      this.spent = Math.max(0, this.spent - this.paragraphWords.length)
    }
    this.paragraphWords = readingWords(text)
    this.paragraphText = text
    const heard = [...this.before, ...this.paragraphWords.slice(this.spent)].slice(-HEARD)
    if (heard.length < 2) return null
    return this.decide(heard, final, now)
  }

  private verseWords(verse: number): string[] | undefined {
    return this.words.get(verse)
  }

  private decide(heard: string[], final: boolean, now: number): ReadAlongMove | null {
    const shown = this.shownVerse
    const here = this.verseWords(shown)
    const { recent: current, close } = here ? chainsOf(heard, here) : { recent: NONE, close: NONE }
    if (here && current.content >= 1 && current.score >= Math.min(OPENING, 0.6 * weightSum(here))) this.heardAt = now
    // Its opening heard: the reader is reading it, not quoting its close.
    if (here && current.startJ >= 0 && current.startJ <= startOf(here) && current.content >= 1 && current.score >= Math.min(OPENING, 0.6 * weightSum(here.slice(0, 6)))) this.opened = true
    /*
     * Put up on the close of the verse before: some of its own words, or back
     * to that verse (TAKE_BACK_MS). Not while that verse is still being said:
     * read again in another version, the next one comes after it (Revelation
     * 3:1-2, 25 Oct).
     */
    if (here && this.endMove?.to === shown) {
      const was = this.verseWords(this.endMove.from)
      const again = was ? chainOf(heard, was) : NONE
      if (current.content >= 1 && current.score >= Math.min(AFTER_CLOSE, 0.6 * weightSum(here.slice(0, 6)))) this.endMove = null
      else if (was && again.content >= 1 && again.score >= Math.min(AFTER_CLOSE, 0.6 * weightSum(was))) this.endMove.at = now
      else if (now - this.endMove.at > TAKE_BACK_MS) {
        const back = this.endMove.from
        this.ended = null
        return this.move(back, 'back', true)
      }
    }

    // The close of the verse shown: the next one in the range goes up as the reader finishes it.
    const closing = here ? Math.min(CLOSING, 0.6 * weightSum(here)) : Infinity
    const closes = (c: Chain): boolean => c.score >= closing && c.content >= Math.min(2, c.score)
    const next = this.after(shown)
    if (here && current.endJ >= closeOf(here) && closes(current)) {
      this.closedAt = now
      /*
       * Only the close of a verse being read, from its opening or a long run
       * of it: on 9 Aug (verse audit, 8 Dec night) the story of 1 Kings
       * 18:41-45 was told and not read, the preacher quoted the close of 41,
       * "there is a sound of abundance of rain", and 18:42 went up for two
       * minutes; on 7 Jun "he would give them rest" (Exodus 33:14) put 33:15
       * up seven seconds before it was said. The next verse's opening still
       * moves the screen on, with less of it asked for (see closedLately).
       */
      const read = this.opened || (current.score >= LONG_RUN && current.content >= LONG_RUN_CONTENT)
      if (read && next !== null && next <= this.range.last) {
        this.ended = { verse: shown, at: now }
        const move = this.move(next, 'end')
        this.endMove = { from: shown, to: next, at: now }
        return move
      }
    }
    /*
     * The words that closed it are not the next verse's opening too. "Because
     * he trusteth in thee" ends Isaiah 26:3 and "Trust ye in the LORD" begins
     * 26:4, so a preacher's "because you trusted in him", explaining 26:3, put
     * 26:4 up for a minute (18 Oct); and "and the earth" both ends Genesis 1:1
     * and begins 1:2.
     */
    const after = closes(close) ? close.endI + 1 : 0
    const marked = this.markedVerse(heard, next)

    // The next verse begun.
    if (next !== null) {
      const words = this.verseWords(next)!
      const said = marked?.verse === next
      const chain = chainOf(heard, words, said ? Math.max(after, marked.after) : after)
      const opening = Math.min(OPENING, 0.6 * weightSum(words.slice(0, 6)))
      const lowest = Math.min(AFTER_CLOSE, opening)
      const closedLately = now - this.closedAt < CLOSE_MS
      // A verse named outright wins over the one shown opening the same way ("And she conceived again", Genesis 29:33-35).
      const begun = chain.startJ >= 0 && chain.startJ <= startOf(words) && (said ? chain.score >= current.score : chain.score > current.score)
      /*
       * Past the range the reader may be done, and a verse's opening is often
       * the next thing a preacher says about it: past it the opening asks for
       * more, unless "verse 19" or "next verse" was said before it.
       */
      const inRange = next <= this.range.last
      /*
       * A verse heard from its very first word is the verse begun: a reader
       * starts it there, and a preacher saying it while explaining the verse
       * shown takes it up a word or more in. From there two of its own words
       * are enough in the range, and its opening past it. Over 28 services (17
       * Dec) the larger bars held twelve verses 0.5 to 3.3 s (and two the
       * reader skipped on to, below, 0.6 and 6.7 s), and the two wrong moves a
       * lower bar past the range made both began further in.
       */
      const fromItsStart = chain.startJ === 0 && chain.content >= 2
      // Or a long run of it from anywhere: its opening lost by the recogniser, or said before the verse up went up.
      const long = chain.startJ >= 0 && chain.score >= LONG_RUN && chain.content >= LONG_RUN_CONTENT && chain.score > current.score
      /*
       * Or "verse 7" said for it, with a word after the number so the number
       * is whole: the reader has moved on, and the screens need not wait for
       * the verse's own words to be recognised (8 Dec audit: 3 to 5 seconds
       * late four times, "the importeth man answered" for "the impotent man").
       * Not "next verse", which the room's requests answer too, and not
       * "Romans 5 verse 7", a chapter named before it: another passage, which
       * the detector puts up.
       */
      const chapter = said ? heard[marked.after - 3] : undefined
      /*
       * Not "3 and verse 4" with 3 up: the two named together, and the reader
       * still to begin the first. On 14 Jun (verse audit, 9 Dec) "Especially
       * verse 3. Three and verse four" took the screens to Genesis 4:4
       * seventeen seconds before it was read.
       */
      const withShown = said && ['and', 'to'].includes(heard[marked.after - 3] ?? '') && saysNumber(heard[marked.after - 4], shown)
      const named =
        said &&
        !withShown &&
        isNumber(heard[marked.after - 1]) &&
        marked.after < heard.length &&
        !(isNumber(chapter) && Number(chapter) !== next)
      if (
        long ||
        named ||
        this.calledNext(next) ||
        (begun &&
          ((said && chain.score >= lowest && chain.content >= 1) ||
            (inRange && chain.score >= opening && chain.content >= 2) ||
            (fromItsStart && (inRange || chain.score >= opening)) ||
            (inRange && closedLately && chain.score >= lowest && chain.content >= 1) ||
            (!inRange && chain.score >= PAST_RANGE && chain.content >= 2) ||
            (!inRange && closedLately && chain.score >= opening && chain.content >= 2)))
      ) {
        this.heardAt = now
        return this.move(next, 'next', begun || long)
      }
    }

    /*
     * Anywhere else in the chapter, near the range: a reader who skipped on,
     * or went back. Only settled words may take the screen back, since the
     * unsettled end of a line is still being revised.
     */
    let best: { verse: number; chain: Chain } | null = null
    // The verse this paragraph named, its words spent or not (see below).
    const namedHere = this.markedVerse(this.paragraphWords, next)?.verse
    for (const verse of this.order) {
      if (verse === shown || verse === next) continue
      if (verse < Math.min(this.range.first, shown) - 2 || verse > Math.max(this.range.last, shown) + 3) continue
      if (verse < shown && !final) continue
      /*
       * Nor to the verse whose close just moved the screen on, unless it is
       * named: its words settling, often as a paragraph of their own, are not
       * the reader going back (8 Dec audit: Zechariah 4:8, 4:7, 4:8 in five
       * seconds; Psalm 127:5, 4, 5).
       */
      if (verse === this.ended?.verse && now - this.ended.at < CLOSE_MS && marked?.verse !== verse) continue
      /*
       * Nor back before the verse the words just named as the one shown: the
       * reader was told to start there. On 8 Dec (verse audit) "Luke chapter
       * 18 the Bible is speaking from verse 11 that two people who went to the
       * temple to pray" summed up verse 10 on the way to reading 11, and the
       * screens went back to 18:10 for forty seconds while 11 was read. The
       * words that named it are spent when it went up from them (see skip),
       * so the paragraph's own are read for it too: 11 went up from the
       * unsettled "from verse eleven", and the paragraph settled with the
       * summing up after it.
       */
      if (verse < shown && (marked?.verse === shown || namedHere === shown)) continue
      const words = this.verseWords(verse)!
      const chain = chainOf(heard, words, marked?.verse === verse ? marked.after : 0)
      if (chain.startJ < 0) continue
      if (chain.startJ > START_SLACK && (chain.score < LONG_RUN || chain.content < LONG_RUN_CONTENT)) continue
      // Ahead of the verse shown, one heard from its very first word asks for the opening the next verse would (see fromItsStart).
      const fromItsStart = verse > shown && chain.startJ === 0
      const bar =
        marked?.verse === verse ? Math.min(AFTER_CLOSE, 0.6 * weightSum(words.slice(0, 6))) : fromItsStart ? Math.min(OPENING, 0.6 * weightSum(words.slice(0, 6))) : FAR
      const content = marked?.verse === verse ? 1 : fromItsStart ? 2 : FAR_CONTENT
      if (chain.score < bar || chain.content < content || chain.score <= current.score) continue
      if (!best || chain.score > best.chain.score) best = { verse, chain }
    }
    if (best) {
      this.heardAt = now
      return this.move(best.verse, 'jump', true)
    }
    return null
  }

  /**
   * The next verse's number called on its own, as a reader's helper calls it:
   * "Yes, nineteen." "17." On 28 Jun (verse audit, 9 Dec) the verses of
   * Romans 4 and 2 Kings 6 were called so before each was read, and the
   * screens followed each four to nine seconds late, on its words. Only the
   * number closed by a stop or a comma, at the start of a sentence or after
   * "yes".
   */
  private calledNext(next: number): boolean {
    const own = calledAs(next)
    if (own) return new RegExp(`(?:^|[.!?]\\s+|(?<!\\p{L})(?:${own.yes})[,.]?\\s+)(?:${own.number})[.,](?!\\d)`, 'u').test(plain(this.paragraphText))
    return new RegExp(`(?:^|[.!?]\\s+|\\byes[,.]?\\s+)(?:${numberSaid(next)})[.,](?!\\d)`, 'i').test(this.paragraphText)
  }

  /**
   * "Verse 31", or "next verse", said in the words heard, and where the words
   * after it begin. `next` is the verse after the one shown.
   */
  private markedVerse(heard: readonly string[], next: number | null): { verse: number; after: number } | null {
    for (let i = heard.length - 1; i >= 0; i -= 1) {
      if (heard[i] !== 'vers' && heard[i] !== 'verse') continue
      if (i > 0 && heard[i - 1] === 'next' && next !== null) return { verse: next, after: i + 1 }
      const n = Number(heard[i + 1])
      if (Number.isInteger(n) && this.words.has(n)) return { verse: n, after: i + 2 }
    }
    return null
  }

  private after(verse: number): number | null {
    const i = this.order.indexOf(verse)
    return i >= 0 && i + 1 < this.order.length ? this.order[i + 1]! : null
  }

  /** `opened`: the words that moved it were its opening, or a long run of it. */
  private move(verse: number, why: ReadAlongMove['why'], opened = false): ReadAlongMove {
    this.endMove = null
    this.shownVerse = verse
    this.opened = opened
    // The words that moved it are spent: what comes next is read against the new verse.
    this.before = []
    this.spent = this.paragraphWords.length
    this.closedAt = -Infinity
    return { verse, why }
  }
}
