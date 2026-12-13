/**
 * The song spotter (song-spotter.ts) over a service the engine has read: the
 * words reach it when they would reach the director, and after each it names
 * its best song. Scored against the truth's songs for a grid of entry bars.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/spot-pass.mjs -- <engine.jsonl> <songs.json> <truth.json> [--glimpse <glimpse.jsonl>] [--library items.json] [--print "12,6,3"]
 *
 * For each bar (score, margin, distinct words): per truth song, seconds from
 * its first line to the spotter naming it; and the seconds it named a song
 * that was not being sung (another song's stretch, or no song).
 */
import { readFileSync } from 'node:fs'

const { SongSpotter } = await import('../../src/main/services/director/song-spotter.ts')
const { lyricKeys } = await import('../../src/main/services/director/songs.ts')

const args = process.argv.slice(2).filter((a) => a !== '--')
const opt = (name) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : null
}
const [engineFile, songsFile, truthFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const GLIMPSE = opt('glimpse')
const LIBRARY = opt('library') ?? '.cache/profiles/dev/library/items.json'
const PRINT = opt('print')
const CAP = 0.6

const library = JSON.parse(readFileSync(LIBRARY, 'utf8')).records
const byId = new Map(library.map((r) => [r.id, r]))
const playlist = JSON.parse(readFileSync(songsFile, 'utf8')).map((id) => byId.get(id) ?? library.find((r) => r.name.toLowerCase() === String(id).toLowerCase())).filter(Boolean)
const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const spotter = new SongSpotter()
spotter.setSongs(playlist, library)

const lines = (file) => readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const keysOf = (words) => words.flatMap(([text, at]) => lyricKeys(text).map((key) => ({ key, at })))
const events = []
const closedAt = new Map()
for (const r of lines(engineFile)) {
  if (r.k === 'closed') closedAt.set(r.seq, (r.fed ?? 0) + 0.3)
  if (r.k === 'settled' && r.words?.length) events.push({ t: (closedAt.get(r.seq) ?? (r.fed ?? 0) + 0.3) + Math.min(r.ms ?? 0, CAP * 1000) / 1000, settled: true, keys: keysOf(r.words) })
}
if (GLIMPSE) for (const g of lines(GLIMPSE)) events.push({ t: g.to + Math.min(g.ms, CAP * 1000) / 1000, settled: false, keys: keysOf(g.words) })
events.sort((a, b) => a.t - b.t)

// The spotter's view after each event.
const trace = []
for (const e of events) {
  spotter.hear(e.keys, e.settled)
  const best = spotter.best()
  if (best) trace.push({ t: e.t, ...best })
}

// Truth: which song is being sung at second t (from its first line to its last line's end).
const stretches = truth.songs.map((s) => ({ itemId: s.itemId, name: s.name, from: s.lines[0].from, to: s.lines[s.lines.length - 1].to }))
const singing = (t) => stretches.find((s) => s.from - 2 <= t && t <= s.to + 4)?.itemId ?? null
const nameOf = (id) => byId.get(id)?.name ?? id

const score = (bar) => {
  const [minScore, minMargin, minWords, minDensity = 0] = bar
  const named = trace.filter((r) => r.score >= minScore && r.margin >= minMargin && r.words >= minWords && r.density >= minDensity)
  const entries = stretches.map((s) => {
    const first = named.find((r) => r.itemId === s.itemId && r.t >= s.from - 2 && r.t <= s.to)
    return { name: s.name, lag: first ? Math.round((first.t - s.from) * 10) / 10 : null }
  })
  // Wrong: named a song while another (or none) was sung; counted once per 5 s.
  const wrong = []
  for (const r of named) {
    const on = singing(r.t)
    if (on !== r.itemId && (!wrong.length || r.t - wrong[wrong.length - 1].t >= 5)) wrong.push({ t: r.t, name: nameOf(r.itemId), on: on ? nameOf(on) : '-' , score: Math.round(r.score), margin: Math.round(r.margin), density: Math.round(100 * r.density) })
  }
  return { bar, entries, wrong }
}

const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`
const bars = []
for (const s of [12, 16, 20, 24]) for (const d of [0, 0.4, 0.5, 0.6, 0.7]) bars.push([s, 6, 3, d])
for (const bar of bars) {
  const r = score(bar)
  const lags = r.entries.map((e) => e.lag)
  console.log(`bar ${bar.join('/').padEnd(8)} entries ${lags.map((l) => (l === null ? '-' : l)).join(', ').padEnd(28)} wrong ${r.wrong.length}`)
}
if (PRINT) {
  const r = score(PRINT.split(',').map(Number))
  for (const w of r.wrong) console.log(`  WRONG ${clock(w.t)} named ${w.name} (score ${w.score}, margin ${w.margin}, density ${w.density}%) while ${w.on}`)
}
