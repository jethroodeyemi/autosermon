/**
 * The queue that makes videos' playback copies, with ffmpeg stood in for:
 *  - a video deleted while its copy is made stops ffmpeg, so the file can be
 *    deleted (Windows refuses while ffmpeg holds it), and is not a failure;
 *  - one deleted while it waits never gets a copy;
 *  - Settings asking for another size while a copy is made makes the video's
 *    copy again at the new size, rather than leaving it at the old one.
 */
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaAsset } from '../../src/shared/types'

interface FakeChild extends EventEmitter {
  args: string[]
  stdout: EventEmitter
  stderr: EventEmitter
  killed: boolean
  kill: () => boolean
  /** Ends an encode as ffmpeg would: the copy written, exit 0. */
  finish: () => void
}

const ff = vi.hoisted(() => ({ children: [] as unknown[] }))

vi.mock('../../src/main/log', () => ({ log: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } }))
vi.mock('../../src/main/services/stream/encoder', () => ({
  findEncoder: () => 'ffmpeg',
  installEncoder: async () => 'ffmpeg',
  progressReader: () => () => undefined
}))
vi.mock('node:child_process', async (original) => {
  const { EventEmitter: Emitter } = await import('node:events')
  const { writeFileSync: write } = await import('node:fs')
  return {
    ...(await original<typeof import('node:child_process')>()),
    spawn: (_binary: string, args: string[]) => {
      const child = Object.assign(new Emitter(), { args, stdout: new Emitter(), stderr: new Emitter(), killed: false }) as FakeChild
      let ended = false
      const exit = (code: number | null): void => {
        if (ended) return
        ended = true
        setImmediate(() => child.emit('exit', code))
      }
      child.kill = () => {
        child.killed = true
        exit(null)
        return true
      }
      child.finish = () => {
        write(args[args.length - 1]!, 'copy')
        exit(0)
      }
      ff.children.push(child)
      // The probe: a 4K video a minute long.
      if (args.length === 3 && args[1] === '-i') {
        setImmediate(() => {
          child.stderr.emit('data', Buffer.from('  Duration: 00:01:00.00, start: 0\n  Stream #0:0: Video: h264, yuv420p, 3840x2160, 30 fps\n'))
          exit(0)
        })
      }
      // An encoder tried on a test picture: every one works.
      if (args.includes('lavfi')) exit(0)
      // A copy being made runs until finished or killed.
      return child
    }
  }
})

const { PlaybackCopies } = await import('../../src/main/services/media-playback')

const encodes = (): FakeChild[] => (ff.children as FakeChild[]).filter((c) => c.args.includes('-progress'))

const video = (id: string): MediaAsset => ({
  id,
  name: `${id}.mp4`,
  kind: 'video',
  file: `${id}.mp4`,
  mime: 'video/mp4',
  size: 1,
  tags: [],
  createdAt: 1
})

let dir: string
let size: 'auto' | '720' | 'original'
let assets: MediaAsset[]
let recorded: Array<{ id: string; file: string | null; target: number }>
let onDisk: Set<string>

const copies = () =>
  new PlaybackCopies({
    modelsDir: dir,
    mediaDir: dir,
    size: () => size,
    assets: () => assets,
    absPath: (asset) => join(dir, asset.file),
    onDisk: (file) => onDisk.has(file),
    record: async (id, playback) => {
      recorded.push({ id, file: playback.file, target: playback.target })
      if (playback.file) onDisk.add(playback.file)
      assets = assets.map((a) => (a.id === id ? { ...a, playback } : a))
    }
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-playback-unit-'))
  size = 'auto'
  assets = [video('aaaa'), video('bbbb')]
  recorded = []
  onDisk = new Set()
  ff.children.length = 0
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('the queue that makes playback copies', () => {
  it('stops ffmpeg for a video deleted while its copy is made, leaves no half copy, and tries it again later', async () => {
    assets = [video('aaaa')]
    const queue = copies()
    queue.scan()
    await vi.waitFor(() => expect(encodes()).toHaveLength(1))
    const [encode] = encodes()
    const partial = encode!.args[encode!.args.length - 1]!
    writeFileSync(partial, 'half')

    await queue.cancel('aaaa')
    expect(encode!.killed).toBe(true)
    // Once cancel resolves, ffmpeg has let go: no software retry, no half copy, nothing recorded.
    expect(encodes()).toHaveLength(1)
    expect(existsSync(partial)).toBe(false)
    expect(recorded).toEqual([])
    await vi.waitFor(() => expect(queue.busy()).toBe(false))

    // Given up on, not failed: still in the library (a cancel that did not end in a delete), it is made after all.
    queue.scan()
    await vi.waitFor(() => expect(encodes()).toHaveLength(2))
    encodes()[1]!.finish()
    await vi.waitFor(() => expect(recorded).toEqual([{ id: 'aaaa', file: 'playback/aaaa-1080.mp4', target: 1080 }]))
    expect(readdirSync(join(dir, 'playback'))).toEqual(['aaaa-1080.mp4'])
    queue.stop()
  })

  it('never makes the copy of a video deleted while it waits', async () => {
    const queue = copies()
    queue.scan()
    await vi.waitFor(() => expect(encodes()).toHaveLength(1))
    await queue.cancel('bbbb')
    encodes()[0]!.finish()
    await vi.waitFor(() => expect(queue.busy()).toBe(false))
    expect(recorded.map((r) => r.id)).toEqual(['aaaa'])
    expect(encodes()).toHaveLength(1)
    queue.stop()
  })

  it('makes a copy again at the size Settings asked for while it was made', async () => {
    assets = [video('aaaa')]
    const queue = copies()
    queue.scan()
    await vi.waitFor(() => expect(encodes()).toHaveLength(1))
    // Settings → Screens: 720p now. The scan it causes passes over the video being made.
    size = '720'
    queue.scan()
    encodes()[0]!.finish()
    await vi.waitFor(() => expect(encodes()).toHaveLength(2))
    encodes()[1]!.finish()
    await vi.waitFor(() => expect(recorded.map((r) => r.target)).toEqual([1080, 720]))
    expect(recorded[1]).toEqual({ id: 'aaaa', file: 'playback/aaaa-720.mp4', target: 720 })
    await vi.waitFor(() => expect(queue.busy()).toBe(false))
    queue.stop()
  })
})
