/**
 * The semi-Markov session model with a running slip (model3.mjs), each service scored with tables
 * trained on the others; and each held-out service (common.mjs HELD_OUT, never trained on) scored
 * with tables trained on all of them, as the app's are.
 *
 *   node tests/asr/sessions/evaluate3.mjs [--print] [--held-only] [key=value ...]   (parameters, see model2.mjs DEFAULTS)
 *   --held-only: only the held-out services (tables trained on all of STARTS), no leave-one-out.
 *   SESSION_FEATURES=room ROOM_TAG=room ...   the app's own windows (room.mjs) in place of the study's
 */
import { HELD_OUT, STARTS, clock, load, report, score, wallMinutes } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'

const args = process.argv.slice(2)
const PRINT = args.includes('--print')
const HELD_ONLY = args.includes('--held-only')
const p = { ...DEFAULTS, ...DEFAULTS3 }
for (const a of args) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
}
// drop=range,shift,lyric,followed: leave those features out everywhere, to see what each is worth.
const DROP = new Set(String(p.drop ?? '').split(',').filter(Boolean))
const dropped = (f) => ({ ...f, ...(DROP.has('range') && { range: null }), ...(DROP.has('shift') && { shift: null }), ...(DROP.has('lyric') && { lyric: 0 }), ...(DROP.has('followed') && { followed: null }) })
const loadAll = (ids) =>
  ids
    .map(load)
    .filter((s) => s.truth)
    .map((s) => ({ ...s, features: s.features.map(dropped) }))
const services = loadAll(Object.keys(STARTS))
const heldOut = loadAll(Object.keys(HELD_OUT))
// A service never replayed has no song-follower moves; then nobody's are used, so the tables learn without them.
const withoutFollowed = (o) => ({ ...o, features: o.features.map((f) => ({ ...f, followed: null })) })
const scoreOne = (tables, s, results) => {
  const { moves } = run(tables, s.sheet, s.features, (t) => (s.start && !p.noClock ? wallMinutes(s.start, t) : null), p)
  const r = score(s.truth, moves, s.features.length * 10)
  results.push({ id: s.id, s: r })
  if (PRINT) {
    console.log(`== ${s.id}`)
    for (const row of r.rows) console.log(`  ${row.name.slice(0, 40).padEnd(40)} began ${clock(row.from).padStart(6)}  ${row.lag === null ? 'never' : (row.lag > 0 ? '+' : '') + row.lag + ' s'}`)
    for (const w of r.wrongs) console.log(`  WRONG ${clock(w.at)} into ${w.index} ${s.sheet[w.index]?.name ?? ''}`)
  }
}
const results = []
for (const test of HELD_ONLY ? [] : services) {
  const followed = test.features.some((f) => f.followed !== null)
  const s = followed ? test : withoutFollowed(test)
  const tables = train(services.filter((o) => o.id !== s.id).map((o) => (followed ? o : withoutFollowed(o))), p)
  scoreOne(tables, s, results)
}
if (!HELD_ONLY) report('model3 (each left out)', results)
if (heldOut.length) {
  const tables = train(services.map(withoutFollowed), p)
  const held = []
  for (const s of heldOut) scoreOne(tables, withoutFollowed(s), held)
  report('model3 (held out, trained on all the others)', held)
}
