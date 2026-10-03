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

export type AlignEdge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

interface Boxed {
  id: string
  locked?: boolean
  rect: { x: number; y: number; w: number; h: number }
}

/**
 * The selected layers lined up: against each other when there are two or
 * more, the way Keynote and ProPresenter's Arrange › Align do it, and against
 * the slide when there is one. A locked layer stays where it is. The very same
 * array comes back when nothing moves.
 */
export const aligned = <T extends Boxed>(layers: T[], selection: readonly string[], edge: AlignEdge, canvas: { w: number; h: number }): T[] => {
  const picked = layers.filter((l) => selection.includes(l.id) && !l.locked)
  if (!picked.length) return layers
  const box =
    picked.length > 1
      ? (() => {
          const x = Math.min(...picked.map((l) => l.rect.x))
          const y = Math.min(...picked.map((l) => l.rect.y))
          return {
            x,
            y,
            w: Math.max(...picked.map((l) => l.rect.x + l.rect.w)) - x,
            h: Math.max(...picked.map((l) => l.rect.y + l.rect.h)) - y
          }
        })()
      : { x: 0, y: 0, w: canvas.w, h: canvas.h }
  let moved = false
  const next = layers.map((l) => {
    if (!picked.includes(l)) return l
    const r = { ...l.rect }
    if (edge === 'left') r.x = box.x
    else if (edge === 'center') r.x = Math.round(box.x + (box.w - r.w) / 2)
    else if (edge === 'right') r.x = box.x + box.w - r.w
    else if (edge === 'top') r.y = box.y
    else if (edge === 'middle') r.y = Math.round(box.y + (box.h - r.h) / 2)
    else r.y = box.y + box.h - r.h
    if (r.x === l.rect.x && r.y === l.rect.y) return l
    moved = true
    return { ...l, rect: r }
  })
  return moved ? next : layers
}
