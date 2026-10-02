/**
 * The next verse on a stage screen.
 *
 * With a verse up from the Bible, "next" is the verse after it in the same
 * translation: after a range, the one after its last; across a chapter's end,
 * the next chapter's first; across a book's end, the next book's first; and
 * nothing after Revelation 22:21. Looked up from memory only, so a stage
 * screen never holds a publish back on a disk read — a translation still
 * being read in answers "not yet", and the program asks again when it is in.
 */
import { describe, expect, it, vi } from 'vitest'
import type { ProgramContent, Verse } from '@shared/types'
import { nextScriptureOf, type VerseAfter } from '@shared/stage'

// The Bible store pulls in Electron for its dialogs; the row walk needs none of it.
vi.mock('electron', () => ({ app: { getPath: (): string => '' }, dialog: {}, shell: {} }))
const { rowAfter } = await import('../../src/main/services/bible/store')

/** A small Bible in canonical order: book index, chapter, verses. */
const CANON: Array<[number, string, number, number]> = [
  [1, 'Genesis', 1, 3],
  [1, 'Genesis', 2, 2],
  [2, 'Exodus', 1, 2],
  [45, 'Romans', 8, 6],
  [66, 'Revelation', 22, 21]
]
const rows = CANON.flatMap(([b, , c, n]) => Array.from({ length: n }, (_, i) => ({ b, c, v: i + 1, t: `${b}:${c}:${i + 1}` })))
const chapters = new Map<number, { start: number; end: number }>()
rows.forEach((row, i) => {
  const key = row.b * 1000 + row.c
  const span = chapters.get(key)
  if (span) span.end = i + 1
  else chapters.set(key, { start: i, end: i + 1 })
})
const doc = { verses: rows, chapters }
const bookName = (b: number): string => CANON.find(([i]) => i === b)?.[1] ?? '?'

/** The lookup the program is given, over the small Bible: KJV is in memory, NIV not yet, ESV not installed. */
const lookup: VerseAfter = (translation, at) => {
  if (translation === 'ESV') return null
  if (translation === 'NIV') return undefined
  const row = rowAfter(doc, at)
  if (!row) return null
  return {
    ref: `${bookName(row.b)} ${row.c}:${row.v}`,
    bookIndex: row.b,
    book: bookName(row.b),
    chapter: row.c,
    verse: row.v,
    text: row.t,
    translation
  }
}

const verse = (b: number, c: number, v: number): Verse => ({
  ref: `${bookName(b)} ${c}:${v}`,
  bookIndex: b,
  book: bookName(b),
  chapter: c,
  verse: v,
  text: `${b}:${c}:${v}`,
  translation: 'KJV'
})
const passage = (verses: Verse[], translation = 'KJV', ref = verses[0]!.ref): ProgramContent => ({
  type: 'scripture',
  verses,
  ref,
  translation
})
const nextRef = (content: ProgramContent): string | null | undefined => {
  const next = nextScriptureOf(content, lookup)
  return next === undefined ? undefined : next === null ? null : next.ref
}

describe('the next verse', () => {
  it('is the verse after one verse', () => {
    expect(nextRef(passage([verse(1, 1, 1)]))).toBe('Genesis 1:2')
    const next = nextScriptureOf(passage([verse(1, 1, 1)]), lookup)!
    expect(next).toMatchObject({ type: 'scripture', translation: 'KJV', verses: [{ verse: 2, text: '1:1:2' }] })
    expect(next.verses).toHaveLength(1)
  })

  it('is the verse after the last of a range', () => {
    const romans = [1, 2, 3, 4].map((v) => verse(45, 8, v))
    expect(nextRef(passage(romans, 'KJV', 'Romans 8:1-4'))).toBe('Romans 8:5')
  })

  it('crosses a chapter end to the next chapter’s first verse', () => {
    expect(nextRef(passage([verse(1, 1, 3)]))).toBe('Genesis 2:1')
  })

  it('crosses a book end to the next book’s first verse', () => {
    expect(nextRef(passage([verse(1, 2, 2)]))).toBe('Exodus 1:1')
  })

  it('is nothing after Revelation 22:21', () => {
    expect(nextRef(passage([verse(66, 22, 21)]))).toBeNull()
    expect(nextRef(passage([verse(66, 22, 20)]))).toBe('Revelation 22:21')
  })

  it('is nothing in a translation that is not installed, and not yet in one still being read in', () => {
    expect(nextRef(passage([verse(1, 1, 1)], 'ESV'))).toBeNull()
    expect(nextRef(passage([verse(1, 1, 1)], 'NIV'))).toBeUndefined()
  })

  it('is licensed when the verse up is', () => {
    const licensed = { ...passage([verse(1, 1, 1)]), licensed: true } as ProgramContent
    expect(nextScriptureOf(licensed, lookup)).toMatchObject({ licensed: true })
    expect(nextScriptureOf(passage([verse(1, 1, 1)]), lookup)).not.toHaveProperty('licensed')
  })

  it('is nothing for a note, a message, an empty passage or nothing up', () => {
    expect(nextScriptureOf({ type: 'note', note: { id: 'n', type: 'point', text: 'x' } as never }, lookup)).toBeNull()
    expect(nextScriptureOf({ type: 'message', text: 'x' }, lookup)).toBeNull()
    expect(nextScriptureOf(passage([] as Verse[], 'KJV', 'John 3:16'), lookup)).toBeNull()
    expect(nextScriptureOf(null, lookup)).toBeNull()
  })
})

describe('the row after a verse', () => {
  it('walks the canonical order', () => {
    expect(rowAfter(doc, { bookIndex: 45, chapter: 8, verse: 6 })).toMatchObject({ b: 66, c: 22, v: 1 })
    expect(rowAfter(doc, { bookIndex: 66, chapter: 22, verse: 21 })).toBeNull()
  })

  it('finds a next verse for a verse the translation leaves out, and none for a chapter it does not have', () => {
    // Genesis 1 has three verses here: "1:2.5" is past 1:2, so 1:3 follows.
    expect(rowAfter(doc, { bookIndex: 1, chapter: 1, verse: 2.5 })).toMatchObject({ c: 1, v: 3 })
    // A verse past the end of the chapter still follows on to the next chapter.
    expect(rowAfter(doc, { bookIndex: 1, chapter: 1, verse: 40 })).toMatchObject({ c: 2, v: 1 })
    expect(rowAfter(doc, { bookIndex: 9, chapter: 1, verse: 1 })).toBeNull()
  })
})
