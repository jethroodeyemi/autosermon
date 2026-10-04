/**
 * An item's theme, written onto its slides.
 *
 * Both processes need it: the renderer when the operator picks a theme or
 * makes a slide, and main when a file with no design of its own (a lyrics
 * file, a song sheet, a text file) is imported and takes the default theme.
 * One implementation, so a theme looks the same however the item was made.
 *
 * The output's paint-time transform (a screen's own theme) is different and
 * lives in the renderer; see `applyThemeToSlide` in lib/theme.
 */
import type { Id, Layer, ServiceItem, Slide, Theme } from './types'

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

/** The slide's main body of text: the first text layer, as the editor treats it. */
export const primaryTextId = (slide: Slide): string | null =>
  slide.layers.find((l) => l.kind === 'text')?.id ?? null

/**
 * An item's slide as a theme makes it.
 *
 * Everything the theme card promises: the background, the text style, where
 * the words sit, and the theme's own layers on top. The layers used to be left
 * off, so a logo shown as "added to every slide" was added to none.
 */
/**
 * What a theme says about its words beyond their style: their opacity, turn
 * and entrance, each only when the theme sets it (absent leaves the slide's).
 * For the first text box, as the theme's place for the words is.
 */
export const themeWords = (theme: Theme): Partial<Pick<Layer, 'opacity' | 'rotation' | 'entrance'>> => ({
  ...(typeof theme.textOpacity === 'number' ? { opacity: theme.textOpacity } : {}),
  ...(typeof theme.textRotation === 'number' ? { rotation: theme.textRotation } : {}),
  ...(theme.textEntrance ? { entrance: theme.textEntrance } : {})
})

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
              /*
               * Only the first text box moves. A theme that says "lower third"
               * means the words of the slide, not a caption or a reference in
               * the corner, which would otherwise be stacked on top of them.
               */
              rect: theme.textRect && l.id === primary ? { ...theme.textRect } : l.rect,
              ...(l.id === primary ? themeWords(theme) : {})
            }
          : l
      ),
      ...theme.layers.map((l) => ({ ...l, id: `${THEME_LAYER}${theme.id}:${l.id}` }) as Layer)
    ]
  }
}

/**
 * Slides made for an item, in the item's theme.
 *
 * A new slide belongs to the item it is made in, so it looks like the rest of
 * it: the "New slide" tile used to cycle through preset backgrounds, and three
 * new slides in a gold-themed item came out gold, grey and blue. Without a
 * theme the slides are left as they were made. Copies are not "made": a
 * duplicated slide, or a copied one pasted, keeps its own look and never
 * comes through here.
 */
export const themeNewSlides = (slides: Slide[], theme: Theme | null | undefined): Slide[] =>
  theme ? slides.map((slide) => themeItemSlide(slide, theme)) : slides

/** The theme an item wears, when it still exists. */
export const themeById = (themes: readonly Theme[], id: Id | null | undefined): Theme | null =>
  (id ? themes.find((t) => t.id === id) : undefined) ?? null

/** An item with a theme applied: recorded on it, and written onto every slide. */
export const themedItem = (item: ServiceItem, theme: Theme): ServiceItem => ({
  ...item,
  themeId: theme.id,
  slides: item.slides.map((slide) => themeItemSlide(slide, theme))
})

/**
 * Structural equality that ignores key order and absent-versus-undefined.
 *
 * A slide read back from disk has been through the main process's coercion,
 * which rebuilds its objects field by field, so the same style can arrive
 * with its keys in another order.
 */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)])
  for (const key of keys) if (!same(ra[key], rb[key])) return false
  return true
}

/** Whether a slide looks the way `themeItemSlide` would have left it. */
const wears = (slide: Slide, theme: Theme): boolean => {
  if (!same(slide.background, theme.background)) return false
  const primary = slide.layers.find((l) => l.kind === 'text')
  if (!primary || primary.kind !== 'text') return false
  if (!same(primary.style, theme.textStyle)) return false
  return !theme.textRect || same(primary.rect, theme.textRect)
}

/**
 * The theme a slide is wearing, when that can be told.
 *
 * A theme with layers says so itself: its stamped layers carry its id. One
 * without leaves only its look, so the slide is compared with each such
 * theme's background, text style and text position. Two themes can look
 * identical (a duplicate looks like its original until it is changed); then
 * `prefer` — the item's own theme — settles it if it is one of them, and
 * otherwise nothing is claimed rather than guessing.
 */
export const slideThemeId = (slide: Slide, themes: readonly Theme[], prefer?: Id | null): Id | null => {
  const stamped = slide.layers.filter(isThemeLayer).map((l) => l.id.slice(THEME_LAYER.length))
  const matching = stamped.length
    ? themes.filter((t) => stamped.some((id) => id.startsWith(`${t.id}:`)))
    : themes.filter((t) => t.layers.length === 0 && wears(slide, t))
  // Words sitting exactly where a theme puts them say more than a theme that leaves them anywhere.
  const placed = matching.filter((t) => t.textRect)
  const candidates = placed.length ? placed : matching
  if (prefer && candidates.some((t) => t.id === prefer)) return prefer
  return candidates.length === 1 ? candidates[0].id : null
}
