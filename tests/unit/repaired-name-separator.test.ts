/**
 * A separator repair that only works once the book has its name back.
 *
 * Every rewrite inside `normaliseForDetection` is gated on `findBook`, so one
 * misheard name vetoes all of them at once. The recogniser wrote Zechariah as
 * "Secreia", the comma in "Secreia 4, 7" survived, the line parsed as the bare
 * chapter, and Zechariah 4:1 went up twice for a service that read 4:7.
 *
 * This drives the detector rather than the rewrites, because the fault was the
 * order tier 1 applies them in: composing them by hand in the right order gets
 * the verse on either side of the fix and proves nothing.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { BibleDocument, Verse, VerseRef } from '../../src/shared/types'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { parseReferences } from '../../src/main/services/bible/parser'
import { createDetector } from '../../src/main/services/transcription/detect'

let text: Map<string, string>

beforeAll(() => {
  const kjv = JSON.parse(
    readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')
  ) as BibleDocument
  text = new Map(kjv.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
})

/** The KJV, read the way the real BibleStore reads it. */
const versesFor = (translation: string, ref: VerseRef): Verse[] => {
  const book = bookByIndex(ref.bookIndex ?? 0) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return []
  const first = Math.max(1, ref.verse ?? 1)
  const last = Math.min(ref.endVerse ?? first, verseCount(book.index, ref.chapter))
  const out: Verse[] = []
  for (let verse = first; verse <= last; verse += 1) {
    const found = text.get(`${book.index}|${ref.chapter}|${verse}`)
    if (found === undefined) continue
    out.push({
      ref: `${book.name} ${ref.chapter}:${verse}`,
      bookIndex: book.index,
      book: book.name,
      chapter: ref.chapter,
      verse,
      text: found,
      translation
    })
  }
  return out
}

const detected = (line: string): string[] => {
  const found: string[] = []
  const detector = createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minWords: 6, maxWords: 24 }
        }
      }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined } }
    } as never,
    (d) => found.push(d.ref)
  )
  detector.reset()
  detector.onFinalLine(line)
  return found
}

describe('a misheard book standing in front of a comma', () => {
  /*
   * Verbatim from the s13 replay, 44:09 in. The tail matters: the line has to
   * end on something other than a bare number, or it is held for the pending
   * window instead of being read where it stands.
   */
  const said =
    'verse 7. What does it say? Secreia 4, 7. Can you get this quickly? Secreia 4, 7. ' +
    'It said, who are thou mountain before Serubaba? It said, thou shall become what? ' +
    'Now, two years ago, 3.5 million'

  it('reaches the verse that was read, not the top of the chapter', () => {
    expect(detected(said)).toEqual(['Zechariah 4:7'])
  })

  it('is the verse the mountain is in', () => {
    // Zechariah 4:7 is "Who art thou, O great mountain? before Zerubbabel".
    expect(versesFor('KJV', parseReferences('Zechariah 4:7')[0])[0].text).toMatch(/great mountain/)
  })
})
