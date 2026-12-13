import { describe, expect, it } from 'vitest'
import { formatRef, normaliseNumberWords, parseReferences } from '../../src/main/services/bible/parser'
import { canonicaliseRefs } from '../../src/main/services/transcription/detect'

const first = (text: string): ReturnType<typeof parseReferences>[number] | undefined => parseReferences(text)[0]

describe('normaliseNumberWords', () => {
  it('folds simple number words to digits', () => {
    expect(normaliseNumberWords('chapter three')).toContain('3')
    expect(normaliseNumberWords('verse sixteen')).toContain('16')
  })

  it('handles compound numbers', () => {
    expect(normaliseNumberWords('verse twenty eight')).toContain('28')
    expect(normaliseNumberWords('one hundred and nineteen')).toContain('119')
  })

  // See tests/unit/ordinal-is-not-a-verse.test.ts.
  it('folds an ordinal only where it is marked as a number or finishes one', () => {
    expect(normaliseNumberWords('Jeremiah 33 first three')).toBe('Jeremiah 33 first 3')
    expect(normaliseNumberWords('twenty first verse')).toBe('21 verse')
    expect(formatRef(first('Jeremiah 33 first time')!)).toBe('Jeremiah 33')
    expect(first('Romans 8 twenty eighth')).toMatchObject({ book: 'Romans', chapter: 8, verse: 28 })
    expect(first('first John four eight')).toMatchObject({ book: '1 John', chapter: 4, verse: 8 })
  })
})

describe('parseReferences — written forms', () => {
  const cases: Array<[string, { book: string; chapter: number; verse?: number; endVerse?: number }]> = [
    ['John 3:16', { book: 'John', chapter: 3, verse: 16 }],
    ['Jn 3:16', { book: 'John', chapter: 3, verse: 16 }],
    ['John 3', { book: 'John', chapter: 3 }],
    ['Romans 8:1-4', { book: 'Romans', chapter: 8, verse: 1, endVerse: 4 }],
    ['Rom 8:1–4', { book: 'Romans', chapter: 8, verse: 1, endVerse: 4 }],
    ['1 Cor 13:4-7', { book: '1 Corinthians', chapter: 13, verse: 4, endVerse: 7 }],
    ['I Corinthians 13:4', { book: '1 Corinthians', chapter: 13, verse: 4 }],
    ['Psalm 23', { book: 'Psalms', chapter: 23 }],
    ['Ps 23:1', { book: 'Psalms', chapter: 23, verse: 1 }],
    ['Matt 5:3-12', { book: 'Matthew', chapter: 5, verse: 3, endVerse: 12 }],
    ['Philippians 4:13', { book: 'Philippians', chapter: 4, verse: 13 }],
    ['Rev 21:4', { book: 'Revelation', chapter: 21, verse: 4 }]
  ]

  for (const [text, expected] of cases) {
    it(`parses "${text}"`, () => {
      expect(first(text)).toMatchObject(expected)
    })
  }
})

describe('parseReferences — spoken forms', () => {
  const cases: Array<[string, { book: string; chapter: number; verse?: number }]> = [
    ['Romans chapter 8 verse 28', { book: 'Romans', chapter: 8, verse: 28 }],
    ['John chapter three verse sixteen', { book: 'John', chapter: 3, verse: 16 }],
    ['second Timothy three sixteen', { book: '2 Timothy', chapter: 3, verse: 16 }],
    ['first John four eight', { book: '1 John', chapter: 4, verse: 8 }],
    ['Psalm one hundred and nineteen', { book: 'Psalms', chapter: 119 }]
  ]

  for (const [text, expected] of cases) {
    it(`parses "${text}"`, () => {
      expect(first(text), `nothing parsed from "${text}"`).toMatchObject(expected)
    })
  }
})

describe('parseReferences — inside a sentence', () => {
  it('finds a reference among ordinary preaching', () => {
    const ref = first('Turn with me this morning to Romans chapter eight verse twenty eight.')
    expect(ref).toMatchObject({ book: 'Romans', chapter: 8, verse: 28 })
  })

  it('finds several references in one utterance', () => {
    const refs = parseReferences('Look at John 3:16 and then Romans 8:28.')
    expect(refs.length).toBeGreaterThanOrEqual(2)
  })
})

describe('parseReferences — must not fire on ordinary speech', () => {
  const negatives = [
    'let us pray together this morning',
    'the offering will be taken now',
    'good morning church, welcome',
    'we have three announcements today',
    'turn to your neighbour and say hello',
    'I was twenty eight when I came to faith'
  ]

  for (const text of negatives) {
    it(`ignores "${text}"`, () => {
      expect(parseReferences(text)).toHaveLength(0)
    })
  }
})

describe('parseReferences — validation', () => {
  it('clamps or rejects an out-of-range chapter', () => {
    // Jude has one chapter; asking for 9 must not yield chapter 9.
    const ref = first('Jude 9')
    if (ref) expect(ref.chapter).toBe(1)
  })

  it('rejects a nonexistent book', () => {
    expect(parseReferences('Hezekiah 4:12')).toHaveLength(0)
  })

  it('marks a verse past the end of its chapter instead of passing it off as the last', () => {
    // "Psalms 107 107" is how the recogniser wrote a preacher turning to Psalm
    // 107. Clamped, it is 107:43; the detector has to be able to tell that
    // from a 107:43 somebody said.
    const past = first('Psalms 107:107')
    expect(past?.verse).toBe(43)
    expect(past?.pastTheEnd).toBe(true)
    expect(first('Psalms 107:43')?.pastTheEnd).toBeUndefined()
  })
})

describe('formatRef', () => {
  it('renders a single verse', () => {
    expect(formatRef({ book: 'John', bookIndex: 43, chapter: 3, verse: 16 })).toBe('John 3:16')
  })

  it('renders a range', () => {
    expect(formatRef({ book: 'Romans', bookIndex: 45, chapter: 8, verse: 1, endVerse: 4 })).toBe('Romans 8:1-4')
  })
})

describe('citation forms that put the wrong verse on screen', () => {
  /*
   * A one-chapter book has two citation forms and both are ordinary. "Jude 3"
   * names a verse, and so does "Jude 1:9" — the second is how cross-references
   * and most study bibles print it. The parser handled the first and read the
   * second as chapter 1, dropping the verse: an operator asking for Jude 9 was
   * shown Jude 1.
   */
  it('reads N:M in a single-chapter book as chapter 1, verse M', () => {
    for (const [text, book, verse] of [
      ['Jude 1:9', 'Jude', 9],
      ['Obadiah 1:12', 'Obadiah', 12],
      ['Philemon 1:6', 'Philemon', 6],
      ['2 John 1:4', '2 John', 4],
      ['3 John 1:5', '3 John', 5]
    ] as const) {
      const [ref] = parseReferences(text)
      expect(ref, text).toBeTruthy()
      expect(ref!.book, text).toBe(book)
      expect(ref!.chapter, text).toBe(1)
      expect(ref!.verse, text).toBe(verse)
    }
  })

  it('still reads a bare number in a single-chapter book as the verse', () => {
    for (const [text, verse] of [
      ['Jude 3', 3],
      ['Philemon 6', 6],
      ['3 John 4', 4]
    ] as const) {
      const [ref] = parseReferences(text)
      expect(ref, text).toBeTruthy()
      expect(ref!.chapter, text).toBe(1)
      expect(ref!.verse, text).toBe(verse)
    }
  })
})

describe('book names that are also ordinary English words', () => {
  /*
   * "is", "am", "so" and "no" are book abbreviations and everyday words.
   * Requiring an explicit chapter:verse was not enough, because ordinary
   * sentences contain those too — each of these put a wrong verse in front of
   * the congregation when Auto live was on.
   */
  it('does not mint a reference out of plain speech', () => {
    for (const line of [
      'that is chapter 3 of the story',
      'the pay rise is 5:1 against',
      'am chapter 4 of my life',
      'so chapter 2 was harder',
      'we met at 5:30 and left at 6:15',
      'the score was 3:2',
      'I am 40 years old and I still remember it.',
      'So 3 things happened that morning.',
      'It is 5 past ten already.'
    ]) {
      expect(parseReferences(line).map(formatRef), line).toEqual([])
    }
  })

  it('still reads them when they are written as a name', () => {
    expect(parseReferences('Is 5:1').map(formatRef)).toEqual(['Isaiah 5:1'])
    expect(parseReferences('Am 4:1').map(formatRef)).toEqual(['Amos 4:1'])
    expect(parseReferences('Song 3:1').map(formatRef)).toEqual(['Song of Solomon 3:1'])
  })

  it('never blocks a book whose name is not an English word', () => {
    for (const [text, expected] of [
      ['John 3:16', 'John 3:16'],
      ['Isaiah 5:1', 'Isaiah 5:1'],
      ['Amos 4:1', 'Amos 4:1'],
      ['Ge 1:1', 'Genesis 1:1'],
      ['Ru 1:16', 'Ruth 1:16'],
      ['Ac 2:38', 'Acts 2:38']
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual([expected])
    }
  })
})

/*
 * The detector reads whole paragraphs, so a chapter at the end of one sentence
 * and a count at the start of the next reach the parser as one string.
 */
describe('a full stop between a chapter and a number', () => {
  it('is not the colon of a verse when a sentence carries on from the number', () => {
    expect(parseReferences('he spoke about this in Genesis 3. 16 people were there that evening.').map(formatRef)).toEqual([
      'Genesis 3'
    ])
  })

  it('still is when the number stands alone, or opens a capitalised sentence', () => {
    for (const [text, expected] of [
      ['Judges 4. 1. 1. 1.', 'Judges 4:1'],
      ['Romans 8. 28', 'Romans 8:28'],
      ['John 3.16', 'John 3:16'],
      ['John 3. 16 For God so loved the world', 'John 3:16']
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual([expected])
    }
  })

  /*
   * s08 at 23:00: "in Luke. chapter 17 from verse 11 to 19. Chapter 17 verse
   * 11 to 19." The range's end read "19. 17" as chapter 19 verse 17, and Luke
   * 17:11-19:17 went on the screens.
   */
  it('does not end a range in the next sentence’s chapter', () => {
    expect(parseReferences('in Luke. 17:11-19. 17:11-19. Is this a story of 10 lepers').map(formatRef)).toEqual(['Luke 17:11-19'])
    expect(parseReferences('Luke 17:11-19. 18 people came back').map(formatRef)).toEqual(['Luke 17:11-19'])
    // Written as a range across chapters, it still is one.
    expect(parseReferences('Genesis 1:1-2:3').map(formatRef)).toEqual(['Genesis 1:1-2:3'])
    // s13: a range's end is not a chapter the book does not have ("24. Nine…" in Mark, which has 16).
    expect(parseReferences('Mark 9:23-24. Nine twenty three to twenty four').map(formatRef)).toEqual(['Mark 9:23-24'])
    expect(parseReferences('Mark 9:23-24. Twenty three').map(formatRef)).toEqual(['Mark 9:23-24'])
    // s14: "Mark chapter 11. Chapter 11, verse 22" — the second 11 opens a reference of its own.
    expect(parseReferences('Mark 11. 11:22, very quickly').map(formatRef)).toEqual(['Mark 11:22'])
    // A piece the engine settled cut right after the next sentence's chapter: nothing after it to tell by.
    expect(parseReferences('in Luke. 17:11-19. 17').map(formatRef)).toEqual(['Luke 17:11-19'])
    expect(parseReferences('Luke 17:11-19. 18').map(formatRef)).toEqual(['Luke 17:11-19'])
  })
})

/*
 * 30 Aug: "Psalm 127 verses 3 to the end" went up as 127:3 alone, and the
 * reading's last two verses were past the end of the passage.
 */
describe('a range to the end of the chapter', () => {
  it('reads "to the end", "to the end of the chapter" and "to the last verse"', () => {
    for (const [text, expected] of [
      ['Psalm 127 Verses 3 to the end very quickly.', ['Psalms 127:3-5']],
      ['Psalm 127:3 to the end of the chapter', ['Psalms 127:3-5']],
      ['Psalm 127 verse 3 to the end of chapter', ['Psalms 127:3-5']],
      ['Romans 8:28 till the end', ['Romans 8:28-39']],
      ['Romans 8:28 through the last verse', ['Romans 8:28-39']],
      ['Psalm 127 verse 3, to the end.', ['Psalms 127:3-5']],
      // The last verse to the end is the last verse.
      ['Psalm 127:5 to the end', ['Psalms 127:5']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('and as the detector hands it over: "chapter 8 from verse 28 to the end"', () => {
    expect(parseReferences(canonicaliseRefs('Romans chapter 8 from verse 28 to the end')).map(formatRef)).toEqual(['Romans 8:28-39'])
    expect(parseReferences(canonicaliseRefs('Psalm 127 Verses 3 to the end very quickly.')).map(formatRef)).toEqual(['Psalms 127:3-5'])
  })

  it('leaves "to the end" that is not the range alone', () => {
    expect(parseReferences('Psalm 127:3 to the endless praise').map(formatRef)).toEqual(['Psalms 127:3'])
    expect(parseReferences('Psalm 127:3 to the Ephesians').map(formatRef)).toEqual(['Psalms 127:3'])
  })
})

/*
 * s01, 2 October: "Exodus 33, verse 12 to verse 14", settled by NVIDIA as
 * "Exodus 33, verse 12. to verse 14." The range stopped at 12, or with the
 * comma the verse went too and the whole chapter came back.
 */
describe('a range whose end is given with "verse"', () => {
  it('reads "to verse", "through verse", "till verse" and "until verse" as its end', () => {
    for (const [text, expected] of [
      ['Exodus 33:12 to verse 14', ['Exodus 33:12-14']],
      ['Exodus 33 verse 12 through verse 14', ['Exodus 33:12-14']],
      ['Exodus 33 verse 12 thru verses 14', ['Exodus 33:12-14']],
      ['Exodus 33:12 till verse 14', ['Exodus 33:12-14']],
      ['Exodus 33:12 until verse 14', ['Exodus 33:12-14']],
      ['Exodus 33 verse 12 to 14', ['Exodus 33:12-14']],
      ['Jude 3 to verse 5', ['Jude 3-5']],
      ['Psalm 103 verse 1 to verse 2 and 3', ['Psalms 103:1-3']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('across the full stop or comma the recogniser put where the speaker paused', () => {
    for (const [text, expected] of [
      ['Exodus 33:12. to verse 14.', ['Exodus 33:12-14']],
      ['Exercise. Exodus 33:12. To verse 14 I read in the NLT', ['Exodus 33:12-14']],
      ['Exodus 33:12, to verse 14', ['Exodus 33:12-14']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('takes the number after "verse" as a verse, never a chapter', () => {
    expect(parseReferences('Genesis 1:1 to verse 2:3').map(formatRef)).toEqual(['Genesis 1:1-2'])
  })

  it('leaves alone what is not the end of the range', () => {
    for (const [text, expected] of [
      // A verse before the start ends nothing.
      ['Exodus 33:12 to verse 3', ['Exodus 33:12']],
      // A sentence that goes on to a verse is not a range.
      ['John 3:16. Turn to verse 18', ['John 3:16']],
      // "till" and "until" only with the word.
      ['John 3:16 until 18 people came', ['John 3:16']],
      ['John 3:16 till 18', ['John 3:16']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('into a later chapter, said aloud', () => {
    // A passage read a verse at a time is followed into the next chapter (8 Dec), so it has to be heard as one.
    for (const [text, expected] of [
      ['Genesis 1 verse 1 to chapter 2 verse 3', ['Genesis 1:1-2:3']],
      ['Genesis chapter 1 verse 26 to 2 verse 3', ['Genesis 1:26-2:3']],
      ['Genesis 1 verse 1 to chapter 2', ['Genesis 1:1-2:25']],
      ['Psalm 146 verse 10 to Psalm 147 verse 2', ['Psalms 146:10-147:2']],
      ['Matthew 5 verse 1 to Matthew 7 verse 29', ['Matthew 5:1-7:29']],
      ['Romans 8:28 to Romans 8:39', ['Romans 8:28-39']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('does not run a range far into the book on a number the next sentence began with', () => {
    for (const [text, expected] of [
      // The recogniser dropped the full stop: "to 18. Verse 17 says".
      ['John 3 verse 16 to 18 verse 17 says', ['John 3:16-18']],
      // Two references a preacher spans with "to" are two references.
      ['John 3:16 to John 14:6 Jesus tells us', ['John 3:16', 'John 14:6']],
      ['Genesis 1:1 and Genesis 2:3', ['Genesis 1:1', 'Genesis 2:3']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })
})

describe('a comma between the chapter and "verse"', () => {
  it('keeps the verse', () => {
    for (const [text, expected] of [
      ['Exodus 33, verse 12.', ['Exodus 33:12']],
      ['Exodus 33, verse 12 to verse 14.', ['Exodus 33:12-14']],
      ['Exodus 33, verses 12 to 14.', ['Exodus 33:12-14']],
      ['Exodus chapter 33, verse 12', ['Exodus 33:12']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('still reads the chapter when no verse follows', () => {
    for (const [text, expected] of [
      ['Romans 8, verses are numbered', ['Romans 8']],
      ['Psalm 23, and the Lord is my shepherd', ['Psalms 23']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })
})

describe('two verses joined by "and"', () => {
  /*
   * On 27 Sep "Psalm 103 verse 1 and 2" went up as the pair from the unsettled
   * words and fell back to 103:1 when they settled.
   */
  it('reads the next verse as the pair', () => {
    for (const [text, expected] of [
      ['Psalm 103 verse 1 and 2.', ['Psalms 103:1-2']],
      ['Psalm 103 verse one and two', ['Psalms 103:1-2']],
      ['It is written in Ephesians chapter 4 verse 31 and 32. Again', ['Ephesians 4:31-32']],
      ['Psalm 103 verse 1 and 2 and 3', ['Psalms 103:1-3']],
      ['Jude 3 and 4', ['Jude 3-4']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('reads a later verse as a verse of its own, as after a comma', () => {
    expect(parseReferences('Matthew 5:14 and 16').map(formatRef)).toEqual(['Matthew 5:14', 'Matthew 5:16'])
  })

  /*
   * s14, 2 October: "Psalm 1338 888" after "Psalm chapter 138 verse 8" was
   * read as Psalm 133 and went up over the verse. Four digits are no chapter,
   * and the front three of them are not one either.
   */
  /* s08, 2 October: "1:8" after "Psalm 118." is the chapter's digits garbled, not Psalm 1:8, which does not exist. */
  it('does not re-read a reference said again that the book does not have', () => {
    expect(parseReferences('Psalm 118. 1:8 verses 10 to 12.').map(formatRef)).toEqual(['Psalms 118:1'])
    expect(parseReferences('Mark 11. 11:22').map(formatRef)).toEqual(['Mark 11:22'])
  })

  it('reads nothing out of the front of a longer number', () => {
    expect(parseReferences('Psalm 1338 888')).toHaveLength(0)
    expect(parseReferences('Psalm chapter 138 verse 8? Psalm 1338 888').map(formatRef)).toEqual(['Psalms 138:8'])
  })

  it('leaves the sentence alone when it goes on', () => {
    for (const [text, expected] of [
      ['Genesis 1:1 and 2 Timothy 3:16', ['Genesis 1:1', '2 Timothy 3:16']],
      ['John 3:16 and 3 things to remember', ['John 3:16']],
      ['John 3:16 and 200 people came', ['John 3:16']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })
})

describe('a list that runs into a numbered book', () => {
  /*
   * 11 Oct: "1 John chapter 1, the ninth verse, 1 John chapter 1, verse 9" read
   * the second "1" as verse 1 of the list and put John 1:9 on the screens. The
   * number of a book's name ends the list after a comma or a semicolon, as
   * it does after "and".
   */
  it('reads the book, not a verse and a different book', () => {
    for (const [text, expected] of [
      ['1 John 1:9, 1 John 1:9', ['1 John 1:9']],
      ['John 3:16, 1 John 3:16', ['John 3:16', '1 John 3:16']],
      ['John 3:16, 2 Corinthians 5:17', ['John 3:16', '2 Corinthians 5:17']],
      ['Psalm 1:1, 2 Samuel 7:1, 3', ['Psalms 1:1', '2 Samuel 7:1', '2 Samuel 7:3']],
      ['John 3:16; 1 John 4:8', ['John 3:16', '1 John 4:8']],
      ['John 3:16; 2 Corinthians 5:17', ['John 3:16', '2 Corinthians 5:17']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })

  it('still lists the verses and chapters that are not a book', () => {
    for (const [text, expected] of [
      ['Romans 8:28, 2, 3', ['Romans 8:28', 'Romans 8:2', 'Romans 8:3']],
      ['1 John 1:9, 10', ['1 John 1:9', '1 John 1:10']],
      ['John 3:16; 4:2', ['John 3:16', 'John 4:2']]
    ] as const) {
      expect(parseReferences(text).map(formatRef), text).toEqual(expected)
    }
  })
})
