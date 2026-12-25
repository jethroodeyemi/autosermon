/**
 * Vendors a Bible translation into resources/bibles as a BibleDocument.
 *
 * Every build runs it, and every installed copy of AutoSermon has real
 * scripture on first launch with no download and no native module. The app
 * falls back to fetching a KJV at runtime, but a vendored file is what makes
 * the very first Sunday work on a church laptop with no internet.
 *
 * The KJV is one text and no other (kjv-text.cjs): from one commit, asked for
 * from two hosts until every book has come, and compared with its hash. When
 * it is not that text, nothing is written and the build stops.
 *
 *   node scripts/build-bible.mjs                       # the KJV the app carries
 *   node scripts/build-bible.mjs --source <url|file>   # any supported layout
 *   node scripts/build-bible.mjs --id ASV --name "American Standard Version" \
 *        --source https://example.org/ASV.json
 *
 * Options:
 *   --id <ID>          translation id / file name         (default KJV)
 *   --name <name>      display name                       (default from --id)
 *   --language <code>  language tag                       (default en)
 *   --copyright <text> rights line                        (default public domain)
 *   --source <url|path> single JSON file to convert
 *   --out <dir>        output directory                   (default resources/bibles)
 *   --pretty           write indented JSON (much larger)
 *   --if-missing       do nothing when the file is already there and, for the
 *                      KJV, is the right text: what a build runs, so a fresh
 *                      clone or a CI machine has the Bible the installer must
 *                      carry (it is git-ignored, 5 MB)
 *   --hosts <urls>     where the KJV's 66 book files are, separated by commas
 *   --wait <ms>        how long before a book is asked for again (default 500, longer each time)
 *
 * Supported source layouts: {books:[{name,chapters:[{chapter,verses:[{verse,text}]}]}]},
 * one aruljohn book file, a flat array of {book,chapter,verse,text}, an existing
 * BibleDocument, and the {resultset:{row:[{field:[...]}]}} SQL export.
 *
 * The canon (names, order, chapter counts) is read straight out of
 * src/main/services/bible/books.ts so this script can never disagree with the app.
 */
import { readFile, rename, stat, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import kjvText from './kjv-text.cjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BOOKS_FILE = join(ROOT, 'src', 'main', 'services', 'bible', 'books.ts')

const { KJV_COMMIT, KJV_SHA256, textHash } = kjvText
const KJV_HOSTS = [
  `https://raw.githubusercontent.com/aruljohn/Bible-kjv/${KJV_COMMIT}`,
  `https://cdn.jsdelivr.net/gh/aruljohn/Bible-kjv@${KJV_COMMIT}`
]
/** How many times a book is asked for, one host after the other. */
const KJV_TRIES = 10
const LONGEST_WAIT_MS = 10_000

const KJV_TOTAL_VERSES = 31_102
const FETCH_TIMEOUT_MS = 60_000
const CONCURRENCY = 6

/* ------------------------------------------------------------------ args */

function parseArgs(argv) {
  const out = { id: 'KJV', pretty: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    if (key === 'pretty') {
      out.pretty = true
      continue
    }
    if (key === 'if-missing') {
      out.ifMissing = true
      continue
    }
    if (key === 'help' || key === 'h') {
      out.help = true
      continue
    }
    const value = argv[++i]
    if (value === undefined) throw new Error(`--${key} needs a value`)
    out[key] = value
  }
  return out
}

const USAGE = `build-bible — vendor a translation into resources/bibles

  node scripts/build-bible.mjs [--id KJV] [--name "King James Version"]
                               [--language en] [--copyright "Public domain."]
                               [--source <url|file>] [--out <dir>] [--pretty]
`

/* ----------------------------------------------------------------- canon */

/** Read the 66-book canon out of books.ts so there is one source of truth. */
async function loadCanon() {
  const source = await readFile(BOOKS_FILE, 'utf8')
  const seed = /\{\s*n:\s*'([^']+)',\s*a:\s*'([^']+)',\s*t:\s*'(OT|NT)',\s*x:\s*\[[^\]]*\],\s*v:\s*\[([\d,\s]+)\]\s*\}/g
  const books = []
  let match
  while ((match = seed.exec(source)) !== null) {
    const verseCounts = match[4]
      .split(',')
      .map((n) => Number.parseInt(n.trim(), 10))
      .filter((n) => Number.isFinite(n))
    books.push({
      index: books.length + 1,
      name: match[1],
      abbr: match[2],
      testament: match[3],
      chapters: verseCounts.length,
      verseCounts
    })
  }
  if (books.length !== 66) {
    throw new Error(`could not read the canon from books.ts (found ${books.length} books, expected 66)`)
  }
  return books
}

const normaliseName = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/\s+/g, '')
    .trim()

/** name/abbr/common-variant -> canonical index. */
function buildAliases(books) {
  const aliases = new Map()
  const add = (text, index) => {
    const key = normaliseName(text)
    if (key && !aliases.has(key)) aliases.set(key, index)
  }
  const ordinals = [
    ['1', 'i', 'first'],
    ['2', 'ii', 'second'],
    ['3', 'iii', 'third']
  ]
  for (const book of books) {
    add(book.name, book.index)
    add(book.abbr, book.index)
    const numbered = /^([123])\s+(.+)$/.exec(book.name)
    if (numbered) {
      const base = numbered[2]
      for (const prefix of ordinals[Number(numbered[1]) - 1]) {
        add(`${prefix} ${base}`, book.index)
        add(`${prefix}${base}`, book.index)
      }
    }
  }
  // Spellings the public-domain feeds use that the canonical names do not.
  const extras = [
    ['song of songs', 'Song of Solomon'],
    ['songs of solomon', 'Song of Solomon'],
    ['canticles', 'Song of Solomon'],
    ['psalm', 'Psalms'],
    ['psalter', 'Psalms'],
    ['acts of the apostles', 'Acts'],
    ['revelation of john', 'Revelation'],
    ['the revelation', 'Revelation'],
    ['revelations', 'Revelation'],
    ['apocalypse', 'Revelation']
  ]
  for (const [alias, target] of extras) {
    const book = books.find((entry) => entry.name === target)
    if (book) add(alias, book.index)
  }
  return aliases
}

/* ------------------------------------------------------------------ http */

async function fetchText(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' })
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`)
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

async function fetchJson(url, attempts = 2) {
  let last
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return JSON.parse(await fetchText(url))
    } catch (err) {
      last = err
    }
  }
  throw last ?? new Error(`could not read ${url}`)
}

async function readJsonSource(source) {
  if (/^https?:\/\//i.test(source)) return fetchJson(source)
  const file = resolve(process.cwd(), source)
  await stat(file)
  return JSON.parse(await readFile(file, 'utf8'))
}

/** Nothing more is started once one has failed. */
async function pooled(items, limit, work) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try {
        out[i] = await work(items[i], i)
      } catch (err) {
        next = items.length
        throw err
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/* ------------------------------------------------------------ conversion */

const isRec = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

const toInt = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : 0
  if (typeof v === 'string') {
    const n = Number.parseInt(v.trim(), 10)
    return Number.isFinite(n) ? n : 0
  }
  return 0
}

const cleanText = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

function rowsFromChapter(raw, bookIndex, fallbackChapter, out) {
  if (!isRec(raw)) return
  const chapter = toInt(raw.chapter ?? raw.c ?? raw.num) || fallbackChapter
  const verses = raw.verses ?? raw.v
  if (!Array.isArray(verses)) return
  verses.forEach((entry, i) => {
    if (typeof entry === 'string') {
      const text = cleanText(entry)
      if (text) out.push({ b: bookIndex, c: chapter, v: i + 1, t: text })
      return
    }
    if (!isRec(entry)) return
    const text = cleanText(entry.text ?? entry.t)
    if (!text) return
    out.push({ b: bookIndex, c: chapter, v: toInt(entry.verse ?? entry.v ?? entry.num) || i + 1, t: text })
  })
}

function rowsFromBook(raw, aliases, out, forcedIndex) {
  if (!isRec(raw)) return
  const name = typeof raw.name === 'string' ? raw.name : typeof raw.book === 'string' ? raw.book : ''
  const index = forcedIndex ?? aliases.get(normaliseName(name))
  if (!index) {
    if (name) console.warn(`  ! skipped an unrecognised book: "${name}"`)
    return
  }
  const chapters = raw.chapters ?? raw.c
  if (!Array.isArray(chapters)) return
  chapters.forEach((chapter, i) => rowsFromChapter(chapter, index, i + 1, out))
}

/** Verse rows from any of the supported layouts. */
function rowsFromUnknown(raw, aliases) {
  const out = []

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!isRec(entry)) continue
      if (Array.isArray(entry.chapters)) {
        rowsFromBook(entry, aliases, out)
        continue
      }
      const text = cleanText(entry.text ?? entry.t)
      if (!text) continue
      const name = entry.book_name ?? entry.book ?? entry.b
      const index = typeof name === 'string' ? aliases.get(normaliseName(name)) : toInt(name)
      if (!index) continue
      out.push({ b: index, c: toInt(entry.chapter ?? entry.c), v: toInt(entry.verse ?? entry.v), t: text })
    }
    return out
  }

  if (!isRec(raw)) return out

  if (Array.isArray(raw.verses) && !Array.isArray(raw.chapters)) {
    for (const entry of raw.verses) {
      if (!isRec(entry)) continue
      const text = cleanText(entry.t ?? entry.text)
      if (!text) continue
      out.push({ b: toInt(entry.b), c: toInt(entry.c ?? entry.chapter), v: toInt(entry.v ?? entry.verse), t: text })
    }
    if (out.length) return out
  }

  if (Array.isArray(raw.books)) {
    for (const book of raw.books) rowsFromBook(book, aliases, out)
    if (out.length) return out
  }

  if (Array.isArray(raw.chapters)) {
    rowsFromBook(raw, aliases, out)
    if (out.length) return out
  }

  if (isRec(raw.resultset) && Array.isArray(raw.resultset.row)) {
    for (const entry of raw.resultset.row) {
      if (!isRec(entry) || !Array.isArray(entry.field)) continue
      const text = cleanText(entry.field[4])
      if (!text) continue
      out.push({ b: toInt(entry.field[1]), c: toInt(entry.field[2]), v: toInt(entry.field[3]), t: text })
    }
  }

  return out
}

/* ------------------------------------------------------------- pipeline */

/** Every book, or an error: a KJV with a book missing is not one. */
async function downloadKjvPerBook(books, aliases, hosts, wait) {
  console.log(`Downloading 66 book files from ${hosts.join(' and ')}`)
  const parts = await pooled(books, CONCURRENCY, async (book) => {
    const file = `${book.name.replace(/\s+/g, '')}.json`
    let last = ''
    for (let attempt = 0; attempt < KJV_TRIES; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(LONGEST_WAIT_MS, wait * 2 ** (attempt - 1))))
      try {
        const rows = []
        rowsFromBook(JSON.parse(await fetchText(`${hosts[attempt % hosts.length]}/${file}`)), aliases, rows, book.index)
        if (rows.length > 0) return rows
        last = 'it has no verses'
      } catch (err) {
        last = err.message
      }
    }
    throw new Error(`${file} could not be downloaded (${last})`)
  })
  return parts.flat()
}

/** Canonical order, no duplicates, nothing outside the canon. */
function normaliseRows(rows, books) {
  const key = (row) => row.b * 1_000_000 + row.c * 1000 + row.v
  const seen = new Set()
  const clean = []
  let dropped = 0
  for (const row of rows) {
    const book = books[row.b - 1]
    if (!book || !row.t) {
      dropped++
      continue
    }
    if (row.c < 1 || row.c > book.chapters) {
      dropped++
      continue
    }
    const max = book.verseCounts[row.c - 1] ?? 0
    if (row.v < 1 || (max > 0 && row.v > max)) {
      dropped++
      continue
    }
    const id = key(row)
    if (seen.has(id)) {
      dropped++
      continue
    }
    seen.add(id)
    clean.push(row)
  }
  clean.sort((a, b) => key(a) - key(b))
  return { rows: clean, dropped }
}

function report(rows, books, id) {
  const present = new Set(rows.map((row) => row.b))
  const missing = books.filter((book) => !present.has(book.index)).map((book) => book.name)
  console.log(`Books:  ${present.size}/66`)
  console.log(`Verses: ${rows.length.toLocaleString()}`)
  if (missing.length > 0) console.warn(`  ! missing books: ${missing.join(', ')}`)

  const counts = new Map()
  for (const row of rows) {
    const key = row.b * 1000 + row.c
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const gaps = []
  for (const book of books) {
    if (!present.has(book.index)) continue
    for (let chapter = 1; chapter <= book.chapters && gaps.length <= 12; chapter++) {
      const expected = book.verseCounts[chapter - 1] ?? 0
      const found = counts.get(book.index * 1000 + chapter) ?? 0
      if (found !== expected) gaps.push(`${book.name} ${chapter}: ${found}/${expected}`)
    }
    if (gaps.length > 12) break
  }
  if (gaps.length > 0) console.warn(`  ! incomplete chapters: ${gaps.slice(0, 12).join('; ')}…`)
  if (id === 'KJV' && rows.length !== KJV_TOTAL_VERSES) {
    console.warn(`  ! a complete KJV has ${KJV_TOTAL_VERSES.toLocaleString()} verses`)
  }
  return missing.length === 0 && gaps.length === 0
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(USAGE)
    return
  }

  const id = String(args.id).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV'
  if (args.ifMissing) {
    const existing = join(resolve(ROOT, args.out ?? join('resources', 'bibles')), `${id}.json`)
    const found = await stat(existing).catch(() => null)
    if (found && found.size > 0) {
      const right = id !== 'KJV' || (await readFile(existing, 'utf8').then((text) => textHash(JSON.parse(text).verses) === KJV_SHA256, () => false))
      if (right) {
        console.log(`${id} is already at ${existing}`)
        return
      }
      console.warn(`${existing} is not the text the app carries. It is downloaded again.`)
    }
  }
  const books = await loadCanon()
  const aliases = buildAliases(books)

  let rows = []
  if (args.source) {
    console.log(`Reading ${args.source}`)
    rows = rowsFromUnknown(await readJsonSource(args.source), aliases)
  } else if (id === 'KJV') {
    const hosts = args.hosts ? String(args.hosts).split(',') : KJV_HOSTS
    rows = await downloadKjvPerBook(books, aliases, hosts, args.wait === undefined ? 500 : Number(args.wait))
  } else {
    throw new Error(`--source is required for ${id} (only the KJV has a built-in source)`)
  }

  const { rows: verses, dropped } = normaliseRows(rows, books)
  if (dropped > 0) console.warn(`  ! dropped ${dropped} row(s) outside the canon or duplicated`)
  if (verses.length === 0) throw new Error('the source produced no verses')
  if (id === 'KJV' && !args.source && textHash(verses) !== KJV_SHA256) {
    throw new Error(`the KJV downloaded is not the text the app carries (${verses.length.toLocaleString()} verses)`)
  }

  const complete = report(verses, books, id)

  const present = new Set(verses.map((row) => row.b))
  const document = {
    translation: {
      id,
      name: args.name ?? (id === 'KJV' ? 'King James Version' : id),
      language: args.language ?? 'en',
      installed: true,
      source: 'builtin',
      copyright: args.copyright ?? 'Public domain.'
    },
    books: books
      .filter((book) => present.has(book.index))
      .map((book) => ({
        index: book.index,
        name: book.name,
        abbr: book.abbr,
        testament: book.testament,
        chapters: book.chapters,
        verseCounts: book.verseCounts
      })),
    verses
  }
  if (!complete) document.translation.partial = true

  const outDir = resolve(ROOT, args.out ?? join('resources', 'bibles'))
  await mkdir(outDir, { recursive: true })
  const target = join(outDir, `${id}.json`)
  const tmp = `${target}.tmp`
  const json = args.pretty ? JSON.stringify(document, null, 2) : JSON.stringify(document)
  await writeFile(tmp, json, 'utf8')
  await rename(tmp, target)

  const mb = (Buffer.byteLength(json) / (1024 * 1024)).toFixed(1)
  console.log(`Wrote ${target} (${mb} MB)`)
  if (!complete) console.warn('The document is marked partial; AutoSermon will warn the operator.')
}

main().catch((err) => {
  console.error(`build-bible failed: ${err.message}`)
  process.exitCode = 1
})
