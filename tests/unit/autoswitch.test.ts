/**
 * Automatic switching (shared/autoswitch.ts), on a clock of the tests' own.
 *
 * The church's default, as the operator put it: keep the lead camera on air;
 * when something happens on another camera, cut to it and back; when the lead
 * leaves the stage, cover with the slides. A shot stays up for the shortest
 * shot at least, the operator's own cut is left alone for a while, and a run
 * of movement already shown is not shown twice.
 */
import { describe, expect, it } from 'vitest'
import type { AutoSwitchSettings } from '../../src/shared/types'
import {
  QUIET_GRACE_MS,
  decide,
  emptyMemory,
  heldBack,
  noteCut,
  noteEvent,
  observe,
  resolveRules,
  wanted,
  type SourceSignal,
  type SwitchMemory
} from '../../src/shared/autoswitch'

const LEAD = 'cam:lead'
const SIDE = 'cam:side'
const WIDE = 'cam:wide'
const SLIDES = 'slides'

const settings = (over: Partial<AutoSwitchSettings> = {}): AutoSwitchSettings => ({
  mode: 'auto',
  vision: 'offline',
  lead: LEAD,
  media: SLIDES,
  minShotSeconds: 4,
  manualHoldSeconds: 15,
  transition: 'cut',
  rules: [
    { id: 'cover', enabled: true, kind: 'cover', watch: LEAD, to: SLIDES, afterSeconds: 5, backSeconds: 3 },
    { id: 'act', enabled: true, kind: 'activity', sources: [SIDE, WIDE], level: 'medium', afterSeconds: 2, maxSeconds: 10 },
    { id: 'verse', enabled: true, kind: 'event', event: 'scripture', to: SLIDES, holdSeconds: 8 }
  ],
  ...over
})

const still: SourceSignal = { people: 1, motion: 0 }
const empty: SourceSignal = { people: 0, motion: 0 }
const moving: SourceSignal = { people: 2, motion: 0.2 }

/** Feeds signals every half second from `from` to `to`, and runs the switcher as Auto would. */
function run(
  s: AutoSwitchSettings,
  m: SwitchMemory,
  from: number,
  to: number,
  signals: (t: number) => Record<string, SourceSignal>,
  cuts: Array<[number, string, string | null]> = []
): SwitchMemory {
  for (let t = from; t <= to; t += 500) {
    m = observe(s, m, signals(t), t)
    const choice = decide(s, m, t)
    if (choice) {
      m = noteCut(m, choice.source, t, { ruleId: choice.ruleId, manual: false })
      cuts.push([t, choice.source, choice.ruleId])
    }
  }
  return m
}

describe('sources named by their part', () => {
  const byPart = settings({
    rules: [
      { id: 'cover', enabled: true, kind: 'cover', watch: '@lead', to: '@media', afterSeconds: 5, backSeconds: 3 },
      { id: 'act', enabled: true, kind: 'activity', sources: ['@cameras'], level: 'medium', afterSeconds: 2, maxSeconds: 10 },
      { id: 'verse', enabled: true, kind: 'event', event: 'scripture', to: '@media', holdSeconds: 8 }
    ]
  })

  it('are the lead, the media feed and every other camera there is', () => {
    const r = resolveRules(byPart, [LEAD, SIDE, WIDE, SLIDES])
    expect(r.rules).toEqual([
      expect.objectContaining({ id: 'cover', watch: LEAD, to: SLIDES }),
      expect.objectContaining({ id: 'act', sources: [SIDE, WIDE] }),
      expect.objectContaining({ id: 'verse', to: SLIDES })
    ])
  })

  it('a rule left with nothing to watch or cut to is dropped; a lead that is not there is none', () => {
    const r = resolveRules({ ...byPart, media: null }, [LEAD])
    expect(r.rules).toEqual([])
    expect(resolveRules({ ...byPart, lead: 'cam:gone' }, [SIDE]).lead).toBeNull()
  })

  it('a source named outright that is not there is dropped from the rule', () => {
    const r = resolveRules(settings(), [LEAD, SIDE, SLIDES])
    expect(r.rules.find((x) => x.id === 'act')).toMatchObject({ sources: [SIDE] })
  })
})

describe('the lead camera', () => {
  it('is on with nothing else wanted, and Off cuts to nothing', () => {
    const m = emptyMemory()
    expect(wanted(settings(), m, 0, (k) => (k === LEAD ? 'Pulpit' : k))).toEqual({ source: LEAD, ruleId: null, reason: 'Lead camera' })
    expect(decide(settings(), m, 0)?.source).toBe(LEAD)
    expect(decide(settings({ mode: 'off' }), m, 0)).toBeNull()
    expect(wanted(settings({ lead: null, rules: [] }), m, 0)).toBeNull()
  })
})

describe('covering an empty stage', () => {
  it('cuts to the slides once the lead has been empty long enough, and back once someone has been there long enough', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    let m = run(s, emptyMemory(), 0, 2000, () => ({ [LEAD]: still }), cuts)
    expect(cuts).toEqual([[0, LEAD, null]])
    // The preacher was last seen at 2 s, and is gone at 2.5 s.
    m = run(s, m, 2500, 6500, () => ({ [LEAD]: empty }), cuts)
    expect(cuts.length, 'covered before five seconds had passed').toBe(1)
    m = run(s, m, 7000, 9000, () => ({ [LEAD]: empty }), cuts)
    expect(cuts.at(-1)).toEqual([7000, SLIDES, 'cover'])
    // Back at 12 s: a glimpse is not enough, three seconds is.
    m = run(s, m, 12000, 14500, () => ({ [LEAD]: still }), cuts)
    expect(cuts.at(-1)?.[1]).toBe(SLIDES)
    run(s, m, 15000, 16000, () => ({ [LEAD]: still }), cuts)
    expect(cuts.at(-1)).toEqual([15000, LEAD, null])
  })

  it('never covers a camera whose people are not counted (movement only)', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    run(s, emptyMemory(), 0, 30000, () => ({ [LEAD]: { people: null, motion: 0 } }), cuts)
    expect(cuts).toEqual([[0, LEAD, null]])
  })

  it('a lead someone walks back to stays covered while they keep going in and out', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    let m = run(s, emptyMemory(), 0, 500, () => ({ [LEAD]: still }), cuts)
    m = run(s, m, 1000, 7000, () => ({ [LEAD]: empty }), cuts)
    expect(cuts.at(-1)?.[1]).toBe(SLIDES)
    run(s, m, 7500, 20000, (t) => ({ [LEAD]: Math.floor(t / 1000) % 2 ? still : empty }), cuts)
    expect(cuts.at(-1)?.[1]).toBe(SLIDES)
  })
})

describe('following movement', () => {
  it('cuts to a camera that has been moving long enough, and home after the longest shot', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    let m = run(s, emptyMemory(), 0, 4000, () => ({ [LEAD]: still, [SIDE]: still, [WIDE]: still }), cuts)
    // The choir stands on the side camera at 4.5 s.
    m = run(s, m, 4500, 30000, () => ({ [LEAD]: still, [SIDE]: moving, [WIDE]: still }), cuts)
    expect(cuts[1]).toEqual([6500, SIDE, 'act'])
    // Ten seconds of it at most, then the lead, and the same run of movement is not shown again.
    expect(cuts[2]).toEqual([16500, LEAD, null])
    expect(cuts).toHaveLength(3)
  })

  it('comes home when the movement stops, after a moment’s grace', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    let m = run(s, emptyMemory(), 0, 1000, () => ({ [LEAD]: still, [SIDE]: still }), cuts)
    m = run(s, m, 1500, 6000, () => ({ [LEAD]: still, [SIDE]: moving }), cuts)
    // Moving long enough at 3.5 s; the lead has had its four seconds at 4.
    expect(cuts.at(-1)).toEqual([4000, SIDE, 'act'])
    run(s, m, 6500, 12000, () => ({ [LEAD]: still, [SIDE]: still }), cuts)
    // Still from 6.5 s; the run ends after the grace, and the shot has had its four seconds.
    expect(cuts.at(-1)).toEqual([6500 + QUIET_GRACE_MS, LEAD, null])
  })

  it('a new run of movement is shown again', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    let m = run(s, emptyMemory(), 0, 1000, () => ({ [LEAD]: still, [SIDE]: still }), cuts)
    m = run(s, m, 1500, 14000, () => ({ [LEAD]: still, [SIDE]: moving }), cuts)
    m = run(s, m, 14500, 20000, () => ({ [LEAD]: still, [SIDE]: still }), cuts)
    run(s, m, 20500, 26000, () => ({ [LEAD]: still, [SIDE]: moving }), cuts)
    expect(cuts.filter(([, src]) => src === SIDE).map(([t]) => t)).toEqual([4000, 22500])
  })

  it('movement with nobody in it (lights, a screen) is not activity; the lead’s own movement is not either', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    run(s, emptyMemory(), 0, 20000, () => ({ [LEAD]: moving, [SIDE]: { people: 0, motion: 0.5 } }), cuts)
    expect(cuts).toEqual([[0, LEAD, null]])
  })

  it('a camera moving below the rule’s level is not activity', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    run(s, emptyMemory(), 0, 20000, () => ({ [LEAD]: still, [SIDE]: { people: 1, motion: 0.02 } }), cuts)
    expect(cuts).toHaveLength(1)
    const low = settings({ rules: settings().rules.map((r) => (r.kind === 'activity' ? { ...r, level: 'low' as const } : r)) })
    run(low, emptyMemory(), 0, 20000, () => ({ [LEAD]: still, [SIDE]: { people: 1, motion: 0.02 } }), cuts)
    expect(cuts.some(([, src]) => src === SIDE)).toBe(true)
  })
})

describe('what the app does', () => {
  it('a verse going up cuts to the slides for its hold, then home', () => {
    const s = settings()
    const cuts: Array<[number, string, string | null]> = []
    let m = run(s, emptyMemory(), 0, 5000, () => ({ [LEAD]: still }), cuts)
    m = noteEvent(m, 'scripture', 5200)
    run(s, m, 5500, 16000, () => ({ [LEAD]: still }), cuts)
    expect(cuts.slice(1)).toEqual([
      [5500, SLIDES, 'verse'],
      [13500, LEAD, null]
    ])
  })

  it('an event no rule names changes nothing', () => {
    const m = noteEvent(emptyMemory(), 'song', 0)
    expect(wanted(settings(), m, 100)?.source).toBe(LEAD)
  })
})

describe('the order of the rules, and what holds a change back', () => {
  it('the first rule that wants a source wins', () => {
    let m = observe(settings(), emptyMemory(), { [LEAD]: empty }, 0)
    m = noteEvent(m, 'scripture', 5000)
    expect(wanted(settings(), m, 6000)?.ruleId).toBe('cover')
    const verseFirst = settings({ rules: [...settings().rules].reverse() })
    expect(wanted(verseFirst, m, 6000)?.ruleId).toBe('verse')
  })

  it('a disabled rule wants nothing', () => {
    let m = observe(settings(), emptyMemory(), { [LEAD]: empty }, 0)
    m = noteEvent(m, 'scripture', 5000)
    const off = settings({ rules: settings().rules.map((r) => ({ ...r, enabled: false })) })
    expect(wanted(off, m, 6000)?.source).toBe(LEAD)
  })

  it('holds back for the shortest shot, and for a while after the operator cuts', () => {
    const s = settings()
    let m = noteCut(emptyMemory(), SIDE, 1000, { ruleId: null, manual: false })
    expect(heldBack(s, m, 3000)).toBe('shot')
    expect(decide(s, m, 3000)).toBeNull()
    expect(decide(s, m, 5000)?.source).toBe(LEAD)

    m = noteCut(m, WIDE, 10_000, { ruleId: null, manual: true })
    expect(heldBack(s, m, 20_000)).toBe('manual')
    expect(decide(s, m, 24_000)).toBeNull()
    expect(decide(s, m, 25_000)?.source).toBe(LEAD)
  })

  it('the operator cutting to what is already up still restarts the wait', () => {
    let m = noteCut(emptyMemory(), LEAD, 0, { ruleId: null, manual: false })
    m = noteCut(m, LEAD, 10_000, { ruleId: null, manual: true })
    expect(m.manualAt).toBe(10_000)
    const same = noteCut(m, LEAD, 12_000, { ruleId: null, manual: false })
    expect(same).toBe(m)
  })
})
