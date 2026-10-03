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
