/**
 * How the app followed a sermon's deck against what the operator showed, and
 * every instance where it did not.
 *
 * The truth is deck-truth.mjs: sightings of the operator's slides in the
 * livestream, with gaps whenever the producer is on a camera and the screen
 * behind the pulpit cannot be read. Nothing is concluded from a gap, as in
 * deck-score.mjs:
 *
 * - A change from slide P to slide N happened between the last sighting of P
 *   and the first of N. The app is on time if it moved to N inside that
 *   window (two seconds' grace either side, the frames' spacing), early if it
 *   moved while P was still being seen, late by however long after N was
 *   first seen it moved, missed if it never went to N.
 * - Wrong: the screens (the app's program, as the follow log records it) on
 *   another slide of the deck while the stream showed N, and not merely still
 *   on the slide the stream showed a moment before (that is lateness).
 * - Flicker: the app leaving a slide within FLICKER seconds of putting it up.
 * - A slide seen in a single frame is an operator clicking past it, listed and
 *   not required.
 *
 * Each failure is listed with the words the app heard before it and the moves
 * around it, so its cause can be found in deck.ts.
 *
 * The stream's verses are scored apart, with --frames (deck-truth.mjs's
 * <truth>.frames.jsonl): the seconds a verse was up as scripture on the
 * stream, and what the app had up then — a verse too, a slide of the deck, or
 * nothing. Those seconds are not in the deck's truth at all, so an app that
 * never showed a verse over a sermon's slides would look best by `same`
 * alone; `verseSame` is what keeps a change to how long a verse stays up
 * honest.
 *
 *   node tests/asr/deck-ruler.mjs --truth <truth.json> --follow <follow.jsonl> --from <s> --until <s>
 *     [--clip <s the follow log's zero is in the video>] [--frames <frames.jsonl>] [--json <out.json>] [--quiet]
 */
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const truthFile = one('--truth')
const followFile = one('--follow')
const from = Number(one('--from') ?? 0)
const until = Number(one('--until') ?? Infinity)
const clip = Number(one('--clip') ?? 0)
const quiet = args.includes('--quiet')
if (!truthFile || !followFile) {
  console.error('usage: deck-ruler.mjs --truth <truth.json> --follow <follow.jsonl> --from <s> --until <s> [--clip <s>] [--json <out>] [--quiet]')
  process.exit(1)
}

const FRAME = 2
/** How far behind a move the screens' row of it can be: they are sampled once a second. */
const SAMPLED = 1.5
const HELD = 6
const FLICKER = 10
const WORDS_BEFORE = 25

const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const rows = readFileSync(followFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const startWall = rows.find((r) => r.k === 'start')?.wall ?? null
/** Seconds of the video a row happened at: by the fake wall clock when the row has it, which is when it happened. */
const when = (r) => clip + (startWall !== null && typeof r.wall === 'number' ? (r.wall - startWall) / 1000 : r.at / 1000)
const deckName = truth.deck
// On the director's own clock, as the screens' rows are, so that a move and the screens taking it agree.
const moves = rows.filter((r) => r.k === 'deck').map((r) => ({ at: clip + r.at / 1000, slide: r.slide, why: r.why }))
const program = rows
  .filter((r) => r.k === 'program')
  .map((r) => ({ at: clip + r.at / 1000, type: r.type, slide: r.type === 'slide' && r.name === deckName ? r.slide : null, other: r.type === 'slide' && r.name !== deckName ? r.name : r.type === 'scripture' ? r.ref : null }))
const lines = rows.filter((r) => r.k === 'line').map((r) => ({ at: when(r), id: r.id, final: r.final, text: r.text }))
const operatorAt = rows.filter((r) => r.k === 'operator').map((r) => clip + r.at / 1000)

/** The slide of the deck the app had on the screens at a moment, or null. */
const appAt = (t) => program.findLast((p) => p.at <= t)?.slide ?? null
const upAt = (t) => program.findLast((p) => p.at <= t) ?? null

const seen = truth.screens.filter((s) => s.until >= from && s.at <= until).sort((a, b) => a.at - b.at)

// Each change the operator made and held.
const held = []
for (const s of seen) {
  const last = held.at(-1)
  if (last && last.slide === s.slide) {
    last.until = s.until
    last.sightings += 1
    last.frames += s.frames ?? 1
  } else held.push({ slide: s.slide, at: s.at, until: s.until, sightings: 1, frames: s.frames ?? 1 })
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

/*
 * Already there when the stream changed: on time if the app got there inside
 * the window, early by however long before it — the move that put it there,
 * however long ago. Not there yet: late by the first move to it after, or
 * missed if none came while the slide was still being shown.
 */
const scored = changes.map((c) => {
  if (appAt(c.at) === c.slide) {
    const put = moves.findLast((m) => m.at <= c.at)
    if (!put || put.slide !== c.slide) {
      // The screens took it some other way: the operator's own start.
      return { ...c, verdict: 'on time', by: 0, why: operatorAt.some((t) => t <= c.at) ? 'operator' : 'other' }
    }
    if (c.after !== null && put.at < c.after - FRAME) return { ...c, verdict: 'early', by: c.after - put.at, why: put.why, moveAt: put.at }
    return { ...c, verdict: 'on time', by: 0, why: put.why, moveAt: put.at }
  }
  /*
   * The screens' rows are written once a second, so a move in the second
   * before the change can still be on its way to them: 12 Apr's eleventh
   * slide was moved to at the very second the stream showed it, its row a
   * second later, and was scored missed.
   */
  const reached = moves.find((m) => m.slide === c.slide && m.at > c.at - SAMPLED && m.at <= c.until + 60)
  if (!reached) return { ...c, verdict: 'missed' }
  const late = reached.at - c.at
  return late <= FRAME
    ? { ...c, verdict: 'on time', by: 0, why: reached.why, moveAt: reached.at }
    : { ...c, verdict: 'late', by: late, why: reached.why, moveAt: reached.at }
})

// Seconds the stream showed the deck, and what the app had up.
let watched = 0
let same = 0
const disagreements = []
for (const s of seen) {
  for (let t = Math.max(s.at, from); t <= Math.min(s.until + FRAME, until); t += 1) {
    watched += 1
    const app = appAt(t)
    if (app === s.slide) {
      same += 1
      continue
    }
    const last = disagreements.at(-1)
    if (last && last.truth === s.slide && last.app === app && t - last.until <= 1) last.until = t
    else disagreements.push({ at: t, until: t, truth: s.slide, app, up: upAt(t) })
  }
}
// The stream's verses (see the header): each frame two seconds, by what the app had up.
const framesFile = one('--frames')
const verse = { watched: 0, same: 0, right: 0, onDeck: 0, none: 0 }
/*
 * The book and chapter of a lower third's label, "ROMANS 8:10-11 (NKJV)", and
 * of the app's reference, "Romans 8:10": the number of the book, its first
 * four letters, the chapter.
 */
const bookChapter = (text) => {
  const m = /\b([1-3]\s?)?([A-Za-z]{3,})\.?\s+(\d{1,3}):\d/.exec(text ?? '')
  return m ? `${(m[1] ?? '').trim()}${m[2].slice(0, 4).toLowerCase()} ${Number(m[3])}` : null
}
if (framesFile) {
  const frames = readFileSync(framesFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  for (const f of frames) {
    if (!f.scripture || f.at < from || f.at > until) continue
    verse.watched += FRAME
    const up = upAt(f.at)
    if (up?.type === 'scripture') {
      verse.same += FRAME
      const label = f.text.split(' / ').map(bookChapter).find(Boolean)
      if (label && label === bookChapter(up.other)) verse.right += FRAME
    } else if (up?.slide !== null && up?.slide !== undefined) verse.onDeck += FRAME
    else if (!up || !up.type || up.type === 'none') verse.none += FRAME
  }
}

// Still on the slide the stream showed a moment ago is lateness, already counted; anything else it disproves.
const trailing = (d) => seen.some((s) => s.slide === d.app && s.until < d.at + FRAME && s.until >= d.at - 120)
const wrong = disagreements.filter((d) => d.app !== null && d.until - d.at >= FRAME && !trailing(d))
const notUp = disagreements.filter((d) => d.app === null && d.until - d.at >= FRAME)

// Moves undone within FLICKER seconds.
const inWindow = moves.filter((m) => m.at >= from - 5 && m.at <= until)
const flickers = []
for (let i = 0; i + 1 < inWindow.length; i += 1) {
  const m = inWindow[i]
  const next = inWindow[i + 1]
  if (next.at - m.at <= FLICKER) flickers.push({ at: m.at, slide: m.slide, why: m.why, then: next.slide, after: next.at - m.at, thenWhy: next.why })
}

/* ------------------------------------------------------------ the report */

const clock = (s) => {
  const t = Math.round(s)
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}
/** The words heard before a moment: each paragraph as it last stood by then. */
const heardBefore = (t, span = WORDS_BEFORE) => {
  const byId = new Map()
  for (const l of lines) if (l.at <= t && l.at >= t - span) byId.set(l.id, l)
  return [...byId.values()].map((l) => `[${clock(l.at)}${l.final ? '' : '~'}] ${l.text.slice(-220)}`)
}
const movesNear = (t, span = 40) => moves.filter((m) => Math.abs(m.at - t) <= span).map((m) => `${clock(m.at)} ->${m.slide + 1} ${m.why}`)
const truthNear = (t, span = 90) =>
  seen.filter((s) => s.until >= t - span && s.at <= t + span).map((s) => `${clock(s.at)}-${clock(s.until)} slide ${s.slide + 1}${s.by === 'partial' ? '?' : ''}`)

const count = (v) => scored.filter((c) => c.verdict === v).length
const lates = scored.filter((c) => c.verdict === 'late').map((c) => c.by).sort((a, b) => a - b)
const median = (xs) => (xs.length ? xs[(xs.length - 1) >> 1] : null)
const summary = {
  deck: deckName,
  slides: truth.slides,
  window: [from, until],
  changes: scored.length,
  onTime: count('on time'),
  late: count('late'),
  lateMedian: median(lates),
  lateMax: lates.at(-1) ?? null,
  early: count('early'),
  missed: count('missed'),
  wrongSeconds: wrong.reduce((n, d) => n + d.until - d.at + 1, 0),
  wrong: wrong.length,
  flicker: flickers.length,
  moves: inWindow.length,
  watched,
  same,
  passedOnce: flicks.length,
  ...(framesFile ? { verseWatched: verse.watched, verseSame: verse.same, verseRight: verse.right, verseOnDeck: verse.onDeck, verseNone: verse.none } : {})
}

const failures = []
for (const c of scored) {
  if (c.verdict === 'on time') continue
  const t = c.verdict === 'missed' ? c.at : c.verdict === 'early' ? c.moveAt : c.verdict === 'late' ? c.moveAt : c.at
  failures.push({ kind: c.verdict, at: c.verdict === 'late' ? c.at : t, slide: c.slide, from: c.from, by: c.by ?? null, why: c.why ?? null, window: [c.after, c.at] })
}
for (const d of wrong) failures.push({ kind: 'wrong', at: d.at, until: d.until, slide: d.truth, app: d.app })
for (const f of flickers) failures.push({ kind: 'flicker', at: f.at, slide: f.slide, then: f.then, after: f.after, why: f.why, thenWhy: f.thenWhy })
failures.sort((a, b) => a.at - b.at)

if (!quiet) {
  console.log(`${deckName} (${truth.slides} slides), ${clock(from)}-${clock(until)}: ${summary.moves} moves by the app`)
  console.log(
    `  changes held on the screens: ${summary.changes}; on time ${summary.onTime}, late ${summary.late}` +
      `${lates.length ? ` (median ${Math.round(summary.lateMedian)} s, max ${Math.round(summary.lateMax)} s)` : ''}` +
      `, early ${summary.early}, missed ${summary.missed}; wrong ${summary.wrong} (${summary.wrongSeconds} s); flicker ${summary.flicker}`
  )
  console.log(`  seconds the stream showed the deck: ${watched}, the app on the same slide ${Math.round((100 * same) / Math.max(1, watched))}%`)
  if (framesFile) {
    console.log(
      `  seconds the stream showed a verse: ${verse.watched}; the app had a verse up ${verse.same} (${verse.right} of the same chapter), a slide of the deck ${verse.onDeck}, nothing ${verse.none}`
    )
  }
  for (const c of scored) {
    console.log(`    ${clock(c.at)} slide ${c.slide + 1}${c.from === null ? '' : ` (from ${c.from + 1})`} ${c.verdict}${c.by ? ` ${Math.round(c.by)} s` : ''}${c.why ? ` by ${c.why}` : ''}`)
  }
  if (flicks.length) console.log(`  seen once and passed: ${flicks.map((f) => `${clock(f.at)} slide ${f.slide + 1}`).join(', ')}`)
  for (const f of failures) {
    const head =
      f.kind === 'wrong'
        ? `WRONG ${clock(f.at)}-${clock(f.until)}: stream slide ${f.slide + 1}, app slide ${f.app + 1}`
        : f.kind === 'flicker'
          ? `FLICKER ${clock(f.at)}: ->${f.slide + 1} (${f.why}) then ->${f.then + 1} (${f.thenWhy}) ${Math.round(f.after)} s later`
          : `${f.kind.toUpperCase()} ${clock(f.at)}: slide ${f.slide + 1}${f.from === null ? '' : ` from ${f.from + 1}`}${f.by ? ` by ${Math.round(f.by)} s` : ''}${f.why ? ` (${f.why})` : ''}; window ${f.window[0] === null ? '-' : clock(f.window[0])}..${clock(f.window[1])}`
    console.log(`\n  ${head}`)
    console.log(`    stream: ${truthNear(f.at).join('; ')}`)
    console.log(`    app: ${movesNear(f.at).join('; ') || '(no moves)'}`)
    for (const l of heardBefore(f.kind === 'late' ? f.at + f.by : f.at)) console.log(`      ${l}`)
  }
}
const json = one('--json')
if (json) writeFileSync(json, JSON.stringify({ summary, scored, failures }, null, 1))
console.log(`SUMMARY ${JSON.stringify(summary)}`)
