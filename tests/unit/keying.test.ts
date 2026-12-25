/** What a key lets through (shared/keying.ts), and a camera's levels as a filter (shared/inputs.ts). */
import { describe, expect, it } from 'vitest'
import { chromaKeyer, chromaOf, chromaRow, lumaKeyer, lumaRow, matrixValues, rgbOf } from '@shared/keying'
import { PLAIN_PICTURE, pictureFilter } from '@shared/inputs'
import { defaultKey, type ChromaLevels, type LumaLevels } from '@shared/switcher'

const shown = (row: readonly [number, number, number, number], hex: string): number => {
  const [r, g, b] = rgbOf(hex)
  return Math.min(1, Math.max(0, row[0] * r + row[1] * g + row[2] * b + row[3]))
}
/** As the camera's shader has it: how far the colour is from the key's, not only along it. */
const shot = (c: ChromaLevels, hex: string): number => {
  const { key, near, soft } = chromaKeyer(c)
  const [u, v] = chromaOf(rgbOf(hex))
  return Math.min(1, Math.max(0, (Math.hypot(u - key[0], v - key[1]) - near) / soft))
}

const chroma = (over: Partial<ChromaLevels> = {}): ChromaLevels => ({ ...defaultKey().chroma, ...over })
const luma = (over: Partial<LumaLevels> = {}): LumaLevels => ({ ...defaultKey().luma, ...over })

describe('a chroma key', () => {
  it('takes the screen out, as lit and in shadow, and leaves what stands in front of it', () => {
    for (const key of [chroma(), chroma({ color: '#0047bb' })]) {
      const row = chromaRow(key)
      expect(shown(row, key.color)).toBe(0)
      expect(shot(key, key.color)).toBe(0)
      // Skin, a white shirt, a black jacket, a grey wall, a red tie.
      for (const kept of ['#c68642', '#8d5524', '#ffdbac', '#ffffff', '#000000', '#808080', '#b00020']) {
        expect(shown(row, kept), `${kept} on ${key.color}`).toBe(1)
        expect(shot(key, kept), `${kept} on ${key.color}`).toBe(1)
      }
    }
    // The same green a third darker and a little brighter.
    expect(shot(chroma(), '#00762b')).toBe(0)
    expect(shot(chroma(), '#10c84f')).toBe(0)
  })

  it('keys a dark screen as it keys a bright one', () => {
    const dark = chroma({ color: '#0a4a20' })
    expect(shot(dark, '#0a4a20')).toBe(0)
    expect(shot(dark, '#808080')).toBe(1)
    expect(shot(dark, '#c68642')).toBe(1)
  })

  it('takes more with Background up, and less of an edge with Foreground up', () => {
    const near = (c: Partial<ChromaLevels>): number => chromaKeyer(chroma(c)).near
    expect(near({ background: 1 })).toBeGreaterThan(near({ background: 0.5 }))
    expect(near({ edge: 1 })).toBeGreaterThan(near({ edge: 0 }))
    expect(chromaKeyer(chroma({ foreground: 1 })).soft).toBeLessThan(chromaKeyer(chroma({ foreground: 0 })).soft)
    // However it is set, the colour itself is always gone.
    expect(shot(chroma({ background: 0, edge: 0, foreground: 1 }), '#00b140')).toBe(0)
  })
})

describe('a luma key', () => {
  it('shows what is brighter than its clip, and the rest with Invert', () => {
    const row = lumaRow(luma({ clip: 0.2, gain: 0.9 }))
    expect(shown(row, '#000000')).toBe(0)
    expect(shown(row, '#202020')).toBe(0)
    expect(shown(row, '#ffffff')).toBe(1)
    const back = lumaRow(luma({ clip: 0.2, gain: 0.9, invert: true }))
    expect(shown(back, '#000000')).toBe(1)
    expect(shown(back, '#ffffff')).toBe(0)
  })

  it('cuts harder as its gain goes up, and never divides by nothing', () => {
    expect(lumaKeyer(luma({ gain: 1 })).slope).toBe(250)
    expect(lumaKeyer(luma({ gain: 0 })).slope).toBe(1)
  })

  it('is one matrix, the colours left alone', () => {
    expect(matrixValues([1, 2, 3, 4])).toBe('1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  1 2 3 0 4')
  })
})

/** What a browser makes of the filter: each function on each channel, clipped after each as it is drawn. */
const filtered = (css: string, v: number): number => {
  let out = v
  for (const [, name, arg] of css.matchAll(/(\w+)\(([\d.]+)\)/g)) {
    if (name === 'contrast') out = (out - 0.5) * Number(arg) + 0.5
    else if (name === 'brightness') out *= Number(arg)
    out = Math.min(1, Math.max(0, out))
  }
  return out
}

describe("a camera's levels", () => {
  it('are nothing until they are moved', () => {
    expect(pictureFilter(undefined)).toBe('')
    expect(pictureFilter({ ...PLAIN_PICTURE })).toBe('')
    expect(pictureFilter({ ...PLAIN_PICTURE, saturation: 0 })).toBe('saturate(0)')
  })

  it('are gain, then black, then contrast about the middle, on every shade', () => {
    for (const gain of [0.2, 0.5, 0.8]) {
      for (const black of [0.3, 0.5, 0.7]) {
        for (const contrast of [0.3, 0.5, 0.75]) {
          const css = pictureFilter({ gain, black, contrast, saturation: 0.5 })
          const g = 2 ** ((gain - 0.5) * 3)
          const k = 2 ** ((contrast - 0.5) * 2)
          for (const v of [0, 0.1, 0.35, 0.5, 0.8, 1]) {
            const want = Math.min(1, Math.max(0, k * (g * v + (black - 0.5) / 2 - 0.5) + 0.5))
            expect(filtered(css, v), `${css} at ${v}`).toBeCloseTo(want, 2)
          }
        }
      }
    }
  })
})
