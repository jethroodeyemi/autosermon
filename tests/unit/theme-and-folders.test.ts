/**
 * Applying a theme to an item, and folders as a tree.
 *
 * A theme applied to an item used to take only its background and text style,
 * although its card says "Layers added to every slide" — so a church's logo
 * went on no slide. And applying it again must not stack a second logo.
 */
import { describe, expect, it } from 'vitest'
import type { Folder, Layer, Theme } from '../../src/shared/types'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import { applyThemeToSlide, copiedLayerId, isThemeLayer, themeItemSlide } from '../../src/renderer/src/lib/theme'
import { folderTree } from '../../src/renderer/src/lib/folders'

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

const theme = (id: string, layers: Layer[]): Theme => ({
  id,
  name: id,
  system: false,
  active: true,
  background: { type: 'solid', value: '#123456' },
  textStyle: defaultTextStyle({ color: '#fedcba' }),
  textRect: { x: 100, y: 800, w: 1720, h: 200 },
  layers,
  sampleText: 'Sample',
  createdAt: 0,
  updatedAt: 0
})

describe('themeItemSlide', () => {
  it('adds the theme layers and moves the words where the theme puts them', () => {
    const slide = themeItemSlide(textSlide('Amazing grace'), theme('t1', [logo]))
    expect(slide.background.value).toBe('#123456')
    const text = slide.layers.find((l) => l.kind === 'text')!
    expect(text.rect).toEqual({ x: 100, y: 800, w: 1720, h: 200 })
    expect(slide.layers.filter(isThemeLayer)).toHaveLength(1)
  })

  it('replaces its own layers when applied again, or when another theme is', () => {
    const once = themeItemSlide(textSlide('Amazing grace'), theme('t1', [logo]))
    const twice = themeItemSlide(once, theme('t1', [logo]))
    expect(twice.layers.filter(isThemeLayer)).toHaveLength(1)
    const other = themeItemSlide(twice, theme('t2', []))
    expect(other.layers.filter(isThemeLayer)).toHaveLength(0)
    expect(other.layers.filter((l) => l.kind === 'text')).toHaveLength(1)
  })

  it('keeps a stamped layer recognisable through a copy', () => {
    const once = themeItemSlide(textSlide('x'), theme('t1', [logo]))
    const stamped = once.layers.find(isThemeLayer)!
    expect(copiedLayerId(stamped, () => 'fresh')).toBe(stamped.id)
    expect(copiedLayerId(once.layers[0], () => 'fresh')).toBe('fresh')
  })

  it('gives way to a screen theme, which brings its own layers', () => {
    const itemThemed = themeItemSlide(textSlide('x'), theme('t1', [logo]))
    const onScreen = applyThemeToSlide(itemThemed, theme('screen', []))
    expect(onScreen.layers.filter(isThemeLayer)).toHaveLength(0)
  })
})

describe('a screen theme and a presentation slide', () => {
  /*
   * On a Mac with the sample screens, a sermon presentation showed on the main
   * screen and not on Livestream or Audience: their themes took each slide's
   * picture away and set its words as a lower third over the media.
   */
  const words = textSlide('Point one')
  const picture: Layer = { ...logo, id: 'pic', kind: 'image', name: 'Picture', assetId: 'a1' } as unknown as Layer

  it('leaves a slide with its own picture background as it was made', () => {
    const slide = { ...words, background: { type: 'image' as const, value: '', assetId: 'a1' } }
    expect(applyThemeToSlide(slide, theme('lower-third', []))).toBe(slide)
  })

  it('leaves a slide with a picture or video on it as it was made', () => {
    const slide = { ...words, layers: [...words.layers, picture] }
    expect(applyThemeToSlide(slide, theme('lower-third', []))).toBe(slide)
    const video = { ...words, layers: [...words.layers, { ...picture, kind: 'video' } as Layer] }
    expect(applyThemeToSlide(video, theme('lower-third', []))).toBe(video)
  })

  it('still sets words alone in the screen’s look', () => {
    const onScreen = applyThemeToSlide(words, theme('lower-third', []))
    expect(onScreen.background).toEqual({ type: 'solid', value: '#123456' })
    expect(onScreen.layers.find((l) => l.kind === 'text')?.rect).toEqual({ x: 100, y: 800, w: 1720, h: 200 })
  })

  it('counts a logo the item theme stamped as words, not as the slide’s own picture', () => {
    const stamped = themeItemSlide(words, theme('t1', [{ ...picture, id: 'brand' }]))
    expect(stamped.layers.some(isThemeLayer)).toBe(true)
    expect(applyThemeToSlide(stamped, theme('lower-third', []))).not.toBe(stamped)
  })
})

describe('folderTree', () => {
  it('puts each folder under its parent, a step deeper', () => {
    const folders: Folder[] = [
      { id: 'songs', name: 'Songs', parentId: null },
      { id: 'hymns', name: 'Hymns', parentId: 'songs' },
      { id: 'decks', name: 'Presentations', parentId: null },
      { id: 'old', name: 'Old hymns', parentId: 'hymns' }
    ]
    expect(folderTree(folders).map((r) => `${r.depth}:${r.folder.name}`)).toEqual([
      '0:Songs',
      '1:Hymns',
      '2:Old hymns',
      '0:Presentations'
    ])
  })

  it('shows a folder whose parent is gone at the top level', () => {
    expect(folderTree([{ id: 'a', name: 'A', parentId: 'missing' }]).map((r) => r.depth)).toEqual([0])
  })
})
