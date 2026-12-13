/**
 * Where the app's director departs from the study's model on the same
 * service: the true starts, the study's moves (model3.mjs, tables trained on
 * every service, as the app's are) and the director's (a director-pass replay,
 * `.cache/campaign/<id>/shows-<tag>.jsonl`), each move marked when it is wrong.
 *
 *   node tests/asr/sessions/director-vs-study.mjs [--tag voice1] [id ...]
 */
import { existsSync, readFileSync } from 'node:fs'
import { STARTS, clock, load, score, wallMinutes } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'

const args = process.argv.slice(2)
const TAG = args.includes('--tag') ? args[args.indexOf('--tag') + 1] : 'voice1'
const ids = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--tag')
const p = { ...DEFAULTS, ...DEFAULTS3 }
const services = Object.keys(STARTS)
  .map(load)
  .filter((s) => s.truth)
const tables = train(services, p)
for (const s of services) {
  if (ids.length && !ids.includes(s.id)) continue
  const end = s.features.length * 10
  const wall = (t) => (s.start ? wallMinutes(s.start, t) : null)
  const study = run(tables, s.sheet, s.features, wall, p).moves
  const file = `.cache/campaign/${s.id}/shows-${TAG}.jsonl`
  const director = existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
        .filter((r) => r.k === 'segment')
        .map((r) => ({ at: r.at, index: r.index }))
    : []
  const a = score(s.truth, study, end)
  const b = score(s.truth, director, end)
  const wrong = (sc, m) => sc.wrongs?.some((w) => w.at === m.at && w.index === m.index)
  console.log(`== ${s.id}  study right ${a.right ?? '?'} wrong ${a.wrong ?? a.wrongs?.length}; director right ${b.right ?? '?'} wrong ${b.wrong ?? b.wrongs?.length}`)
  const name = (i) => (i < 0 ? '(before)' : String(s.sheet[i]?.name ?? i).slice(0, 34))
  for (const t of s.truth.actual) console.log(`   truth    ${clock(t.from).padStart(7)}  ${t.index >= 0 ? name(t.index) : `[${t.name ?? 'not on the sheet'}]`}`)
  for (const m of study) console.log(`   study    ${clock(m.at).padStart(7)}  ${name(m.index)}${wrong(a, m) ? '   <-- WRONG' : ''}`)
  for (const m of director) console.log(`   director ${clock(m.at).padStart(7)}  ${name(m.index)}${wrong(b, m) ? '   <-- WRONG' : ''}`)
}
