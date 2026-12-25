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
import type { Slide, SlideCanvas, Theme } from '@shared/types'
import { slideInTheme } from '@shared/slide-box'

export {
  copiedLayerId,
  isThemeLayer,
  slideThemeId,
  themeById,
  themedItem,
  themeItemSlide,
  themeNewSlides,
  newSlideTheme
} from '@shared/theming'

/**
 * The slide as the screen's theme paints it (shared/slide-box.ts): the
 * theme's background; each text box styled and placed by the theme box it
 * matches, by name or by what its name says it is (shared/text-slots.ts), so
 * a theme that says "lower third" places one box there, never every text
 * layer on top of each other; the theme's logos and lower thirds under the
 * slide's content unless the theme puts them in front (Theme.stack); an item
 * theme's own logos giving way to the screen's, since two logos is nobody's
 * design; and in a theme with a slide box, the slide's own pictures and
 * videos scaled to fit in it. `screen` is the size of the screen it is for.
 */
export function applyThemeToSlide(slide: Slide, theme: Theme | null | undefined, screen?: SlideCanvas | null): Slide {
  return theme ? slideInTheme(slide, theme, screen) : slide
}
