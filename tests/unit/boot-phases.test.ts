/**
 * The window drawn before the songs are in.
 *
 * The boot waited for the whole library — every song of 3,000, about 28 MB in
 * one answer — before the header or the Bible screen was drawn. What is pinned
 * here:
 *
 *  - the shell is ready with the settings and the small parts of the library,
 *    before any song has come, and nothing reads the whole library;
 *  - the songs come in pieces, in the library's order, and the first song of
 *    the running order is opened, past a heading;
 *  - a refresh of the items asked for meanwhile waits for them rather than
 *    reading every song again, and a change heard meanwhile is read after;
 *  - a song put up meanwhile goes up once it is in.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MainEvent, Playlist, ServiceItem, Settings } from '../../src/shared/types'
import { useStore } from '../../src/renderer/src/store'

const item = (id: string): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    color: '#fff',
    slides: [{ id: `${id}-0`, kind: 'text', layers: [] }],
    tags: [],
    createdAt: 1,
    updatedAt: 1
  }) as unknown as ServiceItem

const settings = (): Settings =>
  ({
    ui: { thumbWidth: 200, view: 'grid', theme: 'dark' },
    bible: { defaultTranslation: 'KJV', searchMode: 'offline', updateHistory: true, lastChapter: 'John 3' },
    transcription: { mode: 'local' },
    hotkeys: {}
  }) as unknown as Settings

/** A promise and the means to settle it. */
const later = (): { promise: Promise<void>; release: () => void } => {
  let release: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('the boot, in two steps', () => {
  let library: ServiceItem[]
  let playlists: Playlist[]
  let calls: Array<[string, unknown[]]>
  /** Held until released: the songs on their way. */
  let pieces: ReturnType<typeof later>

  const answer = (key: string, args: unknown[]): unknown => {
    switch (key) {
      case 'settings:get':
        return settings()
      case 'library:parts': {
        const [collections, ids] = args as [string[], string[] | null | undefined]
        const out: Record<string, unknown> = {}
        if (collections.includes('items')) {
          if (ids) {
            const want = new Set(ids)
            out.itemOrder = library.map((i) => i.id)
            out.changedItems = structuredClone(library.filter((i) => want.has(i.id)))
          } else {
            out.items = structuredClone(library)
          }
        }
        if (collections.includes('playlists')) out.playlists = structuredClone(playlists)
        if (collections.includes('folders')) Object.assign(out, { folders: [], themes: [], templates: [], schedules: [], layouts: [] })
        if (collections.includes('media')) Object.assign(out, { media: [], mediaFolders: [] })
        if (collections.includes('trash') || collections.includes('items')) out.deleted = []
        // A request for some of the songs waits for the test to let them come.
        return ids && ids.length > 0 ? pieces.promise.then(() => out) : out
      }
      case 'program:displays':
      case 'bible:parseRef':
      case 'ai:providers':
        return []
      case 'program:state':
        return useStore.getState().program
      case 'timer:state':
        return useStore.getState().timer
      case 'server:status':
        return useStore.getState().server
      case 'account:state':
        return useStore.getState().account
      case 'app:resume':
        return { again: false, session: null, requests: [] }
      case 'ai:reach':
        return { ok: null, message: null, at: 0 }
      default:
        return null
    }
  }

  beforeEach(() => {
    library = Array.from({ length: 600 }, (_, i) => item(`i${i}`))
    // A heading at the top of the running order: the song under it is the one opened.
    playlists = [{ id: 'p', name: 'Sunday', itemIds: ['heading', 'i7', 'i3'] } as Playlist]
    calls = []
    pieces = later()
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: new Proxy(
        {},
        {
          get:
            (_target, key: string) =>
            async (...args: unknown[]) => {
              calls.push([key, args])
              return answer(key, args)
            }
        }
      )
    }
    useStore.setState({
      shellReady: false,
      ready: false,
      bootError: null,
      items: [],
      playlists: [],
      activePlaylistId: null,
      activeItemId: null,
      activeEntry: null
    })
  })

  afterEach(() => {
    pieces.release()
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('draws the window before the songs, then takes them in pieces, in order', async () => {
    const booting = useStore.getState().boot()
    await expect.poll(() => useStore.getState().shellReady).toBe(true)
    let st = useStore.getState()
    expect(st.ready).toBe(false)
    expect(st.items).toEqual([])
    expect(st.playlists.map((p) => p.id)).toEqual(['p'])
    expect(st.activePlaylistId).toBe('p')

    // Asked for in pieces once the window has been drawn; none of it is the whole library.
    await expect.poll(() => calls.filter(([key, args]) => key === 'library:parts' && (args[1] as string[] | undefined)?.length).length).toBe(3)
    expect(calls.some(([key]) => key === 'library:snapshot')).toBe(false)
    const asked = calls.filter(([key, args]) => key === 'library:parts' && (args[1] as string[] | undefined)?.length).flatMap(([, args]) => args[1] as string[])
    expect(asked).toEqual(library.map((i) => i.id))

    pieces.release()
    await booting
    st = useStore.getState()
    expect(st.ready).toBe(true)
    expect(st.bootError).toBeNull()
    expect(st.items.map((i) => i.id)).toEqual(library.map((i) => i.id))
    expect(st.activeItemId).toBe('i7')
    expect(st.activeEntry).toBe(1)
  })

  it('holds a refresh of the items until they are in, and reads a change heard meanwhile after', async () => {
    const booting = useStore.getState().boot()
    await expect.poll(() => useStore.getState().shellReady).toBe(true)

    // A song saved elsewhere while the library is on its way.
    library[5] = { ...library[5]!, name: 'Renamed' }
    useStore.getState().handleEvent({ type: 'library:changed', collections: ['items'], itemIds: ['i5'] } satisfies MainEvent)
    const refreshing = useStore.getState().refreshLibrary(['items'], ['i5'])
    await settle()
    const named = (): number => calls.filter(([key, args]) => key === 'library:parts' && (args[1] as string[] | undefined)?.[0] === 'i5' && (args[1] as string[]).length === 1).length
    expect(named()).toBe(0)

    pieces.release()
    await booting
    await refreshing
    await settle()
    expect(calls.some(([key]) => key === 'library:snapshot')).toBe(false)
    expect(named()).toBeGreaterThan(0)
    const st = useStore.getState()
    expect(st.items.find((i) => i.id === 'i5')?.name).toBe('Renamed')
    expect(st.items).toHaveLength(600)
  })

  it('puts up a song asked for meanwhile once it is in', async () => {
    const booting = useStore.getState().boot()
    await expect.poll(() => useStore.getState().shellReady).toBe(true)
    const live = useStore.getState().goLiveSlide('i42', 0)
    await settle()
    expect(calls.some(([key]) => key === 'program:show')).toBe(false)

    pieces.release()
    await booting
    await live
    const shown = calls.find(([key]) => key === 'program:show')
    expect((shown?.[1][0] as { itemId?: string } | undefined)?.itemId).toBe('i42')
    expect(useStore.getState().activeItemId).toBe('i42')
  })
})
