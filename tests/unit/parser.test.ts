import { describe, expect, it } from 'vitest'
import { formatRef, normaliseNumberWords, parseReferences } from '../../src/main/services/bible/parser'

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
})

describe('formatRef', () => {
  it('renders a single verse', () => {
    expect(formatRef({ book: 'John', bookIndex: 43, chapter: 3, verse: 16 })).toBe('John 3:16')
  })

  it('renders a range', () => {
    expect(formatRef({ book: 'Romans', bookIndex: 45, chapter: 8, verse: 1, endVerse: 4 })).toBe('Romans 8:1-4')
  })
})
