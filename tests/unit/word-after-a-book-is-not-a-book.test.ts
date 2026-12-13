/**
 * Two verses nobody read, from one sermon (29 Nov 2026), each the detector
 * reading a number with the wrong book.
 *
 * "In 1 Kings also chapter 3, verse 4 and 5": the misheard-book repair looks
 * at the word standing before a chapter, and "also" is one edit from Amos once
 * the vowels go. Amos 3:4-5 went up while the preacher told the story of
 * Solomon; the operator took it down seven seconds later for 1 Kings 3:4. A
 * word straight after a book the parser knows is not a book.
 *
 * "Ruman is to platform. 12 and verse 1": Romans 12:1 with the book lost. The
 * verse was carried onto Luke 18, named a minute and a half before, and Luke
 * 18:1 went up. A number in front of "and verse" is a chapter, the same as one
 * in front of "verse", and a chapter given means the speaker has moved.
 *
 * Driven through the detector, with the KJV read as the BibleStore reads it.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { BibleDocument, Verse, VerseRef } from '../../src/shared/types'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { parseReferences } from '../../src/main/services/bible/parser'
import { createDetector } from '../../src/main/services/transcription/detect'
import { repairHeardBooks } from '../../src/main/services/transcription/books-heard'

let text: Map<string, string>

beforeAll(() => {
  const kjv = JSON.parse(readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')) as BibleDocument
  text = new Map(kjv.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
})

const versesFor = (translation: string, ref: VerseRef): Verse[] => {
  const book = bookByIndex(ref.bookIndex ?? 0) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return []
  const first = Math.max(1, ref.verse ?? 1)
  const last = Math.min(ref.endVerse ?? first, verseCount(book.index, ref.chapter))
  const out: Verse[] = []
  for (let verse = first; verse <= last; verse += 1) {
    const found = text.get(`${book.index}|${ref.chapter}|${verse}`)
    if (found !== undefined) out.push({ ref: `${book.name} ${ref.chapter}:${verse}`, bookIndex: book.index, book: book.name, chapter: ref.chapter, verse, text: found, translation })
  }
  return out
}

const detected = (...lines: string[]): string[] => {
  const found: string[] = []
  const detector = createDetector(
    {
      settings: () => ({ bible: { defaultTranslation: 'KJV', paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minWords: 6, maxWords: 24 } } }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined } }
    } as never,
    (d) => found.push(d.ref)
  )
  detector.reset()
  vi.useFakeTimers()
  try {
    for (const line of lines) {
      detector.onFinalLine(line)
      vi.advanceTimersByTime(10_000)
    }
  } finally {
    vi.useRealTimers()
  }
  return found
}

describe('a word between a book and its chapter', () => {
  it('is not read as another book', () => {
    const said = 'Which he went. In 1 Kings also chapter 3, verse 4 and 5, there is a story.'
    expect(detected(said).some((ref) => ref.startsWith('Amos'))).toBe(false)
    expect(detected(said)).toContain('1 Kings 3:4-5')
  })

  it('leaves a misheard book that follows no book to be repaired', () => {
    expect(repairHeardBooks('turn to Filipinos 4 13')).toBe('turn to Philippians 4 13')
  })

  it('never rewrites a word that follows a book into another book', () => {
    // "Matthew ages 3:4" is not "Matthew Acts 3:4", however close "ages" is to Acts.
    expect(repairHeardBooks('Matthew ages 3:4')).toBe('Matthew ages 3:4')
  })
})

describe('a chapter and verse with the book lost', () => {
  it('is not carried onto the chapter named before', () => {
    const named = 'Jesus himself speaking in Luke chapter 18, he said that they that humble themselves, God will exalt.'
    // The chapter alone is raised as its opening, which Auto live holds; the lost book's verse must add nothing to it.
    const before = detected(named)
    expect(detected(named, 'Divine visitation. Praise the Lord. Ruman is to platform. 12 and verse 1.')).toEqual(before)
  })

  it('still carries a verse walked through on its own', () => {
    const found = detected('Turn with me to Luke chapter 18 verse 1.', 'And verse 2 says there was in a city a judge.')
    expect(found).toContain('Luke 18:2')
  })
})

describe('a book name the recogniser split', () => {
  // 6 Dec: "Act of the apostle. Apostles chapter 1, verse 8."
  it('is read from the half that came with the numbers', () => {
    expect(detected('Act of the apostle. Apostles chapter 1, verse 8. He said, And you shall receive power.')).toContain('Acts 1:8')
  })

  it('but the word alone is no book', () => {
    expect(detected('And the apostles 12 men went out two by two, the twelve apostles, 3 of them.')).toEqual([])
  })
})
