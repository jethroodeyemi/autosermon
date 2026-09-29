/**
 * The Timer's switches, as they were kept before they moved into the timer.
 *
 * Auto play, Allow overrun, Use durations, Trigger once and Dynamic adjustment
 * used to be saved by the Timer screen in this window's localStorage, where the
 * main-process timer (the clock every screen shows) never saw them. They are
 * the timer's own now, saved in timer.json with the rest of it. A church that
 * set them before keeps what it set: on the first start after the move,
 * whatever is stored here is handed to the timer once and then forgotten.
 */
import type { OverrunPolicy } from '@shared/types'

const LEGACY_KEY = 'autosermon.timer.options'
const SWITCHES = ['autoPlay', 'allowOverrun', 'useDurations', 'triggerOnce'] as const
const POLICIES: readonly OverrunPolicy[] = ['none', 'compress', 'shift']

type Switch = (typeof SWITCHES)[number]

/** The timer patch the old stored switches amount to; empty when there is nothing usable. */
export function legacyTimerPatch(raw: string | null): Partial<Record<Switch, boolean> & { overrunPolicy: OverrunPolicy }> {
  const patch: Partial<Record<Switch, boolean> & { overrunPolicy: OverrunPolicy }> = {}
  if (!raw) return patch
  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    return patch
  }
  if (!parsed || typeof parsed !== 'object') return patch
  const old = parsed as Record<string, unknown>
  for (const key of SWITCHES) {
    const value = old[key]
    if (typeof value === 'boolean') patch[key] = value
  }
  const policy = old.overrunPolicy
  if (POLICIES.includes(policy as OverrunPolicy)) patch.overrunPolicy = policy as OverrunPolicy
  return patch
}

/** Hands any switches this window still holds to the timer, once. */
export async function adoptLegacyTimerOptions(): Promise<void> {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(LEGACY_KEY)
  } catch {
    return
  }
  if (!raw) return
  const patch = legacyTimerPatch(raw)
  try {
    if (Object.keys(patch).length > 0) await window.autosermon['timer:set'](patch)
    window.localStorage.removeItem(LEGACY_KEY)
  } catch {
    // Left where it is, so the next start tries again.
  }
}
