/**
 * The timers and the schedule, registered as the app registers them, over a
 * library that is a list of timers and a program that answers to nothing.
 */
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings } from '../../src/shared/defaults'
import { SESSION_TIMER_ID, SESSION_TIMER_NAME, coerceAppTimer, newAppTimer } from '../../src/shared/timers'
import type { AppTimer, AppTimerState, MainEvent, Settings, TimerState } from '../../src/shared/types'

/** The timer a library starts with; it goes on past zero, as the one clock did. */
export const sessionTimer = (over: Partial<AppTimer> = {}): AppTimer => ({
  ...newAppTimer(SESSION_TIMER_NAME, 1),
  id: SESSION_TIMER_ID,
  allowOverrun: true,
  ...over
})

export interface TimerRig {
  ctx: ServiceContext
  /** What a window asks the main process. */
  call: <T = unknown>(key: string, ...args: unknown[]) => Promise<T>
  /** The transport's timer and the schedule. */
  state: () => TimerState
  /** One timer's clock. */
  clock: (id?: string) => AppTimerState | undefined
  /** The library's timers, changed as an edit in the Timer tab does. */
  setTimers: (list: AppTimer[]) => void
  toasts: string[]
  close: () => Promise<void>
}

export interface RigOptions {
  timers?: AppTimer[]
  settings?: Settings
  emit?: (e: MainEvent) => void
  library?: Record<string, unknown>
  program?: Record<string, unknown>
  services?: Record<string, unknown>
}

/** Both services, in a folder of their own. `vi.resetModules()` first for a computer that has not run before. */
export const startTimers = async (root: string, options: RigOptions = {}): Promise<TimerRig> => {
  let list = [...(options.timers ?? [sessionTimer()])]
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const toasts: string[] = []
  const settings = options.settings ?? defaultSettings()
  const ctx = {
    paths: { root },
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    emit: (e: MainEvent) => options.emit?.(e),
    toast: (_kind: string, message: string) => void toasts.push(message),
    settings: () => settings,
    services: {
      library: {
        timers: () => list,
        saveTimer: (raw: unknown) => {
          const saved = coerceAppTimer(raw)!
          list = list.some((t) => t.id === saved.id) ? list.map((t) => (t.id === saved.id ? saved : t)) : [...list, saved]
          ctx.services.timers?.refresh()
          return saved
        },
        getItem: () => undefined,
        // A schedule the library does not hold: nothing is written back.
        getSchedule: () => undefined,
        snapshot: async () => ({ schedules: [] }),
        ...options.library
      },
      program: {
        state: () => ({ stageMessage: null }),
        setStageMessage: () => undefined,
        clearSlide: () => undefined,
        show: () => true,
        runAction: () => undefined,
        ...options.program
      },
      ...options.services
    }
  } as unknown as ServiceContext
  const { default: timers } = await import('../../src/main/services/timers')
  const { default: timer } = await import('../../src/main/services/timer')
  await timers.register(ctx)
  await timer.register(ctx)
  await timers.ready?.()
  await timer.ready?.()
  return {
    ctx,
    call: async <T,>(key: string, ...args: unknown[]): Promise<T> => (await handlers.get(key)!(...args)) as T,
    state: () => ctx.services.timer!.state(),
    clock: (id = SESSION_TIMER_ID) => ctx.services.timers!.states().find((t) => t.id === id),
    setTimers: (next) => {
      list = next
      ctx.services.timers!.refresh()
    },
    toasts,
    close: async () => {
      await timer.dispose?.()
      await timers.dispose?.()
    }
  }
}
