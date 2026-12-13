/**
 * Decision rules over the session model's belief: the model is run once per
 * service (tables trained on the others), then each rule turns its belief into
 * screen moves and is scored. Rules:
 *   - on a new voice (the window's voice unlike the minute before, f.voice < voiceBelow)
 *     with belief past the part shown >= quick: move at once;
 *   - otherwise belief >= enter for hold windows.
 *
 *   VOICE=1 VOICE_REASONS=speech,voiced node tests/asr/sessions/decide.mjs [model key=value ...]
 */
import { STARTS, load, score, wallMinutes, clock } from './common.mjs'
import { CLASS_OF, DEFAULTS, train } from './model2.mjs'
import { loadVoices } from './voices.mjs'
import { DEFAULTS3, run } from './model3.mjs'

const p = { ...DEFAULTS, ...DEFAULTS3 }
const PRINT = process.argv.includes('--print')
for (const a of process.argv.slice(2)) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
}
const services = Object.keys(STARTS).map(load).filter((s) => s.truth)
/** Each window's voice: the mean of its spoken and sung seconds' embeddings (unit length), or null under three. */
const windowVoices = (s) => {
  const v = loadVoices(s.id)
  return s.features.map((f) => {
    const acc = new Float64Array(v.dim)
    let k = 0
    for (let t = f.t; t < f.t + 10 && t < v.rows.length; t += 1) {
      const r = v.rows[t]
      if (!r || (r.why !== 'speech' && r.why !== 'voiced')) continue
      for (let i = 0; i < v.dim; i += 1) acc[i] += r.e[i]
      k += 1
    }
    return k >= 3 ? { acc, k } : null
  })
}
const meanOf = (list) => {
  const items = list.filter(Boolean)
  if (!items.length) return null
  const acc = new Float64Array(items[0].acc.length)
  for (const it of items) for (let i = 0; i < acc.length; i += 1) acc[i] += it.acc[i]
  let n = 0
  for (const x of acc) n += x * x
  n = Math.sqrt(n)
  return n ? acc.map((x) => x / n) : null
}
const dot = (a, b) => a.reduce((x, y, i) => x + y * b[i], 0)
const runs = services.map((s) => {
  const tables = train(services.filter((o) => o.id !== s.id), p)
  const { posts } = run(tables, s.sheet, s.features, (t) => (s.start ? wallMinutes(s.start, t) : null), p)
  return { s, posts, voices: windowVoices(s) }
})
const SPOKEN = new Set(['talk', 'word', 'pray', 'close'])
const decide = ({ s, posts, voices }, r) => {
  const moves = []
  let shown = -1
  let run = 0
  let entered = 0
  posts.forEach((q, i) => {
    const f = s.features[i]
    if (shown === -1) {
      if (q.pre < 0.5) {
        let best = 0
        for (let k = 1; k < q.post.length; k += 1) if (q.post[k] > q.post[best]) best = k
        shown = best
        moves.push({ at: moves.length ? q.t + 10 : 0, index: shown })
      }
      return
    }
    const past = q.post.slice(shown + 1).reduce((a, b) => a + b, 0)
    const fresh = [0, 1].some((d) => {
      const g = s.features[i - d]
      return g && g.voice !== null && g.voice !== undefined && g.voice < r.voiceBelow
    })
    run = past >= r.enter ? run + 1 : 0
    // The part shown is a spoken one and the voice it began with is still the one at the microphone: it goes on.
    let held = false
    if (r.ownerSim < 1 && SPOKEN.has(CLASS_OF[s.sheet[shown]?.kind]) && past < r.sure) {
      const owner = meanOf(voices.slice(entered, Math.min(i + 1, entered + r.ownerWindows)))
      const now = meanOf(voices.slice(Math.max(entered, i - 1), i + 1))
      if (owner && now && i - entered >= 3 && dot(owner, now) >= r.ownerSim) held = true
    }
    if (!held && ((fresh && past >= r.quick) || run >= r.hold)) {
      let best = shown + 1
      for (let k = shown + 1; k < q.post.length; k += 1) if (q.post[k] > q.post[best]) best = k
      shown = best
      run = 0
      entered = i + 1
      moves.push({ at: q.t + 10, index: shown })
    }
  })
  return moves
}
const rules = []
for (const quick of [0.3, 0.5]) for (const hold of [1, 2]) for (const ownerSim of [0.7, 0.8, 0.9, 1.1]) for (const sure of [0.95, 0.99]) for (const ownerWindows of [6, 12]) rules.push({ quick, enter: 0.6, hold, voiceBelow: 0.4, ownerSim, sure, ownerWindows })
const scored = rules.map((r) => {
  const res = runs.map((x) => score(x.s.truth, decide(x, r), x.s.features.length * 10))
  return { r, w30: res.reduce((a, x) => a + x.within30, 0), w60: res.reduce((a, x) => a + x.within60, 0), wrong: res.reduce((a, x) => a + x.wrong, 0), right: res.reduce((a, x) => a + x.right, 0) / res.length, res }
})
scored.sort((a, b) => b.right - a.right)
if (PRINT) {
  const best = scored[0]
  best.res.forEach((r, i) => {
    const s = runs[i].s
    const bad = r.rows.filter((row) => row.lag === null || Math.abs(row.lag) > 30)
    if (!bad.length && !r.wrongs.length) return
    console.log(`== ${s.id}`)
    for (const row of bad) console.log(`  ${row.name.slice(0, 40).padEnd(40)} began ${clock(row.from).padStart(6)}  ${row.lag === null ? 'never' : (row.lag > 0 ? '+' : '') + row.lag + ' s'}`)
    for (const w of r.wrongs) console.log(`  WRONG ${clock(w.at)} into ${w.index} ${s.sheet[w.index]?.name ?? ''}`)
  })
}
for (const x of scored.slice(0, 40)) console.log(`quick ${x.r.quick} hold ${x.r.hold} owner ${x.r.ownerSim}/${x.r.ownerWindows} sure ${x.r.sure}: within 30 s ${x.w30}, 60 s ${x.w60}, wrong ${x.wrong}, right ${x.right.toFixed(1)}%`)
