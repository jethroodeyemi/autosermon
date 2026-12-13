/**
 * A list of chapters is not a verse, and not a chapter to open either.
 *
 * On s01 of 2 October the preacher sent the church to the seven letters,
 * "Revelation chapter one, two, three. Please take your time to study those
 * three chapters", and Revelation 1:2 went up from the unsettled words and 1:3
 * from the settled ones. A minute later "All the churches in Revelation chapter
 * 2 and 3 that Jesus wrote to were all in Turkey" opened chapter 2 at its first
 * verse, and Revelation 2:1 took the screens from the 3:1 being preached.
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

describe('a list of chapters', () => {
  /* s01, 4129-4198 s, the lines as the engine gave them. */
  it('puts nothing up, and leaves the verse then preached on the screens', () => {
    const found = raised((d, wait) => {
      const before = 'Do we have people in the church that are spiritually dead? Yes. How do I know?'
      d.onFinalLine(before)
      wait(2_000)
      d.onProvisionalLine(`${before} If you look at the seven letters that Jesus wrote to the church Revelation`)
      d.onFinalLine(`${before} If you look at the seven letters that Jesus wrote to the church,`)
      wait(300)
      d.onProvisionalLine(`${before} If you look at the seven letters that Jesus wrote to the church, Revelation chapter one`)
      wait(700)
      d.onProvisionalLine(`${before} If you look at the seven letters that Jesus wrote to the church, Revelation chapter one, two, three`)
      wait(1_000)
      d.onProvisionalLine(`${before} If you look at the seven letters that Jesus wrote to the church, Revelation chapter one, two, three. Please take your time to`)
      wait(4_000)
      const list = `${before} If you look at the seven letters that Jesus wrote to the church, In Revelation chapter 1, 2, 3. Please take your time to study those three chapters.`
      d.onFinalLine(list)
      wait(3_000)
      d.onProvisionalLine(`${list} He wrote to a particular church in Revelations chapter three verse one`)
      wait(4_000)
      const sardis = 'He wrote to a particular church in Revelation chapter 3, verse 1. Revelation chapter 3, verse 1. He told them, I know you have a reputation.'
      d.onFinalLine(`${list} ${sardis}`)
      wait(30_000)
      d.onFinalLine(
        `${sardis} It was a dead church. By the way, Sadis of that time is in current day talking. All the churches in Revelation chapter 2 and 3 that Jesus wrote to were all in Turkey, present-day Turkey.`
      )
    })
    expect(found).toEqual(['Revelation 3:1'])
  })

  it('in words or digits, three or more counting up, or two joined by "and"', () => {
    for (const line of [
      'Read Revelation chapter one, two, three this week.',
      'Read Revelation chapters 1, 2 and 3 this week.',
      'Read Revelation 1, 2, 3, 4 this week.',
      'The churches of Revelation chapter 2 and 3 were in Turkey.',
      // s12, 11 Sep: each chapter named with its own word.
      'to your remembrance. John chapter 1, chapter 2, chapter 3, chapter 4, chapter 5.'
    ]) {
      expect(raised((d) => d.onFinalLine(line)), line).toEqual([])
    }
  })

  it('leaves a chapter and its verse said with a comma alone', () => {
    for (const [line, expected] of [
      ['Romans chapter 8, 28 says all things work together.', 'Romans 8:28'],
      ['John 3, 16 says for God so loved the world.', 'John 3:16'],
      ['Revelation chapter 2, 3 says I know thy works.', 'Revelation 2:3'],
      ['Revelation chapter 1, 2, 7 is the verse.', 'Revelation 1:2']
    ] as const) {
      expect(raised((d) => d.onFinalLine(line)), line).toContain(expected)
    }
  })

  it('and a verse said among the numbers makes them verses', () => {
    expect(raised((d) => d.onFinalLine('Psalm 103 verse 1 and 2 says bless the Lord.'))).toEqual(['Psalms 103:1-2'])
    expect(normaliseForDetection('Revelation chapter 1, verse 2, 3')).toBe('Revelation 1:2, 3')
  })

  it('still opens a chapter named on its own', () => {
    // The opening, and then its first verse, which the words after it read (8 Dec verse audit: a held chapter whose first verse is read goes up).
    expect(raised((d) => d.onFinalLine('Turn with me to Revelation chapter 2. Unto the angel of the church of Ephesus write.'))).toEqual([
      'Revelation 2:1',
      'Revelation 2:1'
    ])
  })
})
