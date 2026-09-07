/**
 * Every service the suite has run, in one table.
 *
 * The per-service reports answer "did this one work"; this answers the only
 * question that matters before a church relies on it — whether it works on
 * services it has never seen, and where it does not.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const dir = '.cache/runs'
const files = readdirSync(dir).filter((f) => /^suite-s\d+\.json$/.test(f)).sort()
if (!files.length) {
  console.log('no service reports yet')
  process.exit(0)
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—')
const rows = files.map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).report)

console.log(
  ['svc', 'mins', 'songs', 'found', 'wrong', 'refs', 'found', 'notes'].map((h) => String(h).padStart(7)).join(' ')
)
for (const r of rows) {
  console.log(
    [
      r.service,
      r.minutes,
      `${r.songsFound}/${r.songsSingable}`,
      pct(r.songsFound, r.songsSingable),
      r.slidesWrong,
      `${r.scripturesFound}/${r.scripturesSpoken}`,
      pct(r.scripturesFound, r.scripturesSpoken),
      r.notesLive
    ]
      .map((c) => String(c).padStart(7))
      .join(' ')
  )
}

const sum = (k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0)
console.log('\n=== over all services ===')
console.log(`songs sung and in the library : ${sum('songsSingable')}`)
console.log(`  of those, put on the screens: ${sum('songsFound')}  (${pct(sum('songsFound'), sum('songsSingable'))})`)
console.log(`slides shown for the wrong song: ${sum('slidesWrong')} of ${sum('slidesShown')}`)
console.log(`scripture read aloud          : ${sum('scripturesSpoken')}`)
console.log(`  of those, found and shown   : ${sum('scripturesFound')}  (${pct(sum('scripturesFound'), sum('scripturesSpoken'))})`)
console.log(`notes put on the screens      : ${sum('notesLive')}`)

console.log('\n=== what was missed ===')
for (const r of rows) {
  if (r.missedSongs?.length) console.log(`${r.service} songs: ${r.missedSongs.slice(0, 5).join(' | ')}`)
  if (r.missedScriptures?.length) console.log(`${r.service} refs : ${r.missedScriptures.slice(0, 5).join(' | ')}`)
  if (r.wrongSlides?.length) console.log(`${r.service} wrong: ${r.wrongSlides.slice(0, 5).join(' | ')}`)
}
