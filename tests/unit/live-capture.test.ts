/**
 * What a recording has sent of itself at any moment, which is what is left of
 * it if its window crashes.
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
