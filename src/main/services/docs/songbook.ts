/**
 * Turning one choir sheet into many songs.
 *
 * What a music team sends is a single document holding the whole morning: a
 * heading, then eight or nine songs one after another. Importing it as one item
 * gives an eighty-slide monster nobody can navigate, and importing each blank
 * line as a slide gives fragments. Both are useless on a Sunday.
 *
 * So the sheet is read the way a musician reads it. Songs are separated either
 * by numbering — "1.", "2." down the left — or by a blank line where there is
 * no numbering. Within a song the lyrics are cut into slides of a fixed number
 * of lines, because that is how a congregation reads them off a wall: two lines
 * at a time, not one and not a whole verse.
 */
import { tr } from '../../../shared/i18n'
import { sectionInEnglish } from '../../../shared/section-names'
import { headsSongs } from '../../../shared/service-names'
import type { ServiceItem, Slide } from '@shared/types'
import { wordCount } from '@shared/words'
import { namesADay, serviceHeadingIn } from './other-words'
import { canonicalGroup, makeItem, slidesFromChunks, type TextChunk } from '../importers'

/** How many lyric lines share a slide unless the caller says otherwise. */
export const DEFAULT_LINES_PER_SLIDE = 2

/** A song lifted out of a sheet, before it becomes a library item. */
export interface ParsedSong {
  title: string
  /** The lyric lines, blank ones removed. */
  lines: string[]
  /** Where the song started in the source, for reporting. */
  index: number
}

/**
 * Lines that title the sheet rather than belonging to a song.
 *
 * A heading names the day or the service; "Worship" and "Praise" name the part
 * of the morning. Neither is a lyric, and both otherwise become the first slide
 * of the song beneath them.
 */
const SHEET_HEADING =
  /^(?:praise\s*(?:&|and)?\s*worship(?:\s+list)?|worship|praise|hymns?|songs?|thanksgiving(?:\s+praise)?|offering|list)\b[\s:.-]*$/i

const DATED_HEADING =
  /(?:^|\s)(?:list for|service|sunday|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|^\d{1,2}(?:st|nd|rd|th)?\s+service\b|\b\d{4}\s*$/i

/** "1." or "3)" at the start of a line: the sheet's own numbering. */
const NUMBERED = /^\s*(\d{1,2})\s*[.):]\s*(.*)$/

/**
 * A section label the singers use — "Chorus:", "Call:", "Intro:".
 *
 * These stay with the lyric rather than becoming their own slide, but they do
 * mark a group, which is what colours the slide and gives it a hotkey.
 */
const LABELLED = /^\s*([\p{L}][\p{L}\p{M}\d &'’-]{0,20})\s*[:：]\s*(.*)$/u

/** Whether a line is a heading rather than something anybody sings. */
const isHeading = (line: string): boolean => {
  const text = line.trim()
  if (!text) return false
  if (SHEET_HEADING.test(text)) return true
  // "Coro" on its own is the song's chorus, not the choir's part of the service.
  if (headsSongs(text) && sectionInEnglish(text) === text) return true
  // A title line is short and names a date or a service, not a lyric.
  return text.split(/\s+/).length <= 9 && text.length <= 80 && (DATED_HEADING.test(text) || namesADay(text) || serviceHeadingIn(text) !== null)
}

/**
 * A song's name, taken from its first line.
 *
 * Choir sheets do not title their songs; the first line is what everybody calls
 * the song, which is also what the operator will search for. Trailing repeat
 * marks and section labels are dropped because nobody types "(2x)".
 */
export const titleFromFirstLine = (line: string): string => {
  let text = line.trim()
  const labelled = LABELLED.exec(text)
  if (labelled && canonicalGroup(labelled[1])) text = labelled[2].trim() || text
  text = text
    .replace(/\s*\(\s*\d+\s*x\s*\)\s*$/i, '')
    .replace(/\s*[,;]\s*$/, '')
    .trim()
  const words = text.split(/\s+/)
  // Long first lines make unreadable titles in a sidebar; six words is enough
  // to tell two songs apart.
  return (words.length > 7 ? `${words.slice(0, 7).join(' ')}…` : text) || tr('Untitled song')
}

/**
 * Splits a sheet into songs.
 *
 * Numbering wins where the sheet has it, because a numbered sheet often runs
 * songs together without a blank line between them. Where there is none, a
 * blank line is the separator — which is how most sheets are typed.
 */
export const splitSongs = (text: string): ParsedSong[] => {
  const raw = text.replace(/\r\n?/g, '\n').split('\n')
  const lines = raw.map((line) => line.replace(/\s+$/, ''))

  const numbered = lines.filter((line) => NUMBERED.test(line))
  /*
   * Numbering has to actually run in sequence to be numbering.
   *
   * A lyric can begin with a number — "7 days a week" — and one such line is
   * not a numbered sheet. Requiring the numbers to count up from a low start
   * tells a running order from a coincidence.
   */
  const marks = numbered.map((line) => Number(NUMBERED.exec(line)?.[1] ?? 0))
  const sequential =
    marks.length >= 3 && marks[0] <= 2 && marks.every((n, i) => i === 0 || n === marks[i - 1] + 1)

  const songs: ParsedSong[] = []
  let current: string[] = []
  let startedAt = 0

  const flush = (): void => {
    const body = current.filter((line) => line.trim())
    current = []
    if (!body.length) return
    songs.push({ title: titleFromFirstLine(body[0]), lines: body, index: songs.length })
  }

  lines.forEach((line, at) => {
    const trimmed = line.trim()

    if (sequential) {
      const mark = NUMBERED.exec(line)
      if (mark) {
        flush()
        startedAt = at
        const rest = mark[2].trim()
        if (rest) current.push(rest)
        return
      }
      /*
       * A heading ends the song above it here too.
       *
       * It used to be dropped only when nothing was being collected, which is
       * true of the headings at the top of a sheet and false of every one
       * after that. The list the choir sent for the 6th of September runs
       * Worship, then Praise numbered one to six, then Worship again — and
       * that last heading arrived while song six was still collecting, so the
       * closing worship song was glued onto the end of it and the word
       * "Worship" itself became line thirteen of nineteen. An operator gets
       * one item holding two songs, and a slide with a section heading on it
       * for a congregation to sing.
       */
      if (isHeading(trimmed)) {
        flush()
        return
      }
      if (trimmed) current.push(trimmed)
      return
    }

    if (!trimmed) {
      flush()
      return
    }
    if (isHeading(trimmed)) {
      // A heading ends whatever came before it and belongs to nothing.
      flush()
      return
    }
    if (!current.length) startedAt = at
    current.push(trimmed)
  })
  flush()
  void startedAt

  return songs
}

/**
 * Cuts a song's lines into slides.
 *
 * A label at the head of a line ("Chorus:", "Call:") names the group the slide
 * belongs to and is kept in the text, because the singers read it.
 */
export const songSlides = (lines: string[], perSlide = DEFAULT_LINES_PER_SLIDE): Slide[] => {
  const size = Math.max(1, Math.min(12, Math.round(perSlide)))
  const chunks: TextChunk[] = []

  for (let i = 0; i < lines.length; i += size) {
    const block = lines.slice(i, i + size)
    const chunk: TextChunk = { text: block.join('\n') }
    for (const line of block) {
      const labelled = LABELLED.exec(line)
      const group = labelled ? canonicalGroup(labelled[1]) : null
      if (group) {
        chunk.group = group
        break
      }
    }
    chunks.push(chunk)
  }

  return slidesFromChunks(chunks)
}

export interface SongbookImport {
  items: ServiceItem[]
  warnings: string[]
}

/**
 * Reads a whole sheet into library items, one per song.
 *
 * `source` names the file so a warning can say which sheet was empty, and it
 * becomes the tag every song from that sheet carries — which is what lets the
 * playlist builder find them again.
 */
export const songbookFromText = (
  text: string,
  source: string,
  perSlide = DEFAULT_LINES_PER_SLIDE,
  tags: string[] = []
): SongbookImport => {
  const songs = splitSongs(text)
  if (!songs.length) return { items: [], warnings: [`${source}: ${tr('no songs could be read from that sheet.')}`] }

  const items = songs.map((song) =>
    makeItem(song.title, 'song', songSlides(song.lines, perSlide), { tags: [...tags] })
  )
  return { items, warnings: [] }
}

/**
 * Whether a document is a sheet of songs.
 *
 * The test is what a sheet looks like from a distance: many short lines, few
 * sentences, and repetition — a chorus is sung twice and typed twice. Prose
 * fails all three, and a run sheet fails the first because its rows are long.
 */
export const looksLikeSongSheet = (text: string): boolean => {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 8) return false

  /*
   * A timetable is not a song sheet.
   *
   * Run sheets pass the short-lines test easily — their rows are terse — and
   * the only thing that reliably separates them is the clock down the left.
   * Nobody sings in 24-hour time.
   */
  const timed = lines.filter((line) => /\b\d{1,2}[:.]\d{2}\s*(?:am|pm)?\b/i.test(line)).length
  if (timed >= 4 && timed / lines.length > 0.25) return false

  /*
   * Lyrics are lines, prose is sentences.
   *
   * The bar on line length is not tight, because a chorus written out as one
   * long line is common — "Who dey talk wetin God nor talk / we are going
   * higher every day" is one line of one song. What carries the decision is
   * that the sheet divides into several songs at all; the two ratios only rule
   * out documents that are plainly paragraphs of prose.
   */
  const short = lines.filter((line) => wordCount(line) <= 14).length / lines.length
  const sentences = lines.filter((line) => /[.!?]\s|[.!?]$|[。！？]/.test(line)).length / lines.length

  return short > 0.7 && sentences < 0.4 && splitSongs(text).length >= 3
}
