/**
 * Media thumbnails as files, and the media index written once for many changes.
 *
 * Every picture's thumbnail and every video's poster used to be a JPEG data
 * URL inside media.json: about 50 MB for the 3,534 files of the owner's
 * ProPresenter workspace, rewritten whole every 200 ms through an import of a
 * media bin, with each write queued behind the last however slow, and sent
 * whole to every window on every change to the dock. What is pinned here:
 *
 *  - a thumbnail is a small file in media/thumbs, and the index and every
 *    list carry only its asset:// address;
 *  - an index an older build wrote has its inline thumbnails moved to files
 *    once, after load, and is then written with addresses;
 *  - a thumbnail whose file has gone is forgotten (the tile makes it again),
 *    a file nothing names goes, and deleting a file deletes its thumbnail;
 *  - a thumbnail folder that cannot be written keeps thumbnails inline;
 *  - main-process code gets a thumbnail's bytes from the store;
 *  - a hundred imports are a couple of writes, and no write ever queues
 *    behind more than the one on disk.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaAsset } from '../../src/shared/types'

vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor() {
      throw new Error('no windows in a unit test')
    }
  },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  nativeImage: {
    // A thumbnail file holding the word "black" decodes black all over.
    createFromBuffer: (bytes: Buffer) => ({
      isEmpty: () => false,
      getSize: () => ({ width: 1, height: 1 }),
      toBitmap: () => Buffer.from(String(bytes) === 'black' ? [0, 0, 0, 255] : [200, 200, 200, 255]),
      resize: () => ({ toJPEG: () => Buffer.from('thumb') }),
      toJPEG: () => Buffer.from('thumb')
    })
  },
  shell: {
    showItemInFolder: () => undefined,
    // The Recycle Bin: what goes in it is gone from the folder.
    trashItem: async (path: string) => (await import('node:fs')).rmSync(path, { recursive: true })
  }
}))

/** Every write of an index, with a way to hold the next ones on the disk for a while. */
const disk = vi.hoisted(() => ({ writes: [] as string[], hold: null as Promise<void> | null }))

vi.mock('../../src/main/services/formats', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/services/formats')>()
  return {
    ...real,
    writeJsonAtomic: async (file: string, value: unknown) => {
      disk.writes.push(file)
      if (disk.hold) await disk.hold
      return real.writeJsonAtomic(file, value)
    }
  }
})

const mediaModule = (await import('../../src/main/services/media')).default
const { mediaStore } = await import('../../src/main/services/media')

type Handler = (...args: unknown[]) => Promise<unknown>

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
// Opaque (RGB, colour type 2): a see-through PNG is left to the preview window, which a unit test has none of.
PNG[25] = 2
const bytesFor = (tag: string): Buffer => Buffer.concat([PNG, Buffer.from(tag)])

const asset = (id: string, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  name: `${id}.png`,
  kind: 'image',
  file: `${id}.png`,
  mime: 'image/png',
  size: 10,
  tags: [],
  createdAt: 1_000_000,
  ...extra
})

const inline = (text: string): string => `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`
const address = (id: string): string => `asset://media/thumbs/${id}.jpg`

let dir = ''
let handlers: Map<string, Handler>
let changes: string[][]

const call = <T>(key: string, ...args: unknown[]): Promise<T> => handlers.get(key)!(...args) as Promise<T>
const store = () => mediaStore()!
/** Resolves once the store has tidied and moved its thumbnails after load. */
const settled = (): Promise<void> => (mediaStore() as unknown as { thumbsSettled: () => Promise<void> }).thumbsSettled()
const thumbs = (...parts: string[]): string => join(dir, 'thumbs', ...parts)

const register = async (): Promise<void> => {
  await mediaModule.register({
    paths: { media: dir },
    handle: (key: string, fn: Handler) => handlers.set(key, fn),
    emit: (event: { type: string; collections?: string[] }) => {
      if (event.type === 'library:changed') changes.push(event.collections ?? [])
    },
    toast: () => undefined,
    settings: () => ({}),
    onSettingsChanged: () => () => undefined,
    services: {},
    mainWindow: () => null,
    projectionWindow: () => null
  } as never)
}

/** A media.json as an older build wrote it, with the files it names on disk. */
const writeIndex = (assets: MediaAsset[]): void => {
  for (const a of assets) writeFileSync(join(dir, a.file), bytesFor(a.id))
  writeFileSync(join(dir, 'media.json'), JSON.stringify({ version: 3, assets, folders: [] }))
}

const readIndex = (): { assets: MediaAsset[] } => JSON.parse(readFileSync(join(dir, 'media.json'), 'utf8'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-thumbs-'))
  handlers = new Map()
  changes = []
  disk.writes = []
  disk.hold = null
})

afterEach(async () => {
  disk.hold = null
  await mediaModule.dispose?.()
  rmSync(dir, { recursive: true, force: true })
})

describe('thumbnails as files', () => {
  it('keeps a picture’s thumbnail beside the media, and only its address in the index and the lists', async () => {
    await register()
    const pic = await store().importBuffer('Sunrise.png', bytesFor('sunrise'))
    expect(pic.thumb).toBe(address(pic.id))
    expect(readFileSync(thumbs(`${pic.id}.jpg`), 'utf8')).toBe('thumb')

    const [listed] = await call<MediaAsset[]>('media:list')
    expect(listed.thumb).toBe(address(pic.id))
    await store().flush()
    expect(readIndex().assets[0].thumb).toBe(address(pic.id))
    expect(readFileSync(join(dir, 'media.json'), 'utf8')).not.toContain('base64')

    // For code that sends the picture on, the bytes themselves.
    expect(await store().thumbBytes(pic.id)).toEqual({ mime: 'image/jpeg', bytes: Buffer.from('thumb') })
    expect(await store().thumbBytes('nothing')).toBeNull()
  })

  it('moves an older index’s inline thumbnails to files once, after load, and says so once', async () => {
    writeIndex([
      asset('aaa', { thumb: inline('first'), order: 0 }),
      asset('bbb', { thumb: inline('second'), order: 1 }),
      asset('ccc', { order: 2 }),
      asset('ddd', { internal: true })
    ])
    await register()
    // Still showing what it had until its file is written.
    expect(store().get('aaa')?.thumb).toMatch(/^(data:image\/jpeg|asset:)/)
    await settled()

    expect(store().get('aaa')?.thumb).toBe(address('aaa'))
    expect(store().get('bbb')?.thumb).toBe(address('bbb'))
    expect(store().get('ccc')?.thumb).toBeUndefined()
    expect(store().get('ddd')?.thumb).toBeUndefined()
    expect(readFileSync(thumbs('aaa.jpg'), 'utf8')).toBe('first')
    expect(readFileSync(thumbs('bbb.jpg'), 'utf8')).toBe('second')
    // Bytes the same either side of the move.
    expect((await store().thumbBytes('bbb'))?.bytes.toString()).toBe('second')

    const written = readIndex().assets
    expect(written.find((a) => a.id === 'aaa')?.thumb).toBe(address('aaa'))
    expect(written.some((a) => a.thumb?.startsWith('data:'))).toBe(false)
    expect(changes).toEqual([['media']])

    // Once: nothing is moved, written or announced on the next launch.
    await mediaModule.dispose?.()
    changes = []
    disk.writes = []
    await register()
    await settled()
    expect(store().get('aaa')?.thumb).toBe(address('aaa'))
    expect(changes).toEqual([])
    expect(disk.writes).toEqual([])
  })

  it('forgets a thumbnail whose file has gone, and deletes files nothing names', async () => {
    writeIndex([asset('kept', { thumb: address('kept') }), asset('lost', { thumb: address('lost') }), asset('made-internal', { internal: true })])
    mkdirSync(thumbs(), { recursive: true })
    writeFileSync(thumbs('kept.jpg'), 'kept')
    // A picture made internal since, and one deleted while the app was not looking.
    writeFileSync(thumbs('made-internal.jpg'), 'old')
    writeFileSync(thumbs('gone.jpg'), 'old')
    await register()
    await settled()

    expect(store().get('kept')?.thumb).toBe(address('kept'))
    // Made again when its tile is shown, rather than drawn broken.
    expect(store().get('lost')?.thumb).toBeUndefined()
    expect(existsSync(thumbs('kept.jpg'))).toBe(true)
    expect(existsSync(thumbs('made-internal.jpg'))).toBe(false)
    expect(existsSync(thumbs('gone.jpg'))).toBe(false)
  })

  // Earlier versions kept a frame the hidden window had not drawn: those tiles were black on every launch.
  it('makes a picture’s thumbnail again after load when the one on disk is black or will not load', async () => {
    writeIndex([
      asset('fine', { thumb: address('fine') }),
      asset('black', { thumb: address('black') }),
      asset('poster', { kind: 'video', file: 'poster.mp4', mime: 'video/mp4', thumb: address('poster') })
    ])
    mkdirSync(thumbs(), { recursive: true })
    writeFileSync(thumbs('fine.jpg'), 'fine')
    writeFileSync(thumbs('black.jpg'), 'black')
    // A clip may open on black: a video's poster is left as it is.
    writeFileSync(thumbs('poster.jpg'), 'black')
    await register()
    await settled()
    // Made again in the background: waited for as a tile asking for it would.
    await call('media:previews', ['black'])

    expect(store().get('fine')?.thumb).toBe(address('fine'))
    expect(store().get('poster')?.thumb).toBe(address('poster'))
    // Decoded again here (the window is not available in a unit test): a real picture, not black.
    expect(store().get('black')?.thumb).toBe(address('black'))
    expect(readFileSync(thumbs('black.jpg'), 'utf8')).toBe('thumb')
  })

  it('deletes a file’s thumbnail with the file', async () => {
    await register()
    const pic = await store().importBuffer('Sunrise.png', bytesFor('sunrise'))
    expect(existsSync(thumbs(`${pic.id}.jpg`))).toBe(true)
    await call('media:delete', pic.id, 'file')
    expect(existsSync(thumbs(`${pic.id}.jpg`))).toBe(false)
    expect(existsSync(join(dir, pic.file))).toBe(false)
  })

  it('keeps a thumbnail inline when its folder cannot be written', async () => {
    // A file where the folder should be.
    writeFileSync(join(dir, 'thumbs'), 'not a folder')
    await register()
    const pic = await store().importBuffer('Sunrise.png', bytesFor('sunrise'))
    expect(pic.thumb).toBe(inline('thumb'))
    expect((await store().thumbBytes(pic.id))?.bytes.toString()).toBe('thumb')
  })
})

describe('writing the index', () => {
  it('writes a hundred imports as a couple of writes', async () => {
    await register()
    disk.writes = []
    const started = Date.now()
    for (let i = 0; i < 100; i += 1) await store().importBuffer(`p${i}.png`, bytesFor(`p${i}`))
    const seconds = Math.ceil((Date.now() - started) / 1000)
    await store().flush()
    /*
     * It was one a file. Now one a second while they come quickly, and never
     * more than one per quiet spell (a fifth of a second), which a busy test
     * machine, slow between imports, does reach; and the flush.
     */
    expect(disk.writes.length).toBeGreaterThan(0)
    expect(disk.writes.length).toBeLessThanOrEqual(seconds * 5 + 2)
    expect(readIndex().assets).toHaveLength(100)
  }, 30_000)

  it('never queues more than one write behind the one on disk, and that one has every change', async () => {
    await register()
    disk.writes = []
    let release: () => void = () => undefined
    disk.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = store().flush()
    const waiting: Promise<void>[] = []
    for (let i = 0; i < 20; i += 1) waiting.push(store().flush())
    await store().importBuffer('Last.png', bytesFor('last'))
    waiting.push(store().flush())
    expect(disk.writes).toHaveLength(1)
    disk.hold = null
    release()
    await Promise.all([first, ...waiting])
    expect(disk.writes).toHaveLength(2)
    expect(readIndex().assets.map((a) => a.name)).toEqual(['Last.png'])
  })
})
