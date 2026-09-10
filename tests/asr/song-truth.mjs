/**
 * What a service actually sang, and which line of it, from the recordings.
 *
 * Shared by the replays that score the follower — one over the settled lines a
 * run delivered, one over every line the follower saw. Both have to judge
 * against the same account of the morning or their numbers cannot be compared,
 * and the account is not obvious: the playlist comes out of the church's own
 * library by way of a matcher, and the truth about which slide was up comes
 * from timed captions rather than from anybody's notes.
 */
import { existsSync } from 'node:fs'

const { lyricKeys } = await import('../../src/main/services/director/songs.ts')
const { corpusSongs } = await import('./corpus-songs.ts')

export const RUNS = '.cache/runs'

const warned = new Set()

/**
 * The playlist the app was given, and where its words came from.
 *
 * `SONGS_FROM=transcript` builds the old one out of what Gemini heard, so the
 * two can be compared on the same code. A service whose songs could not come
 * from the library says so, once and on stderr, because every song number
 * printed after it is on the playlist that made them all pessimistic.
 */
export const playlistOf = (truth, svc) => {
  const playlist = corpusSongs(truth, svc, { from: process.env.SONGS_FROM })
  if (playlist.fallback && !warned.has(playlist.fallback)) {
    warned.add(playlist.fallback)
    console.error(`SONGS FROM THE TRANSCRIPT: ${playlist.fallback}`)
  }
  let n = 0
  return { ...playlist, items: playlist.songs.map((song) => ({ id: `i${(n += 1)}`, kind: 'song', ...song })) }
}

/** The library the app was given: the church's own copy of each song it sang. */
export const libraryOf = (truth, svc) => playlistOf(truth, svc).items

/** When each song was sung, and until when. */
export const sungRuns = (truth) => {
  const first = new Map()
  for (const song of truth.songs ?? []) {
    if ((song.lines ?? []).length < 4) continue
    const key = song.title.toLowerCase().trim()
    if (!first.has(key) || first.get(key).at > song.at) first.set(key, { title: song.title, at: song.at })
  }
  const runs = [...first.values()].sort((a, b) => a.at - b.at)
  return runs.map((r, i) => ({ ...r, until: runs[i + 1]?.at ?? r.at + 300 }))
}

/**
 * The newest run of a service, wherever it was filed.
 *
 * Runs get archived into `old/`, and a run of a particular recogniser is filed
 * under its own name so it cannot overwrite the local engine's. Looking only
 * for `suite-<id>.json` in one directory meant s14 was never scored at all —
 * its run is `suite-s14-small.json`.
 */
export const runFileFor = (svc) =>
  [`${RUNS}/suite-${svc}.json`, `${RUNS}/suite-${svc}-small.json`, `${RUNS}/old/suite-${svc}.json`].find((p) =>
    existsSync(p)
  ) ?? null

/**
 * Which slide the choir was actually on, from YouTube's own timed captions.
 *
 * "The right song is up" is not the question a congregation asks; they ask
 * whether the words in front of them are the words being sung. Song accuracy
 * cannot see the difference between following a hymn line by line and putting
 * its first slide up and leaving it there for nine minutes.
 *
 * The captions carry a timestamp on every line, so the words sung around a
 * moment are known. The slide of the live song whose words best overlap them
 * is the slide that should have been up.
 */
export const slideTruth = (said, item, when, showing) => {
  const near = said.filter((c) => c.at >= when - 6 && c.at <= when + 6)
  if (!near.length) return null
  const heard = new Set(lyricKeys(near.map((c) => c.text).join(' ')))
  if (heard.size < 3) return null
  const overlap = (index) => {
    const slide = item.slides[index]
    if (!slide) return 0
    const keys = new Set(lyricKeys(slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join(' ')))
    if (!keys.size) return 0
    let shared = 0
    for (const k of keys) if (heard.has(k)) shared += 1
    return shared / keys.size
  }
  let best = 0
  for (let i = 0; i < item.slides.length; i += 1) best = Math.max(best, overlap(i))
  // Weak overlap everywhere means the captions did not hear this line; no
  // answer is better than a wrong one.
  if (best < 0.4) return null
  /*
   * Judged on the words shown, not the slide's number.
   *
   * These songs repeat themselves on paper: "I Am More Than A Song" prints "I
   * am more than a song" on slides 0, 2, 4 and 7 and "this living sacrifice"
   * on 10 and 12. A follower that moves from slide 12 to slide 4 has changed
   * nothing a congregation can see, and scoring it as a mistake measures the
   * printing rather than the app.
   */
  return overlap(showing) >= best - 0.05
}

/* ----------------------------------------------------- judged on the words */

/** A slide's words, as the follower's keys. */
export const slideKeys = (slide) =>
  new Set(lyricKeys(slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join(' ')))

/** What the captions heard within six seconds of a moment, as the same keys. */
export const heardAround = (said, when) =>
  new Set(
    lyricKeys(
      said
        .filter((c) => c.at >= when - 6 && c.at <= when + 6)
        .map((c) => c.text)
        .join(' ')
    )
  )

/** The share of a slide's own words that were heard. */
export const shareHeard = (keys, heard) => {
  if (!keys.size) return 0
  let shared = 0
  for (const k of keys) if (heard.has(k)) shared += 1
  return shared / keys.size
}

/**
 * Every slide either playlist could have shown, as keys, for placing a moment.
 *
 * Both playlists, so two runs on different playlists are judged over the same
 * moments. Slides of fewer than three words go: "Oh oh oh" is in every chorus
 * of every song and would place one anywhere.
 */
export const referenceOf = (truth, svc) =>
  [...corpusSongs(truth, svc).songs, ...corpusSongs(truth, svc, { from: 'transcript' }).songs]
    .flatMap((song) => song.slides)
    .map(slideKeys)
    .filter((keys) => keys.size >= 3)

/** How much of a slide has to be heard for it to be the words being sung. */
export const HEARD_SHARE = Number(process.env.HEARD_SHARE ?? '0.4')

/**
 * Whether the words on the screens were the words being sung, on the words alone.
 *
 * "Right song" asks whether the name on the screens contains Gemini's title
 * for a stretch Gemini timed, and on the church's playlists that ruler breaks:
 * the library files a medley as one presentation and names songs its own way,
 * and Gemini's stretches are five-minute guesses. Over s07 it scored one false
 * entry RIGHT on the old playlist and WRONG on the new — the room was singing
 * "Celebrate him", which is in neither file, inside a 47-minute stretch Gemini
 * called "The Lord Reigneth" that is mostly sermon.
 *
 * So a moment counts only where the captions place a song — some slide of
 * either playlist had HEARD_SHARE of its words heard within six seconds — and
 * the screens are right when the slide up had that much of its own words heard
 * too. `song` is the looser question: some slide of what is up was being sung.
 */
export const wordsUp = (said, reference, items, liveAt, from, to) => {
  const counts = { placed: 0, words: 0, song: 0, blank: 0 }
  const keysOf = new Map()
  const slidesOf = (item) => {
    if (!keysOf.has(item.id)) keysOf.set(item.id, item.slides.map(slideKeys))
    return keysOf.get(item.id)
  }
  for (let when = from; when <= to; when += 5) {
    const heard = heardAround(said, when)
    if (heard.size < 3 || !reference.some((keys) => shareHeard(keys, heard) >= HEARD_SHARE)) continue
    counts.placed += 1
    const up = liveAt(when)
    const item = up?.itemId ? items.find((i) => i.id === up.itemId) : null
    if (!item) {
      counts.blank += 1
      continue
    }
    const slides = slidesOf(item)
    if (shareHeard(slides[up.slide] ?? new Set(), heard) >= HEARD_SHARE) counts.words += 1
    if (slides.some((keys) => shareHeard(keys, heard) >= HEARD_SHARE)) counts.song += 1
  }
  return counts
}

/** Whether a name from one source is the same song as a title from another. */
export const looksLike = (a, b) => String(a).toLowerCase().includes(String(b).toLowerCase().slice(0, 18))
