/**
 * When the session model's belief first says a part has begun, against when it
 * really did: for each true hand-over, the first window at which the belief
 * that the room is in that part or a later one reaches 0.3, 0.5, 0.7 and 0.9
 * (each service with tables trained on the others). Shows whether the model
 * knows early and only the decision rule is slow.
 *
 *   node tests/asr/sessions/crossing.mjs
 */
import { STARTS, load, wallMinutes } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'

const p = { ...DEFAULTS, ...DEFAULTS3 }
const services = Object.keys(STARTS).map(load).filter((s) => s.truth)
const TH = [0.3, 0.5, 0.7, 0.9]
const all = TH.map(() => [])
for (const s of services) {
  const tables = train(services.filter((o) => o.id !== s.id), p)
  const { posts } = run(tables, s.sheet, s.features, (t) => (s.start ? wallMinutes(s.start, t) : null), p)
  const actual = [...s.truth.actual].filter((a) => a.index >= 0).sort((a, b) => a.from - b.from)
  console.log(`== ${s.id}`)
  for (const [i, a] of actual.entries()) {
    if (i === 0) continue
    const prev = actual[i - 1].from
    const cells = TH.map((th, ti) => {
      const hit = posts.find((q) => q.t >= prev && q.post.slice(a.index).reduce((x, y) => x + y, 0) >= th)
      const lag = hit ? hit.t + 10 - a.from : null
      if (lag !== null) all[ti].push(lag)
      return lag === null ? '   -' : String(lag).padStart(5)
    })
    console.log(`  ${String(s.sheet[a.index]?.name).slice(0, 34).padEnd(34)} ${s.truth.actual.find((x) => x === a)?.sure ? 'sure' : 'fuzz'} ${cells.join(' ')}`)
  }
}
for (const [ti, th] of TH.entries()) {
  const l = all[ti].sort((a, b) => a - b)
  console.log(`θ=${th}: n=${l.length}, early>30s ${l.filter((x) => x < -30).length}, within ±15 ${l.filter((x) => Math.abs(x) <= 15).length}, ±30 ${l.filter((x) => Math.abs(x) <= 30).length}, median ${l[l.length >> 1]}`)
}
