/**
 * A citation the speaker corrects is the corrected one, as soon as it is said.
 *
 * On s01 of 2 October: "…writing to in Ephesians. Chapter five verse four, I
 * mean sorry, verse fourteen. He said, Awake, you that you are sleeping."
 * Ephesians 5:4 went up from the unsettled words, and the correction moved
 * nothing: the wrong verse stayed twelve seconds, until the reading itself
 * named 5:14. "To verse 14" right after a citation is the other thing a verse
 * after it can be — the end of its range — and it moves nothing (see
 * range-end-is-not-a-verse.test.ts).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createDetector, normaliseForDetection } from '../../src/main/services/transcription/detect'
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
const raised = (script: (d: ReturnType<typeof createDetector>, wait: (ms: number) => void, found: string[]) => void): string[] => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const found: string[] = []
  const detector = createDetector(context(), (d: Detection) => found.push(d.ref))
  detector.reset()
  script(detector, (ms) => vi.advanceTimersByTime(ms), found)
  vi.advanceTimersByTime(20_000)
  return found
}

afterEach(() => vi.useRealTimers())

describe('a citation corrected aloud', () => {
  /* s01, 4303-4313 s, the lines as the engine gave them. */
  it('moves the screens on the pass that hears the correction', () => {
    const before = 'And those were the kind of people that Paul the Apostle was writing to'
    let atCorrection: string[] = []
    const found = raised((d, wait, sofar) => {
      d.onFinalLine(`${before} in Ephesians.`)
      wait(300)
      d.onProvisionalLine(`${before} in Ephesians. Chapter Five`)
      wait(700)
      d.onProvisionalLine(`${before} in Ephesians. Chapter Five Verse Four`)
      wait(800)
      d.onProvisionalLine(`${before} in Ephesians. Chapter Five Verse Four, I mean`)
      wait(400)
      d.onProvisionalLine(`${before} in Ephesians. Chapter Five Verse Four, I mean sorry, verse four`)
      wait(300)
      d.onProvisionalLine(`${before} in Ephesians. Chapter Five Verse Four, I mean sorry, verse fourteen`)
      atCorrection = [...sofar]
      wait(500)
      d.onProvisionalLine(`${before} in Ephesians. Chapter Five Verse Four, I mean sorry, verse fourteen he said awake`)
      wait(6_000)
      d.onFinalLine(`${before} in Ephesians. chapter 5, verse 4. I mean, sorry, verse 14. He said, Awake, you that you are sleeping. Get up.`)
      wait(4_000)
      d.onFinalLine('Arise from the dead, and Christ shall give thee light. Then they')
    })
    expect(atCorrection).toEqual(['Ephesians 5:4', 'Ephesians 5:14'])
    expect(found).toEqual(['Ephesians 5:4', 'Ephesians 5:14'])
  })

  it('in settled words, only the corrected one goes up', () => {
    for (const [line, expected] of [
      ['Turn to Ephesians chapter 5, verse 4. I mean, sorry, verse 14.', ['Ephesians 5:14']],
      ['Turn to Ephesians 5:4, rather verse 14.', ['Ephesians 5:14']],
      ['Turn to John chapter 3 verse 16. No, chapter 4 verse 16.', ['John 4:16']],
      ['Turn to Ephesians 5:4. Correction, verses 14 to 16.', ['Ephesians 5:14-16']],
      ['Turn to Ephesians 5:4, pardon me, verse 14.', ['Ephesians 5:14']]
    ] as const) {
      expect(raised((d) => d.onFinalLine(line)), line).toEqual(expected)
    }
  })

  it('corrects a verse walked on to in the chapter last named', () => {
    const found = raised((d, wait) => {
      const opened = 'Turn with me to Ephesians 5 verse 1. Be ye therefore followers of God, as dear children.'
      d.onFinalLine(opened)
      wait(20_000)
      d.onFinalLine(`${opened} Now verse 4, I mean, verse 14.`)
    })
    expect(found).toEqual(['Ephesians 5:1', 'Ephesians 5:14'])
  })

  /*
   * s01, 4862-4870 s: "Jesus spoke about two ways in Matthew chapter 6. Chapter
   * seven: The narrow way and the broad way." Matthew 6:7 went up for a second.
   */
  it('takes a chapter named again as the chapter put right, never as the verse', () => {
    // On the wall clock of the live run: the chapter waits while "Seven the narrow way" is still being said.
    const found = raised((d, wait) => {
      const before = 'Tell another person, Jesus is not in the Broadway. Remember, Jesus spoke about two ways in Matthew chapter 6.'
      d.onFinalLine(before)
      wait(1_200)
      d.onProvisionalLine(`${before} Seven`)
      wait(1_000)
      d.onProvisionalLine(`${before} Seven the narrow`)
      wait(1_200)
      d.onProvisionalLine(`${before} Seven the narrow way and the`)
      wait(500)
      d.onProvisionalLine(`${before} Seven the narrow way and the broadway`)
      wait(1_700)
      const settled = `${before} Chapter seven: The narrow way and the broad way.`
      d.onFinalLine(settled)
      wait(800)
      d.onProvisionalLine(`${settled} That's Matthew`)
      wait(800)
      d.onProvisionalLine(`${settled} That's Matthew chapter seven from verse thirteen`)
    })
    // Neither 6:7 nor the chapter that was waiting for its verse, 6:1: at most the chapter it became.
    expect(found.filter((ref) => ref.startsWith('Matthew 6'))).toEqual([])
    expect(found[found.length - 1]).toBe('Matthew 7:13')
    for (const [line, expected] of [
      ['Turn to Matthew chapter 6. Chapter 7 verse 13.', 'Matthew 7:13'],
      ['Turn to Matthew chapter 6, sorry, chapter 7 verse 13.', 'Matthew 7:13'],
      ['Turn to Mark chapter 11. Chapter 11, verse 22.', 'Mark 11:22'],
      // No second "chapter": the chapter and its verse.
      ['Turn to Matthew chapter 6, 7 says use not vain repetitions.', 'Matthew 6:7']
    ] as const) {
      expect(raised((d) => d.onFinalLine(line)), line).toContain(expected)
    }
  })

  it('keeps the citation when what follows is no correction, or names no verse the chapter has', () => {
    expect(normaliseForDetection('Ephesians 5:4. I mean, sorry, verse 40.')).toBe('Ephesians 5:4. I mean, sorry, verse 40.')
    expect(normaliseForDetection('Ephesians 5:4. And verse 14 says awake')).toBe('Ephesians 5:4. And verse 14 says awake')
    expect(normaliseForDetection('Ephesians 5:4. No verse is clearer')).toBe('Ephesians 5:4. No verse is clearer')
    // The end of a range, not a correction.
    expect(raised((d) => d.onFinalLine('Turn to Ephesians chapter 5, verse 4. to verse 14.'))).toEqual(['Ephesians 5:4-14'])
  })
})
