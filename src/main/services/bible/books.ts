/**
 * Canon metadata for the 66-book protestant Bible, using KJV versification.
 *
 * `verseCounts` holds ONE ENTRY PER CHAPTER in canonical order, so
 * `verseCounts[chapter - 1]` is the verse count for that chapter (Genesis has
 * 50 entries beginning 31, 25, 24...). Prefer `verseCount(bookIndex, chapter)`
 * over indexing by hand. These are real KJV numbers - the parser clamps
 * against them, so they must not drift.
 */
import type { BibleBook } from '../../../shared/types'

interface Seed {
  /** Canonical name. A leading 1/2/3 marks a numbered book. */
  n: string
  /** Short form shown in compact UI. */
  a: string
  t: 'OT' | 'NT'
  /**
   * Extra lookup forms. For numbered books these are bases (sam, sa) that get
   * crossed with every ordinal prefix; for the rest they are complete
   * alternative names.
   */
  x: string[]
  /** Verses per chapter. */
  v: number[]
}

const SEEDS: Seed[] = [
  { n: 'Genesis', a: 'Gen', t: 'OT', x: ['ge', 'gn'], v: [31,25,24,26,32,22,24,22,29,32,32,20,18,24,21,16,27,33,38,18,34,24,20,67,34,35,46,22,35,43,55,32,20,31,29,43,36,30,23,23,57,38,34,34,28,34,31,22,33,26] },
  { n: 'Exodus', a: 'Exo', t: 'OT', x: ['ex', 'exod'], v: [22,25,22,31,23,30,25,32,35,29,10,51,22,31,27,36,16,27,25,26,36,31,33,18,40,37,21,43,46,38,18,35,23,35,35,38,29,31,43,38] },
  { n: 'Leviticus', a: 'Lev', t: 'OT', x: ['le', 'lv'], v: [17,16,17,35,19,30,38,36,24,20,47,8,59,57,33,34,16,30,37,27,24,33,44,23,55,46,34] },
  { n: 'Numbers', a: 'Num', t: 'OT', x: ['nu', 'nm', 'nb'], v: [54,34,51,49,31,27,89,26,23,36,35,16,33,45,41,50,13,32,22,29,35,41,30,25,18,65,23,31,40,16,54,42,56,29,34,13] },
  { n: 'Deuteronomy', a: 'Deut', t: 'OT', x: ['deu', 'dt', 'de'], v: [46,37,29,49,33,25,26,20,29,22,32,32,18,29,23,22,20,22,21,20,23,30,25,22,19,19,26,68,29,20,30,52,29,12] },
  { n: 'Joshua', a: 'Josh', t: 'OT', x: ['jos', 'jsh'], v: [18,24,17,24,15,27,26,35,27,43,23,24,33,15,63,10,18,28,51,9,45,34,16,33] },
  { n: 'Judges', a: 'Judg', t: 'OT', x: ['jdg', 'jg', 'jdgs'], v: [36,23,31,24,31,40,25,35,57,18,40,15,25,20,20,31,13,31,30,48,25] },
  { n: 'Ruth', a: 'Ruth', t: 'OT', x: ['rth', 'ru'], v: [22,23,18,22] },
  { n: '1 Samuel', a: '1 Sam', t: 'OT', x: ['samuel', 'sam', 'sa', 'sm'], v: [28,36,21,22,12,21,17,22,27,27,15,25,23,52,35,23,58,30,24,42,15,23,29,22,44,25,12,25,11,31,13] },
  { n: '2 Samuel', a: '2 Sam', t: 'OT', x: ['samuel', 'sam', 'sa', 'sm'], v: [27,32,39,12,25,23,29,18,13,19,27,31,39,33,37,23,29,33,43,26,22,51,39,25] },
  { n: '1 Kings', a: '1 Kgs', t: 'OT', x: ['kings', 'kgs', 'kin', 'ki', 'kg'], v: [53,46,28,34,18,38,51,66,28,29,43,33,34,31,34,34,24,46,21,43,29,53] },
  { n: '2 Kings', a: '2 Kgs', t: 'OT', x: ['kings', 'kgs', 'kin', 'ki', 'kg'], v: [18,25,27,44,27,33,20,29,37,36,21,21,25,29,38,20,41,37,37,21,26,20,37,20,30] },
  { n: '1 Chronicles', a: '1 Chr', t: 'OT', x: ['chronicles', 'chron', 'chr', 'ch', 'cr'], v: [54,55,24,43,26,81,40,40,44,14,47,40,14,17,29,43,27,17,19,8,30,19,32,31,31,32,34,21,30] },
  { n: '2 Chronicles', a: '2 Chr', t: 'OT', x: ['chronicles', 'chron', 'chr', 'ch', 'cr'], v: [17,18,17,22,14,42,22,18,31,19,23,16,22,15,19,14,19,34,11,37,20,12,21,27,28,23,9,27,36,27,21,33,25,33,27,23] },
  { n: 'Ezra', a: 'Ezra', t: 'OT', x: ['ezr'], v: [11,70,13,24,17,22,28,36,15,44] },
  { n: 'Nehemiah', a: 'Neh', t: 'OT', x: ['ne'], v: [11,20,32,23,19,19,73,18,38,39,36,47,31] },
  { n: 'Esther', a: 'Esth', t: 'OT', x: ['est', 'es'], v: [22,23,15,17,14,14,10,17,32,3] },
  { n: 'Job', a: 'Job', t: 'OT', x: ['jb'], v: [22,13,26,21,27,30,21,22,35,22,20,25,28,22,35,22,16,21,29,29,34,30,17,25,6,14,23,28,25,31,40,22,33,37,16,33,24,41,30,24,34,17] },
  { n: 'Psalms', a: 'Ps', t: 'OT', x: ['psalm', 'psa', 'pss', 'psm', 'pslm', 'psalter'], v: [6,12,8,8,12,10,17,9,20,18,7,8,6,7,5,11,15,50,14,9,13,31,6,10,22,12,14,9,11,12,24,11,22,22,28,12,40,22,13,17,13,11,5,26,17,11,9,14,20,23,19,9,6,7,23,13,11,11,17,12,8,12,11,10,13,20,7,35,36,5,24,20,28,23,10,12,20,72,13,19,16,8,18,12,13,17,7,18,52,17,16,15,5,23,11,13,12,9,9,5,8,28,22,35,45,48,43,13,31,7,10,10,9,8,18,19,2,29,176,7,8,9,4,8,5,6,5,6,8,8,3,18,3,3,21,26,9,8,24,13,10,7,12,15,21,10,20,14,9,6] },
  { n: 'Proverbs', a: 'Prov', t: 'OT', x: ['pro', 'prv', 'pr', 'proverb'], v: [33,22,35,27,23,35,27,36,18,32,31,28,25,35,33,33,28,24,29,30,31,29,35,34,28,28,27,28,27,33,31] },
  { n: 'Ecclesiastes', a: 'Eccl', t: 'OT', x: ['ecc', 'ec', 'eccles', 'qoh', 'qoheleth'], v: [18,26,22,16,20,12,29,17,18,20,10,14] },
  { n: 'Song of Solomon', a: 'Song', t: 'OT', x: ['song of songs', 'songs of solomon', 'song of sol', 'songs', 'song', 'sos', 'ss', 'canticles', 'cant'], v: [17,17,11,16,16,13,13,14] },
  { n: 'Isaiah', a: 'Isa', t: 'OT', x: ['is', 'isai', 'esaias'], v: [31,22,26,6,30,13,25,22,21,34,16,6,22,32,9,14,14,7,25,6,17,25,18,23,12,21,13,29,24,33,9,20,24,17,10,22,38,22,8,31,29,25,28,28,25,13,15,22,26,11,23,15,12,17,13,12,21,14,21,22,11,12,19,12,25,24] },
  { n: 'Jeremiah', a: 'Jer', t: 'OT', x: ['je', 'jr'], v: [19,37,25,31,31,30,34,22,26,25,23,17,27,22,21,21,27,23,15,18,14,30,40,10,38,24,22,17,32,24,40,44,26,22,19,32,21,28,18,16,18,22,13,30,5,28,7,47,39,46,64,34] },
  { n: 'Lamentations', a: 'Lam', t: 'OT', x: ['la', 'lament'], v: [22,22,66,22,22] },
  { n: 'Ezekiel', a: 'Ezek', t: 'OT', x: ['eze', 'ezk'], v: [28,10,27,17,17,14,27,18,11,22,25,28,23,23,8,63,24,32,14,49,32,31,49,27,17,21,36,26,21,26,18,32,33,31,15,38,28,23,29,49,26,20,27,31,25,24,23,35] },
  { n: 'Daniel', a: 'Dan', t: 'OT', x: ['da', 'dn'], v: [21,49,30,37,31,28,28,27,27,21,45,13] },
  { n: 'Hosea', a: 'Hos', t: 'OT', x: ['ho'], v: [11,23,5,19,15,11,16,14,17,15,12,14,16,9] },
  { n: 'Joel', a: 'Joel', t: 'OT', x: ['joe', 'jl'], v: [20,32,21] },
  { n: 'Amos', a: 'Amos', t: 'OT', x: ['amo', 'am'], v: [15,16,15,13,27,14,17,14,15] },
  { n: 'Obadiah', a: 'Obad', t: 'OT', x: ['oba', 'ob'], v: [21] },
  { n: 'Jonah', a: 'Jonah', t: 'OT', x: ['jon', 'jnh', 'jona'], v: [17,10,10,11] },
  { n: 'Micah', a: 'Mic', t: 'OT', x: ['mc', 'mich'], v: [16,13,12,13,15,16,20] },
  { n: 'Nahum', a: 'Nah', t: 'OT', x: ['na'], v: [15,13,19] },
  { n: 'Habakkuk', a: 'Hab', t: 'OT', x: ['hb', 'habak'], v: [17,20,19] },
  { n: 'Zephaniah', a: 'Zeph', t: 'OT', x: ['zep', 'zph'], v: [18,15,20] },
  { n: 'Haggai', a: 'Hag', t: 'OT', x: ['hg', 'agg'], v: [15,23] },
  /*
   * "Zachariah", the spelling of the name the recogniser knows: on 8 Dec
   * "Zachariah. 4 verse 7" in a list of texts reached no book (verse audit).
   * A name only becomes a reference with a chapter after it.
   */
  { n: 'Zechariah', a: 'Zech', t: 'OT', x: ['zec', 'zc', 'zachariah'], v: [21,13,10,14,11,15,14,23,17,12,17,14,9,21] },
  { n: 'Malachi', a: 'Mal', t: 'OT', x: ['ml', 'mla'], v: [14,17,18,6] },
  { n: 'Matthew', a: 'Matt', t: 'NT', x: ['mat', 'mt', 'matth'], v: [25,23,17,25,48,34,29,34,38,42,30,50,58,36,39,28,27,35,30,34,46,46,39,51,46,75,66,20] },
  { n: 'Mark', a: 'Mark', t: 'NT', x: ['mrk', 'mk', 'mar', 'mr'], v: [45,28,35,41,43,56,37,38,50,52,33,44,37,72,47,20] },
  { n: 'Luke', a: 'Luke', t: 'NT', x: ['luk', 'lk', 'lu'], v: [80,52,38,44,39,49,50,56,62,42,54,59,35,35,32,31,37,43,48,47,38,71,56,53] },
  { n: 'John', a: 'John', t: 'NT', x: ['jhn', 'jn', 'joh'], v: [51,25,36,54,47,71,53,59,41,42,57,50,38,31,27,33,26,40,42,31,25] },
  { n: 'Acts', a: 'Acts', t: 'NT', x: ['act', 'ac', 'acts of the apostles', 'apostles'], v: [26,47,26,37,42,15,60,40,43,48,30,25,52,28,41,40,34,28,41,38,40,30,35,27,27,32,44,31] },
  { n: 'Romans', a: 'Rom', t: 'NT', x: ['ro', 'rm', 'roms'], v: [32,29,31,25,21,23,25,39,33,21,36,21,14,23,33,27] },
  { n: '1 Corinthians', a: '1 Cor', t: 'NT', x: ['corinthians', 'corin', 'cor', 'co'], v: [31,16,23,21,13,20,40,13,27,33,34,31,13,40,58,24] },
  { n: '2 Corinthians', a: '2 Cor', t: 'NT', x: ['corinthians', 'corin', 'cor', 'co'], v: [24,17,18,18,21,18,16,24,15,18,33,21,14] },
  { n: 'Galatians', a: 'Gal', t: 'NT', x: ['ga', 'gl'], v: [24,21,29,31,26,18] },
  { n: 'Ephesians', a: 'Eph', t: 'NT', x: ['ephes', 'ep'], v: [23,22,21,32,33,24] },
  { n: 'Philippians', a: 'Phil', t: 'NT', x: ['php', 'philip', 'pp'], v: [30,30,21,23] },
  { n: 'Colossians', a: 'Col', t: 'NT', x: ['colos', 'cl'], v: [29,23,25,18] },
  { n: '1 Thessalonians', a: '1 Thess', t: 'NT', x: ['thessalonians', 'thess', 'thes', 'th'], v: [10,20,13,18,28] },
  { n: '2 Thessalonians', a: '2 Thess', t: 'NT', x: ['thessalonians', 'thess', 'thes', 'th'], v: [12,17,18] },
  { n: '1 Timothy', a: '1 Tim', t: 'NT', x: ['timothy', 'tim', 'ti', 'tm'], v: [20,15,16,16,25,21] },
  { n: '2 Timothy', a: '2 Tim', t: 'NT', x: ['timothy', 'tim', 'ti', 'tm'], v: [18,26,17,22] },
  { n: 'Titus', a: 'Titus', t: 'NT', x: ['tit', 'tt'], v: [16,15,15] },
  { n: 'Philemon', a: 'Phlm', t: 'NT', x: ['philem', 'phm', 'pm'], v: [25] },
  /*
   * "hebrew" without its s, which is how the recogniser writes it: a teaching
   * service said "Hebrew 4 12" and "Hebrew 4:12" and neither reached a book,
   * because "hebrew" is a word of its own and was not an alias. `hebr` was
   * already here and is one letter shorter.
   *
   * A book name only becomes a reference with a chapter after it, so the
   * language and the people are untouched.
   */
  { n: 'Hebrews', a: 'Heb', t: 'NT', x: ['hbr', 'hebr', 'hebrew'], v: [14,18,19,16,14,20,28,13,28,39,40,29,25] },
  { n: 'James', a: 'Jas', t: 'NT', x: ['jam', 'jm'], v: [27,26,18,17,20] },
  { n: '1 Peter', a: '1 Pet', t: 'NT', x: ['peter', 'pet', 'pe', 'pt', 'ptr'], v: [25,25,22,19,14] },
  { n: '2 Peter', a: '2 Pet', t: 'NT', x: ['peter', 'pet', 'pe', 'pt', 'ptr'], v: [21,22,18] },
  { n: '1 John', a: '1 Jn', t: 'NT', x: ['john', 'jhn', 'jn', 'joh'], v: [10,29,24,21,21] },
  { n: '2 John', a: '2 Jn', t: 'NT', x: ['john', 'jhn', 'jn', 'joh'], v: [13] },
  { n: '3 John', a: '3 Jn', t: 'NT', x: ['john', 'jhn', 'jn', 'joh'], v: [14] },
  { n: 'Jude', a: 'Jude', t: 'NT', x: ['jud', 'jde'], v: [25] },
  { n: 'Revelation', a: 'Rev', t: 'NT', x: ['re', 'rv', 'revelations', 'the revelation', 'apocalypse'], v: [20,29,22,11,14,17,17,13,21,11,19,17,18,20,8,21,18,24,21,15,27,21] }
]

/** Ordinal prefixes accepted in front of a numbered book's base name. */
const PREFIXES: Record<number, string[]> = {
  1: ['1', '1st', 'i', 'first'],
  2: ['2', '2nd', 'ii', 'second'],
  3: ['3', '3rd', 'iii', 'third']
}

/**
 * Aliases that are also ordinary English words. The parser only honours these
 * when the reference is explicit (a chapter:verse separator or the word
 * "chapter"), so "the answer is 3" never becomes Isaiah 3.
 */
export const AMBIGUOUS_ALIASES: ReadonlySet<string> = new Set([
  'is', 'am', 'ho', 'na', 'la', 're', 'pr', 'ac', 'ge', 'ex', 'so', 'song', 'songs',
  'ti', 'th', 'ch', 'co', 'pp', 'ne', 'es', 'lu', 'mr', 'de', 'ep', 'do', 'ru', 'jam',
  /*
   * 'ac' was guarded and 'act' was not, which is the one that gets spoken.
   * A recording of a real service said "we have come all out to act one
   * month" and the congregation was shown Acts 1:1 at full confidence, with
   * Auto live on. 'tit' and 'pet' are here for the same reason — every alias
   * in this list is a book abbreviation that is also an ordinary word, and
   * ordinary words arrive in the middle of sentences all morning.
   */
  'act', 'tit', 'pet',
  /*
   * "Act of the apostle. Apostles chapter 1, verse 8." (6 Dec): the recogniser
   * split the name, and the half that came with the numbers is "Apostles".
   * Only with a verse or the word "chapter", so "the apostles 12" is nothing.
   */
  'apostles'
])

/**
 * A book's name that is an everyday word, and is one here: in small letters
 * after "my", "the" or a number. "My job 9 to 5", "his job 24/7", "the numbers
 * 1, 2 and 4" and "the acts 2 and 3 of the play" name no passage.
 */
export const isEverydayWord = (text: string, index: number, name: string): boolean =>
  /^(?:numbers|job|acts|mark|kings|judges)$/.test(name.trim()) &&
  /(?:^|[^a-z])(?:my|your|his|her|our|their|its|a|an|the|this|that|these|those|some|any|no|every|each|two|three|four|five|day|new|phone)\s+$/i.test(text.slice(Math.max(0, index - 12), index))

/** Lowercase, drop punctuation, collapse whitespace away entirely. */
export const normaliseBookKey = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[.’']/g, '')
    .replace(/\s+/g, '')
    .trim()

interface BuiltCanon {
  books: BibleBook[]
  aliases: Map<string, number>
  patterns: string[]
}

const buildCanon = (): BuiltCanon => {
  const books: BibleBook[] = []
  const aliases = new Map<string, number>()
  /** Alias text with single spaces, used to build the scanner regex. */
  const spaced = new Set<string>()

  /*
   * Registration is two-pass, and the reason is a real defect.
   *
   * Keys drop whitespace, so 1 Samuel's generated "i sa" (roman-numeral
   * prefix + the alias "sa") normalises to "isa" — and because the canon is
   * built in order, book 9 claimed it before Isaiah, book 23, ever offered its
   * own abbreviation. Every operator typing "Isa 1:1" got 1 Samuel.
   *
   * So a book's own name and abbreviation are registered first, for all 66
   * books, and only then the generated shorthand. Invented aliases can still
   * collide with each other — first in canonical order wins, as before — but
   * none of them can take a key that is some other book's actual name.
   */
  const deferred: Array<[string, number]> = []

  const record = (alias: string, index: number): void => {
    const key = normaliseBookKey(alias)
    if (!key) return
    if (!aliases.has(key)) aliases.set(key, index)
    spaced.add(alias.toLowerCase().replace(/\s+/g, ' ').trim())
  }

  /** A name or abbreviation: registered immediately, and outranks shorthand. */
  const addPrimary = (alias: string, index: number): void => record(alias, index)

  /** Invented shorthand: registered only once every real name is claimed. */
  const add = (alias: string, index: number): void => {
    deferred.push([alias, index])
  }

  SEEDS.forEach((seed, i) => {
    const index = i + 1
    books.push({
      index,
      name: seed.n,
      abbr: seed.a,
      testament: seed.t,
      chapters: seed.v.length,
      verseCounts: seed.v
    })

    addPrimary(seed.n, index)
    addPrimary(seed.a, index)

    const numbered = /^([123])\s+(.+)$/.exec(seed.n)
    if (numbered) {
      const n = Number(numbered[1])
      const bases = new Set<string>([numbered[2].toLowerCase(), ...seed.x])
      for (const prefix of PREFIXES[n]) {
        for (const base of bases) add(`${prefix} ${base}`, index)
      }
    } else {
      for (const extra of seed.x) add(extra, index)
    }
  })

  for (const [alias, index] of deferred) record(alias, index)

  // Longest first so "1 John" beats "John" and "Song of Solomon" beats "Song".
  const patterns = [...spaced].sort((a, b) => b.length - a.length)
  return { books, aliases, patterns }
}

const canon = buildCanon()

/** The 66 books as the King James divides them, whatever Bible is in use. */
export const KJV_BOOKS: readonly BibleBook[] = Object.freeze(canon.books.map((book) => ({ ...book })))

/** The 66 books in canonical order, their chapters and verses as the Bible in use divides them (`setNumbering`). */
export const BOOKS: readonly BibleBook[] = Object.freeze(canon.books)

/**
 * The chapters and verses references are read against: those of the Bible in
 * use, given its books, or the King James's again.
 *
 * Bibles in other languages divide some books elsewhere. In the Synodal the
 * psalm with "Thy word is a lamp" is 118 and has 176 verses; the King James's
 * 118 has 29, so "Псалом 118:105" was past the end, taken for a misheard
 * number and never shown.
 */
export const setNumbering = (books: readonly BibleBook[] | null): void => {
  for (const book of canon.books) {
    const own = books?.find((b) => b.index === book.index) ?? KJV_BOOKS[book.index - 1]!
    book.chapters = own.chapters
    book.verseCounts = own.verseCounts
  }
}

/** Total verses in the KJV (31,102). Used as a sanity check on imports. */
export const TOTAL_VERSES: number = canon.books.reduce(
  (sum, b) => sum + b.verseCounts.reduce((s, n) => s + n, 0),
  0
)

export const bookByIndex = (index: number): BibleBook | undefined =>
  index >= 1 && index <= canon.books.length ? canon.books[index - 1] : undefined

/** Resolve any name, abbreviation or alias to a book. */
export const findBook = (name: string): BibleBook | undefined => {
  const key = normaliseBookKey(name)
  if (!key) return undefined
  const index = canon.aliases.get(key)
  return index === undefined ? undefined : canon.books[index - 1]
}

/**
 * The first book, in canonical order, whose name starts with what was typed:
 * "ez" is Ezra (before Ezekiel), "jo" Joshua, "1 jo" 1 John. For typed
 * references only — a heard one never guesses at a book from its first letters.
 */
export const bookByPrefix = (typed: string): BibleBook | undefined => {
  const key = normaliseBookKey(typed)
  // Two letters at least: one letter is a guess, not an abbreviation.
  if (key.replace(/^[1-3]/, '').length < 2) return undefined
  return canon.books.find((b) => normaliseBookKey(b.name).startsWith(key))
}

/** Chapters in a book; 0 when the index is out of range. */
export const chapterCount = (bookIndex: number): number => bookByIndex(bookIndex)?.chapters ?? 0

/** Verses in a chapter; 0 when either index is out of range. */
export const verseCount = (bookIndex: number, chapter: number): number => {
  const book = bookByIndex(bookIndex)
  if (!book || chapter < 1 || chapter > book.chapters) return 0
  return book.verseCounts[chapter - 1] ?? 0
}

/** The same in the King James, whatever Bible is in use. */
export const kjvVerseCount = (bookIndex: number, chapter: number): number => KJV_BOOKS[bookIndex - 1]?.verseCounts[chapter - 1] ?? 0

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Regex source matching any book name. Internal whitespace is optional so
 * "1 John", "1John" and "I  John" all match; callers wrap it in a group.
 */
export const bookNamePattern = (): string =>
  canon.patterns.map((p) => escapeRe(p).replace(/ /g, '\\s*')).join('|')

/** Every alias the resolver knows, normalised (no spaces, no punctuation). */
export const aliasKeys = (): string[] => [...canon.aliases.keys()]
