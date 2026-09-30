/**
 * Sets up a licensed Bible translation for sale in the app: its terms, its
 * text, and whether it is on sale. Run by the owner, never by the site.
 *
 * Nothing may be sold before the publisher has signed a licence. So a
 * translation only goes on sale when every one of these is recorded — the
 * licence (--licensed), a price, royalty terms, the copyright notice the
 * licence requires, and the publisher's own text (--text) — and --on-sale
 * refuses, writing nothing, while any is missing. The same rule the site
 * applies at checkout (web/src/lib/bible-rules.ts), loaded from that file.
 *
 *   node scripts/bible-product.mjs --id NIV --show [--prod]
 *
 *   node scripts/bible-product.mjs --prod --id NIV \
 *     --licensed 2026-11-01 --licence-ref "Biblica agreement 2026-117" \
 *     --price 14.99 --currency usd \
 *     --royalty-percent 15 --royalty-fixed 0.50 \
 *     --device-limit 5 \
 *     --copyright-file niv-notice.txt \
 *     --text NIV_usfm/*.usfm \
 *     --on-sale
 *
 * Flags (all optional except --id; give only what changes):
 *   --id NIV                   the abbreviation the app shows; letters/digits, ≤ 12
 *   --name, --publisher, --language
 *   --copyright "…" | --copyright-file notice.txt
 *   --price 14.99 --currency usd       per church, in major units
 *   --royalty-percent 15               of net (see scripts/bible-royalties.mjs)
 *   --royalty-fixed 0.50               per copy, in major units; either or both
 *   --device-limit 5 | none            computers per church, if the licence caps it
 *   --licensed 2026-11-01              the date the licence took effect
 *   --licence-ref "…"                  your reference for it, printed in reports
 *   --unlicensed                       clears the licence and takes it off sale
 *   --text <file> [<file> …]           the publisher's file(s), in any format the
 *                                      app's Import files reads (USFM, OSIS, JSON,
 *                                      CSV, text, .asbible); converted with the
 *                                      app's own reader, uploaded private
 *   --on-sale | --off-sale
 *   --dry-run                          converts and checks; uploads and writes nothing
 *   --prod                             web/.env.production instead of web/.env
 *
 * Settings come from that file, or the environment (which wins):
 *   DATABASE_URL                                      the site's database
 *   S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY, and BIBLES_BUCKET
 *   (or S3_BUCKET)                                    only for --text
 * The site needs the same S3_* values at run time to serve the text.
 *
 * The text is stored as bibles/<ID>/<sha256>.json, private; after uploading,
 * the script checks that an unsigned request is refused and stops if not.
 * No secret is ever printed.
 */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { loadShared } from './lib/bundle.mjs'
import { databaseHost, flag, flagList, has, loadEnv, prismaFor, requireEnv } from './lib/env.mjs'

const fail = (message) => {
  console.error(message)
  process.exit(1)
}

const loaded = loadEnv()
const shared = await loadShared(['rules', 'sigv4', 'convert'])
const { bibleId, saleProblems, formatPrice, presign, objectUrl, convertFiles } = shared

const id = bibleId(flag('id') ?? '')
if (!id) fail('Give the translation with --id, e.g. --id NIV.')

/* -------------------------------------------------------------- the flags */

const money = (raw, what) => {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) fail(`${what} must be an amount like 14.99.`)
  return Math.round(n * 100)
}

const data = {}
const name = flag('name')
if (name !== undefined) data.name = name.trim()
const publisher = flag('publisher')
if (publisher !== undefined) data.publisher = publisher.trim()
const language = flag('language')
if (language !== undefined) data.language = language.trim().toLowerCase() || 'en'

const copyrightFile = flag('copyright-file')
const copyright = copyrightFile ? readFileSync(copyrightFile, 'utf8').trim() : flag('copyright')
if (copyright !== undefined) data.copyright = copyright.trim()

const price = flag('price')
if (price !== undefined) {
  data.price = money(price, '--price')
  if (data.price <= 0) fail('--price must be more than zero.')
}
const currency = flag('currency')
if (currency !== undefined) {
  if (!/^[a-z]{3}$/i.test(currency)) fail('--currency must be a three-letter code such as usd.')
  data.currency = currency.toLowerCase()
}

const percent = flag('royalty-percent')
if (percent !== undefined) {
  const n = Number(percent)
  if (!Number.isFinite(n) || n < 0 || n > 100) fail('--royalty-percent must be between 0 and 100.')
  data.royaltyBps = Math.round(n * 100)
}
const fixed = flag('royalty-fixed')
if (fixed !== undefined) data.royaltyFixed = money(fixed, '--royalty-fixed')

const limit = flag('device-limit')
if (limit !== undefined) {
  if (limit === 'none') data.deviceLimit = null
  else {
    const n = Number(limit)
    if (!Number.isInteger(n) || n < 1) fail('--device-limit must be a whole number of computers, or none.')
    data.deviceLimit = n
  }
}

const licensedOn = flag('licensed')
if (licensedOn !== undefined) {
  const at = new Date(`${licensedOn}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(licensedOn) || Number.isNaN(at.getTime())) fail('--licensed takes a date: 2026-11-01.')
  data.licensedAt = at
}
const licenceRef = flag('licence-ref')
if (licenceRef !== undefined) data.licenceRef = licenceRef.trim() || null
if (has('unlicensed')) {
  data.licensedAt = null
  data.onSale = false
}

if (has('on-sale') && has('off-sale')) fail('Give --on-sale or --off-sale, not both.')
if (has('on-sale') && has('unlicensed')) fail('An unlicensed translation cannot go on sale.')
if (has('off-sale')) data.onSale = false
const dryRun = has('dry-run')

/* ----------------------------------------------------------- the product */

const prisma = await prismaFor(loaded)
try {
  console.log(`Database: ${databaseHost(loaded)}${dryRun ? ' (dry run: nothing is written)' : ''}`)
  const existing = await prisma.bibleProduct.findUnique({ where: { id } })
  if (!existing && (!data.name || !data.publisher)) {
    fail(`${id} is not in the store yet. Add it with --name and --publisher.`)
  }
  const current = existing ?? {
    id,
    name: data.name,
    publisher: data.publisher,
    language: 'en',
    copyright: '',
    price: null,
    currency: 'usd',
    royaltyBps: 0,
    royaltyFixed: 0,
    deviceLimit: null,
    licensedAt: null,
    licenceRef: null,
    onSale: false,
    storageKey: null,
    textSha256: null,
    textBytes: null,
    verseCount: null
  }
  const next = { ...current, ...data }

  /* ------------------------------------------------------------- the text */

  let upload = null
  const files = flagList('text')
  if (has('text') && files.length === 0) fail('--text needs the publisher file(s) to convert.')
  if (files.length) {
    const found = await convertFiles(files)
    if (found.length !== 1) {
      fail(`Those files hold ${found.length} translations (${found.map((t) => t.id).join(', ')}); give the files of one.`)
    }
    const { doc } = found[0]
    // The app's own form, with the store's header: the id sold, not whatever the file called itself.
    doc.translation = {
      ...doc.translation,
      id,
      name: next.name,
      language: next.language,
      source: 'licensed',
      licensed: true,
      publisher: next.publisher,
      copyright: next.copyright
    }
    const bytes = Buffer.from(JSON.stringify(doc), 'utf8')
    const sha = createHash('sha256').update(bytes).digest('hex')
    upload = { bytes, sha, key: `bibles/${id}/${sha}.json`, verses: doc.verses.length, books: doc.books.length }
    console.log(`Converted ${files.length} file(s): ${upload.verses.toLocaleString()} verses in ${upload.books} books, ${(bytes.length / 1048576).toFixed(1)} MB, sha256 ${sha.slice(0, 16)}…`)
    if (upload.verses < 1000) console.warn('  Warning: that is fewer verses than a whole Bible. Check the files are complete.')
    next.storageKey = upload.key
    next.textSha256 = sha
    next.textBytes = bytes.length
    next.verseCount = upload.verses
  }

  /* -------------------------------------------------------- may it be sold */

  if (has('on-sale')) {
    const problems = saleProblems(next)
    if (problems.length) fail(`${id} cannot go on sale: ${problems.join(', ')}. Nothing was changed.`)
    next.onSale = true
  }

  // --show, or nothing to change: say where it stands and stop.
  if (has('show') || (Object.keys(data).length === 0 && !upload && !has('on-sale'))) {
    summary(existing ?? next, null)
    process.exit(0)
  }

  if (dryRun) {
    summary(next, upload ? 'would upload and record' : null)
    process.exit(0)
  }

  /* ------------------------------------------------------------ uploading */

  if (upload) {
    requireEnv(loaded, ['S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'])
    const bucket = loaded.env.BIBLES_BUCKET || loaded.env.S3_BUCKET
    if (!bucket) fail(`BIBLES_BUCKET (or S3_BUCKET) is not set in ${loaded.file} or the environment.`)
    const cfg = {
      region: loaded.env.S3_REGION || 'us-east-1',
      accessKey: loaded.env.S3_ACCESS_KEY,
      secretKey: loaded.env.S3_SECRET_KEY
    }
    const url = objectUrl(loaded.env.S3_ENDPOINT, bucket, upload.key)
    const signed = (method) => presign({ method, url, expires: 300, ...cfg })

    // No ACL header: a new object in the bucket is private unless made otherwise.
    const put = await fetch(signed('PUT'), {
      method: 'PUT',
      body: upload.bytes,
      headers: { 'content-type': 'application/json' }
    })
    if (!put.ok) fail(`Upload refused (${put.status}). Check the S3_* settings and that the key can write to ${bucket}.`)

    const head = await fetch(signed('HEAD'), { method: 'HEAD' })
    if (!head.ok || Number(head.headers.get('content-length')) !== upload.bytes.length) {
      fail(`The upload did not arrive whole (HEAD answered ${head.status}). Nothing was recorded.`)
    }
    const anonymous = await fetch(url, { method: 'GET' })
    await anonymous.body?.cancel()
    if (anonymous.status !== 403 && anonymous.status !== 401) {
      // Readable without a signature is a public copy of a licensed text: take it down.
      await fetch(signed('DELETE'), { method: 'DELETE' }).catch(() => undefined)
      fail(`The uploaded text answered ${anonymous.status} to an unsigned request, so it was public. It has been deleted and nothing was recorded. Make the bucket private and try again.`)
    }
    console.log(`Uploaded ${upload.key} to ${bucket}: private (unsigned request refused ${anonymous.status}).`)
  }

  const fields = {
    name: next.name,
    publisher: next.publisher,
    language: next.language,
    copyright: next.copyright,
    price: next.price,
    currency: next.currency,
    royaltyBps: next.royaltyBps,
    royaltyFixed: next.royaltyFixed,
    deviceLimit: next.deviceLimit,
    licensedAt: next.licensedAt,
    licenceRef: next.licenceRef,
    onSale: next.onSale,
    storageKey: next.storageKey,
    textSha256: next.textSha256,
    textBytes: next.textBytes,
    verseCount: next.verseCount
  }
  const saved = await prisma.bibleProduct.upsert({ where: { id }, update: fields, create: { id, ...fields } })
  summary(saved, null)
} finally {
  await prisma.$disconnect()
}

function summary(p, pending) {
  const problems = saleProblems(p)
  const on = p.onSale && problems.length === 0
  const line = (label, value) => console.log(`  ${label.padEnd(14)} ${value}`)
  console.log('')
  console.log(`${p.id} — ${p.name} (${p.publisher})`)
  line('On sale', on ? 'yes' : p.onSale ? 'switched on, but blocked (see below)' : 'no')
  line('Price', p.price ? formatPrice(p.price, p.currency) : 'not set')
  line('Royalty', `${(p.royaltyBps / 100).toFixed(2)}% of net + ${formatPrice(p.royaltyFixed, p.currency)} per copy`)
  line('Device limit', p.deviceLimit ?? 'none')
  line('Licence', p.licensedAt ? `${new Date(p.licensedAt).toISOString().slice(0, 10)}${p.licenceRef ? ` (${p.licenceRef})` : ''}` : 'not recorded')
  line('Copyright', p.copyright ? p.copyright.slice(0, 90) + (p.copyright.length > 90 ? '…' : '') : 'not set')
  line('Text', p.textSha256 ? `${p.verseCount?.toLocaleString() ?? '?'} verses, sha256 ${p.textSha256.slice(0, 16)}…${pending ? ` (${pending})` : ''}` : 'not uploaded')
  if (problems.length) console.log(`  Not sellable until: ${problems.join(', ')}.`)
}
