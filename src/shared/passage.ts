/**
 * The passage a list of verses covers, as a reference to look it up again —
 * in another version, when the one in use changes.
 */
import type { Verse, VerseRef } from './types'

export const passageOf = (verses: readonly Verse[]): VerseRef => {
  const first = verses[0]
  const last = verses[verses.length - 1] ?? first
  const ref: VerseRef = { book: first.book, bookIndex: first.bookIndex, chapter: first.chapter, verse: first.verse }
  if (last.chapter !== first.chapter) return { ...ref, endChapter: last.chapter, endVerse: last.verse }
  if (last.verse !== first.verse) return { ...ref, endVerse: last.verse }
  return ref
}
