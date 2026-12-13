/**
 * How well the director followed the order of service, against when each part
 * of the service really began.
 *
 *   node tests/asr/score-segments.mjs <truth.json> <shows.jsonl> [--print] [--json <out>]
 *
 * truth.json: { sheet: [{ name, kind, start?, minutes? }],
 *               actual: [{ index, name, from }] }  // index into sheet, -1 for a part the sheet does not have; from = seconds of the audio
 * shows.jsonl: director-pass rows; the { at, k: 'segment', index } ones are the director's moves.
 *
 * Per part of the sheet that happened: how late (or early) the director moved
 * into it; parts it never entered; moves into a part that was not on (wrong);
 * and the share of the service's seconds the director had the right part.
 * A part the sheet does not have (an unplanned testimony) counts as right
 * while the director stays in the part before it or moves to the part after.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const PRINT = args.includes('--print')
const jsonAt = args.indexOf('--json')
const JSON_OUT = jsonAt >= 0 ? args[jsonAt + 1] : null
const [truthFile, showsFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--json'))
if (!truthFile || !showsFile) {
  console.error('usage: score-segments.mjs <truth.json> <shows.jsonl> [--print] [--json out.json]')
  process.exit(1)
}

const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const actual = [...truth.actual].sort((a, b) => a.from - b.from)
const moves = readFileSync(showsFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((r) => r.k === 'segment')
  .sort((a, b) => a.at - b.at)
const end = Math.max(actual[actual.length - 1]?.from ?? 0, moves[moves.length - 1]?.at ?? 0) + 60

/** The part really on at second t: its truth row, or null before the first. */
const onAt = (t) => {
  let row = null
  for (const a of actual) if (a.from <= t) row = a
  return row
}
/** The director's part at second t. */
const appAt = (t) => {
  let index = -2
  for (const m of moves) if (m.at <= t) index = m.index
  return index
}
/** Sheet parts allowed while truth row `row` is on: itself; for an unplanned part, the planned ones either side. */
const allowed = (row) => {
  if (!row) return new Set([-1, -2])
  if (row.index >= 0) return new Set([row.index])
  const i = actual.indexOf(row)
  const before = [...actual.slice(0, i)].reverse().find((a) => a.index >= 0)
  const after = actual.slice(i + 1).find((a) => a.index >= 0)
  return new Set([before?.index, after?.index].filter((x) => x !== undefined))
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const rows = []
let entered = 0
let never = 0
const lags = []
for (const [i, a] of actual.entries()) {
  if (a.index < 0) continue
  const next = actual.slice(i + 1).find((b) => b.index >= 0)
  // The director's first move into this part, from when the part before it began until the next part began.
  const from = i > 0 ? actual[i - 1].from : a.from - 600
  const into = moves.find((m) => m.index === a.index && m.at >= from && m.at < (next?.from ?? end))
  if (into) {
    entered += 1
    lags.push(into.at - a.from)
  } else never += 1
  rows.push({ name: truth.sheet[a.index]?.name ?? a.name, from: a.from, entered: into ? into.at : null, lag: into ? Math.round(into.at - a.from) : null })
}
// Wrong moves: into a part that was not on then, and did not begin within the next minute either.
let wrong = 0
const wrongs = []
for (const m of moves) {
  if (m.index < 0) continue
  const ok = [m.at, m.at + 60].some((t) => allowed(onAt(t)).has(m.index))
  if (!ok) {
    wrong += 1
    wrongs.push({ at: m.at, index: m.index, name: m.name })
  }
}
let right = 0
let counted = 0
const first = actual[0]?.from ?? 0
for (let t = first; t < end - 60; t += 1) {
  counted += 1
  if (allowed(onAt(t)).has(appAt(t))) right += 1
}
lags.sort((a, b) => a - b)
const median = lags.length ? lags[lags.length >> 1] : null
const summary = {
  parts: rows.length,
  entered,
  never,
  wrong,
  medianLag: median,
  within60: lags.filter((l) => Math.abs(l) <= 60).length,
  rightShare: counted ? Math.round((1000 * right) / counted) / 10 : 0
}
console.log(
  `parts ${summary.parts}: entered ${entered}, never ${never}; within a minute ${summary.within60}; median lag ${median === null ? '-' : Math.round(median) + ' s'}; wrong moves ${wrong}; right part ${summary.rightShare}% of the time`
)
if (PRINT) {
  for (const r of rows) console.log(`  ${r.name.slice(0, 34).padEnd(34)} began ${clock(r.from).padStart(6)}  entered ${r.entered === null ? '     -' : clock(r.entered).padStart(6)}  ${r.lag === null ? 'never' : (r.lag > 0 ? '+' : '') + r.lag + ' s'}`)
  for (const w of wrongs) console.log(`  WRONG ${clock(w.at)} into ${w.index} ${w.name ?? ''}`)
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ summary, rows, wrongs }, null, 1))
