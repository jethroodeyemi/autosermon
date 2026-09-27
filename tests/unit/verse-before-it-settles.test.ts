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
import { afterEach, describe, expect, it, vi } from 'vitest'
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

describe('a paragraph that goes on growing', () => {
  afterEach(() => vi.useRealTimers())

  /*
   * The unsettled line is the whole paragraph so far, every time. On 27 Sep
   * "Isaiah 60 verse 1" opened a paragraph that went on to Matthew 5:14, and
   * once the ten-second echo guard lapsed Isaiah went up again, twice, over
   * the verse being read.
   */
  it('raises a reference once, however long the paragraph runs on', () => {
    vi.useFakeTimers()
    const refs = raised((d) => {
      const opening = 'we read on in that Isaiah 60 verse 1 arise shine for thy light is come'
      d.onProvisionalLine(opening)
      vi.advanceTimersByTime(6_000)
      const more = `${opening} and Matthew 5:14 says`
      d.onProvisionalLine(more)
      vi.advanceTimersByTime(6_000)
      d.onProvisionalLine(`${more} you are the light of the world`)
      vi.advanceTimersByTime(10_000)
      d.onProvisionalLine(`${more} you are the light of the world a city set on a hill`)
    })
    expect(refs).toEqual(['Isaiah 60:1', 'Matthew 5:14'])
  })

  /*
   * The recogniser revises the last words as it goes. A changed last word
   * left the two lines sharing no run at the seam, and the whole paragraph
   * came back as new — Revelation 19:11 again, fifteen seconds on.
   */
  it('reads a revised last word as a revision, not a new paragraph', () => {
    vi.useFakeTimers()
    const refs = raised((d) => {
      const opening = 'we see that in Revelation 19:11 God is going to split the skies riding on a white'
      d.onProvisionalLine(opening)
      vi.advanceTimersByTime(11_000)
      d.onProvisionalLine(`${opening} stall`)
      d.onProvisionalLine(`${opening} stallion`)
    })
    expect(refs).toEqual(['Revelation 19:11'])
  })

  /*
   * A long paragraph settles as a whole, after the echo guard has let the
   * verse go. Its settled reading is the same words, not the verse said again.
   */
  it('does not raise it again when the words take long to settle', () => {
    vi.useFakeTimers()
    const refs = raised((d) => {
      d.onProvisionalLine('God answers every single prayer Jeremiah 33 verse 3 says call unto me')
      vi.advanceTimersByTime(13_000)
      d.onFinalLine('God answers every single prayer Jeremiah 33 verse 3 says call unto me and I will answer thee')
    })
    expect(refs).toEqual(['Jeremiah 33:3'])
  })

  /*
   * Said again is new again: the speaker who goes back to the verse wants it
   * back, and that is the newest words naming it, not the oldest.
   */
  it('raises it again when the speaker names it again', () => {
    vi.useFakeTimers()
    const refs = raised((d) => {
      const opening = 'Isaiah 60 verse 1 arise shine and Matthew 5:14 you are the light'
      d.onProvisionalLine(opening)
      vi.advanceTimersByTime(12_000)
      d.onProvisionalLine(`${opening} so back to Isaiah 60:1`)
    })
    expect(refs).toEqual(['Isaiah 60:1', 'Matthew 5:14', 'Isaiah 60:1'])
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
