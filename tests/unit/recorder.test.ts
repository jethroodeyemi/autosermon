/**
 * The recorder's files and clock, with a pretend stream window: the bytes a
 * take is sent are the bytes on disk, a take is never lost, mixed with the
 * next or written over, and an ATEM's own recording is passed on to it. What
 * a real window encodes is spec 55.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MainEvent, RecorderStatus } from '../../src/shared/types'

vi.mock('electron', () => ({ shell: { openPath: async () => '' } }))
vi.mock('../../src/main/closeGuard', () => ({ addLeaveCheck: () => undefined }))
vi.mock('../../src/main/log', () => ({ log: { info: () => undefined, warn: () => undefined, error: () => undefined } }))

const recorder = (await import('../../src/main/services/recorder')).default

const root = mkdtempSync(join(tmpdir(), 'autosermon-recorder-'))
let folder = ''
let n = 0
const calls = new Map<string, (...args: never[]) => unknown>()
const call = <T>(name: string, ...args: unknown[]): Promise<T> => Promise.resolve((calls.get(name) as unknown as (...a: unknown[]) => T)(...args))
const status = (): Promise<RecorderStatus> => call('recorder:status')
const write = (take: number, part: string, bytes: number[]): Promise<void> => call('recorder:writeChunk', take, part, new Uint8Array(bytes).buffer)
const files = (part: string): string[] => (existsSync(join(folder, part)) ? readdirSync(join(folder, part)).sort() : [])

let toasts: string[] = []
let events: MainEvent[] = []
/** The number the take under way was prepared with, as the window is told it. */
let takeId = 0
const kinds = { video: 'video/mp4', audio: null as string | null }
const capture = {
  prepare: vi.fn(async (id: number, _options: { videoKbps: number; audioOnly: boolean }) => {
    takeId = id
    return { ...kinds }
  }),
  start: vi.fn(async (_id: number) => undefined),
  pause: vi.fn(async (_id: number, _on: boolean) => undefined),
  stop: vi.fn(async (_id: number) => undefined),
  release: vi.fn()
}
const command = vi.fn(async (_c: unknown) => undefined)
const atem = { state: 'idle', seconds: 0 }
const settings = { recorder: { where: 'app', outputFolder: '', videoBitrate: 6_000_000, audioOnlyEnabled: false }, stream: { switcher: 'app' } }
const services = {
  stream: { capture, command, state: () => ({ switcher: { recording: atem } }) },
  timer: { currentSessionName: () => 'Evening: Word' }
} as Record<string, unknown>

/** An MP4's first bytes, then a few more. */
const MP4 = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4]
const WEBM = [0x1a, 0x45, 0xdf, 0xa3, 5, 6]

beforeEach(async () => {
  await recorder.dispose?.()
  folder = join(root, String(++n))
  settings.recorder = { where: 'app', outputFolder: folder, videoBitrate: 6_000_000, audioOnlyEnabled: false }
  settings.stream.switcher = 'app'
  kinds.video = 'video/mp4'
  kinds.audio = null
  toasts = []
  events = []
  vi.clearAllMocks()
  await recorder.register({
    settings: () => settings,
    paths: { recordings: join(root, 'default') },
    services,
    // The disk this runs on may be nearly full, which is said once.
    toast: (_kind: string, message: string) => void (message.startsWith('Less than 2 GB') || toasts.push(message)),
    emit: (event: MainEvent) => events.push(event),
    handle: (name: string, fn: (...args: never[]) => unknown) => calls.set(name, fn)
  } as never)
})
afterAll(async () => {
  await recorder.dispose?.()
  rmSync(root, { recursive: true, force: true })
})

describe('a recording', () => {
  it('holds exactly the bytes it was sent, in order, and says where it is', async () => {
    const started = await call<RecorderStatus>('recorder:start')
    expect(started).toMatchObject({ video: { state: 'recording' }, audio: { state: 'idle', file: null } })
    expect(started.diskTotal).toBeGreaterThan(0)
    const file = started.video.file!
    expect(dirname(file)).toBe(join(folder, 'video'))
    expect(files('video')[0]).toMatch(/^Evening-Word-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.mp4$/)
    expect(capture.prepare).toHaveBeenCalledWith(takeId, { videoKbps: 6000, audioOnly: false })

    await write(takeId, 'video', MP4)
    await write(takeId, 'video', [9, 8, 7])
    expect((await call<RecorderStatus>('recorder:stop')).video).toEqual({ state: 'idle', elapsed: 0, file: null })
    expect([...readFileSync(file)]).toEqual([...MP4, 9, 8, 7])
    expect(toasts).toEqual([`Saved video recording: ${file}`])
    expect(capture.release).toHaveBeenCalledTimes(1)
    expect(events.at(-1)).toMatchObject({ type: 'recorder:status', status: { video: { state: 'idle' } } })
  })

  it('writes the last piece the window sends as it stops', async () => {
    const file = (await call<RecorderStatus>('recorder:start')).video.file!
    await write(takeId, 'video', MP4)
    capture.stop.mockImplementationOnce(async (id) => write(id, 'video', [42]) as never)
    await call('recorder:stop')
    expect([...readFileSync(file)]).toEqual([...MP4, 42])
  })

  it('never writes over the one before it, however soon it follows', async () => {
    for (const last of [1, 2, 3]) {
      await call('recorder:start')
      await write(takeId, 'video', [...MP4, last])
      await call('recorder:stop')
    }
    const made = files('video')
    expect(made).toHaveLength(3)
    expect(made.map((f) => readFileSync(join(folder, 'video', f)).at(-1)).sort()).toEqual([1, 2, 3])
  })

  it('goes on in the same file when Start is pressed again', async () => {
    const first = (await call<RecorderStatus>('recorder:start')).video.file
    expect((await call<RecorderStatus>('recorder:start')).video.file).toBe(first)
    expect(capture.prepare).toHaveBeenCalledTimes(1)
  })

  it('drops a piece for another take, for no such part, and with nothing recording', async () => {
    await write(1, 'video', MP4)
    expect(files('video')).toEqual([])
    const file = (await call<RecorderStatus>('recorder:start')).video.file!
    await write(takeId - 1, 'video', [1])
    await write(takeId, 'audio', [2])
    await write(takeId, 'subtitles', [3])
    await write(takeId, 'video', MP4)
    await call('recorder:stop')
    await write(takeId, 'video', [4])
    expect([...readFileSync(file)]).toEqual(MP4)
    expect(files('audio')).toEqual([])
  })

  it('leaves no file when it was sent nothing, and says so', async () => {
    await call('recorder:start')
    await call('recorder:stop')
    expect(files('video')).toEqual([])
    expect(toasts).toEqual(['The video recording is empty.'])
  })

  it('is named after what the bytes are, whatever the window said they would be', async () => {
    await call('recorder:start')
    await write(takeId, 'video', WEBM)
    await call('recorder:stop')
    expect(files('video').map((f) => extname(f))).toEqual(['.webm'])
    expect([...readFileSync(join(folder, 'video', files('video')[0]!))]).toEqual(WEBM)
  })

  it('has a file of the sound beside it where that is chosen', async () => {
    settings.recorder.audioOnlyEnabled = true
    kinds.audio = 'audio/webm;codecs=opus'
    const started = await call<RecorderStatus>('recorder:start')
    expect(capture.prepare).toHaveBeenLastCalledWith(takeId, { videoKbps: 6000, audioOnly: true })
    expect(started.audio.state).toBe('recording')
    expect(dirname(started.audio.file!)).toBe(join(folder, 'audio'))
    await write(takeId, 'video', MP4)
    await write(takeId, 'audio', WEBM)
    await call('recorder:stop')
    expect([...readFileSync(started.audio.file!)]).toEqual(WEBM)
    expect(toasts).toEqual([`Saved video recording: ${started.video.file}`, `Saved audio recording: ${started.audio.file}`])
  })

  it('stops its clock while paused, and goes on from there', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await call('recorder:start')
      vi.setSystemTime(Date.now() + 5000)
      expect((await call<RecorderStatus>('recorder:pause')).video).toMatchObject({ state: 'paused', elapsed: 5 })
      expect(capture.pause).toHaveBeenLastCalledWith(takeId, true)
      vi.setSystemTime(Date.now() + 60_000)
      expect((await status()).video.elapsed).toBe(5)
      expect((await call<RecorderStatus>('recorder:pause')).video).toMatchObject({ state: 'recording', elapsed: 5 })
      expect(capture.pause).toHaveBeenLastCalledWith(takeId, false)
      vi.setSystemTime(Date.now() + 3000)
      expect((await status()).video.elapsed).toBe(8)
    } finally {
      vi.useRealTimers()
    }
  })

  it('that cannot start leaves nothing behind, says why, and the next one can', async () => {
    capture.start.mockRejectedValueOnce(new Error('No picture'))
    await expect(call('recorder:start')).rejects.toThrow('Could not start the recording: No picture')
    expect(files('video')).toEqual([])
    expect((await status()).video.state).toBe('idle')
    expect((await call<RecorderStatus>('recorder:start')).video.state).toBe('recording')
  })

  it('ends when Stop is pressed while it is still starting', async () => {
    let ready = (): void => undefined
    capture.start.mockImplementationOnce(() => new Promise((resolve) => (ready = () => resolve(undefined))))
    const starting = call<RecorderStatus>('recorder:start')
    const stopping = call<RecorderStatus>('recorder:stop')
    await vi.waitFor(() => expect(capture.start).toHaveBeenCalled())
    ready()
    expect((await starting).video.state).toBe('recording')
    expect((await stopping).video.state).toBe('idle')
    expect(capture.stop).toHaveBeenCalledWith(takeId)
  })

  it('keeps what it has when the stream window crashes, and goes on in a new file', async () => {
    const first = (await call<RecorderStatus>('recorder:start')).video.file!
    await write(takeId, 'video', MP4)
    ;(services.recorder as { windowLost: () => void }).windowLost()
    await vi.waitFor(async () => expect((await status()).video.file).not.toBe(first))
    await vi.waitFor(() => expect(toasts).toContain('The recording was interrupted. It continues in a new file.'))
    expect([...readFileSync(first)]).toEqual(MP4)
    expect((await status()).video.state).toBe('recording')
  })

  it('stays paused when the stream window is lost while it is', async () => {
    const first = (await call<RecorderStatus>('recorder:start')).video.file!
    await write(takeId, 'video', MP4)
    await call('recorder:pause')
    ;(services.recorder as { windowLost: () => void }).windowLost()
    await vi.waitFor(() => expect(toasts).toContain('The recording was interrupted. It continues in a new file.'))
    expect((await status()).video).toMatchObject({ state: 'paused' })
    expect((await status()).video.file).not.toBe(first)
    expect(capture.pause).toHaveBeenLastCalledWith(takeId, true)
  })

  it('that is stopping as the stream window is lost ends with what it had', async () => {
    const file = (await call<RecorderStatus>('recorder:start')).video.file!
    await write(takeId, 'video', MP4)
    capture.stop.mockImplementationOnce(async () => {
      ;(services.recorder as { windowLost: () => void }).windowLost()
      throw new Error('The stream window stopped responding.')
    })
    expect((await call<RecorderStatus>('recorder:stop')).video.state).toBe('idle')
    expect([...readFileSync(file)]).toEqual(MP4)
    // And it is not begun again.
    await call('recorder:status')
    expect(capture.prepare).toHaveBeenCalledTimes(1)
    expect(toasts).toEqual([`Saved video recording: ${file}`])
  })

  it('that is starting as the stream window is lost fails, and leaves nothing behind', async () => {
    capture.start.mockImplementationOnce(async () => {
      ;(services.recorder as { windowLost: () => void }).windowLost()
      throw new Error('The stream window stopped responding.')
    })
    await expect(call('recorder:start')).rejects.toThrow('Could not start the recording: The stream window stopped responding.')
    expect(files('video')).toEqual([])
    expect((await status()).video.state).toBe('idle')
    expect(capture.prepare).toHaveBeenCalledTimes(1)
  })
})

describe('an ATEM recording to its own disk', () => {
  it('is started and stopped there, and its clock is shown', async () => {
    settings.stream.switcher = 'atem'
    settings.recorder.where = 'atem'
    atem.state = 'idle'
    await call('recorder:start')
    expect(command).toHaveBeenLastCalledWith({ kind: 'recording', on: true })
    Object.assign(atem, { state: 'recording', seconds: 73 })
    expect((await status()).video).toEqual({ state: 'recording', elapsed: 73, file: null })
    await call('recorder:stop')
    expect(command).toHaveBeenLastCalledWith({ kind: 'recording', on: false })
    expect(capture.prepare).not.toHaveBeenCalled()
    expect(existsSync(folder)).toBe(false)
  })

  it('leaves the recording to this computer where that is chosen', async () => {
    settings.stream.switcher = 'atem'
    expect((await call<RecorderStatus>('recorder:start')).video.state).toBe('recording')
    expect(command).not.toHaveBeenCalled()
  })
})
