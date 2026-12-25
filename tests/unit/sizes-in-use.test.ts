/**
 * Pages and screens of any size, where they are used: a slide in a theme made
 * for another size, what of a screen a slide covers, the editor's document,
 * its clipboard, the stage layout editor, the deck, and files read from disk.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import { coverKey, slideParts } from '../../src/shared/cover'
import { boxFit, drawnRect, slideInTheme } from '../../src/shared/slide-box'
import { alignObjects, copyObjects, newStageObject, nudgeObjects } from '../../src/shared/stage'
import { placingTheme, slideThemeId, themedItem, themeItemSlide, themeSampleSlide } from '../../src/shared/theming'
import { sizeOf } from '../../src/shared/sizes'
import { coerceItem, coerceLayer, coerceSlide, coerceStageLayout, coerceTheme } from '../../src/main/services/formats'
import { clearClipboard, clipLayers, clipStageObjects, copyLayers, copyStageObjects } from '../../src/renderer/src/lib/editorClipboard'
import { docInSize, docSize, itemChanges, type EditorDoc } from '../../src/renderer/src/overlays/editor/drafts'
import { buildDoc, themeToSlide } from '../../src/renderer/src/overlays/editor/docs'
import { guessUnits, shapedUnits } from '../../src/renderer/src/screens/service/deckSections'
import type { Layer, Rect, ServiceItem, Slide, SlideCanvas, TextLayer, Theme } from '../../src/shared/types'

const HD: SlideCanvas = { width: 1920, height: 1080 }
const WIDE: SlideCanvas = { width: 3840, height: 1080 }
const UHD: SlideCanvas = { width: 3840, height: 2160 }

const text = (id: string, name: string, rect: Rect): TextLayer => ({
  id,
  kind: 'text',
  name,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text: name,
  style: defaultTextStyle({ fontSize: 60 }),
  highlights: [],
  linkedKey: null
})

const shape = (id: string, rect: Rect, over: Record<string, unknown> = {}): Layer =>
  ({
    id,
    kind: 'shape',
    name: id,
    rect,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill: '#112233',
    stroke: null,
    radius: 0,
    ...over
  }) as Layer

const slide = (layers: Layer[], over: Partial<Slide> = {}): Slide => ({ ...textSlide(''), id: 's', layers, ...over })

const theme = (over: Partial<Theme> = {}): Theme => ({
  id: 'th',
  name: 'Theme',
  system: false,
  active: true,
  background: { type: 'solid', value: '#000000' },
  textStyle: defaultTextStyle({ fontSize: 80 }),
  textRect: { x: 96, y: 800, w: 1728, h: 200 },
  layers: [],
  sampleText: 'Words',
  createdAt: 0,
  updatedAt: 0,
  ...over
})

describe('a slide in its screen’s theme', () => {
  const mine = { ...theme(), textStyle: defaultTextStyle({ fontSize: 80 }) }

  it('takes the theme’s size, its words where the theme puts them', () => {
    const drawn = slideInTheme(slide([text('t', 'Text', { x: 0, y: 0, w: 3840, h: 1080 })], { size: WIDE }), mine)
    expect(sizeOf(drawn)).toEqual(HD)
    expect(drawn.layers.find((l) => l.id === 't')?.rect).toEqual({ x: 96, y: 800, w: 1728, h: 200 })
  })

  it('its own layers are set whole in it, each in its place on the slide', () => {
    const logo = shape('logo', { x: 3440, y: 0, w: 400, h: 200 })
    const drawn = slideInTheme(slide([text('t', 'Text', { x: 0, y: 0, w: 3840, h: 1080 }), logo], { size: WIDE }), mine)
    const set = drawn.layers.find((l) => l.id === 'logo')!
    expect(set.inBox).toMatchObject({ scale: 0.5, x: 0, y: 270, page: WIDE })
    expect(drawnRect(set)).toEqual({ x: 1720, y: 270, w: 200, h: 100 })
  })

  it('on a screen of its own shape fills it, the theme set for that page', () => {
    const drawn = slideInTheme(slide([text('t', 'Text', { x: 0, y: 0, w: 3840, h: 1080 })], { size: WIDE }), mine, { width: 1920, height: 540 })
    expect(sizeOf(drawn)).toEqual(WIDE)
    expect(drawn.layers.find((l) => l.id === 't')?.rect).toEqual({ x: 192, y: 800, w: 3456, h: 200 })
    expect(drawn.layers.some((l) => l.inBox)).toBe(false)
  })

  it('of its own size is drawn as it always was', () => {
    const logo = shape('logo', { x: 1720, y: 0, w: 200, h: 100 })
    const drawn = slideInTheme(slide([logo]), mine)
    expect(drawn.layers.find((l) => l.id === 'logo')?.inBox).toBeUndefined()
    expect('size' in drawn).toBe(false)
  })

  it('keeps its own size in a theme that only styles words', () => {
    const drawn = slideInTheme(slide([text('t', 'Text', { x: 100, y: 0, w: 3000, h: 1080 })], { size: WIDE }), theme({ textRect: null }))
    expect(sizeOf(drawn)).toEqual(WIDE)
    expect(drawn.layers[0].rect).toEqual({ x: 100, y: 0, w: 3000, h: 1080 })
  })

  it('a wide slide is drawn whole in the box beside the camera', () => {
    const box = shape('box', { x: 0, y: 0, w: 960, h: 1080 }, { slideBox: true })
    const fit = boxFit(box, WIDE)
    expect(fit).toMatchObject({ scale: 0.25, x: 0, y: 405, page: WIDE })
    const drawn = slideInTheme(slide([shape('photo', { x: 0, y: 0, w: 3840, h: 1080 })], { size: WIDE }), theme({ layers: [box] }))
    expect(drawnRect(drawn.layers.find((l) => l.id === 'photo')!)).toEqual({ x: 0, y: 405, w: 960, h: 270 })
  })
})

describe('a theme applied to a presentation', () => {
  it('is set for the slides’ size, which stays', () => {
    const item = { id: 'i', slides: [slide([text('t', 'Text', { x: 0, y: 0, w: 100, h: 100 })], { size: WIDE })], size: WIDE } as unknown as ServiceItem
    const worn = themedItem(item, theme())
    expect(sizeOf(worn.slides[0])).toEqual(WIDE)
    expect(worn.slides[0].layers[0].rect).toEqual({ x: 192, y: 800, w: 3456, h: 200 })
    // And the app knows it for that theme's.
    expect(slideThemeId(worn.slides[0], [theme({ id: 'other', background: { type: 'solid', value: '#ffffff' } }), theme()])).toBe('th')
  })

  it('one that places no words puts them where the usual slide has them, in its own size', () => {
    expect(placingTheme(theme({ textRect: null })).textRect).toEqual({ x: 96, y: 108, w: 1728, h: 864 })
    expect(placingTheme(theme({ textRect: null, size: WIDE })).textRect).toEqual({ x: 192, y: 108, w: 3456, h: 864 })
    expect(themeItemSlide(slide([text('t', 'Text', { x: 0, y: 0, w: 9, h: 9 })]), theme({ textRect: null, size: WIDE })).layers[0].rect).toEqual({
      x: 96,
      y: 108,
      w: 1728,
      h: 864
    })
  })

  it('its sample is in its own size', () => {
    const sample = themeSampleSlide(theme({ size: UHD, textRect: { x: 0, y: 0, w: 3840, h: 400 } }))
    expect(sizeOf(sample)).toEqual(UHD)
    expect(sample.layers[0].rect).toEqual({ x: 0, y: 0, w: 3840, h: 400 })
  })
})

describe('what of a screen a slide covers', () => {
  const full = (over: Partial<Slide>): Slide => slide([], { background: { type: 'solid', value: '#102030' }, ...over })

  it('one of the screen’s shape covers it', () => {
    expect(coverKey(slideParts(full({}), 's'))).not.toBeNull()
    expect(coverKey(slideParts(full({ size: UHD }), 's'))).not.toBeNull()
    expect(coverKey(slideParts(full({ size: WIDE }), 's', undefined, WIDE), WIDE)).not.toBeNull()
  })

  it('one of another shape leaves the rest showing', () => {
    expect(coverKey(slideParts(full({ size: WIDE }), 's'))).toBeNull()
    expect(coverKey(slideParts(full({}), 's', undefined, WIDE), WIDE)).toBeNull()
  })
})

describe('the editor’s document in another size', () => {
  const item = (): ServiceItem =>
    ({
      id: 'i',
      kind: 'presentation',
      name: 'Sunday',
      color: '#fff',
      slides: [slide([text('t', 'Text', { x: 96, y: 108, w: 1728, h: 864 })]), slide([], { id: 's2' })],
      tags: [],
      createdAt: 0,
      updatedAt: 0
    }) as unknown as ServiceItem

  it('a presentation’s is every slide’s, and saved with it', () => {
    const was = buildDoc(item(), null)
    const now = docInSize(was, WIDE, true)
    expect(docSize(now)).toEqual(WIDE)
    expect(now.slides.map((s) => s.size)).toEqual([WIDE, WIDE])
    const changes = itemChanges(was, now)
    expect(changes.size).toEqual(WIDE)
    expect(changes.slides?.[0].layers[0].rect.w).toBe(3456)
    // Back to the usual size: said, so the saved one goes.
    const back = itemChanges(now, docInSize(now, HD, true))
    expect('size' in back).toBe(true)
    expect(back.size).toBeUndefined()
    // Words changed and the size not: nothing said of the size.
    expect('size' in itemChanges(was, { ...was, name: 'Evening' })).toBe(false)
    expect(docInSize(was, HD, true)).toBe(was)
  })

  it('a theme’s is its one slide’s', () => {
    const doc: EditorDoc = buildDoc(null, theme())
    const now = docInSize(doc, WIDE, false)
    expect('size' in now).toBe(false)
    expect(docSize(now)).toEqual(WIDE)
    expect(themeToSlide(theme({ size: WIDE, textRect: null })).layers[0].rect).toEqual({ x: 192, y: 108, w: 3456, h: 864 })
  })
})

describe('the editor’s clipboard', () => {
  beforeEach(() => clearClipboard())

  it('a layer pasted on a slide of another size takes to it', () => {
    const l = text('t', 'Text', { x: 96, y: 108, w: 1728, h: 864 })
    copyLayers([l], 's')
    expect(clipLayers()?.[0]).toEqual(l)
    const big = clipLayers(UHD)?.[0] as TextLayer
    expect(big.rect).toEqual({ x: 192, y: 216, w: 3456, h: 1728 })
    expect(big.style.fontSize).toBe(120)
    copyLayers([big], 'other', UHD)
    expect((clipLayers(HD)?.[0] as TextLayer).rect).toEqual(l.rect)
  })

  it('between a slide and a stage layout too', () => {
    copyStageObjects([{ ...newStageObject('clock'), rect: { x: 960, y: 0, w: 960, h: 540 } }], 'layout')
    expect(clipStageObjects(WIDE)?.[0].rect).toEqual({ x: 1920, y: 0, w: 1920, h: 540 })
  })
})

describe('the stage layout editor on a page of another size', () => {
  it('adds, moves, aligns and copies within it', () => {
    const made = newStageObject('clock', WIDE)
    const usual = newStageObject('clock')
    expect(made.rect.x + made.rect.w).toBeLessThanOrEqual(3840)
    expect(made.rect.w).toBe(usual.rect.w * 2)
    expect(made.style.fontSize).toBe(usual.style.fontSize)
    const o = { ...usual, id: 'o', rect: { x: 1800, y: 0, w: 400, h: 200 } }
    expect(nudgeObjects([o], ['o'], 5000, 5000, WIDE)[0].rect).toMatchObject({ x: 3440, y: 880 })
    expect(nudgeObjects([o], ['o'], 5000, 5000)[0].rect).toMatchObject({ x: 1520, y: 880 })
    expect(alignObjects([o], ['o'], 'right', WIDE)[0].rect.x).toBe(3440)
    expect(alignObjects([o], ['o'], 'center', WIDE)[0].rect.x).toBe(1720)
    expect(copyObjects([{ ...o, rect: { x: 3440, y: 0, w: 400, h: 200 } }], 40, WIDE)[0].rect).toMatchObject({ x: 3440, y: 40 })
  })
})

describe('the deck’s cards', () => {
  it('are as tall as their slides', () => {
    const units = guessUnits(320)
    expect(shapedUnits(units, 320, 9 / 16)).toBe(units)
    // Twice as wide for its height: the picture is half as tall.
    expect(units.card - shapedUnits(units, 320, 1080 / 3840).card).toBeCloseTo((318 * 9) / 32, 3)
    expect(shapedUnits(units, 320, 1920 / 1080).card).toBeGreaterThan(units.card * 2)
  })
})

describe('sizes in files', () => {
  it('are read, and one that is none or the usual is not kept', () => {
    expect(coerceSlide({ id: 'a', layers: [], size: { width: 3840, height: 1080 } })?.size).toEqual(WIDE)
    expect(coerceSlide({ id: 'a', layers: [], size: { width: 1920, height: 1080 } })?.size).toBeUndefined()
    expect(coerceSlide({ id: 'a', layers: [], size: { width: 0, height: 1080 } })?.size).toBeUndefined()
    expect(coerceTheme({ id: 't', name: 'T', size: { width: 3840, height: 2160 } })?.size).toEqual(UHD)
    expect(coerceTheme({ id: 't', name: 'T', size: 'big' })?.size).toBeUndefined()
  })

  it('a presentation’s slides are all in its size', () => {
    const read = coerceItem({
      id: 'i',
      name: 'Mixed',
      size: WIDE,
      slides: [
        { id: 'a', layers: [text('t', 'Text', { x: 96, y: 108, w: 1728, h: 864 })] },
        { id: 'b', layers: [], size: WIDE }
      ]
    })
    expect(read?.size).toEqual(WIDE)
    expect(read?.slides.map((s) => s.size)).toEqual([WIDE, WIDE])
    expect(read?.slides[0].layers[0].rect).toEqual({ x: 192, y: 108, w: 3456, h: 864 })
    // It says nothing, and its slides agree.
    expect(coerceItem({ id: 'i', slides: [{ id: 'b', layers: [], size: WIDE }] })?.size).toEqual(WIDE)
    expect(coerceItem({ id: 'i', slides: [{ id: 'b', layers: [] }] })?.size).toBeUndefined()
  })

  it('a stage layout’s objects stay on its page', () => {
    const at = (size: unknown) =>
      coerceStageLayout({ id: 'l', name: 'L', size, objects: [{ id: 'o', kind: 'clock', rect: { x: 3000, y: 0, w: 600, h: 200 } }] })?.objects[0].rect
    expect(at(WIDE)).toEqual({ x: 3000, y: 0, w: 600, h: 200 })
    expect(at(undefined)).toEqual({ x: 1320, y: 0, w: 600, h: 200 })
  })

  it('HTML keeps how large it is drawn', () => {
    const html = { id: 'h', kind: 'html', name: 'H', rect: { x: 0, y: 0, w: 10, h: 10 }, html: '<b>x</b>', css: '' }
    expect(coerceLayer({ ...html, zoom: 2 })).toMatchObject({ zoom: 2 })
    expect(coerceLayer({ ...html, zoom: 1 })).not.toHaveProperty('zoom')
    expect(coerceLayer({ ...html, zoom: 'x' })).not.toHaveProperty('zoom')
  })
})
