/**
 * Timer modes and every option that governs them.
 *
 * The timer is what keeps a service on schedule, so each mode is exercised
 * against the real clock rather than asserted from configuration. "count to a
 * wall-clock time" in particular has edge cases — a target already past today,
 * midnight rollover — that only show up when you actually run it.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Schedule, TimerState } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

const state = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const set = (patch: unknown): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:set', patch)

/** "HH:MM" a given number of minutes from now, on a 24-hour clock. */
function clockIn(minutes: number): string {
  const d = new Date(Date.now() + minutes * 60_000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

test.describe('countdown mode', () => {
  test('counts down in real time', async () => {
    await set({ mode: 'countdown', duration: 60 })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')

    const first = (await state()).remaining
    await h.page.waitForTimeout(2200)
    const later = (await state()).remaining

    expect(first).toBeLessThanOrEqual(60)
    expect(later).toBeLessThan(first - 1)
    await invoke(h.page, 'timer:pause')
  })

  test('reset returns the full duration', async () => {
    await set({ mode: 'countdown', duration: 300 })
    await invoke(h.page, 'timer:reset')
    const s = await state()
    expect(Math.round(s.remaining)).toBe(300)
    expect(s.running).toBe(false)
  })
})

test.describe('count to a wall-clock time', () => {
  test('resolves a target later today', async () => {
    const target = clockIn(30)
    await set({ mode: 'countto', targetTime: target })
    await invoke(h.page, 'timer:reset')
    const s = await state()

    expect(s.mode).toBe('countto')
    expect(s.targetTime).toBe(target)
    // ~30 minutes out, allowing for the minute boundary either side.
    expect(s.remaining).toBeGreaterThan(28 * 60)
    expect(s.remaining).toBeLessThan(31 * 60)
  })

  test('a target already past today rolls over to tomorrow rather than going negative', async () => {
    // This is the case that matters: a 09:00 service target set at 14:00 must
    // not show a huge negative number on the platform display.
    const past = clockIn(-90)
    await set({ mode: 'countto', targetTime: past })
    await invoke(h.page, 'timer:reset')
    const s = await state()

    expect(s.remaining).toBeGreaterThan(0)
    // Tomorrow at that time is a bit under 24h away.
    expect(s.remaining).toBeGreaterThan(22 * 3600)
    expect(s.remaining).toBeLessThan(24 * 3600)
  })

  test('counts down against the wall clock while running', async () => {
    await set({ mode: 'countto', targetTime: clockIn(10) })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')

    const first = (await state()).remaining
    await h.page.waitForTimeout(2200)
    const later = (await state()).remaining

    expect(later).toBeLessThan(first - 1)
    await invoke(h.page, 'timer:pause')
  })

  test('normalises loosely typed times', async () => {
    for (const [input, expected] of [
      ['9:5', '09:05'],
      ['09:05', '09:05'],
      ['23:59', '23:59']
    ] as const) {
      const s = await set({ mode: 'countto', targetTime: input })
      expect(s.targetTime, `"${input}" should normalise`).toBe(expected)
    }
  })

  test('switching back to countdown restores the configured duration', async () => {
    await set({ mode: 'countto', targetTime: clockIn(45) })
    await set({ mode: 'countdown', duration: 120 })
    await invoke(h.page, 'timer:reset')
    const s = await state()
    expect(s.mode).toBe('countdown')
    expect(Math.round(s.remaining)).toBe(120)
  })
})

test.describe('transport', () => {
  test('pause holds the clock and resume continues from there', async () => {
    await set({ mode: 'countdown', duration: 120 })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')
    await h.page.waitForTimeout(1200)
    await invoke(h.page, 'timer:pause')

    const held = (await state()).remaining
    await h.page.waitForTimeout(1200)
    expect((await state()).remaining).toBeCloseTo(held, 0)

    await invoke(h.page, 'timer:start')
    await h.page.waitForTimeout(1200)
    expect((await state()).remaining).toBeLessThan(held)
    await invoke(h.page, 'timer:pause')
  })
})

test.describe('overrun', () => {
  test('allowOverrun lets the clock pass zero into negative', async () => {
    await set({ mode: 'countdown', duration: 1, allowOverrun: true })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')
    await h.page.waitForTimeout(2600)

    const s = await state()
    expect(s.remaining, 'should be counting past zero').toBeLessThan(0)
    await invoke(h.page, 'timer:pause')
  })

  test('without overrun the clock stops at zero', async () => {
    await set({ mode: 'countdown', duration: 1, allowOverrun: false })
    await invoke(h.page, 'timer:reset')
    await invoke(h.page, 'timer:start')
    await h.page.waitForTimeout(2600)

    const s = await state()
    expect(s.remaining).toBeGreaterThanOrEqual(0)
    expect(s.remaining).toBeLessThanOrEqual(1)
    await invoke(h.page, 'timer:pause')
  })
})

test.describe('schedule options', () => {
  test('starting a session counts down to when it is meant to end, and adopts its duration', async () => {
    const schedule = await invoke<Schedule[]>(h.page, 'library:snapshot').then(
      (snap) => (snap as unknown as { schedules: Schedule[] }).schedules
    )
    const [sheet] = schedule
    const first = sheet?.sessions[0]
    expect(first, 'the seeded schedule should have a session').toBeTruthy()
    // Printed to start this minute. The seeded times are a Sunday morning's, and from 10:32 the first of them is over.
    const start = clockIn(0)
    await invoke(h.page, 'timer:setSchedule', { ...sheet, sessions: sheet!.sessions.map((s) => (s.id === first!.id ? { ...s, start } : s)) })

    await invoke(h.page, 'timer:startSession', first!.id)
    const s = await state()
    expect(s.currentSessionId).toBe(first!.id)
    // A countdown to a time of day: the session's end, to the second (session-times.ts).
    expect(s.mode).toBe('countto')
    expect(s.targetAt).toBe(new Date().setHours(Number(start.slice(0, 2)), Number(start.slice(3)), 0, 0) + first!.duration * 1000)
    expect(s.running).toBe(true)
    await invoke(h.page, 'timer:pause')
  })

  test('resetting triggers clears the fired flags', async () => {
    await invoke(h.page, 'timer:resetTriggers')
    const snap = (await invoke(h.page, 'library:snapshot')) as { schedules: Schedule[] }
    for (const session of snap.schedules[0]?.sessions ?? []) {
      expect(session.triggered ?? false).toBe(false)
    }
  })

  test('every transport option round-trips through timer:set', async () => {
    for (const [key, value] of [
      ['autoPlay', true],
      ['allowOverrun', false],
      ['useDurations', true],
      ['triggerOnce', false]
    ] as const) {
      const s = await set({ [key]: value })
      expect(s[key], `${key} should be ${value}`).toBe(value)
    }
    // A narrow patch must not disturb its siblings.
    const before = await state()
    const after = await set({ duration: 90 })
    expect(after.autoPlay).toBe(before.autoPlay)
    expect(after.useDurations).toBe(before.useDurations)
  })
})
