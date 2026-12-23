/**
 * A library folder in Recovery, and the sample service a new library starts
 * with.
 *
 * Deleting a folder sends it to Recovery as one entry with everything in it,
 * and takes its items out of every playlist (12 Oct). A restore must bring the
 * service back as it was: each item where it stood in each playlist, a
 * playlist restored first getting its items back when the folder follows, and
 * the pictures of the items waiting in it kept on disk meanwhile.
 *
 * Run against the real library service in a temp profile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings, textSlide } from '@shared/defaults'
import { servicePlaylist } from '@shared/service-playlist'
import { SCHEDULE_VERSION, segmentSings } from '@shared/types'
import type { Folder, Playlist, Schedule, ServiceItem } from '@shared/types'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
  dialog: {},
  shell: {},
  nativeImage: {},
  BrowserWindow: class {}
}))

const { default: library } = await import('../../src/main/services/library')
const { assetsInUse } = await import('../../src/main/services/media-use')

type Handler = (...args: unknown[]) => unknown

let dir = ''
let ctx: ServiceContext
const handlers = new Map<string, Handler>()

const call = async <T = unknown>(key: string, ...args: unknown[]): Promise<T> => {
  const fn = handlers.get(key)
  if (!fn) throw new Error(`no handler for ${key}`)
  return (await fn(...args)) as T
}

const start = async (): Promise<void> => {
  handlers.clear()
  const settings = defaultSettings()
  ctx = {
    paths: { root: dir, library: dir },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => void handlers.set(key, fn),
    emit: () => undefined,
    toast: () => undefined,
    patchSettings: async () => settings,
    services: {}
  } as unknown as ServiceContext
  await library.register(ctx)
}

const parts = async <T,>(key: string): Promise<T[]> => ((await call<Record<string, unknown>>('library:parts', [key], null))[key] as T[]) ?? []
const playlistIds = async (id: string): Promise<string[] | undefined> => (await parts<Playlist>('playlists')).find((p) => p.id === id)?.itemIds

const item = (id: string, folderId: string, assetId?: string): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#e5484d',
  slides: [textSlide(id, assetId ? { background: { type: 'image', value: '', assetId } } : {})],
  tags: [],
  arrangement: null,
  folderId,
  themeId: null,
  createdAt: 1,
  updatedAt: 1
})

const playlist = (id: string, itemIds: string[]): Playlist => ({ id, name: id, itemIds, createdAt: 1, updatedAt: 1 })

/** A folder "Easter" holding songs A and B, with x, y and z filed elsewhere. */
const setUp = async (): Promise<void> => {
  await call('library:saveFolder', { id: 'easter', name: 'Easter', parentId: null } satisfies Folder)
  await call('library:saveFolder', { id: 'other', name: 'Other', parentId: null } satisfies Folder)
  for (const id of ['A', 'B']) await call('library:saveItem', item(id, 'easter'))
  for (const id of ['x', 'y', 'z']) await call('library:saveItem', item(id, 'other'))
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-folder-recovery-'))
  await start()
})

afterEach(async () => {
  await library.dispose?.()
  rmSync(dir, { recursive: true, force: true })
})

describe('a folder restored from Recovery', () => {
  it('puts each item back where it stood in each playlist', async () => {
    await setUp()
    await call('library:savePlaylist', playlist('sunday', ['x', 'A', 'y', 'B', 'z']))
    await call('library:savePlaylist', playlist('evening', ['B', 'x']))

    await call('library:deleteFolder', 'easter')
    expect(await playlistIds('sunday')).toEqual(['x', 'y', 'z'])
    expect(await playlistIds('evening')).toEqual(['x'])

    await call('library:restoreItem', 'easter')
    expect(await playlistIds('sunday'), 'the running order it had').toEqual(['x', 'A', 'y', 'B', 'z'])
    expect(await playlistIds('evening')).toEqual(['B', 'x'])
  })

  it('still fits its items in when the playlist was cut short since', async () => {
    await setUp()
    await call('library:savePlaylist', playlist('sunday', ['x', 'y', 'A', 'z', 'B']))
    await call('library:deleteFolder', 'easter')
    await call('library:savePlaylist', playlist('sunday', ['z']))

    await call('library:restoreItem', 'easter')
    expect(await playlistIds('sunday')).toEqual(['z', 'A', 'B'])
  })

  it('appends the items of an entry written before it kept their places, as it did then', async () => {
    await setUp()
    await call('library:savePlaylist', playlist('sunday', ['x', 'A', 'y', 'B', 'z']))
    await call('library:deleteFolder', 'easter')
    await library.dispose?.()

    // The shape written before: the playlists each item was in, and no index.
    const file = join(dir, 'trash.json')
    const written = JSON.parse(readFileSync(file, 'utf8')) as { records: Array<{ folder?: { items: Array<Record<string, unknown>> } }> }
    for (const entry of written.records) {
      for (const held of entry.folder?.items ?? []) {
        held.playlistIds = (held.places as Array<{ playlistId: string }>).map((p) => p.playlistId)
        delete held.places
      }
    }
    writeFileSync(file, JSON.stringify(written))

    await start()
    await call('library:restoreItem', 'easter')
    expect(await playlistIds('sunday')).toEqual(['x', 'y', 'z', 'A', 'B'])
  })

  it('puts an item back in a playlist that was restored before the folder', async () => {
    await setUp()
    await call('library:savePlaylist', playlist('sunday', ['x', 'A', 'y']))
    // The playlist goes first, so the folder's entry knows of no playlist for A.
    await call('library:deletePlaylist', 'sunday')
    await call('library:deleteFolder', 'easter')

    await call('library:restoreItem', 'sunday')
    expect(await playlistIds('sunday'), 'A is still in Recovery').toEqual(['x', 'y'])

    await call('library:restoreItem', 'easter')
    expect(await playlistIds('sunday')).toEqual(['x', 'A', 'y'])
  })

  it('puts an item back in a playlist still in Recovery, which brings it back when it is restored', async () => {
    await setUp()
    await call('library:savePlaylist', playlist('sunday', ['x', 'A', 'y']))
    // The folder goes first this time, then the playlist; the folder comes back first.
    await call('library:deleteFolder', 'easter')
    await call('library:deletePlaylist', 'sunday')

    await call('library:restoreItem', 'easter')
    expect(await playlistIds('sunday'), 'the playlist is still in Recovery').toBeUndefined()

    await call('library:restoreItem', 'sunday')
    expect(await playlistIds('sunday')).toEqual(['x', 'A', 'y'])
  })

  it('an item deleted on its own, then its playlist, comes back into the playlist when restored first', async () => {
    await setUp()
    await call('library:savePlaylist', playlist('sunday', ['x', 'A', 'y']))
    await call('library:deleteItem', 'A')
    await call('library:deletePlaylist', 'sunday')

    await call('library:restoreItem', 'A')
    await call('library:restoreItem', 'sunday')
    expect(await playlistIds('sunday')).toEqual(['x', 'y', 'A'])
  })
})

describe('the pictures of a folder in Recovery', () => {
  it('count as used while the folder can still be restored', async () => {
    await call('library:saveFolder', { id: 'easter', name: 'Easter', parentId: null } satisfies Folder)
    await call('library:saveItem', item('A', 'easter', 'deck-slide-1'))
    await call('library:deleteFolder', 'easter')

    const holders = ctx.services.library!.assetHolders()
    expect(holders.items.map((i) => i.id)).toContain('A')
    expect(assetsInUse(holders).has('deck-slide-1')).toBe(true)

    // Gone for good, they are named for the sweep.
    await call('library:purgeDeleted', 'easter')
    expect(assetsInUse(ctx.services.library!.assetHolders()).has('deck-slide-1')).toBe(false)
    expect(ctx.services.library!.takePurgedAssets()).toContain('deck-slide-1')
  })
})

describe('the sample service a new library starts with', () => {
  it('sings from the sample playlist, so Auto has songs to follow', async () => {
    const [schedule] = await parts<Schedule>('schedules')
    const playlists = await parts<Playlist>('playlists')
    const sample = playlists.find((p) => p.name === 'Sample Service')
    expect(sample).toBeTruthy()

    const singing = schedule.sessions.filter((s) => segmentSings(s.kind))
    expect(singing.map((s) => s.name)).toContain('Worship & Praise')
    for (const session of singing) expect(session.playlistId, session.name).toBe(sample!.id)
    for (const session of schedule.sessions.filter((s) => !segmentSings(s.kind))) expect(session.playlistId, session.name).toBeUndefined()
    expect(servicePlaylist(schedule, playlists)?.id).toBe(sample!.id)
    // The sermon is still the sample sermon's.
    expect(schedule.sessions.find((s) => s.kind === 'word')?.presentationId).toBeTruthy()
  })

  it('leaves a church’s own order of service alone', async () => {
    await library.dispose?.()
    rmSync(dir, { recursive: true, force: true })
    dir = mkdtempSync(join(tmpdir(), 'autosermon-folder-recovery-'))
    const own: Schedule = {
      id: 'ours',
      name: 'Our Sunday',
      sessions: [{ id: 's1', name: 'Praise & Worship', duration: 600, kind: 'praise', triggerItemId: null, triggerSlideIndex: null, triggered: false }],
      createdAt: 1,
      updatedAt: 1,
      version: SCHEDULE_VERSION
    }
    writeFileSync(join(dir, 'schedules.json'), JSON.stringify({ version: SCHEDULE_VERSION, records: [own] }))
    await start()

    expect((await parts<Playlist>('playlists')).some((p) => p.name === 'Sample Service'), 'the sample library is seeded').toBe(true)
    const [schedule] = await parts<Schedule>('schedules')
    expect(schedule.id).toBe('ours')
    expect(schedule.sessions[0].playlistId).toBeUndefined()
  })
})
