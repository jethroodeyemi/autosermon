/**
 * Lighter copies of large videos, which the screens play instead.
 *
 * A church's 4K background (3840x2160, H.264 at 50 Mbit/s) froze on its
 * audience screens: measured on a GTX 1650 with the graphics card decoding,
 * one screen played it for minutes, but two screens both stopped within half
 * a minute and never started again, each with seconds of video buffered —
 * the card's decoders gave out, not the data. The same clip copied at 1080p
 * played on two screens for minutes, with the desk busy, at a steady 30 fps.
 * The screens draw slides at 1920x1080, and nearly every projector and
 * television a church runs is 1080p, so a 1080p copy loses nothing anyone
 * can see; Settings › Outputs › Screens can ask for 720p on a weak computer,
 * or the original.
 *
 * The copy is made with the ffmpeg the app already downloads for streaming
 * (stream/encoder.ts), one at a time, at low priority, on half the
 * processor. The original is read in software: that leaves the graphics
 * card's decoder to the screens, which may be playing a video meanwhile, and
 * was faster anyway — the 94 s clip took 42 s read in software against 74 s
 * on the card, whose 4K frames have to come back to memory to be scaled.
 * The copy is written with the card's own encoder when it has one (NVIDIA,
 * Intel, AMD, Apple: a separate part of the chip from the decoder), else in
 * software. Until it is there, the original plays. The original stays as it
 * is; the copy is only ever derived from it, so a backup leaves copies out
 * and a restore makes them again.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { availableParallelism, constants as osConstants, setPriority } from 'node:os'
import { join } from 'node:path'
import type { MediaAsset } from '../../shared/types'
import { log } from '../log'
import { findEncoder, installEncoder, progressReader } from './stream/encoder'

/** What Settings asks the screens to play: a copy at most this tall, or the original. */
export type PlaybackSize = 'auto' | '720' | 'original'
export const PLAYBACK_SIZES: readonly PlaybackSize[] = ['auto', '720', 'original']

/** The height a copy is made at for a setting, or null for the original. */
export const playbackTarget = (size: PlaybackSize | undefined): number | null =>
  size === 'original' ? null : size === '720' ? 720 : 1080

/** The folder the copies live in, inside the media folder (so asset:// serves them). */
export const PLAYBACK_DIR = 'playback'

/** Whether a video of this size is larger than the screens are asked to play. */
export const needsCopy = (width: number, height: number, target: number): boolean =>
  height > target || width > Math.round((target * 16) / 9)

/** The copy's size: within target-high and 16:9-wide, its own shape kept, both even. */
export const copySize = (width: number, height: number, target: number): { width: number; height: number } => {
  const scale = Math.min(1, target / height, Math.round((target * 16) / 9) / width)
  const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)
  return { width: even(width * scale), height: even(height * scale) }
}

/** A video's picture size and length, from ffmpeg's report on it. */
export const parseProbe = (report: string): { width: number; height: number; seconds: number } | null => {
  const video = /Stream #\d+:\d+[^\n]*Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(report)
  if (!video) return null
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(report)
  const seconds = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0
  return { width: Number(video[1]), height: Number(video[2]), seconds }
}

/** The encoders tried, best first, with the options that make each fast. */
export const ENCODERS: ReadonlyArray<{ name: string; options: string[]; platforms: NodeJS.Platform[] }> = [
  { name: 'h264_nvenc', options: ['-preset', 'p4'], platforms: ['win32', 'linux'] },
  { name: 'h264_qsv', options: ['-preset', 'faster'], platforms: ['win32', 'linux'] },
  { name: 'h264_amf', options: ['-quality', 'speed'], platforms: ['win32'] },
  { name: 'h264_videotoolbox', options: [], platforms: ['darwin'] },
  { name: 'h264_mf', options: [], platforms: ['win32'] },
  { name: 'libx264', options: ['-preset', 'veryfast'], platforms: ['win32', 'darwin', 'linux'] }
]

/** Threads that read the original: half the processor, so the screens and the desk keep the rest. */
export const decodeThreads = (cores: number): number => Math.max(2, Math.floor(cores / 2))

/** The arguments that make the copy: the picture scaled, the sound as AAC, the index at the front. */
export const copyArgs = (
  input: string,
  output: string,
  encoder: { name: string; options: string[] },
  size: { width: number; height: number },
  threads = decodeThreads(availableParallelism())
): string[] => [
  '-hide_banner',
  '-y',
  '-threads',
  String(threads),
  '-i',
  input,
  '-map',
  '0:v:0',
  '-map',
  '0:a:0?',
  '-vf',
  `scale=${size.width}:${size.height}`,
  '-c:v',
  encoder.name,
  ...encoder.options,
  '-b:v',
  size.height > 720 ? '10M' : '5M',
  '-maxrate',
  size.height > 720 ? '12M' : '6M',
  '-bufsize',
  size.height > 720 ? '20M' : '10M',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
  '-b:a',
  '192k',
  '-movflags',
  '+faststart',
  '-progress',
  'pipe:1',
  '-nostats',
  output
]

/** Runs ffmpeg; resolves with its exit code and what it wrote to stderr (the tail). */
const run = (
  binary: string,
  args: string[],
  opts: { onStdout?: (text: string) => void; lowPriority?: boolean; started?: (child: ChildProcess) => void } = {}
): Promise<{ code: number | null; stderr: string }> =>
  new Promise((resolve) => {
    let stderr = ''
    let child: ChildProcess
    try {
      child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      resolve({ code: -1, stderr: String(err) })
      return
    }
    opts.started?.(child)
    const { onStdout, lowPriority } = opts
    if (lowPriority && child.pid) {
      try {
        setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
      } catch {
        /* the copy is made at normal priority */
      }
    }
    child.stdout?.on('data', (d: Buffer) => onStdout?.(d.toString()))
    child.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-8000)
    })
    child.on('error', (err) => resolve({ code: -1, stderr: stderr + String(err) }))
    child.on('exit', (code) => resolve({ code, stderr }))
  })

export interface PlaybackHost {
  /** Where ffmpeg is kept (the models folder). */
  modelsDir: string
  /** The media folder, where the copies go (under PLAYBACK_DIR). */
  mediaDir: string
  size: () => PlaybackSize
  assets: () => MediaAsset[]
  absPath: (asset: MediaAsset) => string
  /** Records the copy on the asset (or that none is needed), and announces it. */
  record: (id: string, playback: NonNullable<MediaAsset['playback']>) => Promise<void>
}

/** Makes the copies, one at a time. */
export class PlaybackCopies {
  private queue: string[] = []
  private running = false
  private stopped = false
  private encoder: { name: string; options: string[] } | null = null
  /** The ffmpeg making a copy now, stopped with the app. */
  private child: ChildProcess | null = null
  /** Copies that failed this session (id and size): not tried again until the app starts again. */
  private failed = new Set<string>()
  /** No ffmpeg, and none could be fetched: not asked again before this time. */
  private noFfmpegUntil = 0

  constructor(private readonly host: PlaybackHost) {}

  /** Queues every video the screens should not play as it is. */
  scan(): void {
    const target = playbackTarget(this.host.size())
    if (target === null) return
    for (const asset of this.host.assets()) {
      if (asset.kind !== 'video') continue
      const p = asset.playback
      // Measured and small enough, or copied for this size and still there: nothing to do.
      if (p && !needsCopy(p.width, p.height, target)) continue
      if (p?.file && p.target === target && existsSync(join(this.host.mediaDir, p.file))) continue
      if (this.failed.has(`${asset.id}-${target}`)) continue
      if (!this.queue.includes(asset.id)) this.queue.push(asset.id)
    }
    void this.next()
  }

  stop(): void {
    this.stopped = true
    this.queue = []
    this.child?.kill()
  }

  /** Whether a copy is being made or waits to be: for tests and the log. */
  busy(): boolean {
    return this.running || this.queue.length > 0
  }

  private async next(): Promise<void> {
    if (this.running || this.stopped) return
    const id = this.queue[0]
    if (!id) return
    this.running = true
    try {
      await this.make(id)
    } catch (err) {
      this.failed.add(`${id}-${playbackTarget(this.host.size())}`)
      log.warn(`media: no playback copy for ${id}`, err)
    } finally {
      this.queue.shift()
      this.running = false
      void this.next()
    }
  }

  private async ffmpeg(): Promise<string | null> {
    const found = findEncoder(this.host.modelsDir)
    if (found) return found
    if (Date.now() < this.noFfmpegUntil) return null
    // The test harness, whose profiles are new every launch, never fetches it (tests/e2e/helpers.ts).
    if (process.env.AUTOSERMON_FETCH_FFMPEG === '0') return null
    try {
      log.info('media: fetching ffmpeg to make playback copies of large videos')
      return await installEncoder(this.host.modelsDir, () => undefined)
    } catch (err) {
      // Offline, most likely: the originals play, and the next video added after a while asks again.
      this.noFfmpegUntil = Date.now() + 10 * 60_000
      log.warn('media: could not fetch ffmpeg; large videos play as they are', err)
      return null
    }
  }

  /** The first encoder on this computer that makes a picture. */
  private async pickEncoder(binary: string): Promise<{ name: string; options: string[] }> {
    if (this.encoder) return this.encoder
    for (const candidate of ENCODERS.filter((e) => e.platforms.includes(process.platform))) {
      const tried = await run(binary, ['-hide_banner', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '0.3', '-c:v', candidate.name, ...candidate.options, '-f', 'null', '-'])
      if (tried.code === 0) {
        this.encoder = candidate
        log.info(`media: playback copies are made with ${candidate.name}`)
        return candidate
      }
    }
    this.encoder = ENCODERS[ENCODERS.length - 1]
    return this.encoder
  }

  private async make(id: string): Promise<void> {
    const target = playbackTarget(this.host.size())
    const asset = this.host.assets().find((a) => a.id === id)
    if (target === null || !asset || asset.kind !== 'video') return
    const binary = await this.ffmpeg()
    if (!binary) return
    const input = this.host.absPath(asset)
    const probe = parseProbe((await run(binary, ['-hide_banner', '-i', input])).stderr)
    if (!probe) {
      this.failed.add(`${id}-${target}`)
      log.warn(`media: could not read the size of ${asset.name}`)
      return
    }
    if (!needsCopy(probe.width, probe.height, target)) {
      await this.host.record(id, { file: null, target, width: probe.width, height: probe.height })
      return
    }
    const size = copySize(probe.width, probe.height, target)
    const dir = join(this.host.mediaDir, PLAYBACK_DIR)
    await mkdir(dir, { recursive: true })
    const name = `${id}-${target}.mp4`
    const partial = join(dir, `${name}.part.mp4`)
    const encoder = await this.pickEncoder(binary)
    const started = Date.now()
    let lastLog = 0
    const read = progressReader((p) => {
      if (probe.seconds > 0 && Date.now() - lastLog > 15_000) {
        lastLog = Date.now()
        log.info(`media: playback copy of ${asset.name} ${Math.min(99, Math.round((p.seconds / probe.seconds) * 100))}%`)
      }
    })
    log.info(`media: making a ${size.width}x${size.height} playback copy of ${asset.name} (${probe.width}x${probe.height}) with ${encoder.name}`)
    const opts = { onStdout: read, lowPriority: true, started: (child: ChildProcess) => (this.child = child) }
    let made = await run(binary, copyArgs(input, partial, encoder, size), opts)
    // A hardware encoder that refused this picture: once more in software.
    if (made.code !== 0 && encoder.name !== 'libx264' && !this.stopped) {
      log.warn(`media: ${encoder.name} could not copy ${asset.name}; trying in software`)
      made = await run(binary, copyArgs(input, partial, ENCODERS[ENCODERS.length - 1], size), opts)
    }
    this.child = null
    if (made.code !== 0 || this.stopped) {
      await rm(partial, { force: true })
      if (!this.stopped) {
        this.failed.add(`${id}-${target}`)
        log.warn(`media: the playback copy of ${asset.name} failed: ${made.stderr.slice(-400)}`)
      }
      return
    }
    await rename(partial, join(dir, name))
    // Gone or changed while it was made: the copy is not its any more.
    if (!this.host.assets().some((a) => a.id === id)) {
      await rm(join(dir, name), { force: true })
      return
    }
    await this.host.record(id, { file: `${PLAYBACK_DIR}/${name}`, target, width: probe.width, height: probe.height })
    log.info(`media: playback copy of ${asset.name} ready in ${Math.round((Date.now() - started) / 1000)} s`)
  }
}
