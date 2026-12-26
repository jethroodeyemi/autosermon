/**
 * The schedule, running.
 *
 * A schedule is sessions, each with a length and a time to begin if it is
 * printed, and the one timer they run on (Schedule.timerId). Starting a
 * session puts its slide up and runs it on that timer, as a countdown to when
 * it is meant to end; the timers themselves, with their clocks, are
 * timers.ts. What is here is which session is current and what comes next:
 * auto play, dynamic adjustment, the triggers.
 *
 * Anything that says Start, Pause or Reset without naming a timer (a
 * shortcut, the phone page, a slide action from when there was one timer)
 * comes here too, and goes to the schedule's timer.
 */
import { tr, trn } from '../../shared/i18n'
import { mkdir, readFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { dirname, join } from 'node:path'
import type { ServiceContext, ServiceModule } from '../context'
import type { AppTimer, AppTimerMode, Id, OverrunPolicy, Schedule, Session, SharedTimerState, TimerState } from '../../shared/types'
import { plannedSeconds, sessionEndsAt } from '../../shared/session-times'
import { stepSlide } from '../../shared/stage'
import { inOtherWords } from '../../shared/starter-words'
import { APP_TIMER_MODES, SESSION_TIMER_ID, nextTimeOfDay, scheduleTimer } from '../../shared/timers'
import { coerceSchedule, writeJsonAtomic } from './formats'

/** The longest it goes without looking at the end of a session no timer counts down to: a wall clock set back or forward is seen within this. */
const LOOK_MS = 1000
/** Woken this long after the moment, not on it: a timer can fire a hair before the wall clock reaches it. */
const AFTER_MS = 1
const DEFAULT_DURATION = 300
/** Compression never shrinks a session below this. */
const MIN_SESSION = 30
const SAVE_DEBOUNCE_MS = 400
/** A session whose end is further off than this is from another day. */
const FROM_TODAY_MS = 12 * 3_600_000
/** How long another computer has to answer "From network…". */
const PEER_TIMEOUT_MS = 6000
/** A schedule is a few kilobytes; anything near this is not one. */
const PEER_MAX_BYTES = 2_000_000

let ctx: ServiceContext | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let endWake: ReturnType<typeof setTimeout> | null = null

let schedule: Schedule | null = null

/** The current session as it runs. */
interface Running {
  id: Id
  /** Epoch ms: when it began, and when it is meant to end. */
  began: number
  end: number
  /** Its planned length in seconds. */
  length: number
  /** The timer it was put on; null when it has none, or that timer has gone. */
  timerId: Id | null
  /** It has had time left, so its end may start the next by itself; one opened already over goes on only by hand. */
  armed: boolean
}

/** Null before the first session, once its timer is reset, and at the end of the schedule. */
let current: Running | null = null

const config = {
  currentSessionId: null as Id | null,
  autoPlay: false,
  useDurations: true,
  triggerOnce: true,
  overrunPolicy: 'none' as OverrunPolicy
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/* ------------------------------------------------------------ time maths */

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

/** "9:5", "9.05" or "09:05" as minutes of the day; null for anything that is not a time. */
const minutesOfDay = (value: string | undefined): number | null => {
  const m = /^\s*(\d{1,2})\s*[:.]\s*(\d{1,2})\s*$/.exec(value ?? '')
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return Number(m[1]) * 60 + Number(m[2])
}

const fromMinutesOfDay = (minutes: number): string => {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`
}

const clockOf = (epoch: number): string => {
  const d = new Date(epoch)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/* ------------------------------------------------------------- the timer */

const timers = (): AppTimer[] => ctx?.services.library?.timers() ?? []

/** The timer the sessions run on, while the library has it. */
const sessionsTimer = (): Id | null => scheduleTimer(schedule, timers())?.id ?? null

/** The timer the transport drives: the schedule's, else the Session timer, else the first there is. */
const mainTimer = (): AppTimer | null => {
  const all = timers()
  return scheduleTimer(schedule, all) ?? all.find((t) => t.id === SESSION_TIMER_ID) ?? all[0] ?? null
}

const clockState = (id: Id | null | undefined): SharedTimerState | undefined =>
  id ? ctx?.services.timers?.shared().find((t) => t.id === id) : undefined

/* ------------------------------------------------------------ state I/O */

const snapshotState = (): TimerState => {
  const timer = mainTimer()
  const clock = clockState(timer?.id)
  const session = clock?.session
  // What the clock is counting: a new length on a timer that runs waits for Reset.
  const set = (timer && ctx?.services.timers?.setTo(timer.id)) ?? timer
  const now = Date.now()
  const mode = clock?.mode ?? timer?.mode ?? 'countdown'
  return {
    timerId: timer?.id ?? null,
    // A session counts down to its end whatever the timer counts by itself.
    mode: session && mode !== 'elapsed' ? 'countto' : mode,
    running: clock?.running ?? false,
    remaining: clock?.seconds ?? 0,
    duration: session?.length ?? set?.duration ?? 0,
    targetTime: session ? clockOf(session.end) : (set?.targetTime ?? '00:00'),
    targetAt: session
      ? session.end
      : mode === 'countto' && set
        ? clock?.running
          ? Math.round(now + clock.value * 1000)
          : nextTimeOfDay(set.targetTime, now)
        : null,
    label: session?.name ?? null,
    currentSessionId: config.currentSessionId,
    currentSessionName: currentName(),
    autoPlay: config.autoPlay,
    allowOverrun: timer?.allowOverrun ?? false,
    useDurations: config.useDurations,
    triggerOnce: config.triggerOnce,
    overrunPolicy: config.overrunPolicy
  }
}

/** What was last sent, so a second that turns on another timer sends nothing. */
let sent = ''

const publish = (state = snapshotState()): void => {
  if (!ctx) return
  sent = JSON.stringify(state)
  ctx.emit({ type: 'timer:state', state })
  ctx.services.server?.broadcast('timer', state)
}

/* ---------------------------------------------------------- persistence */

const stateFile = (): string => join(ctx?.paths.root ?? '.', 'timer.json')

const writeState = async (): Promise<void> => {
  if (!ctx) return
  const file = stateFile()
  const payload = { ...config, running: current, schedule }
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeJsonAtomic(file, payload)
  } catch (err) {
    // The service may have stopped while the file was written (the app quitting).
    ctx?.toast('warn', tr('Could not save the schedule’s settings: {reason}', { reason: errorText(err) }))
  }
}

/** One write at a time: the last one, as the app closes, can come while another is on its way to the disk. */
let writing: Promise<void> = Promise.resolve()
const save = (): Promise<void> => (writing = writing.then(writeState))

const persist = (): void => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void save()
  }, SAVE_DEBOUNCE_MS)
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isSchedule = (value: unknown): value is Schedule => isRecord(value) && typeof value.id === 'string' && Array.isArray(value.sessions)

/** The session that was running when the app closed, while it still has time left. */
const coerceRunning = (v: unknown, now: number): Running | null => {
  if (!isRecord(v) || v.id !== config.currentSessionId || typeof v.id !== 'string') return null
  const [began, end, length] = [v.began, v.end, v.length]
  if (typeof began !== 'number' || typeof end !== 'number' || typeof length !== 'number') return null
  if (!(end > now) || end - now > FROM_TODAY_MS) return null
  return { id: v.id, began, end, length, timerId: typeof v.timerId === 'string' ? v.timerId : null, armed: true }
}

const load = async (): Promise<void> => {
  if (!ctx) return
  try {
    const p: unknown = JSON.parse(await readFile(stateFile(), 'utf8'))
    if (!isRecord(p)) return
    // What an older version kept of its one clock here is the Session timer's now (sessionTimerFrom, read by the library).
    applySwitches(p)
    // Read as any schedule is, so one saved by an older version is brought forward (SCHEDULE_VERSION).
    if (isSchedule(p.schedule)) schedule = coerceSchedule(p.schedule)
    if (typeof p.currentSessionId === 'string') {
      const exists = schedule?.sessions.some((s) => s.id === p.currentSessionId)
      config.currentSessionId = exists ? p.currentSessionId : null
    }
    current = coerceRunning(p.running, Date.now())
  } catch {
    // Nothing saved yet — the defaults above are the first-run state.
  }
}

/**
 * The schedule's switches: auto play, use durations, trigger once and
 * dynamic adjustment.
 *
 * They live here, in `config`, and are saved in timer.json with the rest of
 * it, because this is what moves the service on whichever window is open.
 * They used to be kept by one screen alone, in that window's storage, and
 * only ever reached the clock as a side effect of that screen being open:
 * auto play ran only while it was on screen, Use durations off did nothing,
 * and Shift+N never adjusted anything. `timer:set` carries them; unknown
 * fields are ignored.
 */
const applySwitches = (p: Record<string, unknown>): void => {
  if (typeof p.autoPlay === 'boolean') config.autoPlay = p.autoPlay
  if (typeof p.useDurations === 'boolean') config.useDurations = p.useDurations
  if (typeof p.triggerOnce === 'boolean') config.triggerOnce = p.triggerOnce
  if (p.overrunPolicy === 'none' || p.overrunPolicy === 'compress' || p.overrunPolicy === 'shift') {
    config.overrunPolicy = p.overrunPolicy
  }
}

/**
 * Put the timer's copy of the running order back where the operator reads it.
 *
 * `persist()` writes timer.json, which nothing else reads. The running order
 * every screen shows is the library's copy, and the renderer pushes that copy
 * into the timer on every edit — so a change that lived only in here (an
 * adjustment, a trigger that has fired) was both invisible and certain to be
 * overwritten by the next keystroke.
 *
 * Only what the timer changed goes back, onto the library's own copy: which
 * triggers have fired, and for an adjustment the times and lengths. Anything
 * else there may be newer than this copy (a restored backup, an import), and
 * writing the whole of this one over it would undo that. A schedule the
 * library does not hold, deleted or never saved, is left alone rather than
 * brought back.
 */
const saveBack = (what: 'triggers' | 'times'): void => {
  const library = ctx?.services.library
  const stored = schedule ? library?.getSchedule(schedule.id) : undefined
  if (!schedule || !library || !stored) return
  const mine = new Map(schedule.sessions.map((s) => [s.id, s]))
  let changed = false
  const sessions = stored.sessions.map((s) => {
    const m = mine.get(s.id)
    if (!m) return s
    const next: Session = { ...s, triggered: m.triggered }
    if (what === 'times') {
      next.start = m.start
      next.duration = m.duration
    }
    if (next.triggered !== s.triggered || next.start !== s.start || next.duration !== s.duration) changed = true
    return next
  })
  if (!changed) return
  void library.saveSchedule({ ...stored, sessions }).catch((err) => {
    ctx?.toast('warn', tr('Could not save the running order: {reason}', { reason: errorText(err) }))
  })
}

/* -------------------------------------------------------------- sessions */

const sessions = (): Session[] => schedule?.sessions ?? []

const indexOfCurrent = (): number => {
  if (!config.currentSessionId) return -1
  return sessions().findIndex((s) => s.id === config.currentSessionId)
}

/**
 * How long a session should run. With `useDurations` off we prefer the gap
 * between this session's start and the next one's.
 */
const sessionDuration = (index: number): number =>
  sessions()[index] ? plannedSeconds(sessions(), index, config.useDurations) : DEFAULT_DURATION

/** The name of the current session, or null when there is none. */
const currentName = (): string | null => sessions()[indexOfCurrent()]?.name ?? null

/** The next session to run: the first untriggered one after the current index. */
const nextSession = (): Session | null => {
  const list = sessions()
  const from = indexOfCurrent() + 1
  for (let i = from; i < list.length; i++) if (!list[i].triggered) return list[i]
  return list[from] ?? null
}

/**
 * Push the slide a session triggers onto the program output.
 *
 * Started by the clock running out (auto play), the slide cuts as every slide
 * the app puts up by itself does; started by a hand, it keeps its transition.
 */
const fireTrigger = (session: Session, auto = false): void => {
  if (!ctx || !session.triggerItemId) return
  const item = ctx.services.library?.getItem(session.triggerItemId)
  if (!item) {
    ctx.toast('warn', tr('The presentation for “{name}” no longer exists.', { name: session.name }))
    return
  }
  const order =
    item.arrangement && item.arrangement.length > 0
      ? item.arrangement
          .map((id) => item.slides.find((s) => s.id === id))
          .filter((s): s is NonNullable<typeof s> => Boolean(s))
      : item.slides
  if (order.length === 0) return
  const chosen = clamp(session.triggerSlideIndex ?? 0, 0, order.length - 1)
  // One disabled since is passed over for the next that is not, as Next does; the chosen one when there is none.
  const on = stepSlide(order, chosen - 1, 1)
  const index = on < 0 ? chosen : on
  const slide = order[index]
  if (!slide) return
  // Sent live as the operator moving the service, so the slide's actions run.
  ctx.services.program?.show({ type: 'slide', itemId: item.id, slideIndex: index, slide }, auto ? { actions: true, cut: true } : { actions: true })
}

/** The session just started without its trigger, which it still has to fire: `fireHeldTrigger`. */
let heldTrigger: Id | null = null

/**
 * The trigger of the session just started, for the director: the operator
 * started the session, so its slide goes up. False when it has none to fire.
 */
const fireHeldTrigger = (sessionId: Id): boolean => {
  const session = heldTrigger === sessionId ? sessions().find((s) => s.id === sessionId) : undefined
  heldTrigger = null
  if (!session) return false
  fireTrigger(session)
  return true
}

/**
 * Absorb an overrun into the sessions that have not run yet.
 * `compress` shrinks their durations proportionally and re-flows the start
 * times from now; `shift` simply pushes every later start back.
 */
const applyOverrunPolicy = (overrun: number): void => {
  if (!schedule || config.overrunPolicy === 'none' || overrun < 1) return
  const list = schedule.sessions
  const from = indexOfCurrent() + 1
  const later = list.slice(from).filter((s) => !s.triggered)
  if (later.length === 0) return

  if (config.overrunPolicy === 'compress') {
    const total = later.reduce((sum, s) => sum + Math.max(0, s.duration), 0)
    if (total <= 0) return
    const floor = later.length * MIN_SESSION
    const target = Math.max(floor, total - overrun)
    const factor = target / total
    for (const s of later) s.duration = Math.max(MIN_SESSION, Math.round(s.duration * factor))
    // Re-flow start times from now so the printed schedule matches reality.
    let clock = Date.now()
    for (let i = from; i < list.length; i++) {
      const s = list[i]
      if (s.triggered) continue
      if (s.start) s.start = clockOf(clock)
      clock += Math.max(0, s.duration) * 1000
    }
  } else {
    const shift = Math.round(overrun / 60)
    if (shift <= 0) return
    for (const s of later) {
      if (!s.start) continue
      const mins = minutesOfDay(s.start)
      if (mins === null) continue
      s.start = fromMinutesOfDay(mins + shift)
    }
  }
  schedule.updatedAt = Date.now()
  persist()
  // The whole point of dynamic adjustment: the printed order has to match
  // what is actually happening.
  saveBack('times')
}

/**
 * Dynamic adjustment for a session started by hand, from any screen.
 *
 * Absorbs the difference between the session's printed start and the minute
 * it actually started:
 *  - shift: that session and every one after it move by the same number of
 *    minutes, earlier or later
 *  - compress: a late start comes out of the sessions after it, so the service
 *    still ends when it was meant to; none is cut below a minute, and an early
 *    start changes nothing
 *
 * Returns null when nothing changes. Pure, so it can be tested without a
 * clock: `nowMinutes` is the minute of the day it is being started at.
 */
export const adjustForStart = (
  list: Session[],
  index: number,
  policy: OverrunPolicy,
  nowMinutes: number
): { sessions: Session[]; message: string } | null => {
  if (policy === 'none' || index < 0 || index >= list.length) return null
  const planned = minutesOfDay(list[index].start)
  if (planned === null) return null
  // Across midnight a session started at 00:02 for 23:58 is four minutes late,
  // not a day early.
  const delta = ((((nowMinutes - planned + 720) % 1440) + 1440) % 1440) - 720
  if (delta === 0) return null

  if (policy === 'shift') {
    const sessions = list.map((s, i) => {
      const at = i >= index ? minutesOfDay(s.start) : null
      return at === null ? s : { ...s, start: fromMinutesOfDay(at + delta) }
    })
    const count = list.length - index
    return {
      sessions,
      message: trn(count, 'Shifted {n} session by {minutes} min.', 'Shifted {n} sessions by {minutes} min.', {
        minutes: `${delta > 0 ? '+' : ''}${delta}`
      })
    }
  }

  if (delta < 0) return null
  const rest = list.slice(index + 1)
  const total = rest.reduce((n, s) => n + Math.max(0, s.duration), 0)
  if (total <= 0) return null
  const target = Math.max(60 * rest.length, total - delta * 60)
  const factor = target / total
  let cursor = planned + delta + Math.round(Math.max(0, list[index].duration) / 60)
  const sessions = list.map((s, i) => {
    if (i < index) return s
    if (i === index) return s.start ? { ...s, start: fromMinutesOfDay(planned + delta) } : s
    const duration = Math.max(60, Math.round((Math.max(0, s.duration) * factor) / 60) * 60)
    const next: Session = { ...s, duration, start: s.start ? fromMinutesOfDay(cursor) : s.start }
    cursor += Math.round(duration / 60)
    return next
  })
  return {
    sessions,
    message: trn(
      rest.length,
      'Compressed {n} remaining session to absorb {minutes} min.',
      'Compressed {n} remaining sessions to absorb {minutes} min.',
      { minutes: delta }
    )
  }
}

/**
 * Applies dynamic adjustment to a session about to be started by hand.
 *
 * Here rather than on the Schedule screen, where it used to be, so a start from
 * the command palette or the remote is adjusted the same as Start on a row.
 * Moving on at the end of a session (auto play, Shift+N) is
 * `applyOverrunPolicy`'s job instead, which knows how long the last one ran.
 */
const adjustLateStart = (sessionId: Id): void => {
  if (!schedule || config.overrunPolicy === 'none') return
  const index = schedule.sessions.findIndex((s) => s.id === sessionId)
  const now = new Date()
  const result = adjustForStart(schedule.sessions, index, config.overrunPolicy, now.getHours() * 60 + now.getMinutes())
  if (!result) return
  schedule.sessions = result.sessions
  schedule.updatedAt = Date.now()
  persist()
  saveBack('times')
  ctx?.toast('info', result.message)
}

/**
 * What starting a session does besides the clock.
 *
 * `screens: false` is a slide action starting it: the slide that asked is the
 * one going up, so the session's own trigger slide does not replace it and a
 * session with no trigger does not take it down.
 */
interface SessionStart {
  screens?: boolean
  /** Started by the clock running out (auto play), not by a hand. */
  auto?: boolean
}

/** When a session being started really began, if not now. */
export interface SessionBegan {
  /**
   * Epoch ms. The director knows better than now for a part it recognised in
   * the room: the room began it before the app was sure of it.
   */
  began?: number
}

/**
 * Runs a session on its timer, as a countdown to when it is meant to end
 * (session-times.ts): its printed end when the sheet prints a time for it,
 * otherwise its length from when it began, with dynamic adjustment moving
 * either the way the Schedule screen says. However late the app is in
 * starting it, the end is the same.
 */
const startSession = (sessionId: Id, timing: SessionBegan = {}, options: SessionStart = {}): void => {
  const list = sessions()
  const index = list.findIndex((s) => s.id === sessionId)
  const session = list[index]
  if (!session) {
    ctx?.toast('warn', tr('That session is no longer in the schedule.'))
    return
  }
  const wasTriggered = session.triggered
  session.triggered = true
  config.currentSessionId = session.id
  const at = Date.now()
  const began = timing.began !== undefined && Number.isFinite(timing.began) ? Math.min(timing.began, at) : at
  const end = sessionEndsAt(list, index, { began, now: at, policy: config.overrunPolicy, useDurations: config.useDurations })
  runOnTimer(session, { id: session.id, began, end, length: sessionDuration(index), timerId: sessionsTimer(), armed: end > at })
  if (schedule) schedule.updatedAt = Date.now()

  /*
   * Not while the app is running the service by ear.
   *
   * A trigger puts a segment's first slide up the moment the segment starts,
   * which is right when a person is driving: they moved the service, so they
   * meant it. The director moves the service on evidence, and it decides what
   * goes on the screens from what it hears. Over a recorded service a trigger
   * firing behind it put the thanksgiving's first song up ten minutes early,
   * and it sat through the end of the sermon. For a session the operator
   * starts while it runs, the director asks for it (`fireHeldTrigger`).
   */
  const screens = options.screens !== false && !ctx?.services.director?.enabled()
  const due = Boolean(session.triggerItemId) && (!config.triggerOnce || !wasTriggered)
  heldTrigger = due && !screens ? session.id : null
  if (screens && due) fireTrigger(session, options.auto === true)
  /*
   * And a session that triggers nothing takes down what the last one put up.
   *
   * A trigger shows its slide with no hold, which is right — an operator moved
   * the service, so they meant it — but nothing here ever took one down again.
   * On the running order the importer builds, only the sessions that own songs
   * get a trigger: Praise, then Prayer, then the sermon, then Thanksgiving. So
   * the opening song's first slide went up and stayed on the projector, the
   * stage screen and the livestream through the prayer and the whole sermon,
   * and the closing song's sat through the benediction and past the end of the
   * service. With `autoPlay` on, nobody had to touch anything for that to
   * happen.
   *
   * The director's own segment entry has always cleared; this is the same
   * thing for the churches running the timer without it. Until 22 Dec 2026 it
   * cleared under a running director as well, and a song still being sung was
   * gone from the screens before the director had looked at whether to keep it.
   */
  if (screens && !session.triggerItemId) ctx?.services.program?.clearSlide()

  publish()
  persist()
  watchEnd()
  // Its trigger has now fired: the schedule table dims it, and Trigger once
  // still holds after the next edit on the Schedule screen replaces this copy.
  if (!wasTriggered) saveBack('triggers')
}

/** Puts the current session on its timer, and takes the one before it off any other. */
const runOnTimer = (session: Session, next: Running): void => {
  const clocks = ctx?.services.timers
  // None while the timers change hands: `clockMoved` is told of each, and would find this one not yet on its own.
  current = null
  for (const state of clocks?.states() ?? []) {
    if (state.session && state.id !== next.timerId) clocks?.releaseSession(state.session.id)
  }
  if (next.timerId) clocks?.runSession(next.timerId, { id: session.id, name: session.name, end: next.end, length: next.length }, next.began)
  // An action of the timer's at its start can have moved the schedule on already.
  if (!current && config.currentSessionId === session.id) current = next
}

/** Move to the next session, first absorbing whatever the one running overran by. */
const advance = (options: SessionStart = {}): void => {
  if (current) applyOverrunPolicy(Math.max(0, (Date.now() - current.end) / 1000))
  const next = nextSession()
  // By hand while a service is running: the operator moving it, as Start on a row is (`timer:startSession`).
  if (next && !options.auto && options.screens !== false && ctx?.services.director?.goToSession(next.id)) return
  if (next) return startSession(next.id, {}, options)
  if (current) ctx?.services.timers?.finishSession(current.id)
  current = null
  publish()
  persist()
  ctx?.toast('info', tr('End of the schedule.'))
}

/**
 * Auto play at the end of a session whose timer does not count down to it:
 * one with no timer, or on one counting up. A countdown says so itself, on
 * the second (`sessionOver`). Paused, the session waits as a countdown does.
 */
const watchEnd = (): void => {
  if (endWake) clearTimeout(endWake)
  endWake = null
  if (!ctx || !config.autoPlay || !current?.armed || current.id !== config.currentSessionId) return
  if (current.timerId) {
    const clock = clockState(current.timerId)
    if (!clock?.running || clock.mode !== 'elapsed') return
  }
  const left = current.end - Date.now()
  if (left <= 0) {
    if (nextSession()) advance({ auto: true })
    return
  }
  endWake = setTimeout(watchEnd, Math.min(left + AFTER_MS, LOOK_MS))
}

/** A timer has run out under its session: what starts the next, with auto play on and one left. */
const sessionOver = (sessionId: Id): (() => void) | null =>
  config.autoPlay && sessionId === config.currentSessionId && nextSession() ? () => advance({ auto: true }) : null

/** A timer's clock moved: whether the current session is still on it, and what the transport's timer now reads. */
const clockMoved = (): void => {
  if (!ctx) return
  if (current?.timerId) {
    const clock = clockState(current.timerId)
    // Its timer was deleted: the session goes on without one.
    if (!clock) current = { ...current, timerId: null }
    // Reset, or set to something else: the session's time is no longer kept.
    else if (clock.session?.id !== current.id) current = null
  }
  const state = snapshotState()
  if (JSON.stringify(state) !== sent) publish(state)
  watchEnd()
}

/** The schedule was edited, or another loaded. The current session goes on, under its new name or on the schedule's new timer. */
const setSchedule = (next: Schedule): void => {
  schedule = structuredClone(next)
  const session = sessions()[indexOfCurrent()]
  if (!session) {
    config.currentSessionId = null
    current = null
  } else if (current) {
    ctx?.services.timers?.renameSession(session.id, session.name)
    const timerId = sessionsTimer()
    if (timerId !== current.timerId) runOnTimer(session, { ...current, timerId })
  }
  publish()
  persist()
  watchEnd()
}

/* ------------------------------------------------------------- transport */

const drive = (op: 'start' | 'pause' | 'reset'): void => {
  const timer = mainTimer()
  if (timer) ctx?.services.timers?.[op](timer.id)
  else ctx?.toast('info', tr('There are no timers. Add one in the Timer tab.'))
}

/**
 * The transport's timer set at once, and the schedule's switches.
 *
 * What `timer:set` does, reachable from inside the app as well: the LAN API
 * sets a countdown through here rather than through the operator window, so
 * the phone remote keeps working with that window closed. A new type, length
 * or time is on the clock now, running or not; an edit in the Timer tab
 * waits for Reset instead.
 */
const setTimer = (patch: Partial<TimerState> & Record<string, unknown>): TimerState => {
  if (!isRecord(patch)) return snapshotState()
  applySwitches(patch)
  const timer = mainTimer()
  const mode = APP_TIMER_MODES.includes(patch.mode as AppTimerMode) ? (patch.mode as AppTimerMode) : undefined
  const duration = typeof patch.duration === 'number' && Number.isFinite(patch.duration) ? Math.max(1, Math.round(patch.duration)) : undefined
  const target = typeof patch.targetTime === 'string' ? minutesOfDay(patch.targetTime) : null
  /*
   * Only a change to the clock itself sets it again.
   *
   * Flipping a switch mid-session is not the operator asking for the session
   * to start again: setting it on any patch put a running countdown back to
   * its full length the moment someone turned auto play on.
   */
  const retimed = mode !== undefined || duration !== undefined || target !== null
  if (timer && (retimed || typeof patch.allowOverrun === 'boolean')) {
    ctx?.services.library?.saveTimer({
      ...timer,
      ...(mode ? { mode } : {}),
      ...(duration ? { duration } : {}),
      ...(target === null ? {} : { targetTime: fromMinutesOfDay(target) }),
      ...(typeof patch.allowOverrun === 'boolean' ? { allowOverrun: patch.allowOverrun } : {})
    })
    if (retimed) ctx?.services.timers?.retime(timer.id)
  }
  publish()
  persist()
  watchEnd()
  return snapshotState()
}

/* ------------------------------------------------- schedule from network */

interface PeerAnswer {
  status: number
  body: string
  /** This computer's address as the other one saw it, which is what its peer list must hold. */
  localAddress: string | null
}

/** One GET, bounded in time and size, reporting which of our addresses made it. */
const getFromPeer = (target: URL): Promise<PeerAnswer> =>
  new Promise((resolve, reject) => {
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest
    const req = send(
      target,
      { method: 'GET', headers: { accept: 'application/json' }, timeout: PEER_TIMEOUT_MS },
      (res) => {
        // Read now: once the answer ends, a kept-alive socket goes back to the
        // pool and the response no longer has one.
        const local = res.socket?.localAddress ?? null
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > PEER_MAX_BYTES) {
            req.destroy(new Error(tr('the answer was too large to be a schedule')))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            localAddress: local ? local.replace(/^::ffff:/, '') : null
          })
        )
        res.on('error', reject)
      }
    )
    req.on('timeout', () => req.destroy(new Error(tr('no answer'))))
    req.on('error', reject)
    req.end()
  })

/**
 * The schedule another AutoSermon computer has loaded, for "From network…".
 *
 * Fetched here and not in the Schedule screen, whose page may only connect to
 * this computer: from the screen, every other computer on the network was
 * refused before a request went out, so the feature only ever worked against
 * itself. The other computer serves its schedule only to the addresses listed
 * under its Settings → Network → Network sync → Peers, and nothing said so;
 * the refusal now names the address it has to add.
 *
 * The result carries the operator's message rather than throwing, so the
 * screen shows exactly this sentence.
 */
const scheduleFromPeer = async (
  url: string,
  name?: string
): Promise<{ schedule: Schedule | null; error: string | null }> => {
  let base: URL
  try {
    base = new URL(String(url))
  } catch {
    return { schedule: null, error: tr('That computer’s address is not valid. Scan the network again.') }
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    return { schedule: null, error: tr('That computer’s address is not valid. Scan the network again.') }
  }
  const label = typeof name === 'string' && name.trim() ? name.trim() : base.host

  let answer: PeerAnswer
  try {
    answer = await getFromPeer(new URL('/api/v1/schedule', base))
  } catch {
    return {
      schedule: null,
      error: tr('{name} did not answer. Turn on its local server in Settings → Network.', { name: label })
    }
  }

  /*
   * 404 is the answer to a computer that is not on the list while the control
   * API is off, and 401 the answer while it is on. Both mean the same thing
   * here: the other desk has not said this one may read its running order.
   */
  if (answer.status === 401 || answer.status === 403 || answer.status === 404) {

    return {
      schedule: null,
      error: answer.localAddress
        ? tr(
            '{name} does not share its schedule with this computer. On {name}, add this computer ({address}) in Settings → Network → Network sync → Peers.',
            { name: label, address: answer.localAddress }
          )
        : tr(
            '{name} does not share its schedule with this computer. On {name}, add this computer in Settings → Network → Network sync → Peers.',
            { name: label }
          )
    }
  }
  if (answer.status < 200 || answer.status >= 300) {
    return { schedule: null, error: tr('{name} could not send its schedule. Try again.', { name: label }) }
  }

  let body: unknown
  try {
    body = JSON.parse(answer.body)
  } catch {
    return { schedule: null, error: tr('{name} did not send a schedule. Update AutoSermon on both computers.', { name: label }) }
  }
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).schedule : null
  // Nothing loaded over there is an answer, not a failure: the screen says so.
  if (raw === null || raw === undefined) return { schedule: null, error: null }
  const schedule = coerceSchedule(raw)
  if (!schedule) {
    return { schedule: null, error: tr('{name} did not send a schedule. Update AutoSermon on both computers.', { name: label }) }
  }
  return { schedule, error: null }
}

const mod: ServiceModule = {
  name: 'timer',

  async register(context: ServiceContext): Promise<void> {
    ctx = context

    context.handle('timer:set', async (patch) => setTimer(patch as Partial<TimerState> & Record<string, unknown>))

    context.handle('timer:start', async () => drive('start'))

    context.handle('timer:pause', async () => drive('pause'))

    context.handle('timer:reset', async () => drive('reset'))

    context.handle('timer:startSession', async (sessionId) => {
      /*
       * While a service is running, Start on a row is the operator moving the
       * service, the same as choosing the item in the header — and the
       * director starts it here when it enters the item. Only restarting the
       * countdown left the two disagreeing about where the service was.
       */
      adjustLateStart(sessionId)
      if (context.services.director?.goToSession(sessionId)) return
      startSession(sessionId)
    })

    context.handle('timer:next', async () => advance())

    context.handle('timer:setSchedule', async (next) => setSchedule(next))

    context.handle('timer:resetTriggers', async () => {
      if (schedule) {
        for (const s of schedule.sessions) s.triggered = false
        schedule.updatedAt = Date.now()
      }
      // The session in progress stays: this re-arms slides, it does not stop the service.
      publish()
      persist()
      saveBack('triggers')
    })

    context.handle('timer:state', async () => snapshotState())

    context.handle('timer:scheduleFromPeer', async (url, name) => scheduleFromPeer(url, name))

    context.services.timer = {
      state: snapshotState,
      startSession,
      fireHeldTrigger,
      set: setTimer,
      start: () => drive('start'),
      pause: () => drive('pause'),
      reset: () => drive('reset'),
      next: advance,
      clockMoved,
      sessionOver,
      hasSession: (id: Id) => sessions().some((s) => s.id === id),
      /*
       * The name of the schedule item that is running, for anything that has
       * to label what was happening — the recorder puts it in the filename.
       */
      currentSessionName: currentName,
      /*
       * The order of service the operator has loaded.
       *
       * The Schedule screen is where a church chooses which service it is
       * running, so it is the answer to "which one" for anything that has to
       * know — rather than making them say it twice.
       */
      scheduleId: () => schedule?.id ?? null,
      // The one loaded is a copy, so the library's change of words does not reach it.
      putInOtherWords: (was, is) => {
        const next = was.reduce<Schedule | null>((one, from, i) => inOtherWords(one, from, is[i]), schedule)
        if (next && next !== schedule) setSchedule(next)
      }
    }

    await load()
    // The session the app closed on goes on only if its timer still has it.
    clockMoved()
  },

  async ready(): Promise<void> {
    // The library owns schedules; the timer only ever saw one if a previous
    // session had persisted it or the renderer pushed one. On a fresh profile
    // that left `timer:startSession` unable to find the seeded schedule.
    if (!schedule) {
      try {
        const snapshot = await ctx?.services.library?.snapshot()
        const first = snapshot?.schedules[0]
        if (first) schedule = structuredClone(first)
      } catch {
        // A library that cannot be read leaves the app with no schedule, which
        // is exactly the state it was already in.
      }
    }
    publish()
  },

  async dispose(): Promise<void> {
    if (endWake) clearTimeout(endWake)
    endWake = null
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    await save()
    ctx = null
  }
}

export default mod
