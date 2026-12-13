/**
 * One service through the whole song-following measurement, once its engine
 * pass (engine-pass.mjs) is done:
 *
 *   1. truth on settled words: which songs, when (sung-lines.mjs)
 *   2. rolling re-reads over those stretches (glimpse-pass.mjs)
 *   3. truth again with the re-reads: more of the sung lines
 *   4. the playlist: the songs sung, and DISTRACTORS of the library's other songs
 *   5. the director replayed: as shipped, and with the line tracker and re-reads
 *   6. both scored (score-follow.mjs)
 *
 * Each step is skipped when its output is there already (--force redoes them).
 * Files: .cache/corpus/{truth,glimpse}/<id>*, .cache/campaign/<id>/*.
 *
 *   node tests/asr/campaign-service.mjs <id> [--force] [--from-step N] [--to-step N]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const id = args.find((a) => !a.startsWith('--'))
const FORCE = args.includes('--force')
const fromStepAt = args.indexOf('--from-step')
const FROM_STEP = fromStepAt >= 0 ? Number(args[fromStepAt + 1]) : 1
const toStepAt = args.indexOf('--to-step')
const TO_STEP = toStepAt >= 0 ? Number(args[toStepAt + 1]) : Infinity
if (!id) {
  console.error('usage: campaign-service.mjs <id> [--force] [--from-step N]')
  process.exit(1)
}

const AUDIO = `.cache/corpus/audio/${id}.webm`
const ENGINE = `.cache/corpus/engine/${id}.jsonl`
const ENGINE_LOG = `.cache/corpus/engine/${id}.log`
const TRUTH_DIR = '.cache/corpus/truth'
const GLIMPSE_DIR = '.cache/corpus/glimpse'
const OUT = `.cache/campaign/${id}`
for (const dir of [TRUTH_DIR, GLIMPSE_DIR, OUT]) mkdirSync(dir, { recursive: true })
const TRUTH_SETTLED = `${TRUTH_DIR}/${id}-settled.json`
const GLIMPSE = `${GLIMPSE_DIR}/${id}.jsonl`
const TRUTH = `${TRUTH_DIR}/${id}.json`
const SONGS = `${OUT}/songs.json`
/** Songs of the library that were not sung, in the playlist too, as a real one has songs the room skips. */
const DISTRACTORS = 3

if (!existsSync(ENGINE_LOG) || !/^done:/m.test(readFileSync(ENGINE_LOG, 'utf8'))) {
  console.error(`${id}: engine pass not done`)
  process.exit(1)
}

const run = (what, cmd, cmdArgs, env = {}) => {
  const t0 = Date.now()
  const r = spawnSync(cmd, cmdArgs, { env: { ...process.env, ...env }, encoding: 'utf8', shell: true, maxBuffer: 1 << 28 })
  const took = Math.round((Date.now() - t0) / 1000)
  if (r.status !== 0) {
    console.error(`${id}: ${what} failed (${took} s)\n${(r.stderr || '').slice(-3000)}\n${(r.stdout || '').slice(-3000)}`)
    process.exit(1)
  }
  console.error(`${id}: ${what} (${took} s)`)
  return `${r.stdout ?? ''}${r.stderr ?? ''}`
}
const due = (step, file) => step >= FROM_STEP && step <= TO_STEP && (FORCE || !existsSync(file))
const VN = ['vite-node', '--config', 'vitest.config.ts']

// 1. Which songs, when.
if (due(1, TRUTH_SETTLED)) run('truth on settled words', 'npx', [...VN, 'tests/asr/sung-lines.mjs', '--', ENGINE, TRUTH_SETTLED])
const settledTruth = JSON.parse(readFileSync(TRUTH_SETTLED, 'utf8'))

// 2. Re-reads over the sung stretches, merged where they nearly touch.
if (due(2, GLIMPSE)) {
  const spans = settledTruth.songs
    .map((s) => [Math.max(0, s.from - 30), s.to + 30])
    .sort((a, b) => a[0] - b[0])
    .reduce((acc, [a, b]) => {
      const last = acc[acc.length - 1]
      if (last && a - last[1] < 90) last[1] = Math.max(last[1], b)
      else acc.push([a, b])
      return acc
    }, [])
  rmSync(GLIMPSE, { force: true })
  for (const [a, b] of spans) {
    const part = `${GLIMPSE}.part`
    run(`re-reads ${Math.round(a)}-${Math.round(b)} s`, 'node', ['tests/asr/glimpse-pass.mjs', AUDIO, part, '--from', String(Math.round(a)), '--seconds', String(Math.round(b - a))])
    appendFileSync(GLIMPSE, readFileSync(part, 'utf8'))
    rmSync(part)
  }
  if (!spans.length) writeFileSync(GLIMPSE, '')
}

// 3. The lines, on settled words and re-reads together.
if (due(3, TRUTH)) run('truth with re-reads', 'npx', [...VN, 'tests/asr/sung-lines.mjs', '--', ENGINE, TRUTH, '--glimpse', GLIMPSE])
const truth = JSON.parse(readFileSync(TRUTH, 'utf8'))

if (TO_STEP < 4) process.exit(0)

// 4. The playlist: the songs sung, and the choir's list for the service from the church mailbox
// (.cache/pst/catalog.json) where there is one; else some songs that were not sung, picked the same way every time.
const CATALOG = '.cache/pst/catalog.json'
const listed = existsSync(CATALOG)
  ? [...new Set((JSON.parse(readFileSync(CATALOG, 'utf8')).find?.((s) => s.video === id)?.songs ?? []).map((s) => s.libraryId ?? s.itemId).filter(Boolean))]
  : []
if (due(4, SONGS) && listed.length) {
  // The choir's list alone, as the church's playlist would hold it: the songs found sung afterwards are not added (9 Dec 2026).
  const sung = [...new Set(truth.songs.map((s) => s.itemId))]
  writeFileSync(SONGS, JSON.stringify(listed))
  console.error(`${id}: playlist from the choir's list, ${listed.length} songs, ${sung.filter((s) => !listed.includes(s)).length} sung that it lacks`)
} else if (due(4, SONGS)) {
  const sung = [...new Set(truth.songs.map((s) => s.itemId))]
  // Real songs only: no set lists ("choir", "May 4th list") among the distractors.
  const all = JSON.parse(readFileSync('.cache/profiles/dev/library/items.json', 'utf8')).records.filter(
    (r) => r.kind === 'song' && !sung.includes(r.id) && r.slides.length <= 80 && !/list\b|medley|p&w|^choir$|service|sunday|^(?:praise|worship)[- ]?\d/i.test(r.name)
  )
  let seed = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
  const pick = []
  while (pick.length < DISTRACTORS && all.length) {
    seed = (seed * 1103515245 + 12345) >>> 0
    pick.push(all.splice(seed % all.length, 1)[0].id)
  }
  writeFileSync(SONGS, JSON.stringify([...sung, ...pick]))
}

// 5-6. The director, as shipped and with the line tracker, and the scores.
const replays = [
  { name: 'old', env: {} },
  { name: 'new', env: { TRACKER: '1', SPOTTER: '1', GLIMPSE } }
]
const scores = {}
for (const r of replays) {
  const shows = `${OUT}/shows-${r.name}.jsonl`
  if (due(5, shows))
    run(`replay ${r.name}`, 'npx', ['vitest', 'run', '--config', 'tests/asr/vitest.asr.config.ts', 'tests/asr/director-pass.test.ts'], {
      ENGINE,
      SONGS,
      OUT: shows,
      ...r.env
    })
  const score = `${OUT}/score-${r.name}.json`
  run(`score ${r.name}`, 'node', ['tests/asr/score-follow.mjs', TRUTH, shows, '--json', score])
  scores[r.name] = JSON.parse(readFileSync(score, 'utf8')).summary
}
const line = (n, s) =>
  `${n}: moves ${s.moves}, on time ${s.onTime}, early ${s.early}, late ${s.late}+${s.late2}, missed ${s.missed}, lag ${s.medianLag}; right ${Math.round((100 * (s.sung + s.next)) / Math.max(1, s.seconds))}% of ${s.seconds} s, wrong song ${Math.round((100 * s.other) / Math.max(1, s.seconds))}%, flicker ${s.flicker}; entry ${s.medianEntry} s (${s.entered}/${s.songs})`
console.log(`${id}  ${truth.songs.length} songs, ${truth.songs.reduce((n, s) => n + s.lines.length, 0)} lines`)
for (const r of replays) console.log(`  ${line(r.name, scores[r.name])}`)
