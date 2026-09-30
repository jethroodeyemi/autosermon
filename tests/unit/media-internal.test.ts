/**
 * A PowerPoint deck's pictures: kept for its slides, listed nowhere a person
 * browses, and removed with the last item that uses them.
 *
 * On 30 Sep the owner found every slide of every imported deck in the media
 * dock — "media items are media assets specifically put in there, mostly used
 * for backgrounds". The pictures have to stay (the slides are drawn from
 * them) but not there. The rules below decide what leaves the dock and, worse,
 * what is deleted from disk, so each is pinned here:
 *
 *  - which media a person browses (`isBrowsable`), and that old data coerces
 *    to ordinary media;
 *  - what counts as in use — Recovery and the screens included;
 *  - which pictures of earlier imports are a deck's own (the migration), and
 *    that a church's own file on a PowerPoint shelf is not;
 *  - the store itself: an internal import, a person importing the same bytes,
 *    the one-time migration, the sweep, and the flag travelling through a
 *    document.
 */
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Folder, MediaAsset, ProgramState, ServiceItem, Slide } from '../../src/shared/types'
import type { AssetHolders } from '../../src/main/services/media-use'

vi.mock('electron', () => ({
  // Thumbnails of anything but PNG/JPEG go through a hidden window; none here.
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

const { browsableMedia, isBrowsable } = await import('../../src/shared/media')
const { coerceMediaAsset, readDocument, writeDocument } = await import('../../src/main/services/formats')
const use = await import('../../src/main/services/media-use')
const mediaModule = (await import('../../src/main/services/media')).default
const { mediaStore } = await import('../../src/main/services/media')

/* ------------------------------------------------------------ fixtures */

const slide = (id: string, bg?: string, layer?: string): Slide => ({
  id,
  kind: 'image',
  background: bg ? { type: 'image', value: '', assetId: bg, fit: 'contain' } : { type: 'solid', value: '#000' },
  layers: layer
    ? [
        {
          id: `${id}-l`,
          name: 'Picture',
          kind: 'image',
          rect: { x: 0, y: 0, w: 10, h: 10 },
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          assetId: layer,
          url: null,
          fit: 'fill',
          loop: false,
          autoplay: false,
          muted: true,
          radius: 0
        }
      ]
    : [],
  transition: { kind: 'fade', duration: 220 }
})

const item = (id: string, name: string, slides: Slide[], tags: string[] = [], createdAt = 1_000_000): ServiceItem => ({
  id,
  kind: tags.includes('powerpoint') ? 'presentation' : 'song',
  name,
  color: '#d97706',
  slides,
  tags,
  createdAt,
  updatedAt: createdAt
})

const asset = (id: string, name: string, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  name,
  kind: 'image',
  file: `${id}.png`,
  mime: 'image/png',
  size: 10,
  tags: [],
  createdAt: 1_000_000,
  ...extra
})

const holders = (items: ServiceItem[], more: Partial<AssetHolders> = {}): AssetHolders => ({
  items,
  themes: [],
  layouts: [],
  props: [],
  messageThemes: [],
  ...more
})

/* ------------------------------------------------------------ browsing */

describe('which media a person browses', () => {
  it('leaves out internal pictures and nothing else', () => {
    const list = [asset('a', 'Sunrise'), asset('b', 'deck — slide 1.png', { internal: true }), asset('c', 'Cross')]
    expect(browsableMedia(list).map((a) => a.id)).toEqual(['a', 'c'])
    expect(isBrowsable({})).toBe(true)
    expect(isBrowsable({ internal: false })).toBe(true)
  })

  it('reads an index written before the flag as ordinary media, and only true as internal', () => {
    const old = coerceMediaAsset({ id: 'a', file: 'a.png', name: 'Old' })
    expect(old?.internal).toBeUndefined()
    expect(coerceMediaAsset({ id: 'b', file: 'b.png', internal: true })?.internal).toBe(true)
    expect(coerceMediaAsset({ id: 'c', file: 'c.png', internal: 'yes' })?.internal).toBeUndefined()
    expect(coerceMediaAsset({ id: 'd', file: 'd.png', internal: false })?.internal).toBeUndefined()
  })
})

/* ------------------------------------------------------------ in use */

describe('what is using a picture', () => {
  it('counts slides, items in Recovery, themes, layouts, props and message themes', () => {
    const used = use.assetsInUse(
      holders([item('i1', 'Song', [slide('s1', 'bg1', 'layer1')]), item('t1', 'Deleted, in Recovery', [slide('s2', 'bin1')])], {
        themes: [
          {
            id: 't',
            name: 'Theme',
            system: false,
            active: true,
            background: { type: 'image', value: '', assetId: 'theme1' },
            textStyle: {} as never,
            layers: []
          } as never
        ],
        layouts: [{ id: 'l', background: { type: 'image', value: '', assetId: 'layout1' } } as never],
        props: [{ id: 'p', name: 'Prop', slide: slide('ps', 'prop1'), createdAt: 0, updatedAt: 0 }],
        messageThemes: [{ id: 'm', name: 'M', slide: slide('ms', undefined, 'msg1'), textLayerId: null, createdAt: 0, updatedAt: 0 }]
      })
    )
    expect([...used].sort()).toEqual(['bg1', 'bin1', 'layer1', 'layout1', 'msg1', 'prop1', 'theme1'])
  })

  it('counts what the screens show: a slide, the media layer, props and messages', () => {
    const state = {
      content: { type: 'slide', itemId: 'gone', slideIndex: 0, slide: slide('live', 'onair') },
      media: { type: 'image', value: '', assetId: 'layer' },
      props: [{ id: 'p', name: 'P', slide: slide('p', 'propbg'), at: 0 }],
      messages: [{ id: 'm', name: 'M', text: '', values: {}, slide: slide('m', 'msgbg'), textLayerId: null, at: 0, until: null }]
    } as unknown as ProgramState
    expect([...use.assetsOnScreen(state)].sort()).toEqual(['layer', 'msgbg', 'onair', 'propbg'])
    expect(use.assetsOnScreen(null).size).toBe(0)
  })

  it('offers only internal pictures nothing uses, and only those named', () => {
    const list = [
      asset('used', 'deck — slide 1.png', { internal: true }),
      asset('free', 'deck — slide 2.png', { internal: true }),
      asset('other', 'other — slide 1.png', { internal: true }),
      asset('mine', 'Sunrise.png')
    ]
    const inUse = new Set(['used'])
    expect(use.unusedInternal(list, inUse).map((a) => a.id)).toEqual(['free', 'other'])
    expect(use.unusedInternal(list, inUse, ['free', 'mine', 'used']).map((a) => a.id)).toEqual(['free'])
  })
})

/* ------------------------------------------------------------ the migration */

describe('finding the pictures earlier PowerPoint imports left in the dock', () => {
  const root: Folder = { id: 'ppt', name: 'PowerPoint', parentId: null }
  const deckShelf: Folder = { id: 'ppt-faith', name: 'faith-sermon', parentId: 'ppt' }
  const backgrounds: Folder = { id: 'bg', name: 'Backgrounds', parentId: null }

  it('takes the PowerPoint shelf and everything under it', () => {
    const loop: Folder = { id: 'x', name: 'x', parentId: 'y' }
    const loop2: Folder = { id: 'y', name: 'y', parentId: 'x' }
    expect([...use.powerPointShelves([root, deckShelf, backgrounds, loop, loop2])].sort()).toEqual(['ppt', 'ppt-faith'])
  })

  it('marks a deck’s pictures on its shelf, used or left over, and removes the emptied shelves', () => {
    const deck = item('d1', 'faith-sermon', [slide('s1', 'slide1'), slide('s2', undefined, 'embedded')], ['powerpoint'])
    const assets = [
      asset('slide1', 'faith-sermon — slide 1.png', { folderId: 'ppt-faith' }),
      asset('leftover', 'faith-sermon — slide 9.png', { folderId: 'ppt-faith' }),
      asset('embedded', 'faith-sermon image1.png', { folderId: 'ppt' }),
      asset('sunrise', 'Sunrise.jpg', { folderId: 'bg' })
    ]
    const found = use.powerPointPictures(assets, [root, deckShelf, backgrounds], holders([deck]))
    expect([...found.internal].sort()).toEqual(['embedded', 'leftover', 'slide1'])
    expect([...found.emptyShelves].sort()).toEqual(['ppt', 'ppt-faith'])
  })

  it('leaves a church’s own file on a PowerPoint shelf in the dock, and the shelf holding it', () => {
    // The importer handed back a church's own picture when a deck held the same bytes, and moved it here.
    const deck = item('d1', 'faith-sermon', [slide('s1', 'slide1'), slide('s2', 'sunrise')], ['powerpoint'])
    const assets = [
      asset('slide1', 'faith-sermon — slide 1.png', { folderId: 'ppt-faith' }),
      // In the library a month before the deck came in.
      asset('sunrise', 'Sunrise.jpg', { folderId: 'ppt-faith', createdAt: 1_000_000 - 30 * 24 * 3600_000 })
    ]
    const found = use.powerPointPictures(assets, [root, deckShelf], holders([deck]))
    expect([...found.internal]).toEqual(['slide1'])
    expect(found.emptyShelves.size).toBe(0)
  })

  it('finds pictures moved off the shelves by what uses them and how they are named or when made', () => {
    const deck = item(
      'd1',
      'Easter',
      [slide('s1', 'named'), slide('s2', 'made'), slide('s3', 'mine'), slide('s4', 'kept')],
      ['powerpoint'],
      10_000_000
    )
    const assets = [
      // Named after the deck.
      asset('named', 'Easter — slide 1.png', { createdAt: 1 }),
      // Renamed deck: made during its import instead.
      asset('made', 'old-name — slide 2.png', { createdAt: 10_000_000 - 60_000 }),
      // A church's own background, added to the deck a week before.
      asset('mine', 'Lilies.jpg', { createdAt: 10_000_000 - 7 * 24 * 3600_000 }),
      // A deck's picture someone filed on a shelf of their own: they chose to keep it.
      asset('kept', 'Easter image3.png', { createdAt: 10_000_000 - 60_000, folderId: 'bg' })
    ]
    const found = use.powerPointPictures(assets, [{ id: 'bg', name: 'Backgrounds', parentId: null }], holders([deck]))
    expect([...found.internal].sort()).toEqual(['made', 'named'])
  })

  it('does not take a picture another item uses, off the shelves', () => {
    const deck = item('d1', 'Easter', [slide('s1', 'shared')], ['powerpoint'])
    const song = item('i2', 'Song', [slide('s2', 'shared')])
    const assets = [asset('shared', 'Easter — slide 1.png')]
    expect(use.powerPointPictures(assets, [], holders([deck, song])).internal.size).toBe(0)
  })

  it('counts a deck in Recovery as a deck', () => {
    const inRecovery = item('d1', 'Easter', [slide('s1', 'pic')], ['powerpoint'])
    const assets = [asset('pic', 'Easter — slide 1.png')]
    expect([...use.powerPointPictures(assets, [], holders([inRecovery])).internal]).toEqual(['pic'])
  })

  it('marks what an older document brought in that only its PowerPoint items use', () => {
    const deck = item('d1', 'Easter', [slide('s1', 'a'), slide('s2', 'b')], ['powerpoint'])
    const song = item('i2', 'Song', [slide('s3', 'b')])
    // 'c' was already in the library: it keeps what it was.
    expect([...use.powerPointOnly(['a', 'b'], [deck], holders([deck, song]))]).toEqual(['a'])
  })
})

/* ------------------------------------------------------------ the store */

type Handler = (...args: unknown[]) => Promise<unknown>

interface Harness {
  dir: string
  handlers: Map<string, Handler>
  toasts: string[]
  library: { holders: AssetHolders; intact: boolean; purged: string[] }
  program: { state: ProgramState | null }
  /** The sweep the service hands the library, called when an item leaves Recovery. */
  sweep: (candidates: Iterable<string>) => Promise<number>
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
const bytesFor = (tag: string): Buffer => Buffer.concat([PNG, Buffer.from(tag)])

let h: Harness

const register = async (): Promise<void> => {
  const ctx = {
    paths: { media: h.dir },
    handle: (key: string, fn: Handler) => h.handlers.set(key, fn),
    emit: () => undefined,
    toast: (_level: string, message: string) => h.toasts.push(message),
    settings: () => ({}),
    services: {
      library: {
        assetHolders: () => h.library.holders,
        intact: () => h.library.intact,
        takePurgedAssets: () => h.library.purged.splice(0)
      },
      program: { state: () => h.program.state }
    },
    mainWindow: () => null,
    projectionWindow: () => null
  } as { services: { media?: { sweepInternal: Harness['sweep'] } } } & Record<string, unknown>
  await mediaModule.register(ctx as never)
  h.sweep = ctx.services.media!.sweepInternal
}

const call = <T>(key: string, ...args: unknown[]): Promise<T> => h.handlers.get(key)!(...args) as Promise<T>
const store = () => mediaStore()!

/** A media.json as an older build wrote it, with the files it names on disk. */
const writeIndex = (version: number, assets: MediaAsset[], folders: Folder[]): void => {
  for (const a of assets) writeFileSync(join(h.dir, a.file), bytesFor(a.id))
  writeFileSync(join(h.dir, 'media.json'), JSON.stringify({ version, assets, folders }))
}

const readIndex = (): { version: number; assets: MediaAsset[]; folders: Folder[] } =>
  JSON.parse(readFileSync(join(h.dir, 'media.json'), 'utf8'))

beforeEach(() => {
  h = {
    dir: mkdtempSync(join(tmpdir(), 'autosermon-media-unit-')),
    handlers: new Map(),
    toasts: [],
    library: { holders: holders([]), intact: true, purged: [] },
    program: { state: null },
    sweep: async () => 0
  }
})

afterEach(async () => {
  await mediaModule.dispose?.()
  rmSync(h.dir, { recursive: true, force: true })
})

describe('the media store', () => {
  it('keeps a deck’s picture for its slides and lists it nowhere a person browses', async () => {
    await register()
    const pic = await store().importBuffer('faith — slide 1.png', bytesFor('slide1'), undefined, { internal: true })
    const own = await store().importBuffer('Sunrise.png', bytesFor('sunrise'))

    expect(pic.internal).toBe(true)
    // On no shelf, in no order, and no thumbnail nobody would see.
    expect(pic.order).toBeUndefined()
    expect(pic.thumb).toBeUndefined()
    expect(pic.width).toBe(1)

    const listed = await call<MediaAsset[]>('media:list')
    expect(listed.map((a) => a.id)).toEqual([own.id])
    // Still what a slide is painted from, and what a backup carries.
    const urls = await call<Record<string, string>>('media:urls')
    expect(urls[pic.id]).toBe(`asset://media/${encodeURIComponent(pic.file)}`)
    expect(store().list().map((a) => a.id).sort()).toEqual([own.id, pic.id].sort())
    expect((await store().bytes(pic.id))?.internal).toBe(true)
  })

  it('brings a deck’s picture into the dock when a person imports the same file', async () => {
    await register()
    const pic = await store().importBuffer('faith — slide 1.png', bytesFor('same'), undefined, { internal: true })
    const file = join(h.dir, 'picked-from-disk.png')
    writeFileSync(file, bytesFor('same'))

    const [picked] = await store().importPaths([file])
    expect(picked.id).toBe(pic.id)
    expect(picked.internal).toBeUndefined()
    // Under the name the person gave it, not the importer's.
    expect(picked.name).toBe('picked-from-disk.png')
    expect(typeof picked.order).toBe('number')
    expect(picked.thumb).toMatch(/^data:image\/jpeg;base64,/)
    expect((await call<MediaAsset[]>('media:list')).map((a) => a.id)).toEqual([pic.id])
  })

  it('never flips a file already here when a deck or a document brings the same bytes', async () => {
    await register()
    const mine = await store().importBuffer('Sunrise.png', bytesFor('mine'))
    const again = await store().importBuffer('deck image1.png', bytesFor('mine'), undefined, { internal: true })
    expect(again.internal).toBeUndefined()

    const pic = await store().importBuffer('deck — slide 1.png', bytesFor('pic'), undefined, { internal: true })
    const fromDocument = await store().importBuffer('abc.png', bytesFor('pic'))
    expect(fromDocument.id).toBe(pic.id)
    expect(fromDocument.internal).toBe(true)
    expect(mine.internal).toBeUndefined()
  })

  it('moves earlier imports out of the dock once, and deletes the pictures of decks already gone', async () => {
    const deck = item('d1', 'faith-sermon', [slide('s1', 'slide1'), slide('s2', undefined, 'embedded')], ['powerpoint'])
    h.library.holders = holders([deck, item('i2', 'Song', [slide('s3', 'sunrise')])])
    writeIndex(
      1,
      [
        asset('slide1', 'faith-sermon — slide 1.png', { folderId: 'ppt-faith', thumb: 'data:image/jpeg;base64,AA', order: 0 }),
        asset('embedded', 'faith-sermon image1.png', { folderId: 'ppt-faith', order: 1 }),
        asset('leftover', 'old-deck — slide 1.png', { folderId: 'ppt-old', order: 2 }),
        asset('sunrise', 'Sunrise.png', { folderId: 'bg', order: 3 })
      ],
      [
        { id: 'ppt', name: 'PowerPoint', parentId: null },
        { id: 'ppt-faith', name: 'faith-sermon', parentId: 'ppt' },
        { id: 'ppt-old', name: 'old-deck', parentId: 'ppt' },
        { id: 'bg', name: 'Backgrounds', parentId: null }
      ]
    )
    await register()

    const byId = new Map(store().list().map((a) => [a.id, a]))
    expect(byId.get('slide1')).toMatchObject({ internal: true, folderId: null })
    expect(byId.get('slide1')?.thumb).toBeUndefined()
    expect(byId.get('embedded')?.internal).toBe(true)
    expect(byId.get('sunrise')?.internal).toBeUndefined()
    // The deck deleted before now: its picture used by nothing, gone from the index and the disk.
    expect(byId.has('leftover')).toBe(false)
    expect(existsSync(join(h.dir, 'leftover.png'))).toBe(false)
    expect(existsSync(join(h.dir, 'slide1.png'))).toBe(true)
    // The emptied PowerPoint shelves are gone; the church's own stays.
    expect(store().folders().map((f) => f.name)).toEqual(['Backgrounds'])
    expect((await call<MediaAsset[]>('media:list')).map((a) => a.id)).toEqual(['sunrise'])

    await store().flush()
    expect(readIndex().version).toBe(2)

    // Once: a picture that looks like a deck's, added since, is left alone on the next load.
    await mediaModule.dispose?.()
    writeIndex(2, [...readIndex().assets, asset('later', 'faith-sermon — slide 7.png', { folderId: null })], [])
    await register()
    expect(store().get('later')?.internal).toBeUndefined()
  })

  it('marks but deletes nothing when the library could not read itself', async () => {
    h.library.intact = false
    writeIndex(1, [asset('leftover', 'old-deck — slide 1.png', { folderId: 'ppt-old' })], [
      { id: 'ppt', name: 'PowerPoint', parentId: null },
      { id: 'ppt-old', name: 'old-deck', parentId: 'ppt' }
    ])
    await register()
    expect(store().get('leftover')?.internal).toBe(true)
    expect(existsSync(join(h.dir, 'leftover.png'))).toBe(true)
  })

  it('sweeps only the named internal pictures that nothing uses, the screens included', async () => {
    await register()
    const used = await store().importBuffer('deck — slide 1.png', bytesFor('used'), undefined, { internal: true })
    const free = await store().importBuffer('deck — slide 2.png', bytesFor('free'), undefined, { internal: true })
    const live = await store().importBuffer('deck — slide 3.png', bytesFor('live'), undefined, { internal: true })
    const mine = await store().importBuffer('Sunrise.png', bytesFor('mine'))
    h.library.holders = holders([item('i1', 'Other deck', [slide('s1', used.id)], ['powerpoint'])])
    h.program.state = {
      content: { type: 'slide', itemId: 'gone', slideIndex: 0, slide: slide('s', live.id) },
      media: null,
      props: [],
      messages: []
    } as unknown as ProgramState

    const removed = await h.sweep([used.id, free.id, live.id, mine.id])
    expect(removed).toBe(1)
    expect(store().has(free.id)).toBe(false)
    expect(existsSync(join(h.dir, free.file))).toBe(false)
    for (const kept of [used, live, mine]) expect(store().has(kept.id)).toBe(true)
  })

  it('removes the pictures of items that left Recovery while the app was shut', async () => {
    await register()
    const pic = await store().importBuffer('deck — slide 1.png', bytesFor('expired'), undefined, { internal: true })
    await store().flush()
    await mediaModule.dispose?.()

    h.library.purged = [pic.id]
    await register()
    expect(store().has(pic.id)).toBe(false)
  })

  it('deletes a selection in one call, and orders All media without unfiling it', async () => {
    await register()
    const a = await store().importBuffer('A.png', bytesFor('a'))
    const b = await store().importBuffer('B.png', bytesFor('b'))
    const c = await store().importBuffer('C.png', bytesFor('c'))
    await call('media:move', [a.id, b.id], 'shelf-1')
    expect(store().get(a.id)?.folderId).toBe('shelf-1')

    // All media: every shelf at once, so its order keeps each file where it is filed.
    await call('media:reorder', [c.id, b.id, a.id], undefined)
    expect(store().browsable().map((x) => x.id)).toEqual([c.id, b.id, a.id])
    expect(store().get(a.id)?.folderId).toBe('shelf-1')
    // A shelf's order files what is dropped there onto it, as a cross-shelf drag needs.
    await call('media:reorder', [c.id], 'shelf-1')
    expect(store().get(c.id)?.folderId).toBe('shelf-1')

    await call('media:delete', [a.id, b.id])
    expect(store().list().map((x) => x.id)).toEqual([c.id])
    await call('media:delete', c.id)
    expect(store().list()).toEqual([])
  })
})

/* ------------------------------------------------------------ documents */

describe('the flag in a document', () => {
  const doc = (): string => join(mkdtempSync(join(tmpdir(), 'autosermon-doc-unit-')), 'deck.asitem')
  const payload = { item: item('d1', 'Deck', [slide('s1', 'pic'), slide('s2', 'mine')], ['powerpoint']), themes: [] }

  it('travels with each file, so a restore keeps a deck’s pictures out of the dock', async () => {
    const file = doc()
    const source = {
      read: async (id: string) =>
        id === 'pic'
          ? { file: 'pic.png', mime: 'image/png', bytes: new Uint8Array(PNG), internal: true }
          : { file: 'mine.png', mime: 'image/png', bytes: new Uint8Array(bytesFor('mine')) }
    }
    await writeDocument(file, 'item', payload, ['pic', 'mine'], source)
    const read = await readDocument(file)
    expect(read.manifest.assets.map((a) => [a.id, a.internal])).toEqual([
      ['pic', true],
      ['mine', false]
    ])
    expect(read.assets.map((a) => [a.id, a.internal])).toEqual([
      ['pic', true],
      ['mine', false]
    ])
  })

  it('says nothing for a document written before the flag', async () => {
    const { zipSync, strToU8 } = await import('fflate')
    const file = doc()
    const manifest = {
      app: 'AutoSermon',
      format: 1,
      kind: 'item',
      version: '1.0.0',
      createdAt: 1,
      assets: [{ id: 'pic', file: 'pic.png', mime: 'image/png', size: PNG.byteLength }]
    }
    writeFileSync(
      file,
      zipSync({
        'manifest.json': strToU8(JSON.stringify(manifest)),
        'payload.json': strToU8(JSON.stringify(payload)),
        'assets/pic.png': new Uint8Array(PNG)
      })
    )
    const read = await readDocument(file)
    expect(read.assets[0]?.internal).toBeUndefined()
  })
})
