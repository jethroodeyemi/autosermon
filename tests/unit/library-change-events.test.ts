/**
 * What the library announces when it changes, and the export of several items.
 *
 * Each window reloads only what a `library:changed` names. Duplicate, a theme
 * deleted from under its items and every import used to name the items
 * without saying which, so each window fetched all of them again (30 MB on a
 * 3,000-song library), and a service import and a restore then sent a
 * second, bare change on top that fetched the whole library a second time.
 * These run the real library service in a temp folder and read the events.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import { builtInThemes, defaultSettings, textSlide } from '@shared/defaults'
import type { Folder, ServiceItem, Theme } from '@shared/types'

/** What the dialogs answer: the folder an open dialog picks, the file a save dialog names. */
const answers = vi.hoisted(() => ({ folder: '', file: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
  dialog: {
    showOpenDialog: async () => ({ canceled: !answers.folder, filePaths: answers.folder ? [answers.folder] : [] }),
    showSaveDialog: async () => ({ canceled: !answers.file, filePath: answers.file || undefined })
  },
  shell: {},
  nativeImage: {},
  BrowserWindow: class {}
}))
// Baked in at build time (main/version.ts); a document's manifest quotes it.
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')

const { default: library }= await import('../../src/main/services/library')
const { readDocument } = await import('../../src/main/services/formats')

type Handler = (...args: unknown[]) => unknown
interface Changed {
  type: string
  collections?: string[]
  itemIds?: string[] | null
}

const FOLDER: Folder = { id: 'songs', name: 'Songs', parentId: null }

let dir = ''
const dirs: string[] = []
const handlers = new Map<string, Handler>()
let events: Changed[] = []
let waiting: Array<(event: Changed) => void> = []
const toasts: Array<{ kind: string; text: string }> = []

const call = async <T = unknown>(key: string, ...args: unknown[]): Promise<T> => {
  const fn = handlers.get(key)
  if (!fn) throw new Error(`no handler for ${key}`)
  return (await fn(...args)) as T
}

const fresh = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'autosermon-changes-'))
  dirs.push(made)
  return made
}

const song = (id: string, name = id): ServiceItem => ({
  id,
  kind: 'song',
  name,
  color: '#e5484d',
  slides: [{ ...textSlide(`${name}\nthe first line`), id: `${id}-s0` }],
  tags: [],
  arrangement: null,
  folderId: FOLDER.id,
  themeId: null,
  createdAt: 1,
  updatedAt: 1
})

/** The other services the library calls, as a test stands them in. */
let services: Record<string, unknown> = {}

const start = async (at: string): Promise<void> => {
  handlers.clear()
  services = {}
  events = []
  waiting = []
  const settings = defaultSettings()
  await library.register({
    paths: { library: at },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => void handlers.set(key, fn),
    emit: (event: Changed) => {
      if (event.type !== 'library:changed') return
      events.push(event)
      const resolve = waiting
      waiting = []
      for (const fn of resolve) fn(event)
    },
    toast: (kind: string, text: string) => void toasts.push({ kind, text }),
    patchSettings: async () => settings,
    mainWindow: () => null,
    services
  } as unknown as ServiceContext)
}

/**
 * Resolves with the next change the library announces that names `collection`.
 * On a busy machine the launch's own write can land after the settle; it is passed over.
 */
const nextChange = (collection = 'items'): Promise<Changed> =>
  new Promise((resolve) => {
    const wait = (event: Changed): void => {
      if (event.collections?.includes(collection)) resolve(event)
      else waiting.push(wait)
    }
    waiting.push(wait)
  })
/** Past the write debounce, with room for the write itself. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 600))

const itemsHeld = async (): Promise<ServiceItem[]> =>
  ((await call<Record<string, unknown>>('library:parts', ['items'], null)).items as ServiceItem[]) ?? []

beforeEach(async () => {
  dir = fresh()
  writeFileSync(join(dir, 'folders.json'), JSON.stringify({ version: 1, savedAt: 1, records: [FOLDER] }))
  writeFileSync(join(dir, 'items.json'), JSON.stringify({ version: 3, savedAt: 1, records: [song('a'), song('b'), song('c')] }))
  await start(dir)
  // Whatever the launch itself wrote is announced before a test starts.
  await settle()
  events = []
  toasts.length = 0
  answers.folder = ''
  answers.file = ''
})

afterEach(async () => {
  await library.dispose?.()
  for (const made of dirs.splice(0)) rmSync(made, { recursive: true, force: true })
})

describe('a change names what it changed', () => {
  it('Duplicate names the copy, and the order puts it after the original', async () => {
    const changed = nextChange()
    const copy = await call<ServiceItem>('library:duplicateItem', 'b')
    const event = await changed
    expect(event.collections).toContain('items')
    expect(event.itemIds).toEqual([copy.id])

    const parts = await call<{ itemOrder: string[]; changedItems: ServiceItem[] }>('library:parts', ['items'], event.itemIds)
    expect(parts.itemOrder).toEqual(['a', 'b', copy.id, 'c'])
    expect(parts.changedItems.map((item) => item.name)).toEqual(['b copy'])
  })

  it('a theme deleted names the items that wore it', async () => {
    const theme: Theme = { ...builtInThemes()[0]!, id: 'mine', name: 'Mine', system: false }
    await call('library:saveTheme', theme)
    await call('library:saveItem', { ...song('b'), themeId: 'mine' })
    await settle()
    events = []

    const changed = nextChange()
    await call('library:deleteTheme', 'mine')
    const event = await changed
    expect(event.collections).toEqual(expect.arrayContaining(['themes', 'items']))
    expect(event.itemIds).toEqual(['b'])
    expect((await itemsHeld()).find((item) => item.id === 'b')?.themeId).toBeNull()
  })

  it('an import names the items it made, and files them in a folder', async () => {
    answers.file = join(fresh(), 'Song.asitem')
    await call('doc:export', 'item', ['a'])
    expect(existsSync(answers.file)).toBe(true)
    await settle()
    events = []

    const changed = nextChange()
    const res = await call<{ ok: boolean; created: { items: string[] } }>('doc:import', [answers.file])
    expect(res.ok).toBe(true)
    const event = await changed
    expect(event.itemIds).toEqual(res.created.items)
    await settle()
    expect(events.every((e) => e.collections !== undefined), 'no bare change').toBe(true)

    // Its folder is from another library; it is filed with the songs, not left in none.
    const made = (await itemsHeld()).find((item) => item.id === res.created.items[0])
    expect(made?.folderId).toBe(FOLDER.id)
  })

  it('an import asked into a folder makes its items there, and a song’s words make a song', async () => {
    await call('library:saveFolder', { id: 'mine', name: 'Mine', parentId: null })
    const file = join(fresh(), 'Words.txt')
    writeFileSync(file, 'marble heron wading past the drowsy pier\ncobalt thimble spinning on the dusty shelf\n\nsaffron trolley humming down the avenue\nvelvet compass turning over silver fields')
    await settle()
    events = []

    const changed = nextChange()
    const res = await call<{ ok: boolean; created: { items: string[] } }>('doc:import', [file], { folderId: 'mine' })
    expect(res.ok).toBe(true)
    expect((await changed).itemIds).toEqual(res.created.items)
    const made = (await itemsHeld()).filter((item) => res.created.items.includes(item.id))
    expect(made.length).toBeGreaterThan(0)
    for (const item of made) expect(item).toMatchObject({ folderId: 'mine', kind: 'song', kindFrom: 'words' })
  })

  it('an import into a folder the library has not got files its items by kind', async () => {
    const file = join(fresh(), 'Words.txt')
    writeFileSync(file, 'line one of talk B\n\nline two of talk B')
    const res = await call<{ ok: boolean; created: { items: string[] } }>('doc:import', [file], { folderId: 'gone' })
    expect(res.ok).toBe(true)
    const made = (await itemsHeld()).filter((item) => res.created.items.includes(item.id))
    expect(made.length).toBeGreaterThan(0)
    const folders = (await call<{ folders: Folder[] }>('library:parts', ['folders'], null)).folders
    for (const item of made) expect(folders.find((f) => f.id === item.folderId)?.name).toBe('Presentations')
  })

  it('several items saved at once are filed, stamped and announced once with every id', async () => {
    const changed = nextChange()
    const saved = await call<ServiceItem[]>('library:saveItems', [
      { ...song('a'), name: 'item one' },
      { ...song('c'), folderId: 'gone' },
      song('e')
    ])
    expect(saved.map((item) => item.id)).toEqual(['a', 'c', 'e'])
    expect(saved[0]).toMatchObject({ name: 'item one', createdAt: 1 })
    expect(saved[0]!.updatedAt).toBeGreaterThan(1)
    // A folder the library has not got: filed by kind, as one saved alone is.
    expect(saved[1]!.folderId).toBe(FOLDER.id)
    expect([...((await changed).itemIds ?? [])].sort()).toEqual(['a', 'c', 'e'])
    await settle()
    expect(events.filter((e) => e.collections?.includes('items'))).toHaveLength(1)
    expect((await itemsHeld()).map((item) => item.id)).toEqual(['a', 'b', 'c', 'e'])
  })

  it('several items with one that is not an item save none of them', async () => {
    await expect(call('library:saveItems', [{ ...song('a'), name: 'item one' }, null])).rejects.toThrow()
    expect((await itemsHeld()).find((item) => item.id === 'a')?.name).toBe('a')
  })

  it('a restore says once that the whole library changed', async () => {
    answers.file = join(fresh(), 'Backup.asbak')
    await call('doc:backup')
    // Announced, so no write of the launch is left to land among the restore's.
    await Promise.all([nextChange(), call('library:saveItem', song('d'))])
    events = []

    const res = await call<{ ok: boolean }>('doc:restore', answers.file)
    expect(res.ok).toBe(true)
    await settle()
    expect(events).toEqual([{ type: 'library:changed' }])
    expect((await itemsHeld()).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('a save after pictures came in names the media too, once', async () => {
    // Writes go one at a time: once this one is announced, no write of the launch is left to take the news.
    await Promise.all([nextChange(), call('library:saveItem', song('c', 'c again'))])
    let gained = true
    services.media = { takeGained: () => (gained ? !(gained = false) : false) }

    let changed = nextChange()
    await call('library:saveItem', song('a', 'a again'))
    expect((await changed).collections).toEqual(['items', 'media'])

    changed = nextChange()
    await call('library:saveItem', song('b', 'b again'))
    expect((await changed).collections).toEqual(['items'])
  })

  it('a theme edited reaches the browser display at once, before the write', async () => {
    let refreshed = 0
    services.server = { refreshDisplay: () => void (refreshed += 1) }
    const theme: Theme = { ...builtInThemes()[0]!, id: 'mine', name: 'Mine', system: false }
    await call('library:saveTheme', theme)
    expect(refreshed).toBe(1)
    await call('library:deleteTheme', 'mine')
    expect(refreshed).toBe(2)

    // A scripture theme is a theme like any other: the verses on the browser display are set in it.
    const verses: Theme = { ...builtInThemes()[0]!, id: 'my-verses', name: 'My verses', system: false }
    await call('library:saveTheme', verses)
    expect(refreshed).toBe(3)
    await call('library:deleteTheme', 'my-verses')
    expect(refreshed).toBe(4)
    expect(events.some((e) => e.collections?.some((name) => name === 'themes'))).toBe(false)
  })

  it('looks send every item name, none, or the ones asked for', async () => {
    type Looks = { itemNames: Record<string, string>; themes: unknown[] }
    expect(Object.keys((await call<Looks>('library:looks')).itemNames).sort()).toEqual(['a', 'b', 'c'])
    const none = await call<Looks>('library:looks', { names: false })
    expect(none.itemNames).toEqual({})
    expect(none.themes.length).toBeGreaterThan(0)
    expect((await call<Looks>('library:looks', { names: ['b', 'gone'] })).itemNames).toEqual({ b: 'b' })
  })
})

describe.skipIf(!process.env.LIBRARY_PERF)('a 3,200-song library', () => {
  it('sends a window the copy and the order after Duplicate, not every song', async () => {
    const big = fresh()
    const records = Array.from({ length: 3_200 }, (_, i) => ({
      ...song(`song-${i}`),
      slides: Array.from({ length: 12 }, (_, s) => ({ ...textSlide(`song ${i} line ${s}\nand the next line of the verse`), id: `song-${i}-s${s}` }))
    }))
    writeFileSync(join(big, 'folders.json'), JSON.stringify({ version: 1, savedAt: 1, records: [FOLDER] }))
    writeFileSync(join(big, 'items.json'), JSON.stringify({ version: 3, savedAt: 1, records }))
    await start(big)
    await settle()

    const changed = nextChange()
    await call('library:duplicateItem', 'song-1600')
    const event = await changed
    // What crossing to a window costs: Electron clones IPC payloads with the same serializer.
    const { serialize, deserialize } = await import('node:v8')
    const cost = (payload: unknown): { mb: number; ms: number } => {
      const t0 = performance.now()
      const bytes = serialize(payload)
      deserialize(bytes)
      return { mb: bytes.length / 1e6, ms: performance.now() - t0 }
    }
    const before = cost(await call('library:parts', event.collections, null))
    const now = cost(await call('library:parts', event.collections, event.itemIds))
    console.log(
      JSON.stringify({
        before: `${before.mb.toFixed(1)} MB, ${before.ms.toFixed(0)} ms to clone`,
        now: `${now.mb.toFixed(2)} MB, ${now.ms.toFixed(1)} ms to clone`
      })
    )
    expect(now.mb).toBeLessThan(before.mb / 50)
  }, 120_000)
})

describe('several items exported', () => {
  it('are written one file each into the folder picked, never over a file already there', async () => {
    await call('library:saveItem', song('d', 'b'))
    await call('library:saveItem', song('e', 'Grace'))
    await settle()
    answers.folder = fresh()
    writeFileSync(join(answers.folder, 'grace.asitem'), 'kept')

    const res = await call<{ canceled: boolean; path: string | null }>('doc:export', 'item', ['b', 'd', 'e', 'b', 'gone'])
    expect(res).toEqual({ canceled: false, path: answers.folder })
    expect(readdirSync(answers.folder).sort()).toEqual(['Grace 2.asitem', 'b 2.asitem', 'b.asitem', 'grace.asitem'].sort())

    const read = async (name: string): Promise<string | undefined> => {
      const doc = await readDocument(join(answers.folder, name))
      return doc.body.kind === 'item' ? doc.body.item.item.id : undefined
    }
    expect(await read('b.asitem')).toBe('b')
    expect(await read('b 2.asitem')).toBe('d')
    expect(await read('Grace 2.asitem')).toBe('e')
    expect(toasts.at(-1)).toEqual({ kind: 'success', text: `Exported 3 presentations to ${answers.folder}` })
  })

  it('write nothing when the folder picker is cancelled', async () => {
    const res = await call<{ canceled: boolean; path: string | null }>('doc:export', 'item', ['a', 'b'])
    expect(res).toEqual({ canceled: true, path: null })
    expect(toasts).toEqual([])
  })

  it('one alone still asks where to save it', async () => {
    const at = fresh()
    mkdirSync(join(at, 'out'))
    answers.file = join(at, 'out', 'One.asitem')
    const res = await call<{ canceled: boolean; path: string | null }>('doc:export', 'item', ['c', 'gone'])
    expect(res).toEqual({ canceled: false, path: answers.file })
    const doc = await readDocument(answers.file)
    expect(doc.body.kind === 'item' && doc.body.item.item.id).toBe('c')
  })
})
