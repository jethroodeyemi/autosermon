import type { SegmentKind } from '../../src/shared/types'

/**
 * The orders of service this church actually prints, and how a recording maps
 * onto one.
 *
 * The replay used to build its running order out of the ground truth directly,
 * five minutes at a time, which produced sheets of sixteen and twenty-five
 * items: "Opening Worship", "Sermon", "Opening Prayer", "Welcome and
 * Announcements", "Offering", "Prayer for the Offering", "Worship",
 * "Testimonies", "Worship" — a level of detail no church prints and the app
 * will never be given. The real sheet has seven rows.
 *
 * Measuring against a sheet nobody would print makes the task both harder and
 * different from the one that matters, so the replay is given the church's own
 * order of service instead, with the recording's own timings.
 *
 * Shared between the suite that runs the replays and the scorer that reads
 * them, so the two cannot disagree about what the app was given.
 */

/**
 * The regular Sunday morning service.
 *
 * `streamed: false` marks the rows that happen before the camera does — the
 * workers' prayer meeting and Sunday school are timed and nothing else, which
 * is the church's own answer: it does not stream them or put anything on a
 * screen for them. Detection begins at Praise & Worship.
 */
export interface SheetRow {
  minutes: number
  name: string
  kind: SegmentKind
  /** Rows that happen before the camera does. */
  streamed?: boolean
}

export interface Heard {
  duration: number
  segments: Array<{ at: number; kind: string; name: string }>
}

export const SUNDAY: SheetRow[] = [
  { minutes: 15, name: "Worker's Prayer Meeting", kind: 'prayer', streamed: false },
  { minutes: 20, name: 'Sunday School', kind: 'other', streamed: false },
  { minutes: 20, name: 'Praise & Worship', kind: 'praise' },
  { minutes: 10, name: 'Prayer Session', kind: 'prayer' },
  { minutes: 5, name: 'Welcoming, Announcement & Offerings', kind: 'welcome' },
  { minutes: 30, name: 'The WORD', kind: 'word' },
  { minutes: 5, name: 'Closing Prayers, Pastoral Blessing, Benediction & Closing Songs', kind: 'closing' }
]

/** The first Sunday of the month. No Sunday school; a thanksgiving set before the close. */
export const THANKSGIVING: SheetRow[] = [
  { minutes: 15, name: "Worker's Prayer Meeting", kind: 'prayer', streamed: false },
  { minutes: 20, name: 'Praise & Worship', kind: 'praise' },
  { minutes: 10, name: 'Prayer Session', kind: 'prayer' },
  { minutes: 10, name: 'Welcoming, Announcement & Offerings, Testimony', kind: 'testimony' },
  { minutes: 10, name: 'Our Family Specials: Baby dedication, Marriage, & Birthdays', kind: 'specials' },
  { minutes: 30, name: 'The WORD', kind: 'word' },
  { minutes: 15, name: 'Thanksgiving Celebration', kind: 'thanksgiving' },
  { minutes: 10, name: 'Closing Prayers, Pastoral Blessing, Benediction & Closing Songs', kind: 'closing' }
]

/** The midweek Bible service. */
export const MIDWEEK: SheetRow[] = [
  { minutes: 20, name: 'Praise & Worship', kind: 'praise' },
  { minutes: 10, name: 'Prayer Session', kind: 'prayer' },
  { minutes: 35, name: 'The WORD', kind: 'word' },
  { minutes: 10, name: 'Communion', kind: 'communion' },
  { minutes: 5, name: 'Closing Prayers and Benediction', kind: 'closing' }
]

/**
 * A meeting that is none of those — a seminar, a workshop, a parents' evening.
 *
 * The church has no printed order for these, so the app is given the shape one
 * would have: singing, a welcome, the teaching, prayer, a close.
 */
export const MEETING: SheetRow[] = [
  { minutes: 15, name: 'Praise & Worship', kind: 'praise' },
  { minutes: 10, name: 'Welcome & Announcements', kind: 'welcome' },
  { minutes: 45, name: 'Teaching', kind: 'word' },
  { minutes: 15, name: 'Prayer', kind: 'prayer' },
  { minutes: 5, name: 'Closing', kind: 'closing' }
]

/**
 * Which order of service a recording was.
 *
 * From what the day actually held rather than from a list kept by hand: a
 * thanksgiving set makes it the first Sunday of the month, communion or a
 * Bible study makes it the midweek service, and a service whose teaching is a
 * seminar is not a Sunday service at all.
 */
export const sheetFor = (truth: Heard): { name: string; rows: SheetRow[] } => {
  const parts = truth.segments ?? []
  const has = (kind: string): boolean => parts.some((s) => s.kind === kind)
  const named = (re: RegExp): boolean => parts.some((s) => re.test(s.name ?? ''))
  if (has('thanksgiving')) return { name: 'thanksgiving', rows: THANKSGIVING }
  if (has('communion') || named(/\bbible study\b/i)) return { name: 'midweek', rows: MIDWEEK }
  if (named(/\bseminar\b|\bworkshop\b|\bparenting\b|\bpanel\b|\bq\s*&\s*a\b/i)) return { name: 'meeting', rows: MEETING }
  return { name: 'sunday', rows: SUNDAY }
}

/**
 * The printed order of service, laid out on the recording's clock.
 *
 * The sheet is the ground truth for what runs and in what order — it is the
 * paper the church works from, and the app is handed it before a note is sung.
 * An earlier version of this built the running order out of the ground truth
 * instead and used the sheet only for names, which meant reordering the
 * church's own programme to match whatever the recogniser had segmented: one
 * thanksgiving Sunday had the birthdays lifted to the end because that is
 * where a five-minute chunk happened to mention them, and rows the truth never
 * detected were dropped altogether, so the sheet came to two thirds of its
 * printed length.
 *
 * So: every row, in the order it is printed, for as long as it is printed for.
 * The first streamed row begins where the recording does, and the rows before
 * the camera — the workers' prayer meeting, Sunday school — run up to it, which
 * is why their times come out negative. They are in the sheet because the
 * church times them; they are not in the recording because it does not stream
 * them.
 *
 * A service that overruns its plan therefore drifts from this, which is the
 * honest thing: that is what a printed sheet does on a Sunday, and coping with
 * it is the app's job rather than the harness's.
 */
export const printedSchedule = (rows: SheetRow[]): Array<SheetRow & { at: number }> => {
  const first = rows.findIndex((r) => r.streamed !== false)
  const start = first < 0 ? 0 : first
  const out: Array<SheetRow & { at: number }> = []

  let at = 0
  for (let i = start; i < rows.length; i += 1) {
    out.push({ ...rows[i], at })
    at += rows[i].minutes * 60
  }
  at = 0
  for (let i = start - 1; i >= 0; i -= 1) {
    at -= rows[i].minutes * 60
    out.unshift({ ...rows[i], at })
  }
  return out
}
