/**
 * The media library.
 *
 * Files are copied into `paths.media` under a content-hash name, which dedupes
 * repeated imports for free and gives every machine the same id for the same
 * bytes. Image dimensions are read straight out of the file header — no native
 * decoders — and thumbnails are rasterised in a hidden Chromium window, which
 * is also what the slide-image exporter uses. A video's poster frame and
 * length are made in another such window, once; see media-previews.ts. Both
 * are kept as small files in the media folder's thumbs, which the index
 * names by address. Large videos and huge pictures get lighter copies for
 * the screens; see media-playback.ts.
 */
import { tr, trn } from '../../shared/i18n'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, watch, type FSWatcher } from 'node:fs'
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { constants as osConstants, setPriority, tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, dialog, nativeImage, net, session, shell } from 'electron'
import type { NativeImage, Session } from 'electron'
import type { Folder, Id, MediaAsset, MediaDeletion, UnusedMedia } from '@shared/types'
import type { MediaPreview } from '@shared/ipc'
import type { ServiceContext, ServiceModule } from '../context'
import { makeId } from '@shared/defaults'
import { browsableMedia } from '@shared/media'
import { coerceCrop, isMediaFit } from '@shared/media-fit'
import { log } from '../log'
import { explorerPath } from '../paths'
import { renameWhenFree } from '../rename'
import { freePath, moveToTrash, trashableName } from './trash'
import { coerceFolder, coerceMediaAsset, isRecord, readJsonFile, writeJsonAtomic } from './formats'
import {
  DISPLAY_DIR,
  DISPLAY_EXTS,
  DISPLAY_NONE,
  DisplayCopies,
  PLAYBACK_DIR,
  PlaybackCopies,
  displayBox,
  displayCopyScript,
  displayCopyType,
  displayNames,
  displayStem,
  playbackTarget,
  readDisplayAnswer,
  type DisplayAnswer,
  type DisplayBox
} from './media-playback'
import {
  GRAB_TITLE,
  type GrabArea,
  PreviewJobs,
  needsPreview,
  picturePage,
  posterPage,
  previewable,
  previewOf,
  readGrabTitle,
  videoFileDuration
} from './media-previews'
import {
  assetsInUse,
  assetsOnScreen,
  assetsShowing,
  mediaUses,
  powerPointPictures,
  proPresenterPictures,
  unusedInternal,
  type AssetHolders
} from './media-use'

/* ----------------------------------------------------------------- mime */

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  heic: 'image/heic',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac'
}

const EXT_BY_MIME: Record<string, string> = Object.entries(MIME_BY_EXT).reduce<Record<string, string>>(
  (acc, [ext, mime]) => {
    if (!acc[mime]) acc[mime] = ext
    return acc
  },
  {}
)

/*
 * What the app's Chromium can draw and play, and nothing else.
 *
 * Every picture and video is shown by Chromium, on the screens and in the
 * thumbnails, and nothing here converts a file. AVI, MPEG and WMV do not play
 * in it at all; MKV plays or not depending on what is inside it, often with
 * no sound; Ogg Theora video has been removed from it; HEIC pictures do not
 * draw. They used to be offered by the picker and imported without a word,
 * and the slide showed a black frame on a Sunday.
 */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif']
export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm']
export const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'flac']
/** Media the app recognises and cannot play or draw; refused, with what to convert to. */
export const UNPLAYABLE_VIDEO = ['avi', 'mkv', 'mpg', 'mpeg', 'ogv', 'wmv', 'flv', '3gp']
export const UNPLAYABLE_IMAGE = ['heic', 'heif', 'tif', 'tiff']

const cleanExt = (name: string): string => {
  const raw = extname(name).replace(/^\./, '').toLowerCase()
  return /^[a-z0-9]{1,5}$/.test(raw) ? raw : ''
}

const mimeFor = (name: string, fallbackMime?: string): string =>
  MIME_BY_EXT[cleanExt(name)] ?? fallbackMime ?? 'application/octet-stream'

const kindFor = (name: string, mime: string): MediaAsset['kind'] => {
  const ext = cleanExt(name)
  if (VIDEO_EXTENSIONS.includes(ext) || mime.startsWith('video/')) return 'video'
  if (AUDIO_EXTENSIONS.includes(ext) || mime.startsWith('audio/')) return 'audio'
  return 'image'
}

/** 'video' or 'image' for a format the app knows and cannot show, else null. */
const unplayable = (name: string): 'video' | 'image' | null => {
  const ext = cleanExt(name)
  if (UNPLAYABLE_VIDEO.includes(ext)) return 'video'
  if (UNPLAYABLE_IMAGE.includes(ext)) return 'image'
  return null
}

/**
 * Why a file did not come in, without the paths a system error names
 * ("ENOSPC: no space left on device, copyfile 'C:\…'" is "no space left on
 * device"), so a full disk gives every file the same reason.
 */
export const importFailure = (err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err)
  return /^E[A-Z]+: ([^,]+)/.exec(message)?.[1] ?? message
}

/**
 * Whether a file is media this app can actually render.
 *
 * `kindFor` falls through to 'image', so without this check any file at all —
 * a .txt, an .exe — imported cleanly and was filed as an image. A slide
 * referencing it would then show a broken picture on the audience display.
 */
const isSupportedMedia = (name: string, mime: string): boolean => {
  const ext = cleanExt(name)
  if (unplayable(name)) return false
  if (IMAGE_EXTENSIONS.includes(ext) || VIDEO_EXTENSIONS.includes(ext) || AUDIO_EXTENSIONS.includes(ext)) {
    return true
  }
  // A drag-and-drop with no usable extension can still declare a media type.
  return mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/')
}

/* --------------------------------------------------------- image probing */

export interface Dimensions {
  width: number
  height: number
}

const u16be = (b: Uint8Array, i: number): number => (b[i] << 8) | b[i + 1]
const u16le = (b: Uint8Array, i: number): number => b[i] | (b[i + 1] << 8)
const u32be = (b: Uint8Array, i: number): number =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
const u32le = (b: Uint8Array, i: number): number =>
  (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0
const ascii = (b: Uint8Array, i: number, len: number): string =>
  String.fromCharCode(...b.subarray(i, i + len))

const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

/** Parse width/height out of the file header. Returns null for unknown types. */
export const probeImageSize = (buf: Uint8Array): Dimensions | null => {
  if (buf.length < 16) return null

  // PNG: signature + IHDR
  if (buf[0] === 0x89 && ascii(buf, 1, 3) === 'PNG' && buf.length >= 24) {
    return { width: u32be(buf, 16), height: u32be(buf, 20) }
  }

  // GIF: logical screen descriptor
  if (ascii(buf, 0, 3) === 'GIF') {
    return { width: u16le(buf, 6), height: u16le(buf, 8) }
  }

  // BMP
  if (buf[0] === 0x42 && buf[1] === 0x4d && buf.length >= 26) {
    return { width: u32le(buf, 18) | 0, height: Math.abs(u32le(buf, 22) | 0) }
  }

  // WebP: RIFF container with VP8 / VP8L / VP8X chunks
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP' && buf.length >= 30) {
    const chunk = ascii(buf, 12, 4)
    if (chunk === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      return { width: u16le(buf, 26) & 0x3fff, height: u16le(buf, 28) & 0x3fff }
    }
    if (chunk === 'VP8L' && buf[20] === 0x2f) {
      const b0 = buf[21]
      const b1 = buf[22]
      const b2 = buf[23]
      const b3 = buf[24]
      return {
        width: (((b1 & 0x3f) << 8) | b0) + 1,
        height: (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) + 1
      }
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      const w = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1
      const h = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1
      return { width: w, height: h }
    }
    return null
  }

  // JPEG: walk the marker chain to the first start-of-frame
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1
        continue
      }
      const marker = buf[i + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      if (marker === 0xd9) break
      const len = u16be(buf, i + 2)
      if (len < 2) break
      if (JPEG_SOF.has(marker)) {
        return { width: u16be(buf, i + 7), height: u16be(buf, i + 5) }
      }
      i += 2 + len
    }
    return null
  }

  // SVG: read the root element attributes
  const head = ascii(buf, 0, Math.min(buf.length, 1024))
  if (head.includes('<svg')) {
    const w = /\bwidth\s*=\s*"([\d.]+)/.exec(head)
    const h = /\bheight\s*=\s*"([\d.]+)/.exec(head)
    if (w && h) return { width: Math.round(Number(w[1])), height: Math.round(Number(h[1])) }
    const vb = /viewBox\s*=\s*"[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)/.exec(head)
    if (vb) return { width: Math.round(Number(vb[1])), height: Math.round(Number(vb[2])) }
  }
  return null
}

/* ------------------------------------------------------ offscreen renders */

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * A frame cut to where a page drew its picture. `area` is in the page's
 * pixels and the frame may be at the screen's scale, so it is scaled by
 * the frame's width over the window's.
 */
const cropTo = (image: NativeImage, area: GrabArea, pageWidth: number): NativeImage => {
  const size = image.getSize()
  const scale = pageWidth > 0 ? size.width / pageWidth : 1
  const x = Math.min(size.width - 1, Math.max(0, Math.round(area.x * scale)))
  const y = Math.min(size.height - 1, Math.max(0, Math.round(area.y * scale)))
  const width = Math.max(1, Math.min(size.width - x, Math.round(area.width * scale)))
  const height = Math.max(1, Math.min(size.height - y, Math.round(area.height * scale)))
  // Bars thinner than a pixel or two are not worth a copy of the frame.
  if (size.width - width <= 2 && size.height - height <= 2) return image
  return image.crop({ x, y, width, height })
}

/** One frame of a file, drawn in the hidden window: the frame and a video's length, or why there is none. */
export type FrameGrab =
  | { ok: true; image: NativeImage; duration?: number; /** Every pixel black: the window may not have drawn. */ blank?: boolean }
  | { ok: false; reason: 'error' | 'timeout' }

/**
 * A frame with nothing drawn in it: every pixel looked at is black.
 *
 * A hidden window on some computers hands back its empty surface before the
 * page has painted (the windows that never drew a frame, 7831f8ad), and that
 * black frame became the tile's picture for good (user, Nov 2026: "sometimes
 * it's black even though clicking on it works"). An empty image counts too.
 */
export const blankFrame = (image: NativeImage): boolean => {
  if (image.isEmpty()) return true
  const { width, height } = image.getSize()
  const bitmap = image.toBitmap()
  const count = width * height
  if (count === 0 || bitmap.length < count * 4) return true
  const step = Math.max(1, Math.floor(count / 4000))
  for (let i = 0; i < count; i += step) {
    const o = i * 4
    if (bitmap[o] > 12 || bitmap[o + 1] > 12 || bitmap[o + 2] > 12) return false
  }
  return true
}

/**
 * Whether a PNG can be see-through: an alpha channel, or a transparent colour
 * (tRNS) before its pixels. Its thumbnail is drawn over a checkerboard rather
 * than decoded here, where the transparent part would come out black.
 */
export const pngHasAlpha = (head: Uint8Array): boolean => {
  if (head.length < 33 || head[0] !== 0x89 || head[1] !== 0x50 || head[2] !== 0x4e || head[3] !== 0x47) return false
  const colourType = head[25]
  if (colourType === 4 || colourType === 6) return true
  let at = 8
  while (at + 8 <= head.length) {
    const length = ((head[at] << 24) | (head[at + 1] << 16) | (head[at + 2] << 8) | head[at + 3]) >>> 0
    const type = String.fromCharCode(head[at + 4], head[at + 5], head[at + 6], head[at + 7])
    if (type === 'tRNS') return true
    if (type === 'IDAT' || type === 'IEND') return false
    at += 12 + length
  }
  return false
}

/** How far a page, or a picture of it, may be from its size: Linux makes a window as large as the screen a pixel smaller, and a scaled screen rounds. */
const SIZE_SLACK = 2
/** How many times a hidden window without its size is given it again, and how long it has to take it. */
const SIZE_TRIES = 15
const SIZE_WAIT_MS = 100
/** How long a page is waited for to say what it has to draw on. */
const VIEW_WAIT_MS = 2_000

/** What a page has to draw on, in its own pixels, and how many of the screen's go to one. */
export type PageView = readonly [width: number, height: number, scale: number]

/** Whether a picture is of the whole of a page this size. A picture is in the screen's pixels: a 1920 × 1080 page is 2880 × 1620 on a screen at 150%. */
export const holdsPage = (at: { width: number; height: number }, [w, h, scale]: PageView, width: number, height: number): boolean =>
  Math.abs(w - width) <= SIZE_SLACK &&
  Math.abs(h - height) <= SIZE_SLACK &&
  Math.abs(at.width - w * scale) <= SIZE_SLACK &&
  Math.abs(at.height - h * scale) <= SIZE_SLACK

/**
 * A reusable hidden Chromium window. Offscreen rendering means it never shows
 * on any display, and `capturePage` still produces a real frame.
 */
export class OffscreenRenderer {
  /** Numbers each renderer's page file, so two never write over each other. */
  private static pages = 0
  private win: BrowserWindow | null = null
  private lastPaint: NativeImage | null = null
  /** The page `grab` loads, written over for each file; null until one has been written. */
  private pageFile: string | null = null

  /** Latest painted frame. A method so reads are not narrowed by CFA. */
  private takePaint(): NativeImage | null {
    return this.lastPaint
  }

  private ensure(width: number, height: number): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      const [w, h] = this.win.getContentSize()
      if (w !== width || h !== height) this.win.setContentSize(width, height)
      return this.win
    }
    const win = new BrowserWindow({
      width,
      height,
      show: false,
      frame: false,
      useContentSize: true,
      webPreferences: {
        offscreen: true,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false
      }
    })
    // A new window is cut to the screen's work area whatever it was asked for; resizing it afterwards is not.
    // Without this a slide image on a 1080p screen came out 48 pixels short (the taskbar) and a 4K one smaller still.
    const [w, h] = win.getContentSize()
    if (w !== width || h !== height) win.setContentSize(width, height)
    win.webContents.setAudioMuted(true)
    win.webContents.on('paint', (_e, _dirty, image) => {
      this.lastPaint = image
    })
    this.win = win
    return win
  }

  /**
   * Loads a page that draws one frame of a file and says so in its title
   * (media-previews.ts), and captures that frame.
   *
   * The page is left for a blank one afterwards, whatever happened: a video
   * still open in here holds its file, and Windows will not delete a file
   * that is open.
   */
  async grab(html: string, width: number, height: number, timeoutMs: number): Promise<FrameGrab> {
    const win = this.ensure(width, height)
    const wc = win.webContents
    this.lastPaint = null
    let answer: (title: string) => void = () => undefined
    const told = new Promise<string>((resolve) => {
      answer = resolve
    })
    const onTitle = (_event: unknown, title: string): void => {
      if (title.startsWith(GRAB_TITLE)) answer(title)
    }
    const timer = setTimeout(() => answer(`${GRAB_TITLE}timeout`), timeoutMs)
    wc.on('page-title-updated', onTitle)
    try {
      /*
       * From a file, as the app's own windows load theirs: a page from a file
       * reading asset:// is what every window of the app already does. A
       * data: page only if the temp folder cannot be written.
       */
      const page = await this.writePage(html)
      const loading = page ? win.loadFile(page) : win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      await loading.catch(() => undefined)
      const said = readGrabTitle(await told)
      if (!said.ready) return { ok: false, reason: said.reason }
      let shot = await this.shoot(win, width, height)
      if (!shot) return { ok: false, reason: 'timeout' }
      // Black all over: most often nothing drawn yet. The last frame painted, else a moment longer.
      // Only at the size of the first, which holds the whole page.
      const first = shot.getSize()
      const sameSize = (img: NativeImage): boolean => {
        const at = img.getSize()
        return at.width === first.width && at.height === first.height
      }
      for (const wait of [150, 400]) {
        if (!blankFrame(shot)) break
        const painted = this.takePaint()
        if (painted && sameSize(painted) && !blankFrame(painted)) {
          shot = painted
          break
        }
        await delay(wait)
        const again = await wc.capturePage()
        if (!again.isEmpty() && sameSize(again)) shot = again
      }
      const image = said.area ? cropTo(shot, said.area, width) : shot
      return { ok: true, image, duration: said.duration, blank: blankFrame(image) }
    } finally {
      clearTimeout(timer)
      wc.removeListener('page-title-updated', onTitle)
      if (!win.isDestroyed()) await win.loadURL('about:blank').catch(() => undefined)
    }
  }

  /** The window as it stands, or null when it hands over nothing. */
  private async capture(win: BrowserWindow): Promise<NativeImage | null> {
    const shot = await win.webContents.capturePage()
    if (!shot.isEmpty()) return shot
    const painted = this.takePaint()
    if (painted && !painted.isEmpty()) return painted
    await delay(200)
    const again = await win.webContents.capturePage()
    return again.isEmpty() ? null : again
  }

  /** What the page has to draw on; null when it does not say. */
  private async view(win: BrowserWindow): Promise<PageView | null> {
    const said: Promise<PageView | null> = win.webContents.executeJavaScript('[innerWidth, innerHeight, devicePixelRatio]').catch(() => null)
    return Promise.race([said, delay(VIEW_WAIT_MS).then(() => null)])
  }

  /**
   * A picture of the whole page, or null.
   *
   * A window larger than the screen does not always have the size it was
   * given. Linux cuts it to the screen a moment later, and a 4K slide was
   * exported at 1279 × 1023. Across two screens of different scales it is
   * smaller while the page loads, and the picture was as large as the slide
   * with two thirds of it on. The window's own size says neither, so the page
   * is asked, and the window given its size again until it has it.
   *
   * One in a hundred and twenty on Linux goes on believing it has the size,
   * and a window given the size it has does nothing: it is given another first.
   */
  private async shoot(win: BrowserWindow, width: number, height: number): Promise<NativeImage | null> {
    let resized = false
    for (let tries = 0; tries < SIZE_TRIES; tries += 1) {
      const view = await this.view(win)
      const shot = view && (await this.capture(win))
      if (!shot || win.isDestroyed()) return null
      if (holdsPage(shot.getSize(), view, width, height)) {
        if (!resized) return shot
        // The rest of the page has only now been drawn: once more, with its pictures in it.
        resized = false
      } else {
        resized = true
        const [w, h] = win.getContentSize()
        if (Math.abs(w - width) <= SIZE_SLACK && Math.abs(h - height) <= SIZE_SLACK) win.setContentSize(width, height - 2 * SIZE_SLACK)
        win.setContentSize(width, height)
      }
      await delay(SIZE_WAIT_MS)
    }
    return null
  }

  private async writePage(html: string): Promise<string | null> {
    const file = this.pageFile ?? join(tmpdir(), `autosermon-frame-${process.pid}-${(OffscreenRenderer.pages += 1)}.html`)
    try {
      await writeFile(file, html)
      this.pageFile = file
      return file
    } catch {
      return null
    }
  }

  dispose(): void {
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
    this.lastPaint = null
    if (this.pageFile) void unlink(this.pageFile).catch(() => undefined)
    this.pageFile = null
  }
}

/** The session the copier's window has to itself, kept in memory only. */
const COPIER_PARTITION = 'autosermon-display-copies'
/** Its page, at the media folder's own address; served by its session, never a file. */
const COPIER_PAGE = 'asset://media/.display-copier.html'
const COPIER_HTML = '<!doctype html><meta charset="utf-8"><title>Display copies</title>'
/** How long one picture may take to be copied before the window is closed on it. */
const COPY_TIMEOUT_MS = 60_000

/**
 * The hidden window that draws pictures' display copies (media-playback.ts).
 *
 * A copy is drawn on a canvas and read back, and Chromium lets a page read a
 * canvas only when what was drawn on it came from the page's own origin. The
 * app's pages are files, and asset:// is another origin; so this window has
 * a session of its own, in which asset:// serves its page and the one
 * picture being copied, and nothing else. The screens' asset:// is not this
 * one, and is untouched.
 */
export class PictureCopier {
  private win: BrowserWindow | null = null
  private ses: Session | null = null
  /** The file in the media folder the page may read now; null between copies. */
  private allowed: string | null = null
  /**
   * Ends the copy being drawn when its window goes. A script running in a
   * window that is destroyed is not always answered, so without this a
   * deleted picture or a crashed window would hold the queue for a minute.
   */
  private abort: (() => void) | null = null

  constructor(private readonly dir: string) {}

  private session(): Session {
    if (this.ses) return this.ses
    const ses = session.fromPartition(COPIER_PARTITION)
    // The session outlives a copier: one made before this would answer for this one, from its own folder.
    if (ses.protocol.isProtocolHandled('asset')) ses.protocol.unhandle('asset')
    ses.protocol.handle('asset', (request) => this.serve(request.url))
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    this.ses = ses
    return ses
  }

  private serve(url: string): Response | Promise<Response> {
    if (url === COPIER_PAGE) return new Response(COPIER_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    let name = ''
    try {
      const parsed = new URL(url)
      if (parsed.hostname === 'media') name = decodeURIComponent(parsed.pathname.slice(1))
    } catch {
      name = ''
    }
    if (!this.allowed || name !== this.allowed) return new Response('Forbidden', { status: 403 })
    const file = join(this.dir, basename(name))
    // Streamed from the disk; read whole should that be refused, as a picture is read once.
    return net.fetch(pathToFileURL(file).href).catch(async () => {
      const type = MIME_BY_EXT[cleanExt(name)] ?? 'application/octet-stream'
      return new Response(await readFile(file), { headers: { 'content-type': type } })
    })
  }

  private ensure(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win
    const win = new BrowserWindow({
      width: 64,
      height: 64,
      show: false,
      frame: false,
      webPreferences: {
        session: this.session(),
        offscreen: true,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    win.webContents.setAudioMuted(true)
    // Nothing on it is ever looked at.
    win.webContents.setFrameRate(1)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    // Gone (a picture too large for its memory, say): the next copy gets a window of its own.
    win.webContents.on('render-process-gone', () => {
      if (this.win === win) this.dispose()
    })
    this.win = win
    return win
  }

  /** Below the screens, the desk and the transcription, which all want the processor more. */
  private lowerPriority(win: BrowserWindow): void {
    try {
      const pid = win.webContents.getOSProcessId()
      if (pid > 0) setPriority(pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      /* drawn at normal priority */
    }
  }

  /** Draws one picture's copy: `file` is the original's name in the media folder. Throws when the window could not run at all. */
  async copy(file: string, box: DisplayBox, type: string): Promise<DisplayAnswer> {
    const win = this.ensure()
    const wc = win.webContents
    const name = basename(file)
    this.allowed = name
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), COPY_TIMEOUT_MS)
    })
    let gone: () => void = () => undefined
    const closed = new Promise<'gone'>((resolve) => {
      gone = () => resolve('gone')
    })
    this.abort = gone
    wc.once('destroyed', gone)
    const drawn = async (): Promise<unknown> => {
      await win.loadURL(COPIER_PAGE)
      this.lowerPriority(win)
      return wc.executeJavaScript(displayCopyScript(`asset://media/${encodeURIComponent(name)}`, box, type))
    }
    try {
      const said: unknown = await Promise.race([drawn(), late, closed])
      if (said === 'gone') throw new Error(tr('the window closed'))
      if (said === 'late') {
        // Closed on it, which stops the decoding: a picture too large to copy in a minute is shown as it is.
        this.dispose()
        return { made: false, none: false, reason: 'timeout', lasting: false }
      }
      return readDisplayAnswer(said)
    } finally {
      clearTimeout(timer)
      this.allowed = null
      if (this.abort === gone) this.abort = null
      if (!wc.isDestroyed()) wc.removeListener('destroyed', gone)
    }
  }

  dispose(): void {
    this.abort?.()
    this.abort = null
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
  }
}

const THUMB_WIDTH = 320
const THUMB_HEIGHT = 180
/**
 * A PNG or JPEG up to this many pixels has its thumbnail made as it is
 * imported, here: a few milliseconds. Anything bigger is drawn in the hidden
 * preview window, in a process of its own, because decoding a phone photo
 * here takes a few hundred and every click waits behind it.
 */
const INLINE_THUMB_PIXELS = 1_000_000
const INLINE_THUMB_BYTES = 2_000_000
/** The most a picture the preview window could not draw is decoded here instead, as every picture once was. */
const THUMB_MAX_BYTES = 12_000_000

/** How long the hidden window may take over one file's frame before it is given up on. */
const PREVIEW_TIMEOUT_MS = 10_000
/** How long after a failed or black preview it is tried once more. */
const PREVIEW_AGAIN_MS = 4_000
/** The most picture thumbnails looked at for black after one launch: a big library is covered over a few. */
const BLANK_CHECK_LIMIT = 600
/** The preview window is closed after this long with nothing to draw, to give its memory back. */
const PREVIEW_IDLE_MS = 20_000
/** Pictures' copies are handed to the screens this long after the first is made, a batch at a time. */
const DISPLAY_RELEASE_MS = 4_000
/** The copier's window failing this many times running cannot copy at all: no more are tried this session. */
const COPIER_GIVE_UP = 3
/** The videos the operating system's own thumbnailer reads reliably, should the hidden window fail. */
const SHELL_THUMB_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v'])

/**
 * How tall the preview window is for a picture's thumbnail or a video's
 * poster: its shape at a thumbnail's width, as its header gives it, within
 * reason; square when that is not known. The frame is cut to where the picture landed, so
 * a shape that is off costs only resolution.
 */
export const pictureWindowHeight = (asset: Pick<MediaAsset, 'width' | 'height'>): number => {
  const { width = 0, height = 0 } = asset
  if (!(width > 0 && height > 0)) return THUMB_WIDTH
  return Math.min(THUMB_WIDTH * 2, Math.max(THUMB_HEIGHT / 2, Math.round((THUMB_WIDTH * height) / width)))
}

/** A frame as a thumbnail: no wider than a thumbnail, as small JPEG bytes. */
const jpegThumb = (image: NativeImage): Buffer | undefined => {
  if (image.isEmpty()) return undefined
  const small = image.getSize().width > THUMB_WIDTH ? image.resize({ width: THUMB_WIDTH, quality: 'good' }) : image
  return small.toJPEG(72)
}

/* ------------------------------------------------------- thumbnail files */

/*
 * Tiles' pictures, one small file each, in the media folder so asset://
 * serves them to every window. They used to be data URLs inside media.json:
 * about 50 MB for a few thousand files, written whole after every import and
 * sent whole to every window on every change to the dock. The index keeps
 * only the address, which 1.0.7 and earlier also show as they are.
 */
export const THUMB_DIR = 'thumbs'
const THUMB_URL = `asset://media/${THUMB_DIR}/`

/** A thumbnail's file name: the asset's id, which is a content hash, or a hash of an id that would not make a safe name. */
const thumbName = (id: Id, ext = 'jpg'): string =>
  `${/^[\w-]{1,64}$/.test(id) ? id : createHash('sha256').update(id).digest('hex').slice(0, 32)}.${ext}`

/** The file in the thumbnail folder an address names; null for an inline picture or any other address. */
export const thumbFile = (thumb: string | undefined): string | null => {
  if (!thumb?.startsWith(THUMB_URL)) return null
  let name: string
  try {
    name = decodeURIComponent(thumb.slice(THUMB_URL.length))
  } catch {
    return null
  }
  return /^[\w-]+\.(jpg|png|webp|gif|bmp)$/.test(name) ? name : null
}

const INLINE_THUMB = /^data:image\/(jpeg|png|webp|gif|bmp);base64,/

/** An inline thumbnail's bytes, as 1.0.7 and earlier kept them; null for anything else. */
const inlineThumb = (thumb: string | undefined): { mime: string; ext: string; bytes: Buffer } | null => {
  const found = thumb ? INLINE_THUMB.exec(thumb) : null
  if (!thumb || !found) return null
  const bytes = Buffer.from(thumb.slice(found[0].length), 'base64')
  if (bytes.length === 0) return null
  return { mime: `image/${found[1]}`, ext: found[1] === 'jpeg' ? 'jpg' : found[1], bytes }
}

/* ------------------------------------------------------------ the store */

/*
 * 2: PowerPoint pictures are internal. An index at 1 was written before the
 * flag, and its PowerPoint shelves are migrated once on load (see
 * `migratePowerPoint`); writing 2 is what makes that once.
 *
 * 3: so are the pictures a ProPresenter presentation shows. An index at 2 was
 * written by 1.0.1, whose sync filed them on a shelf named after their
 * library; `migrateProPresenter` moves them once.
 */
const POWERPOINT_INTERNAL = 2
const PROPRESENTER_INTERNAL = 3
const INDEX_VERSION = PROPRESENTER_INTERNAL

/** The index is written this long after the last change, */
const SAVE_QUIET_MS = 200
/** and no later than this after the first one not yet written. */
const SAVE_MAX_WAIT_MS = 1_000

interface MediaIndexFile {
  version: number
  assets: MediaAsset[]
  /** Shelves in the media dock. Absent in files written before they existed. */
  folders?: Folder[]
}

export interface MediaBytes {
  file: string
  mime: string
  bytes: Uint8Array
  /** Carried into documents, so a restore keeps a deck's pictures out of the dock. */
  internal?: boolean
}

export interface ImportOptions {
  /**
   * Keep the file out of every media list: a picture an item's slides are
   * drawn from, not one a person chose. A file already in the library keeps
   * what it is, so a church's own background that a deck or a ProPresenter
   * presentation happens to contain stays in the dock.
   */
  internal?: boolean
  /**
   * SHA-256 of a file's bytes in hex, by its path, taken as the file was
   * written (a phone's upload): the file is not read again to hash it.
   */
  hashes?: ReadonlyMap<string, string>
  /**
   * Take each new file by renaming it into place rather than copying it,
   * for a file already staged in the media folder. A file already in the
   * library, or one refused, is left where it is for the caller.
   */
  move?: boolean
}

/** How importFile takes a file in: see ImportOptions, for one file. */
export interface FileImport {
  internal?: boolean
  /** SHA-256 of the file in hex, taken as it was written: it is not read again to hash it. */
  hash?: string
  /** Renamed into place rather than copied; left where it is when it is here already. */
  move?: boolean
}

export interface MediaStore {
  /** Every asset, internal ones included: what backups, documents and renders read. */
  list: () => MediaAsset[]
  /** What a person browses: every asset but the internal ones. */
  browsable: () => MediaAsset[]
  folders: () => Folder[]
  saveFolder: (folder: Folder) => Folder
  deleteFolder: (id: Id) => void
  update: (id: Id, patch: Partial<MediaAsset>) => MediaAsset | undefined
  /** `folderId` undefined keeps each file on its own shelf; see `reorder`. */
  reorder: (ids: Id[], folderId?: Id | null) => void
  get: (id: Id) => MediaAsset | undefined
  has: (id: Id) => boolean
  absPath: (asset: MediaAsset) => string
  url: (id: Id) => string
  /** The address of the file itself, never a lighter copy: for exports that want every pixel; '' for an id not here. */
  originalUrl: (id: Id) => string
  /**
   * The lighter copy the screens show instead of a file (relative to the
   * media folder), or null: a large video's playback copy, a huge picture's
   * display copy.
   */
  playbackFile: (asset: MediaAsset) => string | null
  bytes: (id: Id) => Promise<MediaBytes | null>
  /**
   * A tile's picture as bytes, for code that sends it where an asset://
   * address cannot go; made first when the file has none yet, and null when
   * none can be made.
   */
  thumbBytes: (id: Id) => Promise<{ mime: string; bytes: Buffer } | null>
  /** `internal`: files for an item's slides; see ImportOptions. Without it, a person's pick. */
  importPaths: (paths: string[], options?: ImportOptions) => Promise<MediaAsset[]>
  importBuffer: (name: string, bytes: Uint8Array, mime?: string, options?: ImportOptions) => Promise<MediaAsset>
  /** importBuffer for a file on disk, of any size and kind; see FileImport. */
  importFile: (path: string, name: string, mime?: string, options?: FileImport) => Promise<MediaAsset>
  /** Marks assets internal and takes them off their shelves. */
  markInternal: (ids: Iterable<Id>) => number
  remove: (id: Id) => Promise<void>
  /** Files to the Recycle Bin; resolves with the ones it would not take, left as they were. */
  trash: (ids: readonly Id[], together?: string) => Promise<Id[]>
  flush: () => Promise<void>
  /** Whether files were added since this was last asked: see the media service's takeGained. */
  takeGained: () => boolean
  /** A video's length, from the library or its file's header; see the media service's lengthOf. */
  lengthOf: (id: Id) => Promise<number | null>
}

/** How much of a file is read at a time while it is hashed or copied in. */
const READ_CHUNK = 1 << 20

/**
 * The folder in the media folder that files go to the Recycle Bin from. It is
 * kept: the bin puts a file back where it went from, and a Mac needs the
 * folder to be there.
 */
export const DELETED_DIR = 'deleted'
/** Tries at moving a file something is still reading, and the wait between them. */
const MOVE_TRIES = 8
const MOVE_WAIT_MS = 120
/** How long after the last file came back from the bin they are taken in: a folder of them is several changes. */
const PUT_BACK_MS = 400

const hashStream = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(file, { highWaterMark: READ_CHUNK })
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })

/**
 * Copies a file to `dest`, hashing it on the way: one read of it, where
 * hashing it first and copying it after read a 2 GB video twice.
 */
const copyHashing = async (src: string, dest: string): Promise<string> => {
  const hash = createHash('sha256')
  const tap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk)
      done(null, chunk)
    }
  })
  await pipeline(createReadStream(src, { highWaterMark: READ_CHUNK }), tap, createWriteStream(dest))
  return hash.digest('hex')
}

/** How much of a buffer is hashed before the main process is let go: a few milliseconds' worth. */
const HASH_SLICE = 4 << 20

/**
 * A buffer's hash, a slice at a time. A video inside a service file or a
 * backup can be hundreds of megabytes, which hashed at once held every
 * click for a second or two.
 */
const hashBytes = async (bytes: Uint8Array): Promise<string> => {
  const hash = createHash('sha256')
  for (let at = 0; at < bytes.byteLength; at += HASH_SLICE) {
    if (at > 0) await new Promise<void>((resolve) => setImmediate(resolve))
    hash.update(bytes.subarray(at, at + HASH_SLICE))
  }
  return hash.digest('hex')
}

/** A caller's SHA-256 of a file, in lower-case hex, or null when what it gave is not one. */
const trustedHash = (given: unknown): string | null =>
  typeof given === 'string' && /^[0-9a-f]{64}$/i.test(given) ? given.toLowerCase() : null

/** A file on its way into the media folder, under a name of its own, so two imports of one file never write the same one. */
const IMPORT_TEMP = /^\.import-[\w-]+\.tmp$/
/** The one 1.0.7 and earlier wrote beside the file's own name; this build writes none, so any found was left by a closed app. */
const OLD_IMPORT_TEMP = /^[0-9a-f]{32}\.[a-z0-9]{1,5}\.tmp$/

class MediaStoreImpl implements MediaStore {
  private assets = new Map<Id, MediaAsset>()
  private folderList: Folder[] = []
  private timer: NodeJS.Timeout | null = null
  /** When the first change the index on disk does not have yet was made; null when it has them all. */
  private dirtySince: number | null = null
  /**
   * The write on its way to disk, and the one waiting behind it: never more.
   * The one waiting takes the store as it is when it starts, so it covers
   * every change made meanwhile, however many asked to be written.
   */
  private writing: Promise<void> | null = null
  private queued: Promise<void> | null = null
  /** The thumbnail folder's files as load found them, for settleThumbs; null when it could not be read. */
  private thumbsOnDisk: Set<string> | null = null
  /** Thumbnail files tidied and older inline ones moved out, after load; see settleThumbs. */
  private settling: Promise<void> = Promise.resolve()
  /**
   * Posters, lengths and pictures' thumbnails, made one at a time in one
   * hidden window; see media-previews.ts. One at a time is what keeps two
   * imports at once from each capturing the other's page.
   */
  private previews = new PreviewJobs<MediaPreview>((id) => this.makePreview(id))
  /** Previews tried a second time this session (see previewAgainLater). */
  private triedAgain = new Set<Id>()
  /** Thumbnail files written this session, which tidying after load must not take for leftovers. */
  private writtenThumbs = new Set<string>()
  private previewRenderer: OffscreenRenderer | null = null
  private previewIdle: NodeJS.Timeout | null = null
  /** The file being drawn right now, whose deletion waits for it. */
  private previewing: Id | null = null
  /** Files being added by an import still under way, so a second import of the same bytes waits for it. */
  private adding = new Map<Id, Promise<MediaAsset>>()
  /** The import halves being written now, which tidying after load leaves alone. */
  private staging = new Set<string>()
  /** Lighter copies of videos too large for the screens; see media-playback.ts. Started after load. */
  private copies: PlaybackCopies | null = null
  /**
   * The playback folder's files (as `playback/<name>`), as load found them
   * and as made and deleted since: every window asks for every video's
   * address after each library change, and the disk is not asked each time.
   */
  private playbackOnDisk = new Set<string>()
  /** Files added since takeGained last asked, which a library announcement then names. */
  private gained = false
  /** And of pictures much larger than the screens need; started with the videos'. */
  private pictureCopies: DisplayCopies | null = null
  private copier: PictureCopier | null = null
  private copierIdle: NodeJS.Timeout | null = null
  /** Copies the window could not even try, one after another: after a few it cannot copy at all, and stops for the session. */
  private copierFailures = 0
  /** The display folder's files, copies and notes alike, as load found them and as made since. */
  private displayOnDisk = new Set<string>()
  /**
   * Copies made this session that the screens are not handed yet, by file
   * name. Each waits until its picture is not up, so a screen never swaps a
   * picture it is showing for its copy: a background swapped for another
   * file draws nothing until that one has loaded.
   */
  private displayHeld = new Map<string, Id>()
  private releaseTimer: NodeJS.Timeout | null = null
  private closed = false
  /** Moves to the Recycle Bin and back, one after another: both go through the `deleted` folder. */
  private binning: Promise<void> = Promise.resolve()
  private binWatch: FSWatcher | null = null
  private binSoon: NodeJS.Timeout | null = null
  /** Whether load found any files: with none, everything here came in this session, and so did whatever uses it. */
  loadedAny = false
  /** The version the index was read at; below INDEX_VERSION means it still needs migrating. */
  loadedVersion = INDEX_VERSION

  constructor(private ctx: ServiceContext) {}

  private get dir(): string {
    return this.ctx.paths.media
  }

  private get indexFile(): string {
    return join(this.dir, 'media.json')
  }

  private get thumbDir(): string {
    return join(this.dir, THUMB_DIR)
  }

  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    // Before the index, which may be missing: copies whose pictures are gone are then still found, and tidied.
    this.displayOnDisk = await this.listDisplay()
    this.playbackOnDisk = await this.listPlayback()
    const read = await readJsonFile(this.indexFile)
    if (!read.ok) {
      if (!read.missing) {
        this.ctx.toast('warn', tr('The media library was damaged and has been rebuilt.'))
      }
      return
    }
    const raw = read.value
    this.loadedVersion = isRecord(raw) && typeof raw.version === 'number' ? raw.version : 1
    const rows = isRecord(raw) && Array.isArray(raw.assets) ? raw.assets : []
    for (const row of rows) {
      const asset = coerceMediaAsset(row)
      if (asset) this.assets.set(asset.id, asset)
    }
    this.loadedAny = this.assets.size > 0
    const folderRows = isRecord(raw) && Array.isArray(raw.folders) ? raw.folders : []
    this.folderList = folderRows.map(coerceFolder).filter((f): f is Folder => f !== null)
    /*
     * A thumbnail whose file has gone (a media folder copied without its
     * thumbnails, say) is forgotten, so its tile makes the picture again
     * rather than showing a broken one.
     */
    this.thumbsOnDisk = await this.listThumbs()
    if (this.thumbsOnDisk) {
      for (const [id, asset] of this.assets) {
        const name = thumbFile(asset.thumb)
        if (!name || this.thumbsOnDisk.has(name)) continue
        const next = { ...asset }
        delete next.thumb
        this.assets.set(id, next)
      }
    }
  }

  private async listThumbs(): Promise<Set<string> | null> {
    try {
      return new Set(await readdir(this.thumbDir))
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT' ? new Set() : null
    }
  }

  /**
   * After load, in the background: thumbnail files nothing names any more
   * go (a picture made internal keeps its file until here), and the inline
   * thumbnails an index of 1.0.7 or earlier carried become files, once. Each is
   * written before the index names it, so a crash part-way leaves the rest
   * inline, to be moved on the next launch. Halves of imports an app closed
   * part-way left in the media folder go too.
   */
  settleThumbs(): void {
    this.settling = this.tidyThumbs()
      .then(() => this.tidyImports())
      .then(() => this.moveInlineThumbs())
      .then(() => this.redoBlankThumbs())
      .catch((err: unknown) => log.warn('media: could not tidy the thumbnails', err))
  }

  /** Resolves once settleThumbs has stopped, which it does soon after the store closes. */
  thumbsSettled(): Promise<void> {
    return this.settling
  }

  private async tidyThumbs(): Promise<void> {
    const found = this.thumbsOnDisk
    this.thumbsOnDisk = null
    if (!found) return
    const named = (name: string): boolean => {
      // Written since load: a picture imported again while this ran has its new thumbnail here.
      if (this.writtenThumbs.has(name)) return true
      const id = name.slice(0, name.lastIndexOf('.'))
      const owner = this.assets.get(id)
      // An inline one is about to be written here.
      if (owner) return thumbFile(owner.thumb) === name || INLINE_THUMB.test(owner.thumb ?? '')
      // A name made from an id that was not a safe one: looked for the long way.
      for (const asset of this.assets.values()) if (thumbFile(asset.thumb) === name) return true
      return false
    }
    for (const name of found) {
      if (this.closed) return
      // Asked again for each, just before it goes: an import may have named one since.
      if (!named(name)) await rm(join(this.thumbDir, name), { force: true }).catch(() => undefined)
    }
  }

  /** Staged files no import is writing now: what a crash or a closed app left. */
  private async tidyImports(): Promise<void> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch {
      return
    }
    for (const name of names) {
      if (this.closed) return
      const stray = (IMPORT_TEMP.test(name) && !this.staging.has(name)) || OLD_IMPORT_TEMP.test(name)
      if (stray) await rm(join(this.dir, name), { force: true }).catch(() => undefined)
    }
  }

  /**
   * Pictures whose thumbnail is black all over or will not load: made again.
   * Earlier versions kept a frame the hidden window had not drawn yet, and
   * that tile stayed black on every launch after (user, Nov 2026). Pictures
   * only: a video's poster may really be black. One at a time, between other
   * work, since each is decoded on this process.
   */
  private async redoBlankThumbs(): Promise<void> {
    let looked = 0
    for (const id of [...this.assets.keys()]) {
      if (this.closed || looked >= BLANK_CHECK_LIMIT) return
      const asset = this.assets.get(id)
      const name = thumbFile(asset?.thumb)
      if (!asset || !name || asset.kind !== 'image' || asset.internal) continue
      looked += 1
      let blank: boolean
      try {
        blank = blankFrame(nativeImage.createFromBuffer(await readFile(join(this.thumbDir, name))))
      } catch {
        blank = true
      }
      await new Promise((resolve) => setImmediate(resolve))
      if (!blank) continue
      const now = this.assets.get(id)
      if (!now || now.thumb !== asset.thumb) continue
      const next = { ...now }
      delete next.thumb
      this.assets.set(id, next)
      this.schedule()
      await rm(join(this.thumbDir, name), { force: true }).catch(() => undefined)
      this.writtenThumbs.delete(name)
      this.previews.again(id)
      this.previewSoon(next)
    }
  }

  private async moveInlineThumbs(): Promise<void> {
    let moved = 0
    for (const id of [...this.assets.keys()]) {
      if (this.closed) break
      const asset = this.assets.get(id)
      const inline = inlineThumb(asset?.thumb)
      if (!asset || !inline) continue
      const url = await this.saveThumb(id, inline.bytes, inline.ext)
      // The folder cannot be written: the rest stay inline, as they were.
      if (!thumbFile(url)) break
      // Onto the file as it is now: made internal or deleted meanwhile, it keeps what it has.
      const now = this.assets.get(id)
      if (!now || now.thumb !== asset.thumb) continue
      this.assets.set(id, { ...now, thumb: url })
      moved += 1
    }
    if (moved === 0) return
    log.info(`media: ${moved} thumbnail(s) moved out of the index into ${THUMB_DIR}`)
    await this.flush()
    // The windows still hold the inline pictures; they read the addresses instead, a fiftieth of the size.
    if (!this.closed) this.ctx.emit({ type: 'library:changed', collections: ['media'] })
  }

  /**
   * Keeps a tile's picture as a file beside the media and gives the address
   * every window shows it from. Inline, as before, when the folder cannot be
   * written: a full disk costs the index its size, not the tile its picture.
   */
  private async saveThumb(id: Id, bytes: Buffer, ext = 'jpg'): Promise<string> {
    const name = thumbName(id, ext)
    const file = join(this.thumbDir, name)
    this.writtenThumbs.add(name)
    /*
     * Written beside it and renamed over it, so a crash or a full disk leaves
     * the old picture or none, never half a JPEG that loads as black.
     */
    const part = `${file}.part`
    try {
      try {
        await writeFile(part, bytes)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
        await mkdir(this.thumbDir, { recursive: true })
        await writeFile(part, bytes)
      }
      try {
        await rename(part, file)
      } catch {
        // A window still reading the old one can hold it on Windows: written in place instead.
        await writeFile(file, bytes)
        await rm(part, { force: true }).catch(() => undefined)
      }
      return `${THUMB_URL}${encodeURIComponent(name)}`
    } catch (err) {
      log.warn(`media: could not write the thumbnail ${name}`, err)
      return `data:${MIME_BY_EXT[ext] ?? 'image/jpeg'};base64,${bytes.toString('base64')}`
    }
  }

  /** Deletes a file's thumbnail: the one it names, and one a picture made internal left behind. */
  private async removeThumb(asset: MediaAsset): Promise<void> {
    for (const name of new Set([thumbFile(asset.thumb), thumbName(asset.id)])) {
      if (name) await rm(join(this.thumbDir, name), { force: true }).catch(() => undefined)
    }
  }

  async thumbBytes(id: Id): Promise<{ mime: string; bytes: Buffer } | null> {
    const asset = this.assets.get(id)
    // Made first when it has none yet: a picture just imported waits on the preview window for its thumbnail.
    if (asset && needsPreview(asset)) await this.preview(id)
    const thumb = this.assets.get(id)?.thumb
    const inline = inlineThumb(thumb)
    if (inline) return { mime: inline.mime, bytes: inline.bytes }
    const name = thumbFile(thumb)
    if (!name) return null
    try {
      return { mime: MIME_BY_EXT[cleanExt(name)] ?? 'image/jpeg', bytes: await readFile(join(this.thumbDir, name)) }
    } catch {
      return null
    }
  }

  /**
   * Dock order: by `order`, which an import takes one past the rest (so it
   * lands last) and a drag rewrites; then, in an older index, the files never
   * given one, newest first. persist() writes in this order, which is what
   * makes a drag survive a restart.
   */
  list(): MediaAsset[] {
    return [...this.assets.values()].sort((a, b) => {
      const ao = a.order ?? Number.MAX_SAFE_INTEGER
      const bo = b.order ?? Number.MAX_SAFE_INTEGER
      if (ao !== bo) return ao - bo
      return b.createdAt - a.createdAt
    })
  }

  browsable(): MediaAsset[] {
    return browsableMedia(this.list())
  }

  folders(): Folder[] {
    return this.folderList.map((f) => ({ ...f }))
  }

  /**
   * Saves a shelf, refusing to make it its own ancestor.
   *
   * A cycle here would hang the dock's tree walk, the same way it would have
   * hung the library sidebar — see library.ts, where this guard already earns
   * its keep.
   */
  saveFolder(folder: Folder): Folder {
    // Same reason as update(): this arrives from a renderer, so it is input.
    const raw = (folder ?? {}) as unknown as Record<string, unknown>
    const id = typeof raw.id === 'string' && raw.id ? raw.id : makeId()
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : tr('Untitled shelf')
    const parentId = typeof raw.parentId === 'string' && raw.parentId ? raw.parentId : null
    const next: Folder = { id, name, parentId }
    if (next.parentId === next.id) next.parentId = null
    const seen = new Set<Id>([next.id])
    let cursor = next.parentId
    while (cursor) {
      if (seen.has(cursor)) {
        next.parentId = null
        break
      }
      seen.add(cursor)
      cursor = this.folderList.find((f) => f.id === cursor)?.parentId ?? null
    }
    const at = this.folderList.findIndex((f) => f.id === next.id)
    if (at >= 0) this.folderList[at] = next
    else this.folderList = [...this.folderList, next]
    this.schedule()
    return { ...next }
  }

  /** Removes a shelf; what was on it moves up rather than disappearing. */
  deleteFolder(id: Id): void {
    const folder = this.folderList.find((f) => f.id === id)
    if (!folder) return
    this.folderList = this.folderList.filter((f) => f.id !== id)
    for (const child of this.folderList) {
      if (child.parentId === id) child.parentId = folder.parentId
    }
    for (const asset of this.assets.values()) {
      if (asset.folderId === id) asset.folderId = folder.parentId
    }
    this.schedule()
  }

  /**
   * Applies a patch from the renderer, taking only the fields it may set.
   *
   * A spread of whatever arrived would let a renderer bug — or the IPC
   * fuzzer, which calls every channel with rubbish — write a NaN order or a
   * string size straight into the index file on disk.
   */
  update(id: Id, patch: Partial<MediaAsset>): MediaAsset | undefined {
    const current = this.assets.get(id)
    if (!current) return undefined
    const next: MediaAsset = { ...current }
    const raw = (patch ?? {}) as unknown as Record<string, unknown>
    if (typeof raw.name === 'string' && raw.name.trim()) next.name = raw.name.trim()
    if (typeof raw.folderId === 'string' || raw.folderId === null) {
      next.folderId = (raw.folderId as string | null) || null
    }
    if (typeof raw.order === 'number' && Number.isFinite(raw.order)) next.order = raw.order
    // Attribution for anything that came from somewhere else.
    if (typeof raw.credit === 'string') next.credit = raw.credit.slice(0, 400)
    if (Array.isArray(raw.tags)) next.tags = raw.tags.filter((t): t is string => typeof t === 'string')
    // The dock's Fit menu. Null takes the choice away; anything else that is not a fit is ignored.
    if (isMediaFit(raw.fit)) next.fit = raw.fit
    else if (raw.fit === null) {
      delete next.fit
      delete next.crop
    }
    if (raw.crop !== undefined) {
      const crop = coerceCrop(raw.crop)
      if (crop) next.crop = crop
      else delete next.crop
    }
    this.assets.set(id, next)
    this.schedule()
    return { ...next }
  }

  /**
   * Writes a manual order for one shelf.
   *
   * Only the named ids move, and only within the shelf they were dropped on,
   * so reordering the root cannot renumber what is filed away in a folder.
   *
   * `folderId` undefined leaves every file on its own shelf. That is All
   * media: it shows every shelf at once, and a drop there filed the whole
   * library onto no shelf at all, because every id it named was given null.
   */
  reorder(ids: Id[], folderId?: Id | null): void {
    let n = 0
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== 'string') continue
      const asset = this.assets.get(id)
      if (!asset) continue
      asset.order = n++
      if (folderId !== undefined) asset.folderId = folderId
    }
    this.schedule()
  }

  get(id: Id): MediaAsset | undefined {
    return this.assets.get(id)
  }

  has(id: Id): boolean {
    return this.assets.has(id)
  }

  absPath(asset: MediaAsset): string {
    return join(this.dir, basename(asset.file))
  }

  /**
   * Where the screens load a file from: a video's playback copy, or a huge
   * picture's display copy, when there is one for the size Settings asks
   * for, else the file itself.
   */
  url(id: Id): string {
    const asset = this.assets.get(id)
    if (!asset) return ''
    const copy = this.playbackFile(asset)
    if (!copy) return this.originalUrl(id)
    const slash = copy.indexOf('/')
    return `asset://media/${copy.slice(0, slash)}/${encodeURIComponent(copy.slice(slash + 1))}`
  }

  originalUrl(id: Id): string {
    const asset = this.assets.get(id)
    return asset ? `asset://media/${encodeURIComponent(asset.file)}` : ''
  }

  /** Every asset's address, internal ones included, in no order: what media:urls answers every window with. */
  urls(): Record<Id, string> {
    const out: Record<Id, string> = {}
    for (const id of this.assets.keys()) out[id] = this.url(id)
    return out
  }

  /**
   * The lighter copy the screens show instead of this file (relative to the
   * media folder), or null: a video's playback copy, a picture's display copy.
   */
  playbackFile(asset: MediaAsset): string | null {
    if (asset.kind === 'image') return this.displayFile(asset)
    const p = asset.playback
    if (!p?.file || asset.kind !== 'video') return null
    const target = playbackTarget(this.ctx.settings().display?.videoPlayback)
    if (target === null || p.target !== target) return null
    return this.playbackOnDisk.has(p.file) ? p.file : null
  }

  /** Starts making playback copies: every video and picture in the library now, and each one added later. */
  startCopies(): void {
    this.startPictureCopies()
    if (this.copies || this.closed || !this.ctx.paths.models) return
    this.copies = new PlaybackCopies({
      modelsDir: this.ctx.paths.models,
      mediaDir: this.dir,
      size: () => this.ctx.settings().display?.videoPlayback ?? 'auto',
      assets: () => this.list(),
      absPath: (asset) => this.absPath(asset),
      onDisk: (file) => this.playbackOnDisk.has(file),
      record: async (id, playback) => {
        const asset = this.assets.get(id)
        if (!asset) return
        // Renamed into place just before: it is on disk from here.
        if (playback.file) this.playbackOnDisk.add(playback.file)
        this.assets.set(id, { ...asset, playback })
        await this.flush()
        // Copies of this file at another size go: one copy per video on disk.
        if (playback.file) await this.removeCopies(id, playback.file)
        this.ctx.emit({ type: 'library:changed', collections: ['media'] })
      }
    })
    void this.tidyCopies().finally(() => this.copies?.scan())
  }

  /** Looks again for videos and pictures that need a copy: after an import, or Settings asking for another size. */
  rescanCopies(): void {
    this.copies?.scan()
    this.pictureCopies?.scan()
  }

  /** A video's copies, all of them or all but `keep`. */
  private async removeCopies(id: Id, keep?: string): Promise<void> {
    const dir = join(this.dir, PLAYBACK_DIR)
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return
    }
    for (const name of names) {
      const file = `${PLAYBACK_DIR}/${name}`
      if (!name.startsWith(`${id}-`) || file === keep) continue
      this.playbackOnDisk.delete(file)
      await rm(join(dir, name), { force: true }).catch(() => undefined)
    }
  }

  /** Copies whose video is gone, and halves of copies a closed app left behind. */
  private async tidyCopies(): Promise<void> {
    const dir = join(this.dir, PLAYBACK_DIR)
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return
    }
    for (const name of names) {
      const file = `${PLAYBACK_DIR}/${name}`
      const owner = this.assets.get(name.split('-')[0] ?? '')
      if (owner && owner.playback?.file === file) continue
      this.playbackOnDisk.delete(file)
      await rm(join(dir, name), { force: true }).catch(() => undefined)
    }
  }

  private async listPlayback(): Promise<Set<string>> {
    try {
      return new Set((await readdir(join(this.dir, PLAYBACK_DIR))).map((name) => `${PLAYBACK_DIR}/${name}`))
    } catch {
      return new Set()
    }
  }

  /* ------------------------------------------------ pictures' display copies */

  private async listDisplay(): Promise<Set<string>> {
    try {
      return new Set(await readdir(join(this.dir, DISPLAY_DIR)))
    } catch {
      return new Set()
    }
  }

  /** A picture's display copy for the size Settings asks for (relative to the media folder), or null: see media-playback.ts. */
  private displayFile(asset: MediaAsset): string | null {
    if (this.displayOnDisk.size === 0) return null
    const box = displayBox(this.ctx.settings().display?.videoPlayback)
    if (!box) return null
    const stem = displayStem(asset.id, box.height)
    for (const ext of DISPLAY_EXTS) {
      const name = `${stem}.${ext}`
      if (this.displayOnDisk.has(name) && !this.displayHeld.has(name)) return `${DISPLAY_DIR}/${name}`
    }
    return null
  }

  /** Whether a picture's copy for a box of this height, or the note that it needs none, is on disk. */
  private hasDisplay(asset: MediaAsset, box: number): boolean {
    const stem = displayStem(asset.id, box)
    return this.displayOnDisk.has(`${stem}.${DISPLAY_NONE}`) || DISPLAY_EXTS.some((ext) => this.displayOnDisk.has(`${stem}.${ext}`))
  }

  private startPictureCopies(): void {
    if (this.pictureCopies || this.closed) return
    this.pictureCopies = new DisplayCopies({
      size: () => this.ctx.settings().display?.videoPlayback ?? 'auto',
      assets: () => [...this.assets.values()],
      get: (id) => this.assets.get(id),
      has: (asset, box) => this.hasDisplay(asset, box),
      make: (asset, box) => this.makeDisplayCopy(asset, box)
    })
    void this.tidyDisplay().finally(() => this.pictureCopies?.scan())
  }

  /** Copies and notes whose picture is gone, and halves of copies a closed app left behind. */
  private async tidyDisplay(): Promise<void> {
    if (this.displayOnDisk.size === 0) return
    const named = new Set<string>()
    for (const asset of this.assets.values()) {
      if (asset.kind === 'image') for (const name of displayNames(asset.id)) named.add(name)
    }
    for (const name of [...this.displayOnDisk]) {
      if (this.closed) return
      if (named.has(name)) continue
      this.displayOnDisk.delete(name)
      await rm(join(this.dir, DISPLAY_DIR, name), { force: true }).catch(() => undefined)
    }
  }

  /** Deletes a picture's copies and notes, at every size. */
  private async removeDisplay(id: Id): Promise<void> {
    for (const name of displayNames(id)) {
      this.displayHeld.delete(name)
      if (!this.displayOnDisk.delete(name)) continue
      await rm(join(this.dir, DISPLAY_DIR, name), { force: true }).catch(() => undefined)
    }
  }

  /**
   * Draws one picture's copy in the copier's window and keeps it, or the note
   * that it needs none. Throws when it could not be made this time, which
   * leaves it alone until the app starts again.
   */
  private async makeDisplayCopy(asset: MediaAsset, box: DisplayBox): Promise<void> {
    if (this.closed) throw new Error(tr('the media library is closing'))
    const stem = displayStem(asset.id, box.height)
    const head = await this.readHead(this.absPath(asset), 256 * 1024)
    if (!head) throw new Error(tr('the file could not be read'))
    const type = displayCopyType(head)
    // One that moves, or whose file does not say what it is: shown as it is, and not looked at again.
    if (!type) return this.writeDisplay(asset.id, `${stem}.${DISPLAY_NONE}`, Buffer.alloc(0))
    this.holdCopier()
    let said: DisplayAnswer
    try {
      this.copier ??= new PictureCopier(this.dir)
      said = await this.copier.copy(asset.file, box, type)
      this.copierFailures = 0
    } catch (err) {
      // Given up on because the file was deleted (see remove) or the app is closing: not the window failing.
      if (!this.assets.has(asset.id) || this.closed) throw err
      this.copierFailures += 1
      if (this.copierFailures >= COPIER_GIVE_UP) {
        log.warn('media: pictures cannot be copied for the screens on this computer; they show as they are')
        this.pictureCopies?.stop()
      }
      throw err
    } finally {
      this.releaseCopier()
    }
    if (!said.made) {
      // A picture the window cannot draw cannot be shown by the screens either: nothing to copy, ever.
      if (said.none || said.lasting) return this.writeDisplay(asset.id, `${stem}.${DISPLAY_NONE}`, Buffer.alloc(0))
      throw new Error(said.reason)
    }
    const name = `${stem}.${said.ext}`
    await this.writeDisplay(asset.id, name, said.bytes, true)
    if (!this.displayHeld.has(name)) return
    log.info(`media: display copy of ${asset.name}, ${said.width}x${said.height} for ${asset.width ?? '?'}x${asset.height ?? '?'}`)
    this.releaseDisplaySoon()
  }

  /**
   * Writes a copy or a note into the display folder by way of a partial
   * file, so a crash part-way never leaves half a copy under its name. A
   * copy is held (see displayHeld) until releaseDisplaySoon hands it out.
   */
  private async writeDisplay(id: Id, name: string, bytes: Buffer, hold = false): Promise<void> {
    const dir = join(this.dir, DISPLAY_DIR)
    const part = join(dir, `${name}.part`)
    try {
      await mkdir(dir, { recursive: true })
      await writeFile(part, bytes)
      // Deleted while it was made: the copy is not its any more.
      if (!this.assets.has(id)) return
      await renameWhenFree(part, join(dir, name))
      if (hold) this.displayHeld.set(name, id)
      this.displayOnDisk.add(name)
    } finally {
      await rm(part, { force: true }).catch(() => undefined)
    }
  }

  /**
   * The pictures the audience may be looking at now: what is up, and while
   * anything is, every theme's, which paint behind it.
   */
  private onScreens(): Set<Id> {
    const state = this.ctx.services.program?.state()
    const out = assetsOnScreen(state)
    const up = !!state && (state.content != null || state.media != null || (state.props?.length ?? 0) > 0 || (state.messages?.length ?? 0) > 0)
    const holders = up ? this.ctx.services.library?.assetHolders() : undefined
    if (holders) {
      const looks = assetsInUse({ ...holders, items: [], props: [], macros: [], timers: [] })
      for (const id of looks) out.add(id)
    }
    return out
  }

  /**
   * In a moment, hands the screens the copies made since whose pictures are
   * not up, and tells the windows; the rest are looked at again a while
   * after, until theirs come down. One announcement for the copies of a
   * whole import, and every few seconds while a library is being copied.
   */
  private releaseDisplaySoon(): void {
    if (this.releaseTimer || this.closed) return
    this.releaseTimer = setTimeout(() => {
      this.releaseTimer = null
      if (this.closed || this.displayHeld.size === 0) return
      const up = this.onScreens()
      let freed = 0
      for (const [name, id] of this.displayHeld) {
        if (up.has(id)) continue
        this.displayHeld.delete(name)
        freed += 1
      }
      if (freed > 0) this.ctx.emit({ type: 'library:changed', collections: ['media'] })
      if (this.displayHeld.size > 0) this.releaseDisplaySoon()
    }, DISPLAY_RELEASE_MS)
    this.releaseTimer.unref?.()
  }

  private holdCopier(): void {
    if (this.copierIdle) clearTimeout(this.copierIdle)
    this.copierIdle = null
  }

  /** Closes the copier's window once nothing has been asked of it for a while, as the preview window does. */
  private releaseCopier(): void {
    this.holdCopier()
    if (this.closed) return
    this.copierIdle = setTimeout(() => {
      this.copierIdle = null
      if (this.pictureCopies?.busy()) return
      // The window only: the copier is kept, as its session answers for it.
      this.copier?.dispose()
    }, PREVIEW_IDLE_MS)
    this.copierIdle.unref?.()
  }

  async bytes(id: Id): Promise<MediaBytes | null> {
    const asset = this.assets.get(id)
    if (!asset) return null
    try {
      const data = await readFile(this.absPath(asset))
      return { file: asset.file, mime: asset.mime, bytes: data, ...(asset.internal ? { internal: true } : {}) }
    } catch {
      return null
    }
  }

  /**
   * Writes the index a moment after the last change, and at least once a
   * second while changes keep coming, so an import of a whole media bin is
   * saved as it goes rather than once per file.
   */
  private schedule(): void {
    const now = Date.now()
    this.dirtySince ??= now
    if (this.timer) clearTimeout(this.timer)
    const wait = Math.max(0, Math.min(SAVE_QUIET_MS, this.dirtySince + SAVE_MAX_WAIT_MS - now))
    this.timer = setTimeout(() => {
      this.timer = null
      // A write started since has these changes already.
      if (this.dirtySince !== null) void this.persist()
    }, wait)
  }

  /**
   * One write at a time, and at most one waiting behind it. Each used to be
   * chained after the last, and a write slower than the timer (a large index
   * on a slow disk) grew the chain for as long as an import ran.
   */
  private persist(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.queued) return this.queued
    if (this.writing) {
      const behind = this.writing.then(() => {
        this.queued = null
        return this.persist()
      })
      this.queued = behind
      return behind
    }
    const write = this.writeIndex().finally(() => {
      if (this.writing === write) this.writing = null
    })
    this.writing = write
    return write
  }

  /** The store as it is now, to disk; never throws. */
  private async writeIndex(): Promise<void> {
    this.dirtySince = null
    /*
     * Still at the version it was read at until the migration has run: an
     * import landing before it (none can, but a write is a write) must not
     * mark an unmigrated index as done.
     */
    const version = Math.min(this.loadedVersion, INDEX_VERSION)
    const payload: MediaIndexFile = { version, assets: this.list(), folders: this.folderList }
    try {
      await writeJsonAtomic(this.indexFile, payload)
    } catch (err) {
      log.error('media: could not save the index', err)
      this.ctx.toast('error', tr('Could not save the media library. Check disk space.'))
    }
  }

  async flush(): Promise<void> {
    await this.persist()
  }

  private async readHead(file: string, bytes: number): Promise<Uint8Array | null> {
    let handle: Awaited<ReturnType<typeof open>> | null = null
    try {
      handle = await open(file, 'r')
      const buf = Buffer.alloc(bytes)
      const { bytesRead } = await handle.read(buf, 0, bytes, 0)
      return buf.subarray(0, bytesRead)
    } catch {
      return null
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  /**
   * JPEG bytes of a PNG or JPEG's thumbnail, decoded here on the main
   * process, which waits for it. Only for a small picture (see
   * INLINE_THUMB_PIXELS) and one the preview window could not draw in time.
   */
  private async decodeThumb(file: string, mime: string, size: number): Promise<Buffer | undefined> {
    if (size > THUMB_MAX_BYTES || (mime !== 'image/png' && mime !== 'image/jpeg')) return undefined
    try {
      const img = nativeImage.createFromBuffer(await readFile(file))
      if (img.isEmpty()) return undefined
      return img.resize({ width: THUMB_WIDTH, quality: 'good' }).toJPEG(72)
    } catch {
      return undefined
    }
  }

  /** A thumbnail made here as the picture comes in, or nothing: the preview window makes the rest after. */
  private async quickThumb(asset: MediaAsset, head?: Uint8Array | null): Promise<string | undefined> {
    const { width = 0, height = 0 } = asset
    if (asset.kind !== 'image' || asset.size > INLINE_THUMB_BYTES) return undefined
    if (asset.mime === 'image/png' && head && pngHasAlpha(head)) return undefined
    if (!(width > 0 && height > 0 && width * height <= INLINE_THUMB_PIXELS)) return undefined
    const jpeg = await this.decodeThumb(this.absPath(asset), asset.mime, asset.size)
    return jpeg ? this.saveThumb(asset.id, jpeg) : undefined
  }

  /**
   * One past everything already placed, so an import lands at the end of its
   * shelf, after what was there (the user, 13 Dec: added files go bottom
   * right, not top left). Files never moved have no order, and list() shows
   * them after the moved ones, newest first: their places as shown are written
   * down first, so nothing already in the dock moves.
   */
  private nextOrder(): number {
    let max = -1
    let unordered = false
    for (const asset of this.assets.values()) {
      if (asset.internal) continue
      if (typeof asset.order === 'number') max = Math.max(max, asset.order)
      else unordered = true
    }
    if (unordered) {
      for (const asset of this.list()) if (!asset.internal && typeof asset.order !== 'number') asset.order = ++max
      this.schedule()
    }
    return max + 1
  }

  private async record(
    id: Id,
    fileName: string,
    displayName: string,
    mime: string,
    size: number,
    internal = false
  ): Promise<MediaAsset> {
    const kind = kindFor(fileName, mime)
    const asset: MediaAsset = {
      id,
      name: displayName,
      kind,
      file: fileName,
      mime,
      size,
      tags: [],
      createdAt: Date.now()
    }
    // Newest lands at the end of the shelf it was imported into, after the
    // files already there. An internal picture is on no shelf and in no order.
    if (internal) asset.internal = true
    else asset.order = this.nextOrder()
    if (kind === 'image') {
      const abs = join(this.dir, fileName)
      const head = await this.readHead(abs, 64 * 1024)
      const dims = head ? probeImageSize(head) : null
      if (dims && dims.width > 0 && dims.height > 0) {
        asset.width = dims.width
        asset.height = dims.height
      }
      /*
       * No thumbnail for an internal picture: nothing lists it, and a sync
       * bringing in thousands of slide pictures would make a thumbnail for
       * each. One is made if it is ever brought into the dock.
       */
      if (!internal) {
        const thumb = await this.quickThumb(asset, head)
        if (thumb) asset.thumb = thumb
      }
    }
    this.assets.set(id, asset)
    this.gained = true
    this.schedule()
    // A video's poster, or a picture's thumbnail but a small one's: made after, not waited for.
    if (!internal) this.previewSoon(asset)
    if (kind === 'video') this.copies?.scan()
    // A slide's picture too: the screens show those most of all.
    if (kind === 'image') this.pictureCopies?.soon(id)
    return asset
  }

  /**
   * An internal picture a person has now added themselves: it joins the dock.
   *
   * Content hashing hands back the asset already here for the same bytes, so
   * without this, importing a file a deck happened to contain said "Added 1
   * file" and showed nothing. It takes the name of the file the person
   * picked: the one it had was the importer's, "<deck> image2.png".
   */
  private async promote(asset: MediaAsset, name?: string): Promise<MediaAsset> {
    if (!asset.internal) return asset
    const next: MediaAsset = { ...asset, name: name || asset.name, order: this.nextOrder(), folderId: null }
    delete next.internal
    if (next.kind === 'image' && !next.thumb) {
      const thumb = await this.quickThumb(next, await this.readHead(this.absPath(next), 64 * 1024))
      if (thumb) next.thumb = thumb
      // Drawn already this session, before a deck took it and its thumbnail went: drawn again.
      else this.previews.again(next.id)
    }
    this.assets.set(next.id, next)
    this.gained = true
    this.schedule()
    this.previewSoon(next)
    return next
  }

  /**
   * Whether files were added (or joined the dock) since this was last asked.
   * An importer's items name their new slide pictures' collection by it, so
   * the windows read those pictures' addresses with the items.
   */
  takeGained(): boolean {
    const was = this.gained
    this.gained = false
    return was
  }

  /**
   * A video's length in seconds: the library's, else its file header's (MP4
   * and QuickTime), for a clip whose preview has not been made yet. Null when
   * neither says.
   */
  async lengthOf(id: Id): Promise<number | null> {
    const asset = this.assets.get(id)
    if (!asset || asset.kind !== 'video') return null
    if (typeof asset.duration === 'number' && asset.duration > 0) return asset.duration
    return videoFileDuration(this.absPath(asset), asset.mime)
  }

  /* ---------------------------------------------------------- previews */

  /**
   * What a tile is drawn from: what the file has, or — the first time it is
   * asked for this session — made, answering once it is.
   */
  async preview(id: Id): Promise<MediaPreview | null> {
    const asset = this.assets.get(id)
    if (!asset || asset.kind === 'audio' || !previewable(asset)) return null
    if (!needsPreview(asset)) return previewOf(asset)
    const made = await this.previews.run(id)
    if (made) return made
    const now = this.assets.get(id)
    return now ? previewOf(now) : null
  }

  /** After an import, in the background; the queue decides whether now or when shown. */
  private previewSoon(asset: MediaAsset): void {
    if (!this.closed && needsPreview(asset)) this.previews.soon(asset.id)
  }

  /**
   * A video's poster frame and length, or a picture's thumbnail.
   *
   * The length comes from the file's own header where it says it (MP4 and
   * QuickTime, read without decoding anything), otherwise from the window
   * that draws the frame. A file the window could not open gets no picture:
   * if Chromium cannot draw it, neither can the screens. One that the window
   * merely failed to draw in time gets the system's own thumbnail, for the
   * formats every system can read, or a PNG or JPEG decoded here.
   */
  private async makePreview(id: Id): Promise<MediaPreview | null> {
    const asset = this.assets.get(id)
    if (!asset || this.closed) return null
    if (!needsPreview(asset)) return previewOf(asset)
    this.holdPreviewWindow()
    this.previewing = id
    try {
      const abs = this.absPath(asset)
      const isVideo = asset.kind === 'video'
      let duration: number | undefined
      if (isVideo && !(typeof asset.duration === 'number' && asset.duration > 0)) {
        duration = (await videoFileDuration(abs, asset.mime)) ?? undefined
      }
      let jpeg: Buffer | undefined
      if (!asset.thumb || (isVideo && duration === undefined && !asset.duration)) {
        const grabbed = await this.grabFrame(asset)
        if (grabbed.ok) {
          if (!asset.thumb && grabbed.blank && !isVideo) {
            /*
             * A picture that came out black is decoded here, which cannot miss
             * a paint; one this cannot decode is drawn once more in a while,
             * and else has no thumbnail, so its tile shows the file itself.
             */
            jpeg = await this.decodeThumb(abs, asset.mime, asset.size)
            if (!jpeg) this.previewAgainLater(id)
          } else if (!asset.thumb && grabbed.blank && isVideo && SHELL_THUMB_TYPES.has(asset.mime)) {
            // A clip may open on black; the system's own thumbnail when it has one.
            jpeg = (await this.shellThumb(abs)) ?? jpegThumb(grabbed.image)
          } else if (!asset.thumb) {
            jpeg = jpegThumb(grabbed.image)
          }
          if (duration === undefined && !asset.duration) duration = grabbed.duration
        } else if (!asset.thumb && isVideo && grabbed.reason === 'timeout' && SHELL_THUMB_TYPES.has(asset.mime)) {
          jpeg = await this.shellThumb(abs)
        } else if (!asset.thumb && !isVideo && grabbed.reason === 'timeout') {
          // The window would not open or draw: decoded here, as every picture once was, rather than none.
          jpeg = await this.decodeThumb(abs, asset.mime, asset.size)
          if (!jpeg) this.previewAgainLater(id)
        }
      }
      // Written while the file's deletion waits for this (see remove), which then deletes it too.
      const thumb = jpeg && this.assets.has(id) ? await this.saveThumb(id, jpeg) : undefined

      // Onto the file as it is now: it may have been renamed, filed or deleted meanwhile.
      const current = this.assets.get(id)
      if (!current || !previewable(current)) return null
      const next: MediaAsset = { ...current }
      if (thumb && !next.thumb) next.thumb = thumb
      if (isVideo && duration && !(typeof next.duration === 'number' && next.duration > 0)) next.duration = duration
      if (next.thumb !== current.thumb || next.duration !== current.duration) {
        this.assets.set(id, next)
        this.schedule()
        // Made on a second try, after the tile was answered without it: the dock reads it again.
        if (this.triedAgain.has(id)) this.ctx.emit({ type: 'library:changed', collections: ['media'] })
      }
      return previewOf(next)
    } catch (err) {
      log.warn(`media: no preview for ${asset.name}`, err)
      return null
    } finally {
      this.previewing = null
      this.releasePreviewWindow()
    }
  }

  private async grabFrame(asset: MediaAsset): Promise<FrameGrab> {
    if (this.closed) return { ok: false, reason: 'timeout' }
    const src = this.url(asset.id)
    const video = asset.kind === 'video'
    const page = video ? posterPage(src) : picturePage(src)
    /*
     * A video's shape is known only once a playback copy has looked at it, so
     * mostly the window is square: the frame is cut to where the clip landed,
     * and a portrait clip's poster is then as sharp as a landscape one's.
     */
    const height = pictureWindowHeight(video ? { width: asset.playback?.width, height: asset.playback?.height } : asset)
    try {
      this.previewRenderer ??= new OffscreenRenderer()
      return await this.previewRenderer.grab(page, THUMB_WIDTH, height, PREVIEW_TIMEOUT_MS)
    } catch (err) {
      log.warn(`media: the preview window could not draw ${asset.name}`, err)
      return { ok: false, reason: 'timeout' }
    }
  }

  /** Windows' and macOS's own thumbnail of a file; nothing on Linux, which has none to ask. */
  private async shellThumb(abs: string): Promise<Buffer | undefined> {
    if (process.platform !== 'win32' && process.platform !== 'darwin') return undefined
    try {
      return jpegThumb(await nativeImage.createThumbnailFromPath(abs, { width: THUMB_WIDTH, height: THUMB_HEIGHT }))
    } catch {
      return undefined
    }
  }

  /**
   * One more try at a picture whose preview failed or came out black, a few
   * seconds on, once a session: the window that missed a paint at import
   * mostly draws the next time. Before, the tile kept what it had until the
   * app was started again.
   */
  private previewAgainLater(id: Id): void {
    if (this.triedAgain.has(id) || this.closed) return
    this.triedAgain.add(id)
    setTimeout(() => {
      const asset = this.assets.get(id)
      if (!asset || this.closed || !needsPreview(asset)) return
      this.previews.again(id)
      this.previewSoon(asset)
    }, PREVIEW_AGAIN_MS)
  }

  private holdPreviewWindow(): void {
    if (this.previewIdle) clearTimeout(this.previewIdle)
    this.previewIdle = null
  }

  /** Closes the preview window once nothing has been asked of it for a while. */
  private releasePreviewWindow(): void {
    this.holdPreviewWindow()
    if (this.closed) return
    this.previewIdle = setTimeout(() => {
      this.previewIdle = null
      if (this.previews.pending > 0) return
      this.previewRenderer?.dispose()
      this.previewRenderer = null
    }, PREVIEW_IDLE_MS)
    this.previewIdle.unref?.()
  }

  markInternal(ids: Iterable<Id>): number {
    let marked = 0
    for (const id of ids) {
      const asset = this.assets.get(id)
      if (!asset || asset.internal) continue
      const next: MediaAsset = { ...asset, internal: true, folderId: null }
      delete next.order
      // Its file goes at the next launch (tidyThumbs): deleted now, a person importing it again at once could lose the new one.
      // A video keeps its poster: the deck's thumbnails of its slides are drawn from it.
      if (next.kind !== 'video') delete next.thumb
      this.assets.set(id, next)
      marked += 1
    }
    if (marked) this.schedule()
    return marked
  }

  /**
   * The one-time move of earlier PowerPoint imports out of the dock.
   *
   * Their pictures become internal and the "PowerPoint" shelves they were
   * filed on go, unless a church has put something of its own there. See
   * `powerPointPictures` for which pictures count as a deck's own.
   */
  migratePowerPoint(holders: AssetHolders): { marked: Id[]; shelves: number } {
    const found = powerPointPictures(this.list(), this.folderList, holders)
    return this.migrated(found, POWERPOINT_INTERNAL)
  }

  /**
   * The one-time move of earlier ProPresenter syncs' slide pictures out of
   * the dock, and of the library-named shelves they were filed on, where
   * nothing a person would browse is left. `libraryFolders` are the
   * library's folders, which name the ProPresenter libraries; see
   * `proPresenterPictures`.
   */
  migrateProPresenter(holders: AssetHolders, libraryFolders: readonly Folder[]): { marked: Id[]; shelves: number } {
    const found = proPresenterPictures(this.list(), this.folderList, libraryFolders, holders)
    return this.migrated(found, PROPRESENTER_INTERNAL)
  }

  private migrated(found: { internal: Set<Id>; emptyShelves: Set<Id> }, version: number): { marked: Id[]; shelves: number } {
    this.markInternal(found.internal)
    let shelves = 0
    for (const id of found.emptyShelves) {
      if (!this.folderList.some((f) => f.id === id)) continue
      this.deleteFolder(id)
      shelves += 1
    }
    this.loadedVersion = Math.max(this.loadedVersion, version)
    this.schedule()
    return { marked: [...found.internal], shelves }
  }

  /**
   * Deletes the internal pictures among `candidates` that nothing uses, from
   * the index and the disk. Never a file a person added: that is theirs.
   */
  async sweep(inUse: ReadonlySet<Id>, candidates: Iterable<Id>): Promise<number> {
    const doomed = unusedInternal(this.list(), inUse, candidates)
    for (const asset of doomed) await this.remove(asset.id, { quiet: true })
    return doomed.length
  }

  /**
   * Files from disk: what a person picked, or — `internal` — the pictures a
   * ProPresenter presentation's slides show. A file already here is handed
   * to the slides as it is, like importBuffer does; a person picking a slide
   * picture brings it into the dock.
   */
  async importPaths(paths: string[], options: ImportOptions = {}): Promise<MediaAsset[]> {
    const internal = options.internal === true
    const out: MediaAsset[] = []
    const skipped: string[] = []
    const cannotPlay: Array<{ name: string; kind: 'video' | 'image' }> = []
    const failed: Array<{ name: string; reason: string }> = []
    for (const src of paths) {
      let staged: string | null = null
      try {
        const info = await stat(src)
        if (!info.isFile()) continue
        const refused = unplayable(src)
        if (refused) {
          cannotPlay.push({ name: basename(src), kind: refused })
          continue
        }
        const mime = mimeFor(src)
        if (!isSupportedMedia(src, mime)) {
          skipped.push(basename(src))
          continue
        }
        let hash = trustedHash(options.hashes?.get(src))
        /*
         * Only a file the size of one here already can be one here already.
         * Any other is copied in and hashed on the way, in one read of it.
         * One that may be here is hashed first, as every file once was, so
         * adding a large video a second time reads it and writes nothing;
         * so is one to be moved, which is then not copied at all.
         */
        if (!hash && !options.move && !this.sizeHeld(info.size)) {
          staged = this.stage()
          hash = await copyHashing(src, staged)
        }
        hash ??= await hashStream(src)
        const id = hash.slice(0, 32)
        const fileName = `${id}.${cleanExt(src) || EXT_BY_MIME[mime] || 'bin'}`
        const copied = staged
        const { asset, added } = await this.addOnce(id, async () => {
          const dest = join(this.dir, fileName)
          if (copied) await renameWhenFree(copied, dest)
          else if (!(options.move && (await rename(src, dest).then(() => true, () => false)))) {
            await this.writeIn(fileName, (tmp) => copyFile(src, tmp))
          }
          return this.record(id, fileName, basename(src), mime, info.size, internal)
        })
        // For slides, the file as it is. Otherwise a person picked it, so it is theirs to browse even if a deck brought it in first.
        out.push(added || internal ? asset : await this.promote(asset, basename(src)))
      } catch (err) {
        log.warn(`media: could not import ${src}`, err)
        failed.push({ name: basename(src), reason: importFailure(err) })
      } finally {
        if (staged) await this.unstage(staged)
      }
    }

    // Once for the lot: a full disk fails every file, and a toast each buried the screen.
    if (failed.length === 1) {
      this.ctx.toast('error', tr('Could not import {name}: {reason}', { name: failed[0].name, reason: failed[0].reason }))
    } else if (failed.length > 1) {
      const oneReason = failed.every((f) => f.reason === failed[0].reason)
      this.ctx.toast(
        'error',
        oneReason
          ? trn(failed.length, 'Could not import {n} file: {reason}', 'Could not import {n} files: {reason}', { reason: failed[0].reason })
          : trn(
              failed.length,
              'Could not import {n} file. Check the disk has space and the files can be opened.',
              'Could not import {n} files. Check the disk has space and the files can be opened.'
            )
      )
    }
    // Say what was left behind. A silent drop looks like the import worked.
    if (skipped.length === 1) {
      this.ctx.toast('warn', tr('{file} is not an image, video or audio file.', { file: skipped[0] }))
    } else if (skipped.length > 1) {
      this.ctx.toast('warn', trn(skipped.length, '{n} file is not an image, video or audio file.', '{n} files are not image, video or audio files.'))
    }
    // And what is media but will not play, with what to turn it into.
    if (cannotPlay.length === 1) {
      const [only] = cannotPlay
      this.ctx.toast(
        'warn',
        only.kind === 'video'
          ? tr('{file} is not a supported format. Convert it to MP4 or WebM.', { file: only.name })
          : tr('{file} is not a supported format. Convert it to JPG or PNG.', { file: only.name })
      )
    } else if (cannotPlay.length > 1) {
      this.ctx.toast(
        'warn',
        trn(
          cannotPlay.length,
          '{n} file is not in a supported format. Convert it to MP4, WebM, JPG or PNG.',
          '{n} files are not in a supported format. Convert them to MP4, WebM, JPG or PNG.'
        )
      )
    }

    return out
  }

  /**
   * Bytes from a document or a deck rather than a file a person picked.
   *
   * A file already here is handed back as it is — internal or not — so a
   * deck or a document never pulls a church's own background out of the dock,
   * and never pushes a deck's picture into it.
   */
  async importBuffer(name: string, bytes: Uint8Array, mime?: string, options: ImportOptions = {}): Promise<MediaAsset> {
    const id = (await hashBytes(bytes)).slice(0, 32)
    const resolvedMime = mimeFor(name, mime)
    const ext = cleanExt(name) || EXT_BY_MIME[resolvedMime] || 'bin'
    const fileName = `${id}.${ext}`
    const { asset } = await this.addOnce(id, async () => {
      await this.writeIn(fileName, (tmp) => writeFile(tmp, bytes))
      return this.record(id, fileName, basename(name) || fileName, resolvedMime, bytes.byteLength, options.internal === true)
    })
    return asset
  }

  /**
   * importBuffer for a file on disk, such as one a document unpacked: kept
   * whatever its kind, and never read whole into memory, so a file of any
   * size comes in. A file already here is handed back as it is, as
   * importBuffer does. Without a hash or `move`, it is copied in and hashed
   * on the way, in one read of it.
   */
  async importFile(path: string, name: string, mime?: string, options: FileImport = {}): Promise<MediaAsset> {
    const info = await stat(path)
    if (!info.isFile()) throw new Error(tr('“{file}” is not a file', { file: basename(name) || basename(path) }))
    const resolvedMime = mimeFor(name, mime)
    const ext = cleanExt(name) || EXT_BY_MIME[resolvedMime] || 'bin'
    let staged: string | null = null
    try {
      let hash = trustedHash(options.hash)
      if (!hash && !options.move && !this.sizeHeld(info.size)) {
        staged = this.stage()
        hash = await copyHashing(path, staged)
      }
      hash ??= await hashStream(path)
      const id = hash.slice(0, 32)
      const fileName = `${id}.${ext}`
      const copied = staged
      const { asset } = await this.addOnce(id, async () => {
        const dest = join(this.dir, fileName)
        if (copied) await renameWhenFree(copied, dest)
        else if (!(options.move && (await rename(path, dest).then(() => true, () => false)))) {
          await this.writeIn(fileName, (tmp) => copyFile(path, tmp))
        }
        return this.record(id, fileName, basename(name) || fileName, resolvedMime, info.size, options.internal === true)
      })
      return asset
    } finally {
      if (staged) await this.unstage(staged)
    }
  }

  /** Whether a file of exactly this many bytes is here already: the only kind that can be one here already. */
  private sizeHeld(size: number): boolean {
    for (const asset of this.assets.values()) if (asset.size === size) return true
    return false
  }

  /**
   * Adds the file `id` names with `add`, once: the asset here already, or
   * the one another import of the same bytes is adding (waited for), is
   * handed back instead. Two drops of one file at once used to copy it
   * over itself, each through the same temporary file.
   */
  private async addOnce(id: Id, add: () => Promise<MediaAsset>): Promise<{ asset: MediaAsset; added: boolean }> {
    for (;;) {
      const here = this.assets.get(id)
      if (here) return { asset: here, added: false }
      const coming = this.adding.get(id)
      if (!coming) break
      await coming.catch(() => undefined)
    }
    // Nothing awaited since the check above, so no other import can be adding it now.
    const adding = add()
    this.adding.set(id, adding)
    try {
      return { asset: await adding, added: true }
    } finally {
      if (this.adding.get(id) === adding) this.adding.delete(id)
    }
  }

  /** A path in the media folder for a file on its way in, which tidying after load leaves alone until unstage. */
  private stage(): string {
    const name = `.import-${randomUUID()}.tmp`
    this.staging.add(name)
    return join(this.dir, name)
  }

  /** Deletes what is left of a staged file: nothing, once it has been renamed into place. */
  private async unstage(tmp: string): Promise<void> {
    await rm(tmp, { force: true }).catch(() => undefined)
    this.staging.delete(basename(tmp))
  }

  /**
   * Writes a file into the media folder by way of a staged one, so a crash
   * part-way never leaves half a file under a name the index trusts.
   */
  private async writeIn(fileName: string, write: (tmp: string) => Promise<unknown>): Promise<void> {
    const tmp = this.stage()
    try {
      await write(tmp)
      await renameWhenFree(tmp, join(this.dir, fileName))
    } finally {
      await this.unstage(tmp)
    }
  }

  async remove(id: Id, opts: { quiet?: boolean } = {}): Promise<void> {
    const asset = this.assets.get(id)
    if (!asset) return
    this.assets.delete(id)
    this.schedule()
    await this.letGo(asset)
    try {
      await unlink(this.absPath(asset))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && !opts.quiet) {
        this.ctx.toast('warn', tr('{name} was removed, but its file could not be deleted.', { name: asset.name }))
      }
    }
    await this.removeMade(asset)
  }

  /** What of the app's own holds a file open lets go of it: Windows would refuse to move or delete it. */
  private async letGo(asset: MediaAsset): Promise<void> {
    // A poster being drawn.
    if (this.previewing === asset.id) await this.previews.settled(asset.id)
    // A picture's copy being drawn, which is given up on.
    if (this.pictureCopies?.making() === asset.id) this.copier?.dispose()
    await this.pictureCopies?.forget(asset.id)
    // And ffmpeg making a video's playback copy, which is stopped.
    if (asset.kind === 'video') await this.copies?.cancel(asset.id)
  }

  /** The thumbnail and the lighter copies made from a file that has gone. */
  private async removeMade(asset: MediaAsset): Promise<void> {
    await this.removeThumb(asset)
    if (asset.kind === 'video') await this.removeCopies(asset.id)
    if (asset.kind === 'image') await this.removeDisplay(asset.id)
  }

  /**
   * Files to the Recycle Bin, each under the name it has in the app: on disk
   * it is named for what is in it, which nobody could pick out of the bin.
   * They go by way of the `deleted` folder, where one put back from the bin
   * comes back to (takeBack). With `together`, they go in one folder of that
   * name, so a clean-up of hundreds is one entry in the bin.
   *
   * Resolves with the ones the bin would not take, which stay as they were.
   */
  trash(ids: readonly Id[], together?: string): Promise<Id[]> {
    const run = this.binning.then(() => this.trashNow(ids, together))
    this.binning = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async trashNow(ids: readonly Id[], together?: string): Promise<Id[]> {
    const root = join(this.dir, DELETED_DIR)
    await mkdir(root, { recursive: true })
    this.watchDeleted()
    const folder = together === undefined ? null : await freePath(root, together)
    if (folder) await mkdir(folder)

    const refused: Id[] = []
    /** Back where it was, and in the index again; unless the same file has been added again since, which stands. */
    const putBack = async ({ asset, path }: { asset: MediaAsset; path: string }): Promise<void> => {
      if (this.assets.has(asset.id)) {
        await rm(path, { force: true }).catch(() => undefined)
        return
      }
      await rename(path, this.absPath(asset))
      this.assets.set(asset.id, asset)
      refused.push(asset.id)
    }
    const gone = async (asset: MediaAsset): Promise<void> => {
      if (!this.assets.has(asset.id)) await this.removeMade(asset)
    }

    const waiting: Array<{ asset: MediaAsset; path: string }> = []
    for (const id of new Set(ids)) {
      const asset = this.assets.get(id)
      if (!asset) continue
      // Out of the index first: a crash part-way leaves the file in `deleted`, which takeBack then brings in.
      this.assets.delete(id)
      await this.letGo(asset)
      let path: string
      try {
        path = await this.moveOut(asset, folder ?? root)
      } catch (err) {
        // The file had gone already: nothing for the bin, and nothing to keep.
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') await gone(asset)
        else {
          log.warn(`media: could not move ${asset.file} to the Recycle Bin`, err)
          this.assets.set(id, asset)
          refused.push(id)
        }
        continue
      }
      if (folder) waiting.push({ asset, path })
      else if (await moveToTrash(path)) await gone(asset)
      else await putBack({ asset, path })
    }
    if (folder) {
      if (waiting.length > 0 && (await moveToTrash(folder))) for (const { asset } of waiting) await gone(asset)
      else {
        for (const one of waiting) await putBack(one)
        await rm(folder, { recursive: true, force: true }).catch(() => undefined)
      }
    }
    this.schedule()
    return refused
  }

  /** Moves a file into `dir` under the name it has in the app, trying again for a moment while something still reads it. */
  private async moveOut(asset: MediaAsset, dir: string): Promise<string> {
    const ext = extname(asset.file)
    const named = ext !== '' && asset.name.toLowerCase().endsWith(ext.toLowerCase())
    const path = await freePath(dir, `${trashableName(named ? asset.name.slice(0, -ext.length) : asset.name, asset.id)}${ext}`)
    for (let tries = 1; ; tries += 1) {
      try {
        await rename(this.absPath(asset), path)
        return path
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (tries >= MOVE_TRIES || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES')) throw err
        await new Promise((resolve) => setTimeout(resolve, MOVE_WAIT_MS))
      }
    }
  }

  /**
   * Takes in what has been put back from the Recycle Bin, which returns it to
   * the `deleted` folder it went from. Its id is made from what is in it, so
   * it has the one it had, and every slide that still names it shows it again.
   */
  takeBack(): Promise<MediaAsset[]> {
    const run = this.binning.then(() => this.takeBackNow())
    this.binning = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async takeBackNow(): Promise<MediaAsset[]> {
    const root = join(this.dir, DELETED_DIR)
    const back: MediaAsset[] = []
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true, recursive: true })
    } catch {
      return back
    }
    for (const entry of entries) {
      if (this.closed) return back
      // Only what could have gone from here: a system's own files are left (.DS_Store, desktop.ini).
      if (!entry.isFile() || !isSupportedMedia(entry.name, mimeFor(entry.name))) continue
      const path = join(entry.parentPath, entry.name)
      const [asset] = await this.importPaths([path], { move: true })
      if (!asset) continue
      back.push(asset)
      await rm(path, { force: true }).catch(() => undefined)
    }
    // The folder a clean-up was put back in, emptied.
    for (const entry of entries) {
      if (!entry.isDirectory() || back.length === 0) continue
      const dir = join(entry.parentPath, entry.name)
      const left = await readdir(dir).catch(() => null)
      if (left?.length === 0) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
    return back
  }

  /** Called when files have been put back from the Recycle Bin: the service says so and takes them in. */
  onPutBack: (() => void) | null = null

  /** Looks out for files put back from the Recycle Bin, once there is a folder for them to come back to. */
  watchDeleted(): void {
    const root = join(this.dir, DELETED_DIR)
    if (this.binWatch || this.closed || !existsSync(root)) return
    try {
      this.binWatch = watch(root, { persistent: false }, () => {
        if (this.binSoon) clearTimeout(this.binSoon)
        this.binSoon = setTimeout(() => {
          this.binSoon = null
          if (!this.closed) this.onPutBack?.()
        }, PUT_BACK_MS)
        this.binSoon.unref?.()
      })
      this.binWatch.on('error', () => this.stopWatching())
    } catch (err) {
      // Then what is put back comes in at the next launch.
      log.warn('media: could not watch for files put back from the Recycle Bin', err)
    }
  }

  private stopWatching(): void {
    this.binWatch?.close()
    this.binWatch = null
    if (this.binSoon) clearTimeout(this.binSoon)
    this.binSoon = null
  }

  disposeRenderer(): void {
    this.closed = true
    this.stopWatching()
    this.copies?.stop()
    this.pictureCopies?.stop()
    this.previews.stop()
    this.holdPreviewWindow()
    this.previewRenderer?.dispose()
    this.previewRenderer = null
    this.holdCopier()
    this.copier?.dispose()
    this.copier = null
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = null
  }
}

let current: MediaStoreImpl | null = null

/** The live media store, or null before the service registers. */
export const mediaStore = (): MediaStore | null => current

/* ----------------------------------------------------------- the service */

const MEDIA_FILTERS = [
  { get name() { return tr('Media') }, extensions: [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS] },
  { get name() { return tr('Images') }, extensions: IMAGE_EXTENSIONS },
  { get name() { return tr('Video') }, extensions: VIDEO_EXTENSIONS },
  { get name() { return tr('Audio') }, extensions: AUDIO_EXTENSIONS },
  { get name() { return tr('All files') }, extensions: ['*'] }
]

let stopCopies = (): void => undefined

const mod: ServiceModule = {
  name: 'media',

  async register(ctx: ServiceContext): Promise<void> {
    const store = new MediaStoreImpl(ctx)
    current = store
    try {
      await store.load()
    } catch (err) {
      ctx.toast('error', tr('The media library could not be opened: {reason}', { reason: (err as Error).message }))
    }

    /**
     * Removes the internal pictures among `candidates` that nothing uses: not
     * the library, not an item in Recovery, not the screens right now.
     *
     * Always a named set, never "whatever looks unused": see
     * LibraryStore.purgedAssets for why. Without the library there is no way
     * to know what is used, so nothing goes.
     */
    const sweepInternal = async (candidates: Iterable<Id>): Promise<number> => {
      const library = ctx.services.library
      const named = [...candidates]
      if (!library || named.length === 0) return 0
      const used = assetsInUse(library.assetHolders())
      for (const id of assetsOnScreen(ctx.services.program?.state())) used.add(id)
      const removed = await store.sweep(used, named)
      if (removed > 0) {
        log.info(`media: removed ${removed} internal picture(s) nothing uses`)
        await store.flush()
        ctx.emit({ type: 'library:changed', collections: ['media'] })
      }
      return removed
    }

    /*
     * Opening an index written before PowerPoint pictures were internal: move
     * them out of the dock, once. The library registers first, so its items
     * are here to say which pictures are a deck's.
     *
     * The pictures of decks already deleted go too — but only from a library
     * that read cleanly. With items.json parked as damaged, or missing, every
     * deck's pictures would look unused.
     */
    const leftovers: Id[] = []
    const library = ctx.services.library
    if (store.loadedVersion < POWERPOINT_INTERNAL && library) {
      try {
        const moved = store.migratePowerPoint(library.assetHolders())
        await store.flush()
        if (moved.marked.length || moved.shelves) {
          log.info(`media: ${moved.marked.length} PowerPoint picture(s) made internal, ${moved.shelves} shelf(s) removed`)
        }
        if (library.intact()) leftovers.push(...moved.marked)
      } catch (err) {
        log.error('media: the PowerPoint migration failed', err)
      }
    }
    /*
     * And an index 1.0.1 wrote, whose ProPresenter syncs filed a
     * presentation's pictures in the dock. Only from a library that read
     * cleanly: what uses a picture is the whole of the evidence, and a
     * collection that could not be read would hide a user. Left for a later
     * load then, when the index is still at 2.
     *
     * Nothing is swept after it: every picture it takes is one a
     * presentation still uses.
     */
    if (store.loadedVersion >= POWERPOINT_INTERNAL && store.loadedVersion < PROPRESENTER_INTERNAL && library?.intact()) {
      try {
        const moved = store.migrateProPresenter(library.assetHolders(), (await library.snapshot()).folders)
        await store.flush()
        if (moved.marked.length || moved.shelves) {
          log.info(`media: ${moved.marked.length} ProPresenter picture(s) made internal, ${moved.shelves} shelf(s) removed`)
        }
      } catch (err) {
        log.error('media: the ProPresenter migration failed', err)
      }
    }
    /*
     * And the pictures of items that left Recovery while the app was shut:
     * they expire as the library loads, before this store is open to sweep.
     */
    try {
      await sweepInternal([...(ctx.services.library?.takePurgedAssets() ?? []), ...leftovers])
    } catch (err) {
      log.error('media: the sweep on load failed', err)
    }
    // After the migrations and the sweep, which decide which pictures keep a thumbnail.
    store.settleThumbs()

    /** Files put back from the Recycle Bin are in the dock again, and on the slides that still name them. */
    const takeBack = async (): Promise<void> => {
      const back = await store.takeBack()
      if (back.length === 0) return
      await store.flush()
      store.takeGained()
      ctx.emit({ type: 'library:changed', collections: ['media'] })
      ctx.toast('success', back.length === 1 ? tr('{name} restored.', { name: back[0].name }) : trn(back.length, '{n} file restored.', '{n} files restored.'))
    }
    const takeBackNow = (): void => void takeBack().catch((err: unknown) => log.warn('media: could not take back what was put back', err))
    store.onPutBack = takeBackNow
    store.watchDeleted()
    // And what was put back while the app was closed.
    takeBackNow()

    // What a person browses. Every other reader wants all of it: see media:urls.
    ctx.handle('media:list', async () => store.browsable())

    /*
     * Every asset's URL, internal ones included, in one call.
     *
     * The output windows resolve slide pictures from this up front, so a
     * slide going live paints complete. It used to be media:list and then one
     * media:url per asset; the list is now only what the dock shows, and a
     * deck's slide pictures are exactly what the output needs.
     */
    ctx.handle('media:urls', async () => store.urls())

    ctx.handle('media:import', async (paths?: string[], options?: { forSlides?: boolean }) => {
      let chosen = paths ?? []
      /*
       * A file added in the slide editor, to a deck or to a theme is the
       * slide's, not the dock's: every picture put on a slide used to land in
       * the dock too and fill it. Kept internal, as an imported deck's
       * pictures are, it is listed nowhere a person browses and goes with
       * the last thing that uses it.
       */
      const internal = options?.forSlides === true
      // A caller that passes its own files says what came in, and where it put them.
      const picked = chosen.length === 0
      if (picked) {
        const win = ctx.mainWindow()
        const res = win
          ? await dialog.showOpenDialog(win, {
              title: tr('Import media'),
              properties: ['openFile', 'multiSelections'],
              filters: MEDIA_FILTERS
            })
          : await dialog.showOpenDialog({
              title: tr('Import media'),
              properties: ['openFile', 'multiSelections'],
              filters: MEDIA_FILTERS
            })
        if (res.canceled) return []
        chosen = res.filePaths
      }
      const imported = await store.importPaths(chosen, { internal })
      if (imported.length > 0) {
        await store.flush()
        // Announced here: the library's next save need not name the media again.
        store.takeGained()
        ctx.emit({ type: 'library:changed', collections: ['media'] })
        if (picked) ctx.toast('success', trn(imported.length, 'Imported {n} file.', 'Imported {n} files.'))
      }
      return imported
    })

    const idsIn = (value: unknown): Id[] => [
      ...new Set((Array.isArray(value) ? value : [value]).filter((x): x is Id => typeof x === 'string' && x !== ''))
    ]

    ctx.handle('media:uses', async (ids: Id[]) => {
      const library = ctx.services.library
      return library ? mediaUses(library.assetHolders(), idsIn(ids)) : { used: [], by: [] }
    })

    /*
     * One id, or a selection from the dock: written and announced once either
     * way, and gone the way the operator chose, as ProPresenter's media bin
     * asks. It used to be told from whether anything used the file: one a
     * slide used only left the dock, any other was deleted from the disk for
     * good, and the question asked said something else again.
     */
    ctx.handle('media:delete', async (id: Id | Id[], how: MediaDeletion) => {
      const ids = idsIn(id).filter((one) => store.has(one))
      /*
       * The cue alone: off the dock and the lists, and kept as a slide's own
       * pictures are, for whatever uses it and for the screens it may be on.
       * Anything but a plain "file" or "permanently" is this, which loses
       * nobody anything.
       */
      if (how !== 'file' && how !== 'permanently') {
        if (store.markInternal(ids) > 0) {
          await store.flush()
          ctx.emit({ type: 'library:changed', collections: ['media'] })
        }
        return { refused: [] }
      }
      /*
       * The file too. What is on the screens or playing stays: deleting it
       * would take it off the screens mid-service. The rest go, and the throw
       * says which stayed and what to do.
       */
      const state = ctx.services.program?.state()
      const showing = assetsShowing(state)
      const kept = ids.filter((one) => showing.has(one))
      const doomed = ids.filter((one) => !showing.has(one))
      let refused: Id[] = []
      if (how === 'file') refused = await store.trash(doomed)
      else for (const one of doomed) await store.remove(one)
      if (doomed.length > refused.length) {
        await store.flush()
        ctx.emit({ type: 'library:changed', collections: ['media'] })
      }
      if (kept.length === 0) return { refused }
      const one = ids.length === 1 ? store.get(kept[0]!) : undefined
      // A paused track is still loaded on the audio layer, and is kept as a playing one is.
      if (one && state?.audio?.assetId === one.id && state.audio.pausedAt !== undefined) {
        throw new Error(tr('“{name}” is paused. Stop it first.', { name: one.name }))
      }
      if (one?.kind === 'audio') throw new Error(tr('“{name}” is playing. Stop it first.', { name: one.name }))
      if (one) throw new Error(tr('“{name}” is live. Clear it first.', { name: one.name }))
      // For several, the message stands alone: only it can say whether any went.
      if (doomed.length === 0) {
        throw new Error(tr('Those files are live. Clear them first.'))
      }
      throw new Error(
        trn(kept.length, '{n} file is live and was not deleted.', '{n} files are live and were not deleted.')
      )
    })

    /** Every media id in a record of any shape: an editor's draft holds slides, a theme, a prop. */
    const idsNamed = (value: unknown, into: Set<Id>): void => {
      if (Array.isArray(value)) for (const one of value) idsNamed(one, into)
      else if (isRecord(value)) {
        for (const [key, one] of Object.entries(value)) {
          if (key === 'assetId' && typeof one === 'string') into.add(one)
          else idsNamed(one, into)
        }
      }
    }

    /**
     * The files nothing uses and no list shows: a picture taken off its slide,
     * a file whose cue was deleted, whatever a restore left behind. Never one
     * in the dock, which a person put there and deletes there.
     *
     * Asked of everything that can hold one, an edit not saved yet included.
     * A collection that could not be read this time would hide what it uses,
     * so then nothing is offered at all.
     */
    const unusedNow = async (): Promise<UnusedMedia> => {
      const library = ctx.services.library
      if (!library) return { ids: [], beforeRestore: [] }
      const used = assetsInUse(library.assetHolders())
      for (const id of assetsOnScreen(ctx.services.program?.state())) used.add(id)
      idsNamed(await ctx.invoke('editor:drafts').catch(() => []), used)
      const ids = unusedInternal(store.list(), used).map((asset) => asset.id)
      if (ids.length === 0) return { ids, beforeRestore: [] }
      if (store.loadedAny && !library.intact()) {
        throw new Error(tr('The library could not be read. Restart AutoSermon and try again.'))
      }
      const earlier = await library.usedInCopies()
      return { ids, beforeRestore: ids.filter((id) => earlier.has(id)) }
    }

    ctx.handle('media:unused', async () => unusedNow())

    ctx.handle('media:cleanUp', async (ids: Id[], permanently?: boolean) => {
      const still = new Set((await unusedNow()).ids)
      const doomed = idsIn(ids).filter((one) => still.has(one))
      const size = new Map(doomed.map((one) => [one, store.get(one)?.size ?? 0]))
      let refused: Id[] = []
      if (permanently === true) for (const one of doomed) await store.remove(one, { quiet: true })
      else if (doomed.length > 0) refused = await store.trash(doomed, `AutoSermon unused media ${new Date().toLocaleDateString('en-CA')}`)
      const gone = doomed.filter((one) => !refused.includes(one))
      if (gone.length > 0) {
        await store.flush()
        log.info(`media: cleaned up ${gone.length} unused file(s)`)
        ctx.emit({ type: 'library:changed', collections: ['media'] })
      }
      return {
        files: gone.length,
        bytes: gone.reduce((sum, one) => sum + (size.get(one) ?? 0), 0),
        refused: doomed.length > 0 && gone.length === 0
      }
    })

    ctx.handle('media:url', async (id: Id) => {
      const url = store.url(id)
      if (!url) throw new Error(tr('That media file is no longer in the library.'))
      return url
    })

    /*
     * Mutations. Each one follows the shape import and delete already use:
     * change the store, flush it, and tell the renderers — which arrive as a
     * library snapshot refresh, so the dock and the media modal cannot show
     * different shelves.
     */
    const settled = async <T>(value: T): Promise<T> => {
      await store.flush()
      ctx.emit({ type: 'library:changed', collections: ['media'] })
      return value
    }

    ctx.handle('media:update', async (id: Id, patch: Partial<MediaAsset>) =>
      settled(store.update(id, patch) ?? null)
    )

    ctx.handle('media:reorder', async (ids: Id[], folderId?: Id | null) => {
      // Undefined is All media, which keeps every file on its shelf; null is the unfiled shelf.
      store.reorder(Array.isArray(ids) ? ids : [], folderId === undefined ? undefined : folderId ?? null)
      await settled(null)
    })

    /** Files a selection onto one shelf in one write; null is Unfiled. */
    ctx.handle('media:move', async (ids: Id[], folderId: Id | null) => {
      const shelf = typeof folderId === 'string' && folderId ? folderId : null
      for (const id of Array.isArray(ids) ? ids : []) {
        if (typeof id === 'string') store.update(id, { folderId: shelf })
      }
      await settled(null)
    })

    ctx.handle('media:saveFolder', async (folder: Folder) => settled(store.saveFolder(folder)))

    ctx.handle('media:deleteFolder', async (id: Id) => {
      store.deleteFolder(id)
      await settled(null)
    })

    /*
     * Posters and lengths for the tiles on screen, answered as they are made.
     * Kept in the index like a thumbnail, but announced to nobody: a library
     * refresh per poster would re-read every item, theme and playlist for a
     * picture the asking window merges in itself.
     */
    ctx.handle('media:previews', async (ids: Id[]) => {
      const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((x): x is Id => typeof x === 'string' && x !== ''))]
      const out: MediaPreview[] = []
      for (const id of wanted.slice(0, 24)) {
        const made = await store.preview(id)
        if (made) out.push(made)
      }
      return out
    })

    /*
     * The slice of the store other services need.
     *
     * The stock shelf downloads a file and then wants it treated exactly like
     * one the operator picked off their own disk — same hash, same dedupe,
     * same thumbnail — so it reuses the importer rather than growing a second
     * path into the library.
     */
    ctx.services.media = {
      get: (id) => store.get(id),
      thumbBytes: (id) => store.thumbBytes(id),
      importPaths: (paths, options) => store.importPaths(paths, options),
      saveFolder: (folder) => store.saveFolder(folder),
      update: (id, patch) => store.update(id, patch),
      flush: () => store.flush(),
      markInternal: (ids) => store.markInternal(ids),
      sweepInternal,
      takeGained: () => store.takeGained(),
      lengthOf: (id) => store.lengthOf(id)
    }

    /*
     * Playback copies: a little after launch, so the models and the screens
     * have the computer first; then for each video added. A change to the
     * size asked for looks again, and the screens read their addresses again
     * (a copy, another copy or the original).
     */
    const copiesSoon = setTimeout(() => store.startCopies(), 15_000)
    // Nothing to wait for at quit.
    copiesSoon.unref?.()
    let playbackSize = ctx.settings().display?.videoPlayback
    const unsubscribe = ctx.onSettingsChanged((next) => {
      if (next.display?.videoPlayback === playbackSize) return
      playbackSize = next.display?.videoPlayback
      store.rescanCopies()
      ctx.emit({ type: 'library:changed', collections: ['media'] })
    })
    stopCopies = () => {
      clearTimeout(copiesSoon)
      unsubscribe()
    }

    ctx.handle('media:reveal', async (id: Id) => {
      const asset = store.get(id)
      if (!asset) {
        ctx.toast('warn', tr('That media file is no longer in the library.'))
        return
      }
      shell.showItemInFolder(explorerPath(store.absPath(asset)))
    })
  },

  async dispose(): Promise<void> {
    stopCopies()
    const store = current
    current = null
    if (!store) return
    store.disposeRenderer()
    await store.thumbsSettled()
    await store.flush()
  }
}

export default mod
