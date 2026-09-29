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
 */
import { readFileSync } from 'node:fs'
import { readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { app, dialog } from 'electron'
import { BOOKS, bookByIndex, findBook, verseCount } from './books'
import { rowsFromOsis, rowsFromText, rowsFromUsfm, sniffFormat, usfmSetName } from './import'
import {
  KJV_ID,
  KJV_NAME,
  buildDocument,
  ensureKjv,
  fetchJson,
  rowsFromUnknown,
  type StoredTranslation,
  type VerseRow
} from './kjv'
import { DocumentError, readDocument, readJsonFile, writeJsonAtomic } from '../formats'
import { log } from '../../log'
import type { ServiceContext } from '../../context'
import type { BibleBook, BibleDocument, BibleTranslation, Verse, VerseRef } from '@shared/types'

/* ------------------------------------------------------------- constants */

/** Documents resident in memory at once. */
const MAX_RESIDENT = 3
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

interface CatalogEntry {
  id: string
  name: string
  language: string
  copyright: string
  /** Absent for the bundled KJV, which has its own installer. */
  url?: string
}

/**
 * Public-domain translations AutoSermon can install without an account. The
 * JSON layouts differ between sources; `rowsFromUnknown` absorbs that.
 */
const BUILT_IN_CATALOG: readonly CatalogEntry[] = [
  { id: KJV_ID, name: KJV_NAME, language: 'en', copyright: 'Public domain.' },
  {
    id: 'ASV',
    name: 'American Standard Version (1901)',
    language: 'en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/ASV.json'
  },
  {
    id: 'AKJV',
    name: 'American King James Version',
    language: 'en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/AKJV.json'
  },
  {
    id: 'YLT',
    name: "Young's Literal Translation (1898)",
    language: 'en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/YLT.json'
  },
  {
    id: 'DBY',
    name: 'Darby Translation (1890)',
    language: 'en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/Darby.json'
  },
  {
    id: 'WBS',
    name: "Webster's Bible (1833)",
    language: 'en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/Webster.json'
  },
  {
    id: 'BBE',
    name: 'Bible in Basic English',
    language: 'en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/BBE.json'
  },
  {
    id: 'GNV',
    name: 'Geneva Bible (1599)',
    language: 'en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/Geneva1599.json'
  },
  {
    id: 'JPS',
    name: 'Jewish Publication Society (1917)',
    language: 'he-en',
    copyright: 'Public domain.',
    url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/JPS.json'
  }
]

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
}

const chapterKey = (book: number, chapter: number): number => book * 1000 + chapter

/** Verse rows we can trust, in canonical order. */
const cleanRows = (raw: unknown): VerseRow[] => {
  if (!Array.isArray(raw)) return []
  const out: VerseRow[] = []
  for (const entry of raw) {
    if (!isRec(entry)) continue
    const t = entry.t
    if (typeof t !== 'string' || !t) continue
    const b = num(entry.b)
    const c = num(entry.c)
    const v = num(entry.v)
    if (b < 1 || b > BOOKS.length || c < 1 || v < 1) continue
    out.push({ b, c, v, t })
  }
  return out
}

const rowOrder = (row: VerseRow): number => row.b * 1_000_000 + row.c * 1000 + row.v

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

const coerceTranslation = (raw: unknown, id: string): StoredTranslation => {
  const rec = isRec(raw) ? raw : {}
  const source = str(rec.source) as BibleTranslation['source']
  const translation: StoredTranslation = {
    id,
    name: str(rec.name, id),
    language: str(rec.language, 'en'),
    installed: true,
    source: ['builtin', 'download', 'import', 'thirdparty'].includes(source) ? source : 'import',
    copyright: str(rec.copyright, '')
  }
  if (rec.partial === true) translation.partial = true
  return translation
}

const coerceBooks = (raw: unknown, rows: VerseRow[]): BibleBook[] => {
  const present = new Set(rows.map((row) => row.b))
  const fromCanon = BOOKS.filter((book) => present.has(book.index)).map((book) => ({
    ...book,
    verseCounts: [...book.verseCounts]
  }))
  if (!Array.isArray(raw)) return fromCanon
  const out: BibleBook[] = []
  for (const entry of raw) {
    if (!isRec(entry)) continue
    const index = num(entry.index)
    const canon = bookByIndex(index)
    if (!canon) continue
    out.push({ ...canon, verseCounts: [...canon.verseCounts] })
  }
  return out.length > 0 ? out : fromCanon
}

/** Build the resident form of a document from whatever the file contained. */
const hydrate = (raw: unknown, id: string, bytes: number, token: number): LoadedBible | null => {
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

  const books = coerceBooks(raw.books, rows)
  const byIndex = new Map<number, BibleBook>()
  for (const book of books) byIndex.set(book.index, book)

  return {
    id,
    translation: coerceTranslation(raw.translation, id),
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
    name: 'Bible translations',
    extensions: ['asbible', 'json', 'usfm', 'sfm', 'xml', 'osis', 'csv', 'txt', 'tsv', 'vpl']
  },
  { name: 'AutoSermon translation', extensions: ['asbible'] },
  { name: 'USFM', extensions: ['usfm', 'sfm'] },
  { name: 'OSIS', extensions: ['xml', 'osis'] },
  { name: 'JSON', extensions: ['json'] },
  { name: 'CSV', extensions: ['csv'] },
  { name: 'Text', extensions: ['txt', 'tsv', 'vpl'] },
  { name: 'All files', extensions: ['*'] }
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
  private installing: string | null = null
  /**
   * The operator removed the bundled KJV. Kept in the manifest so the next
   * launch does not copy it back: a removal that undoes itself on restart is
   * not a removal.
   */
  private bundledRemoved = false

  constructor(ctx: ServiceContext) {
    this.ctx = ctx
    this.dir = ctx.paths.bibles
  }

  /* ------------------------------------------------------------- paths */

  filePath(id: string): string {
    return join(this.dir, `${normaliseId(id)}.json`)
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
    for (const entry of res.value.translations) {
      if (!isRec(entry)) continue
      const id = normaliseId(str(entry.id))
      if (!id) continue
      this.manifest.set(id, {
        id,
        name: str(entry.name, id),
        language: str(entry.language, 'en'),
        source: str(entry.source, 'import') as BibleTranslation['source'],
        copyright: str(entry.copyright, ''),
        partial: entry.partial === true,
        size: num(entry.size),
        mtimeMs: num(entry.mtimeMs),
        verses: num(entry.verses)
      })
    }
  }

  private async writeManifest(): Promise<void> {
    try {
      await writeJsonAtomic(join(this.dir, MANIFEST_FILE), {
        translations: [...this.manifest.values()],
        ...(this.bundledRemoved ? { bundledRemoved: true } : {})
      })
    } catch (err) {
      log.warn('bible: could not write the translation manifest', err)
    }
  }

  private entryFrom(doc: LoadedBible, size: number, mtimeMs: number): ManifestEntry {
    return {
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
      this.ctx.toast('info', 'Preparing the King James Version…')
      await ensureKjv(this.ctx.paths, (level, message) => this.ctx.toast(level, message))
      this.bump(KJV_ID)
      await this.rescan()
    } catch (err) {
      log.error('bible: could not prepare a KJV', err)
      this.ctx.toast('error', 'Could not install a Bible translation. Import one in Settings → Bible & AI → Translations.')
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

    for (const name of names) {
      if (!name.toLowerCase().endsWith('.json')) continue
      if (name === MANIFEST_FILE || name.toLowerCase().endsWith('.index.json')) continue
      const id = normaliseId(name.slice(0, -5))
      if (!id) continue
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
      if (known && known.size === info.size && Math.abs(known.mtimeMs - info.mtimeMs) < 1) continue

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

    if (changed) await this.writeManifest()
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

  private async readFrom(file: string, id: string): Promise<LoadedBible | null> {
    try {
      const info = await stat(file)
      if (!info.isFile() || info.size > MAX_DOC_BYTES) return null
      const raw = JSON.parse(await readFile(file, 'utf8')) as unknown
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
    const doc = await this.readFrom(this.filePath(id), id)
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
      const file = this.filePath(id)
      const text = readFileSync(file, 'utf8')
      const doc = hydrate(JSON.parse(text) as unknown, id, Buffer.byteLength(text), this.token(id))
      return doc ? this.remember(doc) : null
    } catch (err) {
      log.warn(`bible: could not load ${id}`, err)
      return null
    }
  }

  /* ------------------------------------------------------------ writing */

  private async writeDoc(id: string, doc: BibleDocument): Promise<ManifestEntry> {
    const file = this.filePath(id)
    const tmp = `${file}.tmp`
    const json = JSON.stringify(doc)
    await writeFile(tmp, json, 'utf8')
    await rename(tmp, file)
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
    return out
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
  async catalog(sourceUrl?: string): Promise<BibleTranslation[]> {
    let entries: CatalogEntry[] = [...BUILT_IN_CATALOG]

    const url = sourceUrl?.trim()
    if (url) {
      const res = await fetchJson(url, CATALOG_TIMEOUT_MS, 1)
      if (!res.ok) throw new Error('That translation source could not be read.')
      const parsed = this.parseRemoteCatalog(res.value)
      this.remote.clear()
      for (const entry of parsed) this.remote.set(entry.id, entry)
      entries = parsed
    }

    return entries.map((entry) => {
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
    })
  }

  /* ------------------------------------------------------------ install */

  async install(rawId: string): Promise<BibleTranslation> {
    const id = normaliseId(rawId)
    if (!id) throw new Error('No translation was named.')

    const existing = this.manifest.get(id)
    if (existing && !existing.partial) return this.toTranslation(existing)

    if (this.installing) {
      throw new Error(`${this.installing} is still installing. Try again when it finishes.`)
    }

    const entry = this.catalogEntryFor(id)
    if (!entry) throw new Error(`Unknown translation "${rawId}".`)

    this.installing = entry.name
    try {
      if (!entry.url) {
        // The KJV the app ships with, put back after a removal. The copy on
        // disk is quicker than a download and needs no connection.
        this.bundledRemoved = false
        if (await this.copyBundled()) {
          const restored = this.manifest.get(id)
          if (restored) return this.toTranslation(restored)
        }
        this.ctx.toast('info', `Downloading ${entry.name}…`)
        await ensureKjv(this.ctx.paths, (level, message) => this.ctx.toast(level, message))
        this.bump(id)
        await this.rescan()
        const installed = this.manifest.get(id)
        if (!installed) throw new Error(`${entry.name} could not be installed.`)
        return this.toTranslation(installed)
      }

      this.ctx.toast('info', `Downloading ${entry.name}…`)
      const res = await fetchJson(entry.url, DOWNLOAD_TIMEOUT_MS, 2)
      if (!res.ok) throw new Error('the download failed')

      const rows = rowsFromUnknown(res.value)
      if (rows.length < MIN_INSTALL_VERSES) {
        throw new Error('the file did not contain a readable translation')
      }
      const doc = buildDocument(id, rows, {
        name: entry.name,
        language: entry.language,
        source: this.remote.has(id) ? 'thirdparty' : 'download',
        copyright: entry.copyright || 'Public domain.'
      })
      const stored = await this.writeDoc(id, doc)
      this.ctx.toast('success', `${entry.name} installed — ${doc.verses.length.toLocaleString()} verses.`)
      return this.toTranslation(stored)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.ctx.toast('error', `Could not install ${entry.name}: ${message}.`)
      throw new Error(`Could not install ${entry.name}: ${message}`)
    } finally {
      this.installing = null
    }
  }

  async uninstall(rawId: string): Promise<void> {
    const id = normaliseId(rawId)
    if (!id || !this.manifest.has(id)) return
    const { header, vectors } = this.indexFiles(id)
    for (const file of [this.filePath(id), header, vectors]) {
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

  /** A file's text, after the checks every import makes. */
  private async readImportText(file: string): Promise<string> {
    const info = await stat(file)
    if (!info.isFile()) throw new DocumentError('That path is not a file.')
    if (info.size > MAX_DOC_BYTES) throw new DocumentError('That file is too large to import.')
    return (await readFile(file, 'utf8')).replace(/^﻿/, '')
  }

  /**
   * One translation from any number of USFM files.
   *
   * USFM is published one book per file, so the files picked together from
   * one folder are one translation. It is named after what their file names
   * share ("engwebp" in `02-GENengwebp.usfm`), else after the folder.
   */
  private documentFromUsfm(files: Array<{ file: string; text: string }>): ParsedImport {
    const rows: VerseRow[] = []
    const codes: string[] = []
    for (const { text } of files) {
      const parsed = rowsFromUsfm(text)
      for (const row of parsed.rows) rows.push(row)
      for (const code of parsed.books) codes.push(code)
    }
    const names = files.map(({ file }) => basename(file, extname(file)))
    const folder = basename(dirname(files[0]?.file ?? ''))
    const id = normaliseId(usfmSetName(names, codes)) || normaliseId(folder) || normaliseId(names[0] ?? '') || 'BIBLE'
    if (rows.length === 0) throw new DocumentError('no readable verses.')
    return { id, doc: buildDocument(id, rows, { name: id, language: 'en', source: 'import', copyright: '' }) }
  }

  private async documentFromFile(file: string, preread?: string): Promise<ParsedImport | null> {
    const ext = extname(file).replace(/^\./, '').toLowerCase()
    const fallbackId = normaliseId(basename(file, extname(file))) || 'BIBLE'

    if (ext === 'asbible') {
      const result = await readDocument(file)
      if (result.body.kind !== 'bible') {
        throw new DocumentError(`${basename(file)} is an AutoSermon file, but not a translation.`)
      }
      const incoming = result.body.bible
      const id = normaliseId(incoming.translation.id) || fallbackId
      const stored = incoming.translation as StoredTranslation
      const doc = buildDocument(id, cleanRows(incoming.verses), {
        name: incoming.translation.name || id,
        language: incoming.translation.language || 'en',
        source: 'import',
        copyright: incoming.translation.copyright ?? '',
        partial: stored.partial === true
      })
      return { id, doc }
    }

    const text = preread ?? (await this.readImportText(file))

    let rows: VerseRow[] = []
    let header: Pick<StoredTranslation, 'id' | 'name' | 'language' | 'copyright'> | null = null
    const trimmed = text.trimStart()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let raw: unknown
      try {
        raw = JSON.parse(text) as unknown
      } catch {
        throw new DocumentError(`${basename(file)} is not valid JSON.`)
      }
      rows = rowsFromUnknown(raw)
      if (isRec(raw) && isRec(raw.translation)) {
        header = coerceTranslation(raw.translation, normaliseId(str(raw.translation.id)) || fallbackId)
      }
    }
    if (rows.length === 0) {
      const format = sniffFormat(text, ext)
      if (format === 'osis') {
        const osis = rowsFromOsis(text)
        rows = osis.rows
        header = {
          id: normaliseId(osis.id ?? '') || fallbackId,
          name: osis.name || normaliseId(osis.id ?? '') || fallbackId,
          language: osis.language || 'en',
          copyright: ''
        }
      } else if (format === 'usfm') {
        rows = rowsFromUsfm(text).rows
      } else {
        rows = rowsFromText(text, ext)
      }
    }
    if (rows.length === 0) throw new DocumentError('no readable verses.')

    const id = (header ? normaliseId(header.id) : '') || fallbackId
    const doc = buildDocument(id, rows, {
      name: header?.name || id,
      language: header?.language || 'en',
      source: 'import',
      copyright: header?.copyright ?? ''
    })
    return { id, doc }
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
          this.ctx.toast('warn', `No verses found in ${label}.`)
          return
        }
        const replaced = this.manifest.has(parsed.id)
        const entry = await this.writeDoc(parsed.id, parsed.doc)
        out.push(this.toTranslation(entry))
        this.ctx.toast(
          'success',
          `${replaced ? 'Replaced' : 'Imported'} ${entry.name} — ${entry.verses.toLocaleString()} verses.`
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.ctx.toast('error', `Could not import ${label}: ${message}`)
      }
    }

    const usfm = new Map<string, Array<{ file: string; text: string }>>()
    for (const file of paths) {
      const ext = extname(file).replace(/^\./, '').toLowerCase()
      if (ext === 'asbible') {
        await save(basename(file), () => this.documentFromFile(file))
        continue
      }
      let text: string
      try {
        text = await this.readImportText(file)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.ctx.toast('error', `Could not import ${basename(file)}: ${message}`)
        continue
      }
      const trimmed = text.trimStart()
      const json = trimmed.startsWith('{') || trimmed.startsWith('[')
      if (!json && sniffFormat(text, ext) === 'usfm') {
        const folder = dirname(file)
        const set = usfm.get(folder)
        if (set) set.push({ file, text })
        else usfm.set(folder, [{ file, text }])
        continue
      }
      await save(basename(file), () => this.documentFromFile(file, text))
    }

    for (const files of usfm.values()) {
      const label = files.length === 1 ? basename(files[0].file) : `${files.length} USFM files`
      await save(label, async () => this.documentFromUsfm(files))
    }
    return out
  }

  /** Import with a file picker when the caller did not supply paths. */
  async importWithDialog(paths?: string[]): Promise<BibleTranslation[]> {
    let chosen = paths ?? []
    if (chosen.length === 0) {
      const win = this.ctx.mainWindow()
      const options = {
        title: 'Import a Bible translation',
        properties: ['openFile', 'multiSelections'] as const,
        filters: IMPORT_FILTERS
      }
      const res = win
        ? await dialog.showOpenDialog(win, { ...options, properties: [...options.properties] })
        : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
      if (res.canceled) return []
      chosen = res.filePaths
    }
    return this.importPaths(chosen)
  }

  /* ------------------------------------------------------------- verses */

  private verseAt(doc: LoadedBible, row: VerseRow): Verse | null {
    const book = doc.byIndex.get(row.b) ?? bookByIndex(row.b)
    if (!book) return null
    return {
      ref: refLabel(book, row.c, row.v),
      bookIndex: book.index,
      book: book.name,
      chapter: row.c,
      verse: row.v,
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
    const book = findBook(bookName) ?? bookByIndex(Number.parseInt(bookName, 10))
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
          ? verseCount(book.index, lastChapter) || Number.MAX_SAFE_INTEGER
          : firstVerse

    const out: Verse[] = []
    for (let chapter = firstChapter; chapter <= lastChapter && out.length < MAX_RANGE_VERSES; chapter++) {
      const from = chapter === firstChapter ? firstVerse : 1
      const to = chapter === lastChapter ? lastVerse : Number.MAX_SAFE_INTEGER
      for (const row of this.chapterRows(doc, book.index, chapter)) {
        if (row.v < from || row.v > to) continue
        const verse = this.verseAt(doc, row)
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

  booksOf(idOrEmpty: string): BibleBook[] {
    const doc = this.loadSync(idOrEmpty)
    if (doc && doc.books.length > 0) return doc.books
    return BOOKS.map((book) => ({ ...book, verseCounts: [...book.verseCounts] }))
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
