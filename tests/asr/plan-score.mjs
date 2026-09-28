/**
 * One run of a planned service, against the operator's screens — and against
 * the recording wherever the two disagree.
 *
 * The truth for a streamed Sunday (operator-truth.mjs) is what the operator
 * showed, which is not everything that happened: a song the stream never
 * carried, a verse read aloud that the operator chose not to put up. So
 * nothing here counts against the app on the truth's silence alone. Each
 * song the app showed that the truth does not have is looked for in an
 * independent transcript of the recording — its own lyrics, sung around
 * then — and each verse, its passage read around then. Only what the
 * recording also fails to support is called wrong.
 *
 * Timings come from the follower's log, which records what the screens showed
 * to the second; the suite's own sampling is only good to the twenty-second
 * block the audio was fed in.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/plan-score.mjs -- \
 *     --truth .cache/runs/truth-s16.json --follow .cache/runs/follow-s16-<tag>.jsonl \
 *     --plan .cache/runs/plan-s16.json --transcript .cache/services/s16-whisper-turbo.srt [--clock 10:11:15]
 */
import { readFileSync } from 'node:fs'
import { speechToken } from '../../src/main/services/director/deck'
import { formatRef, parseReferences } from '../../src/main/services/bible/parser'
import { readCues } from './captions.mjs'
import { sameRef } from './refs.mjs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const truth = JSON.parse(readFileSync(one('--truth'), 'utf8'))
const plan = JSON.parse(readFileSync(one('--plan'), 'utf8'))
const cues = readCues(one('--transcript'))
const from = Number(one('--from') ?? 0)
const rows = readFileSync(one('--follow'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const played = rows.filter((r) => r.k === 'sound' && typeof r.t === 'number')
const until = from + (played.at(-1)?.t ?? 0)

const clockAt = one('--clock')
const clock = (s) => {
  if (!clockAt) return `${Math.round(s)}s`
  const [h, m, sec] = clockAt.split(':').map(Number)
  const t = Math.round(s + h * 3600 + m * 60 + sec)
  return [t / 3600, (t / 60) % 60, t % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':')
}

/* ------------------------------------------------------------ what the screens showed */

const program = rows.filter((r) => r.k === 'program').map((r) => ({ ...r, at: from + r.at / 1000 }))
/** Each thing on the screens, from when it went up to when something else replaced it. */
const spans = program.map((p, i) => ({ ...p, until: program[i + 1]?.at ?? until }))

/* ------------------------------------------------------------ the recording */

const seq = (text) => text.split(/\s+/).map(speechToken).filter(Boolean)
const pairsOf = (w) => new Set(w.slice(1).map((x, i) => `${w[i]} ${x}`))
const slideText = (s) => (s.notes?.trim() || s.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n')).trim()
const songs = new Map(plan.playlists.flatMap((l) => l.items).map((s) => [s.name, s]))
const lyricPairs = new Map([...songs].map(([name, s]) => [name, pairsOf(seq(s.slides.map(slideText).join('\n')))]))
const heardBetween = (a, b) =>
  cues
    .filter((c) => c.at >= a && c.at < b)
    .map((c) => c.text)
    .join(' ')
/** The song's own word pairs in what the recording has between two moments. */
const sungBetween = (name, a, b) => {
  const lyric = lyricPairs.get(name)
  const heard = pairsOf(seq(heardBetween(a, b)))
  return [...lyric].filter((p) => heard.has(p))
}
/** Passages the recording names between two moments. */
const readBetween = (a, b) => parseReferences(heardBetween(a, b)).map(formatRef)

/* ------------------------------------------------------------ songs */

console.log(`\nSONGS (${truth.songs.length} in the truth)`)
const songSpans = spans.filter((s) => s.type === 'slide' && songs.has(s.name))
for (const t of truth.songs) {
  const up = songSpans.filter((s) => s.name === t.title && s.until >= t.at - 30 && s.at <= t.endsAt + 60)
  const first = up[0]
  const lines = new Set(up.map((s) => s.slide)).size
  console.log(
    `  ${clock(t.at)} ${t.title} (${t.by}): ` +
      (first
        ? `up ${clock(first.at)} (${first.at - t.at >= 0 ? '+' : ''}${Math.round(first.at - t.at)} s), ${lines} of its slides shown`
        : 'NOT SHOWN')
  )
}
// Songs the app put up that the truth does not account for.
const unexplained = []
for (const s of songSpans) {
  const inTruth = truth.songs.some((t) => t.title === s.name && s.until >= t.at - 120 && s.at <= t.endsAt + 120)
  if (inTruth) continue
  const last = unexplained.at(-1)
  if (last && last.name === s.name && s.at - last.until <= 60) {
    last.until = s.until
    continue
  }
  unexplained.push({ name: s.name, at: s.at, until: s.until })
}
if (unexplained.length) {
  console.log('  songs up that the truth does not have, checked against the recording:')
  for (const u of unexplained) {
    const pairs = sungBetween(u.name, u.at - 30, u.until + 30)
    /*
     * Not heard is not the same as not sung: the transcript is English, and a
     * Yoruba chorus comes out of it as something else or as nothing. So the
     * words it does have are printed with the verdict, for a person to read.
     */
    const verdict = pairs.length >= 3 ? 'SUNG (the truth missed it)' : pairs.length ? 'doubtful' : 'not heard in the transcript'
    console.log(
      `    ${clock(u.at)}-${clock(u.until)} ${u.name}: ${verdict}; its pairs heard: ${pairs.slice(0, 6).join(', ') || 'none'}`
    )
    if (pairs.length < 3) console.log(`      the transcript then: "${heardBetween(u.at - 10, Math.min(u.until, u.at + 40)).slice(0, 220)}"`)
  }
}

/* ------------------------------------------------------------ scripture */

console.log(`\nSCRIPTURE (${truth.scriptures.length} put up by the operator)`)
const verses = spans.filter((s) => s.type === 'scripture' && s.ref)
for (const t of truth.scriptures) {
  const hit = verses.find((v) => sameRef(v.ref, t.reference) && v.until >= t.at - 90 && v.at <= (t.until ?? t.at) + 90)
  console.log(
    `  ${clock(t.at)} ${t.reference}: ` +
      (hit ? `up ${clock(hit.at)} (${hit.at - t.at >= 0 ? '+' : ''}${Math.round(hit.at - t.at)} s) as ${hit.ref}` : 'NOT SHOWN')
  )
}
const extra = verses.filter((v) => !truth.scriptures.some((t) => sameRef(v.ref, t.reference) && v.until >= t.at - 90 && v.at <= (t.until ?? t.at) + 90))
if (extra.length) {
  console.log('  verses up that the operator did not show, checked against the recording:')
  for (const v of extra) {
    const read = readBetween(v.at - 60, v.at + 30)
    const verdict = read.some((r) => sameRef(r, v.ref)) ? 'READ ALOUD (the operator chose not to show it)' : 'not named in the transcript'
    console.log(`    ${clock(v.at)} ${v.ref}: ${verdict}${read.length ? `; the recording names ${[...new Set(read)].join(', ')}` : ''}`)
    // A verse can be quoted without its reference; the words are there for a person to read.
    if (!read.some((r) => sameRef(r, v.ref))) console.log(`      the transcript then: "${heardBetween(v.at - 40, v.at + 5).slice(-260)}"`)
  }
}

/* ------------------------------------------------------------ what else went up */

const kinds = new Map()
for (const s of spans) kinds.set(s.type, (kinds.get(s.type) ?? 0) + (s.until - s.at))
console.log(`\nTHE SCREENS over ${Math.round((until - from) / 60)} minutes: ${[...kinds].map(([k, v]) => `${k} ${Math.round(v / 60)} min`).join(', ')}`)
