/**
 * → and ← on the Bible screen, with a verse up.
 *
 * The verse beside the one up goes up, into the next or previous chapter at
 * the ends of one. The Bible store clamps a chapter past the book's last to
 * the last, so asking for the chapter after Matthew 28 gives Matthew 28 back:
 * → on 28:20 put 28:1 on every screen. The fake below clamps the same way.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Verse } from '../../src/shared/types'
import { useStore } from '../../src/renderer/src/store'

/** Verses in each chapter, and verses this translation leaves out. */
const BOOKS: Record<string, { index: number; chapters: number[]; omitted?: string[] }> = {
  Genesis: { index: 1, chapters: [31, 25] },
  Matthew: { index: 40, chapters: [25, 23, 17, 25, 48, 34, 29, 34, 38, 42, 30, 50, 58, 36, 39, 28, 27, 35, 30, 34, 46, 46, 39, 51, 46, 75, 66, 20], omitted: ['17:21'] },
  Jude: { index: 65, chapters: [25] }
}

const verse = (book: string, chapter: number, n: number): Verse => ({
  ref: `${book} ${chapter}:${n}`,
  bookIndex: BOOKS[book]!.index,
  book,
  chapter,
  verse: n,
  text: `${book} ${chapter}:${n} text`,
  translation: 'kjv'
})

/** `bible:chapter` as the store answers it: the chapter clamped to the book. */
const chapterOf = (_translation: string, book: string, chapter: number): Verse[] => {
  const known = BOOKS[book]
  if (!known) return []
  const wanted = Math.max(1, Math.min(known.chapters.length, Math.trunc(chapter) || 1))
  const out: Verse[] = []
  for (let n = 1; n <= known.chapters[wanted - 1]!; n++) {
    if (!known.omitted?.includes(`${wanted}:${n}`)) out.push(verse(book, wanted, n))
  }
  return out
}

/** `bible:verses` for one verse, the chapter clamped the same way. */
const versesOf = (translation: string, ref: { book: string; chapter: number; verse: number }): Verse[] =>
  chapterOf(translation, ref.book, ref.chapter).filter((v) => v.verse === ref.verse)

let shown: string[] = []

const up = (...verses: Verse[]): void => {
  useStore.setState({
    program: {
      ...useStore.getState().program,
      content: { type: 'scripture', verses, ref: verses[0]!.ref, translation: 'kjv' }
    }
  })
}

const step = async (delta: 1 | -1): Promise<string[]> => {
  await useStore.getState().stepVerse(delta)
  return shown
}

beforeEach(() => {
  shown = []
  ;(globalThis as unknown as { window: unknown }).window = {
    autosermon: {
      'bible:chapter': async (translation: string, book: string, chapter: number) => chapterOf(translation, book, chapter),
      'bible:verses': async (translation: string, ref: { book: string; chapter: number; verse: number }) =>
        versesOf(translation, ref),
      'program:show': async (content: { ref: string }) => {
        shown.push(content.ref)
      }
    }
  }
})

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

describe('stepping the verse up', () => {
  it('goes to the verse beside it in the chapter', async () => {
    up(verse('Matthew', 5, 3))
    expect(await step(1)).toEqual(['Matthew 5:4'])
    shown = []
    expect(await step(-1)).toEqual(['Matthew 5:2'])
  })

  it('steps from the ends of a passage', async () => {
    up(verse('Matthew', 5, 3), verse('Matthew', 5, 4), verse('Matthew', 5, 5))
    expect(await step(1)).toEqual(['Matthew 5:6'])
    shown = []
    expect(await step(-1)).toEqual(['Matthew 5:2'])
  })

  it('crosses into the next chapter, and back to the last verse of the one before', async () => {
    up(verse('Matthew', 27, 66))
    expect(await step(1)).toEqual(['Matthew 28:1'])
    up(verse('Matthew', 28, 1))
    shown = []
    expect(await step(-1)).toEqual(['Matthew 27:66'])
  })

  it('stays at the end of a book rather than going back to verse 1', async () => {
    up(verse('Matthew', 28, 20))
    expect(await step(1)).toEqual([])
    up(verse('Jude', 1, 25))
    expect(await step(1)).toEqual([])
  })

  it('stays at the start of a book', async () => {
    up(verse('Genesis', 1, 1))
    expect(await step(-1)).toEqual([])
    up(verse('Jude', 1, 1))
    expect(await step(-1)).toEqual([])
  })

  it('steps over a verse the translation leaves out', async () => {
    up(verse('Matthew', 17, 20))
    expect(await step(1)).toEqual(['Matthew 17:22'])
    up(verse('Matthew', 17, 22))
    shown = []
    expect(await step(-1)).toEqual(['Matthew 17:20'])
  })
})
