/**
 * Error reports: what is sent when the operator turns them on, and how an
 * error is cut down to that before it is kept.
 *
 * Off unless turned on in Settings → Account. One list for the switch's
 * description, the payload's keys (a unit test holds them equal) and the
 * privacy notice's section, so none of the three can say less than is sent.
 *
 * An error message can quote what it failed on: a file's path, a song's title,
 * a URL with a key in it. So a message is kept only after `scrubMessage`:
 * anything quoted, any path, address, URL or long number is replaced by a
 * placeholder, and a stack keeps only the app's own file names and line
 * numbers. What remains says where the app failed and how, not on what.
 */

import { tr } from './i18n'

/** What one report carries besides its errors, in words an operator reads. */
export const ERROR_REPORT_FIELDS = {
  get installId() { return tr('random ID') },
  get version() { return tr('version') },
  get platform() { return tr('operating system') },
  get arch() { return tr('processor') },
  get source() { return tr('install source') }
} as const

/** What each error in a report carries. */
export const ERROR_FIELDS = {
  get where() { return tr('where in the app') },
  get message() { return tr('error message') },
  get stack() { return tr('code location') },
  get count() { return tr('how often') },
  get firstAt() { return tr('first seen') },
  get lastAt() { return tr('last seen') }
} as const

/** "After an error: error message, where in the app, ..." for the Account page. */
export const errorReportDescription = (): string =>
  tr('After an error: {fields}', {
    fields: [ERROR_FIELDS.message, ERROR_FIELDS.where, ERROR_REPORT_FIELDS.version, ERROR_REPORT_FIELDS.platform].join(', ')
  })

/** The part of the app an error came from. */
export type ErrorWhere = 'main' | 'operator' | 'output' | 'stream' | 'engine' | 'crash'

export const ERROR_WHERE: ErrorWhere[] = ['main', 'operator', 'output', 'stream', 'engine', 'crash']

/** One error as kept and sent, counted rather than repeated. */
export interface ErrorEntry {
  where: ErrorWhere
  message: string
  stack: string
  count: number
  /** Epoch ms. */
  firstAt: number
  lastAt: number
}

export interface ErrorReportPayload {
  installId: string
  version: string
  platform: string
  arch: string
  source: string
  errors: ErrorEntry[]
}

export const MAX_MESSAGE = 300
export const MAX_STACK = 1200
export const MAX_FRAMES = 8
/** Distinct errors kept between sends; a loop of new ones cannot grow the file without bound. */
export const MAX_ENTRIES = 50

/**
 * An IPC key ("library:save") or a code name ('title'): kept when quoted, since
 * it names the app's own part. A capitalised word could be a song's title, so
 * only a lower-case start or a key with a colon is kept.
 */
const OWN_NAME = /^(?:[a-z][\w-]*|[A-Za-z][\w-]*(?::[A-Za-z][\w-]*)+)$/

/** A picture's, clip's, song's or document's file name standing in a message without quotes. The app's own files are .json. */
const FILE_NAME =
  /[^\s"'“”‘’<>:|?*\\/]+\.(?:png|jpe?g|gif|webp|bmp|heic|svg|tiff?|mp4|m4v|mov|mkv|webm|avi|mp3|m4a|wav|aac|flac|ogg|pdf|pptx?|key|docx?|txt|rtf|csv|xlsx?|xml|pro[56]?|zip|as(?:bak|bible|item|layout|lic|sched|svc|theme|tpl))\b/gi

/**
 * The message with everything that could be the church's own replaced.
 *
 * Paths, URLs, email addresses, quoted text other than the app's own names,
 * file names, and numbers of five or more digits (ids, sizes that identify a
 * file) go. A name with a space in it is cut whole only in quotes, so a
 * message that names something quotes it.
 */
export function scrubMessage(raw: string): string {
  let text = raw.split(/\r?\n/)[0] ?? ''
  text = text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>)]+/gi, '<url>')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
    .replace(/(["'`“‘])(.*?)(["'`”’])/g, (_all, open: string, inner: string, close: string) =>
      OWN_NAME.test(inner) ? `${open}${inner}${close}` : `${open}…${close}`
    )
    .replace(/(?:\b[A-Za-z]:)?(?:[\\/][^\\/\s"'`<>:|?*]+){2,}[\\/]?/g, '<path>')
    .replace(/\b[A-Za-z]:\\[^\s"'`]*/g, '<path>')
    .replace(FILE_NAME, '<file>')
    .replace(/\b\d{5,}\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE - 1)}…` : text
}

/**
 * The stack's frames inside the app's own code: function name, file name and
 * line, with every folder above the file dropped. Frames in Node, Electron or
 * a dependency say nothing about this app's mistake and could name a folder.
 */
export function scrubStack(raw: string): string {
  const frames: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*at\s+(?:(.+?)\s+\()?(.*?):(\d+):(\d+)\)?\s*$/)
    if (!m) continue
    const [, fn, file, row, col] = m
    if (/node_modules|node:|electron\/js2c|^internal\//.test(file)) continue
    const name = file.split(/[\\/]/).pop()?.split('?')[0] ?? ''
    if (!/^[\w.-]+\.(?:js|mjs|cjs|ts|tsx)$/.test(name)) continue
    const fnName = fn && /^[\w$.<>[\] ]{1,80}$/.test(fn) ? fn.replace(/^async /, '') : '<anonymous>'
    frames.push(`${fnName} ${name}:${row}:${col}`)
    if (frames.length >= MAX_FRAMES) break
  }
  const text = frames.join('\n')
  return text.length > MAX_STACK ? text.slice(0, MAX_STACK) : text
}

/** Two errors are one when they happened in the same place, in the same way. */
export function errorKey(where: ErrorWhere, message: string, stack: string): string {
  return `${where}|${message.replace(/\d+/g, '#')}|${stack.split('\n')[0] ?? ''}`
}
