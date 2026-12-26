/**
 * Timers.
 *
 * As ProPresenter's: any number of them, each with a name, a type (Countdown,
 * Countdown to time, Elapsed time) and a clock. This file is the timers
 * themselves and the arithmetic of their clocks, with no clock behind it, for
 * the library that keeps them (main/services/library.ts), the service that
 * runs them (main/services/timers.ts) and the windows that show them. A
 * schedule (main/services/timer.ts) runs its sessions on one of them.
 *
 * A clock is a moment, not a count: the time it ends at, or the time it was
 * zero. What it reads is worked out from the computer's own clock each time,
 * so nothing drifts and a missed look costs nothing.
 */
import { tr } from './i18n'
import type { AppTimer, AppTimerMode, Id, Schedule, SharedTimerState, TimerCue, TimerCueAction, TimerSession } from './types'
import { makeId } from './defaults'
import { coerceSlideAction } from './slide-actions'

export const APP_TIMER_MODES: readonly AppTimerMode[] = ['countdown', 'countto', 'elapsed']

export const APP_TIMER_MODE_LABELS: Record<AppTimerMode, string> = {
  get countdown() { return tr('Countdown') },
  get countto() { return tr('Countdown to time') },
  get elapsed() { return tr('Elapsed time') }
}

/**
 * The timer a library starts with. It is a timer like any other, to rename,
 * change or delete; only its id is special. What names no timer means this
 * one: a slide, a message, a stage box or a schedule from when there was only
 * the one.
 */
export const SESSION_TIMER_ID: Id = 'session-timer'
export const sessionTimerName = (): string => tr('Session timer')

/** The timer something shows or runs on: the one it names, or the Session timer. */
export const timerIdOf = (id: Id | null | undefined): Id => id || SESSION_TIMER_ID

/** What a new timer on a slide, a stage box or a schedule names: nothing, for the Session timer, or once that is deleted the first there is. */
export const newTimerId = (timers: readonly Pick<AppTimer, 'id'>[]): Id | undefined =>
  timers.some((t) => t.id === SESSION_TIMER_ID) ? undefined : timers[0]?.id

/** The timer a schedule's sessions run on; undefined when it has none, or one that has been deleted. */
export const scheduleTimer = <T extends Pick<AppTimer, 'id'>>(schedule: Pick<Schedule, 'timerId'> | null | undefined, timers: readonly T[]): T | undefined =>
  !schedule || schedule.timerId === null ? undefined : timers.find((t) => t.id === timerIdOf(schedule.timerId))

export const TIMER_NAME_MAX = 60
/** 99:59:59, the longest a countdown runs. */
export const TIMER_LENGTH_MAX = 100 * 3600 - 1
const DEFAULT_LENGTH = 300
/** More than anyone sets on one timer. */
const MAX_CUES = 24

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const idOf = (v: unknown): Id | null => (typeof v === 'string' && v.trim() && v.length <= 200 ? v : null)
const stamp = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback)

/** A timer's name: one line, no braces, which a message's {Timer: name} could not hold. */
export const timerName = (v: unknown, fallback = tr('Timer')): string =>
  (typeof v === 'string' ? v : '').replace(/[{}\s]+/g, ' ').trim().slice(0, TIMER_NAME_MAX).trim() || fallback

/** "9:05" or "09:05" as "09:05"; null when it is not a time of day. */
export const timeOfDay = (v: unknown): string | null => {
  const m = typeof v === 'string' ? /^\s*(\d{1,2}):(\d{2})\s*$/.exec(v) : null
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return `${m[1].padStart(2, '0')}:${m[2]}`
}

const coerceCueAction = (v: unknown): TimerCueAction | null => {
  if (!isRecord(v)) return null
  if (v.kind === 'slide') {
    const itemId = idOf(v.itemId)
    const slideId = idOf(v.slideId)
    return itemId && slideId ? { kind: 'slide', itemId, slideId } : null
  }
  const action = coerceSlideAction(v)
  if (!action) return null
  const { id: _id, ...draft } = action
  return draft
}

/** The cues that can be read, each with an id of its own. */
const coerceCues = (v: unknown): TimerCue[] => {
  const seen = new Set<Id>()
  const out: TimerCue[] = []
  for (const raw of Array.isArray(v) ? v : []) {
    if (out.length >= MAX_CUES) break
    if (!isRecord(raw) || typeof raw.at !== 'number' || !Number.isFinite(raw.at)) continue
    let id = idOf(raw.id) ?? makeId()
    if (seen.has(id)) id = makeId()
    seen.add(id)
    out.push({ id, at: Math.min(TIMER_LENGTH_MAX, Math.max(0, Math.round(raw.at))), action: coerceCueAction(raw.action) })
  }
  return out
}

/** A timer, or null when it is not one. */
export const coerceAppTimer = (v: unknown): AppTimer | null => {
  if (!isRecord(v)) return null
  const now = Date.now()
  const createdAt = stamp(v.createdAt, now)
  const duration = typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration) : DEFAULT_LENGTH
  return {
    id: idOf(v.id) ?? makeId(),
    name: timerName(v.name),
    mode: APP_TIMER_MODES.includes(v.mode as AppTimerMode) ? (v.mode as AppTimerMode) : 'countdown',
    duration: Math.min(TIMER_LENGTH_MAX, Math.max(1, duration)),
    targetTime: timeOfDay(v.targetTime) ?? '10:00',
    allowOverrun: v.allowOverrun === true,
    cues: coerceCues(v.cues),
    createdAt,
    updatedAt: stamp(v.updatedAt, createdAt)
  }
}

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** `name`, or "name 2" and on when another timer has it: a message names a timer, so no two share a name. */
export const freeTimerName = (timers: readonly Pick<AppTimer, 'id' | 'name'>[], name: string, id?: Id): string => {
  const others = timers.filter((t) => t.id !== id)
  if (!others.some((t) => sameName(t.name, name))) return name
  for (let n = 2; ; n++) {
    const tail = ` ${n}`
    const next = `${name.slice(0, TIMER_NAME_MAX - tail.length).trim()}${tail}`
    if (!others.some((t) => sameName(t.name, next))) return next
  }
}

/** A new timer: a five-minute countdown. */
export const newAppTimer = (name = tr('Timer'), now = Date.now()): AppTimer => ({
  id: makeId(),
  name,
  mode: 'countdown',
  duration: DEFAULT_LENGTH,
  targetTime: '10:00',
  allowOverrun: false,
  cues: [],
  createdAt: now,
  updatedAt: now
})

/**
 * The Session timer a library is given once: a new one, and one from before
 * it was a timer like the others.
 *
 * `saved` is what the clock was kept as until then (timer.json), so a church's
 * five minutes stay five minutes. One a session was running on holds that
 * session's end, which is not a setting. `auto` is the stage message the
 * clock used to show by itself near its end (Settings, until 21 Dec), as the
 * timer action it is now.
 */
export const sessionTimerFrom = (saved: unknown, auto: unknown, now = Date.now()): AppTimer => {
  const was = isRecord(saved) ? saved : {}
  const own = typeof was.targetAt !== 'number'
  const said = isRecord(auto) && auto.show === true && typeof auto.text === 'string' ? auto.text.trim() : ''
  const at = isRecord(auto) && typeof auto.seconds === 'number' && Number.isFinite(auto.seconds) ? auto.seconds : 90
  return coerceAppTimer({
    ...(own ? { mode: was.mode === 'countto' ? 'countto' : 'countdown', duration: was.duration, targetTime: was.targetTime } : {}),
    allowOverrun: was.allowOverrun !== false,
    cues: said ? [{ at, action: { kind: 'stage-message', text: said } }] : [],
    id: SESSION_TIMER_ID,
    name: sessionTimerName(),
    createdAt: now,
    updatedAt: now
  })!
}

/** The timer a name belongs to, whatever its case. */
export const timerNamed = <T extends { name: string }>(timers: readonly T[], name: string): T | undefined => timers.find((t) => sameName(t.name, name))

/* ---------------------------------------------------------------- clocks */

/** A clock of the kind that is worked out, not counted. */
export interface TimerRun {
  /** What it was last set to. An edit to the timer after that waits for Reset. */
  mode: AppTimerMode
  duration: number
  targetTime: string
  running: boolean
  /** Seconds left, or gone, while it stands still. */
  held: number
  /** While it runs, epoch ms: when it reaches zero, or, counting up, when it was zero. */
  anchor: number
  /** Nothing has been counted since it was set, so a change to the timer sets it again at once. */
  fresh: boolean
  /**
   * Taken from another desk (sync), whose timer is set to another length or
   * time: that one, which this clock counts. The two above stay this desk's
   * own, so its timer does not read as changed since.
   */
  there?: { duration: number; targetTime: string }
}

/** The length and the time of day a clock counts. */
export const countedBy = (run: TimerRun): { duration: number; targetTime: string } => run.there ?? { duration: run.duration, targetTime: run.targetTime }

/** The next time the clock on the wall reads "HH:MM", in epoch ms. */
export const nextTimeOfDay = (hhmm: string, now: number): number => {
  const [h, m] = hhmm.split(':').map(Number)
  const at = new Date(now)
  at.setHours(h || 0, m || 0, 0, 0)
  if (at.getTime() <= now) at.setDate(at.getDate() + 1)
  return at.getTime()
}

/** The clock as Reset leaves it: standing at the timer's length, at the time left until its time of day, or at zero. */
export const setRun = (timer: Pick<AppTimer, 'mode' | 'duration' | 'targetTime'>, now: number): TimerRun => ({
  mode: timer.mode,
  duration: timer.duration,
  targetTime: timer.targetTime,
  running: false,
  held: timer.mode === 'elapsed' ? 0 : timer.mode === 'countto' ? (nextTimeOfDay(timer.targetTime, now) - now) / 1000 : timer.duration,
  anchor: 0,
  fresh: true
})

/** Seconds left, below zero past the end; or, counting up, gone. */
export const runValue = (run: TimerRun, now: number): number =>
  !run.running ? run.held : run.mode === 'elapsed' ? (now - run.anchor) / 1000 : (run.anchor - now) / 1000

/** Started: on from where it stands, or from the top once it has run out. A countdown to a time is to its next one. */
export const startRun = (run: TimerRun, now: number): TimerRun => {
  if (run.running) return run
  const { duration, targetTime } = countedBy(run)
  const anchor =
    run.mode === 'elapsed'
      ? now - run.held * 1000
      : run.mode === 'countto'
        ? nextTimeOfDay(targetTime, now)
        : now + (run.held > 0 ? run.held : duration) * 1000
  return { ...run, running: true, anchor, fresh: false }
}

export const pauseRun = (run: TimerRun, now: number): TimerRun => (run.running ? { ...run, running: false, held: runValue(run, now) } : run)

/** Whole seconds as they are read: 0:01 until the end itself, and 0:00 until the first second has gone. */
export const shownSeconds = (mode: AppTimerMode, value: number): number => {
  const whole = mode === 'elapsed' ? Math.floor(value) : Math.ceil(value)
  return whole === 0 || !Number.isFinite(whole) ? 0 : whole
}

/** Milliseconds from a reading to the next change of the seconds shown. */
export const nextSecondIn = (mode: AppTimerMode, value: number): number =>
  1000 * (mode === 'elapsed' ? Math.floor(value) + 1 - value : value - (Math.ceil(value) - 1))

/** Whether a timer has been changed since its clock was set: Reset takes the change up. */
export const runPending = (timer: Pick<AppTimer, 'mode' | 'duration' | 'targetTime'>, run: TimerRun): boolean =>
  timer.mode !== run.mode ||
  (timer.mode === 'countdown' && timer.duration !== run.duration) ||
  (timer.mode === 'countto' && timer.targetTime !== run.targetTime)

/** A run read back from disk, or null when it is not one. */
export const coerceRun = (v: unknown): TimerRun | null => {
  if (!isRecord(v) || !APP_TIMER_MODES.includes(v.mode as AppTimerMode)) return null
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
  const [duration, held, anchor, targetTime] = [num(v.duration), num(v.held), num(v.anchor), timeOfDay(v.targetTime)]
  if (duration === null || held === null || anchor === null || targetTime === null) return null
  const there = isRecord(v.there) ? { duration: num(v.there.duration), targetTime: timeOfDay(v.there.targetTime) } : null
  return {
    mode: v.mode as AppTimerMode,
    duration,
    targetTime,
    running: v.running === true,
    held,
    anchor,
    fresh: v.fresh === true,
    ...(there && there.duration !== null && there.targetTime !== null ? { there: { duration: there.duration, targetTime: there.targetTime } } : {})
  }
}

/** Half a day: a timer counting up longer than this was left running, not in use. */
const LEFT_RUNNING_S = 12 * 3600

/**
 * A clock that was running when the app closed, or stopped: still running
 * when it has time left, or is counting up, so a restart on the night does
 * not lose it. Null when it is to be set afresh.
 */
export const resumedRun = (run: TimerRun, now: number): TimerRun | null => {
  if (!run.running) return null
  const value = runValue(run, now)
  if (run.mode === 'elapsed') return value >= 0 && value < LEFT_RUNNING_S ? run : null
  return value > 0 && value <= TIMER_LENGTH_MAX ? run : null
}

/** Further past its moment than this, a cue is let go: the computer slept through it. */
export const CUE_LATE_S = 30

/**
 * The cues reached between two readings, in the order they come.
 *
 * Reached, not inside: a timer started with forty seconds left does nothing
 * about a cue at a minute. `from` is the reading before, or just before the
 * start for the first look, so a cue at the length itself comes as it starts.
 */
export const cuesReached = (cues: readonly TimerCue[], mode: AppTimerMode, from: number, to: number): TimerCue[] => {
  const up = mode === 'elapsed'
  return cues
    .filter((cue) => (up ? from < cue.at && to >= cue.at && to - cue.at <= CUE_LATE_S : from > cue.at && to <= cue.at && cue.at - to <= CUE_LATE_S))
    .sort((a, b) => (up ? a.at - b.at : b.at - a.at))
}

/** A hair before a reading, for the first look at a clock just started (see `cuesReached`). */
export const justBefore = (mode: AppTimerMode, value: number): number => value + (mode === 'elapsed' ? -0.001 : 0.001)

/** A session a timer is running, read from disk or from another desk; undefined when it is not one. */
export const coerceTimerSession = (v: unknown): TimerSession | undefined => {
  const id = isRecord(v) ? idOf(v.id) : null
  if (!isRecord(v) || !id || typeof v.end !== 'number' || !Number.isFinite(v.end)) return undefined
  return {
    id,
    name: typeof v.name === 'string' ? v.name.slice(0, 200) : '',
    end: v.end,
    length: typeof v.length === 'number' && Number.isFinite(v.length) && v.length > 0 ? v.length : 0
  }
}

/** The states from outside this computer (a sync peer), each one that can be read. */
export const coerceTimerStates = (v: unknown): SharedTimerState[] =>
  (Array.isArray(v) ? v : []).flatMap((raw) => {
    const id = isRecord(raw) ? idOf(raw.id) : null
    if (!isRecord(raw) || !id || typeof raw.seconds !== 'number' || !Number.isFinite(raw.seconds)) return []
    const session = coerceTimerSession(raw.session)
    const targetTime = timeOfDay(raw.targetTime)
    return [
      {
        id,
        name: timerName(raw.name),
        mode: APP_TIMER_MODES.includes(raw.mode as AppTimerMode) ? (raw.mode as AppTimerMode) : 'countdown',
        running: raw.running === true,
        seconds: Math.trunc(raw.seconds),
        value: typeof raw.value === 'number' && Number.isFinite(raw.value) ? raw.value : raw.seconds,
        ...(typeof raw.duration === 'number' && Number.isFinite(raw.duration) && targetTime !== null ? { duration: raw.duration, targetTime } : {}),
        ...(session ? { session } : {}),
        ...(typeof raw.moved === 'number' && Number.isFinite(raw.moved) && raw.moved > 0 ? { moved: raw.moved } : {}),
        ...(raw.by === 'desk' || raw.by === 'sync' ? { by: raw.by } : {})
      } satisfies SharedTimerState
    ]
  })

/* --------------------------------------------------------------- reading */

/** The seconds alone, for the `s` format: 245, 60, 9; -12 past the end. */
export const secondsAlone = (seconds: number): string => String(Math.trunc(Number.isFinite(seconds) ? seconds : 0) || 0)
