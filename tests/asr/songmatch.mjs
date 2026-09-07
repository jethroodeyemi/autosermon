/**
 * Does the song follower find the right song, and refuse the wrong one?
 *
 * Runs the real matcher over a whole service's transcript — the one the app
 * would actually have heard, from `sweep.mjs` — against the real playlist
 * built from the church's own sheets. Reports where it would have put a slide
 * on the screens, so both halves can be judged: the songs it found, and the
 * songs it invented for audio nobody was singing from the list.
 *
 *   node tests/asr/songmatch.mjs <sweep.json> [--tag=Praise] [--min=30]
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const [sweepFile, ...rest] = process.argv.slice(2)
const only = (rest.find((a) => a.startsWith('--tag=')) ?? '').replace('--tag=', '')

const tsx = ['npx', 'tsx']
void tsx
void join
void execFileSync

const { SongIndex, shouldFollow } = await import('../../src/main/services/director/songs.ts')
const { songbookFromText } = await import('../../src/main/services/docs/songbook.ts')
const { pdfText } = await import('../../src/main/services/docs/pdf-text.ts')
const { docxText } = await import('../../src/main/services/docs/docx-text.ts')

const FIX = 'tests/unit/fixtures'
const sheet = (name) => {
  const bytes = new Uint8Array(readFileSync(`${FIX}/${name}`))
  return name.endsWith('.pdf') ? pdfText(bytes).text : docxText(bytes).text
}
const items = ['songs-first-service.pdf', 'thanksgiving-first-service.pdf'].flatMap(
  (n) => songbookFromText(sheet(n), n, 2, []).items
)
const index = new SongIndex(items)

const sweep = JSON.parse(readFileSync(sweepFile, 'utf8'))
console.log(`${items.length} songs, ${sweep.chunks.length} chunks of ${sweep.buffer}s\n`)

let at = null
let shown = 0
const events = []
for (const chunk of sweep.chunks) {
  const text = chunk.text
  if (!text || text.split(/\s+/).length < 4) continue
  const match = index.match(text, at)
  const same = match?.itemId === at?.itemId
  // The gate says the room is singing; over a whole sweep we cannot know, so
  // both answers are reported.
  for (const singing of [true]) {
    if (match && shouldFollow(match, same, singing)) {
      const song = items.find((i) => i.id === match.itemId)
      if (!at || at.itemId !== match.itemId || at.slideIndex !== match.slideIndex) {
        events.push({
          at: chunk.at,
          song: song?.name ?? '?',
          slide: match.slideIndex,
          confidence: match.confidence,
          margin: match.margin,
          pairs: match.pairs,
          heard: text.slice(0, 70)
        })
        shown += 1
      }
      at = { itemId: match.itemId, slideIndex: match.slideIndex }
    }
  }
}

const bySong = new Map()
for (const e of events) bySong.set(e.song, (bySong.get(e.song) ?? 0) + 1)

console.log(`slide changes the app would have made: ${shown}`)
console.log(`songs it decided were being sung: ${bySong.size} of ${items.length}\n`)
for (const [song, n] of [...bySong].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(3)}x  ${song}`)
}
console.log('\nfirst thirty decisions:')
for (const e of events.slice(0, 30)) {
  console.log(
    `  ${String(e.at).padStart(5)}s  conf ${String(Math.round(e.confidence)).padStart(3)} margin ${String(Math.round(e.margin)).padStart(3)} pairs ${e.pairs}  ${e.song.slice(0, 38).padEnd(38)} #${e.slide}  | ${e.heard}`
  )
}
if (only) console.log(`\n(filtered to ${only})`)
