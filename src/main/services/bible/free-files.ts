/**
 * What the free translations' files need before they read as the printed Bible.
 *
 * They were made by people counting verses as the King James does. Where a
 * translation counts otherwise, its own number was left in the text, or two
 * verses were put in one place; where it prints two together, or leaves one
 * out, the place was filled with a mark. They were typed by hand, too: words
 * run together, letters came out broken, a paragraph's mark stayed. On a
 * screen those are wrong verses and stray letters.
 */
import { MENDS } from './free-mends'
import type { VerseRow } from './kjv'

/** The place of a verse printed with the one before it: "same as above", "see above", "same as verse 12", and the Union Version files' bare "a". */
const WITH_LAST = /^(?:a|상동|\(앞절과 동일\)|\d+절과 (?:상동|같음)|[見见]上[節节]|[併并]入上[節节])$/
/** The place of a verse the translation leaves out. */
const LEFT_OUT = /^(?:[-–—]|\[なし\]|\(없음\))$/
/** A translator's note or the next psalm's title, left in a verse with its tags. */
const ASIDE = /\s*&lt;(note|title)\b[^&]*&gt;.*?&lt;\/\1&gt;/gu
/** Marks a file has round a word that are no part of it, and "(51-12)", the Hebrew number of a verse. */
const STRAY = /\(\d+-\d+\)\s*|&lt;\w+&gt;|\]\([^)]*\)\}|[\\{}]/gu

/**
 * The number a verse has in print: "(30:1) Môi-se nói" (Vietnamese),
 * "[ (Psalms 46:12) De HEERE … ]" (Dutch).
 */
const PRINTED = /\[\s*\((?:\d )?\p{L}[\p{L} ]* (\d+):(\d+)\)\s*|(?:^|\s)\((\d+):(\d+)\)\s*/gu

/** The verses of a file whose text holds their printed numbers, under those numbers. */
const asNumbered = (rows: readonly VerseRow[]): VerseRow[] =>
  rows.flatMap((row) => {
    const out: VerseRow[] = []
    let at = 0
    let place = { c: row.c, v: row.v }
    const take = (end: number): void => {
      const t = row.t.slice(at, end).replace(/\s*\]\s*$/, '').trim()
      if (t) out.push({ b: row.b, ...place, t })
    }
    for (const mark of row.t.matchAll(PRINTED)) {
      take(mark.index)
      at = mark.index + mark[0].length
      place = { c: Number(mark[1] ?? mark[3]), v: Number(mark[2] ?? mark[4]) }
    }
    if (at === 0) return [row]
    take(row.t.length)
    return out
  })

/** A mark at the end of a verse that opens the next one. */
const OPENS_NEXT = /\s*([[〔「『（]|（有古卷加：)$/u

/** Chinese and Japanese set their own marks, with no space at them. */
const UNSPACED = /^(?:zh|ja)/

/** The slips any of the files has: a paragraph's mark, spaces where print has none, and none where it has one. */
const tidied = (t: string, language: string): string => {
  if (UNSPACED.test(language)) return t
  const dashed = t
    .replace(/¶\s*/g, '')
    .replace(/--+/g, '—')
    .replace(/[,:]\s*(?=[,;:])/g, '')
    .replace(/ +(?=[,)\]]|\.(?!\.))/g, '')
    .replace(/([([]) +/g, '$1')
    .replace(/([,;:!?])(?=\p{L})/gu, '$1 ')
    .replace(/(?<=\p{Ll})\.(?=\p{Lu})/gu, '. ')
    .replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ')
    // "first- fruits", but "Erz- und Eisenwerk" and "rechter- of linkerhand".
    .replace(/(?<=\p{L})- (?=\p{L})(?!(?:und|oder|en|of)\b)|(?<=\p{L}) -(?=\p{L})/gu, '-')
    .replace(/(^|[^\p{L}\s] )-(?=\p{L})/gu, '$1— ')
  // French has a space before these.
  return language === 'fr' ? dashed : dashed.replace(/(?<![—–-]) +(?=[;:!?])/g, '')
}

/** What is known of a free file. */
export interface FreeFile {
  id?: string
  language?: string
  /** Its text holds the numbers its verses have in print. */
  numbered?: true
  /** Verses printed with the one before them that it has nothing for, as "book:chapter:verse". */
  joined?: readonly string[]
}

/** A free file's rows as the Bible prints them. */
export const asPrinted = (rows: readonly VerseRow[], { id = '', language = '', numbered, joined = [] }: FreeFile = {}): VerseRow[] => {
  const out: VerseRow[] = []
  const mended = rows.map((row) => ({ ...row, t: (MENDS[id] ?? []).reduce((text, [found, printed]) => text.replaceAll(found, printed as string), row.t) }))
  let opened = ''
  for (const row of numbered ? asNumbered(mended) : mended) {
    const mark = row.t.trim()
    if (LEFT_OUT.test(mark)) continue
    const last = out.at(-1)
    if (WITH_LAST.test(mark) && last && last.b === row.b && last.c === row.c) {
      last.to = row.v
      continue
    }
    const whole = opened + tidied(row.t.replace(ASIDE, '').replace(STRAY, ''), language).trim()
    opened = OPENS_NEXT.exec(whole)?.[1] ?? ''
    const t = whole.replace(OPENS_NEXT, '')
    if (t) out.push({ ...row, t })
  }
  for (const [b, c, v] of joined.map((place) => place.split(':').map(Number) as [number, number, number])) {
    const before = out.find((row) => row.b === b && row.c === c && row.v === v - 1)
    if (before) before.to = v
  }
  return out
}
