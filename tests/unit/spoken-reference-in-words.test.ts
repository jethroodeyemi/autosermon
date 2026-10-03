/**
 * A reference said in words, with the punctuation a recogniser puts in it.
 *
 * Moonshine punctuates and spells its numbers out, and both break the pass
 * that turns "nineteen" into 19: a comma closes the scripture context, and a
 * name that is also an everyday word — Mark, Acts, Job — never opens one. On
 * fifteen minutes of one recorded sermon that cost the two passages the sermon
 * was built on: "in the book of Mark, Nine, twenty three" put up the top of
 * the chapter, and so did "the book of Mark eleven, Twenty four".
 *
 * The lines here are that sermon's, off .cache/runs/follow-s14-ms0922.jsonl,
 * and the rest guard the forms around them — a count, a list, a name used as
 * an English word, and a number the speaker never finished saying.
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

/** The KJV as the app's BibleStore reads it: a chapter on its own comes back as its opening verse. */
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
  // A chapter at the end of a line waits for its verse; let every wait run out.
  vi.useFakeTimers()
  try {
    fn(detector)
    vi.advanceTimersByTime(10_000)
  } finally {
    vi.useRealTimers()
  }
  return found.map((d) => d.ref)
}

describe('the sermon as Moonshine wrote it', () => {
  it('reads "the book of Mark, Nine, twenty three" as Mark 9:23', () => {
    const line =
      'There is nothing too difficult for God. Jesus said in the book of Mark, Nine, twenty three. If you believe, All things are possible.'
    expect(raised((d) => d.onFinalLine(line))).toEqual(['Mark 9:23'])
  })

  it('reads "the book of Mark eleven, Twenty four" as Mark 11:24', () => {
    const line = 'That all things are possible. The Niv in the book of Mark eleven, Twenty four cents. Jesus says, therefore,'
    expect(raised((d) => d.onFinalLine(line))).toEqual(['Mark 11:24'])
  })

  it('invents no verse for the half of a reference a line was cut at', () => {
    /*
     * The settled line ended there and "Twenty four" came in the next one. The
     * chapter on its own is what the parser has always read out of a spoken
     * number, and it stands; what this rule must not do is finish the
     * reference with a verse nobody has said yet.
     */
    expect(raised((d) => d.onFinalLine('That all things are possible. The Niv in the book of Mark eleven,'))).toEqual(['Mark 11:1'])
  })

  it('reads "Jeremiah, thirty three, first three" as Jeremiah 33:3', () => {
    const line = 'Church, there is no prayer that God, Cannot answer. God answers every single prayer. Jeremiah, thirty three, First three says.'
    expect(raised((d) => d.onFinalLine(line))).toEqual(['Jeremiah 33:3'])
  })

  it('does not split the tens word off the ones word behind it', () => {
    // "Jeremiah, thirty three," is chapter 33, never chapter 30 verse 3.
    expect(raised((d) => d.onFinalLine('God answers every single prayer. Jeremiah, thirty three,'))).not.toContain('Jeremiah 30:3')
  })

  it('reads the numbers after a breath the recogniser wrote as a full stop', () => {
    // NVIDIA's streaming model on s14 at 4289 s; the preacher paused after the book.
    expect(raised((d) => d.onFinalLine('There are hundreds and hundreds of promises in the Bible, church God. First Kings. Eight fifty six says'))).toEqual([
      '1 Kings 8:56'
    ])
  })

  it('reads a chapter given a digit at a time, when "verse" follows it', () => {
    // NVIDIA's streaming model on s14's prayer, word for word; this put up Psalm 1:3.
    expect(raised((d) => d.onFinalLine('Can we open the book of Psalm chapter one three eight verse eight'))).toEqual(['Psalms 138:8'])
    // Not a run that is anything but digits: nineteen twenty is no chapter.
    expect(raised((d) => d.onFinalLine('Turn to Matthew chapter nineteen twenty verse six.'))).not.toContain('Matthew 1920:6')
  })

  it('reads a chapter and verse said either side of a comma', () => {
    expect(raised((d) => d.onFinalLine('and we see that in Revelation nineteen, eleven the heavens open.'))).toEqual(['Revelation 19:11'])
    expect(raised((d) => d.onFinalLine('Turn with me to Psalm one hundred and nineteen, one hundred and five.'))).toEqual(['Psalms 119:105'])
  })
})

describe('the forms around it', () => {
  it('reads no verse onto a name that is also an English word, without the phrase in front of it', () => {
    expect(raised((d) => d.onFinalLine('That is a mark, nine, twenty three of a man who believes.'))).toEqual([])
    // The bare chapter off a spoken number is the parser's, and older than this rule.
    expect(raised((d) => d.onFinalLine('He judges nine, twenty three of them before lunch.'))).not.toContain('Judges 9:23')
  })

  it('does not read a number that is counting something', () => {
    expect(raised((d) => d.onFinalLine('Going back to the book of Acts, two thousand years ago.'))).toEqual([])
    expect(raised((d) => d.onFinalLine('In Genesis, three men came to Abraham.'))).toEqual([])
  })

  it('lets the canon veto a list read as a verse', () => {
    // Psalm 23 has six verses, so 23:24 is impossible and these are three psalms.
    expect(raised((d) => d.onFinalLine('We will sing Psalm twenty three, twenty four and twenty five.'))).not.toContain('Psalms 23:24')
  })

  it('waits for the word after a number still arriving', () => {
    // Run D, follow-s14-gates.jsonl at 4070.7 s: this was on the way to Mark 11:24.
    expect(raised((d) => d.onProvisionalLine('at all things are possible the NIV in the book of Mark 11 21'))).toEqual([])
    expect(raised((d) => d.onProvisionalLine('in the book of Mark 11 21 says Jesus'))).toEqual(['Mark 11:21'])
  })

  it('still reads the spoken forms that never needed a comma', () => {
    expect(raised((d) => d.onFinalLine('John three sixteen, for God so loved the world.'))).toEqual(['John 3:16'])
    expect(raised((d) => d.onFinalLine('the book of philippians four four nineteen says'))).toContain('Philippians 4:19')
  })
})
