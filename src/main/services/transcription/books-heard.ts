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
 *   2. Its consonant skeleton is within a fifth of a book's. Measured against
 *      eighteen ordinary phrases that a sermon contains — "let us", "welcome",
 *      "chapter", "thank you" — none come within that, while "Kronikus" lands
 *      on Chronicles at 0.17.
 *
 * A name the parser already knows is never touched.
 */
import { BOOKS, findBook } from '../bible/books'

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

/**
 * The base names only: the numbered books are matched without their number,
 * which is carried through the rewrite separately. "2 Kronikus" has to come
 * back as "2 Chronicles", not "Chronicles".
 */
let table: Array<{ name: string; key: string }> | null = null
const bookTable = (): Array<{ name: string; key: string }> => {
  if (table) return table
  const seen = new Set<string>()
  table = []
  for (const book of BOOKS) {
    const bare = book.name.replace(/^\s*(?:[123]|I{1,3})\s+/i, '').trim()
    const key = heardKey(bare)
    // Two consonants is not a book, it is a coincidence waiting to happen.
    if (key.length < 3 || seen.has(key)) continue
    seen.add(key)
    table.push({ name: bare, key })
  }
  return table
}

/** Nearest book to what was heard, or null when nothing is close enough. */
const nearestBook = (phrase: string, limit = 0.2): string | null => {
  const key = heardKey(phrase)
  if (key.length < 3) return null
  let bestName: string | null = null
  let bestScore = Infinity
  for (const entry of bookTable()) {
    const score = distance(key, entry.key) / Math.max(key.length, entry.key.length)
    if (score < bestScore) {
      bestScore = score
      bestName = entry.name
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
  return bestScore <= ceiling ? bestName : null
}

/**
 * A number word the recogniser may have left as a word, in front of a book.
 * The parser understands both, so either may be written back.
 */
const ORDINAL = '(?:[123]|1st|2nd|3rd|first|second|third|i{1,3})'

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
  text.replace(CANDIDATE, (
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

    const trimmed = words.trim()
    // Already a book the parser knows: never touch it.
    if (findBook(trimmed)) return whole
    const lastWord = trimmed.split(/\s+/).pop() ?? ''
    if (findBook(lastWord)) return whole

    /*
     * The last word first, and both words only if that finds nothing.
     *
     * Taking the pair when the single word already matched swallows whatever
     * came before it — "turn to Filipinos 4 13" lost its "to" that way. Some
     * books do arrive as two words, so the pair is still worth trying, but
     * only as a fallback.
     */
    const oneWord = nearestBook(lastWord)
    const bothWords = oneWord ? null : trimmed.includes(' ') ? nearestBook(trimmed) : null
    const chosen = oneWord ?? bothWords
    if (!chosen) return whole

    const kept = oneWord ? trimmed.slice(0, trimmed.length - lastWord.length) : ''
    return `${ordinal ?? ''}${kept}${chosen}${tail}`
  })
