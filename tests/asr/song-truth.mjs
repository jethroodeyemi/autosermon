/**
 * What a service actually sang, and which line of it, from the recordings.
 *
 * Shared by the replays that score the follower — one over the settled lines a
 * run delivered, one over every line the follower saw. Both have to judge
 * against the same account of the morning or their numbers cannot be compared,
 * and the account is not obvious: the library is built out of the service
 * itself, and the truth about which slide was up comes from timed captions
 * rather than from anybody's notes.
 */
import { existsSync } from 'node:fs'

const { lyricKeys } = await import('../../src/main/services/director/songs.ts')
const { songSlides } = await import('../../src/main/services/docs/songbook.ts')

export const RUNS = '.cache/runs'

/** The library the app was given: the songs the church sang, as they sang them. */
export const libraryOf = (truth) => {
  const byTitle = new Map()
  for (const song of truth.songs ?? []) {
    const lines = (song.lines ?? []).map((l) => l.trim()).filter(Boolean)
    if (lines.length < 4) continue
    const key = song.title.toLowerCase().trim()
    const have = byTitle.get(key) ?? []
    byTitle.set(key, have.length >= lines.length ? have : lines)
  }
  let n = 0
  return [...byTitle.entries()].map(([key, lines]) => ({
    id: `i${(n += 1)}`,
    kind: 'song',
    name: truth.songs.find((s) => s.title.toLowerCase().trim() === key)?.title ?? key,
    slides: songSlides(lines, 2)
  }))
}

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

/** Whether a name from one source is the same song as a title from another. */
export const looksLike = (a, b) => String(a).toLowerCase().includes(String(b).toLowerCase().slice(0, 18))
