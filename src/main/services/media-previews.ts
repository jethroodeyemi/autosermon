/**
 * Posters for the media bin's videos, and thumbnails for its pictures (all but
 * the small ones, made at import): what a tile is drawn from instead of the
 * file itself.
 *
 * Every video tile used to be a `<video preload="metadata">`, which is a
 * decoder each, and a picture with no thumbnail loaded its full-size original
 * into a tile a hundred pixels wide. On a small computer with a few hundred
 * backgrounds that was the dock, scrolling at a few frames a second. Now a
 * hidden window (media.ts's OffscreenRenderer) draws one frame of each file,
 * once, and the frame is kept with the file as a small JPEG, like a picture's
 * thumbnail — with a video's length, read at the same time.
 *
 * They are made after an import, in the background, and for files imported
 * before this existed, the first time their tile is on screen. Nothing here
 * touches Electron, so the rules can be tested on their own.
 */
import { open } from 'node:fs/promises'
import type { MediaPreview } from '@shared/ipc'
import type { Id, MediaAsset } from '@shared/types'

/* -------------------------------------------------------------- which */

/**
 * Whether a file gets a preview at all. An internal picture does not: nothing
 * lists it, its slides draw it from the file, and a sync bringing in
 * thousands would make one for each. An internal video does, when one of its
 * slides' thumbnails asks: without its poster each thumbnail plays the video.
 */
export const previewable = (asset: MediaAsset): boolean => !asset.internal || asset.kind === 'video'

/** Whether a file still needs its picture made, or a video its length read. */
export const needsPreview = (asset: MediaAsset): boolean => {
  if (!previewable(asset)) return false
  if (asset.kind === 'video') return !asset.thumb || !(typeof asset.duration === 'number' && asset.duration > 0)
  if (asset.kind === 'image') return !asset.thumb
  return false
}

/** What a tile has to draw with, as it stands. */
export const previewOf = (asset: MediaAsset): MediaPreview => {
  const out: MediaPreview = { id: asset.id }
  if (asset.thumb) out.thumb = asset.thumb
  if (typeof asset.duration === 'number' && asset.duration > 0) out.duration = asset.duration
  return out
}

/* ---------------------------------------------------------- the frame */

/**
 * Where in a video its poster is taken, in seconds.
 *
 * A tenth of the way in, which is past the fade from black most motion
 * backgrounds open with; no earlier than a second (or halfway, for a clip
 * shorter than two), and no later than ten, so a long file does not have to
 * be read far. Nought when the length is not known: the first frame.
 *
 * Self-contained on purpose: the hidden window's page runs this same function
 * from its source (see `posterPage`), so there is one rule, not two.
 */
export function posterTime(duration: number): number {
  if (!(duration > 0) || duration === Infinity) return 0
  return Math.min(10, Math.max(Math.min(1, duration / 2), duration * 0.1))
}

/** The title the hidden page sets when it is done; everything after it is the answer. */
export const GRAB_TITLE = 'autosermon-frame:'

/** Where on the page the picture was drawn, in the page's pixels. */
export interface GrabArea {
  x: number
  y: number
  width: number
  height: number
}

export type GrabAnswer = { ready: true; duration?: number; area?: GrabArea } | { ready: false; reason: 'error' | 'timeout' }

/**
 * What the page said: ready (with a video's length, when it had one, and
 * where a picture was drawn, when the page knew), or why not.
 */
export const readGrabTitle = (title: string): GrabAnswer => {
  if (!title.startsWith(GRAB_TITLE)) return { ready: false, reason: 'timeout' }
  const said = title.slice(GRAB_TITLE.length)
  if (said === 'error') return { ready: false, reason: 'error' }
  if (!said.startsWith('ready')) return { ready: false, reason: 'timeout' }
  const [length, where = ''] = said.slice('ready:'.length).split(';')
  const out: GrabAnswer = { ready: true }
  const seconds = Number(length)
  if (length && Number.isFinite(seconds) && seconds > 0) out.duration = seconds
  const [x, y, width, height] = where.split(',').map(Number)
  if ([x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0) {
    out.area = { x, y, width, height }
  }
  return out
}

/** A URL as a script literal that cannot close the script it is in. */
const scriptString = (value: string): string => JSON.stringify(value).replace(/</g, '\\u003c')

const PAGE_STYLE =
  '<style>html,body{margin:0;width:100%;height:100%;background:#000;overflow:hidden}' +
  '#m{width:100%;height:100%;object-fit:contain;display:block;background:#000}</style>'

/**
 * The pages' rule for where a frame of w by h landed, fitted inside the
 * element's W by H: ";x,y,w,h" in the page's pixels, or nothing when a size
 * is not known.
 */
const PAGE_AREA =
  'function area(W,H,w,h){if(!(W>0&&H>0&&w>0&&h>0))return "";' +
  'var s=Math.min(W/w,H/h),dw=Math.max(1,Math.min(W,Math.round(w*s))),dh=Math.max(1,Math.min(H,Math.round(h*s)));' +
  'return ";"+Math.floor((W-dw)/2)+","+Math.floor((H-dh)/2)+","+dw+","+dh}'

/**
 * The page that draws one frame of a video and says when it has.
 *
 * A video whose file carries no length (a browser's own recordings) reports
 * Infinity until it has been read to the end, so it is sent to the end first
 * — its length arrives as it gets there — and back to its poster frame after.
 * A seek still under way when another is asked for answers only once, for
 * the last. Two animation frames after the seek is when the frame is on the
 * page, not merely decoded. It says where the frame landed, as the picture
 * page does, so a portrait or very wide clip's poster is cut to the clip
 * rather than kept with bars the clip does not have.
 */
export const posterPage = (src: string): string =>
  '<!doctype html><meta charset="utf-8">' +
  PAGE_STYLE +
  '<video id="m" muted playsinline preload="auto"></video><script>(function(){' +
  `var posterTime=${posterTime.toString()};` +
  'var v=document.getElementById("m"),phase=0,told=false;' +
  `function tell(s){if(told)return;told=true;document.title=${scriptString(GRAB_TITLE)}+s}` +
  PAGE_AREA +
  'function known(){return isFinite(v.duration)&&v.duration>0}' +
  'function painted(){requestAnimationFrame(function(){requestAnimationFrame(function(){' +
  'tell("ready:"+(known()?v.duration:"")+area(v.clientWidth,v.clientHeight,v.videoWidth,v.videoHeight))})})}' +
  'function toFrame(){if(phase===2)return;phase=2;var t=posterTime(v.duration);' +
  'if(Math.abs(v.currentTime-t)>0.01){v.currentTime=t}else{painted()}}' +
  'v.addEventListener("error",function(){tell("error")});' +
  'v.addEventListener("loadeddata",function(){if(phase!==0)return;' +
  'if(known()){toFrame()}else{phase=1;v.currentTime=1e9}});' +
  'v.addEventListener("durationchange",function(){if(phase===1&&known())toFrame()});' +
  'v.addEventListener("seeked",function(){if(v.seeking)return;if(phase===1){toFrame()}else if(phase===2){painted()}});' +
  `v.src=${scriptString(src)};` +
  '})();</script>'

/**
 * The page that draws a picture's thumbnail: every picture but a small one,
 * which is quicker decoded where it is imported.
 *
 * It says where in the window the picture landed, so the frame is cut to it
 * rather than kept with bars: the window is shaped from the size in the
 * file's header, and a phone photo's header gives it before it is turned
 * upright, which this page does as the screens do.
 */
export const picturePage = (src: string): string =>
  '<!doctype html><meta charset="utf-8">' +
  PAGE_STYLE +
  // A see-through picture on a checkerboard, as editors show one: on black, a dark logo was a black tile.
  '<style>#m{background-color:#4a4a4a;background-image:linear-gradient(45deg,#363636 25%,transparent 25%,transparent 75%,#363636 75%),' +
  'linear-gradient(45deg,#363636 25%,transparent 25%,transparent 75%,#363636 75%);background-size:16px 16px;background-position:0 0,8px 8px}</style>' +
  '<img id="m" alt=""><script>(function(){' +
  'var p=document.getElementById("m"),told=false;' +
  `function tell(s){if(told)return;told=true;document.title=${scriptString(GRAB_TITLE)}+s}` +
  PAGE_AREA +
  'function painted(){requestAnimationFrame(function(){requestAnimationFrame(function(){' +
  'tell("ready:"+area(p.clientWidth,p.clientHeight,p.naturalWidth,p.naturalHeight))})})}' +
  'p.addEventListener("error",function(){tell("error")});' +
  'p.addEventListener("load",function(){(p.decode?p.decode():Promise.resolve()).then(painted,function(){tell("error")})});' +
  `p.src=${scriptString(src)};` +
  '})();</script>'

/* ------------------------------------------------------- the length */

type Read = (offset: number, length: number) => Promise<Uint8Array>

const u32 = (b: Uint8Array, i: number): number => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
const fourcc = (b: Uint8Array, i: number): string => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])

/** A box's size and the length of its header; null for one that cannot be a box. */
const boxAt = (head: Uint8Array, room: number): { size: number; header: number; type: string } | null => {
  if (head.length < 8) return null
  const type = fourcc(head, 4)
  let size = u32(head, 0)
  let header = 8
  if (size === 1) {
    if (head.length < 16) return null
    size = u32(head, 8) * 2 ** 32 + u32(head, 12)
    header = 16
  } else if (size === 0) {
    size = room
  }
  return size >= header ? { size, header, type } : null
}

/** Seconds from an `mvhd` box's body (after its header), or null. */
const mvhdSeconds = (body: Uint8Array): number | null => {
  if (body.length < 20) return null
  const version = body[0]
  let scale: number
  let units: number
  if (version === 1) {
    if (body.length < 32) return null
    scale = u32(body, 20)
    units = u32(body, 24) * 2 ** 32 + u32(body, 28)
  } else {
    scale = u32(body, 12)
    units = u32(body, 16)
    // All ones is "not known", which an encoder writes for a live recording.
    if (units === 0xffffffff) return null
  }
  if (!scale || !units) return null
  const seconds = units / scale
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

/** How many boxes are walked before a file is taken to be something else. */
const BOX_LIMIT = 256

/**
 * A QuickTime or MP4 file's length, from its movie header.
 *
 * The header can sit at either end of the file — a camera writes it last —
 * so the top-level boxes are stepped over by their sizes rather than read,
 * which is a few dozen small reads for a file of any size. Null for anything
 * that is not such a file; the hidden window reads the length then.
 */
export const mp4Duration = async (read: Read, fileSize: number): Promise<number | null> => {
  let offset = 0
  for (let n = 0; n < BOX_LIMIT && offset + 8 <= fileSize; n += 1) {
    const box = boxAt(await read(offset, 16), fileSize - offset)
    if (!box) return null
    if (box.type === 'moov') {
      const end = Math.min(fileSize, offset + box.size)
      let child = offset + box.header
      for (let m = 0; m < BOX_LIMIT && child + 8 <= end; m += 1) {
        const inner = boxAt(await read(child, 16), end - child)
        if (!inner) return null
        if (inner.type === 'mvhd') return mvhdSeconds(await read(child + inner.header, 32))
        child += inner.size
      }
      return null
    }
    offset += box.size
  }
  return null
}

const MP4_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v'])

/** A video file's length on disk, for the formats whose header says it; null otherwise. */
export const videoFileDuration = async (path: string, mime: string): Promise<number | null> => {
  if (!MP4_TYPES.has(mime)) return null
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(path, 'r')
    const file = handle
    const { size } = await file.stat()
    const read: Read = async (offset, length) => {
      const want = Math.max(0, Math.min(length, size - offset))
      if (want === 0) return new Uint8Array(0)
      const buf = Buffer.alloc(want)
      const { bytesRead } = await file.read(buf, 0, want, offset)
      return buf.subarray(0, bytesRead)
    }
    return await mp4Duration(read, size)
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/* --------------------------------------------------------- the queue */

/** How many may wait for a hidden window after imports before the rest wait to be shown. */
export const SOON_LIMIT = 16

/**
 * Previews made one at a time, each at most once a session.
 *
 * One at a time because each is a video decoded in a hidden window, and a
 * small computer playing a service should not be decoding six. At most once,
 * because a file that would not give a frame will not give one on the next
 * scroll either; the next launch tries again.
 */
export class PreviewJobs<R> {
  private tail: Promise<unknown> = Promise.resolve()
  private waiting = new Map<Id, Promise<R | null>>()
  private done = new Set<Id>()
  private stopped = false

  constructor(
    private readonly make: (id: Id) => Promise<R | null>,
    private readonly soonLimit = SOON_LIMIT
  ) {}

  /** Made already, or on its way: either way not to be started again. */
  tried(id: Id): boolean {
    return this.done.has(id) || this.waiting.has(id)
  }

  /** How many are queued or being made. */
  get pending(): number {
    return this.waiting.size
  }

  /**
   * Makes one, after whatever is ahead of it. Asked again while it is
   * waiting, the same answer; asked after it is done, null.
   */
  run(id: Id): Promise<R | null> {
    const queued = this.waiting.get(id)
    if (queued) return queued
    if (this.stopped || this.done.has(id)) return Promise.resolve(null)
    const job = this.tail
      .then(async () => {
        if (this.stopped) return null
        try {
          return await this.make(id)
        } catch {
          return null
        }
      })
      .finally(() => {
        this.waiting.delete(id)
        this.done.add(id)
      })
    this.waiting.set(id, job)
    this.tail = job.catch(() => undefined)
    return job
  }

  /**
   * In the background after an import, unless the queue is already long: a
   * sync bringing in hundreds of videos leaves the rest to be made as they
   * are shown, rather than holding a decoder for an hour.
   */
  soon(id: Id): boolean {
    if (this.stopped || this.tried(id) || this.waiting.size >= this.soonLimit) return false
    void this.run(id)
    return true
  }

  /** May be made once more: a picture that lost its thumbnail when a deck took it, and is back in the dock. */
  again(id: Id): void {
    this.done.delete(id)
  }

  /** Resolves when `id` is not being made: before its file is deleted, say. */
  async settled(id: Id): Promise<void> {
    await this.waiting.get(id)?.catch(() => undefined)
  }

  /** Nothing more is started; what is queued answers null. */
  stop(): void {
    this.stopped = true
  }
}
