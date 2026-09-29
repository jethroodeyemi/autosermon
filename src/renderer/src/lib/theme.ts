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

/**
 * Layers a theme stamped onto an item's slides carry this in their id.
 *
 * Applying a theme to an item writes its logos and lower thirds onto every
 * slide, and the id is what says whose they are: applying the theme again, or
 * another one, takes the old ones off instead of stacking a second logo.
 */
const THEME_LAYER = 'theme-layer:'

export const isThemeLayer = (layer: Layer): boolean => layer.id.startsWith(THEME_LAYER)

/**
 * The id a layer gets in a copied slide: a fresh one, except a theme's
 * stamped layer, which keeps its own so the next theme still finds it.
 */
export const copiedLayerId = (layer: Layer, fresh: () => string): string =>
  isThemeLayer(layer) ? layer.id : fresh()

/**
 * An item's slide as a theme makes it, for `applyTheme` to write back.
 *
 * Everything the theme card promises: the background, the text style, where
 * the words sit, and the theme's own layers on top. The layers used to be left
 * off, so a logo shown as "added to every slide" was added to none.
 */
export function themeItemSlide(slide: Slide, theme: Theme): Slide {
  const own = slide.layers.filter((l) => !isThemeLayer(l))
  const primary = own.find((l) => l.kind === 'text')?.id ?? null
  return {
    ...slide,
    background: { ...theme.background },
    layers: [
      ...own.map((l) =>
        l.kind === 'text'
          ? {
              ...l,
              style: { ...theme.textStyle },
              // Only the first text box moves; see applyThemeToSlide.
              rect: theme.textRect && l.id === primary ? { ...theme.textRect } : l.rect
            }
          : l
      ),
      ...theme.layers.map((l) => ({ ...l, id: `${THEME_LAYER}${theme.id}:${l.id}` }) as Layer)
    ]
  }
}

export function applyThemeToSlide(slide: Slide, theme: Theme | null | undefined): Slide {
  if (!theme) return slide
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

/** The slide's main body of text: the first text layer, as the editor treats it. */
const primaryTextId = (slide: Slide): string | null =>
  slide.layers.find((l) => l.kind === 'text')?.id ?? null
