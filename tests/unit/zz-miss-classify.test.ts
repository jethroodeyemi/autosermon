/* TEMPORARY: classify every missed scripture across every recorded service. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseReferences, formatRef } from '../../src/main/services/bible/parser'
import { normaliseForDetection } from '../../src/main/services/transcription/detect'
import { repairHeardBooks } from '../../src/main/services/transcription/books-heard'
import { sameRef } from '../../tests/asr/refs.mjs'

const R = resolve(__dirname, '../../.cache/runs')
const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

describe('classify', () => {
  it('writes a report', () => {
    const replayed = JSON.parse(readFileSync(resolve(R, 'zz-replay-detections.json'), 'utf8')) as Record<string, { offset: number; detections: Array<{ at: number; ref: string; kind: string; source: string }> }>
    const runs: Array<{ id: string; run: string }> = []
    for (let i = 1; i <= 14; i++) {
      const id = 's' + String(i).padStart(2, '0')
      for (const p of [`suite-${id}.json`, `old/suite-${id}.json`, `suite-${id}-small.json`, `suite-${id}-gemini.json`]) {
        if (existsSync(resolve(R, p)) && existsSync(resolve(R, `truth-${id}.json`))) runs.push({ id, run: p })
      }
    }
    const lines: string[] = []
    const rows: unknown[] = []
    for (const r of runs) {
      const suite = JSON.parse(readFileSync(resolve(R, r.run), 'utf8'))
      const truth = JSON.parse(readFileSync(resolve(R, `truth-${r.id}.json`), 'utf8'))
      const offset = typeof suite.report?.from === 'number' ? suite.report.from : 0
      const heard = (suite.heard ?? []).map((h: { t: number; text: string }) => ({ t: h.t + offset, text: h.text }))
      const shown = (suite.shown ?? []).filter((s: { type: string }) => s.type === 'scripture')
      const dets = replayed[r.run]?.detections ?? []
      const segMin = (suite.segments ?? []).length ? Math.min(...suite.segments.map((e: { at: number }) => e.at)) : 0
      const playedFrom = (offset || segMin) - 30
      const raw = (truth.scriptures ?? []).filter((s: { at: number }) => s.at >= playedFrom)
      const read = new Map<string, { ref: string; at: number; spokenAs: string; by: string }>()
      for (const s of raw) {
        const key = String(s.reference).toLowerCase().trim()
        const cur = read.get(key)
        if (!cur || cur.at > s.at) read.set(key, { ref: s.reference, at: s.at, spokenAs: s.spokenAs, by: s.locatedBy })
      }
      let up = 0
      const missed: Array<{ ref: string; at: number; spokenAs: string; by: string }> = []
      for (const x of [...read.values()].sort((a, b) => a.at - b.at)) {
        if (shown.some((v: { what: string; at: number }) => sameRef(v.what, x.ref) && v.at >= x.at - 120 && v.at <= x.at + 300)) up += 1
        else missed.push(x)
      }
      lines.push(`\n${'='.repeat(100)}\n${r.id}  ${r.run}   unique-read ${read.size}  shown ${up}  missed ${missed.length}   (played from ${mmss(playedFrom)})`)
      for (const m of missed) {
        const win = heard.filter((h: { t: number }) => h.t >= m.at - 75 && h.t <= m.at + 90)
        const winText = win.map((h: { text: string }) => h.text).join(' ')
        const near = dets.filter((d) => d.at >= m.at - 120 && d.at <= m.at + 300)
        const hitInReplay = near.filter((d) => sameRef(d.ref, m.ref))
        let windowRefs: string[] = []
        try {
          const seeds = new Set([winText, normaliseForDetection(winText), normaliseForDetection(repairHeardBooks(winText))])
          const got = new Set<string>()
          for (const s of seeds) for (const ref of parseReferences(s)) got.add(formatRef(ref))
          windowRefs = [...got]
        } catch { windowRefs = ['<parse error>'] }
        const windowHit = windowRefs.filter((x) => sameRef(x, m.ref))
        lines.push(`\n  -- ${mmss(m.at)}  TRUTH ${m.ref}   [${m.by}]  spokenAs: "${m.spokenAs}"`)
        lines.push(`     replay tier1 near: ${near.map((d) => `${mmss(d.at)}=${d.ref}`).join(', ') || '(none)'}`)
        lines.push(`     replay HIT: ${hitInReplay.length ? 'YES' : 'no'}    window-parse HIT: ${windowHit.length ? 'YES' : 'no'}`)
        lines.push(`     window refs: ${windowRefs.join(' | ') || '(none)'}`)
        lines.push(`     heard[${mmss(m.at - 75)}..${mmss(m.at + 90)}]: ${winText.replace(/\s+/g, ' ').slice(0, 1400)}`)
        rows.push({ svc: r.id, run: r.run, at: m.at, ref: m.ref, by: m.by, spokenAs: m.spokenAs, replayHit: hitInReplay.length > 0, windowHit: windowHit.length > 0, nearRefs: near.map((d) => d.ref), windowRefs, heard: winText })
      }
    }
    writeFileSync(resolve(R, 'zz-miss-report.txt'), lines.join('\n'))
    writeFileSync(resolve(R, 'zz-miss-rows.json'), JSON.stringify(rows, null, 1))
    expect(rows.length).toBeGreaterThan(0)
  }, 600_000)
})
