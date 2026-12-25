/**
 * What the browser display needs to paint as the screen it mirrors does.
 *
 * The app's own screens restyle a slide with the screen's theme as they paint
 * it, and set verses and AI notes in the themes the screen's look names, in
 * the boxes it maps them to (ProgramView.tsx). The browser display used to
 * paint the slide as designed and verses in a fixed full-screen box, so a page
 * pointed at the Livestream screen, an OBS browser source say, showed
 * full-screen slides and verses where the stream had a lower third. This is
 * the same transform, made here so the page only has to draw the result.
 *
 * It travels in the frame's `display`, never in `state`: the program channel
 * also feeds other desks, and a desk that kept a themed copy as its slide
 * would show it themed again on its own screens.
 */
import type { NoteBoxes, OverlayTransition, ProgramContent, ProgramState, Slide, SlideCanvas, Theme, VerseBoxes, VerseFormat } from '../../../shared/types'
import { overlayMotion, overlayStyle, transitionMs } from '../../../shared/overlay-transition'
import { slideInTheme } from '../../../shared/slide-box'
import { themeSlots } from '../../../shared/text-slots'
import { noteSlide, verseSlide } from '../../../shared/verse-slide'

/** A slide in a screen's theme, as the app's own screens paint it (renderer/src/lib/theme.ts applyThemeToSlide). */
export const themedSlide = (slide: Slide, theme: Theme | null | undefined, screen?: SlideCanvas | null): Slide =>
  theme ? slideInTheme(slide, theme, screen) : slide

/** The themes the mirrored screen sets verses and AI notes in, with the boxes its look maps them to. */
export interface DisplayWords {
  scripture?: { theme: Theme; boxes?: VerseBoxes | null; format?: VerseFormat }
  notes?: { theme: Theme; boxes?: NoteBoxes | null }
}

/** Which slide, verse or note a themed copy is of: the page paints it over that one only. */
export const contentKeyOf = (content: ProgramContent | null | undefined): string | null => {
  if (content?.type === 'slide') return content.slide ? `${content.itemId}:${content.slide.id}` : null
  if (content?.type === 'scripture') return `scripture:${content.ref}|${content.translation}`
  if (content?.type === 'note') return `note:${content.note.id}`
  return null
}

/**
 * What is up as the mirrored screen paints it, and which slide, verse or note
 * it is, so the page never paints one's themed copy over another: a slide in
 * the screen's theme, a verse or an AI note set in the theme the screen sets
 * them in (shared/verse-slide.ts). Nothing when what is up is a slide on a
 * screen with no theme, or a message: the page paints it as it is.
 */
export const themedForDisplay = (
  content: ProgramContent | null | undefined,
  theme: Theme | null | undefined,
  words: DisplayWords = {},
  screen?: SlideCanvas | null
): { slide: Slide; slideFor: string } | null => {
  const slideFor = contentKeyOf(content)
  if (!slideFor) return null
  if (content?.type === 'slide') return theme && content.slide ? { slide: themedSlide(content.slide, theme, screen), slideFor } : null
  if (content?.type === 'scripture' && words.scripture) {
    const { theme: set, boxes, format } = words.scripture
    return { slide: themedSlide(verseSlide(content, set, { boxes, format }), set), slideFor }
  }
  if (content?.type === 'note' && words.notes) {
    const { theme: set, boxes } = words.notes
    return { slide: themedSlide(noteSlide(content.note, set, boxes), set), slideFor }
  }
  return null
}

/** How the page brings a prop or a message up and takes it away: what to set on its element each way, and how long it takes. */
export interface OverlayMoves {
  up: string
  away: string
  ms: number
}

/**
 * How each prop and message that is up came up and will go, by its id and
 * when it went up. The page fades one whose layers move by themselves: it
 * draws their entrances, not their exits.
 */
export const overlayMoves = (state: ProgramState | null | undefined): Record<string, OverlayMoves> => {
  const moves: Record<string, OverlayMoves> = {}
  const add = (entries: ReadonlyArray<{ id: string; at: number; slide: Slide }> | undefined, chosen: OverlayTransition | undefined): void => {
    for (const { id, at, slide } of entries ?? []) {
      if (!chosen) continue
      const t: OverlayTransition = chosen.kind !== 'none' && overlayMotion(slide).own ? { ...chosen, kind: 'fade' } : chosen
      moves[`${id}:${at}`] = { up: overlayStyle(t, slide, false), away: overlayStyle(t, slide, true), ms: transitionMs(t) }
    }
  }
  add(state?.props, state?.propsTransition)
  add(state?.messages, state?.messagesTransition)
  return moves
}

/**
 * Whether a verse or a note fades in as it changes on the page: its words do
 * on the screens when the box they go in cross-fades new words (the theme
 * editor's Animations › New words). The page cross-fades the whole picture.
 */
export const wordsFade = (theme: Theme, slotId: string): boolean => {
  const slot = themeSlots(theme).find((s) => s.id === slotId)
  const change = slot?.motion?.change
  return change === 'fade' || change === 'again'
}
