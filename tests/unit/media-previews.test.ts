/**
 * Posters and lengths for the media bin's tiles.
 *
 * Every video tile used to be a `<video>` — a decoder each — and a big picture
 * with no thumbnail loaded its full-size original into a tile a hundred pixels
 * wide. Now each file's picture is drawn once in a hidden window and kept with
 * it, with a video's length. What is pinned here:
 *
 *  - where in a video the poster is taken, and that the page drawing it runs
 *    the very same rule;
 *  - what the page says when it is done, and that a file name cannot break
 *    out of it;
 *  - the length read from an MP4 or QuickTime header, wherever in the file
 *    the header sits, without decoding anything;
 *  - the bookkeeping: one at a time, each at most once a session, a short
 *    queue after imports, nothing after the store closes;
 *  - the store: a video imported gets its length and poster in the
 *    background, kept in the index, answered to the bin without a second go.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaPreview } from '../../src/shared/ipc'
import type { MediaAsset } from '../../src/shared/types'

const shell = vi.hoisted(() => {
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 320, height: 180 }),
    resize: () => image,
    toJPEG: () => Buffer.from('poster')
  }
  return { image, thumbnail: vi.fn(async () => image) }
})

vi.mock('electron', () => ({
  // The hidden window cannot open in a unit test: every frame grab fails as a window failure.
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
    }),
    createThumbnailFromPath: shell.thumbnail
  },
  shell: { showItemInFolder: () => undefined }
}))

const {
  GRAB_TITLE,
  PreviewJobs,
  mp4Duration,
  needsPreview,
  picturePage,
  posterPage,
  posterTime,
  previewOf,
  readGrabTitle,
  videoFileDuration
} = await import('../../src/main/services/media-previews')
const mediaModule = (await import('../../src/main/services/media')).default
const { mediaStore } = await import('../../src/main/services/media')

/* ------------------------------------------------------------ fixtures */

const asset = (id: string, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  name: `${id}.mp4`,
  kind: 'video',
  file: `${id}.mp4`,
  mime: 'video/mp4',
  size: 10,
  tags: [],
  createdAt: 1,
  ...extra
})

const box = (type: string, body: Buffer): Buffer => {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + body.length, 0)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, body])
}

/** A box with the 64-bit size form: size field 1, the real size after the type. */
const largeBox = (type: string, body: Buffer): Buffer => {
  const head = Buffer.alloc(16)
  const total = 16 + body.length
  head.writeUInt32BE(1, 0)
  head.write(type, 4, 'latin1')
  head.writeUInt32BE(Math.floor(total / 2 ** 32), 8)
  head.writeUInt32BE(total % 2 ** 32, 12)
  return Buffer.concat([head, body])
}

const mvhd0 = (scale: number, units: number): Buffer => {
  const body = Buffer.alloc(100)
  body.writeUInt32BE(scale, 12)
  body.writeUInt32BE(units, 16)
  return box('mvhd', body)
}

const mvhd1 = (scale: number, units: number): Buffer => {
  const body = Buffer.alloc(112)
  body[0] = 1
  body.writeUInt32BE(scale, 20)
  body.writeUInt32BE(Math.floor(units / 2 ** 32), 24)
  body.writeUInt32BE(units % 2 ** 32, 28)
  return box('mvhd', body)
}

const ftyp = box('ftyp', Buffer.concat([Buffer.from('isom'), Buffer.alloc(4), Buffer.from('isomiso2')]))
const mdat = box('mdat', Buffer.alloc(4096, 7))
const moov = (header: Buffer): Buffer => box('moov', Buffer.concat([header, box('trak', Buffer.alloc(64))]))

const reader = (bytes: Buffer) => async (offset: number, length: number): Promise<Uint8Array> =>
  bytes.subarray(offset, Math.min(bytes.length, offset + length))

const lengthOf = (bytes: Buffer): Promise<number | null> => mp4Duration(reader(bytes), bytes.length)

/** A promise and the hand that settles it, to hold a job open. */
const gate = (): { promise: Promise<void>; open: () => void } => {
  let open: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/* ---------------------------------------------------------- the frame */

describe('where a poster is taken', () => {
  it('is a tenth of the way in, no earlier than a second (or halfway) and no later than ten', () => {
    expect(posterTime(20)).toBe(2)
    expect(posterTime(5)).toBe(1)
    expect(posterTime(180)).toBe(10)
    expect(posterTime(1.5)).toBe(0.75)
    expect(posterTime(0.4)).toBeCloseTo(0.2)
  })

  it('is the first frame when the length is not known', () => {
    for (const unknown of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) expect(posterTime(unknown)).toBe(0)
  })

  it('runs unchanged from its own source, which is what the hidden page does', () => {
    const copy = new Function(`return (${posterTime.toString()})`)() as (d: number) => number
    for (const d of [0, 0.4, 1.5, 5, 20, 180, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(copy(d)).toBe(posterTime(d))
    }
  })
})

describe('the hidden page', () => {
  it('carries the poster rule and the file, and says when it is done in its title', () => {
    const page = posterPage('asset://media/abc.mp4')
    expect(page).toContain(posterTime.toString())
    expect(page).toContain('"asset://media/abc.mp4"')
    expect(page).toContain(JSON.stringify(GRAB_TITLE))
    expect(page).toContain('<video id="m" muted')
    expect(picturePage('asset://media/abc.png')).toContain('<img id="m"')
  })

  it('cannot be broken out of by a file name', () => {
    const page = posterPage('asset://media/x</script><script>alert(1)</script>.mp4')
    expect(page.match(/<\/script>/g)).toHaveLength(1)
    expect(page).toContain('\\u003c/script>')
  })

  /** Runs a page's script against a stand-in for its one element, with frames that come at once. */
  const runPage = (page: string, element: Record<string, unknown>): { title: () => string; fire: (type: string) => void } => {
    const listeners = new Map<string, Array<() => void>>()
    Object.assign(element, {
      addEventListener: (type: string, fn: () => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn])
    })
    const doc = { title: '', getElementById: () => element }
    const script = page.slice(page.indexOf('<script>') + '<script>'.length, page.lastIndexOf('</script>'))
    new Function('document', 'requestAnimationFrame', script)(doc, (fn: () => void) => fn())
    return {
      title: () => doc.title,
      fire: (type) => {
        for (const fn of listeners.get(type) ?? []) fn()
      }
    }
  }

  it('seeks a video with a length to its poster frame, and says so with the length', () => {
    const video: Record<string, unknown> = { duration: Number.NaN, currentTime: 0, seeking: false }
    const page = runPage(posterPage('asset://media/a.mp4'), video)
    expect(video.src).toBe('asset://media/a.mp4')
    video.duration = 20
    page.fire('loadeddata')
    expect(video.currentTime).toBe(2)
    expect(page.title()).toBe('')
    page.fire('seeked')
    expect(page.title()).toBe(`${GRAB_TITLE}ready:20`)
  })

  it('reads a browser’s own recording to the end for its length, then goes back for the frame', () => {
    const video: Record<string, unknown> = { duration: Number.POSITIVE_INFINITY, currentTime: 0, seeking: false }
    const page = runPage(posterPage('asset://media/rec.webm'), video)
    page.fire('loadeddata')
    expect(video.currentTime).toBe(1e9)
    // The length arrives on the way to the end; the frame is asked for at once.
    video.duration = 1.5
    page.fire('durationchange')
    expect(video.currentTime).toBe(0.75)
    // A seek answered while another is still going is not the frame.
    video.seeking = true
    page.fire('seeked')
    expect(page.title()).toBe('')
    video.seeking = false
    page.fire('seeked')
    expect(page.title()).toBe(`${GRAB_TITLE}ready:1.5`)
  })

  it('takes the first frame of a recording whose length never comes, and says it has none', () => {
    const video: Record<string, unknown> = { duration: Number.POSITIVE_INFINITY, currentTime: 0, seeking: false }
    const page = runPage(posterPage('asset://media/rec.webm'), video)
    page.fire('loadeddata')
    page.fire('seeked')
    expect(video.currentTime).toBe(0)
    page.fire('seeked')
    expect(page.title()).toBe(`${GRAB_TITLE}ready:`)
  })

  it('says where in the window a clip’s frame landed, so a portrait poster has no bars', () => {
    // A phone's upright clip in the square window a poster is drawn in.
    const video: Record<string, unknown> = {
      duration: 20,
      currentTime: 0,
      seeking: false,
      clientWidth: 320,
      clientHeight: 320,
      videoWidth: 1080,
      videoHeight: 1920
    }
    const page = runPage(posterPage('asset://media/upright.mp4'), video)
    page.fire('loadeddata')
    page.fire('seeked')
    expect(page.title()).toBe(`${GRAB_TITLE}ready:20;70,0,180,320`)
    expect(readGrabTitle(page.title())).toEqual({ ready: true, duration: 20, area: { x: 70, y: 0, width: 180, height: 320 } })
  })

  it('says when a file will not play, once', () => {
    const video: Record<string, unknown> = { duration: Number.NaN, currentTime: 0, seeking: false }
    const page = runPage(posterPage('asset://media/broken.mp4'), video)
    page.fire('error')
    expect(page.title()).toBe(`${GRAB_TITLE}error`)
    video.duration = 5
    page.fire('loadeddata')
    page.fire('seeked')
    expect(page.title()).toBe(`${GRAB_TITLE}error`)
  })

  it('draws a picture once it has decoded', async () => {
    const picture: Record<string, unknown> = { decode: () => Promise.resolve() }
    const page = runPage(picturePage('asset://media/big.png'), picture)
    expect(picture.src).toBe('asset://media/big.png')
    page.fire('load')
    await tick()
    expect(page.title()).toBe(`${GRAB_TITLE}ready:`)
    const broken: Record<string, unknown> = {}
    const other = runPage(picturePage('asset://media/bad.png'), broken)
    other.fire('error')
    expect(other.title()).toBe(`${GRAB_TITLE}error`)
  })

  it('says where in the window a picture landed, turned upright as the screens turn it', async () => {
    // A phone photo whose header says 4032 by 3024, which the browser shows 3024 wide by 4032 tall.
    const photo: Record<string, unknown> = { decode: () => Promise.resolve(), clientWidth: 320, clientHeight: 240, naturalWidth: 3024, naturalHeight: 4032 }
    const page = runPage(picturePage('asset://media/photo.jpg'), photo)
    page.fire('load')
    await tick()
    expect(page.title()).toBe(`${GRAB_TITLE}ready:;70,0,180,240`)
    expect(readGrabTitle(page.title())).toEqual({ ready: true, area: { x: 70, y: 0, width: 180, height: 240 } })
  })

  it('is read back as ready with a length, ready without one, or why not', () => {
    expect(readGrabTitle(`${GRAB_TITLE}ready:;0,0,320,213`)).toEqual({ ready: true, area: { x: 0, y: 0, width: 320, height: 213 } })
    expect(readGrabTitle(`${GRAB_TITLE}ready:;0,0,0,213`)).toEqual({ ready: true })
    expect(readGrabTitle(`${GRAB_TITLE}ready:12.5`)).toEqual({ ready: true, duration: 12.5 })
    expect(readGrabTitle(`${GRAB_TITLE}ready:`)).toEqual({ ready: true })
    expect(readGrabTitle(`${GRAB_TITLE}ready:Infinity`)).toEqual({ ready: true })
    expect(readGrabTitle(`${GRAB_TITLE}error`)).toEqual({ ready: false, reason: 'error' })
    expect(readGrabTitle(`${GRAB_TITLE}timeout`)).toEqual({ ready: false, reason: 'timeout' })
    expect(readGrabTitle('data:text/html;charset=utf-8,...')).toEqual({ ready: false, reason: 'timeout' })
  })
})

/* --------------------------------------------------------- the length */

describe('a video’s length from its header', () => {
  it('reads the movie header, version 0 and version 1', async () => {
    expect(await lengthOf(Buffer.concat([ftyp, moov(mvhd0(1000, 12_500)), mdat]))).toBe(12.5)
    expect(await lengthOf(Buffer.concat([ftyp, moov(mvhd1(90_000, 90_000 * 105)), mdat]))).toBe(105)
  })

  it('finds the header after the picture data, as a camera writes it', async () => {
    expect(await lengthOf(Buffer.concat([ftyp, mdat, moov(mvhd0(600, 1800))]))).toBe(3)
  })

  it('steps over a box with a 64-bit size, and a last box that runs to the end', async () => {
    const big = largeBox('mdat', Buffer.alloc(2048))
    expect(await lengthOf(Buffer.concat([ftyp, big, moov(mvhd0(1, 42))]))).toBe(42)
    const toEnd = moov(mvhd0(10, 75))
    toEnd.writeUInt32BE(0, 0)
    expect(await lengthOf(Buffer.concat([ftyp, toEnd]))).toBe(7.5)
  })

  it('gives nothing for a length not known, a header with no scale, or a file that is not one', async () => {
    expect(await lengthOf(Buffer.concat([ftyp, moov(mvhd0(1000, 0xffffffff))]))).toBeNull()
    expect(await lengthOf(Buffer.concat([ftyp, moov(mvhd0(0, 500))]))).toBeNull()
    expect(await lengthOf(Buffer.concat([ftyp, mdat]))).toBeNull()
    expect(await lengthOf(Buffer.from('104 loop'))).toBeNull()
    expect(await lengthOf(Buffer.alloc(0))).toBeNull()
    // A box claiming less than its own header is not a box.
    const broken = Buffer.from(ftyp)
    broken.writeUInt32BE(3, 0)
    expect(await lengthOf(broken)).toBeNull()
  })

  it('is read from a file on disk for MP4 and QuickTime, and not attempted for anything else', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'autosermon-previews-'))
    try {
      const file = join(dir, 'clip.mp4')
      writeFileSync(file, Buffer.concat([ftyp, mdat, moov(mvhd0(1000, 61_000))]))
      expect(await videoFileDuration(file, 'video/mp4')).toBe(61)
      expect(await videoFileDuration(file, 'video/quicktime')).toBe(61)
      expect(await videoFileDuration(file, 'video/webm')).toBeNull()
      expect(await videoFileDuration(join(dir, 'gone.mp4'), 'video/mp4')).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

/* ---------------------------------------------------------- bookkeeping */

describe('which files want a preview', () => {
  it('a video without a poster or a length, a picture without a thumbnail, and no internal picture or audio', () => {
    expect(needsPreview(asset('a'))).toBe(true)
    expect(needsPreview(asset('b', { thumb: 'data:x' }))).toBe(true)
    expect(needsPreview(asset('c', { duration: 4 }))).toBe(true)
    expect(needsPreview(asset('d', { thumb: 'data:x', duration: 4 }))).toBe(false)
    expect(needsPreview(asset('e', { kind: 'image', mime: 'image/png' }))).toBe(true)
    expect(needsPreview(asset('f', { kind: 'image', mime: 'image/png', thumb: 'data:x' }))).toBe(false)
    // A slide's own video still wants its poster: the deck's thumbnails of its slides are drawn from it.
    expect(needsPreview(asset('g', { internal: true }))).toBe(true)
    expect(needsPreview(asset('i', { kind: 'image', mime: 'image/png', internal: true }))).toBe(false)
    expect(needsPreview(asset('h', { kind: 'audio', mime: 'audio/mpeg' }))).toBe(false)
  })

  it('answers with only what the file has', () => {
    expect(previewOf(asset('a'))).toEqual({ id: 'a' })
    expect(previewOf(asset('b', { thumb: 'data:x', duration: 9 }))).toEqual({ id: 'b', thumb: 'data:x', duration: 9 })
  })
})

describe('the preview queue', () => {
  it('makes one at a time, in the order asked', async () => {
    const order: string[] = []
    const first = gate()
    const jobs = new PreviewJobs<string>(async (id) => {
      order.push(`start ${id}`)
      if (id === 'a') await first.promise
      order.push(`end ${id}`)
      return id
    })
    const a = jobs.run('a')
    const b = jobs.run('b')
    await tick()
    expect(order).toEqual(['start a'])
    expect(jobs.pending).toBe(2)
    first.open()
    expect(await a).toBe('a')
    expect(await b).toBe('b')
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b'])
    expect(jobs.pending).toBe(0)
  })

  it('asked twice while waiting, makes it once and gives both the same answer', async () => {
    const make = vi.fn(async (id: string) => `${id}!`)
    const jobs = new PreviewJobs<string>(make)
    const [one, two] = await Promise.all([jobs.run('a'), jobs.run('a')])
    expect(one).toBe('a!')
    expect(two).toBe('a!')
    expect(make).toHaveBeenCalledTimes(1)
  })

  it('makes each at most once a session, whatever the answer', async () => {
    const make = vi.fn(async () => null)
    const jobs = new PreviewJobs<string>(make)
    expect(await jobs.run('a')).toBeNull()
    expect(jobs.tried('a')).toBe(true)
    expect(await jobs.run('a')).toBeNull()
    expect(jobs.soon('a')).toBe(false)
    expect(make).toHaveBeenCalledTimes(1)
  })

  it('carries on past a file that throws', async () => {
    const jobs = new PreviewJobs<string>(async (id) => {
      if (id === 'bad') throw new Error('broken file')
      return id
    })
    const bad = jobs.run('bad')
    const good = jobs.run('good')
    expect(await bad).toBeNull()
    expect(await good).toBe('good')
  })

  it('takes only a short queue after imports; the rest wait to be shown', async () => {
    const hold = gate()
    const jobs = new PreviewJobs<string>(async (id) => {
      await hold.promise
      return id
    }, 2)
    expect(jobs.soon('a')).toBe(true)
    expect(jobs.soon('b')).toBe(true)
    expect(jobs.soon('c')).toBe(false)
    expect(jobs.tried('c')).toBe(false)
    // Shown on screen, it is made all the same.
    const c = jobs.run('c')
    hold.open()
    expect(await c).toBe('c')
  })

  it('says when a file is no longer being made, and starts nothing once stopped', async () => {
    const hold = gate()
    const make = vi.fn(async (id: string) => {
      await hold.promise
      return id
    })
    const jobs = new PreviewJobs<string>(make)
    const a = jobs.run('a')
    const b = jobs.run('b')
    let settled = false
    const waiting = jobs.settled('a').then(() => {
      settled = true
    })
    await tick()
    expect(settled).toBe(false)
    jobs.stop()
    hold.open()
    await waiting
    expect(settled).toBe(true)
    expect(await a).toBe('a')
    expect(await b).toBeNull()
    expect(make).toHaveBeenCalledTimes(1)
    expect(await jobs.run('c')).toBeNull()
    await jobs.settled('nothing')
  })
})

/* -------------------------------------------------------------- the store */

type Handler = (...args: unknown[]) => Promise<unknown>

describe('the media store’s previews', () => {
  let dir = ''
  let handlers: Map<string, Handler>

  const call = <T>(key: string, ...args: unknown[]): Promise<T> => handlers.get(key)!(...args) as Promise<T>

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-previews-store-'))
    handlers = new Map()
    shell.thumbnail.mockClear()
    await mediaModule.register({
      paths: { media: join(dir, 'media') },
      handle: (key: string, fn: Handler) => handlers.set(key, fn),
      emit: () => undefined,
      toast: () => undefined,
      settings: () => ({}),
      onSettingsChanged: () => () => undefined,
      services: {},
      mainWindow: () => null,
      projectionWindow: () => null
    } as never)
  })

  afterEach(async () => {
    await mediaModule.dispose?.()
    rmSync(dir, { recursive: true, force: true })
  })

  const importFile = async (name: string, bytes: Buffer): Promise<MediaAsset> => {
    const file = join(dir, name)
    writeFileSync(file, bytes)
    const [added] = await call<MediaAsset[]>('media:import', [file])
    return added
  }

  /** The system thumbnailer stands in where the window failed: Windows and macOS only. */
  const systemPoster = process.platform === 'win32' || process.platform === 'darwin'

  it('gives an imported video its length from the header, and a poster, kept in the index', async () => {
    const clip = await importFile('Welcome loop.mp4', Buffer.concat([ftyp, mdat, moov(mvhd0(1000, 12_500))]))
    expect(clip.kind).toBe('video')

    const [made] = await call<MediaPreview[]>('media:previews', [clip.id])
    expect(made).toMatchObject({ id: clip.id, duration: 12.5 })
    if (systemPoster) {
      // Kept as a file beside the media, which every window shows from its address.
      expect(made.thumb).toBe(`asset://media/thumbs/${clip.id}.jpg`)
      expect(readFileSync(join(dir, 'media', 'thumbs', `${clip.id}.jpg`), 'utf8')).toBe('poster')
    } else expect(made.thumb).toBeUndefined()

    await mediaStore()!.flush()
    const index = JSON.parse(readFileSync(join(dir, 'media', 'media.json'), 'utf8')) as { assets: MediaAsset[] }
    expect(index.assets.find((a) => a.id === clip.id)).toMatchObject({ duration: 12.5 })
    expect((await call<MediaAsset[]>('media:list')).find((a) => a.id === clip.id)?.duration).toBe(12.5)
  })

  it('answers again from what it kept, without making it a second time', async () => {
    const clip = await importFile('Countdown.mov', Buffer.concat([ftyp, moov(mvhd0(600, 6000)), mdat]))
    const first = await call<MediaPreview[]>('media:previews', [clip.id])
    const calls = shell.thumbnail.mock.calls.length
    const again = await call<MediaPreview[]>('media:previews', [clip.id, clip.id])
    expect(again).toEqual(first)
    expect(shell.thumbnail.mock.calls.length).toBe(calls)
  })

  it('gives a file nothing can read no length and no poster, and does not ask the system for a WebM', async () => {
    const clip = await importFile('104 loop.webm', Buffer.from('104 loop'))
    expect(await call<MediaPreview[]>('media:previews', [clip.id])).toEqual([{ id: clip.id }])
    expect(shell.thumbnail).not.toHaveBeenCalled()
  })

  it('refuses rubbish, an unknown id and an internal picture, without throwing; a slide’s own video answers', async () => {
    expect(await call<MediaPreview[]>('media:previews', null)).toEqual([])
    expect(await call<MediaPreview[]>('media:previews', ['nope', 7, ''])).toEqual([])
    const store = mediaStore()!
    const slide = await store.importBuffer('deck video.mp4', Buffer.concat([ftyp, moov(mvhd0(1, 5))]), 'video/mp4', {
      internal: true
    })
    // Its slides' thumbnails are drawn from its poster, so it answers with what it has: its length here.
    expect((await call<MediaPreview[]>('media:previews', [slide.id]))[0]).toMatchObject({ id: slide.id, duration: 5 })
    const picture = await store.importBuffer('deck picture.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), 'image/png', { internal: true })
    expect(await call<MediaPreview[]>('media:previews', [picture.id])).toEqual([])
  })
})
