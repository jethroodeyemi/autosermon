/**
 * What outside the deck follower kept it from the screens in a replay: every
 * verse Auto live put up, how long the screens then turned the deck's moves
 * down, and which of the operator's changes fell inside that time.
 *
 *   node tests/asr/deck-gates.mjs --follow <follow.jsonl> --truth <truth.json> [--clip <s>] [--from <s>] [--until <s>]
 */
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const clip = Number(one('--clip') ?? 0)
const from = Number(one('--from') ?? 0)
const until = Number(one('--until') ?? Infinity)
const rows = readFileSync(one('--follow'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const truth = JSON.parse(readFileSync(one('--truth'), 'utf8'))
const at = (r) => clip + r.at / 1000
const clock = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`

const inside = rows.filter((r) => at(r) >= from && at(r) <= until)
const live = inside.filter((r) => r.k === 'verse-live' && r.shown !== false)
const refused = inside.filter((r) => r.k === 'refused' && String(r.what).startsWith(truth.deck))
// Refusals a few seconds apart are one stretch of the screens being held.
const stretches = []
for (const r of refused) {
  const last = stretches.at(-1)
  if (last && at(r) - last.until <= 15) {
    last.until = at(r)
    last.count += 1
    last.wanted.add(String(r.what).split('#').pop())
  } else stretches.push({ at: at(r), until: at(r), count: 1, by: r.by, up: r.up, wanted: new Set([String(r.what).split('#').pop()]) })
}
const changes = []
let prev = null
for (const s of truth.screens.filter((x) => x.at >= from && x.at <= until)) {
  if (prev !== s.slide) changes.push({ at: s.at, slide: s.slide })
  prev = s.slide
}
console.log(`${truth.deck}: ${live.length} verses put up by Auto live, ${stretches.length} stretches of deck moves refused`)
for (const v of live) console.log(`  ${clock(at(v))} verse up: ${v.ref}`)
for (const s of stretches) {
  const during = changes.filter((c) => c.at >= s.at - 2 && c.at <= s.until + 2)
  console.log(
    `  ${clock(s.at)}-${clock(s.until)} refused ${s.count}x (wanted slide ${[...s.wanted].map((w) => Number(w) + 1).join(',')}; screens held by ${s.by}: ${s.up})` +
      (during.length ? `; operator changed to ${during.map((c) => `${c.slide + 1} at ${clock(c.at)}`).join(', ')} meanwhile` : '')
  )
}
