/**
 * The session model's belief, window by window, for one service between two
 * times: the gate's sung and spoken seconds, the two classes the window fits
 * best, the three likeliest parts, and the screen's moves.
 *
 *   node tests/asr/sessions/trace.mjs <id> <from mm:ss> <to mm:ss> [key=value ...]   (SESSION_FEATURES=room: the app's own windows)
 */
import { HELD_OUT, STARTS, clock, load, wallMinutes } from './common.mjs'
import { DEFAULTS, emission, run as run2, train, withContext } from './model2.mjs'
import { DEFAULTS3, run as run3 } from './model3.mjs'

const args = process.argv.slice(2)
const [id, fromS, toS] = args.filter((a) => !a.includes('='))
const p = { ...DEFAULTS, ...DEFAULTS3, model: 3 }
for (const a of args) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
}
const services = Object.keys(STARTS).map(load).filter((s) => s.truth)
// A held-out service (common.mjs HELD_OUT) is read with tables trained on every other one.
const s = services.find((x) => x.id === id) ?? load(id)
const tables = train(services.filter((o) => o.id !== id), p)
const { moves, posts } = (p.model === 2 ? run2 : run3)(tables, s.sheet, s.features, (t) => wallMinutes(s.start, t), p)
const secs = (x) => x.split(':').map(Number).reduce((a, b) => a * 60 + b, 0)
const [a, b] = [secs(fromS), secs(toS)]
const ctx = withContext(s.features)
for (const [i, f] of ctx.entries()) {
  if (f.t < a || f.t > b) continue
  const e = emission(tables, f, p)
  const top = posts[i].post.map((x, k) => [k, x]).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, x]) => `${k}:${(x * 100).toFixed(0)}`).join(' ')
  const best = Object.entries(e).filter(([c]) => c !== 'other').sort((x, y) => y[1] - x[1]).slice(0, 2).map(([c, v]) => `${c}${v.toFixed(1)}`).join(' ')
  const mv = moves.find((m) => m.at === f.t + 10)
  console.log(`${clock(f.t).padStart(6)} v${f.voice === null || f.voice === undefined ? "-" : f.voice.toFixed(1)} s${f.voiced} p${f.speech} w${f.words}${f.followed ? ' F' : ''} [${best}] ${top}${mv ? ' MOVE->' + mv.index : ''} | ${(f.text ?? '').slice(0, 64)}`)
}
