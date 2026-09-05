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
 * theme looks the same wherever it is applied.
 */
import type { Layer, Slide, Theme } from '@shared/types'

export function applyThemeToSlide(slide: Slide, theme: Theme | null | undefined): Slide {
  if (!theme) return slide
  const layers: Layer[] = [
    ...slide.layers.map((l) => (l.kind === 'text' ? { ...l, style: { ...theme.textStyle } } : l)),
    // Logos and lower thirds the theme carries sit above the slide's own.
    ...theme.layers
  ]
  return { ...slide, background: { ...theme.background }, layers }
}
