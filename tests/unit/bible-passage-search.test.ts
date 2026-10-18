/**
 * Word search over a stretch of a sermon, and the word index built ahead of
 * the first search.
 *
 * "Search Bible for this" on a transcript line hands the search a whole
 * paragraph, about seventy words of preaching. Word search asks one verse to
 * carry most of a query's words, which no verse can do for a paragraph, so a
 * verse quoted word for word inside one was never found (passageSearch).
 *
 * The verses here are made up: the search does not care what it reads.
 */
import { describe, expect, it } from 'vitest'
import type { Verse } from '../../src/shared/types'
import type { BibleStore, LoadedBible } from '../../src/main/services/bible/store'
import type { ServiceContext } from '../../src/main/context'
import {
  dropTextIndex,
  isPassage,
  passageSearch,
  runSearch,
  textSearch,
  warmTextIndex
} from '../../src/main/services/bible/search'

const ROWS = [
  'Brannoc lit seven lanterns along the quiet harbour wall',
  'Every marrow orchard blossoms when the copper frost wanders northward',
  'Velmira gathered her nets and sang beneath the amber cliffs',
  'The copper kettle whistled while lanterns flickered over the orchard',
  'Tarrow mended the broken gate before the grey morning came',
  'Friends remind one another each morning that important work seems heavy',
  'Nobody feels ready for difficult changes beyond measure',
  'Everything we gather together is something worth keeping',
  'Because how we want about it matters'
]

const PARAGRAPH =
  'so friends this morning I want to remind you of something important because every marrow orchard ' +
  'blossoms when the copper frost wanders northward and that changes everything about how we gather ' +
  'together on difficult mornings when nobody feels ready and the work seems heavy beyond measure'

const docOf = (id: string, texts: readonly string[]): LoadedBible =>
  ({
    id,
    token: 1,
    verses: texts.map((t, i) => ({ b: 1, c: 1, v: i + 1, t })),
    books: [],
    byIndex: new Map(),
    chapters: new Map(),
    bytes: 0
  }) as unknown as LoadedBible

const storeOf = (doc: LoadedBible): BibleStore =>
  ({
    resolve: () => doc.id,
    verses: () => [],
    load: async () => doc,
    verseFromRow: (d: LoadedBible, row: number): Verse | null => {
      const entry = d.verses[row]
      return entry
        ? {
            ref: `Testbook ${entry.c}:${entry.v}`,
            bookIndex: entry.b,
            book: 'Testbook',
            chapter: entry.c,
            verse: entry.v,
            text: entry.t,
            translation: d.id
          }
        : null
    }
  }) as unknown as BibleStore

const ctx = {
  settings: () => ({ bible: { paraphrase: { enabled: false, mode: 'offline' } } })
} as unknown as ServiceContext

describe('a paragraph searched for the verse quoted in it', () => {
  const doc = docOf('PASSAGE', ROWS)
  const store = storeOf(doc)

  it('is a passage, and finds nothing searched whole', () => {
    expect(isPassage(PARAGRAPH)).toBe(true)
    expect(isPassage('marrow orchard blossoms')).toBe(false)
    expect(textSearch(store, doc, PARAGRAPH, { limit: 10, threshold: 80 })).toEqual([])
  })

  it('finds the quoted verse a few words at a time', () => {
    const found = passageSearch(store, doc, PARAGRAPH, { limit: 10, threshold: 80 })
    expect(found[0]?.verse.verse).toBe(2)
    // Only strong matches count: verses that share a word or two stay out.
    expect(found.map((r) => r.verse.verse)).toEqual([2])
  })

  it('is what an Offline search of the paragraph returns', async () => {
    const found = await runSearch({ ctx, store }, { text: PARAGRAPH, translation: doc.id, mode: 'text', threshold: 80 }, async () => [])
    expect(found[0]?.verse.verse).toBe(2)
  })

  it('leaves a short search as it was', async () => {
    const found = await runSearch({ ctx, store }, { text: 'copper kettle', translation: doc.id, mode: 'text', threshold: 80 }, async () => [])
    expect(found[0]?.verse.verse).toBe(4)
  })
})

describe('the word index built ahead of the first search', () => {
  // More rows than one slice, so the build yields at least twice.
  const many = Array.from({ length: 4_500 }, (_, i) => `tallow${i % 37} wick${i % 53} ember${i}`)

  it('finds what an index built on the spot finds', async () => {
    const warm = docOf('WARMED', many)
    const cold = docOf('COLD', many)
    await warmTextIndex(warm)
    for (const query of ['tallow3 wick7', 'ember4321', 'wick52']) {
      const a = textSearch(storeOf(warm), warm, query, { limit: 25, threshold: 0 }).map((r) => r.verse.verse)
      const b = textSearch(storeOf(cold), cold, query, { limit: 25, threshold: 0 }).map((r) => r.verse.verse)
      expect(a).toEqual(b)
      expect(a.length).toBeGreaterThan(0)
    }
    dropTextIndex('WARMED')
    dropTextIndex('COLD')
  })

  it('gives way to a search that needs the index first', async () => {
    const doc = docOf('RACED', many)
    const warming = warmTextIndex(doc)
    // Built at once by the search; the warm-up then finds it there and stops.
    expect(textSearch(storeOf(doc), doc, 'ember12', { limit: 5, threshold: 0 })[0]?.verse.verse).toBe(13)
    await warming
    expect(textSearch(storeOf(doc), doc, 'ember12', { limit: 5, threshold: 0 })[0]?.verse.verse).toBe(13)
    dropTextIndex('RACED')
  })

  it('stops when the translation is dropped part-way', async () => {
    const doc = docOf('DROPPED', many)
    const warming = warmTextIndex(doc)
    dropTextIndex('DROPPED')
    await warming
    // Nothing half-built was kept: a search builds the whole index again.
    expect(textSearch(storeOf(doc), doc, 'ember4499', { limit: 5, threshold: 0 })[0]?.verse.verse).toBe(4_500)
    dropTextIndex('DROPPED')
  })
})
