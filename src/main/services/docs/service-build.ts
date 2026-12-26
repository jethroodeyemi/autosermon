/**
 * Turning a folder of documents into a Sunday.
 *
 * What a church sends before a service is not one file. It is a run sheet and
 * three or four song sheets, and the relationships between them are written
 * nowhere except in their names and headings: "List for 1st Service" belongs to
 * the eight o'clock, "2nd service thanksgiving" belongs to the thanksgiving
 * item of the ten o'clock. A human reads that in a second and it is the entire
 * reason importing them one at a time leaves an operator with a pile of
 * unfiled songs and a schedule pointing at nothing.
 *
 * So they are read together. The run sheet gives the order and the clock; each
 * song sheet is matched to the service and the part of the service it names;
 * and what comes out is a playlist per service whose items sit in the order
 * they will be needed, with the schedule pointing at them.
 */
import { tr, trn } from '../../../shared/i18n'
import type { Id, Playlist, Schedule, SegmentKind, ServiceItem, Session } from '@shared/types'
import { SCHEDULE_VERSION } from '@shared/types'
import { makeId } from '@shared/defaults'
import { serviceNumber } from './other-words'
import { DEFAULT_LINES_PER_SLIDE, looksLikeSongSheet, songbookFromText } from './songbook'
import {
  looksLikeServicePlan,
  planToSessions,
  readServicePlans,
  segmentKind,
  type ServicePlan
} from './service-plan'

/** One document handed to the builder, already read. */
export interface SourceDocument {
  /** File name, which often carries the only clue about which service it is for. */
  name: string
  text: string
  /** Table cells, for the documents that have them. Empty for Word files. */
  rows?: string[][]
}

export interface BuiltService {
  schedules: Schedule[]
  items: ServiceItem[]
  playlists: Playlist[]
  warnings: string[]
}

/* ------------------------------------------------------------- matching */

/**
 * Which service a sheet is for: 1 for the first, 2 for the second, 0 for "any".
 *
 * Read from the title and the file name together, because the two disagree
 * often enough to matter — a file called `2nd_service_thanksgiving.docx` opens
 * with "Trudy's list 2nd service thanksgiving", and a file called
 * `List_for_1st_Service_Revised.pdf` opens with the same words. Either alone
 * would be enough on a good day and neither is enough on a real one.
 */
export const serviceOrdinal = (name: string, text: string): number => {
  /*
   * Separators become spaces before anything is matched.
   *
   * A file name is not a sentence: `List_for_1st_Service.pdf` has no word
   * boundary between the underscore and the "1", because an underscore is a
   * word character. Every ordinal in a file name went unread for that reason,
   * and file names are where churches put this.
   */
  const head = `${name} ${text.split('\n').slice(0, 3).join(' ')}`
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
  if (/\b(?:2nd|second)\b[^,;]{0,20}\bservice\b|\bservice\b[^,;]{0,12}\b(?:2nd|second)\b/.test(head)) return 2
  if (/\b(?:1st|first)\b[^,;]{0,20}\bservice\b|\bservice\b[^,;]{0,12}\b(?:1st|first)\b/.test(head)) return 1
  return serviceNumber(head)
}

/**
 * Which part of the service a song sheet belongs to.
 *
 * A choir's sheets are titled by the moment they are sung at — "Praise Worship
 * list", "1ST SERVICE THANKSGIVING PRAISE" — and that title is what says
 * whether these songs open the service or close it. Anything that names
 * neither is treated as praise, which is where most songs on a Sunday are.
 */
export const sheetSegment = (name: string, text: string): SegmentKind => {
  const head = `${name} ${text.split('\n').slice(0, 3).join(' ')}`
  const kind = segmentKind(head.replace(/[_-]+/g, ' '))
  return kind === 'other' || kind === 'word' ? 'praise' : kind
}

/* -------------------------------------------------------------- building */

/** A sheet of songs, once it has been placed. */
interface PlacedSheet {
  ordinal: number
  segment: SegmentKind
  items: ServiceItem[]
}

/**
 * Reads every document at once and assembles the service.
 *
 * `perSlide` is the choir's own convention for how much of a song goes on one
 * slide; two lines is what most churches use and what this one does.
 */
export const buildService = (
  documents: SourceDocument[],
  perSlide = DEFAULT_LINES_PER_SLIDE
): BuiltService => {
  const warnings: string[] = []
  const plans: ServicePlan[] = []
  const sheets: PlacedSheet[] = []

  for (const doc of documents) {
    if (!doc.text.trim()) {
      warnings.push(`${doc.name}: ${tr('no readable text.')}`)
      continue
    }

    const rows = doc.rows ?? []
    if (rows.length && looksLikeServicePlan(rows)) {
      plans.push(...readServicePlans(rows))
      continue
    }

    if (!looksLikeSongSheet(doc.text)) {
      warnings.push(`${doc.name}: ${tr('not a run sheet or song sheet. Imported as is.')}`)
      continue
    }

    const segment = sheetSegment(doc.name, doc.text)
    const ordinal = serviceOrdinal(doc.name, doc.text)
    const book = songbookFromText(doc.text, doc.name, perSlide, [segmentTag(segment)])
    warnings.push(...book.warnings)
    if (book.items.length) sheets.push({ ordinal, segment, items: book.items })
  }

  if (!plans.length && !sheets.length) {
    return { schedules: [], items: [], playlists: [], warnings: [...warnings, tr('Nothing could be read from those files.')] }
  }

  /*
   * No run sheet: the songs still go in, as one playlist.
   *
   * A church that only sends the choir's list should not be told to come back
   * with a run sheet. It gets a library and a playlist; the order of service
   * can be imported later and will find the songs already there.
   */
  if (!plans.length) {
    const items = sheets.flatMap((sheet) => sheet.items)
    return {
      schedules: [],
      items,
      playlists: [playlistOf(tr('Songs'), items.map((i) => i.id))],
      warnings
    }
  }

  const items: ServiceItem[] = []
  const playlists: Playlist[] = []
  const schedules: Schedule[] = []

  plans.forEach((plan, index) => {
    const ordinal = ordinalOf(plan.name, index)
    const sessions = planToSessions(plan)

    /*
     * The songs for this service.
     *
     * A sheet that names no service belongs to every service — the praise and
     * worship list is usually sung at both — so it is copied rather than
     * shared. Two services running the same item would otherwise share one
     * arrangement, and an operator reordering the ten o'clock would silently
     * reorder the eight.
     */
    const mine = sheets.filter((sheet) => sheet.ordinal === 0 || sheet.ordinal === ordinal)
    const ordered: Id[] = []

    for (const session of sessions) {
      const kind = session.kind ?? 'other'
      const forSegment = mine.filter((sheet) => sheet.segment === kind)
      const first = ordered.length

      for (const sheet of forSegment) {
        for (const item of sheet.items) {
          // One copy per service, so the two do not share an arrangement.
          const copy = plans.length > 1 ? copyItem(item, plan.name) : item
          items.push(copy)
          ordered.push(copy.id)
        }
      }

      /*
       * The schedule points at what it starts.
       *
       * Without this the countdown runs and nothing appears: the segment knows
       * it is praise and the playlist knows the songs, and only this says which
       * song the praise begins with.
       */
      if (ordered.length > first) {
        session.triggerItemId = ordered[first]
        session.triggerSlideIndex = 0
      }
    }

    // Anything left over — a sheet naming a segment this service does not have.
    for (const sheet of mine) {
      if (sessions.some((s) => (s.kind ?? 'other') === sheet.segment)) continue
      warnings.push(
        `${tr('{service} has no {session} session.', { service: plan.name, session: SEGMENT_WORDS[sheet.segment] })} ${trn(sheet.items.length, '{n} song was added at the end.', '{n} songs were added at the end.')}`
      )
      for (const item of sheet.items) {
        const copy = plans.length > 1 ? copyItem(item, plan.name) : item
        items.push(copy)
        ordered.push(copy.id)
      }
    }

    const playlist = playlistOf(plan.date ? `${plan.name} — ${plan.date}` : plan.name, ordered, plan.date)
    /*
     * And each item that starts a song names the playlist too, under Songs.
     *
     * A session follows only what it names unless a church switches on Follow
     * songs outside the session (18 Oct), and the trigger alone names one song.
     * Without this an imported Sunday sang to blank screens until somebody
     * chose its playlist on every singing item.
     */
    for (const session of sessions) if (session.triggerItemId) session.playlistId = playlist.id
    schedules.push(scheduleOf(plan, sessions))
    playlists.push(playlist)
  })

  return { schedules, items, playlists, warnings }
}

/* ---------------------------------------------------------------- parts */

/** A part of the service as a warning names it. */
const SEGMENT_WORDS: Record<SegmentKind, string> = {
  get praise() { return tr('praise') },
  get prayer() { return tr('prayer') },
  get word() { return tr('word') },
  get thanksgiving() { return tr('thanksgiving') },
  get reading() { return tr('reading') },
  get communion() { return tr('communion') },
  get testimony() { return tr('testimony') },
  get welcome() { return tr('welcome') },
  get offering() { return tr('offering') },
  get specials() { return tr('specials') },
  get closing() { return tr('closing') },
  get other() { return tr('other') }
}

const segmentTag = (kind: SegmentKind): string =>
  kind === 'thanksgiving' ? 'Thanksgiving' : kind === 'closing' ? 'Closing' : 'Praise & Worship'

/** "1st Service" -> 1. Falls back to position when the name says nothing. */
const ordinalOf = (name: string, index: number): number => {
  const match = /^(\d)/.exec(name.trim())
  return match ? Number(match[1]) : index + 1
}

const copyItem = (item: ServiceItem, service: string): ServiceItem => ({
  ...item,
  id: makeId(),
  // The service in the name, so two copies of one song are told apart in a
  // sidebar that shows nothing else about them.
  name: `${item.name} (${service})`,
  slides: item.slides.map((slide) => ({ ...slide, id: makeId() })),
  tags: [...item.tags, service]
})

const scheduleOf = (plan: ServicePlan, sessions: Session[]): Schedule => {
  const now = Date.now()
  return {
    id: makeId(),
    name: plan.date ? `${plan.name} — ${plan.date}` : plan.name,
    sessions,
    createdAt: now,
    updatedAt: now,
    version: SCHEDULE_VERSION
  }
}

const playlistOf = (name: string, itemIds: Id[], date?: string): Playlist => {
  const now = Date.now()
  const playlist: Playlist = { id: makeId(), name, itemIds, createdAt: now, updatedAt: now }
  if (date) playlist.date = date
  return playlist
}
