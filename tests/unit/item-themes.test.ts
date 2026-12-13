/**
 * An item's theme on the slides made in it, and on items made without a design.
 *
 * Three "New slide" slides in a gold-themed item came out gold, grey and blue:
 * the tile cycled preset backgrounds and never looked at the theme. And an item
 * made in the app recorded the default theme without wearing it. Both are the
 * same promise — a slide made for an item looks like the item — and these are
 * the pure parts of keeping it.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Layer, ServiceItem, Slide, Theme } from '../../src/shared/types'
import { DEFAULT_TEXT_RECT, PRESET_BACKGROUNDS, builtInThemes, defaultTextStyle, gradientBg, textSlide } from '../../src/shared/defaults'
import { themedSlide } from '../../src/main/services/server/display'
import {
  isThemeLayer,
  slideThemeId,
  themeById,
  themedItem,
  themeItemSlide,
  themeNewSlides
} from '../../src/shared/theming'
import { importForeignFile } from '../../src/main/services/importers'

const logo: Layer = {
  id: 'logo',
  kind: 'icon',
  name: 'Logo',
  rect: { x: 40, y: 40, w: 120, h: 120 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  glyph: '✝',
  color: '#ffffff'
}

const theme = (id: string, over: Partial<Theme> = {}): Theme => ({
  id,
  name: id,
  system: false,
  active: true,
  background: { type: 'solid', value: '#f59e0b' },
  textStyle: defaultTextStyle({ color: '#1a1a1a' }),
  layers: [],
  sampleText: 'Sample',
  createdAt: 0,
  updatedAt: 0,
  ...over
})

const text = (slide: Slide): Extract<Layer, { kind: 'text' }> =>
  slide.layers.find((l): l is Extract<Layer, { kind: 'text' }> => l.kind === 'text')!

describe('themeNewSlides', () => {
  it('gives every new slide the same look, whatever preset it was made with', () => {
    const gold = theme('gold')
    const made = [0, 1, 2].map((i) =>
      textSlide('New slide', { background: gradientBg(PRESET_BACKGROUNDS[i % PRESET_BACKGROUNDS.length]) })
    )
    const slides = themeNewSlides(made, gold)
    expect(new Set(slides.map((s) => JSON.stringify(s.background)))).toEqual(
      new Set([JSON.stringify(gold.background)])
    )
    for (const slide of slides) expect(text(slide).style.color).toBe('#1a1a1a')
    // The words are the slide's own.
    expect(slides.map((s) => text(s).text)).toEqual(['New slide', 'New slide', 'New slide'])
  })

  it('carries the theme position and layers, as applying the theme does', () => {
    const lower = theme('lower', { textRect: { x: 100, y: 800, w: 1720, h: 200 }, layers: [logo] })
    const [slide] = themeNewSlides([textSlide('x')], lower)
    expect(text(slide).rect).toEqual({ x: 100, y: 800, w: 1720, h: 200 })
    expect(slide.layers.filter(isThemeLayer)).toHaveLength(1)
  })

  it('leaves the slides alone when the item has no theme', () => {
    const made = [textSlide('a')]
    expect(themeNewSlides(made, null)).toBe(made)
    expect(themeNewSlides(made, undefined)).toBe(made)
  })
})

describe('themeById', () => {
  it('finds a theme that exists and nothing for one that does not', () => {
    const themes = [theme('a'), theme('b')]
    expect(themeById(themes, 'b')?.id).toBe('b')
    expect(themeById(themes, 'gone')).toBeNull()
    expect(themeById(themes, null)).toBeNull()
  })
})

describe('themedItem', () => {
  it('records the theme and writes it onto every slide', () => {
    const item: ServiceItem = {
      id: 'i',
      kind: 'song',
      name: 'Song',
      color: '#e0407a',
      slides: [textSlide('one'), textSlide('two')],
      tags: [],
      themeId: null,
      createdAt: 0,
      updatedAt: 0
    }
    const gold = theme('gold')
    const themed = themedItem(item, gold)
    expect(themed.themeId).toBe('gold')
    for (const slide of themed.slides) expect(slide.background).toEqual(gold.background)
    expect(item.themeId, 'the original is not changed').toBeNull()
  })
})

describe('slideThemeId', () => {
  it('reads a theme with layers from the layers it stamped', () => {
    const branded = theme('branded', { layers: [logo] })
    const slide = themeItemSlide(textSlide('x'), branded)
    expect(slideThemeId(slide, [theme('plain'), branded])).toBe('branded')
  })

  it('tells a theme without layers by its look', () => {
    const gold = theme('gold')
    const blue = theme('blue', { background: { type: 'solid', value: '#1e3a8a' } })
    expect(slideThemeId(themeItemSlide(textSlide('x'), blue), [gold, blue])).toBe('blue')
  })

  it('still knows it when the slide came back from disk with its keys in another order', () => {
    const gold = theme('gold')
    const slide = themeItemSlide(textSlide('x'), gold)
    const reordered: Slide = {
      ...slide,
      background: { value: gold.background.value, type: gold.background.type },
      layers: slide.layers.map((l) =>
        l.kind === 'text' ? { ...l, style: Object.fromEntries(Object.entries(l.style).reverse()) as typeof l.style } : l
      )
    }
    expect(slideThemeId(reordered, [gold])).toBe('gold')
  })

  it('claims nothing for a slide that wears no theme', () => {
    expect(slideThemeId(textSlide('x'), [theme('gold')])).toBeNull()
  })

  it('does not guess between two themes that look the same, unless one is the item’s', () => {
    // A duplicate looks exactly like its original until it is changed.
    const stage = theme('stage', { textRect: { x: 80, y: 90, w: 1760, h: 820 } })
    const back = { ...stage, id: 'back', name: 'back' }
    const slide = themeItemSlide(textSlide('x'), stage)
    expect(slideThemeId(slide, [stage, back])).toBeNull()
    expect(slideThemeId(slide, [stage, back], back.id)).toBe(back.id)
    // A preference that does not match the slide is not taken.
    expect(slideThemeId(slide, [stage, back, theme('gold')], 'gold')).toBeNull()
  })

  it('tells apart two themes that differ only in where the words sit', () => {
    const lower = theme('lower', { textRect: { x: 100, y: 800, w: 1720, h: 200 } })
    const plain = theme('plain', { background: lower.background, textStyle: lower.textStyle })
    expect(slideThemeId(themeItemSlide(textSlide('x'), plain), [lower, plain])).toBe('plain')
    expect(slideThemeId(themeItemSlide(textSlide('x'), lower), [lower, plain])).toBe('lower')
  })
})

describe('importing a file that is only words', () => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-themes-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const file = (name: string, body: string): string => {
    const path = join(dir, name)
    writeFileSync(path, body, 'utf8')
    return path
  }
  const gold = theme('gold')

  it('gives a lyrics file the default theme', async () => {
    const read = await importForeignFile(
      file('Song.txt', '[Verse 1]\nAmazing grace, how sweet the sound\n\n[Chorus]\nMy chains are gone'),
      gold
    )
    expect(read.items).toHaveLength(1)
    expect(read.items[0].themeId).toBe('gold')
    for (const slide of read.items[0].slides) expect(slide.background).toEqual(gold.background)
  })

  it('gives an OpenLP song the default theme', async () => {
    const xml =
      '<?xml version="1.0"?><song><properties><titles><title>Grace</title></titles></properties>' +
      '<lyrics><verse type="v" label="1"><lines>Amazing grace</lines></verse></lyrics></song>'
    const read = await importForeignFile(file('grace.xml', xml), gold)
    expect(read.items[0].themeId).toBe('gold')
    expect(read.items[0].slides[0].background).toEqual(gold.background)
  })

  it('leaves a ProPresenter file as it comes: a designed import', async () => {
    const rtf = Buffer.from('{\\rtf1\\ansi Amazing grace how sweet the sound}', 'latin1').toString('base64')
    const xml =
      '<RVPresentationDocument><RVSlideGrouping name="Verse 1"><slides><RVDisplaySlide><displayElements>' +
      `<RVTextElement RTFData="${rtf}"/></displayElements></RVDisplaySlide></slides></RVSlideGrouping>` +
      '</RVPresentationDocument>'
    const read = await importForeignFile(file('Grace.pro6', xml), gold)
    expect(read.items).toHaveLength(1)
    expect(read.items[0].themeId).toBeNull()
    expect(read.items[0].slides[0].background).not.toEqual(gold.background)
  })

  it('leaves the file as it was with no default theme', async () => {
    const read = await importForeignFile(file('Plain.txt', 'Welcome\n\nNotices'), null)
    expect(read.items[0].themeId).toBeNull()
    expect(read.items[0].slides[0].background).toEqual(textSlide('').background)
  })

  it('keeps an exported item’s own design and theme', async () => {
    const own = textSlide('Designed', { background: { type: 'solid', value: '#123456' } })
    const payload = {
      item: {
        id: 'x',
        kind: 'presentation',
        name: 'Designed',
        color: '#8b9cf5',
        slides: [own],
        tags: [],
        themeId: null,
        createdAt: 0,
        updatedAt: 0
      }
    }
    const read = await importForeignFile(file('designed.json', JSON.stringify(payload)), gold)
    expect(read.items[0].slides[0].background).toMatchObject({ type: 'solid', value: '#123456' })
    expect(read.items[0].themeId).toBeNull()
  })

  it('themes a bare list of words, but not a list of whole slides', async () => {
    const words = await importForeignFile(file('words.json', JSON.stringify({ slides: ['One', 'Two'] })), gold)
    expect(words.items[0].themeId).toBe('gold')

    const whole = textSlide('Designed', { background: { type: 'solid', value: '#123456' } })
    const slides = await importForeignFile(file('slides.json', JSON.stringify({ slides: [whole] })), gold)
    expect(slides.items[0].themeId).toBeNull()
    expect(slides.items[0].slides[0].background).toMatchObject({ type: 'solid', value: '#123456' })
  })
})

/*
 * User, 9 Dec 2026: a centred slide given Lower third and then Clean kept its
 * words at the bottom. "The positioning should come from the theme": applied
 * to slides, a theme puts the words in its place, and one that names none
 * (Clean) where a new slide has them.
 */
describe('a theme applied to slides places their words', () => {
  const themes = builtInThemes()
  const clean = themes.find((t) => t.name === 'Clean')!
  const lower = themes.find((t) => t.name === 'Lower third')!
  const mainRect = (slide: Slide) => (slide.layers.find((l) => l.kind === 'text') as Layer).rect

  it('puts the words back in the centre when Clean follows Lower third', () => {
    const lowered = themeItemSlide(textSlide('Amazing grace'), lower)
    expect(mainRect(lowered)).toEqual(lower.textRect)
    expect(mainRect(themeItemSlide(lowered, clean))).toEqual(DEFAULT_TEXT_RECT)
  })

  it('takes the theme’s place over wherever the slide had its words', () => {
    const moved = textSlide('At the top')
    ;(moved.layers[0] as Layer).rect = { x: 96, y: 20, w: 1728, h: 200 }
    expect(mainRect(themeItemSlide(moved, clean))).toEqual(DEFAULT_TEXT_RECT)
    expect(mainRect(themeItemSlide(moved, lower))).toEqual(lower.textRect)
  })

  it('knows a slide made Clean is wearing Clean', () => {
    const lowered = themeItemSlide(textSlide('Amazing grace'), lower)
    expect(slideThemeId(themeItemSlide(lowered, clean), themes)).toBe(clean.id)
  })

  it('leaves the words where the slide has them when Clean is a screen’s look', () => {
    const lowered = themeItemSlide(textSlide('Amazing grace'), lower)
    expect(mainRect(themedSlide(lowered, clean))).toEqual(lower.textRect)
  })
})
