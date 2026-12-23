/**
 * The timers, 21 Dec: any number of them, each on its own clock, such as a
 * countdown to midnight that runs all evening while the sessions are timed.
 * The schedule on them is schedule-timers.test.ts. What is pinned here:
 *
 *  - the clocks: what they read, when a second turns, what an edit waits for,
 *    and that a restart does not lose one that is running;
 *  - what a timer does by itself: once, at its moment, and not when it was
 *    started past it;
 *  - two desks following each other: one clock, one desk doing its actions;
 *  - the browser display, which shows the same second as the screens.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type { AppTimer, AppTimerState, MainEvent, ProgramContent, SharedTimerState, SlideActionDraft } from '../../src/shared/types'
import { describeSlideAction, newAction } from '../../src/shared/slide-actions'
import {
  coerceAppTimer,
  coerceTimerStates,
  cuesReached,
  freeTimerName,
  newAppTimer,
  nextTimeOfDay,
  resumedRun,
  runPending,
  runValue,
  secondsAlone,
  setRun,
  shownSeconds,
  startRun,
  timerName
} from '../../src/shared/timers'
import { displayPage } from '../../src/main/services/server/pages'

/** 23:58:30 on the night, by this computer's clock. */
const NIGHT = new Date(2026, 11, 31, 23, 58, 30, 0).getTime()

const timer = (over: Partial<AppTimer> = {}): AppTimer => ({ ...newAppTimer(over.name ?? 'New Year', 1), id: over.id ?? 'ny', mode: 'countto', targetTime: '00:00', ...over })

describe('a timer', () => {
  it('has a name a message can hold, and one no other has', () => {
    expect(timerName('  New {Year}\n ')).toBe('New Year')
    expect(timerName('{}', 'Timer')).toBe('Timer')
    const all = [timer({ id: 'a', name: 'Doors' }), timer({ id: 'b', name: 'doors 2' })]
    expect(freeTimerName(all, 'DOORS')).toBe('DOORS 3')
    expect(freeTimerName(all, 'Doors', 'a'), 'its own name is free to it').toBe('Doors')
  })

  it('is read back whole, and a broken one is made whole', () => {
    const saved = timer({ cues: [{ id: 'c', at: 60, action: { kind: 'macro', macroId: 'm' } }] })
    expect(coerceAppTimer(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
    const odd = coerceAppTimer({ id: 'x', name: 4, mode: 'sideways', duration: -3, targetTime: '25:00', cues: [{ at: 'soon' }, { id: 'c', at: 5.4, action: { kind: 'boom' } }] })
    expect(odd).toMatchObject({ id: 'x', name: 'Timer', mode: 'countdown', duration: 300, targetTime: '10:00', allowOverrun: false, cues: [{ id: 'c', at: 5, action: null }] })
    expect(coerceAppTimer('timer')).toBeNull()
  })

  it('can be longer than a day', () => {
    expect(coerceAppTimer(timer({ mode: 'countdown', duration: 48 * 3600 }))?.duration).toBe(48 * 3600)
    expect(coerceAppTimer(timer({ mode: 'countdown', duration: 1e9 }))?.duration).toBe(99 * 3600 + 59 * 60 + 59)
  })
})

describe('a clock', () => {
  it('to a time of day is the next one, across midnight', () => {
    expect(new Date(nextTimeOfDay('00:00', NIGHT)).getFullYear()).toBe(2027)
    expect((nextTimeOfDay('00:00', NIGHT) - NIGHT) / 1000).toBe(90)
    // On the minute itself, tomorrow's.
    expect(nextTimeOfDay('23:58', NIGHT) - NIGHT).toBe(24 * 3600 * 1000 - 30_000)
  })

  it('shows 0:01 until the end, and 0:00 until the first second has gone', () => {
    expect([59.2, 1, 0.4, 0, -0.4, -1].map((v) => shownSeconds('countdown', v))).toEqual([60, 1, 1, 0, 0, -1])
    expect([0, 0.9, 1, 61.9].map((v) => shownSeconds('elapsed', v))).toEqual([0, 0, 1, 61])
    expect(['245', '9', '0', '-12']).toEqual([245, 9, -0.4, -12.8].map(secondsAlone))
  })

  it('starts over from the top once it has run out, and on from where it stands before that', () => {
    const set = setRun({ mode: 'countdown', duration: 60, targetTime: '10:00' }, 0)
    const running = startRun(set, 0)
    expect(runValue(running, 20_000)).toBe(40)
    expect(runValue(startRun({ ...set, held: 12 }, 0), 2000)).toBe(10)
    expect(runValue(startRun({ ...set, held: 0 }, 0), 0)).toBe(60)
  })

  it('goes on through a restart while there is time left', () => {
    const run = startRun(setRun(timer(), NIGHT), NIGHT)
    expect(resumedRun(run, NIGHT + 30_000)).toBe(run)
    expect(resumedRun(run, NIGHT + 91_000)).toBeNull()
    const up = startRun(setRun({ mode: 'elapsed', duration: 1, targetTime: '10:00' }, 0), 0)
    expect(resumedRun(up, 3600_000)).toBe(up)
    expect(resumedRun(up, 13 * 3600_000), 'left running overnight').toBeNull()
    const days = startRun(setRun({ mode: 'countdown', duration: 48 * 3600, targetTime: '10:00' }, 0), 0)
    expect(resumedRun(days, 3600_000), 'two days long').toBe(days)
  })

  it('knows an edit it has not taken up', () => {
    const run = setRun(timer(), NIGHT)
    expect(runPending(timer({ name: 'Other', duration: 5 }), run)).toBe(false)
    expect(runPending(timer({ targetTime: '01:00' }), run)).toBe(true)
    expect(runPending(timer({ mode: 'elapsed' }), run)).toBe(true)
  })

  it('reaches a moment once, never one it began inside, and lets go one it slept through', () => {
    const cues = [0, 60, 300].map((at) => ({ id: String(at), at, action: null }))
    const ids = (mode: 'countdown' | 'elapsed', from: number, to: number): string[] => cuesReached(cues, mode, from, to).map((c) => c.id)
    expect(ids('countdown', 61, 60)).toEqual(['60'])
    expect(ids('countdown', 60, 59)).toEqual([])
    expect(ids('countdown', 40, 39)).toEqual([])
    expect(ids('countdown', 300.001, 300), 'at its own length').toEqual(['300'])
    expect(ids('countdown', 65, -2)).toEqual(['0'])
    expect(ids('countdown', 65, 40)).toEqual(['60'])
    expect(ids('elapsed', -0.001, 0)).toEqual(['0'])
    expect(ids('elapsed', 59, 61)).toEqual(['60'])
  })
})

/* ------------------------------------------------------------ the service */

interface Desk {
  ctx: ServiceContext
  list: AppTimer[]
  did: string[]
  /** What it last told the others. */
  told: () => SharedTimerState[]
  events: MainEvent[]
  states: () => AppTimerState[]
  service: NonNullable<ServiceContext['services']['timers']>
  module: ServiceModule
}

let dir = ''
const open: Desk[] = []

/** One computer: its own copy of the timers service, over a small library and a program that keeps a list of what it was asked to do. */
const desk = async (list: AppTimer[], root = dir): Promise<Desk> => {
  vi.resetModules()
  const { default: module } = await import('../../src/main/services/timers')
  const did: string[] = []
  const events: MainEvent[] = []
  let told: SharedTimerState[] = []
  const slides = [{ id: 's0' }, { id: 's1', disabled: true }]
  const services = {
    library: {
      timers: () => self.list,
      getItem: (id: string) => (id === 'item' ? { id, slides } : undefined)
    },
    program: {
      state: () => ({ stageMessage: null }),
      // As the program does it: what is gone is passed over.
      runAction: (action: SlideActionDraft) =>
        void (action.kind === 'macro' ? action.macroId.startsWith('m') && did.push(`macro ${action.macroId}`) : did.push(describeSlideAction(newAction(action)))),
      show: (content: Extract<ProgramContent, { type: 'slide' }>, options?: { actions?: boolean }) => did.push(`slide ${content.slide.id}${options?.actions ? ' with its actions' : ''}`)
    },
    server: { broadcast: (_ch: string, states: SharedTimerState[]) => void (told = JSON.parse(JSON.stringify(states)) as SharedTimerState[]) }
  }
  const ctx = {
    paths: { root },
    handle: () => undefined,
    emit: (e: MainEvent) => void events.push(e),
    services
  } as unknown as ServiceContext
  const self: Desk = {
    ctx,
    list,
    did,
    told: () => told,
    events,
    states: () => ctx.services.timers!.states(),
    get service() {
      return ctx.services.timers!
    },
    module
  }
  await module.register(ctx)
  await module.ready?.()
  open.push(self)
  return self
}

const run = (ms: number): void => void vi.advanceTimersByTime(ms)
const closed = async (d: Desk): Promise<void> => {
  open.splice(open.indexOf(d), 1)
  await d.module.dispose?.()
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-timers-'))
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NIGHT)
})
afterEach(async () => {
  for (const d of [...open]) await closed(d)
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('running', () => {
  it('counts to midnight on the second, does what it was told at its moments, and stops at zero', async () => {
    const at = (seconds: number, action: AppTimer['cues'][number]['action']): AppTimer['cues'][number] => ({ id: `c${seconds}`, at: seconds, action })
    const d = await desk([
      timer({ cues: [at(0, { kind: 'slide', itemId: 'item', slideId: 's1' }), at(60, { kind: 'macro', macroId: 'm-minute' }), at(30, { kind: 'macro', macroId: 'gone' }), at(3600, { kind: 'macro', macroId: 'm-hour' })] })
    ])
    d.service.start('ny')
    expect(d.states()).toEqual([{ id: 'ny', name: 'New Year', mode: 'countto', running: true, seconds: 90 }])
    run(29_990)
    expect(d.states()[0]?.seconds).toBe(61)
    expect(d.did).toEqual([])
    run(20)
    expect(d.states()[0]?.seconds).toBe(60)
    expect(d.did).toEqual(['macro m-minute'])
    run(59_970)
    expect(d.states()[0]).toMatchObject({ running: true, seconds: 1 })
    run(25)
    // Midnight: the slide, disabled or not, as a click puts it up. The deleted macro is passed over.
    expect(d.did).toEqual(['macro m-minute', 'slide s1 with its actions'])
    expect(d.states()[0]).toMatchObject({ running: false, seconds: 0 })
    run(5000)
    expect(d.did).toHaveLength(2)
  })

  it('tells the windows once a second, not on every look', async () => {
    const d = await desk([timer()])
    d.service.start('ny')
    const before = d.events.length
    run(10_005)
    expect(d.events.length - before).toBe(10)
  })

  it('goes on below zero when it is allowed to', async () => {
    const d = await desk([timer({ mode: 'countdown', duration: 2, allowOverrun: true })])
    d.service.start('ny')
    run(5005)
    expect(d.states()[0]).toMatchObject({ running: true, seconds: -3 })
    d.service.pause('ny')
    run(4000)
    expect(d.states()[0]).toMatchObject({ running: false, seconds: -3 })
  })

  it('runs any number of them, each on its own', async () => {
    const d = await desk([timer(), timer({ id: 'up', name: 'Set', mode: 'elapsed' }), timer({ id: 'd', name: 'Doors', mode: 'countdown', duration: 100 })])
    d.service.start('up')
    run(4300)
    d.service.start('d')
    run(2005)
    expect(d.states().map((s) => [s.id, s.running, s.seconds])).toEqual([
      ['ny', false, 90],
      ['up', true, 6],
      ['d', true, 98]
    ])
    d.service.reset('up')
    expect(d.states()[1]).toMatchObject({ running: false, seconds: 0 })
    expect(d.states()[2]?.running).toBe(true)
    expect(() => d.service.start('nobody')).toThrow(/no longer/)
  })

  it('an edit while it runs waits for Reset; one while it stands does not', async () => {
    const d = await desk([timer({ mode: 'countdown', duration: 100 })])
    d.list = [timer({ mode: 'countdown', duration: 50 })]
    d.service.refresh()
    expect(d.states()[0]).toMatchObject({ seconds: 50 })
    expect(d.states()[0]?.pending).toBeUndefined()
    d.service.start('ny')
    d.list = [timer({ mode: 'countdown', duration: 20, name: 'Renamed' })]
    d.service.refresh()
    expect(d.states()[0]).toMatchObject({ name: 'Renamed', running: true, seconds: 50, pending: true })
    d.service.reset('ny')
    expect(d.states()[0]).toMatchObject({ running: false, seconds: 20 })
    d.list = []
    d.service.refresh()
    expect(d.states()).toEqual([])
  })

  it('is still running after the app is closed and opened, and does not do again what it has done', async () => {
    const list = [timer({ cues: [{ id: 'c', at: 60, action: { kind: 'macro', macroId: 'm-minute' } }] })]
    const first = await desk(list)
    first.service.start('ny')
    run(40_000)
    expect(first.did).toEqual(['macro m-minute'])
    await closed(first)
    vi.setSystemTime(NIGHT + 50_000)
    const again = await desk(list)
    expect(again.states()[0]).toMatchObject({ running: true, seconds: 40 })
    run(3005)
    expect(again.states()[0]?.seconds).toBe(37)
    expect(again.did).toEqual([])
    await closed(again)
    // Opened the next morning: set for the next midnight, not stuck at the last one.
    vi.setSystemTime(NIGHT + 9 * 3600_000)
    expect((await desk(list)).states()[0]).toMatchObject({ running: false, seconds: 24 * 3600 + 90 - 9 * 3600 })
  })
})

describe('two desks', () => {
  const cues: AppTimer['cues'] = [{ id: 'c', at: 60, action: { kind: 'macro', macroId: 'm-minute' } }]
  /** Both hear what the other says, until neither has anything new to say. Returns how many times that took. */
  const settle = (a: Desk, b: Desk): number => {
    let said = ''
    for (let n = 0; n < 10; n++) {
      b.service.adopt(a.service.shared(), 'desk-a')
      a.service.adopt(b.service.shared(), 'desk-b')
      const now = JSON.stringify([a.states(), b.states()])
      if (now === said) return n
      said = now
    }
    throw new Error('the desks never settled')
  }

  it('show one clock, and only the desk that started it does its actions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autosermon-timers-b-'))
    const a = await desk([timer({ cues })])
    const b = await desk([timer({ cues })], root)
    a.service.start('ny')
    expect(settle(a, b)).toBeLessThan(3)
    expect(b.states()[0]).toMatchObject({ running: true, seconds: 90 })
    run(31_005)
    settle(a, b)
    expect(b.states()[0]?.seconds).toBe(a.states()[0]?.seconds)
    expect(a.did).toEqual(['macro m-minute'])
    expect(b.did).toEqual([])
    // Paused at the other one, and it stays paused.
    b.service.pause('ny')
    settle(a, b)
    expect(a.states()[0]?.running).toBe(false)
    expect(b.states()[0]?.running).toBe(false)
    await closed(b)
    rmSync(root, { recursive: true, force: true })
  })

  it('started at both, one of them does its actions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autosermon-timers-b-'))
    const a = await desk([timer({ cues })])
    const b = await desk([timer({ cues })], root)
    a.service.start('ny')
    run(40)
    b.service.start('ny')
    settle(a, b)
    run(31_000)
    expect([...a.did, ...b.did]).toEqual(['macro m-minute'])
    await closed(b)
    rmSync(root, { recursive: true, force: true })
  })

  it('one that only follows takes what the other says, over a move of its own', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autosermon-timers-b-'))
    const a = await desk([timer({ allowOverrun: true })])
    const b = await desk([timer()], root)
    a.service.start('ny')
    b.service.adopt(a.service.shared(), 'desk-a', true)
    run(1000)
    b.service.pause('ny')
    run(1005)
    b.service.adopt(a.service.shared(), 'desk-a', true)
    expect(b.states()[0]).toMatchObject({ running: true, seconds: 88 })
    // Below zero is the leader's to say, whatever this library has the timer do; and it does not flicker back to 0:00.
    run(89_990)
    b.service.adopt(a.service.shared(), 'desk-a', true)
    expect(b.states()[0]?.seconds).toBe(-1)
    run(300)
    expect(b.states()[0]).toMatchObject({ running: true, seconds: -2 })
    await closed(b)
    rmSync(root, { recursive: true, force: true })
  })

  it('one set to another time here counts to the other desk’s, also once it is paused and started here', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autosermon-timers-b-'))
    const a = await desk([timer()])
    const b = await desk([timer({ targetTime: '01:00' })], root)
    a.service.start('ny')
    settle(a, b)
    expect(b.states()[0]).toMatchObject({ running: true, seconds: 90 })
    expect(b.states()[0]?.pending, 'as if it waited for Reset').toBeUndefined()
    expect(b.service.setTo('ny')?.targetTime).toBe('00:00')
    b.service.pause('ny')
    settle(a, b)
    run(1000)
    b.service.start('ny')
    settle(a, b)
    for (const at of [a, b]) {
      expect(at.states()[0]).toMatchObject({ running: true, seconds: 89 })
      expect(at.service.setTo('ny')?.targetTime).toBe('00:00')
    }
    // Reset is this desk's own setting.
    b.service.reset('ny')
    settle(a, b)
    expect(b.states()[0]).toMatchObject({ running: false, seconds: 3600 + 89 })
    expect(b.service.setTo('ny')?.targetTime).toBe('01:00')
    expect(a.states()[0]?.seconds).toBe(3600 + 89)
    await closed(b)
    rmSync(root, { recursive: true, force: true })
  })

  it('an edit made here is not put back by a desk that stands where the last run left it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autosermon-timers-b-'))
    const short = timer({ mode: 'countdown', duration: 5 })
    const a = await desk([short])
    const b = await desk([short], root)
    a.service.start('ny')
    settle(a, b)
    run(6000)
    settle(a, b)
    a.list = [{ ...short, duration: 600 }]
    a.service.refresh()
    settle(a, b)
    expect(a.states()[0]).toMatchObject({ running: false, seconds: 600 })
    expect(b.states()[0]).toMatchObject({ running: false, seconds: 0 })
    await closed(b)
    rmSync(root, { recursive: true, force: true })
  })

  it('one that has only just opened says nothing about the clock that is running', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autosermon-timers-b-'))
    const a = await desk([timer()])
    a.service.start('ny')
    const b = await desk([timer()], root)
    a.service.adopt(b.service.shared(), 'desk-b')
    expect(a.states()[0]?.running).toBe(true)
    settle(a, b)
    expect(b.states()[0]?.running).toBe(true)
    await closed(b)
    rmSync(root, { recursive: true, force: true })
  })

  it('a timer this library does not have is shown while the other desk has it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autosermon-timers-b-'))
    const a = await desk([timer()])
    const b = await desk([], root)
    a.service.start('ny')
    settle(a, b)
    // Not in this library's list, so not in its panel; but the screens hear of it.
    expect(b.states()).toEqual([])
    expect(b.told()).toMatchObject([{ id: 'ny', name: 'New Year', running: true }])
    a.list = []
    a.service.refresh()
    settle(a, b)
    expect(b.told()).toEqual([])
    await closed(b)
    rmSync(root, { recursive: true, force: true })
  })

  it('reads only what is a clock', () => {
    expect(coerceTimerStates('no')).toEqual([])
    expect(coerceTimerStates([null, { id: 'x' }, { id: 'y', name: 'Y', mode: 'odd', running: 1, seconds: 4.9, moved: 'late', by: 'me' }])).toEqual([
      { id: 'y', name: 'Y', mode: 'countdown', running: false, seconds: 4, value: 4.9 }
    ])
  })
})

/* ---------------------------------------------------- the browser display */

describe('the browser display', () => {
  /** The page's own clock code, with a stand-in for what it paints. */
  const page = () => {
    const html = displayPage({ version: 'test', display: {} })
    const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
    const lift = (name: string): string => {
      const start = script.indexOf(`function ${name}(`)
      let depth = 0
      for (let i = script.indexOf('{', start); start >= 0 && i < script.length; i++) {
        if (script[i] === '{') depth += 1
        else if (script[i] === '}' && --depth === 0) return script.slice(start, i + 1)
      }
      throw new Error(`the display page has no ${name}`)
    }
    return new Function(
      `var own={};function paintTimer(){}\n${['num', 'p2', 'shown', 'fmt', 'setOwn', 'ownNamed', 'ownNow'].map(lift).join('\n')}\nreturn {set:setOwn,named:ownNamed,now:ownNow,fmt:fmt}`
    )() as { set: (list: unknown) => void; named: (name: string) => string; now: (id: string) => number | null; fmt: (sec: number, mode: string) => string }
  }

  it('shows each timer’s second between what the app says, and stops at zero until it says otherwise', async () => {
    const d = await desk([timer(), timer({ id: 'up', name: 'Set', mode: 'elapsed' })])
    d.service.start('ny')
    d.service.start('up')
    const p = page()
    p.set(d.told())
    expect(p.named(' new YEAR ')).toBe('ny')
    expect(p.now('nobody')).toBeNull()
    vi.setSystemTime(NIGHT + 2400)
    expect([p.now('ny'), p.now('up')]).toEqual([88, 2])
    // The connection has been lost since: it counts on, to zero.
    vi.setSystemTime(NIGHT + 95_000)
    expect(p.now('ny')).toBe(0)
    p.set([{ id: 'ny', name: 'New Year', mode: 'countto', running: true, seconds: -2, value: -2.2 }])
    vi.setSystemTime(NIGHT + 96_000)
    expect(p.now('ny')).toBe(-3)
  })

  it('writes the seconds alone in that format', () => {
    const p = page()
    expect([60, 9, 0, -3].map((s) => p.fmt(s, 's'))).toEqual(['60', '9', '0', '-3'])
    expect(p.fmt(75, 'ms')).toBe('1:15')
  })
})
