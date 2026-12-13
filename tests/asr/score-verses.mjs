/**
 * Scripture against the church's own operator: for each passage the operator
 * put up (operator-scripture.mjs), did Auto live put it up too, and when.
 *
 * The operator's slides are grouped into readings: verses of one chapter put up
 * within two minutes of each other are one reading ("John 5:6", then 5:7). A
 * reading is
 *
 *   shown     Auto live put up a verse of it (that chapter, a verse in its
 *             span or within two of it) between 90 s before the operator and
 *             60 s after; "lead" is how much earlier than the operator
 *   held      detected, but the Auto live gate held it (singing, a chapter
 *             without its verse, ...)
 *   replaced  shown, but another verse took its place before the reading
 *             was 10 s old (the speaker's own correction raised late, say)
 *   wrong     Auto live put up another verse of that chapter instead
 *   missed    nothing of that chapter
 *
 * And every verse Auto live put up that no reading accounts for is a false
 * one: the congregation saw a verse nobody read. Unless the speaker said it
 * outright (--engine: its book, chapter and verse in the settled words of the
 * 20 s before it went up), which the operator simply did not put up: "said".
 *
 * The operator's screens are not all the operator's: since 27 Sep the church
 * runs this app live, so a reading can be its own mistake, taken down by hand
 * a few seconds later; and a verse up for under 3 s in all was taken straight
 * down, so it is no reading. --adjust <file> drops the rest: {"drop": [{"ref": "Amos
 * 3:5", "at": 3648, "why": "..."}]}, matched to a passage within 15 s.
 *
 *   node tests/asr/score-verses.mjs <scripture.json> <shows.jsonl> [--engine <engine.jsonl>] [--adjust <adjust.json>] [--print]
 */
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const engineFile = option('--engine')
const adjustFile = option('--adjust')
const [scriptureFile, showsFile] = args.filter((a, i) => !a.startsWith('--') && !['--engine', '--adjust'].includes(args[i - 1]))
const PRINT = args.includes('--print')
if (!scriptureFile || !showsFile) {
  console.error('usage: score-verses.mjs <scripture.json> <shows.jsonl> [--print]')
  process.exit(1)
}
const book = (name) => name.toLowerCase().replace(/\s+/g, '').replace(/^psalm$/, 'psalms')
const REF = /^(.*?)\s*(\d+):(\d+)(?:-(\d+))?$/
// A one-chapter book is written without its chapter: "Obadiah 17", "Jude 24-25".
const ONE_CHAPTER = /^(.*?[a-z])\s+(\d+)(?:-(\d+))?$/i
const parse = (ref) => {
  const m = REF.exec(ref ?? '')
  if (m) return { book: book(m[1]), chapter: Number(m[2]), verse: Number(m[3]), end: Number(m[4] ?? m[3]) }
  const one = ONE_CHAPTER.exec(ref ?? '')
  return one ? { book: book(one[1]), chapter: 1, verse: Number(one[2]), end: Number(one[3] ?? one[2]) } : { book: '', chapter: 0, verse: 0, end: 0 }
}

const drops = adjustFile ? JSON.parse(readFileSync(adjustFile, 'utf8')).drop ?? [] : []
// A verse up for under 3 s in all was taken straight down (or the frames caught a change): not one the operator wanted shown.
const allPassages = JSON.parse(readFileSync(scriptureFile, 'utf8')).passages.filter((p) => p.ref)
const shownFor = (p) =>
  allPassages.filter((q) => q.ref === p.ref && Math.abs(q.from - p.from) <= 120).reduce((sum, q) => sum + (q.to - q.from), 0)
const passages = allPassages.filter(
  (p) => shownFor(p) >= 3 && !drops.some((d) => d.ref === p.ref && p.from >= d.at - 15 && p.from <= (d.to ?? d.at) + 15)
)
const readings = []
for (const p of passages) {
  const r = parse(p.ref)
  const last = readings[readings.length - 1]
  if (last && last.book === r.book && last.chapter === r.chapter && p.from - last.to <= 120) {
    last.to = p.to
    last.lo = Math.min(last.lo, r.verse)
    last.hi = Math.max(last.hi, r.end)
    continue
  }
  readings.push({ ...r, lo: r.verse, hi: r.end, from: p.from, to: p.to, name: p.ref })
}

const rows = readFileSync(showsFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const lives = rows.filter((r) => r.k === 'verse-live').map((r) => ({ ...r, ...parse(r.ref) }))
const detections = rows.filter((r) => r.k === 'verse').map((r) => ({ ...r, ...parse(r.ref) }))
const near = (x, r) => x.book === r.book && x.chapter === r.chapter && x.end >= r.lo - 2 && x.verse <= r.hi + 2
const inWindow = (x, r) => x.at >= r.from - 90 && x.at <= r.from + 60

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const used = new Set()
const out = readings.map((r) => {
  const live = lives.find((x) => inWindow(x, r) && near(x, r))
  if (live) used.add(live)
  const other = !live && lives.find((x) => inWindow(x, r) && x.book === r.book && x.chapter === r.chapter)
  if (other) used.add(other)
  const detected = detections.find((x) => inWindow(x, r) && near(x, r))
  // What the screen held 10 s into the reading: the last verse put up by then, if it is not this reading's.
  const onScreen = live && [...lives].reverse().find((x) => x.at <= Math.max(r.from, live.at) + 10)
  const replaced = onScreen && !near(onScreen, r) ? onScreen : null
  if (replaced) used.add(replaced)
  const verdict = live ? (replaced ? 'replaced' : 'shown') : other ? 'wrong' : detected ? 'held' : 'missed'
  return { ...r, verdict, lead: live ? Math.round((r.from - live.at) * 10) / 10 : null, live: (replaced || live || other)?.ref ?? null, detected: detected?.ref ?? null, why: detected && !live ? detected.kind : null }
})
// Verses up that belong to no reading (and not part of one either, as a later verse of it read on).
const unread = lives.filter((x) => !used.has(x) && !readings.some((r) => x.book === r.book && x.chapter === r.chapter && Math.abs(x.at - r.from) <= 300))
const settled = []
if (engineFile)
  for (const line of readFileSync(engineFile, 'utf8').split('\n')) {
    if (!line.includes('"settled"')) continue
    const row = JSON.parse(line)
    for (const w of row.words ?? []) {
      const [t, at] = Array.isArray(w) ? w : [w.w ?? w.word ?? w.text, w.at ?? w.start]
      settled.push({ t: String(t).toLowerCase().replace(/[^a-z0-9]/g, ''), at: Number(at) })
    }
  }
// Said outright: the book's first four letters, then the chapter, then the verse, in the 20 s before it went up.
const saidOutright = (x) => {
  const words = settled.filter((w) => w.at >= x.at - 20 && w.at <= x.at + 1).map((w) => w.t)
  const stem = x.book.replace(/^\d/, '').slice(0, 4)
  for (let i = 0; i < words.length; i += 1) {
    if (!words[i].startsWith(stem)) continue
    const rest = words.slice(i + 1, i + 8)
    if (rest.includes(`${x.chapter}${x.verse}`)) return true
    const c = rest.indexOf(String(x.chapter))
    if (c >= 0 && rest.slice(c + 1).includes(String(x.verse))) return true
  }
  return false
}
/*
 * Or quoted: most of the verse's words, in its order, in what was said in the
 * 25 s around it going up. A quotation the operator did not put up is the
 * operator's choice, not a verse nobody read. Needs --engine.
 */
let kjv = null
const verseText = (x) => {
  if (!kjv) {
    const doc = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8'))
    const names = new Map(doc.books.map((b) => [b.index, book(b.name)]))
    kjv = new Map(doc.verses.map((v) => [`${names.get(v.b)}|${v.c}|${v.v}`, v.t]))
  }
  return kjv.get(`${x.book}|${x.chapter}|${x.verse}`) ?? ''
}
const STOP = new Set('the and of to a in that is it he i be for unto not his with shall thy thee thou ye my me you your our we us they them their was are have hath has but all by as so on this which what who from at or'.split(' '))
const content = (text) => String(text).toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.slice(0, 4))
const quoted = (x) => {
  const want = content(verseText(x))
  if (want.length < 3) return false
  const heard = settled.filter((w) => w.at >= x.at - 20 && w.at <= x.at + 5).map((w) => w.t.slice(0, 4))
  // The longest run of the verse's words, in its order, in what was heard; a famous half of a long verse is a quotation too.
  const lcs = new Array(heard.length + 1).fill(0)
  for (const w of want) {
    let diagonal = 0
    for (let k = 1; k <= heard.length; k += 1) {
      const above = lcs[k]
      lcs[k] = heard[k - 1] === w ? diagonal + 1 : Math.max(lcs[k], lcs[k - 1])
      diagonal = above
    }
  }
  return lcs[heard.length] >= Math.max(4, Math.min(6, Math.ceil(0.45 * want.length)))
}
const said = unread.filter((x) => engineFile && saidOutright(x))
const quotes = unread.filter((x) => engineFile && !said.includes(x) && quoted(x))
const falses = unread.filter((x) => !said.includes(x) && !quotes.includes(x))

const count = (v) => out.filter((r) => r.verdict === v).length
const leads = out.filter((r) => r.lead !== null).map((r) => r.lead).sort((a, b) => a - b)
console.log(
  `readings ${out.length}: shown ${count('shown')}, replaced ${count('replaced')}, held ${count('held')}, wrong ${count('wrong')}, missed ${count('missed')}; ahead of the operator median ${leads.length ? leads[leads.length >> 1] : '-'} s; false verses up ${falses.length} (of ${lives.length} put up${engineFile ? `; ${said.length} more said outright, ${quotes.length} quoted` : ''})`
)
if (PRINT) {
  for (const r of out)
    console.log(`  ${clock(r.from).padStart(6)} ${r.name.padEnd(18)} ${r.verdict.padEnd(7)}${r.lead !== null ? ` lead ${r.lead} s` : ''}${r.live && r.verdict !== 'shown' ? ` up ${r.live}` : ''}${r.detected && r.verdict !== 'shown' ? ` (detected ${r.detected})` : ''}`)
  for (const x of falses) console.log(`  FALSE ${clock(x.at).padStart(6)} ${x.ref} (${x.segment ?? ''})`)
  for (const x of said) console.log(`  said  ${clock(x.at).padStart(6)} ${x.ref} (${x.segment ?? ''})`)
  for (const x of quotes) console.log(`  quote ${clock(x.at).padStart(6)} ${x.ref} (${x.segment ?? ''})`)
}
