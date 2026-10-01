/**
 * Moving the selected layers up and down the stack: Ctrl+] and Ctrl+[ a step
 * at a time, with Shift all the way to the front or the back.
 *
 * Layers run back to front, as the Layers list shows them. Every selected
 * layer moves, and the selected ones keep their order among themselves: one
 * that meets another selected layer stops behind it rather than jumping it.
 *
 * Pure, so the rules are tested without React (tests/unit/editor-drafts.test.ts).
 */

export type Restack = 'forward' | 'backward' | 'front' | 'back'

/** The layers restacked, or the very same array when nothing moves. */
export const restacked = <T extends { id: string }>(layers: T[], selection: readonly string[], how: Restack): T[] => {
  const picked = new Set(selection)
  const on = (l: T): boolean => picked.has(l.id)
  let next: T[]
  if (how === 'front') next = [...layers.filter((l) => !on(l)), ...layers.filter(on)]
  else if (how === 'back') next = [...layers.filter(on), ...layers.filter((l) => !on(l))]
  else {
    next = layers.slice()
    if (how === 'forward') {
      // From the front down, so a run of selected layers moves up together.
      for (let i = next.length - 2; i >= 0; i--) {
        if (on(next[i]) && !on(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]]
      }
    } else {
      for (let i = 1; i < next.length; i++) {
        if (on(next[i]) && !on(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]]
      }
    }
  }
  return next.every((l, i) => l === layers[i]) ? layers : next
}
