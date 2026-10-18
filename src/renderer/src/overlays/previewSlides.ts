/**
 * The slides a preview shows, kept as the ones already drawn where only their
 * ids differ.
 *
 * Quick import splits the text again after each pause in the typing, and the
 * splitter gives every slide and text box a new id each time. So every
 * thumbnail was a new slide, mounted and fitted again: a sermon's two hundred
 * of them for one word changed in one. A slide the same in all but its ids is
 * now the object already on screen, and only the slides that changed draw.
 */
import type { Slide } from '@shared/types'

/** A slide's content, without the ids a new split gives it. */
const content = (slide: Slide): string => JSON.stringify(slide, (key, value: unknown) => (key === 'id' ? undefined : value))

/**
 * `next`, with each slide that matches one in `drawn` in all but its ids
 * replaced by that one, wherever it was: a slide put in above keeps the rest.
 * Each drawn slide stands in once at most, so no two come out the same object.
 * `drawn` itself comes back when nothing changed.
 */
export const keepDrawn = (drawn: readonly Slide[], next: readonly Slide[]): Slide[] => {
  if (drawn.length === 0) return next as Slide[]
  const spare = new Map<string, Slide[]>()
  for (const slide of drawn) {
    const key = content(slide)
    const same = spare.get(key)
    if (same) same.push(slide)
    else spare.set(key, [slide])
  }
  let unchanged = drawn.length === next.length
  const out = next.map((slide, i) => {
    const kept = spare.get(content(slide))?.shift() ?? slide
    if (kept !== drawn[i]) unchanged = false
    return kept
  })
  return unchanged ? (drawn as Slide[]) : out
}
