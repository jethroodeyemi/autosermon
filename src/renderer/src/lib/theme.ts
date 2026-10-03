/**
 * Applying a theme to a slide, without changing the slide.
 *
 * The library's `applyTheme` rewrites an item on disk: the operator picks a
 * theme and the slides are saved that way. An output theme is the opposite —
 * the same slide has to reach the main projector in the church's own look and
 * the foyer television in a lighter one, so the transform runs at paint time
 * and nothing is written back.
 *
 * It matches what the theme editor and the theme preview already produce, so a
 * theme looks the same wherever it is applied. The item side — writing a theme
 * onto an item's slides — is shared with the main process and lives in
 * @shared/theming; it is re-exported here for the renderer.
 */
import type { Layer, Slide, Theme } from '@shared/types'
import { isThemeLayer, primaryTextId } from '@shared/theming'

export {
  copiedLayerId,
  isThemeLayer,
  slideThemeId,
  themeById,
  themedItem,
  themeItemSlide,
  themeNewSlides
} from '@shared/theming'

/**
 * Whether a slide carries its own picture or video: a presentation's slide,
 * designed as a whole, rather than words for a screen to set in its own look.
 *
 * A screen's theme is for words. On a Mac with the sample screens, a sermon
 * presentation reached the main screen and the laptop's display and not the
 * Livestream or Audience screens: their themes replaced each slide's picture
 * with the theme's own background, which is none, and set its words as a lower
 * third, so only the media behind it showed. ProPresenter does the same: a
 * screen's theme restyles the words, and a presentation's pictures, which it
 * plays as media, are left as they are.
 */
export const slideHasPicture = (slide: Slide): boolean =>
  slide.background.type === 'image' ||
  slide.background.type === 'video' ||
  slide.layers.some((l) => !isThemeLayer(l) && (l.kind === 'image' || l.kind === 'video'))

export function applyThemeToSlide(slide: Slide, theme: Theme | null | undefined): Slide {
  if (!theme) return slide
  // A designed slide goes to every screen as it was made (see slideHasPicture).
  if (slideHasPicture(slide)) return slide
  const layers: Layer[] = [
    /*
     * An item theme's own logos give way to the screen's. The screen's theme
     * restyles the slide for that screen, and two logos is nobody's design.
     */
    ...slide.layers.filter((l) => !isThemeLayer(l)).map((l) =>
      l.kind === 'text'
        ? {
            ...l,
            style: { ...theme.textStyle },
            /*
             * Only the first text box moves.
             *
             * A theme that says "lower third" means the words of the slide, not
             * every text layer on it — a slide carrying its own caption or a
             * reference in the corner would have them all stacked in the same
             * band, on top of each other.
             */
            rect: theme.textRect && l.id === primaryTextId(slide) ? { ...theme.textRect } : l.rect
          }
        : l
    ),
    // Logos and lower thirds the theme carries sit above the slide's own.
    ...theme.layers
  ]
  return { ...slide, background: { ...theme.background }, layers }
}
