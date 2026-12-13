/**
 * The song follower alone, on the words the director really hears: each truth
 * song is entered on its first sung line (on the slide the room began on), and
 * from there only the follower decides, fed the engine pass's settled words and
 * the re-reads exactly as director-pass.test.ts feeds them (settle capped at
 * 600 ms, re-reads at their end + ms) and asked every 250 ms and after every
 * word, as the director's steer() is. Song entry, the session and the screens'
 * own rules are left out, so a change to the follower is measured in seconds,
 * then checked in the full replay (songs-pass.sh).
 *
 *   npx vite-node --config vitest.config.ts tests/asr/song-lab.mjs -- --tag <t> [--impl <tracker.ts>] [--ids a,b] [--env K=V,...]
 *
 * Writes .cache/campaign/lab/<id>-<tag>.jsonl (director-pass's show rows) and
 * scores each with score-lines.mjs into .cache/campaign/lab/<id>-<tag>.json.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const args = process.argv.slice(2).filter((a) => a !== '--')
const opt = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : fallback
}
const TAG = opt('tag', 'lab')
const IMPL = opt('impl', 'src/main/services/director/song-tracker.ts')
const IDS = opt('ids', 'NkwBbg-vdII,cXdnX9QvV2M,cSYqHvw31VU,NCCVAG-9Se0,h3KwPzRu3pc,lOOIevPhEHc,QKMT4eZHqsw').split(',')
for (const kv of (opt('env', '') || '').split(',').filter(Boolean)) process.env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1)
const LAG = 0.3
const TRACE = args.includes('--trace')
const QUIET = args.includes('--quiet')
const CAP_MS = 600
const TICK = 0.25
const STILL_SINGING = 3

const { SongTracker, keyShares, tuneFollower } = await import(pathToFileURL(resolve(IMPL)).href)
const { scoreLines } = await import('./score-lines-lib.mjs')
/** --tunes <file>: a JSON list of follower tunings, each run and scored in turn. */
const TUNES = opt('tunes', '') ? JSON.parse(readFileSync(opt('tunes', ''), 'utf8')) : [null]
const { lyricKeys } = await import('../../src/main/services/director/songs.ts')
const items = new Map(
  JSON.parse(readFileSync('.cache/profiles/dev/library/items.json', 'utf8'))
    .records.filter((r) => r.kind === 'song')
    .map((r) => [r.id, r])
)
const SHARES = keyShares ? keyShares(items.values()) : undefined
/**
 * --memory oracle|others: hand the follower how the room sang the song before. `oracle` is this very
 * service's own order (a ceiling, not a result); `others` is every other service's truth of the song.
 */
const MEMORY = opt('memory', 'none')
const MEMORY_WEIGHT = Number(opt('memory-weight', '1'))
const orderOf = (song) => [...song.lines].sort((a, b) => a.from - b.from).map((l) => l.slide)
const otherOrders = (itemId, id) =>
  readdirSync('.cache/corpus/truth')
    .filter((f) => f.endsWith('.json') && !f.endsWith('-settled.json') && f !== `${id}.json`)
    .flatMap((f) => JSON.parse(readFileSync(`.cache/corpus/truth/${f}`, 'utf8')).songs.filter((s) => s.itemId === itemId).map(orderOf))
const toKeys = (words) => words.flatMap(([text, at]) => lyricKeys(text).map((key) => ({ key, at })))

mkdirSync('.cache/campaign/lab', { recursive: true })
const run = (tune) => {
  if (tune && tuneFollower) tuneFollower(tune)
const jobs = []
for (const id of IDS) {
  const truth = JSON.parse(readFileSync(`.cache/corpus/truth/${id}.json`, 'utf8'))
  const rows = readFileSync(`.cache/corpus/engine/${id}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const closedAt = new Map()
  /** Every delivery, in time order: settled words, re-reads, and the gate's voiced seconds. */
  const events = []
  rows.forEach((r, order) => {
    if (r.k === 'gate' && r.reason === 'voiced') events.push({ t: (r.at ?? 0) + 1, order, voiced: true })
    else if (r.k === 'closed') closedAt.set(r.seq, (r.fed ?? 0) + LAG)
    else if (r.k === 'settled' && r.words?.length)
      events.push({ t: (closedAt.get(r.seq) ?? (r.fed ?? 0) + LAG) + Math.min(r.ms ?? 0, CAP_MS) / 1000, order, keys: toKeys(r.words), settled: true })
  })
  const gl = `.cache/corpus/glimpse/${id}.jsonl`
  if (existsSync(gl))
    readFileSync(gl, 'utf8').split(/\r?\n/).filter(Boolean).forEach((l, i) => {
      const g = JSON.parse(l)
      events.push({ t: g.to + Math.min(g.ms, CAP_MS) / 1000, order: rows.length + i, keys: toKeys(g.words), settled: false })
    })
  events.sort((a, b) => a.t - b.t || a.order - b.order)

  const out = []
  const traces = []
  for (const [songIndex, song] of truth.songs.entries()) {
    const item = items.get(song.itemId)
    const lines = [...song.lines].sort((a, b) => a.from - b.from)
    if (!item || !lines.length) continue
    const start = lines[0].from
    const end = lines[lines.length - 1].to + 5
    // The director hands a new tracker the last 8 s of words; here, those before the song's first line.
    let recentSettled = []
    let recentGlimpse = []
    let singingAt = -Infinity
    let e = 0
    for (; e < events.length && events[e].t < start; e += 1) {
      const ev = events[e]
      if (ev.voiced) singingAt = ev.t
      else if (ev.settled) {
        const to = ev.keys.length ? ev.keys[ev.keys.length - 1].at : -Infinity
        recentSettled = [...recentSettled, ...ev.keys].filter((w) => w.at >= to - 8)
        recentGlimpse = recentGlimpse.filter((w) => w.at > to)
      } else recentGlimpse = ev.keys
    }
    const tracker = new SongTracker(song.itemId, item.slides, lines[0].slide, SHARES)
    if (MEMORY !== 'none' && tracker.remember) {
      const orders = MEMORY === 'oracle' ? [orderOf(song)] : otherOrders(song.itemId, id)
      if (orders.length) tracker.remember(orders, MEMORY_WEIGHT)
    }
    tracker.settle(recentSettled.filter((w) => w.at >= start - 8))
    tracker.glimpse(recentGlimpse.filter((w) => w.at >= start - 8))
    if (TRACE) tracker.trace = (row) => traces.push({ song: songIndex, ...row })
    let shown = lines[0].slide
    const first = tracker.target(start, start - singingAt < STILL_SINGING, shown)
    if (first !== null) shown = first
    out.push({ at: start, k: 'show', itemId: song.itemId, name: song.name, slide: shown })
    const ask = (t) => {
      const to = tracker.target(t, t - singingAt < STILL_SINGING, shown)
      if (to !== null && to !== shown) {
        shown = to
        out.push({ at: Math.round(t * 1000) / 1000, k: 'show', itemId: song.itemId, name: song.name, slide: shown })
      }
    }
    let tick = start + TICK
    for (; e < events.length && events[e].t < end; e += 1) {
      const ev = events[e]
      for (; tick < ev.t; tick += TICK) ask(tick)
      if (ev.voiced) {
        singingAt = ev.t
        continue
      }
      if (ev.settled) tracker.settle(ev.keys)
      else tracker.glimpse(ev.keys)
      ask(ev.t)
    }
    for (; tick < end; tick += TICK) ask(tick)
    out.push({ at: end, k: 'clear' })
  }
  const file = `.cache/campaign/lab/${id}-${TAG}.jsonl`
  if (TRACE) writeFileSync(`.cache/campaign/lab/${id}-${TAG}.trace.jsonl`, traces.map((r) => JSON.stringify(r)).join('\n') + '\n')
  writeFileSync(file, `${out.map((r) => JSON.stringify(r)).join('\n')}\n`)
  jobs.push({ id, file, rows: out })
}
// Score each with the line ruler.
const sum = {}
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-')
const scored = jobs.map(({ id, rows }) => ({ id, s: scoreLines(JSON.parse(readFileSync(`.cache/corpus/truth/${id}.json`, 'utf8')), rows).summary }))
for (const { id, s } of scored) {
  if (!s) {
    console.log(id, 'score failed')
    continue
  }
  if (!QUIET) console.log(`  ${id.padEnd(12)} lines ${pct(s.ready, s.lines).padStart(4)} ready  changes ${pct(s.changesReady, s.changes).padStart(4)} ready, ${pct(s.changesLate, s.changes).padStart(4)} <=2 s, ${pct(s.changesLate2, s.changes).padStart(4)} later, ${pct(s.changesMissed, s.changes).padStart(4)} missed  line up ${pct(s.right, s.seconds)} next ${pct(s.next, s.seconds)} wrong ${pct(s.otherWords + s.otherSong, s.seconds)} blank ${pct(s.nothing, s.seconds)}  flicker ${s.flicker} screen ${s.screenChanges}`)
  for (const [k, v] of Object.entries(s)) if (typeof v === 'number') sum[k] = (sum[k] ?? 0) + v
}
console.log(`== ${tune ? JSON.stringify(tune) : TAG} ALL lines ${pct(sum.ready, sum.lines)} ready of ${sum.lines}; changes ${sum.changes}: ${pct(sum.changesReady, sum.changes)} ready, ${pct(sum.changesLate, sum.changes)} <=2 s, ${pct(sum.changesLate2, sum.changes)} later, ${pct(sum.changesMissed, sum.changes)} missed; line up ${pct(sum.right, sum.seconds)}, next ${pct(sum.next, sum.seconds)}, other words ${pct(sum.otherWords, sum.seconds)}, blank ${pct(sum.nothing, sum.seconds)}; flicker ${sum.flicker}; wrong up ${sum.wrongUp}, silent up ${sum.silentUp}; screen changes ${sum.screenChanges}`)
}
for (const tune of TUNES) run(tune)
