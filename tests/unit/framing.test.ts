/**
 * A video input's framing (shared/framing.ts): the zoom, pan and tilt drawn
 * as a transform that never shows past the picture's edge, kept only when it
 * changes something, and Auto framing keeping to one person, easing, holding
 * when they are lost a moment and going back to the set shot after.
 */
import { describe, expect, it } from 'vitest'
import {
  FOLLOW,
  aimAt,
  coerceFraming,
  followStep,
  framingRoom,
  framingTransform,
  framingWords,
  pickSubject,
  springStep,
  startFollow,
  type PersonBox
} from '../../src/shared/framing'
import { coerceInputs } from '../../src/shared/inputs'

const HD = { w: 1920, h: 1080 }
const person = (x: number, y: number, w = 0.1, h = 0.4, score = 0.9): PersonBox => ({ x, y, w, h, score })

describe('framing, saved', () => {
  it('is kept only when it changes the picture, within its bounds', () => {
    expect(coerceFraming(undefined)).toBeUndefined()
    expect(coerceFraming({ zoom: 1, x: 0.5, y: 0.5, follow: false })).toBeUndefined()
    expect(coerceFraming({ zoom: 9, x: -1, y: 2, follow: true })).toEqual({ zoom: 4, x: 0, y: 1, follow: true })
    expect(coerceFraming({ zoom: 'x', follow: true })).toEqual({ zoom: 1, x: 0.5, y: 0.5, follow: true })
  })

  it('goes through the settings with the input, and inputs without it read as before', () => {
    const inputs = coerceInputs({
      video: [
        { id: 'a', name: 'A', device: 'Cam', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false, framing: { zoom: 2, x: 0.3, y: 0.4, follow: true } },
        { id: 'b', name: 'B', device: 'Cam', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }
      ],
      audio: []
    })
    expect(inputs.video[0].framing).toEqual({ zoom: 2, x: 0.3, y: 0.4, follow: true })
    expect('framing' in inputs.video[1]).toBe(false)
  })

  it('reads as Settings → Inputs shows it', () => {
    expect(framingWords({ zoom: 2.04, x: 0.3, y: 0.4, follow: true })).toEqual({ zoom: 2, pan: -40, tilt: 20, autoFraming: true })
  })
})

describe('the framed picture', () => {
  it('changes nothing for the whole picture', () => {
    expect(framingTransform(HD, { w: 1920, h: 1080 }, 'cover', { zoom: 1, x: 0.5, y: 0.5 })).toBeNull()
    expect(framingTransform({ w: 0, h: 0 }, { w: 1920, h: 1080 }, 'cover', { zoom: 2, x: 0.5, y: 0.5 })).toBeNull()
  })

  it('zooms about the middle and brings the place aimed at to it', () => {
    // At 2×, a 1920 px wide box shows half the picture; x 0.3 is 0.2 left of the middle: 0.2 × 1920 × 2 = 768 px.
    expect(framingTransform(HD, { w: 1920, h: 1080 }, 'cover', { zoom: 2, x: 0.3, y: 0.5 })).toBe('translate(768px, 0px) scale(2)')
  })

  it('never shows past the picture’s edge', () => {
    // At 2× the middle can move only a quarter either way.
    expect(framingRoom(HD, { w: 1920, h: 1080 }, 'cover', 2)).toMatchObject({ x: [0.25, 0.75], y: [0.25, 0.75] })
    expect(framingTransform(HD, { w: 1920, h: 1080 }, 'cover', { zoom: 2, x: 0, y: 1 })).toBe('translate(960px, -540px) scale(2)')
  })

  it('pans a narrow box across a wide picture without zooming', () => {
    // A camera box beside a slide: the cover fit shows about half the picture's width, so a person off to one side can be brought in at 1×.
    const box = { w: 576, h: 666 }
    const room = framingRoom(HD, box, 'cover', 1)!
    expect(room.x[0]).toBeCloseTo(0.2432, 3)
    expect(room.y).toEqual([0.5, 0.5])
    expect(framingTransform(HD, box, 'cover', { zoom: 1, x: 0.3, y: 0.2 })).toBe('translate(236.8px, 0px) scale(1)')
  })

  it('keeps a contained picture within where it was drawn', () => {
    // Bars above and below: the picture moves only as far as its own edges.
    const room = framingRoom(HD, { w: 1000, h: 1000 }, 'contain', 2)!
    expect(room.x[0]).toBeCloseTo(0.25)
    expect(room.x[1]).toBeCloseTo(0.75)
    expect(room.y[0]).toBeCloseTo(0.25)
  })
})

describe('Auto framing', () => {
  const set = { zoom: 2, x: 0.5, y: 0.5, follow: true }

  it('picks the largest person, nearer the middle, and keeps to them while someone else comes in', () => {
    const first = pickSubject([person(0.05, 0.2, 0.1, 0.5), person(0.45, 0.2, 0.1, 0.5)], null)
    expect(first?.x).toBe(0.45)
    const later = pickSubject([person(0.1, 0.2, 0.12, 0.6), person(0.5, 0.21, 0.1, 0.5)], first)
    expect(later?.x).toBe(0.5)
  })

  it('does not take someone far off for the person lost', () => {
    expect(pickSubject([person(0.9, 0.2)], person(0.2, 0.2))).toBeNull()
  })

  it('aims across at their middle and down so the head is near the top', () => {
    const aim = aimAt(person(0.6, 0.2, 0.1, 0.5), 2)
    expect(aim.x).toBeCloseTo(0.65)
    // Half the picture shows; the head 12% of that below the top: 0.2 − 0.06 + 0.25.
    expect(aim.y).toBeCloseTo(0.39)
  })

  it('moves the shot only for a real move, holds when they are lost a moment, and goes back after', () => {
    let s = startFollow(set)
    s = followStep(s, [person(0.6, 0.2)], 0, set)
    expect(s.target.x).toBeCloseTo(0.65)
    // A small shift of weight: the shot stays.
    const still = followStep(s, [person(0.61, 0.2)], 200, set)
    expect(still.target.x).toBe(s.target.x)
    // Lost a moment: it stays.
    const held = followStep(s, [], FOLLOW.holdMs - 100, set)
    expect(held.target.x).toBe(s.target.x)
    // Lost for good: back to the pan and tilt set.
    const back = followStep(held, [], FOLLOW.holdMs + 300, set)
    expect(back.subject).toBeNull()
    expect(back.target).toEqual({ x: 0.5, y: 0.5, zoom: 2 })
  })

  it('is not taken for a box a fraction of their size nearby', () => {
    expect(pickSubject([person(0.42, 0.5, 0.03, 0.06)], person(0.4, 0.2, 0.1, 0.4))).toBeNull()
  })

  it('keeps up with a person walking, a little ahead rather than behind, and settles when they stop', () => {
    let s = startFollow(set)
    const misses: number[] = []
    let t = 0
    // Walking right at a tenth of the picture a second for 3 s, looked at four times a second.
    for (; t <= 3000; t += 250) {
      const x = 0.3 + (0.1 * t) / 1000
      s = followStep(s, [person(x - 0.05, 0.2)], t, set)
      if (t >= 1000) misses.push(s.target.x - x)
    }
    // Never more than a few hundredths off: within the stillness the shot keeps, either way.
    expect(Math.max(...misses.map(Math.abs))).toBeLessThan(0.05)
    // Then standing at 0.6.
    for (; t <= 5000; t += 250) s = followStep(s, [person(0.55, 0.2)], t, set)
    expect(Math.abs(s.target.x - 0.6)).toBeLessThanOrEqual(FOLLOW.still / set.zoom + 1e-9)
  })

  it('keeps to them as they turn round beside someone of about their height', () => {
    let s = startFollow(set)
    let t = 0
    // Walking left to 0.2, then back right; a narrower figure stands at 0.12.
    const at = (ms: number): number => (ms <= 2000 ? 0.4 - (0.1 * ms) / 1000 : 0.2 + (0.1 * (ms - 2000)) / 1000)
    for (; t <= 4000; t += 250) s = followStep(s, [person(at(t) - 0.06, 0.2, 0.12, 0.24), person(0.085, 0.28, 0.075, 0.2)], t, set)
    expect(s.subject!.x + s.subject!.w / 2).toBeCloseTo(at(4000), 1)
  })

  it('does not drift onto someone smaller behind them as they walk past', () => {
    let s = startFollow(set)
    let t = 0
    for (; t <= 4000; t += 250) {
      const x = 0.3 + (0.1 * t) / 1000
      // A smaller figure standing behind, at 0.5, that the walker passes.
      s = followStep(s, [person(x - 0.05, 0.2, 0.1, 0.4), person(0.48, 0.35, 0.04, 0.18)], t, set)
    }
    expect(s.subject!.h).toBeGreaterThan(0.35)
    expect(s.subject!.x + s.subject!.w / 2).toBeGreaterThan(0.65)
  })
})

describe('the easing', () => {
  it('settles on the aim without overshooting', () => {
    let at = 0
    let speed = 0
    let most = 0
    for (let i = 0; i < 240; i++) {
      ;({ at, speed } = springStep(at, speed, 1, 1 / 60))
      most = Math.max(most, at)
    }
    expect(at).toBeCloseTo(1, 3)
    expect(most).toBeLessThanOrEqual(1.0005)
  })
})
