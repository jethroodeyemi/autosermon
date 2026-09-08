/**
 * Putting the ground truth back where it happened, using YouTube's captions.
 *
 * The model that extracts songs and scripture is asked five minutes at a time
 * and its times bunch at the top of each chunk — five songs reported as
 * beginning in the first three seconds of one, a passage attributed to the
 * moment the chunk opened rather than the moment it was read. Every score that
 * asks "was the song on the screens while it was being sung" is measured
 * through that error, so a correct app is marked wrong for being on time.
 *
 * The captions have the one thing the model has not: an honest timestamp on
 * every line, over the whole recording. So the model keeps saying what a thing
 * was — the song's title and words, the passage's canonical reference — and
 * the captions say when it was.
 *
 * An item that cannot be found in the captions keeps the time it had, and is
 * marked, so nothing is silently moved on weak evidence.
 *
 *   node tests/asr/retime.mjs            every service that has captions
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { readTranscript } from './captions.mjs'

const RUNS = '.cache/runs'
const CAPS = '.cache/captions'

/** Words too common to locate anything by. */
const STOP = new Set(
  ('the a of to is are am my you your i it and in o be too more than will never so that from we us ' +
    'he she his her our they them this for with on at by as but or not no all what who when how why ' +
    'oh yeah come go let make take give lord god jesus christ holy name day life love').split(' ')
)

const words = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z' ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

const telling = (text) => [...new Set(words(text).filter((w) => w.length > 2 && !STOP.has(w)))]

/**
 * Where a set of words is densest in the captions.
 *
 * Scored over a sliding window rather than at a point, because a song is sung
 * over a minute and a reference is read over a sentence. The best window has
 * to carry enough of the words to be that thing and not a coincidence.
 */
const locate = (said, keys, windowSeconds, floor, near, reach) => {
  if (!keys.length) return null
  const want = new Set(keys)
  let best = null
  for (let i = 0; i < said.length; i += 1) {
    const from = said[i].at
    /*
     * Only near where the model put it.
     *
     * The model is asked in five-minute chunks and gets the chunk right; what
     * it loses is the position inside one. Searching the whole recording
     * instead let a common book said again an hour later steal the match — one
     * service moved eighty-two references by a median of fourteen minutes,
     * which is not a correction, it is a different reading.
     */
    if (Math.abs(from - near) > reach) continue
    const seen = new Set()
    for (let j = i; j < said.length && said[j].at - from <= windowSeconds; j += 1) {
      for (const w of words(said[j].text)) if (want.has(w)) seen.add(w)
    }
    if (!best || seen.size > best.hits) best = { at: from, hits: seen.size }
    if (best.hits === want.size) break
  }
  if (!best) return null
  return best.hits >= Math.max(floor, Math.ceil(keys.length * 0.6)) ? best : null
}

/*
 * One service when named, all of them otherwise.
 *
 * Re-running this over a service that has already been retimed searches near
 * the time it was moved to rather than the time the model gave, so a second
 * pass is not a repeat of the first — it can walk a song further each time. A
 * new recording needs its own times set without disturbing anyone else's.
 */
const only = process.argv[2]
const services = readdirSync(RUNS)
  .filter((f) => /^truth-s\d+\.json$/.test(f))
  .map((f) => f.slice(6, -5))
  .filter((s) => !only || s === only)
  .filter((s) => existsSync(`${CAPS}/${s}.en.srt`))
  .sort()

if (!services.length) {
  console.log('no services with both a truth file and captions')
  process.exit(0)
}

console.log('svc   songs moved   refs moved   left alone   median move')
for (const svc of services) {
  const truth = JSON.parse(readFileSync(`${RUNS}/truth-${svc}.json`, 'utf8'))
  const said = readTranscript(`${CAPS}/${svc}.en.srt`)
  if (!said.length) continue

  const moves = []
  let kept = 0

  for (const song of truth.songs ?? []) {
    // The title, and the words it was actually sung with.
    const keys = telling(`${song.title} ${(song.lines ?? []).slice(0, 3).join(' ')}`).slice(0, 12)
    const found = locate(said, keys, 120, 3, song.at, 400)
    if (!found) {
      song.locatedBy = 'model'
      kept += 1
      continue
    }
    moves.push(Math.abs(found.at - song.at))
    song.modelAt = song.at
    song.at = Math.round(found.at)
    song.locatedBy = 'captions'
  }
  const songMoves = moves.length

  for (const ref of truth.scriptures ?? []) {
    /*
     * A reference is found by its book, not by its words: the passage is often
     * read in a translation the captions did not hear well, while the book is
     * said plainly. Numbers are no use — the captions write chapter and verse
     * every way there is.
     */
    const book = String(ref.reference).replace(/[0-9:.\-–]+/g, ' ').trim()
    const keys = telling(book)
    const found = keys.length ? locate(said, keys, 45, 1, ref.at, 400) : null
    if (!found) {
      ref.locatedBy = 'model'
      kept += 1
      continue
    }
    moves.push(Math.abs(found.at - ref.at))
    ref.modelAt = ref.at
    ref.at = Math.round(found.at)
    ref.locatedBy = 'captions'
  }

  truth.retimed = { from: 'youtube captions', at: Date.now() }
  writeFileSync(`${RUNS}/truth-${svc}.json`, JSON.stringify(truth, null, 1))

  const sorted = [...moves].sort((a, b) => a - b)
  console.log(
    `${svc.padEnd(5)} ${String(songMoves).padStart(11)} ${String(moves.length - songMoves).padStart(12)} ` +
      `${String(kept).padStart(12)} ${String(sorted.length ? `${sorted[Math.floor(sorted.length / 2)]}s` : '—').padStart(13)}`
  )
}
