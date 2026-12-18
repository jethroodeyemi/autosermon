/**
 * "Verses five" at the end of the unsettled words goes up as verse five on
 * the update that brings it, while passages go up a verse at a time
 * (17 Dec 2026).
 *
 * The detector held a range's start for the next update, which brings its
 * end, so that a range went up as the range and not as its first verse first.
 * Since 8 Dec a range goes up as its first verse (Settings → Bible → Reading),
 * so the first verse alone is the same screen an update sooner. Over 28
 * services ten range starts waited 0.5 to 1.3 s for that.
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

/** Unsettled lines half a second apart, as the stream sends them; what went up and when (ms after the first). */
const raisedWhen = (steps: string[], followReading = true): Array<{ ref: string; at: number }> => {
  const found: Array<{ ref: string; at: number }> = []
  vi.useFakeTimers()
  const t0 = Date.now()
  const detector = createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          general: { followReading },
          paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minWords: 6, maxWords: 24 }
        }
      }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined } }
    } as never,
    (d) => found.push({ ref: d.ref, at: Date.now() - t0 })
  )
  detector.reset()
  try {
    for (const line of steps) {
      detector.onProvisionalLine(line)
      vi.advanceTimersByTime(500)
    }
    vi.advanceTimersByTime(10_000)
  } finally {
    vi.useRealTimers()
  }
  return found
}

const RANGE = ['Turn with me to Proverbs chapter three from verses five', 'Turn with me to Proverbs chapter three from verses five to six he said']

describe('the start of a range said', () => {
  it('goes up as its first verse on the update that brings it, the range after it', () => {
    expect(raisedWhen(RANGE)).toEqual([
      { ref: 'Proverbs 3:5', at: 0 },
      { ref: 'Proverbs 3:5-6', at: 500 }
    ])
  })

  it('still waits where its number may grow', () => {
    // Proverbs 3 has 35 verses: "four" may be the front of "fourteen".
    expect(
      raisedWhen(['Turn with me to Proverbs chapter three from verses four', 'Turn with me to Proverbs chapter three from verses fourteen to fifteen'])
    ).toEqual([{ ref: 'Proverbs 3:14-15', at: 500 }])
  })

  it('and waits for the range where a passage goes up whole', () => {
    expect(raisedWhen(RANGE, false)).toEqual([{ ref: 'Proverbs 3:5-6', at: 500 }])
  })
})
