/**
 * Where the time goes between a reference being said and its verse going up (8 Dec night).
 *
 * The owner's bar is 1 s from the word that completes a reference. For each
 * named reading of the hand-checked truth (.cache/campaign/verses/truth, see
 * verse-readings.mjs) that a replay put up within 90 s, this splits the lag in
 * two, from the engine pass and the replay's rows:
 *
 *   heard    when the completing word (the settled word at the reading's `at`)
 *            first reached the director in the streaming model's words: the
 *            first partial, closed or settled message after `at` whose last
 *            words hold it, at its `fed` + LAG (or its settle time). The floor:
 *            nothing the detector does can be earlier.
 *   detector the rest: up - heard (waits for units, for the line to settle,
 *            gates).
 *
 *   node tests/asr/verse-latency.mjs [--dir <replay dir>] [--truth <dir>] [--over 1] [id...]
 *
 * Prints refs, times and the completing word only (a number or a book name);
 * never the church's other words.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const DIR = opt('--dir') ?? '.cache/campaign/verses'
const TRUTH = opt('--truth') ?? '.cache/campaign/verses/truth'
const OVER = Number(opt('--over') ?? 1)
const LAG = 0.3
const SETTLE_CAP = 0.6
const ids = args.filter((a, i) => !a.startsWith('--') && !['--dir', '--truth', '--over'].includes(args[i - 1]))
const all = ids.length ? ids : readdirSync(TRUTH).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort()
const norm = (ref) => String(ref ?? '').replace(/^Psalm\s/, 'Psalms ').trim()
const key = (w) => String(w).toLowerCase().replace(/[^a-z0-9]/g, '')
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const r1 = (x) => Math.round(x * 10) / 10

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
/** The forms a word may take in another reading: "16", "sixteen". */
const forms = (word) => {
  const k = key(word)
  const out = new Set([k])
  const n = Number(k)
  if (Number.isFinite(n) && k !== '') {
    if (n < 20) out.add(NUMBER_WORDS[n])
    for (const [w, v] of Object.entries(TENS)) if (n === v) out.add(w)
    if (n > 20 && n < 100 && n % 10) out.add(Object.entries(TENS).find(([, v]) => v === n - (n % 10))[0])
  }
  const i = NUMBER_WORDS.indexOf(k)
  if (i >= 0) out.add(String(i))
  if (TENS[k]) out.add(String(TENS[k]))
  return out
}

const totals = { n: 0, in1: 0, floorOver1: 0, detectorOver: 0, heard: [], detector: [] }
for (const id of all) {
  const truthFile = `${TRUTH}/${id}.json`
  const rowsFile = `${DIR}/${id}.jsonl`
  if (!existsSync(truthFile) || !existsSync(rowsFile)) continue
  const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
  const rows = readFileSync(rowsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const engine = readFileSync(`.cache/corpus/engine/${id}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const closedAt = new Map()
  const arrivals = []
  for (const r of engine) {
    if (r.k === 'partial') arrivals.push({ t: (r.fed ?? 0) + LAG, to: r.to, text: r.text ?? '' })
    else if (r.k === 'closed') {
      closedAt.set(r.seq, (r.fed ?? 0) + LAG)
      arrivals.push({ t: (r.fed ?? 0) + LAG, to: r.to, text: r.text ?? '' })
    } else if (r.k === 'settled' && r.text) arrivals.push({ t: (closedAt.get(r.seq) ?? (r.fed ?? 0) + LAG) + Math.min(r.ms ?? 0, SETTLE_CAP * 1000) / 1000, to: r.to, text: r.text, words: r.words })
  }
  arrivals.sort((a, b) => a.t - b.t)
  const settledWords = engine.filter((r) => r.k === 'settled').flatMap((r) => r.words ?? [])
  const shows = rows.filter((r) => r.k === 'read' && r.ref && r.why !== 'repeat')
  const lines = []
  for (const t of truth.readings ?? []) {
    if ((t.how ?? 'named') !== 'named') continue
    const verse = norm(t.ref)
    const up = shows.find((r) => norm(r.ref) === verse && r.at >= t.at - 15 && r.at <= t.at + 90)
    if (!up) continue
    const lag = up.at - t.at
    const word = settledWords.reduce((best, w) => (Math.abs(w[1] - t.at) < Math.abs((best?.[1] ?? 1e9) - t.at) ? w : best), null)
    const want = word && Math.abs(word[1] - t.at) < 0.3 ? forms(word[0]) : null
    let heard = null
    if (want)
      for (const a of arrivals) {
        if (a.t < t.at || a.to < t.at) continue
        const tail = a.text.split(/\s+/).slice(-6).map(key)
        if (tail.some((w) => want.has(w))) {
          heard = a.t
          break
        }
      }
    totals.n += 1
    if (lag <= 1) totals.in1 += 1
    const floor = heard === null ? null : heard - t.at
    if (floor !== null) {
      totals.heard.push(floor)
      totals.detector.push(up.at - heard)
      if (floor > 1) totals.floorOver1 += 1
    }
    if (lag > OVER) lines.push(`  ${mmss(t.at).padStart(6)} ${verse.padEnd(22)} lag ${r1(lag).toString().padStart(5)}  word ${String(word?.[0] ?? '?').padEnd(10)} heard +${floor === null ? '?' : r1(floor)}  detector +${heard === null ? '?' : r1(up.at - heard)}`)
  }
  if (lines.length) console.log(`-- ${id}\n${lines.join('\n')}`)
}
const q = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? r1(s[Math.min(s.length - 1, Math.floor(s.length * p))]) : '-'
}
console.log(
  `\nnamed readings put up: ${totals.n}; within 1 s: ${totals.in1}; completing word first heard > 1 s after it was said: ${totals.floorOver1}` +
    `\nheard   p25 ${q(totals.heard, 0.25)} p50 ${q(totals.heard, 0.5)} p75 ${q(totals.heard, 0.75)} p90 ${q(totals.heard, 0.9)}` +
    `\ndetector p25 ${q(totals.detector, 0.25)} p50 ${q(totals.detector, 0.5)} p75 ${q(totals.detector, 0.75)} p90 ${q(totals.detector, 0.9)}`
)
