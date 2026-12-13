/**
 * How the app followed a sermon's deck against the words: when the preacher's
 * words showed each slide, judged by hand (deck-words.mjs), not when the
 * operator on the livestream clicked.
 *
 * The truth is <id>/words.json, written by reading the engine's words around
 * every change the livestream shows and every move the app made:
 *
 *   { "start": "37:05", "end": "66:30",
 *     "changes": [ { "slide": 2, "early": "41:16", "at": "41:20", "op": "41:24", "note": "..." }, ... ] }
 *
 * Slides are counted from 1 and times are minutes:seconds of the video. `at`
 * is the moment the words show the slide (the end of the phrase that does);
 * `early` is the first moment its content had begun, so a move between the
 * two is not ahead of the preacher; `op` is the operator's change, when the
 * stream shows it, for reference only. A `back` change is the preacher going
 * back to a slide (the title after a prayer).
 *
 * Scored, per change: on time when the app moved there from `early` to one
 * second after `at`; late by how long after `at`; early when it was there
 * before `early`; missed when it never went before the next change. Wrong:
 * the screens on a slide of the deck that was not being preached (neither the
 * slide preached nor, while the app is late, the one before), two seconds or
 * more. Flicker: a move of the deck undone within ten seconds. Back: a move
 * to an earlier slide no change calls for.
 *
 *   node tests/asr/deck-words-ruler.mjs --id <video> --tag <run tag> [--json <out>] [--quiet]
 */
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const id = one('--id')
const tag = one('--tag')
const quiet = args.includes('--quiet')
const ROOT = '.cache/campaign/deck'
const run = JSON.parse(readFileSync(`${ROOT}/runs.json`, 'utf8')).find((r) => r.id === id)
if (!run || !tag) {
  console.error('usage: deck-words-ruler.mjs --id <video> --tag <run tag> [--json <out>] [--quiet]')
  process.exit(1)
}
const secs = (v) => {
  if (typeof v === 'number') return v
  const p = String(v).split(':').map(Number)
  return p.reduce((t, n) => t * 60 + n, 0)
}
const clock = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`
const truth = JSON.parse(readFileSync(`${ROOT}/${id}/words.json`, 'utf8'))
const start = secs(truth.start ?? run.from)
const end = secs(truth.end ?? run.until)
const changes = truth.changes.map((c) => ({ ...c, slide: c.slide - 1, early: secs(c.early ?? c.at), at: secs(c.at), op: c.op ? secs(c.op) : null }))
const deckName = JSON.parse(readFileSync(`${ROOT}/${id}/deck/item.json`, 'utf8')).name
const rows = readFileSync(`${ROOT}/${id}/follow-${tag}.jsonl`, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const FLICKER = 10
const GRACE = 1
const WRONG_MIN = 2

// What the screens had: a slide of the deck, or something else (a verse, a song, nothing).
const screens = rows
  .filter((r) => r.k === 'program')
  .map((r) => ({ at: run.clip + r.at / 1000, slide: r.type === 'slide' && r.name === deckName ? r.slide : null, what: r.type === 'slide' ? (r.name === deckName ? 'deck' : 'song') : r.type }))
const upAt = (t) => screens.findLast((p) => p.at <= t) ?? { slide: null, what: 'none' }
// The deck's moves (follow log), the screens' changes to a slide of the deck, in order.
const arrivals = []
for (let i = 0; i < screens.length; i += 1) {
  const s = screens[i]
  if (s.slide === null) continue
  const before = screens.slice(0, i).findLast((p) => p.slide !== null)
  if (before?.slide === s.slide) continue
  arrivals.push({ at: s.at, slide: s.slide })
}
const moves = rows.filter((r) => r.k === 'deck').map((r) => ({ at: run.clip + r.at / 1000, slide: r.slide, why: r.why }))
// The screens' rows are written once a second: an arrival is when the move that made it was, if one did.
for (const a of arrivals) {
  const made = moves.findLast((m) => m.slide === a.slide && m.at <= a.at + 0.01 && m.at >= a.at - 1.5)
  if (made) a.at = made.at
}

/** The slide being preached at t, and the one before it while the change to it is under way. */
const preachedAt = (t) => {
  let k = -1
  for (let i = 0; i < changes.length; i += 1) if (changes[i].early <= t) k = i
  return k
}

const scored = changes.map((c, i) => {
  const until = changes[i + 1]?.early ?? end
  const already = upAt(c.early - GRACE).slide === c.slide && arrivals.some((a) => a.slide === c.slide && a.at < c.early - GRACE)
  if (already) {
    const put = arrivals.findLast((a) => a.slide === c.slide && a.at < c.early - GRACE)
    // There before its words began: ahead of the preacher, unless it was there from the slide before it (a back change undone, or the start).
    return { ...c, verdict: 'early', by: c.early - put.at, moveAt: put.at }
  }
  const reached = arrivals.find((a) => a.slide === c.slide && a.at >= c.early - GRACE && a.at < until)
  if (!reached) return { ...c, verdict: 'missed' }
  const late = reached.at - c.at
  return late <= GRACE ? { ...c, verdict: 'on time', by: 0, moveAt: reached.at } : { ...c, verdict: 'late', by: late, moveAt: reached.at }
})

// Wrong: second by second, the screens on a slide of the deck nobody was preaching.
const wrong = []
let verseSeconds = 0
let songSeconds = 0
let noneSeconds = 0
for (let t = Math.ceil(start); t <= end; t += 1) {
  const k = preachedAt(t)
  const up = upAt(t)
  if (up.slide === null) {
    if (up.what === 'scripture') verseSeconds += 1
    else if (up.what === 'song') songSeconds += 1
    else noneSeconds += 1
    continue
  }
  if (k < 0) continue
  const c = changes[k]
  const ok = new Set([c.slide])
  // Late: still on the slide before (counted as lateness), until the app reaches this one.
  const prev = changes[k - 1]
  if (prev) {
    const reachedAt = scored[k].moveAt ?? Infinity
    if (t < Math.max(c.at + GRACE, reachedAt) || scored[k].verdict === 'missed') ok.add(prev.slide)
  }
  if (ok.has(up.slide)) continue
  const last = wrong.at(-1)
  if (last && last.until === t - 1 && last.app === up.slide && last.slide === c.slide) last.until = t
  else wrong.push({ at: t, until: t, slide: c.slide, app: up.slide })
}
const wrongs = wrong.filter((w) => w.until - w.at + 1 >= WRONG_MIN)

const inWindow = moves.filter((m) => m.at >= start - 5 && m.at <= end)
const flickers = []
for (let i = 0; i + 1 < inWindow.length; i += 1) {
  if (inWindow[i + 1].at - inWindow[i].at <= FLICKER && inWindow[i + 1].slide !== inWindow[i].slide) flickers.push({ at: inWindow[i].at, slide: inWindow[i].slide, then: inWindow[i + 1].slide, after: inWindow[i + 1].at - inWindow[i].at, why: inWindow[i].why })
}
const backs = inWindow.filter((m, i) => {
  const before = i > 0 ? inWindow[i - 1].slide : null
  if (before === null || m.slide >= before) return false
  return !changes.some((c) => c.back && c.slide === m.slide && Math.abs(c.at - m.at) <= 30)
})

const count = (v) => scored.filter((c) => c.verdict === v).length
const lates = scored.filter((c) => c.verdict === 'late').map((c) => c.by).sort((a, b) => a - b)
const summary = {
  id,
  deck: deckName,
  changes: scored.length,
  onTime: count('on time'),
  late: count('late'),
  lateMedian: lates.length ? lates[(lates.length - 1) >> 1] : null,
  lateMax: lates.at(-1) ?? null,
  early: count('early'),
  missed: count('missed'),
  wrong: wrongs.length,
  wrongSeconds: wrongs.reduce((n, w) => n + w.until - w.at + 1, 0),
  flicker: flickers.length,
  back: backs.length,
  moves: inWindow.length,
  verseSeconds,
  songSeconds,
  noneSeconds
}
if (!quiet) {
  console.log(`${deckName}, ${clock(start)}-${clock(end)}: ${summary.moves} moves`)
  for (const c of scored) {
    console.log(`  ${clock(c.at)} slide ${c.slide + 1}${c.back ? ' (back)' : ''}: ${c.verdict}${c.by ? ` ${Math.round(c.by)} s` : ''}${c.moveAt !== undefined ? ` (app ${clock(c.moveAt)})` : ''}${c.op ? ` [op ${clock(c.op)}]` : ''}`)
  }
  for (const w of wrongs) console.log(`  WRONG ${clock(w.at)}-${clock(w.until)}: preached ${w.slide + 1}, app ${w.app + 1}`)
  for (const f of flickers) console.log(`  FLICKER ${clock(f.at)}: ->${f.slide + 1} (${f.why}) then ->${f.then + 1} ${Math.round(f.after)} s later`)
  for (const b of backs) console.log(`  BACK ${clock(b.at)}: ->${b.slide + 1} (${b.why})`)
  console.log(`  screens off the deck: verse ${verseSeconds} s, song ${songSeconds} s, nothing ${noneSeconds} s`)
}
const json = one('--json')
if (json) writeFileSync(json, JSON.stringify({ summary, scored, wrongs, flickers, backs }, null, 1))
console.log(`SUMMARY ${JSON.stringify(summary)}`)
