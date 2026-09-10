/**
 * The verse detector, run over what the app actually heard.
 *
 * The counterpart of `tests/asr/song-replay.mjs`: a replay of a service costs
 * an hour of wall clock, which is the wrong price for a question about tier 1.
 * Every completed run kept the lines the driver delivered, so the detector can
 * be asked the same questions again in a second — real whisper output off real
 * church audio, buffering and voice gate included.
 *
 * Off by default. It reads every recorded run on the machine, takes minutes,
 * and writes its answers to `.cache/runs`, none of which belongs in the unit
 * suite:
 *
 *   VERSE_REPLAY=1 npx vitest run verse-replay
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { BibleDocument, Verse, VerseRef } from '../../src/shared/types'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { parseReferences } from '../../src/main/services/bible/parser'
import { createDetector } from '../../src/main/services/transcription/detect'

let text: Map<string, string>

beforeAll(() => {
  const kjv = JSON.parse(
    readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')
  ) as BibleDocument
  text = new Map(kjv.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
})

const versesFor = (translation: string, ref: VerseRef): Verse[] => {
  const book = bookByIndex(ref.bookIndex ?? 0) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return []
  const first = Math.max(1, ref.verse ?? 1)
  const last = Math.min(ref.endVerse ?? first, verseCount(book.index, ref.chapter))
  const out: Verse[] = []
  for (let verse = first; verse <= last; verse += 1) {
    const found = text.get(`${book.index}|${ref.chapter}|${verse}`)
    if (found === undefined) continue
    out.push({ ref: `${book.name} ${ref.chapter}:${verse}`, bookIndex: book.index, book: book.name, chapter: ref.chapter, verse, text: found, translation })
  }
  return out
}

const DETECT_WINDOW_MS = 90_000
const DETECT_PARAGRAPHS = 3

const replay = (lines: Array<{ t: number; text: string }>): Array<{ at: number; ref: string; kind: string; source: string }> => {
  const found: Array<{ at: number; ref: string; kind: string; source: string }> = []
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const detector = createDetector(
    {
      settings: () => ({
        bible: { defaultTranslation: 'KJV', paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minChunkWords: 6, maxChunkWords: 0 } }
      }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined }, director: undefined }
    } as never,
    (d) => found.push({ at: Date.now() / 1000, ref: d.ref, kind: d.kind, source: String(d.sourceText).slice(-160) })
  )
  detector.reset()
  let recent: Array<{ id: string; at: number; text: string }> = []
  let now = 0
  for (const line of lines) {
    const target = Math.max(0, Math.round(line.t * 1000))
    if (target > now) { vi.advanceTimersByTime(target - now); now = target }
    const at = Date.now()
    recent = [...recent, { id: String(at), at, text: line.text.replace(/\s+/g, ' ').trim() }]
      .filter((l) => at - l.at < DETECT_WINDOW_MS)
      .slice(-DETECT_PARAGRAPHS)
    detector.onFinalLine(recent.map((l) => l.text).join(' '))
  }
  vi.advanceTimersByTime(10_000)
  vi.useRealTimers()
  return found
}

describe.skipIf(!process.env.VERSE_REPLAY)('the verse detector over recorded services', () => {
  it('replays every recorded service', () => {
    const R = resolve(__dirname, '../../.cache/runs')
    const runs: Array<{ id: string; run: string }> = []
    for (let i = 1; i <= 14; i++) {
      const id = 's' + String(i).padStart(2, '0')
      for (const p of [`suite-${id}.json`, `old/suite-${id}.json`, `suite-${id}-small.json`, `suite-${id}-gemini.json`]) {
        if (existsSync(resolve(R, p)) && existsSync(resolve(R, `truth-${id}.json`))) runs.push({ id, run: p })
      }
    }
    const out: Record<string, unknown> = {}
    for (const r of runs) {
      const suite = JSON.parse(readFileSync(resolve(R, r.run), 'utf8'))
      const offset = typeof suite.report?.from === 'number' ? suite.report.from : 0
      const lines = (suite.heard ?? []).map((h: { t: number; text: string }) => ({ t: h.t, text: h.text }))
      const detections = replay(lines).map((d) => ({ ...d, at: Math.round(d.at + offset) }))
      out[r.run] = { offset, lines: lines.length, detections }
      // eslint-disable-next-line no-console
      console.log(`${r.run}: ${lines.length} lines -> ${detections.length} tier-1 detections`)
    }
    writeFileSync(resolve(R, '../../.cache/runs/zz-replay-detections.json'), JSON.stringify(out, null, 1))
    expect(Object.keys(out).length).toBeGreaterThan(0)
  }, 600_000)
})

/*
 * The same, from a follower log: every line the director saw, unsettled lines
 * to onProvisionalLine and settled paragraphs joined the way
 * transcription/index.ts joins them. A run's `heard` keeps only settled lines,
 * and on the GPU most verses go up from unsettled words — 19 of 25 on the
 * second run of s14 — so a replay of `heard` misses the path that puts most of
 * them up. On 10 Sep 2026 this checked two detector fixes against both GPU
 * runs of s14, 273 detections, before they were committed.
 *
 *   VERSE_FOLLOW=.cache/runs/follow-s14.jsonl FROM=1229 npx vitest run verse-replay
 */
describe.skipIf(!process.env.VERSE_FOLLOW)('the verse detector over a follower log', () => {
  it('prints every detection, with the path that raised it', () => {
    const from = Number(process.env.FROM ?? '0')
    const events = readFileSync(resolve(process.env.VERSE_FOLLOW as string), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      })
      .filter((e) => e && e.k === 'line' && typeof e.text === 'string')

    const found: Array<{ at: number; ref: string; settled: boolean | undefined }> = []
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const detector = createDetector(
      {
        settings: () => ({
          bible: { defaultTranslation: 'KJV', paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minChunkWords: 6, maxChunkWords: 0 } }
        }),
        services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined }, director: undefined }
      } as never,
      (d) => found.push({ at: Date.now(), ref: d.ref, settled: d.settled })
    )
    detector.reset()
    let recent: Array<{ id: string; at: number; text: string }> = []
    let now = 0
    for (const e of events) {
      if (e.at > now) {
        vi.advanceTimersByTime(e.at - now)
        now = e.at
      }
      const clean = e.text.replace(/\s+/g, ' ').trim()
      if (!clean) continue
      if (!e.final) {
        detector.onProvisionalLine(e.text, e.at)
        continue
      }
      recent = [...recent.filter((l) => l.id !== e.id), { id: e.id, at: e.at, text: clean }]
        .filter((l) => e.at - l.at < DETECT_WINDOW_MS)
        .slice(-DETECT_PARAGRAPHS)
      detector.onFinalLine(recent.map((l) => l.text).join(' '), e.at)
    }
    vi.advanceTimersByTime(10_000)
    vi.useRealTimers()

    const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
    for (const d of found) {
      // eslint-disable-next-line no-console
      console.log(`${mmss(from + d.at / 1000).padStart(6)}  ${d.ref.padEnd(22)} ${d.settled === false ? 'unsettled' : 'settled'}`)
    }
    expect(events.length).toBeGreaterThan(0)
  }, 300_000)
})
