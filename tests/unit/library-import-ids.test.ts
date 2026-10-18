/**
 * What comes into the library from a file, a copy or Recovery: new ids where
 * it is a copy, a folder to live in, and nothing of the computer it came from.
 *
 * A JSON file of the app's own shapes was taken in with its ids, so importing
 * it twice wrote over the first import. A duplicate of a synced ProPresenter
 * song kept its origin, and the next sync took the copy for the song. Items
 * imported with no destination, or put back after their folder had gone, were
 * in no folder. A backup restored on a second computer took over the first
 * one's device id.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings, textSlide } from '@shared/defaults'
import type { LibrarySnapshot } from '@shared/ipc'
import type { Folder, Schedule, ServiceItem, Settings } from '@shared/types'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true })
  },
  BrowserWindow: class {
    constructor() {
      throw new Error('no windows in a unit test')
    }
  },
  nativeImage: {},
  shell: { showItemInFolder: () => undefined }
}))
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')

const { default: library } = await import('../../src/main/services/library')
const { writeDocument } = await import('../../src/main/services/formats')

type Handler = (...args: unknown[]) => unknown

const handlers = new Map<string, Handler>()
const toasts: Array<{ kind: string; text: string }> = []
const patches: unknown[] = []
let settings: Settings
let root = ''

const call = async <T = unknown>(key: string, ...args: unknown[]): Promise<T> => {
  const fn = handlers.get(key)
  if (!fn) throw new Error(`no handler for ${key}`)
  return (await fn(...args)) as T
}

const snapshot = (): Promise<LibrarySnapshot> => call<LibrarySnapshot>('library:snapshot')

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The settings service's patch, near enough: a deep merge. */
const merge = (base: unknown, patch: unknown): unknown => {
  if (!isObject(base) || !isObject(patch)) return patch === undefined ? base : patch
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) out[key] = merge(base[key], value)
  return out
}

const item = (id: string, patch: Partial<ServiceItem> = {}): ServiceItem => ({
  id,
  kind: 'song',
  name: `Song ${id}`,
  color: '#e5484d',
  slides: [{ ...textSlide('line one of song A'), id: `${id}-s0` }],
  tags: [],
  arrangement: null,
  folderId: null,
  themeId: null,
  createdAt: 1,
  updatedAt: 1,
  ...patch
})

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'autosermon-import-ids-'))
  handlers.clear()
  toasts.length = 0
  patches.length = 0
  settings = defaultSettings()
  settings.account.deviceId = 'this-computer'
  settings.account.deviceName = 'Sound desk'
  const ctx = {
    paths: { library: join(root, 'library'), media: join(root, 'media') },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => void handlers.set(key, fn),
    emit: () => undefined,
    toast: (kind: string, text: string) => void toasts.push({ kind, text }),
    patchSettings: async (patch: unknown) => {
      patches.push(patch)
      settings = merge(settings, patch) as Settings
      return settings
    },
    mainWindow: () => null,
    projectionWindow: () => null,
    services: {}
  } as unknown as ServiceContext
  await library.register(ctx)
})

afterEach(async () => {
  await library.dispose?.()
  rmSync(root, { recursive: true, force: true })
})

describe('a JSON file of the app’s own shapes', () => {
  it('is taken in under new ids, so a second import adds a second copy and overwrites nothing', async () => {
    await call('library:saveItem', item('json-1', { name: 'Grace' }))
    const file = join(root, 'grace.json')
    const schedule: Partial<Schedule> = {
      id: 'sched-1',
      name: 'Sunday',
      sessions: [{ id: 'sess-1', name: 'Worship', duration: 600, triggerItemId: 'json-1', triggerSlideIndex: 0 }] as Schedule['sessions']
    }
    writeFileSync(file, JSON.stringify({ items: [item('json-1', { name: 'Grace (edited)' })], schedule }))

    const first = await call<{ ok: boolean; created: { items: string[]; schedules: string[] } }>('doc:import', [file])
    const second = await call<{ ok: boolean; created: { items: string[]; schedules: string[] } }>('doc:import', [file])
    expect(first.ok && second.ok).toBe(true)

    const { items, schedules } = await snapshot()
    // The item already here is as it was; each import is a copy of its own.
    expect(items.find((entry) => entry.id === 'json-1')?.name).toBe('Grace')
    const copies = items.filter((entry) => entry.name === 'Grace (edited)')
    expect(copies).toHaveLength(2)
    expect(new Set(copies.map((entry) => entry.id)).size).toBe(2)
    expect(copies.map((entry) => entry.id)).not.toContain('json-1')
    expect(copies.map((entry) => entry.slides[0].id)).not.toContain('json-1-s0')

    // Each schedule is its own, triggered by the copy that came with it.
    const imported = schedules.filter((entry) => entry.name === 'Sunday')
    expect(imported).toHaveLength(2)
    expect(imported.map((entry) => entry.id)).not.toContain('sched-1')
    expect(imported.map((entry) => entry.sessions[0].triggerItemId).sort()).toEqual([...first.created.items, ...second.created.items].sort())
  })

  it('keeps a folder this library has, files one it has not got by kind, and keeps a trigger on an item here', async () => {
    const shelf: Folder = { id: 'hymns', name: 'Hymns', parentId: null }
    await call('library:saveFolder', shelf)
    await call('library:saveItem', item('here', { folderId: 'hymns' }))
    const file = join(root, 'two.json')
    writeFileSync(
      file,
      JSON.stringify({
        items: [item('a', { name: 'In hymns', folderId: 'hymns' }), item('b', { name: 'From elsewhere', folderId: 'not-here' })],
        schedule: {
          id: 's',
          name: 'Run sheet',
          sessions: [{ id: 'x', name: 'Hymn', duration: 300, triggerItemId: 'here', triggerSlideIndex: 0 }]
        }
      })
    )
    expect((await call<{ ok: boolean }>('doc:import', [file])).ok).toBe(true)

    const { items, folders, schedules } = await snapshot()
    expect(items.find((entry) => entry.name === 'In hymns')?.folderId).toBe('hymns')
    const songs = folders.find((folder) => folder.name === 'Songs')
    expect(songs).toBeTruthy()
    expect(items.find((entry) => entry.name === 'From elsewhere')?.folderId).toBe(songs!.id)
    expect(schedules.find((entry) => entry.name === 'Run sheet')?.sessions[0].triggerItemId).toBe('here')
  })
})

describe('a copy of a synced ProPresenter song', () => {
  const ORIGIN = 'propresenter:5F6A-UUID:abcdef012345'

  it('made with Duplicate is the church’s own: it keeps every tag but the origin', async () => {
    await call('library:saveItem', item('synced', { tags: ['worship', ORIGIN] }))
    const copy = await call<ServiceItem>('library:duplicateItem', 'synced')
    expect(copy.tags).toEqual(['worship'])
    const { items } = await snapshot()
    expect(items.find((entry) => entry.id === 'synced')?.tags).toEqual(['worship', ORIGIN])
    expect(items.find((entry) => entry.id === copy.id)?.tags).toEqual(['worship'])
  })

  it('imported from an exported item file into the library that syncs it has no origin either', async () => {
    // The same presentation at a later revision: still the song the sync keeps up to date.
    await call('library:saveItem', item('synced', { tags: ['worship', 'propresenter:5F6A-UUID:999999999999'] }))
    const file = join(root, 'synced.asitem')
    await writeDocument(file, 'item', { item: item('synced', { tags: ['worship', ORIGIN] }), themes: [] }, [], undefined, { version: '1.0.7' })
    const done = await call<{ ok: boolean; created: { items: string[] } }>('doc:import', [file])
    expect(done.ok).toBe(true)
    const { items } = await snapshot()
    const imported = items.find((entry) => entry.id === done.created.items[0])
    expect(imported?.tags).toEqual(['worship'])
  })

  it('in a backup merged into a library without it, as on a new computer, stays the sync’s', async () => {
    await call('library:saveItem', item('other', { tags: ['propresenter:OTHER-UUID:abcdef012345'] }))
    const file = join(root, 'elsewhere.asbak')
    const payload = {
      savedAt: 1,
      items: [item('synced', { tags: ['worship', ORIGIN] }), item('other-there', { tags: ['propresenter:OTHER-UUID:abcdef012345'] })],
      playlists: [],
      folders: [],
      themes: [],
      templates: [],
      schedules: [],
      layouts: [],
      media: []
    }
    await writeDocument(file, 'backup', payload, [], undefined, { version: '1.0.7' })
    const done = await call<{ ok: boolean; created: { items: string[] } }>('doc:import', [file])
    expect(done.ok).toBe(true)
    const { items } = await snapshot()
    const imported = done.created.items.map((id) => items.find((entry) => entry.id === id)!)
    // The sync finds the song it made by this tag; without it the next sync made a second copy.
    expect(imported.find((entry) => entry.name === 'Song synced')?.tags).toEqual(['worship', ORIGIN])
    // One this library already syncs is a copy here.
    expect(imported.find((entry) => entry.name === 'Song other-there')?.tags).toEqual([])
  })
})

describe('a slide linked to a timer session', () => {
  const linked = (id: string, sessionId: string): ServiceItem =>
    item(id, { slides: [{ ...textSlide('line one of song B'), id: `${id}-s0`, timerSessionId: sessionId }] })

  it('in a JSON file follows the session that came with it, and keeps one this library has', async () => {
    await call('library:saveSchedule', {
      id: 'here-sched',
      name: 'Here',
      sessions: [{ id: 'here-session', name: 'Welcome', duration: 300, triggered: false }],
      createdAt: 1,
      updatedAt: 1
    })
    const file = join(root, 'timed.json')
    writeFileSync(
      file,
      JSON.stringify({
        items: [linked('with-file', 'file-session'), linked('with-here', 'here-session'), linked('with-none', 'nowhere')],
        schedule: { id: 'file-sched', name: 'From the file', sessions: [{ id: 'file-session', name: 'Word', duration: 600 }] }
      })
    )
    expect((await call<{ ok: boolean }>('doc:import', [file])).ok).toBe(true)

    const { items, schedules } = await snapshot()
    const session = schedules.find((entry) => entry.name === 'From the file')!.sessions[0]
    expect(session.id).not.toBe('file-session')
    const link = (name: string): string | null | undefined => items.find((entry) => entry.name === name)?.slides[0].timerSessionId
    expect(link('Song with-file')).toBe(session.id)
    expect(link('Song with-here')).toBe('here-session')
    expect(link('Song with-none') ?? null).toBeNull()
  })

  it('in a service file follows the session in its order of service', async () => {
    const file = join(root, 'sunday.assvc')
    const payload = {
      playlist: { id: 'pl', name: 'Sunday', itemIds: ['timed'] },
      items: [linked('timed', 'sess-a')],
      themes: [],
      schedule: { id: 'sch', name: 'Order', sessions: [{ id: 'sess-a', name: 'Worship', duration: 600 }] }
    }
    await writeDocument(file, 'service', payload, [], undefined, { version: '1.0.7' })
    const done = await call<{ ok: boolean; created: { items: string[]; schedules: string[] } }>('doc:import', [file])
    expect(done.ok).toBe(true)

    const { items, schedules } = await snapshot()
    const session = schedules.find((entry) => entry.id === done.created.schedules[0])!.sessions[0]
    expect(session.id).not.toBe('sess-a')
    expect(items.find((entry) => entry.id === done.created.items[0])?.slides[0].timerSessionId).toBe(session.id)
  })
})

describe('a picture this library does not have', () => {
  it('named in a JSON file keeps its id, so adding the same file later brings it back', async () => {
    const assetId = 'ab'.repeat(16)
    const file = join(root, 'pictured.json')
    const slide = { ...textSlide('line one of song C'), id: 'p-s0', background: { type: 'image', value: '', assetId, fit: 'cover' } }
    writeFileSync(file, JSON.stringify({ items: [item('pictured', { slides: [slide as ServiceItem['slides'][number]] })] }))
    expect((await call<{ ok: boolean }>('doc:import', [file])).ok).toBe(true)

    const { items } = await snapshot()
    const background = items.find((entry) => entry.name === 'Song pictured')?.slides[0].background
    expect(background).toMatchObject({ type: 'image', assetId })
  })
})

describe('an item with no folder to go to', () => {
  it('imported from a lyrics file with no destination is filed by kind', async () => {
    const file = join(root, 'Song D.txt')
    writeFileSync(file, 'Verse 1\nline one of song D\n\nChorus\nline two of song D')
    const done = await call<{ ok: boolean; created: { items: string[] } }>('doc:import', [file])
    expect(done.ok).toBe(true)
    const { items, folders } = await snapshot()
    const imported = items.find((entry) => entry.id === done.created.items[0])!
    const home = folders.find((folder) => folder.id === imported.folderId)
    expect(home?.name).toBe(imported.kind === 'song' ? 'Songs' : 'Presentations')
  })

  it('put back from Recovery after its folder was deleted is filed by kind', async () => {
    await call('library:saveFolder', { id: 'easter', name: 'Easter', parentId: null })
    await call('library:saveItem', item('risen', { folderId: 'easter' }))
    await call('library:deleteItem', 'risen')
    await call('library:deleteFolder', 'easter')
    await call('library:restoreItem', 'risen')
    const { items, folders } = await snapshot()
    const back = items.find((entry) => entry.id === 'risen')!
    expect(folders.some((folder) => folder.id === 'easter')).toBe(false)
    expect(folders.find((folder) => folder.id === back.folderId)?.name).toBe('Songs')
  })
})

describe('a backup restored on another computer', () => {
  it('keeps this computer’s device id and name, and takes the rest of its settings', async () => {
    const theirs = defaultSettings()
    theirs.account.deviceId = 'computer-a'
    theirs.account.deviceName = 'Front desk'
    theirs.recovery.retentionDays = 7
    const manifest = { app: 'AutoSermon', format: 1, kind: 'backup', version: '1.0.7', createdAt: 1, assets: [] }
    const payload = {
      savedAt: 1,
      appVersion: '1.0.7',
      settings: theirs,
      items: [item('theirs')],
      playlists: [],
      folders: [],
      themes: [],
      templates: [],
      schedules: [],
      layouts: [],
      media: [],
      mediaFolders: []
    }
    const file = join(root, 'computer-a.asbak')
    writeFileSync(
      file,
      zipSync(
        {
          'manifest.json': [strToU8(JSON.stringify(manifest)), { level: 6 }],
          'payload.json': [strToU8(JSON.stringify(payload)), { level: 6 }]
        },
        { level: 6 }
      )
    )
    const restored = await call<{ ok: boolean; error?: string }>('doc:restore', file)
    expect(restored.error ?? '').toBe('')
    expect(restored.ok).toBe(true)

    expect(patches.some((patch) => isObject(patch) && 'account' in patch)).toBe(false)
    expect(settings.account.deviceId).toBe('this-computer')
    expect(settings.account.deviceName).toBe('Sound desk')
    expect(settings.recovery.retentionDays).toBe(7)
  })
})
