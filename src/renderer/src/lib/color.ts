/**
 * Colours as the editors' fields type and show them.
 */

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/** Keywords a colour property takes that are not a colour of their own. */
const NOT_A_COLOUR = /^(inherit|initial|unset|revert|revert-layer|currentcolor)$/i

/**
 * Whether typed text is a whole colour yet: a hex of 3, 4, 6 or 8 digits, or
 * anything else the browser takes as a colour (a name, rgb(), hsl()). A half
 * typed "#" or "#12" is not, so it is never written into a slide.
 */
export const isColorText = (text: string): boolean => {
  const v = text.trim()
  if (!v || NOT_A_COLOUR.test(v)) return false
  if (HEX.test(v)) return true
  if (v.startsWith('#')) return false
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS.supports('color', v) : false
}

/**
 * The #rrggbb a native colour picker can show for a colour: a short hex
 * written out, an alpha dropped, rgb() and rgba() converted. A picker given
 * anything else shows black, which is how a translucent white fill came to
 * look black in the inspector.
 */
export const swatchHex = (color: string | null | undefined, fallback = '#000000'): string => {
  if (!color) return fallback
  const v = color.trim()
  const long = v.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i)
  if (long) return `#${long[1].toLowerCase()}`
  const short = v.match(/^#([0-9a-f]{3})[0-9a-f]?$/i)
  if (short) {
    return `#${short[1]
      .split('')
      .map((c) => c + c)
      .join('')
      .toLowerCase()}`
  }
  const rgb = v.match(/^rgba?\(([^)]+)\)$/i)
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3)
    if (parts.length < 3) return fallback
    const channels = parts.map((p) => {
      const n = p.endsWith('%') ? (Number(p.slice(0, -1)) / 100) * 255 : Number(p)
      return clamp(Math.round(Number.isFinite(n) ? n : 0), 0, 255)
    })
    return `#${channels.map((n) => n.toString(16).padStart(2, '0')).join('')}`
  }
  return fallback
}
