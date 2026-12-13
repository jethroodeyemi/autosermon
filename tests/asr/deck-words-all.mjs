/**
 * deck-words-ruler.mjs over every service with a words truth, as one table:
 * a deck-all.mjs run scored against the words instead of the operator.
 *
 *   node tests/asr/deck-words-all.mjs --tag <run tag> [--against <tag>] [--only id,id] [--detail]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const tag = one('--tag')
const against = one('--against')
const only = one('--only')?.split(',')
const detail = args.includes('--detail')
const ROOT = '.cache/campaign/deck'
const runs = JSON.parse(readFileSync(`${ROOT}/runs.json`, 'utf8')).filter((r) => (!only || only.includes(r.id)) && existsSync(`${ROOT}/${r.id}/words.json`))
const score = (id, t) => {
  if (!existsSync(`${ROOT}/${id}/follow-${t}.jsonl`)) return null
  const json = `${ROOT}/${id}/words-${t}.json`
  const r = spawnSync('node', ['tests/asr/deck-words-ruler.mjs', '--id', id, '--tag', t, '--json', json], { encoding: 'utf8' })
  if (r.status !== 0) {
    console.error(`${id}: ${r.stderr}`)
    return null
  }
  if (detail) console.log(r.stdout.split('\n').filter((l) => !l.startsWith('SUMMARY')).join('\n'))
  return JSON.parse(readFileSync(json, 'utf8')).summary
}
const keys = ['changes', 'onTime', 'late', 'early', 'missed', 'wrong', 'wrongSeconds', 'flicker', 'back', 'verseSeconds', 'noneSeconds', 'songSeconds']
const totals = (rows) => Object.fromEntries(keys.map((k) => [k, rows.reduce((n, s) => n + (s?.[k] ?? 0), 0)]))
const line = (s) =>
  s
    ? `changes ${String(s.changes).padStart(2)} | on time ${String(s.onTime).padStart(2)} late ${String(s.late).padStart(2)}${s.lateMedian !== undefined ? ` (med ${s.lateMedian === null ? '  -' : String(Math.round(s.lateMedian)).padStart(3)} s)` : ''} early ${String(s.early).padStart(2)} missed ${String(s.missed).padStart(2)} | wrong ${String(s.wrong).padStart(2)} (${String(s.wrongSeconds).padStart(3)} s) flicker ${String(s.flicker).padStart(2)} back ${String(s.back).padStart(2)} | off deck: verse ${s.verseSeconds} s, none ${s.noneSeconds} s, song ${s.songSeconds} s`
    : '(no run)'
const now = runs.map((r) => ({ id: r.id, s: score(r.id, tag) }))
const before = against ? new Map(runs.map((r) => [r.id, score(r.id, against)])) : null
console.log(`words ruler, tag ${tag}${against ? ` against ${against}` : ''}`)
for (const { id, s } of now) {
  console.log(`  ${id.padEnd(12)} ${line(s)}`)
  if (before) console.log(`  ${''.padEnd(12)} ${line(before.get(id))}  (${against})`)
}
const t = totals(now.map((x) => x.s))
console.log(`  TOTAL        ${line(t)}`)
if (before) console.log(`  BEFORE       ${line(totals([...before.values()]))}`)
writeFileSync(`${ROOT}/words-all-${tag}.json`, JSON.stringify(now, null, 1))
