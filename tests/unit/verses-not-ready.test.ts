/**
 * A reference understood before the bible has finished loading.
 *
 * The translation is loaded in the background so the window can open, and
 * until it has, every verse lookup comes back empty. A detection with no
 * words behind it used to be dropped where it was found — silently, with no
 * error anywhere and nothing on the screens to say so.
 *
 * Measured on a recorded service, that cost the first several minutes of a
 * sermon: "Genesis 1 verse 1" reached the detector twice, was parsed
 * correctly, and vanished. This holds the recovery: understood now, shown as
 * soon as the words exist.
 */
import { describe, expect, it } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import { findBook } from '../../src/main/services/bible/books'
import type { Detection, Verse, VerseRef } from '../../src/shared/types'

/** Enough of a context for tier 1; tier 2 is switched off. */
const contextWith = (verses: () => Verse[]): Parameters<typeof createDetector>[0] =>
  ({
    settings: () => ({
      bible: {
        defaultTranslation: 'KJV',
        paraphrase: { enabled: false, strict: true, mode: 'offline', threshold: 75, minChunkWords: 6, maxChunkWords: 0 },
        general: { addDetectedToHistory: false }
      }
    }),
    emit: () => undefined,
    toast: () => undefined,
    services: {
      bible: {
        parse: (text: string): VerseRef[] => {
          const m = /\b([A-Za-z]+)\s+(\d{1,3}):(\d{1,3})\b/.exec(text)
          const book = m ? findBook(m[1]) : undefined
          if (!m || !book) return []
          return [{ book: book.name, bookIndex: book.index, chapter: Number(m[2]), verse: Number(m[3]) }]
        },
        verses,
        semantic: async () => []
      }
    }
  }) as unknown as Parameters<typeof createDetector>[0]

const verseOf = (): Verse[] =>
  [
    {
      book: 'Genesis',
      bookIndex: 1,
      chapter: 1,
      verse: 1,
      ref: 'Genesis 1:1',
      text: 'In the beginning God created the heaven and the earth.'
    }
  ] as unknown as Verse[]

describe('a reference read before the bible is ready', () => {
  it('is kept, and shown once the words can be fetched', () => {
    let ready = false
    const found: Detection[] = []
    const detector = createDetector(
      contextWith(() => (ready ? verseOf() : [])),
      (d) => found.push(d)
    )
    detector.reset()

    detector.onFinalLine('turn with me to Genesis 1:1 this morning')
    expect(found, 'a lookup that came back empty should not have raised anything yet').toHaveLength(0)

    // The background load finishes, and the preacher says something else.
    ready = true
    detector.onFinalLine('and that is where everything begins')

    expect(found.map((d) => d.ref), 'the reference was understood and then lost').toContain('Genesis 1:1')
  })

  it('gives up on it eventually rather than raising it much later', () => {
    const found: Detection[] = []
    const detector = createDetector(
      contextWith(() => []),
      (d) => found.push(d)
    )
    detector.reset()
    detector.onFinalLine('turn with me to Genesis 1:1 this morning')
    // Still nothing to fetch, several lines later.
    for (const line of ['one', 'two', 'three']) detector.onFinalLine(`and so we say ${line}`)
    expect(found, 'a reference nobody can resolve must not accumulate').toHaveLength(0)
  })

  it('forgets what it was holding when the session restarts', () => {
    let ready = false
    const found: Detection[] = []
    const detector = createDetector(
      contextWith(() => (ready ? verseOf() : [])),
      (d) => found.push(d)
    )
    detector.reset()
    detector.onFinalLine('turn with me to Genesis 1:1 this morning')

    detector.reset()
    ready = true
    detector.onFinalLine('a new service, and nobody has said anything yet')
    expect(found, 'a reference from the last service reached this one').toHaveLength(0)
  })
})
