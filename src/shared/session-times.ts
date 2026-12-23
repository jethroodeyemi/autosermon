/**
 * When a part of the service is meant to end.
 *
 * The countdown a session runs is a countdown to a time of day, not a length
 * started whenever the app moved into it (the user, 17 Dec 2026: "timer
 * switching should use countdown to time not countdown so times are
 * absolute"). A length started at the move added every second the move was
 * late on top of the part: a sermon the app recognised two minutes in counted
 * its whole forty-five minutes from there, and ended two minutes after it was
 * meant to.
 *
 * So the end is fixed by the order of service, and it is the same whenever
 * the move is made:
 *
 *  - an item with a printed start ends at that start plus its length (with
 *    Use durations off, the next printed start), whatever time it began;
 *  - an item with no printed time ends its length after it really began, which
 *    for a move the app heard is when the room began it, not when the app was
 *    sure of it; and so does every item while the printed times do not
 *    describe now (`sheetApplies`).
 *
 * Dynamic adjustment says how the printed times move when a service runs
 * late, without changing the sheet: 'shift' gives a part its whole length from
 * when it began, and 'compress' shares what is left of the morning among the
 * parts still to come so the service ends when it was printed to. Pure, and in
 * milliseconds on whichever clock `began` and `now` are read on.
 */
import type { OverrunPolicy, Session } from './types'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** A part dynamic adjustment shrinks keeps at least this much, as on the Schedule page. */
const SHORTEST_MS = 60_000
/** A length when the sheet gives none. */
export const DEFAULT_SESSION_SECONDS = 300

const parseClock = (value: string | undefined): { h: number; m: number } | null => {
  const match = /^\s*(\d{1,2})\s*[:.]\s*(\d{1,2})\s*$/.exec(value ?? '')
  if (!match) return null
  const h = Number(match[1])
  const m = Number(match[2])
  if (h > 23 || m > 59) return null
  return { h, m }
}

/**
 * "HH:MM" as the occurrence nearest `near`: within twelve hours either side,
 * so an item printed 00:05 on a watchnight sheet is the next morning's, read
 * at 23:58, and the previous night's, read at 00:20.
 */
export const clockNear = (value: string | undefined, near: number): number | null => {
  const clock = parseClock(value)
  if (!clock || !Number.isFinite(near)) return null
  const day = new Date(near)
  day.setHours(clock.h, clock.m, 0, 0)
  let at = day.getTime()
  if (at - near > DAY / 2) at -= DAY
  else if (near - at > DAY / 2) at += DAY
  return at
}

/**
 * How long a part is meant to last, in seconds: its own length, or with
 * Use durations off the gap to the next printed start when both are printed.
 */
export const plannedSeconds = (sessions: readonly Session[], index: number, useDurations: boolean): number => {
  const session = sessions[index]
  if (!session) return DEFAULT_SESSION_SECONDS
  const own = session.duration > 0 ? session.duration : DEFAULT_SESSION_SECONDS
  if (useDurations || !session.start) return own
  const from = parseClock(session.start)
  const to = parseClock(sessions[index + 1]?.start)
  if (!from || !to) return own
  const gap = ((to.h * 60 + to.m - (from.h * 60 + from.m)) % 1440 + 1440) % 1440
  return gap > 0 ? gap * 60 : own
}

export interface SessionTiming {
  /** When the part began, on the same clock as `now`. */
  began: number
  /** The time now. */
  now: number
  policy: OverrunPolicy
  useDurations: boolean
}

/**
 * Whether the sheet's printed times describe the time `near`: from an hour
 * before its first printed start to an hour and a half after its last, as the
 * director reads them (SegmentTracker.clockApplies). A sheet opened for a
 * rehearsal on a Tuesday evening, or a test, has every part hours over; there
 * each part counts its length from when it began.
 */
export const sheetApplies = (sessions: readonly Session[], near: number): boolean => {
  const printed: number[] = []
  for (const session of sessions) {
    // Read from the one before it: at half past ten at night, the 10:00 nearest is tomorrow's and the 11:00 this morning's.
    const at = clockNear(session.start, printed.at(-1) ?? near)
    if (at !== null) printed.push(at)
  }
  if (!printed.length) return false
  const from = Math.min(...printed) - HOUR
  const to = Math.max(...printed) + 1.5 * HOUR
  return [-DAY, 0, DAY].some((day) => near >= from + day && near <= to + day)
}

/** When the morning is printed to end: the last printed item's end, read near `near`. */
const printedEnd = (sessions: readonly Session[], useDurations: boolean, near: number): number | null => {
  for (let k = sessions.length - 1; k >= 0; k -= 1) {
    const start = clockNear(sessions[k]?.start, near)
    if (start !== null) {
      // Every item after it lasts its length.
      let end = start + plannedSeconds(sessions, k, useDurations) * 1000
      for (let after = k + 1; after < sessions.length; after += 1) end += plannedSeconds(sessions, after, useDurations) * 1000
      return end
    }
  }
  return null
}

/** When part `index` is meant to end. */
export const sessionEndsAt = (sessions: readonly Session[], index: number, timing: SessionTiming): number => {
  const { began, policy, useDurations } = timing
  const planned = plannedSeconds(sessions, index, useDurations) * 1000
  const printed = sheetApplies(sessions, began) ? clockNear(sessions[index]?.start, began) : null
  if (printed === null || policy === 'shift') return began + planned
  if (policy === 'compress' && began > printed) {
    /*
     * Late: what is left of the morning is shared among this part and the
     * ones after it, each in proportion to its printed length, so the service
     * still ends when it was printed to. Never longer than printed, and never
     * below a minute.
     */
    const end = printedEnd(sessions, useDurations, began)
    let total = 0
    for (let k = index; k < sessions.length; k += 1) total += plannedSeconds(sessions, k, useDurations) * 1000
    if (end === null || total <= 0) return began + planned
    const share = Math.min(1, Math.max(0, end - began) / total)
    return began + Math.max(SHORTEST_MS, planned * share)
  }
  return printed + planned
}
