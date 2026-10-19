/**
 * The library changing under a service that is running.
 *
 * The follower read the songs once, at Start, and kept them for the morning.
 * The library replaces an item whenever it is saved, so a typo the operator
 * corrected mid-song came back on the next line the choir sang, and a song
 * dragged into the playlist for an unplanned call was never followed. It now
 * reads what goes up from the library as it goes up, and reads the songs again
 * a moment after a change, keeping its place in the song.
 *
 * Driven through the director module itself, with a library, a program and a
 * timer standing in for the real ones. The lyrics are made-up phrases.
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
  Slide,
  TranscriptLine
} from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'

/** The director hears the library's events through the IPC router's tap; this stands in for it. */
const taps = vi.hoisted(() => new Set<(event: MainEvent) => void>())
vi.mock('../../src/main/ipc', () => ({
  onMainEvent: (listener: (event: MainEvent) => void) => {
    taps.add(listener)
    return () => void taps.delete(listener)
  }
}))

const textSlide = (id: string, text: string): Slide =>
  ({ id, layers: [{ id: `${id}-t`, kind: 'text', text }] }) as unknown as Slide

const song = (id: string, lines: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: `Song ${id}`,
    slides: lines.map((text, i) => textSlide(`${id}-${i}`, text)),
    arrangement: null
  }) as unknown as ServiceItem

const A = [
  'amber lantern drifting over quiet harbour stones tonight',
  'silver kettle humming softly near the window frame',
  'copper bicycle rolling past the sleepy orchard gate'
]
const B = [
  'velvet compass pointing toward the northern meadow hills',
  'paper rocket climbing slowly through the morning fog'
]

const rig = () => {
  const settings = defaultSettings()
  const library = {
    items: [
      song('a', A),
      song('b', B),
      song('c', ['woollen ladder leaning on the garden shed']),
      { ...song('p', ['first point about patient gardeners', 'second point about tidy workshops']), kind: 'presentation' }
    ] as ServiceItem[],
    playlists: [{ id: 'list', name: 'Sunday', itemIds: ['a'] } as Playlist],
    schedules: [
      {
        id: 'sched',
        name: 'Sunday',
        sessions: [
          // Named, as a session must name what it sings from (Follow songs outside the session is off).
          { id: 's1', name: 'Praise & Worship', kind: 'praise', duration: 1800, triggered: false, playlistId: 'list' },
          { id: 's2', name: 'Sermon', kind: 'word', duration: 1800, triggered: false, presentationId: 'p' }
        ],
        createdAt: 0,
        updatedAt: 0
      } as unknown as Schedule
    ]
  }
  let content: ProgramContent | null = null
  const shown: ProgramContent[] = []
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    settings: () => settings,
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
        getItem: (id: string) => library.items.find((item) => item.id === id)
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

  /** A save, as the library makes one: a new object in the item's place, then the event naming it. */
  const saveItem = (item: ServiceItem): void => {
    library.items = library.items.map((old) => (old.id === item.id ? item : old))
    for (const tap of taps) tap({ type: 'library:changed', collections: ['items'], itemIds: [item.id] })
  }
  const savePlaylist = (playlist: Playlist): void => {
    library.playlists = library.playlists.map((old) => (old.id === playlist.id ? playlist : old))
    for (const tap of taps) tap({ type: 'library:changed', collections: ['playlists'] })
  }
  return { ctx, library, handlers, shown, saveItem, savePlaylist }
}

let lineNo = 0
const sung = (text: string): TranscriptLine => ({ id: `l${++lineNo}`, t: lineNo * 5, text, final: true })

/** The words of what went up last. */
const lastUp = (shown: ProgramContent[]): string => {
  const last = shown.at(-1)
  if (last?.type !== 'slide') return ''
  const layer = last.slide.layers[0] as { text?: string }
  return `${last.itemId}:${last.slideIndex}:${layer.text ?? ''}`
}

let director: ServiceModule

/** A running service in its Praise & Worship, singing from the Sunday list. */
const running = async (r: ReturnType<typeof rig>): Promise<DirectorState> => {
  vi.resetModules()
  director = (await import('../../src/main/services/director')).default
  await director.register(r.ctx)
  await director.ready?.()
  await r.handlers.get('director:use')!('sched', 'list')
  await r.handlers.get('director:start')!()
  return (await r.handlers.get('director:goToSegment')!(0)) as DirectorState
}

/** Sings lines a few seconds apart, as a choir does. */
const sing = async (r: ReturnType<typeof rig>, ...lines: string[]): Promise<void> => {
  for (const text of lines) {
    await vi.advanceTimersByTimeAsync(4000)
    r.ctx.services.director!.onLine(sung(text))
  }
}

const state = async (r: ReturnType<typeof rig>): Promise<DirectorState> =>
  (await r.handlers.get('director:state')!()) as DirectorState

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 8, 6, 8, 5, 0))
})

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('the director and a library that changes mid-service', () => {
  it('follows a song from the playlist (the rig works)', async () => {
    const r = rig()
    const ready = await running(r)
    expect(ready.segmentKind).toBe('praise')
    await sing(r, A[0], A[0], A[1])
    expect(lastUp(r.shown)).toBe(`a:1:${A[1]}`)
  })

  it('puts up the corrected slide, not its copy from Start, even before the re-read', async () => {
    const r = rig()
    await running(r)
    await sing(r, A[0], A[0], A[1])
    expect(lastUp(r.shown)).toBe(`a:1:${A[1]}`)

    const fixed = A[1].replace('frame', 'pane')
    const edited = song('a', [A[0], fixed, A[2]])
    r.saveItem(edited)
    // The choir sings the line again inside the moment before the re-read: the hold is renewed with the new words.
    r.ctx.services.director!.onLine(sung(A[1]))
    expect(lastUp(r.shown)).toBe(`a:1:${fixed}`)

    await vi.advanceTimersByTimeAsync(1000)
    await sing(r, A[1])
    expect(lastUp(r.shown)).toBe(`a:1:${fixed}`)
  })

  it('keeps its place when a slide is put in before the one up', async () => {
    const r = rig()
    await running(r)
    await sing(r, A[0], A[0], A[1])
    expect((await state(r)).slideIndex).toBe(1)

    const old = r.library.items.find((item) => item.id === 'a')!
    const opening = textSlide('a-new', 'a brand new opening line of nonsense words')
    r.saveItem({ ...old, slides: [opening, ...old.slides] })
    await vi.advanceTimersByTimeAsync(1000)
    // The same slide, found by its id where the edit moved it.
    const now = await state(r)
    expect(now.songId).toBe('a')
    expect(now.slideIndex).toBe(2)

    await sing(r, A[2])
    expect(lastUp(r.shown)).toBe(`a:3:${A[2]}`)
  })

  it('keeps its place through an edit to an item it does not follow', async () => {
    const r = rig()
    await running(r)
    await sing(r, A[0], A[0], A[1])
    r.saveItem(song('c', ['woollen ladder leaning on the garden wall']))
    await vi.advanceTimersByTimeAsync(1000)
    const now = await state(r)
    expect(now.songId).toBe('a')
    expect(now.slideIndex).toBe(1)
  })

  it('stays in the part and the song when the Timer saves the order of service', async () => {
    const r = rig()
    await running(r)
    await sing(r, A[0], A[0], A[1])
    const sessions = r.library.schedules[0].sessions.map((s) => ({ ...s, triggered: true }))
    r.library.schedules = [{ ...r.library.schedules[0], sessions }]
    for (const tap of taps) tap({ type: 'library:changed', collections: ['schedules'] })
    await vi.advanceTimersByTimeAsync(1000)
    const now = await state(r)
    expect(now.segmentIndex).toBe(0)
    expect(now.songId).toBe('a')
    expect(now.slideIndex).toBe(1)
  })

  it('follows a song added to the playlist while the service runs', async () => {
    const r = rig()
    await running(r)
    expect((await state(r)).songCount).toBe(1)
    await sing(r, A[0], A[0], A[1])

    r.savePlaylist({ id: 'list', name: 'Sunday', itemIds: ['a', 'b'] } as Playlist)
    await vi.advanceTimersByTimeAsync(1000)
    const now = await state(r)
    expect(now.songCount).toBe(2)
    // Adding a song says nothing about where the choir is.
    expect(now.songId).toBe('a')
    expect(now.slideIndex).toBe(1)

    await sing(r, B[0], B[0], B[1], B[1])
    expect(lastUp(r.shown)).toBe(`b:1:${B[1]}`)
  })

  it('keeps the place in the presentation it follows when that is edited', async () => {
    const r = rig()
    await running(r)
    await r.handlers.get('director:goToSegment')!(1)
    expect((await state(r)).presentation?.slide).toBe(0)

    const old = r.library.items.find((item) => item.id === 'p')!
    r.saveItem({ ...old, slides: [textSlide('p-new', 'a title slide put in first'), ...old.slides] })
    await vi.advanceTimersByTimeAsync(1000)
    const now = await state(r)
    expect(now.presentation?.slides).toBe(3)
    expect(now.presentation?.slide).toBe(1)
  })

  it('does not put a deleted song back up', async () => {
    const r = rig()
    await running(r)
    await sing(r, A[0], A[0], A[1])
    const count = r.shown.length
    r.library.items = r.library.items.filter((item) => item.id !== 'a')
    // Before the event reaches the director: what goes up is read from the library.
    r.ctx.services.director!.onLine(sung(A[1]))
    expect(r.shown).toHaveLength(count)
  })

  it('reads nothing again while no service runs', async () => {
    const r = rig()
    await running(r)
    await r.handlers.get('director:stop')!()
    r.savePlaylist({ id: 'list', name: 'Sunday', itemIds: ['a', 'b'] } as Playlist)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await state(r)).songCount).toBe(1)
  })
})

describe('the Auto live switch as the director holds it', () => {
  it('is off until a service starts, and each change is told to every window', async () => {
    const r = rig()
    const events: MainEvent[] = []
    ;(r.ctx as { emit: (event: MainEvent) => void }).emit = (event) => void events.push(event)
    vi.resetModules()
    director = (await import('../../src/main/services/director')).default
    await director.register(r.ctx)
    await director.ready?.()
    expect((await state(r)).autoLive, 'as a fresh window has it').toBe(false)

    await r.handlers.get('director:use')!('sched', 'list')
    await r.handlers.get('director:start')!()
    expect((await state(r)).autoLive, 'Start turns it on').toBe(true)

    const told = (): Array<boolean | undefined> =>
      events.flatMap((event) => (event.type === 'director:state' ? [event.state.autoLive] : []))
    events.length = 0
    await r.handlers.get('director:autoLive')!(false)
    expect(told()).toEqual([false])
    expect((await state(r)).autoLive).toBe(false)
    // The switch as it already is changes nothing, and is not told again.
    await r.handlers.get('director:autoLive')!(false)
    expect(told()).toEqual([false])
  })
})
