/**
 * Repairing a book name the recogniser got wrong.
 *
 * The risk runs both ways and the tests have to hold both ends: a reference
 * said clearly must survive being misheard, and ordinary preaching must never
 * be turned into scripture. The second matters more — with Auto live on, a
 * false repair puts the wrong passage in front of the congregation.
 */
import { describe, expect, it } from 'vitest'
import { heardKey, repairHeardBooks } from '../../src/main/services/transcription/books-heard'
import { parseReferences } from '../../src/main/services/bible/parser'

/** What the detector ends up with: repaired, then parsed. */
const refs = (text: string): string[] =>
  parseReferences(repairHeardBooks(text)).map((r) =>
    `${r.book} ${r.chapter}:${r.verse}${r.endVerse ? `-${r.endVerse}` : ''}`
  )

describe('the consonant skeleton', () => {
  it('ignores the vowels a PA system swallows', () => {
    expect(heardKey('Chronicles')).toBe(heardKey('Kronikles'))
    expect(heardKey('Revelation')).toBe(heardKey('Revolution'))
    expect(heardKey('Philippians')).toBe(heardKey('Filipinos'))
  })

  it('keeps genuinely different books apart', () => {
    expect(heardKey('Romans')).not.toBe(heardKey('Revelation'))
    expect(heardKey('James')).not.toBe(heardKey('John'))
  })
})

describe('a misheard book in front of a reference', () => {
  const cases: Array<[string, string]> = [
    ['first Kronikus 1 verse 1', '1 Chronicles 1:1'],
    ['Revolution 10 verse 2', 'Revelation 10:2'],
    ['turn to Filipinos 4 13', 'Philippians 4:13'],
    ['second Kronikus 7 14', '2 Chronicles 7:14'],
    ['Do Toronomy 6 5', 'Deuteronomy 6:5'],
    ['Zeffaniah 3 17', 'Zephaniah 3:17'],
    ['first Thessalonions 5 16', '1 Thessalonians 5:16']
  ]
  for (const [said, want] of cases) {
    it(`recovers ${JSON.stringify(said)}`, () => {
      expect(refs(said)).toContain(want)
    })
  }
})

describe('ordinary preaching', () => {
  /*
   * Every one of these has a number straight after it, which is the only
   * position the repair even looks at. None may become scripture.
   */
  const innocent = [
    'let us 1 more time',
    'welcome 2 the house of God',
    'chapter 3 was the reading',
    'thank you 4 coming today',
    'we have 5 minutes left',
    'the offering 2 weeks ago',
    'building 4 the future',
    'that was 3 years back',
    'give me 2 minutes',
    'about 40 people came',
    'this morning 9 o clock',
    'our church 12 years old',
    'good news 4 everyone',
    'brothers and sisters 2 things',
    'today 3 people were baptised',
    'forty 2 days',
    'people 7 of them',
    'the number 8 bus'
  ]
  for (const said of innocent) {
    it(`leaves ${JSON.stringify(said)} alone`, () => {
      expect(refs(said)).toEqual([])
    })
  }
})

describe('a name the parser already knows', () => {
  it('leaves the words around it alone', () => {
    // The pair is only tried when the single word finds nothing, or "turn to
    // Filipinos" loses its "to".
    expect(repairHeardBooks('turn to Filipinos 4 13')).toBe('turn to Philippians 4 13')
  })

  it('is never rewritten', () => {
    expect(repairHeardBooks('Genesis 1 verse 1')).toBe('Genesis 1 verse 1')
    expect(repairHeardBooks('2 Timothy 3 16')).toBe('2 Timothy 3 16')
    expect(refs('Genesis 1 verse 1')).toContain('Genesis 1:1')
  })

  it('does not touch a book that is nowhere near a number', () => {
    const said = 'the Kronikus of the kings were read aloud'
    expect(repairHeardBooks(said)).toBe(said)
  })
})
