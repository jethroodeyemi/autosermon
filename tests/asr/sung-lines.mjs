/**
 * When each line of each song was sung, worked out afterwards from a whole
 * service read once (engine-pass.mjs).
 *
 * The follower has to decide as the room sings; this has the whole service and
 * hindsight, which is what makes it a ruler and not a second follower. Two
 * steps:
 *
 *   1. Which songs, and when. Windows of sung words are asked of the church's
 *      whole library (song-library.mjs `identify`, the matcher that was checked
 *      by hand against 210 sung songs), and runs of windows naming the same
 *      song become that song's stretch of the service.
 *   2. Which line, and when. Inside each stretch the heard words are lined up
 *      with the song's own words by Viterbi over a profile of the song: each
 *      key of each line a state, with steps forward, words the recogniser
 *      dropped, words it added, and jumps to the start of any line for a
 *      chorus sung again. Each word carries the second it began (the settling
 *      pass's token times), so a line begins when its first heard word did.
 *
 * Out: { songs: [{ itemId, name, from, to, confidence, lines: [{ slide, line,
 * from, heardFrom, to, keys, matched }] }] }, times in seconds of the service.
 * A line whose first words went unheard has `from` estimated back from the
 * first word that was heard, at the song's own pace; `heardFrom` is the word.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/sung-lines.mjs -- <engine.jsonl> <out.json> [--library <items.json>] [--print]
 */
import { readFileSync, writeFileSync } from 'node:fs'

const { SongLibrary } = await import('./song-library.mjs')
const { slideSignature } = await import('../../src/main/services/director/song-tracker.ts')
const { EDGE_SECONDS, alignToSong, heardWords, linesSung, loadSongs, paceOf, songStretches, withGlimpses } = await import('./sung-lines-lib.mjs')

const args = process.argv.slice(2).filter((a) => a !== '--')
const opt = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : fallback
}
const VALUED = new Set(['--library', '--glimpse'])
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.has(args[i - 1])))
const [engineFile, outFile] = positional
if (!engineFile || !outFile) {
  console.error('usage: sung-lines.mjs <engine.jsonl> <out.json> [--library items.json] [--print]')
  process.exit(1)
}
const LIBRARY = opt('library', '.cache/profiles/dev/library/items.json')
const PRINT = args.includes('--print')
/** Rolling re-reads of the same audio (glimpse-pass.mjs): more of the sung words, for the lines. */
const GLIMPSE = opt('glimpse', '')

/* ------------------------------------------------------------------ run --- */

const main = () => {
  const rows = readFileSync(engineFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
  const settledWords = heardWords(rows)
  const words = GLIMPSE
    ? withGlimpses(
        settledWords,
        readFileSync(GLIMPSE, 'utf8')
          .split(/\r?\n/)
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      )
    : settledWords
  const songs = loadSongs(LIBRARY)
  const library = new SongLibrary(songs.map((s) => ({ name: s.name, title: '', file: s.name, uuid: s.id, lines: s.lines.map((l) => l.text) })))
  const byId = new Map(songs.map((s) => [s.id, s]))

  // Which songs, on the settled words alone: the re-reads repeat words, and repetition is what identification must not trust.
  const stretches = songStretches(settledWords, library, songs)
  const result = []
  for (const stretch of stretches) {
    const song = byId.get(stretch.id)
    const obs = words.filter((w) => w.key && w.at >= stretch.from - EDGE_SECONDS && w.at <= stretch.to + EDGE_SECONDS)
    const aligned = alignToSong(song, obs)
    const sung = linesSung(song, obs, aligned)
    const pace = paceOf(sung)
    const lines = sung
      .map((l) => {
        const line = song.lines[l.li]
        return {
          slide: line.slide,
          line: line.line,
          from: Math.round((l.heardFrom - l.firstK * pace) * 100) / 100,
          heardFrom: l.heardFrom,
          to: l.to,
          keys: line.keys.length,
          matched: l.matched.size
        }
      })
      // A line is believed on two of its own words heard, or all of a short one.
      .filter((l) => l.matched >= 2 || (l.keys <= 2 && l.matched === l.keys))
    // Slides with the same words are the same slide to the room ("Forever and ever" five times over, a line printed twice).
    const slides = []
    const firstWith = new Map()
    for (let s = 0; s < song.slides; s += 1) {
      const own = song.lines.filter((l) => l.slide === s)
      const words = slideSignature(own.map((l) => l.keys))
      if (!firstWith.has(words)) firstWith.set(words, s)
      slides.push({ canon: firstWith.get(words), lines: own.length, lastKeys: own.length ? own[own.length - 1].keys.length : 0 })
    }
    result.push({ itemId: song.id, name: song.name, from: stretch.from, to: stretch.to, windows: stretch.windows, pairs: stretch.pairs, pace, slides, lines })
  }
  writeFileSync(outFile, JSON.stringify({ engine: engineFile, library: LIBRARY, songs: result }, null, 1))

  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  console.error(`${result.length} songs, ${result.reduce((n, s) => n + s.lines.length, 0)} lines`)
  for (const s of result) {
    console.error(`${clock(s.from)}-${clock(s.to)}  ${s.name}  (${s.lines.length} lines, ${s.windows} windows)`)
    if (PRINT)
      for (const l of s.lines)
        console.error(`    ${clock(l.from)} s${l.slide}.${l.line} ${l.matched}/${l.keys}  ${byId.get(s.itemId).lines.find((x) => x.slide === l.slide && x.line === l.line)?.text}`)
  }
}

main()
