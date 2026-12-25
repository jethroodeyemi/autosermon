/**
 * Luma and chroma keys: how much of each pixel shows, from how bright it is,
 * or from how close its colour is to the one keyed out.
 *
 * A camera is keyed on the graphics card (renderer/src/live/keyer.ts) with
 * the numbers from here. Anything the page draws itself (slides, a still) is
 * keyed by an SVG filter, whose one matrix does the same sum without the
 * spill and flare a camera needs taken out.
 *
 * Pure: the tests read it here.
 */
import type { ChromaLevels, LumaLevels } from './switcher'

/** BT.709, as HD video has it. */
const Y = [0.2126, 0.7152, 0.0722] as const
const CB = 1.8556
const CR = 1.5748

export const rgbOf = (hex: string): [number, number, number] => {
  const n = /^#[0-9a-f]{6}$/i.test(hex) ? parseInt(hex.slice(1), 16) : 0
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

const brightness = ([r, g, b]: readonly number[]): number => Y[0] * r + Y[1] * g + Y[2] * b
/** A colour without its brightness: how blue and how red it is. */
export const chromaOf = (rgb: readonly number[]): [number, number] => {
  const y = brightness(rgb)
  return [(rgb[2] - y) / CB, (rgb[0] - y) / CR]
}

export interface LumaKeyer {
  /** Brightness at which it starts to show, and how much more shows for each step brighter. */
  clip: number
  slope: number
  invert: boolean
}

export const lumaKeyer = (l: LumaLevels): LumaKeyer => ({ clip: l.clip, slope: 1 / Math.max(0.004, 1 - l.gain), invert: l.invert })

export interface ChromaKeyer {
  /** The colour keyed out, without its brightness, and its direction from grey. */
  key: [number, number]
  toward: [number, number]
  /** Everything within this of the key colour is gone, and `soft` further out all of it shows. */
  near: number
  soft: number
  /** How much of the key colour's cast is taken out of what stays. */
  spill: number
  /** The key colour's haze over the whole picture, as a part of it. */
  flare: number
  color: [number, number, number]
}

/**
 * The distances are parts of the key colour's own distance from grey, so a
 * dark green screen keys as a bright one does, and nothing grey (a white
 * shirt, a black jacket) is ever keyed out with it.
 */
export const chromaKeyer = (c: ChromaLevels): ChromaKeyer => {
  const color = rgbOf(c.color)
  const key = chromaOf(color)
  const strength = Math.max(0.02, Math.hypot(key[0], key[1]))
  return {
    key,
    toward: [key[0] / strength, key[1] / strength],
    near: strength * Math.max(0.02, 0.2 + 0.7 * c.background + 0.3 * (c.edge - 0.5)),
    soft: strength * (0.02 + 0.3 * (1 - c.foreground)),
    spill: c.spill,
    flare: 0.3 * c.flare,
    color
  }
}

const r = (n: number): number => Math.round(n * 10000) / 10000

/** How much shows, as the bottom row of an SVG colour matrix: so much for each of red, green and blue, and a constant. */
export const lumaRow = (l: LumaLevels): [number, number, number, number] => {
  const { clip, slope, invert } = lumaKeyer(l)
  const sign = invert ? -1 : 1
  return [r(sign * slope * Y[0]), r(sign * slope * Y[1]), r(sign * slope * Y[2]), r((invert ? 1 : 0) - sign * slope * clip)]
}

export const chromaRow = (c: ChromaLevels): [number, number, number, number] => {
  const { key, toward, near, soft } = chromaKeyer(c)
  // How far toward the key colour a pixel is: nothing for a grey one, all of the way for the colour itself.
  const light = toward[0] / CB + toward[1] / CR
  const along = [toward[1] / CR - light * Y[0], -light * Y[1], toward[0] / CB - light * Y[2]]
  const gone = Math.hypot(key[0], key[1]) - near
  return [r(-along[0] / soft), r(-along[1] / soft), r(-along[2] / soft), r(gone / soft)]
}

/** The four numbers in a whole matrix: the colours as they are, what shows from the row. */
export const matrixValues = (row: readonly [number, number, number, number]): string =>
  `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${row[0]} ${row[1]} ${row[2]} 0 ${row[3]}`
