/**
 * The fill behind a slide's text box, at the box's opacity.
 *
 * "Box opacity" in the Text inspector is the fill's. It used to be set as the
 * opacity of the whole box, so ticking "Text box background" faded the words
 * to 72% along with it. The fill's own alpha is multiplied by it instead, and
 * the words are left alone. One function for every renderer (the slide view,
 * scrolling text, the timer, the PNG export), so they cannot disagree.
 */

interface BoxFillStyle {
  boxBackground: string | null
  boxOpacity: number
}

const round = (n: number, places = 3): number => {
  const k = 10 ** places
  return Math.round(n * k) / k
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

/** A CSS number or percentage as a fraction of `whole`. */
const part = (token: string, whole: number): number | null => {
  const t = token.trim()
  if (t === '') return null
  if (t.endsWith('%')) {
    const n = Number(t.slice(0, -1))
    return Number.isFinite(n) ? (n / 100) * whole : null
  }
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** A colour function's arguments: `a, b, c, d` or `a b c / d`. */
const args = (inner: string): string[] => inner.split(/[\s,/]+/).filter(Boolean)

/** `color` with its alpha multiplied by `factor` (0 to 1), as a CSS colour. */
export const scaleAlpha = (color: string, factor: number): string => {
  const f = clamp01(factor)
  const v = color.trim()

  const hex = v.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i)
  if (hex) {
    let h = hex[1]
    if (h.length <= 4) h = h.split('').map((c) => c + c).join('')
    const r = parseInt(h.slice(0, 2), 16)
    const g = parseInt(h.slice(2, 4), 16)
    const b = parseInt(h.slice(4, 6), 16)
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    return `rgba(${r},${g},${b},${round(a * f)})`
  }

  const rgb = v.match(/^rgba?\(([^)]*)\)$/i)
  if (rgb) {
    const p = args(rgb[1])
    if (p.length >= 3) {
      const c = [part(p[0], 255), part(p[1], 255), part(p[2], 255)]
      const a = p.length >= 4 ? part(p[3], 1) : 1
      if (c.every((n) => n !== null) && a !== null) {
        return `rgba(${c.map((n) => Math.round(Math.min(255, Math.max(0, n as number)))).join(',')},${round(clamp01(a) * f)})`
      }
    }
  }

  const hsl = v.match(/^hsla?\(([^)]*)\)$/i)
  if (hsl) {
    const p = args(hsl[1])
    if (p.length >= 3) {
      const a = p.length >= 4 ? part(p[3], 1) : 1
      if (a !== null) return `hsla(${p[0]},${p[1]},${p[2]},${round(clamp01(a) * f)})`
    }
  }

  if (/^transparent$/i.test(v)) return 'transparent'
  // A name, or a colour function this does not take apart: the browser mixes it.
  return `color-mix(in srgb, ${v} ${round(f * 100, 1)}%, transparent)`
}

/**
 * The fill a text box paints: its Text box background at its Box opacity, or
 * undefined when it has none. At 100% the colour is left exactly as written.
 */
export const boxFill = (st: BoxFillStyle): string | undefined => {
  if (!st.boxBackground) return undefined
  const opacity = Number.isFinite(st.boxOpacity) ? clamp01(st.boxOpacity / 100) : 1
  return opacity >= 1 ? st.boxBackground : scaleAlpha(st.boxBackground, opacity)
}
