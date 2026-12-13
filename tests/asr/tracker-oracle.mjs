/**
 * The line tracker on perfect words: every truth line's own words, sung at
 * the song's pace from the second the line began, reaching the tracker DELAY
 * seconds after each was sung. What it does here is what the policy does with
 * nothing misheard; what it does on the real words, less this, is the
 * recogniser's share.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/tracker-oracle.mjs -- <truth.json> <shows.jsonl> [--delay 1.8] [--drop 0]
 *
 * --drop: the share of words never heard, dropped at random (fixed seed).
 */
import { readFileSync, writeFileSync } from 'node:fs'

const { SongTracker } = await import('../../src/main/services/director/song-tracker.ts')
const { lyricKeys } = await import('../../src/main/services/director/songs.ts')

const args = process.argv.slice(2).filter((a) => a !== '--')
const opt = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? Number(args[at + 1]) : fallback
}
const [truthFile, outFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const DELAY = opt('delay', 1.8)
const DROP = opt('drop', 0)
const TICK = 0.25

const truth = JSON.parse(readFileSync(truthFile, 'utf8'))
const items = new Map(
  JSON.parse(readFileSync('.cache/profiles/dev/library/items.json', 'utf8'))
    .records.filter((r) => r.kind === 'song')
    .map((r) => [r.id, r])
)
let seed = 12345
const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)

const out = []
for (const song of truth.songs) {
  const item = items.get(song.itemId)
  const lines = song.lines
  if (!item || lines.length < 2) continue
  // Each line's words, from its start at the song's pace, up to the next line's start.
  const words = []
  lines.forEach((l, i) => {
    const text = item.slides[l.slide].layers.filter((x) => x.kind === 'text').map((x) => x.text).join('\n').split('\n').map((x) => x.trim()).filter((x) => x && !/^\(.*\)$/.test(x))[l.line] ?? ''
    const keys = lyricKeys(text)
    const end = lines[i + 1]?.from ?? l.to + 2
    const pace = Math.min(song.pace ?? 0.6, (end - l.from) / Math.max(1, keys.length))
    keys.forEach((key, k) => {
      if (random() < DROP) return
      words.push({ key, at: l.from + k * pace })
    })
  })
  const first = lines[0]
  const tracker = new SongTracker(song.itemId, item.slides, first.slide)
  let shown = first.slide
  out.push({ at: first.from, k: 'show', itemId: song.itemId, name: song.name, slide: shown })
  let next = 0
  const end = lines[lines.length - 1].to + 5
  for (let t = first.from; t < end; t += TICK) {
    const arrived = []
    while (next < words.length && words[next].at + DELAY <= t) arrived.push(words[next++])
    if (arrived.length) tracker.settle(arrived)
    const to = tracker.target(t, true, shown)
    if (to !== null && to !== shown) {
      shown = to
      out.push({ at: Math.round(t * 100) / 100, k: 'show', itemId: song.itemId, name: song.name, slide: shown })
    }
  }
  out.push({ at: end, k: 'clear' })
}
writeFileSync(outFile, `${out.map((r) => JSON.stringify(r)).join('\n')}\n`)
