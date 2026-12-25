/**
 * The free translations' files, as their sources write them. Revelation was
 * lost from every one of them ("Revelation of John"), and the verses past the
 * King James count from the ones that divide chapters elsewhere.
 */
import { describe, expect, it } from 'vitest'
import { buildDocument, rowsFromUnknown } from '../../src/main/services/bible/kjv'

const file = (name: string, verses: string[], extra: object = {}): unknown => ({
  books: [{ name, ...extra, chapters: [{ chapter: 1, verses: verses.map((text, i) => ({ verse: i + 1, text })) }] }]
})

describe('a free translation’s file', () => {
  it('has Revelation, whichever way it is named', () => {
    for (const name of ['Revelation', 'Revelation of John', 'The Revelation of St. John', 'Apocalypse of John']) {
      expect(rowsFromUnknown(file(name, ['a'])).map((r) => r.b), name).toEqual([66])
    }
    expect(rowsFromUnknown(file('John', ['a']))[0].b).toBe(43)
  })

  it('goes by the book’s number where its name is not known', () => {
    expect(rowsFromUnknown(file('Книга без имени', ['a'], { nr: 45 }))[0].b).toBe(45)
    expect(rowsFromUnknown(file('Книга без имени', ['a']))).toEqual([])
    expect(rowsFromUnknown(file('Книга без имени', ['a'], { nr: 80 }))).toEqual([])
  })

  it('reads without the marks that are not the text', () => {
    const text = (t: string): string => rowsFromUnknown(file('Genesis', [t]))[0].t
    expect(text('und sprach: (H30:2) Dies ist')).toBe('und sprach: Dies ist')
    expect(text('(G13-12) Tutti i santi')).toBe('Tutti i santi')
    expect(text('<FO>Ewe Bethlehemu<Fo> katika')).toBe('Ewe Bethlehemu katika')
    expect(text('耶和華 是我的牧者，我必不 致缺乏')).toBe('耶和華是我的牧者，我必不致缺乏')
    // The honorific space of the Union Version, and the spaces Japanese and Korean are read by.
    expect(text('「 神爱世人')).toBe('「 神爱世人')
    expect(text('ダビデのうた ヱホバは我が牧者なり われ')).toBe('ダビデのうた ヱホバは我が牧者なり われ')
    expect(text('다윗의 시 여호와는')).toBe('다윗의 시 여호와는')
    expect(text('see (1:2) and <3 of them')).toBe('see (1:2) and <3 of them')
  })

  it('keeps the verses of a chapter that runs past the King James, and no stray ones', () => {
    // Genesis 1 has 31 in the King James.
    const run = rowsFromUnknown(file('Genesis', Array.from({ length: 33 }, (_, i) => `v${i + 1}`)))
    expect(buildDocument('X', run, { name: 'X' }).verses).toHaveLength(33)
    const stray = [...run.slice(0, 31), { b: 1, c: 1, v: 40, t: 'x' }, { b: 1, c: 51, v: 1, t: 'x' }]
    expect(buildDocument('X', stray, { name: 'X' }).verses).toHaveLength(31)
  })
})
