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
 * The sheet's rows, given the times this recording actually ran them at.
 *
 * A church prints one row per part of the morning and the app is handed that;
 * what the app must not be handed is a row per five minutes of ground truth.
 * So the printed rows keep their names and their order, and each is given the
 * moment the recording reached that part.
 *
 * Walked in order, both at once: a run of the recording that matches the row
 * being looked for opens that row, and anything else is part of the row
 * already open. A row the day never reached is left out — a Sunday with no
 * testimony does not print one.
 */
export const rowsForRecording = (truth: Heard, rows: SheetRow[]): Array<SheetRow & { at: number }> => {
  const heard = (truth.segments ?? []).filter(
    (s, i, all) => i === 0 || s.kind !== all[i - 1].kind || s.at - all[i - 1].at > 600
  )
  /** Each stretch of the recording, with how long it ran. */
  const runs = heard.map((p, i) => ({
    ...p,
    seconds: (heard[i + 1]?.at ?? truth.duration) - p.at
  }))

  /*
   * The rows before the camera claim no part of the recording.
   *
   * The workers' prayer meeting is a prayer and Sunday school is teaching, so
   * left in the search they take the first prayer and the first quiet stretch
   * they find — one Sunday had "Sunday School" claiming minute 84 and Praise &
   * Worship pushed to minute 56. They happened before the stream started, and
   * are laid out backwards from where it does.
   */
  const shown = rows.filter((r) => r.streamed !== false)
  const before = rows.filter((r) => r.streamed === false)

  /*
   * Each row takes the longest stretch of its kind, and the rows are then put
   * in the order the morning actually ran them.
   *
   * A printed sheet is a plan, and a service is not obliged to keep to its
   * order. One thanksgiving Sunday ran the birthdays after the sermon rather
   * than before, and matching strictly forwards let that row take minute 122
   * and leave "The WORD" and the thanksgiving set with nothing after it — a
   * service handed a sheet with no sermon in it, so nothing listened for
   * scripture through the preaching.
   *
   * Longest rather than first, because a service says a thing briefly before
   * it says it properly: that same morning had a two-minute exhortation at
   * minute 33 and the sermon proper, thirty-two minutes of it, at minute 66.
   */
  const taken = new Set<number>()
  const out: Array<SheetRow & { at: number }> = []
  for (const row of shown) {
    let best = -1
    runs.forEach((run, i) => {
      if (taken.has(i) || run.kind !== row.kind) return
      if (best < 0 || run.seconds > runs[best].seconds) best = i
    })
    if (best < 0) continue
    taken.add(best)
    out.push({ ...row, at: runs[best].at })
  }
  out.sort((a, b) => a.at - b.at)
  if (!out.length) return out
  out.sort((a, b) => a.at - b.at)

  let edge = out[0].at
  const lead = []
  for (const row of [...before].reverse()) {
    edge -= row.minutes * 60
    lead.unshift({ ...row, at: edge })
  }
  return [...lead, ...out]
}
