/**
 * Whether the app kept its place in the service, and whether the service kept
 * to its sheet.
 *
 * Those are two different questions and only the first is about the app, so
 * they are asked separately. The church's printed order of service is what the
 * app is handed and is the ground truth for what runs and in what order; the
 * recogniser's segmentation is the ground truth for what was being said. They
 * do not have to agree — a service overruns, a testimony runs long, the
 * birthdays move — and an app that follows its sheet faithfully through a
 * morning that wandered from it must not be marked wrong for the wandering.
 *
 *   followed its sheet     the app's row against the row its own sheet says is
 *                          due. Nothing else is involved. This one is the app's.
 *
 *   sheet fits the morning  the printed row against what was actually being
 *                          done. A fact about the morning, and the size of the
 *                          problem that detection has to solve.
 *
 *   doing the right thing   whether the app was following songs while people
 *                           sang and listening for scripture while they spoke,
 *                           however the rows were named. What a congregation
 *                           actually sees, and bounded above by the other two.
 *
 * Scored second by second rather than transition by transition, because what
 * matters is how long the app was wrong, not how many times.
 *
 *   node tests/asr/segments.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const dir = '.cache/runs'
const files = readdirSync(dir)
  .filter((f) => /^suite-s\d+\.json$/.test(f))
  .sort()
if (!files.length) {
  console.log('no service reports yet')
  process.exit(0)
}

const SINGS = new Set(['praise', 'thanksgiving'])
const SPEAKS = new Set(['word', 'prayer', 'reading', 'communion', 'testimony'])
/** What the app should be doing during a part of this kind. */
const doing = (kind) => (SINGS.has(kind) ? 'follow songs' : SPEAKS.has(kind) ? 'listen' : 'keep time')

/** What the recogniser says was happening, run by run. */
const heardRuns = (truth) =>
  truth.segments.filter((s, i, all) => i === 0 || s.kind !== all[i - 1].kind || s.at - all[i - 1].at > 600)

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%`.padStart(4) : '   —')

/** The last entry at or before `when`, from a list in time order. */
const asOf = (list, when) => {
  let seen = null
  for (const item of list) if (item.at <= when) seen = item
  return seen
}

const rows = []
for (const f of files) {
  const svc = f.replace('suite-', '').replace('.json', '')
  const truthFile = `${dir}/truth-${svc}.json`
  if (!existsSync(truthFile)) continue
  const run = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))
  const truth = JSON.parse(readFileSync(truthFile, 'utf8'))

  const sheet = (run.report?.sheetRows ?? []).filter((r) => r && typeof r === 'object')
  const entered = run.segments ?? []
  /*
   * What was actually running: the church's own boundaries where somebody
   * wrote them down, and the recogniser's otherwise.
   *
   * The recogniser is asked five minutes at a time and is sometimes wrong
   * about which part of the service it is in — it once read a passing mention
   * of birthdays as the family specials, an hour after they happened. That is
   * a fine way to find songs and scripture and a poor way to judge whether the
   * app knew where it was, so a hand-timed service is judged against the hand.
   */
  const timed = (run.report?.blocks ?? []).filter((b) => b && typeof b === 'object')
  const said = timed.length ? timed : heardRuns(truth)
  if (!sheet.length || !entered.length || !said.length) continue

  const end = Math.min(truth.duration, entered[entered.length - 1].at + 300)
  let onSheet = 0
  let sheetFits = 0
  let doingRight = 0
  let ticks = 0
  const confusion = new Map()

  for (let when = 0; when < end; when += 5) {
    const due = asOf(sheet, when)
    const app = asOf(entered, when)
    const real = asOf(said, when)
    if (!due || !app || !real) continue
    ticks += 1

    // The app against its own sheet: did it know which row was due?
    if (app.name === due.name) onSheet += 1
    // The sheet against the morning: did the paper describe what was going on?
    if (doing(due.kind) === doing(real.kind)) sheetFits += 1
    // And what a congregation would have seen it do.
    if (doing(app.kind) === doing(real.kind)) doingRight += 1
    else {
      const key = `${doing(real.kind)} wanted, ${doing(app.kind)} instead`
      confusion.set(key, (confusion.get(key) ?? 0) + 1)
    }
  }

  rows.push({
    svc,
    sheetName: run.report?.sheet ?? '?',
    printed: sheet.length,
    entered: entered.length,
    onSheet,
    sheetFits,
    doingRight,
    ticks,
    drift: run.report?.driftSeconds ?? 0,
    byHand: timed.length > 0,
    worst: [...confusion.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
  })
}

console.log('svc   sheet          rows entered  followed sheet  doing right  sheet fits morning  truth')
for (const r of rows) {
  console.log(
    `${r.svc.padEnd(5)} ${r.sheetName.padEnd(13)} ${String(r.printed).padStart(4)} ${String(r.entered).padStart(7)}  ` +
      `${pct(r.onSheet, r.ticks)}            ${pct(r.doingRight, r.ticks)}         ${pct(r.sheetFits, r.ticks)}` +
      `        ${r.byHand ? 'by hand' : 'inferred'}`
  )
}

const over = (list, k) => list.reduce((a, r) => a + r[k], 0)
const sum = (k) => over(rows, k)
const hand = rows.filter((r) => r.byHand)
const guessed = rows.filter((r) => !r.byHand)

console.log('\n=== over every service run ===')
console.log(`followed its own order of service : ${pct(sum('onSheet'), sum('ticks'))}   <- the app's own`)

/*
 * The next two are only as good as what "was happening" was taken from, and
 * the recogniser is not good at it.
 *
 * Asked five minutes at a time, it cut one continuous thirty-minute sermon
 * into six pieces — a welcome, a prayer, a worship, the word, a testimony and
 * another prayer — of which one was the sermon. Scored against that, the
 * church's own printed sheet fitted its own morning 65% of the time; scored
 * against the boundaries the church wrote down for the same recording, 93%.
 * The sheet did not change. So the two are reported apart, and the inferred
 * one is a floor rather than a measurement.
 */
if (hand.length) {
  console.log('\n  against the boundaries the church timed by hand:')
  console.log(`    doing the right thing at the time : ${pct(over(hand, 'doingRight'), over(hand, 'ticks'))}`)
  console.log(`    the sheet fitted the morning      : ${pct(over(hand, 'sheetFits'), over(hand, 'ticks'))}`)
  console.log(`    services                          : ${hand.map((r) => r.svc).join(', ')}`)
}
if (guessed.length) {
  console.log('\n  against what the recogniser inferred (a floor, not a measurement):')
  console.log(`    doing the right thing at the time : ${pct(over(guessed, 'doingRight'), over(guessed, 'ticks'))}`)
  console.log(`    the sheet fitted the morning      : ${pct(over(guessed, 'sheetFits'), over(guessed, 'ticks'))}`)
}
const late = rows.filter((r) => r.drift)
if (late.length) console.log(`replays that fell behind          : ${late.map((r) => `${r.svc} ${r.drift}s`).join(', ')}`)

console.log('\n=== when it was doing the wrong thing ===')
const all = new Map()
for (const r of rows) for (const [key, n] of r.worst) all.set(key, (all.get(key) ?? 0) + n)
for (const [key, n] of [...all.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ${String(n * 5).padStart(6)}s  ${key}`)
}
