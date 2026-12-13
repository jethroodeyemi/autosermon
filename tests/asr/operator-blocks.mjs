/**
 * The operator's screens as blocks, for reading a service by eye: each run of
 * one library item (a song, a deck), each scripture passage, and the runs of
 * other text (announcement slides, lower thirds) without their words, which
 * hold the church's private details.
 *
 *   node tests/asr/operator-blocks.mjs <video id> [--gap 20]
 */
import { existsSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2).filter((a) => a !== '--')
const id = args.find((a) => !a.startsWith('--'))
const GAP = args.includes('--gap') ? Number(args[args.indexOf('--gap') + 1]) : 20
const op = JSON.parse(readFileSync(`.cache/corpus/operator/${id}.json`, 'utf8'))
const scriptureFile = `.cache/corpus/scripture/${id}.json`
const passages = existsSync(scriptureFile) ? JSON.parse(readFileSync(scriptureFile, 'utf8')).passages.filter((p) => p.ref) : []
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

const marks = [
  ...op.segments.map((s) => ({ from: s.from, to: s.to, what: s.itemId ? `item: ${s.name}` : 'text slides' })),
  ...passages.map((p) => ({ from: p.from, to: p.to, what: `scripture: ${p.ref}` }))
]
  // A scripture passage stands in for the text slide it was read from.
  .filter((m, _, all) => m.what !== 'text slides' || !passages.some((p) => p.from < m.to && p.to > m.from))
  .sort((a, b) => a.from - b.from)
const blocks = []
for (const m of marks) {
  const last = blocks[blocks.length - 1]
  if (last && last.what === m.what && m.from - last.to <= GAP) {
    last.to = Math.max(last.to, m.to)
    last.n += 1
    continue
  }
  blocks.push({ ...m, n: 1 })
}
for (const b of blocks) {
  if (b.what === 'text slides' && b.to - b.from < 3) continue
  console.log(`${clock(b.from).padStart(6)}-${clock(b.to).padEnd(6)} ${b.what}${b.n > 1 ? ` (${b.n})` : ''}`)
}
