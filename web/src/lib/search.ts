/**
 * Site search: folding, matching, ranking and snippets.
 *
 * Pure functions over the flat index in lib/search-index.ts. The docs page
 * takes its heading ids from here too, so a search result and the heading it
 * links to can never disagree about the slug.
 *
 * Matching is by word prefix: every word typed has to begin a word somewhere
 * in the entry (its title, its crumb or its text), in any order. Case, accents
 * and apostrophes are ignored, so "genese" finds "Genèse" and "websters" finds
 * "Webster’s". A word is a run of letters and digits, so "3:16" is two words.
 */

export type SearchKind = 'page' | 'doc' | 'section' | 'faq' | 'feature'

export interface SearchEntry {
  kind: SearchKind
  /** What the result is called: a page, a doc, a section heading, a question. */
  title: string
  /** Where it sits, e.g. "Screens and outputs / Props and messages". */
  crumb: string
  /** The body the snippet is cut from, whitespace collapsed. */
  text: string
  href: string
}

/** A run of text, marked when it matched the query. */
export interface Segment {
  text: string
  hit: boolean
}

export interface SearchResult {
  entry: SearchEntry
  score: number
  title: Segment[]
  snippet: Segment[]
}

/** An entry with its fields folded once, so a keystroke only scans. */
export interface Prepared {
  entry: SearchEntry
  title: string
  crumb: string
  text: string
}

/* ----------------------------------------------------------------- folding */

const MARKS = /\p{M}/gu
const WORD_CHAR = /[\p{L}\p{N}]/u
const NOT_WORD = /[^\p{L}\p{N}]+/u
const APOSTROPHES = new Set(["'", '’', '‘', 'ʼ'])
const ASCII = /^[\u0000-\u007f]*$/

/** One character, lower-cased with its accents and apostrophes removed. */
function foldChar(ch: string): string {
  if (APOSTROPHES.has(ch)) return ''
  if (ch.charCodeAt(0) < 128) return ch.toLowerCase()
  return ch.normalize('NFKD').replace(MARKS, '').toLowerCase()
}

/** Lower case, no accents, no apostrophes: the form everything is compared in. */
export function fold(s: string): string {
  if (ASCII.test(s)) return s.toLowerCase().replace(/'/g, '')
  let out = ''
  for (const ch of s) out += foldChar(ch)
  return out
}

/**
 * The folded string, with where each of its characters came from.
 *
 * Folding changes lengths ("ﬁ" is two letters, an apostrophe is none), so a
 * match found in the folded text is mapped back through `start` and `end` to
 * highlight the original characters.
 */
function foldMapped(s: string): { text: string; start: number[]; end: number[] } {
  let text = ''
  const start: number[] = []
  const end: number[] = []
  let i = 0
  for (const ch of s) {
    const f = foldChar(ch)
    for (let k = 0; k < f.length; k++) {
      start.push(i)
      end.push(i + ch.length)
    }
    text += f
    i += ch.length
  }
  return { text, start, end }
}

/** The words of a query, folded, each once, at most ten. */
export function tokenize(query: string): string[] {
  return [...new Set(fold(query).split(NOT_WORD).filter(Boolean))].slice(0, 10)
}

const isWordChar = (ch: string | undefined): boolean => ch !== undefined && WORD_CHAR.test(ch)

/** Every place `token` begins a word in `hay`, up to `max`. */
function wordStarts(hay: string, token: string, max: number): number[] {
  const out: number[] = []
  let from = 0
  while (out.length < max) {
    const at = hay.indexOf(token, from)
    if (at < 0) break
    if (at === 0 || !isWordChar(hay[at - 1])) out.push(at)
    from = at + 1
  }
  return out
}

/* -------------------------------------------------------------------- ids */

/** A URL-safe id from a heading: "Props and messages" → "props-and-messages". */
export function slug(s: string): string {
  return fold(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * The anchor id of each section heading in a doc, in order.
 *
 * A slug of the heading, with -2, -3… on a repeat so two sections can never
 * share an anchor. The docs page and the index both call this.
 */
export function sectionIds(sections: ReadonlyArray<{ h: string }>): string[] {
  const seen = new Map<string, number>()
  return sections.map(({ h }) => {
    const base = slug(h) || 'section'
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return n === 1 ? base : `${base}-${n}`
  })
}

/** The anchor id of an FAQ entry, for links that open its answer. */
export const faqId = (question: string): string => `faq-${slug(question)}`

/* ---------------------------------------------------------------- ranking */

export function prepare(entries: readonly SearchEntry[]): Prepared[] {
  return entries.map((entry) => ({
    entry,
    title: fold(entry.title),
    crumb: fold(entry.crumb),
    text: fold(entry.text)
  }))
}

/** Breaks ties between otherwise equal matches: a page, then a doc, and so on. */
const KIND_WEIGHT: Record<SearchKind, number> = { page: 5, doc: 4, section: 3, faq: 2, feature: 1 }

/**
 * Scores one entry, or returns -1 when a word is missing from it.
 *
 * Title words are worth 1000 each and nothing else can add up to 1000, so an
 * entry with more of the query in its title always ranks above one with less,
 * whatever its body says. Within a tier: the whole query in the title, the
 * title starting with it, whole words over prefixes, the crumb, then how often
 * the words appear in the body.
 */
function score(p: Prepared, tokens: string[], phrase: string): number {
  let titleHits = 0
  let wholeWords = 0
  let crumbHits = 0
  let body = 0
  for (const t of tokens) {
    const inTitle = wordStarts(p.title, t, 8)
    const inCrumb = wordStarts(p.crumb, t, 1).length > 0
    const inText = wordStarts(p.text, t, 5).length
    if (inTitle.length === 0 && !inCrumb && inText === 0) return -1
    if (inTitle.length > 0) {
      titleHits++
      if (inTitle.some((at) => !isWordChar(p.title[at + t.length]))) wholeWords++
    }
    if (inCrumb) crumbHits++
    body += inText
  }

  let total = titleHits * 1000 + wholeWords * 20 + crumbHits * 10 + body + KIND_WEIGHT[p.entry.kind]
  if (titleHits === tokens.length) {
    const title = p.title.split(NOT_WORD).filter(Boolean).join(' ')
    if (title === phrase) total += 300
    else if (title.startsWith(phrase)) total += 200
    else if (title.includes(phrase)) total += 100
    if (title.startsWith(tokens[0])) total += 50
  }
  if (tokens.length > 1 && p.text.includes(phrase)) total += 30
  return total
}

/**
 * The best matches for a query, best first.
 *
 * Every word must match somewhere in the entry. Ties keep index order, which
 * is sidebar order for the docs.
 */
export function search(index: readonly Prepared[], query: string, limit = 25): SearchResult[] {
  const tokens = tokenize(query)
  if (tokens.length === 0) return []
  const phrase = tokens.join(' ')

  const hits: Array<{ p: Prepared; score: number; order: number }> = []
  index.forEach((p, order) => {
    const s = score(p, tokens, phrase)
    if (s >= 0) hits.push({ p, score: s, order })
  })
  hits.sort((a, b) => b.score - a.score || a.order - b.order)

  return hits.slice(0, limit).map(({ p, score: s }) => ({
    entry: p.entry,
    score: s,
    title: highlight(p.entry.title, tokens),
    snippet: snippet(p.entry.text, tokens)
  }))
}

/* --------------------------------------------------------------- snippets */

/** Original-string ranges where each token begins a word, up to `max` per token. */
function hitRanges(
  folded: ReturnType<typeof foldMapped>,
  tokens: string[],
  max: number
): Array<{ from: number; to: number; token: number }> {
  const out: Array<{ from: number; to: number; token: number }> = []
  tokens.forEach((t, token) => {
    for (const at of wordStarts(folded.text, t, max)) {
      out.push({ from: folded.start[at], to: folded.end[at + t.length - 1], token })
    }
  })
  return out.sort((a, b) => a.from - b.from || b.to - a.to)
}

/** Cuts `text[from, to)` into plain and marked runs. `ranges` may overlap. */
function segments(text: string, ranges: Array<{ from: number; to: number }>, from: number, to: number): Segment[] {
  const out: Segment[] = []
  let at = from
  for (const r of ranges) {
    const a = Math.max(r.from, at)
    const b = Math.min(r.to, to)
    if (b <= a) continue
    if (a > at) out.push({ text: text.slice(at, a), hit: false })
    out.push({ text: text.slice(a, b), hit: true })
    at = b
  }
  if (at < to) out.push({ text: text.slice(at, to), hit: false })
  return out
}

/** The whole of `text`, with every word the query begins marked. */
export function highlight(text: string, tokens: string[]): Segment[] {
  if (tokens.length === 0) return [{ text, hit: false }]
  return segments(text, hitRanges(foldMapped(text), tokens, 50), 0, text.length)
}

/** Characters shown before the first match, so it reads in context. */
const LEAD = 40

/**
 * About `width` characters of `text` around the densest cluster of matches.
 *
 * The window starts a little before the match that has the most different
 * query words after it, cut at word boundaries, with an ellipsis where text
 * was left out. With no match in the body, it is the opening of the text.
 */
export function snippet(text: string, tokens: string[], width = 160): Segment[] {
  if (!text) return []
  const hits = tokens.length ? hitRanges(foldMapped(text), tokens, 50) : []

  let from = 0
  if (hits.length > 0) {
    let best = 0
    let bestCount = 0
    for (let i = 0; i < hits.length; i++) {
      const seen = new Set<number>()
      for (let j = i; j < hits.length && hits[j].from < hits[i].from + width - LEAD; j++) seen.add(hits[j].token)
      if (seen.size > bestCount) {
        bestCount = seen.size
        best = i
      }
    }
    const anchor = hits[best].from
    from = Math.max(0, anchor - LEAD)
    if (from > 0) {
      // Start on a word, but never after the match itself.
      const space = text.indexOf(' ', from)
      from = space >= 0 && space < anchor ? space + 1 : from
    }
  }

  let to = Math.min(text.length, from + width)
  if (to < text.length) {
    const space = text.lastIndexOf(' ', to)
    if (space > from) to = space
  }

  const out = segments(text, hits, from, to)
  if (from > 0) out.unshift({ text: '…', hit: false })
  if (to < text.length) out.push({ text: '…', hit: false })
  return out
}
