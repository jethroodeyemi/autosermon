/**
 * Which screen a monitor belongs to when it is plugged back in.
 *
 * A screen keeps everything while its monitor is unplugged, and remembers the
 * monitor by its name and size (Output.monitor), because the display id the
 * system gives it can change across a reboot, a driver update or another
 * port. When a monitor arrives, the disconnected screen it belongs to takes
 * it back: the one last on a monitor of the same name and size, then the
 * same name, then one saved before screens remembered their monitor. A
 * monitor nobody had is a new screen, and the disconnected ones keep waiting.
 *
 * Screens that each use a part of one monitor (Output.target) go together:
 * they were on the same one, so they are on the same one again.
 *
 * Pure: the program service places screens with it, and the tests read it here.
 */
import type { DisplayInfo, Id, Output } from './types'

/**
 * The display id of a screen whose monitor is not connected, when the id it
 * had now names another monitor: no monitor has it, so nothing opens there.
 */
export const NOT_CONNECTED = -1

type Pinned = Pick<Output, 'id' | 'displayId' | 'monitor' | 'target'>
type Memory = NonNullable<Output['monitor']>

/** The screens on parts of one monitor share this; a screen that takes a whole monitor has one of its own. */
export const sharing = (o: Pinned): string => (o.target ? `part|${o.displayId}|${JSON.stringify(o.monitor ?? null)}` : `whole|${o.id}`)

const sameKind = (m: Memory, d: DisplayInfo): boolean =>
  m.label === d.label && m.width === d.bounds.width && m.height === d.bounds.height
const samePlace = (m: Memory, d: DisplayInfo): boolean =>
  typeof m.x === 'number' && typeof m.y === 'number' && m.x === d.bounds.x && m.y === d.bounds.y

/**
 * How well a connected monitor fits what a screen remembers; 0 is not at all.
 *
 * Its own name and size come first, then its place in the arrangement, then
 * the id it had. The id alone is not to be trusted: with four monitors
 * arranged and only three plugged back in, Windows can hand one of the three
 * the id another had, and that screen's picture went to the wrong monitor
 * (user, Nov 2026). Monitors of one make and size are told apart by where
 * they sit. An id still on a monitor of that name is a resolution changed,
 * and one on that size only a name the driver changed, the weakest fit there is.
 */
const fit = (o: Pinned, d: DisplayInfo): number => {
  const sameId = o.displayId === d.id
  const m = o.monitor
  // Saved before screens remembered their monitor: the id is all there is.
  if (!m) return sameId ? 1 : 0
  if (sameKind(m, d)) return 4 + (samePlace(m, d) ? 2 : 0) + (sameId ? 1 : 0)
  if (!sameId) return 0
  if (m.label === d.label) return 3
  if (m.width === d.bounds.width && m.height === d.bounds.height) return 1
  return 0
}

/**
 * The monitor each screen is on, for screens pinned to one: all of them
 * matched at once, the best fits first, so a screen whose id now names a
 * stranger's monitor neither keeps it nor takes the one another screen fits
 * better. Null for a screen whose monitor is not among `displays`.
 */
export const monitorsFor = (pinned: readonly Pinned[], displays: readonly DisplayInfo[]): Map<Id, number | null> => {
  const pairs: Array<{ o: Pinned; d: DisplayInfo; score: number }> = []
  for (const o of pinned) {
    for (const d of displays) {
      const score = fit(o, d)
      if (score > 0) pairs.push({ o, d, score })
    }
  }
  // Stable: between equal fits, the screens and monitors in their own order.
  pairs.sort((a, b) => b.score - a.score)
  const on = new Map<Id, number | null>(pinned.map((o) => [o.id, null]))
  const taken = new Map<number, string>()
  for (const { o, d } of pairs) {
    const holder = taken.get(d.id)
    if (on.get(o.id) !== null || (holder !== undefined && holder !== sharing(o))) continue
    on.set(o.id, d.id)
    taken.set(d.id, sharing(o))
  }
  return on
}

export const missingFor = (missing: readonly Output[], display: DisplayInfo): Output | undefined =>
  missing.find((o) => o.monitor && sameKind(o.monitor, display) && samePlace(o.monitor, display)) ??
  missing.find((o) => o.monitor && sameKind(o.monitor, display)) ??
  missing.find((o) => o.monitor?.label === display.label) ??
  missing.find((o) => !o.monitor)

/**
 * How many pixels a side of a monitor has: the system gives its length in its
 * own units, the pixels over the scaling, rounded (a 2560 wide screen at 150%
 * is 1707). Of the lengths that would round to it, the one screens are made in.
 */
export const pixelsOf = (units: number, scaleFactor: number): number => {
  const exact = units * scaleFactor
  if (!(scaleFactor > 0) || Number.isInteger(scaleFactor)) return Math.max(1, Math.round(exact || units))
  const near: number[] = []
  for (let px = Math.ceil(exact - scaleFactor); px <= exact + scaleFactor; px++) if (Math.abs(px / scaleFactor - units) < 1) near.push(px)
  for (const by of [8, 2, 1]) {
    const even = near.filter((px) => px % by === 0)
    if (even.length) return even.reduce((best, px) => (Math.abs(px - exact) <= Math.abs(best - exact) ? px : best))
  }
  return Math.round(exact)
}

/**
 * The monitor a window is on: the one holding its centre, on both axes.
 *
 * Reading the left edge alone put a window on the wrong screen whenever
 * monitors were stacked, or side by side but at different heights. Null when
 * the centre is on none of them.
 */
export const displayHolding = <T extends { bounds: { x: number; y: number; width: number; height: number } }>(
  window: { x: number; y: number; width: number; height: number },
  displays: readonly T[]
): T | null => {
  const cx = window.x + window.width / 2
  const cy = window.y + window.height / 2
  return (
    displays.find((d) => cx >= d.bounds.x && cx < d.bounds.x + d.bounds.width && cy >= d.bounds.y && cy < d.bounds.y + d.bounds.height) ??
    null
  )
}
