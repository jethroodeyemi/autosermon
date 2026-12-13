/**
 * evaluate3.mjs for several settings of the filter at once: the tables are
 * trained once per left-out service (training does not read the filter's
 * settings), then each setting is run and scored; and the held-out services
 * (common.mjs HELD_OUT) with tables trained on all of the others.
 *
 *   node tests/asr/sessions/sweep3.mjs "hold=1 boundaryWeight=1" "hold=2 boundaryWeight=0.5" [--print N] [--per]
 *   SESSION_FEATURES=room ...   the app's own windows (room.mjs)
 *   --held-only                 only the held-out services, with tables trained once on all the others
 *   --all                       every service with truth left out in turn, the held-out ones included
 */
import { HELD_OUT, STARTS, clock, load, score, wallMinutes } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'

const args = process.argv.slice(2)
const PRINT = args.includes('--print') ? Number(args[args.indexOf('--print') + 1]) : -1
const PER = args.includes('--per')
const HELD_ONLY = args.includes('--held-only')
// --all: every service with truth left out in turn, the held-out ones too (tables trained on all the others).
const ALL = args.includes('--all')
const configs = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--print')
const parse = (c) => {
  const p = { ...DEFAULTS, ...DEFAULTS3 }
  for (const a of c.split(/\s+/).filter(Boolean)) {
    const m = /^(\w+)=(.+)$/.exec(a)
    if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
  }
  return p
}
const noFollowed = (s) => ({ ...s, features: s.features.map((f) => ({ ...f, followed: null })) })
const services = (ALL ? [...Object.keys(STARTS), ...Object.keys(HELD_OUT)] : Object.keys(STARTS))
  .map(load)
  .filter((s) => s.truth)
  .map(noFollowed)
const heldOut = (ALL ? [] : Object.keys(HELD_OUT))
  .map(load)
  .filter((s) => s.truth)
  .map(noFollowed)
const base = parse(configs[0] ?? '')
const tables = new Map(HELD_ONLY ? [] : services.map((s) => [s.id, train(services.filter((o) => o.id !== s.id), base)]))
const all = heldOut.length ? train(services, base) : null
const sum = (results) =>
  results.reduce((a, r) => ({ parts: a.parts + r.s.parts, w30: a.w30 + r.s.within30, w60: a.w60 + r.s.within60, wrong: a.wrong + r.s.wrong, right: a.right + r.s.right }), { parts: 0, w30: 0, w60: 0, wrong: 0, right: 0 })
for (const [ci, c] of (configs.length ? configs : ['']).entries()) {
  const p = parse(c)
  const scoreAll = (list, tablesOf) =>
    list.map((s) => {
      const { moves } = run(tablesOf(s), s.sheet, s.features, (t) => (s.start && !p.noClock ? wallMinutes(s.start, t) : null), p)
      const r = score(s.truth, moves, s.features.length * 10)
      if (ci === PRINT) {
        console.log(`== ${s.id}`)
        for (const row of r.rows) console.log(`  ${row.name.slice(0, 40).padEnd(40)} began ${clock(row.from).padStart(6)}  ${row.lag === null ? 'never' : (row.lag > 0 ? '+' : '') + row.lag + ' s'}`)
        for (const w of r.wrongs) console.log(`  WRONG ${clock(w.at)} into ${w.index} ${s.sheet[w.index]?.name ?? ''}`)
      }
      return { id: s.id, s: r }
    })
  const loo = HELD_ONLY ? [] : scoreAll(services, (s) => tables.get(s.id))
  const held = all ? scoreAll(heldOut, () => all) : []
  const a = sum(loo)
  const b = sum(held)
  console.log(
    `[${c}] left out: ${a.w30}/${a.parts} within 30 s, ${a.w60} within 60 s, wrong ${a.wrong}, right ${(a.right / loo.length).toFixed(1)}%` +
      (held.length ? ` | held out (${held.length}): ${b.w30}/${b.parts}, ${b.w60}, wrong ${b.wrong}, right ${(b.right / held.length).toFixed(1)}%` : '')
  )
  if (PER) for (const r of [...loo, ...held]) console.log(`    ${r.id.padEnd(12)} ${r.s.within30}/${r.s.parts} ${r.s.within60} wrong ${r.s.wrong} right ${r.s.right}%`)
}
