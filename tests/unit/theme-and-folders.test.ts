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
    // The theme's pieces lie under the slide's own words.
    expect(once.layers.findIndex(isThemeLayer)).toBeLessThan(once.layers.findIndex((l) => !isThemeLayer(l)))
    expect(copiedLayerId(once.layers.find((l) => !isThemeLayer(l))!, () => 'fresh')).toBe('fresh')
  })

  it('gives way to a screen theme, which brings its own layers', () => {
    const itemThemed = themeItemSlide(textSlide('x'), theme('t1', [logo]))
    const onScreen = applyThemeToSlide(itemThemed, theme('screen', []))
    expect(onScreen.layers.filter(isThemeLayer)).toHaveLength(0)
  })

  it('replaces the slide’s background and keeps its pictures, as ProPresenter does', () => {
    /*
     * A presentation's pictures are objects on its slides, and a screen's
     * theme restyles words: the photo on an announcement stays on the
     * livestream, while a background the theme replaces is the theme's to set.
     */
    const picture = { ...logo, id: 'photo', kind: 'image', name: 'Photo', assetId: 'a1' } as unknown as Layer
    const slide = { ...textSlide('Welcome'), background: { type: 'image' as const, value: '', assetId: 'bg' } }
    const onScreen = applyThemeToSlide({ ...slide, layers: [picture, ...slide.layers] }, theme('lower-third', []))
    expect(onScreen.background).toEqual({ type: 'solid', value: '#123456' })
    expect(onScreen.layers.find((l) => l.id === 'photo')).toBe(picture)
  })
})

describe('folderTree', () => {
  it('puts each folder under its parent, a step deeper, A to Z beside the folders next to it', () => {
    const folders: Folder[] = [
      { id: 'songs', name: 'Songs', parentId: null },
      { id: 'hymns', name: 'Hymns', parentId: 'songs' },
      { id: 'decks', name: 'Presentations', parentId: null },
      { id: 'old', name: 'Old hymns', parentId: 'hymns' },
      { id: 'carols', name: 'carols', parentId: 'songs' },
      { id: 'y10', name: 'Year 10', parentId: null },
      { id: 'y9', name: 'Year 9', parentId: null }
    ]
    expect(folderTree(folders).map((r) => `${r.depth}:${r.folder.name}`)).toEqual([
      '0:Presentations',
      '0:Songs',
      '1:carols',
      '1:Hymns',
      '2:Old hymns',
      '0:Year 9',
      '0:Year 10'
    ])
  })

  it('shows a folder whose parent is gone at the top level', () => {
    expect(folderTree([{ id: 'a', name: 'A', parentId: 'missing' }]).map((r) => r.depth)).toEqual([0])
  })
})
