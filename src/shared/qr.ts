/**
 * A QR code layer's squares, as one SVG path: what the screens, the browser
 * display and exported slides all draw, so a phone reads the same code from
 * each.
 *
 * Medium error correction: a code on a stream is scaled, compressed and
 * keyed, and still has to read. Each row's dark squares are joined into
 * runs, so a long link is a few hundred rectangles rather than thousands.
 */
import { encode } from 'uqr'

/** The longest text a code is made for: a long link is well under it, and past it the squares get too small to read off a screen. */
export const QR_TEXT_MAX = 600

export interface QrDrawing {
  /** Squares across, the clear margin included. */
  size: number
  /** The dark squares, in square units. */
  path: string
}

const cache = new Map<string, QrDrawing>()

/** The code for `text`, with `margin` clear squares round it; null when there is nothing to encode. */
export function qrDrawing(text: string, margin = 1): QrDrawing | null {
  const words = text.trim().slice(0, QR_TEXT_MAX)
  if (!words) return null
  const border = Math.max(0, Math.min(8, Math.round(margin)))
  const key = `${border}\u0000${words}`
  const hit = cache.get(key)
  if (hit) return hit
  let data: boolean[][]
  try {
    data = encode(words, { ecc: 'M', border }).data
  } catch {
    return null
  }
  let path = ''
  data.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (!row[x]) {
        x++
        continue
      }
      let end = x
      while (end < row.length && row[end]) end++
      path += `M${x} ${y}h${end - x}v1h${x - end}z`
      x = end
    }
  })
  const drawing = { size: data.length, path }
  if (cache.size > 64) cache.clear()
  cache.set(key, drawing)
  return drawing
}

/** The code as a standalone SVG, for exports and the browser display. */
export function qrSvg(text: string, color: string, background: string | null, margin = 1): string {
  const qr = qrDrawing(text, margin)
  if (!qr) return ''
  const esc = (v: string): string => v.replace(/[^#(),.%\w\s-]/g, '')
  const bg = background ? `<rect width="${qr.size}" height="${qr.size}" fill="${esc(background)}"/>` : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" width="100%" height="100%" ` +
    `preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges">${bg}<path d="${qr.path}" fill="${esc(color)}"/></svg>`
  )
}
