/**
 * Session switching, the two baselines: the printed clock alone, and the
 * director as it is (its moves in a director-pass replay run with SHEET= and
 * START=, `.cache/campaign/<id>/shows-<tag>.jsonl`).
 *
 *   node tests/asr/sessions/baselines.mjs [--tag vs2] [--print] [--held]   (--held: the held-out services, common.mjs HELD_OUT)
 */
import { existsSync, readFileSync } from 'node:fs'
import { HELD_OUT, STARTS, clock, load, minutesOf, report, score, wallMinutes } from './common.mjs'

const args = process.argv.slice(2)
const TAG = args.includes('--tag') ? args[args.indexOf('--tag') + 1] : 'vs2'
const PRINT = args.includes('--print')
const IDS = Object.keys(args.includes('--held') ? HELD_OUT : STARTS)

const clockMoves = ({ sheet, start, features }) => {
  const end = features.length * 10
  const at0 = wallMinutes(start, 0)
  const begins = sheet.map((s) => (s.start ? (minutesOf(s.start) - at0) * 60 : null))
  const moves = []
  let current = -1
  for (let t = 0; t < end; t += 10) {
    let due = 0
    for (const [i, b] of begins.entries()) if (b !== null && b <= t) due = i
    if (due !== current) {
      moves.push({ at: t, index: due })
      current = due
    }
  }
  return moves
}

const results = { clock: [], director: [] }
for (const id of IDS) {
  const s = load(id)
  if (!s.truth) continue
  const end = s.features.length * 10
  const c = score(s.truth, clockMoves(s), end)
  results.clock.push({ id, s: c })
  const shows = `.cache/campaign/${id}/shows-${TAG}.jsonl`
  if (existsSync(shows)) {
    const moves = readFileSync(shows, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((r) => r.k === 'segment')
      .map((r) => ({ at: r.at, index: r.index }))
    results.director.push({ id, s: score(s.truth, moves, end) })
  }
  if (PRINT) {
    console.log(`== ${id}`)
    for (const r of c.rows) {
      const d = results.director.find((x) => x.id === id)?.s.rows.find((x) => x.index === r.index && x.from === r.from)
      console.log(`  ${r.name.slice(0, 40).padEnd(40)} began ${clock(r.from).padStart(6)}  clock ${r.lag === null ? 'never' : (r.lag > 0 ? '+' : '') + r.lag + ' s'}${d ? `  director ${d.lag === null ? 'never' : (d.lag > 0 ? '+' : '') + d.lag + ' s'}` : ''}`)
    }
  }
}
report('clock', results.clock)
if (results.director.length) report(`director (${TAG})`, results.director)
