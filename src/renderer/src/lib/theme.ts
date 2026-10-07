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
import { isThemeLayer } from '@shared/theming'
import { themedLayers } from '@shared/text-slots'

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

export function applyThemeToSlide(slide: Slide, theme: Theme | null | undefined): Slide {
  if (!theme) return slide
  const layers: Layer[] = [
    /*
     * An item theme's own logos give way to the screen's. The screen's theme
     * restyles the slide for that screen, and two logos is nobody's design.
     */
    /*
     * Each text box styled and placed by the theme box it matches, by name or
     * by what its name says it is (shared/text-slots.ts). A theme that says
     * "lower third" places one box in it, never every text layer on top of
     * each other.
     */
    // Logos and lower thirds the theme carries lie under the slide's content unless the theme puts them in front (Theme.stack).
    ...themedLayers(
      slide.layers.filter((l) => !isThemeLayer(l)),
      theme.layers,
      theme
    )
  ]
  return { ...slide, background: { ...theme.background }, layers }
}
