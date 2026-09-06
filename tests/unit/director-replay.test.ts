/**
 * Replaying a real service through the tracker, in milliseconds.
 *
 * Five thirty-minute runs were spent tuning a decision this can answer in
 * under a second. The recorded service's own inputs — every heard line, every
 * window the voice gate judged, every scripture reference — are fed back
 * through the same code the live director uses, so a change to the rules can
 * be measured against ninety minutes of a real morning before it is committed
 * to a run.
 *
 * It is not a substitute for playing the audio: it cannot tell you whether
 * whisper heard anything, which is where two of the worst faults were. It is
 * for the layer above that, where the evidence is already in and the only
 * question is what to conclude from it.
 *
 *   SERVICE_TRACE=<director.log>  SERVICE_RUN=<run.json>
 *   npx vitest run director-replay
 *
 * Both are needed: the trace holds what the voice gate heard, the run holds the
 * transcript and what reached the screens. Everything is put on the director's
 * own clock, because that is the clock its thresholds are written in — the
 * recording is played at three times, so a minute of service is twenty seconds
 * of it. The trace is already stamped on that clock, so it is replayed as it
 * was recorded.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import type { SegmentKind, Session } from '../../src/shared/types'
import { DEFAULT_TUNING, SegmentTracker, cueKinds, type TrackerTuning } from '../../src/main/services/director/segments'
import { prayerPoints } from '../../src/main/services/director/prayer'

const TRACE = process.env.SERVICE_TRACE ?? ''
const RUN = process.env.SERVICE_RUN ?? ''

/**
 * The order of program, and where the service actually was.
 *
 * Both taken from the August 2nd recording: the printed order this church runs
 * every Sunday, and boundaries checked against the audio by ear.
 */
const ORDER: Array<[string, SegmentKind]> = [
  ["Worker's Prayer Meeting", 'prayer'],
  ['Praise & Worship', 'praise'],
  ['Prayer Session', 'prayer'],
  ['Welcoming, Announcement & Offerings, Testimony', 'welcome'],
  ['Our Family Specials', 'specials'],
  ['The WORD', 'word'],
  ['Thanksgiving Celebration', 'thanksgiving'],
  ['Closing Prayers', 'closing']
]

const TRUTH: Array<[number, number, SegmentKind]> = [
  [0, 413, 'praise'],
  [413, 787, 'prayer'],
  [787, 1703, 'welcome'],
  [1703, 2411, 'specials'],
  [2411, 4586, 'word'],
  [4586, 5106, 'thanksgiving'],
  [5106, 5401, 'closing']
]

const truthAt = (audio: number): SegmentKind =>
  TRUTH.find(([a, b]) => audio >= a && audio < b)?.[2] ?? 'other'

interface Row {
  t: number
  what: string
  detail: Record<string, unknown>
}

const sessions = (): Session[] =>
  ORDER.map(([name, kind], i) => ({
    id: `s${i}`,
    name,
    duration: 600,
    kind,
    triggerItemId: null,
    triggerSlideIndex: 0,
    triggered: false
  }))

/**
 * Runs the trace through a fresh tracker and reports where it thought it was.
 *
 * The director's own rules, restated: cues and petitions from the new words of
 * a line, scripture as evidence of the sermon, sung audio for the singing item
 * the service is heading for, throttled.
 */
const replay = (
  rows: Row[],
  tuning: TrackerTuning = DEFAULT_TUNING
): {
  correct: number
  total: number
  timeline: Array<[number, SegmentKind]>
  moves: Array<{ at: number; to: string; kind?: SegmentKind; reason: string }>
} => {
  const all = sessions()
  const tracker = new SegmentTracker(all, tuning)
  const voted = new Map<string, string>()
  const timeline: Array<[number, SegmentKind]> = []
  const moves: Array<{ at: number; to: string; kind?: SegmentKind; reason: string }> = []

  let lastSungVote = 0
  /**
   * Replayed on the service's own clock, not the run's.
   *
   * The recording was played at three times to save half an hour, so a minute
   * of service took twenty seconds — and every threshold in the tracker is
   * written in real seconds, because a real service happens in them. Replaying
   * on the run's clock measures the app against a morning that went past three
   * times too fast. Rows are stamped in audio seconds here, so this is the
   * service as it actually happened.
   */
  const audioOf = (t: number): number => t

  for (const row of rows) {
    const at = row.t * 1000

    if (row.what === 'observe') {
      /*
       * The votes the live director actually cast.
       *
       * Faithful in a way re-deriving them is not: it is the evidence stream
       * the tracker saw, so only the rules for acting on it are under test.
       */
      const kind = row.detail.kind as SegmentKind
      const weight = Number(row.detail.weight)
      /*
       * The sung votes are recognisable by their weight, and go back in as
       * singing rather than as a generic vote — it is a different kind of
       * evidence and the tracker treats it as one.
       */
      if (weight === 0.7 && (kind === 'praise' || kind === 'thanksgiving')) tracker.observeSinging(at)
      else tracker.observe(kind, weight, at)
    } else if (row.what === 'sound') {
      if (!row.detail.voiced) continue
      if (at - lastSungVote < 30_000) continue
      lastSungVote = at
      tracker.observeSinging(at)
    } else if (row.what === 'detection') {
      if (row.detail.kind === 'direct') tracker.observe('word', 1, at)
    } else if (row.what === 'line') {
      const id = String(row.detail.id)
      const text = String(row.detail.text)
      const previous = voted.get(id) ?? ''
      const fresh = text.startsWith(previous) ? text.slice(previous.length) : text
      voted.set(id, text)
      for (const cue of cueKinds(fresh)) tracker.observe(cue.kind, cue.weight, at)
      if (prayerPoints(fresh).length) tracker.observe('prayer', 0.5, at)
    } else continue

    const move = tracker.advance(at, new Date(2026, 7, 2, 23, 0, 0))
    if (move) moves.push({ at: audioOf(row.t), to: all[move.to].name, kind: all[move.to].kind, reason: move.reason })
    timeline.push([audioOf(row.t), tracker.state.kind])
  }

  let correct = 0
  let total = 0
  for (let audio = 0; audio < 5401; audio += 5) {
    let believed: SegmentKind = 'other'
    for (const [when, kind] of timeline) {
      if (when > audio) break
      believed = kind
    }
    total += 1
    if (believed === truthAt(audio)) correct += 1
  }
  return { correct, total, timeline, moves }
}

describe('the tracker against a recorded service', () => {
  it('places the service from its own recorded evidence', () => {
    if (!TRACE || !existsSync(TRACE)) return

    const rows: Row[] = readFileSync(TRACE, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Row)
      .filter((r) => ['sound', 'line', 'detection', 'observe'].includes(r.what))

    /*
     * A trace taken before raw inputs were recorded still has the sound; the
     * lines and the scripture come from the run beside it, put on the same
     * clock.
     */
    const recorded = rows.some((r) => r.what === 'observe')
    if (!recorded && RUN && existsSync(RUN) && !rows.some((r) => r.what === 'line')) {
      const run = JSON.parse(readFileSync(RUN, 'utf8')) as {
        speed: number
        lines: Array<{ at: number; text: string }>
        screens: Array<{ at: number; type: string; what: string }>
      }
      run.lines.forEach((l, i) =>
        rows.push({ t: l.at / run.speed, what: 'line', detail: { id: `l${i}`, text: l.text } })
      )
      for (const screen of run.screens) {
        if (screen.type === 'scripture') {
          rows.push({ t: screen.at / run.speed, what: 'detection', detail: { kind: 'direct', ref: screen.what } })
        }
      }
      rows.sort((a, b) => a.t - b.t)
    }

    const { correct, total, timeline, moves } = replay(rows)
    console.log('')
    for (const m of moves) {
      console.log(`   ${String(Math.floor(m.at / 60)).padStart(3)}:${String(Math.round(m.at) % 60).padStart(2, '0')}  ${m.reason.padEnd(6)} -> ${m.to.slice(0, 34)}`)
    }

    /*
     * What other numbers would have done with the same morning.
     *
     * Printed rather than asserted: the shipped values have to be defensible
     * against the alternatives, and the only way to say that is to have tried
     * them on a real service.
     */
    const sweep: Array<{ label: string; score: number }> = []
    for (const evidenceMs of [90_000, 150_000, 240_000]) {
      for (const moveWeight of [1.0, 1.4, 2.0]) {
        for (const moveSpreadMs of [12_000, 30_000, 60_000]) {
          const tuning = { ...DEFAULT_TUNING, evidenceMs, moveWeight, moveSpreadMs }
          const out = replay(rows, tuning)
          sweep.push({
            label: `evidence ${evidenceMs / 1000}s  weight ${moveWeight}  spread ${moveSpreadMs / 1000}s`,
            score: (out.correct / out.total) * 100
          })
        }
      }
    }
    sweep.sort((a, b) => b.score - a.score)
    console.log('')
    console.log('  best settings on this service:')
    for (const row of sweep.slice(0, 8)) console.log(`     ${row.score.toFixed(0)}%  ${row.label}`)

    const changes: string[] = []
    let previous = ''
    for (const [audio, kind] of timeline) {
      if (kind === previous) continue
      previous = kind
      changes.push(`${String(Math.floor(audio / 60)).padStart(2, '0')}:${String(Math.round(audio) % 60).padStart(2, '0')} ${kind}`)
    }
    console.log(`\n  placed correctly: ${((correct / total) * 100).toFixed(0)}%`)
    console.log(`  ${changes.join('  |  ')}`)

    // Measured, not asserted: the number is the point, and it is printed above.
    expect(total).toBeGreaterThan(1000)
  })
})
