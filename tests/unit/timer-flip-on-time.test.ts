/**
 * The clock changes the screens on the second, not up to a quarter of a
 * second after it (zero-latency campaign, 17 Dec 2026).
 *
 * The timer looked every 250 ms from whenever the app started, so the second
 * shown on every screen, the stage's "Time up" and auto play's move to the next
 * session all came a fixed part of a quarter second late: 135 ms at the median
 * on this laptop (bench-timer), the same for the whole of a run. Each of these
 * starts the clock 120 ms after one of those looks, so the old clock is 130 ms
 * late at every second; on time is within a few milliseconds.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings } from '../../src/shared/defaults'
import type { Schedule, Session, Settings, TimerState } from '../../src/shared/types'

/** How long after the moment itself a change may reach the screens. */
const ON_TIME_MS = 3

const T0 = new Date(2026, 11, 17, 10, 0, 0).getTime()

describe('the timer changing the screens on the second', () => {
  let root = ''
  let timer: Awaited<typeof import('../../src/main/services/timer')>['default']
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const call = async <T,>(key: string, ...args: unknown[]): Promise<T> => (await handlers.get(key)!(...args)) as T
  /** Every state the clock sent, and when. */
  const sent: Array<{ at: number; state: TimerState }> = []
  /** The stage messages it put up, and when. */
  const stage: Array<{ at: number; text: string | null }> = []
  let stageUp: { text: string; at: number } | null = null
  const settings: Settings = defaultSettings()
  let ctx: ServiceContext

  /** To 120 ms after one of the old clock's looks (every 250 ms from register). */
  const toPhase = (): void => {
    const phase = (Date.now() - T0) % 250
    vi.advanceTimersByTime((120 - phase + 250) % 250)
  }

  beforeAll(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    root = mkdtempSync(join(tmpdir(), 'timer-flip-'))
    ctx = {
      paths: { root },
      handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
      emit: (e: { type: string; state?: TimerState }) => {
        if (e.type === 'timer:state' && e.state) sent.push({ at: Date.now(), state: e.state })
      },
      toast: () => undefined,
      settings: () => settings,
      services: {
        program: {
          state: () => ({ stageMessage: stageUp }),
          setStageMessage: (text: string | null) => {
            stage.push({ at: Date.now(), text })
            stageUp = text ? { text, at: Date.now() } : null
          },
          clearSlide: () => undefined
        }
      }
    } as unknown as ServiceContext
    timer = (await import('../../src/main/services/timer')).default
    await timer.register(ctx)
    vi.advanceTimersByTime(1_000)
  })

  afterAll(async () => {
    vi.useRealTimers()
    // A settings save the clock began on real files may still be writing: it finishes before the clock is put away and its folder goes.
    await new Promise((resolve) => setTimeout(resolve, 200))
    await timer.dispose?.()
    rmSync(root, { recursive: true, force: true })
  })

  it('shows each second of a countdown at the moment it begins', async () => {
    await call('timer:set', { mode: 'countdown', duration: 10 })
    toPhase()
    const from = sent.length
    await call('timer:start')
    const startedAt = Date.now()
    vi.advanceTimersByTime(10_500)
    await call('timer:pause')
    const flips = sent.slice(from + 1).filter((s) => s.state.running)
    // Zero may be sent as -0 (Math.ceil of a hair under it), which every screen shows as 0.
    expect(flips.map((s) => s.state.remaining + 0)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0])
    for (const flip of flips) {
      // The moment the time left fell to the second shown.
      const due = startedAt + (10 - flip.state.remaining) * 1000
      expect(flip.at - due).toBeGreaterThanOrEqual(0)
      expect(flip.at - due).toBeLessThanOrEqual(ON_TIME_MS)
    }
  })

  it('counts on past zero on the second too', async () => {
    await call('timer:set', { mode: 'countdown', duration: 2, allowOverrun: true })
    toPhase()
    const from = sent.length
    await call('timer:start')
    const startedAt = Date.now()
    vi.advanceTimersByTime(5_500)
    await call('timer:pause')
    const flips = sent.slice(from + 1).filter((s) => s.state.running)
    expect(flips.map((s) => s.state.remaining + 0)).toEqual([1, 0, -1, -2, -3])
    for (const flip of flips) {
      // Rounded up above zero and toward zero below it (displaySeconds): -1 from a second past the end.
      const due = startedAt + (2 - flip.state.remaining) * 1000
      expect(flip.at - due).toBeGreaterThanOrEqual(0)
      expect(flip.at - due).toBeLessThanOrEqual(ON_TIME_MS)
    }
  })

  it('puts "Time up" on the stage at its second', async () => {
    settings.display.stageMessage.auto = { show: true, text: 'Time up', seconds: 5, hide: true }
    await call('timer:set', { mode: 'countdown', duration: 8 })
    toPhase()
    const from = stage.length
    await call('timer:start')
    const startedAt = Date.now()
    // Five seconds before the end of eight: three seconds in.
    vi.advanceTimersByTime(2_900)
    expect(stage.length).toBe(from)
    vi.advanceTimersByTime(3_000)
    await call('timer:pause')
    const shown = stage.slice(from).filter((s) => s.text === 'Time up')
    expect(shown).toHaveLength(1)
    expect(shown[0].at - (startedAt + 3_000)).toBeGreaterThanOrEqual(0)
    expect(shown[0].at - (startedAt + 3_000)).toBeLessThanOrEqual(ON_TIME_MS)
    settings.display.stageMessage.auto = { ...settings.display.stageMessage.auto, show: false }
    await call('timer:reset')
  })

  it('moves to the next session the moment the one running ends', async () => {
    const parts: Session[] = [
      { id: 'a', name: 'a', duration: 10, triggered: false },
      { id: 'b', name: 'b', duration: 60, triggered: false }
    ]
    await call('timer:setSchedule', { id: 'sched', name: 'Sunday', sessions: parts, updatedAt: 0 } as unknown as Schedule)
    await call('timer:set', { autoPlay: true })
    toPhase()
    ctx.services.timer!.startSession('a')
    const endsAt = (ctx.services.timer!.state() as TimerState).targetAt!
    expect(endsAt).toBe(Date.now() + 10_000)
    const from = sent.length
    vi.advanceTimersByTime(10_500)
    const moved = sent.slice(from).find((s) => s.state.currentSessionId === 'b')
    expect(moved).toBeDefined()
    expect(moved!.at - endsAt).toBeGreaterThanOrEqual(0)
    expect(moved!.at - endsAt).toBeLessThanOrEqual(ON_TIME_MS)
    await call('timer:set', { autoPlay: false })
    await call('timer:pause')
  })

  it('sets no timer at all while the clock is stopped', async () => {
    await call('timer:reset')
    // Past the settings save the calls above asked for.
    vi.advanceTimersByTime(1_000)
    expect(vi.getTimerCount()).toBe(0)
  })
})
