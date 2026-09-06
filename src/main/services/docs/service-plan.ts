/**
 * Reading a run sheet into a plan the app can run.
 *
 * A church's order of service is a table: a start and end time, a length in
 * minutes, the item, whoever is leading it and whoever covers for them. One
 * file often holds two services — the same programme against a different
 * clock — and each is its own plan.
 *
 * This is deliberately deterministic. The AI reader handles the sheets that are
 * photographs or prose, but a table that parses is worth more than a table an
 * LLM paraphrased: the times are the app's timers and the item names decide
 * which part of the service the director thinks it is in, so a hallucinated row
 * is a service that runs to the wrong clock.
 */
import type { Session } from '@shared/types'
import { makeId } from '@shared/defaults'

/**
 * What the app does during a stretch of the service.
 *
 * This is the whole point of parsing the sheet: an item called "Praise &
 * Worship" means watch for songs and follow the choir, "The WORD" means listen
 * for scripture, "Prayer Session" means catch the points being prayed. Without
 * it every segment would need an operator to say what it was.
 */
export type SegmentKind =
  | 'praise'
  | 'prayer'
  | 'word'
  | 'thanksgiving'
  | 'welcome'
  | 'offering'
  | 'specials'
  | 'closing'
  | 'other'

/**
 * Which kind an item's name means, in the order the tests have to run.
 *
 * Order matters more than it looks. "Closing Prayers, Pastoral Blessing,
 * Benediction & Closing Songs" contains both "prayer" and "songs", and it is
 * the close of the service; "Worker's Prayer Meeting" contains "prayer" and is
 * not the prayer session the app should be following. The specific patterns
 * therefore come before the general ones.
 */
const KINDS: Array<[RegExp, SegmentKind]> = [
  [/\bclosing\b|\bbenediction\b|\bpastoral blessing\b|\bdismissal\b|\bgrace\b/i, 'closing'],
  [/\bthanksgiving\b|\bofferings? (?:and|&) thanksgiving\b/i, 'thanksgiving'],
  [/\bpraise\s*(?:&|and)?\s*worship\b|\bworship\b|\bpraise\b|\bopening songs?\b|\bcongregational\b/i, 'praise'],
  [/\bsermon\b|\bthe word\b|\bmessage\b|\bpreaching\b|\bexhortation\b|\bbible study\b|\bministration of the word\b/i, 'word'],
  [/\bprayer\b|\bintercession\b|\baltar call\b|\bsupplication\b/i, 'prayer'],
  [/\bwelcom\w*\b|\bannouncement\b|\btestimon\w*\b|\bgreeting\b/i, 'welcome'],
  [/\boffering\b|\btithe\b|\bcollection\b/i, 'offering'],
  [/\bdedication\b|\bbirthday\b|\bmarriage\b|\bspecials?\b|\bchild naming\b/i, 'specials']
]

/** What part of the service an item's name describes. */
export const segmentKind = (name: string): SegmentKind => {
  for (const [pattern, kind] of KINDS) if (pattern.test(name)) return kind
  return 'other'
}

/**
 * A run-sheet row, before it becomes a session.
 *
 * `coordinator` is who leads it and `backup` who covers — both printed on the
 * sheet, both worth keeping, because the operator's screen shows them and an
 * absent leader is the commonest reason a service goes off plan.
 */
export interface PlanItem {
  name: string
  /** 24-hour "HH:MM". */
  start?: string
  end?: string
  minutes: number | null
  coordinator?: string
  backup?: string
  kind: SegmentKind
}

export interface ServicePlan {
  /** "1st Service", from the sheet's own heading. */
  name: string
  date?: string
  /** The year or month theme printed at the top, shown on the operator screen. */
  theme?: string
  items: PlanItem[]
}

/* ---------------------------------------------------------------- times */

const CLOCK = /(\d{1,2})\s*[:.]\s*(\d{2})\s*(AM|PM|A\.M\.|P\.M\.)?/i

/** "08:20AM" as "08:20", or null when the text holds no clock time. */
export const readClock = (raw: string): string | null => {
  const match = CLOCK.exec(raw)
  if (!match) return null
  let hours = Number(match[1])
  const minutes = Number(match[2])
  if (!Number.isFinite(hours) || minutes > 59) return null
  const suffix = match[3]?.replace(/\./g, '').toLowerCase()
  if (suffix === 'pm' && hours < 12) hours += 12
  if (suffix === 'am' && hours === 12) hours = 0
  if (hours > 23) return null
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

const minutesOfDay = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

/** Both ends of "07:45AM - 08:00AM", if the text is a time range. */
const readRange = (raw: string): { start: string; end: string } | null => {
  const parts = raw.split(/\s*(?:-|–|—|to|till|until)\s*/i)
  if (parts.length < 2) return null
  const start = readClock(parts[0])
  const end = readClock(parts.slice(1).join(' '))
  return start && end ? { start, end } : null
}

/* ---------------------------------------------------------------- rows */

/** A row that only labels the columns, not an item of the service. */
const isHeaderRow = (cells: string[]): boolean => {
  const joined = cells.join(' ').toLowerCase()
  return /\btime\b/.test(joined) && /\b(?:minutes?|mins?|duration|programme?|item)\b/.test(joined)
}

/**
 * The service a heading names, if it names one.
 *
 * One PDF holds both the 8am and the 10am, and the only thing separating them
 * is a line saying so. Splitting on it is what stops the second service's rows
 * being appended to the first service's plan.
 */
const SUFFIX: Record<string, string> = { '1': 'st', '2': 'nd', '3': 'rd' }

const readServiceHeading = (cells: string[]): string | null => {
  const text = cells.join(' ').trim()
  /*
   * The ordinal's suffix is optional because it is often not there.
   *
   * Word sets "1st" with a raised "st", and a raised anything sits on its own
   * baseline — so the heading arrives as "1 Service" with a stray "st" on the
   * line above. Requiring the suffix meant neither service was recognised and
   * both services' rows piled into one plan running to two different clocks.
   */
  const ordinal = /^(\d)(?:st|nd|rd|th)?\s+service\b/i.exec(text)
  if (ordinal) return `${ordinal[1]}${SUFFIX[ordinal[1]] ?? 'th'} Service`
  const named = /^((?:first|second|third|morning|evening|midweek)\s+service)\b/i.exec(text)
  if (named) return named[1].replace(/\b\w/g, (c) => c.toUpperCase())
  return null
}

const readTheme = (cells: string[]): string | null => {
  const text = cells.join(' ').trim()
  const match = /\btheme\b[^:]*:\s*(.+)$/i.exec(text)
  return match ? match[1].trim() : null
}

const readDate = (cells: string[]): string | null => {
  const text = cells.join(' ')
  const match =
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i.exec(
      text
    ) ?? /\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+(\d{4})\b/i.exec(text)
  if (!match) return null
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  const monthName = /^\d/.test(match[1]) ? match[2] : match[1]
  const day = /^\d/.test(match[1]) ? match[1] : match[2]
  const month = months.indexOf(monthName.slice(0, 3).toLowerCase()) + 1
  if (!month) return null
  return `${match[3]}-${String(month).padStart(2, '0')}-${String(Number(day)).padStart(2, '0')}`
}

/**
 * One row of the table, if it is one.
 *
 * The shape a run sheet row has is a time, a length and a name; anything that
 * has no time and no length is prose — a heading, a footer, an exhortation
 * about keeping to time — and does not become an item of the service.
 */
const readRow = (cells: string[]): PlanItem | null => {
  if (!cells.length || isHeaderRow(cells)) return null

  let rest = cells.slice()
  let start: string | undefined
  let end: string | undefined

  // The time may be one cell holding a range, or two cells either side of a
  // dash the extractor kept as its own column.
  const range = readRange(rest[0] ?? '')
  if (range) {
    start = range.start
    end = range.end
    rest = rest.slice(1)
  } else {
    const first = readClock(rest[0] ?? '')
    const second = readClock(rest[1] ?? '')
    if (first && second) {
      start = first
      end = second
      rest = rest.slice(2)
    } else if (first) {
      start = first
      rest = rest.slice(1)
    }
  }

  let minutes: number | null = null
  const lead = rest[0]?.trim() ?? ''
  const bare = /^(\d{1,3})$/.exec(lead)
  if (bare) {
    minutes = Number(bare[1])
    rest = rest.slice(1)
  } else {
    // "20 Praise & Worship" — the length ran into the name.
    const merged = /^(\d{1,3})\s+(\D.*)$/.exec(lead)
    if (merged && start) {
      minutes = Number(merged[1])
      rest = [merged[2], ...rest.slice(1)]
    }
  }

  const name = (rest.shift() ?? '').trim()
  if (!name || name.length < 3) return null
  // A row with neither a clock nor a duration is not a row.
  if (!start && minutes === null) return null
  // The total line at the foot of the sheet.
  if (/^\d+$/.test(name)) return null

  if (minutes === null && start && end) {
    const gap = minutesOfDay(end) - minutesOfDay(start)
    if (gap > 0 && gap < 24 * 60) minutes = gap
  }

  const item: PlanItem = { name, minutes, kind: segmentKind(name) }
  if (start) item.start = start
  if (end) item.end = end
  const coordinator = (rest.shift() ?? '').trim()
  const backup = (rest.shift() ?? '').trim()
  // "N/A" is how these sheets write "nobody"; carrying it forward would put it
  // on the operator's screen as a person's name.
  if (coordinator && !/^n\/?a$/i.test(coordinator)) item.coordinator = coordinator
  if (backup && !/^n\/?a$/i.test(backup)) item.backup = backup
  return item
}

/**
 * Every service the sheet describes.
 *
 * Rows accumulate into the service whose heading they last fell under, so a
 * file holding a first and second service comes back as two plans rather than
 * one plan with sixteen items running to two different clocks.
 */
export const readServicePlans = (rows: string[][]): ServicePlan[] => {
  const plans: ServicePlan[] = []
  let current: ServicePlan | null = null
  let date: string | undefined
  let theme: string | undefined

  const open = (name: string): ServicePlan => {
    const plan: ServicePlan = { name, items: [] }
    plans.push(plan)
    return plan
  }

  for (const cells of rows) {
    const heading = readServiceHeading(cells)
    if (heading) {
      current = open(heading)
      continue
    }
    if (!date) date = readDate(cells) ?? undefined
    if (!theme) theme = readTheme(cells) ?? undefined

    const item = readRow(cells)
    if (!item) continue
    if (!current) current = open('Service')
    /*
     * A repeated first item starts the next service.
     *
     * Sheets do not always head their second service, but the clock always
     * gives it away: a row that starts before the one above it has wrapped
     * around to another service rather than gone back in time.
     */
    const previous = current.items[current.items.length - 1]
    if (previous?.start && item.start && minutesOfDay(item.start) < minutesOfDay(previous.start)) {
      current = open(`Service ${plans.length + 1}`)
    }
    current.items.push(item)
  }

  for (const plan of plans) {
    if (date) plan.date = date
    if (theme) plan.theme = theme
  }
  return plans.filter((plan) => plan.items.length > 0)
}

/** True when a run of rows looks like a run sheet rather than anything else. */
export const looksLikeServicePlan = (rows: string[][]): boolean => {
  const items = readServicePlans(rows).flatMap((plan) => plan.items)
  if (items.length < 4) return false
  // A real sheet times its items. Four rows that merely start with a number
  // are a numbered song list.
  return items.filter((item) => item.start).length >= 4
}

/* ------------------------------------------------------------- sessions */

/**
 * The plan as timer sessions.
 *
 * `Session` is what the app already runs a service against — the countdown, the
 * next-up list, the triggers — so a plan becomes one of those rather than a
 * parallel structure that would have to be kept in step with it.
 */
export const planToSessions = (plan: ServicePlan): Session[] =>
  plan.items.map((item) => {
    const session: Session = {
      id: makeId(),
      name: item.name,
      duration: Math.max(60, (item.minutes ?? 5) * 60),
      kind: item.kind,
      triggerItemId: null,
      triggerSlideIndex: null,
      triggered: false
    }
    if (item.start) session.start = item.start
    if (item.coordinator) session.minister = item.coordinator
    if (item.backup) session.notes = `Back-up: ${item.backup}`
    return session
  })
