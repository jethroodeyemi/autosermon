/**
 * The screens read every bundled face in as they open (zero-latency campaign,
 * 17 Dec 2026).
 *
 * A face is read from disk the first time something is set in it, and its
 * words are held back until it has been (font-display: block in
 * theme/fonts.css). The windows read in only the Latin face of each family
 * when they opened, so on the screens the first slide with Latin Extended
 * letters, the first note in the Quote layout (Playfair Display italic) and
 * the stage's first italic line came up without their words for the moment
 * the face took to read: of the 18 faces bundled, 13 were left to the first
 * slide that needed them. The screens and the livestream's picture now read
 * every one in, Cyrillic and Vietnamese too since 25 Dec; the operator's
 * window still reads Latin only.
 *
 * `document.fonts.load` is answered here as the browser answers it: for each
 * letter of the words given (a space when none are), the face of that family
 * and style whose unicode-range holds it; italic asked of a family with no
 * italic face is its upright face (CSS Fonts 4, font matching).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SRC = join(__dirname, '..', '..', 'src', 'renderer', 'src')

interface Face {
  family: string
  style: 'normal' | 'italic'
  ranges: Array<[number, number]>
  file: string
}

/** Every @font-face in theme/fonts.css. */
const faces = (): Face[] => {
  const css = readFileSync(join(SRC, 'theme', 'fonts.css'), 'utf8')
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => {
    const family = /font-family:\s*'([^']+)'/.exec(body)?.[1] ?? ''
    const style = /font-style:\s*(\w+)/.exec(body)?.[1] === 'italic' ? 'italic' : 'normal'
    const file = /url\('([^']+)'\)/.exec(body)?.[1] ?? ''
    const range = /unicode-range:\s*([^;]+);/.exec(body)?.[1] ?? 'U+0-10FFFF'
    const ranges = range.split(',').map((part): [number, number] => {
      const [from, to] = part.trim().replace(/^U\+/i, '').split('-')
      return [parseInt(from, 16), parseInt(to ?? from, 16)]
    })
    return { family, style, ranges, file }
  })
}

/** The faces a `document.fonts.load(font, text)` reads in. */
const facesLoaded = (all: Face[], font: string, text = ' '): Face[] => {
  const m = /^(italic\s+)?\d+px\s+"([^"]+)"$/.exec(font.trim())
  if (!m) throw new Error(`not a font this test reads: ${font}`)
  const family = all.filter((f) => f.family === m[2])
  const wanted = m[1] ? 'italic' : 'normal'
  const styled = family.some((f) => f.style === wanted) ? family.filter((f) => f.style === wanted) : family.filter((f) => f.style !== wanted)
  const out = new Set<Face>()
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    const face = styled.find((f) => f.ranges.some(([a, b]) => code >= a && code <= b))
    if (face) out.add(face)
  }
  return [...out]
}

/** What one window's preload asks for, each as the faces it reads in. */
const preloaded = async (options?: { every?: boolean }): Promise<Face[]> => {
  const asked: Array<{ font: string; text?: string }> = []
  vi.stubGlobal('document', {
    fonts: {
      load: (font: string, text?: string) => {
        asked.push({ font, text })
        return Promise.resolve([])
      }
    }
  })
  vi.resetModules()
  const { preloadSlideFonts } = await import('../../src/renderer/src/lib/fonts')
  if (options) preloadSlideFonts(options)
  else preloadSlideFonts()
  const all = faces()
  return [...new Set(asked.flatMap((a) => facesLoaded(all, a.font, a.text)))]
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the fonts the windows read in as they open', () => {
  it('reads every bundled face in on the screens', async () => {
    const all = faces()
    expect(all).toHaveLength(36)
    const loaded = new Set((await preloaded({ every: true })).map((f) => f.file))
    const missing = all.filter((f) => !loaded.has(f.file)).map((f) => f.file)
    expect(missing).toEqual([])
  })

  it('still reads only the Latin face of each family in the operator’s window', async () => {
    const loaded = await preloaded()
    expect(loaded.map((f) => f.file).sort()).toEqual(
      faces()
        .filter((f) => f.style === 'normal' && f.file.endsWith('-latin.woff2'))
        .map((f) => f.file)
        .sort()
    )
  })

  it('has the screens and the livestream’s picture ask for every face, the operator’s window not', () => {
    const every = /preloadSlideFonts\(\{\s*every:\s*true\s*\}\)/
    expect(readFileSync(join(SRC, 'projection.tsx'), 'utf8')).toMatch(every)
    expect(readFileSync(join(SRC, 'stream-engine.tsx'), 'utf8')).toMatch(every)
    expect(readFileSync(join(SRC, 'main.tsx'), 'utf8')).toMatch(/preloadSlideFonts\(\)/)
  })
})
