/**
 * What the timers read, for whatever shows them.
 *
 * Kept out of the desk's store on purpose: a slide, a stage box or a message
 * shows a timer in every window (the desk, the screens, the stream), most of
 * which have no store, and each should turn with its own timer's second and
 * nothing else's. So the windows listen for the clocks themselves, once, and
 * a reading is only new when it has changed.
 */
import { useCallback, useSyncExternalStore } from 'react'
import type { AppTimerState, Id } from '@shared/types'
import { SESSION_TIMER_ID, timerIdOf, timerNamed } from '@shared/timers'

/** Until they have been heard from. */
const NONE: readonly AppTimerState[] = []

let states: readonly AppTimerState[] = NONE
let listening = false
const listeners = new Set<() => void>()

const same = (a: AppTimerState, b: AppTimerState): boolean =>
  a.id === b.id &&
  a.name === b.name &&
  a.mode === b.mode &&
  a.running === b.running &&
  a.seconds === b.seconds &&
  !a.pending === !b.pending &&
  a.session?.id === b.session?.id &&
  a.session?.name === b.session?.name &&
  a.session?.end === b.session?.end

const take = (next: readonly AppTimerState[]): void => {
  const settled = next.map((state) => {
    const was = states.find((s) => s.id === state.id)
    return was && same(was, state) ? was : state
  })
  if (states !== NONE && settled.length === states.length && settled.every((state, i) => state === states[i])) return
  states = settled
  for (const listener of [...listeners]) listener()
}

const listen = (): void => {
  if (listening || typeof window === 'undefined' || !window.autosermon) return
  listening = true
  let heard = false
  window.autosermon.on((e) => {
    if (e.type !== 'timers:state') return
    heard = true
    take(e.states)
  })
  // Where they stand now; anything heard since is newer.
  void window.autosermon['timers:states']()
    .then((now) => {
      if (!heard) take(now)
    })
    .catch(() => undefined)
}

const subscribe = (listener: () => void): (() => void) => {
  listen()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Something read from the timers: a state, or a value that compares equal while nothing it is about has changed. */
const useTimers = <T,>(read: (timers: readonly AppTimerState[]) => T): T => useSyncExternalStore(subscribe, () => read(states), () => read(NONE))

/** Every timer, in the library's order. */
export const useAppTimers = (): readonly AppTimerState[] => useTimers((timers) => timers)

/** One timer; undefined once it has gone. */
export const useAppTimer = (id: Id | null | undefined): AppTimerState | undefined => useTimers((timers) => (id ? timers.find((t) => t.id === id) : undefined))

/**
 * The timer something shows: the one it names, or the Session timer. Undefined
 * once that has been deleted; null until the timers have been heard from.
 */
export const useShownTimer = (id: Id | null | undefined): AppTimerState | null | undefined =>
  useTimers((timers) => (timers === NONE ? null : timers.find((t) => t.id === timerIdOf(id))))

/**
 * What is written above a timer: the session running on it, else its own
 * name. Something that names no timer never showed a name but a session's.
 */
export const nameAbove = (timer: AppTimerState, id: Id | null | undefined): string | undefined => timer.session?.name ?? (id ? timer.name : undefined)

/** The timer a message names ({Timer: Welcome}). */
export const useAppTimerNamed = (name: string): AppTimerState | undefined => useTimers((timers) => timerNamed(timers, name))

/** Whether the Session timer is running; `before`, until the timers have been heard from. */
export const useSessionTimerRuns = (before: boolean): boolean =>
  useTimers((timers) => (timers === NONE ? before : timers.some((t) => t.id === SESSION_TIMER_ID && t.running)))

/** Whether a timer is running, for a stage object shown while one is. */
export const useTimerRuns = (): ((id: Id) => boolean) => {
  const running = useTimers((timers) =>
    timers
      .filter((t) => t.running)
      .map((t) => t.id)
      .join('\n')
  )
  return useCallback((id: Id) => running.split('\n').includes(id), [running])
}

/** Words that depend on what the timers read, such as the ones a message is fitted by. No name is the Session timer. */
export const useTimerWords = (write: (timer: (name?: string) => AppTimerState | undefined) => string): string =>
  useTimers((timers) => write((name) => (name === undefined ? timers.find((t) => t.id === SESSION_TIMER_ID) : timerNamed(timers, name))))
