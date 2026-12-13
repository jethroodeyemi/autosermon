/**
 * Every wrong move and every switch not followed within 30 s in a director
 * replay (shows-<TAG>.jsonl), with the evidence of the new part around it in
 * the app's own windows (room-<TAG>.jsonl): when somebody new spoke (turn),
 * when the voice changed, when the sound turned sung or spoken, when the
 * service's songs were heard (lyric) or went up, when greetings were said, when
 * the printed time came, and when the study model (in-sample tables, as the
 * app's) first believed the part. Numbers and part kinds only, no words.
 *
 *   SESSION_FEATURES=room ROOM_TAG=start node tests/asr/sessions/zz-inventory.mjs [--tag start] > out.txt
 */
import { existsSync, readFileSync } from 'node:fs'
import { HELD_OUT, STARTS, clock, load, minutesOf, score, wallMinutes } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'

const args = process.argv.slice(2)
const TAG = args.includes('--tag') ? args[args.indexOf('--tag') + 1] : 'start'
const p = { ...DEFAULTS, ...DEFAULTS3 }
const GREET = /\b(?:good morning|good afternoon|good evening|praise the lord|let us pray|let's pray|shall we pray|let us bow|bow (?:our|your) heads?|can we (?:all )?(?:stand|rise|be seated|bow|sit)|please (?:stand|be seated|rise|sit)|be seated|have (?:your|our) seats?|on (?:your|our) feet|welcome)\b/i
const SUNG = new Set(['praise', 'thanksgiving'])
const trainIds = Object.keys(STARTS)
const services = trainIds.map(load).filter((s) => s.truth)
const tables = train(services, p)
const ids = [...trainIds, ...Object.keys(HELD_OUT)]
const sec = (x) => (x === null || x === undefined ? '-' : `${x > 0 ? '+' : ''}${Math.round(x)}`)
const firstAt = (features, from, to, test) => {
  const f = features.find((g) => g.t + 10 > from && g.t <= to && test(g))
  return f ? f.t : null
}
let nWrong = 0
let nLate = 0
for (const id of ids) {
  if (!existsSync(`.cache/corpus/sessions/${id}.json`)) continue
  const s = load(id)
  if (!s.truth) continue
  const shows = `.cache/campaign/${id}/shows-${TAG}.jsonl`
  if (!existsSync(shows)) continue
  const moves = readFileSync(shows, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.k === 'segment').map((r) => ({ at: r.at, index: r.index }))
  const ups = readFileSync(shows, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.k === 'show')
  const end = s.features.length * 10
  const sc = score(s.truth, moves, end)
  const wall = (t) => (s.start ? wallMinutes(s.start, t) : null)
  const study = run(tables, s.sheet, s.features, wall, p)
  const kind = (i) => (i < 0 ? (i === -1 ? 'none' : 'unplanned') : s.sheet[i]?.kind ?? 'other')
  const actual = [...s.truth.actual].sort((a, b) => a.from - b.from)
  const onAt = (t) => { let r = null; for (const a of actual) if (a.from <= t) r = a; return r }
  const held = id in HELD_OUT ? ' (held out)' : ''
  const out = []
  for (const w of sc.wrongs) {
    const before = [...moves].filter((m) => m.at < w.at).pop()
    const truthRow = onAt(w.at)
    const byModel = study.moves.some((m) => Math.abs(m.at - w.at) <= 3 && m.index === w.index)
    const fromStart = moves.indexOf(w) === 0 || (before && before.index === -1)
    out.push(`  WRONG ${clock(w.at).padStart(6)} ${kind(before?.index ?? -1)}(${before?.index ?? -1}) -> ${kind(w.index)}(${w.index}); on: ${truthRow ? `${kind(truthRow.index)}(${truthRow.index}) since ${clock(truthRow.from)}` : 'before the service'}; ${byModel ? 'model' : fromStart ? 'start rules (clock)' : 'tracker'}`)
    nWrong += 1
  }
  for (const r of sc.rows) {
    if (r.lag !== null && Math.abs(r.lag) <= 30) continue
    nLate += 1
    const b = r.from
    const reach = r.lag === null || r.lag < 0 ? 600 : Math.max(r.lag, 60) + 30
    const k = r.index
    const prevRow = [...actual].filter((a) => a.from < b).pop()
    const printed = s.sheet[k]?.start && s.start ? (minutesOf(s.sheet[k].start) - wallMinutes(s.start, 0)) * 60 : null
    const turn = firstAt(s.features, b - 10, b + reach, (g) => g.turn !== null && g.turn !== undefined && g.turn < 0.4)
    const voice = firstAt(s.features, b - 10, b + reach, (g) => g.voice !== null && g.voice !== undefined && g.voice < 0.4)
    const sound = SUNG.has(kind(k)) ? firstAt(s.features, b - 10, b + reach, (g) => g.voiced >= 5) : firstAt(s.features, b - 10, b + reach, (g) => g.speech >= 5 && g.voiced <= 3)
    const lyric = firstAt(s.features, b - 10, b + reach, (g) => (g.lyric ?? 0) > 0)
    const greet = firstAt(s.features, b - 10, b + reach, (g) => g.speech >= g.voiced && GREET.test(g.text ?? ''))
    const up = ups.find((u) => u.at >= b - 10 && u.at <= b + reach)?.at ?? null
    const believe = study.posts.find((q) => q.t + 10 > b - 10 && q.t <= b + reach && q.post[k] >= 0.5)?.t ?? null
    const lead = study.posts.find((q) => q.t + 10 > b - 10 && q.t <= b + reach && q.post[k] === Math.max(...q.post))?.t ?? null
    const what = r.lag === null ? 'NEVER' : r.lag > 0 ? 'LATE ' : 'EARLY'
    out.push(`  ${what} ${clock(b).padStart(6)} ${kind(prevRow?.index ?? -1)}(${prevRow?.index ?? '-'}) -> ${kind(k)}(${k}) lag ${sec(r.lag)} | printed ${sec(printed === null ? null : printed - b)} turn ${sec(turn === null ? null : turn - b)} voice ${sec(voice === null ? null : voice - b)} sound ${sec(sound === null ? null : sound - b)} lyric ${sec(lyric === null ? null : lyric - b)} up ${sec(up === null ? null : up - b)} greet ${sec(greet === null ? null : greet - b)} | belief>=.5 ${sec(believe === null ? null : believe - b)} lead ${sec(lead === null ? null : lead - b)}`)
  }
  console.log(`== ${id}${held}  within30 ${sc.within30}/${sc.parts} within60 ${sc.within60} wrong ${sc.wrong} right ${sc.right}%`)
  for (const l of out) console.log(l)
}
console.log(`wrong moves ${nWrong}, switches not within 30 s ${nLate}`)
