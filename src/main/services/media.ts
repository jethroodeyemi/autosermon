/**
 * The media library.
 *
 * Files are copied into `paths.media` under a content-hash name, which dedupes
 * repeated imports for free and gives every machine the same id for the same
 * bytes. Image dimensions are read straight out of the file header — no native
 * decoders — and thumbnails are rasterised in a hidden Chromium window, which
 * is also what the slide-image exporter uses. A video's poster frame and
 * length are made in another such window, once; see media-previews.ts.
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { BrowserWindow, dialog, nativeImage, shell } from 'electron'
import type { NativeImage } from 'electron'
import type { Folder, Id, MediaAsset } from '@shared/types'
import type { MediaPreview } from '@shared/ipc'
import type { ServiceContext, ServiceModule } from '../context'
import { makeId } from '@shared/defaults'
import { browsableMedia } from '@shared/media'
import { coerceCrop, isMediaFit } from '@shared/media-fit'
import { log } from '../log'
import { explorerPath } from '../paths'
import { coerceFolder, coerceMediaAsset, isRecord, readJsonFile, writeJsonAtomic } from './formats'
import { PLAYBACK_DIR, PlaybackCopies, playbackTarget } from './media-playback'
import {
  GRAB_TITLE,
  PreviewJobs,
  needsPreview,
  picturePage,
  posterPage,
  previewOf,
  readGrabTitle,
  videoFileDuration
} from './media-previews'
import {
  assetsInUse,
  assetsOnScreen,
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

/** One frame of a file, drawn in the hidden window: the frame and a video's length, or why there is none. */
export type FrameGrab =
  | { ok: true; image: NativeImage; duration?: number }
  | { ok: false; reason: 'error' | 'timeout' }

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

  /** Render an HTML document and return PNG bytes of the finished frame. */
  async capture(html: string, width: number, height: number, settleMs = 220): Promise<Buffer> {
    const win = this.ensure(width, height)
    this.lastPaint = null
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await delay(settleMs)
    const shot = await win.webContents.capturePage()
    if (!shot.isEmpty()) return shot.toPNG()
    // Read through a method: the paint handler reassigns the field across the
    // awaits above, which control-flow analysis cannot see — it still believes
    // the field holds the null we assigned before loading.
    const painted = this.takePaint()
    if (painted && !painted.isEmpty()) return painted.toPNG()
    // One more beat: the compositor had not produced a frame yet.
    await delay(250)
    return (await win.webContents.capturePage()).toPNG()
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
      let shot = await wc.capturePage()
      if (shot.isEmpty()) {
        const painted = this.takePaint()
        if (painted && !painted.isEmpty()) shot = painted
      }
      if (shot.isEmpty()) {
        await delay(200)
        shot = await wc.capturePage()
      }
      if (shot.isEmpty()) return { ok: false, reason: 'timeout' }
      return { ok: true, image: shot, duration: said.duration }
    } finally {
      clearTimeout(timer)
      wc.removeListener('page-title-updated', onTitle)
      if (!win.isDestroyed()) await win.loadURL('about:blank').catch(() => undefined)
    }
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

const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** Thumbnails are only worth a Chromium round-trip for formats nativeImage cannot decode. */
const THUMB_WIDTH = 320
const THUMB_HEIGHT = 180
const THUMB_MAX_BYTES = 12_000_000

/** How long the hidden window may take over one file's frame before it is given up on. */
const PREVIEW_TIMEOUT_MS = 10_000
/** The preview window is closed after this long with nothing to draw, to give its memory back. */
const PREVIEW_IDLE_MS = 20_000
/** The videos the operating system's own thumbnailer reads reliably, should the hidden window fail. */
const SHELL_THUMB_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v'])

/** A frame as a thumbnail: no wider than a thumbnail, as a small JPEG data URL. */
const jpegThumb = (image: NativeImage): string | undefined => {
  if (image.isEmpty()) return undefined
  const small = image.getSize().width > THUMB_WIDTH ? image.resize({ width: THUMB_WIDTH, quality: 'good' }) : image
  return `data:image/jpeg;base64,${small.toJPEG(72).toString('base64')}`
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
  /** The playback copy the screens play instead of a video (relative to the media folder), or null. */
  playbackFile: (asset: MediaAsset) => string | null
  bytes: (id: Id) => Promise<MediaBytes | null>
  /** `internal`: files for an item's slides; see ImportOptions. Without it, a person's pick. */
  importPaths: (paths: string[], options?: ImportOptions) => Promise<MediaAsset[]>
  importBuffer: (name: string, bytes: Uint8Array, mime?: string, options?: ImportOptions) => Promise<MediaAsset>
  /** Marks assets internal and takes them off their shelves. */
  markInternal: (ids: Iterable<Id>) => number
  remove: (id: Id) => Promise<void>
  flush: () => Promise<void>
}

const hashStream = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(file)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })

const hashBytes = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

class MediaStoreImpl implements MediaStore {
  private assets = new Map<Id, MediaAsset>()
  private folderList: Folder[] = []
  private timer: NodeJS.Timeout | null = null
  private writing: Promise<void> = Promise.resolve()
  private renderer = new OffscreenRenderer()
  /**
   * The thumbnail window is a whole hidden Chromium page, made for the first
   * picture nativeImage cannot read and kept for the rest of the session. It
   * closes once nothing has asked it for a while, as the preview window does.
   */
  private thumbIdle: NodeJS.Timeout | null = null
  private thumbsDrawing = 0
  /**
   * Posters and lengths, made one at a time; see media-previews.ts. Their
   * window is a second one, so a thumbnail made at import never navigates
   * away from a video halfway through being drawn.
   */
  private previews = new PreviewJobs<MediaPreview>((id) => this.makePreview(id))
  private previewRenderer: OffscreenRenderer | null = null
  private previewIdle: NodeJS.Timeout | null = null
  /** The file being drawn right now, whose deletion waits for it. */
  private previewing: Id | null = null
  /** Lighter copies of videos too large for the screens; see media-playback.ts. Started after load. */
  private copies: PlaybackCopies | null = null
  private closed = false
  /** The version the index was read at; below INDEX_VERSION means it still needs migrating. */
  loadedVersion = INDEX_VERSION

  constructor(private ctx: ServiceContext) {}

  private get dir(): string {
    return this.ctx.paths.media
  }

  private get indexFile(): string {
    return join(this.dir, 'media.json')
  }

  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    const read = await readJsonFile(this.indexFile)
    if (!read.ok) {
      if (!read.missing) {
        this.ctx.toast('warn', 'The media library was damaged and has been rebuilt.')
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
    const folderRows = isRecord(raw) && Array.isArray(raw.folders) ? raw.folders : []
    this.folderList = folderRows.map(coerceFolder).filter((f): f is Folder => f !== null)
  }

  /**
   * Dock order: what the operator dragged into place, then newest first.
   *
   * An asset that has never been moved has no `order`, so it keeps the
   * behaviour this list has always had. persist() writes in this order, which
   * is what makes a drag survive a restart.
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
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Untitled shelf'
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
   * Where the screens load a file from: a video's playback copy when there is
   * one for the size Settings asks for, else the file itself.
   */
  url(id: Id): string {
    const asset = this.assets.get(id)
    if (!asset) return ''
    const copy = this.playbackFile(asset)
    return copy ? `asset://media/${PLAYBACK_DIR}/${encodeURIComponent(copy.slice(PLAYBACK_DIR.length + 1))}` : `asset://media/${encodeURIComponent(asset.file)}`
  }

  /** The playback copy the screens play instead of this file (relative to the media folder), or null. */
  playbackFile(asset: MediaAsset): string | null {
    const p = asset.playback
    if (!p?.file || asset.kind !== 'video') return null
    const target = playbackTarget(this.ctx.settings().display?.videoPlayback)
    if (target === null || p.target !== target) return null
    return existsSync(join(this.dir, p.file)) ? p.file : null
  }

  /** Starts making playback copies: every video in the library now, and each one added later. */
  startCopies(): void {
    if (this.copies || this.closed || !this.ctx.paths.models) return
    this.copies = new PlaybackCopies({
      modelsDir: this.ctx.paths.models,
      mediaDir: this.dir,
      size: () => this.ctx.settings().display?.videoPlayback ?? 'auto',
      assets: () => this.list(),
      absPath: (asset) => this.absPath(asset),
      record: async (id, playback) => {
        const asset = this.assets.get(id)
        if (!asset) return
        this.assets.set(id, { ...asset, playback })
        await this.flush()
        // Copies of this file at another size go: one copy per video on disk.
        if (playback.file) await this.removeCopies(id, playback.file)
        this.ctx.emit({ type: 'library:changed', collections: ['media'] })
      }
    })
    void this.tidyCopies().finally(() => this.copies?.scan())
  }

  /** Looks again for videos that need a copy: after an import, or Settings asking for another size. */
  rescanCopies(): void {
    this.copies?.scan()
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
      if (name.startsWith(`${id}-`) && `${PLAYBACK_DIR}/${name}` !== keep) await rm(join(dir, name), { force: true }).catch(() => undefined)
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
      const owner = this.assets.get(name.split('-')[0] ?? '')
      if (!owner || owner.playback?.file !== `${PLAYBACK_DIR}/${name}`) await rm(join(dir, name), { force: true }).catch(() => undefined)
    }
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

  private schedule(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.persist()
    }, 200)
  }

  private persist(): Promise<void> {
    /*
     * Still at the version it was read at until the migration has run: an
     * import landing before it (none can, but a write is a write) must not
     * mark an unmigrated index as done.
     */
    const version = Math.min(this.loadedVersion, INDEX_VERSION)
    const payload: MediaIndexFile = { version, assets: this.list(), folders: this.folderList }
    this.writing = this.writing
      .then(() => writeJsonAtomic(this.indexFile, payload))
      .catch((err: unknown) => {
        log.error('media: could not save the index', err)
        this.ctx.toast('error', 'Could not save the media library. Check disk space.')
      })
    return this.writing
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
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

  /** JPEG/PNG go through nativeImage; anything else gets a Chromium render. */
  private async makeThumb(file: string, mime: string, size: number): Promise<string | undefined> {
    if (size > THUMB_MAX_BYTES) return undefined
    try {
      const data = await readFile(file)
      if (mime === 'image/png' || mime === 'image/jpeg') {
        const img = nativeImage.createFromBuffer(data)
        if (!img.isEmpty()) {
          const small = img.resize({ width: THUMB_WIDTH, quality: 'good' })
          return `data:image/jpeg;base64,${small.toJPEG(72).toString('base64')}`
        }
      }
      const src = `data:${mime};base64,${data.toString('base64')}`
      const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#0b0f1a;overflow:hidden}img{width:100%;height:100%;object-fit:contain;display:block}</style><img src="${escapeHtml(src)}">`
      if (this.thumbIdle) clearTimeout(this.thumbIdle)
      this.thumbIdle = null
      this.thumbsDrawing += 1
      let png: Buffer
      try {
        png = await this.renderer.capture(html, THUMB_WIDTH, THUMB_HEIGHT, 180)
      } finally {
        this.thumbsDrawing -= 1
        this.releaseThumbWindow()
      }
      const img = nativeImage.createFromBuffer(png)
      if (img.isEmpty()) return undefined
      return `data:image/jpeg;base64,${img.toJPEG(72).toString('base64')}`
    } catch {
      return undefined
    }
  }

  /** Closes the thumbnail window once nothing has been asked of it for a while. */
  private releaseThumbWindow(): void {
    if (this.thumbIdle) clearTimeout(this.thumbIdle)
    this.thumbIdle = setTimeout(() => {
      this.thumbIdle = null
      if (this.thumbsDrawing > 0) return
      this.renderer.dispose()
    }, PREVIEW_IDLE_MS)
    this.thumbIdle.unref?.()
  }

  /** One below everything already placed, so an import sorts to the front. */
  private nextOrder(): number {
    let min = 0
    for (const asset of this.assets.values()) {
      if (typeof asset.order === 'number' && !asset.internal) min = Math.min(min, asset.order)
    }
    return min - 1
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
    // Newest lands at the top of the shelf it was imported into, which is
    // where an operator who just added it will look for it. An internal
    // picture is on no shelf and in no order.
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
       * No thumbnail for an internal picture: nothing lists it, and forty
       * slide pictures a deck would put forty data URLs in the index that
       * every window reads. One is made if it is ever brought into the dock.
       */
      if (!internal) {
        const thumb = await this.makeThumb(abs, mime, size)
        if (thumb) asset.thumb = thumb
      }
    }
    this.assets.set(id, asset)
    this.schedule()
    // A video's poster, or a picture too big to have been thumbnailed: made after, not waited for.
    if (!internal) this.previewSoon(asset)
    if (kind === 'video') this.copies?.scan()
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
      const thumb = await this.makeThumb(this.absPath(next), next.mime, next.size)
      if (thumb) next.thumb = thumb
    }
    this.assets.set(next.id, next)
    this.schedule()
    this.previewSoon(next)
    return next
  }

  /* ---------------------------------------------------------- previews */

  /**
   * What a tile is drawn from: what the file has, or — the first time it is
   * asked for this session — made, answering once it is.
   */
  async preview(id: Id): Promise<MediaPreview | null> {
    const asset = this.assets.get(id)
    if (!asset || asset.internal || asset.kind === 'audio') return null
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
   * formats every system can read.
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
      let thumb: string | undefined
      if (!asset.thumb || (isVideo && duration === undefined && !asset.duration)) {
        const grabbed = await this.grabFrame(asset)
        if (grabbed.ok) {
          if (!asset.thumb) thumb = jpegThumb(grabbed.image)
          if (duration === undefined && !asset.duration) duration = grabbed.duration
        } else if (!asset.thumb && isVideo && grabbed.reason === 'timeout' && SHELL_THUMB_TYPES.has(asset.mime)) {
          thumb = await this.shellThumb(abs)
        }
      }

      // Onto the file as it is now: it may have been renamed, filed or deleted meanwhile.
      const current = this.assets.get(id)
      if (!current || current.internal) return null
      const next: MediaAsset = { ...current }
      if (thumb && !next.thumb) next.thumb = thumb
      if (isVideo && duration && !(typeof next.duration === 'number' && next.duration > 0)) next.duration = duration
      if (next.thumb !== current.thumb || next.duration !== current.duration) {
        this.assets.set(id, next)
        this.schedule()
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
    const page = asset.kind === 'video' ? posterPage(src) : picturePage(src)
    try {
      this.previewRenderer ??= new OffscreenRenderer()
      return await this.previewRenderer.grab(page, THUMB_WIDTH, THUMB_HEIGHT, PREVIEW_TIMEOUT_MS)
    } catch (err) {
      log.warn(`media: the preview window could not draw ${asset.name}`, err)
      return { ok: false, reason: 'timeout' }
    }
  }

  /** Windows' and macOS's own thumbnail of a file; nothing on Linux, which has none to ask. */
  private async shellThumb(abs: string): Promise<string | undefined> {
    if (process.platform !== 'win32' && process.platform !== 'darwin') return undefined
    try {
      return jpegThumb(await nativeImage.createThumbnailFromPath(abs, { width: THUMB_WIDTH, height: THUMB_HEIGHT }))
    } catch {
      return undefined
    }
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
      delete next.thumb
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
    for (const src of paths) {
      try {
        const info = await stat(src)
        if (!info.isFile()) continue
        const refused = unplayable(src)
        if (refused) {
          cannotPlay.push({ name: basename(src), kind: refused })
          continue
        }
        if (!isSupportedMedia(src, mimeFor(src))) {
          skipped.push(basename(src))
          continue
        }
        const hash = await hashStream(src)
        const id = hash.slice(0, 32)
        const existing = this.assets.get(id)
        if (existing) {
          // For slides, the file as it is. Otherwise a person picked it, so it is theirs to browse even if a deck brought it in first.
          out.push(internal ? existing : await this.promote(existing, basename(src)))
          continue
        }
        const ext = cleanExt(src) || EXT_BY_MIME[mimeFor(src)] || 'bin'
        const fileName = `${id}.${ext}`
        const dest = join(this.dir, fileName)
        const tmp = `${dest}.tmp`
        await copyFile(src, tmp)
        await rename(tmp, dest)
        out.push(await this.record(id, fileName, basename(src), mimeFor(src), info.size, internal))
      } catch (err) {
        this.ctx.toast('error', `Could not import ${basename(src)}: ${(err as Error).message}`)
      }
    }

    // Say what was left behind. A silent drop looks like the import worked.
    if (skipped.length === 1) {
      this.ctx.toast('warn', `${skipped[0]} is not an image, video or audio file.`)
    } else if (skipped.length > 1) {
      this.ctx.toast('warn', `${skipped.length} files were skipped: not images, video or audio.`)
    }
    // And what is media but will not play, with what to turn it into.
    if (cannotPlay.length === 1) {
      const [only] = cannotPlay
      this.ctx.toast(
        'warn',
        `AutoSermon can't ${only.kind === 'video' ? 'play' : 'show'} ${only.name}; convert it to ${
          only.kind === 'video' ? 'MP4 or WebM' : 'JPG or PNG'
        } and add it again.`
      )
    } else if (cannotPlay.length > 1) {
      this.ctx.toast(
        'warn',
        `AutoSermon can't play ${cannotPlay.length} of those files; convert them to MP4, WebM, JPG or PNG and add them again.`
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
    const id = hashBytes(bytes).slice(0, 32)
    const existing = this.assets.get(id)
    if (existing) return existing
    const resolvedMime = mimeFor(name, mime)
    const ext = cleanExt(name) || EXT_BY_MIME[resolvedMime] || 'bin'
    const fileName = `${id}.${ext}`
    const dest = join(this.dir, fileName)
    const tmp = `${dest}.tmp`
    await writeFile(tmp, bytes)
    await rename(tmp, dest)
    return this.record(id, fileName, basename(name) || fileName, resolvedMime, bytes.byteLength, options.internal === true)
  }

  async remove(id: Id, opts: { quiet?: boolean } = {}): Promise<void> {
    const asset = this.assets.get(id)
    if (!asset) return
    this.assets.delete(id)
    this.schedule()
    // A poster being drawn holds the file open; Windows would refuse to delete it.
    if (this.previewing === id) await this.previews.settled(id)
    try {
      await unlink(this.absPath(asset))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && !opts.quiet) {
        this.ctx.toast('warn', `Removed ${asset.name} from the library, but the file is still on disk.`)
      }
    }
    if (asset.kind === 'video') await this.removeCopies(id)
  }

  disposeRenderer(): void {
    this.closed = true
    this.copies?.stop()
    this.previews.stop()
    this.holdPreviewWindow()
    this.previewRenderer?.dispose()
    this.previewRenderer = null
    if (this.thumbIdle) clearTimeout(this.thumbIdle)
    this.thumbIdle = null
    this.renderer.dispose()
  }
}

let current: MediaStoreImpl | null = null

/** The live media store, or null before the service registers. */
export const mediaStore = (): MediaStore | null => current

/* ----------------------------------------------------------- the service */

const MEDIA_FILTERS = [
  { name: 'Media', extensions: [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS] },
  { name: 'Images', extensions: IMAGE_EXTENSIONS },
  { name: 'Video', extensions: VIDEO_EXTENSIONS },
  { name: 'Audio', extensions: AUDIO_EXTENSIONS },
  { name: 'All files', extensions: ['*'] }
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
      ctx.toast('error', `The media library could not be opened: ${(err as Error).message}`)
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
    ctx.handle('media:urls', async () => {
      const out: Record<Id, string> = {}
      for (const asset of store.list()) out[asset.id] = store.url(asset.id)
      return out
    })

    ctx.handle('media:import', async (paths?: string[]) => {
      let chosen = paths ?? []
      if (chosen.length === 0) {
        const win = ctx.mainWindow()
        const res = win
          ? await dialog.showOpenDialog(win, {
              title: 'Import media',
              properties: ['openFile', 'multiSelections'],
              filters: MEDIA_FILTERS
            })
          : await dialog.showOpenDialog({
              title: 'Import media',
              properties: ['openFile', 'multiSelections'],
              filters: MEDIA_FILTERS
            })
        if (res.canceled) return []
        chosen = res.filePaths
      }
      const imported = await store.importPaths(chosen)
      if (imported.length > 0) {
        await store.flush()
        ctx.emit({ type: 'library:changed', collections: ['media'] })
        ctx.toast('success', `Imported ${imported.length} file${imported.length === 1 ? '' : 's'}.`)
      }
      return imported
    })

    // One id, or a selection from the dock: written and announced once either way.
    ctx.handle('media:delete', async (id: Id | Id[]) => {
      const ids = (Array.isArray(id) ? id : [id]).filter((x): x is Id => typeof x === 'string' && x !== '')
      for (const one of ids) await store.remove(one)
      await store.flush()
      ctx.emit({ type: 'library:changed', collections: ['media'] })
    })

    ctx.handle('media:url', async (id: Id) => {
      const url = store.url(id)
      if (!url) throw new Error('That media file is no longer in the library.')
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
      importPaths: (paths, options) => store.importPaths(paths, options),
      saveFolder: (folder) => store.saveFolder(folder),
      update: (id, patch) => store.update(id, patch),
      flush: () => store.flush(),
      markInternal: (ids) => store.markInternal(ids),
      sweepInternal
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
        ctx.toast('warn', 'That media file is no longer in the library.')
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
    await store.flush()
  }
}

export default mod
