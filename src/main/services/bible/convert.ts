/**
 * A translation file, in any format the importer reads, turned into the
 * document the app stores.
 *
 * No Electron here. The store's Import files uses it, and so does the site's
 * web/scripts/bible-product.mjs, which bundles this file to convert a
 * publisher's text into exactly the form the app installs before uploading
 * it — one reader for both, so what the owner uploads is what the app reads.
 *
 * Formats: AutoSermon's own .asbible; JSON in the layouts `rowsFromUnknown`
 * absorbs; OSIS, Zefania and OpenSong XML; USFM (a folder's files are one
 * translation's books); CSV, tab/|-separated and written-out verse lines
 * (bible/import.ts); and any of those inside a .zip.
 */
import { tr } from '../../../shared/i18n'
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname } from 'node:path'
import { unzipSync } from 'fflate'
import { languageOfText } from './names'
import { rowsFromBibleXml, rowsFromOsis, rowsFromText, rowsFromUsfm, sniffFormat, usfmSetName } from './import'
import { buildDocument, rowsFromUnknown, type StoredTranslation, type VerseRow } from './kjv'
import { BOOKS } from './books'
import { DocumentError, readDocument } from '../formats'
import type { BibleDocument, BibleTranslation } from '@shared/types'

/** A translation file larger than this is not a translation. */
export const MAX_TRANSLATION_BYTES = 400 * 1024 * 1024

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb)

const num = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb)

/** The store's id rule (store.ts `normaliseId`), repeated so this file needs no Electron. */
const toId = (raw: string): string =>
  raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12)

const SOURCES: ReadonlyArray<BibleTranslation['source']> = ['builtin', 'download', 'import', 'thirdparty', 'licensed']

/** Verse rows we can trust, in the order they came. */
export const cleanRows = (raw: unknown): VerseRow[] => {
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
    const to = num(entry.to)
    out.push(to > v ? { b, c, v, t, to } : { b, c, v, t })
  }
  return out
}

/** A stored translation header, from whatever a file's `translation` held. */
export const coerceTranslation = (raw: unknown, id: string): StoredTranslation => {
  const rec = isRec(raw) ? raw : {}
  const source = str(rec.source) as BibleTranslation['source']
  const translation: StoredTranslation = {
    id,
    name: str(rec.name, id),
    language: str(rec.language, 'en'),
    installed: true,
    source: SOURCES.includes(source) ? source : 'import',
    copyright: str(rec.copyright, '')
  }
  if (rec.partial === true) translation.partial = true
  if (rec.licensed === true) translation.licensed = true
  const publisher = str(rec.publisher).trim()
  if (publisher) translation.publisher = publisher
  return translation
}

/** A translation read from a file, ready to write. */
export interface ParsedTranslation {
  id: string
  doc: BibleDocument
}

/**
 * One file's text that is not USFM (USFM is read as a set, below).
 * `fallbackId` names it when the format carries no id of its own.
 */
export function parseTranslationText(
  text: string,
  ext: string,
  fallbackId: string,
  label = tr('The file'),
  fallbackName = ''
): ParsedTranslation {
  let rows: VerseRow[] = []
  let header: Pick<StoredTranslation, 'id' | 'name' | 'language' | 'copyright'> | null = null
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let raw: unknown
    try {
      raw = JSON.parse(text) as unknown
    } catch {
      throw new DocumentError(tr('“{label}” is not valid JSON.', { label }))
    }
    rows = rowsFromUnknown(raw)
    if (isRec(raw) && isRec(raw.translation)) {
      header = coerceTranslation(raw.translation, toId(str(raw.translation.id)) || fallbackId)
    }
  }
  if (rows.length === 0) {
    const format = sniffFormat(text, ext)
    if (format === 'osis') {
      const osis = rowsFromOsis(text)
      rows = osis.rows
      header = {
        id: toId(osis.id ?? '') || fallbackId,
        name: osis.name || toId(osis.id ?? '') || fallbackId,
        language: osis.language || '',
        copyright: ''
      }
    } else if (format === 'zefania' || format === 'opensong') {
      const xml = rowsFromBibleXml(text, format)
      rows = xml.rows
      // Named by the file (fallbackId) unless it names itself; its own biblename codes are no one's abbreviation.
      header = { id: fallbackId, name: xml.name || fallbackName || fallbackId, language: xml.language || '', copyright: '' }
    } else if (format === 'usfm') {
      rows = rowsFromUsfm(text).rows
    } else {
      rows = rowsFromText(text, ext)
    }
  }
  if (rows.length === 0) throw new DocumentError(tr('no readable verses.'))

  const id = (header ? toId(header.id) : '') || fallbackId
  const doc = buildDocument(id, rows, {
    name: header?.name || fallbackName || id,
    language: header?.language || 'en',
    source: 'import',
    copyright: header?.copyright ?? ''
  })
  return { id, doc }
}

/**
 * One translation from any number of USFM files.
 *
 * USFM is published one book per file, so the files picked together from
 * one folder are one translation. It is named after what their file names
 * share ("engwebp" in `02-GENengwebp.usfm`), else after the folder.
 */
export function documentFromUsfm(files: Array<{ file: string; text: string }>): ParsedTranslation {
  const rows: VerseRow[] = []
  const codes: string[] = []
  for (const { text } of files) {
    const parsed = rowsFromUsfm(text)
    for (const row of parsed.rows) rows.push(row)
    for (const code of parsed.books) codes.push(code)
  }
  const names = files.map(({ file }) => basename(file, extname(file)))
  const folder = basename(dirname(files[0]?.file ?? ''))
  const id = toId(usfmSetName(names, codes)) || toId(folder) || toId(names[0] ?? '') || 'BIBLE'
  if (rows.length === 0) throw new DocumentError(tr('no readable verses.'))
  return { id, doc: buildDocument(id, rows, { name: id, language: 'en', source: 'import', copyright: '' }) }
}

/** AutoSermon's own translation file. */
export async function documentFromAsbible(file: string): Promise<ParsedTranslation> {
  const fallbackId = toId(basename(file, extname(file))) || 'BIBLE'
  const result = await readDocument(file)
  if (result.body.kind !== 'bible') {
    throw new DocumentError(tr('“{file}” is an AutoSermon file, but not a translation.', { file: basename(file) }))
  }
  const incoming = result.body.bible
  const id = toId(incoming.translation.id) || fallbackId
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

/**
 * A translation file's bytes as text, in the encoding it is written in.
 *
 * Not every Bible file is UTF-8: XML Bibles shared between church programs
 * are often ISO-8859-1 and say so in their declaration, and some files are
 * UTF-16. Read as UTF-8, their curly quotes and accents became U+FFFD. A
 * file that declares nothing and is not valid UTF-8 is read as Windows-1252,
 * which ISO-8859-1 files are in practice.
 */
/*
 * Windows-1252's 0x80-0x9F, where it differs from Latin-1: curly quotes,
 * dashes, the euro sign. Decoded here, because TextDecoder('windows-1252')
 * in the Node that Electron 33 runs (20.18) reads these bytes as Latin-1's
 * control characters, and the quotes were dropped from imported verses.
 */
const CP1252_HIGH =
  '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f' +
  '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178'

const windows1252 = (bytes: Uint8Array): string => {
  let text = ''
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return text.replace(/[\u0080-\u009f]/g, (c) => CP1252_HIGH[c.charCodeAt(0) - 0x80])
}

export const decodeTranslation = (bytes: Uint8Array): string => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3))
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 512))
  const declared = /encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1]?.toLowerCase() ?? ''
  if (/^(iso-?8859-1|latin-?1|windows-1252|cp-?1252)$/.test(declared)) return windows1252(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return windows1252(bytes)
  }
}

/** A file's text, after the checks every import makes. */
export async function readTranslationText(file: string): Promise<string> {
  const info = await stat(file)
  if (!info.isFile()) throw new DocumentError(tr('That path is not a file.'))
  if (info.size > MAX_TRANSLATION_BYTES) throw new DocumentError(tr('That file is too large to import.'))
  return decodeTranslation(new Uint8Array(await readFile(file)))
}

export const extensionOf = (file: string): string => extname(file).replace(/^\./, '').toLowerCase()

/** The kinds of file a translation is read from, inside a .zip as well as on its own. */
const READABLE = new Set(['json', 'usfm', 'sfm', 'xml', 'xmm', 'osis', 'csv', 'txt', 'tsv', 'vpl'])

/**
 * The translation files a .zip holds, each by its own name.
 *
 * Bibles are handed out zipped, one XML inside. Files of other kinds, and
 * the __MACOSX copies a Mac adds, are left in it; one past the size a
 * translation can be is not opened.
 */
export async function filesFromZip(file: string): Promise<Array<{ name: string; text: string }>> {
  const info = await stat(file)
  if (!info.isFile()) throw new DocumentError(tr('That path is not a file.'))
  if (info.size > MAX_TRANSLATION_BYTES) throw new DocumentError(tr('That file is too large to import.'))
  return filesInZip(new Uint8Array(await readFile(file)))
}

/** `filesFromZip`, of a zip already read. */
export const filesInZip = (bytes: Uint8Array): Array<{ name: string; text: string }> => {
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes, {
      filter: (f) =>
        !f.name.endsWith('/') &&
        !f.name.startsWith('__MACOSX/') &&
        READABLE.has(extensionOf(f.name)) &&
        f.originalSize <= MAX_TRANSLATION_BYTES
    })
  } catch {
    throw new DocumentError(tr('it is not a .zip that can be opened.'))
  }
  return Object.entries(entries).map(([name, inside]) => ({ name, text: decodeTranslation(inside) }))
}

/** "Bible_English_NKJV", "NewInternationalVersion", "AmplifiedBible" as words. */
const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[\s_\-.]+/)
    .filter(Boolean)

const GENERIC = new Set(['bible', 'english', 'version', 'translation', 'holy'])

/**
 * The id and name a translation file gives itself by its name.
 *
 * Ids are 12 letters, so "Bible_English_NKJV" and "Bible_English_NLT" were
 * both BIBLEENGLISH, and the second replaced the first. A name that fits is
 * its id as it always was; a longer one is known by its abbreviation (NKJV),
 * the initials of three or more words (New International Version: NIV), or
 * what is left without the words every Bible's name has (Amplified).
 */
export const idForFile = (file: string): { id: string; name: string } => {
  const base = basename(file, extname(file))
  const words = wordsOf(base)
  const name = words.join(' ')
  const plain = toId(base)
  if (base.toUpperCase().replace(/[^A-Z0-9]/g, '').length <= 12) return { id: plain || 'BIBLE', name: plain ? '' : name }
  const abbreviation = [...words].reverse().find((w) => /^[A-Z0-9]{2,6}$/.test(w) && !GENERIC.has(w.toLowerCase()))
  if (abbreviation) return { id: abbreviation, name }
  if (words.length >= 3) return { id: toId(words.map((w) => w[0]).join('')), name }
  const kept = words.filter((w) => !GENERIC.has(w.toLowerCase()))
  return { id: toId(kept.join('')) || plain || 'BIBLE', name }
}

/**
 * Every translation in a set of files, the way Import files reads them: each
 * file is one translation, except USFM, where the files from one folder are
 * the books of one. Throws on the first file that cannot be read — the owner's
 * upload must not quietly drop a book.
 */
export async function convertFiles(paths: string[]): Promise<ParsedTranslation[]> {
  const out: ParsedTranslation[] = []
  const usfm = new Map<string, Array<{ file: string; text: string }>>()
  for (const file of paths) {
    const ext = extensionOf(file)
    if (ext === 'asbible') {
      out.push(await documentFromAsbible(file))
      continue
    }
    // A .zip is its files, each read as if picked; its USFM books are one translation.
    const read = ext === 'zip' ? await filesFromZip(file) : [{ name: file, text: await readTranslationText(file) }]
    for (const { name, text } of read) {
      const trimmed = text.trimStart()
      const json = trimmed.startsWith('{') || trimmed.startsWith('[')
      if (!json && sniffFormat(text, extensionOf(name)) === 'usfm') {
        const folder = ext === 'zip' ? file : dirname(file)
        const set = usfm.get(folder)
        if (set) set.push({ file: name, text })
        else usfm.set(folder, [{ file: name, text }])
        continue
      }
      const named = idForFile(name)
      out.push(parseTranslationText(text, extensionOf(name), named.id, basename(name), named.name))
    }
  }
  for (const files of usfm.values()) out.push(documentFromUsfm(files))
  return out
}
