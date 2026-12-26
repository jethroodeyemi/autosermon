/**
 * Scripture search, in three tiers.
 *
 *  1. Reference — "John 3:16", "Romans chapter eight". Handled by the parser,
 *     returned verbatim at full score. This is the common case in a service and
 *     it never touches an index.
 *  2. Text — phrase and AND-term matching over a lazily built inverted index
 *     (stem -> verse rows). Building it costs a couple of hundred milliseconds
 *     once per translation; after that a query touches only the rows that can
 *     possibly match, so 31,000 verses answer in single-digit milliseconds. A
 *     regex sweep of every verse would be an order of magnitude slower and is
 *     deliberately not used anywhere in this file.
 *  3. Semantic — vector similarity, supplied by `embed.ts` through the callback
 *     the service passes in. Kept behind a callback so this module stays free of
 *     the 61 MB index and the two can be tested apart.
 */
import { simplified } from '@shared/chinese'
import { folded, isUnspaced, otherScriptWord, runPairs } from '@shared/words'
import { searchedReferences } from './parser'
import { log } from '../../log'
import { MAX_RESIDENT, indexReady } from './embed'
import { rerankParaphrase } from './rerank'
import type { ServiceContext } from '../../context'
import type { SearchQuery, SearchResult, Verse } from '@shared/types'
import type { BibleStore, LoadedBible } from './store'

/* ------------------------------------------------------------ tokenising */

const LOWER_A = 97
const LOWER_Z = 122
const UPPER_A = 65
const UPPER_Z = 90
const DIGIT_0 = 48
const DIGIT_9 = 57
const APOSTROPHE = 39
const RIGHT_QUOTE = 8217

/** Characters past the English letters, as a word holds them: 'é' is 'e'; '' for an accent on its own; null for anything no word holds. */
const others = new Map<number, string | null>()
const foldedChar = (code: number): string | null => {
  let held = others.get(code)
  if (held === undefined) {
    const char = String.fromCharCode(code)
    held = /\p{M}/u.test(char) ? '' : /[\p{L}\p{N}]/u.test(char) ? folded(char) : null
    others.set(code, held)
  }
  return held
}

const isPlainChar = (code: number): boolean =>
  (code >= LOWER_A && code <= LOWER_Z) ||
  (code >= UPPER_A && code <= UPPER_Z) ||
  (code >= DIGIT_0 && code <= DIGIT_9)

const isWordChar = (code: number): boolean => isPlainChar(code) || (code > 127 && foldedChar(code) !== null)

/** A character of a script written with no spaces, whose words are found another way. */
const isRunChar = (code: number): boolean => code >= 0x2e80 && isUnspaced(String.fromCharCode(code))

/**
 * Light stemmer, deliberately shared by every tier so a query and a verse fold
 * the same way. It also drops the trailing "e" so the KJV's "loveth", "loved"
 * and "loves" all collapse onto one term.
 */
export const stem = (raw: string): string => {
  const other = otherScriptWord(raw)
  if (other !== null) return other || raw
  let w = raw
  // The plural comes off first, so a plural gerund still reaches the verb
  // stem: "beginnings" -> "beginning" -> "beginn", matching "beginning".
  // Stripping in the other order left the two forms on different terms, and a
  // search for "in the beginning" then missed Numbers 28:11.
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  // Each rule leaves at least three characters standing, so "bring" and
  // "thing" keep their meaning instead of collapsing to "br" and "th".
  if (w.length > 5 && w.endsWith('eth')) w = w.slice(0, -3)
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3)
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2)
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1)
  return w
}

export interface ScannedToken {
  /** Lowercased, apostrophes removed. */
  word: string
  /** Stemmed form, as stored in the index. */
  stem: string
  start: number
  end: number
}

/** Walk the words of `text` without allocating a match array per verse. */
export const scanTokens = (text: string, visit: (word: string, start: number, end: number) => void): void => {
  const len = text.length
  let i = 0
  while (i < len) {
    while (i < len && !isWordChar(text.charCodeAt(i))) i++
    if (i >= len) break
    const start = i
    if (isRunChar(text.charCodeAt(i))) {
      // A space inside the run is not a gap: some Bibles put one round every name, and what is heard has one round every character.
      let run = ''
      const from: number[] = []
      while (i < len) {
        if (isRunChar(text.charCodeAt(i))) {
          run += text[i]
          from.push(i++)
        } else if (text[i] === ' ' && i + 1 < len && isRunChar(text.charCodeAt(i + 1))) i++
        else break
      }
      for (const { word, at } of runPairs(simplified(run))) visit(word, from[at]!, from[at + word.length - 1]! + 1)
      continue
    }
    let word = ''
    while (i < len) {
      const code = text.charCodeAt(i)
      if (isWordChar(code)) {
        if (isRunChar(code)) break
        word += code > 127 ? foldedChar(code) : String.fromCharCode(code >= UPPER_A && code <= UPPER_Z ? code + 32 : code)
        i++
        continue
      }
      // An apostrophe only stays inside a word: "LORD'S", but not a quote mark.
      if ((code === APOSTROPHE || code === RIGHT_QUOTE) && i + 1 < len && isWordChar(text.charCodeAt(i + 1))) {
        i++
        continue
      }
      break
    }
    if (word) visit(word, start, i)
  }
}

/** Tokens of `text` with their offsets, used for scoring and highlighting. */
export const tokensOf = (text: string): ScannedToken[] => {
  const out: ScannedToken[] = []
  scanTokens(text, (word, start, end) => out.push({ word, stem: stem(word), start, end }))
  return out
}

/** Every stem in `text`, including stop words. Used by the vector index. */
export const stemTokens = (text: string): string[] => {
  const out: string[] = []
  scanTokens(text, (word) => out.push(stem(word)))
  return out
}

/**
 * Words too common to be worth a posting list. They still count towards phrase
 * matching, they just do not narrow anything down.
 */
const STOP_WORDS = [
  'the', 'and', 'of', 'to', 'a', 'an', 'in', 'that', 'is', 'was', 'are', 'were', 'be', 'it', 'its',
  'he', 'she', 'they', 'them', 'their', 'his', 'her', 'him', 'i', 'me', 'my', 'we', 'us', 'our',
  'you', 'your', 'ye', 'thou', 'thee', 'thy', 'thine', 'shall', 'will', 'unto', 'with', 'for',
  'as', 'from', 'by', 'at', 'on', 'or', 'but', 'not', 'all', 'this', 'these', 'those', 'which',
  'have', 'hath', 'had', 'do', 'did', 'so', 'if', 'then', 'there', 'when', 'up', 'out', 'upon',
  'said', 'unto', 'into', 'shalt', 'am', 'been', 'also', 'one', 'any', 'no', 'yet', 'than'
]

const STOPS: ReadonlySet<string> = new Set(STOP_WORDS.map((word) => stem(word)))

/* --------------------------------------------------------- query shaping */

interface ParsedQuery {
  /** Distinct content stems, in query order. */
  terms: string[]
  /** Every word of the query, lowercased — the phrase to look for. */
  words: string[]
}

const parseQuery = (text: string): ParsedQuery => {
  const words: string[] = []
  const terms: string[] = []
  const seen = new Set<string>()
  scanTokens(text, (word) => {
    words.push(word)
    const key = stem(word)
    if (!key || STOPS.has(key) || seen.has(key)) return
    seen.add(key)
    terms.push(key)
  })
  if (terms.length === 0) {
    // A query made only of stop words ("it is well"): search on them anyway.
    for (const word of words) {
      const key = stem(word)
      if (!key || seen.has(key)) continue
      seen.add(key)
      terms.push(key)
    }
  }
  return { terms, words }
}

/* -------------------------------------------------------- inverted index */

interface InvertedIndex {
  token: number
  /** stem -> ascending verse rows. */
  postings: Map<string, Int32Array>
}

/**
 * One index per translation, as many as there are versions held ready.
 *
 * Two used to be kept, while every installed version is held in memory for a
 * switch mid-service (MAX_RESIDENT): searching a third — "@NKJV", the
 * assistant, a compare — threw one away, and the next search in it rebuilt it
 * on this process, which answers nothing else while it does. An index is two
 * or three megabytes. (Read when trimming, not here: embed.ts and this file
 * import each other.)
 */
const indexes = new Map<string, InvertedIndex>()
/** Builds running a slice at a time (warmTextIndex), by translation. */
const warming = new Map<string, Promise<void>>()

export const dropTextIndex = (id: string): void => {
  indexes.delete(id)
  warming.delete(id)
}

interface InvertedDraft {
  draft: Map<string, number[]>
  /** Row a stem was last recorded for, so repeats inside a verse collapse. */
  lastRow: Map<string, number>
}

const indexRows = (doc: LoadedBible, into: InvertedDraft, from: number, to: number): void => {
  const rows = doc.verses
  for (let row = from; row < to; row++) {
    scanTokens(rows[row].t, (word) => {
      const key = stem(word)
      if (!key || STOPS.has(key)) return
      if (into.lastRow.get(key) === row) return
      into.lastRow.set(key, row)
      const bucket = into.draft.get(key)
      if (bucket) bucket.push(row)
      else into.draft.set(key, [row])
    })
  }
}

const finishInverted = (doc: LoadedBible, built: InvertedDraft, started: number): InvertedIndex => {
  const postings = new Map<string, Int32Array>()
  for (const [key, list] of built.draft) postings.set(key, Int32Array.from(list))
  log.info(
    `bible: text index for ${doc.id} — ${postings.size} terms over ${doc.verses.length} verses in ${Date.now() - started}ms`
  )
  return { token: doc.token, postings }
}

const buildInverted = (doc: LoadedBible): InvertedIndex => {
  const started = Date.now()
  const built: InvertedDraft = { draft: new Map(), lastRow: new Map() }
  indexRows(doc, built, 0, doc.verses.length)
  return finishInverted(doc, built, started)
}

const keepIndex = (id: string, index: InvertedIndex): void => {
  indexes.delete(id)
  indexes.set(id, index)
  while (indexes.size > MAX_RESIDENT) {
    const oldest = indexes.keys().next()
    if (oldest.done) break
    indexes.delete(oldest.value)
  }
}

const indexFor = (doc: LoadedBible): InvertedIndex => {
  const hit = indexes.get(doc.id)
  if (hit && hit.token === doc.token) {
    keepIndex(doc.id, hit)
    return hit
  }
  const built = buildInverted(doc)
  keepIndex(doc.id, built)
  return built
}

/** Rows indexed between yields: about fifteen milliseconds of work. */
const WARM_SLICE_ROWS = 2000

const yieldToLoop = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

/**
 * Builds a translation's word index ahead of its first search, a slice at a
 * time.
 *
 * Built on the spot, the first word search of the day held this process for
 * about a quarter of a second — Online search included, since words are
 * searched in every mode — and with it every slide click and program change
 * waiting on it. A search that arrives before this finishes still builds what
 * it needs at once, and this one then leaves it alone.
 */
export const warmTextIndex = (doc: LoadedBible): Promise<void> => {
  const hit = indexes.get(doc.id)
  if (hit && hit.token === doc.token) return Promise.resolve()
  const running = warming.get(doc.id)
  if (running) return running
  // Declared first: run() compares against it, before its first await when there are no rows.
  let build: Promise<void> | undefined
  const run = async (): Promise<void> => {
    const started = Date.now()
    const built: InvertedDraft = { draft: new Map(), lastRow: new Map() }
    for (let from = 0; from < doc.verses.length; from += WARM_SLICE_ROWS) {
      await yieldToLoop()
      // Dropped (an uninstall), or built by a search in the meantime.
      if (warming.get(doc.id) !== build) return
      if (indexes.get(doc.id)?.token === doc.token) return
      indexRows(doc, built, from, Math.min(doc.verses.length, from + WARM_SLICE_ROWS))
    }
    if (warming.get(doc.id) !== build || indexes.get(doc.id)?.token === doc.token) return
    keepIndex(doc.id, finishInverted(doc, built, started))
  }
  build = run().finally(() => {
    if (warming.get(doc.id) === build) warming.delete(doc.id)
  })
  warming.set(doc.id, build)
  return build
}

/** Postings are ascending, so membership is a binary search. */
const contains = (list: Int32Array, value: number): boolean => {
  let lo = 0
  let hi = list.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const at = list[mid]
    if (at === value) return true
    if (at < value) lo = mid + 1
    else hi = mid - 1
  }
  return false
}

/* -------------------------------------------------------------- scoring */

/** Rows scanned in detail; a wider net than any operator will page through. */
const MAX_CANDIDATES = 4000
/** Text scores mean "how well the words match", not "how confident"; a high
 *  confidence threshold must not empty a perfectly good word search. */
const TEXT_THRESHOLD_CAP = 55

const clamp = (value: number, lo: number, hi: number): number => (value < lo ? lo : value > hi ? hi : value)

const mergeRanges = (ranges: Array<[number, number]>): Array<[number, number]> => {
  if (ranges.length < 2) return ranges
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out: Array<[number, number]> = [ranges[0]]
  for (let i = 1; i < ranges.length; i++) {
    const last = out[out.length - 1]
    const next = ranges[i]
    if (next[0] <= last[1]) last[1] = Math.max(last[1], next[1])
    else out.push(next)
  }
  return out
}

/**
 * Character ranges in `text` worth bolding for `terms`.
 *
 * `terms` must already be stemmed — they are compared against `stem(word)`, so
 * pass the query's parsed terms (or `stemTokens(...)`), never raw user input.
 */
export const highlightsFor = (text: string, terms: readonly string[]): Array<[number, number]> => {
  if (terms.length === 0) return []
  const wanted = new Set(terms)
  const ranges: Array<[number, number]> = []
  scanTokens(text, (word, start, end) => {
    if (wanted.has(stem(word))) ranges.push([start, end])
  })
  return mergeRanges(ranges)
}

interface Scored {
  row: number
  score: number
  highlights: Array<[number, number]>
}

/**
 * Score one verse against the query: full phrase beats all terms present, which
 * beats a partial match, and closer words beat scattered ones.
 */
const scoreVerse = (text: string, query: ParsedQuery): Scored | null => {
  const tokens = tokensOf(text)
  if (tokens.length === 0) return null

  const firstAt = new Map<string, number>()
  const ranges: Array<[number, number]> = []
  const wanted = new Set(query.terms)

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!wanted.has(token.stem)) continue
    if (!firstAt.has(token.stem)) firstAt.set(token.stem, i)
    ranges.push([token.start, token.end])
  }

  const matched = firstAt.size
  if (matched === 0) return null
  const coverage = matched / query.terms.length

  // Phrase: the query words in order, adjacent, anywhere in the verse.
  let phrase = false
  if (query.words.length > 1) {
    const first = query.words[0]
    for (let i = 0; i + query.words.length <= tokens.length; i++) {
      if (tokens[i].word !== first) continue
      let all = true
      for (let j = 1; j < query.words.length; j++) {
        if (tokens[i + j].word !== query.words[j]) {
          all = false
          break
        }
      }
      if (!all) continue
      phrase = true
      ranges.push([tokens[i].start, tokens[i + query.words.length - 1].end])
      break
    }
  } else if (query.words.length === 1 && matched === 1) {
    phrase = true
  }

  let proximity = 1
  if (matched > 1) {
    let lo = Number.MAX_SAFE_INTEGER
    let hi = -1
    for (const at of firstAt.values()) {
      if (at < lo) lo = at
      if (at > hi) hi = at
    }
    const spread = hi - lo - (matched - 1)
    proximity = clamp(1 - spread / 24, 0, 1)
  }

  const score = phrase && coverage === 1 ? 100 : Math.min(99, 30 + coverage * 55 + proximity * 14)
  return { row: -1, score, highlights: mergeRanges(ranges) }
}

/* ---------------------------------------------------------- text search */

export interface TextSearchOptions {
  limit: number
  threshold: number
  /**
   * Whether to cap the floor at TEXT_THRESHOLD_CAP.
   *
   * On by default: in word search the threshold means "how well the words
   * match", so a 90% *confidence* bar must not empty a perfectly good word
   * search. In 'ai' mode the bar really does mean confidence, so the caller
   * turns this off and the number applies in full.
   */
  capThreshold?: boolean
}

/**
 * Tier 2. Candidate rows come from the posting lists, never from a sweep of the
 * corpus, and only those candidates are tokenised and scored.
 */
export const textSearch = (
  store: BibleStore,
  doc: LoadedBible,
  text: string,
  options: TextSearchOptions
): SearchResult[] => {
  const query = parseQuery(text)
  if (query.terms.length === 0) return []

  const index = indexFor(doc)
  const lists: Int32Array[] = []
  for (const term of query.terms) {
    const list = index.postings.get(term)
    if (list && list.length > 0) lists.push(list)
  }
  // One character of Chinese or Japanese is no pair to look up: the verses that have it, read through.
  if (lists.length === 0 && query.words.length === 1 && isUnspaced(query.words[0]!) && query.words[0]!.length === 1) {
    const wanted = query.words[0]!
    const found: SearchResult[] = []
    for (let row = 0; row < doc.verses.length && found.length < options.limit; row++) {
      const at = doc.verses[row]!.t.indexOf(wanted)
      const verse = at < 0 ? null : store.verseFromRow(doc, row)
      if (verse) found.push({ verse, score: 100, highlights: [[at, at + 1]], matchedBy: 'text' })
    }
    return found
  }
  if (lists.length === 0) return []
  lists.sort((a, b) => a.length - b.length)

  const required = lists.length
  const minimum = required > 2 ? Math.ceil(required * 0.6) : required
  let candidates: number[] = []
  /*
   * The rarest word is where the looking starts. A word cut short as it is
   * typed or heard ("against my peop") can be another, rarer word that is in
   * none of the verses meant, so with nothing found the next rarest is tried.
   */
  for (let from = 0; from < Math.min(3, required - minimum + 1) && candidates.length === 0; from++) {
    // Count how many terms each candidate row carries.
    const seed = lists[from]!
    const scan = Math.min(seed.length, MAX_CANDIDATES * 4)
    const rows: number[] = []
    const hits: number[] = []
    for (let i = 0; i < scan; i++) {
      const row = seed[i]!
      let count = 1
      for (let j = 0; j < lists.length; j++) if (j !== from && contains(lists[j]!, row)) count++
      rows.push(row)
      hits.push(count)
    }
    candidates = rows.filter((_, i) => hits[i]! >= required).slice(0, MAX_CANDIDATES)
    if (candidates.length < options.limit && minimum < required) {
      for (let i = 0; i < rows.length && candidates.length < MAX_CANDIDATES; i++) {
        if (hits[i]! >= minimum && hits[i]! < required) candidates.push(rows[i]!)
      }
    }
  }
  if (candidates.length === 0) return []

  const floor =
    options.capThreshold === false ? options.threshold : Math.min(options.threshold, TEXT_THRESHOLD_CAP)
  const scored: Scored[] = []
  for (const row of candidates) {
    const entry = doc.verses[row]
    if (!entry) continue
    const result = scoreVerse(entry.t, query)
    if (!result || result.score < floor) continue
    result.row = row
    scored.push(result)
  }

  scored.sort((a, b) => b.score - a.score || a.row - b.row)

  const out: SearchResult[] = []
  for (const entry of scored) {
    if (out.length >= options.limit) break
    const verse = store.verseFromRow(doc, entry.row)
    if (!verse) continue
    out.push({
      verse,
      score: Math.round(entry.score),
      highlights: entry.highlights,
      matchedBy: 'text'
    })
  }
  return out
}

/* -------------------------------------------------------- passage search */

/** Content words past which a query is a passage rather than something a verse could hold. */
const PASSAGE_TERMS = 12
/** Words in each piece a passage is searched by, and how far apart the pieces start. */
const PASSAGE_WINDOW = 6
const PASSAGE_STEP = 2
/** Content words a piece needs to be worth a search: "in the name of the Lord" is not one. */
const PASSAGE_PIECE_TERMS = 3
/** How well a piece has to match: its words all there, and close together, or in order. */
const PASSAGE_FLOOR = 90

const contentTerms = (words: readonly string[]): number => {
  const seen = new Set<string>()
  for (const word of words) {
    const key = stem(word)
    if (key && !STOPS.has(key)) seen.add(key)
  }
  return seen.size
}

/** Whether `text` is long enough to be searched as a passage (passageSearch). */
export const isPassage = (text: string): boolean => parseQuery(text).terms.length > PASSAGE_TERMS

/**
 * A paragraph — a stretch of a sermon — searched a few words at a time.
 *
 * Word search asks one verse to carry most of the query's words, which no
 * verse can do for seventy words of preaching: a paragraph quoting John 3:16
 * word for word found nothing, and so did "the Lord is my shepherd, I shall
 * not want" said in the middle of a sentence. Searched in short overlapping
 * pieces, the quoted words are a piece of their own. Only strong matches
 * count, and a verse more of the pieces found ranks above one found once.
 */
export const passageSearch = (
  store: BibleStore,
  doc: LoadedBible,
  text: string,
  options: TextSearchOptions
): SearchResult[] => {
  const words: string[] = []
  scanTokens(text, (word) => {
    words.push(word)
  })
  const best = new Map<string, { result: SearchResult; pieces: number }>()
  const floor = Math.max(PASSAGE_FLOOR, Math.min(options.threshold, 100))
  for (let start = 0; start < words.length; start += PASSAGE_STEP) {
    const piece = words.slice(start, start + PASSAGE_WINDOW)
    if (contentTerms(piece) >= PASSAGE_PIECE_TERMS) {
      const found = textSearch(store, doc, piece.join(' '), { limit: options.limit, threshold: floor, capThreshold: false })
      for (const result of found) {
        const key = keyOf(result.verse)
        const was = best.get(key)
        if (!was) best.set(key, { result, pieces: 1 })
        else best.set(key, { result: result.score > was.result.score ? result : was.result, pieces: was.pieces + 1 })
      }
    }
    if (start + PASSAGE_WINDOW >= words.length) break
  }
  return [...best.values()]
    .sort((a, b) => b.result.score - a.result.score || b.pieces - a.pieces)
    .slice(0, options.limit)
    .map((entry) => entry.result)
}

/* ----------------------------------------------------- reference search */

/** Tier 1. Empty when the query is not a reference, or names nothing we hold. */
export const referenceResults = (
  store: BibleStore,
  translation: string,
  text: string,
  limit: number
): SearchResult[] => {
  const refs = searchedReferences(text)
  if (refs.length === 0) return []
  const out: SearchResult[] = []
  const seen = new Set<string>()
  for (const ref of refs.slice(0, 4)) {
    for (const verse of store.verses(translation, ref)) {
      if (out.length >= limit) break
      const key = `${verse.bookIndex}:${verse.chapter}:${verse.verse}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ verse, score: 100, highlights: [], matchedBy: 'reference' })
    }
    if (out.length >= limit) break
  }
  return out
}

/* ------------------------------------------------------ semantic bridge */

export interface Neighbour {
  row: number
  score: number
}

/**
 * Cosine similarity is not a confidence: a genuine paraphrase of a KJV verse
 * sits around 0.5, and a raw percentage would read as "50% sure" to an operator
 * about to put it on a screen. This curve maps the useful band onto the numbers
 * the Settings thresholds are written against — measured over the vendored KJV,
 * real paraphrases land in the seventies and above.
 *
 * It cannot separate a paraphrase from a sentence that merely borrows biblical
 * vocabulary ("please stand as we sing the next song" scores in the seventies
 * against Psalm 96:1), because no lexical model can. That is what the strict
 * word-overlap gate in the detection service is for; this number is only ever
 * half of the decision.
 */
export const semanticConfidence = (cosine: number): number =>
  Math.round(100 * Math.pow(clamp(cosine, 0, 1), 0.45))

/** Turn vector neighbours into results, highlighting the words they share. */
export const neighboursToResults = (
  store: BibleStore,
  doc: LoadedBible,
  text: string,
  neighbours: readonly Neighbour[],
  threshold: number,
  limit: number
): SearchResult[] => {
  const query = parseQuery(text)
  const out: SearchResult[] = []
  for (const hit of neighbours) {
    if (out.length >= limit) break
    const score = semanticConfidence(hit.score)
    if (score < threshold) continue
    const verse = store.verseFromRow(doc, hit.row)
    if (!verse) continue
    out.push({
      verse,
      score,
      highlights: highlightsFor(verse.text, query.terms),
      matchedBy: 'semantic'
    })
  }
  return out
}

/* ------------------------------------------------------------ the query */

export interface SearchDeps {
  ctx: ServiceContext
  store: BibleStore
}

export type SemanticFn = (
  text: string,
  translation: string,
  threshold: number,
  limit: number
) => Promise<SearchResult[]>

const DEFAULT_LIMIT = 25
const MAX_LIMIT = 200
/** Ceiling on the confidence required of the vector tier in "auto" mode. */
const SEMANTIC_AUTO_FLOOR = 60

const keyOf = (verse: Verse): string => `${verse.bookIndex}:${verse.chapter}:${verse.verse}`

/** Merge tiers, keeping the best score for any verse that appears twice. */
const merge = (into: SearchResult[], extra: SearchResult[], limit: number): SearchResult[] => {
  const byVerse = new Map<string, SearchResult>()
  for (const result of [...into, ...extra]) {
    const key = keyOf(result.verse)
    const existing = byVerse.get(key)
    if (!existing || result.score > existing.score) byVerse.set(key, result)
  }
  return [...byVerse.values()].sort((a, b) => b.score - a.score).slice(0, limit)
}

/**
 * The whole search pipeline. Reference first because it is exact and instant,
 * then text, then vectors when the operator asked for them or the words alone
 * did not find enough.
 */
export async function runSearch(
  deps: SearchDeps,
  q: SearchQuery,
  semantic: SemanticFn
): Promise<SearchResult[]> {
  const text = (q?.text ?? '').trim()
  if (!text) return []

  const limit = clamp(Math.trunc(q.limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, 1, MAX_LIMIT)
  const threshold = clamp(Math.trunc(q.threshold ?? 0), 0, 100)
  const translation = deps.store.resolve(q.translation)
  if (!translation) return []

  const references = referenceResults(deps.store, translation, text, limit)
  if (references.length > 0) return references

  const mode = q.mode ?? 'auto'
  const doc = await deps.store.load(translation)
  if (!doc) return []

  /*
   * The word search runs in every mode, including 'ai'.
   *
   * It used to be skipped for 'ai', which made Cloud strictly worse than Local
   * at the thing lexical search is best at: rare, literal terms. Searching a
   * name like "Jethro" found nine verses on Local and nothing on Cloud,
   * because the semantic tier blurs exactly the proper nouns a word index
   * nails. Nobody expects the smarter setting to find less.
   *
   * The scale worry that motivated skipping it is handled by the threshold:
   * a full phrase match scores 100 and anything weaker is scaled by coverage,
   * so the operator's confidence bar still applies. Semantic hits are merged
   * on top rather than replacing these.
   */
  let results: SearchResult[] = textSearch(deps.store, doc, text, {
    limit,
    threshold,
    // In 'ai' the operator's number is a confidence bar and applies in full,
    // so a weak word overlap cannot sneak past it. A literal hit on a rare
    // term still scores 100 and clears any bar, which is the point.
    capThreshold: mode !== 'ai'
  })
  // A stretch of a sermon, which no single verse carries: see passageSearch.
  if (results.length === 0 && isPassage(text)) results = passageSearch(deps.store, doc, text, { limit, threshold })

  const settings = deps.ctx.settings().bible
  const semanticAllowed = settings.paraphrase.enabled !== false
  const thin = results.length < Math.max(3, Math.ceil(limit / 4))
  const wantSemantic = mode === 'ai' || (mode === 'auto' && thin && semanticAllowed)

  if (wantSemantic) {
    // In "auto" the words already failed, so a suggestion the operator can see
    // and judge beats an empty panel; "ai" is a deliberate choice and gets the
    // threshold exactly as asked.
    const floor = mode === 'ai' ? threshold : Math.min(threshold, SEMANTIC_AUTO_FLOOR)
    try {
      // The local index is lexical. It is excellent at near-quotations and
      // poor at real paraphrase, so it is used as a RECALL pass here: pull a
      // wide, low-threshold candidate set and let the online re-rank decide.
      const found = await semantic(text, translation, 0, Math.max(limit, 40))
      if (found.length) {
        const ranked = await rerankParaphrase({ ctx: deps.ctx }, text, found, clamp(floor, 0, 100))
        // null means the re-rank could not run; fall back to the local scores.
        results = merge(results, ranked ?? found.filter((h) => h.score >= floor), limit)
      }
    } catch {
      /* the vector tier is an enhancement; never fail the search over it */
    }
  }

  if (results.length === 0 && mode === 'ai' && !indexReady(translation)) {
    // Nothing cleared the bar and the semantic index is still warming during
    // the first seconds after launch. Widen to a zero-threshold word search
    // rather than show an empty panel for a reason that is about start-up
    // timing, not about the query. Once the index is ready, "nothing matched"
    // is the honest answer and the results above stand as they are.
    results = textSearch(deps.store, doc, text, { limit, threshold: 0 })
  }

  return results.slice(0, limit)
}
