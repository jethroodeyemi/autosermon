/**
 * Repairing a book name the recogniser got wrong.
 *
 * Speech models are trained on ordinary English, and the books of the Bible are
 * not ordinary English. "Chronicles" comes back as "Kronikus", "Revelation" as
 * "Revolution", "Philippians" as "Filipinos" — the numbers around them survive
 * perfectly, so the operator can see the reference was heard and watch nothing
 * be detected.
 *
 * This is deliberately narrow, because the cost of a false repair is the wrong
 * scripture on the wall. Two things have to hold before a word is rewritten:
 *
 *   1. It sits immediately in front of something shaped like a chapter and
 *      verse. Ordinary speech is full of near-misses; ordinary speech directly
 *      in front of "3 16" is not.
 *   2. Its consonant skeleton is within a fifth of a book's, or one edit from
 *      one book alone, and with its vowels it still sounds like that book.
 *      The skeleton by itself takes 5,595 of the 23,866 commonest English
 *      words for a book ("about" is Obadiah's, "costs" Exodus's, "turn"
 *      Deuteronomy's); with the vowels 163 are left. The everyday ones among
 *      those are listed (see EVERYDAY).
 *
 * A name the parser already knows is never touched.
 */
import type { BibleBook } from '../../../shared/types'
import { BOOKS, findBook, verseCount } from '../bible/books'
import { namedLanguage } from '../bible/names'
import { heardLanguage } from '../bible/spoken'

/**
 * English names are only misheard in English: in a Spanish service "a las
 * 7:00" was Amos 7, and "um 2:30 Uhr" in a German one 1 Chronicles 2:30.
 */
const inEnglish = (): boolean => namedLanguage(heardLanguage()) === null

/**
 * What survives a bad microphone: the consonants, in order, with the ones that
 * sound alike merged. Vowels carry almost no information down a PA system.
 */
export const heardKey = (raw: string): string => {
  let s = raw.toLowerCase().replace(/[^a-z]/g, '')
  if (!s) return ''
  s = s
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/ch/g, 'k')
    .replace(/sh/g, 's')
    .replace(/th/g, 't')
    .replace(/wr/g, 'r')
    .replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/[zs]/g, 's')
    .replace(/[vwf]/g, 'f')
    .replace(/[gj]/g, 'j')
    .replace(/[dt]/g, 't')
    .replace(/[bp]/g, 'p')
    .replace(/[mn]/g, 'n')
  return (s[0] + s.slice(1).replace(/[aeiouyh]/g, '')).replace(/(.)\1+/g, '$1')
}

const distance = (a: string, b: string): number => {
  const rows = a.length + 1
  const cols = b.length + 1
  let prev = Array.from({ length: cols }, (_, j) => j)
  for (let i = 1; i < rows; i += 1) {
    const row = new Array<number>(cols)
    row[0] = i
    for (let j = 1; j < cols; j += 1) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = row
  }
  return prev[cols - 1]
}

/** A word as it is said, vowels and all, one letter to a sound: "Philippians" and "Filipinos" both begin "filipi". */
const saidAs = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/t?ch/g, 'k')
    .replace(/sh/g, 's')
    .replace(/th/g, 't')
    .replace(/wr/g, 'r')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1')
    .replace(/([aeiou])h$/, '$1')

/** Sounds a microphone, or an accent, takes for each other at the start of a name. */
const ALIKE = ['aeiou', 'dt', 'bp', 'gk', 'fv']
/** How much of a name may be heard differently: three letters in ten. "Kronikus" is 0.22 from Chronicles, "costs" 0.67 from Exodus. */
const SAID_APART = 0.3
const soundsLike = (a: string, b: string): boolean =>
  (a[0] === b[0] || ALIKE.some((group) => group.includes(a[0]!) && group.includes(b[0]!))) &&
  distance(a, b) / Math.max(a.length, b.length) <= SAID_APART

/** Others the recogniser wrote for a book in recorded services, their letters further off. */
const HEARD_AS: Record<string, string> = { isaac: 'Isaiah', zacchaeus: 'Zechariah', lamente: 'Lamentations' }

/**
 * Everyday words that sound like a book: "on March 15", "either 3 or 4",
 * "wings 40 feet long". Never a book, whatever stands after them.
 */
const EVERYDAY = new Set(
  (
    'amok amor ants arts better cummings cuttings eastern eater either enter este esteem ether exceeds exeter genes hagar jammed jameson jong judged killings kinds lux malacca malaria ' +
    'marche marco marsh mart marx mask match mater mates mix numbered potter regulation remains retaliation scary scenario stephanie'
  ).split(' ')
)
/**
 * And those a book is misheard as: one only where "chapter" is said between
 * them and the number, so "number 6", "King 5" and "Easter 2025" stay words.
 */
const WITH_CHAPTER = new Set('amiss christians corrections easter jobs judge king malawi march marks mars matter number relation resolution'.split(' '))

/**
 * The base names only: the numbered books are matched without their number,
 * which is carried through the rewrite separately. "2 Kronikus" has to come
 * back as "2 Chronicles", not "Chronicles".
 */
let table: Array<{ name: string; key: string; said: string }> | null = null
const bookTable = (): Array<{ name: string; key: string; said: string }> => {
  if (table) return table
  const seen = new Set<string>()
  table = []
  for (const book of BOOKS) {
    const bare = book.name.replace(/^\s*(?:[123]|I{1,3})\s+/i, '').trim()
    const key = heardKey(bare)
    if (!key || seen.has(bare)) continue
    seen.add(bare)
    table.push({ name: bare, key, said: saidAs(bare) })
  }
  return table
}

/** Nearest book to what was heard, or null when nothing is close enough. */
const nearestBook = (phrase: string, limit = 0.2, cued = false): string | null => {
  const key = heardKey(phrase)
  if (key.length < 3) return null
  const known = HEARD_AS[phrase.toLowerCase()]
  if (known) return cued ? known : null
  const said = saidAs(phrase)
  const near = bookTable()
    .filter((entry) => soundsLike(said, entry.said))
    .sort((a, b) => distance(said, a.said) - distance(said, b.said))
  let bestName: string | null = null
  let bestScore = Infinity
  let bestEdits = Infinity
  /*
   * Which books are equally near, because an arbitrary pick is not a repair.
   *
   * Books, not entries: the table holds every alias, so Isaiah is in it as
   * "Isaiah", "Isa", "Isai" and "Esaias", several of which reduce to the same
   * skeleton. Counting rows made a book its own rival and refused every
   * repair.
   */
  const equallyNear = new Set<string>()
  for (const entry of near) {
    /*
     * A book of two consonants is matched by what it starts with, not by how
     * far away it is.
     *
     * Isaiah reduces to `is`, John to `jn`, Luke to `lk`, and Job, Joel, Jude
     * and Ruth are no longer either. These used to be left out of the table
     * altogether — two consonants being "a coincidence waiting to happen" — so
     * no mishearing of the most-read books in the canon could ever be
     * repaired. A preacher said Isaiah 49 twice, it arrived as "isaac 49 verse
     * 11", and nothing could be done with it.
     *
     * Distance is the wrong measure at that length: one edit out of two is
     * half the word, and everything is close to everything. What a mishearing
     * of a short book actually looks like is the book with something stuck on
     * the end — "Isaac" for Isaiah, "Johnson" for John — so that is what is
     * asked for, and only one consonant of it.
     */
    if (entry.key.length < 3) {
      if (!cued || !key.startsWith(entry.key) || key.length - entry.key.length > 1) continue
      const score = 1 / Math.max(key.length, entry.key.length)
      if (score < bestScore) {
        bestScore = score
        bestEdits = 1
        bestName = entry.name
        equallyNear.clear()
        equallyNear.add(entry.name)
      } else if (score === bestScore) {
        equallyNear.add(entry.name)
      }
      continue
    }
    const edits = distance(key, entry.key)
    const score = edits / Math.max(key.length, entry.key.length)
    if (score < bestScore) {
      bestScore = score
      bestEdits = edits
      bestName = entry.name
      equallyNear.clear()
      equallyNear.add(entry.name)
    } else if (score === bestScore) {
      equallyNear.add(entry.name)
    }
  }
  if (!bestName) return null
  /*
   * A three-consonant skeleton has to be exact.
   *
   * "Zephaniah" reduces to `sfn` and so does "Zeffaniah", which is the whole
   * point — but at that length one substitution is most of the word, and a
   * fifth of three rounds down to nothing. Short keys match only when they
   * match completely.
   */
  const ceiling = key.length <= 3 ? 0 : limit
  if (bestScore <= ceiling) return bestName
  /*
   * Unless one book, and only one, is a single edit away.
   *
   * The exactness above cost two references in one recorded service. The
   * preacher said Isaiah 49 twice and it arrived as "isaac 49 verse 11";
   * he read Zechariah 4 and it arrived as "zacchaeus chapter 4 verse 7".
   * "Isaac" reduces to `isk` against Isaiah's `is`, and "Zacchaeus" to `sks`
   * against Zechariah's `skr` — one edit each, and a third of three is a third,
   * so both were thrown away and the congregation saw neither passage.
   *
   * This is only reached from `repairHeardBooks`, which has already satisfied
   * itself that somebody was announcing a citation — an ordinal, the word
   * "chapter" or "verse", or a chapter and verse together. That is the test
   * doing the real work, and it is why loosening the phonetics here is not the
   * thing the comment above warns against: a word merely standing in front of
   * a number never gets this far.
   *
   * One edit and one candidate. Where two books are equally close the heard
   * word has not named either of them, and guessing between them is how a
   * congregation ends up reading a passage nobody mentioned.
   *
   * The ordinal the speaker gave does not break the tie either, tempting as
   * it is: "2nd Thibauti chapter 3 verse 16" is one edit from Timothy and one
   * from Obadiah, and only Timothy is ever a second, so 2 Timothy 3:16 looks
   * free. It is not. Of the 12,526 words in the KJV, 283 are one edit from
   * two books that an ordinal would separate, and they are words a preacher
   * says every week — "thing", "and", "only", "times", "mother", "family".
   * "The second thing, chapter 2 verse 4" raised 2 Timothy 2:4 and "chapter 2
   * and 3 verse 4" raised 2 Timothy 3:4, both from nothing but the tie.
   */
  return cued && bestEdits === 1 && equallyNear.size === 1 ? bestName : null
}

/**
 * A number word the recogniser may have left as a word, in front of a book.
 * The parser understands both, so either may be written back.
 */
const ORDINAL = '(?:[123]|1st|2nd|3rd|first|second|third|i{1,3})'

/** Words that announce a citation, and are never the book being announced. */
const CUE_WORD = /^(?:chapters?|verses?|versus|vv?|vs)$/i

/**
 * Psalms, as the recogniser writes it.
 *
 * The word is destroyed and the numbers survive, every time. Across two
 * recorded services "Psalm 119 verse 105" arrived as "some 119 verse 105",
 * "Psalm 24 verse 3 to 4" as "Sam 24 verse 3 to 4" and "Psalms 115" as "the
 * Sami"; one of the eighteen psalms read reached the screens. Nothing
 * phonetic recovers it, because "some" and "Sam" both reduce to `sn` — two
 * consonants, which is shorter than `nearestBook` will look at and, at that
 * length, as near Samuel as it is Zephaniah. The most-quoted book in a
 * service is worth an explicit table.
 */
const PSALM_HEARD = new Set(['some', 'sam', 'sami'])

/**
 * Whether the numbers around the word spell out a psalm, chapter and verse.
 *
 * "Some" is ordinary English, so the table above fires only on a citation
 * given in full: a chapter number the word stands in front of, a verse number
 * straight after it, and that verse existing in that psalm. "Some of us have
 * seen this" and "there were some 20 verses in it" name no verse and are left
 * alone.
 */
const citesPsalm = (tail: string, after: string): boolean => {
  const psalms = findBook('Psalms')
  const chapter = Number(/(\d{1,3})/.exec(tail)?.[1] ?? 0)
  if (!psalms || chapter < 1 || chapter > psalms.chapters) return false
  const said = /^\s*(?::\s*(\d{1,3})|[.,]?\s*(?:verses?|versus|vv?|vs)\b\.?\s*(\d{1,3}))/i.exec(after)
  const verse = Number(said?.[1] ?? said?.[2] ?? 0)
  return verse >= 1 && verse <= verseCount(psalms.index, chapter)
}

/** Words a misheard book never ends on, as the second of two (see the pair in repairHeardBooks). */
const PAIR_ENDS = new Set(['at', 'to', 'in', 'of', 'on', 'for', 'from', 'with', 'by', 'as', 'and', 'or', 'the', 'a', 'an', 'is', 'it'])

/** Little words a speaker puts between a book and its chapter: "1 Kings also chapter 3". */
const BETWEEN_BOOK_AND_CHAPTER = new Set(['also', 'again', 'now', 'too', 'then', 'there', 'here', 'still', 'even', 'um', 'uh', 'er'])

/*
 * One or two words immediately before something shaped like a chapter number.
 * The lookahead is the safety: this only ever considers words that are already
 * standing where a book name stands.
 */
const CANDIDATE = new RegExp(
  `\\b(${ORDINAL}\\s+)?([a-z][a-z']*(?:\\s+[a-z][a-z']*)?)(\\s+(?:chapter\\s+)?\\d{1,3}\\b)`,
  'gi'
)

/**
 * Rewrites misheard book names in place, leaving everything else alone.
 *
 * Returns the text unchanged when nothing is close enough, so a caller can
 * compare and skip the extra parse.
 */
export const repairHeardBooks = (text: string): string =>
  !inEnglish() ? text : text.replace(CANDIDATE, (
    whole,
    ordinal: string | undefined,
    words: string,
    tail: string,
    offset: number,
    whole_text: string
  ) => {
    /*
     * Only where a citation is actually being announced.
     *
     * Rewriting any word that happens to sit in front of a number is too much
     * licence on live audio. Measured over twelve recorded services, that
     * minted books nobody had named — the app's own transcript contained
     * neither "Numbers" nor "Genesis", yet it raised Numbers 20 and Genesis 32
     * and, with Auto live on, showed them.
     *
     * Tightening the phonetic match instead was the obvious answer and the
     * wrong one: "Kronikus" and "Chronicles" differ by a single edit, and so
     * do the inventions, so no threshold separates them. What separates them
     * is that somebody reading a reference out says so — an ordinal, the word
     * "chapter", or a verse straight after. A word in the middle of a sentence
     * that merely precedes a number announces nothing.
     *
     * "Versus" is not on that list, even though `canonicaliseRefs` now reads
     * it as "verses". It does not need to be: the detector calls this on the
     * normalised line too, where "zacchaeus 4 versus 7" is already
     * "zacchaeus 4:7" and the colon licenses the repair — Zechariah 4:7 comes
     * out either way. Accepting it here only adds the raw line, and the raw
     * line is where a score lives: it rewrote "the match ended 3 versus 1 to
     * them" to Timothy and "Nigeria beat them 3 versus 2 in Lagos" to Peter.
     */
    const after = whole_text.slice(offset + whole.length)
    const announced =
      Boolean(ordinal) ||
      // Either side of the number: the two-word form swallows the cue into
      // `words`, so "Exodals chapter 32" carries it there rather than in the
      // tail, and testing only the tail missed every reference given that way.
      /chapters?|verses?/i.test(tail) ||
      /chapters?|verses?/i.test(words) ||
      /^\s*[:.,]?\s*(?:\d{1,3}\s*)?(?:verses?|vv?|vs)\b/i.test(after) ||
      // "Filipinos 4 13" — chapter and verse as bare digits, which is a
      // citation. A single number after a word is a quantity.
      /^\s*[:.,-]?\s*\d{1,3}\b/.test(after)
    if (!announced) return whole
    /*
     * A clock time is not a chapter and verse, though it carries the colon
     * that licenses the looser repairs below. On the 27 Sep announcements
     * "the men will be meeting at 8:30 p.m. as well to 9:30 p.m." became "as
     * Philemon 9:30", and Philemon 1:9 went up over the notices.
     */
    if (/^\s*[:.]\s*[0-5]\d\s*(?:[ap]\.?\s?m\b|o'?\s?clock\b)/i.test(after)) return whole

    /*
     * Said in so many words, or merely followed by a number.
     *
     * The looser repairs below — a book of two consonants, and a skeleton one
     * edit out — are allowed only where somebody actually said "chapter" or
     * "verse", or wrote the colon. A number alone is not enough, and the
     * difference is not academic: over twelve recorded services those two
     * repairs found four real citations, every one of them cued, and invented
     * two, neither of which was. "I think about 11 day" became Obadiah 11 —
     * the ordinal that licensed it being the English pronoun "I", which this
     * pattern cannot tell from the Roman numeral — and "I was the first son of
     * 15" became 1 Samuel 15.
     */
    const cued =
      /chapters?|verses?/i.test(tail) ||
      /chapters?|verses?/i.test(words) ||
      /^\s*[:.,]?\s*(?:\d{1,3}\s*)?(?:verses?|vv?|vs)\b/i.test(after) ||
      /^\s*:\s*\d{1,3}\b/.test(after)

    const trimmed = words.trim()
    // Already a book the parser knows: never touch it.
    if (findBook(trimmed)) return whole
    /*
     * The cue is not the book.
     *
     * "Zacchaeus chapter 4" puts "chapter" immediately before the number, so
     * that is the word this arrives holding — and `chapter` is one edit from
     * Peter once the vowels are gone. Repairing it turns a citation somebody
     * really made into one they did not: "zacchaeus Peter 4 verse 7".
     */
    const parts = trimmed.split(/\s+/).filter(Boolean)
    const at = parts.map((w) => CUE_WORD.test(w)).lastIndexOf(false)
    if (at < 0) return whole
    const lastWord = parts[at]
    if (findBook(lastWord)) return whole
    /*
     * Nor a word straight after a book the parser knows: the book has been
     * said, and this word is in the sentence around it. On 29 Nov "In 1 Kings
     * also chapter 3, verse 4 and 5" had "also" standing before the chapter,
     * one edit from Amos once the vowels go, and Amos 3:4-5 went up while the
     * preacher told the story of Solomon. A little word there ("also", "again")
     * is dropped, so the book it follows is read with its chapter.
     */
    const before = at > 0 ? parts[at - 1] : ''
    // Its number may be in the words before the match ("In 1" matched on its own, leaving "Kings also").
    const namesBook = (word: string): boolean =>
      Boolean(findBook(`${ordinal ?? ''}${word}`.trim()) || findBook(word)) ||
      BOOKS.some((b) => b.name.replace(/^\s*(?:[123]|I{1,3})\s+/i, '').trim().toLowerCase() === word.toLowerCase())
    if (before && namesBook(before)) {
      if (!BETWEEN_BOOK_AND_CHAPTER.has(lastWord.toLowerCase())) return whole
      const kept = [...parts]
      kept.splice(at, 1)
      return `${ordinal ?? ''}${kept.join(' ')}${tail}`
    }

    /*
     * The last word first, and both words only if that finds nothing.
     *
     * Taking the pair when the single word already matched swallows whatever
     * came before it — "turn to Filipinos 4 13" lost its "to" that way. Some
     * books do arrive as two words, so the pair is still worth trying, but
     * only as a fallback.
     */
    /*
     * Not a pair that ends on a little word: no book is heard as a word and
     * then "at" or "to". On 13 Sep (verse audit, 8 Dec night) "Look at 15
     * verse 20" went up as Luke 15:20, the pair one edit from Luke, while the
     * preacher was reading Isaiah 59:20.
     */
    const chapterSaid = /chapter/i.test(tail) || parts.slice(at + 1).some((w) => /^chapters?$/i.test(w))
    // Two everyday words can sound like a book too: "a loss 3:4", "gas stations 10:30".
    const oneName = chapterSaid || (lastWord.length > 5 && !/s$/i.test(lastWord))
    const pair = at > 0 && oneName && !PAIR_ENDS.has(lastWord.toLowerCase()) ? `${parts[at - 1]} ${lastWord}` : ''
    /*
     * A psalm is never numbered, so an ordinal in front of the word means it
     * is not one: "1 Sam 24 verse 3" is the alias the parser already reads as
     * 1 Samuel, and rewriting that takes the reading off the man.
     */
    const psalm = !ordinal && PSALM_HEARD.has(lastWord.toLowerCase()) && citesPsalm(tail, after)
    const heard = lastWord.toLowerCase()
    // "1 King 2:19" as well: only Kings is numbered.
    const numberedKings = heard === 'king' && /^(?:[12]|1st|2nd|first|second)\s*$/i.test(ordinal ?? '')
    const word = EVERYDAY.has(heard) || (WITH_CHAPTER.has(heard) && !chapterSaid && !numberedKings)
    const oneWord = psalm ? 'Psalms' : word ? null : nearestBook(lastWord, 0.2, cued)
    const bothWords = oneWord || word || !pair ? null : nearestBook(pair, 0.2, cued)
    const chosen = oneWord ?? bothWords
    if (!chosen) return whole

    const rebuilt = [...parts]
    if (oneWord) rebuilt[at] = chosen
    else rebuilt.splice(at - 1, 2, chosen)
    return `${ordinal ?? ''}${rebuilt.join(' ')}${tail}`
  })

/**
 * Every book a word the recogniser mangled could have been, loosely.
 *
 * Far looser than `repairHeardBooks`, which rewrites the words and so has to be
 * sure: on 27 Sep "Deuteronomy 33 verse 7" arrived as "Ditalomita 3 verse 7",
 * whose skeleton is two edits from Deuteronomy's — past anything a repair can
 * allow, since at two edits a word is near half the canon. This only names
 * candidates. What decides between them, and whether any of them was meant,
 * is the passage the speaker goes on to read (see the detector's
 * `heardCitations`).
 *
 * The same first sound, and two edits at most. Numbered books come back once
 * per number, since the number is what the recogniser keeps.
 */
export const booksHeardAs = (word: string): BibleBook[] => {
  const key = heardKey(word)
  if (!inEnglish() || key.length < 3 || findBook(word) || CUE_WORD.test(word)) return []
  // "Corinthians" is a book read correctly, its number in the words before.
  const plain = word.toLowerCase()
  if (BOOKS.some((b) => b.name.replace(/^\s*(?:[123]|I{1,3})\s+/i, '').trim().toLowerCase() === plain)) return []
  const out: BibleBook[] = []
  for (const book of BOOKS) {
    const bare = heardKey(book.name.replace(/^\s*(?:[123]|I{1,3})\s+/i, '').trim())
    if (bare.length < 3 || bare[0] !== key[0]) continue
    if (distance(key, bare) <= 2) out.push(book)
  }
  return out
}
