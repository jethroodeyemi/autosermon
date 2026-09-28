/**
 * How well the app followed a deck, against what the operator's screens showed.
 *
 * The truth is the livestream (operator-truth.mjs), and the livestream shows a
 * deck's slide only when the producer cuts to it. So the truth is a set of
 * sightings with gaps between them, and the scoring never treats a gap as
 * knowledge:
 *
 * - A change from slide P to slide N happened somewhere between the last
 *   sighting of P and the first of N. The app is late only by however long
 *   after that first sighting it moved; early only if it moved while P was
 *   still being seen; anywhere in between is on time, because nobody knows
 *   better.
 * - A slide the app showed is wrong only while the stream showed a different
 *   slide of the same deck. A move made while the producer was on a camera,
 *   to a slide the stream never showed, is reported as unseen, not wrong.
 * - A slide seen for a single frame is an operator clicking past it, or the
 *   reader garbling a frame; it is listed, not required.
 *
 *   node tests/asr/deck-score.mjs --truth .cache/runs/truth-s16.json \
 *     --follow .cache/runs/follow-s16-<tag>.jsonl --from 1200 [--until 1680]
 */
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const truthFile = one('--truth')
const followFile = one('--follow')
const from = Number(one('--from') ?? 0)
if (!truthFile || !followFile) {
  console.error('usage: deck-score.mjs --truth <truth.json> --follow <follow.jsonl> [--from s] [--until s] [--clock hh:mm:ss]')
  process.exit(1)
}
const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const rows = readFileSync(followFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const played = rows.filter((r) => r.k === 'sound' && typeof r.t === 'number')
const until = Number(one('--until') ?? (played.length ? from + played.at(-1).t : Infinity))

/** Recording seconds shown as the room's clock, when it is known. */
const clockAt = one('--clock')
const clock = (s) => {
  if (!clockAt) return `${Math.round(s)}s`
  const [h, m, sec] = clockAt.split(':').map(Number)
  const t = Math.round(s + h * 3600 + m * 60 + sec)
  return [t / 3600, (t / 60) % 60, t % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':')
}

/** Frames were read every two seconds: nothing finer than that is a difference. */
const FRAME = 2
/** A slide the operator stayed on long enough that a follower should have gone there. */
const HELD = 6

const key = (name) => name.toLowerCase().replace(/\.[^.]+$/, '')
const moves = rows
  .filter((r) => r.k === 'deck')
  .map((r) => ({ at: from + r.at / 1000, deck: key(r.name), slide: r.slide, why: r.why }))
/*
 * What the screens showed, when the log says: a slide the app moved to and
 * the hold later took down was not on the screens being wrong. Older logs
 * have only the moves.
 */
const program = rows
  .filter((r) => r.k === 'program')
  .map((r) => ({ at: from + r.at / 1000, deck: r.name ? key(r.name) : null, slide: r.slide ?? null, type: r.type }))

const report = []
for (const deck of [...new Set(truth.screens.map((s) => key(s.deck)))]) {
  const seen = truth.screens
    .filter((s) => key(s.deck) === deck && s.until >= from && s.at <= until)
    .sort((a, b) => a.at - b.at)
  const ours = (name) => name !== null && (name === deck || name.includes(deck) || deck.includes(name))
  const mine = moves.filter((m) => ours(m.deck))
  if (!seen.length) continue

  /** The slide of this deck on the screens at a moment, or null when none of it was. */
  const appAt = program.length
    ? (t) => {
        const up = program.findLast((p) => p.at <= t)
        return up && up.type === 'slide' && ours(up.deck) ? up.slide : null
      }
    : (t) => mine.findLast((m) => m.at <= t)?.slide ?? null

  // Seconds the stream showed this deck, and what the app had up in them.
  let watched = 0
  let same = 0
  let behind = 0
  let ahead = 0
  let notUp = 0
  const disagreements = []
  for (const s of seen) {
    for (let t = Math.max(s.at, from); t <= Math.min(s.until + FRAME, until); t += 1) {
      watched += 1
      const app = appAt(t)
      if (app === s.slide) same += 1
      else {
        if (app === null) notUp += 1
        else if (app < s.slide) behind += 1
        else ahead += 1
        const last = disagreements.at(-1)
        if (last && last.truth === s.slide && last.app === app && t - last.until <= 1) last.until = t
        else disagreements.push({ at: t, until: t, truth: s.slide, app })
      }
    }
  }

  // Each change the operator made and held.
  const held = []
  for (const s of seen) {
    const last = held.at(-1)
    if (last && last.slide === s.slide) {
      last.until = s.until
      last.sightings += 1
    } else held.push({ slide: s.slide, at: s.at, until: s.until, sightings: 1 })
  }
  const changes = []
  const flicks = []
  let before = null
  for (const h of held) {
    if (h.until - h.at + FRAME < HELD && h.sightings === 1) {
      flicks.push(h)
      continue
    }
    changes.push({ ...h, after: before?.until ?? null, from: before?.slide ?? null })
    before = h
  }
  const scored = changes.map((c) => {
    const reached = mine.find((m) => m.slide === c.slide && m.at >= (c.after ?? -Infinity) - 30 && m.at <= c.until + 60)
    if (!reached) return { ...c, verdict: 'missed' }
    if (c.after !== null && reached.at < c.after - FRAME) return { ...c, verdict: 'early', by: c.after - reached.at, why: reached.why }
    const late = reached.at - c.at
    return late <= FRAME
      ? { ...c, verdict: 'on time', by: 0, why: reached.why }
      : { ...c, verdict: 'late', by: late, why: reached.why }
  })

  // Moves the stream can say nothing about: made while it showed no slide of this deck.
  const sightedAt = (t) => seen.some((s) => t >= s.at - FRAME && t <= s.until + FRAME)
  const unseen = mine.filter((m) => m.at >= from && m.at <= until && !sightedAt(m.at))

  report.push({ deck, seen, watched, same, behind, ahead, notUp, scored, flicks, disagreements, unseen, moves: mine.length })
}

for (const r of report) {
  const pct = (n) => `${Math.round((100 * n) / Math.max(1, r.watched))}%`
  console.log(`\n${r.deck}: ${r.moves} moves by the app`)
  console.log(
    `  seconds the stream showed it: ${r.watched}; the app on the same slide ${pct(r.same)}, ` +
      `behind ${pct(r.behind)}, ahead ${pct(r.ahead)}, deck not up ${pct(r.notUp)}`
  )
  const count = (v) => r.scored.filter((c) => c.verdict === v).length
  const lates = r.scored.filter((c) => c.verdict === 'late').map((c) => c.by).sort((a, b) => a - b)
  console.log(
    `  changes held on the screens: ${r.scored.length}; on time ${count('on time')}, late ${count('late')}` +
      `${lates.length ? ` (median ${Math.round(lates[lates.length >> 1])} s, max ${Math.round(lates.at(-1))} s)` : ''}` +
      `, early ${count('early')}, missed ${count('missed')}`
  )
  for (const c of r.scored) {
    console.log(
      `    ${clock(c.at)} slide ${c.slide + 1}${c.from === null ? '' : ` (from ${c.from + 1})`} ${c.verdict}` +
        `${c.by ? ` ${Math.round(c.by)} s` : ''}${c.why ? ` by ${c.why}` : ''}`
    )
  }
  if (r.flicks.length) console.log(`  seen once and passed: ${r.flicks.map((f) => `${clock(f.at)} slide ${f.slide + 1}`).join(', ')}`)
  // Still on a slide the stream was showing a moment ago is lateness, already counted; anything else it disproves.
  const trailing = (d) => r.seen.some((s) => s.slide === d.app && s.until < d.at + FRAME && s.until >= d.at - 90)
  const wrong = r.disagreements.filter((d) => d.app !== null && d.until - d.at >= FRAME && !trailing(d))
  if (wrong.length) {
    console.log(`  the app on a slide the stream disproves (${wrong.reduce((n, d) => n + d.until - d.at + 1, 0)} s):`)
    for (const d of wrong) console.log(`    ${clock(d.at)}-${clock(d.until)} stream ${d.truth + 1}, app ${d.app + 1}`)
  }
  if (r.unseen.length) {
    console.log(`  moves the stream cannot judge (no slide of it on air): ${r.unseen.map((m) => `${clock(m.at)} -> ${m.slide + 1} by ${m.why}`).join(', ')}`)
  }
}
