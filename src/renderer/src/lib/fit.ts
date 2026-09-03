/**
 * Fitting text to a box, by size rather than by transform.
 *
 * Shared by the audience output and the layout editor so the editor's preview
 * cannot disagree with what the congregation sees — the two had separate
 * copies, and only one of them was ever fixed.
 */

/**
 * Floor and precision of the fit.
 *
 * The floor is 1px, not a readable size: the operator's Program preview is a
 * few hundred pixels wide, and a nine-verse passage there genuinely needs
 * two-point text. An unreadable thumbnail is a thumbnail; a clipped one is a
 * bug. The audience output has the whole projector and never comes near this.
 */
const FIT_MIN_PX = 1
const FIT_STEPS = 12
/** Only float noise, so an accepted size cannot hide a visible pixel of overflow. */
const FIT_EPSILON = 0.01

/**
 * The painted bounds of an element's text, ink included.
 *
 * `scrollHeight` reports line boxes, and ink escapes them: a raised `<sup>`
 * verse number sits above its line box and descenders hang below theirs. The
 * union of the range rectangles is what the audience actually sees.
 */
const inkBounds = (el: HTMLElement): { top: number; bottom: number; left: number; right: number } => {
  const box = el.getBoundingClientRect()
  let top = box.top
  let bottom = box.bottom
  let left = box.left
  let right = box.right
  const range = document.createRange()
  range.selectNodeContents(el)
  for (const r of range.getClientRects()) {
    if (!r.width && !r.height) continue
    top = Math.min(top, r.top)
    bottom = Math.max(bottom, r.bottom)
    left = Math.min(left, r.left)
    right = Math.max(right, r.right)
  }
  return { top, bottom, left, right }
}

/**
 * The largest font size at which `inner` still fits inside `outer`.
 *
 * Binary search over real layout: each candidate is applied and measured, so
 * the answer is a size that was watched fitting rather than one predicted from
 * a ratio. A transform would be cheaper and wrong — it does not reflow, so the
 * layout box stays oversized, CSS alignment pins it to the start edge instead
 * of centring it, and the text paints outside the box it was measured against.
 */
export const fitFontSize = (outer: HTMLElement, inner: HTMLElement, base: number): number => {
  const fitsAt = (px: number): boolean => {
    inner.style.fontSize = `${px}px`
    // Reading geometry forces the reflow this measurement depends on.
    const box = outer.getBoundingClientRect()
    const ink = inkBounds(inner)
    return (
      ink.top >= box.top - FIT_EPSILON &&
      ink.bottom <= box.bottom + FIT_EPSILON &&
      ink.left >= box.left - FIT_EPSILON &&
      ink.right <= box.right + FIT_EPSILON
    )
  }

  if (fitsAt(base)) return base

  let lo = FIT_MIN_PX
  let hi = base
  let best = FIT_MIN_PX
  for (let i = 0; i < FIT_STEPS && hi - lo > 0.5; i += 1) {
    const mid = (lo + hi) / 2
    if (fitsAt(mid)) {
      best = mid
      lo = mid
    } else {
      hi = mid
    }
  }
  // Leave the element at a size known to fit, never at the last probe.
  inner.style.fontSize = `${best}px`
  return best
}
