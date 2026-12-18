/**
 * A slide the song follower moves the room onto by time alone goes up at the
 * step of the engine clock where the move falls due (song-follower.ts DT), not
 * up to a quarter of a second after it.
 *
 * Where time alone puts the room changes only at the follower's steps. The
 * director asked the follower every 250 ms from whenever the song was entered,
 * so a move by time alone went up as much as 250 ms after its step, 125 ms on
 * average. Now it asks at each step as the engine clock reaches it.
 *
 * Driven through the director module as tests/asr/director-pass.test.ts feeds
 * it: a gate verdict on each second, and the words sung settled two seconds
 * later, handed over 130 ms into a second. The lyrics are made-up phrases.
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

/** Four slides of two lines, four words a line. */
const A = [
  'marble heron wading slowly\ncobalt thimble spinning bright',
  'saffron trolley humming loudly\nvelvet compass turning north',
  'amber lighthouse blinking softly\nwillow basket floating down',
  'granite falcon circling high\nlinen banner rippling wide'
]

const session = (id: string, name: string, kind: Session['kind'], over: Partial<Session> = {}): Session =>
  ({ id, name, kind, duration: 1800, triggered: false, ...over }) as Session

/** Milliseconds into each second the settled words are handed over. */
const PHASE = 130

let director: ServiceModule
let second = 0
let began = 0

const rig = () => {
  const settings: Settings = defaultSettings()
  const library = {
    items: [song('a', A)],
    playlists: [{ id: 'worship', name: 'Worship', itemIds: ['a'] } as Playlist],
    schedules: [
      {
        id: 'sched',
        name: 'Sunday',
        sessions: [session('s-praise', 'Praise & Worship', 'praise', { playlistId: 'worship' })],
        createdAt: 0,
        updatedAt: 0
      } as unknown as Schedule
    ]
  }
  let content: ProgramContent | null = null
  /** Every slide put up, with the milliseconds since the room began. */
  const shown: Array<{ ms: number; slide: number | null }> = []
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
          shown.push({ ms: Date.now() - began, slide: next.type === 'slide' ? next.slideIndex : null })
          return true
        },
        releaseHold: () => undefined,
        clearSlide: () => {
          content = null
          shown.push({ ms: Date.now() - began, slide: null })
        }
      },
      timer: { scheduleId: () => 'sched', startSession: () => undefined }
    }
  } as unknown as ServiceContext
  return { ctx, handlers, shown }
}
type Rig = ReturnType<typeof rig>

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
 * The room sings the song through `times` times, each line's four words half a
 * second apart and then held for three seconds (the pace the follower expects):
 * a voiced gate verdict at each second, the words settled two seconds after
 * they were sung and handed over PHASE ms into the second.
 */
const singSong = async (r: Rig, times: number): Promise<void> => {
  const d = r.ctx.services.director!
  const sung: Array<[string, number]> = []
  let t = second + 1
  for (let k = 0; k < times; k += 1)
    for (const slide of A)
      for (const line of slide.split('\n')) {
        line.split(' ').forEach((w, i) => sung.push([w, t + i * 0.5]))
        t += 5
      }
  const end = t + 4
  while (second < end) {
    await vi.advanceTimersByTimeAsync(PHASE)
    const settled = sung.filter(([, at]) => at <= second + PHASE / 1000 - 2)
    if (settled.length) {
      d.onWords?.(settled, true)
      sung.splice(0, settled.length)
    }
    await vi.advanceTimersByTimeAsync(1000 - PHASE)
    second += 1
    // The verdict for the second just heard: the engine clock is then `second`.
    d.onSound?.({ voiced: true, speech: false, atSeconds: second - 1, seconds: 1 })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 6, 9, 0, 0))
  second = 0
  began = Date.now()
})

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('the song follower is asked at each step of the engine clock', () => {
  it('puts up a slide that time alone moves the room onto at the step it falls due', async () => {
    const r = rig()
    await running(r)
    await singSong(r, 2)
    const entry = r.shown.findIndex((s) => s.slide !== null)
    expect(entry).toBeGreaterThanOrEqual(0)
    const moves = r.shown.slice(entry + 1).filter((s) => s.slide !== null)
    expect(moves.length).toBeGreaterThan(3)
    // Into its second: 130 ms is when words were handed over; every other move was the follower asked on time alone.
    const onTime = moves.filter((m) => m.ms % 1000 !== PHASE)
    expect(onTime.length).toBeGreaterThan(0)
    // Each at a step of the engine clock (verdicts on the second, steps of a quarter second), never between two.
    for (const m of onTime) expect(m.ms % 250).toBe(0)
  }, 30_000)
})
