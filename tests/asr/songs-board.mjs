/**
 * The song scoreboard: score-lines.mjs summaries of one or more replay tags
 * (.cache/campaign/<id>/lines-<tag>.json, made by .cache/campaign/songs-pass.sh),
 * service by service and summed.
 *
 *   node tests/asr/songs-board.mjs <tag> [tag ...]
 */
import { existsSync, readFileSync } from 'node:fs'

const IDS = ['NkwBbg-vdII', 'cXdnX9QvV2M', 'cSYqHvw31VU', 'NCCVAG-9Se0', 'h3KwPzRu3pc', 'lOOIevPhEHc', 'QKMT4eZHqsw']
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-')
for (const tag of process.argv.slice(2)) {
  const sum = {}
  const rows = []
  for (const id of IDS) {
    const file = `.cache/campaign/${id}/lines-${tag}.json`
    if (!existsSync(file)) continue
    const s = JSON.parse(readFileSync(file, 'utf8')).summary
    rows.push(`  ${id.padEnd(12)} lines ${pct(s.ready, s.lines).padStart(4)} ready  changes ${pct(s.changesReady, s.changes).padStart(4)} ready, ${pct(s.changesLate, s.changes).padStart(4)} ≤2 s, ${pct(s.changesLate2, s.changes).padStart(4)} later, ${pct(s.changesMissed, s.changes).padStart(4)} missed  line up ${pct(s.right, s.seconds)} next ${pct(s.next, s.seconds)} wrong ${pct(s.otherWords + s.otherSong, s.seconds)} blank ${pct(s.nothing, s.seconds)}  flicker ${s.flicker}  songs ${s.entered}/${s.songs} entry ${s.medianEntry ?? '-'} s`)
    for (const [k, v] of Object.entries(s)) if (typeof v === 'number') sum[k] = (sum[k] ?? 0) + v
  }
  console.log(`== ${tag}: ${rows.length} services`)
  for (const r of rows) console.log(r)
  console.log(
    `  ALL          lines ${pct(sum.ready, sum.lines)} ready of ${sum.lines}; changes ${sum.changes}: ${pct(sum.changesReady, sum.changes)} ready, ${pct(sum.changesLate, sum.changes)} ≤2 s, ${pct(sum.changesLate2, sum.changes)} later, ${pct(sum.changesMissed, sum.changes)} missed; sung seconds: line up ${pct(sum.right, sum.seconds)}, next ${pct(sum.next, sum.seconds)}, other words ${pct(sum.otherWords, sum.seconds)}, other song ${pct(sum.otherSong, sum.seconds)}, blank ${pct(sum.nothing, sum.seconds)}; flicker ${sum.flicker}; songs entered ${sum.entered}/${sum.songs}`
  )
}
