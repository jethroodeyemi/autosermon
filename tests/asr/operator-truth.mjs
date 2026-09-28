/**
 * What the operator put on the screens, read off the livestream.
 *
 * The ground truth for a Sunday the church streamed. The stream carries the
 * operator's output: the lyrics as a lower third while the choir sings, the
 * scripture as it is read, the announcements as a lower third, the sermon's
 * slides whenever the producer cuts to them. That is precisely the job the
 * app is doing, done by a person who could see and hear the room — a better
 * answer than a model's transcript, which skips and mishears, and than the
 * app's own, which would be marking its own homework.
 *
 * Frames every two seconds, read by OCR with each line's position
 * (tests/asr/ocr-frames.ps1 writes them), are matched against the service's
 * own songs and decks, word for word. The sermon's picture slides are matched
 * by picture instead (sermon-match.json from the same frames), since a slide
 * that is a photograph reads as a scatter of words.
 *
 * The parts of the service are the order of service's own, each placed where
 * the screens first show it: a singing item where its playlist's songs first
 * appear (on the screens, or heard sung), an item with a deck where its deck
 * does. An item with nothing of its own on the screens — a prayer, a video —
 * starts where the item before it last showed anything, and is only as good
 * as that: its row says "order", and nothing should be scored against it.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/operator-truth.mjs -- \
 *     --service s16 --frames frames-ocr.jsonl --plan .cache/runs/plan-s16.json \
 *     --deck "Announcement=announcements-item.json" --pictures "The WORD=sermon-match.json" \
 *     --transcript .cache/services/s16-whisper-turbo.srt
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { speechToken } from '../../src/main/services/director/deck'
import { formatRef, parseReferences } from '../../src/main/services/bible/parser'
import { readCues } from './captions.mjs'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const many = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))

const service = one('--service')
const framesFile = one('--frames')
const planFile = one('--plan')
if (!service || !framesFile || !planFile) {
  console.error('usage: operator-truth.mjs --service <id> --frames <jsonl> --plan <json> [--deck "<item>=<item.json>"] [--pictures "<item>=<match.json>"] [--transcript <srt>]')
  process.exit(1)
}
const wav = `.cache/services/${service}.wav`
const duration = existsSync(wav) ? (statSync(wav).size - 44) / 32_000 : 0

const plan = JSON.parse(readFileSync(planFile, 'utf8'))
const frames = readFileSync(framesFile, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((f) => !duration || f.at <= duration)
  .sort((a, b) => a.at - b.at)

/* ------------------------------------------------------------ what can be shown */

const tokens = (text) => new Set(text.split(/\s+/).map(speechToken).filter(Boolean))
const slideText = (slide) => (slide.notes?.trim() || slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n')).trim()

/** Every slide that could be on the screens, with the words it would be recognised by. */
const candidates = []
for (const list of plan.playlists) {
  for (const song of list.items) {
    song.slides.forEach((slide, i) => {
      const text = slideText(slide)
      if (text) candidates.push({ kind: 'song', list: list.name, id: song.id, name: song.name, slide: i, text, words: tokens(text) })
    })
  }
}
const decks = new Map()
for (const spec of many('--deck')) {
  const at = spec.indexOf('=')
  const item = JSON.parse(readFileSync(spec.slice(at + 1), 'utf8'))
  const session = spec.slice(0, at).trim().toLowerCase()
  decks.set(item.id, { session, name: item.name })
  item.slides.forEach((slide, i) => {
    const text = slideText(slide)
    if (text) candidates.push({ kind: 'deck', id: item.id, name: item.name, slide: i, text, words: tokens(text) })
  })
}

/* ------------------------------------------------------------ reading a frame */

/** The ticker across the top of the stream scrolls the week's notices all morning; it is not the operator's output. */
const TICKER_BELOW = 60
const lower = (frame) => frame.lines.filter((l) => l.y >= 480)
const shown = (frame) => frame.lines.filter((l) => l.y >= TICKER_BELOW)

/** The slide a frame shows, when its words are clearly one of them. */
const recognise = (frame) => {
  const said = tokens(shown(frame).map((l) => l.t).join(' '))
  if (said.size < 3) return null
  let best = null
  let second = 0
  for (const c of candidates) {
    let shared = 0
    for (const w of said) if (c.words.has(w)) shared += 1
    if (!best || shared > best.shared) {
      second = best?.shared ?? 0
      best = { ...c, shared }
    } else if (shared > second) second = shared
  }
  if (!best || best.shared < 3 || best.shared < said.size * 0.4 || best.shared === second) return null
  return best
}

const seen = frames.map((frame) => ({ at: frame.at, match: recognise(frame), frame }))

/* ------------------------------------------------------------ songs */

const GAP = 90
const runs = []
for (const { at, match } of seen) {
  if (match?.kind !== 'song') continue
  const run = runs.findLast((r) => r.id === match.id)
  if (run && at - run.endsAt <= GAP) {
    run.endsAt = at
    run.frames += 1
    if (!run.slides.includes(match.slide)) run.slides.push(match.slide)
  } else {
    runs.push({ id: match.id, name: match.name, list: match.list, at, endsAt: at, frames: 1, slides: [match.slide] })
  }
}
const songItems = new Map(plan.playlists.flatMap((l) => l.items).map((s) => [s.id, s]))
const listOf = new Map(plan.playlists.flatMap((l) => l.items.map((s) => [s.id, l.name])))
const lyricLines = (song) =>
  song.slides
    .flatMap((slide) => slideText(slide).split('\n'))
    .map((l) => l.trim())
    .filter(Boolean)

/*
 * Songs the screens did not show, by what was sung.
 *
 * The livestream carries lyrics for two songs of twenty-four; the rest were
 * sung over a camera shot. So the songs are also found in an independent
 * transcript of the whole recording — whisper Turbo, offline, with thirty
 * seconds of context, not the recogniser the app is being tested with — by
 * the word pairs each song's own lyrics share with forty-five seconds of it.
 * Pairs rather than words: "Lord", "you", "worthy" are in every song.
 */
const transcriptRuns = []
const transcript = one('--transcript')
if (transcript) {
  const cues = readCues(transcript)
  const seq = (text) => text.split(/\s+/).map(speechToken).filter(Boolean)
  const pairsOf = (words) => new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`))
  const songPairs = [...songItems.values()].map((song) => ({ song, pairs: pairsOf(seq(lyricLines(song).join('\n'))) }))
  const WIDTH = 45
  const STEP = 15
  const end = cues.at(-1)?.at ?? 0
  const assigned = []
  for (let from = 0; from < end; from += STEP) {
    const words = seq(
      cues
        .filter((c) => c.at >= from && c.at < from + WIDTH)
        .map((c) => c.text)
        .join(' ')
    )
    const heard = pairsOf(words)
    const ranked = songPairs
      .map(({ song, pairs }) => ({ song, shared: [...pairs].filter((p) => heard.has(p)).length }))
      .sort((a, b) => b.shared - a.shared)
    const [best, second] = ranked
    if (best && best.shared >= 3 && best.shared >= (second?.shared ?? 0) + 2) assigned.push({ at: from, song: best.song })
  }
  for (const { at, song } of assigned) {
    const run = transcriptRuns.findLast((r) => r.id === song.id)
    if (run && at - run.endsAt <= 60) run.endsAt = at + WIDTH
    else transcriptRuns.push({ id: song.id, at, endsAt: at + WIDTH, windows: 0 })
    transcriptRuns.findLast((r) => r.id === song.id).windows += 1
  }
  /*
   * One phrase is not a song. The windows overlap, so a sermon saying "the
   * name that is above every other name" once filled three of them with the
   * same three pairs of a thanksgiving song, and the truth had the preacher
   * singing it at 11:29. A singing is many of the song's pairs, heard across
   * several lines of the transcript and more than a moment. Not many different
   * pairs: "You are worthy of it all, from You are all things" is three once
   * the small words are gone.
   */
  const cuePairs = cues.map((c, i) => {
    const words = seq(c.text)
    const before = i > 0 ? seq(cues[i - 1].text).at(-1) : undefined
    return { at: c.at, pairs: pairsOf(before ? [before, ...words] : words) }
  })
  for (const run of transcriptRuns) {
    const lyric = songPairs.find((s) => s.song.id === run.id).pairs
    const hits = cuePairs.filter((c) => c.at >= run.at && c.at < run.endsAt && [...c.pairs].some((p) => lyric.has(p)))
    run.pairs = new Set(hits.flatMap((c) => [...c.pairs].filter((p) => lyric.has(p)))).size
    run.span = hits.length ? hits.at(-1).at - hits[0].at : 0
    run.lines = hits.length
    // Where the singing is, not where the windows that found it began.
    if (hits.length) {
      run.at = hits[0].at
      run.endsAt = hits.at(-1).at
    }
  }
}
const SUNG_PAIRS = 4
const SUNG_LINES = 4
const SUNG_SPAN = 20

/*
 * Each song once per singing: from the screens where they showed it, from
 * the transcript otherwise, and a transcript run that overlaps a screen run
 * of the same song is the same singing.
 */
const sung = [
  ...runs.filter((r) => r.frames >= 3).map((r) => ({ id: r.id, at: r.at, endsAt: r.endsAt, by: 'lyrics on the screens' })),
  ...transcriptRuns
    .filter((r) => r.windows >= 3 && r.pairs >= SUNG_PAIRS && r.lines >= SUNG_LINES && r.span >= SUNG_SPAN)
    .map((r) => ({ id: r.id, at: r.at, endsAt: r.endsAt, by: 'heard' }))
].sort((a, b) => a.at - b.at)
const kept = []
for (const s of sung) {
  const same = kept.find((k) => k.id === s.id && s.at <= k.endsAt + 60 && s.endsAt >= k.at - 60)
  if (same) {
    same.at = Math.min(same.at, s.at)
    same.endsAt = Math.max(same.endsAt, s.endsAt)
    if (s.by !== same.by) same.by = 'lyrics on the screens'
  } else kept.push({ ...s })
}
const songs = kept.map((s) => ({
  at: s.at,
  endsAt: s.endsAt,
  title: songItems.get(s.id).name,
  playlist: listOf.get(s.id),
  by: s.by,
  lines: lyricLines(songItems.get(s.id))
}))

/* ------------------------------------------------------------ scripture */

/*
 * A scripture on the screens carries its label: "ISAIAH 60:1 (NKJV)". Only
 * those lines are read, and never on a frame showing a deck's slide — the
 * sermon's own slides quote their verses, and that is the sermon deck on the
 * screens, not a verse put up. A display stays up for many frames and the
 * reader garbles some of them ("ISAIAH 60:14" for 60:1-4), so each display
 * is the run of frames carrying a label, read as its most common reference.
 */
const LABEL = /\((?:N?KJ|NIV|NLT|ESV|AMP|MSG|NASB|TPT|NOV)/i
const onDeck = new Set()
for (const spec of many('--pictures')) {
  for (const row of JSON.parse(readFileSync(spec.slice(spec.indexOf('=') + 1), 'utf8'))) if (row.c >= 0.8) onDeck.add(row.t)
}
const displays = []
for (const { at, match, frame } of seen) {
  if (match?.kind === 'deck' || onDeck.has(at)) continue
  const labels = shown(frame).filter((l) => LABEL.test(l.t))
  if (!labels.length) continue
  const refs = labels.flatMap((l) => parseReferences(l.t)).filter((r) => r.verse && !(r.verse === 1 && r.endVerse && r.endVerse > 20))
  const run = displays.at(-1)
  if (run && at - run.until <= 8) {
    run.until = at
    run.readings.push(...refs.map(formatRef))
  } else {
    displays.push({ at, until: at, readings: refs.map(formatRef) })
  }
}
const scriptures = []
for (const display of displays) {
  if (!display.readings.length) continue
  const counts = new Map()
  for (const r of display.readings) counts.set(r, (counts.get(r) ?? 0) + 1)
  const reference = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
  const last = scriptures.at(-1)
  if (last && last.reference === reference && display.at - last.until <= 60) {
    last.until = display.until
    continue
  }
  scriptures.push({ at: display.at, until: display.until, reference, spokenAs: 'on the screens' })
}

/* ------------------------------------------------------------ decks */

const screens = []
const note = (at, deck, slide, by) => {
  const last = screens.at(-1)
  if (last && last.deck === deck && last.slide === slide && at - last.until <= 6) {
    last.until = at
    return
  }
  screens.push({ at, until: at, deck, slide, by })
}
for (const { at, match } of seen) if (match?.kind === 'deck') note(at, match.name, match.slide, 'words')
for (const spec of many('--pictures')) {
  const at = spec.indexOf('=')
  const session = spec.slice(0, at).trim().toLowerCase()
  const deckName = plan.sessions.find((s) => s.name.toLowerCase().includes(session))?.presentation?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '')
  for (const row of JSON.parse(readFileSync(spec.slice(at + 1), 'utf8'))) {
    if (row.c >= 0.8 && (!duration || row.t <= duration)) note(row.t, deckName ?? session, row.slide - 1, 'picture')
  }
}
screens.sort((a, b) => a.at - b.at)

/* ------------------------------------------------------------ the parts */

const evidence = (session) => {
  if (session.playlist) return songs.filter((s) => s.playlist === session.playlist).map((s) => [s.at, s.endsAt, s.by === 'heard' ? 'heard' : 'screens'])
  if (session.presentation) {
    const deck = session.presentation.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').toLowerCase()
    return screens.filter((s) => s.deck.toLowerCase() === deck || deck.includes(s.deck.toLowerCase())).map((s) => [s.at, s.until, 'screens'])
  }
  return []
}
/*
 * A part is one stretch of the morning. Its evidence runs from the first sign
 * of it until a gap longer than this; a song from the opening set sung again
 * before the sermon is not the praise lasting an hour, and taking it as such
 * pushed the four parts after it onto the same second.
 */
const PART_GAP = 600
const segments = []
let lastShown = 0
for (const session of plan.sessions) {
  const spans = evidence(session)
    .filter(([from]) => from >= (segments.at(-1)?.at ?? 0))
    .sort((a, b) => a[0] - b[0])
  const stretch = []
  for (const span of spans) {
    if (stretch.length && span[0] - Math.max(...stretch.map(([, to]) => to)) > PART_GAP) break
    stretch.push(span)
  }
  const at = stretch.length ? stretch[0][0] : lastShown
  const how = stretch.some(([, , by]) => by === 'screens') ? 'screens' : stretch.length ? 'heard' : 'order'
  segments.push({ at: Math.max(0, at), kind: session.kind, name: session.name, evidence: how })
  if (stretch.length) lastShown = Math.max(...stretch.map(([, to]) => to))
}

const out = `.cache/runs/truth-${service}.json`
writeFileSync(
  out,
  `${JSON.stringify(
    {
      wav,
      duration,
      source: 'the operator\'s screens, read off the livestream',
      segments,
      songs,
      scriptures,
      screens,
      retimed: true
    },
    null,
    1
  )}\n`
)
console.log(
  `${service}: ${frames.length} frames; ${songs.length} songs, ${scriptures.length} scriptures, ${screens.length} deck screens, ${segments.length} parts -> ${out}`
)
for (const r of transcriptRuns) {
  const kept = r.windows >= 3 && r.pairs >= SUNG_PAIRS && r.lines >= SUNG_LINES && r.span >= SUNG_SPAN
  console.log(
    `  heard ${kept ? 'sung   ' : 'not sung'} ${Math.round(r.at)}-${Math.round(r.endsAt)}s ${songItems.get(r.id).name}: ` +
      `${r.windows} windows, ${r.pairs} pairs on ${r.lines} lines over ${Math.round(r.span)} s`
  )
}
