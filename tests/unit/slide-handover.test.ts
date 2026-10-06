/**
 * What carries on from one slide to the next on the screens, and what fades.
 * See src/renderer/src/components/slide/handover.ts.
 */
import { describe, expect, it } from 'vitest'
import { coversScreen, planHandover } from '../../src/renderer/src/components/slide/handover'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Background, Layer, Slide } from '../../src/shared/types'

const text = (id: string, words: string, extra: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'text',
    name: 'Text',
    rect: { x: 160, y: 700, w: 1600, h: 200 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: words,
    style: defaultTextStyle({ fontSize: 72, boxBackground: '#102030', boxOpacity: 72 }),
    highlights: [],
    linkedKey: null,
    ...extra
  }) as Layer

const bar = (id: string, fill = '#123456'): Layer =>
  ({
    id,
    kind: 'shape',
    name: 'Bar',
    rect: { x: 0, y: 900, w: 1920, h: 180 },
    rotation: 0,
    opacity: 0.8,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill,
    stroke: null,
    radius: 0
  }) as Layer

const solid = (value: string): Background => ({ type: 'solid', value })
const slide = (id: string, layers: Layer[], background: Background = solid('#204060')): Slide => ({
  id,
  kind: 'text',
  background,
  transition: { kind: 'fade', duration: 600 },
  layers
})

describe('one slide to the next', () => {
  it('a theme’s box with new words carries on, with nothing fading', () => {
    const a = slide('a', [text('theme-layer:t:main', 'Amazing grace'), bar('theme-layer:t:bar')])
    const b = slide('b', [text('theme-layer:t:main', 'How sweet the sound'), bar('theme-layer:t:bar')])
    const plan = planHandover(a, b)
    expect(plan.fadeIn.size).toBe(0)
    expect(plan.fadeOut.size).toBe(0)
    expect(plan.background).toBe(false)
    expect(plan.keys.get('theme-layer:t:main')).toBe('theme-layer:t:main')
  })

  it('a slide’s own box, with its own id on every slide, carries on as the same element', () => {
    const a = slide('a', [text('a-words', 'Welcome')])
    const b = slide('b', [text('b-words', 'Notices')])
    const plan = planHandover(a, b, new Map([['a-words', 'first-key']]))
    expect(plan.fadeIn.size).toBe(0)
    expect(plan.fadeOut.size).toBe(0)
    // Drawn as the element the old one was.
    expect(plan.keys.get('b-words')).toBe('first-key')
  })

  it('a box that moves or restyles fades: the new one in, the old one out', () => {
    const a = slide('a', [text('w', 'One')])
    const b = slide('b', [text('w', 'Two', { rect: { x: 160, y: 100, w: 1600, h: 200 } })])
    const plan = planHandover(a, b)
    expect([...plan.fadeIn]).toEqual(['w'])
    expect([...plan.fadeOut]).toEqual(['w'])
    // Both on the screen at once during the fade: the new one under its own key.
    expect(plan.keys.get('w')).toBe('w')
  })

  it('a layer only on the new slide fades in; one only on the old fades out', () => {
    const a = slide('a', [text('w', 'One'), bar('old-bar')])
    const b = slide('b', [text('w', 'Two'), bar('new-bar', '#ff0000')])
    const plan = planHandover(a, b)
    expect([...plan.fadeIn]).toEqual(['new-bar'])
    expect([...plan.fadeOut]).toEqual(['old-bar'])
  })

  it('a layer drawn the same on both carries on, whatever its id', () => {
    const a = slide('a', [bar('a-bar')])
    const b = slide('b', [bar('b-bar')])
    const plan = planHandover(a, b)
    expect(plan.fadeIn.size + plan.fadeOut.size).toBe(0)
    expect(plan.keys.get('b-bar')).toBe('a-bar')
  })

  it('a new background fades in over the old; the same one carries on', () => {
    const words = [text('w', 'One')]
    expect(planHandover(slide('a', words), slide('b', words, solid('#ff0000'))).background).toBe(true)
    expect(planHandover(slide('a', words), slide('b', words)).background).toBe(false)
    // The same video, fitted the same: it carries on, still playing.
    const video: Background = { type: 'video', value: '', assetId: 'v1', fit: 'cover', loop: true, autoplay: true, muted: true }
    expect(planHandover(slide('a', words, video), slide('b', words, { ...video })).background).toBe(false)
  })

  it('from nothing, everything fades in', () => {
    const plan = planHandover(null, slide('b', [text('w', 'One'), bar('bar')]))
    expect([...plan.fadeIn].sort()).toEqual(['bar', 'w'])
    expect(plan.background).toBe(true)
  })

  it('a layer with an entrance makes it on every slide', () => {
    const a = slide('a', [text('w', 'One', { entrance: 'rise' } as Partial<Layer>)])
    const b = slide('b', [text('w', 'Two', { entrance: 'rise' } as Partial<Layer>)])
    const plan = planHandover(a, b)
    expect([...plan.fadeIn]).toEqual(['w'])
  })

  it('keys stay unique when a new layer has an old key’s id', () => {
    // The old box carries on as the new 'x'; the new layer called 'a' cannot be drawn as 'a' too.
    const a = slide('a', [text('a', 'Words')])
    const b = slide('b', [text('x', 'More words'), bar('a')])
    const plan = planHandover(a, b)
    expect(plan.keys.get('x')).toBe('a')
    expect(plan.keys.get('a')).not.toBe('a')
    expect(new Set(plan.keys.values()).size).toBe(plan.keys.size)
  })

  it('a hidden layer is neither carried nor faded', () => {
    const a = slide('a', [text('w', 'One'), { ...bar('b'), visible: false } as Layer])
    const b = slide('b', [text('w', 'Two')])
    expect(planHandover(a, b).fadeOut.size).toBe(0)
  })
})

describe('whether a background covers the old one', () => {
  it('an opaque colour, gradient, or a picture filling the screen does', () => {
    expect(coversScreen(solid('#204060'))).toBe(true)
    expect(coversScreen({ type: 'gradient', value: 'linear-gradient(#000, #fff)' })).toBe(true)
    expect(coversScreen({ type: 'image', value: '', assetId: 'p' })).toBe(true)
    expect(coversScreen({ type: 'video', value: '', assetId: 'v', fit: 'blur' })).toBe(true)
  })

  it('none, a see-through colour, or a picture fitted inside it does not', () => {
    expect(coversScreen({ type: 'none', value: '' })).toBe(false)
    expect(coversScreen(solid('transparent'))).toBe(false)
    expect(coversScreen(solid('rgba(0,0,0,.5)'))).toBe(false)
    expect(coversScreen(solid('#00000080'))).toBe(false)
    expect(coversScreen({ type: 'image', value: '', assetId: 'p', fit: 'contain' })).toBe(false)
  })
})
