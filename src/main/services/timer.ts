/**
 * Service timer.
 *
 * One timer drives the whole clock, set for the moment the second shown next
 * changes; the remaining time is always derived from wall-clock deltas
 * (`Date.now()`), so a throttled or briefly blocked main process cannot make
 * the countdown drift or stall.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { dirname, join } from 'node:path'
import type { ServiceContext, ServiceModule } from '../context'
import {
  segmentKind,
  type Id,
  type OverrunPolicy,
  type Schedule,
  type Session,
  type Settings,
  type TimerMode,
  type TimerState
} from '../../shared/types'
import { makeId } from '../../shared/defaults'
import { plannedSeconds, sessionEndsAt } from '../../shared/session-times'
import { coerceSchedule } from './formats'

/**
 * The longest the clock goes without looking, whatever is due: a wall clock
 * set back or forward, or a stage message's time changed in Settings, is seen
 * within this. Every change it knows of is woken for on the moment itself
 * (`nextChangeIn`).
 */
const TICK_MS = 250
/**
 * Woken this long after the moment, not on it: a timer can fire up to a
 * millisecond before the wall clock it was set from reaches its time, and
 * then the second shown has not changed yet.
 */
const TICK_AFTER_MS = 1
/** A moment this much past the longest wait is still woken for itself rather than looked at just before. */
const NEAR_MS = 20
const DEFAULT_DURATION = 300
/** Compression never shrinks a session below this. */
const MIN_SESSION = 30
const SAVE_DEBOUNCE_MS = 400
/** How long another computer has to answer "From network…". */
const PEER_TIMEOUT_MS = 6000
/** A schedule is a few kilobytes; anything near this is not one. */
const PEER_MAX_BYTES = 2_000_000

let ctx: ServiceContext | null = null
let ticker: ReturnType<typeof setTimeout> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null

let schedule: Schedule | null = null

/** Seconds remaining while paused/stopped — authoritative when `running` is false. */
let frozen = DEFAULT_DURATION
/** Wall-clock ms at which the current run started. */
let startedAt = 0
/** Seconds remaining at `startedAt` (countdown mode). */
let baseRemaining = DEFAULT_DURATION
/** Wall-clock ms the 'countto' target resolves to; cached so it cannot roll mid-run. */
let targetAt = 0
let lastShown = Number.NaN
/**
 * Whether reaching zero may roll this run on to the next session (auto play).
 *
 * Only once the run has had time left: a part the service reaches after its
 * printed end opens already over, and rolling on from there would race
 * through every later part whose end has also passed.
 */
let rollArmed = true

const config = {
  mode: 'countdown' as TimerMode,
  duration: DEFAULT_DURATION,
  targetTime: '11:00',
  /**
   * The exact end a session's countdown runs to (epoch ms), while one is
   * running: it may already be past, and is never moved to tomorrow as a time
   * typed on the Timer is. Null when the clock counts to a time typed by hand.
   */
  targetAt: null as number | null,
  hidden: false,
  currentSessionId: null as Id | null,
  autoPlay: false,
  allowOverrun: true,
  useDurations: true,
  triggerOnce: true,
  overrunPolicy: 'none' as TimerState['overrunPolicy']
}

let running = false

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/* ------------------------------------------------------------ time maths */

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

/** "9:5" / "09:05" -> "09:05"; anything unparseable falls back to the next hour. */
const normalizeTime = (value: string): string => {
  const m = /^\s*(\d{1,2})\s*[:.]\s*(\d{1,2})\s*$/.exec(value)
  if (!m) return config.targetTime
  return `${pad2(clamp(Number(m[1]), 0, 23))}:${pad2(clamp(Number(m[2]), 0, 59))}`
}

/** Resolve "HH:MM" against today, rolling into tomorrow when already past. */
const resolveTarget = (value: string): number => {
  const now = new Date()
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(normalizeTime(value))
  const h = m ? clamp(Number(m[1]), 0, 23) : now.getHours()
  const min = m ? clamp(Number(m[2]), 0, 59) : now.getMinutes()
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, min, 0, 0)
  if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1)
  return t.getTime()
}

const minutesOfDay = (value: string): number | null => {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(normalizeTime(value))
  if (!m) return null
  return clamp(Number(m[1]), 0, 23) * 60 + clamp(Number(m[2]), 0, 59)
}

const fromMinutesOfDay = (minutes: number): string => {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`
}

const clockOf = (epoch: number): string => {
  const d = new Date(epoch)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** "HH:MM" as an epoch on today's date, without rolling into tomorrow. */
const todayAt = (value: string): number | null => {
  const mins = minutesOfDay(value)
  if (mins === null) return null
  const d = new Date()
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0)
  return d.getTime()
}

/**
 * What a 'countto' clock runs to: a session's exact end while one is running,
 * otherwise the time of day typed, the next time it comes round. An exact end
 * more than twelve hours away is from another day, and is dropped.
 */
const countToTarget = (): number => {
  const exact = config.targetAt
  if (exact !== null && Number.isFinite(exact) && Math.abs(exact - Date.now()) < 12 * 3_600_000) return exact
  config.targetAt = null
  return resolveTarget(config.targetTime)
}

/** Live remaining seconds, computed from the wall clock so it cannot drift. */
const liveRemaining = (): number => {
  if (!running) return frozen
  if (config.mode === 'countto') return (targetAt - Date.now()) / 1000
  return baseRemaining - (Date.now() - startedAt) / 1000
}

/** Whole seconds as the audience should read them. */
const displaySeconds = (r: number): number => (r >= 0 ? Math.ceil(r) : Math.trunc(r))

/* ------------------------------------------------------------ state I/O */

const snapshotState = (): TimerState => ({
  mode: config.mode,
  running,
  remaining: displaySeconds(liveRemaining()),
  duration: config.duration,
  targetTime: config.targetTime,
  targetAt: config.mode === 'countto' ? targetAt : null,
  hidden: config.hidden,
  currentSessionId: config.currentSessionId,
  currentSessionName: schedule?.sessions.find((s) => s.id === config.currentSessionId)?.name ?? null,
  autoPlay: config.autoPlay,
  allowOverrun: config.allowOverrun,
  useDurations: config.useDurations,
  triggerOnce: config.triggerOnce,
  overrunPolicy: config.overrunPolicy
})

const publish = (): void => {
  if (!ctx) return
  const next = snapshotState()
  lastShown = next.remaining
  ctx.emit({ type: 'timer:state', state: next })
  ctx.services.server?.broadcast('timer', next)
  // Whatever changed (started, paused, reset, another session, another mode): the next moment is worked out again.
  arm()
}

/* ---------------------------------------------------------- persistence */

const stateFile = (): string => join(ctx?.paths.root ?? '.', 'timer.json')

const save = async (): Promise<void> => {
  if (!ctx) return
  const file = stateFile()
  const tmp = `${file}.tmp`
  const payload = { ...config, schedule }
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8')
    await rename(tmp, file)
  } catch (err) {
    // The service may have stopped while the file was written (the app quitting).
    ctx?.toast('warn', `Could not save the timer settings: ${errorText(err)}`)
  }
}

const persist = (): void => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void save()
  }, SAVE_DEBOUNCE_MS)
}

const isSchedule = (value: unknown): value is Schedule => {
  if (!value || typeof value !== 'object') return false
  const s = value as Record<string, unknown>
  return typeof s.id === 'string' && Array.isArray(s.sessions)
}

const load = async (): Promise<void> => {
  if (!ctx) return
  try {
    const raw = await readFile(stateFile(), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return
    const p = parsed as Record<string, unknown>
    if (p.mode === 'countdown' || p.mode === 'countto') config.mode = p.mode
    if (typeof p.duration === 'number' && Number.isFinite(p.duration)) {
      config.duration = Math.max(0, Math.round(p.duration))
    }
    if (typeof p.targetTime === 'string') config.targetTime = normalizeTime(p.targetTime)
    if (typeof p.targetAt === 'number' && Number.isFinite(p.targetAt)) config.targetAt = p.targetAt
    if (typeof p.autoPlay === 'boolean') config.autoPlay = p.autoPlay
    if (typeof p.allowOverrun === 'boolean') config.allowOverrun = p.allowOverrun
    if (typeof p.useDurations === 'boolean') config.useDurations = p.useDurations
    if (typeof p.triggerOnce === 'boolean') config.triggerOnce = p.triggerOnce
    // Saved with the rest and never read back: a stage timer hidden on Sunday was showing again on Monday.
    if (typeof p.hidden === 'boolean') config.hidden = p.hidden
    if (p.overrunPolicy === 'none' || p.overrunPolicy === 'compress' || p.overrunPolicy === 'shift') {
      config.overrunPolicy = p.overrunPolicy
    }
    // Read as any schedule is, so one saved by an older version is brought forward (SCHEDULE_VERSION).
    if (isSchedule(p.schedule)) schedule = coerceSchedule(p.schedule)
    if (typeof p.currentSessionId === 'string') {
      const exists = schedule?.sessions.some((s) => s.id === p.currentSessionId)
      config.currentSessionId = exists ? p.currentSessionId : null
    }
    frozen = config.mode === 'countto' ? (countToTarget() - Date.now()) / 1000 : config.duration
  } catch {
    // No saved timer yet — the defaults above are the first-run state.
  }
}

/**
 * The Timer's switches: auto play, allow overrun, use durations, trigger once
 * and dynamic adjustment.
 *
 * They live here, in `config`, and are saved in timer.json with the rest of
 * it, because this is the clock every screen shows and the one that ticks
 * whichever window is open. They used to be kept by the Timer screen alone, in
 * that window's storage, and only ever reached this clock as a side effect of
 * that screen being open: auto play ran only while it was on screen, Allow
 * overrun off stopped that screen's copy of the clock and let the screens run
 * on below zero, Use durations off did nothing, and Shift+N never adjusted
 * anything. `timer:set` carries them; unknown fields are ignored.
 */
const applyBehaviourPatch = (patch: unknown): void => {
  if (!patch || typeof patch !== 'object') return
  const p = patch as Record<string, unknown>
  if (typeof p.autoPlay === 'boolean') config.autoPlay = p.autoPlay
  if (typeof p.allowOverrun === 'boolean') config.allowOverrun = p.allowOverrun
  if (typeof p.useDurations === 'boolean') config.useDurations = p.useDurations
  if (typeof p.triggerOnce === 'boolean') config.triggerOnce = p.triggerOnce
  if (typeof p.hidden === 'boolean') config.hidden = p.hidden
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
    ctx?.toast('warn', `Could not save the running order: ${errorText(err)}`)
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
const sessionDuration = (index: number): number => {
  const list = sessions()
  if (!list[index]) return config.duration || DEFAULT_DURATION
  return plannedSeconds(list, index, config.useDurations)
}

/** The next session to run: the first untriggered one after the current index. */
const nextSession = (): Session | null => {
  const list = sessions()
  const from = indexOfCurrent() + 1
  for (let i = from; i < list.length; i++) if (!list[i].triggered) return list[i]
  return list[from] ?? null
}

/**
 * Push the item bound to a session onto the program output.
 *
 * Started by the clock running out (auto play), the slide cuts as every slide
 * the app puts up by itself does; started by a hand, it keeps its transition.
 */
const fireTrigger = (session: Session, auto = false): void => {
  if (!ctx || !session.triggerItemId) return
  /*
   * Not while the app is running the service by ear.
   *
   * A trigger puts a segment's first slide up the moment the segment starts,
   * which is right when a person is driving: they moved the service, so they
   * meant it. The director moves the service on evidence, and it decides what
   * goes on the screens from what it hears — so a trigger firing behind it puts
   * up a slide it does not know about and therefore never takes down. Over a
   * recorded service the thanksgiving's first song appeared ten minutes early
   * and sat through the end of the sermon, because the director's own
   * idle-clear only knows about slides the director chose.
   */
  if (ctx.services.director?.enabled()) return
  const item = ctx.services.library?.getItem(session.triggerItemId)
  if (!item) {
    ctx.toast('warn', `“${session.name}” is linked to an item that no longer exists.`)
    return
  }
  const order =
    item.arrangement && item.arrangement.length > 0
      ? item.arrangement
          .map((id) => item.slides.find((s) => s.id === id))
          .filter((s): s is NonNullable<typeof s> => Boolean(s))
      : item.slides
  if (order.length === 0) return
  const index = clamp(session.triggerSlideIndex ?? 0, 0, order.length - 1)
  const slide = order[index]
  if (!slide) return
  // Sent live as the operator moving the service, so the slide's actions run.
  ctx.services.program?.show({ type: 'slide', itemId: item.id, slideIndex: index, slide }, auto ? { actions: true, cut: true } : { actions: true })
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

/** "HH:MM" as minutes of the day, or null for anything that is not a time. */
const clockMinutes = (value: string | undefined): number | null => {
  const m = /^\s*(\d{1,2})\s*[:.]\s*(\d{1,2})\s*$/.exec(value ?? '')
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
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
  const planned = clockMinutes(list[index].start)
  if (planned === null) return null
  // Across midnight a session started at 00:02 for 23:58 is four minutes late,
  // not a day early.
  const delta = ((((nowMinutes - planned + 720) % 1440) + 1440) % 1440) - 720
  if (delta === 0) return null

  if (policy === 'shift') {
    const sessions = list.map((s, i) => {
      const at = i >= index ? clockMinutes(s.start) : null
      return at === null ? s : { ...s, start: fromMinutesOfDay(at + delta) }
    })
    const count = list.length - index
    return {
      sessions,
      message: `Shifted ${count} session${count === 1 ? '' : 's'} by ${delta > 0 ? '+' : ''}${delta} min.`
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
    message: `Compressed ${rest.length} remaining session${rest.length === 1 ? '' : 's'} to absorb ${delta} min.`
  }
}

/**
 * Applies dynamic adjustment to a session about to be started by hand.
 *
 * Here rather than on the Timer screen, where it used to be, so a start from
 * the command palette or the remote is adjusted the same as Start on a row.
 * Moving on at the end of a session (auto play, Shift+N, Stage go next) is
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

const stopAtZero = (): void => {
  running = false
  frozen = 0
  publish()
  persist()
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
 * Runs a session as a countdown to when it is meant to end (session-times.ts):
 * its printed end when the sheet prints a time for it, otherwise its length
 * from when it began, with dynamic adjustment moving either the way the Timer
 * screen says. However late the app is in starting it, the end is the same.
 */
const startSession = (sessionId: Id, timing: SessionBegan = {}, options: SessionStart = {}): void => {
  const list = sessions()
  const index = list.findIndex((s) => s.id === sessionId)
  const session = list[index]
  if (!session) {
    ctx?.toast('warn', 'That schedule session no longer exists.')
    return
  }
  const wasTriggered = session.triggered
  session.triggered = true
  config.currentSessionId = session.id
  stageRearm()
  const at = Date.now()
  const began = timing.began !== undefined && Number.isFinite(timing.began) ? Math.min(timing.began, at) : at
  const end = sessionEndsAt(list, index, { began, now: at, policy: config.overrunPolicy, useDurations: config.useDurations })
  config.mode = 'countto'
  config.duration = sessionDuration(index)
  config.targetAt = end
  config.targetTime = clockOf(end)
  targetAt = end
  frozen = (end - at) / 1000
  rollArmed = frozen > 0
  // Opened already inside the stage message's last minutes: that is not the clock running down to them.
  if (frozen <= (stageAuto()?.seconds ?? 0)) stageArmed = false
  running = true
  if (schedule) schedule.updatedAt = Date.now()

  const screens = options.screens !== false
  if (screens && session.triggerItemId && (!config.triggerOnce || !wasTriggered)) fireTrigger(session, options.auto === true)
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
   * thing for the churches running the timer without it.
   */
  if (screens && !session.triggerItemId) ctx?.services.program?.clearSlide()

  publish()
  persist()
  // Its trigger has now fired: the schedule table dims it, and Trigger once
  // still holds after the next edit on the Timer screen replaces this copy.
  if (!wasTriggered) saveBack('triggers')
}

/** Move to the next session, first absorbing whatever overrun just happened. */
const advance = (overrun: number, options: SessionStart = {}): void => {
  applyOverrunPolicy(Math.max(0, overrun))
  const next = nextSession()
  if (!next) {
    stopAtZero()
    ctx?.toast('info', 'End of the schedule.')
    return
  }
  startSession(next.id, {}, options)
}

/* ------------------------------------------------------------- transport */

/** Start, as the Timer's own button: on from where it stands, or from the top once it has run out. */
const startClock = (): void => {
  if (running) return
  rollArmed = true
  if (config.mode === 'countto') {
    targetAt = countToTarget()
  } else {
    if (frozen <= 0) frozen = config.duration
    baseRemaining = frozen
    startedAt = Date.now()
  }
  running = true
  publish()
}

const pauseClock = (): void => {
  if (!running) return
  frozen = liveRemaining()
  running = false
  publish()
}

const resetClock = (): void => {
  running = false
  stageRearm()
  if (config.mode === 'countto') {
    targetAt = countToTarget()
    frozen = (targetAt - Date.now()) / 1000
  } else {
    frozen = config.duration
  }
  publish()
}

/** Shift+N: the next session, counting whatever this one overran by. */
const nextOn = (options: SessionStart = {}): void => {
  const overrun = Math.max(0, -liveRemaining())
  advance(overrun, options)
}

/* -------------------------------------------------------- stage message */

/*
 * "Time up" on the stage screens near the end of the running timer, and down
 * again when the clock is reset or the next session starts (Settings
 * display.stageMessage.auto). An auto service starts its sessions here too.
 */

/** The words this put up, while they are still the ones up. */
let stageShown: string | null = null
/** Whether this run of the clock may still show it: once, until a reset or a new session. */
let stageArmed = true

const stageAuto = (): Settings['display']['stageMessage']['auto'] | undefined => ctx?.settings().display?.stageMessage?.auto

/** Shows it once the time left is within the setting's, while the clock runs. */
const stageNearEnd = (remaining: number): void => {
  const auto = stageAuto()
  if (!auto?.show || !stageArmed || !running) return
  const words = auto.text.trim()
  if (!words || remaining > auto.seconds) return
  stageArmed = false
  // An operator's own message already up is theirs: left as it is.
  if (ctx?.services.program?.state().stageMessage) return
  stageShown = words
  ctx?.services.program?.setStageMessage(words)
}

/** A reset or a new session: armed again, and what this put up taken down if the setting says so. */
const stageRearm = (): void => {
  stageArmed = true
  const shown = stageShown
  stageShown = null
  if (!shown || !stageAuto()?.hide) return
  // Only the words it put up: a message typed over them since is the operator's.
  if (ctx?.services.program?.state().stageMessage?.text === shown) ctx.services.program.setStageMessage(null)
}

/* ------------------------------------------------------------------ tick */

const tick = (): void => {
  ticker = null
  try {
    if (!running) return
    const remaining = liveRemaining()
    stageNearEnd(remaining)
    if (remaining > 0) rollArmed = true
    if (remaining <= 0) {
      // autoPlay takes precedence: an ending session rolls straight into the next.
      if (config.autoPlay && rollArmed && config.currentSessionId !== null && nextSession()) {
        advance(-remaining, { auto: true })
        return
      }
      if (!config.allowOverrun) {
        stopAtZero()
        return
      }
    }
    const shown = displaySeconds(liveRemaining())
    if (shown !== lastShown) publish()
  } finally {
    arm()
  }
}

/**
 * Milliseconds from now to the next moment anything the clock shows or does
 * changes, while it runs: the second shown, the stage message's time, zero.
 *
 * The second shown is `Math.ceil` of the time left, either side of zero
 * (displaySeconds), so it next changes when the time left falls to one less
 * than it; zero, where auto play rolls on and a clock not allowed to overrun
 * stops, is one of those moments. The clock used to look every 250 ms and so
 * changed the screens up to a quarter of a second after the second had
 * changed: 135 ms after it at the median (bench-timer, 17 Dec).
 */
export const nextChangeIn = (remaining: number, stageAt: number | null): number => {
  let seconds = remaining - (Math.ceil(remaining) - 1)
  if (stageAt !== null && remaining > stageAt) seconds = Math.min(seconds, remaining - stageAt)
  return seconds * 1000
}

/** Sets the clock's one timer for the next moment, or none while it is stopped. */
function arm(): void {
  if (ticker) clearTimeout(ticker)
  ticker = null
  if (!ctx || !running) return
  const auto = stageAuto()
  const stageAt = auto?.show && stageArmed && Number.isFinite(auto.seconds) ? auto.seconds : null
  const due = nextChangeIn(liveRemaining(), stageAt)
  // A time left that is not a number (a malformed clock from another desk) is looked at as before, not every millisecond.
  if (!Number.isFinite(due)) {
    ticker = setTimeout(tick, TICK_MS)
    return
  }
  const wait = Math.max(0, Math.ceil(due)) + TICK_AFTER_MS
  // Woken for the moment itself once it is near, so a look a hair before it does not leave the change to the look after.
  ticker = setTimeout(tick, wait <= TICK_MS + NEAR_MS ? wait : TICK_MS)
}

/* --------------------------------------------------------------- module */

const buildSessionsFromPlaylist = async (playlistId: Id): Promise<Session[]> => {
  if (!ctx) return []
  const library = ctx.services.library
  if (!library) {
    ctx.toast('error', 'The library is not available yet.')
    return []
  }
  try {
    const snap = await library.snapshot()
    const playlist = snap.playlists.find((p) => p.id === playlistId)
    if (!playlist) {
      ctx.toast('warn', 'That service plan could not be found.')
      return []
    }
    // Chain the start times from the schedule's own start, or from the next
    // round five minutes from now.
    const first = schedule?.sessions.find((s) => s.start)?.start
    let clock = (first ? todayAt(first) : null) ?? Math.ceil(Date.now() / 300000) * 300000
    const out: Session[] = []
    for (const id of playlist.itemIds) {
      const item = snap.items.find((i) => i.id === id) ?? library.getItem(id)
      if (!item) continue
      const slideCount =
        item.arrangement && item.arrangement.length > 0 ? item.arrangement.length : item.slides.length
      const duration = slideCount > 0 ? Math.max(60, slideCount * 20) : DEFAULT_DURATION
      out.push({
        id: makeId(),
        name: item.name,
        start: clockOf(clock),
        duration,
        minister: '',
        triggerItemId: item.id,
        triggerSlideIndex: 0,
        triggered: false,
        kind: item.kind === 'song' ? 'praise' : segmentKind(item.name),
        /*
         * A song's item names the playlist too, under Songs, as an imported
         * service's does. A session follows only what it names unless a church
         * switches on Follow songs outside the session (18 Oct), so without it
         * a schedule built this way ran under Auto with nothing going up.
         */
        playlistId: item.kind === 'song' ? playlist.id : null
      })
      clock += duration * 1000
    }
    return out
  } catch (err) {
    ctx.toast('error', `Could not build a schedule from that plan: ${errorText(err)}`)
    return []
  }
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
            req.destroy(new Error('the answer was too large to be a schedule'))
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
    req.on('timeout', () => req.destroy(new Error('no answer')))
    req.on('error', reject)
    req.end()
  })

/**
 * The schedule another AutoSermon computer has loaded, for "From network…".
 *
 * Fetched here and not in the Timer screen, whose page may only connect to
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
    return { schedule: null, error: 'That computer’s address is not valid. Scan the network again.' }
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    return { schedule: null, error: 'That computer’s address is not valid. Scan the network again.' }
  }
  const label = typeof name === 'string' && name.trim() ? name.trim() : base.host

  let answer: PeerAnswer
  try {
    answer = await getFromPeer(new URL('/api/v1/schedule', base))
  } catch {
    return {
      schedule: null,
      error: `${label} did not answer. Turn on its local server in Settings → Network.`
    }
  }

  /*
   * 404 is the answer to a computer that is not on the list while the control
   * API is off, and 401 the answer while it is on. Both mean the same thing
   * here: the other desk has not said this one may read its running order.
   */
  if (answer.status === 401 || answer.status === 403 || answer.status === 404) {
    const self = answer.localAddress ? `this computer (${answer.localAddress})` : 'this computer'
    return {
      schedule: null,
      error: `${label} does not share its schedule with this computer. On ${label}, add ${self} in Settings → Network → Network sync → Peers.`
    }
  }
  if (answer.status < 200 || answer.status >= 300) {
    return { schedule: null, error: `${label} could not send its schedule. Try again.` }
  }

  let body: unknown
  try {
    body = JSON.parse(answer.body)
  } catch {
    return { schedule: null, error: `${label} did not send a schedule. Update AutoSermon on both computers.` }
  }
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).schedule : null
  // Nothing loaded over there is an answer, not a failure: the screen says so.
  if (raw === null || raw === undefined) return { schedule: null, error: null }
  const schedule = coerceSchedule(raw)
  if (!schedule) {
    return { schedule: null, error: `${label} did not send a schedule. Update AutoSermon on both computers.` }
  }
  return { schedule, error: null }
}

/**
 * Change the clock's own settings: mode, length, target and the behaviour switches.
 *
 * What `timer:set` does, reachable from inside the app as well: the LAN API drives
 * the clock through here rather than through the operator window, so the phone
 * remote and a sync follower keep working with that window closed.
 */
const setTimer = (patch: Partial<TimerState> & Record<string, unknown>): TimerState => {
  if (!patch || typeof patch !== 'object') return snapshotState()
  const wasCounting = config.mode === 'countto'
  const wasTarget = config.targetTime
  if (patch.mode === 'countdown' || patch.mode === 'countto') config.mode = patch.mode
  if (typeof patch.duration === 'number' && Number.isFinite(patch.duration)) {
    config.duration = Math.max(0, Math.round(patch.duration))
  }
  if (typeof patch.targetTime === 'string') config.targetTime = normalizeTime(patch.targetTime)
  applyBehaviourPatch(patch)

  /*
   * Only a change to the clock itself re-arms it.
   *
   * Flipping a switch on the Timer screen mid-session is not the operator
   * asking for the session to start again: re-arming on any patch put a
   * running countdown back to its full length the moment someone turned
   * auto play on.
   */
  const retimed = 'mode' in patch || 'duration' in patch || 'targetTime' in patch
  // A clock set again is a new run of it.
  if (retimed) {
    stageRearm()
    rollArmed = true
    // A time typed, or the other mode, counts to that: not to the end of the session that ran before.
    if (!wasCounting || config.mode !== 'countto' || config.targetTime !== wasTarget) config.targetAt = null
  }
  if (!retimed) {
    // A paused clock already past zero reads zero once overrun is off.
    if (!config.allowOverrun && !running && frozen < 0) frozen = 0
  } else if (config.mode === 'countto') {
    targetAt = countToTarget()
    if (!running) frozen = (targetAt - Date.now()) / 1000
  } else if (running) {
    // Re-arm an already-running countdown against the new duration.
    baseRemaining = config.duration
    startedAt = Date.now()
  } else {
    frozen = config.duration
  }
  publish()
  persist()
  return snapshotState()
}

/**
 * Take the clock another desk is running: its mode, length and target, and
 * where it stands now.
 *
 * What a sync follower does with each timer frame. It used to go through
 * `timer:set` with the remaining seconds as the new length, which made every
 * follower a countdown whatever the leader was, and — between two desks that
 * each follow the other — left them with different lengths that reset each
 * other once a second. Here the follower's clock becomes the leader's, the
 * same on both, so a frame that matches what is already running changes
 * nothing.
 */
const adoptClock = (from: TimerState): void => {
  if (from.mode === 'countdown' || from.mode === 'countto') config.mode = from.mode
  if (typeof from.duration === 'number' && Number.isFinite(from.duration)) {
    config.duration = Math.max(0, Math.round(from.duration))
  }
  if (typeof from.targetTime === 'string') config.targetTime = normalizeTime(from.targetTime)
  // A session's exact end, as the other desk runs it; a desk from before sends only the time of day.
  config.targetAt = typeof from.targetAt === 'number' && Number.isFinite(from.targetAt) ? from.targetAt : null
  running = false
  if (config.mode === 'countto') {
    targetAt = countToTarget()
    frozen = from.running ? (targetAt - Date.now()) / 1000 : from.remaining
    running = from.running
  } else {
    frozen = from.remaining
    if (from.running) {
      baseRemaining = from.remaining
      startedAt = Date.now()
      running = true
    }
  }
  publish()
  persist()
}

const mod: ServiceModule = {
  name: 'timer',

  async register(context: ServiceContext): Promise<void> {
    ctx = context

    context.handle('timer:set', async (patch) => setTimer(patch as Partial<TimerState> & Record<string, unknown>))

    context.handle('timer:start', async () => {
      startClock()
    })

    context.handle('timer:pause', async () => {
      pauseClock()
    })

    context.handle('timer:reset', async () => {
      resetClock()
    })

    context.handle('timer:hide', async (hidden) => {
      config.hidden = hidden
      publish()
      persist()
    })

    context.handle('timer:startSession', async (sessionId) => {
      /*
       * While a service is running, Start on a row is the operator moving the
       * service, the same as choosing the item in the header — and the
       * director starts this timer when it enters the item. Only restarting the
       * countdown left the two disagreeing about where the service was.
       */
      adjustLateStart(sessionId)
      if (context.services.director?.goToSession(sessionId)) return
      startSession(sessionId)
    })

    context.handle('timer:next', async () => {
      nextOn()
    })

    context.handle('timer:setSchedule', async (next) => {
      schedule = structuredClone(next)
      if (config.currentSessionId && !schedule.sessions.some((s) => s.id === config.currentSessionId)) {
        config.currentSessionId = null
      }
      publish()
      persist()
    })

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

    context.handle('timer:sessionFromPlaylist', async (playlistId) => buildSessionsFromPlaylist(playlistId))

    context.handle('timer:scheduleFromPeer', async (url, name) => scheduleFromPeer(url, name))

    context.services.timer = {
      state: snapshotState,
      startSession,
      // The transport, for a slide's timer actions: the same as the Timer's buttons.
      set: setTimer,
      adopt: adoptClock,
      start: startClock,
      pause: pauseClock,
      reset: resetClock,
      next: nextOn,
      hasSession: (id: Id) => sessions().some((s) => s.id === id),
      /*
       * The name of the schedule item that is running, for anything that has
       * to label what was happening — the recorder puts it in the filename.
       */
      currentSessionName: () =>
        schedule?.sessions.find((s) => s.id === config.currentSessionId)?.name ?? null,
      /*
       * The order of service the operator has loaded.
       *
       * This screen is where a church chooses which service it is running, so
       * it is the answer to "which one" for anything that has to know —
       * rather than making them say it twice.
       */
      scheduleId: () => schedule?.id ?? null
    }

    await load()
    if (config.mode === 'countto') targetAt = countToTarget()
    lastShown = displaySeconds(liveRemaining())
    arm()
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
        // A library that cannot be read leaves the timer scheduleless, which is
        // exactly the state it was already in.
      }
    }
    publish()
  },

  async dispose(): Promise<void> {
    if (ticker) clearTimeout(ticker)
    ticker = null
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    running = false
    await save()
    ctx = null
  }
}

export default mod
