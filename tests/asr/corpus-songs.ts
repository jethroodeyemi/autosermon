/**
 * The songs on a recorded service's playlist, taken from the church's library.
 *
 * The corpus used to build each playlist out of the service's own transcript:
 * whatever Gemini heard of a song became that song's slides. The app was asked
 * to follow words it had already been handed, a song heard for four lines was a
 * four-line song, and the lines nobody transcribed could never be found. On a
 * Sunday the operator loads the song from ProPresenter, so that is what the app
 * is given here — the file `tests/asr/song-library.mjs` matched each sung title
 * to, read by the same reader and cut into slides by the same function the
 * ProPresenter import uses.
 *
 * Three things the church's filing forces:
 *
 *   - One file often holds a whole medley. Five of the titles Gemini named in
 *     s08 — "In Every Situation", "We Have A Father", "Eh Eh Eh", "It No Mean
 *     Say", "Come Alive" — are one presentation, and so are five in s07 and four
 *     in s03. The playlist holds each file once, named with every title it
 *     stands for, so a scorer comparing names credits it for whichever of them
 *     is being sung.
 *   - Only `high` and `medium` matches are used. Read by hand those were right
 *     20 of 20 and 10 of 12; `low` was 4 of 9. A song below that keeps its
 *     transcribed words and is listed with the reason, so a playlist is never
 *     quietly short of a song the church sang.
 *   - A machine without the church's library still runs: every song keeps its
 *     transcribed words and `fallback` says why.
 *
 * Which titles are on the playlist is the old rule unchanged — heard for at
 * least four lines in some chunk, the rule `sungRuns` scores against — so the
 * two playlists differ in the words and in how many items carry them, never in
 * which songs the app is given.
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Slide } from '../../src/shared/types'
import { readPresentation, slidesFrom } from '../../src/main/services/docs/propresenter-read'
import { songSlides } from '../../src/main/services/docs/songbook'

/** Where the matcher files which library song each sung title is. */
export const MAP_FILE = '.cache/runs/song-library-map.json'

/** Where the church keeps its songs. Overridable for a machine that filed them elsewhere. */
export const songsDir = (): string =>
  process.env.PROPRESENTER_SONGS ?? join(homedir(), 'Documents', 'ProPresenter', 'Libraries', 'Songs')

const TRUSTED = new Set(['high', 'medium'])

/** Fewer heard lines than this and the song is not on the playlist, as before. */
const LINES_TO_KEEP = 4

export interface SungSong {
  at: number
  title: string
  lines?: string[]
}

export interface CorpusSong {
  /** Every title in `sungAs`, joined. */
  name: string
  sungAs: string[]
  slides: Slide[]
  /** The library file, or null where the transcript supplied the words. */
  library: string | null
}

export interface CorpusPlaylist {
  songs: CorpusSong[]
  /** Every title on the playlist, lower-cased, whichever source it came from. */
  titles: Set<string>
  /** Titles whose words came from the library. */
  fromLibrary: number
  /** Titles that kept their transcribed words, and why. */
  fromTranscript: Array<{ title: string; why: string }>
  /** Why nothing came from the library, when nothing did. */
  fallback: string | null
}

export interface CorpusOptions {
  /** 'transcript' builds the old playlist, for comparing the two. */
  from?: string
  dir?: string
  mapFile?: string
}

interface MapRow {
  sung: string
  confidence: string
  file: string | null
}

const keyOf = (title: string): string => title.toLowerCase().trim()

export const corpusSongs = (
  truth: { songs?: SungSong[] },
  svc: string,
  options: CorpusOptions = {}
): CorpusPlaylist => {
  const dir = options.dir ?? songsDir()
  const mapFile = options.mapFile ?? MAP_FILE
  const sung = truth.songs ?? []

  // The fullest chunk of each title, in the order the titles were first heard.
  const heard = new Map<string, { title: string; lines: string[] }>()
  for (const song of sung) {
    const lines = (song.lines ?? []).map((l) => l.trim()).filter(Boolean)
    if (lines.length < LINES_TO_KEEP) continue
    const key = keyOf(song.title)
    const have = heard.get(key)
    if (!have) heard.set(key, { title: sung.find((s) => keyOf(s.title) === key)?.title ?? song.title, lines })
    else if (have.lines.length < lines.length) have.lines = lines
  }
  // A service that sang nothing has no playlist, and nothing fell back.
  if (!heard.size) return { songs: [], titles: new Set(), fromLibrary: 0, fromTranscript: [], fallback: null }

  let fallback =
    options.from === 'transcript'
      ? 'the transcript was asked for'
      : !existsSync(dir)
        ? `no songs folder at ${dir}`
        : !existsSync(mapFile)
          ? `no ${mapFile} — write it with tests/asr/song-library.mjs -- --write`
          : null
  let rows: MapRow[] = []
  if (!fallback) {
    rows = JSON.parse(readFileSync(mapFile, 'utf8')).services?.[svc] ?? []
    if (!rows.length) fallback = `${svc} is not in ${mapFile}`
  }

  const songs: CorpusSong[] = []
  const byFile = new Map<string, CorpusSong>()
  const fromTranscript: CorpusPlaylist['fromTranscript'] = []
  let fromLibrary = 0
  const transcribed = (title: string, lines: string[], why: string): void => {
    fromTranscript.push({ title, why })
    songs.push({ name: title, sungAs: [title], slides: songSlides(lines, 2), library: null })
  }

  for (const [key, { title, lines }] of heard) {
    if (fallback) {
      transcribed(title, lines, fallback)
      continue
    }
    const row = rows.find((r) => keyOf(r.sung) === key)
    if (!row) {
      transcribed(title, lines, 'the matcher has no row for it')
      continue
    }
    if (!TRUSTED.has(row.confidence) || !row.file) {
      transcribed(title, lines, `matched ${row.confidence}`)
      continue
    }
    const held = byFile.get(row.file)
    if (held) {
      held.sungAs.push(title)
      held.name = held.sungAs.join(' / ')
      fromLibrary += 1
      continue
    }
    const path = join(dir, row.file)
    const parsed = existsSync(path) ? readPresentation(new Uint8Array(readFileSync(path))) : null
    const slides = parsed ? slidesFrom(parsed) : []
    // Thirteen songs in the library are pictures of the words, not the words.
    if (!slides.length) {
      transcribed(title, lines, parsed ? `${row.file} holds no words` : `${row.file} is not in the folder`)
      continue
    }
    const song: CorpusSong = { name: title, sungAs: [title], slides, library: row.file }
    byFile.set(row.file, song)
    songs.push(song)
    fromLibrary += 1
  }

  return { songs, titles: new Set(heard.keys()), fromLibrary, fromTranscript, fallback }
}
