import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { APP_LANGUAGES } from '../../src/shared/i18n'
import { sectionInEnglish } from '../../src/shared/section-names'
// @ts-expect-error a script, not typed
import { check, texts } from '../../scripts/locales.mjs'

const codes = APP_LANGUAGES.map((l) => l.value as string).filter((code) => code !== 'en')
const read = (code: string): Record<string, string | Record<string, string>> => JSON.parse(readFileSync(`resources/locales/${code}.json`, 'utf8'))
const { found, problems, kept } = texts()

describe('the texts in the source', () => {
  it('are plain, and read as they are shown', () => {
    expect(problems).toEqual([])
    expect(kept).toEqual([])
  })
})

describe.each(codes)('the app in %s', (code) => {
  it('has every text, with the same fill-ins and the plurals the language needs', () => {
    const { missing, wrong } = check(code, read(code), found)
    expect(missing).toEqual([])
    expect(wrong).toEqual([])
  })

  it('reads the names it gives a song’s sections', () => {
    const words = read(code)
    for (const [key, name] of [['Chorus', 'Chorus'], ['Verse##song', 'Verse'], ['Bridge', 'Bridge']]) {
      // "Refrain" is read as a chorus wherever the names are English.
      if (words[key] !== 'Refrain') expect(sectionInEnglish(`[${words[key]} 1]`), String(words[key])).toBe(`[${name} 1]`)
    }
  })
})
