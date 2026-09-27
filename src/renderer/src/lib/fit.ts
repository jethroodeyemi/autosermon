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
/**
 * Slack on the fit comparison, in CSS pixels: float noise only.
 *
 * It has to stay this tight. The audience-output test measures painted glyphs
 * against the region that clips them and allows no overflow at all, so any
 * slack here is scripture off the bottom of the congregation's screen — half a
 * pixel of it let 0.28px of Haggai 2:16 escape.
 *
 * It was briefly widened to absorb a sub-pixel disagreement between
 * `getBoundingClientRect` and computed padding. That disagreement was real but
 * it was not the bug: `inkBounds` was seeding its union with the element's own
 * full-width rect, so the horizontal test compared an edge with itself and
 * could only fail by rounding. Measuring the glyphs alone removed the noise at
 * its source, and the epsilon went back to what correctness requires.
 */
const FIT_EPSILON = 0.01

/**
 * The painted bounds of an element's text — the glyphs, not the box.
 *
 * `scrollHeight` reports line boxes, and ink escapes them: a raised `<sup>`
 * verse number sits above its line box and descenders hang below theirs. The
 * union of the range rectangles is what the audience actually sees.
 *
 * The element's own rect is used only when there is no text to measure. It
 * used to seed the union, which quietly defeated the whole comparison: the
 * inner element is `width: 100%`, so its rect always spans the full content
 * box and "does the ink fit horizontally" could only ever fail by a rounding
 * error — never because a word was actually too wide.
 */
const inkBounds = (el: HTMLElement): { top: number; bottom: number; left: number; right: number } => {
  let top = Infinity
  let bottom = -Infinity
  let left = Infinity
  let right = -Infinity
  /*
   * Words, not the spaces between them.
   *
   * Text is laid out `pre-wrap`, and there the space a line breaks at hangs
   * past the end of the line. It paints nothing, but a range over the whole
   * text measures it — a quarter of an em beyond the box on every line that
   * runs to the edge. Justified lines always do, so justified text failed the
   * fit at every size and was searched down to the one-pixel floor; any other
   * line that happened to fill its box lost a little size to it too.
   */
  const range = document.createRange()
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? ''
    for (const word of text.matchAll(/\S+/g)) {
      const at = word.index ?? 0
      range.setStart(node, at)
      range.setEnd(node, at + word[0].length)
      for (const r of range.getClientRects()) {
        if (!r.width && !r.height) continue
        top = Math.min(top, r.top)
        bottom = Math.max(bottom, r.bottom)
        left = Math.min(left, r.left)
        right = Math.max(right, r.right)
      }
    }
  }
  if (top === Infinity) {
    const box = el.getBoundingClientRect()
    return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
  }
  return { top, bottom, left, right }
}

/**
 * The box text is actually allowed to occupy: the border box less its padding.
 *
 * Padding is space the author asked to be left empty. Measuring against the
 * border box hands the text that space back, so the text overflows a padded
 * box by exactly the padding — visibly, on the projector.
 */
const contentBox = (el: HTMLElement): { top: number; bottom: number; left: number; right: number } => {
  const box = el.getBoundingClientRect()
  const css = getComputedStyle(el)
  const px = (v: string): number => {
    const n = parseFloat(v)
    return Number.isFinite(n) ? n : 0
  }
  return {
    top: box.top + px(css.paddingTop),
    bottom: box.bottom - px(css.paddingBottom),
    left: box.left + px(css.paddingLeft),
    right: box.right - px(css.paddingRight)
  }
}

/**
 * Which edge the text is held against, top to bottom, by the box holding it.
 *
 * Read from the layout rather than passed in, because the three callers hold
 * text three ways: a slide's box is a column (its vertical anchor is
 * `justify-content`), a layout region is a row (`align-items`).
 */
const verticalAnchor = (outer: HTMLElement): 'top' | 'bottom' | 'middle' => {
  const css = getComputedStyle(outer)
  const axis = css.flexDirection.startsWith('column') ? css.justifyContent : css.alignItems
  if (axis === 'center') return 'middle'
  return /end$/.test(axis) ? 'bottom' : 'top'
}

/**
 * How far text anchored to an edge has to move so its ink starts at that edge.
 *
 * A font's ascent reaches above its line box whenever the line height is under
 * about 1.3, so the ink of a top-anchored line starts above the box whatever
 * size it is — by a pixel on the canvas, a fraction of one in a thumbnail. The
 * fit measured that as overflow, and shrinking cannot cure an overflow that
 * does not depend on size: every top-anchored text box searched down to the
 * one-pixel floor. Every PowerPoint body placeholder is top-anchored, so an
 * imported deck rendered as specks. Moving the ink onto its edge is what the
 * anchor means; the fit then asks whether the rest of it fits below.
 */
const anchorShift = (
  anchor: 'top' | 'bottom' | 'middle',
  ink: { top: number; bottom: number },
  box: { top: number; bottom: number }
): number => {
  if (anchor === 'top' && ink.top < box.top) return box.top - ink.top
  if (anchor === 'bottom' && ink.bottom > box.bottom) return box.bottom - ink.bottom
  return 0
}

/**
 * The largest font size at which `inner` still fits inside `outer`.
 *
 * Binary search over real layout: each candidate is applied and measured, so
 * the answer is a size that was watched fitting rather than one predicted from
 * a ratio. A transform would be cheaper and wrong — it does not reflow, so the
 * layout box stays oversized, CSS alignment pins it to the start edge instead
 * of centring it, and the text paints outside the box it was measured against.
 *
 * With `grow`, the search runs upward as well: that is the difference between
 * "Scale to fit" and "Shrink only", which are otherwise the same mode under
 * two names. The ceiling is the height of the box, since a single line can
 * never be taller than the space it has to fit in.
 */
export const fitFontSize = (
  outer: HTMLElement,
  inner: HTMLElement,
  base: number,
  options: { grow?: boolean } = {}
): number => {
  const anchor = verticalAnchor(outer)
  // Measured where the layout puts the text; the shift is applied afterwards.
  inner.style.position = 'relative'
  inner.style.top = '0px'
  let shift = 0

  const fitsAt = (px: number): boolean => {
    inner.style.fontSize = `${px}px`
    // Reading geometry forces the reflow this measurement depends on.
    const box = contentBox(outer)
    /*
     * The sides come from the inner element, not from the padding arithmetic.
     *
     * `inner` is width:100% of the outer's content box, so its own rect *is*
     * the horizontal room — measured by the same layout pass that placed the
     * glyphs, rather than reconstructed by subtracting a computed padding from
     * a border box. The two disagree in the last fraction of a pixel, and for
     * centred text that never mattered because the ink sits nowhere near the
     * edge. Flush text sits exactly on it: with `align: left` every candidate
     * size failed by ~0.005px, the search walked all the way down, and a lower
     * third rendered its lyrics at one pixel. Overflow is still caught — text
     * too wide to wrap paints outside this rect, which is the case that
     * matters.
     */
    const sides = inner.getBoundingClientRect()
    const ink = inkBounds(inner)
    shift = anchorShift(anchor, ink, box)
    return (
      ink.top + shift >= box.top - FIT_EPSILON &&
      ink.bottom + shift <= box.bottom + FIT_EPSILON &&
      ink.left >= sides.left - FIT_EPSILON &&
      ink.right <= sides.right + FIT_EPSILON
    )
  }
  /** Sizes the text, and puts its ink on the edge it is anchored to. */
  const settle = (px: number): number => {
    fitsAt(px)
    inner.style.top = `${shift}px`
    return px
  }

  const room = contentBox(outer)

  /*
   * A box with no size yet cannot be fitted against.
   *
   * On the first layout pass — and in a panel that is still being sized — the
   * outer box measures zero, nothing "fits", and the search would return the
   * 1px floor and leave it there for good: the slide editor rendered its
   * heading at 30px instead of 96 and nothing ever recomputed it. The honest
   * answer when there is nothing to measure against is the size the author
   * asked for; the caller re-runs when the box has real dimensions.
   */
  if (room.right - room.left <= 0 || room.bottom - room.top <= 0) {
    inner.style.fontSize = `${base}px`
    return base
  }

  const ceiling = options.grow ? Math.max(base, room.bottom - room.top) : base

  // The common case, and the only one that costs a single measurement.
  if (fitsAt(ceiling)) return settle(ceiling)

  let lo = FIT_MIN_PX
  let hi = ceiling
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
  return settle(best)
}

/**
 * The size a layout region asks to be painted at, before fitting.
 *
 * A region can name a size ("Custom" in the layout inspector) or leave it to
 * the layout, in which case it takes a share of the canvas height that depends
 * on what it holds. The editor preview honoured the custom size and the
 * audience output did not — it always computed the share — so an operator set
 * a size, watched the preview obey it, and got something else on the wall.
 *
 * `height` is the painted height of the whole canvas, in the same pixels the
 * result is used in; `scale` converts a canvas-space size into that space.
 */
export const regionFontBase = (
  region: { kind: string; style: { fontSize: number | null } },
  height: number,
  scale: number
): number => {
  if (region.style.fontSize !== null) return Math.max(6, region.style.fontSize * scale)
  const ratio =
    region.kind === 'scripture' ? 0.075 : region.kind === 'reference' ? 0.045 : region.kind === 'note' ? 0.05 : 0.06
  return Math.max(8, Math.round(height * ratio))
}
