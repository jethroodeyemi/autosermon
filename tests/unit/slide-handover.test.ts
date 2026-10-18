/**
 * What carries on from one slide to the next on the screens, and what fades.
 * See src/renderer/src/components/slide/handover.ts.
 */
import { describe, expect, it } from 'vitest'
import {
  NO_MEDIA,
  backgroundKey,
  changeBackdrop,
  changeMedia,
  coversScreen,
  mediaSeen,
  needsFrame,
  planHandover,
  type MediaUp
} from '../../src/renderer/src/components/slide/handover'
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
    const a = slide('a', [text('theme-layer:t:main', 'line one of song A'), bar('theme-layer:t:bar')])
    const b = slide('b', [text('theme-layer:t:main', 'line two of song A'), bar('theme-layer:t:bar')])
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
    // Both on the screen at once during the fade: the new one under a key of its own, not the old one's.
    expect(plan.keys.get('w')).not.toBe('w')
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
    // A new element, so the entrance plays again, and not the old one going out beneath it.
    expect(plan.keys.get('w')).not.toBe('w')
  })

  it('a theme layer with an entrance is a new element on each slide, slide after slide', () => {
    const logo = (s: string): Slide => slide(s, [bar('theme-layer:t:logo')].map((l) => ({ ...l, entrance: 'fade' }) as Layer))
    const first = planHandover(null, logo('a'))
    const second = planHandover(logo('a'), logo('b'), first.keys)
    const third = planHandover(logo('b'), logo('c'), second.keys)
    const keys = [first, second, third].map((p) => p.keys.get('theme-layer:t:logo'))
    expect(keys[1]).not.toBe(keys[0])
    expect(keys[2]).not.toBe(keys[1])
    expect([...third.fadeOut]).toEqual(['theme-layer:t:logo'])
  })

  it('a new layer is never drawn under a key the old slide’s layers were drawn under', () => {
    const a = slide('a', [text('w', 'One'), bar('old')])
    const b = slide('b', [text('w', 'Two', { rect: { x: 0, y: 0, w: 100, h: 100 } }), bar('old', '#ff0000')])
    const oldKeys = new Map([['w', 'w'], ['old', 'old']])
    const plan = planHandover(a, b, oldKeys)
    for (const k of plan.keys.values()) expect([...oldKeys.values()]).not.toContain(k)
  })

  it('the same slide changed where it stands keeps every layer the element it was, an entrance’s too', () => {
    const before = slide('z', [text('w', 'Zero', { entrance: 'rise' } as Partial<Layer>), bar('bar', '#00ff00')])
    const a = slide('a', [text('w', 'One', { entrance: 'rise' } as Partial<Layer>), bar('bar')])
    const drawn = planHandover(before, a, new Map([['w', 'w'], ['bar', 'bar']])).keys
    expect(drawn.get('w')).not.toBe('w')
    // Republished, the bar restyled in the editor: nothing is made again.
    const edited = slide('a', [text('w', 'One', { entrance: 'rise' } as Partial<Layer>), bar('bar', '#ff0000')])
    const plan = planHandover(a, edited, drawn, 'same')
    expect(plan.keys.get('w')).toBe(drawn.get('w'))
    expect(plan.keys.get('bar')).toBe(drawn.get('bar'))
  })

  it('on a cut a layer with its id on both stays its element, restyled; an entrance still plays again', () => {
    const camera = (id: string, x: number): Layer =>
      ({ ...bar(id), kind: 'videoInput', inputId: 'cam', fit: 'cover', radius: 0, rect: { x, y: 0, w: 640, h: 360 } }) as unknown as Layer
    const a = slide('a', [camera('theme-layer:t:cam', 0), text('w', 'One', { entrance: 'rise' } as Partial<Layer>)])
    const b = slide('b', [camera('theme-layer:t:cam', 1200), text('w', 'Two', { entrance: 'rise' } as Partial<Layer>)])
    const drawn = new Map([['theme-layer:t:cam', 'cam-key'], ['w', 'w']])
    const cut = planHandover(a, b, drawn, 'cut')
    expect(cut.keys.get('theme-layer:t:cam')).toBe('cam-key')
    expect(cut.keys.get('w')).not.toBe('w')
    // Faded, the moved camera is a new element over the old one going.
    expect(planHandover(a, b, drawn, 'fade').keys.get('theme-layer:t:cam')).not.toBe('cam-key')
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

describe('what a background is drawn from', () => {
  const clip: Background = { type: 'video', value: '', assetId: 'v1', fit: 'cover', loop: true, autoplay: true, muted: true }

  it('the same video, refitted or dimmed, is the same element', () => {
    expect(backgroundKey({ ...clip, fit: 'contain', dim: 0.4 })).toBe(backgroundKey(clip))
    expect(backgroundKey({ ...clip, assetId: 'v2' })).not.toBe(backgroundKey(clip))
  })

  it('a colour is its own; nothing at all is nothing, however it is spelt', () => {
    expect(backgroundKey(solid('#ff0000'))).not.toBe(backgroundKey(solid('#00ff00')))
    expect(backgroundKey({ type: 'none', value: '' })).toBe('')
    expect(backgroundKey(solid('transparent'))).toBe('')
    expect(backgroundKey(null)).toBe('')
  })

  it('only a picture or a video is waited for', () => {
    expect(needsFrame(clip)).toBe(true)
    expect(needsFrame({ type: 'image', value: '', assetId: 'p' })).toBe(true)
    expect(needsFrame(solid('#204060'))).toBe(false)
    expect(needsFrame({ type: 'image', value: 'transparent' })).toBe(false)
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

describe('a slide’s background, one slide to the next', () => {
  const photo = (id: string): Background => ({ type: 'image', value: '', assetId: id, fit: 'cover' })
  const clip = (id: string): Background => ({ type: 'video', value: '', assetId: id, fit: 'cover', loop: true, autoplay: true, muted: true })

  it('a new picture or video waits unseen over the one showing', () => {
    expect(changeBackdrop(photo('a'), null, clip('b'))).toEqual({ changes: true, going: photo('a'), waiting: true })
    // A colour is seen at once.
    expect(changeBackdrop(photo('a'), null, solid('#102030'))).toEqual({ changes: true, going: photo('a'), waiting: false })
  })

  it('the one showing, refitted or dimmed, changes where it stands', () => {
    expect(changeBackdrop(clip('a'), null, { ...clip('a'), fit: 'contain', dim: 0.4 })).toEqual({ changes: false, going: null, waiting: false })
  })

  it('stepped on while the last is unseen: the one showing stays beneath, not the unseen one', () => {
    // A, then B, then C before B could be seen: A is what the screen still shows.
    expect(changeBackdrop(clip('a'), clip('b'), clip('c'))).toEqual({ changes: true, going: clip('a'), waiting: true })
    // On to a colour: A stays beneath until it is in, and there is nothing to wait for.
    expect(changeBackdrop(clip('a'), clip('b'), solid('#102030'))).toEqual({ changes: true, going: clip('a'), waiting: false })
  })

  it('back to the one showing before the unseen one could be seen: that one, with nothing to wait for', () => {
    expect(changeBackdrop(clip('a'), clip('b'), clip('a'))).toEqual({ changes: false, going: null, waiting: false })
  })

  it('on to another slide with the background still unseen: it is still waited for, over the one showing', () => {
    expect(changeBackdrop(clip('a'), clip('b'), { ...clip('b'), dim: 0.2 })).toEqual({ changes: true, going: clip('a'), waiting: true })
  })

  it('from nothing, nothing stays beneath', () => {
    expect(changeBackdrop(null, null, clip('a'))).toEqual({ changes: true, going: null, waiting: true })
    expect(changeBackdrop({ type: 'none', value: '' }, null, photo('a'))).toEqual({ changes: true, going: null, waiting: true })
    // The first slide's background unseen, and the operator on to the next.
    expect(changeBackdrop(null, clip('a'), clip('b'))).toEqual({ changes: true, going: null, waiting: true })
    expect(changeBackdrop(null, null, { type: 'none', value: '' })).toEqual({ changes: false, going: null, waiting: false })
  })
})

describe('the media layer, one background to the next', () => {
  const up = (key: string, media: Background, at = 1): MediaUp => ({ key, media, at, pausedAt: undefined })
  const photo = (id: string): MediaUp => up(`image|${id}`, { type: 'image', value: '', assetId: id })
  const clip = (id: string): MediaUp => up(`video|${id}`, { type: 'video', value: '', assetId: id, loop: true, autoplay: true, muted: true })

  it('a new picture waits unseen above the last one, which goes once it can be seen', () => {
    const a = mediaSeen(changeMedia(NO_MEDIA, photo('a')), 'image|a')
    expect(a).toMatchObject({ up: photo('a'), going: null, waiting: false })
    const b = changeMedia(a, clip('b'))
    expect(b).toMatchObject({ up: clip('b'), going: photo('a'), waiting: true })
    expect(mediaSeen(b, 'video|b')).toMatchObject({ up: clip('b'), going: null, waiting: false })
  })

  it('the first one up waits unseen with nothing beneath it', () => {
    expect(changeMedia(NO_MEDIA, clip('a'))).toEqual({ up: clip('a'), going: null, waiting: true })
  })

  it('the same one refitted, dimmed or moved on its clock changes where it stands', () => {
    const a = mediaSeen(changeMedia(NO_MEDIA, clip('a')), 'video|a')
    const moved = changeMedia(a, { ...clip('a'), media: { ...clip('a').media, fit: 'contain', dim: 0.3 }, pausedAt: 4 })
    expect(moved.going).toBeNull()
    expect(moved.waiting).toBe(false)
    expect(moved.up?.pausedAt).toBe(4)
  })

  it('the one going keeps its own clock', () => {
    const a = mediaSeen(changeMedia(NO_MEDIA, up('video|a', clip('a').media, 100)), 'video|a')
    expect(changeMedia(a, up('video|b', clip('b').media, 900)).going?.at).toBe(100)
  })

  it('a change while the last is still unseen keeps the one showing beneath', () => {
    const a = mediaSeen(changeMedia(NO_MEDIA, photo('a')), 'image|a')
    const c = changeMedia(changeMedia(a, photo('b')), photo('c'))
    expect(c).toMatchObject({ up: photo('c'), going: photo('a'), waiting: true })
    // The one unseen being seen late changes nothing.
    expect(mediaSeen(c, 'image|b')).toBe(c)
  })

  it('back to the one showing is that one, with nothing to wait for', () => {
    const a = mediaSeen(changeMedia(NO_MEDIA, photo('a')), 'image|a')
    expect(changeMedia(changeMedia(a, photo('b')), photo('a'))).toEqual({ up: photo('a'), going: null, waiting: false })
  })

  it('a colour is not waited for, and a clear is at once', () => {
    const a = mediaSeen(changeMedia(NO_MEDIA, photo('a')), 'image|a')
    expect(changeMedia(a, up('solid|#204060', solid('#204060')))).toMatchObject({ going: null, waiting: false })
    expect(changeMedia(changeMedia(a, photo('b')), null)).toBe(NO_MEDIA)
  })
})
