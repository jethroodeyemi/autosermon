/**
 * The verse detector on a few lines of words, for the verse audit (8 Dec 2026):
 * what the normaliser makes of them, what the parser reads, and what the
 * detector raises when they arrive as the transcription host hands them over.
 *
 *   PROBE=<json file: [{ "t": seconds, "text": "...", "final": false }, ...]>
 *   npx vitest run --config tests/asr/vitest.asr.config.ts tests/asr/verse-probe.test.ts
 *
 * Each entry is the whole paragraph so far, as transcription/index.ts gives it:
 * unsettled ones go to onProvisionalLine, settled ones to onFinalLine (with the
 * settled paragraphs before it, inside ninety seconds, as director-pass does).
 * No director: the singing and session gates are not in this.
 */
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { Verse, VerseRef } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'
import { createDetector, normaliseForDetection } from '../../src/main/services/transcription/detect'
import { parseReferences } from '../../src/main/services/bible/parser'

vi.mock('../../src/main/ipc', () => ({ onMainEvent: () => () => undefined }))

const PROBE = process.env.PROBE ?? ''

it.runIf(Boolean(PROBE))('probes the detector', async () => {
  const steps: Array<{ t: number; text: string; final?: boolean; id?: string }> = JSON.parse(readFileSync(PROBE, 'utf8'))
  const kjv = JSON.parse(readFileSync('.cache/profiles/dev/bibles/KJV.json', 'utf8')) as {
    books: Array<{ index: number; name: string }>
    verses: Array<{ b: number; c: number; v: number; t: string }>
  }
  const bookName = new Map(kjv.books.map((b) => [b.index, b.name]))
  const chapterRows = new Map<string, Array<{ v: number; t: string }>>()
  for (const row of kjv.verses) {
    const key = `${row.b}:${row.c}`
    if (!chapterRows.has(key)) chapterRows.set(key, [])
    chapterRows.get(key)!.push({ v: row.v, t: row.t })
  }
  const versesOf = (_translation: string, ref: VerseRef): Verse[] => {
    const name = bookName.get(ref.bookIndex)
    if (!name) return []
    const first = Math.max(1, Math.trunc(ref.verse) || 1)
    const last = ref.endVerse !== undefined && !ref.endChapter ? Math.max(first, Math.trunc(ref.endVerse)) : first
    return (chapterRows.get(`${ref.bookIndex}:${ref.chapter}`) ?? [])
      .filter((r) => r.v >= first && r.v <= last)
      .slice(0, 40)
      .map((r) => ({ ref: `${name} ${ref.chapter}:${r.v}`, bookIndex: ref.bookIndex, book: name, chapter: ref.chapter, verse: r.v, text: r.t, translation: 'KJV' }))
  }
  vi.useFakeTimers()
  const start = Date.now()
  const settings = defaultSettings()
  const ctx = {
    settings: () => settings,
    emit: () => undefined,
    toast: () => undefined,
    services: {
      bible: { parse: (text: string) => parseReferences(text), verses: versesOf, semantic: async () => [] },
      director: { state: () => ({ singingNow: false, segmentKind: 'word' }) }
    }
  } as unknown as ServiceContext
  const out: string[] = []
  const at = (): string => ((Date.now() - start) / 1000).toFixed(2)
  const detector = createDetector(ctx, (d) =>
    out.push(`${at()} RAISED ${d.ref} ${d.kind} ${d.confidence}${d.chapterOpening ? ' chapterOpening' : ''}${d.settled === false ? ' unsettled' : ''}`)
  )
  detector.reset()
  const finals: Array<{ id: string; at: number; text: string }> = []
  let n = 0
  for (const step of steps) {
    const wait = Math.round(step.t * 1000) - (Date.now() - start)
    if (wait > 0) await vi.advanceTimersByTimeAsync(wait)
    const text = step.text.replace(/\s+/g, ' ').trim()
    out.push(`${at()} ${step.final ? 'FINAL' : 'unsettled'}: ${text}`)
    out.push(`        normalised: ${normaliseForDetection(text, !step.final)}`)
    out.push(`        parsed: ${JSON.stringify(parseReferences(normaliseForDetection(text, !step.final)).map((r) => `${r.book} ${r.chapter}:${r.verse ?? ''}${r.endVerse ? `-${r.endVerse}` : ''}`))}`)
    if (!step.final) detector.onProvisionalLine(text, Date.now())
    else {
      n += 1
      const id = step.id ?? `p${n}`
      const now = Date.now()
      const kept = finals.filter((f) => f.id !== id && now - f.at < 90_000)
      finals.length = 0
      finals.push(...[...kept, { id, at: now, text }].slice(-3))
      detector.onFinalLine(finals.map((f) => f.text).join(' '), Date.now())
    }
  }
  await vi.advanceTimersByTimeAsync(8000)
  vi.useRealTimers()
  console.log(out.join('\n'))
  expect(true).toBe(true)
})
