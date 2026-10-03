/**
 * A chapter misspoken, put right by the reading.
 *
 * On s08 the preacher announced Luke 17:11-19, the ten lepers, and eighteen
 * seconds later said "In Luke 11 19, the Bible says, Jesus said, thy faith has
 * made thee whole" — Luke 17:19. Luke 11:19 went up as said and stayed for over
 * a minute. The number alone is no evidence of a slip; the reading is.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import { parseReferences } from '../../src/main/services/bible/parser'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import type { BibleDocument, Verse, VerseRef } from '../../src/shared/types'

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
    if (found === undefined) continue
    out.push({ ref: `${book.name} ${ref.chapter}:${verse}`, bookIndex: book.index, book: book.name, chapter: ref.chapter, verse, text: found, translation })
  }
  return out
}

const raised = (script: (d: ReturnType<typeof createDetector>, wait: (ms: number) => void) => void): string[] => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const found: string[] = []
  const detector = createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: { enabled: false, strict: true, mode: 'offline', threshold: 75, minChunkWords: 6, maxChunkWords: 0, priorChunks: 3 },
          general: { addDetectedToHistory: false }
        }
      }),
      emit: () => undefined,
      toast: () => undefined,
      services: { bible: { parse: (t: string) => parseReferences(t), verses: versesFor, semantic: async () => [] }, director: undefined }
    } as unknown as Parameters<typeof createDetector>[0],
    (d) => found.push(d.ref)
  )
  detector.reset()
  script(detector, (ms) => vi.advanceTimersByTime(ms))
  vi.advanceTimersByTime(20_000)
  return found
}

afterEach(() => vi.useRealTimers())

describe('a verse cited with the wrong chapter', () => {
  const announce = 'We are going to thank him again in Luke chapter 17 from verse 11 to 19. Is a story of 10 lepers that went to him and only one thought it wise to come back to give him praise.'

  it('gives way to the verse of the passage the reading names', () => {
    const found = raised((d, wait) => {
      d.onFinalLine(announce)
      wait(15_000)
      d.onProvisionalLine('In Luke eleven nineteen')
      wait(4_000)
      d.onFinalLine(`${announce} In Luke 11:19, the Bible says, Jesus said, thy faith has made thee whole.`)
    })
    expect(found).toEqual(['Luke 17:11-19', 'Luke 11:19', 'Luke 17:19'])
  })

  it('stands when the reading is its own', () => {
    const found = raised((d, wait) => {
      d.onFinalLine(announce)
      wait(15_000)
      d.onProvisionalLine('In Luke eleven nineteen')
      wait(4_000)
      d.onFinalLine(`${announce} In Luke 11:19, he says, if I by Beelzebub cast out devils, by whom do your sons cast them out?`)
    })
    expect(found).toEqual(['Luke 17:11-19', 'Luke 11:19'])
  })

  /* The s12 re-play of 2 October: "119" written as "19", and the verse read straight after. */
  it('gives way to the verse one digit away that is being read', () => {
    const found = raised((d, wait) => {
      const said = 'The word of God. The word of God. Psalm 19, verse 11 said, I have hidden your word in my heart.'
      d.onFinalLine(said)
      wait(3_000)
      d.onFinalLine(`${said} That I may not sin against you.`)
    })
    expect(found).toEqual(['Psalms 19:11', 'Psalms 119:11'])
  })

  /* s14, five recorded runs: "Romans 10 19 says, that if thou shalt confess with thy mouth" is Romans 10:9. */
  it('reads a digit added as well as one dropped', () => {
    const found = raised((d) => {
      d.onFinalLine('Romans 10 19 says that if thou shall confess with thine mouth the Lord Jesus and shall believe that God has risen him from the dead')
    })
    expect(found).toEqual(['Romans 10:19', 'Romans 10:9'])
  })

  it('stands when the verse cited is the one being read', () => {
    const found = raised((d) => {
      d.onFinalLine('Psalm 119 verse 11 says, thy word have I hid in mine heart, that I might not sin against thee.')
    })
    expect(found).toEqual(['Psalms 119:11'])
  })

  it('stands when no passage of that book was announced', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('Turn with me to John chapter 3 verse 16 for God so loved the world.')
      wait(15_000)
      d.onProvisionalLine('In Luke eleven nineteen')
      wait(4_000)
      d.onFinalLine('In Luke 11:19, the Bible says, Jesus said, thy faith has made thee whole.')
    })
    expect(found).toEqual(['John 3:16', 'Luke 11:19'])
  })
})
