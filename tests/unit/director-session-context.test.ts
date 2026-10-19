/**
 * What a session follows: what it names, and with Follow songs outside the
 * session on, the rest of the service's songs too.
 *
 * Reported from the desk (18 Oct): something was said and a slide went up in
 * a part of the service it had nothing to do with. A session now follows only
 * the playlist and presentation it names unless the church turns the setting
 * on (Settings → Bible & AI → General), and the setting is off by default.
 *
 * Driven through the director module itself, as director-library-change does,
 * with a library, a program, a timer and the settings standing in for the
 * real ones. The lyrics are made-up phrases.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type {
  DirectorState,
  MainEvent,
  Playlist,
  ProgramContent,
  Schedule,
  ServiceItem,
  Session,
  Settings,
  Slide,
  TranscriptLine
} from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'

const taps = vi.hoisted(() => new Set<(event: MainEvent) => void>())
vi.mock('../../src/main/ipc', () => ({
  onMainEvent: (listener: (event: MainEvent) => void) => {
    taps.add(listener)
    return () => void taps.delete(listener)
  }
}))

const textSlide = (id: string, text: string): Slide =>
  ({ id, layers: [{ id: `${id}-t`, kind: 'text', text }] }) as unknown as Slide

const item = (id: string, kind: ServiceItem['kind'], lines: string[]): ServiceItem =>
  ({
    id,
    kind,
    name: `Item ${id}`,
    slides: lines.map((text, i) => textSlide(`${id}-${i}`, text)),
    arrangement: null
  }) as unknown as ServiceItem

const A = [
  'marble heron wading past the drowsy lantern pier',
  'cobalt thimble spinning on the dusty attic shelf',
  'saffron trolley humming down the misty avenue'
]
const B = [
  'woollen glider drifting over chalky harvest dunes',
  'pewter kettle whistling near the crooked garden gate'
]
const DECK = ['welcome to the autumn picnic notices', 'the youth bake sale meets in the copper hall']

const session = (id: string, name: string, kind: Session['kind'], over: Partial<Session> = {}): Session =>
  ({ id, name, kind, duration: 1800, triggered: false, ...over }) as Session

/**
 * Praise names the worship list; the thanksgiving and the sermon name none;
 * the announcements name the notices deck.
 */
const sheet = (over: Partial<Record<'praise' | 'thanks' | 'word' | 'notices', Partial<Session>>> = {}): Session[] => [
  session('s-praise', 'Praise & Worship', 'praise', { playlistId: 'worship', ...over.praise }),
  session('s-thanks', 'Thanksgiving', 'thanksgiving', over.thanks),
  session('s-word', 'Sermon', 'word', over.word),
  session('s-notices', 'Announcements', 'welcome', { presentationId: 'deck', ...over.notices })
]

const rig = (options: { outside?: boolean; sessions?: Session[] } = {}) => {
  const settings: Settings = defaultSettings()
  if (options.outside !== undefined) settings.bible.general.followOutsideSession = options.outside
  const listeners = new Set<(next: Settings) => void>()
  const library = {
    items: [item('a', 'song', A), item('b', 'song', B), item('deck', 'presentation', DECK)],
    playlists: [
      { id: 'worship', name: 'Worship', itemIds: ['a'] } as Playlist,
      { id: 'thanks', name: 'Thanks', itemIds: ['b'] } as Playlist
    ],
    schedules: [
      { id: 'sched', name: 'Sunday', sessions: options.sessions ?? sheet(), createdAt: 0, updatedAt: 0 } as unknown as Schedule
    ]
  }
  let content: ProgramContent | null = null
  const shown: ProgramContent[] = []
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    settings: () => settings,
    onSettingsChanged: (listener: (next: Settings) => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    emit: () => undefined,
    toast: () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    services: {
      library: {
        snapshot: async () => ({
          items: [...library.items],
          playlists: [...library.playlists],
          schedules: [...library.schedules]
        }),
        getItem: (id: string) => library.items.find((i) => i.id === id)
      },
      program: {
        state: () => ({ content }),
        show: (next: ProgramContent) => {
          content = next
          shown.push(next)
          return true
        },
        releaseHold: () => undefined,
        clearSlide: () => {
          content = null
        }
      },
      timer: { scheduleId: () => 'sched', startSession: () => undefined }
    }
  } as unknown as ServiceContext

  /** The switch in Settings → Bible & AI → General, as settings:patch announces it. */
  const setOutside = (on: boolean): void => {
    settings.bible.general.followOutsideSession = on
    for (const listener of listeners) listener(settings)
  }
  const savePlaylist = (playlist: Playlist): void => {
    library.playlists = library.playlists.map((old) => (old.id === playlist.id ? playlist : old))
    for (const tap of taps) tap({ type: 'library:changed', collections: ['playlists'] })
  }
  /** The Timer saving the order of service, with one session changed. */
  const saveSession = (id: string, patch: Partial<Session>): void => {
    const [schedule] = library.schedules
    library.schedules = [{ ...schedule, sessions: schedule.sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)) }]
    for (const tap of taps) tap({ type: 'library:changed', collections: ['schedules'] })
  }
  return { ctx, library, handlers, shown, setOutside, savePlaylist, saveSession }
}
type Rig = ReturnType<typeof rig>

let director: ServiceModule
let lineNo = 0
const said = (text: string): TranscriptLine => ({ id: `l${++lineNo}`, t: lineNo * 5, text, final: true })

const open = async (r: Rig): Promise<void> => {
  vi.resetModules()
  director = (await import('../../src/main/services/director')).default
  await director.register(r.ctx)
  await director.ready?.()
}

/** A running service on the Sunday sheet, `playlist` chosen for it as the assistant's start_service does. */
const running = async (r: Rig, playlist: string | null = null): Promise<DirectorState> => {
  await open(r)
  await r.handlers.get('director:use')!('sched', playlist)
  return (await r.handlers.get('director:start')!()) as DirectorState
}

const goTo = async (r: Rig, index: number): Promise<DirectorState> =>
  (await r.handlers.get('director:goToSegment')!(index)) as DirectorState

/** Sings lines a few seconds apart, as a choir does. */
const sing = async (r: Rig, ...lines: string[]): Promise<void> => {
  for (const text of lines) {
    await vi.advanceTimersByTimeAsync(4000)
    r.ctx.services.director!.onLine(said(text))
  }
}

const state = async (r: Rig): Promise<DirectorState> => (await r.handlers.get('director:state')!()) as DirectorState

/** The songs that went up, as item:slide. */
const songsUp = (r: Rig): string[] =>
  r.shown.flatMap((c) => (c.type === 'slide' && c.itemId !== 'deck' ? [`${c.itemId}:${c.slideIndex}`] : []))

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 9, 18, 9, 0, 0))
})

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

const make = (options: Parameters<typeof rig>[0] = {}): Rig => rig(options)

describe('a session follows what it names (Follow songs outside the session off)', () => {
  it('is off for a settings file that never said', () => {
    expect(defaultSettings().bible.general.followOutsideSession).toBe(false)
  })

  it('follows the songs of the playlist the session names', async () => {
    const r = make()
    await running(r)
    await goTo(r, 0)
    await sing(r, A[0], A[0], A[1])
    expect(songsUp(r).at(-1)).toBe('a:1')
    expect((await state(r)).songId).toBe('a')
  })

  it('puts no song up in a session that names no playlist, though another session sings it', async () => {
    const r = make()
    await running(r)
    expect((await goTo(r, 1)).segmentName).toBe('Thanksgiving')
    await sing(r, A[0], A[0], A[1], A[1], A[2])
    expect(songsUp(r)).toEqual([])
    expect((await state(r)).songId).toBeNull()
  })

  it('does not reach for a playlist chosen for the whole service', async () => {
    const r = make({ sessions: sheet({ praise: { playlistId: null } }) })
    const ready = await running(r, 'worship')
    // Chosen, and reported as the service's list, but no session names it.
    expect(ready.playlistId).toBe('worship')
    expect(ready.songCount).toBe(0)
    await goTo(r, 0)
    await sing(r, A[0], A[0], A[1], A[1])
    expect(songsUp(r)).toEqual([])
  })

  it('counts the songs of every list the sessions name, not the service list', async () => {
    const r = make({ sessions: sheet({ thanks: { playlistId: 'thanks' } }) })
    expect((await running(r)).songCount).toBe(2)
  })

  it('follows a song added to the attached playlist mid-session', async () => {
    const r = make()
    await running(r)
    await goTo(r, 0)
    expect((await state(r)).songCount).toBe(1)
    await sing(r, A[0], A[0], A[1])
    r.savePlaylist({ id: 'worship', name: 'Worship', itemIds: ['a', 'b'] } as Playlist)
    await vi.advanceTimersByTimeAsync(1000)
    const now = await state(r)
    expect(now.songCount).toBe(2)
    // Adding a song says nothing about where the choir is.
    expect(now.songId).toBe('a')
    expect(now.slideIndex).toBe(1)
    await sing(r, B[0], B[0], B[1], B[1])
    expect(songsUp(r).at(-1)).toBe('b:1')
  })

  it('follows a playlist named on the session mid-service, staying in the part it is in', async () => {
    const r = make()
    await running(r)
    await goTo(r, 1)
    await sing(r, B[0], B[0], B[1])
    expect(songsUp(r)).toEqual([])

    r.saveSession('s-thanks', { playlistId: 'thanks' })
    await vi.advanceTimersByTimeAsync(1000)
    const now = await state(r)
    expect(now.segmentName).toBe('Thanksgiving')
    expect(now.songCount).toBe(2)
    await sing(r, B[0], B[0], B[1], B[1])
    expect(songsUp(r).at(-1)).toBe('b:1')
  })

  it('stops following a playlist taken off the session mid-service', async () => {
    const r = make()
    await running(r)
    await goTo(r, 0)
    await sing(r, A[0], A[0], A[1])
    expect(songsUp(r).at(-1)).toBe('a:1')
    const count = r.shown.length

    r.saveSession('s-praise', { playlistId: null })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await state(r)).songCount).toBe(0)
    await sing(r, A[2], A[2], A[0], A[0])
    expect(r.shown).toHaveLength(count)
  })

  it('follows the presentation the session names, and only there', async () => {
    const r = make()
    await running(r)
    // The operator moving the service into the announcements puts its first slide up.
    const notices = await goTo(r, 3)
    expect(notices.presentation?.itemId).toBe('deck')
    expect(r.shown.at(-1)).toMatchObject({ type: 'slide', itemId: 'deck', slideIndex: 0 })
    r.ctx.services.director!.onLine(said('next slide please'))
    expect(r.shown.at(-1)).toMatchObject({ type: 'slide', itemId: 'deck', slideIndex: 1 })

    // The sermon names no presentation: nothing is followed there, however it is asked for.
    const sermon = await goTo(r, 2)
    expect(sermon.presentation).toBeNull()
    const count = r.shown.length
    r.ctx.services.director!.onLine(said('next slide please'))
    r.ctx.services.director!.onLine(said(DECK[1]))
    expect(r.shown).toHaveLength(count)
  })

  it('follows a presentation named on the session mid-service', async () => {
    const r = make()
    await running(r)
    expect((await goTo(r, 2)).presentation).toBeNull()
    r.saveSession('s-word', { presentationId: 'deck' })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await state(r)).presentation?.itemId).toBe('deck')
  })

  it('before the service is placed, hears the songs its sessions name, and places it by them', async () => {
    const r = make()
    expect((await running(r)).segmentIndex).toBe(-1)
    await sing(r, A[0], A[0], A[1])
    const now = await state(r)
    expect(now.segmentName).toBe('Praise & Worship')
    expect(songsUp(r).at(-1)).toBe('a:1')
    // And keeps its place there: the list is the one the praise names.
    await sing(r, A[2], A[2])
    expect(songsUp(r).at(-1)).toBe('a:2')
  })

  it('keeps the place in the song when the Timer saves the order of service unchanged', async () => {
    const r = make()
    await running(r)
    await goTo(r, 0)
    await sing(r, A[0], A[0], A[1])
    r.saveSession('s-praise', { triggered: true })
    await vi.advanceTimersByTimeAsync(1000)
    const now = await state(r)
    expect(now.segmentIndex).toBe(0)
    expect(now.songId).toBe('a')
    expect(now.slideIndex).toBe(1)
  })
})

describe('Follow songs outside the session on: as every service ran before', () => {
  it('sings from the service playlist in a session that names none', async () => {
    const r = make({ outside: true })
    await running(r)
    await goTo(r, 1)
    await sing(r, A[0], A[0], A[1])
    expect(songsUp(r).at(-1)).toBe('a:1')
  })

  it('follows a playlist chosen for the whole service', async () => {
    const r = make({ outside: true, sessions: sheet({ praise: { playlistId: null } }) })
    const ready = await running(r, 'worship')
    expect(ready.songCount).toBe(1)
    await goTo(r, 0)
    await sing(r, A[0], A[0], A[1])
    expect(songsUp(r).at(-1)).toBe('a:1')
  })

  it('still follows only the presentation a session names', async () => {
    const r = make({ outside: true })
    await running(r)
    expect((await goTo(r, 2)).presentation).toBeNull()
    const count = r.shown.length
    r.ctx.services.director!.onLine(said('next slide please'))
    expect(r.shown).toHaveLength(count)
  })
})

describe('switching Follow songs outside the session', () => {
  it('mid-service: on, a session naming no playlist follows the service list; off again, nothing', async () => {
    const r = make()
    await running(r)
    await goTo(r, 1)
    await sing(r, A[0], A[0], A[1])
    expect(songsUp(r)).toEqual([])

    r.setOutside(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await state(r)).segmentName).toBe('Thanksgiving')
    await sing(r, A[0], A[0], A[1])
    expect(songsUp(r).at(-1)).toBe('a:1')

    r.setOutside(false)
    await vi.advanceTimersByTimeAsync(1000)
    const count = r.shown.length
    await sing(r, A[2], A[2], A[0], A[0])
    expect(r.shown).toHaveLength(count)
  })

  it('mid-song, both ways: the place in a song of the list the session names is kept', async () => {
    // The praise names the service's list, as every imported singing session does.
    const r = make()
    await running(r)
    await goTo(r, 0)
    await sing(r, A[0], A[0], A[1])
    expect(songsUp(r).at(-1)).toBe('a:1')

    for (const on of [true, false]) {
      r.setOutside(on)
      // The re-read, then the director's tick, which looks at the list in play between lines.
      await vi.advanceTimersByTimeAsync(6000)
      const now = await state(r)
      expect(now.songId).toBe('a')
      expect(now.slideIndex).toBe(1)
    }
    await sing(r, A[2], A[2])
    expect(songsUp(r).at(-1)).toBe('a:2')
  })

  it('before Start: the song count follows the switch', async () => {
    const r = make({ sessions: sheet({ praise: { playlistId: null } }) })
    await open(r)
    expect(((await r.handlers.get('director:use')!('sched', 'worship')) as DirectorState).songCount).toBe(0)
    r.setOutside(true)
    await vi.advanceTimersByTimeAsync(0)
    expect((await state(r)).songCount).toBe(1)
  })
})
