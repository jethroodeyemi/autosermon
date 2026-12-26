/**
 * The reading followed on the screens, a verse at a time (8 Dec 2026).
 *
 * A passage asked for as a range goes up as its first verse
 * (shared/passage.ts, `oneVerseAtATime`), and this moves the screens on as
 * the reader goes: bible/read-along.ts decides from the words heard, and this
 * owns the rest — whether there is a reading to follow, the chapter's words,
 * and the screens. One verse asked for is followed too, past its end only on
 * plainer evidence, since a preacher reads on as often as they stop; a
 * reading that runs on into the next chapter is followed into it.
 *
 * Only with Auto live on and verses among what it may put up, and Settings →
 * Bible → Reading on: otherwise the screens are the operator's, and an arrow
 * walks the passage. Nothing moves while the room sings, since a sung psalm
 * is a verse's words in order.
 */
import { ReadAlong, type ReadAlongMove } from '../bible/read-along'
import { log } from '../../log'
import type { ServiceContext } from '../../context'
import type { ProgramContent, Verse } from '../../../shared/types'

type Scripture = Extract<ProgramContent, { type: 'scripture' }>

export interface ReadingFollower {
  /**
   * The paragraph `id` so far, `final` once the recogniser has settled it.
   * After the verse detector has had it, so a passage it names goes up first.
   */
  hear: (id: string, text: string, final: boolean, heardAt?: number) => void
  /** A verse of scripture is up and is being followed: the room's "next verse" is then done, not offered. */
  following: () => boolean
  /**
   * Whether a "next verse" just settled has been followed already: the
   * screens went on to the next verse moments ago, as the reader finished the
   * one before or began the one after, and that verse is still up.
   */
  answered: () => boolean
  /** A new transcript: what the last one was following, and what its operator took over, is over. */
  reset: () => void
}

/**
 * How long a move answers a "next verse": one made as the reader finished a
 * verse comes just before the words, which settle some three seconds after
 * they are said; one made on the next verse's opening comes just after them.
 * A reader who has read a whole verse since asks for the one after it.
 */
const ANSWERS_AFTER_END_MS = 8_000
const ANSWERS_AFTER_NEXT_MS = 5_000

interface Following {
  /** What it follows: the version, the chapter, and the reading's range in it. */
  key: string
  /** The book and chapter, in any version: an operator's verse in it is a reading taken over. */
  chapter: string
  /** The reading as the screens name it (passageKey). */
  passage: string
  /** The show it last knew of (program lastShow): one after it, by the operator, takes the reading over. */
  seq: number
  verses: Map<number, Verse>
  reader: ReadAlong
}

/**
 * A reading that runs on into the next chapter ("John 3:31 to 4:6") has that
 * chapter's first verses after this one's last, numbered on from here so the
 * two chapters' verse numbers do not meet.
 */
const ONWARD_FROM = 1000
const ONWARD_VERSES = 3

/**
 * The reading's range in the chapter of the verse up, and whether it runs on
 * into the next chapter; one verse asked for is its own.
 */
const rangeOf = (content: Scripture, verse: Verse): { first: number; last: number; runsOn: boolean } => {
  const alone = { first: verse.verse, last: verse.verse, runsOn: false }
  const reading = content.reading
  if (!reading || reading.bookIndex !== verse.bookIndex) return alone
  const lastChapter = reading.endChapter ?? reading.chapter
  if (verse.chapter < reading.chapter || verse.chapter > lastChapter) return alone
  const first = verse.chapter === reading.chapter ? reading.verse : 1
  const runsOn = verse.chapter < lastChapter
  const last = runsOn
    ? Number.MAX_SAFE_INTEGER
    : (reading.endVerse ?? (reading.endChapter !== undefined ? Number.MAX_SAFE_INTEGER : reading.verse))
  return { first, last: Math.max(first, last), runsOn }
}

/** The passage a verse up belongs to: the reading, or the verse asked for alone. */
const passageKey = (content: Scripture): string => JSON.stringify(content.reading ?? content.ref)

export const createReadingFollower = (ctx: ServiceContext): ReadingFollower => {
  let current: Following | null = null
  /** The last move: the verse it put up, how, when, and in which passage. */
  let lastMove: { ref: string; why: ReadAlongMove['why']; at: number; passage: string } | null = null
  /** The words last handed over: what had been said when something new went up. */
  let last: { id: string; text: string } | null = null
  /**
   * A reading the operator took over: while the app followed it they put a
   * verse of its chapter up themselves, back to the verse being explained or
   * on to another, and from then its verses are theirs to move (user, 9 Dec
   * 2026: "the app stops auto navigating through the rest of the bible range
   * as it would then be up to the operator to go to the next verse"). It
   * stays theirs while the verse up is in that chapter, whoever put it there;
   * a new range, or another chapter, is a new reading, and is followed.
   */
  let takenOver: { chapter: string; passage: string } | null = null
  const chapterKey = (verse: Verse, chapter = verse.chapter): string => `${verse.bookIndex}|${chapter}`
  /** A range named afresh, not the reading `passage`: a verse on its own, or one kept in that reading, is not. */
  const newRange = (content: Scripture, passage: string): boolean =>
    content.reading !== undefined && passageKey(content) !== passage
  /** Whether the verse up is in the reading the operator took over. */
  const theirs = (content: Scripture, chapter: string): boolean =>
    takenOver !== null && takenOver.chapter === chapter && !newRange(content, takenOver.passage)

  const allowed = (): boolean => {
    if (ctx.settings().bible.general.followReading === false) return false
    const director = ctx.services.director?.state()
    if (director?.autoLive !== true || director.singingNow === true) return false
    return (director.autoLiveKinds ?? ctx.settings().bible.general.autoLiveKinds ?? ['verse']).includes('verse')
  }

  /** The verse up, when one verse of scripture is. */
  const verseUp = (): { content: Scripture; verse: Verse } | null => {
    const content = ctx.services.program?.state().content
    if (content?.type !== 'scripture' || content.verses.length !== 1) return null
    return { content, verse: content.verses[0]! }
  }

  const chapterOf = (translation: string, verse: Verse, chapter = verse.chapter): Verse[] => {
    try {
      return (
        ctx.services.bible?.verses(translation, {
          book: verse.book,
          bookIndex: verse.bookIndex,
          chapter,
          verse: 1,
          endVerse: 999
        }) ?? []
      ).filter((v) => v.chapter === chapter)
    } catch {
      return []
    }
  }

  const holdMs = (): number | undefined => {
    const seconds = ctx.settings().display.autoClearSeconds
    return seconds && seconds > 0 ? seconds * 1000 : undefined
  }

  return {
    hear(id, text, final, heardAt) {
      const before = last
      last = { id, text }
      const up = allowed() ? verseUp() : null
      if (!up) {
        current = null
        return
      }
      const { content, verse } = up
      const translation = content.translation || verse.translation
      const range = rangeOf(content, verse)
      const key = `${translation}|${verse.bookIndex}|${verse.chapter}|${range.first}|${range.last}`
      const chapter = chapterKey(verse)
      const shown = ctx.services.program?.lastShow?.()
      // The operator put a verse of the reading being followed up themselves, since the follower last looked.
      if (
        shown?.byOperator &&
        current !== null &&
        current.chapter === chapter &&
        current.seq !== shown.seq &&
        !newRange(content, current.passage)
      ) {
        takenOver = { chapter, passage: current.passage }
        log.info(`reading: ${content.ref} put up by the operator; the reading is theirs`)
      }
      if (theirs(content, chapter)) {
        current = null
        return
      }
      takenOver = null
      if (current?.key !== key) {
        const verses = chapterOf(translation, verse)
        if (!verses.some((v) => v.verse === verse.verse)) {
          current = null
          return
        }
        const onward = range.runsOn ? chapterOf(translation, verse, verse.chapter + 1).slice(0, ONWARD_VERSES) : []
        const numbered: Array<[number, Verse]> = [
          ...verses.map((v): [number, Verse] => [v.verse, v]),
          ...onward.map((v): [number, Verse] => [ONWARD_FROM + v.verse, v])
        ]
        const reader = new ReadAlong(
          numbered.map(([n, v]) => ({ verse: n, text: v.text })),
          range,
          verse.verse
        )
        // What had been said when it went up named the passage, or belongs to the verse before it.
        if (before) reader.skip(before.id, before.text)
        current = { key, chapter, passage: passageKey(content), seq: shown?.seq ?? 0, verses: new Map(numbered), reader }
        // Another passage: what was done for the last one answers nothing said about this one.
        if (lastMove?.passage !== passageKey(content)) lastMove = null
      } else if (current.reader.shown !== verse.verse) current.reader.moved(verse.verse)
      if (shown) current.seq = shown.seq

      const move = current.reader.hear(id, text, final, Date.now())
      if (!move) return
      const next = current.verses.get(move.verse)
      if (!next) return
      const moved = ctx.services.program?.show(
        { ...content, verses: [next], ref: next.ref, followed: true },
        { holdMs: holdMs(), rank: 'verse', heardAt, settled: final }
      )
      // Refused by a higher claim on the screens: the next word heard puts the follower back where the screens are.
      if (moved === false) return
      // Its own show, not the operator's.
      current.seq = ctx.services.program?.lastShow?.().seq ?? current.seq
      lastMove = { ref: next.ref, why: move.why, at: Date.now(), passage: passageKey(content) }
      log.info(`reading: ${next.ref} (${move.why}${final ? '' : ', unsettled'})`)
    },

    following() {
      if (!allowed()) return false
      const up = verseUp()
      // A reading the operator took over is theirs: "next verse" is then theirs to do, or the room's.
      return up !== null && !theirs(up.content, chapterKey(up.verse))
    },

    answered() {
      // A verse gone back to, or jumped to, answers no 'next verse' asked for.
      if (!lastMove || lastMove.why === 'jump' || lastMove.why === 'back') return false
      const content = ctx.services.program?.state().content
      const upRef = content?.type === 'scripture' && content.verses.length === 1 ? content.verses[0]!.ref : null
      if (lastMove.ref !== upRef) return false
      return Date.now() - lastMove.at < (lastMove.why === 'end' ? ANSWERS_AFTER_END_MS : ANSWERS_AFTER_NEXT_MS)
    },

    reset() {
      current = lastMove = last = takenOver = null
    }
  }
}
