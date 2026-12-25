/**
 * Messages: fill-ins, dismissal and the samples. The pure part.
 *
 * Shared by the main process (which holds the layer and dismisses what has
 * run its time), the renderer (which fills the live fill-ins as it paints)
 * and the unit tests. The browser display carries its own copy of the
 * tokeniser in server/pages.ts; the tests pin the two together.
 */
import { tr, trx } from './i18n'
import type { Id, Layer, Message, MessageTheme, ProgramMessage, Slide, TextLayer, TextStyle } from './types'
import { CANVAS, defaultTextStyle } from './defaults'
import { DEFAULT_SCROLL, paintableSlide } from './props'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/* ---------------------------------------------------------------- tokens */

/**
 * A fill-in: `{` a name of up to 32 letters, digits, spaces, `_` or `-` `}`,
 * or `{Timer: ` and the name of a timer, which can hold anything but a brace.
 *
 * Narrow on purpose, so an ordinary brace in a message ("{ }", "{a, b}") is
 * left as it is rather than read as a fill-in nobody can fill.
 */
const TOKEN = /\{(timer\s*:\s*[^{}\s][^{}]{0,59}|[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]{0,31})\}/giu
const NAMED_TIMER = /^timer\s*:\s*(.+)$/i

/** The two fill-ins the app supplies itself, kept current on the screens. */
export const LIVE_TOKENS = ['Timer', 'Clock'] as const
export type LiveToken = 'timer' | 'clock'

export type MessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'field'; name: string }
  /** `timer`: the name of a timer ({Timer: Welcome}); without one, the Session timer. */
  | { kind: 'live'; token: LiveToken; timer?: string }

/** The fill-in that shows a timer: one by its name, or the Session timer. */
export const timerToken = (name?: string): string => (name ? `{Timer: ${name}}` : '{Timer}')

const liveOf = (name: string): LiveToken | null => {
  const key = name.trim().toLowerCase()
  return key === 'timer' ? 'timer' : key === 'clock' ? 'clock' : null
}

/** The message split into words, fill-ins and live values, in order. */
export const messageParts = (text: string): MessagePart[] => {
  const parts: MessagePart[] = []
  let last = 0
  TOKEN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN.exec(text)) !== null) {
    if (match.index > last) parts.push({ kind: 'text', text: text.slice(last, match.index) })
    const name = match[1].trim()
    const timer = NAMED_TIMER.exec(name)?.[1]
    const live = liveOf(name)
    parts.push(timer ? { kind: 'live', token: 'timer', timer } : live ? { kind: 'live', token: live } : { kind: 'field', name })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) })
  return parts
}

/** The fill-ins the operator types a value for, each once, in the order they appear. */
export const messageFields = (text: string): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of messageParts(text)) {
    if (part.kind !== 'field') continue
    const key = part.name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(part.name)
  }
  return out
}

/** The words with a timer under its new name, wherever they show it. */
export const withTimerRenamed = (text: string, from: string, to: string): string =>
  text.replace(TOKEN, (token, name: string) =>
    NAMED_TIMER.exec(name.trim())?.[1].toLowerCase() === from.trim().toLowerCase() ? timerToken(to) : token
  )

/** Whether the message has a value that changes while it is up. */
export const messageIsLive = (text: string): boolean => messageParts(text).some((p) => p.kind === 'live')

/** The value typed for a fill-in; names match whatever their case. */
export const fieldValue = (values: Record<string, string>, name: string): string => {
  if (typeof values[name] === 'string') return values[name]
  const key = name.toLowerCase()
  const found = Object.keys(values).find((k) => k.toLowerCase() === key)
  return found ? values[found] : ''
}

/** Longest value kept for one fill-in, the same cap the desk saves with. */
export const FIELD_VALUE_MAX = 200

/**
 * Values for a message's fill-ins from outside the desk: the LAN API and the
 * phone page.
 *
 * One per fill-in, stored under the fill-in's own name whatever case the
 * caller used, trimmed and capped. Anything that is not one of the message's
 * fill-ins is dropped, so nothing a caller on the church wi-fi makes up ends
 * up saved with the message. A number is read as its digits (a room number
 * from a script). Null when `raw` is not an object at all.
 */
export const messageValuesFrom = (text: string, raw: unknown): Record<string, string> | null => {
  if (!isRecord(raw)) return null
  const out: Record<string, string> = {}
  for (const field of messageFields(text)) {
    const key = Object.keys(raw).find((k) => k === field) ?? Object.keys(raw).find((k) => k.toLowerCase() === field.toLowerCase())
    const value = key === undefined ? undefined : raw[key]
    const typed = typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
    out[field] = typed.trim().slice(0, FIELD_VALUE_MAX)
  }
  return out
}

/** The fill-ins with nothing typed for them, in the order they appear. */
export const missingFields = (text: string, values: Record<string, string>): string[] =>
  messageFields(text).filter((field) => !fieldValue(values, field).trim())

/** The timer as the screens show it: 4:05, 1:02:03, -0:12. */
export const formatTimer = (seconds: number): string => {
  const neg = seconds < 0
  const s = Math.abs(Math.trunc(Number.isFinite(seconds) ? seconds : 0))
  const pad = (n: number): string => (n < 10 ? `0${n}` : String(n))
  const body = s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`
  return neg ? `-${body}` : body
}

/** The time of day, the way this computer writes it. */
export const formatClock = (date: Date): string =>
  date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/**
 * Room kept for a live value, in `ch`.
 *
 * A live value changes width as it counts — 10:00 becomes 9:59 — and in a
 * scrolling message that would change the length of the loop every second
 * and make the text jump. The value sits in a box at least this wide, so the
 * length only changes when the value outgrows it (a timer past the hour).
 */
export const liveTokenWidth = (token: LiveToken, value: string): number =>
  Math.max(token === 'timer' ? 6 : 8, value.length)

/** The message as plain words, every fill-in filled. A timer that has gone is blank. */
export const fillMessage = (
  text: string,
  values: Record<string, string>,
  live: { timer: string; clock: string; named?: (timer: string) => string }
): string =>
  messageParts(text)
    .map((part) => {
      if (part.kind === 'text') return part.text
      if (part.kind === 'field') return fieldValue(values, part.name)
      return part.timer ? (live.named?.(part.timer) ?? '') : live[part.token]
    })
    .join('')

/* ------------------------------------------------------------- dismissal */

export const DISMISS_MAX_SECONDS = 3600

/** A stored dismissal forced into shape: 'manual', or whole seconds from 1 to an hour. */
export const coerceDismiss = (v: unknown): 'manual' | number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'manual'
  return Math.min(DISMISS_MAX_SECONDS, Math.max(1, Math.round(v)))
}

/** When a message shown at `at` takes itself down, or null when it waits to be taken down. */
export const dismissAt = (dismiss: Message['dismiss'], at: number): number | null => {
  const seconds = coerceDismiss(dismiss)
  return seconds === 'manual' ? null : at + seconds * 1000
}

/** The messages whose time is up at `now`. */
export const expiredMessages = (list: readonly ProgramMessage[], now: number): string[] =>
  list.filter((m) => m.until !== null && m.until <= now).map((m) => m.id)

/* ------------------------------------------------------ program messages */

export const isMessageUp = (list: readonly ProgramMessage[], id: string): boolean => list.some((m) => m.id === id)

/**
 * The text box a theme puts the words in: the one it names when that is
 * still a text box, else its first text box, else none.
 */
export const messageTextLayerId = (slide: Slide, named: string | null): string | null => {
  const texts = slide.layers.filter((l): l is TextLayer => l.kind === 'text')
  return texts.find((l) => l.id === named)?.id ?? texts[0]?.id ?? null
}

/** What goes on the screens for a message in a theme, shown at `now`. */
export const programMessageOf = (
  message: Message,
  theme: MessageTheme,
  values: Record<string, string>,
  now: number
): ProgramMessage => ({
  id: message.id,
  name: message.name,
  text: message.text,
  values,
  slide: theme.slide,
  textLayerId: messageTextLayerId(theme.slide, theme.textLayerId),
  at: now,
  until: dismissAt(message.dismiss, now)
})

/**
 * Puts a message up, above the others.
 *
 * Shown again while it is up — new values typed, say — it keeps its place and
 * its clock, so nothing restarts, and its dismissal counts from now.
 */
export const withMessageShown = (list: readonly ProgramMessage[], entry: ProgramMessage): ProgramMessage[] => {
  const current = list.find((m) => m.id === entry.id)
  if (!current) {
    const at = list.reduce((latest, m) => Math.max(latest, m.at + 1), entry.at)
    return [...list, { ...entry, at, until: entry.until === null ? null : entry.until + (at - entry.at) }]
  }
  return list.map((m) => (m.id === entry.id ? { ...entry, at: current.at } : m))
}

export const withMessageHidden = (list: readonly ProgramMessage[], id: string): ProgramMessage[] =>
  list.filter((m) => m.id !== id)

/** One message entry from outside (a sync peer), or null when it cannot be painted. */
export const coerceProgramMessage = (v: unknown): ProgramMessage | null => {
  if (!isRecord(v)) return null
  if (typeof v.id !== 'string' || !v.id || !paintableSlide(v.slide)) return null
  const values: Record<string, string> = {}
  if (isRecord(v.values)) for (const [k, val] of Object.entries(v.values)) if (typeof val === 'string') values[k] = val
  return {
    id: v.id,
    name: typeof v.name === 'string' ? v.name : tr('Message'),
    text: typeof v.text === 'string' ? v.text : '',
    values,
    slide: v.slide,
    textLayerId: typeof v.textLayerId === 'string' ? v.textLayerId : null,
    at: typeof v.at === 'number' && Number.isFinite(v.at) ? v.at : Date.now(),
    until: typeof v.until === 'number' && Number.isFinite(v.until) ? v.until : null
  }
}

/* --------------------------------------------------------------- samples */

const base = (id: string, name: string, rect: Layer['rect']) => ({
  id,
  name,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false
})

const bar = (id: string, rect: Layer['rect'], fill: string, name = tr('Bar')): Layer => ({
  ...base(id, name, rect),
  kind: 'shape',
  shape: 'rectangle',
  fill,
  stroke: null,
  radius: 0
})

const words = (id: string, rect: Layer['rect'], style: Partial<TextStyle>, scroll = false): TextLayer => ({
  ...base(id, tr('Message text'), rect),
  kind: 'text',
  text: tr('Message text'),
  style: defaultTextStyle({ autofit: 'off', padding: 12, ...style }),
  highlights: [],
  linkedKey: null,
  ...(scroll ? { scroll: { ...DEFAULT_SCROLL, speed: 150, featherStart: 3, featherEnd: 3, gap: 320 } } : {})
})

const themeSlide = (id: string, layers: Layer[]): Slide => ({
  id: `${id}-slide`,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'fade', duration: 600 },
  layers
})

/**
 * The message themes a new library opens with: a ticker along the bottom, a
 * banner across the top, a notice in the corner and an alert across the
 * middle of everything. Each has the one text box the message goes in. Laid
 * down whole when there is no file, like the sample props; a library from
 * before gets the ones it has not seen, once (MESSAGE_THEMES_ADDED_IN).
 */
export const sampleMessageThemes = (now = Date.now()): MessageTheme[] => {
  const W = CANVAS.width
  const H = CANVAS.height
  return [
    {
      id: 'msgtheme-bottom-ticker',
      name: tr('Bottom ticker'),
      textLayerId: 'msgtheme-bottom-ticker-text',
      createdAt: now,
      updatedAt: now,
      slide: themeSlide('msgtheme-bottom-ticker', [
        bar('msgtheme-bottom-ticker-bar', { x: 0, y: H - 100, w: W, h: 100 }, 'rgba(0,0,0,.84)'),
        words(
          'msgtheme-bottom-ticker-text',
          { x: 0, y: H - 100, w: W, h: 100 },
          { fontSize: 46, fontWeight: 700, align: 'left' },
          true
        )
      ])
    },
    {
      id: 'msgtheme-top-banner',
      name: tr('Top banner'),
      textLayerId: 'msgtheme-top-banner-text',
      createdAt: now,
      updatedAt: now,
      slide: themeSlide('msgtheme-top-banner', [
        bar('msgtheme-top-banner-bar', { x: 0, y: 0, w: W, h: 120 }, 'rgba(24,32,64,.92)'),
        words('msgtheme-top-banner-text', { x: 60, y: 0, w: W - 120, h: 120 }, {
          fontSize: 50,
          fontWeight: 600,
          autofit: 'shrink'
        })
      ])
    },
    // A card in the top right corner with a gold edge: a nursery call, a car with its lights on.
    {
      id: 'msgtheme-corner-notice',
      name: tr('Corner notice'),
      textLayerId: 'msgtheme-corner-notice-text',
      createdAt: now,
      updatedAt: now,
      slide: themeSlide('msgtheme-corner-notice', [
        bar('msgtheme-corner-notice-card', { x: W - 700, y: 60, w: 640, h: 190 }, 'rgba(8,12,20,.88)', tr('Card')),
        bar('msgtheme-corner-notice-edge', { x: W - 700, y: 60, w: 10, h: 190 }, '#f5b942', tr('Accent')),
        words('msgtheme-corner-notice-text', { x: W - 666, y: 60, w: 586, h: 190 }, {
          fontFamily: 'Inter',
          fontSize: 42,
          fontWeight: 600,
          align: 'left',
          lineHeight: 1.2,
          autofit: 'shrink'
        })
      ])
    },
    // Everything dimmed and the words large on a red band: for what everyone must see now.
    {
      id: 'msgtheme-alert',
      name: tr('Alert'),
      textLayerId: 'msgtheme-alert-text',
      createdAt: now,
      updatedAt: now,
      slide: themeSlide('msgtheme-alert', [
        bar('msgtheme-alert-scrim', { x: 0, y: 0, w: W, h: H }, 'rgba(0,0,0,.6)', tr('Scrim')),
        bar('msgtheme-alert-band', { x: 0, y: 380, w: W, h: 320 }, 'rgba(190,24,36,.94)', trx('stripe', 'Band')),
        words('msgtheme-alert-text', { x: 140, y: 380, w: W - 280, h: 320 }, {
          fontFamily: 'Inter',
          fontSize: 76,
          fontWeight: 700,
          lineHeight: 1.15,
          autofit: 'shrink'
        })
      ])
    }
  ]
}

/**
 * The sample message themes by the message-themes-file version that first
 * shipped them; a library written before is given the ones it has never had,
 * once (library.ts). The ticker and the banner shipped with the file.
 */
export const MESSAGE_THEMES_ADDED_IN: Readonly<Record<Id, number>> = {
  'msgtheme-corner-notice': 2,
  'msgtheme-alert': 2
}

/** The messages a new library opens with, one of them with a fill-in and one with the timer. */
export const sampleMessages = (now = Date.now()): Message[] => [
  {
    id: 'msg-announcement',
    name: tr('Announcement'),
    text: tr("There are no children's classes today"),
    themeId: 'msgtheme-bottom-ticker',
    dismiss: 'manual',
    values: {},
    createdAt: now,
    updatedAt: now
  },
  {
    id: 'msg-nursery',
    name: tr('Nursery call'),
    text: tr('Parent of {Child}, please come to the nursery'),
    themeId: 'msgtheme-corner-notice',
    dismiss: 30,
    values: {},
    createdAt: now,
    updatedAt: now
  },
  {
    id: 'msg-starting',
    name: tr('Starting soon'),
    text: tr('The service begins in {Timer}'),
    themeId: 'msgtheme-top-banner',
    dismiss: 'manual',
    values: {},
    createdAt: now,
    updatedAt: now
  }
]
