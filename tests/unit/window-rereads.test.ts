/**
 * What the detector raises again when it is handed the same paragraphs again.
 *
 * The app gives it the last three paragraphs joined, each time one grows, and
 * its echo guard forgets a reference after ten seconds. Before this, every
 * reference still in the window came round again once that guard lapsed:
 * "and back to Genesis 1 verse 1" brought Exodus 1:1 up after Genesis, and a
 * service flipped between Mark 11:2 and 11:23 every few seconds while 11:23
 * was read. Now a reference comes again when it is said again, or when its
 * verse is being read out.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BibleDocument, Verse, VerseRef } from '../../src/shared/types'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { parseReferences } from '../../src/main/services/bible/parser'
import { createDetector } from '../../src/main/services/transcription/detect'

let text: Map<string, string>

beforeAll(() => {
  const kjv = JSON.parse(readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')) as BibleDocument
  text = new Map(kjv.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
})
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const versesFor = (translation: string, ref: VerseRef): Verse[] => {
  const book = bookByIndex(ref.bookIndex ?? 0) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return []
  const first = Math.max(1, ref.verse ?? 1)
  const last = Math.min(ref.endVerse ?? first, verseCount(book.index, ref.chapter))
  const out: Verse[] = []
  for (let verse = first; verse <= last; verse += 1) {
    const found = text.get(`${book.index}|${ref.chapter}|${verse}`)
    if (found === undefined) continue
    out.push({ ref: `${book.name} ${ref.chapter}:${verse}`, bookIndex: book.index, book: book.name, chapter: ref.chapter, verse, text: found, translation })
  }
  return out
}

/** Paragraphs as the app hands them over: the last three, joined, each time one arrives. */
const feed = (paragraphs: Array<[text: string, secondsAfter: number]>): string[] => {
  const found: string[] = []
  const detector = createDetector(
    {
      settings: () => ({ bible: { defaultTranslation: 'KJV', paraphrase: { enabled: false, priorChunks: 3 } } }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined } }
    } as never,
    (d) => found.push(d.ref)
  )
  detector.reset()
  const window: string[] = []
  for (const [paragraph, after] of paragraphs) {
    vi.advanceTimersByTime(after * 1000)
    window.push(paragraph)
    detector.onFinalLine(window.slice(-3).join(' '))
  }
  vi.advanceTimersByTime(5000)
  return found
}

describe('a reference still in the window', () => {
  it('is not raised again when the preacher names another', () => {
    expect(
      feed([
        ['Open the book of Genesis 1 verse 1.', 0],
        ['Now turn with me to the book of Exodus 1 verse 1.', 3],
        ['And back to the book of Genesis 1 verse 1.', 11]
      ])
    ).toEqual(['Genesis 1:1', 'Exodus 1:1', 'Genesis 1:1'])
  })

  it('is raised again when its verse is being read out', () => {
    expect(
      feed([
        ['Can we have that scripture, 2 Corinthians chapter 10, verse five.', 0],
        ['Let us sing one more time before we read.', 4],
        ['casting down imaginations, and bringing into captivity every thought to the obedience of Christ', 12]
      ])
    ).toEqual(['2 Corinthians 10:5', '2 Corinthians 10:5'])
  })
})
