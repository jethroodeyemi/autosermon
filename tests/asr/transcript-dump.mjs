/**
 * A service's settled transcript, half a minute to a line, with how much of
 * each half minute the voice gate called sung: what a person reads to mark
 * where each part of the service began.
 *
 *   node tests/asr/transcript-dump.mjs <engine.jsonl> [--every 30]
 *
 * Each line: `mm:ss  sung%  text`.
 */
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const file = args.find((a) => !a.startsWith('--'))
const everyAt = args.indexOf('--every')
const EVERY = everyAt >= 0 ? Number(args[everyAt + 1]) : 30
if (!file) {
  console.error('usage: transcript-dump.mjs <engine.jsonl> [--every 30]')
  process.exit(1)
}
const rows = readFileSync(file, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l))
const buckets = new Map()
const bucket = (t) => {
  const k = Math.floor(t / EVERY)
  if (!buckets.has(k)) buckets.set(k, { voiced: 0, gated: 0, text: [] })
  return buckets.get(k)
}
for (const r of rows) {
  if (r.k === 'gate') {
    const b = bucket(r.at)
    b.gated += 1
    if (r.reason === 'voiced') b.voiced += 1
  } else if (r.k === 'settled' && r.text?.trim()) bucket(r.from).text.push(r.text.trim())
}
const clock = (s) => `${String(Math.floor(s / 60)).padStart(3, ' ')}:${String(Math.floor(s % 60)).padStart(2, '0')}`
for (const k of [...buckets.keys()].sort((a, b) => a - b)) {
  const b = buckets.get(k)
  const sung = b.gated ? Math.round((100 * b.voiced) / b.gated) : 0
  console.log(`${clock(k * EVERY)}  ${String(sung).padStart(3)}%  ${b.text.join(' ')}`)
}
