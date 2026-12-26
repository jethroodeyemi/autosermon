/**
 * The categories themes are filed in.
 *
 * A church with a few dozen themes (one a series, a Christmas set, the
 * livestream's lower thirds, the verses beside the camera) could find them
 * only in one long list. So themes are filed in categories the church makes,
 * names and deletes, and every theme menu lists the categories first and the
 * themes in each beneath them, as ProPresenter's theme menus do.
 *
 * Two ship and stay: System, which the themes that come with the app are in,
 * and My themes, where a new theme goes. Scripture and AI notes ship too, for
 * the scripture and AI notes themes (once layouts of their own); they are the
 * church's to rename or delete like any it makes. A theme whose category is
 * deleted is filed where it started: System for one that ships, My themes for
 * any other. Deleting a category never deletes a theme.
 *
 * Pure: both processes read it, and the tests.
 */
import { tr } from './i18n'
import type { Id, Theme, ThemeCategory } from './types'

/** Where the themes that ship are, unless filed elsewhere. */
export const SYSTEM_CATEGORY_ID = 'category-system'
/** Where a new theme goes, and any theme of the church's whose category is gone. */
export const MY_THEMES_CATEGORY_ID = 'category-mine'
/** The scripture themes that ship, and the layouts a library had before 1.0.14. */
export const SCRIPTURE_CATEGORY_ID = 'category-scripture'
/** The AI notes themes that ship, and the notes layouts of before. */
export const NOTES_CATEGORY_ID = 'category-notes'

/** The longest category name kept. */
export const CATEGORY_NAME_MAX = 60

/** The categories that ship, in the order a new library lists them. */
export const builtInCategories = (now = Date.now()): ThemeCategory[] => [
  { id: SYSTEM_CATEGORY_ID, name: tr('System'), system: true, createdAt: now, updatedAt: now },
  { id: MY_THEMES_CATEGORY_ID, name: tr('My themes'), system: true, createdAt: now, updatedAt: now },
  { id: SCRIPTURE_CATEGORY_ID, name: tr('Scripture'), createdAt: now, updatedAt: now },
  { id: NOTES_CATEGORY_ID, name: tr('AI notes'), createdAt: now, updatedAt: now }
]

/** The two that cannot go: every theme falls back to one of them. */
export const isFixedCategory = (id: Id): boolean => id === SYSTEM_CATEGORY_ID || id === MY_THEMES_CATEGORY_ID

/** Where a theme falls back to with no category of its own: System for one that ships, My themes for the church's. */
export const homeCategory = (theme: Pick<Theme, 'system'>): Id => (theme.system ? SYSTEM_CATEGORY_ID : MY_THEMES_CATEGORY_ID)

/** The category a theme is in: its own while it exists, else its home. */
export const categoryOf = (theme: Pick<Theme, 'system' | 'categoryId'>, categories: readonly Pick<ThemeCategory, 'id'>[]): Id => {
  const own = theme.categoryId
  if (own && categories.some((c) => c.id === own)) return own
  return homeCategory(theme)
}

/**
 * The categories, each with its themes, in the categories' order and the
 * themes' own. A category the library does not list (System or My themes in
 * a library read before they were stored) is listed all the same when a
 * theme is in it, so no theme is ever out of reach.
 */
export const themesByCategory = <T extends Pick<Theme, 'id' | 'system' | 'categoryId'>>(
  themes: readonly T[],
  categories: readonly ThemeCategory[]
): Array<{ category: ThemeCategory; themes: T[] }> => {
  const listed = withFixed(categories)
  const groups = new Map<Id, T[]>(listed.map((c) => [c.id, []]))
  for (const theme of themes) groups.get(categoryOf(theme, listed))?.push(theme)
  return listed.map((category) => ({ category, themes: groups.get(category.id) ?? [] }))
}

/** The categories with System and My themes among them, as they ship, when a list lacks either. */
export const withFixed = (categories: readonly ThemeCategory[]): ThemeCategory[] => {
  const out = [...categories]
  const shipped = builtInCategories(0)
  for (const fixed of shipped.filter((c) => isFixedCategory(c.id))) {
    if (!out.some((c) => c.id === fixed.id)) out.splice(fixed.id === SYSTEM_CATEGORY_ID ? 0 : Math.min(1, out.length), 0, fixed)
  }
  return out
}

/** A name as a category keeps it: spaces folded, trimmed, capped. */
export const cleanCategoryName = (raw: unknown): string =>
  typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, CATEGORY_NAME_MAX) : ''

/** A name not yet taken among the categories: "Christmas", then "Christmas 2". */
export const freeCategoryName = (categories: readonly Pick<ThemeCategory, 'name'>[], wanted: string): string => {
  const base = cleanCategoryName(wanted) || tr('New category')
  const taken = new Set(categories.map((c) => c.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}
