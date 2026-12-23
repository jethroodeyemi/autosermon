/**
 * A session counts down to when it is meant to end, not a length started
 * whenever the app moved into it (src/shared/session-times.ts; the user, 17
 * Dec 2026: "timer switching should use countdown to time not countdown so
 * times are absolute", and a late switch "adds the new timer on top").
 *
 * The rule on its own, then the real timer service running it.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { clockNear, plannedSeconds, sessionEndsAt, type SessionTiming } from '../../src/shared/session-times'
import type { Schedule, Session, TimerState } from '../../src/shared/types'
import { startTimers, type TimerRig } from './timer-rig'

const session = (id: string, start: string | undefined, minutes: number): Session => ({
  id,
  name: id,
  start,
  duration: minutes * 60,
  triggered: false
})

/** Welcome 10:00 (5), praise 10:05 (20), sermon 10:25 (40), an untimed altar call (10), close 11:15 (10). */
const order = (): Session[] => [
  session('welcome', '10:00', 5),
  session('praise', '10:05', 20),
  session('sermon', '10:25', 40),
  session('altar', undefined, 10),
  session('close', '11:15', 10)
]

/** 17 Dec 2026 at a time of day, local. */
const at = (clock: string, seconds = 0): number => {
  const [h, m] = clock.split(':').map(Number)
  return new Date(2026, 11, 17, h, m, seconds).getTime()
}

const timing = (began: number, patch: Partial<SessionTiming> = {}): SessionTiming => ({
  began,
  now: began,
  policy: 'none',
  useDurations: true,
  ...patch
})

describe('when a part is meant to end', () => {
  it('ends a part with a printed time at its printed end, however late it was entered', () => {
    const end = at('11:05')
    expect(sessionEndsAt(order(), 2, timing(at('10:25')))).toBe(end)
    // Recognised in the room two minutes in, or started by hand ten minutes late: the same end.
    expect(sessionEndsAt(order(), 2, timing(at('10:27')))).toBe(end)
    expect(sessionEndsAt(order(), 2, timing(at('10:35')))).toBe(end)
    // And begun early, the printed end still.
    expect(sessionEndsAt(order(), 2, timing(at('10:22')))).toBe(end)
  })

  it('ends a part with no printed time its length after it really began', () => {
    const began = at('10:47', 20)
    expect(sessionEndsAt(order(), 3, timing(began, { now: at('10:48', 30) }))).toBe(began + 10 * 60_000)
  })

  it('with Use durations off, ends a printed part at the next printed start', () => {
    const list = order()
    list[1].duration = 15 * 60
    expect(plannedSeconds(list, 1, false)).toBe(20 * 60)
    expect(sessionEndsAt(list, 1, timing(at('10:06'), { useDurations: false }))).toBe(at('10:25'))
    expect(sessionEndsAt(list, 1, timing(at('10:06'), { useDurations: true }))).toBe(at('10:20'))
  })

  it('gives a part its whole length from when it began under Shift', () => {
    const began = at('10:31')
    expect(sessionEndsAt(order(), 2, timing(began, { policy: 'shift' }))).toBe(began + 40 * 60_000)
  })

  it('under Compress, shares what is left of the morning among the parts still to come when late', () => {
    // Printed to end at 11:25 (close 11:15 + 10). Sermon entered at 10:35, ten minutes late:
    // sermon 40 + altar 10 + close 10 = 60 minutes planned in the 50 left.
    const began = at('10:35')
    const end = sessionEndsAt(order(), 2, timing(began, { policy: 'compress' }))
    expect(end).toBe(began + Math.round(40 * 60_000 * (50 / 60)))
    // On time or early: the printed end.
    expect(sessionEndsAt(order(), 2, timing(at('10:25'), { policy: 'compress' }))).toBe(at('11:05'))
    expect(sessionEndsAt(order(), 2, timing(at('10:20'), { policy: 'compress' }))).toBe(at('11:05'))
    // Never below a minute, even past the morning's printed end.
    expect(sessionEndsAt(order(), 2, timing(at('11:40'), { policy: 'compress' }))).toBe(at('11:41'))
  })

  it('reads a printed time as the one nearest the part, across midnight', () => {
    const watchnight = [session('praise', '23:30', 30), session('crossover', '00:00', 20)]
    const began = new Date(2026, 11, 31, 23, 58).getTime()
    // 00:00 read at 23:58 is two minutes away, not a day ago.
    expect(clockNear('00:00', began)).toBe(new Date(2027, 0, 1, 0, 0).getTime())
    expect(sessionEndsAt(watchnight, 1, timing(began))).toBe(new Date(2027, 0, 1, 0, 20).getTime())
    // And 23:30 read at 00:10 is the night before.
    expect(clockNear('23:30', new Date(2027, 0, 1, 0, 10).getTime())).toBe(new Date(2026, 11, 31, 23, 30).getTime())
  })

  it('counts each part its length from when it began while the printed times do not describe now', () => {
    // An hour before the first printed start to an hour and a half after the last.
    expect(sessionEndsAt(order(), 2, timing(at('08:59')))).toBe(at('08:59') + 40 * 60_000)
    expect(sessionEndsAt(order(), 2, timing(at('09:01')))).toBe(at('11:05'))
    expect(sessionEndsAt(order(), 2, timing(at('12:44')))).toBe(at('11:05'))
    expect(sessionEndsAt(order(), 2, timing(at('12:46')))).toBe(at('12:46') + 40 * 60_000)
    // A rehearsal on the Tuesday evening.
    expect(sessionEndsAt(order(), 1, timing(at('19:30')))).toBe(at('19:30') + 20 * 60_000)
    // Half a day from the sheet, where some of its times are nearer as tomorrow's and the rest as this morning's.
    for (const clock of ['21:50', '22:03', '22:29', '23:10', '23:40']) {
      expect(sessionEndsAt(order(), 1, timing(at(clock))), clock).toBe(at(clock) + 20 * 60_000)
    }
    // A day longer than twelve hours is still that day at its end.
    const long = [session('morning', '09:00', 60), session('afternoon', '14:00', 60), session('evening', '21:30', 60)]
    expect(sessionEndsAt(long, 2, timing(at('21:40')))).toBe(at('22:30'))
    expect(sessionEndsAt(long, 0, timing(at('09:10')))).toBe(at('10:00'))
  })

  it('gives a part with no length five minutes', () => {
    expect(plannedSeconds([session('x', undefined, 0)], 0, true)).toBe(300)
    expect(plannedSeconds([], 0, true)).toBe(300)
  })
})

describe('the timer running a session to its end', () => {
  let root = ''
  let rig: TimerRig
  let ctx: ServiceContext
  const call = <T,>(key: string, ...args: unknown[]): Promise<T> => rig.call<T>(key, ...args)

  const schedule = (sessions: Session[]): Schedule => ({ id: 'sched', name: 'Sunday', sessions, updatedAt: 0 }) as Schedule

  beforeAll(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(at('10:00'))
    root = mkdtempSync(join(tmpdir(), 'session-times-'))
    rig = await startTimers(root)
    ctx = rig.ctx
  })

  afterAll(async () => {
    await rig.close()
    vi.useRealTimers()
    rmSync(root, { recursive: true, force: true })
  })

  it('counts a printed part to its printed end when the app enters it late', async () => {
    await call('timer:setSchedule', schedule(order()))
    vi.setSystemTime(at('10:27', 30))
    ctx.services.timer!.startSession('sermon', { began: at('10:25', 40) })
    const state = ctx.services.timer!.state() as TimerState
    expect(state.mode).toBe('countto')
    expect(state.running).toBe(true)
    expect(state.targetAt).toBe(at('11:05'))
    expect(state.targetTime).toBe('11:05')
    // 37 min 30 s left, not the full 40 from the switch.
    expect(state.remaining).toBe(37 * 60 + 30)
  })

  it('counts an untimed part from when it really began, not from the switch', async () => {
    vi.setSystemTime(at('10:48', 0))
    ctx.services.timer!.startSession('altar', { began: at('10:47', 15) })
    const state = ctx.services.timer!.state() as TimerState
    expect(state.mode).toBe('countto')
    expect(state.remaining).toBe(10 * 60 - 45)
  })

  it('runs to the same end whoever started it: a session started with no time given begins now', async () => {
    vi.setSystemTime(at('10:06'))
    ctx.services.timer!.startSession('altar')
    expect((ctx.services.timer!.state() as TimerState).remaining).toBe(10 * 60)
  })

  it('does not race through every later part when auto play enters a part already over', async () => {
    await call('timer:set', { autoPlay: true, allowOverrun: true })
    vi.setSystemTime(at('10:30'))
    // The praise printed to end at 10:25, entered at 10:30: five minutes over at once.
    ctx.services.timer!.startSession('praise')
    vi.advanceTimersByTime(2_000)
    const state = ctx.services.timer!.state() as TimerState
    expect(state.currentSessionId).toBe('praise')
    expect(state.remaining).toBeLessThan(0)
    await call('timer:set', { autoPlay: false })
  })

  it('still rolls on with auto play once a part it entered in time runs out', async () => {
    await call('timer:set', { autoPlay: true })
    // Auto play goes to the next part not yet run: the altar call ran in the tests above.
    await call('timer:resetTriggers')
    vi.setSystemTime(at('11:04', 50))
    ctx.services.timer!.startSession('sermon')
    vi.advanceTimersByTime(11_000)
    const state = ctx.services.timer!.state() as TimerState
    expect(state.currentSessionId).toBe('altar')
    await call('timer:set', { autoPlay: false })
  })

  it('gives the clock to a length set by hand, and takes it from the session', async () => {
    vi.setSystemTime(at('10:50', 0))
    ctx.services.timer!.startSession('altar', { began: at('10:49', 37) })
    expect(rig.state()).toMatchObject({ mode: 'countto', targetAt: at('10:59', 37), remaining: 9 * 60 + 37, label: 'altar' })
    const typed = await call<TimerState>('timer:set', { duration: 120 })
    expect(typed).toMatchObject({ mode: 'countdown', running: true, remaining: 120, label: null, currentSessionId: 'altar' })
  })

  it('counts to a time typed by hand, not to the end of the session before', async () => {
    vi.setSystemTime(at('10:50'))
    ctx.services.timer!.startSession('sermon')
    const typed = await call<TimerState>('timer:set', { mode: 'countto', targetTime: '11:00' })
    expect(typed.targetAt).toBe(at('11:00'))
    expect(typed.remaining).toBe(10 * 60)
  })
})
