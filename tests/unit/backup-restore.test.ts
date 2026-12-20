/**
 * A backup and its restore, through the real library and media services.
 *
 * Files go into a backup from disk and come out of it one at a time, so a
 * backup of hours of video is never held in memory. A file new to the
 * computer it is restored on used to come back named after its hash and on
 * no shelf; one the library still lists but the disk has lost was left out
 * of the backup without a word. Restoring on the computer a backup came from
 * copies none of its files again.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings, textSlide } from '@shared/defaults'
import type { MediaAsset, ServiceItem } from '@shared/types'

const answers = vi.hoisted(() => ({ file: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: !answers.file, filePath: answers.file || undefined })
  },
  // Thumbnails of anything but PNG/JPEG go through a hidden window; none here.
  BrowserWindow: class {
    constructor() {
      throw new Error('no windows in a unit test')
    }
  },
  nativeImage: {
    createFromBuffer: () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 1, height: 1 }),
      resize: () => ({ toJPEG: () => Buffer.from('thumb') }),
      toJPEG: () => Buffer.from('thumb')
    })
  },
  shell: { showItemInFolder: () => undefined }
}))
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')

const { default: library } = await import('../../src/main/services/library')
const { default: mediaModule, mediaStore } = await import('../../src/main/services/media')
const { readDocument } = await import('../../src/main/services/formats')

type Handler = (...args: unknown[]) => unknown

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
/** Past what a document's file is taken in from memory: this one is unpacked to disk and moved in. */
const LARGE = 65 * 1024 * 1024

const dirs: string[] = []
const handlers = new Map<string, Handler>()
const toasts: Array<{ kind: string; text: string }> = []

const fresh = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'autosermon-backup-'))
  dirs.push(made)
  return made
}

const call = async <T = unknown>(key: string, ...args: unknown[]): Promise<T> => {
  const fn = handlers.get(key)
  if (!fn) throw new Error(`no handler for ${key}`)
  return (await fn(...args)) as T
}

const store = () => mediaStore()!
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** One computer: a library and a media folder under `root`. */
const start = async (root: string): Promise<void> => {
  await mediaModule.dispose?.()
  handlers.clear()
  const settings = defaultSettings()
  const ctx = {
    paths: { library: join(root, 'library'), media: join(root, 'media') },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => void handlers.set(key, fn),
    emit: () => undefined,
    toast: (kind: string, text: string) => void toasts.push({ kind, text }),
    patchSettings: async () => settings,
    mainWindow: () => null,
    projectionWindow: () => null,
    services: {}
  } as unknown as ServiceContext
  await library.register(ctx)
  await mediaModule.register(ctx)
}

const song = (id: string, assetId: string): ServiceItem => ({
  id,
  kind: 'song',
  name: `Song ${id}`,
  color: '#e5484d',
  slides: [{ ...textSlide('line one of song A'), id: `${id}-s0`, background: { type: 'image', value: '', assetId, fit: 'cover' } }],
  tags: [],
  arrangement: null,
  folderId: null,
  themeId: null,
  createdAt: 1,
  updatedAt: 1
})

/** A picture and a long song in the media library, the picture on a shelf; the item that uses the picture. */
const fill = async (root: string): Promise<{ pic: MediaAsset; long: MediaAsset; longBytes: Buffer }> => {
  const pic = await store().importBuffer('Sunrise.png', Buffer.concat([PNG, Buffer.from('sunrise')]))
  const src = join(root, 'picked')
  mkdirSync(src, { recursive: true })
  const longBytes = Buffer.alloc(LARGE + 3)
  for (let i = 0; i < longBytes.length; i += 4096) longBytes[i] = (i / 4096) & 0xff
  writeFileSync(join(src, 'Long Song.mp3'), longBytes)
  const [long] = await store().importPaths([join(src, 'Long Song.mp3')])
  await call('media:saveFolder', { id: 'shelf', name: 'Backgrounds', parentId: null })
  store().update(pic.id, { folderId: 'shelf', tags: ['easter'], fit: 'blur' })
  store().update(long.id, { credit: 'The choir' })
  await call('library:saveItem', song('grace', pic.id))
  await store().flush()
  return { pic: store().get(pic.id)!, long: store().get(long.id)!, longBytes }
}

const backup = async (root: string): Promise<string> => {
  answers.file = join(root, 'backup.asbak')
  const done = await call<{ canceled: boolean; path: string | null }>('doc:backup')
  expect(done.canceled).toBe(false)
  return done.path!
}

beforeEach(() => {
  toasts.length = 0
  answers.file = ''
})

afterEach(async () => {
  await mediaModule.dispose?.()
  await library.dispose?.()
  for (const made of dirs.splice(0)) rmSync(made, { recursive: true, force: true })
})

// Each backs up and restores tens of megabytes: past the 5 s default on a busy machine.
describe('a backup restored on another computer', () => {
  it('brings back every file with its name, its shelf and its look', async () => {
    const first = fresh()
    await start(first)
    const { pic, long, longBytes } = await fill(first)
    const file = await backup(first)
    expect(toasts.find((t) => t.kind === 'success')?.text).toMatch(/^Exported backup\.asbak with 2 media files · 6\d\.\d MB\.$/)

    const second = fresh()
    await start(second)
    toasts.length = 0
    const fromMemory = vi.spyOn(store(), 'importBuffer')
    const fromDisk = vi.spyOn(store(), 'importPaths')
    const restored = await call<{ ok: boolean; error?: string }>('doc:restore', file)
    expect(restored.error ?? '').toBe('')
    expect(restored.ok).toBe(true)
    expect(toasts.filter((t) => t.kind !== 'success')).toEqual([])
    // The picture from memory; the long song unpacked to disk and moved in, never held whole.
    expect(fromMemory.mock.calls.map(([name]) => name)).toEqual([pic.file])
    expect(fromDisk).toHaveBeenCalledTimes(1)
    expect(fromDisk.mock.calls[0][1]).toMatchObject({ move: true, internal: false })

    const back = new Map(store().list().map((asset) => [asset.id, asset]))
    expect(back.get(pic.id)).toMatchObject({ name: 'Sunrise.png', folderId: 'shelf', tags: ['easter'], fit: 'blur' })
    expect(back.get(long.id)).toMatchObject({ name: 'Long Song.mp3', credit: 'The choir', size: longBytes.length })
    expect(sha(readFileSync(store().absPath(back.get(long.id)!)))).toBe(sha(longBytes))
    // The slide's picture is the one restored.
    const items = (await call<{ items: ServiceItem[] }>('library:parts', ['items'], null)).items
    const bg = items.find((item) => item.id === 'grace')?.slides[0].background
    expect(bg?.type === 'image' && bg.assetId).toBe(pic.id)
    // Nothing is left half unpacked.
    const unpacking = join(second, 'library', '.unpacking')
    expect(existsSync(unpacking) ? readdirSync(unpacking) : []).toEqual([])
  }, 30_000)

  it('on the computer it came from, copies no file again', async () => {
    const root = fresh()
    await start(root)
    const { pic } = await fill(root)
    const file = await backup(root)
    store().update(pic.id, { name: 'Renamed since' })
    const fromMemory = vi.spyOn(store(), 'importBuffer')
    const fromDisk = vi.spyOn(store(), 'importPaths')
    const restored = await call<{ ok: boolean }>('doc:restore', file)
    expect(restored.ok).toBe(true)
    expect(fromMemory).not.toHaveBeenCalled()
    expect(fromDisk).not.toHaveBeenCalled()
    // A file the library had keeps what it has here.
    expect(store().get(pic.id)?.name).toBe('Renamed since')
  }, 30_000)
})

describe('a backup with a file the disk has lost', () => {
  it('is written without it, and says which', async () => {
    const root = fresh()
    await start(root)
    const { pic, long } = await fill(root)
    unlinkSync(store().absPath(pic))
    const file = await backup(root)
    expect(toasts.find((t) => t.kind === 'warn')?.text).toBe(
      'A media file could not be read and was left out: Sunrise.png. Add it to Media again, then export again.'
    )
    const second = fresh()
    await start(second)
    expect((await call<{ ok: boolean }>('doc:restore', file)).ok).toBe(true)
    expect(store().list().map((asset) => asset.id)).toEqual([long.id])
    // Its slide still names it: the restore says it is not here.
    expect(toasts.filter((t) => t.kind === 'warn').at(-1)?.text).toBe(
      'A media file this backup uses is not on this computer: Sunrise.png. Add the same file to Media to bring it back.'
    )
  }, 30_000)
})

describe('a backup without its media files', () => {
  const light = async (root: string): Promise<string> => {
    answers.file = join(root, 'light.asbak')
    const done = await call<{ canceled: boolean; path: string | null }>('doc:backup', { media: false })
    expect(done.canceled).toBe(false)
    return done.path!
  }

  it('holds none of them, and still lists them all', async () => {
    const root = fresh()
    await start(root)
    const { pic, long } = await fill(root)
    const file = await light(root)
    expect(toasts.find((t) => t.kind === 'success')?.text).toMatch(/^Exported light\.asbak · [\d.]+ (KB|MB)\.$/)
    const read = await readDocument(file)
    expect(read.assets).toEqual([])
    const listed = read.body.kind === 'backup' ? read.body.backup.media.map((asset) => asset.id) : []
    expect(listed.sort()).toEqual([pic.id, long.id].sort())
  }, 30_000)

  it('restored on the computer it came from, keeps every file and says nothing of them', async () => {
    const root = fresh()
    await start(root)
    const { pic, long } = await fill(root)
    const file = await light(root)
    toasts.length = 0
    const restored = await call<{ ok: boolean; error?: string }>('doc:restore', file)
    expect(restored.error ?? '').toBe('')
    expect(toasts.filter((t) => t.kind !== 'success')).toEqual([])
    expect(store().get(pic.id)).toMatchObject({ name: 'Sunrise.png', folderId: 'shelf' })
    expect(store().get(long.id)).toMatchObject({ name: 'Long Song.mp3' })
    const items = (await call<{ items: ServiceItem[] }>('library:parts', ['items'], null)).items
    const bg = items.find((item) => item.id === 'grace')?.slides[0].background
    expect(bg?.type === 'image' && bg.assetId).toBe(pic.id)
  }, 30_000)

  it('restored where the files are not, names the ones it uses, and the same file added comes back', async () => {
    const first = fresh()
    await start(first)
    const { pic } = await fill(first)
    const file = await light(first)

    const second = fresh()
    await start(second)
    toasts.length = 0
    const restored = await call<{ ok: boolean; error?: string }>('doc:restore', file)
    expect(restored.error ?? '').toBe('')
    expect(restored.ok).toBe(true)
    // The long song is in no item: only the picture the song uses is missed.
    expect(toasts.filter((t) => t.kind === 'warn').map((t) => t.text)).toEqual([
      'A media file this backup uses is not on this computer: Sunrise.png. Add the same file to Media to bring it back.'
    ])
    const again = await store().importBuffer('Copied over.png', Buffer.concat([PNG, Buffer.from('sunrise')]))
    expect(again.id).toBe(pic.id)
  }, 30_000)
})

describe('a backup 1.0.7 wrote', () => {
  it('restores, its files named as they were', async () => {
    const root = fresh()
    await start(root)
    const bytes = Buffer.concat([PNG, Buffer.from('old')])
    const id = sha(bytes).slice(0, 32)
    const asset: MediaAsset = { id, name: 'Old Cross.png', kind: 'image', file: `${id}.png`, mime: 'image/png', size: bytes.length, tags: [], createdAt: 1, folderId: null, order: 3 }
    const manifest = { app: 'AutoSermon', format: 1, kind: 'backup', version: '1.0.7', createdAt: 1, assets: [{ id, file: asset.file, mime: 'image/png', size: bytes.length, internal: false }] }
    const payload = { savedAt: 1, appVersion: '1.0.7', settings: null, items: [song('old', id)], playlists: [], folders: [], themes: [], templates: [], schedules: [], layouts: [], media: [asset], mediaFolders: [] }
    const file = join(root, 'old.asbak')
    writeFileSync(
      file,
      zipSync(
        {
          [`assets/${asset.file}`]: [bytes, { level: 0 }],
          'manifest.json': [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }],
          'payload.json': [strToU8(JSON.stringify(payload)), { level: 6 }]
        },
        { level: 6 }
      )
    )
    const restored = await call<{ ok: boolean; error?: string }>('doc:restore', file)
    expect(restored.error ?? '').toBe('')
    expect(store().get(id)).toMatchObject({ name: 'Old Cross.png', order: 3 })
    expect(readFileSync(store().absPath(store().get(id)!)).equals(bytes)).toBe(true)
  })
})
