/**
 * The vendored KJV, and the pure helpers the search tiers are built from.
 *
 * The full search path needs a loaded BibleStore, so it is covered end-to-end
 * through the `bible:search` IPC handler in tests/e2e/03-bible.spec.ts. What
 * belongs here is everything that can be checked without booting Electron.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { BibleDocument } from '../../src/shared/types'
import { highlightsFor, stem, stemTokens, tokensOf } from '../../src/main/services/bible/search'

const KJV_PATH = resolve(__dirname, '../../resources/bibles/KJV.json')

let doc: BibleDocument

beforeAll(() => {
  doc = JSON.parse(readFileSync(KJV_PATH, 'utf8')) as BibleDocument
})

describe('the vendored KJV', () => {
  it('has the full canon', () => {
    expect(doc.verses).toHaveLength(31_102)
    expect(doc.books).toHaveLength(66)
    expect(doc.books[0].name).toBe('Genesis')
    expect(doc.books.at(-1)?.name).toBe('Revelation')
  })

  it('is the real translation, not the offline fallback', () => {
    expect((doc.translation as { partial?: boolean }).partial).not.toBe(true)
    expect(doc.translation.id).toBe('KJV')
  })

  const find = (b: number, c: number, v: number): string =>
    doc.verses.find((x) => x.b === b && x.c === c && x.v === v)?.t ?? ''

  it('carries accurate text across the canon', () => {
    expect(find(1, 1, 1)).toMatch(/^In the beginning God created the heaven and the earth\.$/)
    expect(find(19, 23, 1)).toMatch(/^The LORD is my shepherd/)
    expect(find(23, 40, 31)).toMatch(/they that wait upon the LORD/)
    expect(find(43, 3, 16)).toMatch(/^For God so loved the world/)
    expect(find(45, 8, 28)).toMatch(/all things work together for good/)
    expect(find(50, 4, 13)).toMatch(/^I can do all things through Christ/)
    expect(find(66, 22, 21)).toMatch(/grace of our Lord Jesus Christ/)
  })

  it('has the right shape in the long chapters', () => {
    expect(doc.verses.filter((v) => v.b === 19 && v.c === 119)).toHaveLength(176)
    expect(doc.verses.filter((v) => v.b === 19)).toHaveLength(2461) // Psalms
  })

  it('leaves no book or chapter empty', () => {
    for (const book of doc.books) {
      const rows = doc.verses.filter((v) => v.b === book.index)
      expect(rows.length, `${book.name} has no verses`).toBeGreaterThan(0)
      expect(book.verseCounts.length, `${book.name} chapter count`).toBe(book.chapters)
    }
  })

  it('has no empty verse text', () => {
    expect(doc.verses.filter((v) => !v.t.trim())).toHaveLength(0)
  })
})

describe('tokenising', () => {
  it('splits on punctuation and reports offsets', () => {
    const tokens = tokensOf('In the beginning, God created.')
    expect(tokens.map((t) => t.word)).toEqual(['in', 'the', 'beginning', 'god', 'created'])
    const beginning = tokens[2]
    expect('In the beginning, God created.'.slice(beginning.start, beginning.end)).toBe('beginning')
  })

  it('handles the KJV apostrophe forms', () => {
    expect(tokensOf("'Twas grace that taught").map((t) => t.word)).toContain('grace')
  })
})

describe('stemming', () => {
  it('folds common inflections together', () => {
    expect(stem('loved')).toBe(stem('love'))
    expect(stem('beginnings')).toBe(stem('beginning'))
  })

  it('leaves short words alone', () => {
    expect(stem('god')).toBe('god')
    expect(stem('the')).toBe('the')
  })

  it('stems a whole phrase', () => {
    expect(stemTokens('loving kindness')).toHaveLength(2)
  })
})

describe('highlightsFor', () => {
  const text = 'In the beginning God created the heaven and the earth.'

  it('marks every occurrence of a term', () => {
    const ranges = highlightsFor(text, ['the'])
    expect(ranges.length).toBeGreaterThanOrEqual(3)
    for (const [a, b] of ranges) {
      expect(text.slice(a, b).toLowerCase()).toBe('the')
    }
  })

  it('produces ranges inside the string, in order, non-overlapping', () => {
    const ranges = highlightsFor(text, ['beginning', 'earth'])
    expect(ranges.length).toBeGreaterThan(0)
    let last = -1
    for (const [a, b] of ranges) {
      expect(a).toBeGreaterThanOrEqual(0)
      expect(b).toBeLessThanOrEqual(text.length)
      expect(b).toBeGreaterThan(a)
      expect(a).toBeGreaterThanOrEqual(last)
      last = b
    }
  })

  it('returns nothing when no term matches', () => {
    expect(highlightsFor(text, ['quarterly'])).toHaveLength(0)
  })

  it('matches inflected forms once the query is stemmed', () => {
    // highlightsFor takes stemmed terms, the way the query parser hands them over.
    const ranges = highlightsFor('And God created great whales', stemTokens('creating'))
    expect(ranges.length).toBeGreaterThan(0)
    expect('And God created great whales'.slice(ranges[0][0], ranges[0][1])).toBe('created')
  })

  it('ignores raw, unstemmed terms — that is the caller contract', () => {
    expect(highlightsFor('And God created great whales', ['creating'])).toHaveLength(0)
  })
})
