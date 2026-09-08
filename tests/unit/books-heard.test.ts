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
import { findBook } from '../../src/main/services/bible/books'
import { normaliseForDetection } from '../../src/main/services/transcription/detect'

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

describe('the books too short to have a skeleton', () => {
  /*
   * Isaiah reduces to `is`, John to `jn`, Luke to `lk`, and Job, Joel, Jude
   * and Ruth are no longer either. Every one of them used to be left out of
   * the table for being under three consonants, so no mishearing of the
   * most-read books in the canon could be repaired at all.
   */
  it('repairs a short book heard with something stuck on the end', () => {
    // Said twice in one recorded service, and detected neither time.
    expect(refs('isaac 49 verse 11 we are going to read')).toContain('Isaiah 49:11')
  })

  it('still refuses a word that is merely near one', () => {
    /*
     * Two consonants are near everything, so nearness is not what is asked
     * for: the heard word has to begin with the book and add no more than one
     * consonant. "Jonathan" reduces to `jntn` against John's `jn` — it starts
     * with it and is two longer, which is a different word rather than a
     * mishearing.
     */
    expect(repairHeardBooks('jonathan 3 verse 16')).toBe('jonathan 3 verse 16')
    expect(repairHeardBooks('isaacs 49 verse 11')).toBe('isaacs 49 verse 11')
    // And nothing at all without the cue, however close it lands.
    expect(repairHeardBooks('isaac 49 11')).toBe('isaac 49 11')
  })
})

describe('one edit, and only when a citation was said aloud', () => {
  it('repairs a book one consonant out', () => {
    // Both from the same morning: the reading, and the reference for it.
    expect(refs('zacchaeus chapter 4 verse 7')).toContain('Zechariah 4:7')
    expect(refs('but God is bigger. Zacharias 4 verse 7 says')).toContain('Zechariah 4:7')
  })

  it('will not do it for a number alone', () => {
    /*
     * The two inventions this cost when the cue was not required, over twelve
     * recorded services. Both were licensed by `ORDINAL`, which cannot tell
     * the English pronoun "I" from the Roman numeral.
     */
    expect(repairHeardBooks('of us, I think about 11 day says')).toBe('of us, I think about 11 day says')
    expect(repairHeardBooks('I was the first son of 15 And I')).toBe('I was the first son of 15 And I')
  })

  it('never repairs the cue word itself', () => {
    /*
     * "chapter" is one edit from Peter once the vowels are gone, and it stands
     * exactly where a book stands: "zacchaeus chapter 4" came back as
     * "zacchaeus Peter 4".
     */
    expect(repairHeardBooks('zacchaeus chapter 4 verse 7')).not.toContain('Peter')
    expect(repairHeardBooks('the verse 4 says')).toBe('the verse 4 says')
  })
})

/**
 * "Hebrew" without its s, which is how the recogniser writes it.
 *
 * A teaching service said "Hebrew 4 12" and "Hebrew 4:12" and neither reached
 * a book: `hebr` was already an alias and `hebrew` — one letter longer — was
 * not, because it is also a word of its own.
 */
describe('the book the recogniser spells as the language', () => {
  it('reads Hebrew with a chapter and verse as Hebrews', () => {
    expect(findBook('hebrew')?.name).toBe('Hebrews')
  })

  it.each([
    'the Hebrew people were slaves in Egypt',
    'he spoke in Hebrew and Greek',
    'the Hebrew children in the fiery furnace'
  ])('leaves the language and the people alone: %s', (line) => {
    expect(parseReferences(normaliseForDetection(line))).toHaveLength(0)
  })
})
