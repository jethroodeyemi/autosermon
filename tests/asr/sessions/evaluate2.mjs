/**
 * The semi-Markov session model (model2.mjs), each service scored with tables
 * trained on the others.
 *
 *   node tests/asr/sessions/evaluate2.mjs [--print] [key=value ...]   (parameters, see model2.mjs DEFAULTS)
 */
import { STARTS, clock, load, report, score, wallMinutes } from './common.mjs'
import { DEFAULTS, run, train } from './model2.mjs'

const args = process.argv.slice(2)
const PRINT = args.includes('--print')
const p = { ...DEFAULTS }
for (const a of args) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
}
const services = Object.keys(STARTS).map(load).filter((s) => s.truth)
const results = []
// A service never replayed has no song-follower moves; then nobody's are used, so the tables learn without them.
const withoutFollowed = (o) => ({ ...o, features: o.features.map((f) => ({ ...f, followed: null })) })
for (const test of services) {
  const followed = test.features.some((f) => f.followed !== null)
  const s = followed ? test : withoutFollowed(test)
  const tables = train(services.filter((o) => o.id !== s.id).map((o) => (followed ? o : withoutFollowed(o))), p)
  const { moves } = run(tables, s.sheet, s.features, (t) => (s.start ? wallMinutes(s.start, t) : null), p)
  const r = score(s.truth, moves, s.features.length * 10)
  results.push({ id: s.id, s: r })
  if (PRINT) {
    console.log(`== ${s.id}`)
    for (const row of r.rows) console.log(`  ${row.name.slice(0, 40).padEnd(40)} began ${clock(row.from).padStart(6)}  ${row.lag === null ? 'never' : (row.lag > 0 ? '+' : '') + row.lag + ' s'}`)
    for (const w of r.wrongs) console.log(`  WRONG ${clock(w.at)} into ${w.index} ${s.sheet[w.index]?.name ?? ''}`)
  }
}
report('model2', results)
