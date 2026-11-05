import { describe, expect, it } from 'vitest'
import { formatRef, parseReferences, parseTypedReference } from '../../src/main/services/bible/parser'
import { withBookName } from '../../src/renderer/src/store'

const typed = (text: string): string[] => parseTypedReference(text).map(formatRef)

/*
 * The chapter browser would not open a book unless its name was typed in full
 * (user, Nov 2026): "Songs" was not the Song of Solomon and "ez" not Ezra.
 */
describe('parseTypedReference', () => {
  it('reads an alias that is also a word when it is all that was typed', () => {
    expect(typed('Songs 2')).toEqual(['Song of Solomon 2'])
    expect(typed('songs 2:4')).toEqual(['Song of Solomon 2:4'])
    expect(typed('song 1')).toEqual(['Song of Solomon 1'])
  })

  it('reads the start of a name as the first book it starts', () => {
    expect(typed('ez 3')).toEqual(['Ezra 3'])
    expect(typed('ezek 37:1-14')).toEqual(['Ezekiel 37:1-14'])
    expect(typed('deu 6:4')).toEqual(['Deuteronomy 6:4'])
    expect(typed('phili 4:13')).toEqual(['Philippians 4:13'])
    expect(typed('1 jo 4:8')).toEqual(['1 John 4:8'])
    expect(typed('lam 3:22')).toEqual(['Lamentations 3:22'])
  })

  it('reads whatever parseReferences reads the same way', () => {
    for (const text of ['John 3:16', 'Rom 8:1-4', 'Psalm 23', '2 Tim 3:16', 'Jude 9']) {
      expect(typed(text), text).toEqual(parseReferences(text).map(formatRef))
    }
  })

  it('does not guess a book from one letter or from a word that starts none', () => {
    expect(typed('j 3')).toEqual([])
    expect(typed('hello 3')).toEqual([])
    expect(typed('')).toEqual([])
  })

  it('leaves heard text to the strict parser', () => {
    // A sentence still needs the colon: this is what keeps "that song 2" off the screens.
    expect(parseReferences('we sang songs 2 times')).toEqual([])
    // Detection reads speech with parseReferences, where an alias that is also a word needs "chapter" or a colon.
    expect(parseReferences('song 2')).toEqual([])
    expect(parseReferences('song chapter 2').map(formatRef)).toEqual(['Song of Solomon 2'])
    expect(parseReferences('we ru 1 mile every morning')).toEqual([])
    expect(typed('we ru 1 mile every morning')).toEqual([])
  })

  it('marks only a book read from a short form, so a name the parser knows is kept as typed', () => {
    expect(parseTypedReference('ez 3')[0].shortForm).toBe(true)
    expect(parseTypedReference('Songs 2')[0].shortForm).toBe(true)
    expect(parseTypedReference('Psalm 23')[0].shortForm).toBeUndefined()
    expect(parseTypedReference('John 3:16')[0].shortForm).toBeUndefined()
  })
})

describe('withBookName', () => {
  it('writes the book out and keeps the chapter and verse as typed', () => {
    expect(withBookName('ez 3', 'Ezra')).toBe('Ezra 3')
    expect(withBookName('songs 2:4', 'Song of Solomon')).toBe('Song of Solomon 2:4')
    expect(withBookName('1 jo 4:8', '1 John')).toBe('1 John 4:8')
    expect(withBookName('Ezra', 'Ezra')).toBe('Ezra')
  })
})
