/**
 * An ordinal after a chapter is not its verse.
 *
 * On the GPU run of s14 the preacher said "Jeremiah 33:3 says, God says call
 * unto me", and the recogniser wrote "Jeremiah 33 first time", then "Jeremiah
 * 33 first three says". "first" was folded into 1, so Jeremiah 33:1 went up
 * from the unsettled words, stayed on the screens for ninety seconds, and 33:3
 * never did. What sermons actually say is "the 14th verse" or "the 60th
 * chapter": an ordinal is a number where the next word marks it as one, or
 * where it finishes one ("twenty eighth"), and otherwise it is an English word
 * or the front of a book. A "first" between a chapter and a number is the
 * recogniser's "verse".
 *
 * The first seven cases are what the app heard, from the follower logs and
 * captions of recorded services; the rest guard the forms around them.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { BibleDocument, Detection, Verse, VerseRef } from '../../src/shared/types'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { createDetector } from '../../src/main/services/transcription/detect'
import { parseReferences } from '../../src/main/services/bible/parser'

let text: Map<string, string>

beforeAll(() => {
  const kjv = JSON.parse(readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')) as BibleDocument
  text = new Map(kjv.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
})

/**
 * The KJV, read the way the real BibleStore reads it. A chapter named on its
 * own has to come back as its opening verse, as it does in the app, or the
 * detector cannot tell it from a passage.
 */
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
      bible: { parse: (line: string) => parseReferences(line), verses: versesFor, semantic: async () => [] },
      director: { state: () => ({ singingNow: false }) }
    }
  }) as unknown as Parameters<typeof createDetector>[0]

const raised = (fn: (d: ReturnType<typeof createDetector>) => void): string[] => {
  const found: Detection[] = []
  const detector = createDetector(context(), (d) => found.push(d))
  detector.reset()
  fn(detector)
  return found.map((d) => d.ref)
}

/** Run A's paragraph up to the reference, and the passes that followed it. */
const A_BEFORE =
  'It is yours. Whatever you ask of it, believe in church and it will be yours. Some people will say, "I\'ve prayed, God answer. Church, there is no prayer that God cannot answer. God answers every single prayer.'

describe('Jeremiah 33:3 as the app heard it', () => {
  it('raises nothing from "33 first time" in the unsettled words', () => {
    // Run D, follow-s14-gates.jsonl row 6409. This was Jeremiah 33:1, up 89.6 s.
    expect(raised((d) => d.onProvisionalLine('answers every single prayer Jeremiah 33 first time'))).toEqual([])
  })

  it('reads "33 first three says" as 33:3 once it settles', () => {
    // Run D, row 6411.
    expect(raised((d) => d.onFinalLine('answers every single prayer Jeremiah 33 first three says'))).toEqual([
      'Jeremiah 33:3'
    ])
  })

  it('puts up only 33:3 across the passes of run D', () => {
    const refs = raised((d) => {
      d.onProvisionalLine('answers every single prayer Jeremiah 33')
      d.onProvisionalLine('answers every single prayer Jeremiah 33 first time')
      d.onFinalLine('answers every single prayer Jeremiah 33 first three says')
    })
    expect(refs).toEqual(['Jeremiah 33:3'])
  })

  it('reads the digit form, "33, first 3 says", as 33:3', () => {
    // Run C, follow-s14-switch.jsonl row 6464, settled.
    const line =
      'you ask of it, believe in church and it will be yours. Some Some people will say, "I\'ve prayed, God didn\'t answer." there is no prayer that God cannot answer. God answers every single prayer. Jeremiah 33, first 3 says.'
    expect(raised((d) => d.onFinalLine(line))).toEqual(['Jeremiah 33:3'])
  })

  /*
   * Run A, old/follow-s14-gpu-0737.jsonl rows 5661 and 5664. A pass that ends
   * on the number may yet go on "verses", so the unsettled path waits for the
   * word after it, one pass.
   */
  it('waits for the word after the number in the unsettled words', () => {
    expect(raised((d) => d.onProvisionalLine(`${A_BEFORE} Jeremiah 33, first three,`))).toEqual([])
    const refs = raised((d) => {
      d.onProvisionalLine(`${A_BEFORE} Jeremiah 33, first three,`)
      d.onProvisionalLine(`${A_BEFORE} Jeremiah 33, first three says.`)
    })
    expect(refs).toEqual(['Jeremiah 33:3'])
  })

  it('reads "Psalm 126, first two" as the verse asked for', () => {
    // s04, a settled line; the captions say "Psalm 126 verse two please".
    const refs = raised((d) =>
      d.onFinalLine('>> Psalm 126, first two plays. Bible says then our mouths fill with laughter and our tongue with singing.')
    )
    expect(refs).toContain('Psalms 126:2')
    expect(refs).not.toContain('Psalms 126:1')
  })

  it('finds no book of Job in "at my job. Second, after 5 years"', () => {
    // s15's captions, which raised Job 2:1.
    expect(
      raised((d) => d.onFinalLine('at my job . Second, after 5 years at my job and months of silent rejections, God opened the door'))
    ).toEqual([])
  })
})

describe('the forms around it', () => {
  it('keeps an ordinal that finishes a number', () => {
    expect(raised((d) => d.onProvisionalLine('Romans 8 twenty eighth says all things work together'))).toEqual(['Romans 8:28'])
    expect(raised((d) => d.onProvisionalLine('Psalm 119 verse one hundred and fifth'))).toEqual(['Psalms 119:105'])
    expect(raised((d) => d.onProvisionalLine('Revelation 3 twenty first verse'))).toEqual(['Revelation 3:21'])
  })

  it('does not read a count at the end of the unsettled words as the verse', () => {
    expect(raised((d) => d.onProvisionalLine("Let's read Romans 12 first two"))).toEqual([])
    expect(raised((d) => d.onFinalLine("Let's read Romans 12 first two verses."))).not.toContain('Romans 12:2')
  })

  it('does not read a count of anything else as the verse', () => {
    expect(raised((d) => d.onFinalLine('In Genesis 1 first three days God made'))).not.toContain('Genesis 1:3')
  })

  it('leaves a book alias that is also an English word alone', () => {
    expect(raised((d) => d.onFinalLine('Is 5 first 3 better than one?'))).toEqual([])
  })

  it('still reads an ordinal in front of a book', () => {
    // An unsettled "eight" may be the front of "eighteen", so it waits a moment first (detect.ts GROWING_UNITS).
    vi.useFakeTimers()
    try {
      expect(
        raised((d) => {
          d.onProvisionalLine('first John four eight')
          vi.advanceTimersByTime(700)
        })
      ).toEqual(['1 John 4:8'])
    } finally {
      vi.useRealTimers()
    }
    expect(raised((d) => d.onFinalLine('from 3 to 5 second Corinthians 10'))).toEqual(['2 Corinthians 10:3-5'])
    expect(raised((d) => d.onFinalLine('verses 20 to 26 first Corinthians 15'))).toEqual(['1 Corinthians 15:20-26'])
  })

  it('still reads an ordinal the speaker marked as the verse', () => {
    expect(raised((d) => d.onProvisionalLine('Ephesians 5 fourteenth verse'))).toEqual(['Ephesians 5:14'])
  })
})
