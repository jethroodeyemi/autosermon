/**
 * One service, in full: what the app did against what the church says happened.
 *
 * The other scorers average over every recording, which is the right way to
 * tell whether a change helped and the wrong way to find out what is broken.
 * This one takes a single service and lays it out block by block — where the
 * app thought it was, which songs reached the screens and when, which passages
 * did, and what went up that should not have.
 *
 * Written for the service the church timed by hand, where every boundary is
 * theirs rather than a model's, so nothing here is an argument about the ruler.
 *
 *   node tests/asr/service-report.mjs s13
 */
import { existsSync, readFileSync } from 'node:fs'
import { sameRef } from './refs.mjs'

const svc = process.argv[2] ?? 's13'
const run = `.cache/runs/suite-${svc}.json`
const truthFile = `.cache/runs/truth-${svc}.json`
if (!existsSync(run) || !existsSync(truthFile)) {
  console.log(`no run or truth for ${svc}`)
  process.exit(0)
}

const report = JSON.parse(readFileSync(run, 'utf8'))
const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const shown = report.shown ?? []
const entered = report.segments ?? []
const rawBlocks = (report.report?.blocks ?? []).filter((b) => b && typeof b === 'object')
/*
 * Everything here is on the recording's own clock. A run recorded before the
 * blocks were left on it wrote them relative to where the replay started, so
 * they arrive twenty minutes from everything they have to be compared with.
 */
const origin = (report.segments ?? []).length ? Math.min(...report.segments.map((e) => e.at)) : 0
const shift = rawBlocks.length && rawBlocks[0].at < origin - 60 ? origin : 0
const blocks = rawBlocks.map((b) => ({ ...b, at: b.at + shift }))
const sheet = (report.report?.sheetRows ?? []).filter((r) => r && typeof r === 'object')
/* Everything below is on the recording's own clock. */

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/*
 * Only what the app was actually played.
 *
 * The ground truth covers the whole recording, and this service was streamed
 * back when the church still streamed Sunday school — twenty minutes the app
 * is never given and would never be given. Counting the passages read in it
 * put fourteen readings in the denominator that no version of the app could
 * have heard, and turned a good morning into "5 of 35".
 */
const playedFrom = (report.segments ?? []).length ? Math.min(...report.segments.map((e) => e.at)) - 30 : 0
const slides = shown.filter((s) => s.type === 'slide')
const verses = shown.filter((s) => s.type === 'scripture')
const notes = shown.filter((s) => s.type === 'note')

console.log(`\n${'='.repeat(78)}\n${svc} — ${report.report?.sheet ?? '?'} order of service, ${report.report?.minutes}min`)
console.log(`replay drift ${report.report?.driftSeconds ?? '?'}s   heard ${(report.heard ?? []).length} lines`)
console.log('='.repeat(78))

/* ------------------------------------------------------- where it thought it was */

console.log('\nWHERE THE APP THOUGHT IT WAS')
if (!blocks.length) console.log('  (this service has no hand-timed blocks)')
for (const block of blocks) {
  const got = [...entered].reverse().find((e) => e.at <= block.at + 30)
  const arrived = entered.find((e) => e.name && e.kind === block.kind && e.at >= block.at - 600)
  const lag = arrived ? Math.round(arrived.at - block.at) : null
  console.log(
    `  ${mmss(block.at).padStart(7)}  ${block.name.slice(0, 34).padEnd(36)}` +
      `app: ${(got?.name ?? '—').slice(0, 26).padEnd(28)}` +
      (lag === null ? 'never entered' : `${lag >= 0 ? '+' : ''}${lag}s`)
  )
}

/* ----------------------------------------------------------------- the songs */

const sung = new Map()
for (const song of truth.songs ?? []) {
  if ((song.lines ?? []).length < 4) continue
  if (song.at < playedFrom) continue
  const at = song.at
  const key = song.title.toLowerCase().trim()
  if (!sung.has(key) || sung.get(key).at > at) sung.set(key, { title: song.title, at, by: song.locatedBy })
}
const looksLike = (a, b) => String(a).toLowerCase().includes(String(b).toLowerCase().slice(0, 18))

console.log(`\nSONGS THE CHOIR SANG (${sung.size})`)
let songsUp = 0
for (const s of [...sung.values()].sort((a, b) => a.at - b.at)) {
  const up = slides.filter((sl) => looksLike(sl.what, s.title))
  const inTime = up.find((sl) => sl.at >= s.at - 90 && sl.at <= s.at + 240)
  if (inTime) songsUp += 1
  /*
   * Where the time came from, because it is not always a measurement.
   *
   * The captions can only place a song whose distinctive words they heard, and
   * on singing they often did not: "How Great Thou Art" keeps the model's time
   * because the captions render "how great Thou art" as "how great th", and
   * "I Am More Than A Song" was moved on the strength of "song", "today" and
   * "brought" to a window two minutes from where it was sung. A song marked
   * `model` is a guess with minutes of slack in it, and the app must not be
   * marked wrong — or right — on that alone.
   */
  console.log(
    `  ${mmss(s.at).padStart(7)} ${(s.by === 'captions' ? ' ' : '~').padEnd(2)}${s.title.slice(0, 37).padEnd(39)}` +
      (inTime ? `up at ${mmss(inTime.at)}` : up.length ? `up, but at ${mmss(up[0].at)}` : 'never on the screens')
  )
}
console.log(`  -> ${songsUp} of ${sung.size} on the screens while being sung`)
const guessed = [...sung.values()].filter((s) => s.by !== 'captions').length
if (guessed) console.log(`     (~ marks the ${guessed} whose time is the model's guess, not the captions')`)

/*
 * And whether it followed the choir through them.
 *
 * A song put up and left on its opening slide for twenty minutes is not the
 * same as one followed line by line, and the count of songs cannot tell them
 * apart.
 */
const bySong = new Map()
for (const sl of slides) {
  const seen = bySong.get(sl.what) ?? new Set()
  if (sl.slide !== undefined) seen.add(sl.slide)
  bySong.set(sl.what, seen)
}
if ([...bySong.values()].some((v) => v.size)) {
  console.log('  slides moved through, per song:')
  for (const [name, seen] of bySong) {
    console.log(`     ${String(name).slice(0, 40).padEnd(42)}${seen.size} slide${seen.size === 1 ? '' : 's'}`)
  }
}

/*
 * And the number that actually matters: how much of the singing had the right
 * words on the screens.
 *
 * "Songs found" counts a song that appeared for eighty seconds and then left
 * the screen blank for nine minutes as a success, which is how a set that
 * barely worked was reported as two songs out of two. A congregation does not
 * read a count.
 */
const singingRuns = [...sung.values()]
  .sort((a, b) => a.at - b.at)
  /*
   * A song is sung for a few minutes, not until the next one starts.
   *
   * Run to the next song, "You Are Worthy, Lord" at 45:00 lasts until "From
   * The Rising Of The Sun" at 57:18 — so twelve minutes of prayer and
   * preaching counted as singing with a blank screen, and three quarters of
   * the morning's "singing" was the sermon.
   */
  .map((s, i, all) => ({ ...s, until: Math.min(all[i + 1]?.at ?? s.at + 300, s.at + 300) }))

if (singingRuns.length) {
  let right = 0
  let wrong = 0
  let blank = 0
  const liveAt = (when) => {
    let seen = null
    for (const x of shown) if (x.at <= when) seen = x
    return seen
  }
  for (const run of singingRuns) {
    for (let when = run.at; when < run.until; when += 5) {
      const live = liveAt(when)
      if (!live || live.type !== 'slide') blank += 1
      else if (looksLike(live.what, run.title)) right += 1
      else wrong += 1
    }
  }
  const total = right + wrong + blank || 1
  const pc = (n) => `${Math.round((n / total) * 100)}%`.padStart(4)
  console.log('\nTIME THE CHOIR SPENT SINGING')
  console.log(`  with the right song on the screens : ${pc(right)}  (${right * 5}s)`)
  console.log(`  with the wrong song on the screens : ${pc(wrong)}  (${wrong * 5}s)`)
  console.log(`  with nothing on the screens        : ${pc(blank)}  (${blank * 5}s)`)
}

/* ------------------------------------------------------------- the scripture */

const read = new Map()
for (const s of truth.scriptures ?? []) {
  if (s.at < playedFrom) continue
  const at = s.at
  const key = String(s.reference).toLowerCase().trim()
  if (!read.has(key) || read.get(key).at > at) read.set(key, { ref: s.reference, at })
}
console.log(`\nSCRIPTURE READ ALOUD (${read.size})`)
let refsUp = 0
const missed = []
for (const r of [...read.values()].sort((a, b) => a.at - b.at)) {
  const up = verses.find((v) => sameRef(v.what, r.ref) && v.at >= r.at - 120 && v.at <= r.at + 300)
  if (up) refsUp += 1
  else missed.push(`${mmss(r.at)} ${r.ref}`)
}
console.log(`  -> ${refsUp} of ${read.size} reached the screens`)
if (missed.length) console.log(`  missed: ${missed.slice(0, 14).join(' | ')}`)

const wrong = verses.filter((v) => ![...read.values()].some((r) => sameRef(v.what, r.ref)))
if (wrong.length) console.log(`  shown that nobody read (${wrong.length}): ${wrong.slice(0, 10).map((v) => `${mmss(v.at)} ${v.what}`).join(' | ')}`)

/* ----------------------------------------------------------------- the notes */

const blockAt = (at) => {
  let seen = null
  for (const b of blocks) if (b.at <= at) seen = b
  return seen
}
const SINGS = new Set(['praise', 'thanksgiving'])
const duringSinging = notes.filter((n) => SINGS.has(blockAt(n.at)?.kind))
console.log(`\nNOTES PUT ON THE SCREENS (${notes.length})`)
console.log(`  while the church says the room was singing: ${duringSinging.length}`)
for (const n of notes.slice(0, 6)) {
  console.log(`  ${mmss(n.at).padStart(7)}  [${blockAt(n.at)?.kind ?? '?'}] ${String(n.what).slice(0, 62)}`)
}

console.log('\n' + '='.repeat(78))
