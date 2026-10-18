/**
 * What is actually on the screen right now.
 *
 * Green means "the congregation is reading this". Every panel used to decide
 * that for itself from something nearby but not the same: the chapter browser
 * highlighted the row the cursor was on, the slide grid highlighted whatever
 * this window last sent. Both kept their green after Clear, after the output
 * was switched off, and after a blackout — telling the operator something was
 * up when the wall was empty.
 *
 * These read the program instead, so the answer is right however the content
 * got there and however it left: a click here, Auto live, a hotkey, the LAN
 * API, or another window entirely.
 */
import type { ProgramContent, ProgramState, Slide } from '@shared/types'

/** The content the audience can see, or null when they can see nothing. */
export const onScreen = (program: ProgramState): ProgramContent | null =>
  program.live && !program.blackout ? program.content : null

/** True when this reference is part of the scripture currently showing. */
export const verseIsLive = (program: ProgramState, ref: string): boolean => {
  const content = onScreen(program)
  if (content?.type !== 'scripture') return false
  return content.ref === ref || content.verses.some((v) => v.ref === ref)
}

/**
 * Where a slide up on the program is among the item's `slides`. With an
 * arrangement, the remote, a spoken "next slide" and a request from the room
 * send its place in the arrangement, which is not its place in the slides; so
 * the slide is found by its id. Without `slides`, the program's index as sent.
 */
export const slideIndexIn = (
  content: Extract<ProgramContent, { type: 'slide' }>,
  slides?: readonly Pick<Slide, 'id'>[]
): number | null => {
  if (!slides || slides[content.slideIndex]?.id === content.slide.id) return content.slideIndex
  const at = slides.findIndex((s) => s.id === content.slide.id)
  return at >= 0 ? at : null
}

/** The slide of `itemId` that is showing, or null when none of it is. Pass the item's slides to find it by id. */
export const liveSlideIndex = (
  program: ProgramState,
  itemId: string | null,
  slides?: readonly Pick<Slide, 'id'>[]
): number | null => {
  const content = onScreen(program)
  if (content?.type !== 'slide' || !itemId || content.itemId !== itemId) return null
  return slideIndexIn(content, slides)
}

/**
 * The slide of `itemId` the program holds, whether or not anyone can see it.
 *
 * Not green: that still means the wall. But with the output switched off the
 * grid showed no mark at all, and on 27 Sep an operator projecting a slide
 * could not find it in the grid. This is the one the output would show.
 */
export const programSlideIndex = (
  program: ProgramState,
  itemId: string | null,
  slides?: readonly Pick<Slide, 'id'>[]
): number | null => {
  const content = program.content
  if (content?.type !== 'slide' || !itemId || content.itemId !== itemId) return null
  return slideIndexIn(content, slides)
}
