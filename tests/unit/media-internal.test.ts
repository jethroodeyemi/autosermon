/**
 * A PowerPoint deck's pictures, and a ProPresenter presentation's: kept for
 * its slides, listed nowhere a person browses, and removed with the last item
 * that uses them.
 *
 * On 30 Sep the owner found every slide of every imported deck in the media
 * dock — "media items are media assets specifically put in there, mostly used
 * for backgrounds" — and then about 150 ProPresenter flyers and countdowns,
 * on shelves named after their libraries. The pictures have to stay (the
 * slides are drawn from them) but not there. The rules below decide what
 * leaves the dock and, worse, what is deleted from disk, so each is pinned
 * here:
 *
 *  - which media a person browses (`isBrowsable`), and that old data coerces
 *    to ordinary media;
 *  - what counts as in use — Recovery and the screens included;
 *  - which pictures of earlier imports are a deck's own (the migration), and
 *    that a church's own file on a PowerPoint shelf is not;
 *  - which pictures of earlier ProPresenter syncs are a presentation's own,
 *    and that a church's own file, or a media bin's, is not;
 *  - the store itself: an internal import, a person importing the same bytes,
 *    the one-time migrations, the sweep, and the flag travelling through a
 *    document.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Folder, MediaAsset, ProgramState, ServiceItem, Slide } from '../../src/shared/types'
import type { AssetHolders } from '../../src/main/services/media-use'

/** The Recycle Bin: what went in it, by path, or `full` for one that takes nothing. */
const bin = vi.hoisted(() => ({ full: false, held: new Map<string, Buffer | null>() }))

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
      getSize: () => ({ width: 1, height: 1 }),
      toBitmap: () => Buffer.from([200, 200, 200, 255]),
      resize: () => ({ toJPEG: () => Buffer.from('thumb') }),
      toJPEG: () => Buffer.from('thumb')
    })
  },
  shell: {
    showItemInFolder: () => undefined,
    trashItem: async (path: string) => {
      if (bin.full) throw new Error('Failed to move item to trash')
      const { readdirSync, readFileSync, rmSync, statSync } = await import('node:fs')
      const { join } = await import('node:path')
      if (statSync(path).isDirectory()) for (const name of readdirSync(path)) bin.held.set(join(path, name), readFileSync(join(path, name)))
      else bin.held.set(path, readFileSync(path))
      rmSync(path, { recursive: true })
    }
  }
}))

const { browsableMedia, isBrowsable, usersText } = await import('../../src/shared/media')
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
  props: [],
  messageThemes: [],
  macros: [],
  timers: [],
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
  it('counts slides, items in Recovery, themes (scripture ones too), props and message themes', () => {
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
          } as never,
          // A scripture theme, once a layout of its own, is a theme like any other.
          { id: 'layout-scripture', name: 'Full screen', system: true, active: true, background: { type: 'image', value: '', assetId: 'layout1' }, textStyle: {} as never, layers: [] } as never
        ],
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

  it('counts the audio layer: the track playing and the ones queued after it', () => {
    // Undoing an import the operator has since played from the Audio tab must not take the track away.
    const state = {
      content: null,
      media: null,
      props: [],
      messages: [],
      audio: { assetId: 'offertory', queue: ['offertory', 'postlude'], startedAt: 0, volume: 1, repeat: false }
    } as unknown as ProgramState
    expect([...use.assetsOnScreen(state)].sort()).toEqual(['offertory', 'postlude'])
    // A state from before the audio layer reads as nothing playing.
    expect(use.assetsOnScreen({ content: null, media: null, props: [], messages: [] } as unknown as ProgramState).size).toBe(0)
  })

  it('counts what a slide, a macro or a timer puts up or plays', () => {
    const cue = slide('s1')
    cue.actions = [
      { id: 'a1', kind: 'media', assetId: 'behind' },
      { id: 'a2', kind: 'audio', assetId: 'chime' },
      { id: 'a3', kind: 'clear', layer: 'all' }
    ] as never
    const used = use.assetsInUse(
      holders([item('i1', 'Welcome', [cue])], {
        macros: [{ id: 'm', name: 'Walk in', actions: [{ id: 'a4', kind: 'media', assetId: 'loop' }, { id: 'a5', kind: 'audio', assetId: 'walkin' }] } as never],
        timers: [{ id: 't', name: 'Doors', cues: [{ id: 'c', at: 0, action: { kind: 'media', assetId: 'fireworks' } }, { id: 'd', at: 60, action: { kind: 'next' } }] } as never]
      })
    )
    expect([...used].sort()).toEqual(['behind', 'chime', 'fireworks', 'loop', 'walkin'])
  })

  it('says which of some files are used, and by what', () => {
    const all = holders([item('i1', 'Welcome', [slide('s1', 'a', 'b')]), item('i2', 'Harvest', [slide('s2', 'a')])], {
      recovery: new Set(['i2']),
      themes: [{ id: 't', name: 'Blue', background: { type: 'image', value: '', assetId: 'c' }, layers: [] } as never],
      macros: [{ id: 'm', name: 'Walk in', actions: [{ id: 'x', kind: 'media', assetId: 'a' }] } as never]
    })
    expect(use.mediaUses(all, ['a'])).toEqual({
      used: ['a'],
      by: [
        { kind: 'presentation', name: 'Welcome' },
        { kind: 'recovery', name: 'Harvest' },
        { kind: 'macro', name: 'Walk in' }
      ]
    })
    // Each user once, however many of the files it uses; a file nothing uses is not among `used`.
    expect(use.mediaUses(all, ['b', 'a', 'c', 'spare', 'a'])).toMatchObject({ used: ['b', 'a', 'c'], by: { length: 4 } })
    expect(use.mediaUses(all, ['spare'])).toEqual({ used: [], by: [] })
  })

  it('names what uses a file in a line, and never "and 1 more"', () => {
    const by = (...names: string[]): Parameters<typeof usersText>[0] => names.map((name) => ({ kind: 'presentation', name }))
    expect(usersText([])).toBe('')
    expect(usersText(by('Welcome'))).toBe('“Welcome”')
    expect(usersText([{ kind: 'presentation', name: 'Welcome' }, { kind: 'message theme', name: 'Bar' }])).toBe('“Welcome” and message theme “Bar”')
    expect(usersText([{ kind: 'recovery', name: 'Harvest' }])).toBe('“Harvest” (Recovery)')
    expect(usersText(by('A', 'B', 'C'))).toBe('“A”, “B” and “C”')
    expect(usersText(by('A', 'B', 'C', 'D'))).toBe('“A”, “B” and 2 more')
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

/* ------------------------------------------------------------ ProPresenter */

const AT = 10_000_000
const DAY = 24 * 3600_000

/** The library folder a sync files a library's presentations in, and the shelf 1.0.1 filed their pictures on. */
const annFolder: Folder = { id: 'lib-ann', name: 'Announcements', parentId: null }
const annShelf: Folder = { id: 'shelf-ann', name: 'Announcements', parentId: null }
const cdFolder: Folder = { id: 'lib-cd', name: 'Countdowns', parentId: null }
const cdShelf: Folder = { id: 'shelf-cd', name: 'countdowns ', parentId: null }
const bgShelf: Folder = { id: 'bg', name: 'Backgrounds', parentId: null }
/** Where the sync files a media bin the operator chose to copy. */
const binShelf: Folder = { id: 'bin', name: 'Assets', parentId: null }

/** A presentation a workspace sync made, filed in its library's folder, as the sync saves it. */
const synced = (id: string, slides: Slide[], extra: Partial<ServiceItem> = {}): ServiceItem => ({
  ...item(id, `Presentation ${id}`, slides, [`propresenter:${id.toUpperCase()}-UUID:0123456789ab`], AT),
  kind: 'presentation',
  folderId: annFolder.id,
  ...extra
})

describe('finding the pictures earlier ProPresenter syncs left in the dock', () => {
  const find = (assets: MediaAsset[], shelves: Folder[], items: ServiceItem[], more: Partial<AssetHolders> = {}) =>
    use.proPresenterPictures(assets, shelves, [annFolder, cdFolder], holders(items, more))

  it('knows a synced item by its origin tag', () => {
    expect(use.fromProPresenter({ tags: ['sunday', 'propresenter:AB-12:0123456789ab'] })).toBe(true)
    expect(use.fromProPresenter({ tags: ['powerpoint', 'propresenter'] })).toBe(false)
  })

  it('marks a presentation’s pictures and videos on its library’s shelf, and removes the shelf it emptied', () => {
    const p = synced('p1', [slide('s1', 'flyer'), slide('s2', undefined, 'loop')])
    const assets = [
      asset('flyer', 'Harvest.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 }),
      asset('loop', 'countdown.mp4', { kind: 'video', folderId: 'shelf-ann', createdAt: AT - 30_000 }),
      asset('sunrise', 'Sunrise.jpg', { folderId: 'bg' })
    ]
    const found = find(assets, [annShelf, bgShelf], [p])
    expect([...found.internal].sort()).toEqual(['flyer', 'loop'])
    expect([...found.emptyShelves]).toEqual(['shelf-ann'])
  })

  it('leaves a church’s own file the sync moved onto a library’s shelf, and the shelf holding it', () => {
    const p = synced('p1', [slide('s1', 'flyer'), slide('s2', 'mine')])
    const assets = [
      asset('flyer', 'Harvest.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 }),
      // In the dock a month before the sync handed it to the presentation and moved it here.
      asset('mine', 'Lilies.jpg', { folderId: 'shelf-ann', createdAt: AT - 30 * DAY })
    ]
    const found = find(assets, [annShelf], [p])
    expect([...found.internal]).toEqual(['flyer'])
    expect(found.emptyShelves.size).toBe(0)
  })

  it('leaves what is on a shelf of the church’s own, a media bin’s included', () => {
    const p = synced('p1', [slide('s1', 'kept'), slide('s2', 'binned')])
    const assets = [
      asset('kept', 'Harvest.png', { folderId: 'bg', createdAt: AT - 60_000 }),
      asset('binned', 'Welcome.png', { folderId: 'bin', createdAt: AT - 60_000 })
    ]
    expect(find(assets, [annShelf, bgShelf, binShelf], [p]).internal.size).toBe(0)
  })

  it('takes a picture made in the sync off no shelf, or a shelf since deleted', () => {
    const p = synced('p1', [slide('s1', 'unfiled'), slide('s2', 'orphan')])
    const assets = [
      asset('unfiled', 'Harvest.png', { createdAt: AT - 60_000 }),
      asset('orphan', 'Welcome.png', { folderId: 'deleted-shelf', createdAt: AT - 60_000 })
    ]
    expect([...find(assets, [], [p]).internal].sort()).toEqual(['orphan', 'unfiled'])
  })

  it('knows the importer’s shelves by the library folders synced presentations are in, whatever the case', () => {
    const countdown = synced('c1', [slide('s1', 'clock')], { folderId: cdFolder.id })
    const assets = [asset('clock', 'Countdown.mp4', { kind: 'video', folderId: 'shelf-cd', createdAt: AT - 60_000 })]
    expect([...find(assets, [cdShelf], [countdown]).internal]).toEqual(['clock'])

    // Moved by the church into a folder of its own: a shelf named "Countdowns" is no longer known to be the importer's.
    const moved = synced('c1', [slide('s1', 'clock')], { folderId: 'lib-sunday' })
    expect(find(assets, [cdShelf], [moved]).internal.size).toBe(0)
  })

  it('leaves a picture anything else uses: another item, a synced song, a theme', () => {
    const p = synced('p1', [slide('s1', 'a'), slide('s2', 'b'), slide('s3', 'c')])
    const other = item('i2', 'Song', [slide('s4', 'a')])
    const syncedSong = { ...synced('g1', [slide('s5', 'b')]), kind: 'song' as const }
    const theme = { id: 't', background: { type: 'image', value: '', assetId: 'c' }, layers: [] } as never
    const assets = ['a', 'b', 'c'].map((id) => asset(id, `${id}.png`, { folderId: 'shelf-ann', createdAt: AT - 60_000 }))
    expect(find(assets, [annShelf], [p, other, syncedSong], { themes: [theme] }).internal.size).toBe(0)
  })

  it('leaves a picture added after the presentation was made, by a later sync or by the church', () => {
    // A later sync's flyer looks just like one a church put in the dock and on the presentation the same hour.
    const p = synced('p1', [slide('s1', 'made'), slide('s2', 'later')], { updatedAt: AT + 7 * DAY })
    const assets = [
      asset('made', 'Harvest.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 }),
      asset('later', 'Next week.png', { folderId: 'shelf-ann', createdAt: AT + 7 * DAY - 60_000 })
    ]
    expect([...find(assets, [annShelf], [p]).internal]).toEqual(['made'])
  })

  it('counts a presentation in Recovery, and leaves a picture no presentation uses', () => {
    const inRecovery = synced('p1', [slide('s1', 'flyer')])
    const assets = [
      asset('flyer', 'Harvest.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 }),
      asset('unused', 'Old flyer.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 })
    ]
    const found = find(assets, [annShelf], [inRecovery])
    expect([...found.internal]).toEqual(['flyer'])
    // Something browsable is left on it.
    expect(found.emptyShelves.size).toBe(0)
  })

  it('keeps an emptied shelf with a shelf of the church’s own under it, and one it took nothing from', () => {
    const p = synced('p1', [slide('s1', 'flyer')])
    const assets = [asset('flyer', 'Harvest.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 })]
    const under: Folder = { id: 'mine', name: 'Easter', parentId: 'shelf-ann' }
    const found = find(assets, [annShelf, under, cdShelf], [p, synced('c1', [], { folderId: cdFolder.id })])
    expect([...found.internal]).toEqual(['flyer'])
    expect(found.emptyShelves.size).toBe(0)
  })
})

/* ------------------------------------------------------------ the store */

type Handler = (...args: unknown[]) => Promise<unknown>

interface Harness {
  dir: string
  handlers: Map<string, Handler>
  toasts: string[]
  library: { holders: AssetHolders; intact: boolean; purged: string[]; folders: Folder[]; copies: string[] }
  program: { state: ProgramState | null }
  /** Edits not saved yet, as the editor keeps them. */
  drafts: unknown[]
  /** The sweep the service hands the library, called when an item leaves Recovery. */
  sweep: (candidates: Iterable<string>) => Promise<number>
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
// Opaque (RGB, colour type 2): a see-through PNG is left to the preview window, which a unit test has none of.
PNG[25] = 2
const bytesFor = (tag: string): Buffer => Buffer.concat([PNG, Buffer.from(tag)])

let h: Harness

const register = async (): Promise<void> => {
  const ctx = {
    paths: { media: h.dir },
    handle: (key: string, fn: Handler) => h.handlers.set(key, fn),
    emit: () => undefined,
    toast: (_level: string, message: string) => h.toasts.push(message),
    invoke: async (key: string, ...args: unknown[]) => (key === 'editor:drafts' ? h.drafts : h.handlers.get(key)!(...args)),
    settings: () => ({}),
    onSettingsChanged: () => () => undefined,
    services: {
      library: {
        assetHolders: () => h.library.holders,
        intact: () => h.library.intact,
        usedInCopies: async () => new Set(h.library.copies),
        takePurgedAssets: () => h.library.purged.splice(0),
        snapshot: async () => ({ folders: h.library.folders })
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
    library: { holders: holders([]), intact: true, purged: [], folders: [], copies: [] },
    program: { state: null },
    drafts: [],
    sweep: async () => 0
  }
})

afterEach(async () => {
  bin.full = false
  bin.held.clear()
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
    // A thumbnail now, as a file beside the media rather than inside the index.
    expect(picked.thumb).toBe(`asset://media/thumbs/${pic.id}.jpg`)
    expect(readFileSync(join(h.dir, 'thumbs', `${pic.id}.jpg`), 'utf8')).toBe('thumb')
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
    expect(readIndex().version).toBe(3)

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

  it('keeps a ProPresenter presentation’s pictures for its slides, and never hides or moves a file already in the dock', async () => {
    await register()
    const file = (name: string, tag: string): string => {
      const path = join(h.dir, name)
      writeFileSync(path, bytesFor(tag))
      return path
    }
    const mine = (await store().importPaths([file('Lilies.png', 'lilies')]))[0]!
    await call('media:move', [mine.id], 'shelf-1')

    // What the sync asks for: the flyer the slides show, and a file of the church's with the same bytes as another.
    const [flyer, same] = await store().importPaths([file('Harvest.png', 'flyer'), file('Lilies copy.png', 'lilies')], {
      internal: true
    })
    expect(flyer).toMatchObject({ internal: true, name: 'Harvest.png' })
    expect(flyer.order).toBeUndefined()
    expect(flyer.thumb).toBeUndefined()
    expect(flyer.folderId).toBeUndefined()
    expect(same.id).toBe(mine.id)
    expect(same.internal).toBeUndefined()
    expect(store().get(mine.id)).toMatchObject({ name: 'Lilies.png', folderId: 'shelf-1' })

    // A second sync is handed the same picture, still the slides' own.
    const [again] = await store().importPaths([file('Harvest again.png', 'flyer')], { internal: true })
    expect(again).toMatchObject({ id: flyer.id, internal: true, name: 'Harvest.png' })
    expect((await call<MediaAsset[]>('media:list')).map((a) => a.id)).toEqual([mine.id])

    // A media bin the operator chose holds it too: that brings it into the dock.
    const [binned] = await store().importPaths([file('Harvest from the bin.png', 'flyer')])
    expect(binned.id).toBe(flyer.id)
    expect(binned.internal).toBeUndefined()
    expect((await call<MediaAsset[]>('media:list')).map((a) => a.id).sort()).toEqual([flyer.id, mine.id].sort())
  })

  it('moves a 1.0.1 library’s ProPresenter pictures out of the dock once, leaving the church’s own and a media bin’s', async () => {
    const p = synced('p1', [slide('s1', 'flyer'), slide('s2', undefined, 'loop'), slide('s3', 'mine')])
    const countdown = synced('c1', [slide('s4', 'clock'), slide('s5', 'lilies')], { folderId: cdFolder.id })
    h.library.holders = holders([p, countdown])
    h.library.folders = [annFolder, cdFolder]
    const index = [
      asset('flyer', 'Harvest.png', { folderId: 'shelf-ann', order: 0, thumb: 'data:image/jpeg;base64,AA', createdAt: AT - 60_000 }),
      asset('loop', 'Welcome loop.mp4', { kind: 'video', file: 'loop.mp4', folderId: 'shelf-ann', order: 1, createdAt: AT - 60_000 }),
      // A church's own picture a presentation uses, on a shelf of its own.
      asset('mine', 'Sunrise.jpg', { folderId: 'bg', order: 2, createdAt: AT - 60_000 }),
      // What a media bin brought in, used by nothing.
      asset('dawn', 'dawn.png', { folderId: 'bin', order: 3, createdAt: AT + 60_000 }),
      asset('clock', 'Countdown.png', { folderId: 'shelf-cd', order: 4, createdAt: AT - 60_000 }),
      // In the dock a month before the sync moved it onto the Countdowns shelf.
      asset('lilies', 'Lilies.png', { folderId: 'shelf-cd', order: 5, createdAt: AT - 30 * DAY })
    ]
    writeIndex(2, index, [annShelf, cdShelf, bgShelf, binShelf])
    await register()

    const byId = new Map(store().list().map((a) => [a.id, a]))
    for (const id of ['flyer', 'loop', 'clock']) expect(byId.get(id)).toMatchObject({ internal: true, folderId: null })
    expect(byId.get('flyer')?.thumb).toBeUndefined()
    expect(byId.get('flyer')?.order).toBeUndefined()
    for (const id of ['mine', 'dawn', 'lilies']) expect(byId.get(id)?.internal).toBeUndefined()
    expect(byId.get('lilies')?.folderId).toBe('shelf-cd')
    // Nothing a presentation still uses is deleted.
    for (const a of index) expect(existsSync(join(h.dir, a.file))).toBe(true)
    // The Announcements shelf held only the importer's pictures; Countdowns still holds a file of the church's.
    expect(store().folders().map((f) => f.name).sort()).toEqual(['Assets', 'Backgrounds', 'countdowns '])
    expect((await call<MediaAsset[]>('media:list')).map((a) => a.id).sort()).toEqual(['dawn', 'lilies', 'mine'])

    await store().flush()
    expect(readIndex().version).toBe(3)

    // Once: a picture a presentation uses, put back on a library's shelf by hand since, stays there.
    await mediaModule.dispose?.()
    writeIndex(
      3,
      readIndex().assets.map((a) => (a.id === 'flyer' ? { ...a, internal: undefined, folderId: 'shelf-cd' } : a)),
      readIndex().folders
    )
    await register()
    expect(store().get('flyer')?.internal).toBeUndefined()
  })

  it('leaves a 1.0.1 library’s pictures in the dock until the library reads cleanly', async () => {
    h.library.intact = false
    h.library.holders = holders([synced('p1', [slide('s1', 'flyer')])])
    h.library.folders = [annFolder]
    writeIndex(2, [asset('flyer', 'Harvest.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 })], [annShelf])
    await register()
    expect(store().get('flyer')?.internal).toBeUndefined()
    await store().flush()
    // Still to do.
    expect(readIndex().version).toBe(2)
  })

  it('runs both on an index from before either flag', async () => {
    const deck = item('d1', 'faith-sermon', [slide('s1', 'slide1')], ['powerpoint'])
    h.library.holders = holders([deck, synced('p1', [slide('s2', 'flyer')])])
    h.library.folders = [annFolder]
    writeIndex(
      1,
      [
        asset('slide1', 'faith-sermon — slide 1.png', { folderId: 'ppt-faith' }),
        asset('flyer', 'Harvest.png', { folderId: 'shelf-ann', createdAt: AT - 60_000 })
      ],
      [{ id: 'ppt', name: 'PowerPoint', parentId: null }, { id: 'ppt-faith', name: 'faith-sermon', parentId: 'ppt' }, annShelf]
    )
    await register()
    expect(store().get('slide1')?.internal).toBe(true)
    expect(store().get('flyer')?.internal).toBe(true)
    expect(store().folders()).toEqual([])
    await store().flush()
    expect(readIndex().version).toBe(3)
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

    await call('media:delete', [a.id, b.id], 'file')
    expect(store().list().map((x) => x.id)).toEqual([c.id])
    await call('media:delete', c.id, 'file')
    expect(store().list()).toEqual([])
  })

  it('keeps what is on the screens or playing out of a delete, and deletes the rest', async () => {
    await register()
    const up = await store().importBuffer('Up.png', bytesFor('up'))
    const free = await store().importBuffer('Free.png', bytesFor('free'))
    const playing = await store().importBuffer('Hymn.mp3', bytesFor('hymn'))
    const queued = await store().importBuffer('Anthem.mp3', bytesFor('anthem'))
    h.program.state = {
      content: null,
      media: { type: 'image', assetId: up.id },
      props: [],
      messages: [],
      audio: { assetId: playing.id, queue: [playing.id, queued.id], startedAt: 0, volume: 1 }
    } as unknown as ProgramState

    await expect(call('media:delete', up.id, 'file')).rejects.toThrow('“Up.png” is live. Clear it first.')
    await expect(call('media:delete', [playing.id], 'file')).rejects.toThrow('“Hymn.mp3” is playing. Stop it first.')
    await expect(call('media:delete', up.id, 'permanently')).rejects.toThrow('“Up.png” is live. Clear it first.')
    // Paused, it is still on the audio layer, and says so.
    h.program.state = { ...h.program.state!, audio: { ...h.program.state!.audio!, pausedAt: 12 } }
    await expect(call('media:delete', playing.id, 'file')).rejects.toThrow('“Hymn.mp3” is paused. Stop it first.')
    expect(store().list()).toHaveLength(4)
    // A selection: the rest go, a track only queued among them; what is up stays, on disk too.
    await expect(call('media:delete', [up.id, free.id, playing.id, queued.id], 'file')).rejects.toThrow(
      '2 files are live and were not deleted.'
    )
    expect(store().list().map((x) => x.id).sort()).toEqual([up.id, playing.id].sort())
    expect(existsSync(join(h.dir, up.file))).toBe(true)
    expect(existsSync(join(h.dir, free.file))).toBe(false)
    // Several, and none went: the message says so on its own, the dock shows it as it is.
    await expect(call('media:delete', [up.id, playing.id], 'file')).rejects.toThrow(
      'Those files are live. Clear them first.'
    )
    // One kept among several is counted in the singular.
    const spare = await store().importBuffer('Spare.png', bytesFor('spare'))
    await expect(call('media:delete', [up.id, spare.id], 'file')).rejects.toThrow(
      '1 file is live and was not deleted.'
    )
    expect(store().has(spare.id)).toBe(false)

    // The cue alone may go while its file is up: nothing leaves the screens.
    await call('media:delete', up.id, 'cue')
    expect(store().browsable().map((x) => x.id)).toEqual([playing.id])
    expect(existsSync(join(h.dir, up.file))).toBe(true)

    // Cleared, they go.
    h.program.state = null
    await call('media:delete', [up.id, playing.id], 'file')
    expect(store().list()).toEqual([])
  })

  it('keeps a file added for a slide out of the dock, and leaves a file already in the dock there', async () => {
    await register()
    const files = mkdtempSync(join(tmpdir(), 'autosermon-media-unit-in-'))
    const own = join(files, 'Sunrise.png')
    const docked = join(files, 'Welcome.png')
    writeFileSync(own, bytesFor('sunrise'))
    writeFileSync(docked, bytesFor('welcome'))

    const [forDock] = await call<MediaAsset[]>('media:import', [docked])
    const [forSlide] = await call<MediaAsset[]>('media:import', [own], { forSlides: true })
    expect(forSlide.internal).toBe(true)
    expect(store().browsable().map((a) => a.id)).toEqual([forDock.id])
    // Its address is there for the slides all the same.
    expect(store().urls()[forSlide.id]).toBeTruthy()

    // The dock's own file, put on a slide: it stays in the dock.
    const [again] = await call<MediaAsset[]>('media:import', [docked], { forSlides: true })
    expect(again.id).toBe(forDock.id)
    expect(store().get(forDock.id)?.internal).toBeUndefined()
    // A slide's file added to the dock by a person: it joins the dock.
    await call('media:import', [own])
    expect(store().browsable().map((a) => a.id).sort()).toEqual([forDock.id, forSlide.id].sort())
    rmSync(files, { recursive: true, force: true })
  })

  it('deletes the cue alone, or the file too, as asked: never as told from whether anything uses it', async () => {
    await register()
    const used = await store().importBuffer('Used.png', bytesFor('used'))
    const spare = await store().importBuffer('Spare.png', bytesFor('spare'))
    h.library.holders = holders([item('song', 'Song', [slide('s1', used.id)])])
    expect(await call('media:uses', [used.id, spare.id])).toEqual({ used: [used.id], by: [{ kind: 'presentation', name: 'Song' }] })

    // The cue: out of the dock, the file still here, used or not. Anything unclear is this.
    expect(await call('media:delete', [used.id, spare.id], 'cue')).toEqual({ refused: [] })
    expect(store().browsable()).toEqual([])
    for (const one of [used, spare]) {
      expect(store().get(one.id)?.internal).toBe(true)
      expect(existsSync(join(h.dir, one.file))).toBe(true)
    }
    const third = await store().importBuffer('Third.png', bytesFor('third'))
    await call('media:delete', third.id)
    expect(store().get(third.id)?.internal).toBe(true)
    expect(bin.held.size).toBe(0)

    // The file: out of the library and in the bin, though a slide uses it.
    const both = await store().importBuffer('Both.png', bytesFor('both'))
    h.library.holders = holders([item('song', 'Song', [slide('s1', both.id)])])
    expect(await call('media:delete', both.id, 'file')).toEqual({ refused: [] })
    expect(store().has(both.id)).toBe(false)
    expect(existsSync(join(h.dir, both.file))).toBe(false)
    expect(existsSync(join(h.dir, 'thumbs', `${both.id}.jpg`))).toBe(false)
    expect([...bin.held.values()]).toEqual([bytesFor('both')])
  })

  it('puts a file in the bin under its own name, and one that has a name already under another', async () => {
    await register()
    const one = await store().importBuffer('one.png', bytesFor('one'))
    // Renamed in the app, to what no file can be called; and the ending is the file's own.
    await call('media:update', one.id, { name: 'Easter: 10/11?' })
    await call('media:delete', one.id, 'file')
    // By way of a folder that stays, where the bin puts it back.
    expect([...bin.held.keys()]).toEqual([join(h.dir, 'deleted', 'Easter 10 11.png')])
    expect(existsSync(join(h.dir, 'deleted'))).toBe(true)

    // One not yet taken in lies there under the name: the next takes another.
    writeFileSync(join(h.dir, 'deleted', 'Loop.png'), 'something else')
    const loop = await store().importBuffer('Loop.png', bytesFor('loop'))
    await call('media:delete', loop.id, 'file')
    expect([...bin.held.keys()][1]).toBe(join(h.dir, 'deleted', 'Loop (2).png'))
  })

  it('keeps a file the bin will not take, and deletes it for good only when told to', async () => {
    await register()
    const big = await store().importBuffer('Big.png', bytesFor('big'))
    const other = await store().importBuffer('Other.png', bytesFor('other'))
    bin.full = true
    expect(await call('media:delete', [big.id, other.id], 'file')).toEqual({ refused: [big.id, other.id] })
    for (const one of [big, other]) {
      expect(store().browsable().some((a) => a.id === one.id), `${one.name} left the dock`).toBe(true)
      expect(readFileSync(join(h.dir, one.file))).toEqual(bytesFor(one === big ? 'big' : 'other'))
      expect(existsSync(join(h.dir, 'thumbs', `${one.id}.jpg`))).toBe(true)
    }
    expect(await call('media:delete', big.id, 'permanently')).toEqual({ refused: [] })
    expect(store().has(big.id)).toBe(false)
    expect(existsSync(join(h.dir, big.file))).toBe(false)
  })

  it('takes a file put back from the bin into the dock again, under the id it had', async () => {
    await register()
    const pic = await store().importBuffer('Sunrise.png', bytesFor('sunrise'))
    const url = (await call<Record<string, string>>('media:urls'))[pic.id]
    await call('media:delete', pic.id, 'file')
    expect((await call<Record<string, string>>('media:urls'))[pic.id]).toBeUndefined()

    // What Restore does: the file back where it went from.
    for (const [path, bytes] of bin.held) writeFileSync(path, bytes!)
    writeFileSync(join(h.dir, 'deleted', 'desktop.ini'), 'the system’s own')
    await vi.waitFor(() => expect(store().browsable().map((a) => a.id)).toEqual([pic.id]), { timeout: 5000 })
    expect(store().get(pic.id)).toMatchObject({ name: 'Sunrise.png', file: pic.file })
    expect(readFileSync(join(h.dir, pic.file))).toEqual(bytesFor('sunrise'))
    // The address is the one its slides already show.
    expect((await call<Record<string, string>>('media:urls'))[pic.id]).toBe(url)
    await vi.waitFor(() => expect(h.toasts).toContain('Sunrise.png restored.'))
    expect(existsSync(join(h.dir, 'deleted', 'Sunrise.png'))).toBe(false)
    expect(existsSync(join(h.dir, 'deleted', 'desktop.ini'))).toBe(true)
  })

  it('takes in what was put back while the app was closed', async () => {
    mkdirSync(join(h.dir, 'deleted', 'AutoSermon unused media 2026-12-24'), { recursive: true })
    writeFileSync(join(h.dir, 'deleted', 'Harvest.png'), bytesFor('harvest'))
    writeFileSync(join(h.dir, 'deleted', 'AutoSermon unused media 2026-12-24', 'Flyer.png'), bytesFor('flyer'))
    await register()
    await vi.waitFor(() => expect(store().browsable().map((a) => a.name).sort()).toEqual(['Flyer.png', 'Harvest.png']), { timeout: 5000 })
    await vi.waitFor(() => expect(h.toasts).toContain('2 files restored.'))
    // The emptied folder of the clean-up goes; the one everything goes through stays.
    expect(existsSync(join(h.dir, 'deleted', 'AutoSermon unused media 2026-12-24'))).toBe(false)
    expect(existsSync(join(h.dir, 'deleted'))).toBe(true)
  })

  it('finds the files nothing uses and no list shows', async () => {
    await register()
    const kept = { internal: true }
    const free = await store().importBuffer('Free.png', bytesFor('free'), undefined, kept)
    const used = await store().importBuffer('Used.png', bytesFor('used'), undefined, kept)
    const drafted = await store().importBuffer('Drafted.png', bytesFor('drafted'), undefined, kept)
    const live = await store().importBuffer('Live.png', bytesFor('live'), undefined, kept)
    const before = await store().importBuffer('Before.png', bytesFor('before'), undefined, kept)
    await store().importBuffer('In the dock.png', bytesFor('dock'))
    h.library.holders = holders([item('i1', 'Song', [slide('s1', used.id)])])
    // An edit not saved yet: a picture just put on a slide is on no saved one.
    h.drafts = [{ target: { kind: 'item', id: 'i2' }, doc: { slides: [slide('s2', undefined, drafted.id)] } }]
    h.program.state = { content: null, media: { type: 'image', value: '', assetId: live.id }, props: [], messages: [] } as unknown as ProgramState
    h.library.copies = [before.id, used.id]

    const found = await call<{ ids: string[]; beforeRestore: string[] }>('media:unused')
    expect(found.ids.sort()).toEqual([free.id, before.id].sort())
    expect(found.beforeRestore).toEqual([before.id])
  })

  it('cleans up in one folder, and only what is unused at that moment', async () => {
    await register()
    const kept = { internal: true }
    const [one, two, taken] = [
      await store().importBuffer('Slide 1.png', bytesFor('one'), undefined, kept),
      await store().importBuffer('Slide 1.png', bytesFor('two'), undefined, kept),
      await store().importBuffer('Taken.png', bytesFor('taken'), undefined, kept)
    ]
    const mine = await store().importBuffer('Mine.png', bytesFor('mine'))
    // Put on a slide between the list being shown and the button being pressed.
    h.library.holders = holders([item('i1', 'Song', [slide('s1', taken.id)])])

    expect(await call('media:cleanUp', [one.id, two.id, taken.id, mine.id])).toEqual({ files: 2, bytes: one.size + two.size, refused: false })
    expect(store().list().map((a) => a.id).sort()).toEqual([taken.id, mine.id].sort())
    const folders = new Set([...bin.held.keys()].map((path) => dirname(path)))
    expect(folders.size).toBe(1)
    expect(basename([...folders][0])).toMatch(/^AutoSermon unused media \d{4}-\d{2}-\d{2}$/)
    expect([...bin.held.keys()].map((path) => basename(path)).sort()).toEqual(['Slide 1 (2).png', 'Slide 1.png'])
    expect(await call('media:cleanUp', [one.id])).toEqual({ files: 0, bytes: 0, refused: false })
  })

  it('cleans up for good only when the bin will not take it and that is asked for', async () => {
    await register()
    const free = await store().importBuffer('Free.png', bytesFor('free'), undefined, { internal: true })
    bin.full = true
    expect(await call('media:cleanUp', [free.id])).toEqual({ files: 0, bytes: 0, refused: true })
    expect(store().get(free.id)?.internal).toBe(true)
    expect(existsSync(join(h.dir, free.file))).toBe(true)
    expect(await call('media:cleanUp', [free.id], true)).toEqual({ files: 1, bytes: free.size, refused: false })
    expect(existsSync(join(h.dir, free.file))).toBe(false)
  })

  it('offers nothing while part of the library could not be read', async () => {
    writeIndex(3, [asset('a'.repeat(32), 'Hidden.png', { internal: true })], [])
    await register()
    h.library.intact = false
    await expect(call('media:unused')).rejects.toThrow('The library could not be read. Restart AutoSermon and try again.')
    await expect(call('media:cleanUp', ['a'.repeat(32)])).rejects.toThrow('could not be read')
    expect(store().has('a'.repeat(32))).toBe(true)
  })

  it('hands the screens a video’s playback copy only when it is on disk, and forgets it with the video', async () => {
    const [on, off] = ['a'.repeat(32), 'b'.repeat(32)]
    const clip = (id: string): MediaAsset =>
      ({
        id,
        name: `${id}.mp4`,
        kind: 'video',
        file: `${id}.mp4`,
        mime: 'video/mp4',
        size: 1,
        tags: [],
        createdAt: 1,
        playback: { file: `playback/${id}-1080.mp4`, target: 1080, width: 3840, height: 2160 }
      }) as MediaAsset
    mkdirSync(join(h.dir, 'playback'))
    writeFileSync(join(h.dir, 'playback', `${on}-1080.mp4`), 'copy')
    writeIndex(3, [clip(on), clip(off)], [])
    await register()

    const urls = await call<Record<string, string>>('media:urls')
    expect(urls[on]).toBe(`asset://media/playback/${on}-1080.mp4`)
    // Named by the index, but not there: the original plays.
    expect(urls[off]).toBe(`asset://media/${off}.mp4`)

    await call('media:delete', on, 'file')
    expect(existsSync(join(h.dir, 'playback', `${on}-1080.mp4`))).toBe(false)
    expect(await call<Record<string, string>>('media:urls')).toEqual({ [off]: `asset://media/${off}.mp4` })
  })

  it('says once that files were added, for an importer’s announcement to name the media', async () => {
    await register()
    expect(store().takeGained()).toBe(false)
    await store().importBuffer('deck — slide 1.png', bytesFor('gained'), undefined, { internal: true })
    expect(store().takeGained()).toBe(true)
    expect(store().takeGained()).toBe(false)
    // The same bytes again add nothing.
    await store().importBuffer('deck — slide 1.png', bytesFor('gained'), undefined, { internal: true })
    expect(store().takeGained()).toBe(false)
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
