/**
 * Verses set in a theme (shared/verse-slide.ts): the words and the
 * reference as a themed slide, in the boxes the screen's look maps them to
 * (ProPresenter's Verse and Reference), numbered and named as Settings ›
 * Bible & AI has it; an AI note and its label the same way; the reading a
 * verse belongs to, and the theme a reading moves to after a while. Also the
 * screens' hand-over when the same thing gets a new look (handover.ts, mode
 * 'same').
 */
import { describe, expect, it } from 'vitest'
import { defaultTextStyle } from '../../src/shared/defaults'
import { coerceTheme } from '../../src/main/services/formats'
import {
  NOTE_LABEL,
  noteBoxesIn,
  noteSlide,
  readingOf,
  referenceWords,
  superscript,
  themeAfter,
  verseBoxesIn,
  verseSlide,
  verseWords
} from '../../src/shared/verse-slide'
import { planHandover } from '../../src/renderer/src/components/slide/handover'
import { applyThemeToSlide } from '../../src/renderer/src/lib/theme'
import type { AiNote, Layer, ProgramContent, Slide, TextLayer, Theme, Verse } from '../../src/shared/types'

type Scripture = Extract<ProgramContent, { type: 'scripture' }>

const verse = (chapter: number, n: number, text: string, bookIndex = 42): Verse => ({
  ref: `John ${chapter}:${n}`,
  bookIndex,
  book: 'John',
  chapter,
  verse: n,
  text,
  translation: 'KJV'
})

const scripture = (verses: Verse[], ref: string, extra: Partial<Scripture> = {}): Scripture => ({
  type: 'scripture',
  verses,
  ref,
  translation: 'KJV',
  ...extra
})

const theme = (id: string, over: Partial<Theme> = {}): Theme => ({
  id,
  name: id,
  system: false,
  active: true,
  background: { type: 'none', value: '' },
  textStyle: defaultTextStyle({ fontSize: 64, color: '#ffffff' }),
  textRect: { x: 960, y: 200, w: 860, h: 600 },
  layers: [],
  sampleText: 'Words',
  createdAt: 0,
  updatedAt: 0,
  ...over
})

const withReference = (id: string, over: Partial<Theme> = {}): Theme =>
  theme(id, {
    textSlots: [
      { id: 'ref', name: 'Reference', style: defaultTextStyle({ fontSize: 40, color: '#f5b942' }), rect: { x: 960, y: 820, w: 860, h: 80 }, sampleText: 'John 3:16' }
    ],
    ...over
  })

const texts = (s: Slide): TextLayer[] => s.layers.filter((l): l is TextLayer => l.kind === 'text')

describe('verse words', () => {
  it('writes verse numbers as superscript digits', () => {
    expect(superscript(16)).toBe('¹⁶')
    expect(superscript(0)).toBe('⁰')
  })

  it('numbers every verse, a single one too, so a reading followed a verse at a time can be read along', () => {
    expect(verseWords([verse(3, 16, 'For God so loved the world')])).toBe('¹⁶\u2009For God so loved the world')
    expect(verseWords([verse(3, 16, 'One.'), verse(3, 17, 'Two.')])).toBe('¹⁶\u2009One. ¹⁷\u2009Two.')
  })

  it('numbers them in line, or not at all, as Settings › Bible & AI says', () => {
    expect(verseWords([verse(3, 16, 'One.'), verse(3, 17, 'Two.')], 'inline')).toBe('16 One. 17 Two.')
    expect(verseWords([verse(3, 16, 'One.'), verse(3, 17, 'Two.')], 'hidden')).toBe('One. Two.')
  })

  it('names the translation when asked, and always for a licensed one', () => {
    expect(referenceWords({ ref: 'John 3:16', translation: 'KJV' }, false)).toBe('John 3:16')
    expect(referenceWords({ ref: 'John 3:16', translation: 'KJV' }, true)).toBe('John 3:16 (KJV)')
    expect(referenceWords({ ref: 'John 3:16', translation: 'NIV', licensed: true }, false)).toBe('John 3:16 (NIV)')
  })
})

describe('a verse as a themed slide', () => {
  it('puts the words in the Text box and the reference in the theme’s Reference box', () => {
    const t = withReference('beside')
    const s = verseSlide(scripture([verse(3, 16, 'For God so loved the world')], 'John 3:16'), t)
    expect(s.kind).toBe('scripture')
    expect(s.background.type).toBe('none')
    expect(texts(s).map((l) => [l.name, l.text])).toEqual([
      ['Text', '¹⁶\u2009For God so loved the world'],
      ['Reference', 'John 3:16 (KJV)']
    ])
    // Themed, each box takes the theme's place and style for its name.
    const shown = applyThemeToSlide(s, t)
    const words = texts(shown).find((l) => l.name === 'Text')!
    const ref = texts(shown).find((l) => l.name === 'Reference')!
    expect(words.rect).toEqual(t.textRect)
    expect(ref.rect).toEqual(t.textSlots![0].rect)
    expect(ref.style.color).toBe('#f5b942')
  })

  it('puts the reference under the words when the theme has no box for it', () => {
    const s = verseSlide(scripture([verse(3, 16, 'For God so loved the world')], 'John 3:16', { translation: 'NIV', licensed: true }), theme('plain'))
    expect(texts(s).map((l) => l.text)).toEqual(['¹⁶\u2009For God so loved the world\n— John 3:16 (NIV)'])
  })

  it('reads the verses as Settings › Bible & AI says: no numbers, no translation but a licensed one', () => {
    const t = withReference('beside')
    const plain = { numbers: 'hidden', translation: false } as const
    const kjv = verseSlide(scripture([verse(3, 16, 'For God so loved the world')], 'John 3:16'), t, { format: plain })
    expect(texts(kjv).map((l) => l.text)).toEqual(['For God so loved the world', 'John 3:16'])
    const niv = verseSlide(scripture([verse(3, 16, 'For God so loved the world')], 'John 3:16', { translation: 'NIV', licensed: true }), t, { format: plain })
    expect(texts(niv).map((l) => l.text)).toEqual(['For God so loved the world', 'John 3:16 (NIV)'])
  })

  it('gives each verse’s words their own ids, so an entrance plays for each verse', () => {
    const t = withReference('beside')
    const a = verseSlide(scripture([verse(3, 16, 'One.')], 'John 3:16'), t)
    const b = verseSlide(scripture([verse(3, 17, 'Two.')], 'John 3:17'), t)
    expect(a.layers.map((l) => l.id)).not.toEqual(b.layers.map((l) => l.id))
    expect(a.id).not.toBe(b.id)
  })
})

describe('the boxes a screen maps a verse and a note to', () => {
  // A verse beside the camera: a Caption box for the words, a Source box for the reference, and a Title.
  const beside = theme('beside', {
    textSlots: [
      { id: 'caption', name: 'Caption', style: defaultTextStyle({ fontSize: 48 }), rect: { x: 1000, y: 300, w: 800, h: 500 }, sampleText: 'Words' },
      { id: 'source', name: 'Source', style: defaultTextStyle({ fontSize: 32 }), rect: { x: 1000, y: 850, w: 800, h: 80 }, sampleText: 'John 3:16' },
      { id: 'title', name: 'Title', style: defaultTextStyle({ fontSize: 32 }), rect: { x: 1000, y: 200, w: 800, h: 80 }, sampleText: 'Key point' }
    ]
  })
  const john = scripture([verse(3, 16, 'For God so loved the world')], 'John 3:16')

  it('sets the verse and the reference in the boxes the look names, each drawn where that box is', () => {
    const s = verseSlide(john, beside, { boxes: { verse: 'caption', reference: 'source' } })
    expect(texts(s).map((l) => [l.name, l.text])).toEqual([
      ['Caption', '¹⁶\u2009For God so loved the world'],
      ['Source', 'John 3:16 (KJV)']
    ])
    const shown = applyThemeToSlide(s, beside)
    expect(texts(shown).find((l) => l.text.includes('loved'))!.rect).toEqual(beside.textSlots![0].rect)
    expect(texts(shown).find((l) => l.text.startsWith('John'))!.rect).toEqual(beside.textSlots![1].rect)
  })

  it('leaves the reference off when the look says None, and under the words when it names the verse’s box', () => {
    expect(texts(verseSlide(john, beside, { boxes: { verse: 'caption', reference: null } })).map((l) => l.text)).toEqual([
      '¹⁶\u2009For God so loved the world'
    ])
    expect(texts(verseSlide(john, beside, { boxes: { verse: 'caption', reference: 'caption' } })).map((l) => [l.name, l.text])).toEqual([
      ['Caption', '¹⁶\u2009For God so loved the world\n— John 3:16 (KJV)']
    ])
  })

  it('falls back to the Text box and the box called Reference for a box the theme no longer has', () => {
    const t = withReference('full')
    expect(verseBoxesIn(t, { verse: 'gone', reference: 'gone' })).toMatchObject({ verse: { name: 'Text' }, reference: { name: 'Reference' } })
    expect(verseBoxesIn(t, null)).toMatchObject({ verse: { name: 'Text' }, reference: { name: 'Reference' } })
    // A theme with no Reference box: the reference goes with the words.
    expect(verseBoxesIn(theme('plain')).reference).toBeUndefined()
  })

  it('sets a note in the box the look names, and its label in the Title box unless the look says None', () => {
    const note: AiNote = { id: 'n1', text: 'Grace is received', type: 'point', at: 0, starred: false, shared: true }
    expect(noteBoxesIn(beside)).toMatchObject({ note: { name: 'Text' }, label: { name: 'Title' } })
    const s = noteSlide(note, beside, { note: 'caption' })
    expect(texts(s).map((l) => [l.name, l.text])).toEqual([
      ['Title', NOTE_LABEL.point],
      ['Caption', 'Grace is received']
    ])
    expect(texts(noteSlide(note, beside, { note: 'caption', label: null })).map((l) => l.name)).toEqual(['Caption'])
    // A label in the note's own box is no label.
    expect(noteBoxesIn(beside, { note: 'caption', label: 'caption' }).label).toBeNull()
  })
})

describe('the reading a verse belongs to', () => {
  it('is its chapter and translation', () => {
    const a = scripture([verse(3, 16, 'One.')], 'John 3:16')
    const b = scripture([verse(3, 17, 'Two.')], 'John 3:17')
    const c = scripture([verse(4, 1, 'Three.')], 'John 4:1')
    expect(readingOf(a)).toBe(readingOf(b))
    expect(readingOf(a)).not.toBe(readingOf(c))
    expect(readingOf(a)).not.toBe(readingOf({ ...a, translation: 'NIV' }))
  })
})

describe('the theme a reading moves to', () => {
  const full = withReference('full', { next: { themeId: 'beside', after: 8 } })
  const beside = withReference('beside')
  const all = [full, beside]

  it('stays in the chosen theme until its time is up, then moves', () => {
    expect(themeAfter(full, all, 0).id).toBe('full')
    expect(themeAfter(full, all, 7.9).id).toBe('full')
    expect(themeAfter(full, all, 8).id).toBe('beside')
    expect(themeAfter(full, all, 120).id).toBe('beside')
  })

  it('stays where it is when the theme it moves to is gone, or is itself', () => {
    expect(themeAfter(full, [full], 30).id).toBe('full')
    const self = withReference('self', { next: { themeId: 'self', after: 0 } })
    expect(themeAfter(self, [self], 30).id).toBe('self')
  })

  it('moves once only, so two themes that name each other do not go round', () => {
    const back = withReference('beside', { next: { themeId: 'full', after: 1 } })
    expect(themeAfter(full, [full, back], 60).id).toBe('beside')
  })

  it('is kept by the library, pulled inside its limits, and never names the theme itself', () => {
    expect(coerceTheme({ ...full, next: { themeId: 'beside', after: 9999 } })!.next).toEqual({ themeId: 'beside', after: 600 })
    expect(coerceTheme({ ...full, next: { themeId: 'beside', after: -3 } })!.next).toEqual({ themeId: 'beside', after: 0 })
    expect(coerceTheme({ ...full, next: { themeId: 'full', after: 8 } })!.next ?? null).toBeNull()
    expect(coerceTheme({ ...full, next: null })!.next ?? null).toBeNull()
  })
})

describe('the same thing in a new look', () => {
  const panel = (id: string, rect: Layer['rect']): Layer =>
    ({ id, kind: 'shape', name: 'Panel', rect, rotation: 0, opacity: 1, visible: true, locked: false, shape: 'rectangle', fill: '#102030', stroke: null, radius: 0 }) as Layer
  const camera = (id: string, rect: Layer['rect'], name = 'Camera'): Layer =>
    ({ id, kind: 'videoInput', name, rect, rotation: 0, opacity: 1, visible: true, locked: false, inputId: 'cam', fit: 'cover', mirror: false }) as unknown as Layer
  const slideOf = (id: string, layers: Layer[]): Slide => ({ id, kind: 'scripture', background: { type: 'none', value: '' }, transition: { kind: 'none', duration: 0 }, layers })

  it('keeps a layer of the same name and kind as the same element, moved', () => {
    const was = slideOf('v', [panel('full:panel', { x: 0, y: 0, w: 1920, h: 1080 }), camera('full:cam', { x: 0, y: 0, w: 10, h: 10 })])
    const now = slideOf('v', [panel('beside:panel', { x: 960, y: 0, w: 960, h: 1080 }), camera('beside:cam', { x: 0, y: 0, w: 960, h: 1080 })])
    const plan = planHandover(was, now, new Map(), 'same')
    expect(plan.keys.get('beside:panel')).toBe('full:panel')
    expect(plan.keys.get('beside:cam')).toBe('full:cam')
    expect(plan.fadeIn.size).toBe(0)
    expect(plan.fadeOut.size).toBe(0)
  })

  it('does not take unnamed layers, or layers of another kind, for the same one', () => {
    const was = slideOf('v', [panel('a', { x: 0, y: 0, w: 100, h: 100 }), { ...camera('b', { x: 0, y: 0, w: 10, h: 10 }), name: '' } as Layer])
    // Each in a new place, so only a name could make them the same.
    const now = slideOf('v', [camera('c', { x: 300, y: 300, w: 50, h: 50 }, 'Panel'), { ...camera('d', { x: 500, y: 500, w: 20, h: 20 }), name: '' } as Layer])
    const plan = planHandover(was, now, new Map(), 'same')
    expect(plan.keys.get('c')).not.toBe('a')
    expect(plan.keys.get('d')).not.toBe('b')
    expect([...plan.fadeIn].sort()).toEqual(['c', 'd'])
    expect([...plan.fadeOut].sort()).toEqual(['a', 'b'])
  })
})
