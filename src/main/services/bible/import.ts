/**
 * Reading translations in the formats other Bible software writes.
 *
 * - USFM, one book per file as Paratext and most open Bible projects publish
 *   it (`\id`, `\c`, `\v`), with notes, cross references and headings dropped
 *   and character styles reduced to their words.
 * - OSIS XML, in both of its verse forms: the container
 *   `<verse osisID="Gen.1.1">…</verse>` and the milestone pair
 *   `<verse sID="Gen.1.1" osisID="Gen.1.1"/>…<verse eID="Gen.1.1"/>`.
 * - Comma-separated tables, `Book,Chapter,Verse,Text` with or without a
 *   header, quoted fields included.
 * - One verse per line, tab- or |-separated or written out ("Gen 1:1 …").
 *
 * Every reader returns loose verse rows in the canon's numbering; the store
 * hands them to `buildDocument`, which orders, deduplicates and clamps them
 * the same way for every source. Pure — no file system and no Electron — so
 * the unit tests call these directly.
 */
import { BOOKS, findBook } from './books'
import { bookInAnyLanguage } from './spoken'
import type { VerseRow } from './kjv'

/* ------------------------------------------------------------ book codes */

/** USFM 3 book identifiers for the 66 books, in canonical order. */
export const USFM_BOOKS: readonly string[] = [
  'GEN', 'EXO', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT', '1SA', '2SA', '1KI', '2KI', '1CH', '2CH',
  'EZR', 'NEH', 'EST', 'JOB', 'PSA', 'PRO', 'ECC', 'SNG', 'ISA', 'JER', 'LAM', 'EZK', 'DAN', 'HOS',
  'JOL', 'AMO', 'OBA', 'JON', 'MIC', 'NAM', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL', 'MAT', 'MRK', 'LUK',
  'JHN', 'ACT', 'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP', 'COL', '1TH', '2TH', '1TI', '2TI', 'TIT',
  'PHM', 'HEB', 'JAS', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD', 'REV'
]

/** OSIS book identifiers for the 66 books, in canonical order. */
export const OSIS_BOOKS: readonly string[] = [
  'Gen', 'Exod', 'Lev', 'Num', 'Deut', 'Josh', 'Judg', 'Ruth', '1Sam', '2Sam', '1Kgs', '2Kgs', '1Chr',
  '2Chr', 'Ezra', 'Neh', 'Esth', 'Job', 'Ps', 'Prov', 'Eccl', 'Song', 'Isa', 'Jer', 'Lam', 'Ezek',
  'Dan', 'Hos', 'Joel', 'Amos', 'Obad', 'Jonah', 'Mic', 'Nah', 'Hab', 'Zeph', 'Hag', 'Zech', 'Mal',
  'Matt', 'Mark', 'Luke', 'John', 'Acts', 'Rom', '1Cor', '2Cor', 'Gal', 'Eph', 'Phil', 'Col',
  '1Thess', '2Thess', '1Tim', '2Tim', 'Titus', 'Phlm', 'Heb', 'Jas', '1Pet', '2Pet', '1John',
  '2John', '3John', 'Jude', 'Rev'
]

const USFM_INDEX = new Map(USFM_BOOKS.map((code, i) => [code, i + 1]))
const OSIS_INDEX = new Map(OSIS_BOOKS.map((code, i) => [code.toLowerCase(), i + 1]))

/**
 * A book named any way a table might name it: a canonical name or alias, a
 * USFM or OSIS identifier, its name in another language, or its number 1–66.
 * 0 when it is none of those.
 */
export const resolveBookCell = (raw: string): number => {
  const s = raw.trim()
  if (!s) return 0
  if (/^\d+$/.test(s)) {
    const n = Number(s)
    return n >= 1 && n <= BOOKS.length ? n : 0
  }
  return USFM_INDEX.get(s.toUpperCase()) ?? OSIS_INDEX.get(s.toLowerCase()) ?? findBook(s)?.index ?? bookInAnyLanguage(s)?.index ?? 0
}

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * Verse text once its markup is gone. A note that sat against a word leaves a
 * space where it was — "without form , and void" — and no typography puts
 * one before a comma or a full stop.
 */
const verseText = (text: string): string => collapse(text).replace(/ ([,.])/g, '$1').replace(UNSPACED_BREAK, '')
/** Where a line of Chinese or Japanese was broken at its own punctuation, which needs no space. The one the Union Version prints before 神 stays. */
const UNSPACED_BREAK = /(?<=[。、，；：！？」』）]) (?!神)(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}「『（])| (?=[。、，；：！？」』）])/gu

/** Tags round words within a line, where nothing stood between them and the next letter. Any other tag parts words. */
const WITHIN_LINE = /<\/?(?:w|seg|hi|divineName|transChange|foreign|name|q|a|abbr|inscription|mentioned|gr|style)\b[^>]*>/gi

/* ----------------------------------------------------------------- USFM */

/**
 * Spans whose content is never verse text: footnotes, endnotes, cross
 * references, study notes, figures, alternate and published verse and chapter
 * numbers, and inline quotation references. They close with the same marker
 * and a star, and a footnote may run across lines.
 */
const USFM_DROPPED = /\\(f|fe|ef|x|ex|fig|va|vp|ca|rq)\s[\s\S]*?\\\1\*/g

/** `\w gracious|strong="H2587"\w*` — the attributes before a closing marker. */
const USFM_ATTRIBUTES = /\|[^\\\n]*?(?=\\\+?[a-z]+\d*\*)/gi

/**
 * Paragraph markers whose line is not verse text: identification, titles,
 * headings, parallel references, Psalm superscriptions, introductions and
 * remarks. Matched only at the start of a line, where a character style
 * cannot be mistaken for one.
 */
const USFM_HEADING =
  /^(?:ide|h\d?|toca?\d|rem|sts|usfm|restore|mte?\d?|ms\d?|mr|sr?|s\d|r|d|sp|sd\d?|cl|cp|cd|imte?\d?|is\d?|ipi?|imi?|ipq|imq|ipr|iq\d?|ib|ili\d?|iot|io\d?|iex|ie|periph|lit|qa|qd)$/

/** Markers that start a paragraph, a poetic line or a table cell. */
const USFM_BREAKS =
  /^(?:p|pi\d?|pm[ocr]?|pc|pr|ph\d?|po|m|mi|nb|b|q\d?|qr|qc|qm\d?|li\d?|lh|lf|lim\d?|tr|th\d?|thr\d?|tc\d?|tcr\d?|cls)$/

/** Every marker: optional `+` (nested style), a name, an optional closing star. */
const USFM_MARKER = /\\(\+?)([a-z]+\d*)(\*?)/gi

export interface UsfmResult {
  rows: VerseRow[]
  /** The book identifiers the file declared, in order. */
  books: string[]
}

/**
 * Verse rows out of USFM text.
 *
 * Verses are cut at `\v` and `\c`; a verse split into parts (`\v 1a`,
 * `\v 1b`) stays one verse, and a bridge (`\v 1-2`) is one text filed under its
 * first number. A book that is not one of the 66 — the deuterocanon, front matter,
 * a glossary — contributes nothing.
 */
export const rowsFromUsfm = (raw: string): UsfmResult => {
  const text = raw.replace(/^﻿/, '').replace(USFM_DROPPED, ' ').replace(USFM_ATTRIBUTES, '')
  const rows: VerseRow[] = []
  const books: string[] = []

  let book = 0
  let chapter = 0
  let verse = 0
  let to = 0
  let buf: string[] = []

  const flush = (): void => {
    const t = verseText(buf.join('').replace(/~/g, ' ').replace(/\/\//g, ' '))
    buf = []
    if (!book || !verse || !t) return
    const c = chapter || (BOOKS[book - 1]?.chapters === 1 ? 1 : 0)
    if (!c) return
    rows.push(to > verse ? { b: book, c, v: verse, t, to } : { b: book, c, v: verse, t })
  }

  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine
    const lead = /^\s*\\([a-z]+\d*)(?=[\s\\]|$)/i.exec(line)
    if (lead) {
      const name = lead[1].toLowerCase()
      if (name === 'id') {
        flush()
        const code = /^\s*\\id\s+(\S+)/i.exec(line)?.[1]?.toUpperCase().slice(0, 3) ?? ''
        book = USFM_INDEX.get(code) ?? 0
        if (code) books.push(code)
        chapter = 0
        verse = 0
        continue
      }
      if (USFM_HEADING.test(name)) {
        // A heading runs to the end of its line, unless a chapter or verse
        // starts later on the same line.
        const resume = /\\[cv]\s/.exec(line.slice(lead[0].length))
        if (!resume) continue
        line = line.slice(lead[0].length + resume.index)
      }
    }

    // A line break is whitespace in USFM: text may continue on the next line.
    const source = ` ${line}`
    let at = 0
    USFM_MARKER.lastIndex = 0
    for (let m = USFM_MARKER.exec(source); m; m = USFM_MARKER.exec(source)) {
      if (verse) buf.push(source.slice(at, m.index))
      at = m.index + m[0].length
      const name = m[2].toLowerCase()
      if (m[3] === '*') continue // the end of a character style; its words are kept

      if (name === 'c' || name === 'v') {
        const num = (name === 'c' ? /^\s+(\d+)\s?/ : /^\s+(\d+)[a-z]?(?:\s*[-–,]\s*(\d+)[a-z]?)?\s?/).exec(
          source.slice(at)
        )
        if (!num) continue
        at += num[0].length
        const n = Number(num[1])
        if (name === 'c') {
          flush()
          chapter = n
          verse = 0
        } else if (n !== verse) {
          flush()
          verse = n
          to = Number(num[2] ?? 0)
        }
        USFM_MARKER.lastIndex = at
        continue
      }

      // Any other opening marker: the one space after it belongs to the marker.
      if (source[at] === ' ') at += 1
      USFM_MARKER.lastIndex = at
      // Paragraph, poetry and table markers separate words; character styles do not.
      if (USFM_BREAKS.test(name)) buf.push(' ')
    }
    if (verse) buf.push(source.slice(at))
  }
  flush()
  return { rows, books }
}

/**
 * A name for a set of USFM files, from what their file names share once each
 * file's own book code and numbering are taken out: `02-GENengwebp.usfm` and
 * `41-MATengwebp.usfm` are both "engwebp". Empty when they share nothing.
 */
export const usfmSetName = (names: string[], codes: string[]): string => {
  const stripped = names.map((name) => {
    let out = name
    for (const code of codes) out = out.replace(new RegExp(code.replace(/[^0-9A-Z]/gi, ''), 'i'), '')
    return out.replace(/^[\d\s._-]+/, '').replace(/[\s._-]+$/, '')
  })
  const first = stripped[0] ?? ''
  return first && stripped.every((s) => s.toLowerCase() === first.toLowerCase()) ? first : ''
}

/* ------------------------------------------------- Zefania and OpenSong */

export interface BibleXmlResult {
  rows: VerseRow[]
  name?: string
  language?: string
}

/** The elements of one tag, with what is inside each: `[whole, attributes, body]`. */
const elements = (xml: string, tag: string): IterableIterator<RegExpMatchArray> =>
  xml.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'gi'))

/**
 * The plain XML Bibles shared between church programs.
 *
 * Zefania (<XMLBIBLE><BIBLEBOOK bnumber bname><CHAPTER cnumber><VERS
 * vnumber>), as Bibles for many programs are handed out, often zipped; and
 * OpenSong's (<bible><b n><c n><v n>), which some sites also give out as
 * .xmm. A book is found by its number, else its name, else, in a file that
 * names neither, by its place. Notes inside a verse are not its words.
 */
export const rowsFromBibleXml = (raw: string, format: 'zefania' | 'opensong'): BibleXmlResult => {
  const xml = raw.replace(/^﻿/, '').replace(/<!--[\s\S]*?-->/g, '')
  const result: BibleXmlResult = { rows: [] }
  const zefania = format === 'zefania'
  const [bookTag, chapterTag, verseTag] = zefania ? ['BIBLEBOOK', 'CHAPTER', 'VERS'] : ['b', 'c', 'v']

  if (zefania) {
    const info = /<INFORMATION\b[\s\S]*?<\/INFORMATION>/i.exec(xml)?.[0] ?? ''
    const title = collapse(decodeXml(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(info)?.[1] ?? ''))
    const language = collapse(/<language\b[^>]*>([\s\S]*?)<\/language>/i.exec(info)?.[1] ?? '')
    if (title) result.name = title
    if (language) result.language = language.toLowerCase()
  }

  let place = 0
  for (const book of elements(xml, bookTag)) {
    place += 1
    const attrs = book[1] ?? ''
    let b: number
    if (zefania && attribute(attrs, 'bnumber') !== undefined) {
      // A number past the 66 (the deuterocanon) is left out, not put in a book's place.
      b = resolveBookCell(attribute(attrs, 'bnumber') ?? '')
    } else {
      const name = attribute(attrs, zefania ? 'bname' : 'n') ?? ''
      b = resolveBookCell(name) || (place <= BOOKS.length ? place : 0)
    }
    if (!b) continue
    for (const chapter of elements(book[2] ?? '', chapterTag)) {
      const c = Number.parseInt(attribute(chapter[1] ?? '', zefania ? 'cnumber' : 'n') ?? '', 10)
      if (!(c > 0)) continue
      for (const verse of elements(chapter[2] ?? '', verseTag)) {
        const v = Number.parseInt(attribute(verse[1] ?? '', zefania ? 'vnumber' : 'n') ?? '', 10)
        const body = (verse[2] ?? '').replace(/<NOTE\b[\s\S]*?<\/NOTE>/gi, ' ').replace(WITHIN_LINE, '').replace(/<[^>]+>/g, ' ')
        const t = verseText(decodeXml(body))
        if (v > 0 && t) result.rows.push({ b, c, v, t })
      }
    }
  }
  return result
}

/* ----------------------------------------------------------------- OSIS */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

const decodeXml = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1))
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[body.toLowerCase()] ?? whole
  })

const attribute = (attrs: string, name: string): string | undefined => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs)
  return m ? (m[1] ?? m[2]) : undefined
}

/** "Gen.1.1", "KJV:Gen.1.1" or "Gen.1.1!a" (`part` a) -> the verse. */
const osisOne = (raw: string): { b: number; c: number; v: number; part: string } | null => {
  const [bare = '', part = ''] = raw.slice(raw.lastIndexOf(':') + 1).split('!')
  const [bookId, c, v] = bare.split('.')
  const b = OSIS_INDEX.get((bookId ?? '').toLowerCase()) ?? 0
  const chapter = Number(c)
  const number = Number(v)
  if (!b || !Number.isInteger(chapter) || !Number.isInteger(number) || chapter < 1 || number < 1) return null
  return { b, c: chapter, v: number, part }
}
/** The first verse of an osisID, and the last of a joined one ("Gen.1.1 Gen.1.2"). */
const osisVerse = (raw: string): { b: number; c: number; v: number; part: string; to?: number } | null => {
  const [first, ...rest] = raw.trim().split(/\s+/).map(osisOne)
  if (!first) return null
  const last = rest.filter((r) => r && r.b === first.b && r.c === first.c && r.v > first.v).at(-1)
  return last ? { ...first, to: last.v } : first
}

export interface OsisResult {
  rows: VerseRow[]
  /** `osisIDWork` on `<osisText>`, when there is one. */
  id?: string
  /** The work's title in the header. */
  name?: string
  /** `xml:lang` on `<osisText>`. */
  language?: string
}

/** Verse rows, and what the header says about the work, out of OSIS XML. */
export const rowsFromOsis = (raw: string): OsisResult => {
  const xml = raw.replace(/^﻿/, '').replace(/<!--[\s\S]*?-->/g, '')
  const result: OsisResult = { rows: [] }

  const osisText = /<osisText\b([^>]*)>/i.exec(xml)
  if (osisText) {
    const work = attribute(osisText[1], 'osisIDWork')?.trim()
    const lang = attribute(osisText[1], 'xml:lang')?.trim()
    if (work) result.id = work
    if (lang) result.language = lang
    const header = /<header\b[\s\S]*?<\/header>/i.exec(xml)?.[0] ?? ''
    for (const block of header.match(/<work\b[\s\S]*?<\/work>/gi) ?? []) {
      const opening = /<work\b([^>]*)>/i.exec(block)?.[1] ?? ''
      if (work && attribute(opening, 'osisWork') !== work) continue
      const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1]
      if (title) result.name = collapse(decodeXml(title.replace(/<[^>]+>/g, ' ')))
      break
    }
  }

  // Nothing inside these is verse text: notes (footnotes and cross
  // references), headings and Psalm titles, and alternative readings.
  const body = xml
    .replace(/<header\b[\s\S]*?<\/header>/gi, ' ')
    .replace(/<(note|title|rdg)\b[^>]*\/>/gi, ' ')
    .replace(/<note\b[\s\S]*?<\/note>/gi, ' ')
    .replace(/<title\b[\s\S]*?<\/title>/gi, ' ')
    .replace(/<rdg\b[\s\S]*?<\/rdg>/gi, ' ')

  const textOf = (from: number, to: number): string =>
    verseText(decodeXml(body.slice(from, to).replace(WITHIN_LINE, '').replace(/<[^>]*>/g, ' ')))
  /** A verse in parts, by its place in the rows: they are read in the verse's own order, which a translation may not print them in. */
  const parted = new Map<string, { row: number; parts: Array<[string, string]> }>()

  let open: { at: number; ref: string } | null = null
  const close = (to: number): void => {
    if (!open) return
    const found = osisVerse(open.ref)
    const t = textOf(open.at, to)
    open = null
    if (!found || !t) return
    const { part, ...where } = found
    if (part) {
      const key = `${where.b}.${where.c}.${where.v}`
      const before = parted.get(key)
      if (before) {
        before.parts.push([part, t])
        result.rows[before.row]!.t = verseText(before.parts.sort((a, b) => a[0].localeCompare(b[0])).map((p) => p[1]).join(' '))
        return
      }
      parted.set(key, { row: result.rows.length, parts: [[part, t]] })
    }
    result.rows.push({ ...where, t })
  }

  const tags = /<verse\b([^>]*?)\/?>|<\/verse\s*>/gi
  for (let m = tags.exec(body); m; m = tags.exec(body)) {
    if (m[0][1] === '/') {
      close(m.index) // the end of a container verse
      continue
    }
    const attrs = m[1] ?? ''
    const eID = attribute(attrs, 'eID')
    if (eID !== undefined) {
      close(m.index) // the end of a milestone verse
      continue
    }
    // The start of a verse, container or milestone; one with nothing to name
    // it is not a verse this reader can place.
    const ref = attribute(attrs, 'osisID') ?? attribute(attrs, 'sID')
    close(m.index)
    if (ref) open = { at: m.index + m[0].length, ref }
  }
  close(body.length)
  return result
}

/* ------------------------------------------------------------------ CSV */

/**
 * Records out of comma- (or semicolon-) separated text: quoted fields, doubled
 * quotes inside them, and line breaks inside quotes, as RFC 4180 has them.
 */
export const parseCsv = (raw: string, delimiter = ','): string[][] => {
  const text = raw.replace(/^﻿/, '')
  const records: string[][] = []
  let record: string[] = []
  let field = ''
  let quoted = false
  let wasQuoted = false

  // Unquoted fields keep their spaces: text that was split on an unquoted
  // comma is joined back together, and "beginning, God" must keep its space.
  const endField = (): void => {
    record.push(field)
    field = ''
    wasQuoted = false
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"' && field.trim() === '' && !wasQuoted) {
      quoted = true
      wasQuoted = true
      field = ''
    } else if (ch === delimiter) {
      endField()
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      endField()
      records.push(record)
      record = []
    } else if (!wasQuoted) {
      field += ch
    }
  }
  if (field !== '' || wasQuoted || record.length > 0) {
    endField()
    records.push(record)
  }
  return records
}

const HEADER_NAMES = {
  book: ['book', 'book name', 'book_name', 'bookname', 'b', 'book id', 'book_id', 'bookid', 'book number', 'book_number', 'booknumber', 'book no'],
  chapter: ['chapter', 'c', 'chap', 'chapter number', 'chapter_number'],
  verse: ['verse', 'v', 'vs', 'verse number', 'verse_number', 'verse num'],
  text: ['text', 't', 'verse text', 'verse_text', 'versetext', 'content', 'scripture', 'words']
} as const

type Columns = { book: number; chapter: number; verse: number; text: number }

/** Column positions when the first record names all four; null otherwise. */
const headerColumns = (cells: string[]): Columns | null => {
  const names = cells.map((c) => c.trim().toLowerCase())
  const find = (wanted: readonly string[]): number => {
    for (const name of wanted) {
      const at = names.indexOf(name)
      if (at >= 0) return at
    }
    return -1
  }
  const cols = {
    book: find(HEADER_NAMES.book),
    chapter: find(HEADER_NAMES.chapter),
    verse: find(HEADER_NAMES.verse),
    text: find(HEADER_NAMES.text)
  }
  return Object.values(cols).every((i) => i >= 0) ? cols : null
}

const int = (cell: string | undefined): number => {
  const s = (cell ?? '').trim()
  return /^\d{1,3}$/.test(s) ? Number(s) : 0
}

const REF_CELL = /^(.+?)\s*(\d{1,3})\s*[:.]\s*(\d{1,3})$/

/**
 * One record read by position: `Book,Chapter,Verse,Text`, the same after a
 * leading id column (`id,b,c,v,t`), or `Book C:V,Text`. Text that was not
 * quoted and holds commas arrives as several cells, so everything after the
 * verse number is the text.
 */
const rowFromPositions = (cells: string[], delimiter: string): VerseRow | null => {
  // Four numbers in front of the text: the first is a row id ("1,1,1,1,In
  // the beginning"), not the book.
  const leadingId = cells.length >= 5 && cells.slice(0, 4).every((cell) => /^\s*\d+\s*$/.test(cell))
  for (const start of leadingId ? [1] : [0, 1]) {
    if (cells.length < start + 4) break
    const b = resolveBookCell(cells[start])
    const c = int(cells[start + 1])
    const v = int(cells[start + 2])
    const t = collapse(cells.slice(start + 3).join(delimiter))
    if (b && c && v && t) return { b, c, v, t }
  }
  if (cells.length >= 2) {
    const ref = REF_CELL.exec(cells[0].trim())
    const b = ref ? resolveBookCell(ref[1]) : 0
    const t = collapse(cells.slice(1).join(delimiter))
    if (ref && b && t) return { b, c: Number(ref[2]), v: Number(ref[3]), t }
  }
  return null
}

const rowFromColumns = (cells: string[], cols: Columns, width: number, delimiter: string): VerseRow | null => {
  const b = resolveBookCell(cells[cols.book] ?? '')
  const c = int(cells[cols.chapter])
  const v = int(cells[cols.verse])
  // The text as the last column may have been split on unquoted commas.
  const t = collapse(
    cols.text === width - 1 ? cells.slice(cols.text).join(delimiter) : (cells[cols.text] ?? '')
  )
  return b && c && v && t ? { b, c, v, t } : null
}

/** Semicolons when the first line plainly uses them, as European spreadsheets do. */
const delimiterOf = (text: string): string => {
  const firstLine = text.slice(0, text.search(/\r?\n|$/))
  const semis = (firstLine.match(/;/g) ?? []).length
  const commas = (firstLine.match(/,/g) ?? []).length
  return semis >= 3 && semis > commas ? ';' : ','
}

/** Verse rows out of a comma-separated table, with or without a header row. */
export const rowsFromCsv = (text: string): VerseRow[] => {
  const delimiter = delimiterOf(text.replace(/^﻿/, ''))
  const records = parseCsv(text, delimiter).filter((r) => r.some((cell) => cell.trim()))
  if (records.length === 0) return []
  const cols = headerColumns(records[0])
  const out: VerseRow[] = []
  for (const cells of cols ? records.slice(1) : records) {
    const row = cols ? rowFromColumns(cells, cols, records[0].length, delimiter) : rowFromPositions(cells, delimiter)
    if (row) out.push(row)
  }
  return out
}

/* -------------------------------------------------- one verse per line */

const LINE_REF = /^\s*([1-5]?\.?\s*\p{L}[\p{L}\p{M}.'’-]*(?:\s+[\p{L}\p{M}.'’-]+)*?)\s*(\d{1,3})\s*[:.,]\s*(\d{1,3})\s*[.)\-\]]?\s+(.+?)\s*$/u

/**
 * Plain-text translations: one verse per line, either delimited
 * (`Gen<TAB>1<TAB>1<TAB>In the beginning…`, or with `|`) or written out
 * (`Gen 1:1 In the beginning…`).
 */
export const rowsFromLines = (text: string): VerseRow[] => {
  const out: VerseRow[] = []
  for (const rawLine of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) continue

    const parts = line.split(/\t|\s*\|\s*/)
    if (parts.length >= 4) {
      const b = resolveBookCell(parts[0])
      const c = Number.parseInt(parts[1], 10)
      const v = Number.parseInt(parts[2], 10)
      const t = collapse(parts.slice(3).join(' '))
      if (b && Number.isFinite(c) && Number.isFinite(v) && t) {
        out.push({ b, c, v, t })
        continue
      }
    }

    const match = LINE_REF.exec(line)
    if (!match) continue
    const book = resolveBookCell(match[1])
    if (!book) continue
    const t = collapse(match[4])
    if (!t) continue
    out.push({ b: book, c: Number.parseInt(match[2], 10), v: Number.parseInt(match[3], 10), t })
  }
  return out
}

/* ------------------------------------------------------------- choosing */

export type TextFormat = 'osis' | 'usfm' | 'zefania' | 'opensong' | 'rows'

/** What a text file holds, from its extension and its first few kilobytes. */
export const sniffFormat = (text: string, ext: string): TextFormat => {
  const e = ext.toLowerCase()
  const head = text.slice(0, 8192)
  if (e === 'osis' || /<osis[\s>]|<osisText[\s>]/.test(head)) return 'osis'
  // The two plain XML Bibles other church programs share (rowsFromBibleXml).
  if (/<XMLBIBLE[\s>]/i.test(head)) return 'zefania'
  if (/<bible[\s>]/i.test(head) && /<b\s+n\s*=/i.test(head)) return 'opensong'
  if (e === 'usfm' || e === 'sfm' || /^\s*\\id\s+\S/m.test(head) || (/\\c\s+\d/.test(head) && /\\v\s+\d/.test(head))) {
    return 'usfm'
  }
  if (e === 'xml' && /<verse\b/.test(text)) return 'osis'
  return 'rows'
}

/**
 * Line-per-verse text, or a comma-separated table — whichever reads more
 * verses out of the file. A written-out line such as "Gen 1:1 In the
 * beginning, God…" has commas in it and reads as nothing in the table, so the
 * two never compete for the same file.
 */
export const rowsFromText = (text: string, ext: string): VerseRow[] => {
  const lines = rowsFromLines(text)
  const tabular = ext.toLowerCase() === 'csv' || /[,;]/.test(text.slice(0, 4096))
  if (!tabular) return lines
  const table = rowsFromCsv(text)
  return table.length > lines.length ? table : lines
}
