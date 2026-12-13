/**
 * How well each ten seconds is told apart by kind (sing, pray, talk, word,
 * close), each service judged with what was learnt from the others: the
 * shipped logistic classifier (model2.mjs) against a word model over the half
 * minute ending with the window, whose words are only those said in at least
 * MIN_SERVICES of the training services (so it learns how a kind of part
 * talks, not what one sermon was about).
 *
 *   node tests/asr/sessions/classes.mjs [minServices=5] [span=3] [nbWeight=1] [lrWeight=1]
 */
import { STARTS, load } from './common.mjs'
import { CLASSES, DEFAULTS, classesOf, emission, train, withContext } from './model2.mjs'

const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')).map(([k, v]) => [k, Number(v)]))
const MIN = opt.minServices ?? 5
const SPAN = opt.span ?? 3
const NBW = opt.nbWeight ?? 1
const LRW = opt.lrWeight ?? 1
const KINDS = ['sing', 'pray', 'talk', 'word', 'close']
const tokens = (text) => {
  const ws = String(text ?? '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean)
  const out = ws.slice()
  for (let i = 0; i + 1 < ws.length; i += 1) out.push(`${ws[i]}_${ws[i + 1]}`)
  return out
}
const services = Object.keys(STARTS).map(load).filter((s) => s.truth)
const textOf = (s, i) => s.features.slice(Math.max(0, i - SPAN + 1), i + 1).map((f) => f.text ?? '').join(' ')
const trainNB = (train) => {
  const df = new Map()
  for (const s of train) {
    const seen = new Set()
    for (const f of s.features) for (const w of tokens(f.text)) seen.add(w)
    for (const w of seen) df.set(w, (df.get(w) ?? 0) + 1)
  }
  const vocab = new Set([...df].filter(([, n]) => n >= MIN).map(([w]) => w))
  const counts = Object.fromEntries(KINDS.map((c) => [c, new Map()]))
  const totals = Object.fromEntries(KINDS.map((c) => [c, 0]))
  for (const s of train) {
    const cls = classesOf(s)
    s.features.forEach((f, i) => {
      const c = cls[i]
      if (!KINDS.includes(c)) return
      for (const w of tokens(f.text)) {
        if (!vocab.has(w)) continue
        counts[c].set(w, (counts[c].get(w) ?? 0) + 1)
        totals[c] += 1
      }
    })
  }
  const V = vocab.size
  return (text) => {
    const out = {}
    for (const c of KINDS) {
      let ll = 0
      for (const w of tokens(text)) if (vocab.has(w)) ll += Math.log(((counts[c].get(w) ?? 0) + 0.5) / (totals[c] + 0.5 * V))
      out[c] = ll
    }
    return out
  }
}
const conf = { lr: {}, nb: {}, both: {} }
const add = (m, t, p) => {
  m[t] ??= {}
  m[t][p] = (m[t][p] ?? 0) + 1
}
for (const s of services) {
  const others = services.filter((o) => o.id !== s.id)
  const tables = train(others, DEFAULTS)
  const nb = trainNB(others)
  const cls = classesOf(s)
  const ctx = withContext(s.features)
  s.features.forEach((f, i) => {
    const t = cls[i]
    if (!KINDS.includes(t)) return
    if ((f.voiced ?? 0) + (f.speech ?? 0) < 2 && !(f.words > 0)) return
    const e = emission(tables, ctx[i], DEFAULTS)
    const n = nb(textOf(s, i))
    const nbMax = Math.max(...KINDS.map((c) => n[c]))
    const argmax = (score) => KINDS.reduce((a, c) => (score(c) > score(a) ? c : a), KINDS[0])
    add(conf.lr, t, argmax((c) => e[c]))
    add(conf.nb, t, argmax((c) => n[c]))
    add(conf.both, t, argmax((c) => LRW * e[c] + NBW * 0.1 * (n[c] - nbMax)))
  })
}
for (const [name, m] of Object.entries(conf)) {
  let right = 0
  let all = 0
  const rows = []
  for (const t of KINDS) {
    const row = m[t] ?? {}
    const n = Object.values(row).reduce((a, b) => a + b, 0)
    right += row[t] ?? 0
    all += n
    rows.push(`${t} ${((100 * (row[t] ?? 0)) / Math.max(1, n)).toFixed(0)}% (${KINDS.map((p) => row[p] ?? 0).join('/')})`)
  }
  console.log(`${name.padEnd(4)} ${((100 * right) / all).toFixed(1)}%  ${rows.join('  ')}`)
}
