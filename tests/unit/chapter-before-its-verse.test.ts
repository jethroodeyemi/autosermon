/**
 * A chapter does not go up at its first verse while its verse is still coming.
 *
 * A chapter named on its own opens at its first verse, and that is right when
 * the speaker meant the chapter. On the s08 re-play of 2 October it was the
 * most frequent wrong verse on the screens: Psalms 150:1 before 150:6, Matthew
 * 17:1 before 17:20, Exodus 14:1 before 14:15, each up for a second or two
 * before the verse that was being named. Each came from the settled path:
 * NVIDIA's recogniser settles a paragraph in pieces while the speaker is
 * still talking, so a settled piece can end on "Psalm 150 verse".
 *
 * A complete citation is not held at all; these tests only ever hold a
 * chapter with nothing after it.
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
        paraphrase: { enabled: false, strict: false, mode: 'offline', threshold: 60, minChunkWords: 3, maxChunkWords: 0, priorChunks: 0 },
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

/** Runs `script` on a fake clock and returns what was raised, with when (ms from the start). */
const raised = (script: (d: ReturnType<typeof createDetector>, wait: (ms: number) => void) => void): Array<[string, number]> => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const found: Array<[string, number]> = []
  const detector = createDetector(context(), (d: Detection) => found.push([d.ref, Date.now()]))
  detector.reset()
  script(detector, (ms) => vi.advanceTimersByTime(ms))
  vi.advanceTimersByTime(20_000)
  return found
}

afterEach(() => vi.useRealTimers())

describe('a settled piece that stops on "verse"', () => {
  /* s08, 1280 s: "Psalm 150 verse" settled, and "verse six" came 2.6 s later in unsettled words. */
  it('waits for the verse instead of putting up the chapter', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('hello. God. the prayer. Psalm 150 verse')
      wait(600)
      d.onProvisionalLine('hello. God. the prayer. Psalm 150 verse Verse six')
      wait(1_500)
      d.onProvisionalLine('hello. God. the prayer. Psalm 150 verse Verse six psalm one hundred and fifty verse')
      wait(500)
      d.onProvisionalLine('hello. God. the prayer. Psalm 150 verse Verse six psalm one hundred and fifty verse six')
    })
    expect(found.map(([ref]) => ref)).toEqual(['Psalms 150:6'])
  })

  /* s08, 1605 s. */
  it('waits the same for "chapter. 14 verse"', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('In Jesus mighty name, we pray. Our last prayer point will take from Exodus chapter. 14 verse')
      wait(900)
      d.onProvisionalLine('In Jesus mighty name, we pray. Our last prayer point will take from Exodus chapter. 14 verse Fifteen')
    })
    expect(found.map(([ref]) => ref)).toEqual(['Exodus 14:15'])
  })
})

describe('a chapter the speaker is still saying', () => {
  /*
   * s08, 1473 s: "Matthew chapter 17." settled; 2.2 s later the newest words
   * were the reference said again, and "verse twenty" came 0.5 s after that.
   */
  it('waits while the newest words still end on it', () => {
    const found = raised((d, wait) => {
      const settled = 'if you do not know how to speak the mountain will not move. Matthew chapter 17.'
      d.onFinalLine(settled)
      wait(500)
      d.onProvisionalLine(`${settled} Twenty`)
      wait(400)
      d.onProvisionalLine(`${settled} Twenty Matthew`)
      wait(1_300)
      d.onProvisionalLine(`${settled} Twenty Matthew chapter seventeen`)
      wait(500)
      d.onProvisionalLine(`${settled} Twenty Matthew chapter seventeen verse twenty`)
    })
    expect(found.map(([ref]) => ref)).toEqual(['Matthew 17:20'])
  })

  it('goes up when the speaker moves on, as it always did', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('so turn with me to Psalm 133.')
      wait(1_000)
      d.onProvisionalLine('so turn with me to Psalm 133. Behold how good and how pleasant it is')
    })
    expect(found).toEqual([['Psalms 133:1', 2_500]])
  })

  it('goes up after the usual wait when nothing more is said', () => {
    expect(raised((d) => d.onFinalLine('so turn with me to Psalm 133.'))).toEqual([['Psalms 133:1', 2_500]])
  })

  it('does not wait for ever on a speaker who keeps saying it', () => {
    const found = raised((d, wait) => {
      let words = 'turn with me to Psalm 133.'
      d.onFinalLine(words)
      for (let i = 0; i < 20; i++) {
        wait(500)
        words = `${words} Psalm 133`
        d.onProvisionalLine(words)
      }
    })
    expect(found.length).toBe(1)
    expect(found[0][0]).toBe('Psalms 133:1')
    expect(found[0][1]).toBeLessThanOrEqual(6_500)
  })
})

describe('a chapter a few words from the end of a settled piece', () => {
  /*
   * s13, 2 October: "In Genesis chapter 8, now it says." settled, then
   * "Eighteen verse twelve" — Genesis 18:12 — and Genesis 8:1 went up first.
   */
  it('waits like one at the very end', () => {
    const found = raised((d, wait) => {
      const settled = 'We have example of Sarah. In Genesis chapter 8, now it says.'
      d.onFinalLine(settled)
      wait(400)
      d.onProvisionalLine(`${settled} Eighteen verse twelve`)
      wait(1_000)
      d.onProvisionalLine(`${settled} Eighteen verse twelve the Bible say that Sarah laughed`)
      wait(3_000)
      d.onFinalLine(`${settled} Genesis 18 verse 12, the Bible says that Sarah laughed.`)
    })
    expect(found.map(([ref]) => ref)).toEqual(['Genesis 18:12'])
  })

  it('goes up as before when the speaker reads on', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('so turn with me to Psalm 133, it says')
      wait(1_000)
      d.onProvisionalLine('so turn with me to Psalm 133, it says behold how good and how pleasant it is')
    })
    expect(found).toEqual([['Psalms 133:1', 2_500]])
  })

  it('is not held again when it has only just gone up', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('I want us to open our Bible to John chapter six. John chapter six I want to read as we bring our communion out')
      wait(9_000)
      d.onFinalLine('closely to what is written there. John chapter 6 I am ready')
    })
    expect(found.map(([ref]) => ref)).toEqual(['John 6:1'])
  })
})

describe('three numbers after a book, still being said', () => {
  /* s14, 2 October: the chapter said twice, and the digits of one chapter said one by one. */
  it('are not read as the first two for chapter and verse', () => {
    const found = raised((d, wait) => {
      d.onProvisionalLine('He is faithful to fulfill everything the Book of Philippians four four nineteen')
      wait(1_500)
      d.onFinalLine('He is faithful to fulfill everything. The book of Philippians 4:19.')
      wait(500)
      d.onProvisionalLine('Can we open the book of Psalm chapter one three eight verse')
    })
    expect(found.map(([ref]) => ref)).toEqual(['Philippians 4:19'])
  })
})

describe('a chapter read by the join across the cut', () => {
  /*
   * The s13 re-play of 2 October: the window before ended "we have a" with no
   * full stop, so the new words were joined to it and read again, and that
   * reading put Genesis 8:1 straight up, past the wait.
   */
  it('waits like one the line reads', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('Then viewing things from the lens of nature and time, we have a')
      wait(3_500)
      const settled = 'Then viewing things from the lens of nature and time, we have a We have example of Sarah in Genesis chapter 8.'
      d.onFinalLine(settled)
      wait(700)
      d.onProvisionalLine(`${settled} Eighteen`)
      wait(400)
      d.onProvisionalLine(`${settled} Eighteen verse twelve`)
      wait(2_000)
      d.onProvisionalLine(`${settled} Eighteen verse twelve the Bible say that Sarah laughed`)
      wait(1_400)
      d.onFinalLine(`${settled} Genesis 18 verse 12, the Bible says that Sarah laughed.`)
    })
    expect(found.map(([ref]) => ref)).toEqual(['Genesis 18:12'])
  })
})

describe('the front of a chapter just named', () => {
  /* s14, 2 October: "Psalm chapter one" settled a moment after Psalm 138:8 went up. */
  it('is not that chapter', () => {
    const found = raised((d, wait) => {
      d.onProvisionalLine('Can we open the book of Psalm chapter one three eight verse eight')
      wait(3_000)
      d.onFinalLine('He is perfect in his work. Can we open the book of Psalm chapter one')
      wait(1_000)
      d.onProvisionalLine('He is perfect in his work. Can we open the book of Psalm chapter one some won\'t read this')
    })
    expect(found.map(([ref]) => ref)).toEqual(['Psalms 138:8'])
  })

  it('reads three digits as the chapter they make', () => {
    const found = raised((d) => d.onFinalLine('Can we open the book of Psalm chapter one three eight verse'))
    expect(found.map(([ref]) => ref)).not.toContain('Psalms 1:3')
  })
})

describe('a book name at the end of one window', () => {
  /*
   * s08, 1379 s. The previous window ended "thank him again in Luke." and was
   * joined to the start of this one — its oldest paragraph, "One minute of
   * God…" — which read as Luke 1. Joined to the words that came after it,
   * it reads as what was said: Luke 17:11-19.
   */
  it('is joined to the words that followed it, not to the start of the next window', () => {
    const found = raised((d, wait) => {
      const older = 'One minute of God withdrawing that edge, you will not be here.'
      d.onFinalLine(`${older} In Jesus mighty name we pray. We are going to thank him again in Luke.`)
      wait(1_500)
      d.onFinalLine(`${older} In Jesus mighty name we pray. We are going to thank him again in Luke. chapter 17 from verse 11 to 19. Luke`)
    })
    expect(found.map(([ref]) => ref)).toEqual(['Luke 17:11-19'])
  })
})

describe('a complete citation', () => {
  it('is not held at all', () => {
    expect(raised((d) => d.onFinalLine('turn with me to Psalm 119 verse 105'))).toEqual([['Psalms 119:105', 0]])
    expect(raised((d) => d.onProvisionalLine('open with me to Romans chapter 8 verse 28'))).toEqual([['Romans 8:28', 0]])
  })

  // Except a units the settled words stop on, the front of a teen maybe: it waits for the next words (verse-settled-tail.test.ts).
  it('ending the settled words on a units, waits for the words after it', () => {
    expect(
      raised((d, wait) => {
        d.onFinalLine('turn with me to Psalm 150 verse 6')
        wait(500)
        d.onProvisionalLine('turn with me to Psalm 150 verse 6 Let every thing that hath breath')
      })
    ).toEqual([['Psalms 150:6', 500]])
  })
})

describe('a chapter heard without its verse', () => {
  /*
   * 8 Oct, a Wednesday Bible study: a chapter said alone goes to the panel at
   * its first verse, the place to start, but Auto live put that verse on the
   * screens before the one the preacher went on to name. It is marked, so
   * Auto live leaves it for the operator to send.
   */
  it('is marked as the chapter’s opening, and a verse said outright is not', () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const found: Detection[] = []
    const detector = createDetector(context(), (d: Detection) => found.push(d))
    detector.reset()
    detector.onFinalLine('so turn with me to Psalm 133.')
    vi.advanceTimersByTime(20_000)
    detector.onFinalLine('and John 3:16 says for God so loved the world')
    vi.advanceTimersByTime(20_000)
    expect(found.map((d) => [d.ref, d.chapterOpening === true])).toEqual([
      ['Psalms 133:1', true],
      ['John 3:16', false]
    ])
  })
})
