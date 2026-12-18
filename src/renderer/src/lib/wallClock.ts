/**
 * The time of day on the screens, changed as each second of the wall clock
 * begins.
 *
 * The stage's Clock and a message's clock used a one-second interval from
 * whenever they were put up, so they changed up to a second after the clock
 * had, half a second at the mean: the minute on the stage turned late, and
 * with seconds shown every second did (17 Dec).
 */

/** A little after the second, so a timer that fires a hair early still lands in the new one. */
const AFTER_MS = 1

/** Milliseconds from `now` to just after the next wall-clock second begins. */
export const toNextSecond = (now: number): number => 1000 - (((now % 1000) + 1000) % 1000) + AFTER_MS

/** Calls `fn` as each wall-clock second begins, until the function returned is called. */
export const everySecond = (fn: () => void): (() => void) => {
  let id: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const arm = (): void => {
    id = setTimeout(() => {
      if (stopped) return
      fn()
      arm()
    }, toNextSecond(Date.now()))
  }
  arm()
  return () => {
    stopped = true
    if (id !== undefined) clearTimeout(id)
  }
}
