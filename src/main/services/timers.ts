/**
 * The timers, running.
 *
 * An operator can have any number of them, as in ProPresenter: a countdown
 * for the sessions, one to midnight, a stopwatch. The timers themselves are
 * in the library (timers.json) with the macros and the props; here are their
 * clocks, which every screen, the phone page and the network show.
 *
 * One wake for them all, set for the moment the next second shown changes on
 * any of them. What each reads comes from the computer's own clock
 * (shared/timers.ts), so a wake that comes late changes nothing but itself.
 *
 * The schedule (timer.ts) runs its sessions on them: a session put on a timer
 * (`runSession`) has it count down to the session's end, and its name above
 * it, until the timer is reset, the next session takes it, or the schedule
 * goes on without it. A timer knows nothing else of the schedule.
 *
 * A timer can act by itself at a moment (AppTimer.cues): send a slide live as
 * a click on it does, or do what a slide's or a macro's action does. That
 * happens on the desk that started the timer; one following it over the
 * network gets what it put up from there.
 */
import { tr } from '../../shared/i18n'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from '../log'
import type { ServiceContext, ServiceModule } from '../context'
import { writeJsonAtomic } from './formats'
import type { AppTimer, AppTimerState, Id, SharedTimerState, TimerCue, TimerSession, TimerState } from '../../shared/types'
import {
  SESSION_TIMER_ID,
  coerceRun,
  coerceTimerSession,
  coerceTimerStates,
  countedBy,
  cuesReached,
  justBefore,
  nextSecondIn,
  pauseRun,
  resumedRun,
  runPending,
  runValue,
  setRun,
  shownSeconds,
  startRun,
  type TimerRun
} from '../../shared/timers'

/** The longest it goes without looking while a timer runs: a wall clock set back or forward is seen within this. */
const LOOK_MS = 250
/** Woken this long after the moment, not on it: a timer can fire a hair before the wall clock reaches it. */
const AFTER_MS = 1
/** A moment this much past the longest wait is still woken for itself rather than looked at just before. */
const NEAR_MS = 20
const SAVE_DEBOUNCE_MS = 400
/** Another desk's clock this many seconds from ours is another reading; closer is the same clock, a frame's travel apart. */
const SAME_CLOCK_S = 0.5
/** The same for a desk from before several timers, which sends whole seconds and none between them. */
const SAME_OLDER_CLOCK_S = 2
/** A session whose end is further off than this, either way, is from another day. */
const SESSION_FROM_TODAY_MS = 12 * 3_600_000

interface Clock {
  run: TimerRun
  /** What it read at the last look, for the cues reached since. */
  last: number
  /** Who moved it last: this desk, or another it is taken from (sync), which does its cues. Null, nobody since it was set. */
  by: 'desk' | 'sync' | null
  /** When: of two desks' clocks, the one moved last is the clock (see `adopt`). 0, never. */
  moved: number
  /** The session of the schedule running on it. */
  session?: TimerSession
  /**
   * Whether that session's end may start the next by itself (auto play).
   *
   * Only once it has had time left: a part the service reaches after its
   * printed end opens already over, and going on from there would race
   * through every later part whose end has also passed.
   */
  armed?: boolean
  /** The stage message an action of its put up: down again with a new run of the clock, while those words are still the ones up. */
  said?: string
}

/** A timer another desk is running that this library does not have. What that desk has up shows here too, its timers with it. */
interface Visitor {
  name: string
  /** The desk it comes from. */
  origin: string
  clock: Clock
}

let ctx: ServiceContext | null = null
let ticker: ReturnType<typeof setTimeout> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let clocks = new Map<Id, Clock>()
let visitors = new Map<Id, Visitor>()
/** What was last sent, so a look that changes nothing sends nothing. */
let sent = ''
/** Timers whose cues are being done now: one started again from its own cue does not do the cue at its start over. */
const acting = new Set<Id>()

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const timers = (): AppTimer[] => ctx?.services.library?.timers() ?? []

const clockOf = (timer: AppTimer, now = Date.now()): Clock => {
  let clock = clocks.get(timer.id)
  if (!clock) {
    const run = setRun(timer, now)
    clocks.set(timer.id, (clock = { run, last: run.held, by: null, moved: 0 }))
  }
  return clock
}

/** This desk moves it: later than any move of it seen so far, whatever the computers' own clocks say. */
const move = (clock: Clock, run: TimerRun, last: number): void => {
  Object.assign(clock, { run, last, by: 'desk', moved: Math.max(Date.now(), clock.moved + 1) } satisfies Clock)
}

/** A new run of the clock: the stage message its last one put up goes, unless other words have been typed over it. */
const quiet = (clock: Clock): void => {
  const { said } = clock
  delete clock.said
  const program = ctx?.services.program
  if (said && program?.state().stageMessage?.text === said) program.setStageMessage(null)
}

/** The clock standing at the timer's own setting, with no session on it. */
const setAgain = (timer: AppTimer, clock: Clock, now: number): void => {
  quiet(clock)
  delete clock.session
  const run = setRun(timer, now)
  move(clock, run, run.held)
}

const stateOf = (id: Id, name: string, { run, session }: Clock, now: number, pending = false): AppTimerState => ({
  id,
  name,
  mode: run.mode,
  running: run.running,
  seconds: shownSeconds(run.mode, runValue(run, now)),
  ...(pending ? { pending: true } : {}),
  ...(session ? { session } : {})
})

/** The library's timers in its order. */
const states = (now = Date.now()): AppTimerState[] =>
  timers().map((timer) => {
    const clock = clockOf(timer, now)
    return stateOf(timer.id, timer.name, clock, now, runPending(timer, clock.run))
  })

/** Those another desk is running and this library does not have. */
const visiting = (now: number): AppTimerState[] => [...visitors].map(([id, { name, clock }]) => stateOf(id, name, clock, now))

/** All of them, as other computers are told. */
const shared = (now = Date.now()): SharedTimerState[] =>
  [...states(now), ...visiting(now)].map((state) => {
    const clock = clocks.get(state.id) ?? visitors.get(state.id)?.clock
    return {
      ...state,
      value: clock ? runValue(clock.run, now) : state.seconds,
      ...(clock ? countedBy(clock.run) : {}),
      ...(clock?.by ? { moved: clock.moved, by: clock.by } : {})
    }
  })

const publish = (now = Date.now()): void => {
  if (!ctx) return
  const next = [...states(now), ...visiting(now)]
  const key = JSON.stringify([next, [...clocks.values()].map((clock) => clock.moved)])
  if (key === sent) return
  sent = key
  ctx.emit({ type: 'timers:state', states: next })
  ctx.services.server?.broadcast('timers', shared(now))
  ctx.services.timer?.clockMoved()
}

/** After a change: told, saved, and the next wake set for it. */
const settle = (): void => {
  publish()
  persist()
  arm()
}

/* ------------------------------------------------------------------ disk */

const runsFile = (): string => join(ctx?.paths.root ?? '.', 'timer-runs.json')

/** The clocks that have counted something, so a restart on the night does not lose them. */
const writeRuns = async (): Promise<void> => {
  if (!ctx) return
  const { root } = ctx.paths
  const file = runsFile()
  const runs = Object.fromEntries(
    [...clocks].filter(([, clock]) => !clock.run.fresh).map(([id, { run, by, moved, session }]) => [id, { ...run, by, moved, session }])
  )
  try {
    await mkdir(root, { recursive: true })
    await writeJsonAtomic(file, { version: 1, runs })
  } catch (err) {
    log.warn(`timers: could not save the clocks: ${errorText(err)}`)
  }
}

/** One write at a time: the last one, as the app closes, can come while another is on its way to the disk. */
let writing: Promise<void> = Promise.resolve()
const save = (): Promise<void> => (writing = writing.then(writeRuns))

const persist = (): void => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void save()
  }, SAVE_DEBOUNCE_MS)
}

const load = async (): Promise<void> => {
  let runs: Record<string, unknown> = {}
  try {
    const raw = JSON.parse(await readFile(runsFile(), 'utf8')) as { runs?: Record<string, unknown> }
    runs = raw?.runs && typeof raw.runs === 'object' ? raw.runs : {}
  } catch {
    // None saved yet: every timer starts set.
  }
  const now = Date.now()
  for (const timer of timers()) {
    const raw = (runs[timer.id] ?? {}) as { by?: unknown; moved?: unknown; session?: unknown }
    const saved = coerceRun(raw)
    const session = coerceTimerSession(raw.session)
    if (session && Math.abs(session.end - now) > SESSION_FROM_TODAY_MS) continue
    // Still running, or paused part-way; anything else stands at its start.
    const run = saved && (saved.running ? resumedRun(saved, now) : saved)
    if (!run) continue
    const moved = typeof raw.moved === 'number' && Number.isFinite(raw.moved) ? raw.moved : now
    const last = runValue(run, now)
    clocks.set(timer.id, { run, last, by: raw.by === 'sync' ? 'sync' : 'desk', moved, ...(session ? { session, armed: last > 0 } : {}) })
    if (run.running) log.info(`timers: “${timer.name}” is still running from before the app closed`)
  }
}

/* ------------------------------------------------------------------ cues */

/** What a cue does. One whose macro, slide or anything else has gone is skipped and logged, as a slide's actions are. */
const act = (timer: AppTimer, cue: TimerCue): void => {
  const action = cue.action
  if (!ctx || !action) return
  const { program, library } = ctx.services
  if (action.kind !== 'slide') {
    program?.runAction(action, `timer ${timer.name}`)
    const clock = clocks.get(timer.id)
    if (clock && action.kind === 'stage-message') clock.said = action.text ?? undefined
    return
  }
  const item = library?.getItem(action.itemId)
  const slideIndex = item?.slides.findIndex((slide) => slide.id === action.slideId) ?? -1
  if (!item || slideIndex < 0) return log.info(`timers: “${timer.name}”: slide ${action.slideId} is no longer in the library`)
  program?.show({ type: 'slide', itemId: item.id, slideIndex, slide: item.slides[slideIndex]! }, { actions: true })
}

/* ----------------------------------------------------------------- clock */

/** Does the cues reached, each once. */
const doCues = (due: Array<[AppTimer, TimerCue]>): void => {
  for (const [timer, cue] of due) {
    acting.add(timer.id)
    try {
      act(timer, cue)
    } catch (err) {
      log.warn(`timers: “${timer.name}” could not do its action at ${cue.at} s: ${errorText(err)}`)
    } finally {
      acting.delete(timer.id)
    }
  }
}

/** Reads every running clock: the cues reached since the last look, the ones that have run out, and what the screens show. */
const look = (): void => {
  const now = Date.now()
  let due: Array<[AppTimer, TimerCue]> = []
  const over: Array<{ timer: AppTimer; clock: Clock }> = []
  for (const timer of timers()) {
    const clock = clocks.get(timer.id)
    if (!clock?.run.running) continue
    const value = runValue(clock.run, now)
    const followed = clock.by === 'sync'
    if (!followed) for (const cue of cuesReached(timer.cues, clock.run.mode, clock.last, value)) due.push([timer, cue])
    if (clock.run.mode !== 'elapsed') {
      if (value > 0) clock.armed = true
      // One followed from another desk stops as it gets there; whether it goes on below zero is that desk's to say.
      else if (!followed || clock.last > 0) over.push({ timer, clock })
    }
    clock.last = value
  }
  for (const { timer, clock } of over) {
    // An ending session goes straight on to the next (auto play), which may be on this timer: before it is stopped or shown.
    const goOn = clock.session && clock.armed && clock.by !== 'sync' ? ctx?.services.timer?.sessionOver(clock.session.id) : null
    if (goOn) {
      const its = due.filter(([t]) => t === timer)
      due = due.filter(([t]) => t !== timer)
      doCues(its)
      goOn()
    } else if (!timer.allowOverrun && clock.run.running) {
      clock.run = { ...clock.run, running: false, held: 0 }
      persist()
    }
  }
  // A visitor stops at its end: its own desk says whether it goes on below zero.
  for (const { clock } of visitors.values()) {
    if (!clock.run.running) continue
    const value = runValue(clock.run, now)
    if (clock.run.mode !== 'elapsed' && clock.last > 0 && value <= 0) clock.run = { ...clock.run, running: false, held: 0 }
    clock.last = value
  }
  // The time first, so a slide a cue puts up shows the second it came at.
  publish()
  doCues(due)
}

function arm(): void {
  if (ticker) clearTimeout(ticker)
  ticker = null
  if (!ctx) return
  const now = Date.now()
  let wait = Infinity
  for (const { run } of [...clocks.values(), ...[...visitors.values()].map((v) => v.clock)]) if (run.running) wait = Math.min(wait, nextSecondIn(run.mode, runValue(run, now)))
  if (wait === Infinity) return
  const due = Number.isFinite(wait) ? Math.max(0, Math.ceil(wait)) + AFTER_MS : LOOK_MS
  ticker = setTimeout(
    () => {
      ticker = null
      look()
      arm()
    },
    due <= LOOK_MS + NEAR_MS ? due : LOOK_MS
  )
}

const find = (id: unknown): AppTimer => {
  const timer = timers().find((t) => t.id === id)
  if (!timer) throw new Error(tr('That timer is no longer in the library.'))
  return timer
}

/** Sets a run going: a hair before where it stands, so a cue at the length itself comes as it starts. */
const go = (id: Id, clock: Clock, run: TimerRun, now: number): void => {
  const value = runValue(run, now)
  move(clock, run, acting.has(id) || (clock.session && value <= 0) ? value : justBefore(run.mode, value))
  look()
  persist()
  arm()
}

const start = (id: Id): void => {
  const timer = find(id)
  const clock = clockOf(timer)
  if (clock.run.running) return
  const now = Date.now()
  const { session } = clock
  if (session && clock.run.mode !== 'elapsed' && (session.end > now || timer.allowOverrun)) {
    // A session ends when it ends: however long its clock was paused.
    clock.armed = true
    go(id, clock, { ...clock.run, running: true, fresh: false, anchor: session.end }, now)
    return
  }
  // Run out, or left by a session that is over: a new run, from the top.
  const spent = clock.run.mode !== 'elapsed' && (session !== undefined || clock.run.held <= 0)
  if (spent) {
    quiet(clock)
    delete clock.session
  }
  go(id, clock, startRun(spent ? setRun(timer, now) : clock.run, now), now)
}

const pause = (id: Id): void => {
  const clock = clockOf(find(id))
  if (!clock.run.running) return
  const run = pauseRun(clock.run, Date.now())
  move(clock, run, run.held)
  settle()
}

const reset = (id: Id): void => {
  const timer = find(id)
  setAgain(timer, clockOf(timer), Date.now())
  settle()
}

const retime = (id: Id): void => {
  const timer = find(id)
  const clock = clockOf(timer)
  const { running } = clock.run
  const now = Date.now()
  setAgain(timer, clock, now)
  if (running) go(id, clock, startRun(clock.run, now), now)
  else settle()
}

/* -------------------------------------------------------------- sessions */

/** The timers a session is on: one, but for a desk that has another's clock. */
const holding = (sessionId: Id): Array<{ timer: AppTimer; clock: Clock }> =>
  timers().flatMap((timer) => {
    const clock = clocks.get(timer.id)
    return clock?.session?.id === sessionId ? [{ timer, clock }] : []
  })

const releaseSession = (sessionId: Id): void => {
  const on = holding(sessionId)
  if (on.length === 0) return
  for (const { timer, clock } of on) setAgain(timer, clock, Date.now())
  settle()
}

const runSession = (id: Id, session: TimerSession, began = Date.now()): void => {
  const timer = find(id)
  const now = Date.now()
  for (const other of holding(session.id)) if (other.timer.id !== id) setAgain(other.timer, other.clock, now)
  const clock = clockOf(timer, now)
  quiet(clock)
  const set = setRun(timer, now)
  const run: TimerRun = { ...set, running: true, fresh: false, anchor: set.mode === 'elapsed' ? Math.min(began, now) : session.end }
  clock.session = session
  clock.armed = session.end > now
  go(id, clock, run, now)
}

/** The schedule has come to its end: the last session's timer stops, a countdown at zero. */
const finishSession = (sessionId: Id): void => {
  const now = Date.now()
  for (const { clock } of holding(sessionId)) {
    const run = clock.run.mode === 'elapsed' ? pauseRun(clock.run, now) : { ...clock.run, running: false, held: 0 }
    move(clock, run, run.held)
  }
  settle()
}

const renameSession = (sessionId: Id, name: string): void => {
  const on = holding(sessionId).filter(({ clock }) => clock.session!.name !== name)
  if (on.length === 0) return
  for (const { clock } of on) clock.session = { ...clock.session!, name }
  settle()
}

/**
 * The library's timers changed: a new one is set, a deleted one's clock goes,
 * and an edited one is set again when nothing would be lost by it. One that
 * is running, or stands part-way, waits for Reset (AppTimerState.pending).
 */
const refresh = (): void => {
  const now = Date.now()
  const list = timers()
  const kept = new Set(list.map((t) => t.id))
  for (const id of [...clocks.keys()]) if (!kept.has(id)) clocks.delete(id)
  for (const id of kept) visitors.delete(id)
  for (const timer of list) {
    const clock = clockOf(timer, now)
    const { run } = clock
    // Stopped past its end and no longer allowed there: it reads zero.
    if (!run.running && !timer.allowOverrun && run.mode !== 'elapsed' && run.held < 0) clock.run = { ...run, held: 0 }
    if (run.running || clock.session || !runPending(timer, run)) continue
    const partWay = !run.fresh && run.mode !== 'countto' && run.held > 0
    if (partWay) continue
    const again = setRun(timer, now)
    // Its last move stays, so a desk that still stands where that left it does not put this one back there.
    Object.assign(clock, { run: again, last: again.held, by: null })
  }
  publish(now)
  persist()
  arm()
}

/**
 * Becomes the clocks another desk is running (sync).
 *
 * The one moved last is the clock, whichever desk that was at: a Pause here
 * and a second that desk sent as it was pressed cross on the way, and the
 * Pause is the later. Told of an older one, this desk keeps its own, which
 * the other hears of. A desk that only follows takes what it is given.
 */
const adopt = (raw: unknown, origin: string, follow = false): void => {
  const now = Date.now()
  const theirs = coerceTimerStates(raw)
  let changed = false
  for (const state of theirs) {
    const timer = timers().find((t) => t.id === state.id)
    const visitor = timer ? undefined : visitors.get(state.id)
    const clock = timer ? clockOf(timer, now) : visitor?.clock
    const moved = state.moved ?? 0
    // Only set there: it has nothing to say about ours.
    if (timer && !moved) continue
    if (clock) {
      if (moved < clock.moved && !follow) continue
      const same =
        moved === clock.moved &&
        clock.run.mode === state.mode &&
        clock.run.running === state.running &&
        clock.session?.id === state.session?.id &&
        clock.session?.name === state.session?.name &&
        Math.abs(runValue(clock.run, now) - state.value) < SAME_CLOCK_S
      if (same && (timer || (visitor!.name === state.name && visitor!.origin === origin))) continue
      // The same move, read differently: this computer's clock was put right, say. The desk that made it says which.
      if (timer && moved === clock.moved && !follow && !(clock.by === 'sync' && state.by === 'desk')) continue
    }
    changed = true
    const set = setRun({ mode: state.mode, duration: timer?.duration ?? 1, targetTime: timer?.targetTime ?? '00:00' }, now)
    const { duration, targetTime } = state
    const other = duration !== undefined && targetTime !== undefined && (duration !== set.duration || targetTime !== set.targetTime)
    const run: TimerRun = {
      ...set,
      ...(state.running
        ? { running: true, fresh: false, held: state.value, anchor: now + (state.mode === 'elapsed' ? -1000 : 1000) * state.value }
        : { held: state.value, fresh: state.value === set.held && !state.session }),
      ...(other ? { there: { duration, targetTime } } : {})
    }
    // Set again over there, or on to another session: what an action here put up on the stage goes with it.
    if (timer && clock && (run.fresh || clock.session?.id !== state.session?.id)) quiet(clock)
    const taken: Clock = {
      run,
      last: runValue(run, now),
      by: 'sync',
      moved,
      ...(state.session ? { session: state.session } : {}),
      ...(clock?.said ? { said: clock.said } : {})
    }
    if (timer) clocks.set(timer.id, taken)
    else visitors.set(state.id, { name: state.name, origin, clock: taken })
  }
  const there = new Set(theirs.map((state) => state.id))
  for (const [id, visitor] of [...visitors]) {
    if (visitor.origin !== origin || there.has(id)) continue
    visitors.delete(id)
    changed = true
  }
  if (!changed) return
  settle()
}

/**
 * Becomes the clock of a desk from before there were several timers, as the
 * Session timer: that desk has the one, sends it once a second as it changes,
 * and says nothing of who moved it last.
 */
const adoptOlder = (from: TimerState): void => {
  const timer = timers().find((t) => t.id === SESSION_TIMER_ID)
  if (!timer) return
  const now = Date.now()
  const clock = clockOf(timer, now)
  const end = typeof from.targetAt === 'number' && Number.isFinite(from.targetAt) ? from.targetAt : null
  const value = from.running && end !== null ? (end - now) / 1000 : Number.isFinite(from.remaining) ? from.remaining : 0
  const name = from.running && end !== null ? from.currentSessionName : null
  if (
    clock.run.running === from.running &&
    clock.run.mode !== 'elapsed' &&
    (clock.session?.name ?? null) === name &&
    Math.abs(runValue(clock.run, now) - value) <= SAME_OLDER_CLOCK_S
  ) {
    return
  }
  const run: TimerRun = {
    ...setRun({ mode: from.mode === 'countto' ? 'countto' : 'countdown', duration: timer.duration, targetTime: timer.targetTime }, now),
    running: from.running,
    fresh: false,
    held: value,
    anchor: now + 1000 * value
  }
  if (clock.session?.name !== name) quiet(clock)
  clocks.set(timer.id, {
    run,
    last: value,
    by: 'sync',
    moved: Math.max(now, clock.moved + 1),
    ...(name && end !== null ? { session: { id: from.currentSessionId ?? 'other', name, end, length: Math.max(0, from.duration) } } : {}),
    ...(clock.said ? { said: clock.said } : {})
  })
  settle()
}

/* ---------------------------------------------------------------- module */

const mod: ServiceModule = {
  name: 'timers',

  async register(context: ServiceContext): Promise<void> {
    ctx = context
    context.handle('timers:states', async () => [...states(), ...visiting(Date.now())])
    context.handle('timers:start', async (id) => start(id))
    context.handle('timers:pause', async (id) => pause(id))
    context.handle('timers:reset', async (id) => reset(id))
    await load()
    context.services.timers = {
      states: () => states(),
      shared: () => shared(),
      has: (id) => timers().some((t) => t.id === id),
      setTo: (id) => {
        const run = clocks.get(id)?.run
        return run && countedBy(run)
      },
      start,
      pause,
      reset,
      retime,
      runSession,
      releaseSession,
      finishSession,
      renameSession,
      refresh,
      adopt,
      adoptOlder
    }
    arm()
  },

  async ready(): Promise<void> {
    publish()
  },

  async dispose(): Promise<void> {
    if (ticker) clearTimeout(ticker)
    ticker = null
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    await save()
    ctx = null
    clocks = new Map()
    visitors = new Map()
    sent = ''
  }
}

export default mod
