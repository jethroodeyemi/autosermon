/**
 * The passage a list of verses covers, as a reference to look it up again —
 * in another version, when the one in use changes.
 */
import type { ProgramContent, Verse, VerseRef } from './types'

export const passageOf = (verses: readonly Verse[]): VerseRef => {
  const first = verses[0]
  const last = verses[verses.length - 1] ?? first
  const ref: VerseRef = { book: first.book, bookIndex: first.bookIndex, chapter: first.chapter, verse: first.verse }
  if (last.chapter !== first.chapter) return { ...ref, endChapter: last.chapter, endVerse: last.verse }
  if (last.verse !== first.verse) return { ...ref, endVerse: last.verse }
  return ref
}

type Scripture = Extract<ProgramContent, { type: 'scripture' }>

/**
 * A passage of more than one verse, put up a verse at a time: its first verse,
 * with the passage kept as the reading the verses after it belong to. One
 * verse, or the setting off, is the passage as it is.
 */
export const oneVerseAtATime = (content: Scripture, followReading: boolean): Scripture => {
  if (!followReading || content.verses.length < 2) return content
  const first = content.verses[0]!
  return { ...content, verses: [first], ref: first.ref, reading: content.reading ?? passageOf(content.verses) }
}

/**
 * A passage the app raised by itself that would take the screens back from
 * the verse a reader was followed to, inside what they are reading: the
 * settled words naming the passage again in another form (Titus 2:11-12 after
 * the unsettled words' 2:11-15, with the reader on 2:12), or an earlier verse
 * of it matched on its words (Psalm 103:2 opens as 103:1 does). The verse being
 * read stays up; on the services audited on 12 Dec these took the screens
 * back for 68 and 27 s.
 *
 * Not from a verse put up for a naming, which a better hearing of the same
 * naming puts right: Proverbs 3:6 heard, then 3:5-6, with the reader on 3:5. Nor for a reference named outright that does not reach the verse up:
 * the reader going back, or elsewhere.
 */
export const takesReadingBack = (raised: { kind: string; verses: readonly Verse[] }, up: ProgramContent | null | undefined): boolean => {
  if (up?.type !== 'scripture' || !up.followed || up.verses.length !== 1) return false
  const at = up.verses[0]!
  const first = raised.verses[0]
  const last = raised.verses[raised.verses.length - 1]
  if (!first || !last || first.bookIndex !== at.bookIndex || first.chapter !== at.chapter || last.chapter !== at.chapter) return false
  if (raised.kind === 'direct') return first.verse < at.verse && last.verse >= at.verse
  return last.verse < at.verse
}

/** Where a verse falls in reading order, to compare places across chapters. */
const place = (chapter: number, verse: number): number => chapter * 1000 + verse

/**
 * A verse stepped to inside the reading that is up, or to the verse either
 * side of the one up, stays part of it, so the reading is followed on from
 * there: "next verse", an arrow, the operator's click on the verse after, a
 * reader going on past the end of the range. Anywhere else is a passage of
 * its own.
 */
export const keepReading = (next: Scripture, before: ProgramContent | null | undefined): Scripture => {
  if (before?.type !== 'scripture' || !before.reading || next.reading || next.verses.length !== 1) return next
  const verse = next.verses[0]!
  const reading = before.reading
  if (verse.bookIndex !== reading.bookIndex) return next
  const at = place(verse.chapter, verse.verse)
  const end = place(reading.endChapter ?? reading.chapter, reading.endVerse ?? (reading.endChapter !== undefined ? 999 : reading.verse))
  const inside = at >= place(reading.chapter, reading.verse) && at <= end
  const up = before.verses.length === 1 ? before.verses[0]! : null
  const beside = up !== null && up.bookIndex === verse.bookIndex && up.chapter === verse.chapter && Math.abs(up.verse - verse.verse) === 1
  return inside || beside ? { ...next, reading } : next
}
