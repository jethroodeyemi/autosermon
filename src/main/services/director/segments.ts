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
import { segmentSings } from '@shared/types'
import type { SegmentKind, Session } from '@shared/types'
import { heardWords } from './heard-words'
import { SessionModel, type HeardWindow, type SessionBelief } from './session-model'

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
 * How long a singing item may outstay its printed end while the room sings.
 *
 * Twenty minutes, which is generous on purpose. Continued singing is direct
 * evidence and a printed length is a plan: on the thanksgiving Sunday that
 * prompted this the worship still had more than ten minutes to run when the
 * sheet's twenty were up, so a shorter cap would have moved on early anyway.
 * What the cap is really for is a gate that has stuck reporting singing, so it
 * only has to be short enough that a morning cannot be frozen by one.
 */
const SINGING_HOLDS_MS = 1_200_000

/*
 * Singing, for the order of service, is most of a minute sung.
 *
 * The gate gives a verdict a second, and a single sung second used to count:
 * the room was "singing" while any verdict in forty seconds said so. That is
 * not a stuck gate but an ordinary one — through the 27 Sep prayer session
 * and announcements, spoken over a keyboard, it called 13 to 38 seconds of
 * every minute sung, where the choir and the worship set were 56 to 60. So
 * the worship item was held open by its own singing rule through the whole
 * prayer, twenty minutes, and the app went from Praise & Worship straight to
 * the video, never entering the prayer or the announcements; an operator had
 * to move it by hand. Replayed from the same run's verdicts, three quarters
 * of the last minute moves it on at the printed times and still holds a set
 * the choir is really singing.
 */
export const SUSTAINED_SINGING_SHARE = 0.75
export const SUSTAINED_SINGING_WINDOW_MS = 60_000

/** Whether the gate has called most of the last minute sung, given its verdicts. */
export const sustainsSinging = (verdicts: ReadonlyArray<{ at: number; voiced: boolean }>, now: number): boolean => {
  const minute = verdicts.filter((v) => now - v.at <= SUSTAINED_SINGING_WINDOW_MS && v.at <= now)
  // Half a minute of verdicts at least: the first seconds of a service are not a minute.
  if (minute.length < 30) return false
  return minute.filter((v) => v.voiced).length / minute.length >= SUSTAINED_SINGING_SHARE
}

/**
 * The bounds on how lately a presentation must have moved for its item to be
 * still going; within them, its own pace decides (see `preachingNow`). The
 * longest a slide stayed up in the 27 Sep sermon was seven minutes, the sixth
 * point, preached from 11:27 to 11:34.
 */
const PREACHING_GAP_MIN_MS = 2 * 60_000
const PREACHING_GAP_MAX_MS = 10 * 60_000

/**
 * How long a sermon may outstay its printed end while its slides still move.
 *
 * Longer than singing's twenty minutes, because the thing that cap guards
 * against cannot happen here: a gate can stick reporting singing, but every
 * slide the follower moves to needs that slide's own words heard. 27 Sep ran
 * twenty minutes over, which is ordinary, and a cap of twenty would have taken
 * the service off the sermon in its last minute.
 */
const PREACHING_HOLDS_MS = 45 * 60_000

/**
 * How long a sermon without a deck may go without reading scripture out or
 * sounding like preaching before it is taken to be over. See `sermonGoesOn`.
 *
 * In the four sermons with a detector log from 2-3 Oct the longest wait from
 * one to the next was eight and a half minutes (s16, 4528 to 5033 s); on s01 it
 * was six (4897 to 5246 s). So ten, the most the deck's pace is allowed.
 */
const SERMON_QUIET_MS = PREACHING_GAP_MAX_MS

/**
 * The weight of a spoken handover. A singing item's sung vote is 0.7 and a
 * matched lyric 0.6; what reaches this is somebody calling the next item up.
 */
const HANDOVER_WEIGHT = 0.8

/** Seconds of a ten-second window sung that open a sung first item the stream began inside. See placeAtStart. */
const FIRST_SUNG_SECONDS = 6

/** How far ahead of its printed start an item may be entered on what is heard. See startsSoon. */
const EARLY_ENTRY_MINUTES = 5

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
  const words = heardWords()
  if (words) return words.cues.filter((cue) => cue.has(text)).map(({ kind, weight }) => ({ kind, weight }))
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

/**
 * What the tracker decided to do with a heard line.
 *
 * 'heard' is the session model (session-model.ts): the room's sound and the
 * printed times read together.
 */
export interface SegmentMove {
  from: number
  to: number
  reason: 'cue' | 'clock' | 'start' | 'end' | 'operator' | 'heard'
  /**
   * When the room began the item moved into (ms of the service, the tracker's
   * `now`), when that is known and earlier than the move: the session model's
   * reading of how long it has been in it, or the singing that brought it in.
   * The item's countdown runs from here, not from the move.
   */
  began?: number
}

const minutesOfDay = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

/*
 * The sheet's times on one line, for a service that runs past midnight.
 *
 * A watchnight service prints 22:00, 23:30 and 00:05; read as times of day,
 * the last came before the first, and at a quarter past midnight the service
 * had not begun. So a printed time earlier than the one before it is the next
 * day, and the clock more than twelve hours before the first time is past
 * midnight within the service rather than the morning before it.
 */
export const onSheet = (sessions: Session[]): Array<number | null> => {
  let previous = -Infinity
  let days = 0
  return sessions.map((session) => {
    if (!session.start) return null
    let minutes = minutesOfDay(session.start) + days
    if (minutes < previous) {
      days += 1440
      minutes += 1440
    }
    previous = minutes
    return minutes
  })
}

export const nowOnSheet = (wallClock: Date, first: number): number => {
  const now = wallClock.getHours() * 60 + wallClock.getMinutes()
  return now < first - 720 ? now + 1440 : now
}

/** Minutes from `start` to `wallClock`, across midnight either way. */
export const minutesSince = (wallClock: Date, start: string): number => {
  const gone = wallClock.getHours() * 60 + wallClock.getMinutes() - minutesOfDay(start)
  return gone < -720 ? gone + 1440 : gone > 720 ? gone - 1440 : gone
}

/**
 * Follows a schedule through a live service.
 *
 * Holds no opinion about what to *do* in each segment — that is the director's
 * job. This only answers "where are we", which is the part that has to be right
 * before anything else can be.
 */
/**
 * Whether a congregation is singing.
 *
 * The flag the screens are held back on: no verse and no note goes up while
 * the room is singing, because the words on the screens should be the words
 * being sung. Being wrong about it in one direction interrupts a worship set;
 * in the other it silences the whole sermon.
 *
 * It is deliberately not the voice gate's verdict. The gate hears one
 * congregation two ways — it calls this choir speech about half the time, and
 * it calls an amplified preacher voiced, because gapless amplified speech is
 * harmonic and fails the spiky-speech test. Taking the gate's word for it, one
 * `voiced` window every twenty seconds pinned this true through a whole
 * thirty-minute sermon: the app showed one verse and nine notes while the
 * preacher read Matthew 21:22, Mark 11:24-25 and Mark 9:23-24 aloud, all three
 * of which the transcript caught word for word.
 *
 * So it is what the app itself is doing instead: an item the church printed as
 * singing, or a song actually on the screens and recently confirmed. Both are
 * the app's own decisions, and neither moves with the microphone gain.
 */
export const roomIsSinging = (
  kind: SegmentKind | null | undefined,
  songLive: boolean,
  sinceSongMs: number,
  memoryMs: number
): boolean => segmentSings(kind) || (songLive && sinceSongMs < memoryMs)

/**
 * Whether there are sung words on the screens to protect.
 *
 * The narrower half of the question above, and the one the holding-back is
 * actually about: a verse must not take the screen from the song a
 * congregation is reading. Where nothing is up there is nothing to take, and a
 * blank screen is not worth a reading.
 *
 * The printed sheet is deliberately not consulted. It is the right answer to
 * "is this a singing part of the morning" and the wrong one to "is a song on
 * the screens right now": a printed twenty-minute praise row covers the prayer
 * that opens it and the gaps between songs, and through all of it scripture
 * was held back for a screen with nothing on it. Measured over fourteen
 * recorded services, eighteen of four hundred and ninety-six references were
 * read inside a segment the truth calls praise, placed at the line that names
 * each one, and they are ordinary announced ones: "Psalm 114 verse 4", "Psalm
 * 100 verse 4". A midweek service made it total
 * rather than partial: its sheet opens on a twenty-minute praise row, the room
 * prays through the first fourteen, and every reference read in that prayer
 * was found and none reached the congregation.
 *
 * The gate stays out of it for the reason recorded above `roomIsSinging`.
 */
export const songIsOnTheScreens = (songLive: boolean, sinceSongMs: number, memoryMs: number): boolean =>
  songLive && sinceSongMs < memoryMs

/**
 * What entering an item does to the song on the screens: leaves it up and
 * followed ('keep'), leaves the slide up for the follower to find its place
 * again ('slide'), or takes it down ('clear').
 *
 * A song the room is still singing stays when only the clock moved. The
 * tracker holds a singing item open while its song is sung, but not for ever,
 * and a set that overran its printed twenty minutes by a quarter of an hour is
 * still singing when the hold gives out. On s01 (3 Oct, real time) the clock
 * entered the announcements at 31:26 with My Everything confirmed a second
 * before, the screens went blank mid-verse, and the follower needed a fresh
 * three-pair line to put it back at 31:30. A heard cue or the operator is
 * evidence the part has changed; the printed time is not, and the idle clear
 * still takes the song down once the singing stops. Over the seven services
 * played at real time on 2-3 Oct this was the only clock move with the song
 * up that was still being sung: the other five came 33 s to an hour after its
 * last agreeing line, and are cleared as before.
 *
 * The session model's moves ('heard') keep it the same way. It reads the
 * room, but the printed times are half of what it reads, and it can move on
 * while a hand-over is sung over the last chorus.
 */
export const songAtEntry = (
  kind: SegmentKind | null | undefined,
  reason: SegmentMove['reason'] | undefined,
  songUp: boolean,
  stillSung: boolean
): 'keep' | 'slide' | 'clear' =>
  !songUp ? 'clear' : (reason === 'clock' || reason === 'heard') && stillSung ? 'keep' : segmentSings(kind) ? 'slide' : 'clear'

export class SegmentTracker {
  private marks: Mark[] = []
  private index = -1
  private since = 0
  /**
   * When the clock first said to leave a singing item that was still singing.
   *
   * The hold is bounded from here, so a morning that sings through everything
   * still reaches the sermon.
   */
  private heldSince = 0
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
    // A sheet whose items, kinds or times changed is a new model, started where the service is.
    if (this.model && this.sheetKey() !== this.modelKey) {
      this.model = this.newModel()
      this.model.place(this.index, this.modelMinutes)
    }
  }

  /*
   * The room and the sheet read together, ten seconds at a time
   * (session-model.ts), on a sheet with times while they describe now.
   *
   * It decides where the service is once it has heard enough to place it;
   * until then, and on a sheet without times (where it measured far worse
   * than going by ear: 55% of the time in the right item), the rules below
   * do. The operator's choice is still final for its printed length, and
   * the model starts again from it.
   */
  private model: SessionModel | null = null
  private modelKey = ''
  /** The sheet's minutes it last heard at, to re-place a rebuilt model. */
  private modelMinutes: number | null = null
  /** Whether it has placed the service yet. Its first placement may go either way from the clock's; after that only on. */
  private modelPlaced = false
  /** Whether the operator has placed the service: a model started later starts from there. */
  private operatorPlaced = false

  private sheetKey(): string {
    return JSON.stringify(this.sessions.map((s) => [s.kind ?? 'other', s.start ?? null, s.duration ?? 0]))
  }

  private newModel(): SessionModel {
    const times = onSheet(this.sessions)
    this.modelKey = this.sheetKey()
    return new SessionModel(this.sessions.map((s, k) => ({ kind: s.kind, begin: times[k], seconds: s.duration ?? 0 })))
  }

  /** Where `wallClock` falls on the sheet's line, in minutes, to the second. */
  private sheetMinutes(wallClock: Date): number | null {
    const first = onSheet(this.sessions).find((t): t is number => t !== null)
    if (first === undefined) return null
    return nowOnSheet(wallClock, first) + wallClock.getSeconds() / 60 + wallClock.getMilliseconds() / 60_000
  }

  /**
   * Ten more seconds of the room, which began at `wallClock` on the service's
   * clock. Heard on a sheet with times that describe now; otherwise the model
   * sits out, and forgets, so a rehearsal cannot leave it believing anything.
   */
  hear(window: HeardWindow, wallClock: Date, at?: number): void {
    this.lastHeard = window
    if (!this.timed(wallClock)) {
      this.model = null
      this.modelPlaced = false
      return
    }
    const minutes = this.sheetMinutes(wallClock)
    if (!this.model) {
      this.model = this.newModel()
      // Started after the operator placed the service: from there.
      if (this.operatorPlaced && this.index >= 0) {
        this.model.place(this.index, minutes)
        this.modelPlaced = true
      }
    }
    this.modelMinutes = minutes
    this.model.hear(window, minutes, at)
  }

  /** What the model believes, when it is in charge. */
  get belief(): SessionBelief | null {
    return this.model?.belief ?? null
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
    if (segmentSings(here)) return here
    /*
     * The very next item, and no further.
     *
     * A song during the announcements is singing, and the next singing item on
     * the sheet may be the thanksgiving three items and forty minutes away —
     * so taking it as evidence for that let a welcome song at fifteen minutes
     * argue the service had reached its thanksgiving celebration.
     *
     * This looked two items ahead, which on this church's sheet buys exactly
     * one thing: Family Specials to Thanksgiving, skipping the sermon. That is
     * the jump that actually happened on a Sunday, and it is the only thing
     * +2 reaches. The two legitimate lookaheads — prayer into praise, sermon
     * into thanksgiving — are both +1. Beyond one item it is still singing,
     * and still stops the app doing anything else, but it votes for nothing.
     */
    const next = this.kindAt(this.index + 1)
    return segmentSings(next) ? next : null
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
  private aheadIndex(now: number): { index: number; weight: number } | null {
    let best: { index: number; weight: number } | null = null
    for (let i = this.index + 1; i < this.sessions.length; i += 1) {
      const support = this.support(this.kindAt(i), now)
      // Heard enough, heard more than once, and heard over a stretch of time.
      if (support.weight < this.tuning.moveWeight) continue
      if (support.count < this.tuning.moveObservations) continue
      if (support.spread < this.tuning.moveSpreadMs) continue
      if (!best || support.weight > best.weight) best = { index: i, weight: support.weight }
    }
    return best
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
  /** Called only while the room sustains it; see `sustainsSinging`. */
  observeSinging(now: number): void {
    if (!this.singingSince || now - this.lastSinging > SINGING_GAP_MS) this.singingSince = now
    this.lastSinging = now
    const kind = this.singingKind()
    if (kind) this.observe(kind, 0.7, now)
  }

  private singingSince = 0
  /** Minutes on the sheet's line when the tracker first looked for the service (placeAtStart); see beganInside. */
  private lookedFrom: number | null = null
  /** The last ten seconds of the room heard (hear), for the service's first item. */
  private lastHeard: HeardWindow | null = null
  private lastSinging = 0
  /**
   * When the words last matched a song.
   *
   * The one kind of singing evidence a soundtrack or a keyboard cannot fake: the
   * waveform says "voiced" for both, but only a choir sings the lines of a song
   * on the list. Lyrics lift the five-minute limit on entering early.
   */
  private lastLyrics = 0

  /**
   * The item's presentation moved on what was said: its preacher is still on it.
   *
   * Counted for the item it happened in only, like everything else here.
   */
  observePreaching(now: number): void {
    if (this.lastPreached > 0) this.longestPreachGap = Math.max(this.longestPreachGap, now - this.lastPreached)
    this.lastPreached = now
  }

  private lastPreached = 0
  /** The longest this item's presentation has gone without moving, which is its own pace. */
  private longestPreachGap = 0

  /*
   * Still going: moved more lately than half as long again as it has ever
   * gone without moving. A deck's own pace, because decks differ by an order
   * of magnitude — the 27 Sep sermon held a point for seven minutes and the
   * announcements changed slide every half minute, and a fixed eight minutes
   * held the announcements open five minutes past their end, into the video
   * and the start of the choir.
   */
  private preachingNow(now: number): boolean {
    if (this.lastPreached <= 0) return false
    const gap = Math.min(PREACHING_GAP_MAX_MS, Math.max(PREACHING_GAP_MIN_MS, this.longestPreachGap * 1.5))
    return now - this.lastPreached < gap
  }

  /** When this item last sounded like a sermon: scripture read out, or a preaching cue. */
  private lastSermonWord = 0

  /*
   * A sermon with no deck still going: in the last ten minutes it has read
   * scripture out or sounded like preaching, and the item after it sings.
   *
   * Most churches preach without a deck the app follows, so the deck's pace
   * cannot be the only evidence. On s01 (3 Oct, real time) the clock moved The
   * WORD into the Thanksgiving Celebration at 81:25 with the sermon running to
   * 98:00, and the singing item's own "Nothing" silenced the verses read in it,
   * the notes were held, and a line the preacher sang ("that's where I wanna
   * be") entered a song. Proverbs 14:12, Luke 10:38-42, Psalm 91:1 and Genesis
   * 32 were read in those sixteen minutes, and with the preacher's own
   * "preachers of the word" between them no wait was longer than six.
   *
   * Only before a singing item, because only there is staying cheap and its
   * end certain: the room singing is the next thing begun (see `advance`), and
   * somebody calling it up, "it's thanksgiving time", ends it at once. Before a
   * spoken item nothing would: a communion reads 1 Corinthians 11 and a closing
   * reads the grace. Replayed, holding s12's sermon on its readings kept it
   * through the whole communion and the closing.
   *
   * A matched lyric ends it too: with no gate reporting, that is how the app
   * hears the room singing.
   *
   * And before an item of no kind the app knows, which is what stands between
   * this church's sermon and its thanksgiving: The WORD, Father's Blessing,
   * Thanksgiving Celebration. Replayed with its deck taken away, s16 went into
   * Father's Blessing at 5157 s and Thanksgiving at 5759 s on the clock, put
   * 485 s of sermon in the Thanksgiving and sang the real set (6916 s on) in
   * the closing. Held, the blessing is entered at 6835 s and the Thanksgiving
   * by its singing at 7042 s, as the run with the deck did. The cost is an
   * unknown item, a video, entered up to ten minutes after the last reading.
   */
  private sermonGoesOn(now: number): boolean {
    const next = this.kindAt(this.index + 1)
    if (this.kindAt(this.index) !== 'word' || !(segmentSings(next) || next === 'other')) return false
    if (this.lastSermonWord <= 0 || now - this.lastSermonWord >= SERMON_QUIET_MS) return false
    if (this.lyricsNow(now)) return false
    return !this.marks.some(
      (m) => m.kind === next && m.weight >= HANDOVER_WEIGHT && now - m.at <= this.tuning.evidenceMs
    )
  }

  /** A heard line matched a song on the list. */
  observeLyrics(now: number): void {
    this.lastLyrics = now
  }

  private lyricsNow(now: number): boolean {
    return this.lastLyrics > 0 && now - this.lastLyrics < SINGING_GAP_MS
  }

  /**
   * The room sang a line of the song on the screens: a settled line's own new
   * words named it, or it went up.
   *
   * What holds a singing item open besides the gate. A choir's last chorus is
   * not always most of a minute sung: s16's choir closed on "consuming fire"
   * chanted with gaps, which the gate called 40 of 60 seconds sung, so at the
   * printed end of the item the app entered the sermon with the choir still
   * going, took the song down, and the last minute of it had a blank screen.
   * The follower was agreeing with the song line after line the whole time.
   *
   * Only for the hold. Lyrics also lift the limit on entering the next item
   * early (`observeLyrics`), and a choir ministration singing a line of the
   * thanksgiving list must not bring the thanksgiving in half an hour early.
   */
  observeSongSung(now: number): void {
    this.lastSongSung = now
  }

  private lastSongSung = 0

  private songSungNow(now: number): boolean {
    return this.lastSongSung > 0 && now - this.lastSongSung < SINGING_GAP_MS
  }

  /**
   * Records that the room sounded like a part of the service.
   *
   * `weight` lets a caller say how sure it is: a matched song is near-proof of
   * praise, while the words "praise the Lord" are said all morning.
   */
  observe(kind: SegmentKind, weight: number, now: number): void {
    this.marks.push({ kind, at: now, weight })
    // A reference read out or a preaching cue: the director's evidence for the sermon. See `sermonGoesOn`.
    if (kind === 'word') this.lastSermonWord = now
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

  /**
   * The operator put the service here, and it stays for that item.
   *
   * On 27 Sep the desk moved the service back to the workers' prayer, to the
   * AMCA update and to Father's Blessing, and each time it was gone again in
   * seconds: a video's soundtrack and a keyboard under a prayer read as
   * singing, and once an item's printed time had passed the clock took it
   * straight back. The person at the desk can see the room; the clock and the
   * waveform cannot. Nothing automatic moves the item they chose.
   *
   * For that item. Held until "Follow the order of service" was chosen, one
   * click meant clicking for the rest of the morning: replaying 27 Sep, the
   * desk brought the prayer in a few minutes early and the app never moved on
   * its own again — not into the announcements, the choir or the sermon. So
   * the item chosen keeps the service for its printed length from the click,
   * and the sheet then runs on from there: every later printed time moves by
   * however far the desk moved this one. "Follow the order of service" goes
   * back to the printed times as they stand.
   */
  private held = false
  /** When, on the service's clock, the item the operator chose has had its printed length. */
  private heldUntil = 0
  /** How far the operator's last move put the sheet behind its printed times; negative when ahead. */
  private slipMs = 0

  get heldByOperator(): boolean {
    return this.held
  }

  /** Hands a held service back to the clock and the room, on the times as printed. */
  resume(): void {
    this.held = false
    this.heldUntil = 0
    this.slipMs = 0
  }

  /** The time of day the printed times are read against: the clock, less the operator's last move. */
  sheetClock(wallClock: Date): Date {
    return new Date(wallClock.getTime() - this.slipMs)
  }

  /** Moves to a segment by index, as the operator or a cue demands. */
  moveTo(index: number, now: number, reason: SegmentMove['reason'], wallClock?: Date, began?: number): SegmentMove | null {
    if (reason === 'operator') {
      this.holdFor(index, now, wallClock)
      this.operatorPlaced = index >= 0
      // The person at the desk can see the room: the model starts again from what they chose.
      if (this.model) {
        this.model.place(index, wallClock ? this.sheetMinutes(wallClock) : this.modelMinutes)
        this.modelPlaced = true
      }
    }
    if (index === this.index || index < -1 || index >= this.sessions.length) return null
    const move: SegmentMove = { from: this.index, to: index, reason }
    if (began !== undefined && Number.isFinite(began) && began < now) move.began = began
    this.index = index
    this.since = now
    this.started = now
    // A new item has not outstayed anything yet.
    this.heldSince = 0
    // Evidence belongs to the segment that produced it.
    this.marks = []
    this.lastPreached = 0
    this.longestPreachGap = 0
    this.lastSermonWord = 0
    return move
  }

  /**
   * Holds the item the operator chose for its printed length, and moves the
   * rest of the sheet so the next item is due that long after the click.
   *
   * The length is what its timer counts down; failing that, the gap to
   * the next printed time; failing both, there is nothing to measure and the
   * item is held until it is handed back, as before.
   */
  private holdFor(index: number, now: number, wallClock: Date | undefined): void {
    this.held = index >= 0
    if (!this.held) {
      this.heldUntil = 0
      return
    }
    const times = onSheet(this.sessions)
    const here = times[index]
    const later = times.slice(index + 1).find((t): t is number => t !== null)
    const duration = this.sessions[index]?.duration ?? 0
    const printed =
      duration > 0 ? duration * 1000 : here !== null && here !== undefined && later !== undefined ? (later - here) * 60_000 : 0
    this.heldUntil = printed > 0 ? now + printed : Infinity
    const first = times.find((t): t is number => t !== null)
    if (!wallClock || later === undefined || first === undefined || printed <= 0) return
    const clockMs = (nowOnSheet(wallClock, first) * 60 + wallClock.getSeconds()) * 1000 + wallClock.getMilliseconds()
    this.slipMs = clockMs + printed - later * 60_000
  }

  /**
   * Considers moving on, given the time and everything heard lately.
   *
   * Called after every heard line rather than on a timer, because the decision
   * only ever changes when something new has been heard — and being driven by
   * the transcript keeps the service and the screen on the same clock.
   */
  advance(now: number, clock: Date): SegmentMove | null {
    if (!this.sessions.length) return null

    const next = this.nextIndex()
    // The printed times, moved along with the operator's last move; see `held`.
    const wallClock = this.sheetClock(clock)

    /*
     * The session model, once it has placed the service: it has read both
     * what the room sounds like and the printed times, so everything below
     * (which reads one or the other) waits on it. Its first placement may
     * take the service back from where the clock put it on starting — a
     * morning twenty minutes behind is still in its praise — and after that
     * it only moves on.
     */
    const model = this.model && this.timed(clock) ? this.model : null
    if (model && model.shown >= 0) {
      if (this.held) {
        if (now < this.heldUntil) return null
        this.held = false
      }
      // From when the belief has the room beginning it, which is before the screen moved.
      const began = model.shownSince ?? undefined
      if (!this.modelPlaced) {
        this.modelPlaced = true
        return this.moveTo(model.shown, now, 'heard', undefined, began)
      }
      return model.shown > this.index ? this.moveTo(model.shown, now, 'heard', undefined, began) : null
    }

    // Nothing has started yet: the first thing that sounds like the service
    // beginning starts it.
    if (this.index === -1) return this.placeAtStart(now, wallClock)

    // Where the operator put it, for as long as that item was printed to last.
    if (this.held) {
      if (now < this.heldUntil) return null
      this.held = false
    }

    /*
     * When the sheet has times, the times decide. Nothing else does.
     *
     * This used to be the other way round — the room decided and the clock
     * only argued — and over a real service that was wrong in both directions
     * at once. At five to eleven the app was still in the announcements the
     * sheet had ended three minutes earlier, because leaving a segment needed
     * four minutes' grace on top of the printed time and no evidence pulling
     * the other way. Twenty minutes later a choir ministration during the
     * family specials moved it into the Thanksgiving Celebration, half an hour
     * early, skipping the sermon entirely.
     *
     * The two failures have one cause: a service is a plan, and what a room
     * sounds like at any moment is not enough to reconstruct which item of a
     * plan it is in. Singing happens in four of the eight; prayer in three.
     * The times are the only thing that actually distinguishes them, and a
     * church that printed them meant them. So what is heard now decides only
     * what is *shown* — which song, which verse, which point — and never which
     * part of the service is running.
     */
    /*
     * Sustained singing enters the very next item, ahead of the clock.
     *
     * The one thing the room is allowed to say on a timed sheet, and the only
     * one worth hearing: whether it is singing is measured off the waveform
     * rather than inferred from words, and it points at the one thing a
     * segment change visibly does — whether the choir is being followed.
     *
     * Being wrongly *outside* a singing item is the expensive mistake: it is a
     * whole set with no lyrics on the screens. Being wrongly inside one is
     * nearly free, because the song follower needs two agreeing lines with a
     * three-pair line among them before it shows anything, and that never
     * occurred outside a song actually being sung. Replayed against the recorded service, letting this
     * run on a timed sheet cut the time a choir sang with a blank screen from
     * four minutes to one, and changed nothing else.
     *
     * Only the next item, never further: +2 is the Family Specials to
     * Thanksgiving jump that skipped a whole sermon.
     */
    const hereSings = segmentSings(this.kindAt(this.index))
    const singingNow = this.singingSince > 0 && now - this.lastSinging < SINGING_GAP_MS
    const nextSings = segmentSings(this.kindAt(this.index + 1))

    /*
     * Soon on the sheet as it was printed counts as well as on the sheet as an
     * overrun moved it. Released from the sermon at 12:04 on 27 Sep, the
     * Thanksgiving was moved to 12:14, so a choir singing it from 12:06 could
     * not bring it in until 12:09 — while the paper said it had begun at 11:45.
     */
    if (
      singingNow &&
      !hereSings &&
      nextSings &&
      now - this.singingSince >= SINGING_ENTERS_MS &&
      (this.startsSoon(this.index + 1, wallClock) || this.startsSoon(this.index + 1, clock) || this.lyricsNow(now))
    ) {
      return this.moveTo(this.index + 1, now, 'cue', undefined, this.singingSince)
    }

    /*
     * Otherwise, when the sheet has times, the times decide.
     *
     * Going by ear was wrong in both directions on one morning: at five to
     * eleven the app was still in the announcements the sheet had ended three
     * minutes earlier, and twenty minutes later a choir ministration during
     * the family specials moved it into the Thanksgiving Celebration, half an
     * hour early. A service is a plan, and what a room sounds like at any
     * moment cannot reconstruct which item of a plan it is in: singing happens
     * in four of the eight items and prayer in three. So everything except the
     * singing rule above is left to the printed times.
     */
    if (this.timed(wallClock)) {
      const due = this.dueIndex(wallClock)
      if (due <= this.index) return null
      /*
       * A singing item does not end while the room is still singing.
       *
       * The counterpart of the rule above, and the same evidence read the
       * other way: sustained singing brings the next item forward when that
       * item sings, so it must also hold the current one open. On a
       * thanksgiving Sunday the worship ran past its printed twenty minutes
       * and the app moved into the prayer session on the clock while the choir
       * was still going — which is bad twice over, because the words on the
       * screens stopped being the words being sung, and because a prayer item
       * lets notes through, so the summariser turned the lyrics into points
       * and put them up: "You take the honor, I just wanna say you'll get the
       * glor."
       *
       * Bounded, because a sheet that is only a suggestion is no sheet at all.
       * A morning that sings through the sermon still reaches the sermon.
       */
      /*
       * Nor does a sermon while its slides are still being preached through.
       *
       * The same evidence for a spoken item: the presentation it follows
       * moving on what is said. On 27 Sep the WORD was printed to end at
       * 11:35 and was preached until 11:55, its slides moving every few
       * minutes to the last; on the clock alone the app left it at 11:35 and
       * followed nothing of the last twenty minutes.
       *
       * And, before a singing item, nor while it is still reading scripture:
       * the evidence a sermon without a deck gives off. See `sermonGoesOn`.
       */
      // A sermon is not still being preached while the room is singing: that is the next thing begun.
      const preaching = (this.preachingNow(now) || this.sermonGoesOn(now)) && !singingNow
      const cap = Math.max(
        hereSings && (singingNow || this.songSungNow(now)) ? SINGING_HOLDS_MS : 0,
        preaching ? PREACHING_HOLDS_MS : 0
      )
      if (cap) {
        if (!this.heldSince) this.heldSince = now
        if (now - this.heldSince < cap) return null
      }
      /*
       * And an item held past its end makes the rest of the morning that late.
       *
       * Released twenty-six minutes after the WORD's printed end, the clock
       * said Thanksgiving, then four minutes later the closing — so Father's
       * Blessing was never entered, and the whole thanksgiving set was sung
       * under the closing item, which follows no songs. What the room held
       * open, the sheet waits for: the next item now, and every printed time
       * after it moved by the overrun, as an operator's move moves them.
       */
      if (this.heldSince) {
        this.heldSince = 0
        const times = onSheet(this.sessions)
        const first = times.find((t): t is number => t !== null)
        const nextStart = times[this.index + 1]
        if (first !== undefined && nextStart !== null && nextStart !== undefined) {
          const clockMs = (nowOnSheet(wallClock, first) * 60 + wallClock.getSeconds()) * 1000 + wallClock.getMilliseconds()
          const over = clockMs - nextStart * 60_000
          if (over > 0) {
            this.slipMs += over
            return this.moveTo(this.index + 1, now, 'clock')
          }
        }
      }
      return this.moveTo(due, now, 'clock')
    }

    if (next === -1) return null

    /*
     * And out of it when the singing stops.
     *
     * A singing item is over when the room stops singing, which is a fact
     * about the room and needs no phrase to confirm it.
     */
    if (hereSings && this.lastSinging > 0 && now - this.lastSinging >= SINGING_ENDS_MS) {
      const after = this.nextIndex()
      if (after !== -1 && now - this.since >= MIN_SEGMENT_MS) return this.moveTo(after, now, 'end', undefined, this.lastSinging)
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
    const ahead = this.aheadIndex(now)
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
  /**
   * Whether this schedule can be run off its own times.
   *
   * Two printed times at least, so a single stray one on an otherwise untimed
   * list does not switch the whole service over to a clock it cannot follow;
   * and the times have to describe roughly now, or a sheet opened on a Tuesday
   * would drive the service to its benediction before anyone had sung a note.
   * Everything else — a rehearsal, a schedule somebody typed without times —
   * falls back to going by ear.
   */
  private timed(wallClock: Date): boolean {
    return this.sessions.filter((s) => s.start).length >= 2 && this.clockApplies(wallClock)
  }

  private clockApplies(wallClock: Date): boolean {
    const times = onSheet(this.sessions).filter((t): t is number => t !== null)
    if (!times.length) return false
    const first = times[0]
    const last = times[times.length - 1]
    const now = nowOnSheet(wallClock, first)
    return now >= first - 60 && now <= last + 90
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
    // When the tracker first looked for the service: see beganInside.
    this.lookedFrom ??= this.onSheetNow(wallClock)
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
    const said = nearest(
      (index) => this.support(this.kindAt(index), now).weight >= 0.6 && this.startsSoon(index, wallClock)
    )
    if (said >= 0) return this.moveTo(said, now, 'start')

    // Then what is being sung, which says the kind but not which one of it.
    const singingNow = this.singingSince > 0 && now - this.lastSinging < SINGING_GAP_MS
    if (singingNow) {
      const sung = nearest((index) => {
        const kind = this.kindAt(index)
        return segmentSings(kind) && (this.startsSoon(index, wallClock) || this.lyricsNow(now))
      })
      if (sung >= 0) return this.moveTo(sung, now, 'start')
    }

    /*
     * But not, on the clock alone, an item printed before the service proper
     * (its first sung item), however much of it is left: the screens wait for
     * the service itself (the church's decision, 8 Dec). Started before the
     * main service, the sheet said Worker's Prayer Meeting or Sunday School
     * (printed from a quarter to eight and from eight, never on the stream),
     * and the screens named them through the countdown until the clock
     * reached Praise & Worship: on six of fourteen recorded services before a
     * rule for an item's last five minutes, and on 9 Aug and 27 Sep with more
     * of it left. The next item's printed time or the room places the
     * service; an item the room is heard in (what is said, above, or the
     * session model) still opens. Later in the service the clock's item
     * stands: restarted at 08:28, the prayer is on.
     */
    const firstSung = this.sessions.findIndex((s) => segmentSings(s.kind))
    if (due >= 0 && due < firstSung) return null

    /*
     * Nor, on the clock alone, the service's own first item when the stream
     * began inside its printed time: the room may not be in it. An evening
     * service printed from six and streamed from 18:06 began with the next
     * item at 18:11 (30 May), and the screens named the first through the
     * countdown. It opens once the room is heard in it: a sung first item on
     * its first window mostly sung, or what is said or sustained singing
     * (above), or the session model's placement. Started before its printed
     * time, the clock opens it on time. The church's decision (9 Dec), kept
     * apart to be easy to take out.
     */
    if (due >= 0 && due === Math.max(0, firstSung) && this.beganInside(due)) {
      // A sung first item is heard in its first mostly sung window, not a sustained minute later.
      const sung = segmentSings(this.kindAt(due)) && (this.lastHeard?.voiced ?? 0) >= FIRST_SUNG_SECONDS
      return sung ? this.moveTo(due, now, 'start') : null
    }

    // And failing both, the sheet alone: at nine o'clock a service is preaching.
    return due >= 0 ? this.moveTo(due, now, 'start') : null
  }

  /** Now, in minutes on the sheet's own line; null on a sheet without times. */
  private onSheetNow(wallClock: Date): number | null {
    const first = onSheet(this.sessions).find((t): t is number => t !== null)
    return first === undefined ? null : nowOnSheet(wallClock, first) + wallClock.getSeconds() / 60
  }

  /** Whether the tracker first looked for the service after item `index`'s printed start: the stream began inside it. */
  private beganInside(index: number): boolean {
    const at = onSheet(this.sessions)[index]
    return at !== null && at !== undefined && this.lookedFrom !== null && at < this.lookedFrom
  }

  /**
   * Whether an item may be entered ahead of its printed time.
   *
   * Always, on a sheet without times. On a timed one, only in the last five
   * minutes before it: the early entry exists for a choir starting a few
   * minutes before the sheet says, and on 27 Sep it fired six, seven and
   * sixteen minutes early — a video's soundtrack before the choir, a keyboard
   * under the blessing before Thanksgiving, and the prayer before Praise &
   * Worship.
   */
  private startsSoon(index: number, wallClock: Date): boolean {
    if (!this.timed(wallClock)) return true
    const times = onSheet(this.sessions)
    const at = times[index]
    const first = times.find((t): t is number => t !== null)
    if (at === null || at === undefined || first === undefined) return true
    return at - nowOnSheet(wallClock, first) <= EARLY_ENTRY_MINUTES
  }

  /** Which segment the printed times say should be running now. */
  private dueIndex(wallClock: Date): number {
    const times = onSheet(this.sessions)
    const first = times.find((t): t is number => t !== null)
    if (first === undefined) return -1
    const now = nowOnSheet(wallClock, first)
    let due = -1
    times.forEach((at, index) => {
      if (at !== null && at <= now) due = index
    })
    return due
  }

  private msPastStart(wallClock: Date, start: string): number {
    return minutesSince(wallClock, start) * 60_000
  }

  /** Wipes the service back to before it began. */
  reset(): void {
    this.marks = []
    this.index = -1
    this.lookedFrom = null
    this.lastHeard = null
    this.since = 0
    this.started = 0
    this.singingSince = 0
    this.lastSinging = 0
    this.heldSince = 0
    this.held = false
    this.lastLyrics = 0
    this.lastSongSung = 0
    // A new service starts on its printed times, whatever the last one ran to.
    this.heldUntil = 0
    this.slipMs = 0
    this.lastPreached = 0
    this.longestPreachGap = 0
    this.lastSermonWord = 0
    this.model = null
    this.modelPlaced = false
    this.modelMinutes = null
    this.operatorPlaced = false
  }

  /** Exposed so the director can report how sure it is. */
  confidence(now: number): number {
    if (this.index < 0) return 0
    const belief = this.model && this.modelPlaced ? this.model.belief : null
    if (belief) return Math.round((belief.parts[this.index] ?? 0) * 100)
    return Math.round(Math.min(1, this.support(this.kindAt(this.index), now).weight) * 100)
  }
}
