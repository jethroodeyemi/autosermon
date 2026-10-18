/**
 * What the browser display needs to paint as the screen it mirrors does.
 *
 * The app's own screens restyle a slide with the screen's theme as they paint
 * it, and draw verses and notes in the regions of the screen's looks
 * (ProgramView.tsx). The browser display used to paint the slide as designed
 * and verses in a fixed full-screen box, so a page pointed at the Livestream
 * screen, an OBS browser source say, showed full-screen slides and verses
 * where the stream had a lower third. This is the same transform, made here
 * so the page only has to draw the result.
 *
 * It travels in the frame's `display`, never in `state`: the program channel
 * also feeds other desks, and a desk that kept a themed copy as its slide
 * would show it themed again on its own screens.
 */
import type { DisplayLayout, ProgramContent, Slide, Theme } from '../../../shared/types'
import { isThemeLayer } from '../../../shared/theming'
import { themedLayers } from '../../../shared/text-slots'

/** A slide in a screen's theme, as renderer/src/lib/theme.ts applyThemeToSlide makes it. */
export const themedSlide = (slide: Slide, theme: Theme | null | undefined): Slide => {
  if (!theme) return slide
  return {
    ...slide,
    background: { ...theme.background },
    // An item theme's own logos give way to the screen's, and each text box takes the theme box it matches.
    layers: themedLayers(
      slide.layers.filter((l) => !isThemeLayer(l)),
      theme.layers,
      theme
    )
  }
}

/** The parts of a look the page draws a verse or a note with; the name and preset are the editor's. */
export type DisplayLook = Pick<
  DisplayLayout,
  'id' | 'background' | 'regions' | 'showTranslationName' | 'showVerseNumber' | 'verseNumberStyle' | 'showNoteType'
>

export const lookOf = (layout: DisplayLayout | undefined): DisplayLook | null =>
  layout
    ? {
        id: layout.id,
        background: layout.background,
        regions: layout.regions,
        showTranslationName: layout.showTranslationName,
        showVerseNumber: layout.showVerseNumber,
        verseNumberStyle: layout.verseNumberStyle,
        showNoteType: layout.showNoteType
      }
    : null

/**
 * The slide up in the mirrored screen's theme, and which slide it is, so the
 * page never paints one slide's themed copy over another. Nothing when what
 * is up is not a slide or the screen has no theme: the page paints the slide
 * as it is.
 */
export const themedForDisplay = (
  content: ProgramContent | null | undefined,
  theme: Theme | null | undefined
): { slide: Slide; slideFor: string } | null => {
  if (!theme || content?.type !== 'slide' || !content.slide) return null
  return { slide: themedSlide(content.slide, theme), slideFor: `${content.itemId}:${content.slide.id}` }
}
