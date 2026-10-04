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
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from 'express'
import type { ServiceContext } from '../../context'
import type { LibrarySnapshot } from '../../../shared/ipc'
import type {
  Id,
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
import { browsableMedia } from '../../../shared/media'
import { LAN_LICENSED_PER_REQUEST, VerseBudget } from '../bible/licensed'
import type { SocketHub } from './sockets'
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
const API_RATE_PER_SEC = 20
const API_BURST = 40
/** PIN tries: five, then one more every twelve seconds, so four digits cannot be walked. */
const PIN_TRIES_PER_SEC = 1 / 12
const PIN_TRIES_BURST = 5
const SNAPSHOT_TTL_MS = 750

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
  step: (delta: number) => Promise<{ ok: boolean; error?: string; itemId?: Id; slideIndex?: number }>
  timerStart: (seconds?: number) => Promise<void>
  timerPause: () => Promise<void>
  timerReset: (seconds?: number) => Promise<void>
  /** Becomes the clock another desk is running: its mode, length, target and place (sync). */
  timerAdopt: (state: TimerState) => Promise<void>
  timerSession: (sessionId: Id) => Promise<void>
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
   * Live /remote sessions: token → the remote PIN it was issued for. A session
   * whose PIN is no longer the one in settings is no session.
   */
  remoteSessions: Map<string, string>
  /** Live PIN sessions for the media upload page. */
  mediaSessions: Set<string>
  /** Verse-number / translation-name flags the display page honours. */
  displayConfig: () => Record<string, unknown>
  /** Hand freshly uploaded files to the media library. */
  registerMedia: (files: string[]) => Promise<number>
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

export const safeEqual = (a: string, b: string): boolean => {
  if (!a || !b || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

/**
 * Whether a /remote session token is live: issued for the remote PIN that is
 * set now. Shared with the /ws hub, which gives a signed-in phone the
 * transcript as well.
 */
export const remoteSessionValid = (
  sessions: ReadonlyMap<string, string>,
  token: string | undefined,
  settings: Settings
): boolean => {
  const pin = settings.network.remote?.pin?.trim() ?? ''
  if (!pin || !token) return false
  const issuedFor = sessions.get(token)
  return issuedFor !== undefined && safeEqual(issuedFor, pin)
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
  if (!boundary) throw Object.assign(new Error('missing multipart boundary'), { status: 400 })

  const sep = Buffer.from(`\r\n--${boundary.trim()}`)
  const result: MultipartResult = { fields: {}, files: [] }
  // Annotated: Buffer.concat widens the backing store to ArrayBufferLike.
  let buf: Buffer = Buffer.from('\r\n')
  let state: 'seek' | 'headers' | 'body' | 'done' = 'seek'
  let total = 0

  let sink: NodeJS.WritableStream | null = null
  let current: UploadedFile | null = null
  let fieldName = ''
  let fieldValue: Buffer[] = []

  const finishPart = async (): Promise<void> => {
    if (current && sink) {
      await endAsync(sink)
      result.files.push(current)
    } else if (fieldName) {
      result.fields[fieldName] = Buffer.concat(fieldValue).toString('utf8').slice(0, 4096)
    }
    sink = null
    current = null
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
      if (total > opts.maxBytes) throw Object.assign(new Error('upload too large'), { status: 413 })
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
          if (end === -1) break
          const head = buf.subarray(0, end).toString('utf8')
          buf = buf.subarray(end + 4)
          const disp = /content-disposition:[^\r\n]*/i.exec(head)?.[0] ?? ''
          const name = /name="([^"]*)"/i.exec(disp)?.[1] ?? ''
          const filename = /filename="([^"]*)"/i.exec(disp)?.[1]
          const mime = /content-type:\s*([^\r\n;]+)/i.exec(head)?.[1]?.trim() ?? 'application/octet-stream'
          if (typeof filename === 'string' && filename.length > 0) {
            if (result.files.length >= opts.maxFiles) {
              throw Object.assign(new Error('too many files in one upload'), { status: 413 })
            }
            const clean = sanitizeName(filename)
            const tempPath = path.join(opts.dir, `.upload-${randomUUID()}.part`)
            current = { field: name, filename: clean, mime, tempPath, size: 0 }
            sink = createWriteStream(tempPath)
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
    if (state !== 'done') throw Object.assign(new Error('upload ended early'), { status: 400 })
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
   * Whether this computer's plan includes the web display.
   *
   * The Web display switch was the only thing that checked, and the server it
   * starts is also started by Network, the Timer screen's remote link and the
   * media window — so /display answered on every plan whenever the server ran.
   * The page is refused at load; one already open keeps its connection, since
   * a gate may refuse to start something but never cuts off what is on screen.
   */
  const displayGate = (): { allowed: boolean; message: string } => {
    const verdict = ctx.services.account?.gate('webOutput')
    return verdict ? { allowed: verdict.allowed, message: verdict.message } : { allowed: true, message: '' }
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
      res.status(403).type('html').send(noticePage('Web display', gate.message))
      return
    }
    res.type('html').send(displayPage({ version: deps.version, display: deps.displayConfig() }))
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
    '/remote': { title: 'Remote control', action: '/remote/pin' },
    '/messages': { title: 'Messages', action: '/messages/pin' }
  } as const
  type RemotePinPage = keyof typeof REMOTE_PIN_PAGES

  const remoteLocked = (page: RemotePinPage): string =>
    noticePage(
      REMOTE_PIN_PAGES[page].title,
      `Set a remote PIN in Settings → Network on ${ctx.settings().account.deviceName}.`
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
        res.status(429).type('html').send(remotePin(page, 'Too many tries. Wait a minute, then try again.'))
        return
      }
      const given = String(body(req).pin ?? '').trim()
      if (!safeEqual(given, pin)) {
        res.status(401).type('html').send(remotePin(page, 'Incorrect PIN. Try again.'))
        return
      }
      const token = randomUUID()
      deps.remoteSessions.set(token, pin)
      res.setHeader('Set-Cookie', `as_remote=${token}; Path=/; Max-Age=43200; HttpOnly; SameSite=Strict`)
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

  const mediaUnlocked = (req: Request): boolean => {
    const pin = ctx.settings().network.remoteMedia.pin.trim()
    if (!pin) return true
    const token = cookies(req)['as_media']
    return Boolean(token && deps.mediaSessions.has(token))
  }

  app.get('/media', (req, res) => {
    const s = ctx.settings()
    if (!s.network.remoteMedia.enabled) {
      res.status(404).type('html').send(errorPage(404, 'Media upload is turned off. Turn on Upload page in Settings → Network.'))
      return
    }
    if (!mediaUnlocked(req)) {
      res.type('html').send(pinPage({ title: 'Upload media', action: '/media/pin' }))
      return
    }
    res.type('html').send(
      mediaPage({
        version: deps.version,
        maxBytes: MAX_UPLOAD_BYTES,
        accept: 'JPG, PNG, MP4, MOV',
        deviceName: ctx.settings().account.deviceName
      })
    )
  })

  app.post('/media/pin', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
    const s = ctx.settings()
    if (!s.network.remoteMedia.enabled) {
      res.status(404).type('html').send(errorPage(404, 'Media upload is turned off.'))
      return
    }
    const pin = s.network.remoteMedia.pin.trim()
    if (pin && !mayTryPin(req, 'media')) {
      res
        .status(429)
        .type('html')
        .send(pinPage({ title: 'Upload media', action: '/media/pin', error: 'Too many tries. Wait a minute, then try again.' }))
      return
    }
    const given = String(body(req).pin ?? '').trim()
    if (!pin || safeEqual(given, pin)) {
      const token = randomUUID()
      deps.mediaSessions.add(token)
      res.setHeader('Set-Cookie', `as_media=${token}; Path=/; Max-Age=43200; HttpOnly; SameSite=Strict`)
      res.redirect(303, '/media')
      return
    }
    res.status(401).type('html').send(pinPage({ title: 'Upload media', action: '/media/pin', error: 'Incorrect PIN. Try again.' }))
  })

  app.post(
    '/media/upload',
    guard(async (req, res) => {
      const s = ctx.settings()
      if (!s.network.remoteMedia.enabled) return fail(res, 404, 'remote media upload is disabled')
      if (!mediaUnlocked(req)) return fail(res, 401, 'pin required')
      const declared = Number(req.headers['content-length'] ?? 0)
      if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
        return fail(res, 413, `larger than ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB`)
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
        return fail(res, status, err instanceof Error ? err.message : 'upload failed')
      }
      if (parsed.files.length === 0) return fail(res, 400, 'no file in the request')

      const accepted: string[] = []
      const rejected: string[] = []
      for (const file of parsed.files) {
        const ext = path.extname(file.filename).toLowerCase()
        if (!MEDIA_EXT[ext]) {
          rejected.push(file.filename)
          await rm(file.tempPath, { force: true }).catch(() => undefined)
          continue
        }
        const target = await uniquePath(ctx.paths.media, file.filename)
        try {
          await rename(file.tempPath, target)
          accepted.push(target)
        } catch (err) {
          deps.log(`upload rename failed: ${String(err)}`)
          rejected.push(file.filename)
          await rm(file.tempPath, { force: true }).catch(() => undefined)
        }
      }
      if (accepted.length === 0) {
        return fail(res, 415, rejected.length ? 'unsupported file type' : 'nothing accepted')
      }
      const added = await deps.registerMedia(accepted)
      cached = null
      ctx.toast('success', `Received ${accepted.length} file${accepted.length === 1 ? '' : 's'} over the network.`)
      json(res, 200, {
        ok: true,
        added,
        files: accepted.map((p) => path.basename(p)),
        rejected
      })
    })
  )

  /** Media bytes for the browser display. Never escapes the media root. */
  app.get(
    '/asset/:id',
    guard(async (req, res) => {
      const snap = await snapshot()
      if (!snap) return fail(res, 503, 'library not ready')
      const asset = snap.media.find((m) => m.id === req.params.id)
      if (!asset) return fail(res, 404, 'not found')
      const root = path.resolve(ctx.paths.media)
      const full = path.resolve(root, asset.file)
      if (full !== root && !full.startsWith(root + path.sep)) return fail(res, 403, 'forbidden')
      try {
        await stat(full)
      } catch {
        return fail(res, 404, 'file missing')
      }
      res.setHeader('Cache-Control', 'public, max-age=300')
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
  /**
   * The host part of an address, without port or IPv6 mapping.
   *
   * Node reports a v4 caller over a dual-stack socket as ::ffff:127.0.0.1, and
   * peers are configured as "host:port", so both sides need flattening before
   * they can be compared at all.
   */
  const hostOf = (value: string): string => {
    let host = value.trim().toLowerCase()
    if (!host) return ''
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

  /** Whether this request comes from a machine the operator listed as a peer. */
  const isSyncPeer = (req: Request, s: Settings): boolean => {
    const caller = hostOf(req.ip ?? req.socket.remoteAddress ?? '')
    if (!caller) return false
    return s.network.syncPeers.some((peer) => {
      const host = hostOf(peer)
      return host !== '' && host === caller
    })
  }

  /*
   * What a remote session may reach. The message routes are here for the
   * phone page, and a session only ever sees the messages marked for it
   * (`phoneOnly` below); clearing every message stays with the token.
   */
  const REMOTE_PATHS = /^\/(?:status|schedule|timer(?:\/(?:start|pause|reset|session))?|output\/(?:slide|scripture|message|clear|clear-media|clear-slide|media|blackout|next|previous)|messages(?:\/(?:show|hide))?)$/

  /** Whether this request came in on a remote session rather than the API token. */
  const phoneOnly = (res: Response): boolean => res.locals.remoteSession === true

  api.use(express.json({ limit: '256kb' }))

  api.use((req, res, next) => {
    if (!limiter.take(req.ip ?? req.socket.remoteAddress ?? 'unknown')) {
      res.setHeader('Retry-After', '1')
      json(res, 429, { ok: false, error: 'Too many requests. Try again in a moment.' })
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
     * "Load schedule -> From network" scans the LAN and fetches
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
      return { type: 'scripture', ref: content.ref, translation: content.translation, verses: content.verses.length }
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
            showTimer: program.showTimer,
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
      const parsed = bible.parse(ref)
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
      fail(res, 404, 'That message is no longer in the library.')
      return null
    }
    if (phoneOnly(res) && message.phonePage !== true) {
      fail(res, 403, 'That message is not on the phone page.')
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
      if (missing.length > 0) return fail(res, 400, `Fill in ${missing.join(', ')}.`)
      if (!(await controls.showMessage(message.id, values))) return fail(res, 404, 'That message is no longer in the library.')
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
      if (!result.ok) return fail(res, 409, result.error ?? 'Cannot move from the current output.')
      json(res, 200, { ok: true, itemId: result.itemId, slideIndex: result.slideIndex })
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
   * adopt it ("Load schedule → From network"). Read-only: a peer copies the
   * run sheet, it does not take over the service.
   */
  api.get('/schedule', async (_req, res) => {
    try {
      const snapshot = await ctx.services.library?.snapshot()
      // The one loaded on the Timer screen, then the one holding the running session, then the first.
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
      await controls.timerSession(sessionId)
      json(res, 200, { ok: true, timer: controls.timerState() })
    })
  )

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
        mode: 'auto',
        threshold: s.bible.threshold,
        limit: Math.min(100, Number(query(req, 'limit') ?? 25) || 25)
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
      const parsed = bible.parse(ref)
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
    const limit = Math.min(500, Number(query(req, 'limit') ?? 100) || 100)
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
    res.status(404).type('html').send(errorPage(404, 'Page not found.'))
  })

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    deps.log(`${req.method} ${req.originalUrl} failed: ${String(err)}`)
    if (res.headersSent) return
    const raw = typeof err === 'object' && err !== null ? (err as { status?: unknown }).status : undefined
    const status = typeof raw === 'number' && raw >= 400 && raw < 600 ? raw : 500
    const message = err instanceof Error ? err.message : 'internal error'
    if (req.originalUrl.startsWith('/api/') || req.originalUrl.startsWith('/media/upload')) fail(res, status, message)
    else res.status(status).type('html').send(errorPage(status, 'Something went wrong.'))
  })

  return app
}

/* --------------------------------------------------------------- misc */

const uniquePath = async (dir: string, filename: string): Promise<string> => {
  const ext = path.extname(filename)
  const stem = path.basename(filename, ext)
  for (let n = 0; n < 500; n++) {
    const candidate = path.join(dir, n === 0 ? filename : `${stem} (${n})${ext}`)
    try {
      await stat(candidate)
    } catch {
      return candidate
    }
  }
  return path.join(dir, `${stem}-${randomUUID().slice(0, 8)}${ext}`)
}
