/**
 * fitFontSize fits a box the same whether or not something around it is
 * scaled (18 Oct): the deck scales its cards while the Size slider is held,
 * and a Zoom entrance starts small. A card first fitted while scaled kept a
 * wrong size: padding was compared in the wrong pixels, the anchor shift was
 * written at the screen's scale, and Scale to fit grew to the drawn height.
 *
 * The layout is a small model: words of a fixed width per letter, set in
 * lines left to right, the lines held to the top, middle or bottom of a padded
 * column, and everything drawn `k` times its size by a scaled ancestor. A
 * clock (21 Dec) is one word in an element only as wide as it is, in a face
 * whose 1 is narrower than its other digits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fitFontSize } from '@/lib/fit'

interface Model {
  /** The box's own size and padding, in its pixels. */
  w: number
  h: number
  pad: number
  /** How large the ancestor draws it. */
  k: number
  anchor: 'flex-start' | 'center' | 'flex-end'
  text: string
  /** The text element is as wide as its words and centred, as a timer's digits are, instead of the width of the box. */
  hugs?: boolean
}

type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number }
const rect = (left: number, top: number, right: number, bottom: number): Rect => ({
  left,
  top,
  right,
  bottom,
  width: right - left,
  height: bottom - top
})

/** The outer box, its text element and the scaled ancestor, laid out by the model at the size last set. */
function rig(m: Model): { outer: HTMLElement; inner: HTMLElement; node: { nodeValue: string } } {
  const node = { nodeValue: m.text }
  const scaler = { parentElement: null }
  const outer = { parentElement: scaler, getBoundingClientRect: () => rect(0, 0, m.w * m.k, m.h * m.k) }
  const style: Record<string, string> = {}

  /** Each word's box in the box's own pixels, by where it starts in the text. */
  const layout = (): { words: Map<number, Rect>; top: number; height: number; left: number; right: number } => {
    const fs = parseFloat(style.fontSize ?? '10')
    const line = 1.2 * fs
    const room = m.w - 2 * m.pad
    const placed: Array<{ at: number; x: number; row: number; width: number }> = []
    let x = 0
    let row = 0
    for (const word of node.nodeValue.matchAll(/\S+/g)) {
      const width = [...word[0]].reduce((sum, c) => sum + (c === '1' ? 0.4 : 0.6), 0) * fs
      if (x > 0 && x + width > room) {
        row += 1
        x = 0
      }
      placed.push({ at: word.index ?? 0, x, row, width })
      x += width + 0.3 * fs
    }
    const height = (row + 1) * line
    const free = m.h - 2 * m.pad - height
    const shift = parseFloat(style.top ?? '0') || 0
    const top = m.pad + shift + (m.anchor === 'center' ? free / 2 : m.anchor === 'flex-end' ? free : 0)
    const wide = Math.max(...placed.map((p) => p.x + p.width))
    const left = m.hugs ? (m.w - wide) / 2 : m.pad
    const words = new Map<number, Rect>()
    // The ink reaches a little above its line, as a tall face's ascent does.
    for (const p of placed) {
      const y = top + p.row * line
      words.set(p.at, rect(left + p.x, y - 0.05 * fs, left + p.x + p.width, y + line - 0.1 * fs))
    }
    return { words, top, height, left, right: m.hugs ? left + wide : m.w - m.pad }
  }
  const drawn = (r: Rect): Rect => rect(r.left * m.k, r.top * m.k, r.right * m.k, r.bottom * m.k)

  const inner = {
    style,
    parentElement: outer,
    setAttribute: () => undefined,
    removeAttribute: () => undefined,
    getBoundingClientRect: () => {
      const { top, height, left, right } = layout()
      return drawn(rect(left, top, right, top + height))
    }
  }

  vi.stubGlobal('getComputedStyle', (el: unknown) => {
    if (el === outer)
      return {
        paddingTop: `${m.pad}px`,
        paddingBottom: `${m.pad}px`,
        paddingLeft: `${m.pad}px`,
        paddingRight: `${m.pad}px`,
        flexDirection: 'column',
        justifyContent: m.anchor,
        alignItems: 'normal',
        transform: 'none'
      }
    if (el === scaler) return { transform: m.k === 1 ? 'none' : `matrix(${m.k}, 0, 0, ${m.k}, 0, 0)` }
    return { transform: 'none' }
  })
  vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 })
  vi.stubGlobal('document', {
    createTreeWalker: (root: unknown) => {
      let done = root !== inner
      return { nextNode: () => (done ? null : ((done = true), node)) }
    },
    createRange: () => {
      let at = 0
      return {
        setStart: (_n: unknown, i: number) => (at = i),
        setEnd: () => undefined,
        getClientRects: () => {
          const word = layout().words.get(at)
          return word ? [drawn(word)] : []
        }
      }
    }
  })
  return { outer: outer as unknown as HTMLElement, inner: inner as unknown as HTMLElement, node }
}

/** The fitted size, and the anchor shift left on the text, in the box's own pixels. */
const fit = (m: Model, grow: boolean, base = 60): { size: number; top: number } => {
  const { outer, inner } = rig(m)
  const size = fitFontSize(outer, inner, base, { grow })
  return { size, top: parseFloat(inner.style.top) }
}

const WORDS = 'line one of song A and the line after it'

beforeEach(() => {
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      a: number
      b: number
      constructor(s: string) {
        const [a, b] = (/matrix\(([^)]*)\)/.exec(s)?.[1] ?? '1,0').split(',').map(Number)
        this.a = a
        this.b = b
      }
    }
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a box fitted while drawn scaled', () => {
  for (const anchor of ['flex-start', 'center', 'flex-end'] as const) {
    for (const grow of [false, true]) {
      it(`fits as it does unscaled (${anchor}, ${grow ? 'Scale to fit' : 'Shrink only'})`, () => {
        const box = { w: 300, h: 120, pad: 12, anchor, text: WORDS }
        const plain = fit({ ...box, k: 1 }, grow)
        // The words had to come down, or the case would not test the search.
        if (!grow) expect(plain.size).toBeLessThan(60)
        for (const k of [0.55, 1.4]) {
          const scaled = fit({ ...box, k }, grow)
          expect(scaled.size).toBeCloseTo(plain.size, 6)
          expect(scaled.top).toBeCloseTo(plain.top, 6)
        }
      })
    }
  }

  it('puts top-anchored ink on its edge by the same amount', () => {
    const box = { w: 300, h: 400, pad: 0, anchor: 'flex-start' as const, text: 'one line' }
    const plain = fit({ ...box, k: 1 }, false, 40)
    expect(plain.top).toBeGreaterThan(0)
    expect(fit({ ...box, k: 0.5 }, false, 40).top).toBeCloseTo(plain.top, 6)
  })
})

describe('a clock, in an element as wide as its digits', () => {
  const box = { w: 300, h: 400, pad: 0, anchor: 'flex-start' as const, hugs: true }
  const clock = (text: string, k = 1): number => {
    const { outer, inner, node } = rig({ ...box, k, text })
    const size = fitFontSize(outer, inner, 200, { digits: true })
    // Measured as noughts, and left as it was.
    expect(node.nodeValue).toBe(text)
    return size
  }

  it('comes down until its digits are inside the sides of the box', () => {
    // Five digits of 0.6 em: 100 px fills 300. By its height alone the box has room for 200.
    for (const k of [1, 0.5, 1.4]) {
      expect(clock('20888', k)).toBeLessThanOrEqual(100.1)
      expect(clock('20888', k)).toBeGreaterThan(99)
    }
  })

  it('keeps the size that was set when there is room for it', () => {
    expect(clock('42')).toBe(200)
  })

  it('has one size for a length, whichever digits it shows', () => {
    expect(clock('11111')).toBe(clock('20888'))
    expect(clock('1:11:11')).toBe(clock('2:08:58'))
  })
})
