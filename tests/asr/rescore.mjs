/**
 * Scoring the service runs, counting things once.
 *
 * The per-run report counts every mention: a preacher who names Isaiah 60:1
 * five times in a sermon produces five chances to score, and an app that
 * correctly shows it once and then declines to show it again — which is what
 * the detector's own repeat guard is for — was being marked four-fifths wrong.
 * The question worth asking is how many of the passages read aloud reached the
 * congregation, and how many of the songs sung, each counted once.
 *
 *   node tests/asr/rescore.mjs
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const dir = '.cache/runs'
const files = readdirSync(dir).filter((f) => /^suite-s\d+\.json$/.test(f)).sort()
if (!files.length) {
  console.log('no service reports yet')
  process.exit(0)
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%`.padStart(4) : '   —')

/** Two references name the same place, allowing for a range or a whole chapter. */
const sameRef = (a, b) => {
  const norm = (s) =>
    String(s).toLowerCase().replace(/\s+/g, ' ').replace(/(\d+):(\d+)\s*-\s*\d+/, '$1:$2').trim()
  const x = norm(a)
  const y = norm(b)
  return x === y || x.startsWith(y) || y.startsWith(x)
}
const looksLike = (name, title) =>
  String(name).toLowerCase().includes(String(title).toLowerCase().slice(0, Math.min(18, title.length)))

const CHUNK = 300
const rows = []

for (const f of files) {
  const svc = f.replace('suite-', '').replace('.json', '')
  const run = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))
  const truthFile = `${dir}/truth-${svc}.json`
  if (!existsSync(truthFile)) continue
  const truth = JSON.parse(readFileSync(truthFile, 'utf8'))

  const slides = run.shown.filter((s) => s.type === 'slide')
  const verses = run.shown.filter((s) => s.type === 'scripture')
  const notes = run.shown.filter((s) => s.type === 'note')

  /* --- songs, once each ------------------------------------------------- */
  const sungTitles = new Map()
  for (const s of truth.songs) {
    if ((s.lines ?? []).length < 4) continue
    const key = s.title.toLowerCase().trim()
    const from = Math.floor(s.at / CHUNK) * CHUNK
    const win = sungTitles.get(key) ?? []
    win.push([from - 60, Math.max(s.endsAt ?? 0, from + CHUNK) + 120])
    sungTitles.set(key, win)
  }
  let songsFound = 0
  const missedSongs = []
  for (const [title, windows] of sungTitles) {
    const hit = slides.some((sl) => windows.some(([a, b]) => sl.at >= a && sl.at <= b) && looksLike(sl.what, title))
    if (hit) songsFound += 1
    else missedSongs.push(title)
  }
  // A song put up at any point, even outside its window, is still the right song.
  const shownTitles = new Set(slides.map((s) => String(s.what).toLowerCase()))
  const songsEverShown = [...sungTitles.keys()].filter((t) => [...shownTitles].some((n) => looksLike(n, t))).length

  /* --- scripture, once each --------------------------------------------- */
  const spoken = new Map()
  for (const s of truth.scriptures) {
    const key = String(s.reference).toLowerCase().replace(/\s+/g, ' ').trim()
    if (!spoken.has(key)) spoken.set(key, s.at)
  }
  let refsFound = 0
  const missedRefs = []
  for (const [ref] of spoken) {
    if (verses.some((v) => sameRef(v.what, ref))) refsFound += 1
    else missedRefs.push(ref)
  }
  const versesWrong = verses.filter((v) => ![...spoken.keys()].some((r) => sameRef(v.what, r))).length

  rows.push({
    svc,
    minutes: Math.round(truth.duration / 60),
    songsSung: sungTitles.size,
    songsFound,
    songsEverShown,
    slides: slides.length,
    refsSpoken: spoken.size,
    refsFound,
    versesShown: verses.length,
    versesWrong,
    notes: notes.length,
    missedSongs: missedSongs.slice(0, 6),
    missedRefs: missedRefs.slice(0, 6)
  })
}

console.log('svc   mins  songs sung/found        scripture read/found     slides verses notes')
for (const r of rows) {
  console.log(
    `${r.svc.padEnd(5)} ${String(r.minutes).padStart(4)}  ` +
      `${String(r.songsFound + '/' + r.songsSung).padStart(7)} ${pct(r.songsFound, r.songsSung)}` +
      `${String('(' + r.songsEverShown + ' ever)').padStart(11)}   ` +
      `${String(r.refsFound + '/' + r.refsSpoken).padStart(7)} ${pct(r.refsFound, r.refsSpoken)}   ` +
      `${String(r.slides).padStart(6)} ${String(r.versesShown).padStart(6)} ${String(r.notes).padStart(5)}` +
      (r.versesWrong ? `  (${r.versesWrong} wrong)` : '')
  )
}

const sum = (k) => rows.reduce((a, r) => a + r[k], 0)
console.log('\n=== over every service run ===')
console.log(`songs sung, counted once      : ${sum('songsSung')}`)
console.log(`  put up while being sung     : ${sum('songsFound')}  ${pct(sum('songsFound'), sum('songsSung'))}`)
console.log(`  put up at some point        : ${sum('songsEverShown')}  ${pct(sum('songsEverShown'), sum('songsSung'))}`)
console.log(`passages read aloud, once each: ${sum('refsSpoken')}`)
console.log(`  found and shown             : ${sum('refsFound')}  ${pct(sum('refsFound'), sum('refsSpoken'))}`)
console.log(`  shown that nobody read      : ${sum('versesWrong')} of ${sum('versesShown')}`)
console.log(`notes shown                   : ${sum('notes')}`)

console.log('\n=== missed ===')
for (const r of rows) {
  if (r.missedSongs.length) console.log(`${r.svc} songs: ${r.missedSongs.join(' | ')}`)
  if (r.missedRefs.length) console.log(`${r.svc} refs : ${r.missedRefs.join(' | ')}`)
}
