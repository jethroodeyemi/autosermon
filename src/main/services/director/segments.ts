/**
 * Knowing where in the service the congregation actually is.
 *
 * The run sheet says praise runs 08:00 to 08:20. It never does. The choir runs
 * long, a testimony arrives from nowhere, the preacher starts early. A director
 * that trusts the clock puts the sermon's scripture on the wall while the choir
 * is still singing; one that trusts only what it hears never starts at all,
 * because the first thing it hears is a sound check.
 *
 * So both are used, and neither alone decides. The clock proposes — it says
 * which segment is due — and what is being said disposes: a segment is entered
 * when the room starts sounding like it, and left when it stops and the next
 * one starts. Evidence decays, so a segment that went quiet ten minutes ago is
 * not still holding the service open.
 */
import type { SegmentKind, Session } from '@shared/types'

/** How long a piece of evidence keeps counting for. */
const EVIDENCE_MS = 90_000

/**
 * What it takes to move the service on.
 *
 * A handover has to be heard more than once and over more than a moment. One
 * scripture reference read out eleven minutes into a service moved it to the
 * sermon; one sentence in a sermon moved it to the thanksgiving. Both were
 * single utterances, and no weighting of a single utterance is safe — what
 * separates a handover from a passing remark is that the room goes on sounding
 * like the new thing.
 */
const MOVE_WEIGHT = 1.4
const MOVE_OBSERVATIONS = 2
const MOVE_SPREAD_MS = 12_000

/**
 * The numbers a handover is judged by, so a real service can be replayed
 * against different ones without a thirty-minute run.
 *
 * They interact, which is the reason for making them one thing: with evidence
 * kept for ninety seconds and sung audio voting every thirty, a singing
 * segment can offer at most three votes, and a bar of 1.4 sits exactly on what
 * three decayed votes come to. Tuning one in isolation moves a threshold past
 * a ceiling set by another.
 */
export interface TrackerTuning {
  /** How long a piece of evidence keeps counting for. */
  evidenceMs: number
  /** Total decayed weight a candidate needs. */
  moveWeight: number
  /** How many separate observations it needs. */
  moveObservations: number
  /** And over how long a stretch, so one utterance is never enough. */
  moveSpreadMs: number
}

export const DEFAULT_TUNING: TrackerTuning = {
  evidenceMs: EVIDENCE_MS,
  moveWeight: MOVE_WEIGHT,
  moveObservations: MOVE_OBSERVATIONS,
  moveSpreadMs: MOVE_SPREAD_MS
}

/**
 * How far ahead of its printed start a segment has to be before the sheet
 * starts arguing against moving into it, and where that argument is strongest.
 *
 * The room decides, but not on its own and not at any hour. A service was
 * moved into its Thanksgiving Celebration with five minutes of the sermon
 * still to run, on a phrase in a sermon that sounded like a handover — and a
 * run sheet that says the sermon has five minutes left is real evidence
 * against that, which was being thrown away. So an early move costs more: at
 * the printed time it costs nothing, and five minutes early it costs seven
 * tenths again.
 *
 * The surcharge is set by what separates the two cases rather than by taste.
 * A phrase gives two observations, worth about 1.75 once decayed; a real early
 * handover — a choir actually called up — goes on arriving, and four over
 * three quarters of a minute come to about 2.7. A bar of 2.38 sits between
 * them. Doubling it, which was the first guess, sat at 2.8 and threw away the
 * real handover along with the phrase.
 */
const EARLY_FULL_MS = 5 * 60_000
const EARLY_COST = 0.7

/**
 * How far past a segment's scheduled start the clock alone may move things on.
 *
 * Long, because the clock is the weaker signal. A service that is four minutes
 * behind is an ordinary service; the clock should only take over when what is
 * being heard has stopped saying anything either way.
 */
const CLOCK_GRACE_MS = 4 * 60_000

/**
 * The shortest a segment may last before the clock alone may end it.
 *
 * Without it the clock moves the service on again the moment it has moved it,
 * because entering a segment clears the evidence that would have argued for
 * staying — so an app started outside the times on the sheet walked the whole
 * order of service in five lines. No part of a service is over in a minute.
 */
export const MIN_SEGMENT_MS = 60_000

/**
 * How long the room must keep singing before that alone moves the service.
 *
 * A verse quoted in song during a testimony is not the thanksgiving; a
 * congregation two minutes into a set is. Long enough to tell those apart, and
 * short enough that the first song of a set is not over before the app arrives.
 */
const SINGING_ENTERS_MS = 75_000

/** A pause longer than this ends a stretch of singing rather than interrupting it. */
const SINGING_GAP_MS = 40_000

/**
 * How long a singing item may go unsung before the service has moved on.
 *
 * The other half of the rule below, and the half that was missing: a service
 * that could be moved into a singing item by singing but never out of it by
 * silence spent fifty-five minutes of a sermon believing the choir was up.
 */
const SINGING_ENDS_MS = 150_000

/** A piece of evidence that the service is in some part of itself. */
interface Mark {
  kind: SegmentKind
  at: number
  /** 0..1. How much this one heard thing is worth. */
  weight: number
}

/**
 * What a heard line says about which part of the service this is.
 *
 * Deliberately narrow. These are the phrases that only occur in one part of a
 * service, not everything that might. A wrong reading here moves the whole
 * service on, so silence is much better than a guess: most lines say nothing
 * and return nothing.
 */
const CUES: Array<[RegExp, SegmentKind, number]> = [
  // Handing over is the clearest signal in a service: somebody says what is
  // happening next, out loud, into a microphone.
  [/\b(?:let us|let's|please)\s+(?:all\s+)?(?:be upstanding|stand|rise)\b.*\b(?:pray|prayer)\b/i, 'prayer', 0.9],
  [/\b(?:shall we|let us|let's)\s+pray\b|\bin the name of Jesus we pray\b|\bbow (?:our|your) heads?\b/i, 'prayer', 0.85],
  [/\bopen your bibles?\b|\btake your bibles?\b|\bturn (?:with me )?to\b.*\bchapter\b|\bour text (?:today|this morning)\b/i, 'word', 0.9],
  [/\bthe title of (?:my|the) (?:message|sermon)\b|\bpreach\w*\b|\bexpound\b/i, 'word', 0.8],
  [/\bgive (?:the Lord|him|God) a (?:big )?hand\b|\bpraise the Lord (?:everybody|somebody)\b|\bworship him\b/i, 'praise', 0.5],
  /*
   * A handover into the thanksgiving, not the word "thanksgiving".
   *
   * On its own it is an ordinary word in a sermon: "live a life of
   * thanksgiving", preached thirty-five minutes in, moved a real service to
   * its Thanksgiving Celebration nine minutes early. What actually marks the
   * handover is somebody calling the choir up or the room forward — which is
   * what this church says, word for word: "as I call on the choir to come, it
   * is our thanksgiving".
   */
  [
    /\b(?:call(?:ing)?|invite|welcome)\b[^.]{0,40}\b(?:choir|praise team)\b|\bit is (?:our|the) thanksgiving\b|\btime (?:for|of) (?:our )?thanksgiving\b|\bthanksgiving (?:celebration|offering|time)\b|\bcome (?:and )?(?:give|bring) your (?:thanks|offering)\b|\bdance (?:to the )?(?:front|altar)\b/i,
    'thanksgiving',
    0.9
  ],
  [/\bwelcome to\b.*\b(?:church|service|house)\b|\bfirst[- ]time\s+(?:visitors?|guests?)\b|\bannouncements?\b/i, 'welcome', 0.8],
  [/\btestimon\w+\b/i, 'welcome', 0.6],
  [/\boffering\b|\btithes?\b|\bgiv\w+ (?:time|is a)\b/i, 'offering', 0.7],
  [/\bbenediction\b|\bthe grace of our Lord\b|\bgo in peace\b|\bsee you next (?:week|sunday)\b/i, 'closing', 0.9],
  [/\bbaby dedication\b|\bhappy birthday\b|\bwedding anniversar\w+\b/i, 'specials', 0.8]
]

/** Which parts of the service a line sounds like, if any. */
export const cueKinds = (text: string): Array<{ kind: SegmentKind; weight: number }> => {
  const out: Array<{ kind: SegmentKind; weight: number }> = []
  for (const [pattern, kind, weight] of CUES) {
    if (pattern.test(text)) out.push({ kind, weight })
  }
  return out
}

export interface SegmentState {
  /** Index into the schedule's sessions, or -1 before the service starts. */
  index: number
  kind: SegmentKind
  /** When this segment was entered. */
  since: number
}

/** What the tracker decided to do with a heard line. */
export interface SegmentMove {
  from: number
  to: number
  reason: 'cue' | 'clock' | 'start' | 'end'
}

const minutesOfDay = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

/**
 * Follows a schedule through a live service.
 *
 * Holds no opinion about what to *do* in each segment — that is the director's
 * job. This only answers "where are we", which is the part that has to be right
 * before anything else can be.
 */
export class SegmentTracker {
  private marks: Mark[] = []
  private index = -1
  private since = 0
  /** Wall-clock ms at which the current segment was scheduled to start. */
  private started = 0

  constructor(
    private sessions: Session[],
    private readonly tuning: TrackerTuning = DEFAULT_TUNING
  ) {}

  /** Swaps the schedule without losing where the service already is. */
  setSessions(sessions: Session[]): void {
    this.sessions = sessions
    if (this.index >= sessions.length) this.index = sessions.length - 1
  }

  get state(): SegmentState {
    return { index: this.index, kind: this.kindAt(this.index), since: this.since }
  }

  private kindAt(index: number): SegmentKind {
    return this.sessions[index]?.kind ?? 'other'
  }

  /** The next segment the app knows how to run, skipping ones it does not. */
  private nextIndex(): number {
    return this.index + 1 < this.sessions.length ? this.index + 1 : -1
  }

  /**
   * Which singing item the room is in, or heading for.
   *
   * A congregation singing is evidence about *a* singing item, and which one
   * depends on where the service has got to: during praise it is praise, and
   * during the sermon it is the thanksgiving still to come. Voting for the
   * segment the app happens to be in instead meant that after the handover into
   * the thanksgiving was announced, the singing that immediately followed it
   * argued for praise — an item three quarters of an hour in the past — so the
   * thanksgiving was never reached.
   */
  singingKind(): SegmentKind | null {
    /*
     * Before the service has been placed there is no "here" to look ahead
     * from, and looking ahead from nowhere means looking ahead from the top of
     * the sheet — so joining a service at twenty-five past nine, with the
     * choir in full voice, produced evidence for the Praise & Worship of an
     * hour and a half earlier. Which singing item this is is then a question
     * for the clock, and `placeAtStart` asks it.
     */
    if (this.index === -1) return null
    const here = this.kindAt(this.index)
    if (here === 'praise' || here === 'thanksgiving') return here
    /*
     * Only a singing item the service could plausibly be reaching.
     *
     * A song during the announcements is singing, and the next singing item on
     * the sheet may be the thanksgiving three items and forty minutes away —
     * so taking it as evidence for that let a welcome song at fifteen minutes
     * argue the service had reached its thanksgiving celebration. Singing says
     * what kind of thing is happening; it cannot say the service has jumped
     * half an hour ahead. Beyond reach it is still singing, and still stops
     * the app doing anything else, but it votes for nothing.
     */
    for (let i = this.index + 1; i <= this.index + 2 && i < this.sessions.length; i += 1) {
      const kind = this.kindAt(i)
      if (kind === 'praise' || kind === 'thanksgiving') return kind
    }
    return null
  }

  /**
   * The furthest segment ahead that the room currently sounds like.
   *
   * Only the very next one used to be considered, which cannot recover from
   * anything. Over a recorded service the sermon announced itself six times —
   * six chapters and verses read out, the least ambiguous evidence there is —
   * and the tracker was still sitting in Praise & Worship at the benediction,
   * because The WORD is the sixth item and only the third was ever looked at.
   *
   * Real services skip items, run them out of order and merge two into one, so
   * a tracker that can only step forward one at a time is wrong for the rest of
   * the morning the first time it misses a handover. Looking ahead costs
   * nothing and the evidence bar is the same.
   */
  private aheadIndex(now: number, wallClock: Date): { index: number; weight: number } | null {
    let best: { index: number; weight: number } | null = null
    for (let i = this.index + 1; i < this.sessions.length; i += 1) {
      const support = this.support(this.kindAt(i), now)
      /*
       * What it costs to move on before the sheet says to.
       *
       * Nothing at the printed time, rising to seven tenths again five minutes
       * ahead of it — so the same handover phrase that moves a service on time
       * cannot move it out of a sermon with five minutes still to run.
       */
      const early = this.earlyBy(i, wallClock)
      const scale = 1 + (EARLY_COST * Math.min(early, EARLY_FULL_MS)) / EARLY_FULL_MS
      // Heard enough, heard more than once, and heard over a stretch of time.
      if (support.weight < this.tuning.moveWeight * scale) continue
      if (support.count < this.tuning.moveObservations + (early > 0 ? 1 : 0)) continue
      if (support.spread < this.tuning.moveSpreadMs * scale) continue
      if (!best || support.weight > best.weight) best = { index: i, weight: support.weight }
    }
    return best
  }

  /** How long until a segment is printed to begin, or nought once it is due. */
  private earlyBy(index: number, wallClock: Date): number {
    if (!this.clockApplies(wallClock)) return 0
    const start = this.sessions[index]?.start
    if (!start) return 0
    const minutes = minutesOfDay(start) - (wallClock.getHours() * 60 + wallClock.getMinutes())
    return minutes > 0 ? minutes * 60_000 : 0
  }


  /**
   * Evidence for a kind over the last minute or so, and how spread out it is.
   *
   * Deciding a handover on totals cannot work: twenty minutes of praise piles
   * up twenty minutes of praise evidence, and a service that has been in a
   * segment for a while could never leave it however plainly the room had moved
   * on. Deciding it on the last few marks does not work either, and failed
   * worse — a single scripture reference read eleven minutes into a service
   * moved it to the sermon, because one fresh mark of weight one beat two older
   * ones that had decayed.
   *
   * So both are measured: how much was heard, and over how long. A service
   * changes for a while before it has changed, and one sentence is never a
   * handover however emphatic.
   */
  private support(kind: SegmentKind, now: number): { weight: number; spread: number; count: number } {
    let weight = 0
    let count = 0
    let first = Infinity
    let last = -Infinity
    for (const mark of this.marks) {
      if (mark.kind !== kind) continue
      const age = now - mark.at
      if (age > this.tuning.evidenceMs) continue
      weight += mark.weight * (1 - age / this.tuning.evidenceMs)
      count += 1
      first = Math.min(first, mark.at)
      last = Math.max(last, mark.at)
    }
    return { weight, count, spread: count > 1 ? last - first : 0 }
  }

  /**
   * The room is singing, right now.
   *
   * Kept apart from the ordinary evidence because it is not ordinary evidence.
   * Everything else here is inferred from words a recogniser guessed at; this
   * is measured off the waveform before any word exists, and it is right about
   * 98% of the time. It is also the only signal that maps onto something the
   * congregation sees: a singing segment is where songs go on the screens.
   *
   * So sustained singing may move the service by itself. Over a recorded
   * service the thanksgiving set was sung for nine minutes while the app sat in
   * the sermon, because singing had to argue its case through the same
   * thresholds as a half-heard phrase.
   */
  observeSinging(now: number): void {
    if (!this.singingSince || now - this.lastSinging > SINGING_GAP_MS) this.singingSince = now
    this.lastSinging = now
    const kind = this.singingKind()
    if (kind) this.observe(kind, 0.7, now)
  }

  private singingSince = 0
  private lastSinging = 0

  /**
   * Records that the room sounded like a part of the service.
   *
   * `weight` lets a caller say how sure it is: a matched song is near-proof of
   * praise, while the words "praise the Lord" are said all morning.
   */
  observe(kind: SegmentKind, weight: number, now: number): void {
    this.marks.push({ kind, at: now, weight })
    this.watcher?.({ kind, weight, at: now })
    // Keep the window bounded; anything older cannot count anyway.
    if (this.marks.length > 400) this.marks = this.marks.filter((m) => now - m.at <= this.tuning.evidenceMs)
  }

  /**
   * Somebody watching every observation and every move.
   *
   * A service is ninety minutes and a decision in the middle of it cannot be
   * reasoned about afterwards from the transcript alone — twice now a segment
   * change had no visible cause and there was nothing to inspect. Off unless a
   * caller asks.
   */
  private watcher: ((mark: { kind: SegmentKind; weight: number; at: number }) => void) | null = null

  watch(listener: ((mark: { kind: SegmentKind; weight: number; at: number }) => void) | null): void {
    this.watcher = listener
  }

  /** What the tracker currently believes, for a caller explaining a decision. */
  weights(now: number): Array<{ index: number; kind: SegmentKind; recent: number; total: number }> {
    return this.sessions.map((session, index) => ({
      index,
      kind: session.kind ?? 'other',
      recent: Number(this.support(session.kind ?? 'other', now).weight.toFixed(2)),
      total: this.support(session.kind ?? 'other', now).count
    }))
  }

  /** Moves to a segment by index, as the operator or a cue demands. */
  moveTo(index: number, now: number, reason: SegmentMove['reason']): SegmentMove | null {
    if (index === this.index || index < -1 || index >= this.sessions.length) return null
    const move: SegmentMove = { from: this.index, to: index, reason }
    this.index = index
    this.since = now
    this.started = now
    // Evidence belongs to the segment that produced it.
    this.marks = []
    return move
  }

  /**
   * Considers moving on, given the time and everything heard lately.
   *
   * Called after every heard line rather than on a timer, because the decision
   * only ever changes when something new has been heard — and being driven by
   * the transcript keeps the service and the screen on the same clock.
   */
  advance(now: number, wallClock: Date): SegmentMove | null {
    if (!this.sessions.length) return null

    const next = this.nextIndex()

    // Nothing has started yet: the first thing that sounds like the service
    // beginning starts it.
    if (this.index === -1) return this.placeAtStart(now, wallClock)

    if (next === -1) return null

    /*
     * Singing, sustained, moves the service by itself.
     *
     * Checked before the general rules because it is better evidence than any
     * of them: measured off the waveform rather than inferred from words, and
     * pointing at the one thing a segment change visibly does. A service is
     * either singing or it is not, and when it is, the item it is in is the
     * singing one.
     */
    const hereSings = this.kindAt(this.index) === 'praise' || this.kindAt(this.index) === 'thanksgiving'
    const singingNow = this.singingSince > 0 && now - this.lastSinging < SINGING_GAP_MS

    if (singingNow && !hereSings && now - this.singingSince >= SINGING_ENTERS_MS) {
      /*
       * Into the singing item the service has reached, not the next one there
       * is.
       *
       * A choir ministration during the family specials is singing, and taking
       * it as the thanksgiving skipped the entire sermon — thirty-four minutes
       * into a service, with three items and forty minutes of the plan
       * unaccounted for. Singing says which *kind* of thing is happening; it
       * cannot say the service has jumped half an hour ahead. So it may only
       * step into the singing item that comes next, and only once the service
       * has reached the item before it.
       */
      for (let i = this.index + 1; i < this.sessions.length; i += 1) {
        const kind = this.kindAt(i)
        if (kind !== 'praise' && kind !== 'thanksgiving') continue
        if (i <= this.index + 2) return this.moveTo(i, now, 'cue')
        break
      }
    }

    /*
     * And out of it when the singing stops.
     *
     * A singing item is over when the room stops singing, which is a fact
     * about the room and needs no phrase to confirm it.
     */
    if (hereSings && this.lastSinging > 0 && now - this.lastSinging >= SINGING_ENDS_MS) {
      const after = this.nextIndex()
      if (after !== -1 && now - this.since >= MIN_SEGMENT_MS) return this.moveTo(after, now, 'end')
    }

    const here = this.support(this.kindAt(this.index), now).weight

    /*
     * Whatever is ahead and winning, not merely whatever is next.
     *
     * A preacher reads scripture during praise and the choir sings during
     * communion; one stray cue is not the service moving on. Requiring the
     * candidate to be what the room has been sounding like *lately*, and to be
     * beating what this segment sounds like, is what stops the screen jumping
     * back and forth across a handover — while still letting the service skip
     * an item nobody did.
     */
    const ahead = this.aheadIndex(now, wallClock)
    if (ahead && ahead.weight > here) return this.moveTo(ahead.index, now, 'cue')
    void next

    // The clock only gets to decide once nothing is being heard either way.
    if (!this.clockApplies(wallClock)) return null
    // A segment that has only just started is not over, whatever the sheet says.
    if (now - this.since < MIN_SEGMENT_MS) return null

    const due = this.dueIndex(wallClock)
    if (due > this.index && this.support(this.kindAt(this.index), now).weight < 0.3) {
      const start = this.sessions[this.index + 1]?.start
      const late = start ? this.msPastStart(wallClock, start) : 0
      if (late >= CLOCK_GRACE_MS) return this.moveTo(this.index + 1, now, 'clock')
    }
    return null
  }

  /**
   * Whether the printed times mean anything right now.
   *
   * A run sheet describes one Sunday morning. Opened on a Tuesday evening — a
   * rehearsal, a test, an operator setting up — every item on it is hours
   * overdue, and a clock that believes that will drive the service to its last
   * item before anybody has sung a note. Outside the window the sheet
   * describes, only what is heard counts.
   */
  private clockApplies(wallClock: Date): boolean {
    const first = this.sessions.find((s) => s.start)?.start
    const last = [...this.sessions].reverse().find((s) => s.start)?.start
    if (!first || !last) return false
    const now = wallClock.getHours() * 60 + wallClock.getMinutes()
    return now >= minutesOfDay(first) - 60 && now <= minutesOfDay(last) + 90
  }

  /**
   * Where to join a service, including one already halfway through.
   *
   * Handing over at nine twenty-five, because somebody has just arrived at the
   * desk or the app was restarted, has to land on the Thanksgiving
   * Celebration — not on the Praise & Worship of an hour and a half ago. The
   * old rule took the first item whose kind the room sounded like, so hearing
   * singing during the thanksgiving placed the service in the morning's first
   * singing item and, since the tracker only moves forward, left it there.
   *
   * Nothing is committed yet, which makes this the one moment every signal can
   * be weighed together and the one moment the answer may lie in either
   * direction. What is heard still decides *what* is happening, because a
   * service runs late and a sheet does not know that. What the clock decides
   * is *which* one: a morning has two prayer items and two singing items, and
   * "the first one of that kind" is only the right answer for the first half
   * hour. Where nothing has been heard yet — an app opened into a quiet
   * moment — the sheet is all there is, and it is enough.
   */
  private placeAtStart(now: number, wallClock: Date): SegmentMove | null {
    const due = this.clockApplies(wallClock) ? this.dueIndex(wallClock) : -1
    const anchor = due >= 0 ? due : 0

    /** Of the items that fit, the one nearest to where the sheet says we are. */
    const nearest = (fits: (index: number) => boolean): number => {
      let best = -1
      this.sessions.forEach((_, index) => {
        if (!fits(index)) return
        if (best === -1 || Math.abs(index - anchor) < Math.abs(best - anchor)) best = index
      })
      return best
    }

    // What has been said outranks the rest: it is about this minute.
    const said = nearest((index) => this.support(this.kindAt(index), now).weight >= 0.6)
    if (said >= 0) return this.moveTo(said, now, 'start')

    // Then what is being sung, which says the kind but not which one of it.
    const singingNow = this.singingSince > 0 && now - this.lastSinging < SINGING_GAP_MS
    if (singingNow) {
      const sung = nearest((index) => {
        const kind = this.kindAt(index)
        return kind === 'praise' || kind === 'thanksgiving'
      })
      if (sung >= 0) return this.moveTo(sung, now, 'start')
    }

    // And failing both, the sheet alone: at nine o'clock a service is preaching.
    return due >= 0 ? this.moveTo(due, now, 'start') : null
  }

  /** Which segment the printed times say should be running now. */
  private dueIndex(wallClock: Date): number {
    const nowMinutes = wallClock.getHours() * 60 + wallClock.getMinutes()
    let due = -1
    this.sessions.forEach((session, index) => {
      if (session.start && minutesOfDay(session.start) <= nowMinutes) due = index
    })
    return due
  }

  private msPastStart(wallClock: Date, start: string): number {
    const nowMinutes = wallClock.getHours() * 60 + wallClock.getMinutes()
    return (nowMinutes - minutesOfDay(start)) * 60_000
  }

  /** Wipes the service back to before it began. */
  reset(): void {
    this.marks = []
    this.index = -1
    this.since = 0
    this.started = 0
    this.singingSince = 0
    this.lastSinging = 0
  }

  /** Exposed so the director can report how sure it is. */
  confidence(now: number): number {
    if (this.index < 0) return 0
    return Math.round(Math.min(1, this.support(this.kindAt(this.index), now).weight) * 100)
  }
}
