/**
 * The singing a verse is held back for, and the talking it is not.
 *
 * Off the verse audit of 8 Dec 2026: a reference said outright was held as
 * sung eight times in four services — "John chapter 5 reading from verse 6"
 * twelve seconds late over a minute three quarters voiced, and "Revelations
 * chapter 3, from verse 1 to 3" while the worship song's slide was still up.
 * In every one the voice gate had called most of the seconds before it speech.
 * `singingNow` is what the screens hold verses back on; the room talking now
 * is not the room singing.
 *
 * Driven through the director module itself, as director-session-context
 * does, with the gate's verdicts a second at a time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type { DirectorState, MainEvent, Schedule, Session } from '../../src/shared/types'
import type { SoundReport } from '../../src/main/services/transcription/sound-shape'
import { defaultSettings } from '../../src/shared/defaults'

const taps = vi.hoisted(() => new Set<(event: MainEvent) => void>())
vi.mock('../../src/main/ipc', () => ({
  onMainEvent: (listener: (event: MainEvent) => void) => {
    taps.add(listener)
    return () => void taps.delete(listener)
  }
}))

const session = (id: string, name: string, kind: Session['kind']): Session =>
  ({ id, name, kind, duration: 1800, triggered: false }) as Session

const rig = () => {
  const settings = defaultSettings()
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const states: DirectorState[] = []
  const ctx = {
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    emit: (event: MainEvent) => {
      if (event.type === 'director:state') states.push(event.state)
    },
    toast: () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    services: {
      library: {
        snapshot: async () => ({
          items: [],
          playlists: [],
          schedules: [
            {
              id: 'sched',
              name: 'Sunday',
              sessions: [session('s-praise', 'Praise & Worship', 'praise'), session('s-word', 'Sermon', 'word')],
              createdAt: 0,
              updatedAt: 0
            } as unknown as Schedule
          ]
        }),
        getItem: () => undefined
      },
      program: { state: () => ({ content: null }), show: () => true, releaseHold: () => undefined, clearSlide: () => undefined },
      timer: { scheduleId: () => 'sched', startSession: () => undefined }
    }
  } as unknown as ServiceContext
  return { ctx, handlers, states }
}
type Rig = ReturnType<typeof rig>

let director: ServiceModule
let second = 0

const running = async (r: Rig): Promise<void> => {
  vi.resetModules()
  director = (await import('../../src/main/services/director')).default
  await director.register(r.ctx)
  await director.ready?.()
  await r.handlers.get('director:use')!('sched', null)
  await r.handlers.get('director:start')!()
}

/** The gate's verdicts, a second each: 'v' voiced (sung), 's' speech, 'f' flat. */
const hear = async (r: Rig, verdicts: string): Promise<void> => {
  for (const v of verdicts) {
    await vi.advanceTimersByTimeAsync(1000)
    second += 1
    const sound: SoundReport = { voiced: v === 'v', speech: v === 's', atSeconds: second, seconds: 1 } as SoundReport
    r.ctx.services.director!.onSound!(sound)
  }
}

const singingNow = async (r: Rig): Promise<boolean> => ((await r.handlers.get('director:state')!()) as DirectorState).singingNow

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 8, 9, 0, 0))
  second = 0
})

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('singingNow and the room talking', () => {
  it('is true over a minute the room sings', async () => {
    const r = rig()
    await running(r)
    await hear(r, 'v'.repeat(45))
    expect(await singingNow(r)).toBe(true)
  })

  it('is false once the gate hears more talking than singing (NkwBbg 26:14: five of ten seconds speech, four sung)', async () => {
    const r = rig()
    await running(r)
    await hear(r, 'v'.repeat(45))
    await hear(r, 'vsvsfvsvss')
    expect(await singingNow(r)).toBe(false)
  })

  it('tells the screens at once, not on the next tick', async () => {
    const r = rig()
    await running(r)
    await hear(r, 'v'.repeat(45))
    await hear(r, 'ssssss')
    expect(r.states.at(-1)?.singingNow).toBe(false)
  })

  it('stays true for a word or two said over the singing', async () => {
    const r = rig()
    await running(r)
    await hear(r, 'v'.repeat(45))
    await hear(r, 'vvsvvssvvv')
    expect(await singingNow(r)).toBe(true)
  })

  it('stays true while the voiced seconds still outnumber the spoken ones', async () => {
    const r = rig()
    await running(r)
    await hear(r, 'v'.repeat(45))
    await hear(r, 'svvsvsvvsf')
    expect(await singingNow(r)).toBe(true)
  })

  it('comes back as soon as the singing does', async () => {
    const r = rig()
    await running(r)
    await hear(r, 'v'.repeat(45))
    await hear(r, 'ssssssss')
    expect(await singingNow(r)).toBe(false)
    await hear(r, 'vvvvvvvv')
    expect(await singingNow(r)).toBe(true)
  })
})
