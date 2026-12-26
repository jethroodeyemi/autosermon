/**
 * The bundled King James Version.
 *
 * AutoSermon must be able to put real scripture on a screen the moment it is
 * installed, so a KJV is always present. In order of preference it comes from
 * `resources/bibles/KJV.json` (vendored by `scripts/build-bible.mjs`), then from
 * one of two public-domain sources on the network, and only if both of those
 * fail from the small emergency set at the bottom of this file.
 *
 * The emergency set is the one place in the product where the verse list is
 * incomplete, so it carries `partial: true` and the caller warns the operator.
 * Nothing here ever invents wording: every verse is transcribed KJV text.
 */
import { tr, trn, appLocale } from '../../../shared/i18n'
import { bookInAnyLanguage } from './spoken'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { KJV_BOOKS as BOOKS, findBook, kjvVerseCount } from './books'
import type { AppPaths } from '../../context'
import { renameWhenFree } from '../../rename'
import type { BibleBook, BibleDocument, BibleTranslation } from '@shared/types'

/** A book by the name a file gives it, in whatever language the file is. */
const bookNamed = (name: string): BibleBook | undefined => findBook(name) ?? BOOKS[(bookInAnyLanguage(name)?.index ?? 0) - 1]

export const KJV_ID = 'KJV'
export const KJV_NAME = 'King James Version'

/** Per-book files: .../master/John.json */
const ARULJOHN_BASE = 'https://raw.githubusercontent.com/aruljohn/Bible-kjv/master'
/** Whole-bible file, used when the per-book source is unreachable. */
const SCROLLMAPPER_KJV =
  'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/KJV.json'

const BOOK_TIMEOUT_MS = 20_000
const WHOLE_TIMEOUT_MS = 90_000
/** Enough parallelism to finish 66 files quickly without hammering the host. */
const FETCH_CONCURRENCY = 6
/** A KJV has 31,102 verses; anything near that came from a real download. */
const MIN_COMPLETE_VERSES = 30_000

export type Notify = (level: 'info' | 'success' | 'warn' | 'error', message: string) => void

/** A translation record may be flagged incomplete; the extra field is ours. */
export interface StoredTranslation extends BibleTranslation {
  /** Set when the verse payload is only a sample, never for a real download. */
  partial?: boolean
}

/** One row of a `BibleDocument.verses` array. */
export interface VerseRow {
  b: number
  c: number
  v: number
  t: string
  /** The last verse in this text, where a translation prints verses together ("49:8-9"). */
  to?: number
}

/* ------------------------------------------------------------------ http */

/** `fetch` with a hard deadline; an abort becomes a readable error. */
export const fetchWithTimeout = async (url: string, timeoutMs: number): Promise<Response> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { accept: 'application/json,text/plain,*/*' }
    })
  } catch (err) {
    if (controller.signal.aborted) throw new Error(tr('timed out after {seconds}s', { seconds: Math.round(timeoutMs / 1000) }))
    throw err instanceof Error ? err : new Error(String(err))
  } finally {
    clearTimeout(timer)
  }
}

export type FetchJsonResult = { ok: true; value: unknown } | { ok: false; error: string }

/**
 * Fetch and parse JSON, retrying once. Returns a result rather than throwing so
 * callers can fall through to the next source.
 */
export const fetchJson = (url: string, timeoutMs: number, attempts = 2): Promise<FetchJsonResult> =>
  fetchAs(url, timeoutMs, attempts, async (res) => {
    const text = await res.text()
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new Error('the response was not valid JSON')
    }
  })

/** A file fetched and read by `read`; a refusal or an unreadable answer is tried again. */
export const fetchAs = async <T>(url: string, timeoutMs: number, attempts: number, read: (res: Response) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
  let last = 'unknown error'
  for (let attempt = 0; attempt < Math.max(1, attempts); attempt++) {
    try {
      const res = await fetchWithTimeout(url, timeoutMs)
      if (!res.ok) {
        last = `HTTP ${res.status} ${res.statusText}`.trim()
        continue
      }
      return { ok: true, value: await read(res) }
    } catch (err) {
      last = err instanceof Error ? err.message : String(err)
    }
  }
  return { ok: false, error: last }
}

/* ------------------------------------------------------------ conversion */

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Chapter and verse numbers arrive as numbers in some feeds, strings in others. */
const toInt = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : 0
  if (typeof v === 'string') {
    const n = Number.parseInt(v.trim(), 10)
    return Number.isFinite(n) ? n : 0
  }
  return 0
}

/**
 * A verse as it is read. The free files carry marks that are not the text:
 * the verse's number in the Hebrew count ("(H30:2)", "(H26-34)"), a tag round
 * a quotation ("<FO>"), a space between two Chinese characters.
 * The space before 神 stays: the Union Version is printed with it.
 */
const cleanText = (v: unknown): string =>
  typeof v === 'string'
    ? v
        .replace(/\([HG]\d+[:-]\d+\)|<\/?[A-Za-z]{2}>/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/(?<=[\u4e00-\u9fff，。：；、]) (?=[\u4e00-\u9fff])(?! ?神)/g, '')
        .trim()
    : ''

/**
 * The book a file means. "Revelation of John" is how the free files name the
 * last book, and a file in another language numbers its books ("nr").
 */
const bookInFile = (name: string, nr?: unknown): BibleBook | undefined =>
  bookNamed(name) ?? (/^(the )?(revelation|apocalypse) (of|to) /i.test(name) ? BOOKS[65] : undefined) ?? BOOKS[toInt(nr) - 1]

/** Pull `{verse, text}` rows out of one chapter object. */
const rowsFromChapter = (raw: unknown, bookIndex: number, fallbackChapter: number): VerseRow[] => {
  if (!isRec(raw)) return []
  const chapter = toInt(raw.chapter ?? raw.c ?? raw.num) || fallbackChapter
  const verses = raw.verses ?? raw.v
  const out: VerseRow[] = []
  if (!Array.isArray(verses)) return out
  verses.forEach((entry, i) => {
    if (typeof entry === 'string') {
      const text = cleanText(entry)
      if (text) out.push({ b: bookIndex, c: chapter, v: i + 1, t: text })
      return
    }
    if (!isRec(entry)) return
    const text = cleanText(entry.text ?? entry.t)
    if (!text) return
    const verse = toInt(entry.verse ?? entry.v ?? entry.num) || i + 1
    out.push({ b: bookIndex, c: chapter, v: verse, t: text })
  })
  return out
}

/** Pull every row out of one book object (`{name|book, chapters:[...]}`). */
const rowsFromBook = (raw: unknown, forcedIndex?: number): VerseRow[] => {
  if (!isRec(raw)) return []
  const name = typeof raw.name === 'string' ? raw.name : typeof raw.book === 'string' ? raw.book : ''
  const book = forcedIndex !== undefined ? BOOKS[forcedIndex - 1] : bookInFile(name, raw.nr)
  if (!book) return []
  const chapters = raw.chapters ?? raw.c
  if (!Array.isArray(chapters)) return []
  const out: VerseRow[] = []
  chapters.forEach((chapter, i) => {
    for (const row of rowsFromChapter(chapter, book.index, i + 1)) out.push(row)
  })
  return out
}

/**
 * Every verse row we can find in `raw`, whatever the source shape:
 *
 *  - our own `BibleDocument` (`{verses:[{b,c,v,t}]}`)
 *  - nested `{books:[{name,chapters:[{chapter,verses:[{verse,text}]}]}]}`
 *  - one aruljohn book file (`{book, chapters:[...]}`)
 *  - a flat array of `{book|book_name, chapter, verse, text}`
 *  - the `{resultset:{row:[{field:[id,b,c,v,t]}]}}` SQL export shape
 */
export const rowsFromUnknown = (raw: unknown): VerseRow[] => {
  if (Array.isArray(raw)) {
    const out: VerseRow[] = []
    for (const entry of raw) {
      if (!isRec(entry)) continue
      if (Array.isArray(entry.chapters)) {
        for (const row of rowsFromBook(entry)) out.push(row)
        continue
      }
      const text = cleanText(entry.text ?? entry.t)
      if (!text) continue
      const name = entry.book_name ?? entry.book ?? entry.b
      const book = typeof name === 'string' ? bookInFile(name) : BOOKS[toInt(name) - 1]
      if (!book) continue
      const c = toInt(entry.chapter ?? entry.c)
      const v = toInt(entry.verse ?? entry.v)
      if (c < 1 || v < 1) continue
      out.push({ b: book.index, c, v, t: text })
    }
    return out
  }

  if (!isRec(raw)) return []

  if (Array.isArray(raw.verses) && !Array.isArray(raw.chapters)) {
    const out: VerseRow[] = []
    for (const entry of raw.verses) {
      if (!isRec(entry)) continue
      const text = cleanText(entry.t ?? entry.text)
      if (!text) continue
      const b = toInt(entry.b)
      const c = toInt(entry.c ?? entry.chapter)
      const v = toInt(entry.v ?? entry.verse)
      if (b < 1 || b > BOOKS.length || c < 1 || v < 1) continue
      out.push({ b, c, v, t: text })
    }
    if (out.length > 0) return out
  }

  if (Array.isArray(raw.books)) {
    const out: VerseRow[] = []
    for (const book of raw.books) {
      for (const row of rowsFromBook(book)) out.push(row)
    }
    if (out.length > 0) return out
  }

  if (Array.isArray(raw.chapters)) return rowsFromBook(raw)

  const resultset = raw.resultset
  if (isRec(resultset) && Array.isArray(resultset.row)) {
    const out: VerseRow[] = []
    for (const entry of resultset.row) {
      if (!isRec(entry) || !Array.isArray(entry.field)) continue
      const field = entry.field
      const text = cleanText(field[4])
      const book = toInt(field[1])
      if (!text || book < 1 || book > BOOKS.length) continue
      out.push({ b: book, c: toInt(field[2]), v: toInt(field[3]), t: text })
    }
    if (out.length > 0) return out
  }

  return []
}

export interface BuildOptions {
  name: string
  language?: string
  source?: BibleTranslation['source']
  copyright?: string
  partial?: boolean
  /** Emit all 66 books even where the payload has no verses for them. */
  fullCanon?: boolean
}

const JOEL = 29
const canonKey = (row: VerseRow): number => row.b * 1_000_000 + row.c * 1000 + row.v

/** Whether every verse from the canon's last to this one is there. */
const runsOn = (given: ReadonlySet<number>, row: VerseRow, max: number): boolean => {
  if (row.v > 176) return false
  for (let v = max; v < row.v; v++) if (!given.has(canonKey({ ...row, v }))) return false
  return true
}

/**
 * Turn loose verse rows into a `BibleDocument`: canonical order, no duplicates,
 * chapter numbers clamped to the canon so a bad feed can never produce a
 * "Genesis 51:9". A verse past the King James count is kept when the chapter
 * runs on to it: the Synodal and the Segond divide some chapters elsewhere,
 * and a thousand verses were lost. So is the fourth chapter of Joel, which
 * the Hebrew has and the King James reads on from the second.
 */
export const buildDocument = (id: string, rows: VerseRow[], options: BuildOptions): BibleDocument => {
  const seen = new Set<number>()
  const clean: VerseRow[] = []
  const given = new Set(rows.map(canonKey))
  for (const row of rows) {
    const book = BOOKS[row.b - 1]
    if (!book) continue
    if (row.c < 1 || row.c > (row.b === JOEL ? 4 : book.chapters)) continue
    const max = kjvVerseCount(row.b, row.c)
    if (row.v < 1) continue
    if (max > 0 && row.v > max && !runsOn(given, row, max)) continue
    if (!row.t) continue
    const key = canonKey(row)
    if (seen.has(key)) continue
    seen.add(key)
    clean.push(row)
  }
  clean.sort((a, b) => canonKey(a) - canonKey(b))

  const present = new Set(clean.map((row) => row.b))
  const books: BibleBook[] = (options.fullCanon ? BOOKS : BOOKS.filter((b) => present.has(b.index))).map(
    (book) => ({ ...book, verseCounts: [...book.verseCounts] })
  )

  const translation: StoredTranslation = {
    id,
    name: options.name,
    language: options.language ?? 'en',
    installed: true,
    source: options.source ?? 'download',
    copyright: options.copyright ?? 'Public domain.'
  }
  if (options.partial) translation.partial = true

  return { translation, books, verses: clean }
}

/* ------------------------------------------------------------- downloads */

/** Book file names in the aruljohn repo are the canonical name without spaces. */
const aruljohnFile = (book: BibleBook): string => `${book.name.replace(/\s+/g, '')}.json`

/** Runs `work` over `items` with a fixed number of workers. */
const pooled = async <T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> => {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      out[i] = await work(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return out
}

/** Source 1: one JSON file per book. Tolerates a handful of failures. */
const downloadPerBook = async (notify?: Notify): Promise<VerseRow[]> => {
  let failed = 0
  const results = await pooled([...BOOKS], FETCH_CONCURRENCY, async (book) => {
    const res = await fetchJson(`${ARULJOHN_BASE}/${aruljohnFile(book)}`, BOOK_TIMEOUT_MS)
    if (!res.ok) {
      failed++
      return []
    }
    return rowsFromBook(res.value, book.index)
  })
  if (failed > 0) notify?.('warn', trn(failed, '{n} of 66 books could not be downloaded.', '{n} of 66 books could not be downloaded.'))
  return results.flat()
}

/** Source 2: the whole bible in one file. */
const downloadWhole = async (): Promise<VerseRow[]> => {
  const res = await fetchJson(SCROLLMAPPER_KJV, WHOLE_TIMEOUT_MS)
  return res.ok ? rowsFromUnknown(res.value) : []
}

const writeDocumentAtomic = async (file: string, doc: BibleDocument): Promise<void> => {
  const tmp = `${file}.tmp`
  await writeFile(tmp, JSON.stringify(doc), 'utf8')
  await renameWhenFree(tmp, file)
}

/**
 * Guarantee a usable `KJV.json` in the translations folder. Downloads a
 * public-domain KJV when one is not already there; only when every source is
 * unreachable does it write the partial sample, and it says so out loud.
 */
export async function ensureKjv(paths: AppPaths, notify?: Notify): Promise<void> {
  const file = join(paths.bibles, `${KJV_ID}.json`)

  let rows = await downloadPerBook(notify)
  if (rows.length < MIN_COMPLETE_VERSES) rows = await downloadWhole()

  if (rows.length >= MIN_COMPLETE_VERSES) {
    const doc = buildDocument(KJV_ID, rows, {
      name: KJV_NAME,
      source: 'builtin',
      copyright: 'Public domain.',
      fullCanon: true
    })
    await writeDocumentAtomic(file, doc)
    notify?.('success', trn(doc.verses.length, 'King James Version installed ({n} verses).', 'King James Version installed ({n} verses).', { n: doc.verses.length.toLocaleString(appLocale()) }))
    return
  }

  const doc = buildDocument(KJV_ID, fallbackRows(), {
    name: `${KJV_NAME} (sample)`,
    source: 'builtin',
    copyright: 'Public domain.',
    partial: true,
    fullCanon: true
  })
  await writeDocumentAtomic(file, doc)
  notify?.(
    'warn',
    `Only ${doc.verses.length} sample verses are available. ` +
      'Connect to the internet and install a translation in Settings → Bible & AI.'
  )
}

/* ------------------------------------------------------- offline fallback */

/**
 * Transcribed KJV wording for the passages a service is most likely to need.
 * This list is deliberately short: it exists so the app is never blank, not so
 * it can pass for a Bible. Never add a verse here from memory of the sense —
 * only exact KJV text belongs in this table.
 */
const FALLBACK: ReadonlyArray<readonly [string, number, number, string]> = [
  ['Genesis', 1, 1, 'In the beginning God created the heaven and the earth.'],
  [
    'Genesis',
    1,
    2,
    'And the earth was without form, and void; and darkness was upon the face of the deep. And the Spirit of God moved upon the face of the waters.'
  ],
  ['Genesis', 1, 3, 'And God said, Let there be light: and there was light.'],
  [
    'Genesis',
    1,
    27,
    'So God created man in his own image, in the image of God created he him; male and female created he them.'
  ],
  ['Exodus', 14, 14, 'The LORD shall fight for you, and ye shall hold your peace.'],
  ['Exodus', 20, 3, 'Thou shalt have no other gods before me.'],
  [
    'Deuteronomy',
    6,
    5,
    'And thou shalt love the LORD thy God with all thine heart, and with all thy soul, and with all thy might.'
  ],
  [
    'Deuteronomy',
    31,
    6,
    'Be strong and of a good courage, fear not, nor be afraid of them: for the LORD thy God, he it is that doth go with thee; he will not fail thee, nor forsake thee.'
  ],
  [
    'Joshua',
    1,
    9,
    'Have not I commanded thee? Be strong and of a good courage; be not afraid, neither be thou dismayed: for the LORD thy God is with thee whithersoever thou goest.'
  ],
  [
    'Joshua',
    24,
    15,
    'And if it seem evil unto you to serve the LORD, choose you this day whom ye will serve; whether the gods which your fathers served that were on the other side of the flood, or the gods of the Amorites, in whose land ye dwell: but as for me and my house, we will serve the LORD.'
  ],
  [
    '1 Samuel',
    16,
    7,
    'But the LORD said unto Samuel, Look not on his countenance, or on the height of his stature; because I have refused him: for the LORD seeth not as man seeth; for man looketh on the outward appearance, but the LORD looketh on the heart.'
  ],
  [
    '2 Chronicles',
    7,
    14,
    'If my people, which are called by my name, shall humble themselves, and pray, and seek my face, and turn from their wicked ways; then will I hear from heaven, and will forgive their sin, and will heal their land.'
  ],
  [
    'Psalms',
    1,
    1,
    'Blessed is the man that walketh not in the counsel of the ungodly, nor standeth in the way of sinners, nor sitteth in the seat of the scornful.'
  ],
  [
    'Psalms',
    1,
    2,
    'But his delight is in the law of the LORD; and in his law doth he meditate day and night.'
  ],
  [
    'Psalms',
    1,
    3,
    'And he shall be like a tree planted by the rivers of water, that bringeth forth his fruit in his season; his leaf also shall not wither; and whatsoever he doeth shall prosper.'
  ],
  ['Psalms', 19, 1, 'The heavens declare the glory of God; and the firmament sheweth his handywork.'],
  ['Psalms', 23, 1, 'The LORD is my shepherd; I shall not want.'],
  ['Psalms', 23, 2, 'He maketh me to lie down in green pastures: he leadeth me beside the still waters.'],
  [
    'Psalms',
    23,
    3,
    "He restoreth my soul: he leadeth me in the paths of righteousness for his name's sake."
  ],
  [
    'Psalms',
    23,
    4,
    'Yea, though I walk through the valley of the shadow of death, I will fear no evil: for thou art with me; thy rod and thy staff they comfort me.'
  ],
  [
    'Psalms',
    23,
    5,
    'Thou preparest a table before me in the presence of mine enemies: thou anointest my head with oil; my cup runneth over.'
  ],
  [
    'Psalms',
    23,
    6,
    'Surely goodness and mercy shall follow me all the days of my life: and I will dwell in the house of the LORD for ever.'
  ],
  [
    'Psalms',
    27,
    1,
    'The LORD is my light and my salvation; whom shall I fear? the LORD is the strength of my life; of whom shall I be afraid?'
  ],
  ['Psalms', 34, 8, 'O taste and see that the LORD is good: blessed is the man that trusteth in him.'],
  ['Psalms', 37, 4, 'Delight thyself also in the LORD; and he shall give thee the desires of thine heart.'],
  ['Psalms', 46, 1, 'God is our refuge and strength, a very present help in trouble.'],
  [
    'Psalms',
    46,
    10,
    'Be still, and know that I am God: I will be exalted among the heathen, I will be exalted in the earth.'
  ],
  ['Psalms', 51, 10, 'Create in me a clean heart, O God; and renew a right spirit within me.'],
  [
    'Psalms',
    55,
    22,
    'Cast thy burden upon the LORD, and he shall sustain thee: he shall never suffer the righteous to be moved.'
  ],
  [
    'Psalms',
    91,
    1,
    'He that dwelleth in the secret place of the most High shall abide under the shadow of the Almighty.'
  ],
  [
    'Psalms',
    100,
    4,
    'Enter into his gates with thanksgiving, and into his courts with praise: be thankful unto him, and bless his name.'
  ],
  ['Psalms', 118, 24, 'This is the day which the LORD hath made; we will rejoice and be glad in it.'],
  ['Psalms', 119, 105, 'Thy word is a lamp unto my feet, and a light unto my path.'],
  ['Psalms', 121, 1, 'I will lift up mine eyes unto the hills, from whence cometh my help.'],
  ['Psalms', 121, 2, 'My help cometh from the LORD, which made heaven and earth.'],
  [
    'Psalms',
    139,
    14,
    'I will praise thee; for I am fearfully and wonderfully made: marvellous are thy works; and that my soul knoweth right well.'
  ],
  ['Psalms', 150, 6, 'Let every thing that hath breath praise the LORD. Praise ye the LORD.'],
  ['Proverbs', 3, 5, 'Trust in the LORD with all thine heart; and lean not unto thine own understanding.'],
  ['Proverbs', 3, 6, 'In all thy ways acknowledge him, and he shall direct thy paths.'],
  ['Proverbs', 16, 3, 'Commit thy works unto the LORD, and thy thoughts shall be established.'],
  ['Proverbs', 18, 10, 'The name of the LORD is a strong tower: the righteous runneth into it, and is safe.'],
  [
    'Proverbs',
    22,
    6,
    'Train up a child in the way he should go: and when he is old, he will not depart from it.'
  ],
  [
    'Ecclesiastes',
    3,
    1,
    'To every thing there is a season, and a time to every purpose under the heaven.'
  ],
  [
    'Isaiah',
    6,
    8,
    'Also I heard the voice of the Lord, saying, Whom shall I send, and who will go for us? Then said I, Here am I; send me.'
  ],
  [
    'Isaiah',
    9,
    6,
    'For unto us a child is born, unto us a son is given: and the government shall be upon his shoulder: and his name shall be called Wonderful, Counsellor, The mighty God, The everlasting Father, The Prince of Peace.'
  ],
  [
    'Isaiah',
    26,
    3,
    'Thou wilt keep him in perfect peace, whose mind is stayed on thee: because he trusteth in thee.'
  ],
  [
    'Isaiah',
    40,
    31,
    'But they that wait upon the LORD shall renew their strength; they shall mount up with wings as eagles; they shall run, and not be weary; and they shall walk, and not faint.'
  ],
  [
    'Isaiah',
    41,
    10,
    'Fear thou not; for I am with thee: be not dismayed; for I am thy God: I will strengthen thee; yea, I will help thee; yea, I will uphold thee with the right hand of my righteousness.'
  ],
  [
    'Isaiah',
    53,
    5,
    'But he was wounded for our transgressions, he was bruised for our iniquities: the chastisement of our peace was upon him; and with his stripes we are healed.'
  ],
  [
    'Isaiah',
    55,
    8,
    'For my thoughts are not your thoughts, neither are your ways my ways, saith the LORD.'
  ],
  [
    'Jeremiah',
    29,
    11,
    'For I know the thoughts that I think toward you, saith the LORD, thoughts of peace, and not of evil, to give you an expected end.'
  ],
  [
    'Jeremiah',
    33,
    3,
    'Call unto me, and I will answer thee, and shew thee great and mighty things, which thou knowest not.'
  ],
  [
    'Lamentations',
    3,
    22,
    'It is of the LORD’S mercies that we are not consumed, because his compassions fail not.'
  ],
  ['Lamentations', 3, 23, 'They are new every morning: great is thy faithfulness.'],
  [
    'Micah',
    6,
    8,
    'He hath shewed thee, O man, what is good; and what doth the LORD require of thee, but to do justly, and to love mercy, and to walk humbly with thy God?'
  ],
  [
    'Zephaniah',
    3,
    17,
    'The LORD thy God in the midst of thee is mighty; he will save, he will rejoice over thee with joy; he will rest in his love, he will joy over thee with singing.'
  ],
  [
    'Malachi',
    3,
    10,
    'Bring ye all the tithes into the storehouse, that there may be meat in mine house, and prove me now herewith, saith the LORD of hosts, if I will not open you the windows of heaven, and pour you out a blessing, that there shall not be room enough to receive it.'
  ],
  ['Matthew', 5, 14, 'Ye are the light of the world. A city that is set on an hill cannot be hid.'],
  [
    'Matthew',
    5,
    16,
    'Let your light so shine before men, that they may see your good works, and glorify your Father which is in heaven.'
  ],
  [
    'Matthew',
    6,
    9,
    'After this manner therefore pray ye: Our Father which art in heaven, Hallowed be thy name.'
  ],
  ['Matthew', 6, 10, 'Thy kingdom come. Thy will be done in earth, as it is in heaven.'],
  ['Matthew', 6, 11, 'Give us this day our daily bread.'],
  ['Matthew', 6, 12, 'And forgive us our debts, as we forgive our debtors.'],
  [
    'Matthew',
    6,
    13,
    'And lead us not into temptation, but deliver us from evil: For thine is the kingdom, and the power, and the glory, for ever. Amen.'
  ],
  [
    'Matthew',
    6,
    33,
    'But seek ye first the kingdom of God, and his righteousness; and all these things shall be added unto you.'
  ],
  [
    'Matthew',
    11,
    28,
    'Come unto me, all ye that labour and are heavy laden, and I will give you rest.'
  ],
  [
    'Matthew',
    11,
    29,
    'Take my yoke upon you, and learn of me; for I am meek and lowly in heart: and ye shall find rest unto your souls.'
  ],
  ['Matthew', 11, 30, 'For my yoke is easy, and my burden is light.'],
  [
    'Matthew',
    22,
    37,
    'Jesus said unto him, Thou shalt love the Lord thy God with all thy heart, and with all thy soul, and with all thy mind.'
  ],
  ['Matthew', 22, 39, 'And the second is like unto it, Thou shalt love thy neighbour as thyself.'],
  [
    'Matthew',
    28,
    19,
    'Go ye therefore, and teach all nations, baptizing them in the name of the Father, and of the Son, and of the Holy Ghost:'
  ],
  [
    'Matthew',
    28,
    20,
    'Teaching them to observe all things whatsoever I have commanded you: and, lo, I am with you alway, even unto the end of the world. Amen.'
  ],
  [
    'Mark',
    10,
    27,
    'And Jesus looking upon them saith, With men it is impossible, but not with God: for with God all things are possible.'
  ],
  [
    'Mark',
    11,
    24,
    'Therefore I say unto you, What things soever ye desire, when ye pray, believe that ye receive them, and ye shall have them.'
  ],
  [
    'Mark',
    16,
    15,
    'And he said unto them, Go ye into all the world, and preach the gospel to every creature.'
  ],
  ['Luke', 1, 37, 'For with God nothing shall be impossible.'],
  [
    'Luke',
    2,
    10,
    'And the angel said unto them, Fear not: for, behold, I bring you good tidings of great joy, which shall be to all people.'
  ],
  [
    'Luke',
    2,
    11,
    'For unto you is born this day in the city of David a Saviour, which is Christ the Lord.'
  ],
  ['Luke', 6, 31, 'And as ye would that men should do to you, do ye also to them likewise.'],
  ['John', 1, 1, 'In the beginning was the Word, and the Word was with God, and the Word was God.'],
  [
    'John',
    1,
    12,
    'But as many as received him, to them gave he power to become the sons of God, even to them that believe on his name:'
  ],
  [
    'John',
    1,
    14,
    'And the Word was made flesh, and dwelt among us, (and we beheld his glory, the glory as of the only begotten of the Father,) full of grace and truth.'
  ],
  [
    'John',
    3,
    16,
    'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'
  ],
  [
    'John',
    3,
    17,
    'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.'
  ],
  ['John', 8, 32, 'And ye shall know the truth, and the truth shall make you free.'],
  [
    'John',
    10,
    10,
    'The thief cometh not, but for to steal, and to kill, and to destroy: I am come that they might have life, and that they might have it more abundantly.'
  ],
  [
    'John',
    11,
    25,
    'Jesus said unto her, I am the resurrection, and the life: he that believeth in me, though he were dead, yet shall he live:'
  ],
  [
    'John',
    13,
    34,
    'A new commandment I give unto you, That ye love one another; as I have loved you, that ye also love one another.'
  ],
  ['John', 14, 1, 'Let not your heart be troubled: ye believe in God, believe also in me.'],
  [
    'John',
    14,
    6,
    'Jesus saith unto him, I am the way, the truth, and the life: no man cometh unto the Father, but by me.'
  ],
  [
    'John',
    14,
    27,
    'Peace I leave with you, my peace I give unto you: not as the world giveth, give I unto you. Let not your heart be troubled, neither let it be afraid.'
  ],
  [
    'John',
    15,
    5,
    'I am the vine, ye are the branches: He that abideth in me, and I in him, the same bringeth forth much fruit: for without me ye can do nothing.'
  ],
  ['John', 15, 13, 'Greater love hath no man than this, that a man lay down his life for his friends.'],
  [
    'John',
    16,
    33,
    'These things I have spoken unto you, that in me ye might have peace. In the world ye shall have tribulation: but be of good cheer; I have overcome the world.'
  ],
  [
    'Acts',
    1,
    8,
    'But ye shall receive power, after that the Holy Ghost is come upon you: and ye shall be witnesses unto me both in Jerusalem, and in all Judaea, and in Samaria, and unto the uttermost part of the earth.'
  ],
  [
    'Acts',
    2,
    38,
    'Then Peter said unto them, Repent, and be baptized every one of you in the name of Jesus Christ for the remission of sins, and ye shall receive the gift of the Holy Ghost.'
  ],
  [
    'Acts',
    4,
    12,
    'Neither is there salvation in any other: for there is none other name under heaven given among men, whereby we must be saved.'
  ],
  [
    'Acts',
    16,
    31,
    'And they said, Believe on the Lord Jesus Christ, and thou shalt be saved, and thy house.'
  ],
  [
    'Romans',
    1,
    16,
    'For I am not ashamed of the gospel of Christ: for it is the power of God unto salvation to every one that believeth; to the Jew first, and also to the Greek.'
  ],
  ['Romans', 3, 23, 'For all have sinned, and come short of the glory of God;'],
  [
    'Romans',
    5,
    8,
    'But God commendeth his love toward us, in that, while we were yet sinners, Christ died for us.'
  ],
  [
    'Romans',
    6,
    23,
    'For the wages of sin is death; but the gift of God is eternal life through Jesus Christ our Lord.'
  ],
  [
    'Romans',
    8,
    1,
    'There is therefore now no condemnation to them which are in Christ Jesus, who walk not after the flesh, but after the Spirit.'
  ],
  [
    'Romans',
    8,
    28,
    'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.'
  ],
  ['Romans', 8, 31, 'What shall we then say to these things? If God be for us, who can be against us?'],
  [
    'Romans',
    8,
    38,
    'For I am persuaded, that neither death, nor life, nor angels, nor principalities, nor powers, nor things present, nor things to come,'
  ],
  [
    'Romans',
    8,
    39,
    'Nor height, nor depth, nor any other creature, shall be able to separate us from the love of God, which is in Christ Jesus our Lord.'
  ],
  [
    'Romans',
    10,
    9,
    'That if thou shalt confess with thy mouth the Lord Jesus, and shalt believe in thine heart that God hath raised him from the dead, thou shalt be saved.'
  ],
  ['Romans', 10, 13, 'For whosoever shall call upon the name of the Lord shall be saved.'],
  [
    'Romans',
    12,
    1,
    'I beseech you therefore, brethren, by the mercies of God, that ye present your bodies a living sacrifice, holy, acceptable unto God, which is your reasonable service.'
  ],
  [
    'Romans',
    12,
    2,
    'And be not conformed to this world: but be ye transformed by the renewing of your mind, that ye may prove what is that good, and acceptable, and perfect, will of God.'
  ],
  [
    '1 Corinthians',
    10,
    13,
    'There hath no temptation taken you but such as is common to man: but God is faithful, who will not suffer you to be tempted above that ye are able; but will with the temptation also make a way to escape, that ye may be able to bear it.'
  ],
  [
    '1 Corinthians',
    13,
    4,
    'Charity suffereth long, and is kind; charity envieth not; charity vaunteth not itself, is not puffed up,'
  ],
  [
    '1 Corinthians',
    13,
    5,
    'Doth not behave itself unseemly, seeketh not her own, is not easily provoked, thinketh no evil;'
  ],
  ['1 Corinthians', 13, 6, 'Rejoiceth not in iniquity, but rejoiceth in the truth;'],
  ['1 Corinthians', 13, 7, 'Beareth all things, believeth all things, hopeth all things, endureth all things.'],
  [
    '1 Corinthians',
    13,
    13,
    'And now abideth faith, hope, charity, these three; but the greatest of these is charity.'
  ],
  [
    '2 Corinthians',
    5,
    17,
    'Therefore if any man be in Christ, he is a new creature: old things are passed away; behold, all things are become new.'
  ],
  [
    '2 Corinthians',
    12,
    9,
    'And he said unto me, My grace is sufficient for thee: for my strength is made perfect in weakness. Most gladly therefore will I rather glory in my infirmities, that the power of Christ may rest upon me.'
  ],
  [
    'Galatians',
    2,
    20,
    'I am crucified with Christ: nevertheless I live; yet not I, but Christ liveth in me: and the life which I now live in the flesh I live by the faith of the Son of God, who loved me, and gave himself for me.'
  ],
  [
    'Galatians',
    5,
    22,
    'But the fruit of the Spirit is love, joy, peace, longsuffering, gentleness, goodness, faith,'
  ],
  ['Galatians', 5, 23, 'Meekness, temperance: against such there is no law.'],
  [
    'Ephesians',
    2,
    8,
    'For by grace are ye saved through faith; and that not of yourselves: it is the gift of God:'
  ],
  ['Ephesians', 2, 9, 'Not of works, lest any man should boast.'],
  [
    'Ephesians',
    4,
    32,
    "And be ye kind one to another, tenderhearted, forgiving one another, even as God for Christ's sake hath forgiven you."
  ],
  ['Ephesians', 6, 10, 'Finally, my brethren, be strong in the Lord, and in the power of his might.'],
  [
    'Ephesians',
    6,
    11,
    'Put on the whole armour of God, that ye may be able to stand against the wiles of the devil.'
  ],
  [
    'Philippians',
    1,
    6,
    'Being confident of this very thing, that he which hath begun a good work in you will perform it until the day of Jesus Christ:'
  ],
  [
    'Philippians',
    4,
    6,
    'Be careful for nothing; but in every thing by prayer and supplication with thanksgiving let your requests be made known unto God.'
  ],
  [
    'Philippians',
    4,
    7,
    'And the peace of God, which passeth all understanding, shall keep your hearts and minds through Christ Jesus.'
  ],
  ['Philippians', 4, 13, 'I can do all things through Christ which strengtheneth me.'],
  [
    'Philippians',
    4,
    19,
    'But my God shall supply all your need according to his riches in glory by Christ Jesus.'
  ],
  ['Colossians', 3, 23, 'And whatsoever ye do, do it heartily, as to the Lord, and not unto men;'],
  ['1 Thessalonians', 5, 16, 'Rejoice evermore.'],
  ['1 Thessalonians', 5, 17, 'Pray without ceasing.'],
  [
    '1 Thessalonians',
    5,
    18,
    'In every thing give thanks: for this is the will of God in Christ Jesus concerning you.'
  ],
  [
    '2 Timothy',
    1,
    7,
    'For God hath not given us the spirit of fear; but of power, and of love, and of a sound mind.'
  ],
  [
    '2 Timothy',
    3,
    16,
    'All scripture is given by inspiration of God, and is profitable for doctrine, for reproof, for correction, for instruction in righteousness:'
  ],
  [
    'Hebrews',
    4,
    12,
    'For the word of God is quick, and powerful, and sharper than any twoedged sword, piercing even to the dividing asunder of soul and spirit, and of the joints and marrow, and is a discerner of the thoughts and intents of the heart.'
  ],
  ['Hebrews', 11, 1, 'Now faith is the substance of things hoped for, the evidence of things not seen.'],
  [
    'Hebrews',
    12,
    1,
    'Wherefore seeing we also are compassed about with so great a cloud of witnesses, let us lay aside every weight, and the sin which doth so easily beset us, and let us run with patience the race that is set before us,'
  ],
  ['Hebrews', 13, 8, 'Jesus Christ the same yesterday, and to day, and for ever.'],
  ['James', 1, 2, 'My brethren, count it all joy when ye fall into divers temptations;'],
  ['James', 1, 3, 'Knowing this, that the trying of your faith worketh patience.'],
  [
    'James',
    1,
    5,
    'If any of you lack wisdom, let him ask of God, that giveth to all men liberally, and upbraideth not; and it shall be given him.'
  ],
  [
    'James',
    4,
    8,
    'Draw nigh to God, and he will draw nigh to you. Cleanse your hands, ye sinners; and purify your hearts, ye double minded.'
  ],
  ['1 Peter', 5, 7, 'Casting all your care upon him; for he careth for you.'],
  [
    '1 John',
    1,
    9,
    'If we confess our sins, he is faithful and just to forgive us our sins, and to cleanse us from all unrighteousness.'
  ],
  ['1 John', 4, 8, 'He that loveth not knoweth not God; for God is love.'],
  ['1 John', 4, 19, 'We love him, because he first loved us.'],
  [
    'Revelation',
    3,
    20,
    'Behold, I stand at the door, and knock: if any man hear my voice, and open the door, I will come in to him, and will sup with him, and he with me.'
  ],
  [
    'Revelation',
    21,
    4,
    'And God shall wipe away all tears from their eyes; and there shall be no more death, neither sorrow, nor crying, neither shall there be any more pain: for the former things are passed away.'
  ]
]

/** The fallback table as verse rows; unknown book names are simply skipped. */
export const fallbackRows = (): VerseRow[] => {
  const out: VerseRow[] = []
  for (const [name, c, v, t] of FALLBACK) {
    const book = bookNamed(name)
    if (!book) continue
    out.push({ b: book.index, c, v, t })
  }
  return out
}
