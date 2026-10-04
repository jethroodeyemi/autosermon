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
 * Pure: the program service places screens with it, and the tests read it here.
 */
import type { DisplayInfo, Output } from './types'

export const missingFor = (missing: readonly Output[], display: DisplayInfo): Output | undefined =>
  missing.find(
    (o) => o.monitor && o.monitor.label === display.label && o.monitor.width === display.bounds.width && o.monitor.height === display.bounds.height
  ) ??
  missing.find((o) => o.monitor?.label === display.label) ??
  missing.find((o) => !o.monitor)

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
