/**
 * How much of a service the app spent believing it was in the right part.
 *
 * Everything else scored here asks what reached the screens. This asks the
 * question underneath it: the director follows the order of service, and if it
 * believes the sermon is still the praise then songs are hunted through
 * preaching and nothing listens for scripture. A song that never went up may
 * only mean the choir was not recognised; a service tracked to the wrong part
 * means nothing was ever going to work.
 *
 * Scored second by second rather than transition by transition, because what
 * matters to a congregation is how long the app was wrong, not how many times.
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

/**
 * The running order the harness built, the same way the suite builds it.
 *
 * Consecutive reports of one kind are one part; the ground truth is taken five
 * minutes at a time and says what was running at the top of each chunk.
 */
const partsOf = (truth, speed) => {
  const raw = truth.segments.filter(
    (s, i, all) => i === 0 || s.kind !== all[i - 1].kind || s.at - all[i - 1].at > 600
  )
  /*
   * And two parts a printed sheet cannot tell apart are one part.
   *
   * The same merge the suite makes when it builds the running order: a
   * session's start is written "HH:MM", so anything closer than a printed
   * minute cannot be given a time of its own. Scoring against the unmerged
   * list marks the app wrong for items it was never given.
   */
  const minute = (at) => Math.round(at / speed / 60)
  return raw.filter((p, i) => i === 0 || minute(p.at) > minute(raw[i - 1].at))
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%`.padStart(4) : '   —')

const rows = []
for (const f of files) {
  const svc = f.replace('suite-', '').replace('.json', '')
  const truthFile = `${dir}/truth-${svc}.json`
  if (!existsSync(truthFile)) continue
  const run = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))
  const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
  const speed = run.report?.speed ?? 3
  const parts = partsOf(truth, speed)
  const entered = run.segments ?? []
  if (!parts.length || !entered.length) continue

  /*
   * Two parts a sheet cannot tell apart.
   *
   * A session's start is written "HH:MM", so at three times speed anything the
   * ground truth put less than about ninety seconds apart lands on the same
   * printed minute. The app is then being asked to enter two items at one time,
   * which no clock can do — counted separately, because it is the harness's
   * fault and not the app's.
   */
  const minuteOf = (at) => Math.round(at / speed / 60)
  let collided = 0
  for (let i = 1; i < parts.length; i += 1) if (minuteOf(parts[i].at) === minuteOf(parts[i - 1].at)) collided += 1

  /** What part the service was actually in, at a second of the recording. */
  const truthAt = (at) => {
    let found = -1
    for (let i = 0; i < parts.length; i += 1) if (parts[i].at <= at) found = i
    return found
  }
  /** What part the app believed it was in, at the same second. */
  const appAt = (at) => {
    let seen = null
    for (const s of entered) if (s.at <= at) seen = s
    return seen
  }

  const end = Math.min(truth.duration, entered[entered.length - 1].at + 300)
  let right = 0
  let wrong = 0
  let unstarted = 0
  const confusion = new Map()
  for (let at = 0; at < end; at += 5) {
    const want = parts[truthAt(at)]
    const got = appAt(at)
    if (!want) continue
    if (!got) {
      unstarted += 1
      continue
    }
    if (got.kind === want.kind) right += 1
    else {
      wrong += 1
      const key = `${want.kind} read as ${got.kind}`
      confusion.set(key, (confusion.get(key) ?? 0) + 1)
    }
  }

  /* How late the app was to each part it did reach, in service seconds. */
  const lags = []
  for (const part of parts) {
    const hit = entered.find((s) => s.kind === part.kind && s.at >= part.at - 120)
    if (hit) lags.push(hit.at - part.at)
  }
  lags.sort((a, b) => a - b)

  rows.push({
    svc,
    parts: parts.length,
    collided,
    reached: entered.length,
    right,
    wrong,
    unstarted,
    median: lags.length ? lags[Math.floor(lags.length / 2)] : null,
    worst: [...confusion.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
  })
}

console.log('svc   parts  same-minute  entered   time in the right part   median lag')
for (const r of rows) {
  const total = r.right + r.wrong + r.unstarted
  console.log(
    `${r.svc.padEnd(5)} ${String(r.parts).padStart(5)} ${String(r.collided).padStart(12)} ` +
      `${String(r.reached).padStart(8)}   ${pct(r.right, total)} ${String('(' + r.wrong * 5 + 's wrong)').padStart(14)}   ` +
      (r.median === null ? '   —' : `${String(r.median).padStart(5)}s`)
  )
}

const sum = (k) => rows.reduce((a, r) => a + r[k], 0)
const total = sum('right') + sum('wrong') + sum('unstarted')
console.log('\n=== over every service run ===')
console.log(`parts in the running orders : ${sum('parts')}  (${sum('collided')} share a printed minute)`)
console.log(`time in the right part      : ${pct(sum('right'), total)}`)
console.log(`time in the wrong part      : ${pct(sum('wrong'), total)}`)
console.log(`time before the first part  : ${pct(sum('unstarted'), total)}`)

console.log('\n=== what it was mistaken for ===')
const all = new Map()
for (const r of rows) for (const [key, n] of r.worst) all.set(key, (all.get(key) ?? 0) + n)
for (const [key, n] of [...all.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
  console.log(`  ${String(n * 5).padStart(6)}s  ${key}`)
}
