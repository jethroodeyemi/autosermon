/**
 * A colour typed by hand: "#3b82f6", "3B82F6" or "#38f".
 *
 * Settings → Songs & lyrics saved every key typed in a colour box, so a
 * half-typed "#3b8" was stored as the group's colour, and the colour picker
 * beside it showed black for it. The page and the settings store both ask here,
 * so what one accepts the other keeps.
 *
 * Returns "#rrggbb" in lower case, or null when the text is not a colour.
 */
export function normaliseHex(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
  if (!m) return null
  const digits = m[1].toLowerCase()
  return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`
}
