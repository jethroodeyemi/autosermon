/**
 * Error reports, sent only when the operator turns them on.
 *
 * Every error the app logs, in the main process or in one of its windows, is
 * cut down to its message and the app's own code locations (shared/
 * error-report.ts says how), counted against any like it, and kept in
 * error-report.json. With Settings → Account → Error reports on, what has
 * gathered goes to the site within the hour, with this copy's random id,
 * version and system, and is then forgotten. With it off nothing is sent, and
 * the file holds the last 50 kinds of error only.
 *
 * Only an installed copy sends. A development run and the test harness never
 * do (AUTOSERMON_NO_CHECKIN, the switch the check-in uses).
 */
import { app } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { log, onErrorLogged } from '../log'
import type { ServiceContext, ServiceModule } from '../context'
import type { Settings } from '../../shared/types'
import {
  ERROR_WHERE,
  MAX_ENTRIES,
  errorKey,
  scrubMessage,
  scrubStack,
  type ErrorEntry,
  type ErrorReportPayload,
  type ErrorWhere
} from '../../shared/error-report'
import { installSource } from './checkin'

const FIRST_AFTER_MS = 30_000
const LOOK_EVERY_MS = 60 * 60 * 1000
const SEND_GAP_MS = 60 * 60 * 1000
const TIMEOUT_MS = 10_000
const SAVE_AFTER_MS = 2_000

/* ------------------------------------------------------------ collecting */

const entries = new Map<string, ErrorEntry>()
let lastSentAt = 0
let file: string | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null

/** Areas whose failures are the speech engine's. */
const ENGINE_AREAS = /^(?:transcription|nvidia|engine|whisper|local-server|asr)\b/i

/** The part of the app a main-process line came from, read from its "area:" prefix. */
export function whereOf(message: string): ErrorWhere {
  if (/\bgone \(/.test(message) || /^(?:child process|gpu process)/i.test(message)) return 'crash'
  if (ENGINE_AREAS.test(message)) return 'engine'
  return 'main'
}

/** The message and stack in a logged line's parts: strings joined, an Error's own message and stack. */
export function readParts(parts: unknown[]): { message: string; stack: string } {
  const words: string[] = []
  let stack = ''
  for (const part of parts) {
    if (part instanceof Error) {
      words.push(`${part.name}: ${part.message}`)
      if (!stack && part.stack) stack = part.stack
    } else if (typeof part === 'string') {
      // A message that carries its own stack (describe(err)) keeps it as the stack.
      const at = part.search(/\n\s+at /)
      if (at >= 0) {
        words.push(part.slice(0, at))
        if (!stack) stack = part.slice(at)
      } else words.push(part)
    } else if (part !== undefined) {
      try {
        words.push(JSON.stringify(part).slice(0, 200))
      } catch {
        /* nothing readable */
      }
    }
  }
  return { message: words.join(' '), stack }
}

/** Counts one error. Exported for the tests; the logger and the windows call it. */
export function recordError(where: ErrorWhere, rawMessage: string, rawStack = '', now = Date.now()): void {
  const message = scrubMessage(rawMessage)
  if (!message || /\(clean-exit\)/.test(message)) return
  const stack = scrubStack(rawStack)
  const key = errorKey(where, message, stack)
  const seen = entries.get(key)
  if (seen) {
    seen.count += 1
    seen.lastAt = now
  } else {
    if (entries.size >= MAX_ENTRIES) {
      // The oldest kind gives way: a burst of new errors keeps the newest.
      let oldest: string | null = null
      for (const [k, e] of entries) if (!oldest || e.lastAt < entries.get(oldest)!.lastAt) oldest = k
      if (oldest) entries.delete(oldest)
    }
    entries.set(key, { where, message, stack, count: 1, firstAt: now, lastAt: now })
  }
  scheduleSave()
}

/** The errors gathered since the last send. */
export const gathered = (): ErrorEntry[] => [...entries.values()].map((e) => ({ ...e }))

/** Forgets what a send took, keeping what arrived while it was on its way. */
export function forgetSent(sent: ErrorEntry[]): void {
  for (const e of sent) {
    const key = errorKey(e.where, e.message, e.stack)
    const now = entries.get(key)
    if (!now) continue
    if (now.count <= e.count) entries.delete(key)
    else {
      now.count -= e.count
      now.firstAt = e.lastAt
    }
  }
  scheduleSave()
}

/** For the tests. */
export function resetErrors(): void {
  entries.clear()
  lastSentAt = 0
}

onErrorLogged((parts) => {
  const { message, stack } = readParts(parts)
  recordError(whereOf(message), message, stack)
})

/* -------------------------------------------------------------- the file */

function scheduleSave(): void {
  if (!file || saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    void save()
  }, SAVE_AFTER_MS)
  saveTimer.unref?.()
}

async function save(): Promise<void> {
  if (!file) return
  try {
    await writeFile(file, JSON.stringify({ lastSentAt, errors: gathered() }))
  } catch (err) {
    log.info(`error-report: not saved (${err instanceof Error ? err.message : String(err)})`)
  }
}

/** Takes up what an earlier run gathered and did not send. */
export async function loadErrors(root: string): Promise<void> {
  file = join(root, 'error-report.json')
  try {
    const raw = JSON.parse(await readFile(file, 'utf8')) as { lastSentAt?: unknown; errors?: unknown }
    if (typeof raw.lastSentAt === 'number') lastSentAt = raw.lastSentAt
    if (Array.isArray(raw.errors)) {
      for (const e of raw.errors as Partial<ErrorEntry>[]) {
        if (!e || typeof e.message !== 'string' || !ERROR_WHERE.includes(e.where as ErrorWhere)) continue
        const entry: ErrorEntry = {
          where: e.where as ErrorWhere,
          message: e.message,
          stack: typeof e.stack === 'string' ? e.stack : '',
          count: typeof e.count === 'number' && e.count > 0 ? Math.round(e.count) : 1,
          firstAt: typeof e.firstAt === 'number' ? e.firstAt : Date.now(),
          lastAt: typeof e.lastAt === 'number' ? e.lastAt : Date.now()
        }
        const key = errorKey(entry.where, entry.message, entry.stack)
        const now = entries.get(key)
        if (now) {
          now.count += entry.count
          now.firstAt = Math.min(now.firstAt, entry.firstAt)
        } else if (entries.size < MAX_ENTRIES) entries.set(key, entry)
      }
    }
  } catch {
    /* none yet */
  }
  scheduleSave()
}

/* --------------------------------------------------------------- sending */

/** Whether this run may send at all. */
export const maySendErrors = (settings: Settings, packaged: boolean, env: NodeJS.ProcessEnv): boolean =>
  packaged && settings.account.errorReports === true && env.AUTOSERMON_NO_CHECKIN !== '1' && !!settings.account.deviceId

export const errorReportPayload = (settings: Settings, version: string, errors: ErrorEntry[]): ErrorReportPayload => ({
  installId: settings.account.deviceId,
  version,
  platform: process.platform,
  arch: process.arch,
  source: installSource(),
  errors
})

let timer: ReturnType<typeof setTimeout> | null = null
let looking: ReturnType<typeof setInterval> | null = null
let inFlight = false

const send = async (ctx: ServiceContext): Promise<void> => {
  if (inFlight) return
  const settings = ctx.settings()
  if (!maySendErrors(settings, app.isPackaged, process.env)) return
  const errors = gathered()
  if (errors.length === 0 || Date.now() - lastSentAt < SEND_GAP_MS) return
  const gateway = ctx.services.account?.gateway()
  if (!gateway) return
  inFlight = true
  try {
    const res = await fetch(`${gateway}/api/v1/errors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(errorReportPayload(settings, app.getVersion(), errors)),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!res.ok) {
      log.info(`error-report: the site answered ${res.status}`)
      return
    }
    lastSentAt = Date.now()
    forgetSent(errors)
  } catch (err) {
    log.info(`error-report: not sent (${err instanceof Error ? err.message : String(err)})`)
  } finally {
    inFlight = false
  }
}

const errorReportModule: ServiceModule = {
  name: 'error-report',
  register(ctx) {
    ctx.handle('app:reportError', async (report) => {
      const where: ErrorWhere = (['operator', 'output', 'stream'] as const).includes(report?.where as 'operator')
        ? (report.where as ErrorWhere)
        : 'operator'
      if (typeof report?.message !== 'string') return
      recordError(where, report.message.slice(0, 2000), typeof report.stack === 'string' ? report.stack.slice(0, 8000) : '')
    })
    void loadErrors(ctx.paths.root)
    if (!app.isPackaged) return
    timer = setTimeout(() => {
      timer = null
      void send(ctx)
      looking = setInterval(() => void send(ctx), LOOK_EVERY_MS)
    }, FIRST_AFTER_MS)
    // Turning it on sends what has gathered, rather than waiting up to an hour.
    let wasOn = ctx.settings().account.errorReports === true
    ctx.onSettingsChanged((settings) => {
      const on = settings.account.errorReports === true
      if (on && !wasOn) void send(ctx)
      wasOn = on
    })
  },
  async dispose() {
    if (timer) clearTimeout(timer)
    if (looking) clearInterval(looking)
    timer = null
    looking = null
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
      await save()
    }
  }
}

export default errorReportModule
