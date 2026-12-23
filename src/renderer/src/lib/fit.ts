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
/** How far, in CSS pixels, the box's sides worked out from its padding can be from where the layout put them: it rounds to 1/64. */
const SIDE_ROUNDING = 0.04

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
const contentBox = (el: HTMLElement, k: number): { top: number; bottom: number; left: number; right: number } => {
  const box = el.getBoundingClientRect()
  const css = getComputedStyle(el)
  // Padding is in the box's own pixels, the rect in the screen's (drawnScale).
  const px = (v: string): number => {
    const n = parseFloat(v)
    return Number.isFinite(n) ? n * k : 0
  }
  return {
    top: box.top + px(css.paddingTop),
    bottom: box.bottom - px(css.paddingBottom),
    left: box.left + px(css.paddingLeft),
    right: box.right - px(css.paddingRight)
  }
}

/**
 * How many screen pixels each of the box's own pixels is drawn as: 1 unless
 * something around it is scaled.
 *
 * The geometry the fit reads is the screen's, and an ancestor's scale scales
 * it: the deck draws each card at the Size slider's size while it is held,
 * and a layer that comes in with Zoom starts smaller than it ends. Padding,
 * the anchor shift and the font size are the box's own pixels, so a box
 * fitted while scaled came out wrong and stayed so, the drag let go at the
 * width it started from. Rotation draws a pixel the same size and counts 1.
 */
const drawnScale = (el: HTMLElement): number => {
  let k = 1
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const transform = getComputedStyle(node).transform
    if (!transform || transform === 'none') continue
    const m = new DOMMatrixReadOnly(transform)
    k *= Math.hypot(m.a, m.b)
  }
  return Number.isFinite(k) && k > 0 ? k : 1
}

/**
 * Whether a fit is asked for again with nothing it depends on changed.
 *
 * React runs every layout effect again when a kept, hidden screen is shown,
 * and the words are still fitted from before: on a deck of three hundred
 * slides, refitting each was most of the time it took to go back to
 * Presentation.
 */
export const sameFitInputs = (was: readonly unknown[] | null, now: readonly unknown[]): boolean =>
  was !== null && was.length === now.length && was.every((v, i) => Object.is(v, now[i]))

/** How many times each face has finished loading in this window, by faceName. */
const faceLoads = new Map<string, number>()
let countingFaces = false

/** A family as a loaded face names it: unquoted, in lower case. */
const faceName = (family: string): string => family.replace(/["']/g, '').trim().toLowerCase()

/**
 * How many times a box's own face, or the Geist it falls back to, has
 * arrived so far: one of the things its fit is made for (sameFitInputs).
 *
 * A box listens for its face only while it is shown; a kept, hidden screen
 * has its listeners taken down with its other layout effects. A face that
 * arrived meanwhile would have left its words fitted in the fallback, too
 * wide or too narrow, when the screen came back. Counted for the whole
 * window from the first fit on, so the count shows it.
 */
export const faceLoadsFor = (family: string): number => {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined
  if (!countingFaces && fonts?.addEventListener) {
    countingFaces = true
    fonts.addEventListener('loadingdone', (e) => {
      for (const face of (e as FontFaceSetLoadEvent).fontfaces ?? []) {
        const name = faceName(face.family)
        faceLoads.set(name, (faceLoads.get(name) ?? 0) + 1)
      }
    })
  }
  return (faceLoads.get(faceName(family)) ?? 0) + (faceLoads.get('geist') ?? 0)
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
 *
 * `digits` is for a clock: it is measured with its digits standing at 0
 * (zeroDigits), so a fit made once for its length holds as it counts.
 */
export const fitFontSize = (
  outer: HTMLElement,
  inner: HTMLElement,
  base: number,
  options: { grow?: boolean; digits?: boolean } = {}
): number => {
  /*
   * Measured with the words at rest. Words that come in a piece at a time
   * (shared/motion.ts) are each moved or scaled by their entrance, and the
   * ink read mid-entrance is where the pieces are passing through: a line
   * rising into a short bar measured as overflowing it, and the lyrics were
   * fitted down to specks. A timer's digits start each second larger than
   * their own element, so no size of theirs was inside it, and the last ten
   * seconds counted down at one pixel (22 Dec). While this attribute is on,
   * an important rule in the motion sheet holds each piece's transform, and
   * the digits', at none; an important declaration outranks an animation
   * without restarting it.
   */
  inner.setAttribute(FITTING, '')
  const putBack = options.digits ? zeroDigits(inner) : null
  try {
    return fitFontSizeAtRest(outer, inner, base, options)
  } finally {
    putBack?.()
    inner.removeAttribute(FITTING)
  }
}

/** A clock's words with every digit a 0: the same from one second to the next while its length is the same. */
export const clockShape = (text: string): string => text.replace(/\d/g, '0')

/**
 * Stands every digit in `el` at 0 until the function it returns is called.
 *
 * In a face with no figures of one width the 1 is narrower than the rest, so
 * a clock fitted at 11:11 passed the sides of its box at 20:00, and one fitted
 * each second changed size as it counted. A 0 is as wide as a face's digits get.
 */
const zeroDigits = (el: HTMLElement): (() => void) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const were: Array<[Node, string]> = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? ''
    const zeros = clockShape(text)
    if (zeros === text) continue
    were.push([node, text])
    node.nodeValue = zeros
  }
  return () => {
    for (const [node, text] of were) node.nodeValue = text
  }
}

/** The attribute that holds a box's moving pieces and pulsing digits at rest while it is measured (motion.ts motionKeyframes). */
export const FITTING = 'data-fitting'

const fitFontSizeAtRest = (
  outer: HTMLElement,
  inner: HTMLElement,
  base: number,
  options: { grow?: boolean }
): number => {
  const anchor = verticalAnchor(outer)
  // Measured where the layout puts the text; the shift is applied afterwards.
  inner.style.position = 'relative'
  inner.style.top = '0px'
  let shift = 0
  // Measured on the screen and compared there; what is written back is in the box's own pixels.
  const k = drawnScale(outer)
  const slack = FIT_EPSILON * k
  const rounding = SIDE_ROUNDING * k

  const fitsAt = (px: number): boolean => {
    inner.style.fontSize = `${px}px`
    // Reading geometry forces the reflow this measurement depends on.
    const box = contentBox(outer, k)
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
     *
     * A timer's digits are in an element only as wide as they are, which no
     * size of theirs is outside of: a long clock was fitted by its height
     * alone and cut off at both ends. So the box's own sides count as well,
     * give or take that fraction of a pixel.
     */
    const sides = inner.getBoundingClientRect()
    const ink = inkBounds(inner)
    shift = anchorShift(anchor, ink, box)
    return (
      ink.top + shift >= box.top - slack &&
      ink.bottom + shift <= box.bottom + slack &&
      ink.left >= Math.max(sides.left - slack, box.left - rounding) &&
      ink.right <= Math.min(sides.right + slack, box.right + rounding)
    )
  }
  /** Sizes the text, and puts its ink on the edge it is anchored to. */
  const settle = (px: number): number => {
    fitsAt(px)
    inner.style.top = `${shift / k}px`
    return px
  }

  const room = contentBox(outer, k)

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

  const ceiling = options.grow ? Math.max(base, (room.bottom - room.top) / k) : base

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
