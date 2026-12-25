/**
 * What a recording has sent of itself at any moment, which is what is left of
 * it if its window crashes; and the picture it is made from.
 *
 * Chromium's recorder holds what it has written until the next thing it
 * writes, and an MP4 is written once a key frame. So each second waited for
 * the one after it, and one key frame early or late made that two: on 25 Dec
 * 2026 a crash three and a half seconds into a recording left a file with no
 * picture in it at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** A recorder that lets go of what it has written as Chromium's does. */
class Recorder {
  static made: Recorder[] = []
  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  mimeType = 'video/mp4'
  asked = 0
  ondataavailable: ((e: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void) | null = null
  onstop: (() => void) | null = null
  private held: number[] = []
  private piece = 0
  private since = 0
  constructor(readonly stream: unknown) {
    Recorder.made.push(this)
  }
  start(ms: number): void {
    this.state = 'recording'
    this.piece = ms
    this.since = Date.now()
  }
  pause(): void {
    this.state = 'paused'
  }
  resume(): void {
    this.state = 'recording'
  }
  write(...bytes: number[]): void {
    this.held.push(...bytes)
    if (Date.now() <= this.since + this.piece) return
    this.since = Date.now()
    this.letGo()
  }
  requestData(): void {
    if (this.state === 'inactive') throw new Error('InvalidStateError')
    this.asked += 1
    this.letGo()
  }
  stop(): void {
    this.state = 'inactive'
    this.letGo()
    this.onstop?.()
  }
  private letGo(): void {
    const bytes = new Uint8Array(this.held)
    this.held = []
    this.ondataavailable?.({ data: { size: bytes.length, arrayBuffer: async () => bytes.buffer } })
  }
}

let sent: number[] = []
let streamed = 0

vi.mock('../../src/renderer/src/live/formats', () => ({
  STREAM_H264: 'video/webm;codecs=h264,opus',
  STREAM_VP8: 'video/webm;codecs=vp8,opus',
  canRecordH264: () => true,
  forgetFormats: () => undefined,
  provenFormat: async () => 'video/mp4'
}))

const { Capture } = await import('../../src/renderer/src/live/capture')

const track = { stop: () => undefined }
const picture = { getVideoTracks: () => [track], getTracks: () => [track] }
const size = { width: 1920, height: 1080, fps: 30 }

/** The clock on by this much, and everything that was waiting for it done. */
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

let capture: InstanceType<typeof Capture>
beforeEach(() => {
  vi.useFakeTimers()
  sent = []
  streamed = 0
  Recorder.made = []
  vi.stubGlobal('MediaRecorder', Recorder)
  vi.stubGlobal('MediaStream', class {})
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: async () => picture } })
  vi.stubGlobal('window', {
    autosermon: {
      'recorder:writeChunk': async (_take: number, _part: string, piece: ArrayBuffer) => void sent.push(...new Uint8Array(piece)),
      'stream:engineChunk': async () => void (streamed += 1)
    }
  })
  capture = new Capture({ element: () => null, sound: () => [], failed: () => undefined, changed: () => undefined })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const begin = async (): Promise<Recorder> => {
  await capture.prepare({ ...size, take: 1, videoKbps: 8000, audioOnly: false })
  capture.start(1)
  const [recorder] = Recorder.made
  await pass(70)
  recorder.write(0)
  return recorder
}

describe('what a recording has sent', () => {
  it('has each second as soon as it is written, not a second later', async () => {
    const recorder = await begin()
    await pass(1000)
    recorder.write(1)
    recorder.write(2, 3)
    await pass(250)
    expect(sent).toEqual([0, 1, 2, 3])
  })

  it('has it when a key frame comes a moment early', async () => {
    const recorder = await begin()
    await pass(1000)
    recorder.write(1)
    recorder.write(2, 3)
    await pass(999)
    recorder.write(4)
    recorder.write(5, 6)
    await pass(250)
    expect(sent).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('has what was written before a pause', async () => {
    const recorder = await begin()
    await pass(900)
    recorder.write(1)
    capture.pause(1, true)
    await pass(250)
    expect(sent).toEqual([0, 1])
  })

  it('is all of it once stopped, and nothing more is asked for', async () => {
    const recorder = await begin()
    await pass(900)
    recorder.write(1, 2)
    await capture.stop(1)
    expect(sent).toEqual([0, 1, 2])
    const { asked } = recorder
    // As long as it is waited for at the most.
    await pass(10_000)
    expect(recorder.asked).toBe(asked)
    expect(vi.getTimerCount()).toBe(0)
  })
})

/** A page's track of itself: what of it has come, and what happens once it is cut. */
const pageTrack = (cut: (frame: (width: number, height: number) => void) => Promise<void>) => {
  const waiting: Array<{ width: number; height: number }> = []
  let wake: () => void = () => undefined
  let closed = false
  const seen = { looked: false, open: 0 }
  const frame = (width: number, height: number): void => {
    // As Chromium does: of those not looked at yet, the newest is kept.
    waiting.splice(0, 1, { width, height })
    wake()
  }
  const read = async (): Promise<{ done: boolean; value?: unknown }> => {
    while (!closed && waiting.length === 0) await new Promise<void>((resolve) => (wake = resolve))
    const next = waiting.shift()
    if (closed || !next) return { done: true }
    seen.open += 1
    return { done: false, value: { displayWidth: next.width, displayHeight: next.height, close: () => void (seen.open -= 1) } }
  }
  vi.stubGlobal('CropTarget', { fromElement: async () => ({}) })
  vi.stubGlobal(
    'MediaStreamTrackProcessor',
    class {
      readable = {
        getReader: () => {
          seen.looked = true
          return { read, cancel: async () => ((closed = true), wake()) }
        }
      }
    }
  )
  const own = { stop: () => undefined, cropTo: () => cut(frame) }
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: async () => (frame(1908, 1080), { getVideoTracks: () => [own], getTracks: () => [own] }) } })
  capture = new Capture({ element: () => ({}) as Element, sound: () => [], failed: () => undefined, changed: () => undefined })
  return { frame, seen }
}

describe('the picture a stream is made from', () => {
  /*
   * The page is a little larger than the picture, and the size of a stream is
   * that of the first frame its recorder is given. On 25 Dec 2026 a 720p stream
   * went out as 1268 × 720: a capture that has only just begun can refuse to be
   * cut, and its first frame is of the whole page.
   */
  const began = async (after: number): Promise<number> => {
    void capture.begin({ ...size, generation: 1, videoKbps: 6000 })
    await pass(after)
    return Recorder.made.length
  }

  it('has been cut to the picture before anything is made of it', async () => {
    const { frame, seen } = pageTrack(async () => undefined)
    expect(await began(300)).toBe(0)
    // Another of the whole page, still on its way when the page said it was cut.
    frame(1908, 1080)
    await pass(10)
    expect(Recorder.made).toHaveLength(0)
    frame(1920, 1080)
    await pass(10)
    expect(Recorder.made).toHaveLength(1)
    expect(seen.open).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is not waited for when the cut frame has come already, and the page stands still', async () => {
    pageTrack(async (frame) => frame(1920, 1080))
    expect(await began(0)).toBe(1)
  })

  it('is taken a pixel out, as a scaled screen rounds it', async () => {
    pageTrack(async (frame) => frame(1919, 1081))
    expect(await began(0)).toBe(1)
  })

  it('is gone on with after a second when no cut frame comes', async () => {
    const { seen } = pageTrack(async () => undefined)
    expect(await began(900)).toBe(0)
    await pass(200)
    expect(Recorder.made).toHaveLength(1)
    expect(seen.open).toBe(0)
  })

  it('is asked for again when the capture refuses to be cut at first', async () => {
    let refusals = 3
    const { frame } = pageTrack(async (cut) => {
      if (refusals > 0) {
        refusals -= 1
        throw new DOMException('Invalid target.', 'NotAllowedError')
      }
      cut(1920, 1080)
    })
    void capture.begin({ ...size, generation: 1, videoKbps: 6000 })
    await pass(100)
    // The page goes on, uncut.
    frame(1908, 1080)
    expect(Recorder.made).toHaveLength(0)
    await pass(100)
    expect(refusals).toBe(0)
    expect(Recorder.made).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is the whole page when it cannot be cut at all', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    pageTrack(async () => {
      throw new Error('OperationError')
    })
    expect(await began(900)).toBe(0)
    await pass(200)
    expect(Recorder.made).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(warned).toHaveBeenCalledOnce()
    warned.mockRestore()
  })
})

it('a stream is written all the time, and is not asked', async () => {
  await capture.begin({ ...size, generation: 1, videoKbps: 6000 })
  const [recorder] = Recorder.made
  for (let n = 0; n < 20; n += 1) {
    await pass(100)
    recorder.write(n)
  }
  expect(recorder.asked).toBe(0)
  expect(streamed).toBeGreaterThanOrEqual(6)
})
