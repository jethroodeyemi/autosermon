/**
 * Service recordings the church has timed by hand.
 *
 * Everywhere else the ground truth for what part of the service was running
 * comes from the recogniser, which is asked five minutes at a time and is
 * sometimes wrong about it — it once labelled a passing mention of birthdays
 * as the family specials, an hour after they happened. That is a fine way to
 * find the songs and the scripture and a poor way to judge whether the app
 * knew where it was.
 *
 * These are the boundaries somebody sat down and wrote out. Where they exist
 * they are the truth, and the app is scored against them rather than against
 * anything a model inferred.
 */
export interface TimedService {
  /**
   * Where the useful recording starts, in seconds.
   *
   * This service was recorded when the church still streamed Sunday school; it
   * no longer does, so the first twenty and a half minutes are not part of what
   * the app would ever be given.
   */
  from: number
  /** Each block, at its own second of the recording. */
  blocks: Array<{ at: number; name: string; kind: string }>
}

const at = (clock: string): number => {
  const parts = clock.split(':').map(Number)
  return parts.reduce((total, n) => total * 60 + n, 0)
}

export const TIMED: Record<string, TimedService> = {
  /*
   * A regular Sunday morning, from back when Sunday school was streamed.
   *
   * It ran very nearly to its printed sheet: the prayer session took 9:55
   * against a printed 10, the welcome 5:06 against 5, and the sermon 30:24
   * against 30. Only the worship differs, at 18:31 against a printed 20 —
   * which puts every later block about ninety seconds ahead of the paper.
   */
  s13: {
    from: at('20:29'),
    blocks: [
      { at: at('00:00'), name: 'Sunday School', kind: 'other' },
      { at: at('20:29'), name: 'Praise & Worship', kind: 'praise' },
      { at: at('39:00'), name: 'Prayer Session', kind: 'prayer' },
      { at: at('48:55'), name: 'Welcoming, Announcements & Offering', kind: 'welcome' },
      { at: at('54:01'), name: 'The Word', kind: 'word' },
      { at: at('1:24:25'), name: 'Closing Prayers, Benediction & Pastoral Blessing', kind: 'closing' }
    ]
  }
  ,
  /*
   * Another regular Sunday, timed by hand the same way, and streamed from
   * Sunday school again — so the first twenty and a half minutes are once more
   * not part of what the app would be given.
   *
   * The church gave the same boundaries as the service above. That is worth
   * saying plainly rather than assuming: two Sundays running to the same
   * printed order will land close together, and these are the times somebody
   * wrote down for this recording.
   */
  s14: {
    from: at('20:29'),
    blocks: [
      { at: at('00:00'), name: 'Sunday School', kind: 'other' },
      { at: at('20:29'), name: 'Praise & Worship', kind: 'praise' },
      { at: at('39:00'), name: 'Prayer Session', kind: 'prayer' },
      { at: at('48:55'), name: 'Welcoming, Announcements & Offering', kind: 'welcome' },
      { at: at('54:01'), name: 'The Word', kind: 'word' },
      { at: at('1:24:25'), name: 'Closing Prayers, Benediction & Pastoral Blessing', kind: 'closing' }
    ]
  }
}

/** The hand-timed blocks for a service, if anybody wrote them down. */
export const timedBlocks = (service: string): TimedService | null => TIMED[service] ?? null
