/**
 * A reference written in English is read the same with the app in any language:
 * typed in the search and the chapter browser, on a slide and in a script.
 *
 * Found by running the app specs in a marked language (26 Dec 2026): in all
 * sixteen, "John 3:16 and Romans 8:28" gave Romans alone, "Romans 8:1 to 4" its
 * first verse, and a script's "John 3:16" was no scripture. The rule that keeps
 * "le 3 mars" from Leviticus had taken John, Acts and Jude for abbreviations.
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setLanguage } from '../../src/shared/i18n'
import { parseReferences, parseTypedReference, searchedReferences, writtenReferences } from '../../src/main/services/bible/parser'
import { setHeardLanguage } from '../../src/main/services/bible/spoken'

const LINES = [
  'John 3:16',
  '1 John 4:8',
  'Psalm 23',
  'Jude 24',
  'Mark 5:1-9',
  'Job 3:1',
  'Numbers 6:24',
  'Song of Songs 2:1',
  'Acts 2:38, 39',
  'Romans 8:1 to 4',
  'Matthew 5:3 through 12',
  'Genesis 1:1 to 2:3',
  'John 3:16; Romans 8:28',
  'John 3:16 and Romans 8:28',
  'Isaiah 40:31 & John 14:6',
  'Look at John 3:16, then Romans 8:28, and John 3:16 again.'
]
const LANGUAGES = ['es', 'pt', 'fr', 'de', 'it', 'nl', 'pl', 'ro', 'ru', 'ko', 'zh', 'ja', 'vi', 'id', 'tl', 'sw']

const said = (refs: ReturnType<typeof parseReferences>): string[] =>
  refs.map((r) => `${r.book} ${r.chapter}:${r.verse}-${r.endChapter ?? r.chapter}:${r.endVerse ?? r.verse}`)

afterAll(() => {
  setLanguage('en', {})
  setHeardLanguage('en')
})

describe('a reference in English', () => {
  const wanted = LINES.map((line) => said(parseReferences(line)))

  describe.each(LANGUAGES)('with the app in %s', (code) => {
    beforeAll(() => {
      setLanguage(code, JSON.parse(readFileSync(`resources/locales/${code}.json`, 'utf8')))
      setHeardLanguage(code)
    })

    it.each([
      ['searched for', searchedReferences],
      ['typed', parseTypedReference],
      ['on a slide', writtenReferences]
    ])('%s', (_, read) => {
      expect(LINES.map((line) => [line, said(read(line))])).toEqual(LINES.map((line, i) => [line, wanted[i]]))
    })
  })
})
