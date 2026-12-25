/**
 * Bringing files into the media library without holding the main process.
 *
 * Every picture used to be decoded at full size on the main process as it
 * was imported, a few hundred milliseconds for a phone photo with every click
 * waiting behind it; pictures nativeImage could not read were drawn in a
 * shared hidden window with no queue, so two imports at once could each
 * capture the other's page; and every file was read twice, once to hash it
 * and once to copy it. What is pinned here:
 *
 *  - a small picture's thumbnail is made at import, and a large one's in the
 *    preview window afterwards, cut to the picture, one at a time, each its
 *    own; decoded here only when that window cannot open;
 *  - a new file is read once, copied in and hashed on the way; a second copy
 *    of a file here already is read and nothing written; a staged upload
 *    with its hash is renamed into place and read not at all; a document's
 *    file of any kind comes in from disk by the same rules (importFile);
 *  - one file imported twice at once is added once;
 *  - a large buffer is hashed a slice at a time to the same id;
 *  - halves of imports a closed app left are tidied after load.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaPreview } from '../../src/shared/ipc'
import type { MediaAsset } from '../../src/shared/types'

/** What the stand-in disk and the stand-in hidden window saw. */
const seen = vi.hoisted(() => ({
  reads: [] as string[],
  copies: [] as string[],
  decodes: 0,
  /** Whether a hidden window can be made at all. */
  windows: false,
  drawing: 0,
  mostDrawing: 0,
  /** What the file dialog hands back; nothing is a cancel. */
  picked: [] as string[],
  /** The hidden window hands back black frames, as one that never drew. */
  black: false
}))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const createReadStream = ((...args: Parameters<typeof real.createReadStream>) => {
    seen.reads.push(String(args[0]))
    return real.createReadStream(...args)
  }) as typeof real.createReadStream
  return { ...real, default: { ...real, createReadStream }, createReadStream }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const copyFile = (async (...args: Parameters<typeof real.copyFile>) => {
    seen.copies.push(String(args[0]))
    return real.copyFile(...args)
  }) as typeof real.copyFile
  return { ...real, default: { ...real, copyFile }, copyFile }
})

vi.mock('electron', async () => {
  const { GRAB_TITLE } = await import('../../src/main/services/media-previews')

  /** A frame that names the file its page drew, and its own size, in its JPEG bytes. */
  const frame = (label: string, width: number, height: number): Record<string, unknown> => {
    const image: Record<string, unknown> = {
      isEmpty: () => false,
      getSize: () => ({ width, height }),
      // Grey, or black all over while the window is made to hand back frames it never drew.
      toBitmap: () => Buffer.alloc(width * height * 4, seen.black ? 0 : 200),
      crop: (r: { width: number; height: number }) => frame(label, r.width, r.height),
      resize: () => image,
      toJPEG: () => Buffer.from(`${label} ${width}x${height}`),
      toPNG: () => Buffer.from(label)
    }
    return image
  }

  /** A hidden window that draws a page a little later, says so in its title, and captures what it drew. */
  class FakeWindow {
    private size: [number, number]
    private page = ''
    private listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    webContents = {
      setAudioMuted: () => undefined,
      on: (type: string, fn: (...args: unknown[]) => void) => {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
      },
      removeListener: (type: string, fn: (...args: unknown[]) => void) => {
        this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn))
      },
      capturePage: async () => frame(this.drawn(), ...this.size),
      // What the page has to draw on, and the screen's scale.
      executeJavaScript: async () => [...this.size, 1]
    }

    /** The file the loaded page shows, by its name in the media folder. */
    private drawn(): string {
      const src = /\.src=("[^"]*")/.exec(this.page)?.[1]
      return src ? String(JSON.parse(src)).split('/').pop()! : 'blank'
    }

    constructor(options: { width: number; height: number }) {
      if (!seen.windows) throw new Error('no windows in a unit test')
      this.size = [options.width, options.height]
    }

    getContentSize(): [number, number] {
      return this.size
    }

    setContentSize(width: number, height: number): void {
      this.size = [width, height]
    }

    isDestroyed(): boolean {
      return false
    }

    destroy(): void {}

    async loadFile(file: string): Promise<void> {
      const { readFile } = await import('node:fs/promises')
      this.page = await readFile(file, 'utf8')
      seen.drawing += 1
      seen.mostDrawing = Math.max(seen.mostDrawing, seen.drawing)
      const [width, height] = this.size
      // The picture lands with a bar above and below it: the frame is cut to it.
      setTimeout(() => {
        for (const fn of this.listeners.get('page-title-updated') ?? []) fn({}, `${GRAB_TITLE}ready:;0,10,${width},${height - 20}`)
      }, 15)
    }

    async loadURL(url: string): Promise<void> {
      if (url === 'about:blank' && this.page) {
        this.page = ''
        seen.drawing -= 1
      }
    }
  }

  return {
    BrowserWindow: FakeWindow,
    dialog: {
      showOpenDialog: async () => (seen.picked.length ? { canceled: false, filePaths: seen.picked } : { canceled: true, filePaths: [] })
    },
    nativeImage: {
      createFromBuffer: () => {
        seen.decodes += 1
        return {
          isEmpty: () => false,
          getSize: () => ({ width: 1, height: 1 }),
          toBitmap: () => Buffer.from([200, 200, 200, 255]),
          resize: () => ({ toJPEG: () => Buffer.from('decoded') }),
          toJPEG: () => Buffer.from('decoded')
        }
      }
    },
    shell: { showItemInFolder: () => undefined }
  }
})

const mediaModule = (await import('../../src/main/services/media')).default
const { importFailure, mediaStore, pictureWindowHeight } = await import('../../src/main/services/media')

type Handler = (...args: unknown[]) => Promise<unknown>

/** A PNG's signature and header, which is all the importer reads of it, and a tag to make each file its own. */
const png = (width: number, height: number, tag: string): Buffer => {
  const head = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0)
  head.writeUInt32BE(13, 8)
  head.write('IHDR', 12, 'latin1')
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return Buffer.concat([head, Buffer.from(tag)])
}

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

let dir = ''
let media = ''
let handlers: Map<string, Handler>
/** Every toast, as [kind, words]. */
let toasts: Array<[string, string]> = []

const call = <T>(key: string, ...args: unknown[]): Promise<T> => handlers.get(key)!(...args) as Promise<T>
const store = () => mediaStore()!
const settled = (): Promise<void> => (mediaStore() as unknown as { thumbsSettled: () => Promise<void> }).thumbsSettled()

const register = async (): Promise<void> => {
  await mediaModule.register({
    paths: { media },
    handle: (key: string, fn: Handler) => handlers.set(key, fn),
    emit: () => undefined,
    toast: (kind: string, text: string) => void toasts.push([kind, text]),
    settings: () => ({}),
    onSettingsChanged: () => () => undefined,
    services: {},
    mainWindow: () => null,
    projectionWindow: () => null
  } as never)
}

/** A file outside the media folder, as a person would pick one. */
const source = (name: string, bytes: Buffer): string => {
  const file = join(dir, name)
  writeFileSync(file, bytes)
  return file
}

/** Halves of imports left in the media folder; the index's own, there while it is being written, is not one. */
const temps = (): string[] => readdirSync(media).filter((name) => name.endsWith('.tmp') && name !== 'media.json.tmp')
const thumbOf = (asset: MediaAsset): string => readFileSync(join(media, 'thumbs', `${asset.id}.jpg`), 'utf8')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-import-'))
  media = join(dir, 'media')
  handlers = new Map()
  seen.reads = []
  seen.copies = []
  seen.decodes = 0
  seen.windows = true
  seen.drawing = 0
  seen.mostDrawing = 0
  seen.picked = []
  seen.black = false
  toasts = []
})

afterEach(async () => {
  await mediaModule.dispose?.()
  rmSync(dir, { recursive: true, force: true })
})

describe('pictures come in without being decoded on the main process', () => {
  it('makes a small picture’s thumbnail at import, and a large one’s in the preview window, cut to the picture', async () => {
    await register()
    const [small, large] = await store().importPaths([source('Logo.png', png(400, 300, 'logo')), source('Photo.png', png(4000, 3000, 'photo'))])
    expect(small.thumb).toBe(`asset://media/thumbs/${small.id}.jpg`)
    expect(thumbOf(small)).toBe('decoded')
    expect(large.thumb, 'a phone photo waits for the preview window').toBeUndefined()

    const [made] = await call<MediaPreview[]>('media:previews', [large.id])
    expect(made.thumb).toBe(`asset://media/thumbs/${large.id}.jpg`)
    // Drawn in a window the picture's shape (320 by 240), less the bars the page said it left.
    expect(thumbOf(large)).toBe(`${large.file} 320x220`)
    expect(seen.decodes, 'only the small picture was decoded here').toBe(1)
  })

  /*
   * The hidden window on some computers hands back a black frame it never
   * drew, and that frame was kept as the tile's picture for good (user, Nov
   * 2026: black tiles that a restart did not always fix).
   */
  it('decodes a picture here when the window hands back a black frame, rather than keep it', async () => {
    await register()
    seen.black = true
    const [large] = await store().importPaths([source('Photo.png', png(4000, 3000, 'photo'))])
    const [made] = await call<MediaPreview[]>('media:previews', [large.id])
    expect(made.thumb).toBe(`asset://media/thumbs/${large.id}.jpg`)
    expect(thumbOf(large), 'the black frame was kept').toBe('decoded')
  })

  it('leaves a see-through PNG to the preview window, which draws it on a checkerboard', async () => {
    await register()
    const logo = png(400, 300, 'logo')
    logo[25] = 6 // colour type 6: RGB with alpha
    const [small] = await store().importPaths([source('Logo.png', logo)])
    expect(small.thumb, 'decoded at import, where its transparent part turns black').toBeUndefined()
    expect(seen.decodes).toBe(0)
    await call<MediaPreview[]>('media:previews', [small.id])
    expect(thumbOf(small)).toMatch(new RegExp(`^${small.file} `))
  })

  it('gives pictures imported at once each its own thumbnail, drawn one at a time', async () => {
    await register()
    const files = ['A', 'B', 'C', 'D'].map((n) => source(`${n}.png`, png(3000, 2000, n)))
    const batches = await Promise.all(files.map((file) => store().importPaths([file])))
    const assets = batches.flat()
    const made = await call<MediaPreview[]>('media:previews', assets.map((a) => a.id))
    expect(made.map((m) => m.id)).toEqual(assets.map((a) => a.id))
    for (const asset of assets) expect(thumbOf(asset)).toMatch(new RegExp(`^${asset.file} `))
    expect(seen.mostDrawing).toBe(1)
    expect(seen.decodes).toBe(0)
  })

  it('decodes a picture here when the preview window cannot open, rather than leaving it without', async () => {
    seen.windows = false
    await register()
    const [photo] = await store().importPaths([source('Photo.png', png(4000, 3000, 'photo'))])
    expect(photo.thumb).toBeUndefined()
    const [made] = await call<MediaPreview[]>('media:previews', [photo.id])
    expect(made.thumb).toBe(`asset://media/thumbs/${photo.id}.jpg`)
    expect(thumbOf(photo)).toBe('decoded')
  })

  it('gives code that sends a thumbnail on the bytes, made first when there were none', async () => {
    await register()
    const [photo] = await store().importPaths([source('Photo.png', png(4000, 3000, 'photo'))])
    const got = await store().thumbBytes(photo.id)
    expect(got?.mime).toBe('image/jpeg')
    expect(got?.bytes.toString()).toBe(`${photo.file} 320x220`)
  })

  it('shapes the window from the picture’s header, within reason', () => {
    expect(pictureWindowHeight({ width: 4000, height: 3000 })).toBe(240)
    expect(pictureWindowHeight({ width: 3024, height: 4032 })).toBe(427)
    expect(pictureWindowHeight({ width: 300, height: 9000 })).toBe(640)
    expect(pictureWindowHeight({ width: 9000, height: 100 })).toBe(90)
    expect(pictureWindowHeight({})).toBe(320)
  })
})

describe('files read once', () => {
  it('copies a new file in one read, and reads a second copy of one here already without writing it', async () => {
    await register()
    const first = source('Sunrise.png', png(10, 10, 'aaaa'))
    const [a] = await store().importPaths([first])
    expect(seen.reads.filter((p) => p === first)).toHaveLength(1)
    expect(seen.copies).toEqual([])
    expect(readFileSync(join(media, a.file))).toEqual(readFileSync(first))

    const again = source('Sunrise copy.png', png(10, 10, 'aaaa'))
    const [same] = await store().importPaths([again])
    expect(same.id).toBe(a.id)
    expect(seen.reads.filter((p) => p === again)).toHaveLength(1)
    expect(seen.copies).toEqual([])

    // The same size as one here, other bytes: hashed first to know, then copied.
    const other = source('Sunset.png', png(10, 10, 'bbbb'))
    const [b] = await store().importPaths([other])
    expect(b.id).not.toBe(a.id)
    expect(seen.copies).toEqual([other])
    expect(readFileSync(join(media, b.file))).toEqual(readFileSync(other))

    expect(store().list()).toHaveLength(2)
    expect(temps()).toEqual([])
  })

  it('adds one file once when it is imported twice at once', async () => {
    await register()
    const bytes = png(10, 10, 'twice')
    const [[x], [y]] = await Promise.all([
      store().importPaths([source('One.png', bytes)]),
      store().importPaths([source('Two.png', bytes)])
    ])
    expect(x.id).toBe(y.id)
    const buffers = await Promise.all([store().importBuffer('Three.png', png(10, 10, 'buf')), store().importBuffer('Four.png', png(10, 10, 'buf'))])
    expect(buffers[0].id).toBe(buffers[1].id)
    expect(store().list()).toHaveLength(2)
    expect(readdirSync(media).filter((name) => name.endsWith('.png')).sort()).toEqual([x.file, buffers[0].file].sort())
    expect(temps()).toEqual([])
  })

  it('takes a staged upload by its hash and a rename, reading nothing', async () => {
    await register()
    const bytes = png(10, 10, 'upload')
    const staged = join(media, 'IMG_0100.png')
    writeFileSync(staged, bytes)
    const [added] = await store().importPaths([staged], { hashes: new Map([[staged, sha(bytes)]]), move: true })
    expect(added.id).toBe(sha(bytes).slice(0, 32))
    expect(seen.reads).toEqual([])
    expect(seen.copies).toEqual([])
    expect(existsSync(staged)).toBe(false)
    expect(readFileSync(join(media, added.file))).toEqual(bytes)

    // A hash that is not one is not trusted: the file is read for its own, and still moved rather than copied.
    const other = join(media, 'IMG_0101.png')
    const secondBytes = png(10, 10, 'second')
    writeFileSync(other, secondBytes)
    const [second] = await store().importPaths([other], { hashes: new Map([[other, 'not a hash']]), move: true })
    expect(second.id).toBe(sha(secondBytes).slice(0, 32))
    expect(seen.reads).toEqual([other])
    expect(seen.copies).toEqual([])
    expect(existsSync(other)).toBe(false)
    expect(readFileSync(join(media, second.file))).toEqual(secondBytes)
  })

  it('takes a document’s file from disk whatever its kind, in one read, or by its hash and a rename', async () => {
    await register()
    // A kind the picker refuses, as a deck may carry: kept for its slides, never read whole.
    const bytes = Buffer.from('a picture of some other kind')
    const unpacked = source('unpacked-1', bytes)
    const tiff = await store().importFile(unpacked, 'Flyer.tiff', 'image/tiff', { internal: true })
    expect(tiff.id).toBe(sha(bytes).slice(0, 32))
    expect(tiff.file).toBe(`${tiff.id}.tiff`)
    expect(tiff.name).toBe('Flyer.tiff')
    expect(tiff.internal).toBe(true)
    expect(seen.reads.filter((p) => p === unpacked)).toHaveLength(1)
    expect(seen.copies).toEqual([])
    expect(existsSync(unpacked), 'copied, so the caller’s file is the caller’s').toBe(true)
    expect(readFileSync(join(media, tiff.file))).toEqual(bytes)
    // The screens and exports may ask for the file itself.
    expect(store().originalUrl(tiff.id)).toBe(`asset://media/${tiff.file}`)
    expect(store().originalUrl('gone')).toBe('')

    // With its hash and a move: renamed in, read not at all.
    const more = Buffer.from('a second file of another kind')
    const moved = source('unpacked-2', more)
    const loop = await store().importFile(moved, 'Loop.mkv', undefined, { hash: sha(more), move: true, internal: true })
    expect(loop.id).toBe(sha(more).slice(0, 32))
    expect(seen.reads.filter((p) => p === moved)).toEqual([])
    expect(existsSync(moved)).toBe(false)
    expect(readFileSync(join(media, loop.file))).toEqual(more)

    // One here already is handed back as it is, and the caller's file left where it is.
    const again = source('unpacked-3', bytes)
    const same = await store().importFile(again, 'Other.tiff', undefined, { move: true })
    expect(same).toBe(store().get(tiff.id))
    expect(same.internal).toBe(true)
    expect(existsSync(again)).toBe(true)
    expect(store().list()).toHaveLength(2)
    expect(temps()).toEqual([])
  })

  it('hashes a large buffer a slice at a time to the same id', async () => {
    await register()
    const bytes = Buffer.alloc(20 * 1024 * 1024)
    for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i % 251
    const video = await store().importBuffer('Loop.mp4', bytes, 'video/mp4', { internal: true })
    expect(video.id).toBe(sha(bytes).slice(0, 32))
  })

  it('tidies halves of imports a closed app left, after load, and nothing else', async () => {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(media, { recursive: true })
    for (const name of ['.import-left.tmp', '0123456789abcdef0123456789abcdef.png.tmp', '.upload-x.part', 'keep.png']) {
      writeFileSync(join(media, name), 'x')
    }
    await register()
    await settled()
    const left = readdirSync(media)
    expect(left).not.toContain('.import-left.tmp')
    expect(left).not.toContain('0123456789abcdef0123456789abcdef.png.tmp')
    expect(left).toEqual(expect.arrayContaining(['.upload-x.part', 'keep.png']))
  })
})

describe('where an import lands', () => {
  const names = (): string[] => store().browsable().map((a) => a.name)

  it('puts what is added after the files already in the dock, in the order it was picked', async () => {
    await register()
    await store().importPaths([source('A.png', png(10, 10, 'a'))])
    await store().importPaths([source('B.png', png(10, 10, 'b')), source('C.png', png(10, 10, 'c'))])
    expect(names()).toEqual(['A.png', 'B.png', 'C.png'])
  })

  it('moves none of the files an older dock never ordered: the new one goes after them as they are shown', async () => {
    await register()
    const added = await store().importPaths(['A.png', 'B.png', 'C.png'].map((name, i) => source(name, png(10, 10, `old${i}`))))
    // As an index from before orders were kept: no order, shown newest first.
    added.forEach((a, i) => {
      const held = store().get(a.id)!
      delete held.order
      held.createdAt = 1000 * (i + 1)
    })
    expect(names()).toEqual(['C.png', 'B.png', 'A.png'])
    await store().importPaths([source('D.png', png(10, 10, 'd'))])
    expect(names()).toEqual(['C.png', 'B.png', 'A.png', 'D.png'])
  })
})

describe('what an import says', () => {
  it('names a failure by its reason, without the paths a system error carries', () => {
    expect(importFailure(Object.assign(new Error("ENOSPC: no space left on device, copyfile 'C:\a.png' -> 'D:\b.png'"), { code: 'ENOSPC' }))).toBe(
      'no space left on device'
    )
    expect(importFailure(new Error('The file is locked'))).toBe('The file is locked')
    expect(importFailure('gone')).toBe('gone')
  })

  it('says once what failed, however many files it was', async () => {
    await register()
    const got = await store().importPaths([join(dir, 'gone one.png'), join(dir, 'gone two.png'), join(dir, 'gone three.png')])
    expect(got).toEqual([])
    expect(toasts).toEqual([['error', 'Could not import 3 files: no such file or directory']])

    toasts = []
    await store().importPaths([join(dir, 'gone one.png')])
    expect(toasts).toEqual([['error', 'Could not import gone one.png: no such file or directory']])
  })

  it('says what came in only when it opened the file dialog itself', async () => {
    await register()
    const handed = await call<MediaAsset[]>('media:import', [source('Handed.png', png(10, 10, 'handed'))])
    expect(handed).toHaveLength(1)
    expect(toasts, 'a caller that passes its files says what came in').toEqual([])

    seen.picked = [source('Picked.png', png(10, 10, 'picked'))]
    const picked = await call<MediaAsset[]>('media:import')
    expect(picked).toHaveLength(1)
    expect(toasts).toEqual([['success', 'Imported 1 file.']])
  })
})
