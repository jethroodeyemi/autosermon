/**
 * sweep3.mjs, faster: the tables (each service left out in turn, and all of
 * STARTS for the held-out services) are trained once and kept on disk under
 * .cache/campaign/sessions-lab/ (keyed by the features read, the truth and the
 * training settings), and the services are run in parallel child processes.
 *
 *   node tests/asr/sessions/lab.mjs "config a" "config b" [--workers 3] [--per] [--print N] [--held-only | --loo-only] [--tables FILE --base "config it was trained with"]
 *   SESSION_FEATURES=room ROOM_TAG=room ...   the app's own windows (room.mjs)
 *
 * A config is "key=value key=value" over model2.mjs DEFAULTS and model3.mjs
 * DEFAULTS3. Training reads only the first config's settings (as sweep3).
 * Prints per config: left out (each of STARTS with tables trained on the
 * others) and held out (common.mjs HELD_OUT with truth, tables trained on all
 * of STARTS), and with --per each service, with --print N the rows of config N.
 */
import { createHash } from 'node:crypto'
import { fork } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { HELD_OUT, STARTS, clock, load, score, wallMinutes } from './common.mjs'
import { DEFAULTS, train } from './model2.mjs'
import { DEFAULTS3, run } from './model3.mjs'
import { recount } from './recount.mjs'

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const VALUED = new Set(['--workers', '--print', '--worker', '--tables', '--recount', '--base'])
const configs = args.filter((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1]))
const parse = (c) => {
  const p = { ...DEFAULTS, ...DEFAULTS3 }
  for (const a of c.split(/\s+/).filter(Boolean)) {
    const m = /^(\w+)=(.+)$/.exec(a)
    if (m) p[m[1]] = Number.isNaN(Number(m[2])) ? m[2] : Number(m[2])
  }
  return p
}
const noFollowed = (s) => ({ ...s, features: s.features.map((f) => ({ ...f, followed: null })) })
const hasTruth = (id) => existsSync(`.cache/corpus/sessions/${id}.json`)
const TRAIN_IDS = Object.keys(STARTS).filter(hasTruth)
const HELD_IDS = Object.keys(HELD_OUT).filter(hasTruth)

/** Float arrays as plain ones, so the tables survive JSON. */
const plain = (x) => JSON.parse(JSON.stringify(x, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)))
const DIR = '.cache/campaign/sessions-lab'
// --tables FILE: a cached file trained before a change that only adds tables (the configs must not read the new ones).
const tablesFile = (base) => {
  if (value('--tables', null)) return value('--tables', null)
  const h = createHash('sha1')
  h.update(JSON.stringify([process.env.SESSION_FEATURES ?? 'features', process.env.ROOM_TAG ?? 'room', process.env.VOICE ?? '', process.env.TURN_MIN ?? '', process.env.TURN_LAST ?? '', process.env.TURN_BACK ?? '', process.env.TAGS ?? '', process.env.TURN_TAGS ?? '', base, TRAIN_IDS]))
  for (const id of TRAIN_IDS) h.update(readFileSync(`.cache/corpus/sessions/${id}.json`))
  // The training code and the features it reads: a change to either trains again.
  for (const f of ['model2.mjs', 'common.mjs', 'voices.mjs', 'tags.mjs']) h.update(readFileSync(`tests/asr/sessions/${f}`))
  return `${DIR}/tables-${h.digest('hex').slice(0, 16)}.json`
}

if (flag('--worker')) {
  // A child: run its services under every config, with the tables the parent wrote.
  const ids = value('--worker', '').split(',').filter(Boolean)
  const base = parse(configs[0] ?? '')
  const tables = JSON.parse(readFileSync(tablesFile(base), 'utf8'))
  // Count tables recounted for configs whose settings for them differ from the first's (recount.mjs).
  const counted = value('--recount', null) ? JSON.parse(readFileSync(value('--recount', null), 'utf8')) : {}
  const out = []
  for (const id of ids) {
    const s = noFollowed(load(id))
    const t0 = TRAIN_IDS.includes(id) ? tables.loo[id] : tables.all
    for (const [ci, c] of (configs.length ? configs : ['']).entries()) {
      const p = parse(c)
      const t = counted[ci] ? { ...t0, ...(TRAIN_IDS.includes(id) ? counted[ci].loo[id] : counted[ci].all) } : t0
      const { moves } = run(t, s.sheet, s.features, (x) => (s.start && !p.noClock ? wallMinutes(s.start, x) : null), p)
      const r = score(s.truth, moves, s.features.length * 10)
      out.push({ id, ci, held: !TRAIN_IDS.includes(id), s: { ...r, wrongs: r.wrongs.map((w) => ({ ...w, name: s.sheet[w.index]?.name ?? '' })) } })
    }
  }
  process.send(out)
  process.exit(0)
}

const base = parse(configs[0] ?? '')
const file = tablesFile(base)
if (!existsSync(file)) {
  const t0 = Date.now()
  const services = TRAIN_IDS.map(load).map(noFollowed)
  const loo = Object.fromEntries(services.map((s) => [s.id, plain(train(services.filter((o) => o.id !== s.id), base))]))
  const all = plain(train(services, base))
  mkdirSync(DIR, { recursive: true })
  writeFileSync(file, JSON.stringify({ loo, all }))
  console.error(`trained ${services.length + 1} tables in ${Math.round((Date.now() - t0) / 1000)} s -> ${file}`)
}
// Configs whose count-table settings differ from the first's (or, with --tables, from --base "config", the settings that file was trained with): those tables recounted (no new classifier).
const trainedWith = value('--base', null) !== null ? parse(value('--base', '')) : base
const counted = recount((configs.length ? configs : ['']).map(parse), trainedWith, TRAIN_IDS, JSON.parse(readFileSync(file, 'utf8')).all)
let countedFile = null
if (Object.keys(counted).length) {
  countedFile = `${DIR}/recount-${process.pid}.json`
  writeFileSync(countedFile, JSON.stringify(counted))
  console.error(`recounted the count tables for configs ${Object.keys(counted).join(', ')}`)
}
const ids = [...(flag('--held-only') ? [] : TRAIN_IDS), ...(flag('--loo-only') ? [] : HELD_IDS)]
const W = Math.max(1, Number(value('--workers', 3)))
// Longest services first, dealt round-robin, so the workers finish together.
const size = (id) => (existsSync(`.cache/corpus/features/${id}.jsonl`) ? readFileSync(`.cache/corpus/features/${id}.jsonl`, 'utf8').length : 0)
const sorted = [...ids].sort((a, b) => size(b) - size(a))
const groups = Array.from({ length: W }, (_, w) => sorted.filter((_, i) => i % W === w)).filter((g) => g.length)
const self = fileURLToPath(import.meta.url)
const results = (
  await Promise.all(
    groups.map(
      (g) =>
        new Promise((resolve, reject) => {
          const child = fork(self, ['--worker', g.join(','), ...(value('--tables', null) ? ['--tables', value('--tables', null)] : []), ...(countedFile ? ['--recount', countedFile] : []), ...configs], {
            stdio: ['ignore', 'inherit', 'inherit', 'ipc']
          })
          let got = null
          child.on('message', (m) => (got = m))
          child.on('exit', (code) => (code === 0 && got ? resolve(got) : reject(new Error(`worker ${g} exit ${code}`))))
        })
    )
  )
).flat()
if (countedFile) unlinkSync(countedFile)
const PRINT = Number(value('--print', -1))
const order = (list) => list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
const sum = (list) =>
  list.reduce((a, r) => ({ parts: a.parts + r.s.parts, w30: a.w30 + r.s.within30, w60: a.w60 + r.s.within60, wrong: a.wrong + r.s.wrong, right: a.right + r.s.right }), { parts: 0, w30: 0, w60: 0, wrong: 0, right: 0 })
for (const [ci, c] of (configs.length ? configs : ['']).entries()) {
  const mine = order(results.filter((r) => r.ci === ci))
  const loo = mine.filter((r) => !r.held)
  const held = mine.filter((r) => r.held)
  const a = sum(loo)
  const b = sum(held)
  const line = (x, n) => `${x.w30}/${x.parts} within 30 s, ${x.w60} within 60 s, wrong ${x.wrong}, right ${(x.right / Math.max(1, n)).toFixed(1)}%`
  console.log(`[${c}]` + (loo.length ? ` left out (${loo.length}): ${line(a, loo.length)}` : '') + (held.length ? ` | held out (${held.length}): ${line(b, held.length)}` : ''))
  if (flag('--per')) for (const r of mine) console.log(`    ${r.held ? 'H' : ' '} ${r.id.padEnd(12)} ${r.s.within30}/${r.s.parts} ${r.s.within60} wrong ${r.s.wrong} right ${r.s.right}%`)
  if (ci === PRINT)
    for (const r of mine) {
      console.log(`== ${r.id}${r.held ? ' (held out)' : ''}  right ${r.s.right}%`)
      for (const row of r.s.rows) console.log(`  ${String(row.name).slice(0, 40).padEnd(40)} began ${clock(row.from).padStart(6)}  ${row.lag === null ? 'never' : (row.lag > 0 ? '+' : '') + row.lag + ' s'}`)
      for (const w of r.s.wrongs) console.log(`  WRONG ${clock(w.at)} into ${w.index} ${w.name}`)
    }
}
