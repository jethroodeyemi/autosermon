/**
 * The deck's selection when the filter hides slides (ServiceScreen).
 *
 * Ctrl+A and the grid menu's Select all already took only the slides the
 * filter shows. A Shift-click took every slide between the two clicked, shown
 * or not, and Delete, Group and Theme then acted on slides the operator could
 * not see. A slide selected before the filter was typed did the same.
 */

/**
 * The slides a Shift-click picks: those shown from the anchor to the slide
 * clicked, in deck order. `shown` is the deck's indices the filter shows, in
 * order, or null when it hides nothing. An anchor the filter hides starts
 * nothing, and the slide clicked is picked alone.
 */
export const shiftRange = (shown: readonly number[] | null, anchor: number, index: number): number[] => {
  if (!shown) {
    const range: number[] = []
    for (let i = Math.min(anchor, index); i <= Math.max(anchor, index); i += 1) range.push(i)
    return range
  }
  const from = shown.indexOf(anchor)
  const to = shown.indexOf(index)
  if (from < 0 || to < 0) return [index]
  return shown.slice(Math.min(from, to), Math.max(from, to) + 1)
}

/**
 * The selection as it can be acted on: the slides of it the filter shows.
 * `shown` is null when nothing is filtered, and the selection is returned as
 * it is. What the filter hides stays selected underneath, and is back when the
 * filter is cleared.
 */
export const shownSelection = (selection: number[], shown: readonly number[] | null): number[] => {
  if (!shown) return selection
  const showing = new Set(shown)
  return selection.every((i) => showing.has(i)) ? selection : selection.filter((i) => showing.has(i))
}

/**
 * A Ctrl-click (⌘ on a Mac): the slide added to the selection, or taken out
 * of it. It works on what the filter shows; a hidden slide selected before
 * the filter was typed is let go rather than kept out of sight.
 */
export const toggleSlide = (selection: number[], shown: readonly number[] | null, index: number): number[] => {
  const base = shownSelection(selection, shown)
  return base.includes(index) ? base.filter((i) => i !== index) : [...base, index].sort((a, b) => a - b)
}
