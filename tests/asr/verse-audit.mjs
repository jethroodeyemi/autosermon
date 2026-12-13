/**
 * Every verse event of a service on one timeline, for the verse audit (8 Dec 2026).
 *
 * Joins the operator's scripture (OCR of the livestream, .cache/corpus/scripture),
 * the app's detections, gate verdicts, Auto live and reading-follower moves from a
 * verse-director-pass.test.ts replay (.cache/campaign/verses/<id>.jsonl, run by
 * verse-pass.sh), and the settled words of the engine pass around anything that
 * names scripture. Then, per verse the app put up, when its reference was said
 * (settled word times) and how long after that it went up; per passage followed,
 * when each of its verses was begun and ended (aligned to the KJV) against the
 * follower's moves.
 *
 *   node tests/asr/verse-audit.mjs <id> [--rows <shows.jsonl>] [--dir <dir, default .cache/campaign/verses>]
 *     -> <dir>/<id>.timeline.txt and <id>.audit.json (rows from <dir>/<id>.jsonl unless --rows)
 *
 * The transcripts are the church's: this stays on this machine.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const id = args.find((a) => !a.startsWith('--'))
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
if (!id) {
  console.error('usage: verse-audit.mjs <id> [--rows <shows.jsonl>]')
  process.exit(1)
}
const OUT = opt('--dir') ?? '.cache/campaign/verses'
const rowsFile = opt('--rows') ?? `${OUT}/${id}.jsonl`
const rows = readFileSync(rowsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const r1 = (x) => Math.round(x * 10) / 10

/* ------------------------------------------------------------- the words */
const engine = readFileSync(`.cache/corpus/engine/${id}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const settled = engine.filter((r) => r.k === 'settled' && r.text)
const words = []
for (const r of settled) for (const [w, at] of r.words ?? []) words.push({ w: String(w), at: Number(at) })
words.sort((a, b) => a.at - b.at)

const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 }
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 }
/** Words as tokens: lower case, "18:44" split in two, number words made numbers ("forty four" one token). */
const tokens = []
for (const { w, at } of words) {
  for (const part of w.toLowerCase().split(/[:\-–]/)) {
    const t = part.replace(/[^a-z0-9]/g, '')
    if (!t) continue
    const prev = tokens[tokens.length - 1]
    if (t in ONES && prev && prev.tens && prev.n % 10 === 0 && ONES[t] < 10 && ONES[t] > 0) {
      prev.n += ONES[t]
      prev.tens = false
      prev.t = String(prev.n)
      continue
    }
    if (t === 'hundred' && prev && prev.num && prev.n < 10) {
      prev.n *= 100
      prev.t = String(prev.n)
      prev.hundred = true
      continue
    }
    if (prev && prev.hundred && (t in ONES || t in TENS || /^\d+$/.test(t)) && t !== 'zero') {
      prev.n += t in ONES ? ONES[t] : t in TENS ? TENS[t] : Number(t)
      prev.t = String(prev.n)
      prev.hundred = false
      prev.tens = t in TENS
      continue
    }
    if (t === 'and' && prev && prev.hundred) continue
    if (/^\d+$/.test(t)) tokens.push({ t, n: Number(t), num: true, at })
    else if (t in ONES) tokens.push({ t: String(ONES[t]), n: ONES[t], num: true, at, word: t })
    else if (t in TENS) tokens.push({ t: String(TENS[t]), n: TENS[t], num: true, tens: true, at, word: t })
    else tokens.push({ t, at })
  }
}

/* ------------------------------------------------------------- the Bible */
const kjv = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8'))
const bookByIndex = new Map(kjv.books.map((b) => [b.index, b]))
const normBook = (name) => String(name).toLowerCase().replace(/\s+/g, '').replace(/^psalm$/, 'psalms')
const bookByName = new Map(kjv.books.map((b) => [normBook(b.name), b]))
const chapterText = new Map()
for (const v of kjv.verses) {
  const key = `${v.b}:${v.c}`
  if (!chapterText.has(key)) chapterText.set(key, new Map())
  chapterText.get(key).set(v.v, v.t)
}
const REF = /^(.*?)\s*(\d+):(\d+)(?:-(\d+))?$/
const parseRef = (ref) => {
  const m = REF.exec(ref ?? '')
  if (!m) return null
  const b = bookByName.get(normBook(m[1]))
  return b ? { book: b.name, b: b.index, c: Number(m[2]), v: Number(m[3]), end: Number(m[4] ?? m[3]) } : null
}
/** The stem a book is said by: "john" for 1 John too, "psal" for Psalms, "song" for the Song of Solomon. */
const stemOf = (name) => name.replace(/^\d\s+/, '').toLowerCase().replace(/\s.*$/, '').slice(0, 4)
const numberedPrefix = (name) => (/^(\d)\s/.exec(name) ?? [])[1] ?? null

/** Every time the reference was said in the settled words between `from` and `to`: book, chapter, verse in that order. */
const sayings = (ref, from, to) => {
  const p = parseRef(ref)
  if (!p) return []
  const stem = stemOf(p.book)
  const out = []
  const span = tokens.filter((t) => t.at >= from && t.at <= to)
  for (let i = 0; i < span.length; i += 1) {
    const t = span[i]
    if (!t.t.startsWith(stem) && !(stem === 'psal' && t.t.startsWith('salm'))) continue
    let c = -1
    for (let j = i + 1; j < Math.min(span.length, i + 7); j += 1) if (span[j].num && span[j].n === p.c) { c = j; break }
    if (c < 0) continue
    for (let j = c + 1; j < Math.min(span.length, c + 9); j += 1) {
      if (span[j].num && span[j].n >= p.v && span[j].n <= p.end) {
        out.push({ book: t.at, verse: span[j].at, how: 'book-chapter-verse' })
        break
      }
    }
  }
  // "verse 7" alone (inside a reading, or after its chapter was given earlier).
  for (let i = 0; i < span.length - 1; i += 1) {
    if (!/^vers/.test(span[i].t)) continue
    const n = span.slice(i + 1, i + 3).find((x) => x.num)
    if (n && n.n === p.v && !out.some((o) => Math.abs(o.verse - n.at) < 3)) out.push({ book: null, verse: n.at, how: 'verse-n' })
  }
  return out.sort((a, b) => a.verse - b.verse)
}

/* ------------------------------------------------------------- the readings */
/** A reading word as read-along.ts compares them, near enough: stems, the King James's forms made modern. */
const SAME = { thee: 'you', thou: 'you', ye: 'you', thy: 'your', thine: 'your', hath: 'have', has: 'have', had: 'have', hast: 'have', doth: 'do', does: 'do', did: 'do', art: 'are', shalt: 'shall', wilt: 'will', saith: 'say', says: 'say', said: 'say', unto: 'to', spake: 'speak', spoke: 'speak', lo: 'behold', shew: 'show' }
const stemWord = (raw) => {
  const w = raw.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!w) return ''
  if (SAME[w]) return SAME[w]
  let s = w
  if (s.length > 5 && (s.endsWith('eth') || s.endsWith('est'))) s = s.slice(0, -3)
  else if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3)
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2)
  else if (s.length > 4 && s.endsWith('es')) s = s.slice(0, -2)
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1)
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1)
  return s
}
const LIGHT = new Set('the a an and or but if of to in on at for with as is are was were be been am it its this that these those he she they we you i him her them us my your his their our not no so then there shall will would can may do have from by all who which what when say me also into upon up out one than let o oh now even thing every'.split(' ').map(stemWord))
const content = (text) => String(text).split(/\s+/).map(stemWord).filter((w) => w && !LIGHT.has(w))

/** Where a verse was read in `heard` (stemmed content words with times): the first window of twice its length holding most of it in order. */
const readAt = (verseText, heard) => {
  const want = content(verseText)
  const n = want.length
  if (n < 2) return null
  let best = null
  for (let s = 0; s < heard.length; s += 1) {
    if (!want.slice(0, Math.max(3, Math.ceil(n / 3))).includes(heard[s].w)) continue
    const part = heard.slice(s, s + 2 * n + 2)
    // LCS with the last matched index.
    let prev = new Array(part.length + 1).fill(0)
    for (let i = 1; i <= n; i += 1) {
      const cur = new Array(part.length + 1).fill(0)
      for (let j = 1; j <= part.length; j += 1) cur[j] = want[i - 1] === part[j - 1].w ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
      prev = cur
    }
    const got = prev[part.length]
    const share = got / n
    if (share >= 0.5 && got >= Math.min(3, n)) {
      // The end: the last heard word of the window that is one of the verse's.
      let endAt = part[0].at
      for (const h of part) if (want.includes(h.w)) endAt = h.at
      const cand = { from: heard[s].at, to: endAt, share: Math.round(share * 100) }
      if (!best) best = cand
      if (share > 0.8) return best
    }
  }
  return best
}

/* ------------------------------------------------------------- the truth */
const scriptureFile = `.cache/corpus/scripture/${id}.json`
const adjustFile = `.cache/corpus/scripture/${id}.adjust.json`
const passages = existsSync(scriptureFile) ? JSON.parse(readFileSync(scriptureFile, 'utf8')).passages.filter((p) => p.ref) : null
const drops = existsSync(adjustFile) ? JSON.parse(readFileSync(adjustFile, 'utf8')).drop ?? [] : []

/* ------------------------------------------------------------- the timeline */
const events = []
const add = (at, kind, text) => events.push({ at, kind, text })
if (passages)
  for (const p of passages) {
    const dropped = drops.some((d) => d.ref === p.ref && p.from >= d.at - 15 && p.from <= (d.to ?? d.at) + 15)
    add(p.from, 'OP', `${p.ref} up ${mmss(p.from)}-${mmss(p.to)} (${r1(p.to - p.from)} s)${dropped ? ' DROPPED (adjust)' : ''}${p.to - p.from < 3 ? ' <3s' : ''}`)
  }
let lastDet = new Map()
for (const r of rows) {
  if (r.k === 'segment') add(r.at, 'SEG', `${r.name} (${r.kind})`)
  else if (r.k === 'verse') {
    const key = `${r.ref}|${r.kind}`
    if (lastDet.has(key) && r.at - lastDet.get(key) < 10) continue
    lastDet.set(key, r.at)
    add(r.at, 'DET', `${r.ref} ${r.kind} ${r.confidence}${r.chapterOpening ? ' chapterOpening' : ''}${r.settled === false ? ' unsettled' : r.settled ? ' settled' : ''}`)
  } else if (r.k === 'held') add(r.at, 'HELD', `${r.ref} by ${r.why} (${r.kind}, seg ${r.segment}${r.singingNow ? ', singingNow' : ''})`)
  else if (r.k === 'verse-live') add(r.at, 'LIVE', `${r.ref} (${r.kind}, seg ${r.segment}${r.singingNow ? ', singingNow' : ''})`)
  else if (r.k === 'read' && r.why !== 'shown') add(r.at, 'READ', `${r.ref ?? '-'} ${r.why}${r.final === false ? ' unsettled' : ''}`)
}
// The settled words that name scripture, with the rows either side.
const BOOKS = kjv.books.map((b) => b.name.replace(/^\d\s+/, '').toLowerCase())
const CUE = new RegExp(`\\b(?:verses?|versus|chapters?|${[...new Set(BOOKS)].map((b) => b.replace(/\s+/g, '\\s+')).join('|')}|psalm|revelations)\\b`, 'i')
const cueRows = new Set()
settled.forEach((r, i) => {
  if (CUE.test(r.text)) for (let k = Math.max(0, i - 1); k <= Math.min(settled.length - 1, i + 2); k += 1) cueRows.add(k)
})
for (const i of [...cueRows].sort((a, b) => a - b)) add(settled[i].from, 'SAY', `[${r1(settled[i].from)}-${r1(settled[i].to)}] ${settled[i].text}`)
// What the first pass heard (the unsettled path's words) where it names scripture.
for (const r of engine) if (r.k === 'closed' && r.text && CUE.test(r.text)) add(r.from, 'HRD', `[${r1(r.from)}-${r1(r.to)}] ${r.text}`)
events.sort((a, b) => a.at - b.at || (a.kind === 'SAY' ? -1 : 1))

/* ------------------------------------------------------------- the analysis */
const lives = rows.filter((r) => r.k === 'verse-live')
const liveAudit = lives.map((x) => {
  const said = sayings(x.ref, x.at - 60, x.at + 1)
  // The saying the app answered: the first of the last cluster before it went up.
  let first = null
  for (let i = said.length - 1; i >= 0; i -= 1) {
    if (said[i].verse > x.at + 0.5) continue
    if (first && first.verse - said[i].verse > 12) break
    first = said[i]
  }
  return { at: x.at, ref: x.ref, kind: x.kind, segment: x.segment, said: first ? r1(first.verse) : null, how: first?.how ?? null, lag: first ? r1(x.at - first.verse) : null }
})

// Each passage followed: the verses of its range and the two after it, where they were read, and the moves.
const follows = []
let cur = null
const closeFollow = (endAt) => {
  if (!cur) return
  cur.endAt = endAt
  const heard = words.filter((w) => w.at >= cur.shownAt - 30 && w.at <= endAt + 5).map((w) => ({ w: stemWord(w.w), at: w.at })).filter((w) => w.w && !LIGHT.has(w.w))
  const verses = chapterText.get(`${cur.b}:${cur.c}`) ?? new Map()
  cur.verses = []
  for (let v = cur.first; v <= Math.min(cur.last + 2, Math.max(...verses.keys())); v += 1) {
    const at = readAt(verses.get(v) ?? '', heard)
    cur.verses.push({ v, from: at ? r1(at.from) : null, to: at ? r1(at.to) : null, share: at?.share ?? 0 })
  }
  follows.push(cur)
  cur = null
}
for (const r of rows) {
  if (r.k !== 'read') continue
  if (r.why === 'shown') {
    closeFollow(r.at)
    cur = { shownAt: r.at, ref: r.ref, range: r.range, b: r.bookIndex, c: r.chapter, first: r.first, last: r.last, moves: [] }
  } else if (r.why === 'cleared') closeFollow(r.at)
  else if (cur) cur.moves.push({ at: r.at, ref: r.ref, why: r.why, final: r.final })
}
closeFollow(Math.max(...words.map((w) => w.at)))

// References said (a book and a number, or "verse N", in the settled words) that nothing raised within 30 s.
const raised = rows.filter((r) => r.k === 'verse' || r.k === 'held' || r.k === 'verse-live')
const SAID_REF = new RegExp(String.raw`\b(?:(?:${[...new Set(BOOKS)].map((b) => b.replace(/\s+/g, String.raw`\s+`)).join('|')}|psalm)[,.]?\s+(?:chapters?\s+)?\d+|verses?\s+\d+)`, 'i')
const unraised = settled.filter((r) => SAID_REF.test(r.text) && !raised.some((x) => x.at >= r.from - 5 && x.at <= r.to + 30))

const lines = []
lines.push(`######## ${id}`)
if (existsSync(`${OUT}/${id}.score.txt`)) lines.push(readFileSync(`${OUT}/${id}.score.txt`, 'utf8').trim())
lines.push('', '-- Auto live: when the reference was said (settled word times) and how long after it went up')
for (const a of liveAudit) lines.push(`  ${mmss(a.at).padStart(6)} ${a.ref.padEnd(22)} said ${a.said !== null ? mmss(a.said) : '?'.padStart(5)} lag ${a.lag ?? '?'} s (${a.how ?? 'not found'}; ${a.kind}, ${a.segment})`)
lines.push('', '-- Passages followed: each verse begun/ended (KJV-aligned, share %) and the moves')
for (const f of follows) {
  lines.push(`  ${mmss(f.shownAt).padStart(6)} ${f.ref} [${f.range}] range ${f.first}-${f.last}, until ${mmss(f.endAt)}`)
  for (const v of f.verses) lines.push(`         v${v.v}: ${v.from !== null ? `${mmss(v.from)}-${mmss(v.to)} (${v.share}%)` : 'not read'}`)
  for (const m of f.moves) lines.push(`         move ${mmss(m.at)} -> ${m.ref} (${m.why}${m.final === false ? ', unsettled' : ''})`)
}
lines.push('', '-- Said with a number, and nothing raised within 30 s')
for (const r of unraised) lines.push(`  ${mmss(r.from).padStart(6)} [${r1(r.from)}-${r1(r.to)}] ${r.text}`)
lines.push('', '-- Timeline')
for (const e of events) lines.push(`${mmss(e.at).padStart(6)} ${e.kind.padEnd(4)} ${e.text}`)
writeFileSync(`${OUT}/${id}.timeline.txt`, `${lines.join('\n')}\n`)
writeFileSync(`${OUT}/${id}.audit.json`, JSON.stringify({ id, lives: liveAudit, follows }, null, 1))
console.log(`${id}: ${lives.length} up, ${follows.length} passages followed, ${events.length} timeline rows -> ${OUT}/${id}.timeline.txt`)
