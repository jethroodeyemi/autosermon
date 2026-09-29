/**
 * The media library.
 *
 * Files are copied into `paths.media` under a content-hash name, which dedupes
 * repeated imports for free and gives every machine the same id for the same
 * bytes. Image dimensions are read straight out of the file header — no native
 * decoders — and thumbnails are rasterised in a hidden Chromium window, which
 * is also what the slide-image exporter uses.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { BrowserWindow, dialog, nativeImage, shell } from 'electron'
import type { NativeImage } from 'electron'
import type { Folder, Id, MediaAsset } from '@shared/types'
import type { ServiceContext, ServiceModule } from '../context'
import { makeId } from '@shared/defaults'
import { coerceFolder, coerceMediaAsset, isRecord, readJsonFile, writeJsonAtomic } from './formats'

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

/**
 * A reusable hidden Chromium window. Offscreen rendering means it never shows
 * on any display, and `capturePage` still produces a real frame.
 */
export class OffscreenRenderer {
  private win: BrowserWindow | null = null
  private lastPaint: NativeImage | null = null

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

  dispose(): void {
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
    this.lastPaint = null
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

/* ------------------------------------------------------------ the store */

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
}

export interface MediaStore {
  list: () => MediaAsset[]
  folders: () => Folder[]
  saveFolder: (folder: Folder) => Folder
  deleteFolder: (id: Id) => void
  update: (id: Id, patch: Partial<MediaAsset>) => MediaAsset | undefined
  reorder: (ids: Id[], folderId: Id | null) => void
  get: (id: Id) => MediaAsset | undefined
  has: (id: Id) => boolean
  absPath: (asset: MediaAsset) => string
  url: (id: Id) => string
  bytes: (id: Id) => Promise<MediaBytes | null>
  importPaths: (paths: string[]) => Promise<MediaAsset[]>
  importBuffer: (name: string, bytes: Uint8Array, mime?: string) => Promise<MediaAsset>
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
        this.ctx.toast('warn', 'The media index was unreadable and has been rebuilt.')
      }
      return
    }
    const raw = read.value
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
    this.assets.set(id, next)
    this.schedule()
    return { ...next }
  }

  /**
   * Writes a manual order for one shelf.
   *
   * Only the named ids move, and only within the shelf they were dropped on,
   * so reordering the root cannot renumber what is filed away in a folder.
   */
  reorder(ids: Id[], folderId: Id | null): void {
    let n = 0
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== 'string') continue
      const asset = this.assets.get(id)
      if (!asset) continue
      asset.order = n++
      asset.folderId = folderId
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

  url(id: Id): string {
    const asset = this.assets.get(id)
    return asset ? `asset://media/${encodeURIComponent(asset.file)}` : ''
  }

  async bytes(id: Id): Promise<MediaBytes | null> {
    const asset = this.assets.get(id)
    if (!asset) return null
    try {
      const data = await readFile(this.absPath(asset))
      return { file: asset.file, mime: asset.mime, bytes: data }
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
    const payload: MediaIndexFile = { version: 1, assets: this.list(), folders: this.folderList }
    this.writing = this.writing
      .then(() => writeJsonAtomic(this.indexFile, payload))
      .catch((err: unknown) => {
        this.ctx.toast('error', `Could not save the media index: ${(err as Error).message}`)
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
      const png = await this.renderer.capture(html, THUMB_WIDTH, THUMB_HEIGHT, 180)
      const img = nativeImage.createFromBuffer(png)
      if (img.isEmpty()) return undefined
      return `data:image/jpeg;base64,${img.toJPEG(72).toString('base64')}`
    } catch {
      return undefined
    }
  }

  /** One below everything already placed, so an import sorts to the front. */
  private nextOrder(): number {
    let min = 0
    for (const asset of this.assets.values()) {
      if (typeof asset.order === 'number') min = Math.min(min, asset.order)
    }
    return min - 1
  }

  private async record(
    id: Id,
    fileName: string,
    displayName: string,
    mime: string,
    size: number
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
      createdAt: Date.now(),
      // Newest lands at the top of the shelf it was imported into, which is
      // where an operator who just added it will look for it.
      order: this.nextOrder()
    }
    if (kind === 'image') {
      const abs = join(this.dir, fileName)
      const head = await this.readHead(abs, 64 * 1024)
      const dims = head ? probeImageSize(head) : null
      if (dims && dims.width > 0 && dims.height > 0) {
        asset.width = dims.width
        asset.height = dims.height
      }
      const thumb = await this.makeThumb(abs, mime, size)
      if (thumb) asset.thumb = thumb
    }
    this.assets.set(id, asset)
    this.schedule()
    return asset
  }

  async importPaths(paths: string[]): Promise<MediaAsset[]> {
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
          out.push(existing)
          continue
        }
        const ext = cleanExt(src) || EXT_BY_MIME[mimeFor(src)] || 'bin'
        const fileName = `${id}.${ext}`
        const dest = join(this.dir, fileName)
        const tmp = `${dest}.tmp`
        await copyFile(src, tmp)
        await rename(tmp, dest)
        out.push(await this.record(id, fileName, basename(src), mimeFor(src), info.size))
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

  async importBuffer(name: string, bytes: Uint8Array, mime?: string): Promise<MediaAsset> {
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
    return this.record(id, fileName, basename(name) || fileName, resolvedMime, bytes.byteLength)
  }

  async remove(id: Id): Promise<void> {
    const asset = this.assets.get(id)
    if (!asset) return
    this.assets.delete(id)
    this.schedule()
    try {
      await unlink(this.absPath(asset))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        this.ctx.toast('warn', `Removed ${asset.name} from the library, but the file is still on disk.`)
      }
    }
  }

  disposeRenderer(): void {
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

    ctx.handle('media:list', async () => store.list())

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
        ctx.emit({ type: 'library:changed' })
        ctx.toast('success', `Imported ${imported.length} file${imported.length === 1 ? '' : 's'}.`)
      }
      return imported
    })

    ctx.handle('media:delete', async (id: Id) => {
      await store.remove(id)
      await store.flush()
      ctx.emit({ type: 'library:changed' })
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
      ctx.emit({ type: 'library:changed' })
      return value
    }

    ctx.handle('media:update', async (id: Id, patch: Partial<MediaAsset>) =>
      settled(store.update(id, patch) ?? null)
    )

    ctx.handle('media:reorder', async (ids: Id[], folderId: Id | null) => {
      store.reorder(Array.isArray(ids) ? ids : [], folderId ?? null)
      await settled(null)
    })

    ctx.handle('media:saveFolder', async (folder: Folder) => settled(store.saveFolder(folder)))

    ctx.handle('media:deleteFolder', async (id: Id) => {
      store.deleteFolder(id)
      await settled(null)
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
      importPaths: (paths) => store.importPaths(paths),
      saveFolder: (folder) => store.saveFolder(folder),
      update: (id, patch) => store.update(id, patch),
      flush: () => store.flush()
    }

    ctx.handle('media:reveal', async (id: Id) => {
      const asset = store.get(id)
      if (!asset) {
        ctx.toast('warn', 'That media file is no longer in the library.')
        return
      }
      shell.showItemInFolder(store.absPath(asset))
    })
  },

  async dispose(): Promise<void> {
    const store = current
    current = null
    if (!store) return
    store.disposeRenderer()
    await store.flush()
  }
}

export default mod
