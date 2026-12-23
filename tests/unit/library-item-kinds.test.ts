/**
 * What the library makes of an item's words when it is saved or imported.
 *
 * There is no type to choose (22 Dec 2026): each save reads the words again
 * (shared/lyrics.ts) and keeps the answer, which is what Auto goes by. These
 * run the real library service in a temp folder.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings, textSlide } from '@shared/defaults'
import type { Folder, ServiceItem } from '@shared/types'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false },
  dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
  shell: {},
  nativeImage: {},
  BrowserWindow: class {}
}))
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')

const { default: library } = await import('../../src/main/services/library')

type Handler = (...args: unknown[]) => unknown
const handlers = new Map<string, Handler>()
const call = async <T = unknown>(key: string, ...args: unknown[]): Promise<T> => {
  const fn = handlers.get(key)
  if (!fn) throw new Error(`no handler for ${key}`)
  return (await fn(...args)) as T
}

const FOLDERS: Folder[] = [
  { id: 'songs', name: 'Songs', parentId: null },
  { id: 'talks', name: 'Presentations', parentId: null }
]
const LYRICS = ['marble heron wading past the drowsy pier\ncobalt thimble spinning on the dusty shelf', 'saffron trolley humming down the avenue\nvelvet compass turning over silver fields']
const TALK = ['A foundation is chosen long before the storm arrives. The builder digs down to the rock first.', 'Storms test every house in the same way. What stands was joined to something that does not move.']
const SHORT = ['marble heron wading\ncobalt thimble spinning']

const item = (id: string, texts: string[], over: Partial<ServiceItem> = {}): ServiceItem => ({
  id,
  kind: 'presentation',
  name: id,
  color: '#8b9cf5',
  slides: texts.map((text, i) => ({ ...textSlide(text), id: `${id}-${i}` })),
  tags: [],
  arrangement: null,
  folderId: 'talks',
  themeId: null,
  createdAt: 1,
  updatedAt: 1,
  ...over
})

let dir = ''

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-kinds-'))
  writeFileSync(join(dir, 'folders.json'), JSON.stringify({ version: 1, savedAt: 1, records: FOLDERS }))
  writeFileSync(join(dir, 'items.json'), JSON.stringify({ version: 3, savedAt: 1, records: [item('known', TALK, { kind: 'song', folderId: 'songs' })] }))
  handlers.clear()
  const settings = defaultSettings()
  await library.register({
    paths: { library: dir },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => void handlers.set(key, fn),
    emit: () => undefined,
    toast: () => undefined,
    patchSettings: async () => settings,
    mainWindow: () => null,
    services: {}
  } as unknown as ServiceContext)
})

afterEach(async () => {
  await library.dispose?.()
  rmSync(dir, { recursive: true, force: true })
})

const save = (it: ServiceItem): Promise<ServiceItem> => call<ServiceItem>('library:saveItem', it)

describe('an item saved', () => {
  it('is told from its words, and told again when they change', async () => {
    const typed = await save(item('one', LYRICS))
    expect(typed).toMatchObject({ kind: 'song', kindFrom: 'words' })
    const rewritten = await save({ ...typed, slides: item('one', TALK).slides })
    expect(rewritten.kind).toBe('presentation')
    expect(rewritten).not.toHaveProperty('kindFrom')
  })

  it('stays a song where it was known to be one before', async () => {
    const known = (await call<{ items: ServiceItem[] }>('library:parts', ['items'], null)).items.find((x) => x.id === 'known') as ServiceItem
    const saved = await save({ ...known, name: 'Renamed' })
    expect(saved.kind).toBe('song')
    expect(saved).not.toHaveProperty('kindFrom')
  })

  it('with no folder, goes where its words say', async () => {
    expect((await save(item('lyrics', LYRICS, { folderId: null }))).folderId).toBe('songs')
    expect((await save(item('talk', TALK, { folderId: null }))).folderId).toBe('talks')
  })

  it('with others, is told the same way, and moved to the songs a short chorus is one', async () => {
    const [chorus, talk] = await call<ServiceItem[]>('library:saveItems', [item('chorus', SHORT), item('talk', TALK)])
    expect([chorus.kind, talk.kind]).toEqual(['presentation', 'presentation'])
    const [moved, talkToo] = await call<ServiceItem[]>('library:saveItems', [
      { ...chorus, folderId: 'songs' },
      { ...talk, folderId: 'songs' }
    ])
    expect(moved).toMatchObject({ kind: 'song', kindFrom: 'words' })
    // Filed with the songs, a talk of long sentences is still a talk.
    expect(talkToo.kind).toBe('presentation')
  })
})

describe('text files', () => {
  const file = (name: string, texts: string[]): string => {
    const path = join(dir, name)
    writeFileSync(path, texts.join('\n\n'))
    return path
  }

  it('are lyrics when most of them are', async () => {
    const [lyrics, talk, more] = [file('a.txt', LYRICS), file('b.txt', TALK), file('c.txt', LYRICS)]
    expect(await call('doc:textIsLyrics', [lyrics])).toBe(true)
    expect(await call('doc:textIsLyrics', [talk])).toBe(false)
    expect(await call('doc:textIsLyrics', [lyrics, talk, more])).toBe(true)
    expect(await call('doc:textIsLyrics', [lyrics, talk])).toBe(false)
    expect(await call('doc:textIsLyrics', [join(dir, 'slides.pptx')]), 'only text is read').toBe(false)
  })

  it('come in as what their words are', async () => {
    const res = await call<{ ok: boolean; created: { items: string[] } }>('doc:import', [file('d.txt', LYRICS), file('e.txt', TALK)])
    expect(res.ok).toBe(true)
    const made = (await call<{ items: ServiceItem[] }>('library:parts', ['items'], null)).items.filter((x) => res.created.items.includes(x.id))
    expect(made.map((x) => [x.name, x.kind, x.folderId]).sort()).toEqual([
      ['d', 'song', 'songs'],
      ['e', 'presentation', 'talks']
    ])
  })
})
