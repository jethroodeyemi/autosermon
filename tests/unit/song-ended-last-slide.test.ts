/**
 * A song the room has sung to its end comes down 15 s after its last words,
 * not the 45 s a song gets that may only be pausing.
 *
 * Once three of a song's words in order have not been heard for 45 s it comes
 * down (unsungWatch); the church's operator takes a finished song down a
 * median 25 s after its last line. With the song's last slide up and its own
 * words heard in order since it went up, the gate hearing no singing for 3 s
 * and none of the song's words in order for 15 s, the song has ended. Any
 * other slide keeps the 45 s, and so does a last slide the screen went on to
 * ahead of the room: a pause there is a bridge or a break as often as an end
 * (19 services, 17 Dec 2026: 30 s of quiet on any slide took down 51 songs, 5
 * of them sung on 4-10 s later).
 *
 * Driven through the director module with timed words and gate verdicts, as
 * tests/asr/director-pass.test.ts feeds it. The lyrics are made-up phrases.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type { MainEvent, Playlist, ProgramContent, Schedule, ServiceItem, Session, Settings, Slide } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'

const taps = vi.hoisted(() => new Set<(event: MainEvent) => void>())
vi.mock('../../src/main/ipc', () => ({
  onMainEvent: (listener: (event: MainEvent) => void) => {
    taps.add(listener)
    return () => void taps.delete(listener)
  }
}))

const textSlide = (id: string, text: string): Slide => ({ id, layers: [{ id: `${id}-t`, kind: 'text', text }] }) as unknown as Slide
const song = (id: string, slides: string[]): ServiceItem =>
  ({ id, kind: 'song', name: `Song ${id}`, slides: slides.map((text, i) => textSlide(`${id}-${i}`, text)), arrangement: null }) as unknown as ServiceItem

const A = [
  'marble heron wading past the drowsy lantern pier\ncobalt thimble spinning on the dusty attic shelf',
  'saffron trolley humming down the misty avenue\nvelvet compass turning toward the northern quarry',
  'amber lighthouse blinking over silent coral reefs\nwillow basket floating down the lazy river'
]
const B = [
  'woollen glider drifting over chalky harvest dunes\npewter kettle whistling near the crooked garden gate',
  'granite falcon circling above the frozen orchard\nlinen banner rippling on the windy castle wall'
]

const session = (id: string, name: string, kind: Session['kind'], over: Partial<Session> = {}): Session =>
  ({ id, name, kind, duration: 1800, triggered: false, ...over }) as Session

const rig = () => {
  const settings: Settings = defaultSettings()
  const library = {
    items: [song('a', A), song('b', B)],
    playlists: [{ id: 'worship', name: 'Worship', itemIds: ['a', 'b'] } as Playlist],
    schedules: [
      {
        id: 'sched',
        name: 'Sunday',
        sessions: [session('s-praise', 'Praise & Worship', 'praise', { playlistId: 'worship' }), session('s-word', 'Sermon', 'word')],
        createdAt: 0,
        updatedAt: 0
      } as unknown as Schedule
    ]
  }
  let content: ProgramContent | null = null
  const shown: Array<{ at: number; content: ProgramContent | null }> = []
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    emit: () => undefined,
    toast: () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    services: {
      library: {
        snapshot: async () => ({ items: [...library.items], playlists: [...library.playlists], schedules: [...library.schedules] }),
        getItem: (id: string) => library.items.find((i) => i.id === id)
      },
      program: {
        state: () => ({ content }),
        show: (next: ProgramContent) => {
          content = next
          shown.push({ at: clock(), content: next })
          return true
        },
        releaseHold: () => undefined,
        clearSlide: () => {
          content = null
          shown.push({ at: clock(), content: null })
        }
      },
      timer: { scheduleId: () => 'sched', startSession: () => undefined }
    }
  } as unknown as ServiceContext
  return { ctx, handlers, shown, up: () => content }
}
type Rig = ReturnType<typeof rig>

let director: ServiceModule
let second = 0
const T0 = new Date(2026, 11, 6, 9, 0, 0).getTime()
/** The seconds since the test began, to the millisecond: when a slide went up or came down. */
const clock = (): number => (Date.now() - T0) / 1000
/** The second the last sung word began. */
let lastSung = 0

const running = async (r: Rig): Promise<void> => {
  vi.resetModules()
  director = (await import('../../src/main/services/director')).default
  await director.register(r.ctx)
  await director.ready?.()
  await r.handlers.get('director:use')!('sched', 'worship')
  await r.handlers.get('director:start')!()
  await r.handlers.get('director:goToSegment')!(0)
}

/**
 * The room singing `text` once through: a voiced verdict for each second as it
 * ends (so the engine clock keeps time with the room, as in the replay) and two
 * words a second, each settled two seconds after it was sung; then two more
 * seconds for the last words to settle, the gate still hearing the last note.
 */
const sing = async (r: Rig, text: string): Promise<void> => {
  const words = text.split(/\s+/).filter(Boolean)
  const sungAt: Array<[string, number]> = []
  let w = 0
  while (w < words.length || sungAt.length) {
    await vi.advanceTimersByTimeAsync(1000)
    second += 1
    const d = r.ctx.services.director!
    d.onSound?.({ voiced: true, speech: false, atSeconds: second - 1, seconds: 1 })
    for (let k = 0; k < 2 && w < words.length; k += 1) {
      sungAt.push([words[w++], second + k / 2])
      lastSung = second + k / 2
    }
    const settled = sungAt.filter(([, at]) => at <= second - 2)
    if (settled.length) {
      d.onWords?.(settled, true)
      sungAt.splice(0, settled.length)
    }
  }
}

/** No singing for `seconds`: the gate hears no voice, and each second's re-read of the newest audio has no words. */
const instrumental = async (r: Rig, seconds: number): Promise<void> => {
  for (let s = 0; s < seconds; s += 1) {
    await vi.advanceTimersByTimeAsync(1000)
    second += 1
    const d = r.ctx.services.director!
    d.onSound?.({ voiced: false, speech: false, atSeconds: second - 1, seconds: 1 })
    d.onWords?.([], false)
  }
}

const lines = (slides: string[]): string => slides.join(' ').replace(/\n/g, ' ')
const slideUp = (r: Rig): number | null => {
  const up = r.up()
  return up?.type === 'slide' ? up.slideIndex : null
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  second = 0
  lastSung = 0
})

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('a song sung to its end comes down sooner than one that may be pausing', () => {
  it('comes down 15-25 s after the last words with its last slide up', async () => {
    const r = rig()
    await running(r)
    await sing(r, lines(A))
    expect(slideUp(r)).toBe(A.length - 1)
    const began = second
    await instrumental(r, 60)
    const down = r.shown.find((s) => s.at > began && s.content === null)
    expect(down).toBeDefined()
    expect(down!.at - lastSung).toBeGreaterThanOrEqual(15)
    expect(down!.at - lastSung).toBeLessThanOrEqual(25)
  }, 60_000)

  it('keeps the 45 s for a pause on any other slide', async () => {
    const r = rig()
    await running(r)
    await sing(r, lines(A.slice(0, 1)))
    const up = slideUp(r)
    expect(up).not.toBeNull()
    expect(up).toBeLessThan(A.length - 1)
    const began = second
    await instrumental(r, 60)
    const down = r.shown.find((s) => s.at > began && s.content === null)
    expect(down).toBeDefined()
    expect(down!.at - lastSung).toBeGreaterThanOrEqual(40)
  }, 60_000)

  it('keeps the 45 s when the screen went on to the last slide before any of it was sung', async () => {
    const r = rig()
    await running(r)
    // The slide before the last sung through: the next slide goes up on its last line, ahead of the room.
    await sing(r, lines(A.slice(0, A.length - 1)))
    const began = second
    await instrumental(r, 60)
    const shownLast = r.shown.some((s) => s.content?.type === 'slide' && s.content.slideIndex === A.length - 1)
    expect(shownLast).toBe(true)
    const down = r.shown.find((s) => s.at > began && s.content === null)
    expect(down).toBeDefined()
    expect(down!.at - lastSung).toBeGreaterThanOrEqual(40)
  }, 60_000)
})
