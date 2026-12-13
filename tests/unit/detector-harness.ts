/**
 * The verse detector on a fake clock with the KJV behind it, for tests that
 * play a few lines of a recorded service through it.
 *
 * Shared by the verse tests of 8 Dec 2026 (verse-*.test.ts). Not a test file
 * itself: vitest only collects *.test.ts.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { vi } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import { parseReferences } from '../../src/main/services/bible/parser'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import type { BibleDocument, Detection, Verse, VerseRef } from '../../src/shared/types'

let text: Map<string, string> | null = null

const kjv = (): Map<string, string> => {
  if (text) return text
  const doc = JSON.parse(readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')) as BibleDocument
  text = new Map(doc.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
  return text
}

/** The KJV, read the way the real BibleStore reads it, so a bare chapter opens at its first verse. */
const versesFor = (translation: string, ref: VerseRef): Verse[] => {
  const book = bookByIndex(ref.bookIndex ?? 0) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return []
  const first = Math.max(1, ref.verse ?? 1)
  const last = Math.min(ref.endVerse ?? first, verseCount(book.index, ref.chapter))
  const out: Verse[] = []
  for (let verse = first; verse <= last; verse += 1) {
    const found = kjv().get(`${book.index}|${ref.chapter}|${verse}`)
    if (found === undefined) continue
    out.push({ ref: `${book.name} ${ref.chapter}:${verse}`, bookIndex: book.index, book: book.name, chapter: ref.chapter, verse, text: found, translation })
  }
  return out
}

export interface HarnessOptions {
  /** What the director says about the singing; false (speech) unless given. */
  singing?: () => boolean
}

const context = (options: HarnessOptions): Parameters<typeof createDetector>[0] =>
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
      director: { state: () => ({ singingNow: options.singing?.() ?? false }) }
    }
  }) as unknown as Parameters<typeof createDetector>[0]

export type Script = (d: ReturnType<typeof createDetector>, wait: (ms: number) => void) => void

/** When each detection was raised, on the fake clock (see detectionsOf). */
export const raisedAt = new WeakMap<Detection, number>()

/** Runs `script` on a fake clock and returns the detections raised, in order. */
export const detectionsOf = (script: Script, options: HarnessOptions = {}): Detection[] => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const found: Detection[] = []
  const detector = createDetector(context(options), (d: Detection) => {
    raisedAt.set(d, Date.now())
    found.push(d)
  })
  detector.reset()
  try {
    script(detector, (ms) => vi.advanceTimersByTime(ms))
    vi.advanceTimersByTime(20_000)
  } finally {
    vi.useRealTimers()
  }
  return found
}

/**
 * The references raised, in order; a chapter given without a verse (held from
 * Auto live) is marked " (opening)".
 */
export const raised = (script: Script, options: HarnessOptions = {}): string[] =>
  detectionsOf(script, options).map((d) => `${d.ref}${d.chapterOpening ? ' (opening)' : ''}`)

/**
 * Settled paragraphs as transcription/index.ts hands them to the detector:
 * each with the two before it, inside ninety seconds, joined. `[ms, words]`.
 */
export const paragraphs =
  (steps: Array<[number, string]>): Script =>
  (d, wait) => {
    let now = 0
    const said: Array<{ at: number; text: string }> = []
    for (const [at, words] of steps) {
      if (at > now) wait(at - now)
      now = Math.max(now, at)
      said.push({ at, text: words })
      const kept = said.filter((p) => at - p.at < 90_000).slice(-3)
      d.onFinalLine(kept.map((p) => p.text).join(' '))
    }
  }

/**
 * Feeds a service's lines the way transcription/index.ts hands them over:
 * `[ms, words, settled]`, each the whole paragraph so far, at its time.
 */
export const lines =
  (steps: Array<[number, string, boolean?]>): Script =>
  (d, wait) => {
    let now = 0
    for (const [at, words, settled] of steps) {
      if (at > now) wait(at - now)
      now = Math.max(now, at)
      if (settled) d.onFinalLine(words)
      else d.onProvisionalLine(words)
    }
  }
