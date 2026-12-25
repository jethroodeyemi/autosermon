/**
 * The screen plugged into an ATEM for its graphics: whether a look fills it
 * edge to edge (shared/cover.ts), the key colour found in its picture, the
 * switcher keying its input, and the settings for it.
 */
import { describe, expect, it } from 'vitest'
import { cameraBoxes, coverKey, keyShare, opaqueColor, opaqueFill, opaqueGradient, slideParts, solidBackground, hexRgb, type SolidPart } from '../../src/shared/cover'
import { coerceStreamSettings, defaultStreamSettings, keyedOnAir } from '../../src/shared/stream'
import { BROADCAST, broadcastLooks, dummyBrand } from '../fixtures/broadcast-looks'
import { applyThemeToSlide } from '../../src/renderer/src/lib/theme'
import { verseSlide } from '../../src/shared/verse-slide'
import type { SwitcherView } from '../../src/shared/switcher'
import type { Layer, ProgramContent, Slide } from '../../src/shared/types'

const part = (key: string, x: number, y: number, w: number, h: number): SolidPart => ({ key, rect: { x, y, w, h } })

describe('solid colours and fills', () => {
  it('tells a colour nothing shows through', () => {
    for (const c of ['#fff', '#14213d', '#14213dff', '#fffF', 'rgb(1, 2, 3)', 'rgba(1,2,3,1)', 'rgb(1 2 3 / 100%)', 'white', 'hsl(10 20% 30%)']) {
      expect(opaqueColor(c), c).toBe(true)
    }
    for (const c of ['transparent', '#14213de6', '#fff8', 'rgba(1,2,3,0.9)', 'rgb(1 2 3 / 50%)', 'hsla(1, 2%, 3%, .5)', '', 'var(--x)']) {
      expect(opaqueColor(c), c).toBe(false)
    }
  })

  it('tells a gradient whose every stop is solid', () => {
    expect(opaqueGradient('linear-gradient(135deg, #14213d, #0b1222)')).toBe(true)
    expect(opaqueGradient('linear-gradient(135deg, #14213d 0%, rgba(0,0,0,1) 100%)')).toBe(true)
    expect(opaqueGradient('linear-gradient(transparent, #000)')).toBe(false)
    expect(opaqueGradient('radial-gradient(circle, rgba(0,0,0,.5), #000)')).toBe(false)
    expect(opaqueFill('linear-gradient(#000, #111)')).toBe(true)
    expect(opaqueFill('#000')).toBe(true)
  })

  it('tells a background that paints the whole frame', () => {
    expect(solidBackground({ type: 'none', value: '' })).toBe(false)
    expect(solidBackground({ type: 'solid', value: '#000' })).toBe(true)
    expect(solidBackground({ type: 'solid', value: 'transparent' })).toBe(false)
    expect(solidBackground({ type: 'image', value: '', assetId: 'a' })).toBe(true)
    expect(solidBackground({ type: 'image', value: '', assetId: 'a', fit: 'contain' })).toBe(false)
    expect(solidBackground({ type: 'video', value: '', assetId: 'v' })).toBe(true)
  })
})

describe('filling the frame', () => {
  it('needs the parts to reach every edge', () => {
    expect(coverKey([part('a', 0, 0, 1920, 1080)])).toBe('a')
    expect(coverKey([part('a', 0, 0, 1920, 1079)])).toBeNull()
    expect(coverKey([part('a', -10, -10, 2000, 1200)])).toBe('a')
    expect(coverKey([])).toBeNull()
  })

  it('takes boxes side by side, with no gap between', () => {
    expect(coverKey([part('cam', 0, 0, 1056, 1080), part('panel', 1056, 0, 864, 1080)])).toBe('cam\npanel')
    expect(coverKey([part('cam', 0, 0, 1055, 1080), part('panel', 1056, 0, 864, 1080)])).toBeNull()
    // Four quarters, overlapping.
    expect(coverKey([part('a', 0, 0, 1000, 600), part('b', 900, 0, 1020, 600), part('c', 0, 500, 1000, 580), part('d', 900, 500, 1020, 580)])).not.toBeNull()
    // A hole in the middle.
    expect(coverKey([part('top', 0, 0, 1920, 500), part('bottom', 0, 600, 1920, 480), part('left', 0, 0, 900, 1080), part('right', 1000, 0, 920, 1080)])).toBeNull()
  })

  it('leaves out parts off the frame, and keys the same parts the same way in any order', () => {
    const a = coverKey([part('x', 0, 0, 1920, 1080), part('off', 3000, 0, 10, 10)])
    expect(a).toBe('x')
    expect(coverKey([part('b', 960, 0, 960, 1080), part('a', 0, 0, 960, 1080)])).toBe(coverKey([part('a', 0, 0, 960, 1080), part('b', 960, 0, 960, 1080)]))
  })
})

describe('the broadcast looks on the graphics screen', () => {
  const cameraId = 'cam-1'
  const looks = broadcastLooks(dummyBrand({ name: 'Grace Chapel' }), cameraId, 1)
  const theme = (id: string) => looks.themes.find((t) => t.id === id)!
  const verse: Extract<ProgramContent, { type: 'scripture' }> = {
    type: 'scripture',
    ref: 'Matthew 6:33',
    translation: 'KJV',
    verses: [{ ref: 'Matthew 6:33', bookIndex: 39, book: 'Matthew', chapter: 6, verse: 33, text: 'But seek ye first the kingdom of God.', translation: 'KJV' }]
  } as Extract<ProgramContent, { type: 'scripture' }>
  const verseIn = (id: string): Slide => applyThemeToSlide(verseSlide(verse, theme(id)), theme(id))
  const words: Slide = {
    id: 'l1',
    kind: 'text',
    background: { type: 'none', value: '' },
    transition: { kind: 'none', duration: 0 },
    layers: [{ id: 'w', kind: 'text', name: 'Text', rect: { x: 0, y: 0, w: 100, h: 100 }, rotation: 0, opacity: 1, visible: true, locked: false, text: 'Amazing love' } as unknown as Layer]
  }

  it('fills it with a verse full screen, and with the verse beside a camera', () => {
    expect(coverKey(slideParts(verseIn(BROADCAST.verse), 'slide'))).not.toBeNull()
    expect(coverKey(slideParts(verseIn(BROADCAST.beside), 'slide', (id) => id === cameraId))).not.toBeNull()
  })

  it('says where its cameras are, as shares of the screen', () => {
    const [camera, ...more] = cameraBoxes(slideParts(verseIn(BROADCAST.beside), 'slide', () => true))
    expect(more).toEqual([])
    expect(camera).toMatchObject({ x: 0, y: 0, h: 1 })
    expect(camera.w).toBeCloseTo(0.55, 2)
    expect(cameraBoxes(slideParts(verseIn(BROADCAST.verse), 'slide'))).toEqual([])
    // On a screen twice as wide as the slide's page: the page's own place on it.
    expect(cameraBoxes([{ key: 'c', rect: { x: 960, y: 270, w: 960, h: 540 }, camera: true }], { width: 3840, height: 1080 })).toEqual([{ x: 0.25, y: 0.25, w: 0.25, h: 0.5 }])
  })

  it('does not with the camera a hole (the switcher’s own program), nor with a camera since removed', () => {
    expect(coverKey(slideParts(verseIn(BROADCAST.beside), 'slide', () => false))).toBeNull()
  })

  it('does not with lyrics or a key point over the camera', () => {
    expect(coverKey(slideParts(applyThemeToSlide(words, theme(BROADCAST.lyrics)), 'slide'))).toBeNull()
    expect(coverKey(slideParts(applyThemeToSlide(words, theme(BROADCAST.point)), 'slide'))).toBeNull()
  })

  it('fills it with the title prop, not with the name tag', () => {
    const prop = (id: string) => looks.props.find((p) => p.id === id)!.slide
    expect(coverKey(slideParts(prop(BROADCAST.title), 'prop:t'))).not.toBeNull()
    expect(coverKey(slideParts(prop(BROADCAST.name), 'prop:n'))).toBeNull()
  })

  it('keeps the same parts from one verse to the next, so the screen stays filled through the change', () => {
    const one = slideParts(verseIn(BROADCAST.verse), 'slide')
    const next = slideParts(applyThemeToSlide(verseSlide({ ...verse, ref: 'Matthew 6:34', verses: [{ ...verse.verses[0], verse: 34, ref: 'Matthew 6:34' }] }, theme(BROADCAST.verse)), theme(BROADCAST.verse)), 'slide')
    const kept = new Set(next.map((p) => p.key))
    expect(coverKey(one.filter((p) => kept.has(p.key)))).not.toBeNull()
    // Full screen to beside: the panel moves, so the screen goes back to the key while it does.
    const beside = new Set(slideParts(verseIn(BROADCAST.beside), 'slide', () => true).map((p) => p.key))
    expect(coverKey(one.filter((p) => beside.has(p.key)))).toBeNull()
  })

  it('leaves out hidden, faded, turned and rounded boxes', () => {
    const box = (over: Partial<Layer>): Slide => ({
      ...words,
      layers: [{ id: 'b', kind: 'shape', shape: 'rectangle', fill: '#000', stroke: null, radius: 0, name: 'Panel', rect: { x: 0, y: 0, w: 1920, h: 1080 }, rotation: 0, opacity: 1, visible: true, locked: false, ...over } as Layer]
    })
    expect(coverKey(slideParts(box({}), 's'))).not.toBeNull()
    expect(coverKey(slideParts(box({ visible: false }), 's'))).toBeNull()
    expect(coverKey(slideParts(box({ opacity: 0.95 }), 's'))).toBeNull()
    expect(coverKey(slideParts(box({ rotation: 2 }), 's'))).toBeNull()
    expect(coverKey(slideParts(box({ radius: 16 } as Partial<Layer>), 's'))).toBeNull()
    expect(coverKey(slideParts(box({ shape: 'parallelogram' } as Partial<Layer>), 's'))).toBeNull()
    expect(coverKey(slideParts(box({ fill: 'rgba(0,0,0,.9)' } as Partial<Layer>), 's'))).toBeNull()
  })
})

describe('the key colour in a picture', () => {
  const pixels = (colours: Array<[number, number, number]>, order: 'rgba' | 'bgra'): Uint8Array =>
    Uint8Array.from(colours.flatMap(([r, g, b]) => (order === 'rgba' ? [r, g, b, 255] : [b, g, r, 255])))

  it('reads #rgb and #rrggbb', () => {
    expect(hexRgb('#00b140')).toEqual([0, 177, 64])
    expect(hexRgb('#0f0')).toEqual([0, 255, 0])
    expect(hexRgb('green')).toBeNull()
  })

  it('finds it either way round, near enough for a key to let through', () => {
    const navy: [number, number, number] = [20, 33, 61]
    const green: [number, number, number] = [0, 177, 64]
    const nearly: [number, number, number] = [10, 170, 80]
    for (const order of ['rgba', 'bgra'] as const) {
      expect(keyShare(pixels([navy, navy, navy, navy], order), '#00b140')).toBe(0)
      expect(keyShare(pixels([navy, green, navy, navy], order), '#00b140')).toBe(0.25)
      expect(keyShare(pixels([nearly, navy], order), '#00b140')).toBe(0.5)
    }
  })

  it('leaves out what a camera sees: its box, and a pixel round it', () => {
    // Eight by four, a camera on the left half of it.
    const picture = (green: (x: number, y: number) => boolean): Uint8Array =>
      pixels(Array.from({ length: 32 }, (_, i) => (green(i % 8, Math.floor(i / 8)) ? [0, 177, 64] : [20, 33, 61])), 'bgra')
    const camera = [{ x: 0, y: 0, w: 0.5, h: 1 }]
    expect(keyShare(picture((x) => x < 4), '#00b140')).toBe(0.5)
    expect(keyShare(picture((x) => x < 4), '#00b140', camera, 8)).toBe(0)
    // The column its edge falls in, or just past.
    expect(keyShare(picture((x) => x === 4), '#00b140', camera, 8)).toBe(0)
    // Anywhere else it is the screen's own colour, showing.
    expect(keyShare(picture((x) => x > 4), '#00b140', camera, 8)).toBe(12 / 32)
    expect(keyShare(picture((x, y) => x < 4 && y === 0), '#00b140', [{ x: 0, y: 0.5, w: 0.5, h: 0.5 }], 8)).toBe(4 / 32)
  })

  it('counts everything when the key colour cannot be read', () => {
    expect(keyShare(Uint8Array.from([0, 0, 0, 255]), 'chartreuse')).toBe(1)
  })
})

describe('the switcher keying the graphics input', () => {
  type Keyed = Array<{ onAir: boolean; fill: string }>
  const view = (keys: Keyed, dsks: Keyed = []): Pick<SwitcherView, 'keys' | 'dsks'> => ({ keys, dsks }) as unknown as Pick<SwitcherView, 'keys' | 'dsks'>

  it('needs a key of that input on air, upstream or downstream', () => {
    expect(keyedOnAir(view([{ onAir: true, fill: 'atem:5' }]), 'atem:5')).toBe(true)
    expect(keyedOnAir(view([{ onAir: false, fill: 'atem:5' }]), 'atem:5')).toBe(false)
    expect(keyedOnAir(view([{ onAir: true, fill: 'atem:4' }]), 'atem:5')).toBe(false)
    expect(keyedOnAir(view([], [{ onAir: true, fill: 'atem:5' }]), 'atem:5')).toBe(true)
    expect(keyedOnAir(view([]), 'atem:5')).toBe(false)
  })
})

describe('the graphics settings', () => {
  it('start with none, cutting on when set', () => {
    const d = defaultStreamSettings()
    expect(d.atem).toMatchObject({ graphicsOutputId: null, graphicsInput: null, cutToGraphics: true })
  })

  it('keep what is sound and drop the rest', () => {
    const s = coerceStreamSettings({ atem: { graphicsOutputId: 'out-1', graphicsInput: 5, cutToGraphics: false } })
    expect(s.atem).toMatchObject({ graphicsOutputId: 'out-1', graphicsInput: 5, cutToGraphics: false })
    const bad = coerceStreamSettings({ atem: { graphicsOutputId: 7, graphicsInput: -1, cutToGraphics: 'yes' } })
    expect(bad.atem).toMatchObject({ graphicsOutputId: null, graphicsInput: null, cutToGraphics: true })
    expect(coerceStreamSettings({ atem: { graphicsInput: 2.5 } }).atem.graphicsInput).toBeNull()
  })
})
