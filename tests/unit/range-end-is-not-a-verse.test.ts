/**
 * "to verse 14" ends the range just cited; it is not a verse to show.
 *
 * On s01 of 2 October the preacher said "Exodus 33, verse 12 to verse 14. I
 * read in the NLT translation" and then read the three verses. NVIDIA settled
 * it in two pieces, "…Exodus 33, verse 12." and "to verse 14.", and the second
 * piece, with no book of its own, was read as verse 14 of the chapter last
 * named: Exodus 33:14 went up two seconds after 33:12, before a word of the
 * reading.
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

describe('the end of a range said apart from its start', () => {
  /* s01, 2005-2011 s, the lines as the engine gave them. */
  it('extends the citation, and never puts the end up alone', () => {
    const found = raised((d, wait) => {
      const song = 'I say God. say, God, you want my everything, Lord. am God, you are. my everything. I am.'
      d.onFinalLine(`${song} Exercise.`)
      wait(400)
      d.onProvisionalLine(`${song} Exercise. Just the three`)
      wait(2_600)
      d.onFinalLine(`${song} Exercise. Exodus 33, verse 12.`)
      wait(300)
      d.onProvisionalLine(`${song} Exercise. Exodus 33, verse 12. To verse fourteen`)
      wait(1_700)
      d.onFinalLine(`${song} Exercise. Exodus 33, verse 12. to verse 14.`)
      wait(1_000)
      d.onProvisionalLine(`${song} Exercise. Exodus 33, verse 12. to verse 14. I read in the`)
      wait(2_000)
      d.onFinalLine(`${song} Exercise. Exodus 33, verse 12. to verse 14. I read in the NLT translation.`)
      wait(3_000)
      d.onFinalLine('Says one day more than the same.')
      wait(1_000)
      d.onProvisionalLine('Says one day more than the same. Moses said to the Lord')
    })
    expect(found).toEqual(['Exodus 33:12', 'Exodus 33:12-14'])
  })

  it('in the settled words alone, the same', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('I read from Exodus 33, verse 12.')
      wait(2_000)
      d.onFinalLine('I read from Exodus 33, verse 12. to verse 14.')
      wait(2_000)
      d.onFinalLine('I read from Exodus 33, verse 12. to verse 14. I read in the NLT translation.')
    })
    expect(found).toEqual(['Exodus 33:12', 'Exodus 33:12-14'])
  })

  it('"through verse" and "till verse" the same', () => {
    for (const word of ['through', 'till', 'up to']) {
      const found = raised((d, wait) => {
        d.onFinalLine('Turn with me to Exodus 33, verse twelve.')
        wait(2_000)
        d.onFinalLine(`Turn with me to Exodus 33, verse twelve. ${word} verse 14.`)
      })
      expect(found, word).not.toContain('Exodus 33:14')
      expect(found[0], word).toBe('Exodus 33:12')
    }
  })

  it('nor after a chapter given without its verse', () => {
    const found = raised((d) => {
      d.onFinalLine('Turn with me to Exodus 33 to verse 14. Moses said unto the Lord, see, thou sayest unto me.')
    })
    expect(found).not.toContain('Exodus 33:14')
  })

  it('still walks on to a verse given later in the passage', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('Turn with me to Exodus 33 verse 12. Moses said unto the Lord, see, thou sayest unto me.')
      wait(20_000)
      d.onFinalLine('Turn with me to Exodus 33 verse 12. Moses said unto the Lord, see, thou sayest unto me. Now go on to verse 14.')
    })
    expect(found).toEqual(['Exodus 33:12', 'Exodus 33:14'])
  })

  it('reads a walk given as a range as the range', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('Turn with me to Exodus 33 verse 12. Moses said unto the Lord, see, thou sayest unto me.')
      wait(20_000)
      d.onFinalLine('Turn with me to Exodus 33 verse 12. Moses said unto the Lord, see, thou sayest unto me. Now look at verse 14 to verse 16.')
    })
    expect(found).toEqual(['Exodus 33:12', 'Exodus 33:14-16'])
  })
})
