/**
 * A ProPresenter presentation imported as ProPresenter draws it.
 *
 * The fixture is the church's own Announcements presentation, as it stood on
 * 3 Oct, when the owner found "FB Watchword" — a photo and a text box in
 * ProPresenter — imported as a background with no layers at all. Its slides
 * are the cases: a photo over an empty text box; two text boxes over a purple
 * gradient that is not on the slide at all but played by the cue's media
 * action; the Offering slide's new address on a blue box hiding the old one
 * printed on the picture under it.
 *
 * The pictures themselves are not needed. Each is a stand-in file of the same
 * name in a workspace made for the test, and the media library is a fake that
 * hands back one asset per file, as the real one does by its content.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { MediaAsset, ShapeLayer, Slide, TextLayer } from '../../src/shared/types'
import {
  readPresentation,
  type ParsedPresentation,
  type ProSlide,
  type ProTextObject
} from '../../src/main/services/docs/propresenter-read'
import { slidesWithMedia } from '../../src/main/services/docs/propresenter-slides'
import { importForeignFile } from '../../src/main/services/importers'

const FIXTURES = join(__dirname, 'fixtures', 'propresenter')
const ANNOUNCEMENTS = new Uint8Array(readFileSync(join(FIXTURES, 'Announcements.pro')))
const designed = readPresentation(ANNOUNCEMENTS, { design: true })!

const name = (ref: string): string => posix.basename(ref.replace(/\\/g, '/'))

/** Every file a slide names: its pictures and what its media actions play. */
const filesOf = (slide: ProSlide): string[] => [
  ...(slide.design?.objects ?? []).flatMap((o) => (o.kind === 'media' ? [o.path] : [])),
  ...(slide.mediaActions ?? [])
]

const labelled = (parsed: ParsedPresentation, label: string): ProSlide[] =>
  parsed.slides.filter((slide) => slide.design?.label === label)

/** One asset per file, named for it, as the media library's content hash makes it. */
const importMedia = async (paths: string[]): Promise<MediaAsset[]> =>
  paths.map((path) => ({
    id: `asset:${name(path)}`,
    name: name(path),
    kind: /\.(mp4|mov|m4v|webm)$/i.test(path) ? 'video' : 'image',
    file: path,
    mime: '',
    size: 1,
    tags: [],
    createdAt: 0
  }))

const work: string[] = []
let ocr: string | undefined

/** A workspace holding the presentation and a stand-in for each file it names, but those left out. */
const workspaceWith = (leaveOut: string[] = []): string => {
  const ws = mkdtempSync(join(tmpdir(), 'autosermon-pro-design-'))
  work.push(ws)
  mkdirSync(join(ws, 'Libraries', 'Announcements'), { recursive: true })
  mkdirSync(join(ws, 'Media', 'Assets'), { recursive: true })
  writeFileSync(join(ws, 'Libraries', 'LibraryData'), Buffer.alloc(0))
  copyFileSync(join(FIXTURES, 'Announcements.pro'), join(ws, 'Libraries', 'Announcements', 'Announcements.pro'))
  for (const slide of designed.slides) {
    for (const ref of filesOf(slide)) if (!leaveOut.includes(name(ref))) writeFileSync(join(ws, 'Media', 'Assets', name(ref)), name(ref))
  }
  return ws
}

let workspace = ''
let slides: Slide[] = []
let missing: string[] = []

beforeAll(async () => {
  ocr = process.env.AUTOSERMON_NO_OCR
  process.env.AUTOSERMON_NO_OCR = '1'
  workspace = workspaceWith()
  ;({ slides, missing } = await slidesWithMedia(designed, workspace, importMedia))
})

afterAll(() => {
  if (ocr === undefined) delete process.env.AUTOSERMON_NO_OCR
  else process.env.AUTOSERMON_NO_OCR = ocr
  for (const ws of work) rmSync(ws, { recursive: true, force: true })
})

const titled = (title: string): Slide[] => slides.filter((slide) => slide.title === title)

/* ------------------------------------------------------------- reading */

describe('reading a slide’s design', () => {
  it('reads FB Watchword as its photo and its text box, back to front', () => {
    const [watchword] = labelled(designed, 'FB Watchword')
    expect(watchword?.lines).toEqual([])
    expect(watchword?.mediaActions).toEqual([])
    expect(watchword?.design?.background).toBeNull()
    // ProPresenter lists the photo first, which is in front.
    expect(watchword?.design?.objects.map((o) => o.kind)).toEqual(['text', 'media'])
    const [box, photo] = watchword!.design!.objects
    expect(photo).toMatchObject({ kind: 'media', video: false, fit: null, opacity: 1, hidden: false })
    expect(photo?.kind === 'media' && name(photo.path)).toBe('PHOTO-2026-01-17-21-37-02.jpg')
    expect([photo!.x, photo!.y, photo!.w, photo!.h].map(Math.round)).toEqual([0, 0, 1920, 1080])
    expect(box).toMatchObject({ kind: 'text', text: '', x: 150, y: 100, w: 1620, h: 880, fill: null })
  })

  it('finds the purple gradient behind Sunday Programs in the cue’s media action, not on the slide', () => {
    const [sunday] = labelled(designed, 'Sunday Programs')
    expect(sunday?.mediaActions?.map(name)).toEqual(['Color-geometry-A.jpg'])
    // The slide's own background colour is black with its switch off: no background at all.
    expect(sunday?.design?.background).toBeNull()
    expect(sunday?.design?.objects.map((o) => o.kind)).toEqual(['text', 'text'])
    const [title, subtitle] = sunday!.design!.objects as ProTextObject[]
    expect(title).toMatchObject({ name: 'Title', text: 'SUNDAY Programs', fill: null })
    expect(title?.look).toMatchObject({ family: 'Helvetica', size: 120, weight: 400, color: '#ffffff', align: 'center', verticalAlign: 'middle' })
    // A purple shadow, up and to the left.
    expect(title?.look?.shadow).toMatchObject({ color: 'rgba(157, 68, 184, 0.75)' })
    expect(subtitle?.text.split('\n')).toEqual([
      'First Service @ 7:45am',
      'Second Service @ 9:45am',
      'Chosen Gen. Service (Youths & Young Adults) @ 12:00pm'
    ])
    expect(subtitle?.look).toMatchObject({ family: 'Helvetica', size: 50, color: '#ffffff' })
  })

  it('reads a slide’s fill only when its switch is on', () => {
    // Every text box here carries ProPresenter's default blue fill, switched off; the Offering's box has it on.
    const boxes = designed.slides.flatMap((s) => s.design?.objects ?? [])
    expect(boxes.filter((o) => o.kind === 'text').every((o) => o.kind === 'text' && o.fill === null)).toBe(true)
    const shapes = boxes.filter((o) => o.kind === 'shape')
    expect(shapes.map((o) => o.kind === 'shape' && o.fill)).toEqual(['#2196f2', '#ffffff', '#ffffff'])
  })

  it('leaves a song’s reading as it was: the design only when asked for', () => {
    for (const slide of readPresentation(ANNOUNCEMENTS)!.slides) {
      expect('design' in slide).toBe(false)
      expect('mediaActions' in slide).toBe(false)
    }
  })
})

/* ------------------------------------------------------------- importing */

describe('importing a presentation as its slides', () => {
  it('imports FB Watchword’s photo as an image layer at its bounds, and its text box as a text layer', () => {
    expect(missing).toEqual([])
    const [watchword] = titled('FB Watchword')
    expect(watchword?.kind).toBe('image')
    expect(watchword?.background).toEqual({ type: 'none', value: '' })
    expect(watchword?.layers.map((l) => l.kind)).toEqual(['text', 'image'])
    expect(watchword?.layers[1]).toMatchObject({
      kind: 'image',
      assetId: 'asset:PHOTO-2026-01-17-21-37-02.jpg',
      rect: { x: 0, y: 0, w: 1920, h: 1080 },
      fit: 'contain',
      visible: true,
      opacity: 1
    })
    expect(watchword?.layers[0]).toMatchObject({ kind: 'text', text: '', rect: { x: 150, y: 100, w: 1620, h: 880 } })
    expect(watchword?.actions).toBeUndefined()
  })

  it('imports Sunday Programs and Bible Study as their two text boxes in place, the gradient on the media layer', () => {
    const [sunday] = titled('Sunday Programs')
    const [study] = titled('Bible Study')
    for (const slide of [sunday, study]) {
      expect(slide?.kind).toBe('text')
      expect(slide?.background.type).toBe('none')
      expect(slide?.layers.map((l) => l.name)).toEqual(['Title', 'Subtitle'])
      const [title, subtitle] = slide!.layers as TextLayer[]
      expect(title?.rect).toEqual({ x: 545, y: 385, w: 831, h: 155 })
      expect(subtitle?.rect).toEqual({ x: 204, y: 24, w: 1512, h: 362 })
      expect(title?.style).toMatchObject({ fontFamily: 'Helvetica', fontSize: 120, fontWeight: 400, color: '#ffffff', align: 'center', verticalAlign: 'middle', boxBackground: null })
      expect(subtitle?.style).toMatchObject({ fontFamily: 'Helvetica', fontSize: 50, color: '#ffffff', align: 'center' })
      // The gradient is what the cue plays on the media layer, as ProPresenter plays it there.
      expect(slide?.actions?.map((a) => a.kind === 'media' && a.assetId)).toEqual(['asset:Color-geometry-A.jpg'])
      expect(slide?.layers.some((l) => l.kind === 'image')).toBe(false)
    }
    expect((sunday!.layers[1] as TextLayer).text.split('\n')).toHaveLength(3)
    // The second Bible Study slide is its flyer.
    expect(titled('Bible Study')[1]?.layers.map((l) => l.kind)).toEqual(['text', 'image'])
  })

  it('stacks the Offering slide as ProPresenter does: the picture, the blue box over its old address, the new one', () => {
    const [offering] = titled('Offering')
    expect(offering?.layers.map((l) => (l.kind === 'text' && !l.text ? 'empty box' : l.kind))).toEqual(['empty box', 'image', 'shape', 'text'])
    const box = offering!.layers[2] as ShapeLayer
    const address = offering!.layers[3] as TextLayer
    expect(box).toMatchObject({ shape: 'rectangle', fill: '#2196f2', rect: { x: 714, y: 747, w: 492, h: 64 } })
    expect(address).toMatchObject({ text: 'donations@rccgsaskatoon.org', rect: { x: 704, y: 747, w: 512, h: 64 } })
    expect(address.style).toMatchObject({ fontFamily: 'Helvetica Neue', fontWeight: 700, fontSize: 33 })
  })

  it('makes no box out of a fill that is switched off', () => {
    const shapes = slides.flatMap((s) => s.layers).filter((l): l is ShapeLayer => l.kind === 'shape')
    expect(shapes.map((s) => s.fill)).toEqual(['#2196f2', '#ffffff', '#ffffff'])
    const texts = slides.flatMap((s) => s.layers).filter((l): l is TextLayer => l.kind === 'text')
    expect(texts.every((t) => t.style.boxBackground === null)).toBe(true)
  })

  it('keeps every slide ProPresenter shows and drops the blank that ends it', () => {
    // 25 cues; the last holds only an empty box and the actions that end the announcements.
    expect(designed.slides).toHaveLength(25)
    expect(slides).toHaveLength(24)
    expect(slides.every((s) => s.background.type === 'none')).toBe(true)
  })

  it('reports a file that is not on this machine, and draws nothing in its place', async () => {
    const ws = workspaceWith(['PHOTO-2026-01-17-21-37-02.jpg'])
    const without = await slidesWithMedia(designed, ws, importMedia)
    expect(without.missing).toEqual(['PHOTO-2026-01-17-21-37-02.jpg'])
    const watchword = without.slides.find((s) => s.title === 'FB Watchword')
    expect(watchword?.layers.map((l) => l.kind)).toEqual(['text'])
  })
})

/* ------------------------------------------------- what the file can hold */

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
const msg = (field: number, ...parts: number[][]): number[] => {
  const payload = parts.flat()
  return [...varint(field * 8 + 2), ...varint(payload.length), ...payload]
}
const str = (field: number, s: string): number[] => {
  const payload = [...Buffer.from(s, 'utf8')]
  return [...varint(field * 8 + 2), ...varint(payload.length), ...payload]
}
const int = (field: number, n: number): number[] => [...varint(field * 8), ...varint(n)]
const f64 = (field: number, n: number): number[] => {
  const b = Buffer.alloc(8)
  b.writeDoubleLE(n, 0)
  return [...varint(field * 8 + 1), ...b]
}
const f32 = (field: number, n: number): number[] => {
  const b = Buffer.alloc(4)
  b.writeFloatLE(n, 0)
  return [...varint(field * 8 + 5), ...b]
}
const colour = (field: number, r: number, g: number, b: number, a: number): number[] =>
  msg(field, f32(1, r), f32(2, g), f32(3, b), f32(4, a))
const box = (x: number, y: number, w: number, h: number): number[] =>
  msg(3, msg(1, f64(1, x), f64(2, y)), msg(2, f64(1, w), f64(2, h)))
/** An object in its wrapper, with a fill: the colour, and the fill's switch. */
const object = (bounds: number[], fill: number[] | null, on: boolean, ...rest: number[][]): number[] =>
  msg(1, msg(1, bounds, f64(5, 1), ...(fill ? [msg(9, fill, ...(on ? [int(4, 1)] : []))] : []), ...rest))

/** A presentation of cues, each a slide of `size` holding `objects`, front first. */
const presentation = (background: number[], slidesOf: Array<{ size: [number, number]; own?: number[][]; objects: number[][] }>): Uint8Array =>
  new Uint8Array([
    ...str(3, 'Lower thirds'),
    ...background,
    ...msg(12, msg(1, msg(1, str(1, 'G'))), ...slidesOf.map((_, i) => msg(2, str(1, `C${i}`)))),
    ...slidesOf.flatMap(({ size, own, objects }, i) =>
      msg(
        13,
        msg(1, str(1, `C${i}`)),
        msg(10, int(6, 1), msg(23, msg(2, msg(1, ...objects, ...(own ?? []), msg(6, f64(1, size[0]), f64(2, size[1]))))))
      )
    )
  ])

describe('what a slide can hold', () => {
  const RED_WORDS = '{\\rtf1\\ansi{\\fonttbl\\f0\\fnil Helvetica-Bold;}{\\colortbl;\\red255\\green0\\blue0;}\\pard\\qr\\f0\\fs40\\cf1 Hello}'

  it('fits a presentation of another size to the canvas, and sets its words to scale', async () => {
    const parsed = readPresentation(
      presentation([], [{ size: [1280, 720], objects: [object(box(100, 100, 200, 100), null, false, msg(13, str(5, RED_WORDS)))] }]),
      { design: true }
    )!
    const { slides: [slide] } = await slidesWithMedia(parsed, null, importMedia)
    const words = slide!.layers[0] as TextLayer
    expect(words.rect).toEqual({ x: 150, y: 150, w: 300, h: 150 })
    // 20 points on a 1280-wide slide is 30 on the 1920-wide canvas.
    expect(words.style).toMatchObject({ fontFamily: 'Helvetica', fontSize: 30, fontWeight: 700, align: 'right', color: '#ff0000' })
  })

  it('keeps the size of a presentation of another shape', async () => {
    const wide = { size: [1920, 600] as [number, number], objects: [object(box(0, 0, 1920, 600), colour(1, 0, 0, 1, 1), true)] }
    const parsed = readPresentation(presentation([], [wide, wide]), { design: true })!
    const { slides } = await slidesWithMedia(parsed, null, importMedia)
    expect(slides.map((s) => s.size)).toEqual([
      { width: 1920, height: 600 },
      { width: 1920, height: 600 }
    ])
    expect(slides[0]!.layers[0]).toMatchObject({ kind: 'shape', fill: '#0000ff', rect: { x: 0, y: 0, w: 1920, h: 600 } })
    // A side that is no whole number of pixels.
    const thin = { size: [834.5, 1080] as [number, number], objects: [object(box(0, 0, 834.5, 1080), colour(1, 0, 0, 1, 1), true)] }
    const { slides: [upright] } = await slidesWithMedia(readPresentation(presentation([], [thin]), { design: true })!, null, importMedia)
    expect(upright!.size).toEqual({ width: 835, height: 1080 })
  })

  it('centres slides of different sizes on the usual one, without stretching them', async () => {
    const blue = (width: number, height: number) => ({ size: [width, height] as [number, number], objects: [object(box(0, 0, width, height), colour(1, 0, 0, 1, 1), true)] })
    const parsed = readPresentation(presentation([], [blue(1920, 600), blue(1920, 1080)]), { design: true })!
    const { slides } = await slidesWithMedia(parsed, null, importMedia)
    expect(slides.map((s) => s.size)).toEqual([undefined, undefined])
    expect(slides[0]!.layers[0]).toMatchObject({ kind: 'shape', fill: '#0000ff', rect: { x: 0, y: 240, w: 1920, h: 600 } })
  })

  it('paints a shape only when its fill is on and has some alpha to it', async () => {
    const parsed = readPresentation(
      presentation([], [
        {
          size: [1920, 1080],
          objects: [
            // Front to back: switched off, clear, red with a half-alpha outline-free fill.
            object(box(0, 0, 100, 100), colour(1, 0, 0, 0, 1), false),
            object(box(0, 0, 100, 100), colour(1, 0, 0, 0, 0), true),
            object(box(10, 20, 30, 40), colour(1, 1, 0, 0, 0.5), true)
          ]
        }
      ]),
      { design: true }
    )!
    const { slides: [slide] } = await slidesWithMedia(parsed, null, importMedia)
    expect(slide!.layers).toHaveLength(1)
    expect(slide!.layers[0]).toMatchObject({ kind: 'shape', shape: 'rectangle', fill: 'rgba(255, 0, 0, 0.5)', rect: { x: 10, y: 20, w: 30, h: 40 } })
  })

  it('takes the slide’s own background colour when its switch is on, else the presentation’s, else none', async () => {
    const shape = object(box(0, 0, 10, 10), colour(1, 1, 1, 1, 1), true)
    const parsed = readPresentation(
      presentation(
        // The presentation's keying green, switched on.
        msg(8, colour(1, 0, 1, 0, 1), int(3, 1)),
        [
          { size: [1920, 1080], objects: [shape] },
          { size: [1920, 1080], own: [int(4, 1), colour(5, 1, 1, 1, 1)], objects: [shape] },
          // The slide's colour with its switch off is not its background.
          { size: [1920, 1080], own: [colour(5, 1, 0, 0, 1)], objects: [shape] }
        ]
      ),
      { design: true }
    )!
    const { slides: imported } = await slidesWithMedia(parsed, null, importMedia)
    expect(imported.map((s) => s.background)).toEqual([
      { type: 'solid', value: '#00ff00' },
      { type: 'solid', value: '#ffffff' },
      { type: 'solid', value: '#00ff00' }
    ])
    const none = readPresentation(presentation(msg(8, colour(1, 0, 1, 0, 1)), [{ size: [1920, 1080], objects: [shape] }]), { design: true })!
    expect((await slidesWithMedia(none, null, importMedia)).slides[0]!.background).toEqual({ type: 'none', value: '' })
  })
})

/* ------------------------------------------------------------ the routes */

describe('opening a presentation on its own', () => {
  it('reads it as the sync does: the same boxes, words and looks', async () => {
    const read = await importForeignFile(join(workspace, 'Libraries', 'Announcements', 'Announcements.pro'))
    expect(read.folder).toBe('Announcements')
    const [item] = read.items
    expect(item?.kind).toBe('presentation')
    // No media library in a unit test, so no pictures; the words are the same either way.
    const words = (list: Slide[]): unknown[] =>
      list.flatMap((s) => s.layers.filter((l): l is TextLayer => l.kind === 'text').map(({ id: _id, ...layer }) => layer))
    expect(words(item!.slides)).toEqual(words(slides))
    expect(item!.slides.find((s) => s.title === 'Sunday Programs')?.layers.map((l) => l.name)).toEqual(['Title', 'Subtitle'])
  })
})
