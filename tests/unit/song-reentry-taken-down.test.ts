/**
 * A song the room was found not to be singing stays down until the room sings
 * it again.
 *
 * The spotter judges the newest 16 s of words it heard, whenever they were
 * heard: through an instrumental nothing new comes, so those are the song's
 * own words from before. While the song is up they clear only the switch bar
 * of another song; once the 45 s watch or probation takes it down they face
 * the lower entry bar, and the song went straight back up on them (replayed,
 * 17 Dec 2026: A85I 1.5 s after the 45 s watch, WMmJ 2.6 s after probation,
 * both songs nobody sang). Now it goes back up only on three of its words in
 * order sung after it came down.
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

/** A running service, put in its praise item as the operator does. */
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
 * The room singing `text` for `seconds`: a voiced verdict for each second as it
 * ends (so the engine clock keeps time with the room, as in the replay) and two
 * words a second, each settled two seconds after it was sung.
 */
const sing = async (r: Rig, seconds: number, text: string): Promise<void> => {
  const words = text.split(/\s+/).filter(Boolean)
  let w = 0
  const sungAt: Array<[string, number]> = []
  for (let s = 0; s < seconds; s += 1) {
    await vi.advanceTimersByTimeAsync(1000)
    second += 1
    const d = r.ctx.services.director!
    d.onSound?.({ voiced: true, speech: false, atSeconds: second - 1, seconds: 1 })
    for (let k = 0; k < 2; k += 1) sungAt.push([words[w++ % words.length], second + k / 2])
    const settled = sungAt.filter(([, at]) => at <= second - 2)
    if (settled.length) {
      d.onWords?.(settled, true)
      sungAt.splice(0, settled.length)
    }
  }
}

/** An instrumental for `seconds`: the gate hears no voice, and each second's re-read of the newest audio has no words. */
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
const songUp = (r: Rig): string | null => {
  const up = r.up()
  return up?.type === 'slide' ? up.itemId : null
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  second = 0
})

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('a song taken down for want of singing stays down until it is sung again', () => {
  it('after the 45 s watch, not on the words it was last sung with', async () => {
    const r = rig()
    await running(r)
    await sing(r, 25, lines(A))
    expect(songUp(r)).toBe('a')
    const began = second
    await instrumental(r, 70)
    const down = r.shown.find((s) => s.at > began && s.content === null)
    expect(down).toBeDefined()
    // Nothing of it was sung since: it stays down through the rest of the instrumental.
    expect(r.shown.filter((s) => s.at > down!.at && s.content !== null)).toEqual([])
    expect(songUp(r)).toBeNull()
    // The room sings it again: it goes back up.
    await sing(r, 15, lines(A))
    expect(songUp(r)).toBe('a')
  }, 60_000)

  it('after probation, not on the words it was entered on', async () => {
    const r = rig()
    await running(r)
    // The song's first line, long enough for its words in order to enter it, and then nothing more of it.
    await sing(r, 6, A[0].split('\n')[0])
    const entered = r.shown.find((s) => s.content !== null)
    expect(entered).toBeDefined()
    await instrumental(r, 40)
    const down = r.shown.find((s) => s.at > entered!.at && s.content === null)
    expect(down).toBeDefined()
    expect(r.shown.filter((s) => s.at > down!.at && s.content !== null)).toEqual([])
    expect(songUp(r)).toBeNull()
  }, 60_000)
})
