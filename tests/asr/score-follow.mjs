/**
 * What the screens did against what was sung, slide by slide.
 *
 * Truth is sung-lines.mjs: each sung line of each song with the second it
 * began. Shows are director-pass.test.ts: each slide the director put up.
 *
 * The rule being scored is the church's (7 Dec 2026): the next slide goes up
 * while the singer is still on the current one, on its last line. So each
 * move the room made from one slide to another is judged against two moments
 * of the sung truth: L, when the last line of the slide being left began, and
 * N, when the first line of the next slide began. L is heard when the last
 * line was; otherwise it is N less the line's length at the song's pace.
 *
 *   early       up before L: the screens ran ahead of the room
 *   on time     up in [L, N]: during the last line
 *   late        up after N; "late 2" is more than two seconds after
 *   missed      never up before the room moved on again
 *
 * Slides with the same words count as one ("Forever and ever" printed five
 * times): the room cannot tell them apart and neither does this.
 *
 * Over the whole of each song, seconds with the slide being sung (or the next
 * one, during a last line) on the screens; with another slide of the song;
 * with another song; with nothing. And how often the screens went A > B > A
 * inside ten seconds.
 *
 *   node tests/asr/score-follow.mjs <truth.json> <shows.jsonl> [--print] [--json <out>]
 */
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const jsonAt = args.indexOf('--json')
const JSON_OUT = jsonAt >= 0 ? args[jsonAt + 1] : null
const [truthFile, showsFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--json'))
const PRINT = args.includes('--print')
if (!truthFile || !showsFile) {
  console.error('usage: score-follow.mjs <truth.json> <shows.jsonl> [--print] [--json out.json]')
  process.exit(1)
}

const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const bySong = new Map(truth.songs.map((s) => [s.itemId, s]))
const canon = (itemId, slide) => bySong.get(itemId)?.slides?.[slide]?.canon ?? slide
const shows = readFileSync(showsFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((r) => r.k === 'show' || r.k === 'clear')
  .map((r) => (r.k === 'show' ? { ...r, slide: canon(r.itemId, r.slide) } : r))

/**
 * What was on the screens at second t: { itemId, slide, since } or null, where
 * `since` is when it went up. A slide with the same words as the one before it
 * did not go up: nothing changed on the screens.
 */
const screenAt = (t) => {
  let up = null
  for (const s of shows) {
    if (s.at > t) break
    if (s.k !== 'show') up = null
    else if (!up || up.itemId !== s.itemId || up.slide !== s.slide) up = { itemId: s.itemId, slide: s.slide, since: s.at }
  }
  return up
}

const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : null)
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-')

const moves = []
const time = { sung: 0, next: 0, sameSong: 0, other: 0, nothing: 0 }

for (const song of truth.songs) {
  const lines = song.lines.map((l) => ({ ...l, own: l.slide, slide: canon(song.itemId, l.slide) }))
  if (lines.length < 2) continue
  const lastLineOf = (own) => (song.slides?.[own]?.lines ?? 2) - 1
  /*
   * Slide occurrences: runs of lines on one slide. A line of the same slide
   * after a line of another is a new occurrence (the chorus again), and so is
   * an earlier line of it after a later one.
   */
  const occ = []
  for (const l of lines) {
    const last = occ[occ.length - 1]
    if (last && last.slide === l.slide && l.line >= last.lastLine) {
      last.lastLine = l.line
      last.lastFrom = l.from
      last.own = l.own
      last.to = l.to
      continue
    }
    occ.push({ slide: l.slide, own: l.own, from: l.from, lastLine: l.line, lastFrom: l.from, to: l.to })
  }

  for (let i = 1; i < occ.length; i += 1) {
    const left = occ[i - 1]
    const next = occ[i]
    if (left.slide === next.slide) continue
    const N = next.from
    const heardLast = left.lastLine === lastLineOf(left.own)
    const estimate = N - Math.max(1.5, (song.slides?.[left.own]?.lastKeys ?? 3) * (song.pace ?? 0.6) * 1.3)
    const L = heardLast ? left.lastFrom : Math.max(left.lastFrom, estimate)
    const until = occ[i + 1]?.from ?? next.to + 5
    // Up when the room got there: since when. Otherwise the first time it went up after.
    const atN = screenAt(N)
    let up = atN && atN.itemId === song.itemId && atN.slide === next.slide ? atN.since : null
    if (up === null)
      for (const s of shows) {
        if (s.at <= N) continue
        if (s.at >= until) break
        if (s.k === 'show' && s.itemId === song.itemId && s.slide === next.slide) {
          up = s.at
          break
        }
      }
    const verdict = up === null ? 'missed' : up < L ? 'early' : up <= N ? 'on time' : up <= N + 2 ? 'late' : 'late 2'
    moves.push({ song: song.name, from: left.own, to: next.own, L, N, heardLast, up, verdict, lag: up === null ? null : Math.round((up - N) * 10) / 10 })
  }

  // Second by second over the song.
  for (let t = Math.floor(lines[0].from); t < Math.ceil(lines[lines.length - 1].to); t += 1) {
    const at = occ.findIndex((o, i) => o.from <= t && (occ[i + 1]?.from ?? o.to + 3) > t)
    if (at < 0) continue
    const o = occ[at]
    const following = occ[at + 1]
    const inLast = following && following.slide !== o.slide && t >= following.from - 4
    const up = screenAt(t)
    if (!up) time.nothing += 1
    else if (up.itemId !== song.itemId) time.other += 1
    else if (up.slide === o.slide) time.sung += 1
    else if (inLast && up.slide === following.slide) time.next += 1
    else time.sameSong += 1
  }
}

/*
 * A > B > A inside ten seconds, among changes of what is on the screens (a
 * slide put up again is no change). It counts as flicker only when the room
 * was not singing B around then: a room going round two slides in turn is
 * followed, not flickered.
 */
const slideShows = shows.filter((s) => s.k === 'show')
const changes = slideShows.filter((s, i) => i === 0 || s.itemId !== slideShows[i - 1].itemId || s.slide !== slideShows[i - 1].slide)
const sungBetween = (itemId, slide, from, to) =>
  truth.songs.some((song) => song.itemId === itemId && song.lines.some((l) => canon(itemId, l.slide) === slide && l.from <= to && l.to + 2 >= from))
let flicker = 0
let backAndForth = 0
for (let i = 2; i < changes.length; i += 1) {
  const [a, b, c] = [changes[i - 2], changes[i - 1], changes[i]]
  if (a.itemId !== c.itemId || a.slide !== c.slide || c.at - a.at > 10) continue
  backAndForth += 1
  if (!sungBetween(b.itemId, b.slide, b.at - 3, c.at + 1)) flicker += 1
}

// Entering each song: from its first line sung to its first slide up (any slide of it).
const entries = []
for (const song of truth.songs) {
  const first = song.lines[0]?.from
  if (first === undefined) continue
  const last = song.lines[song.lines.length - 1].to
  const shown = shows.find((s) => s.k === 'show' && s.itemId === song.itemId && s.at >= first - 30 && s.at <= last)
  entries.push({ song: song.name, first, up: shown ? shown.at : null, lag: shown ? Math.round((shown.at - first) * 10) / 10 : null })
}
const entryLags = entries.filter((e) => e.lag !== null).map((e) => e.lag)

const count = (v) => moves.filter((m) => m.verdict === v).length
const lags = moves.filter((m) => m.up !== null).map((m) => m.lag)
const total = Object.values(time).reduce((a, b) => a + b, 0)
const summary = {
  moves: moves.length,
  early: count('early'),
  onTime: count('on time'),
  late: count('late'),
  late2: count('late 2'),
  missed: count('missed'),
  medianLag: median(lags),
  seconds: total,
  ...time,
  flicker,
  backAndForth,
  shows: slideShows.length,
  songs: entries.length,
  entered: entryLags.length,
  medianEntry: median(entryLags)
}
console.log(
  `moves ${moves.length}: on time ${summary.onTime} (${pct(summary.onTime, moves.length)}), early ${summary.early}, late ≤2 s ${summary.late}, late >2 s ${summary.late2}, missed ${summary.missed}`
)
console.log(`  up minus N: median ${summary.medianLag ?? '-'} s`)
console.log(
  `seconds sung ${total}: slide sung ${pct(time.sung, total)}, next in last line ${pct(time.next, total)}, other slide ${pct(time.sameSong, total)}, other song ${pct(time.other, total)}, nothing ${pct(time.nothing, total)}`
)
console.log(`A>B>A within 10 s: ${backAndForth}, of which flicker (B not sung then) ${flicker}; changes ${changes.length}`)
console.log(`songs ${entries.length}: entered ${entryLags.length}, first slide a median ${summary.medianEntry ?? '-'} s after the first line`)
if (PRINT) {
  for (const e of entries) console.log(`  ENTRY ${e.song.slice(0, 24).padEnd(24)} first line ${clock(e.first)}  up ${e.up === null ? '   -   ' : clock(e.up)}${e.lag === null ? '  never' : `  ${e.lag > 0 ? '+' : ''}${e.lag}`}`)
}
if (PRINT)
  for (const m of moves)
    console.log(
      `  ${m.song.slice(0, 24).padEnd(24)} s${m.from}->s${m.to}  L ${clock(m.L)}${m.heardLast ? ' ' : '~'} N ${clock(m.N)}  up ${m.up === null ? '   -   ' : clock(m.up)}  ${m.verdict}${m.lag === null ? '' : ` ${m.lag > 0 ? '+' : ''}${m.lag}`}`
    )
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ summary, moves, entries }, null, 1))
