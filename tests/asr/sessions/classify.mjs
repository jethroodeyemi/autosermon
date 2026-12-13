/**
 * How well what is heard tells the kind of part: each 10 s window, and the
 * last minute of windows, classed by tables trained on the other services.
 *
 *   node tests/asr/sessions/classify.mjs [span=6] [key=value ...]
 */
import { STARTS, load } from './common.mjs'
import { CLASSES, CLASS_OF, DEFAULTS, emission, train } from './model.mjs'

const args = process.argv.slice(2)
const p = { ...DEFAULTS, span: 6 }
for (const a of args) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) p[m[1]] = Number(m[2])
}
const services = Object.keys(STARTS).map(load).filter((s) => s.truth)
const confusion = Object.fromEntries(CLASSES.map((c) => [c, Object.fromEntries(CLASSES.map((d) => [d, 0]))]))
let right = 0
let total = 0
for (const s of services) {
  const tables = train(services.filter((o) => o.id !== s.id))
  const actual = [...s.truth.actual].sort((a, b) => a.from - b.from)
  const classAt = (t) => {
    let row = null
    for (const a of actual) if (a.from <= t) row = a
    return row && row.index >= 0 ? CLASS_OF[s.sheet[row.index]?.kind] ?? 'other' : null
  }
  const es = s.features.map((f) => emission(tables, f, p))
  for (let i = 0; i < s.features.length; i += 1) {
    const truth = classAt(s.features[i].t)
    if (!truth) continue
    const sum = Object.fromEntries(CLASSES.map((c) => [c, 0]))
    for (let k = Math.max(0, i - p.span + 1); k <= i; k += 1) for (const c of CLASSES) sum[c] += es[k][c]
    const best = CLASSES.reduce((b, c) => (sum[c] > sum[b] ? c : b), CLASSES[0])
    confusion[truth][best] += 1
    total += 1
    if (best === truth) right += 1
  }
}
console.log(`span ${p.span} windows: ${((100 * right) / total).toFixed(1)}% right of ${total}`)
console.log('truth \ said  ' + CLASSES.map((c) => c.padStart(6)).join(''))
for (const c of CLASSES) console.log(c.padEnd(14) + CLASSES.map((d) => String(confusion[c][d]).padStart(6)).join(''))
