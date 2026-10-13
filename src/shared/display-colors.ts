/**
 * Each monitor's colour, the same on the map in Settings → Outputs and on the
 * monitor itself when Identify is pressed, so the one on the wall is the one
 * on the map (12 Oct). By the monitor's place in the list of displays.
 */
export const DISPLAY_COLORS = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'] as const

export const displayColor = (index: number): string => DISPLAY_COLORS[((index % DISPLAY_COLORS.length) + DISPLAY_COLORS.length) % DISPLAY_COLORS.length]!
