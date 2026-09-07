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
  const said = heardRuns(truth)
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
    worst: [...confusion.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
  })
}

console.log('svc   sheet          rows entered  followed sheet  doing right  sheet fits morning')
for (const r of rows) {
  console.log(
    `${r.svc.padEnd(5)} ${r.sheetName.padEnd(13)} ${String(r.printed).padStart(4)} ${String(r.entered).padStart(7)}  ` +
      `${pct(r.onSheet, r.ticks)}            ${pct(r.doingRight, r.ticks)}         ${pct(r.sheetFits, r.ticks)}`
  )
}

const sum = (k) => rows.reduce((a, r) => a + r[k], 0)
console.log('\n=== over every service run ===')
console.log(`followed its own order of service : ${pct(sum('onSheet'), sum('ticks'))}`)
console.log(`doing the right thing at the time : ${pct(sum('doingRight'), sum('ticks'))}`)
console.log(`the sheet fitted the morning      : ${pct(sum('sheetFits'), sum('ticks'))}   <- the morning, not the app`)
const late = rows.filter((r) => r.drift)
if (late.length) console.log(`replays that fell behind          : ${late.map((r) => `${r.svc} ${r.drift}s`).join(', ')}`)

console.log('\n=== when it was doing the wrong thing ===')
const all = new Map()
for (const r of rows) for (const [key, n] of r.worst) all.set(key, (all.get(key) ?? 0) + n)
for (const [key, n] of [...all.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ${String(n * 5).padStart(6)}s  ${key}`)
}
