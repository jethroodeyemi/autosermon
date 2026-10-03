/**
 * "Turn to Genesis 1 verse 1" names its verse, and is not a chapter waiting for one.
 *
 * A chapter said at the end of a line waits for its verse, and a waiting
 * chapter is let go only if no other verse went up meanwhile. The settled path
 * told the two apart by the reference, and "Genesis 1 verse 1" is the same
 * Genesis 1:1 a bare "Genesis 1" is, so a named verse one waited too: spec 82
 * says fifteen citations seven tenths of a second apart, and Genesis 1:1 and
 * Psalm 23:1 never reached the panel. The words tell them apart.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import { parseReferences } from '../../src/main/services/bible/parser'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import type { BibleDocument, Detection, Verse, VerseRef } from '../../src/shared/types'

let text: Map<string, string>

beforeAll(() => {
  const kjv = JSON.parse(readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')) as BibleDocument
  text = new Map(kjv.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
})

/** The KJV, read the way the real BibleStore reads it, so a bare chapter opens at its first verse. */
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

const context = (): Parameters<typeof createDetector>[0] =>
  ({
    settings: () => ({
      bible: {
        defaultTranslation: 'KJV',
        paraphrase: { enabled: false, strict: true, mode: 'offline', threshold: 75, minChunkWords: 6, maxChunkWords: 0, priorChunks: 3 },
        general: { addDetectedToHistory: false }
      }
    }),
    emit: () => undefined,
    toast: () => undefined,
    services: {
      bible: { parse: (t: string) => parseReferences(t), verses: versesFor, semantic: async () => [] },
      director: { state: () => ({ singingNow: false }) }
    }
  }) as unknown as Parameters<typeof createDetector>[0]

/** Runs `script` on a fake clock and returns the references raised, in order. */
const raised = (script: (d: ReturnType<typeof createDetector>, wait: (ms: number) => void) => void): string[] => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const found: string[] = []
  const detector = createDetector(context(), (d: Detection) => found.push(d.ref))
  detector.reset()
  script(detector, (ms) => vi.advanceTimersByTime(ms))
  vi.advanceTimersByTime(20_000)
  return found
}

afterEach(() => vi.useRealTimers())

const CITED = ['Genesis 1:1', 'Exodus 20:3', 'Psalm 23:1', 'Proverbs 3:5', 'Isaiah 40:31', 'Jeremiah 29:11', 'Matthew 5:9', 'Mark 16:15']

describe('a verse one named outright', () => {
  it('goes up though another citation follows within the wait', () => {
    const found = raised((d, wait) => {
      for (const ref of CITED) {
        d.onFinalLine(`Please turn to ${ref.replace(':', ' verse ')}.`)
        wait(700)
      }
    })
    expect(new Set(found)).toEqual(new Set(CITED.map((r) => r.replace('Psalm ', 'Psalms '))))
  })

  it('while a bare chapter still waits for its verse', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('In Genesis chapter 8.')
      wait(700)
      d.onFinalLine('In Genesis chapter 8. Eighteen verse twelve.')
    })
    expect(found).not.toContain('Genesis 8:1')
  })
})
