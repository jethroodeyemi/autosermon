/**
 * Translation storage.
 *
 * Every installed translation is one `<ID>.json` file in `paths.bibles` holding
 * a `BibleDocument`. Loading one parses a few megabytes, so documents are kept
 * in a small LRU (three resident at most) and indexed by chapter as they load;
 * after that a chapter or a verse range is a slice, not a scan.
 *
 * Writes always go through a `.tmp` file and a rename: a crash halfway through
 * an install can leave a stray temp file but never a half-written translation.
 *
 * A licensed translation — bought in the store under its publisher's licence
 * (licensed.ts) — is the one exception to "one `<ID>.json`": it is sealed with
 * the operating system's encryption into `<ID>.aslic` (sealed.ts), read only
 * in memory, and marked `licensed` in the manifest so nothing that exports,
 * shares, syncs or serves text can treat it like an open file.
 */
import { tr, trn, appLocale } from '../../../shared/i18n'
import { baseLanguage, sermonLanguage } from '../../../shared/languages'
import { readFileSync } from 'node:fs'
import { readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { app, dialog, shell } from 'electron'
import { renameWhenFree } from '../../rename'
import { BOOKS, KJV_BOOKS, bookByIndex, findBook } from './books'
import { asPrinted, type FreeFile } from './free-files'
import { rowsFromBibleXml, rowsFromOsis, rowsFromUsfm, sniffFormat } from './import'
import { languageOfBooks, languageOfText, localName } from './names'
import {
  KJV_ID,
  KJV_NAME,
  buildDocument,
  ensureKjv,
  fetchAs,
  fetchJson,
  rowsFromUnknown,
  type StoredTranslation,
  type VerseRow
} from './kjv'
import {
  cleanRows,
  coerceTranslation,
  documentFromAsbible,
  documentFromUsfm,
  filesFromZip,
  filesInZip,
  idForFile,
  parseTranslationText,
  readTranslationText
} from './convert'
import {
  StoreError,
  downloadText,
  fetchStoreCatalog,
  isLicensedCatalogId,
  mergeCatalog,
  offerFor,
  startCheckout,
  type InstalledLicensed,
  type StoreDeps,
  type StoreEntry
} from './licensed'
import { SEALED_EXT, sealUnavailable, canSeal, seal, unseal } from './sealed'
import { DocumentError, readJsonFile, writeJsonAtomic } from '../formats'
import { log } from '../../log'
import type { ServiceContext } from '../../context'
import type { BibleBook, BibleBuyResult, BibleDocument, BibleTranslation, Verse, VerseRef } from '@shared/types'

/* ------------------------------------------------------------- constants */

const isE2E = (): boolean => process.env.AUTOSERMON_E2E === '1'

/** A spec's answer to a file picker: JSON paths in the environment, none meaning "cancelled". */
const e2ePickedPaths = (): string[] => {
  try {
    const stub = JSON.parse(process.env.AUTOSERMON_E2E_OPEN_PATHS ?? '[]') as unknown
    return Array.isArray(stub) ? stub.filter((p): p is string => typeof p === 'string') : []
  } catch {
    return []
  }
}

/**
 * Documents resident in memory at once, about 6 MB each: every installed
 * version held ready for a switch mid-service (embed.ts MAX_RESIDENT), and one
 * for a comparison. A version read cold from disk stalls the verse lookup.
 */
const MAX_RESIDENT = 9
/** Hard ceiling on one `bible:verses` call so a silly range cannot hang the UI. */
const MAX_RANGE_VERSES = 500
/** A translation file larger than this is not a translation. */
const MAX_DOC_BYTES = 400 * 1024 * 1024
/** Remote catalogs are untrusted and must answer quickly. */
const CATALOG_TIMEOUT_MS = 10_000
/** A whole bible over a slow connection. */
const DOWNLOAD_TIMEOUT_MS = 180_000
/** Below this a "translation" is a fragment; installs refuse it. */
const MIN_INSTALL_VERSES = 1000
/** Cache of translation headers so startup never parses every bible. */
const MANIFEST_FILE = 'translations.json'
/** The store answers the translations window quickly or not at all: the list shows without it. */
const STORE_TIMEOUT_MS = 8_000

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb)

const num = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb)

/** Uppercase, alphanumeric, at most 12 characters — also a safe file name. */
export const normaliseId = (raw: string): string =>
  raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12)

/* -------------------------------------------------------- built-in catalog */

interface CatalogEntry extends FreeFile {
  id: string
  name: string
  language: string
  copyright: string
  /** Absent for the bundled KJV, which has its own installer. */
  url?: string
}

/** Pinned, so the text a church installs is the text that was checked. */
const SCROLLMAPPER =
  'https://raw.githubusercontent.com/scrollmapper/bible_databases/59b18c5af5845728c275d5b7178ad0d024172b1f/formats/json'
const GETBIBLE = 'https://api.getbible.net/v2'
/** Pinned as well. Where both have a translation, this is the one with every chapter, or the printed verse numbers. */
const OPEN_BIBLES = 'https://raw.githubusercontent.com/seven1m/open-bibles/3c3298f0e12b14f279c3080851e07745d8403d0a'
const EBIBLE = 'https://ebible.org/Scriptures'

/**
 * Free translations AutoSermon can install without an account. The layouts
 * differ between sources; `rowsFromDownload` absorbs that. The first in a
 * language is the one a church preaching in it is given.
 */
export const BUILT_IN_CATALOG: readonly CatalogEntry[] = [
  { id: KJV_ID, name: KJV_NAME, language: 'en', copyright: 'Public domain.' },
  {
    id: 'ASV',
    name: 'American Standard Version (1901)',
    language: 'en',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/ASV.json`
  },
  {
    id: 'AKJV',
    name: 'American King James Version',
    language: 'en',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/AKJV.json`
  },
  {
    id: 'YLT',
    name: "Young's Literal Translation (1898)",
    language: 'en',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/YLT.json`
  },
  {
    id: 'DBY',
    name: 'Darby Translation (1890)',
    language: 'en',
    copyright: 'Public domain.',
    url: `${EBIBLE}/engDBY_usfm.zip`
  },
  {
    id: 'WBS',
    name: "Webster's Bible (1833)",
    language: 'en',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/Webster.json`
  },
  {
    id: 'BBE',
    name: 'Bible in Basic English',
    language: 'en',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/BBE.json`
  },
  {
    id: 'GNV',
    name: 'Geneva Bible (1599)',
    language: 'en',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/Geneva1599.json`
  },
  {
    id: 'JPS',
    name: 'Jewish Publication Society (1917)',
    language: 'he-en',
    copyright: 'Public domain.',
    url: `${EBIBLE}/engjps_usfm.zip`
  },
  {
    id: 'RV1909',
    name: 'Reina-Valera (1909)',
    language: 'es',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/SpaRV.json`
  },
  {
    id: 'RV1865',
    name: 'Reina-Valera (1865)',
    language: 'es',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/SpaRV1865.json`
  },
  {
    id: 'BLIVRE',
    name: 'Bíblia Livre',
    language: 'pt',
    copyright: '© Diego Santos, Mario Sérgio, Marco Teles. CC BY 3.0 BR.',
    url: `${EBIBLE}/porbr2018_usfm.zip`,
    numbered: true
  },
  {
    id: 'LSG',
    name: 'Louis Segond (1910)',
    language: 'fr',
    copyright: 'Public domain.',
    url: `${GETBIBLE}/ls1910.json`
  },
  {
    id: 'LUT1912',
    name: 'Luther (1912)',
    language: 'de',
    copyright: 'Public domain.',
    url: `${OPEN_BIBLES}/deu-luther1912.osis.xml`
  },
  {
    id: 'ELB1905',
    name: 'Elberfelder (1905)',
    language: 'de',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/GerElb1905.json`
  },
  {
    id: 'RIV1927',
    name: 'Riveduta (1927)',
    language: 'it',
    copyright: 'Public domain.',
    url: `${GETBIBLE}/riveduta.json`
  },
  {
    id: 'SVV',
    name: 'Statenvertaling',
    language: 'nl',
    copyright: 'Public domain.',
    url: `${OPEN_BIBLES}/dut-statenvertaling.zefania.xml`,
    numbered: true
  },
  {
    id: 'UBG',
    name: 'Uwspółcześniona Biblia Gdańska (2018)',
    language: 'pl',
    copyright: '© 2018 Fundacja Wrota Nadziei. CC BY-ND 4.0.',
    url: `${EBIBLE}/polubg_usfm.zip`
  },
  {
    id: 'VDC1924',
    name: 'Cornilescu (1924)',
    language: 'ro',
    copyright: 'Public domain.',
    url: `${GETBIBLE}/cornilescu.json`
  },
  {
    id: 'SYNOD',
    name: 'Синодальный перевод (1876)',
    language: 'ru',
    copyright: 'Public domain.',
    url: `${GETBIBLE}/synodal.json`
  },
  {
    id: 'KRV',
    name: '개역한글',
    language: 'ko',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/KorRV.json`,
    joined: ['19:72:20', '23:30:2', '23:48:2', '24:21:2', '26:24:5', '44:15:26', '45:9:2']
  },
  {
    id: 'CUVS',
    name: '和合本（简体）',
    language: 'zh-Hans',
    copyright: 'Public domain.',
    url: `${GETBIBLE}/cus.json`
  },
  {
    id: 'CUVT',
    name: '和合本（繁體）',
    language: 'zh-Hant',
    copyright: 'Public domain.',
    url: `${GETBIBLE}/cut.json`
  },
  {
    id: 'KOUGO',
    name: '口語訳聖書 (1955)',
    language: 'ja',
    copyright: 'Public domain.',
    url: `${OPEN_BIBLES}/jpn-kougo.osis.xml`
  },
  {
    id: 'BUNGO',
    name: '文語訳聖書',
    language: 'ja',
    copyright: 'Public domain.',
    url: `${OPEN_BIBLES}/jpn-bungo.osis.xml`
  },
  {
    id: 'VI1934',
    name: 'Kinh Thánh (1934)',
    language: 'vi',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/Viet.json`,
    numbered: true
  },
  {
    id: 'ADB1905',
    name: 'Ang Dating Biblia (1905)',
    language: 'tl',
    copyright: 'Public domain.',
    url: `${SCROLLMAPPER}/TagAngBiblia.json`
  },
  {
    id: 'NEN',
    name: 'Neno: Bibilia Takatifu (2015)',
    language: 'sw',
    copyright: '© 1984, 1989, 2009, 2015 Biblica, Inc. CC BY-SA 4.0.',
    url: `${EBIBLE}/swhonen_usfm.zip`
  }
]

/** The verses of a free translation's file: JSON, XML, or a zip of USFM. */
export const rowsFromDownload = async (entry: CatalogEntry, res: Response): Promise<VerseRow[]> => {
  if (entry.url?.endsWith('.zip')) {
    return asPrinted(filesInZip(new Uint8Array(await res.arrayBuffer())).flatMap(({ text }) => rowsFromUsfm(text).rows), entry)
  }
  const text = await res.text()
  if (!text.trimStart().startsWith('<')) return asPrinted(rowsFromUnknown(JSON.parse(text) as unknown), entry)
  return asPrinted(sniffFormat(text, 'xml') === 'osis' ? rowsFromOsis(text).rows : rowsFromBibleXml(text, 'zefania').rows, entry)
}

/* ------------------------------------------------------------- documents */

/** A translation resident in memory, with the lookup tables built once. */
export interface LoadedBible {
  id: string
  translation: StoredTranslation
  books: BibleBook[]
  byIndex: Map<number, BibleBook>
  verses: VerseRow[]
  /** `book * 1000 + chapter` -> half-open row range. */
  chapters: Map<number, { start: number; end: number }>
  bytes: number
  /** Bumped whenever the file behind this document is rewritten. */
  token: number
}

interface ManifestEntry {
  id: string
  name: string
  language: string
  source: BibleTranslation['source']
  copyright: string
  partial: boolean
  size: number
  mtimeMs: number
  verses: number
  /** Bought under a publisher's licence and sealed in `<ID>.aslic`. */
  licensed?: boolean
  publisher?: string
}

const chapterKey = (book: number, chapter: number): number => book * 1000 + chapter

const rowOrder = (row: VerseRow): number => row.b * 1_000_000 + row.c * 1000 + row.v

/**
 * The row after a verse, in canonical order: the next verse, the next
 * chapter's first, the next book's first; null after the last.
 *
 * A verse the translation leaves out (Acts 8:37 in many) still has a next:
 * the one after the last verse at or before it.
 */
export const rowAfter = (
  doc: Pick<LoadedBible, 'verses' | 'chapters'>,
  at: { bookIndex: number; chapter: number; verse: number }
): VerseRow | null => {
  const span = doc.chapters.get(chapterKey(at.bookIndex, at.chapter))
  if (!span) return null
  let here = span.start - 1
  for (let i = span.start; i < span.end; i++) {
    if ((doc.verses[i]?.v ?? Infinity) > at.verse) break
    here = i
  }
  return doc.verses[here + 1] ?? null
}

const indexChapters = (rows: VerseRow[]): Map<number, { start: number; end: number }> => {
  const map = new Map<number, { start: number; end: number }>()
  for (let i = 0; i < rows.length; i++) {
    const key = chapterKey(rows[i].b, rows[i].c)
    const span = map.get(key)
    if (span) span.end = i + 1
    else map.set(key, { start: i, end: i + 1 })
  }
  return map
}

const coerceBooks = (raw: unknown, rows: VerseRow[]): BibleBook[] => {
  const present = new Set(rows.map((row) => row.b))
  const fromCanon = KJV_BOOKS.filter((book) => present.has(book.index)).map((book) => ({
    ...book,
    verseCounts: [...book.verseCounts]
  }))
  if (!Array.isArray(raw)) return fromCanon
  const out: BibleBook[] = []
  for (const entry of raw) {
    if (!isRec(entry)) continue
    const index = num(entry.index)
    const canon = KJV_BOOKS[index - 1]
    if (!canon) continue
    out.push({ ...canon, verseCounts: [...canon.verseCounts] })
  }
  return out.length > 0 ? out : fromCanon
}

/** Enough verses to tell a language by, from across the book. */
const sampleOf = (rows: readonly VerseRow[]): string => {
  const step = Math.max(1, Math.floor(rows.length / 60))
  return rows.filter((_, i) => i % step === 0).slice(0, 60).map((row) => row.t).join(' ')
}

/**
 * The language a translation is in. A file that gave none was filed as
 * English, so there its own words say what it is.
 */
const languageIn = (stated: string, sample: string): string => (!stated || /^en\b/i.test(stated) ? (languageOfText(sample) ?? stated) : stated)

/** Build the resident form of a document from whatever the file contained. */
export const hydrate = (raw: unknown, id: string, bytes: number, token: number): LoadedBible | null => {
  if (!isRec(raw)) return null
  let rows = cleanRows(raw.verses)
  if (rows.length === 0) {
    // A file in some other layout (a raw download dropped into the folder).
    rows = rowsFromUnknown(raw)
    if (rows.length === 0) return null
  }
  let sorted = true
  for (let i = 1; i < rows.length; i++) {
    if (rowOrder(rows[i - 1]) > rowOrder(rows[i])) {
      sorted = false
      break
    }
  }
  if (!sorted) rows.sort((a, b) => rowOrder(a) - rowOrder(b))

  const translation = coerceTranslation(raw.translation, id)
  const sample = sampleOf(rows)
  // Its books are named in its own language.
  translation.language = languageIn(translation.language, sample)
  const named = languageOfBooks(translation.language, sample)
  const last = new Map<number, number>()
  for (const row of rows) {
    const key = chapterKey(row.b, row.c)
    const v = row.to ?? row.v
    if (v > (last.get(key) ?? 0)) last.set(key, v)
  }
  const english = !translation.language || baseLanguage(translation.language) === 'en'
  const books = coerceBooks(raw.books, rows).map((book) => {
    const lengths: number[] = []
    while (last.has(chapterKey(book.index, lengths.length + 1))) lengths.push(last.get(chapterKey(book.index, lengths.length + 1))!)
    // Another language's Bible may divide a book its own way (`setNumbering`). One short by more than a chapter is not all there.
    if (!english && lengths.length >= Math.max(1, book.chapters - 1)) {
      book.chapters = lengths.length
      book.verseCounts = lengths
    } else book.verseCounts = book.verseCounts.map((n, i) => Math.max(n, lengths[i] ?? last.get(chapterKey(book.index, i + 1)) ?? 0))
    const own = localName(named, book.index)
    return own ? { ...book, localName: own } : book
  })
  const byIndex = new Map<number, BibleBook>()
  for (const book of books) byIndex.set(book.index, book)

  return {
    id,
    translation,
    books,
    byIndex,
    verses: rows,
    chapters: indexChapters(rows),
    bytes,
    token
  }
}

/** "John 3:16", or "Jude 3" for the single-chapter books. */
const refLabel = (book: BibleBook, chapter: number, verse: number): string =>
  book.chapters === 1 ? `${book.name} ${verse}` : `${book.name} ${chapter}:${verse}`

/* --------------------------------------------------------------- imports */

/* The readers for each file format live in import.ts, where they are tested. */
export { rowsFromLines } from './import'

export const IMPORT_FILTERS = [
  {
    get name() { return tr('Bible translations') },
    extensions: ['asbible', 'json', 'usfm', 'sfm', 'xml', 'xmm', 'osis', 'csv', 'txt', 'tsv', 'vpl', 'zip']
  },
  { get name() { return tr('AutoSermon translation') }, extensions: ['asbible'] },
  { name: 'USFM', extensions: ['usfm', 'sfm'] },
  { get name() { return tr('OSIS, Zefania and OpenSong XML') }, extensions: ['xml', 'xmm', 'osis'] },
  { name: 'Zip', extensions: ['zip'] },
  { name: 'JSON', extensions: ['json'] },
  { name: 'CSV', extensions: ['csv'] },
  { get name() { return tr('Text') }, extensions: ['txt', 'tsv', 'vpl'] },
  { get name() { return tr('All files') }, extensions: ['*'] }
]

/** A translation read from a file, ready to write. */
interface ParsedImport {
  id: string
  doc: BibleDocument
}

/* ----------------------------------------------------------------- store */

export class BibleStore {
  private readonly ctx: ServiceContext
  private readonly dir: string
  /** Insertion order doubles as the LRU order. */
  private readonly cache = new Map<string, LoadedBible>()
  private readonly manifest = new Map<string, ManifestEntry>()
  private readonly tokens = new Map<string, number>()
  /** Translations offered by the most recently fetched remote catalog. */
  private readonly remote = new Map<string, CatalogEntry>()
  /** The store's last readable answer, so a slow or failed fetch still shows what was known. */
  private storeAnswer: { entries: StoreEntry[]; signedIn: boolean } | null = null
  private installing: string | null = null
  /**
   * The operator removed the bundled KJV. Kept in the manifest so the next
   * launch does not copy it back: a removal that undoes itself on restart is
   * not a removal.
   */
  private bundledRemoved = false
  /** Before 1.0.19 an import that did not name its language was listed as English; those are read once more. */
  private languagesTold = false

  constructor(ctx: ServiceContext) {
    this.ctx = ctx
    this.dir = ctx.paths.bibles
  }

  /* ------------------------------------------------------------- paths */

  filePath(id: string): string {
    return join(this.dir, `${normaliseId(id)}.json`)
  }

  /** Where a licensed translation is kept, sealed. */
  sealedPath(id: string): string {
    return join(this.dir, `${normaliseId(id)}${SEALED_EXT}`)
  }

  /** The file behind an installed translation, open or sealed. */
  private fileFor(id: string): string {
    return this.manifest.get(normaliseId(id))?.licensed ? this.sealedPath(id) : this.filePath(id)
  }

  /** The semantic index files that belong to a translation. */
  indexFiles(id: string): { header: string; vectors: string } {
    const base = join(this.dir, normaliseId(id))
    return { header: `${base}.index.json`, vectors: `${base}.index.bin` }
  }

  /** Changes whenever the document behind `id` is rewritten or removed. */
  token(id: string): number {
    return this.tokens.get(normaliseId(id)) ?? 0
  }

  private bump(id: string): void {
    this.tokens.set(id, this.token(id) + 1)
    this.cache.delete(id)
  }

  /* -------------------------------------------------------- bookkeeping */

  private async readManifest(): Promise<void> {
    const res = await readJsonFile(join(this.dir, MANIFEST_FILE))
    if (!res.ok || !isRec(res.value) || !Array.isArray(res.value.translations)) return
    this.bundledRemoved = res.value.bundledRemoved === true
    this.languagesTold = res.value.languagesTold === true
    for (const entry of res.value.translations) {
      if (!isRec(entry)) continue
      const id = normaliseId(str(entry.id))
      if (!id) continue
      const known: ManifestEntry = {
        id,
        name: str(entry.name, id),
        language: str(entry.language, 'en'),
        source: str(entry.source, 'import') as BibleTranslation['source'],
        copyright: str(entry.copyright, ''),
        partial: entry.partial === true,
        size: num(entry.size),
        mtimeMs: num(entry.mtimeMs),
        verses: num(entry.verses)
      }
      if (entry.licensed === true) known.licensed = true
      const publisher = str(entry.publisher).trim()
      if (publisher) known.publisher = publisher
      this.manifest.set(id, known)
    }
  }

  /** One write at a time: two at once share the temp file. */
  private writing: Promise<void> = Promise.resolve()
  private writeManifest(): Promise<void> {
    return (this.writing = this.writing.then(() => this.writeManifestNow()))
  }

  private async writeManifestNow(): Promise<void> {
    try {
      await writeJsonAtomic(join(this.dir, MANIFEST_FILE), {
        translations: [...this.manifest.values()],
        languagesTold: true,
        ...(this.bundledRemoved ? { bundledRemoved: true } : {})
      })
    } catch (err) {
      log.warn('bible: could not write the translation manifest', err)
    }
  }

  private entryFrom(doc: LoadedBible, size: number, mtimeMs: number): ManifestEntry {
    const entry: ManifestEntry = {
      id: doc.id,
      name: doc.translation.name,
      language: doc.translation.language,
      source: doc.translation.source,
      copyright: doc.translation.copyright ?? '',
      partial: doc.translation.partial === true,
      size,
      mtimeMs,
      verses: doc.verses.length
    }
    if (doc.translation.licensed) {
      entry.licensed = true
      entry.source = 'licensed'
    }
    if (doc.translation.publisher) entry.publisher = doc.translation.publisher
    return entry
  }

  /**
   * Bring the manifest in line with what is actually on disk. Files whose size
   * and timestamp still match are trusted; anything new or changed is parsed.
   * Never touches the network: startup must not wait on a download.
   */
  async init(): Promise<void> {
    await this.readManifest()
    await this.ensureBundled()
    await this.rescan()
  }

  /**
   * Last resort, run in the background after the window is up: with nothing
   * installed and nothing bundled, fetch a public-domain KJV.
   */
  async ensureAny(): Promise<void> {
    if (this.manifest.size > 0) return
    try {
      // The first run's own work: only a problem the operator must act on is said.
      await ensureKjv(this.ctx.paths, (level, message) => {
        if (level === 'warn' || level === 'error') this.ctx.toast(level, message)
      })
      this.bump(KJV_ID)
      await this.rescan()
    } catch (err) {
      log.error('bible: could not prepare a KJV', err)
      this.ctx.toast('error', tr('Could not install a Bible translation. Import one in Settings → Bible & AI → Translations.'))
    }
  }

  private async rescan(): Promise<void> {
    let names: string[] = []
    try {
      names = await readdir(this.dir)
    } catch (err) {
      log.error('bible: the translations folder could not be read', err)
      return
    }

    const found = new Set<string>()
    let changed = false

    /*
     * Sealed (licensed) translations first. A file this computer cannot
     * unseal — copied from another machine, or with no keyring to open it —
     * is not a translation here, and is left alone rather than deleted.
     */
    for (const name of names) {
      if (!name.toLowerCase().endsWith(SEALED_EXT)) continue
      const id = normaliseId(name.slice(0, -SEALED_EXT.length))
      if (!id || name !== `${id}${SEALED_EXT}`) continue
      const file = join(this.dir, name)
      let info: { size: number; mtimeMs: number }
      try {
        const s = await stat(file)
        if (!s.isFile()) continue
        info = { size: s.size, mtimeMs: s.mtimeMs }
      } catch {
        continue
      }
      const known = this.manifest.get(id)
      if (known?.licensed && known.size === info.size && Math.abs(known.mtimeMs - info.mtimeMs) < 1) {
        found.add(id)
        continue
      }
      const doc = await this.readFrom(file, id)
      if (!doc) {
        log.warn(`bible: "${name}" cannot be opened on this computer; ignoring it`)
        continue
      }
      const entry = this.entryFrom(doc, info.size, info.mtimeMs)
      entry.licensed = true
      entry.source = 'licensed'
      this.manifest.set(id, entry)
      found.add(id)
      changed = true
    }

    for (const name of names) {
      if (!name.toLowerCase().endsWith('.json')) continue
      if (name === MANIFEST_FILE || name.toLowerCase().endsWith('.index.json')) continue
      const id = normaliseId(name.slice(0, -5))
      if (!id) continue
      // The licensed copy is the translation under that id; a stray open file never replaces it.
      if (found.has(id) && this.manifest.get(id)?.licensed) continue
      let file = join(this.dir, name)
      /*
       * Every read goes through filePath(id), "NIV.json". A file dropped in
       * as "niv.json" was listed and then never found on Linux, where names
       * differ by case, so it takes the name the reads use — unless a file
       * already has that name.
       */
      if (name !== `${id}.json`) {
        const canonical = this.filePath(id)
        if (names.includes(`${id}.json`)) continue
        try {
          await rename(file, canonical)
          file = canonical
        } catch (err) {
          log.warn(`bible: could not rename "${name}" to ${id}.json`, err)
          continue
        }
      }
      let info: { size: number; mtimeMs: number }
      try {
        const s = await stat(file)
        if (!s.isFile()) continue
        info = { size: s.size, mtimeMs: s.mtimeMs }
      } catch {
        continue
      }
      found.add(id)

      const known = this.manifest.get(id)
      const told = this.languagesTold || known?.source !== 'import' || !/^en\b/i.test(known.language)
      if (known && told && known.size === info.size && Math.abs(known.mtimeMs - info.mtimeMs) < 1) continue

      const doc = await this.readFrom(file, id)
      if (!doc) {
        log.warn(`bible: "${name}" is not a readable translation; ignoring it`)
        found.delete(id)
        continue
      }
      this.manifest.set(id, this.entryFrom(doc, info.size, info.mtimeMs))
      changed = true
    }

    for (const id of [...this.manifest.keys()]) {
      if (found.has(id)) continue
      this.manifest.delete(id)
      this.cache.delete(id)
      changed = true
    }

    if (changed || !this.languagesTold) await this.writeManifest()
    this.languagesTold = true
  }

  /**
   * Copy the vendored KJV into place on first run. Local files only. Skipped
   * once the operator has removed it; installing it again brings it back.
   */
  private async ensureBundled(): Promise<void> {
    if (this.bundledRemoved) return
    const target = this.filePath(KJV_ID)
    try {
      const info = await stat(target)
      if (info.isFile() && info.size > 0) return
    } catch {
      /* not installed yet */
    }
    if (!(await this.copyBundled())) {
      log.warn('bible: no bundled KJV found; a download will be attempted once the app is up')
    }
  }

  /** Write the vendored KJV into the translations folder. False when none is shipped. */
  private async copyBundled(): Promise<boolean> {
    for (const candidate of bundledKjvCandidates()) {
      try {
        const raw = JSON.parse(await readFile(candidate, 'utf8')) as unknown
        const rows = isRec(raw) ? cleanRows(raw.verses) : []
        const usable = rows.length > 0 ? rows : rowsFromUnknown(raw)
        if (usable.length < MIN_INSTALL_VERSES) continue
        const header = isRec(raw) ? coerceTranslation(raw.translation, KJV_ID) : null
        const doc = buildDocument(KJV_ID, usable, {
          name: header?.name ?? KJV_NAME,
          language: header?.language ?? 'en',
          source: 'builtin',
          copyright: header?.copyright ?? 'Public domain.',
          fullCanon: true
        })
        await this.writeDoc(KJV_ID, doc)
        log.info(`bible: installed the bundled KJV (${doc.verses.length} verses) from ${candidate}`)
        return true
      } catch (err) {
        log.debug(`bible: bundled KJV candidate "${candidate}" unusable`, err)
      }
    }
    return false
  }

  /* -------------------------------------------------------------- reads */

  /** A file's JSON text: read as it is, or unsealed in memory for a licensed one. */
  private static textOf(file: string, bytes: Buffer): string {
    return file.toLowerCase().endsWith(SEALED_EXT) ? unseal(bytes) : bytes.toString('utf8')
  }

  private async readFrom(file: string, id: string): Promise<LoadedBible | null> {
    try {
      const info = await stat(file)
      if (!info.isFile() || info.size > MAX_DOC_BYTES) return null
      const raw = JSON.parse(BibleStore.textOf(file, await readFile(file))) as unknown
      return hydrate(raw, id, info.size, this.token(id))
    } catch (err) {
      log.warn(`bible: could not read ${basename(file)}`, err)
      return null
    }
  }

  private remember(doc: LoadedBible): LoadedBible {
    this.cache.delete(doc.id)
    this.cache.set(doc.id, doc)
    while (this.cache.size > MAX_RESIDENT) {
      const oldest = this.cache.keys().next()
      if (oldest.done) break
      this.cache.delete(oldest.value)
    }
    return doc
  }

  private cached(id: string): LoadedBible | null {
    const hit = this.cache.get(id)
    if (!hit) return null
    if (hit.token !== this.token(id)) {
      this.cache.delete(id)
      return null
    }
    // Refresh LRU position.
    this.cache.delete(id)
    this.cache.set(id, hit)
    return hit
  }

  async load(idOrEmpty: string): Promise<LoadedBible | null> {
    const id = this.resolve(idOrEmpty)
    if (!id) return null
    const hit = this.cached(id)
    if (hit) return hit
    const doc = await this.readFrom(this.fileFor(id), id)
    return doc ? this.remember(doc) : null
  }

  /**
   * The synchronous path used by verse lookup, which several services call from
   * non-async code. A cold read parses the file inline; that happens once per
   * translation, and the caller would have had to wait for it anyway.
   */
  loadSync(idOrEmpty: string): LoadedBible | null {
    const id = this.resolve(idOrEmpty)
    if (!id) return null
    const hit = this.cached(id)
    if (hit) return hit
    try {
      const file = this.fileFor(id)
      const bytes = readFileSync(file)
      const text = BibleStore.textOf(file, bytes)
      const doc = hydrate(JSON.parse(text) as unknown, id, bytes.length, this.token(id))
      return doc ? this.remember(doc) : null
    } catch (err) {
      log.warn(`bible: could not load ${id}`, err)
      return null
    }
  }

  /* ------------------------------------------------------------ writing */

  private async writeDoc(id: string, doc: BibleDocument): Promise<ManifestEntry> {
    // An open file never replaces a bought one: the operator removes it first.
    if (this.manifest.get(id)?.licensed) {
      throw new DocumentError(tr('{id} is installed as a licensed translation. Remove it first.', { id }))
    }
    doc.translation.language = languageIn(doc.translation.language, sampleOf(doc.verses))
    const file = this.filePath(id)
    const tmp = `${file}.tmp`
    const json = JSON.stringify(doc)
    await writeFile(tmp, json, 'utf8')
    await renameWhenFree(tmp, file)
    this.bump(id)

    let size = Buffer.byteLength(json)
    let mtimeMs = Date.now()
    try {
      const info = await stat(file)
      size = info.size
      mtimeMs = info.mtimeMs
    } catch {
      /* the numbers above are close enough for the cache check */
    }

    const stored = doc.translation as StoredTranslation
    const entry: ManifestEntry = {
      id,
      name: stored.name,
      language: stored.language,
      source: stored.source,
      copyright: stored.copyright ?? '',
      partial: stored.partial === true,
      size,
      mtimeMs,
      verses: doc.verses.length
    }
    this.manifest.set(id, entry)
    await this.writeManifest()
    return entry
  }

  /**
   * Writes a licensed translation, sealed. Any open file under the same id —
   * an import of the operator's own — is replaced by it, not left beside it.
   */
  private async writeSealed(id: string, doc: BibleDocument, publisher: string): Promise<ManifestEntry> {
    const file = this.sealedPath(id)
    const tmp = `${file}.tmp`
    const sealed = seal(JSON.stringify(doc))
    await writeFile(tmp, sealed)
    await renameWhenFree(tmp, file)
    await rm(this.filePath(id), { force: true }).catch(() => undefined)
    this.bump(id)

    let size = sealed.length
    let mtimeMs = Date.now()
    try {
      const info = await stat(file)
      size = info.size
      mtimeMs = info.mtimeMs
    } catch {
      /* close enough for the cache check */
    }
    const entry: ManifestEntry = {
      id,
      name: doc.translation.name,
      language: doc.translation.language,
      source: 'licensed',
      copyright: doc.translation.copyright ?? '',
      partial: false,
      size,
      mtimeMs,
      verses: doc.verses.length,
      licensed: true,
      ...(publisher ? { publisher } : {})
    }
    this.manifest.set(id, entry)
    await this.writeManifest()
    return entry
  }

  /* ------------------------------------------------------------ listing */

  private toTranslation(entry: ManifestEntry): BibleTranslation {
    const starred = this.ctx.settings().bible.starred
    const out: StoredTranslation = {
      id: entry.id,
      name: entry.name,
      language: entry.language,
      installed: true,
      size: entry.size,
      source: entry.source,
      starred: Array.isArray(starred) ? starred.includes(entry.id) : false
    }
    if (entry.copyright) out.copyright = entry.copyright
    if (entry.partial) out.partial = true
    if (entry.licensed) {
      out.licensed = true
      out.source = 'licensed'
    }
    if (entry.publisher) out.publisher = entry.publisher
    return out
  }

  /** Whether an installed translation is licensed: sealed, never exported, served or synced whole. */
  isLicensed(id: string): boolean {
    return this.manifest.get(normaliseId(id))?.licensed === true
  }

  /** The licensed translations on this computer, for revalidation. */
  licensedInstalled(): InstalledLicensed[] {
    return [...this.manifest.values()]
      .filter((entry) => entry.licensed)
      .map((entry) => ({ id: entry.id, name: entry.name, copyright: entry.copyright, publisher: entry.publisher }))
  }

  /** Takes the name, notice and publisher the store now gives; the sealed text is untouched. */
  async refreshLicensed(update: { id: string; name: string; copyright: string; publisher: string }): Promise<void> {
    const entry = this.manifest.get(normaliseId(update.id))
    if (!entry?.licensed) return
    entry.name = update.name || entry.name
    entry.copyright = update.copyright
    if (update.publisher) entry.publisher = update.publisher
    await this.writeManifest()
  }

  /** Installed translations, default first, then alphabetically. */
  installed(): BibleTranslation[] {
    const preferred = normaliseId(this.ctx.settings().bible.defaultTranslation || KJV_ID)
    return [...this.manifest.values()]
      .map((entry) => this.toTranslation(entry))
      .sort((a, b) => {
        if (a.id === preferred) return -1
        if (b.id === preferred) return 1
        return a.name.localeCompare(b.name)
      })
  }

  has(id: string): boolean {
    return this.manifest.has(normaliseId(id))
  }

  /** Number of verses on disk for a translation, from the manifest. */
  verseCountOf(id: string): number {
    return this.manifest.get(normaliseId(id))?.verses ?? 0
  }

  /**
   * The translation a request should actually use: the one asked for when it is
   * installed, else the configured default, else whatever is installed.
   */
  resolve(idOrEmpty: string): string {
    const wanted = normaliseId(idOrEmpty ?? '')
    if (wanted && this.manifest.has(wanted)) return wanted
    const preferred = normaliseId(this.ctx.settings().bible.defaultTranslation || KJV_ID)
    if (preferred && this.manifest.has(preferred)) return preferred
    if (this.manifest.has(KJV_ID)) return KJV_ID
    const first = this.manifest.keys().next()
    return first.done ? wanted : first.value
  }

  /** The free translation in a language, or null when there is none. */
  freeIn(language: string): string | null {
    return BUILT_IN_CATALOG.find((entry) => baseLanguage(entry.language) === language)?.id ?? null
  }

  /* ------------------------------------------------------------ catalog */

  private catalogEntryFor(id: string): CatalogEntry | undefined {
    return BUILT_IN_CATALOG.find((entry) => entry.id === id) ?? this.remote.get(id)
  }

  /** Untrusted remote data: validate every field before it reaches the UI. */
  private parseRemoteCatalog(raw: unknown): CatalogEntry[] {
    const list = Array.isArray(raw)
      ? raw
      : isRec(raw) && Array.isArray(raw.translations)
        ? raw.translations
        : isRec(raw) && Array.isArray(raw.bibles)
          ? raw.bibles
          : []
    const out: CatalogEntry[] = []
    for (const entry of list) {
      if (out.length >= 200) break
      if (!isRec(entry)) continue
      const id = normaliseId(str(entry.id ?? entry.abbreviation ?? entry.abbr))
      if (!id || BUILT_IN_CATALOG.some((known) => known.id === id)) continue
      const name = str(entry.name ?? entry.title).trim().slice(0, 80)
      if (!name) continue
      const rawUrl = str(entry.url ?? entry.downloadUrl ?? entry.download ?? entry.href).trim()
      if (!rawUrl) continue
      let url: URL
      try {
        url = new URL(rawUrl)
      } catch {
        continue
      }
      if (url.protocol !== 'https:') continue
      out.push({
        id,
        name,
        language: str(entry.language ?? entry.lang, 'en').slice(0, 12) || 'en',
        copyright: str(entry.copyright ?? entry.license).slice(0, 200),
        url: url.toString()
      })
    }
    return out
  }

  /**
   * With no `sourceUrl`, the translations AutoSermon ships knowing about. With
   * one, only what that source offers — the UI shows those on their own tab, so
   * mixing the two lists there would be misleading. A source that cannot be
   * read is an error the operator needs to see, not a silent fallback.
   */
  async catalog(
    sourceUrl?: string,
    /** The store's answer when the caller already asked; asked here otherwise. */
    answer?: { entries: StoreEntry[]; signedIn: boolean } | null
  ): Promise<BibleTranslation[]> {
    const url = typeof sourceUrl === 'string' ? sourceUrl.trim() : ''
    if (url) {
      const res = await fetchJson(url, CATALOG_TIMEOUT_MS, 1)
      if (!res.ok) throw new Error(tr('That translation source could not be read.'))
      /*
       * A licensed translation comes from its publisher, through the store,
       * and from nowhere else: a third-party catalogue offering one under
       * its id is not a source the app will fetch it from.
       */
      const parsed = this.parseRemoteCatalog(res.value).filter((entry) => !this.isStoreId(entry.id))
      this.remote.clear()
      for (const entry of parsed) this.remote.set(entry.id, entry)
      return parsed.map((entry) => this.catalogRow(entry))
    }

    // The language of the sermons comes first, then the rest as listed.
    const language = baseLanguage(sermonLanguage(this.ctx.settings()))
    const own = (entry: CatalogEntry): number => (baseLanguage(entry.language) === language ? 0 : 1)
    const free = [...BUILT_IN_CATALOG].sort((a, b) => own(a) - own(b)).map((entry) => this.catalogRow(entry))
    return [...free, ...(await this.licensedRows(answer))]
  }

  private catalogRow(entry: CatalogEntry): BibleTranslation {
    const installed = this.manifest.get(entry.id)
    const starred = this.ctx.settings().bible.starred
    const out: BibleTranslation = {
      id: entry.id,
      name: installed?.name ?? entry.name,
      language: entry.language,
      installed: installed !== undefined,
      source: entry.url ? (this.remote.has(entry.id) ? 'thirdparty' : 'download') : 'builtin',
      starred: Array.isArray(starred) ? starred.includes(entry.id) : false
    }
    if (installed) out.size = installed.size
    const copyright = installed?.copyright || entry.copyright
    if (copyright) out.copyright = copyright
    return out
  }

  /* ----------------------------------------------------- licensed (store) */

  private storeDeps(): StoreDeps | null {
    const account = this.ctx.services.account
    if (!account) return null
    return { gateway: () => account.gateway(), token: () => account.token() }
  }

  /**
   * The store's catalogue, with this account's licences when signed in. Null
   * when it could not be reached; the last answer is kept for the window.
   */
  async askStore(): Promise<{ entries: StoreEntry[]; signedIn: boolean } | null> {
    const deps = this.storeDeps()
    if (!deps) return null
    const answer = await fetchStoreCatalog(deps, STORE_TIMEOUT_MS)
    if (answer) this.storeAnswer = answer
    return answer
  }

  /** Whether the store sells a translation under this id. */
  isStoreId(id: string): boolean {
    const key = normaliseId(id)
    return isLicensedCatalogId(key) || (this.storeAnswer?.entries.some((e) => e.id === key) ?? false)
  }

  /** The licensed translations, as the Official translations tab lists them. */
  private async licensedRows(answer?: { entries: StoreEntry[]; signedIn: boolean } | null): Promise<BibleTranslation[]> {
    const fresh = answer === undefined ? await this.askStore() : answer
    const known = fresh ?? this.storeAnswer
    const starred = this.ctx.settings().bible.starred
    return mergeCatalog(known?.entries ?? null).map((entry) => {
      const installed = this.manifest.get(entry.id)
      const mine = installed?.licensed ? installed : undefined
      const out: BibleTranslation = {
        id: entry.id,
        name: mine?.name ?? entry.name,
        language: entry.language,
        installed: mine !== undefined,
        source: 'licensed',
        licensed: true,
        publisher: entry.publisher,
        starred: Array.isArray(starred) ? starred.includes(entry.id) : false,
        store: offerFor(entry.store, known !== null)
      }
      if (mine) out.size = mine.size
      const copyright = entry.store?.copyright || mine?.copyright
      if (copyright) out.copyright = copyright
      return out
    })
  }

  /**
   * Opens Stripe Checkout for a licensed translation in the operator's
   * browser. Signed out, it says so instead, and the window offers sign-in.
   */
  async buy(rawId: string): Promise<BibleBuyResult> {
    const id = normaliseId(typeof rawId === 'string' ? rawId : '')
    /*
     * What the store sells is known once its catalogue has been read, which
     * the translations window does before anyone can press Buy. A request
     * that comes without the window — the assistant's — arrived before it,
     * and a translation on sale was refused as not sold. Asked first instead.
     */
    if (id && !this.isStoreId(id)) await this.askStore().catch(() => null)
    if (!id || !this.isStoreId(id)) return { ok: false, error: tr('That translation is not available in the store.') }
    const deps = this.storeDeps()
    if (!deps || !this.ctx.services.account?.state().signedIn) return { ok: false, signIn: true }
    try {
      const url = await startCheckout(deps, id, STORE_TIMEOUT_MS)
      await shell.openExternal(url)
      return { ok: true }
    } catch (err) {
      if (err instanceof StoreError && err.status === 401) return { ok: false, signIn: true }
      const message = err instanceof Error ? err.message : String(err)
      log.warn(`bible: checkout for ${id} failed`, message)
      return { ok: false, error: message }
    }
  }

  /**
   * Downloads a bought translation with this computer's device token, checks
   * it against the hash the store recorded, and seals it. The name and the
   * copyright notice are the store's, so what the window and the outputs show
   * is what the licence requires.
   */
  private async installLicensed(id: string): Promise<BibleTranslation> {
    if (!canSeal()) throw new Error(sealUnavailable())
    const deps = this.storeDeps()
    if (!deps || !this.ctx.services.account?.state().signedIn) {
      throw new Error(tr('Sign in to install licensed translations.'))
    }
    const answer = await this.askStore()
    const entry = mergeCatalog((answer ?? this.storeAnswer)?.entries ?? null).find((e) => e.id === id)
    if (!entry) throw new Error(tr('Unknown translation "{id}".', { id }))

    this.installing = entry.name
    try {
      this.ctx.toast('info', tr('Downloading {name}…', { name: entry.name }))
      const text = await downloadText(deps, id, DOWNLOAD_TIMEOUT_MS)
      let raw: unknown
      try {
        raw = JSON.parse(text) as unknown
      } catch {
        throw new Error(tr('the download was not a translation'))
      }
      let rows = isRec(raw) ? cleanRows(raw.verses) : []
      if (rows.length === 0) rows = rowsFromUnknown(raw)
      if (rows.length === 0) throw new Error(tr('the download held no verses'))
      const header = isRec(raw) && isRec(raw.translation) ? raw.translation : {}
      const doc = buildDocument(id, rows, {
        name: entry.name,
        language: entry.language,
        source: 'licensed',
        copyright: entry.store?.copyright || str(header.copyright)
      })
      const translation = doc.translation as StoredTranslation
      translation.licensed = true
      if (entry.publisher) translation.publisher = entry.publisher
      const stored = await this.writeSealed(id, doc, entry.publisher)
      this.ctx.toast('success', trn(doc.verses.length, '{name} installed — {n} verses.', '{name} installed — {n} verses.', { name: entry.name, n: doc.verses.length.toLocaleString(appLocale()) }))
      return this.toTranslation(stored)
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(/\.$/, '')
      this.ctx.toast('error', tr('Could not install {name}: {message}.', { name: entry.name, message }))
      throw new Error(tr('Could not install {name}: {message}', { name: entry.name, message }))
    } finally {
      this.installing = null
    }
  }

  /* ------------------------------------------------------------ install */

  async install(rawId: string): Promise<BibleTranslation> {
    const id = normaliseId(rawId)
    if (!id) throw new Error(tr('No translation was named.'))

    const existing = this.manifest.get(id)
    // A store translation is installed from the store even over an import of
    // the operator's own under the same id; anything else already here is done.
    const fromStore = this.isStoreId(id)
    if (existing && !existing.partial && (!fromStore || existing.licensed)) return this.toTranslation(existing)

    if (this.installing) {
      throw new Error(tr('{name} is still installing. Try again when it finishes.', { name: this.installing }))
    }

    if (fromStore) return this.installLicensed(id)

    const entry = this.catalogEntryFor(id)
    if (!entry) throw new Error(tr('Unknown translation "{id}".', { id: rawId }))

    this.installing = entry.name
    try {
      if (!entry.url) {
        // The KJV the app ships with, put back after a removal. The copy on
        // disk is quicker than a download and needs no connection.
        this.bundledRemoved = false
        if (await this.copyBundled()) {
          const restored = this.manifest.get(id)
          if (restored) {
            // Said here, as a download says it: the window cannot tell the copy from the download and adds none.
            this.ctx.toast('success', tr('{name} installed.', { name: entry.name }))
            return this.toTranslation(restored)
          }
        }
        this.ctx.toast('info', tr('Downloading {name}…', { name: entry.name }))
        await ensureKjv(this.ctx.paths, (level, message) => this.ctx.toast(level, message))
        this.bump(id)
        await this.rescan()
        const installed = this.manifest.get(id)
        if (!installed) throw new Error(tr('{name} could not be installed.', { name: entry.name }))
        return this.toTranslation(installed)
      }

      this.ctx.toast('info', tr('Downloading {name}…', { name: entry.name }))
      const res = await fetchAs(entry.url, DOWNLOAD_TIMEOUT_MS, 2, (answer) => rowsFromDownload(entry, answer))
      if (!res.ok) throw new Error(tr('the download failed'))

      const rows = res.value
      if (rows.length < MIN_INSTALL_VERSES) {
        throw new Error(tr('the file did not contain a readable translation'))
      }
      /*
       * The catalogue's own wording, or none. A third-party entry with no
       * copyright field used to be labelled "Public domain." — a claim about
       * someone else's text the app has no way to know is true.
       */
      const doc = buildDocument(id, rows, {
        name: entry.name,
        language: entry.language,
        source: this.remote.has(id) ? 'thirdparty' : 'download',
        copyright: entry.copyright.trim()
      })
      const stored = await this.writeDoc(id, doc)
      this.ctx.toast('success', trn(doc.verses.length, '{name} installed — {n} verses.', '{name} installed — {n} verses.', { name: entry.name, n: doc.verses.length.toLocaleString(appLocale()) }))
      return this.toTranslation(stored)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.ctx.toast('error', tr('Could not install {name}: {message}.', { name: entry.name, message }))
      throw new Error(tr('Could not install {name}: {message}', { name: entry.name, message }))
    } finally {
      this.installing = null
    }
  }

  /**
   * Free translations installed before 1.0.19 have no Revelation: their files
   * call it "Revelation of John", which was not read. They are downloaded
   * again, quietly; with no connection the next start tries.
   */
  async repairDownloads(): Promise<string[]> {
    const done: string[] = []
    for (const entry of BUILT_IN_CATALOG) {
      const had = this.manifest.get(entry.id)
      if (entry.language !== 'en' || !entry.url || !had || had.licensed || had.source !== 'download') continue
      if (had.verses < 30_000 || had.verses > 30_720) continue
      const res = await fetchAs(entry.url, DOWNLOAD_TIMEOUT_MS, 1, (answer) => rowsFromDownload(entry, answer))
      if (!res.ok) continue
      const rows = res.value
      if (rows.length <= had.verses || !rows.some((row) => row.b === BOOKS.length)) continue
      // Removed or replaced while it downloaded: left as it is now.
      if (this.manifest.get(entry.id) !== had) continue
      await this.writeDoc(entry.id, buildDocument(entry.id, rows, { name: had.name, language: entry.language, source: 'download', copyright: entry.copyright }))
      done.push(entry.id)
    }
    return done
  }

  async uninstall(rawId: string): Promise<void> {
    const id = normaliseId(rawId)
    if (!id || !this.manifest.has(id)) return
    const { header, vectors } = this.indexFiles(id)
    for (const file of [this.filePath(id), this.sealedPath(id), header, vectors]) {
      try {
        await rm(file, { force: true })
      } catch (err) {
        log.warn(`bible: could not remove ${basename(file)}`, err)
      }
    }
    this.manifest.delete(id)
    this.bump(id)
    if (id === KJV_ID) this.bundledRemoved = true
    await this.writeManifest()
  }

  /* ------------------------------------------------------------- import */

  /*
   * The readers themselves are convert.ts, shared with the site's upload
   * script so a publisher's file is read the same way there as here.
   */

  private async documentFromFile(file: string, preread?: string): Promise<ParsedImport | null> {
    const ext = extname(file).replace(/^\./, '').toLowerCase()
    if (ext === 'asbible') return documentFromAsbible(file)
    // Named by the file when the format names nothing; a long name by its abbreviation (idForFile).
    const named = idForFile(file)
    const text = preread ?? (await readTranslationText(file))
    return parseTranslationText(text, ext, normaliseId(named.id) || 'BIBLE', basename(file), named.name)
  }

  /**
   * Import files as translations. Each file is one translation, except USFM:
   * the USFM files picked from one folder are the books of one translation.
   */
  async importPaths(paths: string[]): Promise<BibleTranslation[]> {
    const out: BibleTranslation[] = []

    const save = async (label: string, parse: () => Promise<ParsedImport | null>): Promise<void> => {
      try {
        const parsed = await parse()
        if (!parsed) return
        if (parsed.doc.verses.length === 0) {
          this.ctx.toast('warn', tr('No verses found in {file}.', { file: label }))
          return
        }
        const replaced = this.manifest.has(parsed.id)
        const entry = await this.writeDoc(parsed.id, parsed.doc)
        out.push(this.toTranslation(entry))
        this.ctx.toast(
          'success',
          replaced
            ? trn(entry.verses, 'Replaced {name} — {n} verses.', 'Replaced {name} — {n} verses.', { name: entry.name, n: entry.verses.toLocaleString(appLocale()) })
            : trn(entry.verses, 'Imported {name} — {n} verses.', 'Imported {name} — {n} verses.', { name: entry.name, n: entry.verses.toLocaleString(appLocale()) })
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.ctx.toast('error', tr('Could not import {file}: {reason}', { file: label, reason: message }))
      }
    }

    const usfm = new Map<string, Array<{ file: string; text: string }>>()
    for (const file of paths) {
      const ext = extname(file).replace(/^\./, '').toLowerCase()
      if (ext === 'asbible') {
        await save(basename(file), () => this.documentFromFile(file))
        continue
      }
      /*
       * A .zip is the files it holds, each read as if it had been picked
       * (Bibles are handed out zipped); its USFM books are one translation.
       */
      let read: Array<{ name: string; text: string }>
      try {
        read = ext === 'zip' ? await filesFromZip(file) : [{ name: file, text: await readTranslationText(file) }]
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.ctx.toast('error', tr('Could not import {file}: {reason}', { file: basename(file), reason: message }))
        continue
      }
      if (read.length === 0) {
        this.ctx.toast('error', tr('{file} is not a supported Bible file.', { file: basename(file) }))
        continue
      }
      for (const { name, text } of read) {
        const trimmed = text.trimStart()
        const json = trimmed.startsWith('{') || trimmed.startsWith('[')
        if (!json && sniffFormat(text, extname(name).replace(/^\./, '').toLowerCase()) === 'usfm') {
          const folder = ext === 'zip' ? file : dirname(file)
          const set = usfm.get(folder)
          if (set) set.push({ file: name, text })
          else usfm.set(folder, [{ file: name, text }])
          continue
        }
        await save(basename(name), () => this.documentFromFile(name, text))
      }
    }

    for (const files of usfm.values()) {
      const label = files.length === 1 ? basename(files[0].file) : trn(files.length, '{n} USFM file', '{n} USFM files')
      await save(label, async () => documentFromUsfm(files))
    }
    return out
  }

  /** Import with a file picker when the caller did not supply paths. */
  async importWithDialog(paths?: string[]): Promise<BibleTranslation[]> {
    let chosen = paths ?? []
    if (chosen.length === 0) {
      if (isE2E()) {
        // A spec answers the picker through the environment, as doc:openDialog
        // does; a native dialog cannot be driven from a test.
        chosen = e2ePickedPaths()
      } else {
        const win = this.ctx.mainWindow()
        const options = {
          title: tr('Import a Bible translation'),
          properties: ['openFile', 'multiSelections'] as const,
          filters: IMPORT_FILTERS
        }
        const res = win
          ? await dialog.showOpenDialog(win, { ...options, properties: [...options.properties] })
          : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
        if (res.canceled) return []
        chosen = res.filePaths
      }
    }
    return this.importPaths(chosen)
  }

  /* ------------------------------------------------------------- verses */

  /** `asked` is the verse looked for, which may be one further into a text that holds several. */
  private verseAt(doc: LoadedBible, row: VerseRow, asked = 0): Verse | null {
    const book = doc.byIndex.get(row.b) ?? bookByIndex(row.b)
    if (!book) return null
    const verse = Math.max(row.v, Math.min(asked, row.to ?? row.v))
    return {
      ref: refLabel(book, row.c, verse),
      bookIndex: book.index,
      book: book.name,
      ...(book.localName ? { localBook: book.localName } : {}),
      chapter: row.c,
      verse,
      text: row.t,
      translation: doc.id
    }
  }

  /** Verses of one chapter, in order. */
  chapterRows(doc: LoadedBible, bookIndex: number, chapter: number): VerseRow[] {
    const span = doc.chapters.get(chapterKey(bookIndex, chapter))
    return span ? doc.verses.slice(span.start, span.end) : []
  }

  chapter(idOrEmpty: string, bookName: string, chapter: number): Verse[] {
    const doc = this.loadSync(idOrEmpty)
    if (!doc) return []
    const canon = findBook(bookName) ?? bookByIndex(Number.parseInt(bookName, 10))
    const book = canon && (doc.byIndex.get(canon.index) ?? canon)
    if (!book) return []
    const wanted = Math.max(1, Math.min(book.chapters, Math.trunc(chapter) || 1))
    const out: Verse[] = []
    for (const row of this.chapterRows(doc, book.index, wanted)) {
      const verse = this.verseAt(doc, row)
      if (verse) out.push(verse)
    }
    return out
  }

  /** Every verse a reference covers, including multi-chapter ranges. */
  verses(idOrEmpty: string, ref: VerseRef): Verse[] {
    const doc = this.loadSync(idOrEmpty)
    if (!doc || !ref) return []
    const book = doc.byIndex.get(ref.bookIndex) ?? bookByIndex(ref.bookIndex) ?? findBook(ref.book)
    if (!book) return []

    const firstChapter = Math.max(1, Math.min(book.chapters, Math.trunc(ref.chapter) || 1))
    const lastChapter = Math.max(
      firstChapter,
      Math.min(book.chapters, Math.trunc(ref.endChapter ?? firstChapter) || firstChapter)
    )
    const firstVerse = Math.max(1, Math.trunc(ref.verse) || 1)

    /*
     * The end verse belongs to the LAST chapter, which may not be the first.
     *
     * `Math.max(firstVerse, end)` is a sanity guard for a backwards range
     * inside one chapter — "John 3:16-2" should not read as nothing. It was
     * applied to every range, including ones that cross a chapter boundary,
     * where the end verse is normally the smaller number: "John 3:35-4:2"
     * became max(35, 2) = 35, so the congregation got John 4:1-35 instead of
     * 4:1-2. Psalm 22:31-23:1 put the whole of Psalm 23 on the screen.
     *
     * Across chapters the only floor that means anything is verse 1.
     */
    const lastVerse =
      ref.endVerse !== undefined && Number.isFinite(ref.endVerse)
        ? lastChapter > firstChapter
          ? Math.max(1, Math.trunc(ref.endVerse))
          : Math.max(firstVerse, Math.trunc(ref.endVerse))
        : lastChapter > firstChapter
          ? book.verseCounts[lastChapter - 1] || Number.MAX_SAFE_INTEGER
          : firstVerse

    const out: Verse[] = []
    for (let chapter = firstChapter; chapter <= lastChapter && out.length < MAX_RANGE_VERSES; chapter++) {
      const from = chapter === firstChapter ? firstVerse : 1
      const to = chapter === lastChapter ? lastVerse : Number.MAX_SAFE_INTEGER
      for (const row of this.chapterRows(doc, book.index, chapter)) {
        if ((row.to ?? row.v) < from || row.v > to) continue
        const verse = this.verseAt(doc, row, from)
        if (verse) out.push(verse)
        if (out.length >= MAX_RANGE_VERSES) break
      }
    }
    return out
  }

  /** A verse by its row position, used by the search tiers. */
  verseFromRow(doc: LoadedBible, row: number): Verse | null {
    const entry = doc.verses[row]
    return entry ? this.verseAt(doc, entry) : null
  }

  /**
   * The verse after this one in a translation, for a stage screen's next
   * verse — from memory only, so a publish never waits on a disk read.
   * Undefined while the translation is installed but not read in (`warm` it);
   * null when there is none: the end of the Bible, or a translation that is
   * not installed (never another one in its place).
   */
  verseAfter(id: string, at: { bookIndex: number; chapter: number; verse: number }): Verse | null | undefined {
    const wanted = normaliseId(id ?? '')
    if (!wanted || !this.has(wanted)) return null
    const doc = this.cached(wanted)
    if (!doc) return undefined
    const row = rowAfter(doc, at)
    return row ? this.verseAt(doc, row) : null
  }

  /** Reads a translation into memory without blocking; false when it cannot be read. */
  async warm(id: string): Promise<boolean> {
    const wanted = normaliseId(id ?? '')
    if (!wanted || !this.has(wanted)) return false
    return (await this.load(wanted)) !== null
  }

  booksOf(idOrEmpty: string): BibleBook[] {
    const doc = this.loadSync(idOrEmpty)
    if (doc && doc.books.length > 0) return doc.books
    return KJV_BOOKS.map((book) => ({ ...book, verseCounts: [...book.verseCounts] }))
  }
}

/* ------------------------------------------------------- bundled payload */

/**
 * Where `resources/bibles/KJV.json` can be found. Packaged builds keep it in
 * `resources/`; `electron-vite dev` runs from the project root.
 */
export const bundledKjvCandidates = (): string[] => {
  const out: string[] = []
  const add = (...parts: string[]): void => {
    const file = join(...parts)
    if (!out.includes(file)) out.push(file)
  }
  if (process.resourcesPath) {
    add(process.resourcesPath, 'resources', 'bibles', `${KJV_ID}.json`)
    add(process.resourcesPath, 'bibles', `${KJV_ID}.json`)
  }
  try {
    add(app.getAppPath(), 'resources', 'bibles', `${KJV_ID}.json`)
  } catch {
    /* app is unavailable outside Electron (unit tests) */
  }
  add(process.cwd(), 'resources', 'bibles', `${KJV_ID}.json`)
  if (process.env.ELECTRON_RENDERER_URL) add(process.cwd(), '..', 'resources', 'bibles', `${KJV_ID}.json`)
  return out
}
