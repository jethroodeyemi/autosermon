/**
 * The song follower, run over what the app actually heard.
 *
 * A replay of a service costs an hour of wall clock, which is the wrong price
 * for a question about one function. Every completed run kept the lines the
 * driver delivered, with their times — real whisper output off real church
 * audio, buffering and voice gate included — so the follower can be asked the
 * same questions again in a second.
 *
 * The three numbers that matter, and they are not the same question:
 *
 *   songs found          how many of the songs the church sang reached the
 *                        screens while they were being sung.
 *   slides per song      whether it followed the choir through one. A song put
 *                        up and left on its opening slide for nine minutes
 *                        counts as found and is not what a congregation needs.
 *   entries at the wrong time
 *                        songs put up when that song was not being sung. The
 *                        one failure worse than a blank screen.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/song-replay.mjs [s09]
 *
 * (`node` alone cannot load the TypeScript it imports.)
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { readTranscript } from './captions.mjs'

const { SongIndex, SongEntry, shouldFollow, lyricKeys } = await import('../../src/main/services/director/songs.ts')
const { songSlides } = await import('../../src/main/services/docs/songbook.ts')

const RUNS = '.cache/runs'
const only = process.argv[2]
/** Whether to keep moving between heard lines at the pace the last one showed. */
const PACE = process.env.PACE === '1'
/**
 * How long a song may stay on the screens without a heard line agreeing, while
 * the room is still singing. 0 leaves it up for ever, which is what shipped.
 */
const STALE = Number(process.env.STALE ?? '0')
/**
 * The bar for moving from one song of a set to the next, as pairs and cover.
 *
 * Entering from nothing and moving on within a set are not the same risk. Cold,
 * the room may not be singing at all. Warm, a song of this playlist is already
 * up and the choir is audibly still going: the question is only which one.
 */
const SWITCH = (process.env.SWITCH ?? '').split(',').map(Number)
/**
 * An entry rule to try instead of the shipped one: pairs,cover,confidence,margin.
 *
 * Word order is what the shipped rule is built on, and singing is where word
 * order goes. "Then sings my soul, my Saviour God to Thee" reaches the
 * follower as "Oh, and see my soul, my second God to be" — two thirds of the
 * words, not one pair of them in the right order.
 */
const ENTRY = (process.env.ENTRY ?? '').split(',').map(Number)
/** What moving from slide to slide inside a song already established takes. */
const MOVE = process.env.MOVE ?? 'shipped'
/**
 * An order-free entry rule to try: consecutive lines naming the same song,
 * each covering at least this much of itself, as "lines,cover".
 *
 * Word order is what the shipped rule is built on and singing is where word
 * order goes, so the question is whether agreement over time can carry the
 * same weight: a collision moves on, a choir stays on the song.
 */
const AGREE = (process.env.AGREE ?? '').split(',').map(Number)
/**
 * Seconds a song stays put unless two consecutive lines name a different one.
 *
 * Entering from nothing and abandoning a song the choir is audibly singing are
 * not the same question. "Then sings my soul, my Saviour God to Thee, how
 * great Thou art" reached the app as "I say, oh God to me, how great, how
 * great, how great" — and on those words "How Great Is Our God" is genuinely
 * the better match, at a hundred confidence and fifty margin. Nothing about
 * the words can save it. What can is that the choir had been singing the other
 * song twenty seconds earlier, and choirs do not change song mid-verse.
 */
const HOLD = Number(process.env.HOLD ?? '0')
/** Word pairs a rival song must carry that the one already up cannot explain. */
const FRESH = Number(process.env.FRESH ?? '0')
/**
 * Cover at which two word pairs are enough to enter, instead of three.
 *
 * The three-pair bar exists because a long sentence of preaching gets forty
 * chances to collide and a short sung line gets four. A line that is *entirely*
 * the song's words is not that case: "You are the Lord, you will never change,
 * you will never ever change" covers all of the slide it names and carries two
 * pairs, because the song has barely three distinct words in it.
 */
const WHOLE = Number(process.env.WHOLE ?? '0')

/** The library the app was given: the songs the church sang, as they sang them. */
const libraryOf = (truth) => {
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
const sungRuns = (truth) => {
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
 * its run is `suite-s14-small.json` — while the sibling harness in
 * tests/unit/verse-replay.test.ts already searched all four names.
 */
const runFileFor = (svc) =>
  [`${RUNS}/suite-${svc}.json`, `${RUNS}/suite-${svc}-small.json`, `${RUNS}/old/suite-${svc}.json`].find((p) =>
    existsSync(p)
  ) ?? null

const services = readdirSync(RUNS)
  .filter((f) => /^truth-s\d+\.json$/.test(f))
  .map((f) => f.slice(6, -5))
  .filter((s) => !only || s === only)
  .filter((s) => runFileFor(s))
  .sort()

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
const slideTruth = (said, item, when, showing) => {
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

const totals = { sung: 0, found: 0, changes: 0, wrong: 0, right: 0, other: 0, blank: 0, slideOk: 0, slideSeen: 0 }
console.log('svc    sung  found  slides/song  entries  at wrong time   right song   right slide')

for (const svc of services) {
  const run = JSON.parse(readFileSync(runFileFor(svc), 'utf8'))
  const truth = JSON.parse(readFileSync(`${RUNS}/truth-${svc}.json`, 'utf8'))
  /*
   * Heard lines are timed from the start of the slice that was played; the
   * songs are timed from the start of the service. `report.from` is the
   * difference, and ignoring it scored s13 against a 3760-second misalignment
   * — every song looked missed and one entry looked like it landed in the
   * wrong place entirely.
   *
   * The arithmetic says which it is: from + the last heard line lands within
   * nine seconds of the end of the service on all three runs that carry a
   * `from` (s13 3760+2126 vs 5891, s14 1229+4402 vs 5640, s14-gemini
   * 1950+3686 vs 5640). The same files already store `shown` in absolute
   * time, so a run was internally offset for one array and not the other.
   */
  const from = typeof run.report?.from === 'number' ? run.report.from : 0
  const heard = (run.heard ?? []).filter((h) => h && h.text).map((h) => ({ ...h, t: h.t + from }))
  if (!heard.length) continue

  const items = libraryOf(truth)
  if (!items.length) continue
  const capFile = `.cache/captions/${svc}.en.srt`
  const said = existsSync(capFile) ? readTranscript(capFile) : []
  const index = new SongIndex(items)
  const entry = new SongEntry()
  const runs = sungRuns(truth)

  /*
   * The screens, as the director would have driven them.
   *
   * Entering a song takes the entry rule; moving inside one takes only the
   * per-line bar, which is the director's own division of the question.
   */
  let live = null
  const events = []
  const show = (at, itemId, slide) => {
    live = { itemId, slideIndex: slide }
    events.push({ at, itemId, name: items.find((i) => i.id === itemId)?.name ?? '?', slide })
  }
  let confirmedAt = 0
  let agreeing = null
  let pending = null
  for (let i = 0; i < heard.length; i += 1) {
    const line = heard[i]
    const at = line.t
    const match = index.match(line.text, live)
    /*
     * A song nothing has agreed with for a while comes down.
     *
     * The set moves on and the follower cannot always follow it: the choir's
     * next song reaches the recogniser as something no rule will admit, so the
     * one before it stays up. Over twelve services "My Redeemer Lives" is on
     * the screens through eight songs that are not it. A blank screen is the
     * honest answer to not knowing, and the congregation prefers it to reading
     * the wrong words.
     */
    if (STALE && live && at - confirmedAt > STALE) {
      live = null
      events.push({ at: confirmedAt + STALE, itemId: null, name: null, slide: -1 })
    }
    if (!match) continue
    const same = live?.itemId === match.itemId
    const worth = shouldFollow(match, same, true)
    if (!same) {
      const warm = SWITCH.length === 2 && live !== null
      if (AGREE.length === 2) {
        if (match.cover >= AGREE[1] && shouldFollow({ ...match, pairs: 1 }, false, true)) {
          if (agreeing && agreeing.itemId === match.itemId) agreeing.n += 1
          else agreeing = { itemId: match.itemId, n: 1 }
        } else agreeing = null
        if (!agreeing || agreeing.n < AGREE[0]) continue
        show(at, match.itemId, match.slideIndex)
        confirmedAt = at
        continue
      }
      if (HOLD && live && at - confirmedAt < HOLD) {
        if (!pending || pending.itemId !== match.itemId) {
          pending = { itemId: match.itemId, at }
          continue
        }
      }
      pending = null
      if (FRESH && live && match.fresh < FRESH) continue
      const ok =
        ENTRY.length === 4
          ? match.pairs >= ENTRY[0] &&
            match.cover >= ENTRY[1] &&
            match.confidence >= ENTRY[2] &&
            match.margin >= ENTRY[3]
          : warm
            ? worth && match.pairs >= SWITCH[0] && match.cover >= SWITCH[1]
            : entry.observe(match.itemId, at, worth, match.fresh, match.cover, match.hits)
      if (!ok) continue
    } else if (
      MOVE === 'shipped'
        ? !worth && ENTRY.length !== 4
        : MOVE === 'nopairs'
          ? !(match.confidence >= 20 && match.margin >= 2)
          : false
    ) {
      continue
    }
    if (!live || live.itemId !== match.itemId || live.slideIndex !== match.slideIndex) {
      show(at, match.itemId, match.slideIndex)
    }
    confirmedAt = at

    /*
     * And keep moving until the next line arrives.
     *
     * The driver delivers half a minute of singing at a time, so between one
     * line and the next the choir sings two or three more slides with nothing
     * new reaching the screens. How fast they are moving is already known: the
     * line just read passed through several slides, and how many, over how
     * long, is a pace.
     *
     * It is a guess, so it is bounded — never further than the line itself
     * travelled, never past the end of the song, and abandoned the moment a
     * real line says otherwise.
     */
    if (!PACE) continue
    const path = index.follow(line.text, live)
    const steps = new Set(path.filter((p) => p.itemId === match.itemId).map((p) => p.slideIndex)).size
    if (steps < 2) continue
    const span = Math.min(30, i > 0 ? at - heard[i - 1].t : 26)
    const pace = span / steps
    const until = heard[i + 1]?.t ?? at + span
    const item = items.find((x) => x.id === match.itemId)
    const last = (item?.slides.length ?? 1) - 1
    for (let n = 1; n <= steps && live; n += 1) {
      const when = at + n * pace
      if (when >= until) break
      const next = match.slideIndex + n
      if (next > last) break
      show(when, match.itemId, next)
    }
  }

  /* Was that song being sung when it went up? */
  const looksLike = (a, b) => String(a).toLowerCase().includes(String(b).toLowerCase().slice(0, 18))
  const entries = events.filter((e, i) => i === 0 || events[i - 1].itemId !== e.itemId)
  const wrongTime = entries.filter(
    (e) => !runs.some((r) => looksLike(e.name, r.title) && e.at >= r.at - 90 && e.at <= r.until + 60)
  ).length

  let found = 0
  let changes = 0
  for (const r of runs) {
    const mine = events.filter((e) => looksLike(e.name, r.title) && e.at >= r.at - 90 && e.at <= r.until + 60)
    if (mine.length) found += 1
    changes += new Set(mine.map((e) => e.slide)).size
  }

  /* And how much of the singing had the right words up. */
  const liveAt = (when) => {
    let seen = null
    for (const e of events) if (e.at <= when) seen = e
    return seen
  }
  let right = 0
  let other = 0
  let blank = 0
  let slideOk = 0
  let slideSeen = 0
  for (const r of runs) {
    for (let when = r.at; when < r.until; when += 5) {
      const up = liveAt(when)
      if (!up || !up.itemId) blank += 1
      else if (looksLike(up.name, r.title)) {
        right += 1
        // And of the moments with the right song up, was it the right line?
        if (said.length) {
          const item = items.find((i) => i.id === up.itemId)
          const right = item ? slideTruth(said, item, when, up.slide) : null
          if (right !== null) {
            slideSeen += 1
            if (right) slideOk += 1
          }
        }
      } else other += 1
    }
  }

  totals.sung += runs.length
  totals.found += found
  totals.changes += changes
  totals.wrong += wrongTime
  totals.right += right
  totals.other += other
  totals.blank += blank
  totals.slideOk += slideOk
  totals.slideSeen += slideSeen

  const ticks = right + other + blank || 1
  console.log(
    `${svc.padEnd(6)} ${String(runs.length).padStart(4)} ${String(found).padStart(6)}  ` +
      `${(changes / Math.max(1, found)).toFixed(1).padStart(10)}  ${String(entries.length).padStart(7)} ` +
      `${String(wrongTime).padStart(14)}   ${`${Math.round((right / ticks) * 100)}%`.padStart(10)}` +
      `${(slideSeen ? `${Math.round((slideOk / slideSeen) * 100)}%` : '—').padStart(13)}`
  )
}

const ticks = totals.right + totals.other + totals.blank || 1
console.log('\n=== every service ===')
console.log(`songs on the screens while sung : ${totals.found} of ${totals.sung}`)
console.log(`slides entered per song found   : ${(totals.changes / Math.max(1, totals.found)).toFixed(2)}`)
console.log(`entries at the wrong time       : ${totals.wrong}`)
console.log(`singing with the right song up  : ${Math.round((totals.right / ticks) * 100)}%`)
console.log(`            the wrong song up   : ${Math.round((totals.other / ticks) * 100)}%`)
console.log(`            nothing up          : ${Math.round((totals.blank / ticks) * 100)}%`)
console.log(
  `right line of the right song    : ${totals.slideSeen ? `${Math.round((totals.slideOk / totals.slideSeen) * 100)}%` : '—'}` +
    `   (of ${totals.slideSeen} moments the captions could settle)`
)
