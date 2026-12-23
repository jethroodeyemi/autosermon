/**
 * The fonts a text box can be set in, and how one is written as CSS.
 *
 * A text box takes any font by its name: one of the faces AutoSermon brings
 * with it, or one installed on the computer.
 */

/** The faces that come with AutoSermon, so every computer it runs on has them. */
export const BUNDLED_FONTS: readonly string[] = ['Geist', 'Inter', 'Anton', 'Playfair Display', 'Geist Mono']

/** CSS's own words for a kind of font, which are not names and are never quoted. */
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded'])

/**
 * A text box's font as a CSS font-family.
 *
 * The name is quoted. Bare, "Bauhaus 93" and "Modern No. 20" are not valid
 * CSS, the whole declaration was dropped and the words came up in the font of
 * whatever was around them. Older files can hold a list ("Inter, sans-serif"),
 * and each name in it is quoted by itself. Geist follows, for a computer that
 * lacks the font.
 */
export const fontCss = (family: string): string => {
  const names = String(family ?? '')
    .split(',')
    // eslint-disable-next-line no-control-regex
    .map((name) => name.replace(/["'\\\u0000-\u001f]/g, '').trim())
    .filter(Boolean)
    .map((name) => (GENERIC.has(name.toLowerCase()) ? name : `"${name}"`))
  if (names.length === 1 && names[0] === '"Geist Mono"') return `${names[0]}, monospace`
  return [...names, 'Geist', 'sans-serif'].join(', ')
}

export interface FontFace {
  family: string
  fullName: string
}

/** Widths and weights Windows takes at the end of a font's name: "Arial" and "Black" is asked for as "Arial Black". */
const STYLE_IN_NAME =
  /^(?:thin|extralight|ultralight|light|medium|semibold|demibold|extrabold|ultrabold|black|heavy|ultracondensed|extracondensed|condensed|narrow|semicondensed|semiexpanded|expanded|extraexpanded|ultraexpanded)$/i

/** Icon fonts with no letters in them, which come with Windows and Office: words set in one show in another font. */
const NO_LETTERS = new Set(['marlett', 'mt extra', 'ms outlook', 'segoe mdl2 assets', 'segoe fluent icons', 'hololens mdl2 assets'])

/**
 * The names to choose from among the faces a computer has, in order.
 *
 * One for each family. On Windows also the ones other apps list by
 * themselves though they belong to a family (Arial Black, Arial Narrow, Segoe
 * UI Light): a text box has no other way to ask for that weight or width.
 */
export const fontNames = (faces: readonly FontFace[], windows: boolean): string[] => {
  const names = new Set<string>()
  for (const { family, fullName } of faces) {
    const base = family.trim()
    // A leading dot is a font macOS keeps for itself, a leading @ one of Windows' sideways copies.
    if (!base || /^[.@]/.test(base) || NO_LETTERS.has(base.toLowerCase())) continue
    names.add(base)
    if (!windows || !fullName.startsWith(`${base} `)) continue
    const style = fullName
      .slice(base.length + 1)
      .replace(/(?:^|\s+)(?:regular|bold|italic|oblique)(?=(?:\s+(?:regular|bold|italic|oblique))*$)/gi, '')
      .trim()
    if (STYLE_IN_NAME.test(style) && !base.toLowerCase().endsWith(` ${style.toLowerCase()}`)) names.add(`${base} ${style}`)
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
}
