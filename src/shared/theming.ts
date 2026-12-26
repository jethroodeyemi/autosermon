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
import { tr } from './i18n'
import type { Id, Layer, ServiceItem, Slide, Theme } from './types'
import { CANVAS, DEFAULT_TEXT_RECT, textSlide } from './defaults'
import { resizeTextRect, resizeTheme, sizeOf, withSize } from './sizes'
import { MAIN_SLOT_ID, mainName, matchSlots, themedLayers } from './text-slots'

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
 * A theme as it is applied to slides: its words where it puts them, or, for
 * a theme that names no place (Clean), where a new slide has them.
 *
 * Applying a theme to an item left the words wherever the slide had them when
 * the theme named no place, so Lower third and then Clean left a centred
 * slide's words in the bar's place at the bottom (user, 9 Dec 2026: "the
 * positioning should come from the theme"). A screen's theme, put on each
 * slide as it is drawn (lib/theme applyThemeToSlide), still leaves them be:
 * there it restyles every slide shown, whatever its layout.
 */
export const placingTheme = (theme: Theme): Theme =>
  theme.textRect ? theme : { ...theme, textRect: resizeTextRect(DEFAULT_TEXT_RECT, CANVAS, sizeOf(theme)) }

/**
 * An item's slide as a theme makes it.
 *
 * Everything the theme card promises: the background, each text box styled
 * and placed by the theme box it matches (shared/text-slots.ts), and the
 * theme's own layers on top. The layers used to be left off, so a logo shown
 * as "added to every slide" was added to none.
 *
 * The slide keeps its size, and a theme made for another is set for it.
 */
export function themeItemSlide(slide: Slide, applied: Theme): Slide {
  const theme = resizeTheme(placingTheme(applied), sizeOf(slide))
  const own = slide.layers.filter((l) => !isThemeLayer(l))
  // Its look is the theme's from here on, so the screens' themes set it as they do any other.
  const { ownLook: _own, ...rest } = slide
  return {
    ...rest,
    background: { ...theme.background },
    // The theme's layers under the slide's own, unless the theme puts one in front (Theme.stack).
    layers: themedLayers(
      own,
      theme.layers.map((l) => ({ ...l, id: `${THEME_LAYER}${theme.id}:${l.id}` }) as Layer),
      theme
    )
  }
}

/**
 * A theme shown on a slide of its own: its main words, and each of its named
 * text boxes with its sample words, as the theme makes them. What the theme
 * cards and pickers show, so a theme's title is seen as well as its words.
 */
export const themeSampleSlide = (theme: Theme): Slide => {
  const base = textSlide(theme.sampleText || tr('Sample text'))
  const boxes = (theme.textSlots ?? []).map((slot): Layer => ({
    ...(base.layers[0] as Layer & { kind: 'text' }),
    id: `sample:${slot.id}`,
    name: slot.name,
    text: slot.sampleText || slot.name
  }))
  const main = theme.textRemoved ? [] : base.layers.map((l) => ({ ...l, name: mainName(theme) }))
  return themeItemSlide(withSize({ ...base, layers: [...main, ...boxes] }, theme.size), theme)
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

/**
 * The theme a slide added to an item wears: the item's own, else the one new
 * items start in (Settings › Themes, the Default). An item made before a
 * default was chosen, or brought in from elsewhere, has none of its own, and
 * its new slides came out in a preset gradient with plain text, whatever the
 * church's default looked like.
 */
export const newSlideTheme = (
  itemThemeId: Id | null | undefined,
  defaultThemeId: Id | null | undefined,
  find: (id: Id) => Theme | null | undefined
): Theme | null => (itemThemeId ? find(itemThemeId) : null) ?? (defaultThemeId ? find(defaultThemeId) : null) ?? null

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
  // A size worked out twice, from one size to another, may round apart.
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.02
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)])
  for (const key of keys) if (!same(ra[key], rb[key])) return false
  return true
}

/** Whether a slide looks the way `themeItemSlide` would have left it: its main text box, as the theme's main box makes it. */
const wears = (slide: Slide, applied: Theme): boolean => {
  if (!same(slide.background, applied.background)) return false
  const theme = resizeTheme(placingTheme(applied), sizeOf(slide))
  const own = slide.layers.filter((l) => !isThemeLayer(l))
  const match = matchSlots(own, theme)
  const main = own.find((l) => match.get(l.id)?.place === true && match.get(l.id)?.slot.id === MAIN_SLOT_ID)
  if (!main || main.kind !== 'text') return false
  if (!same(main.style, theme.textStyle)) return false
  return same(main.rect, theme.textRect)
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
