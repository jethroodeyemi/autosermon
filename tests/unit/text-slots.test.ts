/**
 * A theme's named text boxes (shared/text-slots.ts): which box a slide's text
 * box takes, by name, by what its name says it is, and otherwise the main
 * one; what it takes; and the names the app gives its own boxes.
 */
import { describe, expect, it } from 'vitest'
import { builtInThemes, defaultTextStyle, textSlide } from '../../src/shared/defaults'
import { matchSlots, normalName, roleOf, themeTextLayers, freeName, MAIN_SLOT } from '../../src/shared/text-slots'
import { slideThemeId, themeItemSlide, themeSampleSlide } from '../../src/shared/theming'
import { verseSlide } from '../../src/shared/verse-slide'
import { applyThemeToSlide } from '../../src/renderer/src/lib/theme'
import { coerceTheme } from '../../src/main/services/formats'
import { nameTextBoxes } from '../../src/main/services/library'
import type { Layer, Slide, TextLayer, Theme } from '../../src/shared/types'

const box = (id: string, name: string, text = name, rect = { x: 100, y: 100, w: 800, h: 200 }): TextLayer => ({
  id,
  kind: 'text',
  name,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle({ fontSize: 50, color: '#123456' }),
  highlights: [],
  linkedKey: null
})

const TITLE_RECT = { x: 96, y: 40, w: 1728, h: 120 }
const WORDS_RECT = { x: 96, y: 300, w: 1728, h: 600 }

const theme = (over: Partial<Theme> = {}): Theme => ({
  id: 'th',
  name: 'Points',
  system: false,
  active: true,
  background: { type: 'solid', value: '#000000' },
  textStyle: defaultTextStyle({ fontSize: 80, color: '#ffffff' }),
  textRect: WORDS_RECT,
  layers: [],
  sampleText: 'Words',
  textSlots: [
    { id: 't', name: 'Title', style: defaultTextStyle({ fontSize: 60, color: '#f5b942', fontWeight: 800 }), rect: TITLE_RECT, sampleText: 'A title' }
  ],
  createdAt: 0,
  updatedAt: 0,
  ...over
})

const slideWith = (layers: Layer[]): Slide => ({ ...textSlide(''), id: 's', layers })

describe('names', () => {
  it('reads case, spaces, dashes and underscores as the same name', () => {
    expect(normalName('  Points-Title ')).toBe('points title')
    expect(normalName('points_title')).toBe(normalName('Points Title'))
  })

  it('reads what a name says a box is', () => {
    expect(roleOf('points-title')).toBe('title')
    expect(roleOf('Title 1')).toBe('title')
    expect(roleOf('Heading')).toBe('title')
    expect(roleOf('Subtitle')).toBe('subtitle')
    expect(roleOf('sub-title')).toBe('subtitle')
    expect(roleOf('Verse ref')).toBe('reference')
    expect(roleOf('points-text')).toBe('text')
    expect(roleOf('Lyrics')).toBe('text')
    expect(roleOf('Content Placeholder 2')).toBe('text')
    // A line of a song says nothing about what its box is.
    expect(roleOf('Amazing grace how sweet the sound')).toBeNull()
  })

  it('gives a free name: Text, then Text 2', () => {
    expect(freeName('Text', ['Title'])).toBe('Text')
    expect(freeName('Text', ['text', 'Text 2'])).toBe('Text 3')
  })

  it('names the app’s own text box Text, as every theme’s main box is', () => {
    const slide = textSlide('Amazing grace\nhow sweet the sound')
    expect(slide.layers[0].name).toBe(MAIN_SLOT)
  })
})

describe('matching a slide’s text boxes to a theme’s', () => {
  it('a ProPresenter slide named its own way: the title takes Title and the words take Text, placed', () => {
    const t = theme()
    const out = themeTextLayers([box('w', 'points-text', 'Grace'), box('h', 'points-title', 'Point one')], t)
    const words = out.find((l) => l.id === 'w') as TextLayer
    const title = out.find((l) => l.id === 'h') as TextLayer
    expect(words.style).toEqual(t.textStyle)
    expect(words.rect).toEqual(WORDS_RECT)
    expect(title.style).toEqual(t.textSlots![0].style)
    expect(title.rect).toEqual(TITLE_RECT)
    // Their words are their own.
    expect(words.text).toBe('Grace')
    expect(title.text).toBe('Point one')
  })

  it('an exact name wins over what a name says', () => {
    const t = theme({ textSlots: [...theme().textSlots!, { id: 'p', name: 'points-title', style: defaultTextStyle({ fontSize: 33 }), rect: null, sampleText: '' }] })
    const match = matchSlots([box('h', 'Points Title')], t)
    expect(match.get('h')!.slot.name).toBe('points-title')
  })

  it('a box whose name says nothing takes the main box, as every box did before', () => {
    const t = theme()
    const out = themeTextLayers([box('a', 'Amazing grace how sweet')], t) as TextLayer[]
    expect(out[0].style).toEqual(t.textStyle)
    expect(out[0].rect).toEqual(WORDS_RECT)
  })

  it('each theme box places one slide box: two boxes called Text share the style, only the first moves', () => {
    const t = theme()
    const out = themeTextLayers([box('a', 'Text', 'one'), box('b', 'Text 2', 'two', { x: 5, y: 6, w: 7, h: 8 })], t) as TextLayer[]
    expect(out.map((l) => l.style)).toEqual([t.textStyle, t.textStyle])
    expect(out[0].rect).toEqual(WORDS_RECT)
    expect(out[1].rect).toEqual({ x: 5, y: 6, w: 7, h: 8 })
  })

  it('a box that asked by name is placed before one that only fell to the main box', () => {
    const t = theme()
    const out = themeTextLayers([box('x', 'Caption line'), box('w', 'Text')], t) as TextLayer[]
    expect(out.find((l) => l.id === 'w')!.rect).toEqual(WORDS_RECT)
    expect(out.find((l) => l.id === 'x')!.rect).toEqual({ x: 100, y: 100, w: 800, h: 200 })
  })

  it('a box’s opacity, turn and entrance come with its place', () => {
    const t = theme({ textSlots: [{ ...theme().textSlots![0], opacity: 0.5, rotation: -4, entrance: 'rise' }] })
    const out = themeTextLayers([box('h', 'Title')], t) as TextLayer[]
    expect(out[0]).toMatchObject({ opacity: 0.5, rotation: -4, entrance: 'rise' })
  })

  it('a theme with no named boxes behaves as before: the first box moves, every box takes the style', () => {
    const t = theme({ textSlots: undefined })
    const out = themeTextLayers([box('a', 'one'), box('b', 'Title')], t) as TextLayer[]
    expect(out[0].rect).toEqual(WORDS_RECT)
    expect(out[1].style).toEqual(t.textStyle)
    expect(out[1].rect).toEqual({ x: 100, y: 100, w: 800, h: 200 })
  })

  it('an item’s slide and a screen’s paint give the same boxes the same look', () => {
    const t = theme()
    const slide = slideWith([box('w', 'points-text'), box('h', 'points-title')])
    const saved = themeItemSlide(slide, t).layers.filter((l) => l.kind === 'text')
    const painted = applyThemeToSlide(slide, t).layers.filter((l) => l.kind === 'text')
    expect(painted).toEqual(saved)
  })

  it('a slide a theme made is still told to be wearing it', () => {
    const t = theme()
    const made = themeItemSlide(slideWith([box('h', 'Title'), box('w', 'Text')]), t)
    expect(slideThemeId(made, [t, theme({ id: 'other', textStyle: defaultTextStyle({ fontSize: 12 }) })])).toBe('th')
  })

  it('the theme’s sample slide shows its title as well as its words', () => {
    const sample = themeSampleSlide(theme())
    const texts = sample.layers.filter((l): l is TextLayer => l.kind === 'text')
    expect(texts.map((l) => [l.name, l.text])).toEqual([
      ['Text', 'Words'],
      ['Title', 'A title']
    ])
    expect(texts[1].rect).toEqual(TITLE_RECT)
  })
})

describe('the shipped themes', () => {
  it('each has a Title box beside its words, inside the slide', () => {
    for (const t of builtInThemes()) {
      const title = t.textSlots?.find((s) => s.name === 'Title')
      expect(title, t.name).toBeTruthy()
      const r = title!.rect!
      expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1920 && r.y + r.h <= 1080, t.name).toBe(true)
      // Not on top of the words.
      if (t.textRect) expect(r.y + r.h <= t.textRect.y || r.y >= t.textRect.y + t.textRect.h, t.name).toBe(true)
    }
  })
})

describe('a theme on disk', () => {
  it('keeps its named boxes, and drops a nameless one, a second of one name, and one called Text', () => {
    const raw = {
      ...theme(),
      textSlots: [
        { id: 'a', name: 'Title', style: { fontSize: 40 }, rect: TITLE_RECT, sampleText: 'x', opacity: 2, entrance: 'zoom' },
        { id: 'b', name: ' title ', style: {}, rect: null },
        { id: 'c', name: '', style: {} },
        { id: 'd', name: 'TEXT', style: {} },
        { id: 'e', name: 'Reference', style: {}, rect: null }
      ]
    }
    const clean = coerceTheme(raw)!
    expect(clean.textSlots!.map((s) => s.name)).toEqual(['Title', 'Reference'])
    expect(clean.textSlots![0]).toMatchObject({ rect: TITLE_RECT, opacity: 1, entrance: 'zoom' })
    expect(clean.textSlots![0].style.fontSize).toBe(40)
    expect(clean.textSlots![1].rect).toBeNull()
  })

  it('without named boxes has none', () => {
    expect(coerceTheme({ ...theme(), textSlots: [] })!.textSlots).toBeUndefined()
  })
})

describe('naming the library’s text boxes for themes', () => {
  it('a box still called by its first line becomes Text, then Text 2; a chosen name stays', () => {
    const slide = slideWith([
      box('a', 'Amazing grace', 'Amazing grace\nhow sweet'),
      box('b', 'That saved a wretch', 'That saved a wretch\nlike me'),
      box('c', 'points-title', 'Point one'),
      // Its words changed after it was named: it is left.
      box('d', 'Old first line', 'New words')
    ])
    const named = nameTextBoxes(slide)!
    expect(named.layers.map((l) => l.name)).toEqual(['Text', 'Text 2', 'points-title', 'Old first line'])
  })

  it('a slide with nothing to rename is left as it is', () => {
    expect(nameTextBoxes(slideWith([box('a', 'Text', 'words')]))).toBeNull()
  })
})

describe('the order of a theme’s pieces and a slide’s', () => {
  const banner = { ...box('banner', 'Banner'), kind: 'image', assetId: 'b1', url: null, fit: 'cover' } as unknown as Layer
  const logo = { ...box('logo', 'Logo'), kind: 'image', assetId: 'l1', url: null, fit: 'contain' } as unknown as Layer
  const photo = { ...box('photo', 'Photo'), kind: 'image', assetId: 'p1', url: null, fit: 'cover' } as unknown as Layer
  const ids = (layers: Layer[]): string[] => layers.map((l) => l.id.replace(/^theme-layer:th:/, 'theme:'))

  it('lays a theme’s pictures under the slide’s words and pictures, on screen and in the item', () => {
    /*
     * Reported from the desk: a banner a title was meant to sit on covered the
     * title, and a slide's own full-screen picture had the theme's accent bar
     * and logo drawn across it.
     */
    const t = theme({ layers: [banner, logo] })
    const slide = slideWith([photo, box('w', 'Text', 'Welcome'), box('h', 'Title', 'Notices')])
    expect(ids(applyThemeToSlide(slide, t).layers)).toEqual(['banner', 'logo', 'photo', 'w', 'h'])
    expect(ids(themeItemSlide(slide, t).layers)).toEqual(['theme:banner', 'theme:logo', 'photo', 'w', 'h'])
  })

  it('keeps a layer the theme puts in front of its boxes in front of the slide’s', () => {
    // A logo meant to stay on top; the banner under the title; the words over both.
    const t = theme({ layers: [banner, logo], stack: ['layer:banner', 'text:t', 'text:main', 'layer:logo'] })
    const slide = slideWith([photo, box('w', 'Text', 'Welcome'), box('h', 'Title', 'Notices')])
    // The slide's own picture at the bottom of its content, under its first box.
    expect(ids(applyThemeToSlide(slide, t).layers)).toEqual(['banner', 'photo', 'h', 'w', 'logo'])
  })

  it('puts a box or layer the stack does not name where a theme without one has it', () => {
    const t = theme({ layers: [banner, logo], stack: ['text:main', 'layer:banner'] })
    // The Title box joins the boxes; the logo, added since, goes to the back.
    const slide = slideWith([box('w', 'Text', 'Welcome'), box('h', 'Title', 'Notices')])
    expect(ids(applyThemeToSlide(slide, t).layers)).toEqual(['logo', 'w', 'h', 'banner'])
  })

  it('keeps the stack on disk, and drops what is not one', () => {
    const read = coerceTheme({ ...theme({ layers: [banner] }), stack: ['layer:banner', 'text:main', 'text:main', 42, 'nonsense'] })!
    expect(read.stack).toEqual(['layer:banner', 'text:main'])
    expect(coerceTheme({ ...theme(), stack: 'layer:banner' })!.stack).toBeUndefined()
  })
})

describe('a theme’s text boxes changed like any layer', () => {
  const slide = (): Slide => ({ ...textSlide('x'), layers: [box('a', 'Title', 'T'), box('b', 'Text', 'W')] })
  const shown = (s: Slide): Array<[string, boolean]> => s.layers.map((l) => [l.id, l.visible])

  it('keeps the name, hidden, locked and deleted through a save', () => {
    const kept = coerceTheme(JSON.parse(JSON.stringify(theme({ textName: 'Lyrics', textHidden: true, textLocked: true, textRemoved: true, textSlots: [{ ...theme().textSlots![0]!, hidden: true, locked: true }] }))))!
    expect(kept).toMatchObject({ textName: 'Lyrics', textHidden: true, textLocked: true, textRemoved: true })
    expect(kept.textSlots![0]).toMatchObject({ hidden: true, locked: true })
  })

  it('hides slides’ words of a hidden box, and the next theme shows them again', () => {
    const hidden = themeItemSlide(slide(), theme({ textHidden: true }))
    expect(shown(hidden)).toEqual([['a', true], ['b', false]])
    expect(shown(applyThemeToSlide(slide(), theme({ textHidden: true })))).toEqual([['a', true], ['b', false]])
    expect(shown(themeItemSlide(hidden, theme()))).toEqual([['a', true], ['b', true]])
  })

  it('leaves words hidden by hand hidden', () => {
    const s = slide()
    s.layers[1] = { ...s.layers[1]!, visible: false }
    expect(shown(themeItemSlide(themeItemSlide(s, theme({ textHidden: true })), theme()))).toEqual([['a', true], ['b', false]])
  })

  it('a renamed main box still takes what matches no other, and its own name', () => {
    const t = theme({ textName: 'Lyrics' })
    const m = matchSlots([box('a', 'Lyrics'), box('b', 'Line 1')], t)
    expect(m.get('a')!.slot.name).toBe('Lyrics')
    expect(m.get('b')!.slot.id).toBe('main')
    expect(themeSampleSlide(t).layers[0]!.name).toBe('Lyrics')
  })

  it('with the main box deleted, words take the first box left; with none, they keep their own look', () => {
    expect(matchSlots(slide().layers, theme({ textRemoved: true })).get('b')!.slot.name).toBe('Title')
    const bare = theme({ textRemoved: true, textSlots: undefined })
    const out = themeItemSlide(slide(), bare).layers as TextLayer[]
    expect(out.map((l) => l.style.color)).toEqual(['#123456', '#123456'])
    expect(themeSampleSlide(bare).layers).toEqual([])
    const verse = verseSlide({ type: 'scripture', ref: 'John 1:1', translation: 'KJV', verses: [{ book: 'John', bookIndex: 42, chapter: 1, verse: 1, text: 'In' }] } as never, bare)
    expect(verse.layers).toHaveLength(1)
  })
})
