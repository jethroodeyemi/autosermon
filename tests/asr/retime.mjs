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
 *   node tests/asr/retime.mjs [sNN]           scriptures, every service with captions
 *   node tests/asr/retime.mjs sNN --songs     and a new service's songs, once
 *
 * Scriptures are placed from the model's own time (`modelAt`) every run, so a
 * run is the same as the last. Songs are searched near the time they were last
 * moved to, so a second pass would walk them further; they are done only when
 * asked, and never for a truth already stamped `retimed`. s15's truth was
 * written by hand from the choir's list and must never be retimed at all.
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

/* ------------------------------------------------------------- scripture */

/** How far from the model's time a reference is looked for, and over how long a stretch. */
const REF_REACH = 400
const REF_WINDOW = 45

const NUMBER_WORDS = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17',
  eighteen: '18', nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50'
}

/** A reference's chapter and first verse, as the digits a caption would carry. */
const chapterOf = (reference) => {
  const m = /^(?:[1-3]\s+)?[^0-9]*?(\d+)(?::(\d+))?/.exec(String(reference).trim())
  return m ? { ch: m[1], vs: m[2] } : {}
}

/**
 * Every place a reference's book is said near where the model put it: each
 * stretch of REF_WINDOW seconds, starting within REF_REACH of the model's time,
 * that carries enough of the book's words to be it — the same test that has
 * always decided whether a reference is found at all — placed at the first
 * line in it that says the book.
 */
const mentionsOf = (said, keys, near) => {
  const want = new Set(keys)
  const need = Math.max(1, Math.ceil(keys.length * 0.6))
  const out = new Map()
  for (let i = 0; i < said.length; i += 1) {
    if (Math.abs(said[i].at - near) > REF_REACH) continue
    const seen = new Set()
    let first = -1
    for (let j = i; j < said.length && said[j].at - said[i].at <= REF_WINDOW; j += 1) {
      for (const w of words(said[j].text)) {
        if (!want.has(w)) continue
        seen.add(w)
        if (first < 0) first = j
      }
    }
    if (seen.size >= need && first >= 0) out.set(first, { at: said[first].at, i: first })
  }
  return [...out.values()]
}

/** Whether the book, said in line i, is followed within four words by the reference's chapter. */
const namesChapter = (said, i, keys, ch, vs) => {
  const own = said[i].text.split(/\s+/).filter(Boolean)
  const next = [said[i + 1], said[i + 2]].filter(Boolean).map((line) => line.text.split(/\s+/))
  const tokens = [own, ...next].flat().filter(Boolean)
  for (let k = 0; k < own.length; k += 1) {
    const w = words(tokens[k])[0]
    if (!w || !keys.has(w)) continue
    for (const t of tokens.slice(k + 1, k + 5)) {
      const digits = t.replace(/[^0-9:]/g, '') || NUMBER_WORDS[words(t)[0] ?? ''] || ''
      if (!digits) continue
      if (digits === ch || digits.startsWith(`${ch}:`) || (vs && digits === ch + vs)) return true
    }
  }
  return false
}

/**
 * The line where a reference was read.
 *
 * This used to be the start of the first window that named the book, which put
 * every reference about forty-four seconds early and, where a book was read
 * twice, on the first reading. In s14 Romans 10:13 was read at 4268 and again
 * at 4419, and all its rows were stored at 4224; the app that put it up at the
 * second reading, on time, was scored wrong, and so was the Matthew 17:20 it
 * showed at 4489, stored at 4146 beside a Matthew 19:26 read earlier.
 *
 * So among the mentions, the one that names the chapter after the book, nearest
 * the model's time; failing that, the nearest mention of the book. The captions
 * write chapters every way there is, but 387 of the 413 references they place
 * say the chapter within four words of the book. Judged against the caption
 * line that reads each passage, over every service: 304 of 413 land on it,
 * against 232 before, and 7 land somewhere worse, against 68. Taking only the
 * nearest mention of the book lands 294, and sends 19 to another chapter of the
 * same book: s13's Matthew 14:29-30 onto a "Matthew 13:58" read three minutes
 * later.
 */
const mentionOf = (said, reference, near) => {
  const keys = telling(String(reference).replace(/[0-9:.\-–]+/g, ' ').trim())
  if (!keys.length) return null
  const mentions = mentionsOf(said, keys, near)
  if (!mentions.length) return null
  const { ch, vs } = chapterOf(reference)
  const withChapter = ch ? mentions.filter((m) => namesChapter(said, m.i, new Set(keys), ch, vs)) : []
  const byDistance = (a, b) => Math.abs(a.at - near) - Math.abs(b.at - near) || a.at - b.at
  const pick = [...(withChapter.length ? withChapter : mentions)].sort(byDistance)[0]
  return { at: pick.at, byChapter: withChapter.length > 0 }
}

/* ------------------------------------------------------------------ run */

const args = process.argv.slice(2)
const only = args.find((a) => !a.startsWith('--'))
const SONGS = args.includes('--songs')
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

console.log('svc   songs moved   refs placed  by chapter   left alone   median move')
for (const svc of services) {
  const truth = JSON.parse(readFileSync(`${RUNS}/truth-${svc}.json`, 'utf8'))
  const said = readTranscript(`${CAPS}/${svc}.en.srt`)
  if (!said.length) continue

  let songMoves = 0
  let kept = 0
  const moves = []

  if (SONGS && truth.retimed) console.log(`${svc}: songs already retimed ${new Date(truth.retimed.at).toISOString()}, left alone`)
  if (SONGS && !truth.retimed) {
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
      songMoves += 1
    }
    truth.retimed = { from: 'youtube captions', at: Date.now() }
  }

  let byChapter = 0
  let placed = 0
  for (const ref of truth.scriptures ?? []) {
    /*
     * A reference is found by its book, not by its words: the passage is often
     * read in a translation the captions did not hear well, while the book is
     * said plainly. And from the model's own time, never from where an earlier
     * run put it, so every run of this lands every reference in the same place.
     */
    const near = typeof ref.modelAt === 'number' ? ref.modelAt : ref.at
    ref.modelAt = near
    const found = mentionOf(said, ref.reference, near)
    if (!found) {
      ref.at = near
      ref.locatedBy = 'model'
      delete ref.mention
      kept += 1
      continue
    }
    moves.push(Math.abs(found.at - near))
    ref.at = Math.round(found.at)
    ref.locatedBy = 'captions'
    ref.mention = found.byChapter ? 'book and chapter' : 'book'
    placed += 1
    if (found.byChapter) byChapter += 1
  }
  if ((truth.scriptures ?? []).length) truth.scripturesPlaced = { from: 'youtube captions, at the line naming the chapter', at: Date.now() }

  writeFileSync(`${RUNS}/truth-${svc}.json`, JSON.stringify(truth, null, 1))

  const sorted = [...moves].sort((a, b) => a - b)
  console.log(
    `${svc.padEnd(5)} ${String(songMoves).padStart(11)} ${String(placed).padStart(13)} ${String(byChapter).padStart(11)} ` +
      `${String(kept).padStart(12)} ${String(sorted.length ? `${Math.round(sorted[Math.floor(sorted.length / 2)])}s` : '—').padStart(13)}`
  )
}
