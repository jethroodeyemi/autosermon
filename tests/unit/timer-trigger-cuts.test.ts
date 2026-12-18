/**
 * Auto play's trigger slide cuts in, as every slide the app puts up by itself
 * does; a session an operator starts keeps its slide's transition.
 *
 * When a session's countdown runs out with auto play on, the timer starts the
 * next one and puts its trigger slide up. It went up as if an operator had sent
 * it, so it faded in over its 220 ms while every other slide the app puts up by
 * itself cuts (program.ts show). What is pinned here:
 *
 *  - the clock running out puts the trigger slide up with a cut, its actions
 *    still run, and it makes no claim on the screens;
 *  - Start on a row is a hand on the service: its slide keeps its fade;
 *  - a cut that claims nothing is still replaced by the operator's next slide.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings } from '../../src/shared/defaults'
import type { Schedule, Session, Settings } from '../../src/shared/types'

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
  }
  return {
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const FADE = { kind: 'fade', duration: 220 }
const CUT = { kind: 'none', duration: 0 }

const slideOf = (id: string) => ({ id, kind: 'text', background: { type: 'solid', value: '#000' }, layers: [], transition: FADE })

describe('a slide the app puts up with a cut and no claim', () => {
  type Screens = NonNullable<ServiceContext['services']['program']>
  let screens: Screens

  beforeAll(async () => {
    const { default: program } = await import('../../src/main/services/program')
    const services: Record<string, unknown> = {}
    const settings = defaultSettings()
    program.register({
      settings: () => settings,
      onSettingsChanged: () => () => undefined,
      handle: () => undefined,
      emit: () => undefined,
      toast: () => undefined,
      patchSettings: async () => settings,
      services
    } as unknown as ServiceContext)
    screens = services.program as Screens
  })

  it('cuts in, and the operator’s next slide still replaces it with its own fade', () => {
    const up = { type: 'slide', itemId: 'item-b', slideIndex: 0, slide: slideOf('sb') } as never
    expect(screens.show(up, { actions: true, cut: true } as never)).toBe(true)
    expect(screens.state().transition).toEqual(CUT)
    const next = { type: 'slide', itemId: 'item-b', slideIndex: 1, slide: slideOf('sb2') } as never
    expect(screens.show(next)).toBe(true)
    expect(screens.state().transition).toEqual(FADE)
    expect((screens.state().content as { slideIndex: number }).slideIndex).toBe(1)
  })
})

describe('the timer starting a session with a trigger slide', () => {
  const T0 = new Date(2026, 11, 20, 10, 0, 0).getTime()
  let root = ''
  let timer: Awaited<typeof import('../../src/main/services/timer')>['default']
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const call = async <T,>(key: string, ...args: unknown[]): Promise<T> => (await handlers.get(key)!(...args)) as T
  const shows: Array<{ itemId: string; opts: Record<string, unknown> | undefined }> = []
  const settings: Settings = defaultSettings()
  let ctx: ServiceContext
  const items: Record<string, unknown> = {
    'item-b': { id: 'item-b', slides: [slideOf('sb')], arrangement: [] },
    'item-c': { id: 'item-c', slides: [slideOf('sc')], arrangement: [] }
  }

  beforeAll(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    root = mkdtempSync(join(tmpdir(), 'timer-trigger-'))
    ctx = {
      paths: { root },
      handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
      emit: () => undefined,
      toast: () => undefined,
      settings: () => settings,
      services: {
        // A schedule the library does not hold: the timer writes nothing back.
        library: { getItem: (id: string) => items[id], getSchedule: () => undefined },
        program: {
          state: () => ({ stageMessage: null }),
          setStageMessage: () => undefined,
          clearSlide: () => undefined,
          show: (content: { itemId: string }, opts?: Record<string, unknown>) => {
            shows.push({ itemId: content.itemId, opts })
            return true
          }
        }
      }
    } as unknown as ServiceContext
    timer = (await import('../../src/main/services/timer')).default
    await timer.register(ctx)
    const parts: Session[] = [
      { id: 'a', name: 'a', duration: 10, triggered: false },
      { id: 'b', name: 'b', duration: 60, triggered: false, triggerItemId: 'item-b', triggerSlideIndex: 0 },
      { id: 'c', name: 'c', duration: 60, triggered: false, triggerItemId: 'item-c', triggerSlideIndex: 0 }
    ]
    await call('timer:setSchedule', { id: 'sched', name: 'Sunday', sessions: parts, updatedAt: 0 } as unknown as Schedule)
    await call('timer:set', { autoPlay: true })
  })

  afterAll(async () => {
    await timer.dispose?.()
    vi.useRealTimers()
    rmSync(root, { recursive: true, force: true })
  })

  it('cuts the slide in when the clock running out starts the session', () => {
    ctx.services.timer!.startSession('a')
    vi.advanceTimersByTime(10_500)
    const auto = shows.filter((s) => s.itemId === 'item-b')
    expect(auto).toHaveLength(1)
    expect(auto[0].opts).toEqual({ actions: true, cut: true })
  })

  it('keeps the slide’s own transition when an operator starts the session', async () => {
    await call('timer:startSession', 'c')
    const byHand = shows.filter((s) => s.itemId === 'item-c')
    expect(byHand).toHaveLength(1)
    expect(byHand[0].opts).toEqual({ actions: true })
    await call('timer:pause')
  })
})
