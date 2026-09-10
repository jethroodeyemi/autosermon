/**
 * A citation reaches the screens before the recogniser has settled on it.
 *
 * The preacher names the passage and then reads it, so the verse has to be up
 * before he is a sentence in. Until now the detector was shown nothing until
 * the words had settled, which costs `COMMIT_LAG_SECONDS` on top of the pass —
 * and over a measured worship set that is the whole difference between the two
 * paths: a slide moved on unsettled words in 0.95 seconds, and everything
 * settled took 1.67.
 *
 * What makes it safe is what it will not act on. A reference with no verse is
 * what the middle of an utterance looks like, and tier 2 is not run here at
 * all: a paraphrase is a guess about wording, and wording is exactly what is
 * still changing.
 */
import { describe, expect, it } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import { parseReferences } from '../../src/main/services/bible/parser'
import type { Detection } from '../../src/shared/types'

const verse = (book: string, bookIndex: number, chapter: number, n: number): unknown => ({
  book,
  bookIndex,
  chapter,
  verse: n,
  ref: `${book} ${chapter}:${n}`,
  text: 'the words of that verse'
})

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
      bible: {
        // The real parser, so the test asks about the detector and not a stub.
        parse: (text: string) => parseReferences(text),
        verses: (_t: string, ref: { book: string; chapter: number; verse?: number }) => [
          verse(ref.book, 0, ref.chapter, ref.verse ?? 1)
        ],
        semantic: async () => []
      },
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

describe('a reference in words that have not settled', () => {
  it('reaches the screens', () => {
    expect(raised((d) => d.onProvisionalLine('open with me to Romans chapter 8 verse 1'))).toContain('Romans 8:1')
  })

  /*
   * "In Ezekiel 37" is what the middle of an utterance looks like: the verse
   * is in the next window. Acting on it would put a chapter up and correct it
   * a second later, which is worse than waiting a second.
   */
  it('will not act on a chapter with no verse', () => {
    expect(raised((d) => d.onProvisionalLine('turn with me to Ezekiel 37'))).toEqual([])
  })

  /*
   * The verse has to belong to the reference being raised. A paragraph that
   * had already cited Philippians 4:19 let "the book of Romans 10" through as
   * Romans 10:1 on the GPU run of s14 — a bare chapter reads as its first
   * verse — a second before the preacher said 13.
   */
  it('will not raise a bare chapter because the paragraph cited a verse earlier', () => {
    const earlier = 'the book of Philippians 4:19 says everything that you need God can supply the book of Romans 10'
    expect(raised((d) => d.onProvisionalLine(earlier))).toEqual(['Philippians 4:19'])
    expect(raised((d) => d.onProvisionalLine(`${earlier} 13 says`))).toEqual(['Philippians 4:19', 'Romans 10:13'])
  })

  it('says nothing about words with no reference in them', () => {
    expect(raised((d) => d.onProvisionalLine('and that is what the Lord has done for us'))).toEqual([])
  })

  /*
   * The settled reading of the same words arrives a few seconds later and must
   * not put the same verse up again — a verse outranks a song slide and holds
   * the screen, so a repeat costs a congregation the thing it replaced.
   */
  it('does not raise it a second time when the words settle', () => {
    const refs = raised((d) => {
      d.onProvisionalLine('open with me to Romans chapter 8 verse 1')
      d.onFinalLine('open with me to Romans chapter 8 verse 1')
    })
    expect(refs).toEqual(['Romans 8:1'])
  })
})

describe('when the words behind a verse were heard', () => {
  /*
   * A verse's trip to the screens is measured from this, so it has to be the
   * time of the words that raised it, on whichever path raised it.
   */
  it('travels with the verse from either path', () => {
    const found: Detection[] = []
    const detector = createDetector(context(), (d) => found.push(d))
    detector.reset()
    detector.onProvisionalLine('open with me to Romans chapter 8 verse 1', 1_000)
    detector.onFinalLine('and in John chapter 3 verse 16 he says', 2_000)
    expect(found.map((d) => [d.ref, d.heardAt, d.settled])).toEqual([
      ['Romans 8:1', 1_000, false],
      ['John 3:16', 2_000, true]
    ])
  })
})
