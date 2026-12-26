/**
 * The number of a book is not the verse of the chapter named before it.
 *
 * "Romans 8, 2 Corinthians 5" put Romans 8:2 on the screens, and "Psalm 23, 1
 * Peter 5:7" Psalm 23:1, in every language: a list of passages is how a
 * preacher, a reader and an order of service all give them.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { detectionsOf } from './detector-harness'
import { formatRef, parseReferences } from '../../src/main/services/bible/parser'
import { heardInEnglish, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { plainStops, spaced } from '../../src/shared/words'

afterAll(() => setHeardLanguage('en'))

/** What a line raises, a chapter alone marked as held for the operator. */
const raised = (text: string, language = 'en'): string[] => {
  setHeardLanguage(language)
  const read = language === 'en' ? text : spaced(plainStops(heardInEnglish(text)))
  return detectionsOf((d, wait) => {
    d.onProvisionalLine(read)
    wait(900)
    d.onFinalLine(read)
    wait(3000)
  })
    .map((d) => (d.chapterOpening ? `${d.ref.replace(/:1$/, '')} held` : d.ref))
    .sort()
}

const LISTS: Array<[string, string, string[]]> = [
  ['en', 'Romans 8, 2 Corinthians 5', ['2 Corinthians 5 held', 'Romans 8 held']],
  ['en', 'Romans 8 2 Corinthians 5', ['2 Corinthians 5 held', 'Romans 8 held']],
  ['en', 'Romans 8 1 Corinthians 13', ['1 Corinthians 13 held', 'Romans 8 held']],
  ['en', 'Romans eight, two Corinthians five', ['2 Corinthians 5 held', 'Romans 8 held']],
  ['en', 'John 3, 1 John 4', ['1 John 4 held', 'John 3 held']],
  ['en', '1 Corinthians chapter 9, 1 Corinthians chapter 9', ['1 Corinthians 9 held']],
  ['en', 'let us read Romans 8, 1 Corinthians 13 and Galatians 5', ['1 Corinthians 13 held', 'Galatians 5 held', 'Romans 8 held']],
  ['en', 'Psalm 23, 1 Peter 5:7', ['1 Peter 5:7']],
  ['es', 'Juan 3, 1 Juan 4', ['1 John 4 held', 'John 3 held']],
  ['pt', 'Romanos 8, 2 Coríntios 5', ['2 Corinthians 5 held', 'Romans 8 held']],
  ['fr', '1 Corinthiens chapitre 9, 1 Corinthiens chapitre 9', ['1 Corinthians 9 held']],
  ['de', 'Römer 8, 2. Korinther 5', ['2 Corinthians 5 held', 'Romans 8 held']],
  ['ru', 'Римлянам 8, 2 Коринфянам 5', ['2 Corinthians 5 held', 'Romans 8 held']]
]

describe('a book’s number after a chapter', () => {
  it.each(LISTS)('%s: %s', (language, text, wanted) => {
    expect(raised(text, language)).toEqual(wanted)
  })

  it('is still the verse before a person, or on its own', () => {
    expect(raised('Acts 3, 1 Peter and John went up together')).toEqual(['Acts 3:1'])
    expect(raised('John 3, 1 says there was a man of the Pharisees')).toEqual(['John 3:1'])
    expect(raised('John 3 16')).toEqual(['John 3:16'])
  })

  it('is read right by the parser on its own, as a search is', () => {
    expect(parseReferences('Romans 8 1 Corinthians 13').map(formatRef)).toEqual(['Romans 8', '1 Corinthians 13'])
    expect(parseReferences('Romans 8, 2 Corinthians 5').map(formatRef)).toEqual(['Romans 8', '2 Corinthians 5'])
  })
})
