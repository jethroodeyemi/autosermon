/**
 * Items saved by journal.
 *
 * Every item save used to stringify and rewrite all of items.json on the
 * main thread: 30 MB and 150 ms for a one-word edit on a 3,000-song library.
 * A save now appends what changed to items.journal, each line on the disk
 * before the save is done, and items.json is written whole now and then and
 * on quit (library.ts writeItems). These run the real library service in a
 * temp folder, and read back what a crash at each point leaves on the disk:
 * nothing saved may be lost, nothing deleted may come back, and a file an
 * older AutoSermon wrote over the journal is never undone by it.
 *
 * LIBRARY_PERF=1 also times a 3,200-song library both ways.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings, textSlide } from '@shared/defaults'
import type { Folder, ServiceItem } from '@shared/types'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
  dialog: {},
  shell: {},
  nativeImage: {},
  BrowserWindow: class {}
}))

const { default: library, replayItems } = await import('../../src/main/services/library')
const { readJournal, writeJsonAtomic } = await import('../../src/main/services/formats')

type Handler = (...args: unknown[]) => unknown
interface Changed {
  type: string
  collections?: string[]
  itemIds?: string[] | null
}

const ITEMS_VERSION = 3
const SAVED_AT = 1_700_000_000_000

let dir = ''
const dirs: string[] = []
const handlers = new Map<string, Handler>()
let waiting: Array<(event: Changed) => void> = []

const call = async <T = unknown>(key: string, ...args: unknown[]): Promise<T> => {
  const fn = handlers.get(key)
  if (!fn) throw new Error(`no handler for ${key}`)
  return (await fn(...args)) as T
}

/** Opens the library in `at`; opening another closes the one before, as relaunching does. */
const start = async (at: string): Promise<void> => {
  handlers.clear()
  waiting = []
  const settings = defaultSettings()
  await library.register({
    paths: { library: at },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => void handlers.set(key, fn),
    emit: (event: Changed) => {
      if (event.type !== 'library:changed' || !event.collections?.includes('items')) return
      const resolve = waiting
      waiting = []
      for (const fn of resolve) fn(event)
    },
    toast: () => undefined,
    patchSettings: async () => settings,
    services: {}
  } as unknown as ServiceContext)
}

/** Resolves once the next write of items has landed. */
const itemsWritten = (): Promise<Changed> => new Promise((resolve) => waiting.push(resolve))

const items = async (): Promise<ServiceItem[]> => ((await call<Record<string, unknown>>('library:parts', ['items'], null)).items as ServiceItem[]) ?? []

const FOLDER: Folder = { id: 'songs', name: 'Songs', parentId: null }

const song = (id: string, lines = 1): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#e5484d',
  slides: Array.from({ length: lines }, (_, i) => ({ ...textSlide(`${id} line ${i + 1}\nand the next line of the verse`), id: `${id}-s${i}` })),
  tags: [],
  arrangement: null,
  folderId: FOLDER.id,
  themeId: null,
  createdAt: 1,
  updatedAt: 1
})

/** A library as 1.0.7 left it: items.json and folders.json, no journal. */
const seed = (at: string, records: ServiceItem[], savedAt = SAVED_AT): void => {
  writeFileSync(join(at, 'folders.json'), JSON.stringify({ version: 1, savedAt, records: [FOLDER] }))
  writeFileSync(join(at, 'items.json'), JSON.stringify({ version: ITEMS_VERSION, savedAt, records }))
}

const fresh = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'autosermon-journal-'))
  dirs.push(made)
  return made
}

/** What a crash leaves: the folder as it is now, opened by a new launch while the old one never closed. */
const crashCopy = (): string => {
  const copy = fresh()
  cpSync(dir, copy, { recursive: true })
  return copy
}

const fileOf = (at: string): { savedAt: number; absorbed?: number; version: number; records: ServiceItem[] } =>
  JSON.parse(readFileSync(join(at, 'items.json'), 'utf8'))
const journalOf = (at: string): string => join(at, 'items.journal')

beforeEach(async () => {
  dir = fresh()
  seed(dir, [song('a'), song('b'), song('c')])
  await start(dir)
})

afterEach(async () => {
  await library.dispose?.()
  for (const made of dirs.splice(0)) rmSync(made, { recursive: true, force: true })
})

describe('an item saved', () => {
  it('is journaled, leaving items.json as it was', async () => {
    const before = readFileSync(join(dir, 'items.json'), 'utf8')
    const landed = itemsWritten()
    await call('library:saveItem', { ...song('b'), name: 'B renamed' })
    expect((await landed).itemIds).toEqual(['b'])

    expect(readFileSync(join(dir, 'items.json'), 'utf8'), 'items.json untouched').toBe(before)
    const read = await readJournal(journalOf(dir))
    expect(read?.base).toBe(SAVED_AT)
    expect(read?.whole).toBe(true)
    expect(read?.entries).toHaveLength(1)
    const [entry] = read!.entries as Array<{ put: ServiceItem[]; order?: string[] }>
    expect(entry.put.map((item) => item.name)).toEqual(['B renamed'])
    // The same ids in the same order: no need to write them.
    expect(entry.order).toBeUndefined()
  })

  it('survives a crash, with the order of items added and deleted', async () => {
    let landed = itemsWritten()
    await call('library:saveItem', { ...song('a'), name: 'A renamed' })
    await landed
    landed = itemsWritten()
    await call('library:saveItem', song('d'))
    await landed
    landed = itemsWritten()
    await call('library:deleteItem', 'b')
    await landed
    const live = await items()

    const copy = crashCopy()
    await start(copy)
    const back = await items()
    expect(back.map((item) => item.id)).toEqual(['a', 'c', 'd'])
    expect(back[0].name).toBe('A renamed')
    expect(back, 'every field as it was before the crash').toEqual(live)
  })

  it('brings a deleted item back from Recovery in a crash after the restore', async () => {
    let landed = itemsWritten()
    await call('library:deleteItem', 'a')
    await landed
    landed = itemsWritten()
    await call('library:restoreItem', 'a')
    await landed

    await start(crashCopy())
    expect((await items()).map((item) => item.id)).toEqual(['b', 'c', 'a'])
  })

  it('is written into items.json on quit, which 1.0.7 reads alone', async () => {
    const landed = itemsWritten()
    await call('library:saveItem', { ...song('c'), name: 'C renamed' })
    await call('library:saveItem', song('e'))
    await landed
    expect(existsSync(journalOf(dir))).toBe(true)

    await library.dispose?.()
    expect(existsSync(journalOf(dir)), 'taken in').toBe(false)
    const file = fileOf(dir)
    expect(file.version).toBe(ITEMS_VERSION)
    expect(file.savedAt).toBeGreaterThan(SAVED_AT)
    expect(file.absorbed).toBe(SAVED_AT)
    expect(file.records.map((item) => [item.id, item.name])).toEqual([
      ['a', 'a'],
      ['b', 'b'],
      ['c', 'C renamed'],
      ['e', 'e']
    ])

    // And the next launch journals after the file it wrote.
    await start(dir)
    const next = itemsWritten()
    await call('library:saveItem', { ...song('a'), name: 'A again' })
    await next
    expect((await readJournal(journalOf(dir)))?.base).toBe(file.savedAt)
  })

  it('writes items.json whole for a save of hundreds of items at once', async () => {
    let landed = itemsWritten()
    await call('library:saveItem', { ...song('a'), name: 'A renamed' })
    await landed
    landed = itemsWritten()
    // An import's worth, in one write.
    for (let i = 0; i < 250; i += 1) await call('library:saveItem', song(`new-${i}`))
    await landed
    const file = fileOf(dir)
    expect(file.records).toHaveLength(253)
    expect(file.records[0].name).toBe('A renamed')
    expect(file.absorbed).toBe(SAVED_AT)
    expect(existsSync(journalOf(dir)), 'taken in').toBe(false)
  })
})

describe('a journal on the disk at launch', () => {
  it('ending in a save cut off is replayed up to it, and the next save writes items.json whole first', async () => {
    const landed = itemsWritten()
    await call('library:saveItem', { ...song('a'), name: 'A renamed' })
    await landed
    const copy = crashCopy()
    // The power went mid-line.
    appendFileSync(journalOf(copy), '{"at":1,"put":[{"id":"b","name":"half')

    await start(copy)
    expect((await items()).map((item) => item.name)).toEqual(['A renamed', 'b', 'c'])
    const next = itemsWritten()
    await call('library:saveItem', { ...song('c'), name: 'C renamed' })
    await next
    expect(fileOf(copy).records.map((item) => item.name)).toEqual(['A renamed', 'b', 'C renamed'])
    expect(existsSync(journalOf(copy)), 'nothing written after the cut-off line').toBe(false)
  })

  it('following a file 1.0.7 wrote since is set aside, not replayed over it', async () => {
    const landed = itemsWritten()
    await call('library:deleteItem', 'c')
    await landed
    const copy = crashCopy()
    // 1.0.7 opened the library, never saw the journal, and saved its own items.json.
    seed(copy, [song('a'), song('b'), song('c'), song('x')], SAVED_AT + 5_000)

    await start(copy)
    expect((await items()).map((item) => item.id)).toEqual(['a', 'b', 'c', 'x'])
    expect(existsSync(journalOf(copy))).toBe(false)
    expect(readdirSync(copy).some((name) => name.startsWith('items.journal.stale-')), 'kept aside').toBe(true)
  })

  it('that items.json already took in is removed, not replayed a second time', async () => {
    const landed = itemsWritten()
    await call('library:deleteItem', 'c')
    await landed
    const copy = crashCopy()
    // Written whole since, with c back and d added, and the crash came before the journal went.
    writeFileSync(
      join(copy, 'items.json'),
      JSON.stringify({ version: ITEMS_VERSION, savedAt: SAVED_AT + 9, absorbed: SAVED_AT, records: [song('a'), song('b'), song('c'), song('d')] })
    )

    await start(copy)
    // Its order, [a, b], would have deleted c and d again.
    expect((await items()).map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(existsSync(journalOf(copy))).toBe(false)
    expect(readdirSync(copy).some((name) => name.startsWith('items.journal'))).toBe(false)
  })

  it('whose header is damaged is set aside, and the library opens from items.json', async () => {
    const copy = crashCopy()
    writeFileSync(journalOf(copy), 'garbage\n{"put":[]}\n')
    await start(copy)
    expect((await items()).map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(readdirSync(copy).some((name) => name.startsWith('items.journal.stale-'))).toBe(true)
  })
})

describe('replaying a journal', () => {
  it('puts items by id, adds new ones at the end and takes an order as given', () => {
    const records = [song('a'), song('b'), song('c')]
    const out = replayItems(records, [
      { put: [{ ...song('b'), name: 'B2' }] },
      { put: [song('d')], order: ['a', 'b', 'c', 'd'] },
      { order: ['d', 'a', 'c'] },
      { put: [{ ...song('a'), name: 'A2' }] }
    ])
    expect(out.map((item) => [item.id, item.name])).toEqual([
      ['d', 'd'],
      ['a', 'A2'],
      ['c', 'c']
    ])
    // Unchanged items are the very records read.
    expect(out[2]).toBe(records[2])
  })

  it('skips what it cannot read', () => {
    const out = replayItems([song('a')], [{ put: [{ nope: true }, 5] }, { order: ['a', 7, 'missing', 'a'] }])
    expect(out.map((item) => item.id)).toEqual(['a'])
  })
})

describe('a collection written a slice at a time', () => {
  it('reads back as the one JSON.stringify would have written', async () => {
    const { writeRecordsAtomic } = await import('../../src/main/services/formats')
    const at = join(fresh(), 'items.json')
    // Past a slice several times over, with text that is more than one byte a character.
    const records = Array.from({ length: 400 }, (_, i) => ({ ...song(`s${i}`, 6), name: `Hosanna “${i}” — 主啊` }))
    await writeRecordsAtomic(at, { version: 3, savedAt: 5, removed: ['x'] }, [...records, undefined])
    expect(JSON.parse(readFileSync(at, 'utf8'))).toEqual(JSON.parse(JSON.stringify({ version: 3, savedAt: 5, removed: ['x'], records: [...records, undefined] })))
    expect(statSync(at).size).toBeGreaterThan(1_500_000)
    expect(existsSync(`${at}.tmp`)).toBe(false)

    await writeRecordsAtomic(at, {}, [])
    expect(JSON.parse(readFileSync(at, 'utf8'))).toEqual({ records: [] })
  })
})

/* ------------------------------------------------------------- timings */

/** The longest the main thread went without a turn of the event loop while `run` ran. */
const longestStall = async <T,>(run: () => Promise<T>): Promise<{ result: T; ms: number; stall: number }> => {
  let last = performance.now()
  let stall = 0
  let running = true
  const tick = (): void => {
    const now = performance.now()
    stall = Math.max(stall, now - last)
    last = now
    if (running) setImmediate(tick)
  }
  setImmediate(tick)
  const t0 = performance.now()
  const result = await run()
  const ms = performance.now() - t0
  running = false
  // One more turn, so a stall at the very end is counted.
  await new Promise((resolve) => setImmediate(resolve))
  return { result, ms, stall }
}

describe.skipIf(!process.env.LIBRARY_PERF)('a 3,200-song library', () => {
  it('saves one song in a few milliseconds of the main thread, not a 30 MB rewrite', async () => {
    const SONGS = 3_200
    const records = Array.from({ length: SONGS }, (_, i) => song(`song-${i}`, 12))
    const big = fresh()
    seed(big, records)
    const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`
    const fileBytes = statSync(join(big, 'items.json')).size

    // The way every save went before.
    const t0 = performance.now()
    const bytes = JSON.stringify({ version: ITEMS_VERSION, savedAt: SAVED_AT, records }).length
    const stringify = performance.now() - t0
    const old = await longestStall(() => writeJsonAtomic(join(fresh(), 'items.json'), { version: ITEMS_VERSION, savedAt: SAVED_AT, records }))

    const opened = await longestStall(() => start(big))
    const edited = { ...records[1_600], name: 'Renamed' }
    const saves: Array<{ ms: number; stall: number }> = []
    for (let i = 0; i < 5; i += 1) {
      const landed = itemsWritten()
      const timed = await longestStall(async () => {
        await call('library:saveItem', { ...edited, name: `Renamed ${i}` })
        return landed
      })
      saves.push({ ms: timed.ms, stall: timed.stall })
    }
    const journalBytes = statSync(journalOf(big)).size

    // A crash now: the next launch replays the journal on top of the 30 MB file.
    const copy = fresh()
    cpSync(big, copy, { recursive: true })
    const quit = await longestStall(async () => library.dispose?.())
    const relaunch = await longestStall(() => start(copy))
    expect((await items()).find((item) => item.id === edited.id)?.name).toBe('Renamed 4')

    const report = {
      library: `${SONGS} songs x 12 slides, items.json ${megabytes(fileBytes)}`,
      before: `stringify ${stringify.toFixed(0)} ms; stringify and write ${old.ms.toFixed(0)} ms, main thread held ${old.stall.toFixed(0)} ms; ${megabytes(bytes)} written per save`,
      launch: `${opened.ms.toFixed(0)} ms (main thread held ${opened.stall.toFixed(0)} ms)`,
      save: saves.map((s) => `${s.ms.toFixed(0)} ms incl. 200 ms debounce, held ${s.stall.toFixed(1)} ms`),
      journal: `${journalBytes} bytes after ${saves.length} saves`,
      quit: `items.json written whole in ${quit.ms.toFixed(0)} ms, main thread held at most ${quit.stall.toFixed(0)} ms`,
      crashRelaunch: `${relaunch.ms.toFixed(0)} ms with the journal replayed (held ${relaunch.stall.toFixed(0)} ms)`
    }
    console.log(JSON.stringify(report, null, 2))

    for (const s of saves) expect(s.stall).toBeLessThan(old.stall / 4)
    expect(journalBytes).toBeLessThan(fileBytes / 100)
    expect(quit.stall).toBeLessThan(old.stall / 2)
  }, 120_000)
})
