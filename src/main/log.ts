/**
 * Leveled logger for the main process.
 *
 * Writes to `<userData>/logs/main.log`, rotating to `main.1.log` at 5 MB, and
 * mirrors everything to the console. Lines are buffered and appended through a
 * single serialised chain so concurrent services can never interleave a write.
 * Calls made before `initLog()` are queued, so `paths.ts` (which runs first)
 * can still log.
 */
import { appendFileSync, existsSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { appendFile, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const MAX_BYTES = 5 * 1024 * 1024
const FLUSH_MS = 200
/** Hard cap so a runaway loop before initLog() cannot eat memory. */
const MAX_QUEUED = 2000

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

let logFile: string | null = null
let rotatedFile: string | null = null
let bytesOnDisk = 0
let queue: string[] = []
let timer: NodeJS.Timeout | null = null
let chain: Promise<void> = Promise.resolve()
let minLevel: LogLevel = 'debug'

const isDev = !!process.env.ELECTRON_RENDERER_URL || process.env.NODE_ENV === 'development'

/** Errors keep their stack; everything else is JSON where possible. */
function stringify(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`
  if (value === undefined) return 'undefined'
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function format(level: LogLevel, parts: unknown[]): string {
  return `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${parts.map(stringify).join(' ')}\n`
}

function toConsole(level: LogLevel, line: string): void {
  const text = line.trimEnd()
  if (level === 'error') console.error(text)
  else if (level === 'warn') console.warn(text)
  else if (level === 'debug') {
    if (isDev) console.debug(text)
  } else console.info(text)
}

function rotateSync(): void {
  if (!logFile || !rotatedFile) return
  try {
    if (existsSync(rotatedFile)) unlinkSync(rotatedFile)
    if (existsSync(logFile)) renameSync(logFile, rotatedFile)
  } catch {
    /* rotation is best-effort; keep logging into the current file */
  }
  bytesOnDisk = 0
}

async function rotateAsync(): Promise<void> {
  if (!logFile || !rotatedFile) return
  try {
    await unlink(rotatedFile)
  } catch {
    /* no previous rotation */
  }
  try {
    await rename(logFile, rotatedFile)
  } catch {
    /* nothing to rotate yet */
  }
  bytesOnDisk = 0
}

function drain(): string {
  const text = queue.join('')
  queue = []
  return text
}

function flushAsync(): Promise<void> {
  if (!logFile || queue.length === 0) return chain
  const text = drain()
  const size = Buffer.byteLength(text)
  const file = logFile
  chain = chain
    .then(async () => {
      if (bytesOnDisk + size > MAX_BYTES) await rotateAsync()
      await appendFile(file, text, 'utf8')
      bytesOnDisk += size
    })
    .catch(() => {
      /* never let a logging failure reject into a caller */
    })
  return chain
}

function schedule(): void {
  if (timer || !logFile) return
  timer = setTimeout(() => {
    timer = null
    void flushAsync()
  }, FLUSH_MS)
  timer.unref?.()
}

type ErrorListener = (parts: unknown[]) => void
const errorListeners: ErrorListener[] = []
let telling = false

/** Hears every error-level line, as logged: the error report counts them (services/error-report.ts). */
export function onErrorLogged(listener: ErrorListener): void {
  errorListeners.push(listener)
}

function write(level: LogLevel, parts: unknown[]): void {
  if (level === 'error' && !telling) {
    telling = true
    for (const listener of errorListeners) {
      try {
        listener(parts)
      } catch {
        /* a listener's own failure is not logged: that would call it again */
      }
    }
    telling = false
  }
  if (LEVEL_ORDER[level] < LEVEL_ORDER[minLevel]) return
  const line = format(level, parts)
  toConsole(level, line)
  queue.push(line)
  if (queue.length > MAX_QUEUED) queue.splice(0, queue.length - MAX_QUEUED)
  if (level === 'error') void flushAsync()
  else schedule()
}

/** Point the logger at a directory that already exists. Safe to call once. */
export async function initLog(logsDir: string): Promise<void> {
  logFile = join(logsDir, 'main.log')
  rotatedFile = join(logsDir, 'main.1.log')
  try {
    bytesOnDisk = (await stat(logFile)).size
  } catch {
    bytesOnDisk = 0
  }
  if (bytesOnDisk > MAX_BYTES) await rotateAsync()
  await flushAsync()
}

/** Raise the floor, e.g. to 'info' in production builds. */
export function setLogLevel(level: LogLevel): void {
  minLevel = level
}

/** Await every pending append — call before the process exits. */
export async function flushLog(): Promise<void> {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  await flushAsync()
  await chain
}

/** Last-resort synchronous flush, used from crash handlers and 'quit'. */
export function flushLogSync(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  if (!logFile || queue.length === 0) return
  const text = drain()
  try {
    const size = existsSync(logFile) ? statSync(logFile).size : 0
    if (size + Buffer.byteLength(text) > MAX_BYTES) rotateSync()
    appendFileSync(logFile, text, 'utf8')
    bytesOnDisk = size + Buffer.byteLength(text)
  } catch {
    /* nothing sensible left to do */
  }
}

export const log = {
  debug: (...parts: unknown[]): void => write('debug', parts),
  info: (...parts: unknown[]): void => write('info', parts),
  warn: (...parts: unknown[]): void => write('warn', parts),
  error: (...parts: unknown[]): void => write('error', parts)
}
