/**
 * Every deck service replayed and measured: deck-pass.test.ts over each
 * service's engine pass, then deck-ruler.mjs against its livestream truth, and
 * one table of the results — to compare a change to deck.ts across all of them
 * at once, against an earlier run of the same table.
 *
 *   node tests/asr/deck-all.mjs --tag <name> [--frozen [--deck <deck.ts>] [--director <index.ts>]] [--only id,id] [--env KEY=VALUE ...] [--against <tag>] [--jobs 3]
 *     [--items <dir name>]  the imported deck from <id>/<dir name>/item.json instead of <id>/deck/item.json
 *   node tests/asr/deck-all.mjs --tag <name> --score-only [--against <tag>]
 *
 * The services are .cache/campaign/deck/runs.json:
 *   [{ id, engine, clip, from, until, operator, songs?, audiofeat?, start? }]
 * `clip` is the second of the video the engine pass starts at; `from`,
 * `until` and the operator's second are seconds of the video. Each run writes
 * <dir>/follow-<tag>.jsonl and <dir>/ruler-<tag>.json, and the table goes to
 * .cache/campaign/deck/all-<tag>.json.
 */
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const many = (flag) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []))
const tag = one('--tag') ?? 'run'
const against = one('--against')
const only = one('--only')?.split(',')
const jobs = Number(one('--jobs') ?? 3)
const scoreOnly = args.includes('--score-only')
const items = one('--items') ?? 'deck'
const extraEnv = Object.fromEntries(many('--env').map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]))

const ROOT = '.cache/campaign/deck'
const runs = JSON.parse(readFileSync(`${ROOT}/runs.json`, 'utf8')).filter((r) => !only || only.includes(r.id))
/*
 * --frozen: against the copy of src/ in .cache/campaign/deck/frozen (see
 * deck-frozen.config.ts), with the working deck.ts and deck-pass.test.ts
 * copied into it — other work in src/ cannot move the numbers under a
 * comparison.
 */
const frozen = args.includes('--frozen')
const FROZEN = `${ROOT}/frozen`
// --deck <file>: that deck.ts in the snapshot instead of the working one (the committed one, for a baseline).
const deckSource = one('--deck') ?? 'src/main/services/director/deck.ts'
// --director <file>: that director/index.ts in the snapshot, for a change to how the director follows the deck.
const directorSource = one('--director')
if (frozen && !scoreOnly) {
  copyFileSync(deckSource, `${FROZEN}/src/main/services/director/deck.ts`)
  if (directorSource) copyFileSync(directorSource, `${FROZEN}/src/main/services/director/index.ts`)
  copyFileSync('tests/asr/deck-pass.test.ts', `${FROZEN}/tests/asr/deck-pass.test.ts`)
}
const vitestConfig = frozen ? 'tests/asr/deck-frozen.config.ts' : 'tests/asr/vitest.asr.config.ts'
const testFile = frozen ? `${FROZEN}/tests/asr/deck-pass.test.ts` : 'tests/asr/deck-pass.test.ts'

const run = (cmd, argv, env) =>
  new Promise((resolve) => {
    const child = spawn(cmd, argv, { env: { ...process.env, ...env }, shell: true })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (code) => resolve({ code, out }))
  })

const replay = async (r) => {
  const dir = `${ROOT}/${r.id}`
  const follow = `${dir}/follow-${tag}.jsonl`
  if (!scoreOnly) {
    const [slide, at] = String(r.operator).split('@').map(Number)
    const env = {
      ENGINE: r.engine,
      DECK: `${dir}/${items}/item.json`,
      OUT: follow,
      FROM: String(r.from - r.clip),
      UNTIL: String(r.until - r.clip),
      OPERATOR: `${slide}@${at - r.clip}`,
      ...(r.songs ? { SONGS: r.songs } : {}),
      ...(r.audiofeat ? { AUDIOFEAT: r.audiofeat } : {}),
      ...(r.start ? { START: String(r.start) } : {}),
      ...extraEnv
    }
    // A worker that dies (the machine short of memory while other work runs) is tried again; a failing replay is not.
    let { code, out } = await run('npx', ['vitest', 'run', '--config', vitestConfig, testFile], env)
    for (let again = 0; again < 2 && code !== 0 && /Worker exited unexpectedly/.test(out); again += 1) {
      ;({ code, out } = await run('npx', ['vitest', 'run', '--config', vitestConfig, testFile], env))
    }
    writeFileSync(`${dir}/pass-${tag}.log`, out)
    if (code !== 0) {
      console.error(`${r.id}: replay failed (${dir}/pass-${tag}.log)`)
      return null
    }
  }
  if (!existsSync(follow)) return null
  const json = `${dir}/ruler-${tag}.json`
  const frames = existsSync(`${dir}/truth.frames.jsonl`) ? ['--frames', `${dir}/truth.frames.jsonl`] : []
  const { out } = await run('node', ['tests/asr/deck-ruler.mjs', '--truth', `${dir}/truth.json`, '--follow', follow, '--clip', String(r.clip), '--from', String(r.from), '--until', String(r.until), ...frames, '--json', json], {})
  writeFileSync(`${dir}/ruler-${tag}.txt`, out)
  return JSON.parse(readFileSync(json, 'utf8')).summary
}

const results = new Map()
const queue = [...runs]
await Promise.all(
  Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    for (let r = queue.shift(); r; r = queue.shift()) results.set(r.id, await replay(r))
  })
)

const table = runs.map((r) => ({ id: r.id, ...(results.get(r.id) ?? {}) }))
// With --only, the other services' rows of an earlier run of the same tag are kept.
const kept = only && existsSync(`${ROOT}/all-${tag}.json`) ? JSON.parse(readFileSync(`${ROOT}/all-${tag}.json`, 'utf8')).filter((s) => !only.includes(s.id)) : []
writeFileSync(`${ROOT}/all-${tag}.json`, JSON.stringify([...kept, ...table], null, 1))
const before = against && existsSync(`${ROOT}/all-${against}.json`) ? new Map(JSON.parse(readFileSync(`${ROOT}/all-${against}.json`, 'utf8')).map((s) => [s.id, s])) : null

const fmt = (s) =>
  s.changes === undefined
    ? '(no result)'
    : `slides ${String(s.slides).padStart(2)} changes ${String(s.changes).padStart(2)} | on time ${String(s.onTime).padStart(2)} late ${String(s.late).padStart(2)} (med ${s.lateMedian === null ? '  -' : String(Math.round(s.lateMedian)).padStart(3)} s) early ${String(s.early).padStart(2)} missed ${String(s.missed).padStart(2)} | wrong ${String(s.wrong).padStart(2)} (${String(s.wrongSeconds).padStart(3)} s) flicker ${String(s.flicker).padStart(2)} | moves ${String(s.moves).padStart(3)} same ${String(Math.round((100 * s.same) / Math.max(1, s.watched))).padStart(3)}%` +
      (s.verseWatched ? ` | verse ${String(Math.round((100 * s.verseSame) / s.verseWatched)).padStart(3)}% (right ${String(Math.round((100 * (s.verseRight ?? 0)) / s.verseWatched)).padStart(3)}%) of ${s.verseWatched} s` : '')
const failures = (s) => (s.changes === undefined ? 0 : s.late + s.early + s.missed + s.wrong + s.flicker)
const totals = { onTime: 0, late: 0, early: 0, missed: 0, wrong: 0, wrongSeconds: 0, flicker: 0, changes: 0, failures: 0, same: 0, watched: 0, verseSame: 0, verseRight: 0, verseWatched: 0 }
for (const s of table) {
  if (s.changes === undefined) continue
  for (const k of Object.keys(totals)) if (k !== 'failures') totals[k] += s[k] ?? 0
  totals.failures += failures(s)
}
console.log(`deck runs, tag ${tag}${before ? ` against ${against}` : ''}`)
for (const s of table) {
  const b = before?.get(s.id)
  const delta = b && b.changes !== undefined && s.changes !== undefined ? ` | failures ${failures(b)} -> ${failures(s)}` : ''
  console.log(`  ${s.id.padEnd(12)} ${fmt(s)}${delta}`)
}
console.log(
  `  TOTAL        changes ${totals.changes} | on time ${totals.onTime} late ${totals.late} early ${totals.early} missed ${totals.missed} | wrong ${totals.wrong} (${totals.wrongSeconds} s) flicker ${totals.flicker} | failures ${totals.failures} | same ${Math.round((100 * totals.same) / Math.max(1, totals.watched))}%` +
    (totals.verseWatched ? ` | verse ${Math.round((100 * totals.verseSame) / totals.verseWatched)}% (right ${Math.round((100 * totals.verseRight) / totals.verseWatched)}%) of ${totals.verseWatched} s` : '')
)
if (before) {
  let b = { failures: 0, onTime: 0, wrongSeconds: 0, same: 0, watched: 0, verseSame: 0, verseRight: 0, verseWatched: 0 }
  for (const s of before.values()) {
    if (s.changes === undefined || !table.some((t) => t.id === s.id)) continue
    b = {
      failures: b.failures + failures(s),
      onTime: b.onTime + s.onTime,
      wrongSeconds: b.wrongSeconds + s.wrongSeconds,
      same: b.same + s.same,
      watched: b.watched + s.watched,
      verseSame: b.verseSame + (s.verseSame ?? 0),
      verseRight: b.verseRight + (s.verseRight ?? 0),
      verseWatched: b.verseWatched + (s.verseWatched ?? 0)
    }
  }
  console.log(
    `  BEFORE       on time ${b.onTime} | wrong ${b.wrongSeconds} s | failures ${b.failures} | same ${Math.round((100 * b.same) / Math.max(1, b.watched))}%` +
      (b.verseWatched ? ` | verse ${Math.round((100 * b.verseSame) / b.verseWatched)}% (right ${Math.round((100 * b.verseRight) / b.verseWatched)}%) of ${b.verseWatched} s` : '')
  )
}
