/**
 * The provisional path, replayed over a service in milliseconds.
 *
 * Following the choir from unsettled text is what puts a slide on the screens
 * about one second after it is sung instead of four to seven, and it is the
 * only part of the app that could not be measured without playing a service:
 * the settled lines a run keeps are the finished sentences, and every rule
 * here fires on the sentence before it is finished.
 *
 * So the follower now writes down what it saw — every line with the two flags
 * it consults, on the service's own clock — and this replays it. That matters
 * because a replay of the audio does NOT repeat: four runs of code that
 * differed hardly at all produced 82, 71, 84 and 102 slide changes, because
 * whisper's buffer boundaries fall where the wall clock puts them. Two rules
 * cannot be told apart through that. Through this they can, exactly.
 *
 * What it is not: the settled path is taken as recorded rather than recomputed,
 * so a rule that changes where the settled matcher would have looked is scored
 * on the positions the run actually held. For rules about which line of a song
 * already up to show — which is all of them here — that is the right frame.
 *
 *   AUTOSERMON_FOLLOW_LOG=.cache/runs/follow-s14.jsonl SERVICE=s14 ... (to capture)
 *   npx vite-node --config vitest.config.ts tests/asr/follow-replay.mjs s14
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { readTranscript } from './captions.mjs'
import { RUNS, libraryOf, looksLike, referenceOf, slideTruth, sungRuns, wordsUp } from './song-truth.mjs'

const { PROVISIONAL_STEPS, SongIndex, fastMove, movesForward, shouldFollow, staleReturn } = await import(
  '../../src/main/services/director/songs.ts'
)
/**
 * Which rule the fast path is replayed under. `words` is the app's: one slide
 * forward on order, anywhere else in the song when the slide's own words
 * decide it, never straight back to the slide just left, and a settled line
 * that names the slide an unsettled move just left held back (`fastMove`,
 * `staleReturn`). `forward` is the one-slide-forward rule every log recorded
 * before 10 September was made under, and so the default, because CHECK=1
 * compares a log with the run that made it; a log recorded since needs
 * ORDER=words.
 */
const ORDER = process.env.ORDER ?? 'forward'
/**
 * The director's idle clear: forty-five seconds after the last settled show
 * the song comes down and the place with it (SONG_IDLE_MS in
 * director/index.ts). Without it a replay keeps a song up through the sermon,
 * and a rule that moves more freely earns words-on-the-screens credit for
 * moves the app could never have made.
 *
 * The app also keeps a song up while the sheet's segment is one that sings or
 * a lyric was confirmed lately (roomIsSinging), and the log records neither.
 * Clearing at forty-five seconds regardless reproduces every recorded run's
 * own moves exactly — s12 4 of 4, s13 4 of 4, s14 22 of 22, 19 of 19 and 26
 * of 26, s15 0 of 0 — where waiting for the log's singing flag left s12 at 4
 * of 6.
 */
const SONG_IDLE_MS = 45_000

const svc = process.argv[2] ?? 's14'
const LOG = process.env.FOLLOW_LOG ?? `${RUNS}/follow-${svc}.jsonl`

/** The director's own constants, which the replay has to share to mean anything. */
const MATCH_WINDOW_MS = 30_000
const KEEP_LINES = 6

/**
 * The rule under test, as "words,returnMs,dwellMs,forward".
 *
 * words     word pairs of the song's own the fragment must carry (shipped: 2)
 * returnMs  how long the slide just left stays left (0: no such rule)
 * dwellMs   how long any slide stays put against a provisional line (0: none)
 * forward   how many slides ahead an unsettled line may move; -1 for any,
 *           omitted for whatever the app ships
 */
const RULE = (process.env.RULE ?? `2,0,0,${PROVISIONAL_STEPS}`).split(',').map(Number)
const [MOVE_WORDS, RETURN_MS, DWELL_MS, FORWARD = PROVISIONAL_STEPS] = RULE

if (!existsSync(LOG)) {
  console.error(`no ${LOG} — capture one with AUTOSERMON_FOLLOW_LOG set on a run`)
  process.exit(1)
}

const events = readFileSync(LOG, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))

/**
 * The run this log came out of, which is the newest one and not the first.
 *
 * Taking the first name that existed took a stale slice of s13 left over from
 * the night before — `report.from` 2800 against the log's 1229 — and shifted
 * every show event by twenty-six minutes. Scored against the songs the church
 * actually sang, the run then read 0% right song of 792 moments; on its own
 * clock the same run reads 61% of 1579. Nothing about the app was involved in
 * the difference.
 *
 * So: the newest candidate, and it has to be at least as new as the log, since
 * a file written before the log cannot be the run that wrote it.
 */
const runFile = [`${RUNS}/slice-${svc}.json`, `${RUNS}/suite-${svc}.json`, `${RUNS}/suite-${svc}-small.json`]
  .filter((p) => existsSync(p))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
/*
 * Or the offset given outright, as FROM, which is how a log is read while its
 * run is still going: the report that carries `from` is written only at the
 * end, and a run's FROM is known before it starts.
 */
const given = process.env.FROM
if (given === undefined && (!runFile || statSync(runFile).mtimeMs < statSync(LOG).mtimeMs - 60_000)) {
  console.error(
    `no run report newer than ${LOG} — the offset from the replay clock to the recording is unknown, ` +
      'and scoring against the wrong one is worse than not scoring. Give it as FROM if the run is still going.'
  )
  process.exit(1)
}
const from =
  given !== undefined
    ? Number(given)
    : (() => {
        const run = JSON.parse(readFileSync(runFile, 'utf8'))
        return typeof run?.report?.from === 'number' ? run.report.from : 0
      })()
const truth = JSON.parse(readFileSync(`${RUNS}/truth-${svc}.json`, 'utf8'))
const items = libraryOf(truth, svc)
const index = new SongIndex(items)
const capFile = `.cache/captions/${svc}.en.srt`
const said = existsSync(capFile) ? readTranscript(capFile) : []

const byName = (name) => items.find((i) => looksLike(i.name, name) || looksLike(name, i.name)) ?? null

/* ------------------------------------------------------------- the replay */

let recent = []
let position = null
let left = null
let lastMoveAt = -Infinity
const shows = []
let provisional = 0
/** When the director's idle clear took the song down — see SONG_IDLE_MS. */
const clears = []
let lastSettledAt = -Infinity

const show = (at, itemId, slideIndex, settled) => {
  if (position && (position.itemId !== itemId || position.slideIndex !== slideIndex)) {
    left = { ...position, at, settled }
  }
  position = { itemId, slideIndex }
  lastMoveAt = at
  if (settled) lastSettledAt = at
  if (!settled) provisional += 1
  shows.push({ at, itemId, slideIndex, settled })
}

/*
 * Why each unsettled line left the slide where it was, by the first gate that
 * stopped it. On the GPU run of s14 five of the first fifty-nine moves came
 * from unsettled text; the other fifty-four waited four seconds to settle, and
 * which gate is spending the fast path is the question.
 */
const stopped = new Map()
const stop = (why) => stopped.set(why, (stopped.get(why) ?? 0) + 1)

for (const e of events) {
  // The director's idle clear — see SONG_IDLE_MS.
  if (position && e.at - lastSettledAt > SONG_IDLE_MS) {
    clears.push(lastSettledAt + SONG_IDLE_MS)
    position = null
    left = null
  }
  if (e.k === 'show') {
    // The settled path as it ran. Provisional shows are recomputed below.
    if (!e.settled) continue
    const item = byName(e.name)
    if (!item) continue
    // What takeSongLine does with a settled line naming the slide an unsettled move just left.
    const held =
      ORDER === 'words' && position?.itemId === item.id && staleReturn(left, { itemId: item.id, slideIndex: e.slide }, e.at)
    if (!held) show(e.at, item.id, e.slide, true)
    continue
  }
  if (e.k !== 'line') continue

  if (e.final) {
    recent = [...recent.filter((l) => l.id !== e.id), { id: e.id, at: e.at, text: e.text }]
      .filter((l) => e.at - l.at < MATCH_WINDOW_MS)
      .slice(-KEEP_LINES)
    continue
  }

  /* Everything `followProvisional` asks, in the order it asks it. */
  if (!position) {
    stop('no song up')
    continue
  }
  if (!e.look || !e.sing) {
    stop('not looking, or no singing heard')
    continue
  }
  const heard = [...recent.filter((l) => l.id !== e.id).map((l) => l.text), e.text].join(' ')
  const match = index.match(heard, position)
  if (!match) {
    stop('matched nothing')
    continue
  }
  if (match.itemId !== position.itemId) {
    stop('matched another song')
    continue
  }
  if (match.slideIndex === position.slideIndex) {
    stop('the slide already up')
    continue
  }
  if (match.hits < MOVE_WORDS) {
    stop(`under ${MOVE_WORDS} of the song's words`)
    continue
  }
  if (
    RETURN_MS &&
    left &&
    left.itemId === match.itemId &&
    left.slideIndex === match.slideIndex &&
    e.at - left.at < RETURN_MS
  ) {
    stop('back to the slide just left')
    continue
  }
  if (DWELL_MS && e.at - lastMoveAt < DWELL_MS) {
    stop('inside the dwell')
    continue
  }
  /*
   * A choir sings forwards. A backward jump inside a song is either a chorus
   * coming round again — which the settled line behind this one will say in
   * three seconds — or the recogniser changing its mind, which is most of
   * them.
   */
  const step = match.slideIndex - position.slideIndex
  const where = step < 0 ? 'backwards' : step > 3 ? '4+ slides ahead' : `${step} slides ahead`
  if (ORDER === 'words') {
    const there = index.pairsOnSlide(heard, match.itemId, match.slideIndex)
    const here = index.pairsOnSlide(heard, position.itemId, position.slideIndex)
    if (!fastMove(position, match, left, e.at, there, here)) {
      // Allowed with no slide just left means the return block is what stopped it.
      stop(fastMove(position, match, null, e.at, there, here) ? 'back to the slide just left' : `${where}, words do not decide`)
      continue
    }
  } else if (FORWARD > 0 && !movesForward(position, match, FORWARD)) {
    stop(where)
    continue
  }
  if (!shouldFollow(match, true, true)) {
    stop('too weak to follow')
    continue
  }
  show(e.at, match.itemId, match.slideIndex, false)
}

/* -------------------------------------------------------------- the score */

const liveAt = (when) => {
  let seen = null
  for (const s of shows) if (s.at / 1000 + from <= when) seen = s
  // An idle clear after the last show took the song down.
  let cleared = -Infinity
  for (const c of clears) if (c / 1000 + from <= when) cleared = c
  return seen && cleared >= seen.at ? null : seen
}

/*
 * Only the stretch the log covers.
 *
 * A slice of a service scored against the whole of it reads as the wrong song
 * up for every minute nobody played: the first honest number this produced was
 * 14% right song, of which five sixths were moments the app was never awake
 * for.
 */
const until = from + events[events.length - 1].at / 1000
const runs = sungRuns(truth).filter((r) => r.until > from && r.at < until)
let slideOk = 0
let slideSeen = 0
let right = 0
let ticks = 0
for (const r of runs) {
  for (let when = Math.max(r.at, from); when < Math.min(r.until, until); when += 2) {
    const up = liveAt(when)
    if (up === null) continue
    const item = items.find((i) => i.id === up.itemId)
    if (!item) continue
    ticks += 1
    if (!looksLike(item.name, r.title)) continue
    right += 1
    if (!said.length) continue
    const ok = slideTruth(said, item, when, up.slideIndex)
    if (ok === null) continue
    slideSeen += 1
    if (ok) slideOk += 1
  }
}

/* How much of it a congregation would have seen as flicker. */
let returns = 0
let quick = 0
for (let i = 0; i < shows.length; i += 1) {
  if (i >= 2 && shows[i].itemId === shows[i - 2].itemId && shows[i].slideIndex === shows[i - 2].slideIndex) {
    returns += 1
  }
  if (i >= 1 && shows[i].at - shows[i - 1].at < 3000) quick += 1
}

/*
 * Whether the replay is the app.
 *
 * A ruler nobody checked is how four separate conclusions today came out
 * wrong, so this one is checked against the decisions the run recorded: with
 * the shipped rule, every provisional move here should be one the app made.
 */
if (process.env.CHECK === '1') {
  const recorded = events.filter((e) => e.k === 'show' && !e.settled)
  const mine = shows.filter((s) => !s.settled)
  const near = (a, b) => Math.abs(a.at - b.at) <= 250 && a.slide === b.slideIndex
  const matched = mine.filter((m) => recorded.some((r) => near(r, m))).length
  console.log(
    `check: the app made ${recorded.length} provisional moves, this replay makes ${mine.length}, ` +
      `${matched} of them the same move at the same moment`
  )
}

/*
 * What the accuracy columns cannot answer, said rather than scored as nought.
 *
 * `sungRuns` gives a song the time until the next one starts, which is a fair
 * account of a worship set and a poor one of a service that sings three times
 * in an hour and a half: the Bible study's "Shine, Jesus, Shine" is given a
 * sixty-three second window that closed before the app had heard enough to
 * enter it, and its second run an hour later is dropped for sharing a title
 * with the first. Scored against that, a run that behaved well reads 0%.
 *
 * The counts above are exact — they are the app's own decisions replayed — so
 * the flicker columns mean what they say on every service, and the accuracy
 * ones mean something only where the singing is dense enough to bound.
 */
const thin = ticks < 200

/* The same stretch judged on the words alone — see `wordsUp` in song-truth.mjs. */
const judged = said.length
  ? wordsUp(
      said,
      referenceOf(truth, svc),
      items,
      (when) => {
        const up = liveAt(when)
        return up && { itemId: up.itemId, slide: up.slideIndex }
      },
      from + events[0].at / 1000,
      until
    )
  : null

console.log(
  `${svc}  rule ${RULE.join(',')}\n` +
    `  slides shown            ${shows.length}  (${provisional} from unsettled text)\n` +
    `  back to the one before  ${returns}\n` +
    `  inside three seconds    ${quick}\n` +
    `  right song up           ${
      thin
        ? `— ${right} of ${ticks} moments, too few to score`
        : `${Math.round((right / ticks) * 100)}%  of ${ticks} moments`
    }\n` +
    `  right line of it        ${
      slideSeen >= 20
        ? `${Math.round((slideOk / slideSeen) * 100)}%  of ${slideSeen} the captions could settle`
        : `— ${slideSeen} moments the captions could settle`
    }\n` +
    `  words on the screens    ${
      judged?.placed
        ? `${Math.round((judged.words / judged.placed) * 100)}%  of ${judged.placed} moments the captions place a song` +
          `  (that song up ${Math.round((judged.song / judged.placed) * 100)}%)`
        : '— no captions'
    }`
)
// And what held the fast path back, most first.
const held = [...stopped.entries()].sort((a, b) => b[1] - a[1])
console.log(`  unsettled lines that moved nothing: ${held.map(([why, n]) => `${n} ${why}`).join(', ') || 'none'}`)

/*
 * Flicker on what the screens actually changed. A slide shown again while it is
 * up changes nothing — the projection keys a slide by item and index — so the
 * counts above include re-shows nobody sees. "Back within 5 s" is the one a
 * congregation notices: A, then B for under five seconds, then A again.
 */
const visible = shows.filter(
  (s, i) => i === 0 || s.itemId !== shows[i - 1].itemId || s.slideIndex !== shows[i - 1].slideIndex
)
let backSoon = 0
let changeSoon = 0
for (let i = 1; i < visible.length; i += 1) {
  const gap = visible[i].at - visible[i - 1].at
  const returned =
    i >= 2 && visible[i].itemId === visible[i - 2].itemId && visible[i].slideIndex === visible[i - 2].slideIndex
  if (returned && gap < 5000) backSoon += 1
  if (gap < 3000) changeSoon += 1
}
console.log(`  visible changes: ${visible.length}, back within 5 s ${backSoon}, inside three seconds ${changeSoon}`)
