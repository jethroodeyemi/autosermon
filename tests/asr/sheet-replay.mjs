/**
 * Where the app would have put the service, replayed from a run's own votes.
 *
 * On a sheet with printed times the tracker's moves depend on two things: the
 * clock, and whether the room is singing — the voice gate's verdict, once a
 * second, which a follow log records to the second. So a morning's parts can
 * be replayed through the real SegmentTracker in a moment, from the log of one
 * run, under the rule the app has now and any rule proposed, and set against
 * where the operator's screens put each part.
 *
 * The singing votes reach the tracker as the director sends them: at most one
 * every thirty seconds (SUNG_VOTE_EVERY_MS), and — with SUSTAINED — only while
 * the gate has called most of the last minute sung.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/sheet-replay.mjs -- \
 *     --plan .cache/runs/plan-s16.json --follow .cache/runs/follow-s16-<tag>.jsonl \
 *     --truth .cache/runs/truth-s16.json [--sustained 0.75]
 */
import { readFileSync } from 'node:fs'
import { SegmentTracker } from '../../src/main/services/director/segments'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const plan = JSON.parse(readFileSync(one('--plan'), 'utf8'))
const truth = one('--truth') ? JSON.parse(readFileSync(one('--truth'), 'utf8')) : null
const sustained = one('--sustained') ? Number(one('--sustained')) : null
const rows = readFileSync(one('--follow'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const sounds = rows.filter((r) => r.k === 'sound' && typeof r.t === 'number' && r.t > 0)

const [h, m, s] = plan.wallStart.split(':').map(Number)
const base = new Date(2026, 8, 27, h, m, s).getTime()
const clock = (t) => new Date(base + t * 1000)
const hhmmss = (t) => clock(t).toTimeString().slice(0, 8)

const sessions = plan.sessions.map((p, i) => ({
  id: `s${i}`,
  name: p.name,
  kind: p.kind,
  start: p.start ?? undefined,
  duration: p.minutes * 60,
  triggered: false
}))
const tracker = new SegmentTracker(sessions)

/*
 * A deck's moves, as the preaching evidence: --preached "<item>=<moves.jsonl>",
 * the moves a follower made over that item's words (zz-deck-why writes them),
 * counted as the director counts them — only while the service is in that item.
 */
const preached = []
for (const spec of args.flatMap((a, i) => (a === '--preached' ? [args[i + 1]] : []))) {
  const cut = spec.indexOf('=')
  const item = sessions.findIndex((x) => x.name.toLowerCase().includes(spec.slice(0, cut).toLowerCase()))
  for (const l of readFileSync(spec.slice(cut + 1), 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(l)
    if (r.k === 'deck' && ['words', 'point', 'verse'].includes(r.why)) preached.push({ at: r.at, item })
  }
}
preached.sort((a, b) => a.at - b.at)

/*
 * --songs: the run's settled song shows, as the room singing the song on the screens
 * (observeSongSung), which holds a singing item open. The app sends it for a settled line
 * whose own new words agree with the song up, and for a song going up; a settled show row
 * is the nearest a log has to either.
 */
const songsSung = args.includes('--songs') ? rows.filter((r) => r.k === 'show' && r.settled).map((r) => r.at) : []

const SUNG_VOTE_EVERY_MS = 30_000
const WINDOW_MS = 60_000
let lastVote = -Infinity
const minute = []
const entered = []
for (const r of sounds) {
  const at = r.t * 1000
  minute.push({ at, voiced: r.voiced })
  while (minute.length && at - minute[0].at > WINDOW_MS) minute.shift()
  if (r.voiced && at - lastVote >= SUNG_VOTE_EVERY_MS) {
    const share = minute.filter((x) => x.voiced).length / minute.length
    if (sustained === null || (minute.length >= 30 && share >= sustained)) {
      lastVote = at
      tracker.observeSinging(at)
    }
  }
  while (songsSung.length && songsSung[0] <= at) tracker.observeSongSung(songsSung.shift())
  while (preached.length && preached[0].at <= at) {
    const p = preached.shift()
    if (tracker.state.index === p.item) tracker.observePreaching(p.at)
  }
  const move = tracker.advance(at, clock(r.t))
  if (move) entered.push({ t: r.t, name: sessions[move.to].name, reason: move.reason })
}

console.log(`${sustained === null ? 'as the app is: every sung second counts' : `sung only when ${Math.round(sustained * 100)}% of the last minute was`}`)
for (const e of entered) {
  const real = truth?.segments.find((x) => x.name === e.name)
  const off = real && real.evidence !== 'order' ? ` (${e.t - real.at >= 0 ? '+' : ''}${Math.round((e.t - real.at) / 60)} min against the screens)` : ''
  console.log(`  ${hhmmss(e.t)} ${e.name} by ${e.reason}${off}`)
}
const missed = plan.sessions.filter((p) => !entered.some((e) => e.name === p.name)).map((p) => p.name)
if (missed.length) console.log(`  never entered: ${missed.join('; ')}`)
