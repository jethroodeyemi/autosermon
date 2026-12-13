/**
 * A number heard in full is not undone by the settled words losing its units.
 *
 * On a s01 slice of 3 October the unsettled words were "In Luke chapter ten
 * verse thirty eight to forty two", and Luke 10:38-42 went up; they settled as
 * "In Luke chapter 10, verse 30 to 42", and the screens moved to Luke
 * 10:30-42. The other way round — a round ten in the unsettled words that the
 * settled ones complete — is a number still being said, and is still followed.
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

describe('a settled reference with the units of a number lost', () => {
  /* The s01 slice, 5472-5502 s, the lines as the engine gave them. */
  it('leaves the number heard in full on the screens', () => {
    const found = raised((d, wait) => {
      const before = 'With it to our week. We need to wake up. Have me tell someone, wake up.'
      d.onFinalLine(before)
      wait(2_500)
      d.onProvisionalLine(`${before} In Luke chapter ten verse thirty eight`)
      wait(700)
      d.onProvisionalLine(`${before} In Luke chapter ten verse thirty eight to forty two you remember`)
      wait(3_000)
      d.onProvisionalLine(`${before} In Luke chapter ten verse thirty eight to forty two you remember the story of Martha and Mary`)
      wait(3_000)
      const settled = `${before} In Luke chapter 10, verse 30 to 42, we remember the story of Marta and Mary.`
      d.onFinalLine(settled)
      wait(500)
      d.onProvisionalLine(`${settled} Jesus came visiting`)
      wait(6_000)
      d.onFinalLine(`${settled} Jesus came visiting one was busy cooking. In fact, as I was thinking about this passage,`)
      wait(14_000)
      d.onFinalLine(`${settled} Jesus came visiting one was busy cooking. One person, you know. Doing so many things at the same time.`)
    })
    expect(found).not.toContain('Luke 10:30-42')
    expect(found[found.length - 1]).toBe('Luke 10:38-42')
  })

  it('follows a round ten the settled words complete', () => {
    const found = raised((d, wait) => {
      d.onProvisionalLine('the word is like a seed according to James chapter one verse twenty')
      wait(600)
      d.onProvisionalLine('the word is like a seed according to James chapter one verse twenty one')
      wait(3_000)
      d.onFinalLine('The word is like a seed, according to James chapter 1, verse 21.')
    })
    // The unsettled "twenty" waits for its units now (see UNFINISHED_MS), so 1:20 never goes up on the way.
    expect(found).toEqual(['James 1:21'])
    const settledOnly = raised((d, wait) => {
      d.onProvisionalLine('In Luke chapter ten verse thirty')
      wait(2_000)
      d.onFinalLine('In Luke chapter 10, verse 38 to 42, we remember the story of Martha and Mary.')
    })
    expect(settledOnly).toEqual(['Luke 10:30', 'Luke 10:38-42'])
  })

  it('still takes a round ten said on its own', () => {
    expect(raised((d) => d.onFinalLine('Turn with me to Luke chapter 10 verse 30. A certain man went down from Jerusalem.'))).toEqual(['Luke 10:30'])
  })
})
