/**
 * What agreement rule should put a song on the screens.
 *
 * The shipped rule wants three lines in a row to name the same song. Over ten
 * recorded services that finds about a quarter of what was sung, and the
 * diagnostic in `song-recall` says why: almost nothing is lost to the lines
 * having to be consecutive, but a great deal sits at exactly two agreeing
 * lines. Whether to take two is not a judgement call — it is a measurement,
 * and it has to be made on both sides at once:
 *
 *   recall   songs put up while they were being sung
 *   wrong    songs put up at a time nobody was singing them
 *   invented songs put up for a congregation singing off the sheet entirely,
 *           where the honest answer is none and every match is a collision
 *
 * A rule that gains ten songs and invents three is not an improvement: a
 * congregation reading the wrong words is worse than reading none.
 *
 * Skipped without the recordings, which live outside the repository.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { makeId } from '../../src/shared/defaults'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import { songSlides, songbookFromText } from '../../src/main/services/docs/songbook'
import { SongIndex, shouldFollow } from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

const RUNS = '.cache/runs'
const OFF_SHEET = `${RUNS}/sweep-svc1.json`
/*
 * Every service on this machine, wherever its run was filed.
 *
 * The entry rules below were chosen against twelve services, and this read
 * one directory — so once the older runs were archived into `old/` it was
 * quietly comparing them against a single morning and printing the table as
 * though nothing had changed. A rule that looks best on one service is how the
 * bar gets lowered.
 *
 * The current directory wins where both hold a service, because that is the
 * newer run of it.
 */
const CORPUS = [`${RUNS}/old`, RUNS]
const found = new Map<string, string>()
for (const dir of CORPUS) {
  if (!existsSync(dir)) continue
  for (const f of readdirSync(dir)) {
    if (!/^suite-s\d+\.json$/.test(f)) continue
    const service = f.slice(6, -5)
    if (existsSync(`${RUNS}/truth-${service}.json`)) found.set(service, join(dir, f))
  }
}
const services = [...found.keys()].sort()
const runFile = (service: string): string => found.get(service) ?? `${RUNS}/suite-${service}.json`

interface Truth {
  songs: Array<{ at: number; endsAt?: number; title: string; lines?: string[] }>
}
interface Heard {
  t: number
  text: string
}

/** A rule for how much agreement enters a song. */
interface Rule {
  name: string
  lines: number
  /** Whether the agreeing lines must be unbroken. */
  consecutive: boolean
  windowMs: number
  /** Consecutive word pairs at least one of the agreeing lines must carry. */
  strongPairs?: number
}

const RULES: Rule[] = [
  { name: '3 in a row', lines: 3, consecutive: true, windowMs: 90_000 },
  { name: '2 in a row', lines: 2, consecutive: true, windowMs: 90_000 },
  { name: '2 in a row, one 2-pair', lines: 2, consecutive: true, windowMs: 90_000, strongPairs: 2 },
  { name: '2 in a row, one 3-pair', lines: 2, consecutive: true, windowMs: 90_000, strongPairs: 3 },
  { name: '3 in a row, one 2-pair', lines: 3, consecutive: true, windowMs: 90_000, strongPairs: 2 }
]

const libraryOf = (truth: Truth): ServiceItem[] => {
  const byTitle = new Map<string, { name: string; lines: string[] }>()
  for (const song of truth.songs) {
    const lines = (song.lines ?? []).map((l) => l.trim()).filter(Boolean)
    if (lines.length < 4) continue
    const key = song.title.toLowerCase().trim()
    const have = byTitle.get(key)
    if (!have || have.lines.length < lines.length) byTitle.set(key, { name: song.title, lines })
  }
  return [...byTitle.values()].map((s) => ({
    id: makeId(),
    kind: 'song',
    name: s.name,
    color: '#e0407a',
    slides: songSlides(s.lines, 2),
    arrangement: null,
    folderId: null,
    themeId: null,
    tags: [],
    createdAt: 0,
    updatedAt: 0
  }))
}

/** The church's own sheets, for the congregation that sang off them. */
const libraryFromSheets = (): ServiceItem[] => {
  const fixtures = join(__dirname, 'fixtures')
  return ['songs-first-service.pdf', 'thanksgiving-first-service.pdf'].flatMap(
    (name) =>
      songbookFromText(pdfText(new Uint8Array(readFileSync(join(fixtures, name)))).text, name, 2, []).items
  )
}

const heardFrom = (file: string): Heard[] => {
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  if (Array.isArray(raw.heard)) return raw.heard
  if (Array.isArray(raw.chunks)) return raw.chunks.map((c: { at: number; text: string }) => ({ t: c.at, text: c.text }))
  return []
}

/** Every song the rule would have put up, with when it went up. */
const entriesUnder = (rule: Rule, items: ServiceItem[], heard: Heard[]): Array<{ id: string; at: number }> => {
  const index = new SongIndex(items)
  const entered: Array<{ id: string; at: number }> = []
  /** Recent agreeing lines per song, for the windowed rules. */
  const tally = new Map<string, number[]>()
  let runId = ''
  let runFrom = 0
  let runLen = 0
  /** The most word-pairs any line of the current run carried. */
  let runBest = 0
  let position: { itemId: string; slideIndex: number } | null = null

  for (const line of heard) {
    const match = index.match(line.text, position)
    if (!match) continue
    const at = line.t * 1000
    const same = match.itemId === position?.itemId
    const ok = shouldFollow(match, same, true)
    if (same) {
      if (ok) position = { itemId: match.itemId, slideIndex: match.slideIndex }
      continue
    }

    let agreed = false
    if (rule.consecutive) {
      if (ok && match.itemId === runId && at - runFrom <= rule.windowMs) {
        runLen += 1
        runBest = Math.max(runBest, match.pairs)
      } else {
        runId = ok ? match.itemId : ''
        runFrom = at
        runLen = ok ? 1 : 0
        runBest = ok ? match.pairs : 0
      }
      agreed = runLen >= rule.lines && runBest >= (rule.strongPairs ?? 0)
      if (agreed) {
        runId = ''
        runLen = 0
        runBest = 0
      }
    } else {
      if (!ok) continue
      const hits = (tally.get(match.itemId) ?? []).filter((t) => at - t <= rule.windowMs)
      hits.push(at)
      tally.set(match.itemId, hits)
      agreed = hits.length >= rule.lines
      if (agreed) tally.set(match.itemId, [])
    }
    if (!agreed) continue
    entered.push({ id: match.itemId, at: line.t })
    position = { itemId: match.itemId, slideIndex: match.slideIndex }
  }
  return entered
}

const CHUNK = 300
const describeIf = services.length && existsSync(OFF_SHEET) ? describe : describe.skip

describeIf('how much agreement enters a song', () => {
  it('scores every rule for what it finds and what it invents', () => {
    const rows: string[] = []
    for (const rule of RULES) {
      let sung = 0
      let found = 0
      let wrongTime = 0
      const misses: string[] = []
      for (const svc of services) {
        const truth: Truth = JSON.parse(readFileSync(`${RUNS}/truth-${svc}.json`, 'utf8'))
        const heard = heardFrom(runFile(svc))
        const items = libraryOf(truth)
        if (!items.length) continue
        const byId = new Map(items.map((i) => [i.id, i.name.toLowerCase().trim()]))

        /** When each title was sung, to the nearest chunk, as the scorer sees it. */
        const windows = new Map<string, Array<[number, number]>>()
        for (const song of truth.songs) {
          if ((song.lines ?? []).length < 4) continue
          const key = song.title.toLowerCase().trim()
          const from = Math.floor(song.at / CHUNK) * CHUNK
          windows.set(key, [...(windows.get(key) ?? []), [from - 60, Math.max(song.endsAt ?? 0, from + CHUNK) + 120]])
        }
        sung += windows.size

        const entries = entriesUnder(rule, items, heard)
        for (const [title, spans] of windows) {
          if (entries.some((e) => byId.get(e.id) === title && spans.some(([a, b]) => e.at >= a && e.at <= b))) found += 1
        }
        for (const entry of entries) {
          const title = byId.get(entry.id) ?? ''
          const spans = windows.get(title) ?? []
          if (spans.some(([a, b]) => entry.at >= a && entry.at <= b)) continue
          wrongTime += 1
          // How far outside: a slide a minute early is the ground truth's
          // clock, a slide half an hour out is the wrong song.
          const gap = spans.length
            ? Math.min(...spans.map(([a, b]) => (entry.at < a ? a - entry.at : entry.at - b)))
            : Infinity
          misses.push(`${svc} ${title} ${Number.isFinite(gap) ? Math.round(gap) + 's outside' : 'never sung'}`)
        }
      }

      /*
       * The congregation singing songs on neither of the church's sheets: the
       * right number of slides is none.
       *
       * The whole recording, not its first four hundred seconds of four
       * thousand nine hundred. Six minutes was chosen when only that opening
       * was known to be off-sheet; the rest has since been checked, and the
       * one thing the shipped rule enters over the full length is "Come and
       * see" while the congregation sings it, which is a sheet song correctly
       * found. Everything outside that window is an invention.
       */
      const offSheet = entriesUnder(rule, libraryFromSheets(), heardFrom(OFF_SHEET)).filter(
        (e) => !(e.at >= 4300 && e.at <= 4420)
      ).length

      rows.push(
        `${rule.name.padEnd(22)} found ${String(found).padStart(3)}/${sung}  ` +
          `${String(Math.round((found / Math.max(1, sung)) * 100)).padStart(3)}%   ` +
          `wrong time ${String(wrongTime).padStart(3)}   invented off-sheet ${offSheet}` +
          (misses.length ? ['', ...misses].join('\n    ') : '')
      )
    }
    console.log(rows.join('\n'))
    expect(rows.length).toBe(RULES.length)
  })
})
