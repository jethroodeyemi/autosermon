/**
 * The schedule on the timers: timers and sessions are different things. A
 * timer is named, set, run and deleted by itself, the Session timer a library
 * starts with like any other, and a schedule says once which its sessions run
 * on. What is pinned here:
 *
 *  - the sessions run on the schedule's timer, one after another, and leave
 *    the others alone; on none, or one that has been deleted, a session has no
 *    clock and still goes on to the next;
 *  - the end is the session's, whatever is done to the clock on the way, and
 *    Reset gives the timer back its own setting;
 *  - what drives "the timer" with no name (a shortcut, the phone page) drives
 *    the schedule's;
 *  - the message a timer's action put on the stage goes with that run of it;
 *  - a library, and a schedule from another computer, settle on timers that
 *    are there.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SESSION_TIMER_ID, newAppTimer, newTimerId, scheduleTimer, sessionTimerFrom } from '../../src/shared/timers'
import type { AppTimer, Schedule, Session, SlideActionDraft, TimerState } from '../../src/shared/types'
import { sessionTimer, startTimers, type RigOptions, type TimerRig } from './timer-rig'

/** Ten in the morning. */
const T0 = new Date(2026, 11, 27, 10, 0, 0, 0).getTime()

const timer = (id: string, over: Partial<AppTimer> = {}): AppTimer => ({ ...newAppTimer(id, 1), id, ...over })
const session = (id: string, seconds: number, over: Partial<Session> = {}): Session => ({ id, name: `The ${id}`, duration: seconds, triggered: false, ...over })
/** A schedule on the timer named; on the Session timer when nothing is said of it. */
const schedule = (sessions: Session[], timerId?: string | null): Schedule => ({
  id: 'sunday',
  name: 'Sunday',
  sessions,
  ...(timerId === undefined ? {} : { timerId }),
  createdAt: 1,
  updatedAt: 1,
  version: 2
})

let root = ''
let rig: TimerRig

/** The app with a schedule of these sessions loaded, on the timer `on` names. */
const open = async ({ on, ...options }: RigOptions & { on?: string | null }, ...sessions: Session[]): Promise<TimerRig> => {
  vi.resetModules()
  rig = await startTimers(root, options)
  if (sessions.length > 0) await rig.call('timer:setSchedule', schedule(sessions, on))
  return rig
}
const run = (seconds: number): void => void vi.advanceTimersByTime(seconds * 1000 + 5)
const start = (id: string): void => rig.ctx.services.timer!.startSession(id)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'autosermon-schedule-'))
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(T0)
})
afterEach(async () => {
  await rig.close()
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})

describe('a session on a timer', () => {
  it('runs on the one its schedule names, with its name above it, and leaves the others alone', async () => {
    await open({ timers: [sessionTimer(), timer('service', { duration: 900 })], on: 'service' }, session('welcome', 60), session('sermon', 600))
    start('welcome')
    expect(rig.clock('service')).toMatchObject({ running: true, seconds: 60, mode: 'countdown', session: { id: 'welcome', name: 'The welcome', end: T0 + 60_000, length: 60 } })
    expect(rig.state()).toMatchObject({ timerId: 'service', label: 'The welcome', currentSessionId: 'welcome', mode: 'countto', remaining: 60 })
    run(20)
    start('sermon')
    expect(rig.clock('service')).toMatchObject({ running: true, seconds: 600, session: { name: 'The sermon' } })
    expect(rig.state()).toMatchObject({ timerId: 'service', label: 'The sermon', remaining: 600 })
    expect(rig.clock()).toMatchObject({ running: false, seconds: 300 })
    expect(rig.clock()?.session).toBeUndefined()
  })

  it('runs on the Session timer when its schedule names none', async () => {
    await open({ timers: [timer('service'), sessionTimer()] }, session('welcome', 60))
    start('welcome')
    expect(rig.clock()).toMatchObject({ running: true, seconds: 60, session: { name: 'The welcome' } })
    expect(rig.clock('service')).toMatchObject({ running: false, seconds: 300 })
  })

  it.each([
    ['no timer', null],
    ['a timer that has been deleted', 'gone']
  ])('on %s, runs without a clock and still goes on to the next', async (_what, on) => {
    await open({ timers: [sessionTimer()], on }, session('one', 30), session('two', 30))
    await rig.call('timer:set', { autoPlay: true })
    start('one')
    expect(rig.clock()).toMatchObject({ running: false, seconds: 300 })
    expect(rig.state()).toMatchObject({ currentSessionId: 'one', currentSessionName: 'The one', label: null, running: false })
    run(29)
    expect(rig.state().currentSessionId).toBe('one')
    run(1)
    expect(rig.state()).toMatchObject({ currentSessionId: 'two', label: null, running: false })
  })

  it('counts up from when it began on a timer that counts up, and auto play still leaves at its end', async () => {
    await open({ timers: [sessionTimer(), timer('up', { mode: 'elapsed' })], on: 'up' }, session('sermon', 600), session('close', 60))
    await rig.call('timer:set', { autoPlay: true })
    run(30)
    rig.ctx.services.timer!.startSession('sermon', { began: T0 })
    expect(rig.clock('up')).toMatchObject({ running: true, mode: 'elapsed', seconds: 30, session: { name: 'The sermon' } })
    expect(rig.state()).toMatchObject({ timerId: 'up', mode: 'elapsed', remaining: 30 })
    run(569)
    expect(rig.state().currentSessionId).toBe('sermon')
    run(1)
    expect(rig.state().currentSessionId).toBe('close')
    expect(rig.clock('up')).toMatchObject({ running: true, seconds: 0, session: { name: 'The close' } })
  })

  it('ends when it ends, however long its clock is paused, and Reset gives the timer back its own setting', async () => {
    await open({ timers: [sessionTimer()] }, session('sermon', 600))
    start('sermon')
    run(100)
    await rig.call('timer:pause')
    expect(rig.state()).toMatchObject({ running: false, remaining: 500, label: 'The sermon' })
    run(60)
    expect(rig.state().remaining).toBe(500)
    await rig.call('timer:start')
    expect(rig.state()).toMatchObject({ running: true, remaining: 440 })

    await rig.call('timer:reset')
    // The session is still the one the service is in; only its time is no longer kept.
    expect(rig.state()).toMatchObject({ running: false, remaining: 300, label: null, currentSessionId: 'sermon' })
    await rig.call('timer:start')
    expect(rig.state()).toMatchObject({ running: true, remaining: 300, label: null })
  })

  it('keeps its end through an edit to its timer, which waits for Reset', async () => {
    await open({ timers: [sessionTimer()] }, session('sermon', 600))
    start('sermon')
    rig.setTimers([sessionTimer({ duration: 60, name: 'Main' })])
    expect(rig.clock()).toMatchObject({ name: 'Main', running: true, seconds: 600, pending: true })
    await rig.call('timer:reset')
    expect(rig.clock()).toMatchObject({ running: false, seconds: 60 })
  })

  it('goes over with a timer that allows it, and stops at zero on one that does not', async () => {
    await open({ timers: [sessionTimer(), timer('hard')] }, session('one', 10))
    start('one')
    run(13)
    expect(rig.state()).toMatchObject({ running: true, remaining: -3, label: 'The one' })
    await rig.call('timer:setSchedule', schedule([session('two', 10)], 'hard'))
    start('two')
    // The timer the last schedule ran on goes back to its own five minutes.
    expect(rig.clock()).toMatchObject({ running: false, seconds: 300 })
    run(13)
    expect(rig.state()).toMatchObject({ running: false, remaining: 0, label: 'The two' })
    // Started again once it is over, the timer counts its own length.
    await rig.call('timers:start', 'hard')
    expect(rig.clock('hard')).toMatchObject({ running: true, seconds: 300 })
    expect(rig.clock('hard')?.session).toBeUndefined()
  })

  it('takes a new name, or its schedule’s new timer, while it runs, with the same end', async () => {
    await open({ timers: [sessionTimer(), timer('service')] }, session('sermon', 600))
    start('sermon')
    run(100)
    await rig.call('timer:setSchedule', schedule([session('sermon', 600, { name: 'Communion' })], 'service'))
    expect(rig.clock()).toMatchObject({ running: false, seconds: 300 })
    expect(rig.clock('service')).toMatchObject({ running: true, seconds: 500, session: { name: 'Communion' } })
    await rig.call('timer:setSchedule', schedule([session('sermon', 600, { name: 'Prayer' })], 'service'))
    expect(rig.state()).toMatchObject({ timerId: 'service', label: 'Prayer', remaining: 500 })
    await rig.call('timer:setSchedule', schedule([session('sermon', 600, { name: 'Prayer' })], null))
    expect(rig.clock('service')).toMatchObject({ running: false, seconds: 300 })
    expect(rig.state()).toMatchObject({ currentSessionId: 'sermon', label: null, running: false })
  })

  it('goes on without its timer when that is deleted', async () => {
    await open({ timers: [timer('service'), timer('other')], on: 'service' }, session('one', 60), session('two', 60))
    await rig.call('timer:set', { autoPlay: true })
    start('one')
    rig.setTimers([timer('other')])
    expect(rig.state()).toMatchObject({ timerId: 'other', currentSessionId: 'one', label: null })
    run(60)
    expect(rig.state()).toMatchObject({ currentSessionId: 'two', label: null, running: false })
  })

  it('is still running after the app is closed and opened', async () => {
    await open({ timers: [sessionTimer(), timer('service')], on: 'service' }, session('sermon', 600), session('close', 60))
    await rig.call('timer:set', { autoPlay: true })
    start('sermon')
    run(100)
    await rig.close()
    vi.setSystemTime(T0 + 200_000)
    await open({ timers: [sessionTimer(), timer('service')] })
    expect(rig.state()).toMatchObject({ timerId: 'service', currentSessionId: 'sermon', label: 'The sermon', running: true, remaining: 400 })
    run(400)
    expect(rig.state().currentSessionId).toBe('close')
  })

  it('stops its timer at the end of the schedule', async () => {
    await open({ timers: [sessionTimer()] }, session('close', 60))
    start('close')
    run(10)
    await rig.call('timer:next')
    expect(rig.state()).toMatchObject({ running: false, remaining: 0 })
    expect(rig.toasts).toEqual(['End of the schedule.'])
  })
})

describe('the screens as a session starts', () => {
  const kadosh = { id: 'hymn', name: 'Hymn', slides: [{ id: 'a', layers: [] }, { id: 'b', layers: [] }], arrangement: null }
  /** The app with what reached the screens, and with Auto running or not. */
  const watched = async (auto: boolean, ...sessions: Session[]): Promise<{ screens: string[]; moved: string[] }> => {
    const screens: string[] = []
    const moved: string[] = []
    await open(
      {
        library: { getItem: (id: string) => (id === 'hymn' ? kadosh : undefined) },
        program: {
          show: (content: { slideIndex: number }) => void screens.push(`slide ${content.slideIndex + 1}`),
          clearSlide: () => void screens.push('clear')
        },
        services: { director: { enabled: () => auto, goToSession: (id: string) => auto && moved.push(id) > 0 } }
      },
      ...sessions
    )
    return { screens, moved }
  }
  const triggers = { triggerItemId: 'hymn', triggerSlideIndex: 1 }

  it('its trigger goes up, and one with none takes down the last', async () => {
    const { screens } = await watched(false, session('praise', 60, triggers), session('prayer', 60))
    start('praise')
    start('prayer')
    expect(screens).toEqual(['slide 2', 'clear'])
    expect(rig.ctx.services.timer!.fireHeldTrigger('praise')).toBe(false)
  })

  it('while Auto runs they are left to it: a trigger waits to be asked for, and a song being sung is not taken down', async () => {
    const { screens } = await watched(true, session('praise', 60, triggers), session('prayer', 60), session('thanks', 60, triggers))
    start('praise')
    start('prayer')
    expect(screens).toEqual([])
    // Another has started since: what the first triggers is not this one's.
    expect(rig.ctx.services.timer!.fireHeldTrigger('praise')).toBe(false)
    start('thanks')
    expect(rig.ctx.services.timer!.fireHeldTrigger('thanks')).toBe(true)
    expect(rig.ctx.services.timer!.fireHeldTrigger('thanks')).toBe(false)
    expect(screens).toEqual(['slide 2'])
  })

  it('Trigger once is once, asked for or not', async () => {
    await watched(true, session('praise', 60, triggers))
    await rig.call('timer:set', { triggerOnce: true })
    start('praise')
    start('praise')
    expect(rig.ctx.services.timer!.fireHeldTrigger('praise')).toBe(false)
  })

  it('Next session moves the service while Auto runs, as Start on a row does; auto play only the clock', async () => {
    const { moved } = await watched(true, session('praise', 60), session('prayer', 60), session('word', 60))
    await rig.call('timer:startSession', 'praise')
    expect(moved).toEqual(['praise'])
    start('praise')
    await rig.call('timer:next')
    expect(moved).toEqual(['praise', 'prayer'])
    await rig.call('timer:set', { autoPlay: true })
    run(60)
    expect(moved).toEqual(['praise', 'prayer'])
    expect(rig.state().currentSessionId).toBe('prayer')
  })
})

describe('the timer nothing names', () => {
  it('is the schedule’s, else the Session timer, else the first', async () => {
    await open({ timers: [timer('first'), timer('service'), sessionTimer()], on: 'service' }, session('sermon', 600))
    expect(rig.state().timerId).toBe('service')
    start('sermon')
    await rig.call('timer:pause')
    expect(rig.clock('service')?.running).toBe(false)
    rig.setTimers([timer('first'), sessionTimer()])
    expect(rig.state().timerId).toBe(SESSION_TIMER_ID)
    rig.setTimers([timer('second'), timer('third')])
    expect(rig.state().timerId).toBe('second')
    await rig.call('timer:start')
    expect(rig.clock('second')?.running).toBe(true)
  })

  it('reads the length its clock has, not a new one that waits for Reset', async () => {
    await open({ timers: [sessionTimer({ duration: 120 })] })
    await rig.call('timer:start')
    run(10)
    rig.setTimers([sessionTimer({ duration: 420 })])
    expect(rig.clock()).toMatchObject({ running: true, seconds: 110, pending: true })
    expect(rig.state()).toMatchObject({ running: true, remaining: 110, duration: 120 })
    rig.setTimers([sessionTimer({ mode: 'countto', targetTime: '11:00', duration: 420 })])
    expect(rig.state()).toMatchObject({ mode: 'countdown', duration: 120, targetAt: null })
    await rig.call('timer:reset')
    expect(rig.state()).toMatchObject({ mode: 'countto', running: false, targetTime: '11:00', targetAt: T0 + 3_600_000 })
  })

  it('is none in a library with no timers, and says so', async () => {
    await open({ timers: [] })
    expect(rig.state()).toMatchObject({ timerId: null, running: false, remaining: 0 })
    await rig.call('timer:start')
    expect(rig.toasts).toEqual(['There are no timers. Add one in the Timer tab.'])
  })
})

describe('what a timer’s action put on the stage', () => {
  let up: string | null = null
  const say = (text: string | null): void => void (up = text)
  const program = {
    state: () => ({ stageMessage: up ? { text: up, at: 1 } : null }),
    setStageMessage: say,
    runAction: (action: SlideActionDraft) => action.kind === 'stage-message' && say(action.text)
  }
  const warned = sessionTimer({ duration: 120, cues: [{ id: 'c', at: 90, action: { kind: 'stage-message', text: 'Time up' } }] })
  beforeEach(() => void (up = null))

  it('comes down when that timer is set again or its next session starts, and is not put back up by the same run', async () => {
    await open({ timers: [warned], program }, session('one', 120), session('two', 120))
    await rig.call('timer:start')
    run(29)
    expect(up).toBeNull()
    run(1)
    expect(up).toBe('Time up')
    say(null)
    run(5)
    expect(up).toBeNull()
    say('Time up')
    await rig.call('timer:reset')
    expect(up).toBeNull()

    start('one')
    run(30)
    expect(up).toBe('Time up')
    start('two')
    expect(up).toBeNull()
    run(30)
    expect(up).toBe('Time up')
  })

  it('leaves other words that have been put up over it', async () => {
    await open({ timers: [warned], program })
    await rig.call('timer:start')
    run(30)
    say('Wrap up now')
    await rig.call('timer:reset')
    expect(up).toBe('Wrap up now')
  })
})

describe('a desk from before there were several timers', () => {
  const theirs = (over: Partial<TimerState> = {}): TimerState => {
    const { timerId: _, ...older } = rig.state()
    return { ...older, mode: 'countdown', duration: 600, remaining: 600, running: false, currentSessionName: null, ...over }
  }

  it('is followed as the Session timer, and one that reads the same is left alone', async () => {
    await open({ timers: [sessionTimer(), timer('service')] })
    const { adoptOlder } = rig.ctx.services.timers!
    adoptOlder(theirs({ running: true, remaining: 590 }))
    expect(rig.clock()).toMatchObject({ running: true, seconds: 590 })
    expect(rig.clock('service')).toMatchObject({ running: false, seconds: 300 })
    const moved = (): number | undefined => rig.ctx.services.timers!.shared().find((t) => t.id === SESSION_TIMER_ID)?.moved
    const before = moved()
    run(3)
    adoptOlder(theirs({ running: true, remaining: 588 }))
    expect(rig.clock()).toMatchObject({ seconds: 587 })
    expect(moved()).toBe(before)
    adoptOlder(theirs({ running: true, remaining: 400 }))
    expect(rig.clock()).toMatchObject({ running: true, seconds: 400 })
    adoptOlder(theirs({ remaining: 380 }))
    expect(rig.clock()).toMatchObject({ running: false, seconds: 380 })
  })

  it('counts to the end of its session, with the session’s name', async () => {
    await open({ timers: [sessionTimer()] })
    const from = theirs({ mode: 'countto', running: true, remaining: 480, targetAt: Date.now() + 480_000, currentSessionId: 's9', currentSessionName: 'Offering' })
    rig.ctx.services.timers!.adoptOlder(from)
    expect(rig.clock()).toMatchObject({ mode: 'countto', running: true, seconds: 480, session: { id: 's9', name: 'Offering' } })
  })

  it('has nothing here to be once the Session timer is deleted', async () => {
    await open({ timers: [timer('service')] })
    rig.ctx.services.timers!.adoptOlder(theirs({ running: true, remaining: 590 }))
    expect(rig.clock('service')).toMatchObject({ running: false, seconds: 300 })
  })
})

describe('the timer things name', () => {
  it('is the Session timer without a word, and the first there is once that is deleted', () => {
    expect(newTimerId([timer('a'), sessionTimer()])).toBeUndefined()
    expect(newTimerId([timer('a'), timer('b')])).toBe('a')
    expect(newTimerId([])).toBeUndefined()
  })

  it('is, for a schedule, the one it names, the Session timer without a word, and none when it says so or that one is gone', () => {
    const all = [sessionTimer(), timer('a')]
    expect(scheduleTimer({}, all)?.id).toBe(SESSION_TIMER_ID)
    expect(scheduleTimer({ timerId: 'a' }, all)?.id).toBe('a')
    expect(scheduleTimer({ timerId: null }, all)).toBeUndefined()
    expect(scheduleTimer({ timerId: 'gone' }, all)).toBeUndefined()
    expect(scheduleTimer({}, [timer('a')])).toBeUndefined()
    expect(scheduleTimer(null, all)).toBeUndefined()
  })
})

describe('the Session timer of a library from before it was one of them', () => {
  it('has the length and the time it had, and goes on past zero as it did', () => {
    expect(sessionTimerFrom({ mode: 'countto', duration: 420, targetTime: '11:30', allowOverrun: true }, null, 5)).toMatchObject({
      id: SESSION_TIMER_ID,
      name: 'Session timer',
      mode: 'countto',
      duration: 420,
      targetTime: '11:30',
      allowOverrun: true,
      cues: []
    })
    expect(sessionTimerFrom({ mode: 'countdown', duration: 420, allowOverrun: false }, null).allowOverrun).toBe(false)
  })

  it('does not take a running session’s end for a setting', () => {
    expect(sessionTimerFrom({ mode: 'countto', duration: 420, targetTime: '11:30', targetAt: T0 }, null)).toMatchObject({ mode: 'countdown', duration: 300 })
  })

  it('has the stage message that used to show by itself as an action, if it did', () => {
    const cues = (auto: unknown): AppTimer['cues'] => sessionTimerFrom(null, auto).cues
    expect(cues({ show: true, text: ' Time up ', seconds: 75, hide: true })).toMatchObject([{ at: 75, action: { kind: 'stage-message', text: 'Time up' } }])
    expect(cues({ show: false, text: 'Time up', seconds: 90 })).toEqual([])
    expect(cues({ show: true, text: '  ' })).toEqual([])
    expect(cues(undefined)).toEqual([])
  })
})
