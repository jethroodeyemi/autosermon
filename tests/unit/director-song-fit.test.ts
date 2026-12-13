/**
 * A song stays up only while the room is singing it.
 *
 * Replayed on 6 Dec 2026: a praise song stayed up over ten minutes of singing
 * that was not its words (57 slide changes), and in the sermon the next item's
 * song was entered on the preaching and turned for thirty minutes, because the
 * gate calls a preacher's voice sung on a second here and there. Now:
 *   - the room's newest words must fit the song up, or the follower holds and,
 *     after 30 s of words that are not the song's, the song comes down;
 *   - 45 s after three of the song's words were last heard in its order,
 *     the song comes down, whatever single words of it are still heard;
 *   - in a part that does not sing, songs are entered and turned only while
 *     half the gate's verdicts of the last ten seconds are voiced.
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
/** Words of no song: what the room sings when it sings something the library does not have. */
const OTHER =
  'crimson parade tumbling across glassy meadows brightly dancing ivory carousel spinning golden ribbons twirling scarlet feathers floating'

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
          shown.push({ at: second, content: next })
          return true
        },
        releaseHold: () => undefined,
        clearSlide: () => {
          content = null
          shown.push({ at: second, content: null })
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

/** A running service, put in its praise item as the operator does (the director alone places it after half a minute of singing). */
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
 * The room for `seconds`: the gate's verdict each second (voiced on the seconds
 * `voiced` says), and `text`'s words two a second, each settled two seconds
 * after it was sung, as the engine hands them over.
 */
const room = async (r: Rig, seconds: number, text: string, voiced: (s: number) => boolean = () => true): Promise<void> => {
  const words = text.split(/\s+/).filter(Boolean)
  let w = 0
  const sungAt: Array<[string, number]> = []
  for (let s = 0; s < seconds; s += 1) {
    await vi.advanceTimersByTimeAsync(1000)
    second += 1
    const d = r.ctx.services.director!
    d.onSound?.({ voiced: voiced(s), speech: !voiced(s), atSeconds: second, seconds: 1 })
    for (let k = 0; k < 2; k += 1) sungAt.push([words[w++ % words.length], second + k / 2])
    const settled = sungAt.filter(([, at]) => at <= second - 2)
    if (settled.length) {
      d.onWords?.(settled, true)
      sungAt.splice(0, settled.length)
    }
  }
}

const lines = (slides: string[]): string => slides.join(' ').replace(/\n/g, ' ')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 6, 9, 0, 0))
  second = 0
})

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('a song stays up only while the room sings it', () => {
  it('enters the song the room sings in a part that sings', async () => {
    const r = rig()
    await running(r)
    await room(r, 25, lines(A))
    const up = r.up()
    expect(up?.type === 'slide' && up.itemId).toBe('a')
  })

  it('holds the slide and then takes the song down when the room sings words that are not its own', async () => {
    const r = rig()
    await running(r)
    await room(r, 25, lines(A))
    expect(r.up()?.type).toBe('slide')
    const began = second
    await room(r, 60, OTHER)
    // Its words reach the follower two seconds late and the fit turns on a dozen of them: from then on no slide of
    // the song is turned on the other singing, and the song is down within 30 s more.
    const turned = r.shown.filter((s) => s.at > began + 8 && s.content !== null)
    expect(turned).toEqual([])
    const down = r.shown.find((s) => s.at > began && s.content === null)
    expect(down).toBeDefined()
    expect(down!.at - began).toBeLessThanOrEqual(45)
    expect(r.up()).toBeNull()
  })

  it('keeps a song the room goes on singing', async () => {
    const r = rig()
    await running(r)
    await room(r, 25, lines(A))
    await room(r, 60, lines(A))
    expect(r.up()?.type).toBe('slide')
  })

  it('does not enter or turn a song on the preaching in the sermon', async () => {
    const r = rig()
    await running(r)
    await r.handlers.get('director:goToSegment')!(1)
    const from = r.shown.length
    // The preacher quotes the second song's words; the gate calls one second in five voiced.
    await room(r, 60, lines(B), (s) => s % 5 === 0)
    expect(r.shown.slice(from).filter((s) => s.content?.type === 'slide').length).toBe(0)
  })

  it('takes a song down 45 s after the room last sang three of its words in order', async () => {
    const r = rig()
    await running(r)
    await room(r, 25, lines(A))
    expect(r.up()?.type).toBe('slide')
    const began = second
    // Another song not in the library that shares a word of the song up on every other word, never two in a row.
    const shared = lines(A).split(' ')
    const other = OTHER.split(' ').flatMap((w, i) => [w, shared[(i * 5) % shared.length]]).join(' ')
    await room(r, 100, other)
    const down = r.shown.find((s) => s.at > began && s.content === null)
    expect(down).toBeDefined()
    // Its last words in order reach the follower two seconds late; 45 s on from those it comes down.
    expect(down!.at - began).toBeGreaterThanOrEqual(40)
    expect(down!.at - began).toBeLessThanOrEqual(55)
  })

  it('takes a song entered on its first words down 20 s later when nothing more of it is heard in order', async () => {
    const r = rig()
    await running(r)
    // The first line of the song, long enough for its words in order to enter it, and then other singing.
    await room(r, 6, A[0].split('\n')[0])
    await room(r, 4, OTHER)
    const entered = r.shown.find((s) => s.content !== null)
    expect(entered).toBeDefined()
    await room(r, 40, OTHER)
    const down = r.shown.find((s) => s.at > entered!.at && s.content === null)
    expect(down).toBeDefined()
    // Twenty seconds after it went up, not the 45 s a song the room had been singing gets.
    expect(down!.at - entered!.at).toBeGreaterThanOrEqual(18)
    expect(down!.at - entered!.at).toBeLessThanOrEqual(26)
  })
})
