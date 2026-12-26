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
    'the number 8 bus',
    // 13 Sep (verse audit, 8 Dec night): "Look at" is a pair one edit from Luke; Isaiah 59:20 was being read.
    'Look at 15 verse 20',
    'Look at 15 versus Twenty fifteen of verse twenty'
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

/**
 * The tie an ordinal looks like it settles, and must not.
 *
 * "2nd Thibauti chapter 3 verse 16 to 17" is 2 Timothy and comes to nothing:
 * `tpt` is one edit from Timothy and one edit from Obadiah, and two candidates
 * is a refusal. Letting the "2nd" pick Timothy — the only one of the pair that
 * is ever a second — recovers that line and 283 others: of the 12,526 words in
 * the KJV that many are one edit from two books an ordinal separates, and they
 * are words a preacher says every week.
 */
describe('a tie an ordinal does not settle', () => {
  it('refuses the tie however the reference is announced', () => {
    expect(repairHeardBooks('2nd Thibauti chapter 3 verse 16 to 17')).toBe(
      '2nd Thibauti chapter 3 verse 16 to 17'
    )
    expect(repairHeardBooks('Thibauti chapter 3 verse 16 to 17')).toBe(
      'Thibauti chapter 3 verse 16 to 17'
    )
  })

  it.each([
    'the second thing chapter 2 verse 4 shows us',
    'the first thing chapter 1 verse 1 tells us',
    'the first mother chapter 1 verse 2',
    'and the second only chapter 2 verse 8',
    'chapter 2 and 3 verse 4 he read'
  ])('leaves the enumeration a sermon is made of: %s', (said) => {
    // Every one of these named a book once the ordinal was allowed to choose:
    // 2 Timothy 2:4, 1 Timothy 1:1, 1 Peter 1:2, 2 Samuel 2:8, 2 Timothy 3:4.
    expect(refs(said)).toEqual([])
  })

  it('still repairs a book that wins outright', () => {
    // "Obadaya" names Obadiah on its own, ordinal or no ordinal.
    expect(repairHeardBooks('2nd Obadaya chapter 1 verse 3')).toBe('2nd Obadiah chapter 1 verse 3')
  })
})

/**
 * Psalms, which the recogniser does not write at all.
 *
 * The word is destroyed and the numbers survive: across the two services one
 * of the eighteen psalms read reached the screens. Nothing phonetic recovers
 * it, because "some" and "Sam" both reduce to two consonants.
 */
describe('the psalm nobody can hear', () => {
  it.each([
    ['some 119 verse 105', 'Psalms 119:105'],
    ['Sam 24 verse 3 to 4', 'Psalms 24:3-4'],
    ['reading from the Sami 115 verse 1', 'Psalms 115:1']
  ])('reads %s as a psalm', (said, want) => {
    expect(refs(said)).toContain(want)
  })

  /*
   * "Some" is ordinary English and this is the whole risk of the table, so
   * the citation has to be given in full before it fires.
   */
  it.each([
    'some of us have seen this',
    'I want to say something about verse 5',
    'there were some 20 verses in that chapter',
    'some 20 people came to the front'
  ])('leaves ordinary speech alone: %s', (said) => {
    expect(refs(said).filter((r) => r.startsWith('Psalm'))).toEqual([])
  })

  it('leaves the abbreviation the parser already reads', () => {
    // "1 Sam 24" is 1 Samuel, and a psalm is never numbered.
    expect(refs('1 Sam 24 verse 3')).toContain('1 Samuel 24:3')
  })
})

/**
 * "versus" is what the recogniser writes when a preacher says "verses", and
 * `canonicaliseRefs` reads it as one. This does not.
 *
 * It gains nothing by doing so — the detector runs this over the normalised
 * line as well, where "zacchaeus 4 versus 7" is already "zacchaeus 4:7" and
 * the colon licenses the repair. What accepting it here adds is the raw line,
 * and the raw line is where a score lives.
 */
describe('the verse cue spelled as the Latin', () => {
  it.each([
    'the match ended 3 versus 1 to them',
    'Nigeria beat them 3 versus 2 in Lagos',
    'flesh versus 5 kinds of spirit',
    'zacchaeus 4 versus 7'
  ])('names no book from: %s', (said) => {
    expect(repairHeardBooks(said)).toBe(said)
  })

  it('still finds the book once the numbers are a citation', () => {
    // Which is the form this is handed inside the detector.
    expect(repairHeardBooks(normaliseForDetection('zacchaeus 4 versus 7'))).toContain('Zechariah')
  })
})

describe('a clock time', () => {
  /*
   * A time carries a colon, and a colon licenses the looser repairs. On the
   * 27 Sep announcements "the men will be meeting at 8:30 p.m. as well to
   * 9:30 p.m." became "as Philemon 9:30", and Philemon 1:9 went up.
   */
  const times = [
    'Tuesday, the men will be meeting at 8:30 p.m. as well to 9:30 p.m. and on Thursday, the prayer.',
    'the women will be meeting at 8.30 p.m. as well to 9.30 p.m.',
    'we meet as well to 9:30 pm',
    'the service runs as well to 11:45 a.m.',
    'prayer starts about 6:00 o clock'
  ]
  for (const said of times) {
    it(`is not a chapter and verse: ${JSON.stringify(said)}`, () => {
      expect(refs(said)).toEqual([])
    })
  }

  it('still leaves a citation said with its colon to be repaired', () => {
    expect(refs('turn to Filipinos 4:13')).toContain('Philippians 4:13')
  })
})

describe('an everyday word that shares only its consonants with a book', () => {
  /*
   * By consonants alone one common word in four was a book before a number:
   * "costs 25" was Exodus 25 and "at about 2:30" Obadiah 1:2. The first seven
   * are what recorded services said, and the book each was turned into.
   */
  it.each([
    'Especially verse 3, three and four',
    'out of darkness. Seven verse 14 he brought them out',
    'and all that dwell therein verse 2 it says',
    'now go into verse 4 of that chapter',
    'so we skip verse 1 to 2',
    'the people on the land was 776,000',
    'I saw fifteen verse 14, he said',
    'the ticket costs 25 euros',
    'we start at about 2:30',
    'I turn 45 this year',
    'he runs 10 kilometers',
    'on March 23 we meet',
    'would 8:30 be better for you'
  ])('is left as it is: %s', (said) => {
    expect(repairHeardBooks(said)).toBe(said)
  })

  it('and what does sound like one is still repaired', () => {
    expect(repairHeardBooks('in Kronikus chapter 7 verse 14')).toContain('Chronicles')
    expect(repairHeardBooks('self examination. Lamente 3:4, they say')).toContain('Lamentations 3:4')
    expect(repairHeardBooks('Filipinos 4:13')).toContain('Philippians')
  })
})
