/**
 * Auto follows whatever a session is linked to: a playlist or one
 * presentation, what is sung as it is sung and what is spoken as it is spoken.
 *
 * The user, 22 Dec 2026: "there shouldnt be a distinction, just one
 * presentation dropdown, whether song or presentation is linked it doesnt
 * matter, both follow the same way". Which of the two a presentation is, is
 * told from its words and from where it is linked (director/linked.ts).
 *
 * Driven through the director module, with a timer that takes the screens down
 * as the real one does at a session with no trigger. The words are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type { DirectorState, MainEvent, Playlist, ProgramContent, Schedule, ServiceItem, Session, Settings, Slide, TranscriptLine } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'
import { inAnyOrder, linkedKinds, spokenFrom } from '../../src/main/services/director/linked'

const taps = vi.hoisted(() => new Set<(event: MainEvent) => void>())
vi.mock('../../src/main/ipc', () => ({
  onMainEvent: (listener: (event: MainEvent) => void) => {
    taps.add(listener)
    return () => void taps.delete(listener)
  }
}))

const slide = (id: string, text: string, over: Partial<Slide> = {}): Slide =>
  ({ id, layers: [{ id: `${id}-t`, kind: 'text', text }], ...over }) as unknown as Slide
const item = (id: string, kind: ServiceItem['kind'], name: string, texts: string[], over: Partial<ServiceItem> = {}): ServiceItem =>
  ({ id, kind, name, slides: texts.map((text, i) => slide(`${id}-${i}`, text)), arrangement: null, ...over }) as unknown as ServiceItem

const SONG = [
  'marble heron wading past the drowsy lantern pier\ncobalt thimble spinning on the dusty attic shelf',
  'saffron trolley humming down the misty avenue\nvelvet compass turning over silver fields',
  'amber lighthouse blinking at the sleepy fishing boats\nwillow basket floating under summer rain'
]
/** Two lines and no more: too few words to say what it is. */
const CHORUS = ['woollen glider drifting over chalky dunes\npewter kettle whistling near the gate']
const SERMON = [
  'Building on firm ground',
  'A foundation is chosen long before the storm arrives. The builder digs down to the rock first.',
  'Storms test every house in the same way. What stands was joined to something that does not move.'
]
const NOTICES = ['Autumn picnic on Saturday at noon. Bring a chair and a dish to share.', 'The youth bake sale meets in the copper hall after the service. Volunteers are needed.']

const LIBRARY: ServiceItem[] = [
  item('song', 'song', 'Marble Heron', SONG),
  item('chorus', 'presentation', 'Woollen Glider', CHORUS),
  item('sermon', 'presentation', 'Firm Ground', SERMON),
  item('notices', 'presentation', 'Announcements', NOTICES)
]
const PLAYLISTS = [
  { id: 'sunday', name: 'Sunday', itemIds: ['song', 'notices', 'sermon'] },
  { id: 'songs', name: 'Songs', itemIds: ['song', 'chorus'] },
  { id: 'one', name: 'One', itemIds: ['song'] }
] as Playlist[]

const session = (id: string, name: string, kind: Session['kind'], over: Partial<Session> = {}): Session =>
  ({ id, name, kind, duration: 1800, triggered: false, ...over }) as Session

const rig = (sessions: Session[], library: ServiceItem[] = LIBRARY) => {
  const settings: Settings = defaultSettings()
  const store = {
    items: [...library],
    schedules: [{ id: 'sched', name: 'Sunday', sessions, createdAt: 0, updatedAt: 0 } as unknown as Schedule]
  }
  let content: ProgramContent | null = null
  let contentAt = 0
  const put = (next: ProgramContent | null): void => {
    if (JSON.stringify(next) !== JSON.stringify(content)) contentAt = Date.now()
    content = next
  }
  /** The operator putting a slide up by hand. */
  const click = (itemId: string, slideIndex: number): void => {
    const found = store.items.find((i) => i.id === itemId)!
    put({ type: 'slide', itemId, slideIndex, slide: found.slides[slideIndex]! } as ProgramContent)
  }
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    emit: () => undefined,
    toast: () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    services: {
      library: {
        snapshot: async () => ({ items: [...store.items], playlists: PLAYLISTS, schedules: [...store.schedules] }),
        getItem: (id: string) => store.items.find((i) => i.id === id)
      },
      program: {
        state: () => ({ content, contentAt }),
        show: (next: ProgramContent) => {
          put(next)
          return true
        },
        releaseHold: () => undefined,
        clearSlide: () => put(null)
      },
      timer: {
        scheduleId: () => 'sched',
        // As the real one: a session with no trigger takes down what the last one put up, unless asked for its clock alone.
        startSession: (_id: string, _timing?: unknown, options?: { screens?: boolean }) => {
          if (options?.screens !== false) put(null)
        },
        fireHeldTrigger: (id: string) => {
          const s = store.schedules[0]!.sessions.find((x) => x.id === id)
          if (!s?.triggerItemId) return false
          click(s.triggerItemId, s.triggerSlideIndex ?? 0)
          return true
        }
      }
    }
  } as unknown as ServiceContext
  /** What is up, as item:slide. */
  const up = (): string | null => (content?.type === 'slide' ? `${content.itemId}:${content.slideIndex}` : null)
  const link = (id: string, patch: Partial<Session>): void => {
    const [schedule] = store.schedules
    store.schedules = [{ ...schedule!, sessions: schedule!.sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)) }]
    for (const tap of taps) tap({ type: 'library:changed', collections: ['schedules'] })
  }
  return { ctx, handlers, settings, up, click, link }
}
type Rig = ReturnType<typeof rig>

let director: ServiceModule
let lineNo = 0

const running = async (r: Rig): Promise<void> => {
  vi.resetModules()
  director = (await import('../../src/main/services/director')).default
  await director.register(r.ctx)
  await director.ready?.()
  await r.handlers.get('director:start')!()
}
const goTo = async (r: Rig, index: number): Promise<DirectorState> => {
  await vi.advanceTimersByTimeAsync(1000)
  return (await r.handlers.get('director:goToSegment')!(index)) as DirectorState
}
const state = async (r: Rig): Promise<DirectorState> => (await r.handlers.get('director:state')!()) as DirectorState
/** Says or sings settled lines, a few seconds apart. */
const hear = async (r: Rig, ...lines: string[]): Promise<void> => {
  for (const text of lines) {
    await vi.advanceTimersByTimeAsync(4000)
    r.ctx.services.director!.onLine({ id: `l${++lineNo}`, t: lineNo * 4, text, final: true } as TranscriptLine)
  }
}
const lines = (texts: string[]): string[] => texts.flatMap((t) => t.split('\n'))
/** The gate hearing the room sing, for `seconds`. */
let second = 0
const singing = async (r: Rig, seconds: number): Promise<void> => {
  for (let i = 0; i < seconds; i += 1) {
    await vi.advanceTimersByTimeAsync(1000)
    second += 1
    r.ctx.services.director!.onSound?.({ voiced: true, speech: false, atSeconds: second - 1, seconds: 1 } as never)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 20, 9, 0, 0))
})
afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('one presentation linked to a session', () => {
  it('a song: its first slide as the part is started, then line by line as it is sung', async () => {
    const r = rig([session('w', 'Welcome', 'welcome'), session('p', 'Praise', 'praise', { presentationId: 'song' })])
    await running(r)
    await goTo(r, 1)
    expect(r.up()).toBe('song:0')
    const [, , third, fourth] = lines(SONG)
    await hear(r, third!, third!, fourth!)
    expect(r.up()).toBe('song:1')
    expect(await state(r)).toMatchObject({ songId: 'song', presentation: null })
  })

  it('a talk: its first slide as the part is started, then as it is asked for', async () => {
    const r = rig([session('w', 'Welcome', 'welcome'), session('s', 'Sermon', 'word', { presentationId: 'sermon' })])
    await running(r)
    await goTo(r, 1)
    expect(r.up()).toBe('sermon:0')
    await hear(r, 'next slide please')
    expect(r.up()).toBe('sermon:1')
    expect((await state(r)).presentation).toMatchObject({ itemId: 'sermon', slide: 1 })
  })

  it('a chorus too short to tell is sung where the part sings, and spoken in the sermon', async () => {
    const r = rig([session('p', 'Praise', 'praise', { presentationId: 'chorus' }), session('s', 'Sermon', 'word', { presentationId: 'chorus' })])
    await running(r)
    await goTo(r, 0)
    // Linked to the sermon as well: it is a song to this service all the same.
    expect((await state(r)).songCount).toBe(1)
    const alone = rig([session('w', 'Welcome', 'welcome'), session('s', 'Sermon', 'word', { presentationId: 'chorus' })])
    await director.dispose?.()
    await running(alone)
    await goTo(alone, 1)
    expect((await state(alone)).songCount).toBe(0)
    expect((await state(alone)).presentation?.itemId).toBe('chorus')
  })

  it('a part whose type says nothing sings when a song is linked to it', async () => {
    const r = rig([session('w', 'Welcome', 'welcome'), session('c', 'Ministration', 'other', { presentationId: 'song' })])
    await running(r)
    expect((await goTo(r, 1)).segmentKind).toBe('praise')
    // Linked to a talk instead, mid-service: it is a talk again.
    r.link('c', { presentationId: 'sermon' })
    await vi.advanceTimersByTimeAsync(400)
    expect(await state(r)).toMatchObject({ segmentKind: 'other', presentation: { itemId: 'sermon' } })
  })

  it('a song linked to the offering waits until it is sung', async () => {
    const r = rig([session('w', 'Welcome', 'welcome'), session('o', 'Offering', 'offering', { presentationId: 'song' })])
    await running(r)
    await goTo(r, 1)
    expect(r.up()).toBeNull()
    await singing(r, 12)
    for (const line of [...lines(SONG).slice(0, 2), ...lines(SONG).slice(0, 2)]) {
      await singing(r, 4)
      await hear(r, line)
    }
    expect(r.up()).toBe('song:0')
  })

  it('a disabled first slide is passed over', async () => {
    const library = LIBRARY.map((it) => ({ ...it, slides: it.slides.map((s, i) => (i === 0 ? { ...s, disabled: true } : s)) }))
    const r = rig([session('p', 'Praise', 'praise', { presentationId: 'song' }), session('s', 'Sermon', 'word', { presentationId: 'sermon' })], library)
    await running(r)
    await goTo(r, 0)
    expect(r.up()).toBe('song:1')
    await goTo(r, 1)
    expect(r.up()).toBe('sermon:1')
  })
})

describe('a playlist linked to a session', () => {
  const service = [
    session('p', 'Praise', 'praise', { playlistId: 'sunday' }),
    session('a', 'Announcements', 'welcome', { playlistId: 'sunday' }),
    session('s', 'Sermon', 'word', { playlistId: 'sunday' })
  ]

  it('its songs in the part that sings, its announcements and its sermon each in theirs', async () => {
    const r = rig(service)
    await running(r)
    expect((await goTo(r, 0)).presentation).toBeNull()
    await hear(r, ...lines(SONG).slice(0, 2))
    expect(r.up()).toBe('song:0')
    expect((await goTo(r, 1)).presentation?.itemId).toBe('notices')
    expect((await goTo(r, 2)).presentation?.itemId).toBe('sermon')
    await hear(r, 'next slide please')
    expect(r.up()).toBe('sermon:0')
  })

  it('puts nothing up as the part starts, but the one item of a playlist of one', async () => {
    const r = rig([service[2]!, session('c', 'Closing song', 'praise', { playlistId: 'one' })])
    await running(r)
    await goTo(r, 0)
    expect(r.up()).toBeNull()
    await goTo(r, 1)
    expect(r.up()).toBe('song:0')
  })

  it('the operator putting another of its presentations up: that one is followed', async () => {
    const r = rig(service)
    await running(r)
    await goTo(r, 2)
    r.click('notices', 0)
    await hear(r, 'go to the next slide')
    expect(r.up()).toBe('notices:1')
    expect((await state(r)).presentation?.itemId).toBe('notices')
  })

  it('in a part that sings, one put up is followed until a song goes up', async () => {
    const r = rig(service)
    await running(r)
    await goTo(r, 0)
    r.click('notices', 0)
    await hear(r, 'next slide please')
    expect(r.up()).toBe('notices:1')
    r.click('song', 1)
    await hear(r, 'next slide please')
    expect(r.up()).toBe('song:1')
    expect((await state(r)).presentation).toBeNull()
  })
})

describe('what is up as a part begins', () => {
  /** A printed morning with `part` on at nine, when the tests begin. */
  const morning = (part: Session): Session[] => [session('p', 'Praise', 'praise', { start: '08:00' }), part, session('c', 'Closing', 'closing', { start: '09:20' })]

  it('a song put up by hand stays when Auto is started in the part that sings it', async () => {
    const r = rig(morning(session('t', 'Thanksgiving', 'thanksgiving', { playlistId: 'songs', start: '08:50' })))
    r.click('song', 1)
    await running(r)
    expect((await state(r)).segmentIndex).toBe(1)
    expect(r.up()).toBe('song:1')
  })

  it('the sermon stays at its slide when Auto is started in the middle of it, and goes on from there', async () => {
    const r = rig(morning(session('s', 'Sermon', 'word', { presentationId: 'sermon', start: '08:50' })))
    r.click('sermon', 1)
    await running(r)
    expect((await state(r)).segmentIndex).toBe(1)
    expect(r.up()).toBe('sermon:1')
    await hear(r, 'next slide please')
    expect(r.up()).toBe('sermon:2')
  })

  it('a presentation linked to the next part too stays at its slide, however that part was started', async () => {
    const r = rig([session('s', 'Sermon', 'word', { presentationId: 'sermon' }), session('c', 'Altar call', 'other', { presentationId: 'sermon' })])
    await running(r)
    await goTo(r, 0)
    await hear(r, 'next slide please')
    await goTo(r, 1)
    expect(r.up()).toBe('sermon:1')
  })

  it('a part the operator starts opens on its trigger, and is followed from there', async () => {
    const r = rig([session('w', 'Welcome', 'welcome'), session('s', 'Sermon', 'word', { presentationId: 'sermon', triggerItemId: 'sermon', triggerSlideIndex: 1 })])
    await running(r)
    await goTo(r, 1)
    expect(r.up()).toBe('sermon:1')
    await hear(r, 'next slide please')
    expect(r.up()).toBe('sermon:2')
    // Started again: its own presentation is up, and stays where it is.
    await goTo(r, 0)
    r.click('sermon', 2)
    await goTo(r, 1)
    expect(r.up()).toBe('sermon:2')
  })

  it('anything else comes down', async () => {
    const r = rig([session('a', 'Announcements', 'welcome', { presentationId: 'notices' }), session('b', 'Prayer', 'prayer')])
    await running(r)
    await goTo(r, 0)
    expect(r.up()).toBe('notices:0')
    await goTo(r, 1)
    expect(r.up()).toBeNull()
  })
})

describe('with only verses in the church’s setting', () => {
  it('a song and a talk still go up: linking them is what asks for it', async () => {
    const r = rig([session('p', 'Praise', 'praise', { presentationId: 'song' }), session('s', 'Sermon', 'word', { presentationId: 'sermon' }), session('n', 'Prayer', 'prayer')])
    r.settings.bible.general.autoLiveKinds = []
    await running(r)
    await goTo(r, 0)
    await hear(r, ...lines(SONG).slice(0, 3))
    expect(r.up()).toMatch(/^song:/)
    await goTo(r, 1)
    expect(r.up()).toBe('sermon:0')
    await hear(r, 'next slide please')
    expect(r.up()).toBe('sermon:1')
    // Nothing linked, nothing put up.
    await goTo(r, 2)
    await hear(r, ...lines(SONG).slice(0, 3))
    expect(r.up()).toBeNull()
  })
})

describe('with Slides off under Auto live', () => {
  it('neither a song nor a talk goes up by itself, and a verse the talk quotes is left to the verses', async () => {
    const sermon = item('sermon', 'presentation', 'Firm Ground', ['Building on firm ground', 'Matthew 7:24-25', 'Storms test every house'])
    const r = rig(
      [session('p', 'Praise', 'praise', { presentationId: 'song', autoLive: [] }), session('s', 'Sermon', 'word', { presentationId: 'sermon', autoLive: ['verse'] })],
      LIBRARY.map((it) => (it.id === 'sermon' ? sermon : it))
    )
    await running(r)
    await goTo(r, 0)
    await hear(r, ...lines(SONG).slice(0, 3))
    expect(r.up()).toBeNull()
    await goTo(r, 1)
    await hear(r, 'next slide please')
    expect(r.up()).toBeNull()
    expect((await state(r)).presentation).toMatchObject({ itemId: 'sermon', verses: [] })
    r.link('s', { autoLive: ['song', 'verse'] })
    await vi.advanceTimersByTimeAsync(400)
    await hear(r, 'the next slide please')
    expect(r.up()).toBe('sermon:0')
    expect((await state(r)).presentation?.verses.length).toBeGreaterThan(0)
  })
})

describe('sung or spoken, by where it is linked (linked.ts)', () => {
  const find = (library: ServiceItem[]) => (id: string) => library.find((i) => i.id === id)
  const words = { kind: 'song', kindFrom: 'words' } as const

  it('one told a song by its words alone is spoken in a talk; a known song stays a song', () => {
    const sermon = [session('s', 'Sermon', 'word', { presentationId: 'song' })]
    expect(linkedKinds(sermon, PLAYLISTS, find([{ ...LIBRARY[0]!, ...words }])).get('song')).toBe('presentation')
    expect(linkedKinds(sermon, PLAYLISTS, find(LIBRARY)).size).toBe(0)
    // In a part that is neither, its words are believed.
    const other = [session('s', 'Ministration', 'other', { presentationId: 'song' })]
    expect(linkedKinds(other, PLAYLISTS, find([{ ...LIBRARY[0]!, ...words }])).size).toBe(0)
  })

  it('a sermon linked to a part that sings is still spoken', () => {
    const praise = [session('p', 'Praise', 'praise', { presentationId: 'sermon' })]
    expect(linkedKinds(praise, PLAYLISTS, find(LIBRARY)).size).toBe(0)
  })

  it('one too short to tell is sung in a playlist of songs, and left alone beside a talk', () => {
    const praise = [session('p', 'Praise', 'praise', { playlistId: 'songs' })]
    expect([...linkedKinds(praise, PLAYLISTS, find(LIBRARY))]).toEqual([['chorus', 'song']])
    const mixed = [{ ...PLAYLISTS[1]!, itemIds: ['song', 'chorus', 'sermon'] }]
    expect(linkedKinds(praise, mixed, find(LIBRARY)).size).toBe(0)
    // Nor when nothing in it is a song: two short notices.
    expect(linkedKinds(praise, [{ ...PLAYLISTS[1]!, itemIds: ['chorus'] }], find(LIBRARY)).size).toBe(0)
  })

  it('of several talks none suits a part until one is up', () => {
    const two = [...LIBRARY, item('other', 'presentation', 'Second Talk', SERMON)]
    const lists = [{ id: 'sunday', itemIds: ['sermon', 'other', 'notices'] }]
    const s = session('s', 'Sermon', 'word', { playlistId: 'sunday' })
    expect(spokenFrom(s, lists, find(two), null)).toBeNull()
    expect(spokenFrom(s, lists, find(two), 'other')?.id).toBe('other')
    expect(spokenFrom(session('a', 'Welcoming, Announcement & Offerings', 'testimony', { playlistId: 'sunday' }), lists, find(two), null)?.id).toBe('notices')
  })

  it('a presentation of pictures suits no part by itself', () => {
    const pictures = { ...item('pics', 'presentation', 'Photos', ['']), slides: [{ id: 'x', layers: [] }] } as unknown as ServiceItem
    const lists = [{ id: 'sunday', itemIds: ['pics'] }]
    expect(spokenFrom(session('s', 'Sermon', 'word', { playlistId: 'sunday' }), lists, find([pictures]), null)).toBeNull()
    expect(spokenFrom(session('s', 'Sermon', 'word', { presentationId: 'pics' }), lists, find([pictures]), null)?.id).toBe('pics')
  })

  it('announcements are given in any order, a sermon in its own', () => {
    expect(inAnyOrder(session('s', 'Sermon', 'word'), LIBRARY[2]!)).toBe(false)
    expect(inAnyOrder(session('s', 'Sermon', 'word'), LIBRARY[3]!)).toBe(true)
    expect(inAnyOrder(session('o', 'Offering', 'offering'), LIBRARY[2]!)).toBe(true)
  })
})
