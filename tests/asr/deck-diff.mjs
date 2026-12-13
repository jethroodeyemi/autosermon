/**
 * Two runs of deck-all.mjs compared failure by failure: which of the first
 * run's failures the second no longer has, and which it has that the first
 * did not, per service.
 *
 *   node tests/asr/deck-diff.mjs <before tag> <after tag>
 */
import { existsSync, readFileSync } from 'node:fs'

const [before, after] = process.argv.slice(2)
const ROOT = '.cache/campaign/deck'
const runs = JSON.parse(readFileSync(`${ROOT}/runs.json`, 'utf8'))
const clock = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`
// A failure is the same failure if it is the same kind about the same slide change (late, early, missed),
// or the same kind at about the same time (wrong, flicker).
const key = (f) => (['late', 'early', 'missed'].includes(f.kind) ? `${f.kind} ${f.window?.[1] ?? f.at}` : `${f.kind} ${f.slide}`)
const label = (f) => {
  const what = f.kind === 'wrong' ? `wrong ${clock(f.at)}-${clock(f.until ?? f.at)} (app on ${f.app + 1 || '?'}, stream ${f.slide + 1})` : `${f.kind} ${clock(f.window?.[1] ?? f.at)} slide ${f.slide + 1}${f.by ? ` by ${Math.round(f.by)} s` : ''}`
  return what
}
for (const r of runs) {
  const a = `${ROOT}/${r.id}/ruler-${before}.json`
  const b = `${ROOT}/${r.id}/ruler-${after}.json`
  if (!existsSync(a) || !existsSync(b)) continue
  const fa = JSON.parse(readFileSync(a, 'utf8')).failures
  const fb = JSON.parse(readFileSync(b, 'utf8')).failures
  const near = (x, list) => list.find((y) => y.kind === x.kind && (['late', 'early', 'missed'].includes(x.kind) ? (y.window?.[1] ?? y.at) === (x.window?.[1] ?? x.at) : Math.abs(y.at - x.at) <= 20))
  const gone = fa.filter((x) => !near(x, fb))
  const added = fb.filter((x) => !near(x, fa))
  console.log(`${r.id}: ${fa.length} -> ${fb.length}`)
  for (const x of gone) console.log(`   fixed  ${label(x)}`)
  for (const x of added) console.log(`   NEW    ${label(x)}`)
}
