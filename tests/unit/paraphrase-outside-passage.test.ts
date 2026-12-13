/**
 * Scripture quoted in passing is offered to the operator, not to Auto live.
 *
 * Over 19 services checked by hand (verse audit, 8 Dec night), with the app's
 * own local index behind the paraphrase pass, 60 of the 71 paraphrases Auto
 * live put up were scripture said in passing: "the fruit of the righteous is a
 * tree of life, and he that winneth souls is wise" in the notices of seven
 * services, "let the words of my mouth and the meditation of my heart" in a
 * prayer, "trust in the Lord with all your heart" in a testimony. Nobody had
 * named them and the operators' screens showed none of them. The 11 that were
 * being read were all in a chapter named in the two minutes before.
 *
 * Each stand-in index finds its verse only in words that verse has, as the
 * real one does.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import { findBook } from '../../src/main/services/bible/books'
import type { Detection, Verse, VerseRef } from '../../src/shared/types'

const verse = (book: string, bookIndex: number, chapter: number, v: number, text: string): Verse => ({
  ref: `${book} ${chapter}:${v}`,
  book,
  bookIndex,
  chapter,
  verse: v,
  text,
  translation: 'KJV'
})

const PSALM_23_1 = verse('Psalms', 18, 23, 1, 'The LORD is my shepherd; I shall not want.')
const PSALM_23_3 = verse('Psalms', 18, 23, 3, "He restoreth my soul: he leadeth me in the paths of righteousness for his name's sake.")
const PROVERBS_11_30 = verse('Proverbs', 19, 11, 30, 'The fruit of the righteous is a tree of life; and he that winneth souls is wise.')
const PSALM_23: VerseRef = { book: 'Psalms', bookIndex: 18, chapter: 23, verse: 1 }
const ZECHARIAH_4_6 = verse(
  'Zechariah',
  findBook('Zechariah')!.index,
  4,
  6,
  'Then he answered and spake unto me, saying, This is the word of the LORD unto Zerubbabel, saying, Not by might, nor by power, but by my spirit, saith the LORD of hosts.'
)

/** Tier 1 finds Psalm 23:1 wherever "Psalm 23" is said; the index finds each verse by its own words. */
const detector = (found: Detection[]): ReturnType<typeof createDetector> =>
  createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: { enabled: true, strict: true, mode: 'offline', threshold: 75, minChunkWords: 6, maxChunkWords: 0, priorChunks: 3 },
          general: { addDetectedToHistory: false }
        }
      }),
      emit: () => undefined,
      toast: () => undefined,
      services: {
        bible: {
          parse: (text: string) => (/psalms? 23/i.test(text) ? [PSALM_23] : []),
          verses: () => [PSALM_23_1],
          semantic: async (query: string) => [
            ...(/restoreth my soul/i.test(query) ? [{ verse: PSALM_23_3, score: 0.9 }] : []),
            ...(/winneth souls/i.test(query) ? [{ verse: PROVERBS_11_30, score: 0.9 }] : []),
            ...(/not by might/i.test(query) ? [{ verse: ZECHARIAH_4_6, score: 0.9 }] : [])
          ]
        },
        director: { state: () => ({ singingNow: false }) }
      }
    } as unknown as Parameters<typeof createDetector>[0],
    (d) => found.push(d)
  )

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

afterEach(() => {
  vi.useRealTimers()
})

describe('a paraphrase', () => {
  it('quoted with no chapter named is held from Auto live', async () => {
    const found: Detection[] = []
    const d = detector(found)
    d.reset()
    d.onFinalLine('as you go into the week the fruit of the righteous is a tree of life and he that winneth souls is wise')
    await settle()
    const quote = found.find((x) => x.ref === 'Proverbs 11:30')
    expect(quote, 'the quotation still reaches the panel').toBeDefined()
    expect(quote?.outsidePassage).toBe(true)
  })

  it('of the chapter named a moment ago is the passage being read', async () => {
    const found: Detection[] = []
    const d = detector(found)
    d.reset()
    d.onFinalLine('Turn with me to Psalm 23 verse 1')
    await settle()
    d.onFinalLine('he restoreth my soul he leadeth me in the paths of righteousness for his name sake')
    await settle()
    const read = found.find((x) => x.ref === 'Psalms 23:3')
    expect(read).toBeDefined()
    expect(read?.outsidePassage).toBeFalsy()
  })

  it('of a chapter named more than two minutes before is held', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const found: Detection[] = []
    const d = detector(found)
    d.reset()
    d.onFinalLine('Turn with me to Psalm 23 verse 1')
    await settle()
    vi.setSystemTime(1_000_000 + 3 * 60_000)
    d.onFinalLine('he restoreth my soul he leadeth me in the paths of righteousness for his name sake')
    await settle()
    expect(found.find((x) => x.ref === 'Psalms 23:3')?.outsidePassage).toBe(true)
  })

  /*
   * 2 Aug (verse audit, 8 Dec night): "Zachariah from chap chapter four from
   * the sixth verse" named Zechariah 4 to the room, in words the parser could
   * not read, and the reading that followed was held as a quotation.
   */
  it('of a chapter said with its book, though no reference could be read, is the passage being read', async () => {
    const found: Detection[] = []
    const d = detector(found)
    d.reset()
    d.onFinalLine('The book of Zachariah. Can we quickly read? Zachariah from chap chapter four from the sixth verse.')
    await settle()
    d.onFinalLine('This is the word of the Lord unto Zerubbabel saying. Not by might, not by power, but by my spirit, said the Lord')
    await settle()
    const read = found.find((x) => x.ref === 'Zechariah 4:6')
    expect(read).toBeDefined()
    expect(read?.outsidePassage).toBeFalsy()
  })

  it('never marks a reference said outright', async () => {
    const found: Detection[] = []
    const d = detector(found)
    d.reset()
    d.onFinalLine('Turn with me to Psalm 23 verse 1')
    await settle()
    expect(found.filter((x) => x.kind === 'direct').every((x) => !x.outsidePassage)).toBe(true)
  })
})
