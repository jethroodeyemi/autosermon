/**
 * ProPresenter's five ways media fits its frame: Scale to Fit, Scale to Fill,
 * Stretch to Fill, Scale + Blur and Custom Fit.
 *
 * Pinned here: the arithmetic every surface paints them with, that a slide,
 * a layer, a theme and a media file keep their fit and crop through a save
 * and an import while rubbish is coerced, that the browser display's port
 * agrees with the app, and that a ProPresenter presentation's scaling comes
 * across.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DisplayLayout, MediaAsset, MediaLayer, ServiceItem, Slide } from '../../src/shared/types'
import {
  BACKDROP_WIDTH,
  CROP_LIMITS,
  DEFAULT_CROP,
  MEDIA_FITS,
  MEDIA_FIT_LABELS,
  assetFit,
  backdropSize,
  backgroundSizeOf,
  blurRadius,
  coerceCrop,
  coerceFit,
  coverSource,
  cropOf,
  cropTransform,
  isMediaFit,
  layeredFit,
  objectFitOf
} from '../../src/shared/media-fit'
import { assetBackground } from '../../src/shared/media'
import {
  coerceBackground,
  coerceLayer,
  coerceLayout,
  coerceMediaAsset,
  coerceSlide,
  readDocument,
  writeDocument
} from '../../src/main/services/formats'
import { displayPage } from '../../src/main/services/server/pages'
import { readPresentation, type ParsedPresentation } from '../../src/main/services/docs/propresenter-read'
import { slidesWithMedia } from '../../src/main/services/docs/propresenter-slides'

vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor() {
      throw new Error('no windows in a unit test')
    }
  },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  nativeImage: {
    createFromBuffer: () => ({
      isEmpty: () => false,
      resize: () => ({ toJPEG: () => Buffer.from('thumb') }),
      toJPEG: () => Buffer.from('thumb')
    })
  },
  shell: { showItemInFolder: () => undefined }
}))

const work = mkdtempSync(join(tmpdir(), 'autosermon-media-fit-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

/* ------------------------------------------------------------ the modes */

describe('the five modes', () => {
  it('are ProPresenter’s, by ProPresenter’s names, in its order', () => {
    expect(MEDIA_FITS).toEqual(['contain', 'cover', 'fill', 'blur', 'custom'])
    expect(MEDIA_FITS.map((f) => MEDIA_FIT_LABELS[f])).toEqual([
      'Scale to Fit',
      'Scale to Fill',
      'Stretch to Fill',
      'Scale + Blur',
      'Custom Fit'
    ])
  })

  it('knows a fit from anything else', () => {
    for (const f of MEDIA_FITS) expect(isMediaFit(f)).toBe(true)
    for (const junk of ['Cover', 'stretch', '', null, undefined, 3, {}, ['cover']]) expect(isMediaFit(junk)).toBe(false)
    expect(coerceFit('blur', 'cover')).toBe('blur')
    expect(coerceFit('scale', 'contain')).toBe('contain')
  })

  it('paints the three classic ones as they always were, and blur and custom fitted', () => {
    expect([undefined, 'contain', 'cover', 'fill', 'blur', 'custom', 'nonsense'].map(objectFitOf)).toEqual([
      'cover',
      'contain',
      'cover',
      'fill',
      'contain',
      'contain',
      'cover'
    ])
    // "fill" is not a background-size: stretched is 100% 100%.
    expect(['contain', 'cover', 'fill', 'blur', 'custom', undefined].map(backgroundSizeOf)).toEqual([
      'contain',
      'cover',
      '100% 100%',
      'contain',
      'contain',
      'cover'
    ])
    expect(MEDIA_FITS.filter(layeredFit)).toEqual(['blur', 'custom'])
  })
})

/* ------------------------------------------------------------ custom fit */

describe('Custom Fit', () => {
  it('keeps a crop in range and turns junk into the default', () => {
    expect(coerceCrop({ scale: 1.5, x: -20, y: 12.5 })).toEqual({ scale: 1.5, x: -20, y: 12.5 })
    expect(coerceCrop({ scale: 0, x: -400, y: 1e9 })).toEqual({ scale: CROP_LIMITS.scaleMin, x: -100, y: 100 })
    expect(coerceCrop({ scale: 99 })).toEqual({ scale: CROP_LIMITS.scaleMax, x: 0, y: 0 })
    expect(coerceCrop({ scale: Number.NaN, x: Number.POSITIVE_INFINITY, y: '30' })).toEqual({ ...DEFAULT_CROP })
    expect(coerceCrop({})).toEqual({ ...DEFAULT_CROP })
    for (const junk of [null, undefined, 'crop', 7, [1, 2, 3], true]) expect(coerceCrop(junk)).toBeUndefined()
    expect(cropOf(undefined)).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it('is a transform on an element the frame’s size: no picture size needed', () => {
    expect(cropTransform({ scale: 2, x: 10, y: -25 })).toBe('translate(10%, -25%) scale(2)')
    expect(cropTransform(undefined)).toBe('translate(0%, 0%) scale(1)')
    expect(cropTransform({ scale: 1 / 3, x: 1 / 3, y: 0 })).toBe('translate(0.3333%, 0%) scale(0.3333)')
    expect(cropTransform({ scale: 'big' })).toBe('translate(0%, 0%) scale(1)')
  })
})

/* ------------------------------------------------------------ scale + blur */

describe('Scale + Blur', () => {
  it('blurs in proportion to the frame, so a thumbnail looks like the projector', () => {
    expect(blurRadius(1920, 1080)).toBe(48)
    expect(blurRadius(240, 135)).toBe(6)
    expect(blurRadius(1080, 1920)).toBe(48)
    expect(blurRadius(0, 0)).toBe(1)
    expect(blurRadius(Number.NaN, 10)).toBe(1)
  })

  it('draws a video’s backdrop into a tiny canvas the frame’s shape', () => {
    expect(backdropSize(1920, 1080)).toEqual({ width: BACKDROP_WIDTH, height: 36 })
    expect(backdropSize(1080, 1920)).toEqual({ width: 64, height: 114 })
    expect(backdropSize(1000, 10)).toEqual({ width: 64, height: 1 })
    expect(backdropSize(10, 1000)).toEqual({ width: 64, height: 256 })
    expect(backdropSize(0, 100)).toEqual({ width: 64, height: 36 })
  })

  it('fills that canvas from the middle of the frame, with nothing stretched', () => {
    // A 4:3 video into a 16:9 canvas: full width, the middle band of its height.
    expect(coverSource(640, 480, 64, 36)).toEqual({ sx: 0, sy: 60, sw: 640, sh: 360 })
    // A portrait video in a landscape frame: its full width, the middle band of its height.
    expect(coverSource(1080, 1920, 64, 36)).toEqual({ sx: 0, sy: 656.25, sw: 1080, sh: 607.5 })
    // In a portrait frame of nearly its own shape, nearly all of it, and never more than it has.
    const portrait = coverSource(1080, 1920, 64, 114)
    expect(portrait.sh).toBe(1920)
    expect(portrait.sw).toBeCloseTo(1077.9, 1)
    expect(portrait.sx).toBeCloseTo(1.05, 2)
    // Unknown sizes: the whole picture, never a negative rectangle.
    expect(coverSource(0, 0, 64, 36)).toEqual({ sx: 0, sy: 0, sw: 0, sh: 0 })
  })
})

/* ------------------------------------------------------------ media files */

describe('a media file’s own fit', () => {
  const file = (extra: Partial<MediaAsset> = {}): MediaAsset => ({
    id: 'a1',
    name: 'Sunrise.png',
    kind: 'image',
    file: 'a1.png',
    mime: 'image/png',
    size: 1,
    tags: [],
    createdAt: 1,
    ...extra
  })

  it('is Scale to Fill on the media layer when it has none, as it always was', () => {
    expect(assetBackground(file())).toEqual({
      type: 'image',
      value: 'asset://media/a1.png',
      assetId: 'a1',
      fit: 'cover',
      loop: true,
      autoplay: true
    })
    // No sound of its own: the program gives a video the one the media controls were last set to.
    expect(assetBackground(file({ kind: 'video', file: 'a1.mp4' })).muted).toBeUndefined()
  })

  it('goes up with the one it was given, and Custom Fit with its crop', () => {
    expect(assetBackground(file({ fit: 'blur' }))).toMatchObject({ fit: 'blur' })
    expect(assetBackground(file({ fit: 'blur' })).crop).toBeUndefined()
    expect(assetBackground(file({ fit: 'custom', crop: { scale: 2, x: 5, y: 0 } }))).toMatchObject({
      fit: 'custom',
      crop: { scale: 2, x: 5, y: 0 }
    })
    // Custom Fit with no crop yet is the Scale to Fit size, centred.
    expect(assetFit({ fit: 'custom' }, 'cover')).toEqual({ fit: 'custom', crop: { scale: 1, x: 0, y: 0 } })
    expect(assetFit({ fit: 'sideways' }, 'cover')).toEqual({ fit: 'cover' })
  })

  it('reads from the media index, and only what is a fit', () => {
    const row = { id: 'a1', file: 'a1.png', name: 'Sunrise.png' }
    expect(coerceMediaAsset({ ...row, fit: 'custom', crop: { scale: 0.5, x: 1, y: 2 } })).toMatchObject({
      fit: 'custom',
      crop: { scale: 0.5, x: 1, y: 2 }
    })
    const junk = coerceMediaAsset({ ...row, fit: 'zoom', crop: 'tight' })
    expect(junk?.fit).toBeUndefined()
    expect(junk?.crop).toBeUndefined()
    const old = coerceMediaAsset(row)
    expect(old && 'fit' in old).toBe(false)
  })
})

/* ------------------------------------------------------------ files */

const image = (fit: unknown, crop?: unknown): Record<string, unknown> => ({
  id: 'l1',
  kind: 'image',
  name: 'Picture',
  rect: { x: 0, y: 0, w: 960, h: 540 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  assetId: 'pic',
  url: null,
  fit,
  ...(crop === undefined ? {} : { crop }),
  loop: false,
  autoplay: false,
  muted: true,
  radius: 0
})

const slide = (id: string, background: Record<string, unknown>, layers: unknown[] = []): Slide =>
  ({ id, kind: 'image', background, layers, transition: { kind: 'fade', duration: 220 } }) as unknown as Slide

describe('a fit in a file', () => {
  it('keeps blur and custom with its crop, on a background and a layer', () => {
    expect(coerceBackground({ type: 'image', value: '', assetId: 'pic', fit: 'blur' })).toMatchObject({ fit: 'blur' })
    expect(
      coerceBackground({ type: 'video', value: '', assetId: 'v', fit: 'custom', crop: { scale: 1.25, x: -10, y: 4 } })
    ).toMatchObject({ fit: 'custom', crop: { scale: 1.25, x: -10, y: 4 } })
    expect(coerceLayer(image('blur'))).toMatchObject({ kind: 'image', fit: 'blur' })
    expect(coerceLayer(image('custom', { scale: 3, x: 50, y: -50 }))).toMatchObject({
      fit: 'custom',
      crop: { scale: 3, x: 50, y: -50 }
    })
  })

  it('coerces rubbish: an unknown fit to the default, a crop to finite numbers in range or nothing', () => {
    expect(coerceBackground({ type: 'image', value: '', fit: 'zoom' }).fit).toBe('cover')
    expect(coerceLayer(image('stretch'))).toMatchObject({ fit: 'contain' })
    expect(coerceBackground({ type: 'image', value: '', fit: 'custom', crop: { scale: -2, x: 'left', y: 900 } })).toMatchObject({
      crop: { scale: 0.1, x: 0, y: 100 }
    })
    expect(coerceBackground({ type: 'image', value: '', fit: 'custom', crop: 'tight' }).crop).toBeUndefined()
    const layer = coerceLayer(image('custom', [1, 2, 3]))
    expect(layer && 'crop' in layer).toBe(false)
    // A file from before there were crops: nothing added.
    expect('crop' in coerceBackground({ type: 'image', value: '', fit: 'cover' })).toBe(false)
    expect(coerceSlide(slide('s', { type: 'image', value: '', fit: 'contain' }))?.background).toEqual({
      type: 'image',
      value: '',
      fit: 'contain'
    })
  })

  it('survives a save and an import, as an item and as a theme layout', async () => {
    const item: ServiceItem = {
      id: 'i1',
      kind: 'presentation',
      name: 'Fits',
      color: '#8b9cf5',
      tags: [],
      createdAt: 1,
      updatedAt: 1,
      slides: [
        slide('blur', { type: 'image', value: '', assetId: 'pic', fit: 'blur', dim: 0.2 }),
        slide('custom', { type: 'video', value: '', assetId: 'vid', fit: 'custom', crop: { scale: 0.75, x: 12, y: -8 } }, [
          image('custom', { scale: 2, x: -30, y: 15 }),
          { ...image('blur'), id: 'l2' }
        ]),
        slide('junk', { type: 'image', value: '', fit: 'custom', crop: { scale: Number.NaN, x: 1e6, y: -1e6 } }, [
          { ...image('wobble', { scale: 'big' }), id: 'l3' }
        ])
      ]
    }
    const file = join(work, 'fits.asitem')
    await writeDocument(file, 'item', { item, themes: [] })
    const read = await readDocument(file)
    if (read.body.kind !== 'item') throw new Error('not an item')
    const [blur, custom, junk] = read.body.item.item.slides
    expect(blur?.background).toMatchObject({ type: 'image', fit: 'blur', dim: 0.2 })
    expect(custom?.background).toMatchObject({ type: 'video', fit: 'custom', crop: { scale: 0.75, x: 12, y: -8 } })
    expect(custom?.layers[0]).toMatchObject({ fit: 'custom', crop: { scale: 2, x: -30, y: 15 } })
    expect(custom?.layers[1]).toMatchObject({ fit: 'blur' })
    // NaN is not written as a number at all (JSON has none), and the rest is pulled into range.
    expect(junk?.background).toMatchObject({ fit: 'custom', crop: { scale: 1, x: 100, y: -100 } })
    expect(junk?.layers[0]).toMatchObject({ fit: 'contain', crop: { scale: 1, x: 0, y: 0 } })

    const layout = coerceLayout({
      id: 'lay',
      name: 'Theme',
      target: 'scripture',
      background: { type: 'image', value: '', assetId: 'pic', fit: 'custom', crop: { scale: 1.5, x: 0, y: 20 } },
      regions: []
    }) as DisplayLayout
    const themeFile = join(work, 'fits.aslayout')
    await writeDocument(themeFile, 'layout', { layout })
    const theme = await readDocument(themeFile)
    if (theme.body.kind !== 'layout') throw new Error('not a layout')
    expect(theme.body.layout.background).toMatchObject({ fit: 'custom', crop: { scale: 1.5, x: 0, y: 20 } })
  })
})

/* ------------------------------------------------------------ the media store */

type Handler = (...args: unknown[]) => Promise<unknown>

describe('the media store keeps a file’s fit', () => {
  let dir = ''
  let handlers = new Map<string, Handler>()
  let mod: { register: (ctx: never) => Promise<void>; dispose?: () => Promise<void> }

  const register = async (): Promise<void> => {
    handlers = new Map()
    const ctx = {
      paths: { media: dir },
      handle: (key: string, fn: Handler) => handlers.set(key, fn),
      emit: () => undefined,
      toast: () => undefined,
      settings: () => ({}),
      onSettingsChanged: () => () => undefined,
      services: {
        library: {
          assetHolders: () => ({ items: [], themes: [], props: [], messageThemes: [], macros: [], timers: [] }),
          intact: () => true,
          takePurgedAssets: () => [],
          snapshot: async () => ({ folders: [] })
        },
        program: { state: () => null }
      },
      mainWindow: () => null,
      projectionWindow: () => null
    }
    await mod.register(ctx as never)
  }
  const call = <T>(key: string, ...args: unknown[]): Promise<T> => handlers.get(key)!(...args) as Promise<T>

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-media-fit-store-'))
    mod = (await import('../../src/main/services/media')).default as typeof mod
  })
  afterEach(async () => {
    await mod.dispose?.()
    rmSync(dir, { recursive: true, force: true })
  })

  it('through media:update and a restart, refusing rubbish', async () => {
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
    const picture = join(dir, 'pick.png')
    writeFileSync(picture, PNG)
    await register()
    const [asset] = await call<MediaAsset[]>('media:import', [picture])
    expect(asset?.fit).toBeUndefined()

    let updated = await call<MediaAsset>('media:update', asset!.id, { fit: 'custom', crop: { scale: 2.5, x: 9, y: -9 } })
    expect(updated).toMatchObject({ fit: 'custom', crop: { scale: 2.5, x: 9, y: -9 } })
    // Rubbish leaves what is there; a crop out of range is pulled in.
    updated = await call<MediaAsset>('media:update', asset!.id, { fit: 'sideways', crop: { scale: 50, x: 0, y: 0 } })
    expect(updated).toMatchObject({ fit: 'custom', crop: { scale: 10, x: 0, y: 0 } })
    updated = await call<MediaAsset>('media:update', asset!.id, { fit: 'blur' })
    expect(updated.fit).toBe('blur')
    // The crop stays for when Custom Fit is chosen again.
    expect(updated.crop).toEqual({ scale: 10, x: 0, y: 0 })

    await mod.dispose?.()
    await register()
    const [again] = await call<MediaAsset[]>('media:list')
    expect(again).toMatchObject({ id: asset!.id, fit: 'blur', crop: { scale: 10, x: 0, y: 0 } })

    // Null takes the choice away: back to Scale to Fill.
    updated = await call<MediaAsset>('media:update', asset!.id, { fit: null })
    expect(updated.fit).toBeUndefined()
    expect(updated.crop).toBeUndefined()
  })
})

/* ------------------------------------------------------------ the browser display */

/** A named function declaration from the browser display's script, whole. */
const lift = (source: string, name: string): string => {
  const start = source.indexOf(`function ${name}(`)
  if (start < 0) throw new Error(`the display page has no ${name}`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error(`${name} never closes`)
}

describe('the browser display paints the same fits', () => {
  const html = displayPage({ version: 'test', display: {} })
  const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const names = ['num', 'esc', 'css', 'asset', 'fitOf', 'bgSize', 'layered', 'cropOf', 'r4', 'cropT', 'blurPx', 'bdH', 'media1', 'framed', 'bgCss']
  const port = new Function(
    `var W=1920,H=1080;\n${names.map((n) => lift(script, n)).join('\n')}\nreturn {${names.map((n) => `${n}:${n}`).join(',')}}`
  )() as Record<string, (...args: unknown[]) => unknown>

  it('is still a script that parses, all of it', () => {
    // Compiled, not run: a stray quote in a string of HTML would black out every browser display.
    expect(() => new Function(script)).not.toThrow()
  })

  it('maps every fit as the app does', () => {
    for (const fit of [...MEDIA_FITS, undefined, 'junk']) {
      expect(port.fitOf(fit)).toBe(objectFitOf(fit))
      expect(port.bgSize(fit)).toBe(backgroundSizeOf(fit))
      expect(port.layered(fit)).toBe(layeredFit(fit))
    }
  })

  it('coerces and places a crop as the app does', () => {
    for (const crop of [undefined, null, {}, { scale: 2, x: 10, y: -25 }, { scale: 0, x: -400, y: 1e9 }, { scale: 1 / 3, x: 1 / 3, y: 0 }]) {
      expect(port.cropOf(crop)).toEqual(cropOf(crop))
      expect(port.cropT(crop)).toBe(cropTransform(crop))
    }
  })

  it('blurs and sizes the backdrop as the app does', () => {
    for (const [w, h] of [
      [1920, 1080],
      [240, 135],
      [0, 0],
      [1080, 1920],
      [1000, 10]
    ]) {
      expect(port.blurPx(w, h)).toBe(blurRadius(w!, h!))
      expect(port.bdH(w, h)).toBe(backdropSize(w!, h!).height)
    }
  })

  it('draws Scale + Blur as a blurred copy under the fitted picture, and a video’s copy as a canvas', () => {
    const picture = port.framed('image', '/asset/p', 'blur', undefined, 1920, 1080, '') as string
    expect(picture).toContain('data-media-fit="blur"')
    expect(picture).toMatch(/<img data-media-backdrop src="\/asset\/p" alt="" style="object-fit:cover;filter:blur\(48px\);transform:scale\(1\.12\)">/)
    expect(picture.indexOf('data-media-backdrop')).toBeLessThan(picture.lastIndexOf('object-fit:contain'))
    const video = port.framed('video', '/asset/v', 'blur', undefined, 1920, 1080, ' autoplay loop muted playsinline') as string
    expect(video).toContain('<canvas data-media-backdrop width="64" height="36"')
    // One video element: the backdrop is painted from it, not decoded twice.
    expect(video.match(/<video/g)).toHaveLength(1)
    expect(video).toContain(' autoplay loop muted playsinline style="object-fit:contain"')
  })

  it('draws Custom Fit as the fitted picture moved by its transform', () => {
    const custom = port.framed('image', '/asset/p', 'custom', { scale: 2, x: 10, y: -25 }, 1920, 1080, '') as string
    expect(custom).toBe(
      '<div class="mf" data-media-fit="custom"><img src="/asset/p" alt="" style="object-fit:contain;transform:translate(10%, -25%) scale(2)"></div>'
    )
  })

  it('leaves a blur or custom picture’s box black, and the classic ones a CSS background', () => {
    expect(port.bgCss({ type: 'image', value: '', assetId: 'p', fit: 'blur' })).toBe('background:#000')
    expect(port.bgCss({ type: 'image', value: '', assetId: 'p', fit: 'custom' })).toBe('background:#000')
    expect(port.bgCss({ type: 'image', value: '', assetId: 'p', fit: 'fill' })).toContain('background-size:100% 100%')
    expect(port.bgCss({ type: 'image', value: '', assetId: 'p' })).toContain('background-size:cover')
  })

  it('starts the backdrop painter wherever a scene, an overlay or the media layer is drawn', () => {
    expect(script).toContain('startBlurs(scenes[back])')
    expect(script).toMatch(/el\.innerHTML=pageHtml\(e\.slide,fill\);\s*startBlurs\(el\);/)
    expect(lift(script, 'applyMedia')).toContain('startBlurs(el)')
  })
})

/* ------------------------------------------------------------ ProPresenter */

/** Just enough protobuf to write a presentation by hand. */
const varint = (n: number): number[] => {
  const out: number[] = []
  let v = n
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80)
    v = Math.floor(v / 0x80)
  }
  out.push(v)
  return out
}
const bytes = (field: number, payload: Uint8Array | number[]): number[] => [
  ...varint(field * 8 + 2),
  ...varint(payload.length),
  ...payload
]
const msg = (field: number, ...parts: number[][]): number[] => bytes(field, parts.flat())
const str = (field: number, s: string): number[] => bytes(field, [...Buffer.from(s, 'utf8')])
const int = (field: number, n: number): number[] => [...varint(field * 8), ...varint(n)]
const f64 = (field: number, n: number): number[] => {
  const b = Buffer.alloc(8)
  b.writeDoubleLE(n, 0)
  return [...varint(field * 8 + 1), ...b]
}
const size = (field: number, w: number, h: number): number[] => msg(field, f64(1, w), f64(2, h))
const rect = (field: number, x: number, y: number, w: number, h: number): number[] =>
  msg(field, msg(1, ...(x ? [f64(1, x)] : []), ...(y ? [f64(2, y)] : [])), size(2, w, h))

/** A media element: the file, and its drawing properties as image (5) or video (6) properties. */
const mediaElement = (path: string, kind: 5 | 6, drawing: number[][]): number[][] => [
  msg(2, str(1, `file://${encodeURI(path)}`)),
  msg(kind, msg(1, ...drawing))
]

/** A cue whose slide has one element, `frame` big, filled with media; and a media action with another. */
const cue = (uuid: string, fill: number[][] | null, action: number[][] | null, words?: string): number[] => {
  const element = fill
    ? [rect(3, 0, 0, 1280, 720), msg(9, msg(3, ...fill))]
    : [rect(3, 0, 0, 1920, 1080)]
  const rtf = words ? [msg(13, str(5, `{\\rtf1\\ansi ${words}}`))] : []
  return msg(
    13,
    msg(1, str(1, uuid)),
    msg(10, msg(23, msg(2, msg(1, msg(1, msg(1, ...element, ...rtf)))))),
    ...(action ? [msg(10, msg(20, msg(5, ...action)))] : [])
  )
}

const presentation = (...cues: number[][]): Uint8Array =>
  new Uint8Array([
    ...str(3, 'Notices'),
    ...msg(12, msg(1, msg(1, str(1, 'G')), str(2, 'Group')), ...cues.map((_, i) => msg(2, str(1, `C${i}`)))),
    ...cues.flat()
  ])

const ASSETS = '/Users/church/Documents/ProPresenter/Media/Assets'

describe('a ProPresenter presentation’s scaling', () => {
  it('comes across for Fill, Stretch, Blur and Custom, and says nothing for the default', () => {
    const parsed = readPresentation(
      presentation(
        cue('C0', mediaElement(`${ASSETS}/fill.png`, 5, [int(1, 1)]), null),
        cue('C1', null, mediaElement(`${ASSETS}/stretch.mp4`, 6, [int(1, 2)])),
        cue('C2', mediaElement(`${ASSETS}/blur.png`, 5, [int(2, 1)]), null),
        // Custom: a 1920x1080 picture in a 1280x720 element, drawn at 1.5 times its fitted size, centred 64 right of the middle.
        cue('C3', mediaElement(`${ASSETS}/custom one.png`, 5, [int(1, 3), size(5, 1920, 1080), rect(7, -256, -180, 1920, 1080)]), null),
        cue('C4', mediaElement(`${ASSETS}/default.png`, 5, [size(5, 1920, 1080)]), null),
        cue('C5', null, null, 'Words only')
      )
    )
    expect(parsed).not.toBeNull()
    const fits = parsed!.slides.map((s) => s.fits)
    expect(fits[0]).toEqual({ [`${ASSETS}/fill.png`]: { fit: 'cover' } })
    expect(fits[1]).toEqual({ [`${ASSETS}/stretch.mp4`]: { fit: 'fill' } })
    expect(fits[2]).toEqual({ [`${ASSETS}/blur.png`]: { fit: 'blur' } })
    expect(fits[3]).toEqual({ [`${ASSETS}/custom one.png`]: { fit: 'custom', crop: { scale: 1.5, x: 5, y: 0 } } })
    // ProPresenter's default, Scale to Fit, is written as nothing; and words alone have no media to read.
    expect(fits[4]).toBeUndefined()
    expect(fits[5]).toBeUndefined()
    expect('fits' in parsed!.slides[5]!).toBe(false)
    // Keyed by the same path the media list gives.
    expect(parsed!.slides[3]!.media).toEqual([`${ASSETS}/custom one.png`])
  })

  it('reads a custom picture moved off centre as an offset in percent of the frame', () => {
    const parsed = readPresentation(
      presentation(cue('C0', mediaElement(`${ASSETS}/moved.png`, 5, [int(1, 3), size(5, 1920, 1080), rect(7, 320, 0, 640, 360)]), null))
    )
    // Fitted, it would be 1280x720; at 640x360 it is half that, centred at 640,180 in a 1280x720 frame.
    expect(parsed!.slides[0]!.fits).toEqual({ [`${ASSETS}/moved.png`]: { fit: 'custom', crop: { scale: 0.5, x: 0, y: -25 } } })
  })

  it('puts the scaling on the slides it imports, and keeps today’s fit where there is none', async () => {
    const workspace = join(work, 'ProPresenter')
    mkdirSync(join(workspace, 'Media', 'Assets'), { recursive: true })
    for (const name of ['loop.mp4', 'plain.mp4']) writeFileSync(join(workspace, 'Media', 'Assets', name), 'video')
    const loop = `${ASSETS}/loop.mp4`
    const plain = `${ASSETS}/plain.mp4`
    const parsed: ParsedPresentation = {
      name: 'Notices',
      uuid: 'u',
      title: null,
      notes: null,
      arrangement: null,
      slides: [
        { uuid: 'a', lines: ['Welcome'], group: null, colour: null, label: null, media: [loop], fits: { [loop]: { fit: 'blur' } } },
        {
          uuid: 'b',
          lines: [],
          group: null,
          colour: null,
          label: null,
          media: [loop],
          fits: { [loop]: { fit: 'custom', crop: { scale: 2, x: 0, y: 10 } } }
        },
        { uuid: 'c', lines: ['Plain'], group: null, colour: null, label: null, media: [plain] },
        { uuid: 'd', lines: [], group: null, colour: null, label: null, media: [plain] }
      ]
    }
    let n = 0
    const importMedia = async (paths: string[]): Promise<MediaAsset[]> =>
      paths.map(() => ({ id: `v${++n}`, name: 'clip', kind: 'video', file: 'x', mime: 'video/mp4', size: 1, tags: [], createdAt: 0 }))
    const { slides } = await slidesWithMedia(parsed, workspace, importMedia)
    const video = (i: number): MediaLayer => slides[i]!.layers.find((l): l is MediaLayer => l.kind === 'video')!
    expect(video(0)).toMatchObject({ fit: 'blur', loop: true, muted: true })
    expect(video(0).crop).toBeUndefined()
    expect(video(1)).toMatchObject({ fit: 'custom', crop: { scale: 2, x: 0, y: 10 }, muted: false })
    // Nothing said: under words a video fills the slide, on its own it fits, as before.
    expect(video(2)).toMatchObject({ assetId: 'v2', fit: 'cover', loop: true, autoplay: true, muted: true })
    expect(video(3)).toMatchObject({ assetId: 'v2', fit: 'contain', loop: true, autoplay: true, muted: false })
    // The slide's own layer, never its background, which a screen's theme replaces.
    expect(slides.map((s) => s.background.type)).toEqual(['none', 'none', 'none', 'none'])
  })
})
