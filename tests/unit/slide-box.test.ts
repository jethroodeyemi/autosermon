/**
 * A theme's slide box (shared/slide-box.ts): a layer of the theme each
 * slide's own pictures and videos fit inside, as a slide beside a camera.
 *
 * Pinned here: where the slide is drawn in the box (whole, centred, inside
 * its border, cut to its corners); which of a slide's layers go in it (its
 * background picture or video, its other layers, the text boxes the theme
 * leaves where they are) and which do not (the boxes the theme places); that
 * a theme without one paints as it always has, on the screens and on the
 * browser display alike; that the flag is kept through a save and a load and
 * where a layer is drawn never is; that a theme has one box at a time; and
 * that a slide with a look of its own keeps it on a screen with a theme.
 */
import { describe, expect, it } from 'vitest'
import { applyThemeToSlide } from '../../src/renderer/src/lib/theme'
import { themedSlide } from '../../src/main/services/server/display'
import { coerceSlide, coerceTheme } from '../../src/main/services/formats'
import { defaultTextStyle } from '../../src/shared/defaults'
import { backgroundLayers, boxFit, slideBoxOf, slideInTheme, withSlideBox } from '../../src/shared/slide-box'
import { themeItemSlide } from '../../src/shared/theming'
import type { Layer, MediaLayer, ShapeLayer, Slide, TextLayer, Theme } from '../../src/shared/types'

const base = { rotation: 0, opacity: 1, visible: true, locked: false }

const shape = (id: string, rect: Layer['rect'], over: Partial<ShapeLayer> = {}): ShapeLayer => ({
  ...base,
  id,
  name: id,
  rect,
  kind: 'shape',
  shape: 'rounded',
  fill: '#0a1033',
  stroke: null,
  radius: 0,
  ...over
})

const text = (id: string, name: string, rect = { x: 100, y: 900, w: 1720, h: 120 }): TextLayer => ({
  ...base,
  id,
  name,
  rect,
  kind: 'text',
  text: name,
  style: defaultTextStyle({ fontSize: 48 }),
  highlights: [],
  linkedKey: null
})

const picture = (id: string): MediaLayer => ({
  ...base,
  id,
  name: 'Picture',
  rect: { x: 0, y: 0, w: 1920, h: 1080 },
  kind: 'image',
  assetId: 'pic',
  url: null,
  fit: 'cover',
  loop: false,
  autoplay: false,
  muted: true,
  radius: 0
})

const BOX = { x: 64, y: 208, w: 1184, h: 666 }

const theme = (over: Partial<Theme> = {}): Theme => ({
  id: 'beside',
  name: 'Slides beside camera',
  system: false,
  active: true,
  background: { type: 'solid', value: '#050a20' },
  textStyle: defaultTextStyle({ fontSize: 72, color: '#ffffff' }),
  textRect: { x: 112, y: 312, w: 1088, h: 522 },
  textSlots: [
    { id: 'title', name: 'Title', style: defaultTextStyle({ fontSize: 46 }), rect: { x: 112, y: 238, w: 1088, h: 64 }, sampleText: 'Point' },
    { id: 'caption', name: 'Caption', style: defaultTextStyle({ fontSize: null }), rect: null, sampleText: 'Words on a picture' }
  ],
  layers: [shape('frame', BOX, { slideBox: true, radius: 18, stroke: { width: 4, color: '#d0102a' } }), shape('camera-plate', { x: 1280, y: 208, w: 576, h: 666 })],
  sampleText: 'Words',
  createdAt: 0,
  updatedAt: 0,
  ...over
})

const deckSlide = (over: Partial<Slide> = {}): Slide => ({
  id: 'deck-1',
  kind: 'text',
  background: { type: 'image', value: '', assetId: 'bg-pic', fit: 'cover', dim: 0.3 },
  transition: { kind: 'fade', duration: 220 },
  layers: [picture('flyer'), text('caption', 'Caption', { x: 96, y: 958, w: 1000, h: 74 }), text('words', 'Text')],
  ...over
})

describe('where the slide is drawn in its box', () => {
  it('is whole and centred, inside the box’s border, its corners rounded inside the border', () => {
    const fit = boxFit(shape('frame', BOX, { radius: 18, stroke: { width: 4, color: '#d0102a' } }))
    expect(fit.rect).toEqual({ x: 68, y: 212, w: 1176, h: 658 })
    expect(fit.radius).toBe(14)
    // 658 / 1080 is the tighter of the two: the slide fills the box's height and is centred across it.
    expect(fit.scale).toBeCloseTo(658 / 1080, 6)
    expect(fit.y).toBeCloseTo(212, 6)
    expect(fit.x + (1920 * fit.scale) / 2).toBeCloseTo(68 + 1176 / 2, 6)
  })

  it('has square corners in a box with none, and a round shape gives none', () => {
    expect(boxFit(shape('f', BOX, { shape: 'rectangle', radius: 0 })).radius).toBe(0)
    expect(boxFit(shape('f', BOX, { shape: 'ellipse', radius: 40 })).radius).toBe(0)
  })
})

describe('a slide in a theme with a slide box', () => {
  const painted = slideInTheme(deckSlide(), theme())
  const byId = (id: string): Layer => painted.layers.find((l) => l.id === id)!

  it('takes the theme’s background, its own picture background drawn in the box, dimmed as it was', () => {
    expect(painted.background).toEqual({ type: 'solid', value: '#050a20' })
    const bg = byId('deck-1:background') as MediaLayer
    expect(bg).toMatchObject({ kind: 'image', assetId: 'bg-pic', fit: 'cover', rect: { x: 0, y: 0, w: 1920, h: 1080 } })
    expect(bg.inBox).toEqual(boxFit(theme().layers[0]))
    expect(byId('deck-1:background-dim')).toMatchObject({ kind: 'shape', fill: 'rgba(0,0,0,0.3)' })
  })

  it('sets its pictures and the words the theme leaves in place in the box, and the words it places where it puts them', () => {
    expect(byId('flyer').inBox).toBeTruthy()
    // Caption has no place of its own in the theme: it stays on its picture, in the box.
    expect(byId('caption').inBox).toBeTruthy()
    expect(byId('caption').rect).toEqual({ x: 96, y: 958, w: 1000, h: 74 })
    const words = byId('words') as TextLayer
    expect(words.inBox).toBeUndefined()
    expect(words.rect).toEqual({ x: 112, y: 312, w: 1088, h: 522 })
  })

  it('keeps the theme’s layers as they are, under the slide’s, its background at the back of the slide’s own', () => {
    expect(painted.layers.map((l) => l.id)).toEqual(['frame', 'camera-plate', 'deck-1:background', 'deck-1:background-dim', 'flyer', 'caption', 'words'])
    expect(painted.layers.filter((l) => l.id === 'frame' || l.id === 'camera-plate').every((l) => !l.inBox)).toBe(true)
  })

  it('puts the slide’s pictures where a stack puts pictures: under the first text box, a camera over them', () => {
    const stacked = slideInTheme(deckSlide(), theme({ stack: ['layer:frame', 'text:main', 'text:title', 'text:caption', 'layer:camera-plate'] }))
    expect(stacked.layers.map((l) => l.id)).toEqual(['frame', 'deck-1:background', 'deck-1:background-dim', 'flyer', 'words', 'caption', 'camera-plate'])
  })

  it('draws a video background as a video that plays as the background did', () => {
    const video = slideInTheme(deckSlide({ background: { type: 'video', value: '', assetId: 'loop', fit: 'contain', muted: false, loop: false } }), theme())
    expect(video.layers.find((l) => l.id === 'deck-1:background')).toMatchObject({ kind: 'video', assetId: 'loop', fit: 'contain', muted: false, loop: false, autoplay: true })
  })

  it('leaves a colour background to the theme, as a theme always has', () => {
    expect(backgroundLayers(deckSlide({ background: { type: 'solid', value: '#ffffff' } }))).toEqual([])
  })

  it('is what the browser display paints too', () => {
    expect(themedSlide(deckSlide(), theme())).toEqual(applyThemeToSlide(deckSlide(), theme()))
  })
})

describe('a theme without a slide box', () => {
  it('paints a slide as it always has: no box, its background picture replaced by the theme’s', () => {
    const plain = theme({ layers: [shape('frame', BOX)] })
    const painted = applyThemeToSlide(deckSlide(), plain)
    expect(slideBoxOf(plain)).toBeNull()
    expect(painted.layers.some((l) => l.inBox)).toBe(false)
    expect(painted.layers.map((l) => l.id)).toEqual(['frame', 'flyer', 'caption', 'words'])
    expect(painted.background).toEqual(plain.background)
  })
})

/** A PowerPoint slide brought in to edit: a white page, a title and points where the deck has them, and a picture. */
const madeSlide = (over: Partial<Slide> = {}): Slide => ({
  id: 'made-1',
  kind: 'text',
  background: { type: 'solid', value: '#ffffff' },
  transition: { kind: 'fade', duration: 220 },
  layers: [picture('photo'), text('title', 'Title 1', { x: 200, y: 80, w: 900, h: 120 }), text('points', 'Content Placeholder 2', { x: 200, y: 260, w: 900, h: 600 })],
  ownLook: true,
  ...over
})

describe('a slide with a look of its own', () => {
  const plain = theme({ layers: [shape('frame', BOX), shape('logo', { x: 1700, y: 40, w: 180, h: 80 })], stack: ['layer:frame', 'text:title', 'text:main', 'text:caption', 'layer:logo'] })

  it('is drawn as it was made on a screen with a theme: its page, its words and where they are', () => {
    const painted = slideInTheme(madeSlide(), plain)
    expect(painted.background).toEqual(plain.background)
    expect(painted.layers.find((l) => l.id === 'made-1:page')).toMatchObject({ kind: 'shape', fill: '#ffffff', rect: { x: 0, y: 0, w: 1920, h: 1080 } })
    for (const own of madeSlide().layers) expect(painted.layers.find((l) => l.id === own.id)).toEqual(own)
    // Over the theme's own layers, and under what it keeps in front, as a picture of the slide is.
    expect(painted.layers.map((l) => l.id)).toEqual(['frame', 'made-1:page', 'photo', 'title', 'points', 'logo'])
  })

  it('goes whole into a slide box', () => {
    const painted = slideInTheme(madeSlide(), theme())
    const fit = boxFit(theme().layers[0])
    expect(painted.layers.filter((l) => !['frame', 'camera-plate'].includes(l.id)).map((l) => l.inBox)).toEqual([fit, fit, fit, fit])
    expect(painted.layers.find((l) => l.id === 'title')!.rect).toEqual({ x: 200, y: 80, w: 900, h: 120 })
  })

  it('keeps a gradient, a picture with black around it, and nothing where it has none', () => {
    const pageOf = (background: Slide['background']): unknown => {
      const layer = slideInTheme(madeSlide({ background }), plain).layers.find((l) => l.id === 'made-1:page')
      return layer && (layer as ShapeLayer).fill
    }
    expect(pageOf({ type: 'gradient', value: 'linear-gradient(90deg, #111, #eee)' })).toBe('linear-gradient(90deg, #111, #eee)')
    expect(pageOf({ type: 'none', value: '' })).toBeUndefined()
    const held = slideInTheme(madeSlide({ background: { type: 'image', value: '', assetId: 'bg', fit: 'contain' } }), plain)
    expect(held.layers.map((l) => l.id).slice(1, 3)).toEqual(['made-1:page', 'made-1:background'])
    expect((held.layers[1] as ShapeLayer).fill).toBe('#000000')
  })

  it('is what the browser display paints too', () => {
    expect(themedSlide(madeSlide(), plain)).toEqual(applyThemeToSlide(madeSlide(), plain))
  })

  it('ends when the presentation is given a theme, and is kept through a save and a load', () => {
    expect(themeItemSlide(madeSlide(), plain)).not.toHaveProperty('ownLook')
    expect(coerceSlide(JSON.parse(JSON.stringify(madeSlide())))?.ownLook).toBe(true)
    expect(coerceSlide({ ...madeSlide(), ownLook: 'yes' })).not.toHaveProperty('ownLook')
  })
})

describe('the slide box itself', () => {
  it('is one layer at a time', () => {
    const layers = [shape('a', BOX, { slideBox: true }), shape('b', BOX)]
    const moved = withSlideBox(layers, 'b')
    expect(moved.map((l) => l.slideBox === true)).toEqual([false, true])
    expect('slideBox' in moved[0]).toBe(false)
    expect(withSlideBox(moved, null).some((l) => l.slideBox)).toBe(false)
    // Asking again for the one it is changes nothing.
    expect(withSlideBox(moved, 'b')[1]).toBe(moved[1])
  })

  it('is kept through a save and a load, and where a layer was drawn is not', () => {
    const t = theme()
    const stray = { ...t, layers: [...t.layers, { ...picture('p'), inBox: boxFit(t.layers[0]) }] }
    const loaded = coerceTheme(JSON.parse(JSON.stringify(stray)))!
    expect(loaded.layers[0].slideBox).toBe(true)
    expect(loaded.layers[1].slideBox).toBeUndefined()
    expect('inBox' in loaded.layers[2]).toBe(false)
  })
})
