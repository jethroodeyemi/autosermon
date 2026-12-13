/**
 * Every error of the session model, window by window: for each move into a
 * part that was not on, and each part entered more than 30 s late or early,
 * the windows around it with what the model heard and believed. Tables from
 * lab.mjs's cache (run lab.mjs with the same first config first).
 *
 *   node tests/asr/sessions/errors.mjs "config" [id ...] [--before 60] [--after 30] [--text 60]
 *   SESSION_FEATURES=room ROOM_TAG=room ...   the app's own windows
 *
 * Columns: clock, v = voice against the minute before last (- unknown),
 * u = who is speaking against who spoke last (common.mjs turn),
 * s/p/w = sung and spoken seconds and words, the two classes that fit best,
 * the three likeliest parts (index:percent), slip, moves; then the words.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { HELD_OUT, STARTS, clock, load, score, wallMinutes } from './common.mjs'
import { DEFAULTS, emission, withContext } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'
import { recount } from './recount.mjs'

const args = process.argv.slice(2)
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const VALUED = new Set(['--before', '--after', '--text', '--tables', '--base'])
const rest = args.filter((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1]))
const config = rest[0] ?? ''
const only = rest.slice(1)
const BEFORE = Number(value('--before', 60))
const AFTER = Number(value('--after', 30))
const TEXT = Number(value('--text', 60))
const p = { ...DEFAULTS, ...DEFAULTS3 }
for (const a of config.split(/\s+/).filter(Boolean)) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
}
const hasTruth = (id) => existsSync(`.cache/corpus/sessions/${id}.json`)
const TRAIN_IDS = Object.keys(STARTS).filter(hasTruth)
const HELD_IDS = Object.keys(HELD_OUT).filter(hasTruth)
// The same key as lab.mjs: the training settings are the first config's.
const h = createHash('sha1')
h.update(JSON.stringify([process.env.SESSION_FEATURES ?? 'features', process.env.ROOM_TAG ?? 'room', process.env.VOICE ?? '', process.env.TURN_MIN ?? '', process.env.TURN_LAST ?? '', process.env.TURN_BACK ?? '', process.env.TAGS ?? '', process.env.TURN_TAGS ?? '', p, TRAIN_IDS]))
for (const id of TRAIN_IDS) h.update(readFileSync(`.cache/corpus/sessions/${id}.json`))
for (const f of ['model2.mjs', 'common.mjs', 'voices.mjs', 'tags.mjs']) h.update(readFileSync(`tests/asr/sessions/${f}`))
// --tables FILE: a cached file trained before a change that adds tables without altering the others.
const file = value('--tables', `.cache/campaign/sessions-lab/tables-${h.digest('hex').slice(0, 16)}.json`)
if (!existsSync(file)) throw new Error(`no tables at ${file}: run lab.mjs "${config}" first`)
const cached = JSON.parse(readFileSync(file, 'utf8'))
// --base "config": the settings the tables were trained with, when this config's count tables differ from them (recount.mjs).
const baseP = { ...DEFAULTS, ...DEFAULTS3 }
for (const a of value('--base', '').split(/\s+/).filter(Boolean)) {
  const m = /^(\w+)=(.+)$/.exec(a)
  if (m) baseP[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
}
const counted = recount([p], baseP, TRAIN_IDS, cached.all)[0] ?? null
for (const id of [...TRAIN_IDS, ...HELD_IDS]) {
  if (only.length && !only.includes(id)) continue
  const s = load(id)
  s.features = s.features.map((f) => ({ ...f, followed: null }))
  const tables0 = TRAIN_IDS.includes(id) ? cached.loo[id] : cached.all
  const tables = counted ? { ...tables0, ...(TRAIN_IDS.includes(id) ? counted.loo[id] : counted.all) } : tables0
  const wall = (t) => (s.start && !p.noClock ? wallMinutes(s.start, t) : null)
  const { moves, posts } = run(tables, s.sheet, s.features, wall, p)
  const r = score(s.truth, moves, s.features.length * 10)
  const spans = []
  for (const w of r.wrongs) spans.push({ why: `WRONG move into ${w.index} at ${clock(w.at)}`, from: w.at - BEFORE, to: w.at + AFTER })
  for (const row of r.rows)
    if (row.lag === null || Math.abs(row.lag) > 30)
      spans.push({
        why: `${row.lag === null ? 'NEVER' : row.lag > 0 ? 'LATE' : 'EARLY'} ${row.index} (began ${clock(row.from)}, ${row.lag === null ? 'never entered' : `${row.lag > 0 ? '+' : ''}${row.lag} s`})`,
        from: Math.min(row.from, row.entered ?? row.from) - BEFORE,
        to: Math.min(Math.max(row.from, row.entered ?? row.from) + AFTER, row.from + 600)
      })
  if (!spans.length) continue
  console.log(`######## ${id}${HELD_IDS.includes(id) ? ' (held out)' : ''}  right ${r.right}%  truth: ${s.truth.actual.map((a) => `${a.index}@${clock(a.from)}`).join(' ')}`)
  console.log(`  sheet: ${s.sheet.map((x, k) => `${k}:${x.kind}@${x.start ?? '-'}`).join(' ')}`)
  const ctx = withContext(s.features)
  for (const sp of spans.sort((a, b) => a.from - b.from)) {
    console.log(`  --- ${sp.why}`)
    for (const [i, f] of ctx.entries()) {
      if (f.t < sp.from || f.t > sp.to) continue
      const e = emission(tables, f, p)
      const post = posts[i]
      const top = post.post
        .map((x, k) => [k, x])
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([k, x]) => `${k}:${Math.round(x * 100)}`)
        .join(' ')
      const best = Object.entries(e)
        .filter(([c]) => c !== 'other')
        .sort((x, y) => y[1] - x[1])
        .slice(0, 2)
        .map(([c, v]) => `${c}${v.toFixed(1)}`)
        .join(' ')
      const mv = moves.filter((m) => m.at > f.t && m.at <= f.t + 10).map((m) => `MOVE->${m.index}`).join(' ')
      const truthHere = s.truth.actual.filter((a) => a.from >= f.t && a.from < f.t + 10).map((a) => `TRUTH:${a.index}`).join(' ')
      const v = f.voice === null || f.voice === undefined ? ' - ' : f.voice.toFixed(1)
      const u = f.turn === null || f.turn === undefined ? ' - ' : f.turn.toFixed(1)
      console.log(
        `  ${clock(f.t).padStart(6)} v${v} u${u} s${String(f.voiced).padStart(2)} p${String(f.speech).padStart(2)} w${String(f.words ?? 0).padStart(2)} ${best.padEnd(22)} ${top.padEnd(16)} sl${post.slip.toFixed(0).padStart(3)} ${truthHere} ${mv} | ${String(f.text ?? '').slice(0, TEXT)}`
      )
    }
  }
}
