/**
 * Sizes (shared/sizes.ts): what a page and a screen measure, a page shown
 * whole on a screen of another shape, a design given another size and changed
 * back, and a monitor cut up between outputs.
 */
import { describe, expect, it } from 'vitest'
import { CANVAS, defaultTextStyle, textSlide } from '../../src/shared/defaults'
import {
  autoFontSize,
  freePart,
  itemSize,
  keptSize,
  pageFit,
  pageInTheme,
  partsOverlap,
  placePage,
  readSize,
  readTarget,
  rectOnScreen,
  resizeItem,
  resizeLayers,
  resizeSlide,
  resizeStageLayout,
  resizeTheme,
  sameShape,
  sameTarget,
  SCREEN_SPLITS,
  sizeFactor,
  sizeOf,
  sizeText,
  slidesInSize,
  targetRect,
  targetText,
  withSize
} from '../../src/shared/sizes'
import type { HtmlLayer, Layer, Rect, ServiceItem, ShapeLayer, Slide, SlideCanvas, StageLayout, TextLayer, Theme } from '../../src/shared/types'

const HD: SlideCanvas = { width: 1920, height: 1080 }
const WIDE: SlideCanvas = { width: 3840, height: 1080 }
const TALL: SlideCanvas = { width: 1080, height: 1920 }
const HD720: SlideCanvas = { width: 1280, height: 720 }
const UHD: SlideCanvas = { width: 3840, height: 2160 }
const OLD: SlideCanvas = { width: 1024, height: 768 }

const base = (id: string, rect: Rect, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  ...over
})

const words = (rect: Rect, over: Partial<TextLayer> = {}): TextLayer => ({
  ...base('words', rect),
  kind: 'text',
  text: 'Words',
  style: defaultTextStyle({ fontSize: 80, padding: 20, stroke: { width: 4, color: '#000000' }, shadow: { x: 2, y: 4, blur: 12, color: '#000000' } }),
  highlights: [],
  linkedKey: null,
  ...over
})

const shape = (rect: Rect, over: Partial<ShapeLayer> = {}): ShapeLayer => ({
  ...base('shape', rect),
  kind: 'shape',
  shape: 'rectangle',
  fill: '#ffffff',
  stroke: null,
  radius: 0,
  ...over
})

const picture = (rect: Rect, over: Record<string, unknown> = {}): Layer =>
  ({
    ...base('picture', rect),
    kind: 'image',
    assetId: 'a',
    url: null,
    fit: 'cover',
    loop: false,
    autoplay: false,
    muted: true,
    radius: 0,
    ...over
  }) as Layer

const html = (rect: Rect): HtmlLayer => ({ ...base('html', rect), kind: 'html', html: '<b>x</b>', css: '' })

const slide = (layers: Layer[], over: Partial<Slide> = {}): Slide => ({ ...textSlide(''), id: 's', layers, ...over })

const one = (layer: Layer, from: SlideCanvas, to: SlideCanvas): Layer => resizeLayers([layer], from, to)[0]

const theme = (over: Partial<Theme> = {}): Theme => ({
  id: 'th',
  name: 'Theme',
  system: false,
  active: true,
  background: { type: 'solid', value: '#000000' },
  textStyle: defaultTextStyle({ fontSize: 80 }),
  layers: [],
  sampleText: '',
  createdAt: 0,
  updatedAt: 0,
  ...over
})

const item = (slides: Slide[], over: Partial<ServiceItem> = {}): ServiceItem =>
  ({ id: 'i', kind: 'presentation', title: 'Item', slides, ...over }) as ServiceItem

describe('a size', () => {
  it('is read from what was stored or typed, and nothing else passes for one', () => {
    expect(readSize({ width: 3840, height: 1080 })).toEqual(WIDE)
    expect(readSize({ width: 1919.6, height: 1080.2 })).toEqual(HD)
    expect(readSize({ width: 15, height: 1080 })).toBeNull()
    expect(readSize({ width: 1920, height: 20000 })).toBeNull()
    expect(readSize({ width: NaN, height: 1080 })).toBeNull()
    expect(readSize({ width: '1920', height: 1080 })).toBeNull()
    expect(readSize({ width: 1920 })).toBeNull()
    expect(readSize(null)).toBeNull()
  })

  it('is kept only when it is not the usual one', () => {
    expect(keptSize(HD)).toBeUndefined()
    expect(keptSize(null)).toBeUndefined()
    expect(keptSize(WIDE)).toEqual(WIDE)
    const plain = slide([])
    expect(withSize(plain, HD)).toBe(plain)
    expect(withSize(plain, WIDE).size).toEqual(WIDE)
    expect('size' in withSize(withSize(plain, WIDE), HD)).toBe(false)
    expect(sizeOf(plain)).toEqual(CANVAS)
    expect(sizeOf(null)).toEqual(CANVAS)
  })

  it('reads as people write it', () => {
    expect(sizeText(WIDE)).toBe('3840 × 1080')
  })
})

describe('a page on a screen', () => {
  it('fills one of its own shape', () => {
    expect(placePage(HD, UHD)).toEqual({ scale: 2, x: 0, y: 0, w: 3840, h: 2160 })
    expect(placePage(WIDE, WIDE)).toEqual({ scale: 1, x: 0, y: 0, w: 3840, h: 1080 })
    // 1366 × 768 is sold as 16:9: filled, a hair cut off, not a line of black left.
    const near = placePage(HD, { width: 1366, height: 768 })
    expect(near.w).toBeGreaterThanOrEqual(1366)
    expect(near.h).toBeGreaterThanOrEqual(768)
    expect(near.h - 768).toBeLessThan(1)
  })

  it('shows whole and centred on one of another shape', () => {
    expect(placePage(WIDE, HD)).toEqual({ scale: 0.5, x: 0, y: 270, w: 1920, h: 540 })
    expect(placePage(HD, WIDE)).toEqual({ scale: 1, x: 960, y: 0, w: 1920, h: 1080 })
    const tall = placePage(TALL, HD)
    expect(tall.h).toBe(1080)
    expect(tall.w).toBeCloseTo(607.5)
    expect(tall.x).toBeCloseTo((1920 - 607.5) / 2)
    expect(sameShape(HD, HD720)).toBe(true)
    expect(sameShape(HD, { width: 1920, height: 1200 })).toBe(false)
  })

  it('has its rectangles in the screen’s own units, cut to the page', () => {
    const rect = { x: 960, y: 540, w: 1920, h: 540 }
    expect(rectOnScreen(rect, HD, HD)).toBe(rect)
    expect(rectOnScreen(rect, WIDE, HD)).toEqual({ x: 480, y: 540, w: 960, h: 270 })
    expect(rectOnScreen({ x: -100, y: 0, w: 300, h: 100 }, HD, WIDE)).toEqual({ x: 960, y: 0, w: 200, h: 100 })
    expect(rectOnScreen({ x: 3000, y: 0, w: 300, h: 100 }, HD, WIDE)).toMatchObject({ w: 0 })
  })

  it('is drawn in a theme of another size as a slide in a box', () => {
    expect(pageFit(HD, WIDE)).toEqual({ rect: { x: 960, y: 0, w: 1920, h: 1080 }, radius: 0, scale: 1, x: 960, y: 0 })
    expect(pageFit(WIDE, HD)).toEqual({ rect: { x: 0, y: 270, w: 1920, h: 540 }, radius: 0, scale: 0.5, x: 0, y: 270, page: WIDE })
  })
})

describe('a design given another size', () => {
  it('is untouched at the size it has', () => {
    const s = slide([words({ x: 0, y: 0, w: 100, h: 100 })])
    expect(resizeSlide(s, HD)).toBe(s)
    const layers = [words({ x: 0, y: 0, w: 100, h: 100 })]
    expect(resizeLayers(layers, HD, HD)).toBe(layers)
  })

  it('words take up the new width and height, drawn as large as the page allows', () => {
    const l = one(words({ x: 96, y: 108, w: 1728, h: 864 }), HD, WIDE) as TextLayer
    expect(l.rect).toEqual({ x: 192, y: 108, w: 3456, h: 864 })
    // Twice as wide and no taller: the words are no larger.
    expect(l.style.fontSize).toBe(80)
    const half = one(words({ x: 96, y: 108, w: 1728, h: 864 }), HD, HD720) as TextLayer
    expect(half.rect).toEqual({ x: 64, y: 72, w: 1152, h: 576 })
    expect(half.style).toMatchObject({ fontSize: 53.33, padding: 13.33 })
    expect(half.style.stroke?.width).toBeCloseTo(2.67)
    expect(half.style.shadow).toMatchObject({ x: 1.33, y: 2.67, blur: 8 })
    const large = one(words({ x: 96, y: 108, w: 1728, h: 864 }), HD, UHD) as TextLayer
    expect(large.style.fontSize).toBe(160)
    // Words with no size of their own go on being fitted.
    const auto = words({ x: 0, y: 0, w: 960, h: 540 })
    expect((one({ ...auto, style: { ...auto.style, fontSize: null } }, HD, UHD) as TextLayer).style.fontSize).toBeNull()
  })

  it('a panel stretches, a thin line keeps its thickness', () => {
    expect(one(shape({ x: 0, y: 810, w: 1920, h: 270 }), HD, WIDE).rect).toEqual({ x: 0, y: 810, w: 3840, h: 270 })
    // An accent bar down the left, and a rule along the bottom.
    expect(one(shape({ x: 0, y: 0, w: 24, h: 1080 }), HD, WIDE).rect).toEqual({ x: 0, y: 0, w: 24, h: 1080 })
    expect(one(shape({ x: 0, y: 1068, w: 1920, h: 12 }), HD, WIDE).rect).toEqual({ x: 0, y: 1068, w: 3840, h: 12 })
    expect(one(shape({ x: 0, y: 1068, w: 1920, h: 12 }), HD, UHD).rect).toEqual({ x: 0, y: 2136, w: 3840, h: 24 })
  })

  it('a circle, a picture and a turned box keep their shape and their place', () => {
    const middle = one(shape({ x: 860, y: 440, w: 200, h: 200 }, { shape: 'circle' }), HD, WIDE)
    expect(middle.rect).toEqual({ x: 1820, y: 440, w: 200, h: 200 })
    // A logo in the corner stays in its corner: the same share of the room either side.
    const corner = one(picture({ x: 1680, y: 40, w: 200, h: 100 }), HD, WIDE)
    expect(corner.rect.w).toBe(200)
    expect(corner.rect.h).toBe(100)
    expect(corner.rect.x + 200).toBeGreaterThan(3700)
    expect(corner.rect.y).toBe(40)
    const against = one(picture({ x: 1720, y: 0, w: 200, h: 100 }), HD, WIDE)
    expect(against.rect).toEqual({ x: 3640, y: 0, w: 200, h: 100 })
    const turned = one(shape({ x: 200, y: 200, w: 600, h: 300 }, { rotation: 30 }), HD, WIDE)
    expect(turned.rect.w / turned.rect.h).toBeCloseTo(2)
  })

  it('a full-screen picture or video stays full-screen', () => {
    expect(one(picture({ x: 0, y: 0, w: 1920, h: 1080 }), HD, WIDE).rect).toEqual({ x: 0, y: 0, w: 3840, h: 1080 })
    expect(one(picture({ x: 0, y: 0, w: 1920, h: 1080 }), HD, TALL).rect).toEqual({ x: 0, y: 0, w: 1080, h: 1920 })
  })

  it('is never larger than the page it goes on', () => {
    // 1200 wide on a page 1080 wide.
    const l = one(picture({ x: 360, y: 200, w: 1200, h: 600 }), HD, TALL)
    expect(l.rect.w).toBeLessThanOrEqual(1080)
    expect(l.rect.w / l.rect.h).toBeCloseTo(2, 1)
    const wide = one(shape({ x: 0, y: 40, w: 1000, h: 1000 }, { shape: 'circle' }), HD, { width: 1920, height: 540 })
    expect(wide.rect.h).toBeLessThanOrEqual(540)
  })

  it('hangs as far over an edge as it did', () => {
    const l = one(picture({ x: -100, y: 1000, w: 400, h: 200 }), HD, UHD)
    expect(l.rect).toEqual({ x: -200, y: 2000, w: 800, h: 400 })
  })

  it('HTML is drawn larger or smaller whole, and moves by as much more', () => {
    const l = one(html({ x: 0, y: 0, w: 400, h: 200 }), HD, UHD) as HtmlLayer
    expect(l.zoom).toBe(2)
    expect('zoom' in one(l, UHD, HD)).toBe(false)
    const moving = words(
      { x: 0, y: 0, w: 1920, h: 100 },
      {
        motion: { in: [{ effect: 'slide', distance: 100, delay: 0, duration: 300, ease: 'smooth' } as never] },
        scroll: { direction: 'left', speed: 120, gap: 200, loop: true } as never,
        shadow: { x: 0, y: 6, blur: 18, color: '#000000' } as never
      }
    )
    const big = one(moving, HD, UHD) as TextLayer
    expect(big.motion?.in?.[0].distance).toBe(200)
    expect(big.scroll).toMatchObject({ speed: 240, gap: 400 })
    expect(big.shadow).toMatchObject({ y: 12, blur: 36 })
  })

  it('changed and changed back, it is as it was', () => {
    const layers: Layer[] = [
      words({ x: 96, y: 108, w: 1728, h: 700 }),
      shape({ x: 0, y: 1068, w: 1920, h: 12 }),
      shape({ x: 0, y: 0, w: 24, h: 1080 }),
      shape({ x: 0, y: 800, w: 1920, h: 280 }),
      picture({ x: 1680, y: 40, w: 200, h: 100 }),
      picture({ x: 0, y: 0, w: 1920, h: 1080 }),
      html({ x: 60, y: 60, w: 300, h: 300 })
    ]
    for (const size of [WIDE, UHD, HD720, OLD, TALL, { width: 800, height: 600 }, { width: 1920, height: 1200 }]) {
      expect(resizeLayers(resizeLayers(layers, HD, size), size, HD), sizeText(size)).toEqual(layers)
    }
  })

  it('goes by the two sizes, whatever came between', () => {
    expect(sizeFactor(HD, WIDE)).toBe(1)
    expect(sizeFactor(HD, UHD)).toBe(2)
    expect(sizeFactor(HD, TALL)).toBeCloseTo(0.5625)
    expect(sizeFactor(HD, TALL) * sizeFactor(TALL, HD)).toBeCloseTo(1)
    expect(autoFontSize(HD)).toBe(81)
    expect(autoFontSize(WIDE)).toBe(81)
    expect(autoFontSize(UHD)).toBe(162)
  })
})

describe('a presentation’s size', () => {
  it('is its own, or the one its slides share', () => {
    expect(itemSize(item([]))).toEqual(HD)
    expect(itemSize(item([slide([]), slide([])]))).toEqual(HD)
    expect(itemSize(item([slide([], { size: WIDE }), slide([], { size: WIDE })]))).toEqual(WIDE)
    expect(itemSize(item([slide([], { size: WIDE }), slide([])]))).toEqual(HD)
    expect(itemSize(item([slide([])], { size: TALL }))).toEqual(TALL)
  })

  it('changes every slide of it', () => {
    const was = item([slide([words({ x: 96, y: 108, w: 1728, h: 864 })]), slide([])])
    const wide = resizeItem(was, WIDE)
    expect(wide.size).toEqual(WIDE)
    expect(wide.slides.map((s) => s.size)).toEqual([WIDE, WIDE])
    expect(wide.slides[0].layers[0].rect.w).toBe(3456)
    expect(resizeItem(wide, WIDE)).toBe(wide)
    const back = resizeItem(wide, HD)
    expect('size' in back).toBe(false)
    expect(back.slides.every((s) => !('size' in s))).toBe(true)
    expect(back.slides[0].layers[0].rect).toEqual({ x: 96, y: 108, w: 1728, h: 864 })
  })

  it('is the size of slides pasted into it', () => {
    const own = [slide([], { size: WIDE })]
    expect(slidesInSize(own, WIDE)).toBe(own)
    expect(slidesInSize([slide([]), ...own], WIDE).map((s) => s.size)).toEqual([WIDE, WIDE])
  })
})

describe('a theme and a stage layout given another size', () => {
  it('take their boxes, words and layers with them', () => {
    const was = theme({
      textRect: { x: 96, y: 300, w: 1728, h: 600 },
      textSlots: [{ id: 't', name: 'Title', style: defaultTextStyle({ fontSize: 60 }), rect: { x: 96, y: 40, w: 1728, h: 120 }, sampleText: '' }],
      layers: [shape({ x: 0, y: 1068, w: 1920, h: 12 })]
    })
    const big = resizeTheme(was, UHD)
    expect(big.size).toEqual(UHD)
    expect(big.textStyle.fontSize).toBe(160)
    expect(big.textRect).toEqual({ x: 192, y: 600, w: 3456, h: 1200 })
    expect(big.textSlots?.[0]).toMatchObject({ rect: { x: 192, y: 80, w: 3456, h: 240 }, style: { fontSize: 120 } })
    expect(big.layers[0].rect).toEqual({ x: 0, y: 2136, w: 3840, h: 24 })
    expect(resizeTheme(big, HD)).toEqual(was)
    expect(resizeTheme(was, HD)).toBe(was)
  })

  it('a theme that places no text box goes on placing none', () => {
    expect(resizeTheme(theme(), WIDE).textRect).toBeUndefined()
    expect(resizeTheme(theme({ textRect: null }), WIDE).textRect).toBeNull()
  })

  it('a stage layout’s objects go with it', () => {
    const layout = {
      id: 'l',
      name: 'Stage',
      objects: [{ id: 'o', kind: 'clock', rect: { x: 1440, y: 0, w: 480, h: 270 }, style: defaultTextStyle({ fontSize: 90 }) }]
    } as unknown as StageLayout
    const small = resizeStageLayout(layout, HD720)
    expect(small.size).toEqual(HD720)
    expect(small.objects[0].rect).toEqual({ x: 960, y: 0, w: 320, h: 180 })
    expect(small.objects[0].style.fontSize).toBe(60)
    expect(resizeStageLayout(small, HD)).toEqual(layout)
  })

  it('a slide is drawn on its screen’s theme’s page when the theme says where things go', () => {
    const wide = slide([], { size: WIDE })
    // It only styles the words: the slide's own page.
    expect(pageInTheme(wide, theme())).toEqual(WIDE)
    expect(pageInTheme(wide, theme({ textRect: { x: 0, y: 0, w: 1920, h: 400 } }))).toEqual(HD)
    expect(pageInTheme(wide, theme({ layers: [shape({ x: 0, y: 0, w: 10, h: 10 })] }))).toEqual(HD)
    expect(pageInTheme(slide([]), theme({ size: WIDE }))).toEqual(WIDE)
  })

  it('or on its own, when it is the screen’s shape and the theme was given no size', () => {
    const wide = slide([], { size: WIDE })
    const placed = theme({ textRect: { x: 0, y: 0, w: 1920, h: 400 } })
    expect(pageInTheme(wide, placed, { width: 1920, height: 540 })).toEqual(WIDE)
    expect(pageInTheme(wide, placed, HD)).toEqual(HD)
    expect(pageInTheme(slide([]), placed, WIDE)).toEqual(HD)
    expect(pageInTheme(wide, { ...placed, size: { width: 1080, height: 1920 } }, WIDE)).toEqual({ width: 1080, height: 1920 })
    // 16:9 slides keep to one page whatever their pixels, so what a theme draws carries on from one to the next.
    expect(pageInTheme(slide([], { size: { width: 3840, height: 2160 } }), placed, HD)).toEqual(HD)
  })
})

describe('part of a monitor', () => {
  it('halves, thirds and quarters cover it with nothing left out or shown twice', () => {
    for (const monitor of [HD, UHD, { width: 1366, height: 768 }, { width: 1707, height: 1067 }]) {
      for (const { split, parts } of SCREEN_SPLITS) {
        const rects = parts.map((_, part) => targetRect({ split, part }, monitor))
        expect(rects.reduce((sum, r) => sum + r.w * r.h, 0), `${split} of ${sizeText(monitor)}`).toBe(monitor.width * monitor.height)
        parts.forEach((_, a) =>
          parts.forEach((__, b) => {
            expect(partsOverlap({ split, part: a }, { split, part: b }, monitor)).toBe(a === b)
          })
        )
      }
    }
    expect(targetRect({ split: '2x1', part: 1 }, WIDE)).toEqual({ x: 1920, y: 0, w: 1920, h: 1080 })
    expect(targetRect({ split: '2x2', part: 2 }, HD)).toEqual({ x: 0, y: 540, w: 960, h: 540 })
    expect(targetRect(null, HD)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 })
  })

  it('a custom part stays on the monitor, and one off it is the whole monitor', () => {
    expect(targetRect({ split: 'custom', rect: { x: 100, y: 50, w: 800, h: 600 } }, HD)).toEqual({ x: 100, y: 50, w: 800, h: 600 })
    expect(targetRect({ split: 'custom', rect: { x: 1500, y: 50, w: 800, h: 600 } }, HD)).toEqual({ x: 1500, y: 50, w: 420, h: 600 })
    expect(targetRect({ split: 'custom', rect: { x: 2500, y: 50, w: 800, h: 600 } }, HD)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 })
  })

  it('is read from what was stored, and anything else is the whole monitor', () => {
    expect(readTarget({ split: '2x1', part: 1 })).toEqual({ split: '2x1', part: 1 })
    expect(readTarget({ split: '2x1', part: 7 })).toEqual({ split: '2x1', part: 0 })
    expect(readTarget({ split: '5x1', part: 0 })).toBeNull()
    expect(readTarget({ split: 'custom', rect: { x: -5, y: 10.4, w: 800, h: 600 } })).toEqual({
      split: 'custom',
      rect: { x: 0, y: 10, w: 800, h: 600 }
    })
    expect(readTarget({ split: 'custom', rect: { x: 0, y: 0, w: 2, h: 600 } })).toBeNull()
    expect(readTarget(null)).toBeNull()
    expect(sameTarget(null, undefined)).toBe(true)
    expect(sameTarget({ split: '2x1', part: 0 }, { split: '2x1', part: 1 })).toBe(false)
  })

  it('the next output takes the first part nobody uses', () => {
    expect(freePart([], HD)).toBeNull()
    // The whole monitor is in use.
    expect(freePart([null], HD)).toBeNull()
    expect(freePart([{ split: '2x1', part: 0 }], HD)).toEqual({ split: '2x1', part: 1 })
    expect(freePart([{ split: '2x1', part: 1 }], HD)).toEqual({ split: '2x1', part: 0 })
    expect(freePart([{ split: '2x1', part: 0 }, { split: '2x1', part: 1 }], HD)).toBeNull()
    expect(freePart([{ split: '2x2', part: 0 }, { split: '2x2', part: 1 }], HD)).toEqual({ split: '2x2', part: 2 })
    expect(freePart([{ split: '3x1', part: 0 }, { split: 'custom', rect: { x: 640, y: 0, w: 640, h: 1080 } }], HD)).toEqual({ split: '3x1', part: 2 })
  })

  it('reads as the settings write it', () => {
    expect(targetText(null)).toBe('Full')
    expect(targetText({ split: '2x1', part: 0 })).toBe('2 × 1, Left')
    expect(targetText({ split: '2x2', part: 3 })).toBe('2 × 2, Bottom right')
    expect(targetText({ split: 'custom', rect: { x: 0, y: 0, w: 100, h: 100 } })).toBe('Custom')
  })
})
