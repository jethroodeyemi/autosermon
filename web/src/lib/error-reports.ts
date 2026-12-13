/**
 * The desktop app's error report, read and checked.
 *
 * Sent only by a copy whose operator turned error reports on (Settings →
 * Account). The app scrubs each message and stack before sending
 * (src/shared/error-report.ts in the desktop repo). This side keeps exactly
 * what the privacy notice lists, caps every length, and scrubs paths, URLs and
 * addresses once more in case an older or altered copy sends them.
 */
import type { DevicePlatform } from '@prisma/client'

export interface ReportedError {
  where: string
  message: string
  stack: string
  count: number
  firstAt: Date
  lastAt: Date
}

export interface ErrorReport {
  installId: string
  appVersion: string
  platform: DevicePlatform | null
  arch: string | null
  source: 'website' | 'store' | 'portable'
  errors: ReportedError[]
}

/** A copy's reports closer together than this are not taken: the app sends at most hourly. */
export const REPORT_GAP_MS = 30 * 60 * 1000

/** How long a report is kept, as the privacy notice says. */
export const ERROR_RETENTION_DAYS = 365

export const MAX_ERRORS = 50
const MAX_MESSAGE = 300
const MAX_STACK = 1200

const PLATFORMS: Record<string, DevicePlatform> = { darwin: 'MACOS', win32: 'WINDOWS', linux: 'LINUX' }
const ARCHES = new Set(['x64', 'arm64', 'ia32', 'arm'])
const SOURCES = new Set(['website', 'store', 'portable'])
const WHERE = new Set(['main', 'operator', 'output', 'stream', 'engine', 'crash'])
const INSTALL_ID = /^[A-Za-z0-9_-]{6,64}$/
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?$/
/** Times in a report: not before AutoSermon existed, not after the report arrived. */
const EARLIEST = Date.UTC(2026, 0, 1)

/** Paths, URLs and email addresses, should a copy send them anyway. */
export function rescrub(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>)]+/gi, '<url>')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
    .replace(/\b[A-Za-z]:\\[^\s"'`]*/g, '<path>')
    .replace(/(?:\/(?:Users|home|root|var|private|Volumes)\/)[^\s"'`]*/g, '<path>')
}

const time = (value: unknown, now: number): Date | null => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value >= EARLIEST && value <= now + 5 * 60 * 1000 ? new Date(value) : null
}

/** The report, or the reason it is refused. */
export function readErrorReport(body: unknown, now = Date.now()): ErrorReport | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Expected a JSON body.' }
  const b = body as Record<string, unknown>
  const installId = typeof b.installId === 'string' ? b.installId.trim() : ''
  if (!INSTALL_ID.test(installId)) return { error: 'installId is not valid.' }
  const appVersion = typeof b.version === 'string' ? b.version.trim() : ''
  if (!VERSION.test(appVersion)) return { error: 'version is not valid.' }
  if (!Array.isArray(b.errors) || b.errors.length === 0) return { error: 'errors is empty.' }

  const errors: ReportedError[] = []
  for (const raw of b.errors.slice(0, MAX_ERRORS)) {
    if (!raw || typeof raw !== 'object') continue
    const e = raw as Record<string, unknown>
    if (typeof e.where !== 'string' || !WHERE.has(e.where)) continue
    const message = typeof e.message === 'string' ? rescrub(e.message).trim().slice(0, MAX_MESSAGE) : ''
    if (!message) continue
    const firstAt = time(e.firstAt, now)
    const lastAt = time(e.lastAt, now)
    if (!firstAt || !lastAt) continue
    const count = typeof e.count === 'number' && Number.isFinite(e.count) ? Math.min(1_000_000, Math.max(1, Math.round(e.count))) : 1
    errors.push({
      where: e.where,
      message,
      stack: typeof e.stack === 'string' ? rescrub(e.stack).slice(0, MAX_STACK) : '',
      count,
      firstAt: firstAt <= lastAt ? firstAt : lastAt,
      lastAt: firstAt <= lastAt ? lastAt : firstAt
    })
  }
  if (errors.length === 0) return { error: 'No readable errors.' }

  return {
    installId,
    appVersion,
    platform: typeof b.platform === 'string' ? (PLATFORMS[b.platform] ?? null) : null,
    arch: typeof b.arch === 'string' && ARCHES.has(b.arch) ? b.arch : null,
    source: typeof b.source === 'string' && SOURCES.has(b.source) ? (b.source as ErrorReport['source']) : 'website',
    errors
  }
}
