/**
 * Play on a clip that has run to its end starts it again, from wherever Play
 * came: the desk, a hotkey, the LAN API or the assistant. That takes the
 * clip's length. The library has it once the clip's preview is made; until
 * then the program reads it from the file. Commands are carried out in the
 * order they were sent, so a Play that waits on the file cannot land after
 * the Pause sent behind it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { MediaAsset, ProgramState, Settings } from '../../src/shared/types'
import { defaultSettings } from '@shared/defaults'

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

const { default: program } = await import('../../src/main/services/program')

type Handlers = Record<string, (...args: unknown[]) => Promise<unknown>>

const clip: MediaAsset = { id: 'clip', name: 'Clip A', kind: 'video', file: 'clip.mp4', mime: 'video/mp4', size: 1, tags: [], createdAt: 0 }
let handlers: Handlers
let settings: Settings
/** What the file's header says, as the media service reads it. */
let lengthOf: (id: string) => Promise<number | null>

const start = (): void => {
  settings = defaultSettings()
  handlers = {}
  program.register({
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => Promise<unknown>) => {
      handlers[key] = fn
    },
    emit: () => undefined,
    toast: vi.fn(),
    patchSettings: vi.fn(async () => settings),
    services: {
      media: { get: (id: string) => (id === clip.id ? clip : undefined), lengthOf: (id: string) => lengthOf(id) },
      library: { getItem: () => undefined }
    }
  } as unknown as ServiceContext)
}

const call = (key: string, ...args: unknown[]): Promise<unknown> => handlers[key](...args)
const state = async (): Promise<ProgramState> => (await call('program:state')) as ProgramState
const T0 = new Date('2026-10-18T10:00:00Z').getTime()

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  lengthOf = async () => 10
  start()
  await call('program:clear')
  await call('program:showMedia', { type: 'video', value: '', assetId: clip.id, loop: false })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Play on a clip the library has no length for', () => {
  it('starts it again once it has run past its end, by the length in its file', async () => {
    expect((await state()).mediaAt).toBe(T0)
    vi.setSystemTime(T0 + 15_000)
    await call('program:mediaTransport', { action: 'play' })
    expect((await state()).mediaAt).toBe(T0 + 15_000)
  })

  it('leaves one still playing where it is', async () => {
    vi.setSystemTime(T0 + 4_000)
    await call('program:mediaTransport', { action: 'play' })
    expect((await state()).mediaAt).toBe(T0)
  })

  it('leaves it as it was when the file says nothing either', async () => {
    lengthOf = async () => null
    vi.setSystemTime(T0 + 15_000)
    await call('program:mediaTransport', { action: 'play' })
    expect((await state()).mediaAt).toBe(T0)
  })

  it('carries out a Pause sent behind it after it, not before', async () => {
    let answer: (seconds: number) => void = () => undefined
    lengthOf = () => new Promise((done) => (answer = done))
    vi.setSystemTime(T0 + 15_000)
    const play = call('program:mediaTransport', { action: 'play' })
    const pause = call('program:mediaTransport', { action: 'pause' })
    await Promise.resolve()
    answer(10)
    await Promise.all([play, pause])
    const now = await state()
    expect(now.mediaAt).toBe(T0 + 15_000)
    expect(now.mediaPausedAt).toBe(0)
  })
})
