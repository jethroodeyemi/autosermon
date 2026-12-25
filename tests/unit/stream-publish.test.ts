/**
 * The stream's state goes to every window, the stream window painting the
 * stream among them, so it is sent when something in it has changed and not
 * on a clock.
 *
 * Automatic switching looks twice a second, and is on by default (Assist).
 * Every look used to send the whole state, on every install, a church that
 * has never added a camera included, and each sent state drew the Live page
 * and the stream window again. So did any change to the settings, a slider
 * dragged in Settings → Bible & AI among them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { Settings, StreamSettings, VideoInput } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'

vi.mock('../../src/main/windows', () => ({
  getStreamWindow: () => null,
  openStreamWindow: () => {
    throw new Error('no stream window in a unit test')
  },
  closeStreamWindow: () => undefined,
  hearStreamWindow: () => undefined
}))
vi.mock('../../src/main/closeGuard', () => ({ addLeaveCheck: () => undefined }))
vi.mock('../../src/main/log', () => ({ log: { info: () => undefined, warn: () => undefined, error: () => undefined } }))

const { default: stream } = await import('../../src/main/services/stream')

type Handler = (...args: unknown[]) => Promise<unknown>

interface Rig {
  sent: () => number
  setCameras: (video: VideoInput[]) => void
  setStream: (patch: Partial<StreamSettings>) => void
  setOther: () => void
  handlers: Map<string, Handler>
  program: { content: unknown; media: unknown }
}

let rig: Rig

const start = ({ cameras = [], ...over }: Partial<StreamSettings> & { cameras?: VideoInput[] } = {}): Rig => {
  let settings: Settings = defaultSettings()
  settings = { ...settings, inputs: { ...settings.inputs, video: cameras }, stream: { ...settings.stream, ...over } }
  const listeners: Array<(s: Settings) => void> = []
  const handlers = new Map<string, Handler>()
  let sent = 0
  const program = { content: null as unknown, media: null as unknown }
  const services: Record<string, unknown> = {
    program: { state: () => program },
    library: { getItem: (id: string) => (id.startsWith('song') ? { id, kind: 'song' } : { id, kind: 'presentation' }), macros: () => [] }
  }
  const change = (next: Settings): void => {
    settings = next
    for (const l of listeners) l(settings)
  }
  stream.register({
    settings: () => settings,
    onSettingsChanged: (l: (s: Settings) => void) => {
      listeners.push(l)
      return () => undefined
    },
    handle: (key: string, handler: Handler) => handlers.set(key, handler),
    emit: (e: { type: string }) => {
      if (e.type === 'stream:state') sent += 1
    },
    toast: () => undefined,
    patchSettings: async () => settings,
    paths: { models: 'Z:/no-such-folder' },
    services
  } as unknown as ServiceContext)
  return {
    sent: () => sent,
    setCameras: (video) => change({ ...settings, inputs: { ...settings.inputs, video } }),
    setStream: (patch) => change({ ...settings, stream: { ...settings.stream, ...patch } }),
    // A change somewhere else in the settings: a Bible & AI threshold.
    setOther: () => change({ ...settings, bible: { ...settings.bible, threshold: settings.bible.threshold + 1 } }),
    handlers,
    program
  }
}

const input = (id: string, name: string, device: string): VideoInput => ({ id, name, device, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false })
const camera = input('c1', 'Camera 1', 'USB Camera')

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  // No cameras and switching off: the service's clock stops.
  rig?.setCameras([])
  rig?.setStream({ auto: { ...defaultSettings().stream.auto, mode: 'off' } })
  // And what that sent goes, or the next test's sending waits behind it.
  vi.advanceTimersByTime(50)
  vi.useRealTimers()
})

describe('what the stream tells the windows', () => {
  it('with no camera added, nothing at all while it sits there', () => {
    rig = start()
    vi.advanceTimersByTime(50)
    const before = rig.sent()
    vi.advanceTimersByTime(10_000)
    expect(rig.sent() - before).toBe(0)
  })

  it('with cameras and switching on, a look that changes nothing sends nothing', () => {
    rig = start({ cameras: [camera] })
    vi.advanceTimersByTime(2_000)
    const before = rig.sent()
    vi.advanceTimersByTime(10_000)
    expect(rig.sent() - before).toBe(0)
  })

  it('a change elsewhere in the settings sends nothing; a change to the stream does', () => {
    rig = start({ cameras: [camera] })
    vi.advanceTimersByTime(2_000)
    const before = rig.sent()
    rig.setOther()
    rig.setOther()
    vi.advanceTimersByTime(50)
    expect(rig.sent() - before).toBe(0)
    rig.setCameras([camera, input('c2', 'Camera 2', 'Capture')])
    vi.advanceTimersByTime(50)
    expect(rig.sent() - before).toBe(1)
  })

  it('a suggestion it makes is sent, once', () => {
    // The camera is on air; a song asks for the slides.
    rig = start({
      cameras: [camera],
      auto: {
        ...defaultSettings().stream.auto,
        mode: 'assist',
        rules: [{ id: 'r1', enabled: true, kind: 'event', event: 'song', to: 'slides', holdSeconds: 30 }]
      }
    })
    // Past the shortest shot.
    vi.advanceTimersByTime(5_000)
    const before = rig.sent()
    rig.program.content = { type: 'slide', itemId: 'song-1', slideIndex: 0 }
    vi.advanceTimersByTime(600)
    expect(rig.sent() - before).toBe(1)
    vi.advanceTimersByTime(5_000)
    expect(rig.sent() - before).toBe(1)
  })

  it('a song begun before the first camera was added is not something that has just happened', async () => {
    const auto = {
      ...defaultSettings().stream.auto,
      mode: 'assist' as const,
      rules: [{ id: 'r1', enabled: true, kind: 'event' as const, event: 'song' as const, to: 'cam:c1', holdSeconds: 30 }]
    }
    // The slides are on air, and stay there when the camera is added.
    rig = start({ auto })
    rig.program.content = { type: 'slide', itemId: 'song-early', slideIndex: 0 }
    vi.advanceTimersByTime(2_000)
    rig.setCameras([camera])
    // Past the shortest shot, well inside the rule's 30 seconds.
    vi.advanceTimersByTime(5_000)
    const now = (await rig.handlers.get('stream:state')!()) as { auto: { suggestion: unknown } }
    expect(now.auto.suggestion).toBeNull()
    // The next song is.
    rig.program.content = { type: 'slide', itemId: 'song-next', slideIndex: 0 }
    vi.advanceTimersByTime(600)
    const after = (await rig.handlers.get('stream:state')!()) as { auto: { suggestion: { source: string } | null } }
    expect(after.auto.suggestion?.source).toBe('cam:c1')
  })

  it('what the stream window sees is sent when it changes what the page shows, not with every reading', async () => {
    rig = start({ cameras: [camera] })
    vi.advanceTimersByTime(2_000)
    const before = rig.sent()
    const see = rig.handlers.get('stream:engineSignals')!
    await see({ 'cam:c1': { people: 2, motion: 0.301 } })
    vi.advanceTimersByTime(50)
    expect(rig.sent() - before).toBe(1)
    // The same people, the same movement in whole percent.
    await see({ 'cam:c1': { people: 2, motion: 0.304 } })
    await see({ 'cam:c1': { people: 2, motion: 0.298 } })
    vi.advanceTimersByTime(50)
    expect(rig.sent() - before).toBe(1)
    await see({ 'cam:c1': { people: 3, motion: 0.3 } })
    vi.advanceTimersByTime(50)
    expect(rig.sent() - before).toBe(2)
  })
})
