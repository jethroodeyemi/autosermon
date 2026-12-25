/**
 * Duplicate: what a copy is called, and what a copied folder holds.
 *
 * Duplicate used to be there for one presentation, and only for the
 * assistant; now a folder and a playlist folder have it too. A copy is its
 * own: changing it must never change what it was made from.
 *
 * Run against the real library service in a temp profile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import { copyName } from '@shared/copy-name'
import { defaultSettings, textSlide } from '@shared/defaults'
import type { Folder, Playlist, PlaylistFolder, ServiceItem, StageLayout } from '@shared/types'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
  dialog: {},
  shell: {},
  nativeImage: {},
  BrowserWindow: class {}
}))

const { default: library } = await import('../../src/main/services/library')
const { writeDocument } = await import('../../src/main/services/formats')

type Handler = (...args: unknown[]) => unknown

let dir = ''
let ctx: ServiceContext
const handlers = new Map<string, Handler>()

const call = async <T = unknown>(key: string, ...args: unknown[]): Promise<T> => {
  const fn = handlers.get(key)
  if (!fn) throw new Error(`no handler for ${key}`)
  return (await fn(...args)) as T
}

const parts = async <T,>(key: string): Promise<T[]> => ((await call<Record<string, unknown>>('library:parts', [key], null))[key] as T[]) ?? []

const item = (id: string, folderId: string | null, name = id, more: Partial<ServiceItem> = {}): ServiceItem => ({
  id,
  kind: 'song',
  name,
  color: '#e5484d',
  slides: [textSlide(`${id} one`), textSlide(`${id} two`)],
  tags: ['worship'],
  arrangement: null,
  folderId,
  themeId: null,
  createdAt: 1,
  updatedAt: 1,
  ...more
})

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-duplicates-'))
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
})

afterEach(async () => {
  await library.dispose?.()
  rmSync(dir, { recursive: true, force: true })
})

describe('what a copy is called', () => {
  it('is the name with "copy", then "copy 2", and never one that is taken', () => {
    expect(copyName('Easter')).toBe('Easter copy')
    expect(copyName('Easter', ['Easter'])).toBe('Easter copy')
    expect(copyName('Easter', ['Easter', 'Easter copy'])).toBe('Easter copy 2')
    expect(copyName('Easter', ['easter COPY ', 'Easter copy 2'])).toBe('Easter copy 3')
  })

  it('counts on from a copy instead of piling up', () => {
    expect(copyName('Easter copy', ['Easter', 'Easter copy'])).toBe('Easter copy 2')
    expect(copyName('Easter copy 2', ['Easter', 'Easter copy', 'Easter copy 2'])).toBe('Easter copy 3')
    // A word that only ends that way is a name like any other.
    expect(copyName('Photocopy')).toBe('Photocopy copy')
    expect(copyName('copy')).toBe('copy copy')
  })
})

describe('a presentation’s copy', () => {
  it('sits after it in its folder, with ids of its own', async () => {
    await call('library:saveFolder', { id: 'songs', name: 'Songs', parentId: null } satisfies Folder)
    for (const id of ['A', 'B']) await call('library:saveItem', item(id, 'songs'))
    const source = (await parts<ServiceItem>('items')).find((x) => x.id === 'A')!
    await call('library:saveItem', { ...source, arrangement: [source.slides[1].id, source.slides[0].id] })

    const copy = await call<ServiceItem>('library:duplicateItem', 'A')
    expect(copy).toMatchObject({ name: 'A copy', folderId: 'songs', tags: ['worship'] })
    expect(copy.id).not.toBe('A')
    expect(copy.slides.map((s) => s.id)).not.toContain(source.slides[0].id)
    // The arrangement names the copy's own slides, in the same order.
    expect(copy.arrangement).toEqual([copy.slides[1].id, copy.slides[0].id])
    const listed = (await parts<ServiceItem>('items')).filter((x) => x.folderId === 'songs').map((x) => x.name)
    expect(listed).toEqual(['A', 'A copy', 'B'])
    expect((await call<ServiceItem>('library:duplicateItem', 'A')).name).toBe('A copy 2')
    expect((await call<ServiceItem>('library:duplicateItem', copy.id)).name).toBe('A copy 3')
  })
})

describe('a folder’s copy', () => {
  const setUp = async (): Promise<void> => {
    for (const folder of [
      { id: 'easter', name: 'Easter', parentId: null },
      { id: 'friday', name: 'Good Friday', parentId: 'easter' },
      { id: 'late', name: 'Late', parentId: 'friday' },
      { id: 'other', name: 'Other', parentId: null }
    ] satisfies Folder[])
      await call('library:saveFolder', folder)
    await call('library:saveItem', item('A', 'easter'))
    await call('library:saveItem', item('B', 'easter'))
    await call('library:saveItem', item('C', 'late', 'C', { tags: ['worship', 'propresenter:5F6A-UUID:abcdef012345'] }))
    await call('library:saveItem', item('x', 'other'))
  }

  it('holds copies of the folders and the presentations in it', async () => {
    await setUp()
    const before = await parts<ServiceItem>('items')
    const made = await call<{ folders: Folder[]; items: string[] }>('library:duplicateFolder', 'easter')

    const folders = await parts<Folder>('folders')
    const [top, friday, late] = made.folders
    expect([top, friday, late].map((f) => f.name)).toEqual(['Easter copy', 'Good Friday', 'Late'])
    expect(top.parentId).toBeNull()
    expect(friday.parentId).toBe(top.id)
    expect(late.parentId).toBe(friday.id)
    for (const folder of made.folders) expect(folders.some((f) => f.id === folder.id)).toBe(true)

    const items = await parts<ServiceItem>('items')
    expect(items).toHaveLength(before.length + 3)
    expect(items.filter((x) => x.folderId === top.id).map((x) => x.name)).toEqual(['A', 'B'])
    const copied = items.find((x) => x.folderId === late.id)!
    // The church's own from here on: the ProPresenter sync keeps up the original.
    expect(copied).toMatchObject({ name: 'C', tags: ['worship'] })
    expect(made.items.sort()).toEqual(items.filter((x) => !before.some((b) => b.id === x.id)).map((x) => x.id).sort())
    // What it was made from is as it was.
    expect(items.filter((x) => before.some((b) => b.id === x.id))).toEqual(before)
  })

  it('is its own: changing it leaves the original alone', async () => {
    await setUp()
    const before = await parts<ServiceItem>('items')
    const made = await call<{ folders: Folder[]; items: string[] }>('library:duplicateFolder', 'easter')
    const copy = (await parts<ServiceItem>('items')).find((x) => x.name === 'A' && x.id !== 'A')!
    await call('library:saveItem', { ...copy, name: 'A, this year', slides: [textSlide('New words')] })
    await call('library:deleteFolder', made.folders[0].id)
    expect(await parts<ServiceItem>('items')).toEqual(before)
  })

  it('takes the next free name, works empty, and turns away a folder that has gone', async () => {
    await setUp()
    const names = async (): Promise<string[]> => (await parts<Folder>('folders')).filter((f) => !f.parentId).map((f) => f.name)
    await call('library:duplicateFolder', 'easter')
    await call('library:duplicateFolder', 'easter')
    expect(await names()).toEqual(expect.arrayContaining(['Easter', 'Easter copy', 'Easter copy 2']))

    await call('library:saveFolder', { id: 'bare', name: 'Bare', parentId: null } satisfies Folder)
    expect(await call('library:duplicateFolder', 'bare')).toMatchObject({ folders: [{ name: 'Bare copy', parentId: null }], items: [] })
    await expect(call('library:duplicateFolder', 'gone')).rejects.toThrow('That folder is no longer in your library.')
  })
})

describe('a playlist folder’s copy', () => {
  it('holds copies of the playlists in it, of the same presentations, right after the original', async () => {
    await call('library:saveItem', item('A', null))
    await call('library:saveItem', item('B', null))
    for (const folder of [
      { id: 'december', name: 'December', parentId: null },
      { id: 'week', name: 'Week 1', parentId: 'december' },
      { id: 'january', name: 'January', parentId: null }
    ] satisfies PlaylistFolder[])
      await call('library:savePlaylistFolder', folder)
    const playlist = (id: string, folderId: string | undefined, itemIds: string[]): Playlist => ({ id, name: id, itemIds, folderId, createdAt: 1, updatedAt: 1 }) as Playlist
    await call('library:savePlaylist', playlist('sunday', 'week', ['A', 'B', 'A']))
    await call('library:savePlaylist', playlist('eve', 'december', ['B']))
    await call('library:savePlaylist', playlist('loose', undefined, ['A']))
    const before = await parts<ServiceItem>('items')
    const listsBefore = await parts<Playlist>('playlists')

    const made = await call<{ folders: PlaylistFolder[]; playlists: string[] }>('library:duplicatePlaylistFolder', 'december')
    const [top, week] = made.folders
    expect([top.name, week.name]).toEqual(['December copy', 'Week 1'])
    expect((await parts<PlaylistFolder>('playlistFolders')).filter((f) => !f.parentId).map((f) => f.name)).toEqual(['December', 'December copy', 'January'])
    const lists = await parts<Playlist>('playlists')
    expect(lists.find((p) => p.folderId === week.id)).toMatchObject({ name: 'sunday', itemIds: ['A', 'B', 'A'] })
    expect(lists.find((p) => p.folderId === top.id)).toMatchObject({ name: 'eve', itemIds: ['B'] })
    expect(lists).toHaveLength(listsBefore.length + 2)
    expect(made.playlists).toHaveLength(2)
    // The presentations are shared, as they are between any two playlists.
    expect(await parts<ServiceItem>('items')).toEqual(before)
    await expect(call('library:duplicatePlaylistFolder', 'gone')).rejects.toThrow('That folder is no longer in your library.')
  })
})

describe('a stage layout’s copy', () => {
  it('is named as every copy is', async () => {
    const [first] = await parts<StageLayout>('stageLayouts')
    const copy = await call<StageLayout>('library:duplicateStageLayout', first.id)
    expect(copy.name).toBe(`${first.name} copy`)
    expect((await call<StageLayout>('library:duplicateStageLayout', first.id)).name).toBe(`${first.name} copy 2`)
  })
})

describe('what the copies kept beside the library use', () => {
  it('is read from the ones made before a restore and the ones set aside, and from no other file', async () => {
    const withPicture = (id: string, assetId: string): ServiceItem =>
      item(id, null, id, { slides: [textSlide(id, { background: { type: 'image', value: '', assetId } })] })
    const backup = (items: ServiceItem[]): never => ({ items, playlists: [], folders: [], themes: [], templates: [], schedules: [] }) as never
    await writeDocument(join(dir, 'pre-restore-2026-12-20T10-00-00.asbak'), 'backup', backup([withPicture('a', 'before-restore')]), [], undefined, { version: '1.0.17' })
    await writeDocument(join(dir, 'mine.asbak'), 'backup', backup([withPicture('b', 'my-own-backup')]), [], undefined, { version: '1.0.17' })
    writeFileSync(join(dir, 'items.json.corrupt-1766600000000'), '{"records":[{"slides":[{"background":{"assetId":"set-aside"')
    writeFileSync(join(dir, 'pre-restore-broken.asbak'), 'not a backup')

    expect([...(await ctx.services.library!.usedInCopies())].sort()).toEqual(['before-restore', 'set-aside'])
  })
})
