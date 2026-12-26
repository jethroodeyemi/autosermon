/**
 * The express app behind the LAN server: pages, media, and the /api/v1 control
 * API.
 *
 * Design notes that matter on a Sunday morning:
 *  - Everything reads `ctx.settings()` per request, so toggling the API or the
 *    upload PIN takes effect without restarting the listener.
 *  - Two ways in. External integrations present the bearer token from
 *    Settings > Network. The /remote page presents a session token that only
 *    unlocks the transport-control subset, so the real API token never has to
 *    be embedded in a web page. A session is handed out only for the remote
 *    PIN the operator set, and ends when that PIN changes or the server
 *    restarts: the remote clears and blacks out the screens, and it used to be
 *    open to anyone on the church wi-fi who typed the address.
 *  - Nothing here returns a filesystem path, a settings blob or a secret.
 */
import { tr, trn } from '../../../shared/i18n'
import { inBytes } from '../../../shared/units'
import { shownRef } from '../../../shared/book-name'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID, timingSafeEqual, type Hash } from 'node:crypto'
import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from 'express'
import type { ServiceContext } from '../../context'
import { renameWhenFree } from '../../rename'
import type { LibrarySnapshot } from '../../../shared/ipc'
import type {
  AppTimerState,
  Id,
  Macro,
  MediaTransport,
  Message,
  ProgramContent,
  ProgramState,
  ServiceItem,
  Settings,
  Slide,
  TimerState,
  VerseRef
} from '../../../shared/types'
import { messageFields, messageValuesFrom, missingFields } from '../../../shared/messages'
import { timerNamed } from '../../../shared/timers'
import { QR_TEXT_MAX, qrSvg } from '../../../shared/qr'
import { browsableMedia } from '../../../shared/media'
import { quickSearchMode } from '../../../shared/bible-search'
import { LAN_LICENSED_PER_REQUEST, VerseBudget } from '../bible/licensed'
import type { SocketHub } from './sockets'
import type { StepResult } from './step'
import type { StagedUpload } from './uploads'
import {
  displayPage,
  errorPage,
  landingPage,
  mediaPage,
  messagesPage,
  noticePage,
  pinPage,
  remotePage,
  type PhoneMessage
} from './pages'

/* --------------------------------------------------------------- limits */

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024
const MAX_UPLOAD_FILES = 12
/** The most a multipart part's header block may take, name and type included. */
const MAX_PART_HEADER_BYTES = 16 * 1024
const API_RATE_PER_SEC = 20
const API_BURST = 40
/** PIN tries: five, then one more every twelve seconds, so four digits cannot be walked. */
const PIN_TRIES_PER_SEC = 1 / 12
const PIN_TRIES_BURST = 5
const SNAPSHOT_TTL_MS = 750
/** Uploads that land within this long of each other are announced in one toast. */
const RECEIVED_TOAST_MS = 1000

const MEDIA_EXT: Record<string, 'image' | 'video' | 'audio'> = {
  '.jpg': 'image', '.jpeg': 'image', '.png': 'image', '.gif': 'image', '.webp': 'image',
  '.avif': 'image', '.bmp': 'image', '.svg': 'image', '.heic': 'image',
  '.mp4': 'video', '.mov': 'video', '.m4v': 'video', '.webm': 'video', '.mkv': 'video', '.avi': 'video',
  '.mp3': 'audio', '.wav': 'audio', '.m4a': 'audio', '.aac': 'audio', '.ogg': 'audio', '.flac': 'audio'
}

/**
 * The slice of the app the server drives. `index.ts` builds this from
 * `ctx.services` plus renderer fallbacks, so routes never poke at other
 * services directly.
 */
export interface Controls {
  programState: () => ProgramState | null
  timerState: () => TimerState | null
  /**
   * Puts something on the screens. `actions` is for a slide being sent live
   * (the API's /output/slide), so its actions run; a sync peer mirroring
   * another desk passes nothing, because they already ran there.
   */
  show: (content: ProgramContent, opts?: { actions?: boolean }) => Promise<void>
  clear: () => Promise<void>
  /** The media layer beneath the slide, and each layer cleared on its own. */
  showMedia: (media: unknown) => Promise<void>
  clearMedia: () => Promise<void>
  clearSlide: () => Promise<void>
  /** The media controls on the media layer's video: how a sync follower pauses and seeks with the other desk. */
  mediaTransport: (command: MediaTransport) => Promise<void>
  /** How long a video in this desk's media runs, in seconds, when that is known. */
  mediaLength: (assetId: Id) => number | undefined
  /** The props layer: one by id from the library (false when there is no such prop), or all of it. */
  showProp: (id: Id) => Promise<boolean>
  hideProp: (id: Id) => Promise<void>
  clearProps: () => Promise<void>
  /** The whole props layer, as another desk has it. */
  setProps: (props: unknown) => Promise<void>
  /** The whole messages layer, the same way. */
  setMessages: (messages: unknown) => Promise<void>
  /** The library's messages, for the API and the phone page. */
  messages: () => Message[]
  /**
   * Puts a message up by id with these values for its fill-ins, and keeps
   * them as the ones typed last. False when there is no such message.
   */
  showMessage: (id: Id, values: Record<string, string>) => Promise<boolean>
  hideMessage: (id: Id) => Promise<void>
  clearMessages: () => Promise<void>
  /** The stage message, as another desk has it; null takes it down. */
  setStageMessage: (text: string | null) => Promise<void>
  blackout: (on: boolean) => Promise<void>
  /** Next and Previous as the desk does them: slides, into the open playlist, and verses (step.ts). */
  step: (delta: number) => Promise<StepResult>
  timerStart: (seconds?: number) => Promise<void>
  timerPause: () => Promise<void>
  timerReset: (seconds?: number) => Promise<void>
  /** Becomes the one clock of a desk from before there were several timers (sync). */
  timerAdopt: (state: TimerState) => Promise<void>
  timerSession: (sessionId: Id) => Promise<void>
  /** Where each timer stands. */
  timers: () => AppTimerState[]
  timersRun: (op: 'start' | 'pause' | 'reset', id: Id) => Promise<void>
  /** Becomes the clocks another desk is running (sync). */
  timersAdopt: (states: unknown, origin: string, follow: boolean) => Promise<void>
  /** The library's macros, for the API. */
  macros: () => Macro[]
  /** Runs a macro as a click on its tile does: the number of actions run, or null when there is no such macro. */
  triggerMacro: (id: Id) => Promise<number | null>
}

export interface HttpDeps {
  ctx: ServiceContext
  version: string
  hub: SocketHub
  controls: Controls
  /** Non-internal IPv4 addresses we are reachable on. */
  addresses: () => string[]
  port: () => number
  /**
   * Live /remote sessions: token → the remote PIN it was issued for, and when.
   * A session whose PIN is no longer the one in settings is no session, nor
   * is one older than its cookie.
   */
  remoteSessions: Sessions
  /** Live PIN sessions for the media upload page, the same way. */
  mediaSessions: Sessions
  /** Verse-number / translation-name flags the display page honours. */
  displayConfig: () => Record<string, unknown>
  /** Hand freshly uploaded files, staged in the media folder and hashed, to the media library. */
  registerMedia: (files: StagedUpload[]) => Promise<number>
  /** A large video's playback copy (relative to the media folder), which the browser plays as the screens do; absent or null, the file. */
  playbackFile?: (asset: import('../../../shared/types').MediaAsset) => string | null
  log: (message: string) => void
}

/* ------------------------------------------------------------- helpers */

const json = (res: Response, code: number, body: unknown): void => {
  res.status(code).type('application/json').send(JSON.stringify(body))
}

const fail = (res: Response, code: number, error: string): void => json(res, code, { ok: false, error })

const guard =
  (fn: (req: Request, res: Response) => Promise<void> | void): RequestHandler =>
  (req, res, next): void => {
    try {
      const out = fn(req, res)
      if (out instanceof Promise) out.catch(next)
    } catch (err) {
      next(err)
    }
  }

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.length ? value : undefined)

const body = (req: Request): Record<string, unknown> =>
  typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : {}

const query = (req: Request, key: string): string | undefined => {
  const value = (req.query as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : undefined
}

/**
 * How many a caller asked for: a whole number from 1 to `max`, else `fallback`.
 * Zero, a negative number or text is the default, not a slice from the other end.
 */
export const countOf = (raw: string | undefined, fallback: number, max: number): number => {
  const n = Math.trunc(Number(raw))
  return Number.isFinite(n) && n >= 1 ? Math.min(max, n) : fallback
}

export const safeEqual = (a: string, b: string): boolean => {
  if (!a || !b || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

/** How long a phone stays signed in: the life of the cookie it was given. */
export const SESSION_MS = 12 * 60 * 60 * 1000

/** A phone's sign-in: the PIN it was given for, and when. */
export interface Session {
  pin: string
  at: number
}

/** Live sign-ins by token. */
export type Sessions = Map<string, Session>

/** Whether this session is still live, forgetting it once its time is up. */
const sessionLive = (sessions: Sessions, token: string, now: number): Session | null => {
  const session = sessions.get(token)
  if (!session) return null
  if (now - session.at >= SESSION_MS) {
    sessions.delete(token)
    return null
  }
  return session
}

/** Signs a phone in for `pin`, and forgets the sign-ins whose time is up. */
const openSession = (sessions: Sessions, pin: string, now = Date.now()): string => {
  for (const token of [...sessions.keys()]) sessionLive(sessions, token, now)
  const token = randomUUID()
  sessions.set(token, { pin, at: now })
  return token
}

/**
 * Whether a /remote session token is live: issued for the remote PIN that is
 * set now, and not older than its cookie. Shared with the /ws hub, which gives
 * a signed-in phone the transcript as well.
 */
export const remoteSessionValid = (
  sessions: Sessions,
  token: string | undefined,
  settings: Settings,
  now = Date.now()
): boolean => {
  const pin = settings.network.remote?.pin?.trim() ?? ''
  if (!pin || !token) return false
  const session = sessionLive(sessions, token, now)
  return session !== null && safeEqual(session.pin, pin)
}

/** Whether an upload-page token is live: issued for the upload PIN that is set now (none set: nothing to hold). */
export const mediaSessionValid = (
  sessions: Sessions,
  token: string | undefined,
  settings: Settings,
  now = Date.now()
): boolean => {
  const pin = settings.network.remoteMedia?.pin?.trim() ?? ''
  if (!pin) return true
  if (!token) return false
  const session = sessionLive(sessions, token, now)
  return session !== null && safeEqual(session.pin, pin)
}

/**
 * The host part of an address, without port or IPv6 mapping.
 *
 * Node reports a v4 caller over a dual-stack socket as ::ffff:127.0.0.1, and
 * peers are configured as "host:port", so both sides need flattening before
 * they can be compared at all.
 */
export const hostOf = (value: unknown): string => {
  if (typeof value !== 'string') return ''
  let host = value.trim().toLowerCase()
  if (!host) return ''
  // A v4 caller as a dual-stack socket reports it, before a URL parse turns it into hex.
  const mapped = /^\[?::ffff:(\d{1,3}(?:\.\d{1,3}){3})\]?(?::\d+)?$/.exec(host)
  if (mapped) return mapped[1]
  // A bare IPv6 address has colons of its own and no port to take off; written so a URL can read it, it is one.
  if (!host.startsWith('[') && !/^[a-z]+:\/\//.test(host) && host.split(':').length > 2) host = `[${host}]`
  const withScheme = /^[a-z]+:\/\//.test(host) ? host : `x://${host}`
  try {
    host = new URL(withScheme).hostname
  } catch {
    host = host.replace(/:\d+$/, '')
  }
  host = host.replace(/^\[|\]$/g, '')
  if (host.startsWith('::ffff:')) host = host.slice(7)
  if (host === '::1') host = '127.0.0.1'
  return host
}

/** Whether an address is a machine the operator listed as a peer (an entry that is not text lists nobody). */
export const isListedPeer = (address: string, peers: unknown): boolean => {
  const caller = hostOf(address)
  if (!caller || !Array.isArray(peers)) return false
  return peers.some((peer) => {
    const host = hostOf(peer)
    return host !== '' && host === caller
  })
}

/** The cookies on a request, from its Cookie header. */
export const cookieJar = (header: string | undefined): Record<string, string> => {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 1) continue
    try {
      out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim())
    } catch {
      // A malformed cookie is no cookie.
    }
  }
  return out
}

const cookies = (req: Request): Record<string, string> => cookieJar(req.headers.cookie)

/** Slide order honouring the item's arrangement. */
export const orderedSlides = (item: ServiceItem): Slide[] => {
  if (!item.arrangement || item.arrangement.length === 0) return item.slides
  const byId = new Map(item.slides.map((s) => [s.id, s]))
  const out: Slide[] = []
  for (const id of item.arrangement) {
    const slide = byId.get(id)
    if (slide) out.push(slide)
  }
  return out.length ? out : item.slides
}

export const formatRef = (ref: VerseRef): string => {
  const base = `${ref.book} ${ref.chapter}:${ref.verse}`
  if (ref.endChapter && ref.endChapter !== ref.chapter) return `${base}-${ref.endChapter}:${ref.endVerse ?? 1}`
  if (ref.endVerse && ref.endVerse !== ref.verse) return `${base}-${ref.endVerse}`
  return base
}

/* -------------------------------------------------------- rate limiter */

class TokenBucket {
  private readonly buckets = new Map<string, { tokens: number; at: number }>()

  constructor(
    private readonly rate: number,
    private readonly burst: number
  ) {}

  take(key: string): boolean {
    const now = Date.now()
    const bucket = this.buckets.get(key) ?? { tokens: this.burst, at: now }
    bucket.tokens = Math.min(this.burst, bucket.tokens + ((now - bucket.at) / 1000) * this.rate)
    bucket.at = now
    if (this.buckets.size > 512) this.prune(now)
    if (bucket.tokens < 1) {
      this.buckets.set(key, bucket)
      return false
    }
    bucket.tokens -= 1
    this.buckets.set(key, bucket)
    return true
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) if (now - bucket.at > 60_000) this.buckets.delete(key)
  }
}

/* ------------------------------------------------------ multipart parse */

interface UploadedFile {
  field: string
  filename: string
  mime: string
  tempPath: string
  size: number
  /** SHA-256 of the bytes written, in hex, so the library need not read them again. */
  sha256: string
}

interface MultipartResult {
  fields: Record<string, string>
  files: UploadedFile[]
}

const sanitizeName = (raw: string): string => {
  const base = path.basename(String(raw).replace(/\\/g, '/'))
  const cleaned = base
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '')
    .replace(/^\.+/, '')
    .trim()
  return cleaned.slice(0, 120) || 'upload'
}

const writeAsync = (stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> =>
  new Promise((resolve, reject) => {
    stream.write(chunk, (err) => (err ? reject(err) : resolve()))
  })

const endAsync = (stream: NodeJS.WritableStream): Promise<void> =>
  new Promise((resolve) => {
    stream.end(() => resolve())
  })

/**
 * Streaming multipart/form-data reader. File parts go straight to disk so a
 * 400MB video never sits in the heap; the whole request is capped.
 */
const parseMultipart = async (
  req: Request,
  opts: { dir: string; maxBytes: number; maxFiles: number }
): Promise<MultipartResult> => {
  const type = req.headers['content-type'] ?? ''
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(type)
  const boundary = match?.[1] ?? match?.[2]
  if (!boundary) throw Object.assign(new Error(tr('missing multipart boundary')), { status: 400 })

  const sep = Buffer.from(`\r\n--${boundary.trim()}`)
  const result: MultipartResult = { fields: {}, files: [] }
  // Annotated: Buffer.concat widens the backing store to ArrayBufferLike.
  let buf: Buffer = Buffer.from('\r\n')
  let state: 'seek' | 'headers' | 'body' | 'done' = 'seek'
  let total = 0

  let sink: NodeJS.WritableStream | null = null
  let current: UploadedFile | null = null
  let hasher: Hash | null = null
  let fieldName = ''
  let fieldValue: Buffer[] = []

  const finishPart = async (): Promise<void> => {
    if (current && sink) {
      await endAsync(sink)
      current.sha256 = hasher?.digest('hex') ?? ''
      result.files.push(current)
    } else if (fieldName) {
      result.fields[fieldName] = Buffer.concat(fieldValue).toString('utf8').slice(0, 4096)
    }
    sink = null
    current = null
    hasher = null
    fieldName = ''
    fieldValue = []
  }

  const cleanup = async (): Promise<void> => {
    if (sink) await endAsync(sink)
    const stale = current ? [current.tempPath] : []
    for (const file of stale) await rm(file, { force: true }).catch(() => undefined)
  }

  try {
    for await (const raw of req) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw))
      total += chunk.length
      if (total > opts.maxBytes) throw Object.assign(new Error(tr('upload too large')), { status: 413 })
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk

      let progress = true
      while (progress && state !== 'done') {
        progress = false
        if (state === 'seek') {
          const idx = buf.indexOf(sep)
          if (idx === -1) {
            if (buf.length > sep.length) buf = buf.subarray(buf.length - sep.length + 1)
            break
          }
          const after = idx + sep.length
          if (buf.length < after + 2) break
          const tail = buf.subarray(after, after + 2).toString('latin1')
          if (tail === '--') {
            state = 'done'
            buf = Buffer.alloc(0)
            break
          }
          buf = buf.subarray(after + (tail === '\r\n' ? 2 : 0))
          state = 'headers'
          progress = true
        } else if (state === 'headers') {
          const end = buf.indexOf('\r\n\r\n')
          if (end === -1) {
            // A part's headers are a line or two; never let a request make them an endless buffer.
            if (buf.length > MAX_PART_HEADER_BYTES) {
              throw Object.assign(new Error(tr('part headers too large')), { status: 431 })
            }
            break
          }
          if (end > MAX_PART_HEADER_BYTES) {
            throw Object.assign(new Error(tr('part headers too large')), { status: 431 })
          }
          const head = buf.subarray(0, end).toString('utf8')
          buf = buf.subarray(end + 4)
          const disp = /content-disposition:[^\r\n]*/i.exec(head)?.[0] ?? ''
          const name = /name="([^"]*)"/i.exec(disp)?.[1] ?? ''
          const filename = /filename="([^"]*)"/i.exec(disp)?.[1]
          const mime = /content-type:\s*([^\r\n;]+)/i.exec(head)?.[1]?.trim() ?? 'application/octet-stream'
          if (typeof filename === 'string' && filename.length > 0) {
            if (result.files.length >= opts.maxFiles) {
              throw Object.assign(new Error(tr('too many files in one upload')), { status: 413 })
            }
            const clean = sanitizeName(filename)
            const tempPath = path.join(opts.dir, `.upload-${randomUUID()}.part`)
            current = { field: name, filename: clean, mime, tempPath, size: 0, sha256: '' }
            sink = createWriteStream(tempPath)
            hasher = createHash('sha256')
          } else {
            fieldName = name || 'field'
          }
          state = 'body'
          progress = true
        } else if (state === 'body') {
          const idx = buf.indexOf(sep)
          if (idx === -1) {
            const keep = sep.length - 1
            if (buf.length > keep) {
              const slab = buf.subarray(0, buf.length - keep)
              buf = buf.subarray(buf.length - keep)
              if (current && sink) {
                current.size += slab.length
                hasher?.update(slab)
                await writeAsync(sink, slab)
              } else if (fieldValue.length < 64) {
                fieldValue.push(slab)
              }
            }
            break
          }
          const slab = buf.subarray(0, idx)
          if (current && sink) {
            current.size += slab.length
            hasher?.update(slab)
            await writeAsync(sink, slab)
          } else {
            fieldValue.push(slab)
          }
          buf = buf.subarray(idx)
          await finishPart()
          state = 'seek'
          progress = true
        }
      }
    }
    if (state !== 'done') throw Object.assign(new Error(tr('upload ended early')), { status: 400 })
    return result
  } catch (err) {
    await cleanup()
    for (const file of result.files) await rm(file.tempPath, { force: true }).catch(() => undefined)
    throw err
  }
}

/* ------------------------------------------------------------- the app */

export const createHttpApp = (deps: HttpDeps): Express => {
  const { ctx, controls, hub } = deps
  const app = express()
  const limiter = new TokenBucket(API_RATE_PER_SEC, API_BURST)

  app.disable('x-powered-by')
  app.set('etag', false)

  /* --- snapshot cache: the library is read on nearly every page hit --- */
  let cached: { at: number; value: LibrarySnapshot } | null = null
  const snapshot = async (): Promise<LibrarySnapshot | null> => {
    if (cached && Date.now() - cached.at < SNAPSHOT_TTL_MS) return cached.value
    const library = ctx.services.library
    if (!library) return null
    try {
      const value = await library.snapshot()
      cached = { at: Date.now(), value }
      return value
    } catch (err) {
      deps.log(`library snapshot failed: ${String(err)}`)
      return null
    }
  }

  /*
   * The upload page sends each file as a request of its own, all at once, so
   * twelve photos from one phone were twelve toasts. Files that land close
   * together are counted and announced once.
   */
  let received = 0
  let receivedTimer: NodeJS.Timeout | null = null
  const announceReceived = (count: number): void => {
    received += count
    if (receivedTimer) clearTimeout(receivedTimer)
    receivedTimer = setTimeout(() => {
      ctx.toast('success', trn(received, 'Received {n} file over the network.', 'Received {n} files over the network.'))
      received = 0
      receivedTimer = null
    }, RECEIVED_TOAST_MS)
    receivedTimer.unref?.()
  }

  const allowedOrigins = (): Set<string> => {
    const out = new Set<string>()
    const port = deps.port()
    for (const host of ['localhost', '127.0.0.1', ...deps.addresses()]) {
      out.add(`http://${host}:${port}`)
      out.add(`https://${host}:${port}`)
    }
    return out
  }

  /* --- security headers + LAN-only CORS --- */
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    /*
     * `same-origin`, not `no-referrer`.
     *
     * Under `no-referrer` Chromium sends `Origin: null` on a form navigation,
     * so the origin check below rejected our own PIN form and a volunteer
     * typing the upload code got a JSON error instead of the uploader. The
     * referrer still never leaves this origin, which is all the policy was
     * ever here to do.
     */
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; " +
        "font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'"
    )
    const origin = req.headers.origin
    if (origin) {
      const host = req.headers.host ? `http://${req.headers.host}` : ''
      if (!allowedOrigins().has(origin) && origin !== host) {
        json(res, 403, { ok: false, error: 'origin not allowed' })
        return
      }
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Credentials', 'true')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-AutoSermon-Remote')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      res.setHeader('Access-Control-Max-Age', '600')
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end()
      return
    }
    next()
  })

  /* ------------------------------------------------------------ pages */

  app.get('/healthz', (_req, res) => {
    json(res, 200, {
      ok: true,
      version: deps.version,
      app: 'AutoSermon',
      name: ctx.settings().account.deviceName
    })
  })

  /**
   * Whether this computer's plan includes the web display, and the switch is on.
   *
   * The server that answers /display is the same one Network, the live header's
   * remote link and the media window start, so a plan or a switch
   * check made only in the renderer (the old Web display switch) answered
   * /display on every plan, whenever the server happened to be running for
   * something else entirely. Both checks now live at the route: the page is
   * refused at load; one already open keeps its connection, since a gate may
   * refuse to start something but never cuts off what is on screen.
   */
  const displayGate = (): { allowed: boolean; message: string } => {
    const verdict = ctx.services.account?.gate('webOutput')
    if (verdict && !verdict.allowed) return { allowed: false, message: verdict.message }
    if (!ctx.settings().display.web.enabled) return { allowed: false, message: tr('The web display is off.') }
    return { allowed: true, message: '' }
  }

  const remotePinSet = (): boolean => ctx.settings().network.remote.pin.trim().length > 0

  app.get('/', (_req, res) => {
    const s = ctx.settings()
    const display = displayGate()
    res.type('html').send(
      landingPage({
        version: deps.version,
        deviceName: s.account.deviceName,
        addresses: deps.addresses(),
        port: deps.port(),
        display: display.allowed,
        displayNote: display.message,
        remote: remotePinSet(),
        remoteMedia: s.network.remoteMedia.enabled,
        apiEnabled: s.network.api.enabled
      })
    )
  })

  app.get('/display', (_req, res) => {
    const gate = displayGate()
    if (!gate.allowed) {
      res.status(403).type('html').send(noticePage(tr('Web display'), gate.message))
      return
    }
    res.type('html').send(displayPage({ version: deps.version, display: deps.displayConfig() }))
  })

  /*
   * A QR code layer's picture, for the web display: the page has no encoder of
   * its own, and this is the same code the app's screens draw (shared/qr.ts).
   * Behind the display's own gate, as the page that asks for it is.
   */
  app.get('/qr.svg', (req, res) => {
    if (!displayGate().allowed) {
      res.status(403).end()
      return
    }
    const one = (v: unknown): string => (typeof v === 'string' ? v : '')
    const color = /^[#\w(),.%\s-]{1,40}$/.test(one(req.query.c)) ? one(req.query.c) : '#000000'
    const bg = one(req.query.b)
    const background = bg && /^[#\w(),.%\s-]{1,40}$/.test(bg) ? bg : null
    const margin = Math.max(0, Math.min(8, Number.parseInt(one(req.query.m), 10) || 0))
    const svg = qrSvg(one(req.query.t).slice(0, QR_TEXT_MAX), color, background, margin)
    res.set('Cache-Control', 'public, max-age=3600').type('image/svg+xml').send(svg || '<svg xmlns="http://www.w3.org/2000/svg"/>')
  })

  /* ----------------------------------------------------------- remote */

  const pinTries = new TokenBucket(PIN_TRIES_PER_SEC, PIN_TRIES_BURST)
  /** Whether this caller may try another PIN, per page, so one cannot lock out the other. */
  const mayTryPin = (req: Request, page: string): boolean =>
    pinTries.take(`${page}:${req.ip ?? req.socket.remoteAddress ?? 'unknown'}`)

  /*
   * Two pages open with the remote PIN: the remote itself and the messages
   * page. One PIN, so one session and one allowance of tries between them —
   * a wrong guess on either page counts against both, or the second page
   * would double what anyone could try against the one PIN.
   */
  const REMOTE_PIN_PAGES = {
    '/remote': { title: tr('Remote control'), action: '/remote/pin' },
    '/messages': { title: tr('Messages'), action: '/messages/pin' }
  } as const
  type RemotePinPage = keyof typeof REMOTE_PIN_PAGES

  const remoteLocked = (page: RemotePinPage): string =>
    noticePage(
      REMOTE_PIN_PAGES[page].title,
      tr('Set a remote PIN in Settings → Network on {computer}.', { computer: ctx.settings().account.deviceName })
    )

  const remotePin = (page: RemotePinPage, error?: string): string => pinPage({ ...REMOTE_PIN_PAGES[page], error })

  /** The session a phone holds for the remote PIN, or null (and the answer sent) when it holds none. */
  const remoteSessionFor = (req: Request, res: Response, page: RemotePinPage): string | null => {
    if (!remotePinSet()) {
      res.status(403).type('html').send(remoteLocked(page))
      return null
    }
    const token = cookies(req)['as_remote']
    if (!token || !remoteSessionValid(deps.remoteSessions, token, ctx.settings())) {
      res.type('html').send(remotePin(page))
      return null
    }
    return token
  }

  const unlockWithRemotePin =
    (page: RemotePinPage): RequestHandler =>
    (req, res) => {
      const pin = ctx.settings().network.remote.pin.trim()
      if (!pin) {
        res.status(403).type('html').send(remoteLocked(page))
        return
      }
      if (!mayTryPin(req, 'remote')) {
        res.status(429).type('html').send(remotePin(page, tr('Too many tries. Wait a minute, then try again.')))
        return
      }
      const given = String(body(req).pin ?? '').trim()
      if (!safeEqual(given, pin)) {
        res.status(401).type('html').send(remotePin(page, tr('Incorrect PIN. Try again.')))
        return
      }
      const token = openSession(deps.remoteSessions, pin)
      res.setHeader('Set-Cookie', `as_remote=${token}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; SameSite=Strict`)
      res.redirect(303, page)
    }

  app.get('/remote', (req, res) => {
    const token = remoteSessionFor(req, res, '/remote')
    if (!token) return
    res.type('html').send(remotePage({ version: deps.version, token, deviceName: ctx.settings().account.deviceName }))
  })

  app.post('/remote/pin', express.urlencoded({ extended: false, limit: '4kb' }), unlockWithRemotePin('/remote'))

  /* --------------------------------------------------------- messages */

  /** A message as the API and the phone page list it: what to type for it, and whether it is up. */
  const listedMessage = (message: Message, up: readonly { id: Id }[]): PhoneMessage => ({
    id: message.id,
    name: message.name,
    text: message.text,
    fields: messageFields(message.text),
    up: up.some((m) => m.id === message.id)
  })

  /** The messages a caller may see: every one with the API token, the phone page's with a remote session. */
  const messagesFor = (phoneOnly: boolean): Message[] =>
    controls.messages().filter((m) => !phoneOnly || m.phonePage === true)

  /*
   * The phone page: ProPresenter's web notifications, for the nursery or the
   * welcome desk. Behind the remote PIN, and listing only the messages the
   * operator marked for it.
   */
  app.get('/messages', (req, res) => {
    const token = remoteSessionFor(req, res, '/messages')
    if (!token) return
    const up = controls.programState()?.messages ?? []
    res.type('html').send(
      messagesPage({
        version: deps.version,
        token,
        deviceName: ctx.settings().account.deviceName,
        messages: messagesFor(true).map((m) => listedMessage(m, up))
      })
    )
  })

  app.post('/messages/pin', express.urlencoded({ extended: false, limit: '4kb' }), unlockWithRemotePin('/messages'))

  /* ------------------------------------------------------------ media */

  /** Whether this caller has the upload page open: no PIN set, or a sign-in for the PIN that is set now. */
  const mediaUnlocked = (req: Request): boolean =>
    mediaSessionValid(deps.mediaSessions, cookies(req)['as_media'], ctx.settings())

  app.get('/media', (req, res) => {
    const s = ctx.settings()
    if (!s.network.remoteMedia.enabled) {
      res.status(404).type('html').send(errorPage(404, tr('Media upload is turned off. Turn on Upload page in Settings → Network.')))
      return
    }
    if (!mediaUnlocked(req)) {
      res.type('html').send(pinPage({ title: tr('Upload media'), action: '/media/pin' }))
      return
    }
    res.type('html').send(
      mediaPage({
        version: deps.version,
        maxBytes: MAX_UPLOAD_BYTES,
        accept: tr('Photos, videos and audio'),
        deviceName: ctx.settings().account.deviceName
      })
    )
  })

  app.post('/media/pin', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
    const s = ctx.settings()
    if (!s.network.remoteMedia.enabled) {
      res.status(404).type('html').send(errorPage(404, tr('Media upload is turned off.')))
      return
    }
    const pin = s.network.remoteMedia.pin.trim()
    if (pin && !mayTryPin(req, 'media')) {
      res
        .status(429)
        .type('html')
        .send(pinPage({ title: tr('Upload media'), action: '/media/pin', error: tr('Too many tries. Wait a minute, then try again.') }))
      return
    }
    const given = String(body(req).pin ?? '').trim()
    if (!pin || safeEqual(given, pin)) {
      const token = openSession(deps.mediaSessions, pin)
      res.setHeader('Set-Cookie', `as_media=${token}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; SameSite=Strict`)
      res.redirect(303, '/media')
      return
    }
    res.status(401).type('html').send(pinPage({ title: tr('Upload media'), action: '/media/pin', error: tr('Incorrect PIN. Try again.') }))
  })

  app.post(
    '/media/upload',
    guard(async (req, res) => {
      const s = ctx.settings()
      if (!s.network.remoteMedia.enabled) return fail(res, 404, tr('remote media upload is disabled'))
      if (!mediaUnlocked(req)) return fail(res, 401, 'pin required')
      const declared = Number(req.headers['content-length'] ?? 0)
      if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
        return fail(res, 413, tr('larger than {size}', { size: inBytes(Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)), 2) }))
      }

      await mkdir(ctx.paths.media, { recursive: true })
      let parsed: MultipartResult
      try {
        parsed = await parseMultipart(req, {
          dir: ctx.paths.media,
          maxBytes: MAX_UPLOAD_BYTES,
          maxFiles: MAX_UPLOAD_FILES
        })
      } catch (err) {
        const status = typeof (err as { status?: number }).status === 'number' ? (err as { status: number }).status : 400
        return fail(res, status, err instanceof Error ? err.message : tr('upload failed'))
      }
      if (parsed.files.length === 0) return fail(res, 400, tr('no file in the request'))

      const accepted: StagedUpload[] = []
      const rejected: string[] = []
      for (const file of parsed.files) {
        const ext = path.extname(file.filename).toLowerCase()
        if (!MEDIA_EXT[ext]) {
          rejected.push(file.filename)
          await rm(file.tempPath, { force: true }).catch(() => undefined)
          continue
        }
        try {
          accepted.push({ path: await moveUnique(ctx.paths.media, file.tempPath, file.filename), sha256: file.sha256 })
        } catch (err) {
          deps.log(`upload rename failed: ${String(err)}`)
          rejected.push(file.filename)
          await rm(file.tempPath, { force: true }).catch(() => undefined)
        }
      }
      if (accepted.length === 0) {
        return fail(res, 415, rejected.length ? tr('unsupported file type') : tr('nothing accepted'))
      }
      let added: number
      try {
        added = await deps.registerMedia(accepted)
      } finally {
        releaseStaged(accepted.map((file) => file.path))
      }
      cached = null
      announceReceived(accepted.length)
      json(res, 200, {
        ok: true,
        added,
        files: accepted.map((file) => path.basename(file.path)),
        rejected
      })
    })
  )

  /** Media bytes for the browser display. Never escapes the media root. */
  app.get(
    '/asset/:id',
    guard(async (req, res) => {
      // One file by id, from the store itself: a library snapshot sorts every asset to find it.
      const media = ctx.services.media
      if (!media) return fail(res, 503, 'library not ready')
      const id = req.params.id
      const asset = typeof id === 'string' ? media.get(id) : undefined
      if (!asset) return fail(res, 404, 'not found')
      const root = path.resolve(ctx.paths.media)
      // A large video's playback copy, as the app's own screens play: a phone or a browser decodes it as easily.
      const full = path.resolve(root, deps.playbackFile?.(asset) ?? asset.file)
      if (full !== root && !full.startsWith(root + path.sep)) return fail(res, 403, 'forbidden')
      try {
        await stat(full)
      } catch {
        return fail(res, 404, 'file missing')
      }
      res.setHeader('Cache-Control', 'public, max-age=300')
      /*
       * An uploaded picture is served from the same origin as the pages, and an
       * SVG may carry script. Opened on its own it would run with the pages'
       * reach; sandboxed it is a picture and nothing more. As an <img> or a
       * background it was never able to run, so the screens are unaffected.
       */
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
      /*
       * Relative to the media root, so only the path inside it is checked for
       * dotfiles. Given the whole path, send refused every file on Linux, whose
       * profile lives under ~/.config.
       */
      res.sendFile(path.relative(root, full), { root, dotfiles: 'deny' }, (err) => {
        if (err && !res.headersSent) fail(res, 404, 'not found')
      })
    })
  )

  /* -------------------------------------------------------------- api */

  const api = express.Router()
  const isSyncPeer = (req: Request, s: Settings): boolean =>
    isListedPeer(req.ip ?? req.socket.remoteAddress ?? '', s.network.syncPeers)

  /*
   * What a remote session may reach: what the two phone pages do, and no more.
   *
   * The remote page starts, pauses and resets the clock, steps Next and
   * Previous, clears and blacks out; the messages page lists, shows and hides
   * the messages marked for it (`phoneOnly` below). Anything else a PIN could
   * be turned into (a slide, a verse, any line of text, a background, a
   * session of the order of service) stays with the token.
   */
  const REMOTE_PATHS = /^\/(?:timer\/(?:start|pause|reset)|output\/(?:clear|blackout|next|previous)|messages(?:\/(?:show|hide))?)$/

  /** Whether this request came in on a remote session rather than the API token. */
  const phoneOnly = (res: Response): boolean => res.locals.remoteSession === true

  api.use((req, res, next) => {
    if (!limiter.take(req.ip ?? req.socket.remoteAddress ?? 'unknown')) {
      res.setHeader('Retry-After', '1')
      json(res, 429, { ok: false, error: tr('Too many requests. Try again in a moment.') })
      return
    }
    const s = ctx.settings()
    const header = req.headers.authorization ?? ''
    const bearer = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() ?? ''
    if (s.network.api.enabled && s.network.api.token && bearer && safeEqual(bearer, s.network.api.token)) {
      next()
      return
    }
    const remote = String(req.headers['x-autosermon-remote'] ?? '')
    if (remote && remoteSessionValid(deps.remoteSessions, remote, s) && REMOTE_PATHS.test(req.path)) {
      res.locals.remoteSession = true
      next()
      return
    }
    /*
     * A machine the operator listed as a sync peer may read the running order.
     *
     * "Schedules -> From network" scans the LAN and fetches
     * /api/v1/schedule from the chosen computer, with no credential it could
     * possibly have — so on a default install the feature answered 404 and
     * could never work. The peer list is the operator saying which machines in
     * this building are partners, so it is the credential: a listed address
     * may GET the schedule, and nothing else. Everything that can drive the
     * program still needs the API token.
     */
    if (req.method === 'GET' && req.path === '/schedule' && isSyncPeer(req, s)) {
      next()
      return
    }

    if (!s.network.api.enabled && !remote) {
      json(res, 404, { ok: false, error: 'control API is disabled' })
      return
    }
    res.setHeader('WWW-Authenticate', 'Bearer realm="AutoSermon"')
    json(res, 401, { ok: false, error: 'unauthorized' })
  })

  /*
   * The body is read only for a caller the checks above let through, so a
   * request with no credential costs a refusal, not a parse of up to 256 kB,
   * and a malformed body is told nothing before the caller is known.
   */
  api.use(express.json({ limit: '256kb' }))

  const contentSummary = (state: ProgramState | null): Record<string, unknown> | null => {
    const content = state?.content
    if (!content) return null
    if (content.type === 'slide') {
      return {
        type: 'slide',
        itemId: content.itemId,
        slideIndex: content.slideIndex,
        title: content.slide?.title ?? null,
        group: content.slide?.group ?? null
      }
    }
    if (content.type === 'scripture') {
      return { type: 'scripture', ref: shownRef(content.ref, content.verses), translation: content.translation, verses: content.verses.length }
    }
    if (content.type === 'note') return { type: 'note', text: content.note.text, kind: content.note.type }
    return { type: 'message', text: content.text }
  }

  api.get('/status', (_req, res) => {
    const s = ctx.settings()
    const program = controls.programState()
    const timer = controls.timerState()
    const transcription = ctx.services.transcription?.status() ?? null
    json(res, 200, {
      ok: true,
      app: 'AutoSermon',
      version: deps.version,
      device: s.account.deviceName,
      clients: hub.clientCount(),
      output: program
        ? {
            live: program.live,
            blackout: program.blackout,
            displayId: program.displayId,
            content: contentSummary(program),
            /*
             * The media layer, so an API consumer polling during a
             * "background up, no slide" moment is not told the output is
             * empty. It is the most visible thing on the screen.
             */
            media: program?.media
              ? { type: program.media.type, assetId: program.media.assetId ?? null }
              : null,
            // The props and messages layers, bottom to top, the way the screens stack them.
            props: (program.props ?? []).map((p) => ({ id: p.id, name: p.name })),
            messages: (program.messages ?? []).map((m) => ({ id: m.id, name: m.name, until: m.until }))
          }
        : null,
      timer,
      transcription: transcription ? { state: transcription.state, mode: transcription.mode, elapsed: transcription.elapsed } : null
    })
  })

  api.get(
    '/library',
    guard(async (_req, res) => {
      const snap = await snapshot()
      if (!snap) return fail(res, 503, 'library not ready')
      json(res, 200, {
        ok: true,
        playlists: snap.playlists.map((p) => ({ id: p.id, name: p.name, date: p.date ?? null, itemIds: p.itemIds })),
        items: snap.items.map((i) => ({
          id: i.id,
          name: i.name,
          kind: i.kind,
          artist: i.artist ?? null,
          slides: orderedSlides(i).length
        })),
        // What a person browses: a deck's slide pictures are the slides' own, not media.
        media: browsableMedia(snap.media).map((m) => ({ id: m.id, name: m.name, kind: m.kind, size: m.size })),
        props: (snap.props ?? []).map((p) => ({ id: p.id, name: p.name }))
      })
    })
  )

  api.post(
    '/output/slide',
    guard(async (req, res) => {
      const payload = body(req)
      const itemId = str(payload.itemId)
      const slideIndex = Number(payload.slideIndex ?? 0)
      if (!itemId) return fail(res, 400, 'itemId is required')
      if (!Number.isInteger(slideIndex) || slideIndex < 0) return fail(res, 400, 'slideIndex must be a positive integer')
      const item = ctx.services.library?.getItem(itemId)
      if (!item) return fail(res, 404, 'item not found')
      const slides = orderedSlides(item)
      const slide = slides[slideIndex]
      if (!slide) return fail(res, 404, `slide ${slideIndex} not found (item has ${slides.length})`)
      await controls.show({ type: 'slide', itemId, slideIndex, slide }, { actions: true })
      json(res, 200, { ok: true, itemId, slideIndex, slides: slides.length })
    })
  )

  api.post(
    '/output/scripture',
    guard(async (req, res) => {
      const payload = body(req)
      const ref = str(payload.ref)
      if (!ref) return fail(res, 400, 'ref is required')
      const bible = ctx.services.bible
      if (!bible) return fail(res, 503, 'bible service not ready')
      const translation = str(payload.translation) ?? ctx.settings().bible.defaultTranslation
      const parsed = bible.parseTyped(ref)
      if (parsed.length === 0) return fail(res, 400, `could not read "${ref}" as a scripture reference`)
      const verses = bible.verses(translation, parsed[0])
      if (verses.length === 0) return fail(res, 404, `no verses for ${ref} in ${translation}`)
      const formatted = formatRef(parsed[0])
      await controls.show({ type: 'scripture', verses, ref: formatted, translation })
      json(res, 200, { ok: true, ref: formatted, translation, verses: verses.length })
    })
  )

  /*
   * A message with nothing in it is not a message.
   *
   * `str` only refuses the empty string, so a stray "text": " " from a script
   * on the church wi-fi lit every screen on a space — and took whatever the
   * congregation was reading down to do it, because a message asks for no
   * rank and so is refused by nothing, not even a verse mid-reading. The
   * program service refuses it now as well; refusing here is what turns that
   * into a 400 the caller can read instead of a 500.
   *
   * Trimmed on the way through, because the two surfaces disagree about
   * whitespace: the browser display turns each newline into a <br> and the
   * projector collapses them, so the same padded message is laid out
   * differently in the room and in a browser.
   */
  api.post(
    '/output/message',
    guard(async (req, res) => {
      const text = str(body(req).text)?.trim()
      if (!text) return fail(res, 400, 'text is required')
      await controls.show({ type: 'message', text: text.slice(0, 2000) })
      json(res, 200, { ok: true })
    })
  )

  api.post(
    '/output/clear',
    guard(async (_req, res) => {
      await controls.clear()
      json(res, 200, { ok: true })
    })
  )

  /*
   * The two layers, reachable on their own.
   *
   * The service has had showMedia/clearMedia/clearSlide since the media layer
   * landed, but nothing outside the sync peer could call them — so a church
   * automating its service could put a slide up and never a background.
   */
  api.post(
    '/output/media',
    guard(async (req, res) => {
      const payload = body(req)
      try {
        await controls.showMedia(payload.media ?? payload)
      } catch (err) {
        return fail(res, 400, err instanceof Error ? err.message : 'that is not a background')
      }
      json(res, 200, { ok: true })
    })
  )

  api.post(
    '/output/clear-media',
    guard(async (_req, res) => {
      await controls.clearMedia()
      json(res, 200, { ok: true })
    })
  )

  api.post(
    '/output/clear-slide',
    guard(async (_req, res) => {
      await controls.clearSlide()
      json(res, 200, { ok: true })
    })
  )

  /*
   * The props layer, from a script: one prop on or off by id, or all of them
   * down. `on` omitted toggles it, which is what a single button on a stream
   * deck wants.
   */
  api.post(
    '/output/prop',
    guard(async (req, res) => {
      const payload = body(req)
      const id = str(payload.id)
      if (!id) return fail(res, 400, 'id is required')
      const up = (controls.programState()?.props ?? []).some((p) => p.id === id)
      const on = typeof payload.on === 'boolean' ? payload.on : !up
      if (on) {
        if (!(await controls.showProp(id))) return fail(res, 404, 'prop not found')
      } else {
        await controls.hideProp(id)
      }
      json(res, 200, { ok: true, id, on })
    })
  )

  api.post(
    '/output/clear-props',
    guard(async (_req, res) => {
      await controls.clearProps()
      json(res, 200, { ok: true })
    })
  )

  /*
   * The library's macros, from a script or a stream deck button: listed, and
   * one run by id as a click on its tile runs it.
   */
  api.get('/macros', (_req, res) => {
    const collections = ctx.services.library?.macroCollections() ?? []
    json(res, 200, {
      ok: true,
      macros: controls.macros().map((m) => ({
        id: m.id,
        name: m.name,
        color: m.color,
        actions: m.actions.length,
        startup: m.startup,
        collections: collections.filter((c) => c.macroIds.includes(m.id)).map((c) => c.name)
      }))
    })
  })

  api.post(
    '/macros/trigger',
    guard(async (req, res) => {
      const payload = body(req)
      const id = str(payload.id)
      const name = str(payload.name)
      if (!id && !name) return fail(res, 400, 'id or name is required')
      const macro = id ? controls.macros().find((m) => m.id === id) : controls.macros().find((m) => m.name.toLowerCase() === name!.toLowerCase())
      if (!macro) return fail(res, 404, 'macro not found')
      const ran = await controls.triggerMacro(macro.id)
      if (ran === null) return fail(res, 404, 'macro not found')
      json(res, 200, { ok: true, id: macro.id, actions: ran })
    })
  )

  /*
   * The library's messages, by id, from a script or the phone page.
   *
   * `/output/message` already means a line of text on the slide layer, so
   * these live under /messages. A fill-in is never put up empty: "Parent of ,
   * please come to the nursery" helps nobody, and a phone page that sent it
   * would have no way to know.
   */
  api.get('/messages', (_req, res) => {
    const up = controls.programState()?.messages ?? []
    json(res, 200, { ok: true, messages: messagesFor(phoneOnly(res)).map((m) => listedMessage(m, up)) })
  })

  /** The message a request names, or null (and the refusal sent) when the caller may not have it. */
  const namedMessage = (req: Request, res: Response): Message | null => {
    const id = str(body(req).id)
    if (!id) {
      fail(res, 400, 'id is required')
      return null
    }
    const message = controls.messages().find((m) => m.id === id)
    if (!message) {
      fail(res, 404, tr('That message is no longer in the library.'))
      return null
    }
    if (phoneOnly(res) && message.phonePage !== true) {
      fail(res, 403, tr('That message is not on the phone page.'))
      return null
    }
    return message
  }

  api.post(
    '/messages/show',
    guard(async (req, res) => {
      const message = namedMessage(req, res)
      if (!message) return
      const raw = body(req).values
      /*
       * No values: the ones typed last time, the way a click on the desk
       * shows it. Never on a phone, which sends its own: the name typed last
       * is some other family's child.
       */
      const values =
        raw == null && !phoneOnly(res)
          ? messageValuesFrom(message.text, message.values)
          : messageValuesFrom(message.text, raw ?? {})
      if (!values) return fail(res, 400, 'values must be an object')
      const missing = missingFields(message.text, values)
      if (missing.length > 0) return fail(res, 400, tr('Fill in {fields}.', { fields: missing.join(', ') }))
      if (!(await controls.showMessage(message.id, values))) return fail(res, 404, tr('That message is no longer in the library.'))
      json(res, 200, { ok: true, id: message.id, values })
    })
  )

  api.post(
    '/messages/hide',
    guard(async (req, res) => {
      const message = namedMessage(req, res)
      if (!message) return
      await controls.hideMessage(message.id)
      json(res, 200, { ok: true, id: message.id })
    })
  )

  api.post(
    '/output/clear-messages',
    guard(async (_req, res) => {
      await controls.clearMessages()
      json(res, 200, { ok: true })
    })
  )

  api.post(
    '/output/blackout',
    guard(async (req, res) => {
      const raw = body(req).on
      const on = typeof raw === 'boolean' ? raw : !(controls.programState()?.blackout ?? false)
      await controls.blackout(on)
      json(res, 200, { ok: true, blackout: on })
    })
  )

  const step = (delta: number): RequestHandler =>
    guard(async (_req, res) => {
      const result = await controls.step(delta)
      if (!result.ok) return fail(res, 409, result.error ?? tr('Cannot move from the current output.'))
      json(res, 200, { ok: true, itemId: result.itemId, slideIndex: result.slideIndex, ref: result.ref })
    })

  api.post('/output/next', step(1))
  api.post('/output/previous', step(-1))

  api.get('/timer', (_req, res) => {
    const timer = controls.timerState()
    if (!timer) return fail(res, 503, 'timer service not ready')
    json(res, 200, { ok: true, timer })
  })

  /**
   * The schedule this machine is running, so another AutoSermon on the LAN can
   * adopt it ("Schedules → From network"). Read-only: a peer copies the
   * run sheet, it does not take over the service.
   */
  api.get('/schedule', async (_req, res) => {
    try {
      const snapshot = await ctx.services.library?.snapshot()
      // The one loaded on the Schedule screen, then the one holding the running session, then the first.
      const loaded = ctx.services.timer?.scheduleId() ?? null
      const active = controls.timerState()?.currentSessionId ?? null
      const schedule =
        (loaded ? snapshot?.schedules.find((sch) => sch.id === loaded) : undefined) ??
        snapshot?.schedules.find((sch) => sch.sessions.some((session) => session.id === active)) ??
        snapshot?.schedules[0] ??
        null
      json(res, 200, { ok: true, schedule })
    } catch {
      fail(res, 503, 'library not ready')
    }
  })

  const seconds = (req: Request): number | undefined => {
    const raw = body(req).seconds
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined
  }

  api.post(
    '/timer/start',
    guard(async (req, res) => {
      await controls.timerStart(seconds(req))
      json(res, 200, { ok: true, timer: controls.timerState() })
    })
  )

  api.post(
    '/timer/pause',
    guard(async (_req, res) => {
      await controls.timerPause()
      json(res, 200, { ok: true, timer: controls.timerState() })
    })
  )

  api.post(
    '/timer/reset',
    guard(async (req, res) => {
      await controls.timerReset(seconds(req))
      json(res, 200, { ok: true, timer: controls.timerState() })
    })
  )

  api.post(
    '/timer/session',
    guard(async (req, res) => {
      const sessionId = str(body(req).sessionId)
      if (!sessionId) return fail(res, 400, 'sessionId is required')
      // The running order loaded on the Schedule screen; the service only warns on the desk about one it lacks.
      if (ctx.services.timer && !ctx.services.timer.hasSession(sessionId)) return fail(res, 404, 'session not found')
      await controls.timerSession(sessionId)
      json(res, 200, { ok: true, timer: controls.timerState() })
    })
  )

  /* The timers, each by id or name. */
  api.get('/timers', (_req, res) => {
    json(res, 200, { ok: true, timers: controls.timers() })
  })

  const runTimer = (op: 'start' | 'pause' | 'reset'): RequestHandler =>
    guard(async (req, res) => {
      const payload = body(req)
      const id = str(payload.id)
      const name = str(payload.name)
      if (!id && !name) return fail(res, 400, 'id or name is required')
      const timer = id ? controls.timers().find((t) => t.id === id) : timerNamed(controls.timers(), name!)
      if (!timer) return fail(res, 404, 'timer not found')
      await controls.timersRun(op, timer.id)
      json(res, 200, { ok: true, timer: controls.timers().find((t) => t.id === timer.id) ?? null })
    })

  api.post('/timers/start', runTimer('start'))
  api.post('/timers/pause', runTimer('pause'))
  api.post('/timers/reset', runTimer('reset'))

  /*
   * A licensed translation is served a passage at a time, never whole.
   *
   * Its publisher licensed it for this church's screens, not for copying off
   * over the network, and a script asking for Genesis 1, then Genesis 2, ...
   * would otherwise walk the whole text out. So each answer holds at most a
   * passage of it, and each caller gets a budget an hour that a service never
   * comes near (bible/licensed.ts). Open translations are untouched.
   */
  const licensedBudget = new VerseBudget()
  const callerOf = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? 'unknown'
  const LICENSED_LIMIT = 'licensed translation limit reached; try again later'

  api.get(
    '/bible/search',
    guard(async (req, res) => {
      const q = query(req, 'q')
      if (!q) return fail(res, 400, 'q is required')
      const bible = ctx.services.bible
      if (!bible) return fail(res, 503, 'bible service not ready')
      const s = ctx.settings()
      let results = await bible.search({
        text: q,
        translation: query(req, 'translation') ?? s.bible.defaultTranslation,
        mode: quickSearchMode(s.bible.searchMode),
        threshold: s.bible.threshold,
        limit: countOf(query(req, 'limit'), 25, 100)
      })
      const licensed = results.filter((r) => bible.isLicensed?.(r.verse.translation) === true).length
      let limited = false
      if (licensed > 0) {
        let granted = licensedBudget.take(callerOf(req), Math.min(licensed, LAN_LICENSED_PER_REQUEST))
        if (granted === 0) return fail(res, 429, LICENSED_LIMIT)
        limited = granted < licensed
        results = results.filter((r) => bible.isLicensed?.(r.verse.translation) !== true || granted-- > 0)
      }
      json(res, 200, {
        ok: true,
        results: results.map((r) => ({ verse: r.verse, score: r.score, matchedBy: r.matchedBy })),
        ...(limited ? { limited: true } : {})
      })
    })
  )

  api.get(
    '/bible/verses',
    guard(async (req, res) => {
      const ref = query(req, 'ref')
      if (!ref) return fail(res, 400, 'ref is required')
      const bible = ctx.services.bible
      if (!bible) return fail(res, 503, 'bible service not ready')
      const translation = query(req, 'translation') ?? ctx.settings().bible.defaultTranslation
      const parsed = bible.parseTyped(ref)
      if (parsed.length === 0) return fail(res, 400, `could not read "${ref}" as a scripture reference`)
      let verses = bible.verses(translation, parsed[0])
      let limited = false
      if (verses.length > 0 && bible.isLicensed?.(translation) === true) {
        const granted = licensedBudget.take(callerOf(req), Math.min(verses.length, LAN_LICENSED_PER_REQUEST))
        if (granted === 0) return fail(res, 429, LICENSED_LIMIT)
        limited = granted < verses.length
        verses = verses.slice(0, granted)
      }
      json(res, 200, { ok: true, ref: formatRef(parsed[0]), translation, verses, ...(limited ? { limited: true } : {}) })
    })
  )

  api.get('/transcript', (req, res) => {
    const session = ctx.services.transcription?.currentSession() ?? null
    if (!session) return json(res, 200, { ok: true, session: null, lines: [] })
    const limit = countOf(query(req, 'limit'), 100, 500)
    json(res, 200, {
      ok: true,
      session: { id: session.id, title: session.title, startedAt: session.startedAt },
      lines: session.lines.slice(-limit)
    })
  })

  api.use((_req, res) => fail(res, 404, 'unknown endpoint'))

  app.use('/api/v1', api)

  /* ------------------------------------------------------- fall-through */

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      fail(res, 404, 'unknown endpoint')
      return
    }
    res.status(404).type('html').send(errorPage(404, tr('Page not found.')))
  })

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    deps.log(`${req.method} ${req.originalUrl} failed: ${String(err)}`)
    if (res.headersSent) return
    const raw = typeof err === 'object' && err !== null ? (err as { status?: unknown }).status : undefined
    const status = typeof raw === 'number' && raw >= 400 && raw < 600 ? raw : 500
    const message = err instanceof Error ? err.message : 'internal error'
    if (req.originalUrl.startsWith('/api/') || req.originalUrl.startsWith('/media/upload')) fail(res, status, message)
    else res.status(status).type('html').send(errorPage(status, tr('Something went wrong.')))
  })

  return app
}

/* --------------------------------------------------------------- misc */

/**
 * Names given to uploads that are not yet in the library. The library may take
 * a staged file by rename, freeing its name on disk while that upload is still
 * tidying up; held here, the name cannot go to another phone's file in that
 * moment and be deleted as the first one's leftover.
 */
const staged = new Set<string>()

/** Lets the names `moveUnique` gave out go, once the library has taken those files. */
export const releaseStaged = (paths: string[]): void => {
  for (const file of paths) staged.delete(file)
}

/** An upload still arriving writes to its file all the time; one left this long was cut off. */
const LEFTOVER_UPLOAD_MS = 15 * 60_000

/**
 * Removes what uploads cut off by a crash or a closed app left in `dir`: the
 * half-written `.upload-*.part` files, which nothing else would ever read or
 * delete. A file still being written to is left alone. Says how many went.
 */
export const sweepUploadLeftovers = async (dir: string, now = Date.now()): Promise<number> => {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return 0
  }
  let removed = 0
  for (const name of names) {
    if (!/^\.upload-[0-9a-f-]+\.part$/i.test(name)) continue
    const file = path.join(dir, name)
    try {
      if (now - (await stat(file)).mtimeMs < LEFTOVER_UPLOAD_MS) continue
      await rm(file, { force: true })
      removed++
    } catch {
      // Gone already, or still held open: the next start tries again.
    }
  }
  return removed
}

const uniquePath = async (dir: string, filename: string): Promise<string> => {
  const ext = path.extname(filename)
  const stem = path.basename(filename, ext)
  for (let n = 0; n < 500; n++) {
    const candidate = path.join(dir, n === 0 ? filename : `${stem} (${n})${ext}`)
    if (staged.has(candidate)) continue
    try {
      await stat(candidate)
    } catch {
      return candidate
    }
  }
  return path.join(dir, `${stem}-${randomUUID().slice(0, 8)}${ext}`)
}

/** Moves go one at a time: finding a free name and taking it must not be interleaved with another upload's. */
let moving: Promise<unknown> = Promise.resolve()

/**
 * Moves an uploaded file into `dir` under `filename`, or the first free
 * "name (n)" if that is taken, and says where it went.
 *
 * Two phones sending the same photo name at once each found the name free and
 * the second rename replaced the first. Choosing the name and renaming into it
 * are one step here, so the second finds the first already there. The name is
 * held until `releaseStaged`.
 */
export const moveUnique = (dir: string, from: string, filename: string): Promise<string> => {
  const run = moving.then(async () => {
    const target = await uniquePath(dir, filename)
    await renameWhenFree(from, target)
    staged.add(target)
    return target
  })
  moving = run.catch(() => undefined)
  return run
}
