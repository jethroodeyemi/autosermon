/**
 * Two verses from one sermon (29 Nov 2026) that the settled words got wrong.
 *
 * "Psalm eighteen from verse four. Psalm 18 from verse 44.": the preacher put
 * himself right in one breath. The re-reads cover the last few seconds, so the
 * unsettled words held only the second reference and raised 18:44; when the
 * paragraph settled, 18:4 was new in it and went up over the verse being read.
 * What the settled words name before a reference already up, the speaker has
 * moved past.
 *
 * "In the book of 2 Kings, chapter 1. Chapter 4 from verse 8 to 37.": the comma
 * after the book hid the whole reference, and nothing went up.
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

/** Each step a line of unsettled ('p') or settled ('f') words, half a second apart, as updates come while someone speaks; what went up, in order. */
const raised = (steps: Array<['p' | 'f', string, number?]>): string[] => raisedWhen(steps).map((r) => r.ref)

/** The same, with when each went up: milliseconds after the first step. A third item is the seconds of quiet heard after the newest word. */
const raisedWhen = (steps: Array<['p' | 'f', string, number?]>): Array<{ ref: string; at: number }> => {
  const found: Array<{ ref: string; at: number }> = []
  vi.useFakeTimers()
  const t0 = Date.now()
  const detector = createDetector(
    {
      settings: () => ({ bible: { defaultTranslation: 'KJV', paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minWords: 6, maxWords: 24 } } }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined } }
    } as never,
    (d) => found.push({ ref: d.ref, at: Date.now() - t0 })
  )
  detector.reset()
  try {
    for (const [kind, line, quiet] of steps) {
      if (kind === 'p') detector.onProvisionalLine(line, undefined, quiet)
      else detector.onFinalLine(line)
      vi.advanceTimersByTime(500)
    }
    vi.advanceTimersByTime(10_000)
  } finally {
    vi.useRealTimers()
  }
  return found
}

describe('a reference the speaker has moved past', () => {
  it('does not go up after the one he moved on to', () => {
    const settled = 'Psalm eighteen from verse four. Psalm 18 from verse 44. The Bible says, as soon as they hear of me, they shall obey me.'
    expect(
      raised([
        ['p', 'Psalm 18 from verse 44.'],
        ['p', 'Psalm 18 from verse 44. The Bible says,'],
        ['f', settled]
      ])
    ).toEqual(['Psalms 18:44'])
  })

  it('still goes up when nothing after it was up already', () => {
    expect(raised([['f', 'Psalm eighteen from verse four. The Bible says, I will love thee, O Lord.']])).toEqual(['Psalms 18:4'])
  })

  it('still goes up when it was said after the one up', () => {
    const found = raised([
      ['p', 'Turn to Romans 8:28. And'],
      ['f', 'Turn to Romans 8:28. And then Genesis 50:20 says, ye thought evil against me.']
    ])
    expect(found).toEqual(['Romans 8:28', 'Genesis 50:20'])
  })
})

describe('the verse put right', () => {
  /*
   * The 29 Nov replay word for word: the re-read heard "verse forty four" while
   * "verse four" was being said, the settled words then read four, and the
   * preacher said 44 again with the book left out.
   */
  it('goes back up when the speaker says it again', () => {
    const found = raised([
      ['p', 'Lord, we command they give way now in the name of Jesus. Psalm eighteen from verse forty four'],
      ['f', 'Lord, we command they give way now in the name of Jesus. Psalm eighteen from verse four.'],
      ['p', 'Psalm eighteen from verse four. Eighteen from'],
      ['p', 'Psalm eighteen from verse four. Eighteen from verse forty four'],
      ['p', 'Psalm eighteen from verse four. Eighteen from verse forty four the Bible']
    ])
    expect(found).toEqual(['Psalms 18:44', 'Psalms 18:4', 'Psalms 18:44'])
  })

  it('only once, so two readings of a number cannot take turns', () => {
    const found = raised([
      ['p', 'Turn with me to John 3:16'],
      ['p', 'Turn with me to John 3:15'],
      ['p', 'Turn with me to John 3:16'],
      ['p', 'Turn with me to John 3:15'],
      ['p', 'Turn with me to John 3:16 for God']
    ])
    expect(found).toEqual(['John 3:16', 'John 3:15', 'John 3:16'])
  })

  it('is read with its book when the chapter is said again in digits', () => {
    expect(raised([['f', 'Romans chapter 8 verse 28. 8 and verse 29 says, for whom he did foreknow.']])).toEqual(['Romans 8:28', 'Romans 8:29'])
  })

  it('waits for a tens still being said', () => {
    const found = raised([
      ['p', 'Psalm eighteen from verse'],
      ['p', 'Psalm eighteen from verse forty'],
      ['p', 'Psalm eighteen from verse forty four']
    ])
    expect(found).toEqual(['Psalms 18:44'])
  })

  it('nor one nothing follows for a moment', () => {
    expect(raised([['p', 'Psalm eighteen from verse'], ['p', 'Psalm eighteen from verse forty']])).toEqual(['Psalms 18:40'])
  })

  it('nor one the speaker closed', () => {
    expect(raised([['p', 'Psalm eighteen from verse forty.'], ['p', 'Psalm eighteen from verse forty. The Bible']])).toEqual(['Psalms 18:40'])
  })

  // 27 Sep, word for word: "four" was the front of "fourteen" for half a second.
  it('waits for a teen still being said', () => {
    const found = raised([
      ['p', 'of the Lord is risen upon thee. Matthew'],
      ['p', 'of the Lord is risen upon thee. Matthew five four'],
      ['p', 'of the Lord is risen upon thee. Matthew five fourteen says']
    ])
    expect(found).toEqual(['Matthew 5:14'])
  })

  it('and in digits', () => {
    expect(raised([['p', 'Turn to Psalm 18:4'], ['p', 'Turn to Psalm 18:44 the Bible']])).toEqual(['Psalms 18:44'])
  })

  it('a units word nothing follows for a moment is the verse, a moment later', () => {
    expect(raisedWhen([['p', 'Matthew five four']])).toEqual([{ ref: 'Matthew 5:4', at: 700 }])
  })

  it('and goes up with the next words when they come sooner', () => {
    expect(raisedWhen([['p', 'Matthew five four'], ['p', 'Matthew five four blessed are they that mourn']])).toEqual([{ ref: 'Matthew 5:4', at: 500 }])
  })

  /*
   * The recogniser says how much it heard after the newest word began. On the
   * 560 ms stream the wait for the next update cost a quarter of the references
   * named over five services 0.6 s (12 Dec).
   */
  it('a units word heard with quiet after it is the whole number at once', () => {
    expect(raisedWhen([['p', 'Matthew five four', 0.5]])).toEqual([{ ref: 'Matthew 5:4', at: 0 }])
  })

  it('but waits when its teen may still be coming', () => {
    const found = raised([
      ['p', 'of the Lord is risen upon thee. Matthew five four', 0.2],
      ['p', 'of the Lord is risen upon thee. Matthew five fourteen says', 0.3]
    ])
    expect(found).toEqual(['Matthew 5:14'])
  })

  it('and a tens waits longer, its units being a word of their own', () => {
    expect(raised([['p', 'Psalm eighteen from verse forty', 0.5], ['p', 'Psalm eighteen from verse forty four', 0.2]])).toEqual(['Psalms 18:44'])
    expect(raisedWhen([['p', 'Psalm eighteen from verse forty', 0.8]])).toEqual([{ ref: 'Psalms 18:40', at: 0 }])
  })

  it('a units word after a tens, or closed, is the whole number at once', () => {
    expect(raisedWhen([['p', 'Psalm eighteen from verse forty four']])).toEqual([{ ref: 'Psalms 18:44', at: 0 }])
    expect(raisedWhen([['p', 'Matthew five four.']])).toEqual([{ ref: 'Matthew 5:4', at: 0 }])
    // "Three" and "five" are not heard as the front of anything.
    expect(raisedWhen([['p', 'Matthew five three']])).toEqual([{ ref: 'Matthew 5:3', at: 0 }])
  })
})

describe('a comma after the book', () => {
  it('is not the end of the reference', () => {
    const found = raised([['f', 'In the book of 2 Kings, chapter 1. Chapter 4 from verse 8 to 37. She is called a Shunammite woman.']])
    expect(found).toContain('2 Kings 4:8-37')
    expect(found.some((ref) => ref.startsWith('2 Kings 1'))).toBe(false)
  })

  it('nor is "in" between the book and its chapter', () => {
    expect(raised([['f', 'How do I know? Second Timothy In chapter 1, verse 7, it said we are not given the spirit of fear.']])).toEqual(['2 Timothy 1:7'])
  })

  it('only with "chapter" after it', () => {
    expect(raised([['f', 'He was the king, chapter after chapter of his life.']])).toEqual([])
  })
})

describe('a range whose chapter was lost', () => {
  // 6 Dec: Mark 5:21-24 with the 5 never heard. Cut into 2:1 it put up Mark 2:1-24.
  it('is not cut into a chapter and verse', () => {
    expect(raised([['f', "And that's from Mark 21 to 24 and 35 to 43. And as he came, he got a report."]])).toEqual([])
  })

  it('while a run-together reference still is', () => {
    expect(raised([['f', 'Turn to Philippians 419 to 20 and read it with me.']])).toEqual(['Philippians 4:19-20'])
  })
})
