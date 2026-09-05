/**
 * Runs the detector over a clean transcript, to get something to grade against.
 *
 * The reference is whisper over the whole recording at once — no windowing, no
 * three-second cuts — so the text is as good as this machine can make it. The
 * references the detector finds in that are what a perfect live run would have
 * found. Comparing the live run against it separates two questions that were
 * being answered together: is the detector wrong, or did the audio pipeline
 * never give it the words.
 *
 *   TEXT=<path to .srt or .txt>   OUT=<path to .json>
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { invoke, launch } from './helpers'
import type { Detection } from '../../src/shared/types'

const TEXT = process.env.TEXT ?? ''
const OUT = process.env.OUT ?? ''

test.describe.configure({ timeout: 30 * 60_000 })

/** Plain sentences out of an SRT or a text file. */
function sentences(file: string): string[] {
  const raw = readFileSync(file, 'utf8')
  if (file.endsWith('.srt')) {
    /*
     * An SRT's own cues, not sentences split on punctuation.
     *
     * Whisper puts a full stop where it likes and sometimes barely at all: a
     * forty-five minute reading came back as twenty-six "sentences" of two
     * hundred words each, and a detector handed a paragraph that size finds
     * almost nothing — the ground truth was reading as one reference for the
     * whole sermon. A cue is a few seconds of speech, which is also the unit
     * the live pipeline works in.
     */
    const cues: string[] = []
    let current: string[] = []
    for (const line of raw.split(/\r?\n/)) {
      const text = line.trim()
      if (!text || /^\d+$/.test(text) || text.includes('-->')) {
        if (current.length) cues.push(current.join(' '))
        current = []
        continue
      }
      current.push(text)
    }
    if (current.length) cues.push(current.join(' '))
    return cues.filter(Boolean)
  }
  /*
   * Line breaks first, punctuation only as a fallback.
   *
   * A transcript written one utterance per line is already split the way it
   * was spoken, and splitting it again on full stops does nothing when there
   * are none — a 4,500 word service came through as a single "sentence", and
   * the detector reading one line that size found five references in a sermon
   * that gave far more.
   */
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length > 4) return lines
  return raw
    .replace(/\s+/g, ' ')
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

test('find every reference in a clean transcript', async () => {
  test.skip(!TEXT || !existsSync(TEXT), 'set TEXT to a transcript')
  const h = await launch()
  await invoke(h.page, 'settings:patch', {
    bible: {
      paraphrase: {
        enabled: true,
        strict: true,
        threshold: Number(process.env.THRESHOLD ?? '60')
      }
    }
  })

  const lines = sentences(TEXT)
  const found: Array<{ ref: string; kind: string; confidence: number; at: number }> = []

  /*
   * Two sentences at a time, overlapping by one, because a reference is
   * regularly split across a full stop — "Zechariah chapter four. Verse six."
   */
  for (let i = 0; i < lines.length; i += 1) {
    const window = [lines[i], lines[i + 1] ?? ''].join(' ').trim()
    const dets = await invoke<Detection[]>(h.page, 'transcribe:detect', window).catch(() => [])
    for (const d of dets) found.push({ ref: d.ref, kind: d.kind, confidence: d.confidence, at: i })
    if (i % 200 === 0) console.log(`  ${i} / ${lines.length} sentences`)
  }

  // One entry per reference per place it was named, not per parse.
  const unique = new Map<string, { ref: string; kind: string; times: number }>()
  let lastKey = ''
  for (const f of found) {
    const key = `${f.ref}@${f.at}`
    if (key === lastKey) continue
    lastKey = key
    const row = unique.get(f.ref) ?? { ref: f.ref, kind: f.kind, times: 0 }
    row.times += 1
    unique.set(f.ref, row)
  }

  const report = {
    text: TEXT,
    sentences: lines.length,
    distinct: unique.size,
    refs: [...unique.values()].sort((a, b) => b.times - a.times)
  }
  const out = OUT || `${TEXT}.refs.json`
  writeFileSync(out, JSON.stringify(report, null, 1))
  console.log(`GROUND TRUTH ${out}: ${report.distinct} distinct references over ${lines.length} sentences`)
  console.log('  ' + report.refs.slice(0, 30).map((r) => `${r.ref}(${r.times})`).join(', '))

  await h.close()
  expect(report.distinct).toBeGreaterThan(0)
})
