/**
 * The stream window going while something is made in it, with a pretend
 * window: one that hangs is opened again, and nothing waits for the answer of
 * a window that has gone. Until 25 Dec 2026 a page that hung, or a crash the
 * system was slow to tell of, left the app saying it recorded, and a Stop
 * waiting for good. A real window that hangs is spec 55.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { Settings } from '../../src/shared/types'
import type { StreamCapture } from '../../src/main/services/stream'
import { defaultSettings } from '../../src/shared/defaults'

/** A page that answers what it is asked, until it hangs. */
class Page {
  hangs = false
  asked: string[] = []
  private late: Array<() => void> = []
  private gone: ((e: unknown, details: { reason: string }) => void) | null = null
  readonly webContents = {
    on: (_event: string, fn: (e: unknown, details: { reason: string }) => void): void => {
      this.gone = fn
    },
    executeJavaScript: (code: string): Promise<unknown> => {
      this.asked.push(code)
      if (this.hangs) return new Promise((resolve) => this.late.push(() => resolve(undefined)))
      return Promise.resolve(code.includes('.prepare(') ? { video: 'video/mp4', audio: null } : undefined)
    }
  }
  /** Goes on after a while, with what it was asked meanwhile. */
  recover(): void {
    this.hangs = false
    for (const answer of this.late.splice(0)) answer()
  }
  crash(): void {
    this.hangs = true
    this.gone?.({}, { reason: 'crashed' })
  }
}

let opened: Page[] = []
let page: Page | null = null
vi.mock('../../src/main/windows', () => ({
  getStreamWindow: () => page,
  openStreamWindow: () => {
    if (!page) opened.push((page = new Page()))
    return page
  },
  closeStreamWindow: () => {
    page = null
  },
  hearStreamWindow: () => undefined,
  getProjectionWindow: () => null
}))
vi.mock('../../src/main/closeGuard', () => ({ addLeaveCheck: () => undefined }))
vi.mock('../../src/main/log', () => ({ log: { info: () => undefined, warn: () => undefined, error: () => undefined } }))

const { default: stream } = await import('../../src/main/services/stream')

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
const windowLost = vi.fn()
const call = (key: string, ...args: unknown[]): Promise<unknown> => handlers.get(key)!(...args)
/** The page says it has loaded. */
const loaded = (): Promise<unknown> => call('stream:engineStatus', { ready: true, devices: {}, h264: true, recording: null, cameras: {} })
let capture: StreamCapture

beforeEach(() => {
  vi.useFakeTimers()
  opened = []
  page = null
  windowLost.mockClear()
  const settings: Settings = defaultSettings()
  const services: Record<string, unknown> = {
    program: { state: () => ({ content: null, media: null }) },
    library: { getItem: () => null, macros: () => [] },
    recorder: { windowLost, refresh: () => undefined }
  }
  stream.register({
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, handler: (...args: unknown[]) => Promise<unknown>) => handlers.set(key, handler),
    emit: () => undefined,
    toast: () => undefined,
    patchSettings: async () => settings,
    paths: { models: 'Z:/no-such-folder' },
    services
  } as unknown as ServiceContext)
  capture = (services.stream as { capture: StreamCapture }).capture
})
afterEach(async () => {
  await stream.dispose?.()
  vi.useRealTimers()
})

describe('the stream window', () => {
  it('that answers is left alone', async () => {
    await call('stream:watch', true)
    await loaded()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(opened).toHaveLength(1)
    expect(opened[0]!.asked.length).toBeGreaterThan(20)
    expect(windowLost).not.toHaveBeenCalled()
  })

  it('that hangs is closed and opened again, and the recorder is told once', async () => {
    await call('stream:watch', true)
    await loaded()
    await vi.advanceTimersByTimeAsync(20_000)
    opened[0]!.hangs = true
    await vi.advanceTimersByTimeAsync(9_000)
    expect(opened).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(7_000)
    expect(opened).toHaveLength(2)
    expect(windowLost).toHaveBeenCalledTimes(1)
    // The new one is well.
    await loaded()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(opened).toHaveLength(2)
    expect(windowLost).toHaveBeenCalledTimes(1)
  })

  it('that is only slow for a few seconds is left alone', async () => {
    await call('stream:watch', true)
    await loaded()
    for (let n = 0; n < 5; n++) {
      opened[0]!.hangs = true
      await vi.advanceTimersByTimeAsync(8_000)
      opened[0]!.recover()
      await vi.advanceTimersByTimeAsync(5_000)
    }
    expect(opened).toHaveLength(1)
  })

  it('that is still loading is not asked', async () => {
    await call('stream:watch', true)
    opened[0]!.hangs = true
    await vi.advanceTimersByTimeAsync(40_000)
    expect(opened).toHaveLength(1)
    expect(opened[0]!.asked).toEqual([])
  })

  it('that hangs does not keep a Stop waiting', async () => {
    const readied = capture.prepare(1, { videoKbps: 6000, audioOnly: false })
    await loaded()
    await vi.advanceTimersByTimeAsync(100)
    await readied
    await capture.start(1)
    opened[0]!.hangs = true
    const stopped = capture.stop(1).then(
      () => 'stopped',
      (err: Error) => err.message
    )
    await vi.advanceTimersByTimeAsync(16_000)
    expect(await stopped).toBe('The stream window stopped responding.')
  })

  it('that crashes ends what waits for it at once', async () => {
    const readied = capture.prepare(1, { videoKbps: 6000, audioOnly: false })
    await loaded()
    await vi.advanceTimersByTimeAsync(100)
    await readied
    opened[0]!.hangs = true
    const begun = capture.start(1).then(
      () => 'started',
      (err: Error) => err.message
    )
    opened[0]!.crash()
    expect(await begun).toBe('The stream window stopped responding.')
    expect(windowLost).toHaveBeenCalledTimes(1)
  })

  it('is asked nothing more once it has closed', async () => {
    await call('stream:watch', true)
    await loaded()
    await vi.advanceTimersByTimeAsync(12_000)
    await call('stream:watch', false)
    expect(page).toBeNull()
    const asked = opened[0]!.asked.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(opened).toHaveLength(1)
    expect(opened[0]!.asked).toHaveLength(asked)
    expect(windowLost).not.toHaveBeenCalled()
  })
})
