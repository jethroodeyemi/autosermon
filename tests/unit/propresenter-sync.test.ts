/**
 * Bringing a ProPresenter workspace in.
 *
 * The workspace under test is assembled in a temp folder out of the same real
 * .pro files the reader's tests use, because the four things that have to be
 * right here are all properties of real files: a song with a blank slide in
 * the middle of it, a song that is empty from end to end, a group named
 * something nobody sings, and a file that is not a presentation at all.
 *
 * Numbers quoted in the comments come from the church's own workspace: 3,262
 * presentations in nine libraries, 3,534 media files, eight service playlists.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The sync writes through the library and media services, and reaches the
// folder picker in library.ts; none of that is exercised here, but importing
// it pulls Electron in.
vi.mock('electron', () => ({
  app: { getPath: (): string => '' },
  dialog: {},
  shell: {},
  nativeImage: {},
  BrowserWindow: class {}
}))

import type { Folder, Id, MediaAsset, Playlist, ProPresenterProgress, ServiceItem, Slide } from '@shared/types'
import type { LibrarySnapshot, ProPresenterSyncResult } from '@shared/ipc'
import {
  kindForLibrary,
  originOf,
  originTag,
  parseOriginTag,
  readPlaylists,
  scanWorkspace,
  syncWorkspace,
  type SyncDeps
} from '../../src/main/services/propresenter-sync'
import { readPresentation, slidesFrom } from '../../src/main/services/docs/propresenter-read'
import { assetRef, encodePresentation, PNG } from '../e2e/propresenter-fixture'

const FIXTURES = join(__dirname, 'fixtures', 'propresenter')

/* --------------------------------------------------------- a workspace */

/* Minimal protobuf writing, to build Playlists/Library. ProPresenter's own
 * file is one bare message; the field numbers below are the ones read out of
 * the church's copy — 3.12.1[].2 is a playlist's name and
 * 3.12.1[].13.1[].4.1.4.2 is an item's workspace-relative path. */
const varint = (value: number): number[] => {
  const out: number[] = []
  let left = value
  while (left > 127) {
    out.push((left & 0x7f) | 0x80)
    left >>>= 7
  }
  out.push(left)
  return out
}
const bytesField = (number: number, payload: number[]): number[] => [
  ...varint(number * 8 + 2),
  ...varint(payload.length),
  ...payload
]
const stringField = (number: number, value: string): number[] =>
  bytesField(number, [...Buffer.from(value, 'utf8')])

const playlistItem = (name: string, path: string): number[] =>
  bytesField(1, [
    ...stringField(2, name),
    // 4 → 1 → 4 → 2 is where the workspace-relative path lives.
    ...bytesField(4, bytesField(1, bytesField(4, stringField(2, path))))
  ])

const playlistNode = (name: string, items: number[][]): number[] =>
  bytesField(1, [...stringField(2, name), ...bytesField(13, items.flat())])

const playlistFile = (nodes: number[][]): Buffer =>
  Buffer.from(bytesField(3, [...stringField(2, 'PLAYLIST'), ...bytesField(12, nodes.flat())]))

let workspace = ''

const song = (name: string, as = name): void =>
  copyFileSync(join(FIXTURES, name), join(workspace, 'Libraries', 'Songs', as))

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), 'autosermon-pro-'))
  mkdirSync(join(workspace, 'Libraries', 'Songs'), { recursive: true })
  mkdirSync(join(workspace, 'Libraries', 'Countdowns'), { recursive: true })
  mkdirSync(join(workspace, 'Media', 'Backgrounds'), { recursive: true })
  mkdirSync(join(workspace, 'Media', 'Empty'), { recursive: true })
  mkdirSync(join(workspace, 'Playlists'), { recursive: true })
  // ProPresenter's own folder-to-presentation index. Nothing reads it, but a
  // folder holding one is how "you picked the Libraries folder" is told from
  // "this is not a workspace at all".
  writeFileSync(join(workspace, 'Libraries', 'LibraryData'), Buffer.alloc(0))

  song('Blessed Assurance.pro')
  song("I won't be quiet, my God is al.pro")
  song('Are You in The Faith.pro')
  song('Stand by John P Kee Temp.pro')
  // The two files in the church's library literally named ".pro" read as
  // nothing; Windows will not keep that name, so it is here under another.
  song('nameless.pro')
  copyFileSync(join(FIXTURES, 'Chosen Generation.pro'), join(workspace, 'Libraries', 'Countdowns', 'Chosen Generation.pro'))

  writeFileSync(join(workspace, 'Media', 'Backgrounds', 'one.png'), Buffer.alloc(10))
  writeFileSync(join(workspace, 'Media', 'Backgrounds', 'two.mp4'), Buffer.alloc(20))
  writeFileSync(join(workspace, 'Media', 'Backgrounds', 'notes.txt'), Buffer.alloc(5))

  writeFileSync(
    join(workspace, 'Playlists', 'Library'),
    playlistFile([
      playlistNode('Sunday First', [
        playlistItem('Blessed Assurance', 'Libraries/Songs/Blessed Assurance.pro'),
        playlistItem('Stand', 'Libraries/Songs/Stand by John P Kee Temp.pro'),
        // A path that resolves to nothing: the entry is counted, not invented.
        playlistItem('Gone', 'Libraries/Songs/Not Here.pro')
      ])
    ])
  )
})

afterAll(() => rmSync(workspace, { recursive: true, force: true }))

/* ------------------------------------------------------- a fake library */

interface Fake {
  deps: SyncDeps
  items: ServiceItem[]
  folders: Folder[]
  playlists: Playlist[]
  media: MediaAsset[]
  mediaFolders: Folder[]
  progress: ProPresenterProgress[]
  /** Every name handed to saveItem, so "wrote nothing" is checkable. */
  saved: string[]
  imported: string[]
  /** What was handed to sweepMedia: the pictures updated presentations stopped showing. */
  swept: Id[]
  stop: boolean
}

const fakeLibrary = (): Fake => {
  const fake: Fake = {
    items: [],
    folders: [],
    playlists: [],
    media: [],
    mediaFolders: [],
    progress: [],
    saved: [],
    imported: [],
    swept: [],
    stop: false,
    deps: {} as SyncDeps
  }

  const upsert = <T extends { id: Id }>(list: T[], record: T): T => {
    const at = list.findIndex((entry) => entry.id === record.id)
    if (at >= 0) list[at] = record
    else list.push(record)
    return record
  }

  fake.deps = {
    snapshot: async (): Promise<LibrarySnapshot> => ({
      items: [...fake.items],
      playlists: [...fake.playlists],
      folders: [...fake.folders],
      themes: [],
      templates: [],
      schedules: [],
      layouts: [],
      media: [...fake.media],
      mediaFolders: [...fake.mediaFolders],
      deleted: []
    }),
    // Stamping updatedAt is what the real one does, and it is the reason a
    // second sync must not call this at all.
    saveItem: async (item) => {
      fake.saved.push(item.name)
      return upsert(fake.items, { ...item, updatedAt: Date.now() + 1 })
    },
    saveFolder: async (folder) => upsert(fake.folders, folder),
    savePlaylist: async (playlist) => upsert(fake.playlists, playlist),
    importMedia: async (paths, options) => {
      const out: MediaAsset[] = []
      for (const path of paths) {
        fake.imported.push(path)
        const asset: MediaAsset = {
          id: `asset-${fake.media.length}`,
          name: path.split(/[\\/]/).pop() ?? path,
          kind: 'image',
          file: path,
          mime: 'image/png',
          size: statSync(path).size,
          tags: [],
          createdAt: 0,
          ...(options?.internal ? { internal: true } : {})
        }
        fake.media.push(asset)
        out.push(asset)
      }
      return out
    },
    saveMediaFolder: (folder) => upsert(fake.mediaFolders, folder),
    updateMedia: (id, patch) => {
      const asset = fake.media.find((entry) => entry.id === id)
      if (asset) Object.assign(asset, patch)
    },
    flushMedia: async () => undefined,
    sweepMedia: async (ids) => {
      fake.swept.push(...ids)
      return 0
    },
    onProgress: (progress) => void fake.progress.push(progress),
    cancelled: () => fake.stop
  }

  return fake
}

const ALL = { libraries: ['Songs', 'Countdowns'], mediaFolders: [], playlists: true }

const run = (fake: Fake, selection = ALL): Promise<ProPresenterSyncResult> =>
  syncWorkspace(workspace, selection, fake.deps)

const itemNamed = (fake: Fake, name: string): ServiceItem => {
  const found = fake.items.find((item) => item.name === name)
  if (!found) throw new Error(`no item called ${name}`)
  return found
}

/* ------------------------------------------------------------- the scan */

describe('scanWorkspace', () => {
  it('reports every library, media folder and playlist without opening a file', async () => {
    const scan = await scanWorkspace(workspace)

    expect(scan.ok).toBe(true)
    expect(scan.reason).toBeNull()
    expect(scan.libraries).toEqual([
      { name: 'Countdowns', presentations: 1 },
      { name: 'Songs', presentations: 5 }
    ])
    // Both counts, because 18.1 GiB of media has to be a number on screen
    // before anybody chooses to copy it, and the .txt is not media.
    expect(scan.mediaFolders).toEqual([
      { name: 'Backgrounds', files: 3, bytes: 35, media: 2, mediaBytes: 30 },
      { name: 'Empty', files: 0, bytes: 0, media: 0, mediaBytes: 0 }
    ])
    expect(scan.playlists).toEqual([{ name: 'Sunday First', items: 3 }])
  })

  it('says what is wrong with a folder that is not a workspace', async () => {
    // The two wrong folders people pick are one level too deep, and "no
    // libraries found" would send them looking for the fault in the workspace.
    const inside = await scanWorkspace(join(workspace, 'Libraries'))
    expect(inside.ok).toBe(false)
    expect(inside.reason).toContain('Choose the folder it sits in')

    const oneLibrary = await scanWorkspace(join(workspace, 'Libraries', 'Songs'))
    expect(oneLibrary.ok).toBe(false)
    expect(oneLibrary.reason).toContain('Choose the ProPresenter folder itself')

    const elsewhere = await scanWorkspace(join(workspace, 'Media'))
    expect(elsewhere.reason).toContain('no Libraries folder')

    expect((await scanWorkspace(join(workspace, 'nowhere'))).reason).toBe('That folder is not there.')
    expect((await scanWorkspace(join(workspace, 'Playlists', 'Library'))).reason).toBe(
      'That is a file, not a folder.'
    )
    expect((await scanWorkspace('   ')).reason).toBe('No folder was chosen.')

    for (const scan of [inside, oneLibrary, elsewhere]) {
      expect(scan.libraries).toEqual([])
      expect(scan.playlists).toEqual([])
    }
  })
})

/* ------------------------------------------------------------- one song */

describe('slidesFrom', () => {
  const read = (name: string) => {
    const parsed = readPresentation(new Uint8Array(require('node:fs').readFileSync(join(FIXTURES, name))))
    if (!parsed) throw new Error(name)
    return parsed
  }

  it('drops the blank slide the reader keeps on purpose', () => {
    // The reader hands back [2, 1, 0, 1] lines, blank slide and all, because it
    // is reporting on a library. Importing that blank makes a black rectangle
    // somebody has to find and delete.
    const song = read("I won't be quiet, my God is al.pro")
    expect(song.slides.map((slide) => slide.lines.length)).toEqual([2, 1, 0, 1])
    expect(slidesFrom(song)).toHaveLength(3)
  })

  it('carries a section name only when it is a section', () => {
    // Stand names seven groups. Six are sections; "Add-ons" is not one, and it
    // stands for the 353 slides in the church's library whose group name is
    // something the operator typed to themselves — 237 of them a whole line of
    // the song.
    const song = read('Stand by John P Kee Temp.pro')
    expect(song.slides.map((slide) => slide.group)).toContain('Add-ons')
    expect(slidesFrom(song).map((slide) => slide.group ?? null)).toEqual([
      'Verse 1', 'Verse 1', 'Verse 1',
      'Chorus', 'Chorus', 'Chorus', 'Chorus',
      'Verse 2', 'Verse 2', 'Verse 2', 'Verse 2',
      'Ending', 'Ending',
      null, null, null,
      'Outro'
    ])
  })

  it('keeps the words in playing order', () => {
    const song = slidesFrom(read('Blessed Assurance.pro'))
    expect(song).toHaveLength(8)
    expect(song.map((slide) => slide.group)).toEqual([
      'Verse 1', 'Verse 1', 'Chorus', 'Chorus', 'Verse 2', 'Verse 2', 'Verse 3', 'Verse 3'
    ])
    const first = song[0].layers[0]
    expect(first.kind === 'text' && first.text.split('\n')).toHaveLength(2)
  })
})

describe('kindForLibrary', () => {
  it('only the Songs library holds songs', () => {
    // The director indexes kind === 'song' and follows the congregation
    // against it, so a countdown filed as a song is one it tries to sing along
    // to. Songs holds 3,219 of the church's 3,262 presentations; the other
    // eight libraries hold countdowns, notices and sermon notes.
    expect(kindForLibrary('Songs')).toBe('song')
    expect(kindForLibrary('songs')).toBe('song')
    expect(kindForLibrary('Countdowns')).toBe('presentation')
    expect(kindForLibrary('Sermon Note')).toBe('presentation')
  })
})

/* ---------------------------------------------------------- the origin */

describe('the origin tag', () => {
  it('survives a key with a colon in it', () => {
    // A file with no UUID falls back to its workspace-relative path, and a
    // path may contain anything; splitting on the first colon would cut it.
    expect(parseOriginTag(originTag('Libraries/Songs/a:b.pro', 'abc123'))).toEqual({
      key: 'Libraries/Songs/a:b.pro',
      rev: 'abc123'
    })
    expect(parseOriginTag('propresenter:UUID:rev')).toEqual({ key: 'UUID', rev: 'rev' })
    expect(parseOriginTag('worship')).toBeNull()
    expect(parseOriginTag('propresenter:')).toBeNull()
  })

  it('is found among tags an operator added themselves', () => {
    const item = { tags: ['worship', originTag('U', 'r'), 'sunday'] } as ServiceItem
    expect(originOf(item)).toEqual({ key: 'U', rev: 'r' })
    expect(originOf({ tags: ['worship'] } as ServiceItem)).toBeNull()
  })
})

/* -------------------------------------------------------------- import */

describe('syncWorkspace', () => {
  it('files one item per presentation under one folder per library', async () => {
    const fake = fakeLibrary()
    const result = await run(fake)

    expect(result.ok).toBe(true)
    expect(result.itemsCreated).toBe(5)
    // nameless.pro is not a presentation. It is counted, not silently dropped.
    expect(result.unreadable).toBe(1)
    expect(result.foldersCreated).toBe(2)
    expect(fake.folders.map((folder) => folder.name).sort()).toEqual(['Countdowns', 'Songs'])

    const songs = fake.folders.find((folder) => folder.name === 'Songs')!
    const countdowns = fake.folders.find((folder) => folder.name === 'Countdowns')!
    expect(fake.items.filter((item) => item.folderId === songs.id)).toHaveLength(4)
    expect(fake.items.filter((item) => item.folderId === countdowns.id)).toHaveLength(1)

    expect(itemNamed(fake, 'Blessed Assurance').kind).toBe('song')
    expect(itemNamed(fake, 'Chosen Generation').kind).toBe('presentation')
    expect(itemNamed(fake, 'Blessed Assurance').slides).toHaveLength(8)
    expect(result.slides).toBe(8 + 3 + 0 + 17 + 14)
    // Every box's words: Chosen Generation, a presentation, keeps its slides' boxes apart.
    const words = (slide: Slide): string =>
      slide.layers
        .map((layer) => (layer.kind === 'text' ? layer.text : ''))
        .filter(Boolean)
        .join('\n')
    expect(result.lines).toBe(
      fake.items.reduce((sum, item) => sum + item.slides.reduce((lines, slide) => lines + words(slide).split('\n').length, 0), 0)
    )
  })

  it('still makes an item out of a song with nothing in it', async () => {
    const fake = fakeLibrary()
    const result = await run(fake)

    // 35 of the church's 3,219 songs are empty end to end: the words are
    // inside an imported picture. Skipping them would leave an operator
    // searching a library that quietly does not have the song.
    expect(result.emptyItems).toBe(1)
    expect(itemNamed(fake, 'Are You in The Faith').slides).toEqual([])
  })

  it('adds nothing and changes nothing the second time', async () => {
    const fake = fakeLibrary()
    await run(fake)
    const before = fake.items.map((item) => `${item.id}:${item.updatedAt}`)
    fake.saved.length = 0

    const second = await run(fake)

    expect(second.itemsCreated).toBe(0)
    expect(second.itemsUpdated).toBe(0)
    expect(second.itemsUnchanged).toBe(5)
    expect(second.foldersCreated).toBe(0)
    expect(second.playlistsUnchanged).toBe(1)
    expect(fake.saved).toEqual([])
    expect(fake.items.map((item) => `${item.id}:${item.updatedAt}`)).toEqual(before)
  })

  it('updates the item it already made rather than making a second one', async () => {
    const fake = fakeLibrary()
    await run(fake)
    const original = itemNamed(fake, 'Blessed Assurance')
    const id = original.id
    const origin = originOf(original)!

    // What a workspace whose .pro has been edited looks like from here: same
    // presentation UUID, different content, so a different rev.
    original.tags = ['worship', originTag(origin.key, 'ffffffffffff')]
    original.slides = []
    original.name = 'Blessed Assurance (old)'

    const again = await run(fake)

    expect(again.itemsCreated).toBe(0)
    expect(again.itemsUpdated).toBe(1)
    expect(fake.items.filter((item) => item.id === id)).toHaveLength(1)
    expect(fake.items).toHaveLength(5)
    const updated = fake.items.find((item) => item.id === id)!
    expect(updated.name).toBe('Blessed Assurance')
    expect(updated.slides).toHaveLength(8)
    // One origin tag, not two, and the operator's own tag left alone.
    expect(updated.tags.filter((tag) => parseOriginTag(tag))).toHaveLength(1)
    expect(updated.tags).toContain('worship')
    expect(originOf(updated)).toEqual({ key: origin.key, rev: originOf(updated)!.rev })
  })

  it('keeps the original synced when a copy of it still carries its origin', async () => {
    const fake = fakeLibrary()
    await run(fake)
    const original = itemNamed(fake, 'Blessed Assurance')
    // A copy as Duplicate made one before it dropped the tag: right after the original, then moved and renamed.
    const copy: ServiceItem = {
      ...structuredClone(original),
      id: 'the-copy',
      name: 'Blessed Assurance acoustic',
      folderId: 'christmas',
      createdAt: original.createdAt + 1000,
      updatedAt: original.createdAt + 1000
    }
    fake.items.splice(fake.items.indexOf(original) + 1, 0, copy)
    fake.saved.length = 0

    const again = await run(fake)

    expect(again.itemsUpdated).toBe(0)
    expect(again.itemsCreated).toBe(0)
    expect(fake.saved).toEqual([])
    const kept = fake.items.find((item) => item.id === 'the-copy')!
    expect(kept.name).toBe('Blessed Assurance acoustic')
    expect(kept.folderId).toBe('christmas')
    // The service playlist names the original, not the copy.
    const sunday = fake.playlists.find((playlist) => playlist.name === 'Sunday First')!
    expect(sunday.itemIds).toContain(original.id)
    expect(sunday.itemIds).not.toContain('the-copy')
  })

  it('puts an item back in its library folder when it has wandered', async () => {
    const fake = fakeLibrary()
    await run(fake)
    const item = itemNamed(fake, 'Blessed Assurance')
    const id = item.id
    item.folderId = 'somewhere-else'

    const again = await run(fake)

    expect(again.itemsUpdated).toBe(1)
    expect(fake.items).toHaveLength(5)
    expect(fake.items.find((entry) => entry.id === id)!.folderId).toBe(
      fake.folders.find((folder) => folder.name === 'Songs')!.id
    )
  })

  it('reuses a folder the library already has by that name', async () => {
    const fake = fakeLibrary()
    fake.folders.push({ id: 'existing-songs', name: 'songs', parentId: null })

    const result = await run(fake)

    expect(result.foldersCreated).toBe(1)
    expect(itemNamed(fake, 'Blessed Assurance').folderId).toBe('existing-songs')
  })

  it('rebuilds a playlist in its own order and says what it could not find', async () => {
    const fake = fakeLibrary()
    const result = await run(fake)

    expect(result.playlistsCreated).toBe(1)
    expect(result.playlistItemsMissing).toBe(1)
    const playlist = fake.playlists[0]
    expect(playlist.name).toBe('Sunday First')
    expect(playlist.itemIds).toEqual([
      itemNamed(fake, 'Blessed Assurance').id,
      itemNamed(fake, 'Stand by John P Kee Temp').id
    ])
  })

  it('will not replace a service order with an empty one', async () => {
    const fake = fakeLibrary()
    // Playlists without the library they point into: every entry resolves to
    // nothing, and all eight of the church's playlists point into Songs.
    const result = await run(fake, { libraries: [], mediaFolders: [], playlists: true })

    expect(result.playlistItemsMissing).toBe(3)
    expect(result.playlistsCreated).toBe(0)
    expect(fake.playlists).toEqual([])

    // And an order that already exists is left as it is, not emptied.
    const kept = fakeLibrary()
    await run(kept)
    const order = kept.playlists[0].itemIds
    await run(kept, { libraries: [], mediaFolders: [], playlists: true })
    expect(kept.playlists[0].itemIds).toEqual(order)
  })

  it('leaves the playlists alone when the caller did not ask for them', async () => {
    const fake = fakeLibrary()
    const result = await run(fake, { ...ALL, playlists: false })

    expect(result.playlistsCreated).toBe(0)
    expect(fake.playlists).toEqual([])
  })

  it('copies only the chosen media folders, and only the media in them', async () => {
    const fake = fakeLibrary()
    const first = await run(fake, { libraries: [], mediaFolders: ['Backgrounds'], playlists: false })

    // notes.txt is in the folder and is not media; the media library would
    // file it as a broken image.
    expect(first.mediaImported).toBe(2)
    expect(first.mediaBytes).toBe(30)
    expect(fake.imported.map((path) => path.split(/[\\/]/).pop()).sort()).toEqual([
      'one.png',
      'two.mp4'
    ])
    expect(fake.mediaFolders.map((folder) => folder.name)).toEqual(['Backgrounds'])
    expect(fake.media.every((asset) => asset.folderId === fake.mediaFolders[0].id)).toBe(true)

    // The workspace is 18.1 GiB. Offering every file again would mean reading
    // all of it back off the disk to hash it and learn nothing.
    fake.imported.length = 0
    const second = await run(fake, { libraries: [], mediaFolders: ['Backgrounds'], playlists: false })
    expect(second.mediaImported).toBe(0)
    expect(second.mediaSkipped).toBe(2)
    expect(fake.imported).toEqual([])
  })

  /*
   * A presentation's flyers belong to its slides. 1.0.1 filed them on a shelf
   * named after the library, and the owner found about 150 in the dock among
   * the church's backgrounds.
   */
  it('keeps a presentation’s pictures for its slides, on no shelf, and offers the ones an update drops for removal', async () => {
    const ws = mkdtempSync(join(tmpdir(), 'autosermon-pro-pictures-'))
    const ocr = process.env.AUTOSERMON_NO_OCR
    process.env.AUTOSERMON_NO_OCR = '1'
    try {
      mkdirSync(join(ws, 'Libraries', 'Notices'), { recursive: true })
      mkdirSync(join(ws, 'Media', 'Assets'), { recursive: true })
      writeFileSync(join(ws, 'Libraries', 'LibraryData'), Buffer.alloc(0))
      writeFileSync(join(ws, 'Media', 'Assets', 'harvest.png'), PNG)
      writeFileSync(join(ws, 'Media', 'Assets', 'picnic.png'), Buffer.concat([PNG, Buffer.from('picnic')]))
      const showing = (flyer: string): void =>
        writeFileSync(
          join(ws, 'Libraries', 'Notices', 'Harvest.pro'),
          encodePresentation({
            name: 'Harvest',
            id: 'HV-0000-0001',
            groups: [{ id: 'HV-G', name: 'Group', cues: ['HV-C-1', 'HV-C-2'] }],
            cues: [
              { id: 'HV-C-1', lines: [], media: [assetRef(flyer)] },
              { id: 'HV-C-2', lines: ['Harvest Thanksgiving'], media: [assetRef(flyer)] }
            ]
          })
        )
      const fake = fakeLibrary()
      const notices = { libraries: ['Notices'], mediaFolders: [], playlists: false }

      showing('harvest.png')
      expect((await syncWorkspace(ws, notices, fake.deps)).itemsCreated).toBe(1)
      const flyer = fake.media.find((asset) => asset.name === 'harvest.png')!
      expect(flyer.internal, 'the flyer was imported as media').toBe(true)
      // On each slide as a picture of its own, the words over it on the second.
      expect(itemNamed(fake, 'Harvest').slides.map((slide) => slide.layers.map((l) => (l.kind === 'image' ? l.assetId : l.kind)))).toEqual([
        [flyer.id],
        [flyer.id, 'text']
      ])
      expect(fake.mediaFolders, 'a shelf named after the library').toEqual([])
      expect(fake.media.map((asset) => asset.folderId)).toEqual([undefined])

      // Next week's flyer: last week's is nobody's now.
      showing('picnic.png')
      expect((await syncWorkspace(ws, notices, fake.deps)).itemsUpdated).toBe(1)
      expect(fake.swept).toEqual([flyer.id])

      // A media bin the operator chose is the church's, a slide's picture of the same name and size included.
      const bin = await syncWorkspace(ws, { libraries: [], mediaFolders: ['Assets'], playlists: false }, fake.deps)
      expect(bin.mediaImported).toBe(2)
      const shelf = fake.mediaFolders.find((folder) => folder.name === 'Assets')
      expect(
        fake.media
          .filter((asset) => asset.folderId === shelf?.id)
          .map((asset) => `${asset.name} ${asset.internal === true}`)
          .sort()
      ).toEqual(['harvest.png false', 'picnic.png false'])
    } finally {
      if (ocr === undefined) delete process.env.AUTOSERMON_NO_OCR
      else process.env.AUTOSERMON_NO_OCR = ocr
      rmSync(ws, { recursive: true, force: true })
    }
  })

  /*
   * The church's Announcements, as the owner synced it on 3 Oct: "FB Watchword"
   * came in as a background picture and no layers. Its slides now come in as
   * their objects, and an item 1.0.2 made the old way is rebuilt in place.
   */
  describe('the Announcements, as designed', () => {
    let ws = ''
    const announcements = { libraries: ['Announcements'], mediaFolders: [], playlists: false }
    let ocr: string | undefined

    beforeAll(() => {
      ocr = process.env.AUTOSERMON_NO_OCR
      process.env.AUTOSERMON_NO_OCR = '1'
      ws = mkdtempSync(join(tmpdir(), 'autosermon-pro-announcements-'))
      mkdirSync(join(ws, 'Libraries', 'Announcements'), { recursive: true })
      mkdirSync(join(ws, 'Media', 'Assets'), { recursive: true })
      writeFileSync(join(ws, 'Libraries', 'LibraryData'), Buffer.alloc(0))
      copyFileSync(join(FIXTURES, 'Announcements.pro'), join(ws, 'Libraries', 'Announcements', 'Announcements.pro'))
      // A stand-in for every file it names, under the name it is filed by in Media/Assets.
      const parsed = readPresentation(new Uint8Array(require('node:fs').readFileSync(join(FIXTURES, 'Announcements.pro'))), { design: true })!
      for (const slide of parsed.slides) {
        const refs = [...(slide.design?.objects ?? []).flatMap((o) => (o.kind === 'media' ? [o.path] : [])), ...(slide.mediaActions ?? [])]
        for (const ref of refs) writeFileSync(join(ws, 'Media', 'Assets', ref.split('/').pop()!), ref)
      }
    })

    afterAll(() => {
      if (ocr === undefined) delete process.env.AUTOSERMON_NO_OCR
      else process.env.AUTOSERMON_NO_OCR = ocr
      rmSync(ws, { recursive: true, force: true })
    })

    /** The media library hands back the asset it already has for the same file, as its content hash does. */
    const deduped = (): Fake => {
      const fake = fakeLibrary()
      const first = fake.deps.importMedia
      fake.deps.importMedia = async (paths, options) => {
        const known = paths.map((path) => fake.media.find((asset) => asset.file === path))
        return known.every(Boolean) ? (known as MediaAsset[]) : first(paths, options)
      }
      return fake
    }

    it('brings each slide in as its objects, with nothing missing', async () => {
      const fake = deduped()
      const result = await syncWorkspace(ws, announcements, fake.deps)
      expect(result.itemsCreated).toBe(1)
      expect(result.mediaMissing).toBe(0)
      const item = itemNamed(fake, 'Announcements')
      expect(item.kind).toBe('presentation')
      const watchword = item.slides.find((s) => s.title === 'FB Watchword')!
      const photo = fake.media.find((a) => a.name === 'PHOTO-2026-01-17-21-37-02.jpg')!
      expect(watchword.background.type).toBe('none')
      expect(watchword.layers.map((l) => (l.kind === 'image' ? l.assetId : l.kind))).toEqual(['text', photo.id])
      const sunday = item.slides.find((s) => s.title === 'Sunday Programs')!
      const gradient = fake.media.find((a) => a.name === 'Color-geometry-A.jpg')!
      expect(sunday.layers.map((l) => l.name)).toEqual(['Title', 'Subtitle'])
      expect(sunday.actions?.map((a) => a.kind === 'media' && a.assetId)).toEqual([gradient.id])
      // The slides' own pictures, out of the dock, each imported once though the gradient is behind eleven slides.
      expect(fake.media.every((a) => a.internal)).toBe(true)
      expect(new Set(fake.imported).size).toBe(fake.imported.length)
    })

    it('changes nothing and imports nothing twice the second time', async () => {
      const fake = deduped()
      await syncWorkspace(ws, announcements, fake.deps)
      const media = fake.media.length
      fake.saved.length = 0
      const again = await syncWorkspace(ws, announcements, fake.deps)
      expect(again.itemsUnchanged).toBe(1)
      expect(fake.saved).toEqual([])
      expect(fake.items).toHaveLength(1)
      expect(fake.media).toHaveLength(media)
    })

    it('rebuilds an item 1.0.2 imported as backgrounds, in place, keeping the pictures it still shows', async () => {
      const fake = deduped()
      await syncWorkspace(ws, announcements, fake.deps)
      const item = itemNamed(fake, 'Announcements')
      const designed = item.slides
      const origin = originOf(item)!
      const photo = fake.media.find((a) => a.name === 'PHOTO-2026-01-17-21-37-02.jpg')!
      // What 1.0.2 left: the photo as the slide's background, no layers, and the revision it hashed then.
      item.slides = [{ ...designed[0]!, layers: [], actions: undefined, background: { type: 'image', value: '', assetId: photo.id, fit: 'contain' } }]
      item.tags = [originTag(origin.key, 'a1b2c3d4e5f6')]
      const media = fake.media.length

      const again = await syncWorkspace(ws, announcements, fake.deps)

      expect(again.itemsUpdated).toBe(1)
      expect(fake.items).toHaveLength(1)
      const rebuilt = itemNamed(fake, 'Announcements')
      expect(rebuilt.id).toBe(item.id)
      expect(rebuilt.slides).toHaveLength(designed.length)
      expect(rebuilt.slides.find((s) => s.title === 'FB Watchword')?.layers.map((l) => l.kind)).toEqual(['text', 'image'])
      expect(rebuilt.slides.every((s) => s.background.type === 'none')).toBe(true)
      // The same files are the same assets, and the photo it still shows is not offered for removal.
      expect(fake.media).toHaveLength(media)
      expect(fake.swept).not.toContain(photo.id)
    })
  })

  it('imports nothing at all when nothing was chosen', async () => {
    const fake = fakeLibrary()
    const result = await run(fake, { libraries: [], mediaFolders: [], playlists: false })

    expect(result.ok).toBe(true)
    expect(result.itemsCreated).toBe(0)
    expect(fake.saved).toEqual([])
    expect(fake.folders).toEqual([])
  })

  it('refuses a folder that is not a workspace instead of importing nothing', async () => {
    const fake = fakeLibrary()
    const result = await syncWorkspace(join(workspace, 'Media'), ALL, fake.deps)

    expect(result.ok).toBe(false)
    expect(result.reason).toContain('no Libraries folder')
    expect(fake.saved).toEqual([])
  })

  it('stops where it stands when it is told to', async () => {
    const fake = fakeLibrary()
    fake.stop = true

    const result = await run(fake)

    expect(result.cancelled).toBe(true)
    expect(fake.saved).toEqual([])
  })

  it('reports its progress without one event per file', async () => {
    const fake = fakeLibrary()
    await run(fake)

    const presentations = fake.progress.filter((tick) => tick.phase === 'presentations')
    expect(presentations[0]).toEqual({ phase: 'presentations', done: 0, total: 6, name: '' })
    expect(presentations[presentations.length - 1]).toEqual({
      phase: 'presentations',
      done: 6,
      total: 6,
      name: ''
    })
    // Six files read inside 120ms, so only the two forced ticks are sent. On
    // the church's 3,262 the same rule gives about eight a second instead of
    // 3,262 in one.
    expect(presentations.length).toBeLessThan(6)
    expect(fake.progress[fake.progress.length - 1]).toEqual({
      phase: 'done',
      done: 1,
      total: 1,
      name: ''
    })
    expect(fake.progress.some((tick) => tick.phase === 'playlists')).toBe(true)
  })
})

/* ----------------------------------------------------------- playlists */

describe('readPlaylists', () => {
  it('walks the tree and takes the relative path, not the file:// URL', () => {
    const parsed = readPlaylists(
      new Uint8Array(require('node:fs').readFileSync(join(workspace, 'Playlists', 'Library')))
    )

    expect(parsed).toHaveLength(1)
    expect(parsed[0].name).toBe('Sunday First')
    expect(parsed[0].items.map((entry) => entry.path)).toEqual([
      'Libraries/Songs/Blessed Assurance.pro',
      'Libraries/Songs/Stand by John P Kee Temp.pro',
      'Libraries/Songs/Not Here.pro'
    ])
  })

  it('gives nothing back for bytes that are not a playlist file', () => {
    expect(readPlaylists(new Uint8Array([0xff, 0xff, 0xff]))).toEqual([])
    expect(readPlaylists(new Uint8Array(0))).toEqual([])
  })
})
