/**
 * Bibles in other languages divide some books their own way, and a reference
 * said in a Russian church is to the Russian Bible: its 118th psalm has 176
 * verses, and the King James's 29. The counts of the Bible in use are the ones
 * references are read against.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { BOOKS, KJV_BOOKS, kjvVerseCount, setNumbering, verseCount } from '../../src/main/services/bible/books'
import { buildDocument } from '../../src/main/services/bible/kjv'
import { formatRef, parseReferences, parseTypedReference } from '../../src/main/services/bible/parser'
import { referencesInEnglish } from '../../src/main/services/bible/spoken'
import { hydrate } from '../../src/main/services/bible/store'

const PSALMS = 19
const JOEL = 29

/** A whole Bible with its own counts where `own` has them ("19:118"). */
const bible = (language: string, own: Record<string, number>, chapters: Record<number, number> = {}): unknown => {
  const verses: Array<{ b: number; c: number; v: number; t: string }> = []
  for (const book of KJV_BOOKS) {
    for (let c = 1; c <= (chapters[book.index] ?? book.chapters); c++) {
      const count = own[`${book.index}:${c}`] ?? book.verseCounts[c - 1] ?? 21
      for (let v = 1; v <= count; v++) verses.push({ b: book.index, c, v, t: `${c}:${v}` })
    }
  }
  return { translation: { id: 'OWN', name: 'Own', language, license: 'public-domain' }, books: [], verses }
}
const RUSSIAN = { [`${PSALMS}:118`]: 176, [`${PSALMS}:119`]: 7, [`${PSALMS}:22`]: 6, [`${PSALMS}:138`]: 24, [`${JOEL}:3`]: 21 }

const heard = (text: string): string => parseReferences(referencesInEnglish(text, 'ru')).map((r) => `${formatRef(r)}${r.pastTheEnd ? ' past the end' : ''}`).join(', ')

afterEach(() => setNumbering(null))

describe('a Bible’s own chapters and verses', () => {
  it('are the ones references are read against', () => {
    expect(heard('Псалом 118, стих 105')).toBe('Psalms 118:29 past the end')
    setNumbering(hydrate(bible('ru', RUSSIAN), 'OWN', 0, 1)!.books)
    expect(heard('Псалом 118, стих 105')).toBe('Psalms 118:105')
    expect(heard('Псалом сто восемнадцатый, стих сто пятый')).toBe('Psalms 118:105')
    expect(heard('Псалом 138, стих 14')).toBe('Psalms 138:14')
    expect(heard('Псалом 22')).toBe('Psalms 22')
    expect(parseReferences('Psalms 22')[0]!.endVerse).toBe(6)
    expect(parseTypedReference('Псалом 118:105').map(formatRef)).toEqual(['Psalms 118:105'])
    expect(verseCount(PSALMS, 118)).toBe(176)
    expect(kjvVerseCount(PSALMS, 118)).toBe(29)
  })

  it('go back to the King James’s', () => {
    setNumbering(hydrate(bible('ru', RUSSIAN), 'OWN', 0, 1)!.books)
    setNumbering(null)
    expect(BOOKS.map((b) => b.verseCounts)).toEqual(KJV_BOOKS.map((b) => b.verseCounts))
    expect(BOOKS.map((b) => b.chapters)).toEqual(KJV_BOOKS.map((b) => b.chapters))
  })

  it('may be a chapter more', () => {
    const doc = hydrate(bible('de', { [`${JOEL}:3`]: 5 }, { [JOEL]: 4 }), 'OWN', 0, 1)!
    expect(doc.byIndex.get(JOEL)).toMatchObject({ chapters: 4, verseCounts: [20, 32, 5, 21] })
    setNumbering(doc.books)
    expect(parseTypedReference('Joel 4:2').map(formatRef)).toEqual(['Joel 4:2'])
  })

  it('are not taken from an English Bible, which leaves verses out and keeps their numbers', () => {
    const doc = hydrate(bible('en', { '45:16': 23 }), 'OWN', 0, 1)!
    expect(doc.byIndex.get(45)!.verseCounts[15]).toBe(27)
  })

  it('are not taken from a book that is not all there', () => {
    const verses = Array.from({ length: 5 }, (_, i) => ({ b: 43, c: 1, v: i + 1, t: 'x' }))
    const doc = hydrate({ translation: { id: 'OWN', name: 'Own', language: 'ru', license: 'public-domain' }, books: [], verses }, 'OWN', 0, 1)!
    expect(doc.byIndex.get(43)!.chapters).toBe(21)
  })

  it('keep the fourth chapter of Joel when a Bible is installed', () => {
    const rows = [{ b: JOEL, c: 4, v: 2, t: 'x' }, { b: JOEL, c: 5, v: 1, t: 'x' }]
    const doc = buildDocument('OWN', rows, { language: 'de' } as never)
    expect(doc.verses.map((v) => `${v.b}:${v.c}`)).toEqual([`${JOEL}:4`])
  })
})
