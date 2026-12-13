/**
 * The church operator's slides (operator-timeline.mjs) as a shows file, so
 * the scorers can judge the human on the same ruler as the director.
 *
 * Each operator slide is matched by its words to a slide of the songs the
 * truth found (sung-lines.mjs): the library has the same song more than once
 * ("Fragrance of Worship" and "Fragrance to fire"), and the operator may have
 * run a set-list deck ("choir"), so the operator's own item is not the truth's.
 * Operator text that is no slide of those songs is a clear.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/operator-shows.mjs -- <operator.json> <truth.json> <out.jsonl>
 */
import { readFileSync, writeFileSync } from 'node:fs'

const { lyricKeys } = await import('../../src/main/services/director/songs.ts')
const { loadSongs } = await import('./sung-lines-lib.mjs')

const args = process.argv.slice(2).filter((a) => a !== '--')
const [operatorFile, truthFile, outFile] = args
if (!operatorFile || !truthFile || !outFile) {
  console.error('usage: operator-shows.mjs <operator.json> <truth.json> <out.jsonl>')
  process.exit(1)
}
const operator = JSON.parse(readFileSync(operatorFile, 'utf8'))
const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const library = new Map(loadSongs(truth.library).map((s) => [s.id, s]))
const slides = []
for (const song of truth.songs) {
  const lib = library.get(song.itemId)
  if (!lib) continue
  for (let s = 0; s < lib.slides; s += 1) {
    const keys = lib.lines.filter((l) => l.slide === s).flatMap((l) => l.keys)
    if (keys.length) slides.push({ itemId: song.itemId, name: song.name, slide: s, keys: new Set(keys) })
  }
}
const match = (text) => {
  const mine = new Set(lyricKeys(text))
  if (mine.size < 2) return null
  let best = null
  let bestScore = 0
  for (const s of slides) {
    let n = 0
    for (const k of mine) if (s.keys.has(k)) n += 1
    const score = n / Math.max(mine.size, s.keys.size)
    if (score > bestScore) {
      best = s
      bestScore = score
    }
  }
  return bestScore >= 0.6 ? best : null
}

const out = []
let up = null
for (const seg of operator.segments) {
  const m = match(seg.text)
  const key = m ? `${m.itemId}#${m.slide}` : null
  if (key === up) continue
  if (m) out.push({ at: seg.from, k: 'show', itemId: m.itemId, name: m.name, slide: m.slide })
  else out.push({ at: seg.from, k: 'clear' })
  up = key
}
// A segment's end with nothing after it is a clear too.
for (let i = 0; i < operator.segments.length; i += 1) {
  const seg = operator.segments[i]
  const next = operator.segments[i + 1]
  if (!next || next.from - seg.to > 1) out.push({ at: seg.to, k: 'clear' })
}
out.sort((a, b) => a.at - b.at || (a.k === 'clear' ? -1 : 1))
writeFileSync(outFile, `${out.map((r) => JSON.stringify(r)).join('\n')}\n`)
console.error(`${out.filter((r) => r.k === 'show').length} operator shows of the truth's songs`)
