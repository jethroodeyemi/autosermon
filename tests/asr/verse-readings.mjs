/**
 * The verses a service's congregation should have seen, against what the app put up.
 *
 * The operator's screens (score-verses.mjs) are a partial ruler: since 27 Sep
 * they are partly this app's output, five of the fourteen services have no OCR
 * at all, and an operator skips references a preacher names in passing. This
 * scores a replay (verse-director-pass.test.ts, READALONG=1) against readings
 * checked by hand against the settled words, one file per service:
 *
 *   .cache/campaign/verses/truth/<id>.json
 *   { "readings": [ { "ref": "John 5:6", "at": 974.2, "how": "named" | "read", "note": "..." } ],
 *     "skip": [ { "ref": "Psalms 18:4", "at": 1811, "why": "..." } ] }
 *
 * `ref` is one verse: the verse the screens should show (a range goes up as
 * its first verse). `at` is when the congregation could first have it: for a
 * reference named aloud, the settled time of the word that completes it (its
 * verse number, or the book where the verse came first); for a verse read
 * after the one before it without being named, when its reading began.
 * A `skip` is a verse whose showing is neither right nor false (a slip the
 * speaker corrected, a verse cited and not read); notes hold no names.
 *
 * What was on the screens comes from the replay's `read` rows: the passage's
 * first verse when it went up ("shown"), each move of the reading follower,
 * and "cleared". Each reading is
 *
 *   on time  its verse was up by `at` + 3 s and still up after `at` + 1 s
 *            (column <=1s: of those, up within 1 s, the owner's bar; --slow lists the rest)
 *   late     its verse went up later, within 90 s (lag = how much after `at`)
 *   held     a detection of it was held by an Auto live gate, nothing went up
 *   wrong    another verse nobody read went up within 30 s instead
 *   missed   nothing
 *
 * and every verse put up that no reading (or skip) accounts for, within 15 s
 * before it to 90 s after, is a false one, unless it was counted as some
 * reading's wrong verse. Named readings and read ones (the follower's) are
 * counted apart: "follow errors" are read verses late, held, wrong or missed,
 * moves to verses nobody read, and moves "ahead" of the reader (up more than
 * AHEAD_S before the verse was read, though still up when it was).
 *
 * Behind (listed apart, not in the columns): a verse put up after the reader
 * had left it for another verse of the chapter, read since, and not read
 * again within BEHIND_AGAIN_S of going up, nor a skip: the screens gone back
 * to a verse already read while the reader is on another. The columns count such a move
 * as that verse up late, or not at all.
 *
 *   node tests/asr/verse-readings.mjs [--dir .cache/campaign/verses/<tag>] [--print] [id...]
 *     (every service with a truth file unless ids are given)
 *
 * The transcripts are the church's: truth files hold references, times and the
 * words of Bible verses only.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const DIR = opt('--dir') ?? '.cache/campaign/verses'
const TRUTH = opt('--truth') ?? '.cache/campaign/verses/truth'
const PRINT = args.includes('--print')
/** --slow: list on-time readings that took more than 1 s too (the owner's bar is 1 s). */
const SLOW = args.includes('--slow')
const ids = args.filter((a, i) => !a.startsWith('--') && !['--dir', '--truth'].includes(args[i - 1]))
const all = ids.length ? ids : readdirSync(TRUTH).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort()

const ON_TIME_S = 3
const LATE_S = 90
const BEFORE_S = 15
const WRONG_S = 30
/** A verse the follower moved to this long before it was read is ahead of the reader (the owner's bar: never ahead). */
const AHEAD_S = 5
/** A verse gone back to and read again this soon after is the reader going back too (see Behind). */
const BEHIND_AGAIN_S = 10
const chapterOf = (verse) => verse.replace(/:\d+$/, '')
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const r1 = (x) => Math.round(x * 10) / 10
const norm = (ref) => String(ref ?? '').replace(/^Psalm\s/, 'Psalms ').trim()
/** The first verse of a reference: "Acts 16:25-26" is up as Acts 16:25. */
const firstVerse = (ref) => norm(ref).replace(/-\d+(?::\d+)?$/, '')

const score = (id) => {
  const truth = JSON.parse(readFileSync(`${TRUTH}/${id}.json`, 'utf8'))
  const rowsFile = `${DIR}/${id}.jsonl`
  if (!existsSync(rowsFile)) return null
  const rows = readFileSync(rowsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const end = Math.max(...rows.map((r) => r.at ?? 0)) + 1

  // The screens: one verse at a time, from the read rows.
  const intervals = []
  let open = null
  const close = (at) => {
    if (open) intervals.push({ ...open, to: at })
    open = null
  }
  for (const r of rows) {
    if (r.k !== 'read' || r.why === 'repeat') continue
    if (r.why === 'cleared') {
      close(r.at)
      continue
    }
    if (!r.ref) continue
    const verse = norm(r.ref)
    if (open && open.verse === verse) continue
    close(r.at)
    open = { verse, from: r.at, why: r.why }
  }
  close(end)
  const held = rows.filter((r) => r.k === 'held').map((r) => ({ at: r.at, verse: firstVerse(r.ref), why: r.why }))

  const readings = (truth.readings ?? []).map((t) => ({ ...t, verse: norm(t.ref) })).sort((a, b) => a.at - b.at)
  const skips = (truth.skip ?? []).map((s) => ({ ...s, verse: norm(s.ref) }))
  const used = new Set()
  const out = []
  for (const t of readings) {
    const mine = intervals.filter((iv) => iv.verse === t.verse)
    const onTime = mine.find((iv) => iv.from <= t.at + ON_TIME_S && iv.to >= t.at + 1)
    if (onTime) {
      used.add(onTime)
      // Moved to by the follower well before it was read: on the screens, but ahead of the reader.
      // Not when an earlier reading of the same verse is what it went up for ("Verse 34 again", 80 s on).
      const servedBefore = readings.some((o) => o !== t && o.verse === t.verse && o.at < t.at && o.at >= onTime.from - ON_TIME_S)
      const ahead = onTime.why !== 'shown' && !servedBefore && onTime.from < t.at - AHEAD_S ? r1(t.at - onTime.from) : undefined
      out.push({ ...t, result: 'on time', lag: r1(Math.max(0, onTime.from - t.at)), ...(ahead ? { ahead } : {}) })
      continue
    }
    const late = mine.find((iv) => iv.from > t.at + ON_TIME_S && iv.from <= t.at + LATE_S)
    if (late) {
      used.add(late)
      out.push({ ...t, result: 'late', lag: r1(late.from - t.at) })
      continue
    }
    const h = held.find((x) => x.verse === t.verse && x.at >= t.at - 5 && x.at <= t.at + 60)
    if (h) {
      out.push({ ...t, result: 'held', why: h.why })
      continue
    }
    out.push({ ...t, result: 'unseen' })
  }
  // Everything up that a reading or a skip accounts for.
  const explained = (iv) =>
    readings.some((t) => t.verse === iv.verse && iv.from >= t.at - BEFORE_S && iv.from <= t.at + LATE_S) ||
    skips.some((s) => s.verse === iv.verse && Math.abs(iv.from - s.at) <= LATE_S)
  const unexplained = intervals.filter((iv) => !used.has(iv) && !explained(iv))
  const wrongs = new Set()
  for (const o of out) {
    if (o.result !== 'unseen') continue
    const w = unexplained.find((iv) => !wrongs.has(iv) && iv.from >= o.at - 3 && iv.from <= o.at + WRONG_S)
    if (w) {
      wrongs.add(w)
      o.result = 'wrong'
      o.instead = `${w.verse} at ${mmss(w.from)}`
    } else o.result = 'missed'
  }
  const falses = unexplained.filter((iv) => !wrongs.has(iv))
  const behinds = []
  for (const iv of intervals) {
    if (iv.to - iv.from < 2) continue
    const before = readings.filter((t) => chapterOf(t.verse) === chapterOf(iv.verse) && t.at <= iv.from - 1)
    const last = before.at(-1)
    const mine = before.filter((t) => t.verse === iv.verse).at(-1)
    if (!last || !mine || last.verse === iv.verse || last.at <= mine.at) continue
    if (readings.some((t) => t.verse === iv.verse && t.at >= iv.from - 1 && t.at <= iv.from + BEHIND_AGAIN_S)) continue
    if (skips.some((x) => x.verse === iv.verse && Math.abs(iv.from - x.at) <= LATE_S)) continue
    behinds.push({ ...iv, reader: last.verse })
  }
  const count = (how, result) => out.filter((o) => (o.how ?? 'named') === how && o.result === result).length
  const in1 = (how) => out.filter((o) => (o.how ?? 'named') === how && o.result === 'on time' && o.lag <= 1).length
  const named = { in1: in1('named'), onTime: count('named', 'on time'), late: count('named', 'late'), held: count('named', 'held'), wrong: count('named', 'wrong'), missed: count('named', 'missed') }
  const follow = { in1: in1('read'), onTime: count('read', 'on time'), late: count('read', 'late'), held: count('read', 'held'), wrong: count('read', 'wrong'), missed: count('read', 'missed') }
  const followFalse = falses.filter((iv) => iv.why !== 'shown').length
  const ahead = out.filter((o) => o.ahead).length
  return {
    id,
    named,
    follow,
    ahead,
    false: falses.length - followFalse,
    followFalse,
    out,
    falses,
    behinds,
    flashes: intervals.filter((iv) => iv.to - iv.from < 2).length
  }
}

const pad = (s, n) => String(s).padStart(n)
const head = `${'service'.padEnd(12)} ${pad('named', 5)} ${pad('ontime', 6)} ${pad('<=1s', 4)} ${pad('late', 4)} ${pad('held', 4)} ${pad('wrong', 5)} ${pad('miss', 4)} ${pad('false', 5)} | ${pad('read', 4)} ${pad('ontime', 6)} ${pad('<=1s', 4)} ${pad('late', 4)} ${pad('miss', 4)} ${pad('wrong', 5)} ${pad('badmove', 7)} ${pad('ahead', 5)} ${pad('ferr', 4)}`
const lines = [head]
const behind = { n: 0, s: 0 }
const sum = { n: 0, in1: 0, rIn1: 0, onTime: 0, late: 0, held: 0, wrong: 0, missed: 0, false: 0, rn: 0, rOn: 0, rLate: 0, rMiss: 0, rWrong: 0, bad: 0, ahead: 0, ferr: 0 }
const details = []
for (const id of all) {
  const s = score(id)
  if (!s) {
    lines.push(`${id.padEnd(12)} (no replay rows in ${DIR})`)
    continue
  }
  const n = Object.entries(s.named).reduce((a, [k, b]) => a + (k === 'in1' ? 0 : b), 0)
  const rn = Object.entries(s.follow).reduce((a, [k, b]) => a + (k === 'in1' ? 0 : b), 0)
  const ferr = s.follow.late + s.follow.held + s.follow.wrong + s.follow.missed + s.followFalse + s.ahead
  lines.push(
    `${id.slice(0, 12).padEnd(12)} ${pad(n, 5)} ${pad(s.named.onTime, 6)} ${pad(s.named.in1, 4)} ${pad(s.named.late, 4)} ${pad(s.named.held, 4)} ${pad(s.named.wrong, 5)} ${pad(s.named.missed, 4)} ${pad(s.false, 5)} | ${pad(rn, 4)} ${pad(s.follow.onTime, 6)} ${pad(s.follow.in1, 4)} ${pad(s.follow.late, 4)} ${pad(s.follow.missed + s.follow.held, 4)} ${pad(s.follow.wrong, 5)} ${pad(s.followFalse, 7)} ${pad(s.ahead, 5)} ${pad(ferr, 4)}`
  )
  Object.assign(sum, {
    n: sum.n + n,
    in1: sum.in1 + s.named.in1,
    rIn1: sum.rIn1 + s.follow.in1,
    onTime: sum.onTime + s.named.onTime,
    late: sum.late + s.named.late,
    held: sum.held + s.named.held,
    wrong: sum.wrong + s.named.wrong,
    missed: sum.missed + s.named.missed,
    false: sum.false + s.false,
    rn: sum.rn + rn,
    rOn: sum.rOn + s.follow.onTime,
    rLate: sum.rLate + s.follow.late,
    rMiss: sum.rMiss + s.follow.missed + s.follow.held,
    rWrong: sum.rWrong + s.follow.wrong,
    bad: sum.bad + s.followFalse,
    ahead: sum.ahead + s.ahead,
    ferr: sum.ferr + ferr
  })
  behind.n += s.behinds.length
  behind.s += s.behinds.reduce((a, b) => a + b.to - b.from, 0)
  const bad = s.out.filter((o) => o.result !== 'on time' || o.ahead || (SLOW && o.lag > 1))
  if (bad.length || s.falses.length || s.behinds.length) {
    details.push(`-- ${id}`)
    for (const o of bad)
      details.push(
        `  ${mmss(o.at).padStart(6)} ${(o.how ?? 'named').padEnd(5)} ${o.verse.padEnd(20)} ${o.result}${o.lag !== undefined ? ` ${o.lag} s` : ''}${o.why ? ` (${o.why})` : ''}${o.instead ? ` (instead ${o.instead})` : ''}${o.ahead ? ` AHEAD of the reader by ${o.ahead} s` : ''}`
      )
    for (const f of s.falses) details.push(`  ${mmss(f.from).padStart(6)} FALSE ${f.verse} (${f.why}, up ${r1(f.to - f.from)} s)`)
    for (const b of s.behinds) details.push(`  ${mmss(b.from).padStart(6)} BEHIND ${b.verse} (${b.why}, up ${r1(b.to - b.from)} s, the reader on ${b.reader})`)
  }
  if (PRINT) {
    details.push(`== ${id} all readings`)
    for (const o of s.out) details.push(`  ${mmss(o.at).padStart(6)} ${(o.how ?? 'named').padEnd(5)} ${o.verse.padEnd(20)} ${o.result}${o.lag !== undefined ? ` ${o.lag} s` : ''}`)
  }
}
lines.push(
  `${'ALL'.padEnd(12)} ${pad(sum.n, 5)} ${pad(sum.onTime, 6)} ${pad(sum.in1, 4)} ${pad(sum.late, 4)} ${pad(sum.held, 4)} ${pad(sum.wrong, 5)} ${pad(sum.missed, 4)} ${pad(sum.false, 5)} | ${pad(sum.rn, 4)} ${pad(sum.rOn, 6)} ${pad(sum.rIn1, 4)} ${pad(sum.rLate, 4)} ${pad(sum.rMiss, 4)} ${pad(sum.rWrong, 5)} ${pad(sum.bad, 7)} ${pad(sum.ahead, 5)} ${pad(sum.ferr, 4)}`
)
lines.push(`behind: ${behind.n} moves to a verse the reader had left, up ${Math.round(behind.s)} s`)
console.log([...lines, '', ...details].join('\n'))
