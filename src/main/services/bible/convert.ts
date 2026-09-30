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
 * absorbs; OSIS XML; USFM (a folder's files are one translation's books);
 * CSV, tab/|-separated and written-out verse lines (bible/import.ts).
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname } from 'node:path'
import { rowsFromOsis, rowsFromText, rowsFromUsfm, sniffFormat, usfmSetName } from './import'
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
    out.push({ b, c, v, t })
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
export function parseTranslationText(text: string, ext: string, fallbackId: string, label = 'The file'): ParsedTranslation {
  let rows: VerseRow[] = []
  let header: Pick<StoredTranslation, 'id' | 'name' | 'language' | 'copyright'> | null = null
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let raw: unknown
    try {
      raw = JSON.parse(text) as unknown
    } catch {
      throw new DocumentError(`${label} is not valid JSON.`)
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

  const id = (header ? toId(header.id) : '') || fallbackId
  const doc = buildDocument(id, rows, {
    name: header?.name || id,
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
  if (rows.length === 0) throw new DocumentError('no readable verses.')
  return { id, doc: buildDocument(id, rows, { name: id, language: 'en', source: 'import', copyright: '' }) }
}

/** AutoSermon's own translation file. */
export async function documentFromAsbible(file: string): Promise<ParsedTranslation> {
  const fallbackId = toId(basename(file, extname(file))) || 'BIBLE'
  const result = await readDocument(file)
  if (result.body.kind !== 'bible') {
    throw new DocumentError(`${basename(file)} is an AutoSermon file, but not a translation.`)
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

/** A file's text, after the checks every import makes. */
export async function readTranslationText(file: string): Promise<string> {
  const info = await stat(file)
  if (!info.isFile()) throw new DocumentError('That path is not a file.')
  if (info.size > MAX_TRANSLATION_BYTES) throw new DocumentError('That file is too large to import.')
  return (await readFile(file, 'utf8')).replace(/^﻿/, '')
}

export const extensionOf = (file: string): string => extname(file).replace(/^\./, '').toLowerCase()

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
    const text = await readTranslationText(file)
    const trimmed = text.trimStart()
    const json = trimmed.startsWith('{') || trimmed.startsWith('[')
    if (!json && sniffFormat(text, ext) === 'usfm') {
      const folder = dirname(file)
      const set = usfm.get(folder)
      if (set) set.push({ file, text })
      else usfm.set(folder, [{ file, text }])
      continue
    }
    out.push(parseTranslationText(text, ext, toId(basename(file, extname(file))) || 'BIBLE', basename(file)))
  }
  for (const files of usfm.values()) out.push(documentFromUsfm(files))
  return out
}
