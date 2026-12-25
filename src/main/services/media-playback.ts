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
 *
 * Huge pictures get lighter copies too, for the same screens; see "Display
 * copies of pictures" below.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { availableParallelism, constants as osConstants, setPriority } from 'node:os'
import { join } from 'node:path'
import type { MediaAsset } from '../../shared/types'
import { log } from '../log'
import { renameWhenFree } from '../rename'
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
  /** Whether a copy (its path relative to the media folder) is on disk: known, rather than asked of the disk per video. */
  onDisk: (file: string) => boolean
  /** Records the copy on the asset (or that none is needed), and announces it. */
  record: (id: string, playback: NonNullable<MediaAsset['playback']>) => Promise<void>
}

/** Makes the copies, one at a time. */
export class PlaybackCopies {
  private queue: string[] = []
  private running = false
  private stopped = false
  private encoder: { name: string; options: string[] } | null = null
  /** The ffmpeg reading a video now, stopped with the app or when its video is deleted. */
  private child: ChildProcess | null = null
  /** The copy being made now, which a deletion waits for. */
  private current: Promise<void> | null = null
  /** The video whose copy is being given up on, because it was deleted: not a copy that failed. */
  private cancelled: string | null = null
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
      if (p?.file && p.target === target && this.host.onDisk(p.file)) continue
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

  /**
   * Takes a video off the queue, and stops its copy if it is being made:
   * resolves once ffmpeg has let go of the file. Before the file is deleted,
   * which Windows refuses while ffmpeg holds it open.
   */
  async cancel(id: string): Promise<void> {
    if (this.running && this.queue[0] === id) {
      this.cancelled = id
      // Only ffmpeg holds the file. Between its runs (fetching it, say) there is nothing to wait for: the copy gives up at its next step.
      if (this.child) {
        this.child.kill()
        await this.current
      }
      return
    }
    this.queue = this.queue.filter((q, i) => q !== id || (this.running && i === 0))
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
    const target = playbackTarget(this.host.size())
    const made = this.make(id).catch((err: unknown) => {
      if (this.cancelled === id) return
      this.failed.add(`${id}-${target}`)
      log.warn(`media: no playback copy for ${id}`, err)
    })
    this.current = made
    try {
      await made
    } finally {
      this.queue.shift()
      this.running = false
      this.current = null
      this.cancelled = null
      // Settings asked for another size while it was made, which a scan then skipped as queued: looked at again for the new one.
      if (playbackTarget(this.host.size()) !== target) this.scan()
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
    // Deleted (see cancel) or the app closing: given up on, which is not a copy failing.
    const givenUp = (): boolean => this.stopped || this.cancelled === id
    const binary = await this.ffmpeg()
    if (!binary || givenUp()) return
    const input = this.host.absPath(asset)
    const holds = { started: (child: ChildProcess) => (this.child = child) }
    const report = await run(binary, ['-hide_banner', '-i', input], holds)
    this.child = null
    if (givenUp()) return
    const probe = parseProbe(report.stderr)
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
    if (givenUp()) return
    const started = Date.now()
    let lastLog = 0
    const read = progressReader((p) => {
      if (probe.seconds > 0 && Date.now() - lastLog > 15_000) {
        lastLog = Date.now()
        log.info(`media: playback copy of ${asset.name} ${Math.min(99, Math.round((p.seconds / probe.seconds) * 100))}%`)
      }
    })
    log.info(`media: making a ${size.width}x${size.height} playback copy of ${asset.name} (${probe.width}x${probe.height}) with ${encoder.name}`)
    const opts = { onStdout: read, lowPriority: true, ...holds }
    let made = await run(binary, copyArgs(input, partial, encoder, size), opts)
    // A hardware encoder that refused this picture: once more in software.
    if (made.code !== 0 && encoder.name !== 'libx264' && !givenUp()) {
      log.warn(`media: ${encoder.name} could not copy ${asset.name}; trying in software`)
      made = await run(binary, copyArgs(input, partial, ENCODERS[ENCODERS.length - 1], size), opts)
    }
    this.child = null
    if (made.code !== 0 || givenUp()) {
      await rm(partial, { force: true })
      if (!givenUp()) {
        this.failed.add(`${id}-${target}`)
        log.warn(`media: the playback copy of ${asset.name} failed: ${made.stderr.slice(-400)}`)
      }
      return
    }
    await renameWhenFree(partial, join(dir, name))
    // Gone or changed while it was made: the copy is not its any more.
    if (!this.host.assets().some((a) => a.id === id)) {
      await rm(join(dir, name), { force: true })
      return
    }
    await this.host.record(id, { file: `${PLAYBACK_DIR}/${name}`, target, width: probe.width, height: probe.height })
    log.info(`media: playback copy of ${asset.name} ready in ${Math.round((Date.now() - started) / 1000)} s`)
  }
}

/* ------------------------------------------------ display copies of pictures */

/*
 * Every screen is a window of its own, and each decodes a picture for
 * itself: a 6000x4000 photo is 96 MB of pixels per window, decoded on every
 * screen at once, and took up to a second to show. So a picture much larger
 * than the screens need gets a lighter copy, which the screens show instead,
 * as a large video plays from its playback copy.
 *
 * The copy still covers twice the screen the playback size asks for
 * (3840x2160 at 1080p), whichever way up the picture is, so Scale to Fill on
 * a 4K screen and Custom Fit zoomed in twice lose nothing. It is drawn by
 * Chromium, in a hidden window (media.ts's PictureCopier), exactly as the
 * screens draw the original: a phone photo turned upright, its colours as
 * they show. It lives in the media folder's display folder, named for the
 * picture and the size, which is all there is to know about it; so an index
 * of 1.0.7 or earlier, or one of this build read by 1.0.7, is as it was. A
 * picture found to need none gets an empty note there instead, so it is not
 * decoded again at every launch to find that out.
 */

/** The folder the pictures' copies live in, inside the media folder (so asset:// serves them). */
export const DISPLAY_DIR = 'display'

/** What a picture's copy must still cover. */
export interface DisplayBox {
  width: number
  height: number
}

/** Twice the screen the setting asks for, or null for Original, which shows every file as it is. */
export const displayBox = (size: PlaybackSize | undefined): DisplayBox | null => {
  const target = playbackTarget(size)
  return target === null ? null : { width: Math.round((target * 2 * 16) / 9), height: target * 2 }
}

/** The boxes displayBox can give, by height: every name a picture's copies can have. */
const DISPLAY_HEIGHTS = [1440, 2160] as const

/** A copy at more than this of the original's size is not worth the picture being encoded again. */
export const DISPLAY_MAX_SCALE = 0.8

/** The scale at which a picture still covers `box`, never above 1. */
export const coverScale = (width: number, height: number, box: DisplayBox): number =>
  Math.min(1, Math.max(box.width / width, box.height / height))

/** The pictures whose copy can be drawn: still formats every screen decodes. GIF and AVIF may move, SVG has no size. */
const COPYABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/bmp'])

/**
 * Whether a picture may want a copy, from the size its header gave. Either
 * way up: a phone photo's header gives it before it is turned upright, and
 * the window that draws it finds out which, and that it needs none.
 */
export const mayNeedDisplayCopy = (asset: Pick<MediaAsset, 'kind' | 'mime' | 'width' | 'height'>, box: DisplayBox): boolean => {
  if (asset.kind !== 'image' || !COPYABLE.has(asset.mime)) return false
  const { width = 0, height = 0 } = asset
  if (!(width > 0 && height > 0)) return false
  return Math.min(coverScale(width, height, box), coverScale(height, width, box)) <= DISPLAY_MAX_SCALE
}

const ascii = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + length))

/**
 * What a picture's copy is written as, from the start of its file: JPEG for
 * a JPEG, WebP (which keeps transparency) for a still PNG, WebP or BMP. Null
 * for a picture that moves, an animated PNG or WebP, whose copy would stand
 * still; and for one whose start does not say.
 */
export const displayCopyType = (head: Uint8Array): 'image/jpeg' | 'image/webp' | null => {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head.length >= 2 && ascii(head, 0, 2) === 'BM') return 'image/webp'
  if (head.length >= 21 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') {
    const chunk = ascii(head, 12, 4)
    if (chunk === 'VP8 ' || chunk === 'VP8L') return 'image/webp'
    // The extended header's flags: 0x02 is animation.
    if (chunk === 'VP8X') return head[20] & 0x02 ? null : 'image/webp'
    return null
  }
  if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 3) === 'PNG') {
    // An animated PNG says so in an acTL chunk, which comes before the first frame's data.
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
    for (let at = 8; at + 8 <= head.length; ) {
      const type = ascii(head, at + 4, 4)
      if (type === 'acTL') return null
      if (type === 'IDAT') return 'image/webp'
      at += 12 + view.getUint32(at)
    }
  }
  return null
}

/** How finely a copy is encoded: high enough that the screens show no difference. */
export const DISPLAY_QUALITY = 0.9

/** The start of a copy's file name: the picture's id (a hash of it when it would not make a safe name) and the box's height. */
export const displayStem = (id: string, box: number): string =>
  `${/^[\w-]{1,64}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 32)}-${box}`

/** The kinds of file a copy can be: what the window wrote, or the note that none is needed. */
export const DISPLAY_EXTS = ['jpg', 'webp', 'png'] as const
export const DISPLAY_NONE = 'none'

/** Every name a picture's copies and notes can have, at every size: what to delete with it. */
export const displayNames = (id: string): string[] =>
  DISPLAY_HEIGHTS.flatMap((h) => [...DISPLAY_EXTS, DISPLAY_NONE].map((ext) => `${displayStem(id, h)}.${ext}`))

/**
 * The script the copier's window runs for one picture: it reads the file,
 * draws it as the screens do (turned upright by its EXIF orientation, which
 * an <img>'s size and a canvas's drawImage both follow), and answers with
 * the copy as a data URL, or that none is needed, or why there is none.
 * Same-origin with the page, so the canvas may be read; drawn in software
 * (willReadFrequently), so the graphics card stays the screens'. Decoded
 * once, by the drawing: a file the screens would show damaged is copied as
 * they would show it.
 */
export const displayCopyScript = (src: string, box: DisplayBox, type: string, quality = DISPLAY_QUALITY, maxScale = DISPLAY_MAX_SCALE): string =>
  '(async function(){' +
  `var r;try{r=await fetch(${JSON.stringify(src)})}catch(e){return{error:"load"}}` +
  'if(!r.ok)return{error:"load"};' +
  'var u=URL.createObjectURL(await r.blob()),p=new Image();' +
  'try{' +
  'var ok=await new Promise(function(k){p.onload=function(){k(true)};p.onerror=function(){k(false)};p.src=u});' +
  'if(!ok)return{error:"decode"};' +
  'var w=p.naturalWidth,h=p.naturalHeight;if(!(w>0&&h>0))return{error:"decode"};' +
  `var s=Math.min(1,Math.max(${box.width}/w,${box.height}/h));` +
  `if(s>${maxScale})return{none:true,width:w,height:h};` +
  'var cw=Math.max(1,Math.round(w*s)),ch=Math.max(1,Math.round(h*s)),c=document.createElement("canvas");' +
  'c.width=cw;c.height=ch;' +
  'var g=c.getContext("2d",{willReadFrequently:true});if(!g)return{error:"encode"};' +
  'g.imageSmoothingEnabled=true;g.imageSmoothingQuality="high";g.drawImage(p,0,0,cw,ch);' +
  `var b=await new Promise(function(k){c.toBlob(k,${JSON.stringify(type)},${quality})});` +
  'c.width=0;c.height=0;if(!b)return{error:"encode"};' +
  'var d=await new Promise(function(k,f){var fr=new FileReader();fr.onload=function(){k(fr.result)};fr.onerror=function(){f(fr.error)};fr.readAsDataURL(b)});' +
  'return{width:cw,height:ch,data:d}' +
  '}finally{URL.revokeObjectURL(u)}})()'

/** What the window said about one picture, checked. */
export type DisplayAnswer =
  | { made: true; ext: (typeof DISPLAY_EXTS)[number]; bytes: Buffer; width: number; height: number }
  | { made: false; none: true }
  /** `lasting`: the picture itself cannot be drawn, so the screens cannot show it either and it is not tried again. */
  | { made: false; none: false; reason: string; lasting: boolean }

const COPY_DATA = /^data:image\/(jpeg|webp|png);base64,/

export const readDisplayAnswer = (said: unknown): DisplayAnswer => {
  const fail = (reason: string, lasting = false): DisplayAnswer => ({ made: false, none: false, reason, lasting })
  if (!said || typeof said !== 'object') return fail('no answer')
  const a = said as Record<string, unknown>
  if (a.none === true) return { made: false, none: true }
  if (typeof a.error === 'string') return fail(a.error, a.error === 'decode')
  const { width, height, data } = a
  if (typeof data !== 'string' || typeof width !== 'number' || typeof height !== 'number' || !(width > 0 && height > 0)) return fail('no copy')
  const found = COPY_DATA.exec(data)
  if (!found) return fail('not a picture')
  const bytes = Buffer.from(data.slice(found[0].length), 'base64')
  if (bytes.length === 0) return fail('empty')
  const ext = found[1] === 'jpeg' ? 'jpg' : (found[1] as 'webp' | 'png')
  return { made: true, ext, bytes, width, height }
}

export interface DisplayHost {
  size: () => PlaybackSize
  assets: () => MediaAsset[]
  get: (id: string) => MediaAsset | undefined
  /** Whether this picture's copy for a box of this height, or the note that it needs none, is on disk. */
  has: (asset: MediaAsset, box: number) => boolean
  /** Makes the copy, or the note, and records it; throws when it could not be made this time. */
  make: (asset: MediaAsset, box: DisplayBox) => Promise<void>
}

/** Makes pictures' display copies, one at a time: the ones asked for first, then the rest. */
export class DisplayCopies {
  /** Waiting, in order; the one being made is not in it. */
  private queue: string[] = []
  private running: { id: string; done: Promise<void> } | null = null
  private stopped = false
  /** Copies that could not be made this session (id and box): not tried again until the app starts again. */
  private failed = new Set<string>()

  constructor(private readonly host: DisplayHost) {}

  private wants(asset: MediaAsset, box: DisplayBox): boolean {
    return mayNeedDisplayCopy(asset, box) && !this.failed.has(`${asset.id}-${box.height}`) && !this.host.has(asset, box.height)
  }

  /** Queues every picture that wants a copy at the size asked for, after those already waiting. */
  scan(): void {
    if (this.stopped) return
    const box = displayBox(this.host.size())
    if (!box) {
      this.queue = []
      return
    }
    const wanted = new Set<string>()
    for (const asset of this.host.assets()) {
      if (asset.id !== this.running?.id && this.wants(asset, box)) wanted.add(asset.id)
    }
    const queued = new Set(this.queue)
    this.queue = [...this.queue.filter((id) => wanted.has(id)), ...[...wanted].filter((id) => !queued.has(id))]
    void this.next()
  }

  /** One picture just added: to the front of the queue, if it wants a copy, as it is the likeliest to be shown next. */
  soon(id: string): void {
    if (this.stopped) return
    const box = displayBox(this.host.size())
    const asset = this.host.get(id)
    if (!box || !asset || this.running?.id === id || !this.wants(asset, box)) return
    this.queue = [id, ...this.queue.filter((q) => q !== id)]
    void this.next()
  }

  /** The picture whose copy is being made now, or null. */
  making(): string | null {
    return this.running?.id ?? null
  }

  /** Takes a picture off the queue, and resolves once its copy is not being made: before its file is deleted. */
  async forget(id: string): Promise<void> {
    this.queue = this.queue.filter((q) => q !== id)
    if (this.running?.id === id) await this.running.done
  }

  stop(): void {
    this.stopped = true
    this.queue = []
  }

  /** Whether a copy is being made or waits to be: for tests and the log. */
  busy(): boolean {
    return this.running !== null || this.queue.length > 0
  }

  private async next(): Promise<void> {
    if (this.running || this.stopped) return
    const id = this.queue.shift()
    if (!id) return
    const box = displayBox(this.host.size())
    const asset = this.host.get(id)
    const done = (async (): Promise<void> => {
      if (!box || !asset || this.host.has(asset, box.height)) return
      try {
        await this.host.make(asset, box)
      } catch (err) {
        this.failed.add(`${id}-${box.height}`)
        log.warn(`media: no display copy of ${asset.name}`, err)
      }
    })()
    this.running = { id, done }
    try {
      await done
    } finally {
      this.running = null
      // The size asked for changed while it was made, which a scan then skipped: looked at again for the new one.
      if (displayBox(this.host.size())?.height !== box?.height) this.scan()
      else void this.next()
    }
  }
}
