/**
 * Running the service with nobody at the desk.
 *
 * A church has one order of service, one playlist and one transcript, and until
 * now it also needed one person watching all three. This joins them: the run
 * sheet says what is meant to be happening, the transcript says what is
 * actually happening, and between them the app decides what belongs on the
 * screens.
 *
 * Everything here is a reaction to a heard line, not a clock tick. That is
 * deliberate — a slide that changes when the choir reaches the next line is
 * right, and one that changes every four seconds regardless is a distraction.
 * The clock is consulted only to decide which part of the service this is, and
 * only when nothing is being said either way.
 *
 * It lives in the main process because everything it needs is here: the
 * library, the transcript, the program and the timer. Going through the
 * renderer would add a round trip to every slide change for no benefit, and
 * would stop the moment somebody minimised the operator window.
 */
import type {
  Detection,
  DirectorState,
  Id,
  Playlist,
  SegmentKind,
  ServiceItem,
  Session,
  TranscriptLine
} from '@shared/types'
import type { ServiceContext, ServiceModule } from '../../context'
import { appendFileSync } from 'node:fs'
import { makeId } from '@shared/defaults'
import { SegmentTracker, cueKinds } from './segments'
import { SongIndex, shouldFollow, type SongPosition } from './songs'
import { POINTS_SCHEMA, POINTS_SYSTEM, prayerPoints, readPoints, samePoint } from './prayer'

/**
 * How long a prayer point stays up before the screen goes back to the theme.
 *
 * Long enough to pray it, short enough that a stale point is not still there
 * when the next one is being prayed.
 */
/**
 * How long anything the app put up by itself stays, at the outside.
 *
 * The rules below are tighter where there is something better to go on — a
 * song slide goes when the singing stops, a prayer point when the next one
 * arrives — but each of those needs the room to keep talking to notice. This
 * is the backstop for when it does not, and it starts again with every new
 * thing shown. Nought, which is a church saying it would rather the last thing
 * stayed, means no backstop.
 */
const holdMs = (): number | undefined => {
  const seconds = ctxRef?.settings().display.autoClearSeconds
  return seconds && seconds > 0 ? seconds * 1000 : undefined
}

const POINT_MS = 22_000

/** How long to keep showing a song slide after the singing stops. */
const SONG_IDLE_MS = 45_000

/**
 * How long after the last sung window the app still looks for songs.
 *
 * Long enough to bridge a spoken bar between verses or the leader talking over
 * the band, short enough that the sermon is never mistaken for singing.
 */
const SINGING_MEMORY_MS = 20_000

/** How often sung audio is allowed to vote for the part of the service it is. */
const SUNG_VOTE_EVERY_MS = 30_000

let ctxRef: ServiceContext | null = null

const ctx = (): ServiceContext => {
  if (!ctxRef) throw new Error('The service director is not running yet.')
  return ctxRef
}

/* --------------------------------------------------------------- state */

let enabled = false
let scheduleId: Id | null = null
let playlistId: Id | null = null

let sessions: Session[] = []
let scheduleName: string | null = null
let items = new Map<Id, ServiceItem>()
let songIndex = new SongIndex([])
let tracker = new SegmentTracker([])

let position: SongPosition | null = null
/*
 * "Never happened" has to read as long ago, not as a moment ago.
 *
 * These are compared against the clock, and the clock now counts from the
 * start of the service rather than from 1970 — so a zero here stopped meaning
 * "the distant past" and started meaning "the first seconds of the service".
 * The first sung window was thrown away as a repeat of a vote never cast, and
 * the app believed it had heard singing before anybody had sung.
 */
let lastSongAt = -Infinity
let recentPoints: Array<{ text: string; at: number }> = []
let pointClearAt = 0
/** A request to phrase a point is in flight. */
let phrasing = false
/** When the room last sounded sung, and whether the gate reports at all. */
let singingAt = -Infinity
let lastSungVoteAt = -Infinity
let soundSeen = false
/** The text of each transcript line that has already been voted on. */
let votedText = new Map<Id, string>()
let unsubscribe: (() => void) | null = null

/**
 * The service's own clock, in milliseconds since it started.
 *
 * Every rule here is about how a service unfolds — how long a set has been
 * sung, how far apart two cues were — and those are facts about the service,
 * not about the machine. They differ whenever the two clocks do: a recording
 * replayed at three times put sung windows thirty seconds apart on the wall and
 * ninety seconds apart in the service, so every threshold measured that way was
 * measured through a three-fold distortion.
 *
 * Both readings measure the same thing — time since the service began — so the
 * one can take over from the other without a step. Measuring one from the epoch
 * and the other from zero does not: adopting the audio position mid-service
 * threw every timestamp already recorded a billion seconds into the future, and
 * the tracker discarded all of its evidence at the first window it heard.
 *
 * Only the driver that actually hears the audio may set it. A transcript line
 * carries a time too, but a recogniser handed text rather than sound stamps
 * them all at a fraction of a second, which freezes the service at seventy
 * milliseconds and collapses every span to zero.
 */
let startedWallAt = 0
let serviceMs = 0
let serviceKnown = false

const now = (): number => (serviceKnown ? serviceMs : Date.now() - startedWallAt)

/** Moves the service clock forward; it never runs backwards. */
const markServiceTime = (seconds: number | undefined): void => {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return
  serviceKnown = true
  serviceMs = Math.max(serviceMs, Math.round(seconds * 1000))
}

/*
 * A record of why the app did what it did, when somebody is asking.
 *
 * A service is ninety minutes long, and a decision in the middle of one cannot
 * be reconstructed afterwards from the transcript: twice a segment changed with
 * no visible cause and there was nothing to look at. Stamped on the service's
 * own clock, so a line in it lines up with a minute of the recording. Off
 * unless AUTOSERMON_DIRECTOR_LOG names a file, so it costs a live service
 * nothing.
 */
const TRACE = process.env.AUTOSERMON_DIRECTOR_LOG ?? ''

const trace = (what: string, detail: unknown): void => {
  if (!TRACE) return
  try {
    const line = JSON.stringify({ t: Math.round(now() / 1000), what, detail })
    appendFileSync(TRACE, `${line}
`)
  } catch {
    // Diagnostics must never be able to stop a service.
  }
}

const state = (): DirectorState => {
  const segment = tracker.state
  const session = sessions[segment.index]
  return {
    enabled,
    scheduleId,
    scheduleName,
    segmentCount: sessions.length,
    playlistId,
    segmentIndex: segment.index,
    segmentName: session?.name ?? null,
    segmentKind: segment.kind,
    confidence: tracker.confidence(now()),
    songId: position?.itemId ?? null,
    slideIndex: position?.slideIndex ?? null,
    songCount: songIndex.songs().length
  }
}

const publish = (): void => {
  ctxRef?.emit({ type: 'director:state', state: state() })
}

/* -------------------------------------------------------------- loading */

/**
 * Reloads the schedule and playlist the director is running.
 *
 * Called whenever the library changes, because an operator editing a song
 * mid-service must not leave the follower matching against lyrics that are no
 * longer on the screen.
 */
const reload = async (): Promise<void> => {
  const library = ctx().services.library
  if (!library) return
  const snapshot = await library.snapshot()

  /*
   * A schedule that can actually be run, when nobody has named one.
   *
   * The first in the library is whatever the church made first — for most that
   * is the sample schedule, whose items say nothing about which part of the
   * service they are. Running it means every segment reads as 'other', so the
   * app follows nothing and does it silently, which is indistinguishable from
   * being broken. Preferring one that classifies its items at least fails
   * visibly, and the operator's own choice always wins over both.
   */
  const runnable = snapshot.schedules.filter((s) => s.sessions.some((x) => x.kind && x.kind !== 'other'))
  /*
   * The order of service loaded in the Timer, unless told otherwise.
   *
   * That screen is where a church says which service it is running today, and
   * it is already showing the times, the ministers and the running order. Any
   * second place to say it is a way for the two to disagree.
   */
  const loaded = ctx().services.timer?.scheduleId() ?? null
  const schedule = scheduleId
    ? snapshot.schedules.find((s) => s.id === scheduleId)
    : (snapshot.schedules.find((s) => s.id === loaded) ?? runnable[0] ?? snapshot.schedules[0])
  scheduleId = schedule?.id ?? null
  scheduleName = schedule?.name ?? null
  sessions = schedule?.sessions ?? []
  tracker.setSessions(sessions)

  /*
   * The playlist that schedule belongs to, when nobody has named one.
   *
   * Same failure otherwise: `playlists[0]` is last year's, so the follower
   * spends the morning matching a choir against songs nobody is singing.
   */
  const owned = schedule
    ? snapshot.playlists.find((p) => {
        const ids = new Set(p.itemIds)
        return schedule.sessions.some((x) => x.triggerItemId && ids.has(x.triggerItemId))
      })
    : undefined
  const playlist: Playlist | undefined = playlistId
    ? snapshot.playlists.find((p) => p.id === playlistId)
    : (owned ?? snapshot.playlists[0])
  playlistId = playlist?.id ?? null

  items = new Map(snapshot.items.map((item) => [item.id, item]))
  /*
   * Only the playlist's own songs, in its order.
   *
   * Indexing the whole library would be worse than useless: a church has years
   * of songs, most of a Sunday's lyrics appear in several of them, and the
   * follower would spend the morning choosing between six settings of the same
   * chorus. The playlist is the statement of what is being sung today.
   */
  const songs = (playlist?.itemIds ?? [])
    .map((id) => items.get(id))
    .filter((item): item is ServiceItem => Boolean(item) && item!.kind === 'song')
  songIndex = new SongIndex(songs)
  publish()
}

/* ------------------------------------------------------------- actions */

/** Puts a song slide on the screens. */
const showSlide = (itemId: Id, slideIndex: number): void => {
  const item = items.get(itemId)
  const slide = item?.slides[slideIndex]
  if (!item || !slide) return
  ctx().services.program?.show({ type: 'slide', itemId, slideIndex, slide }, holdMs())
  position = { itemId, slideIndex }
  lastSongAt = now()
  pointClearAt = 0
  publish()
}

/** Puts a prayer point on the screens as a note. */
const showPoint = (text: string): void => {
  ctx().services.program?.show(
    {
      type: 'note',
      note: { id: makeId(), text, type: 'point', at: now(), starred: false, shared: true }
    },
    holdMs()
  )
  pointClearAt = now() + POINT_MS
  publish()
}

/**
 * Starts whichever segment the tracker has moved into.
 *
 * The timer is started from here rather than left to run on its own clock so
 * that the countdown on the stage screen means what it says: time left in the
 * part of the service that is actually happening, not the part that was
 * scheduled to be.
 */
/**
 * How far into an item the morning already is.
 *
 * Only ever asked at the moment a service is picked up, and only of the item
 * the sheet's own times chose — the answer for a handover heard in the room is
 * always nought, because as far as the room is concerned it is starting now.
 */
const goneFrom = (start: string | undefined): number => {
  if (!start) return 0
  const [h, m] = start.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0
  const clock = new Date()
  const gone = (clock.getHours() * 60 + clock.getMinutes() - (h * 60 + m)) * 60 + clock.getSeconds()
  return gone > 0 ? gone : 0
}

const enterSegment = (index: number, elapsedSeconds = 0): void => {
  const session = sessions[index]
  if (!session) return
  trace('enter', { index, name: session.name, kind: session.kind, weights: tracker.weights(now()) })
  ctx().services.timer?.startSession(session.id, elapsedSeconds)

  position = null
  recentPoints = []
  pointClearAt = 0

  // Nothing carries over between segments; the previous one's last slide is
  // not what the congregation should be looking at during this one.
  const kind = session.kind ?? 'other'
  if (kind !== 'praise' && kind !== 'thanksgiving') ctx().services.program?.clearSlide()
  publish()
}

/** Takes a point, wherever it came from, and puts it up if it is new. */
const offerPoint = (text: string, at: number): boolean => {
  if (recentPoints.some((seen) => samePoint(seen.text, text))) return false
  recentPoints = [...recentPoints.filter((p) => at - p.at < 5 * 60_000), { text, at }]
  showPoint(text)
  return true
}

/**
 * Turns what the leader prayed into the point the congregation reads.
 *
 * Runs alongside rather than in the way: the heard sentence is not put up
 * first and then replaced, because a screen that rewrites itself a second
 * later is worse than one that waits. Only when there is no model to ask does
 * the leader's own sentence go up, which is a quotation rather than a point
 * and is the best that can be done offline.
 */
const phrasePoints = async (heardText: string, fallback: string[], at: number): Promise<void> => {
  const ai = ctxRef?.services.ai
  /*
   * The same switch that decides how a sermon's points are made.
   *
   * Settings › Bible & AI already asks online or offline once, for turning
   * heard speech into something worth showing, and a prayer point is that same
   * job on a different part of the service. A second toggle would let a church
   * end up online for one and offline for the other, which is not a
   * distinction anybody wants to make.
   */
  const online = ctxRef?.settings().bible.paraphrase.mode === 'online'
  if (!online || !ai?.configured()) {
    /*
     * The first petition that has not been up yet, not the first petition.
     *
     * A transcript line grows: the paragraph the recogniser is building holds
     * everything said since it started, so the earliest petition in it is the
     * one already on the screen and every later one is what has just been
     * prayed. Taking `fallback[0]` meant the screen showed the leader's opening
     * sentence for the whole prayer session and nothing after it.
     */
    for (const point of fallback) if (offerPoint(point, at)) break
    return
  }
  // One request at a time: the leader keeps talking, and three overlapping
  // answers would fight over the screen.
  if (phrasing) return
  phrasing = true

  try {
    const already = recentPoints.length
      ? `\n\nAlready on the screen (do not repeat these):\n- ${recentPoints.slice(-6).map((p) => p.text).join('\n- ')}`
      : ''
    const defaults = ai.defaults()
    const res = await ai.complete({
      provider: defaults.provider,
      model: defaults.model,
      temperature: 0.2,
      maxTokens: 220,
      json: POINTS_SCHEMA,
      messages: [
        { role: 'system', content: POINTS_SYSTEM + already },
        { role: 'user', content: heardText }
      ]
    })

    let parsed: unknown = null
    try {
      parsed = JSON.parse(res.text.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim())
    } catch {
      parsed = null
    }
    const points = readPoints(parsed)
    // Still praying? The segment may have moved on while the model was thinking.
    if (tracker.state.kind !== 'prayer' || !enabled) return
    for (const point of points) if (offerPoint(point, now())) break
  } catch {
    /*
     * The provider is unreachable, out of quota, or slow.
     *
     * Nothing is shown and nothing is said about it. A prayer session is the
     * wrong moment to learn that a key expired, and the leader's own sentence
     * is not worth putting up when the reason it would be there is a failure.
     */
  } finally {
    phrasing = false
  }
}

/* -------------------------------------------------------------- hearing */

/** A heard line, dispatched by whatever part of the service this is. */
const onLine = (line: TranscriptLine): void => {
  if (!enabled || !line.final || !line.text.trim()) return
  const at = now()
  trace('line', { id: line.id, audio: line.t, text: line.text })

  /*
   * Cues are counted once, on the words that are new.
   *
   * A transcript line grows: the recogniser hands back the whole paragraph
   * again each time it extends it, so running the cues over `line.text` votes
   * for everything in the paragraph once per growth. One sentence became two
   * votes and sometimes three, which is enough to clear any bar — over a real
   * service a preacher saying "live a life of thanksgiving" in the middle of
   * his sermon moved the whole service to the Thanksgiving Celebration nine
   * minutes early, on the strength of one phrase counted twice.
   */
  const previous = votedText.get(line.id) ?? ''
  const fresh = line.text.startsWith(previous) ? line.text.slice(previous.length) : line.text
  votedText.set(line.id, line.text)
  if (votedText.size > 200) {
    for (const key of [...votedText.keys()].slice(0, 100)) votedText.delete(key)
  }
  const cues = cueKinds(fresh)
  for (const cue of cues) tracker.observe(cue.kind, cue.weight, at)

  /*
   * Praying is evidence of a prayer session, and almost the only evidence there
   * is.
   *
   * A handover is announced once — "let us pray" — and then nothing said for
   * the next ten minutes matches any phrase, so the segment had no evidence for
   * its own existence and the app could be argued out of it by anything. What
   * it does have is petitions: sentences addressed upward asking for something,
   * which a sermon almost never contains for long.
   *
   * Read from the new words only, like the cues, so one petition is one vote.
   */
  const petitions = prayerPoints(fresh)
  if (petitions.length) tracker.observe('prayer', 0.5, at)

  /*
   * Songs are only looked for while the room is actually singing.
   *
   * Lyrics match a little of anything — a sermon matched the morning's songs
   * often enough to keep voting for praise, which is the segment the follower
   * was already in, which kept it there. The gate's own verdict breaks the
   * circle: it says whether the sound is sung or spoken before any words are
   * recognised, and it is right about it 98% of the time.
   */
  /*
   * Whether the gate has actually heard singing, as opposed to the app merely
   * believing it is in a singing part of the service. The matcher's bar
   * depends on it.
   */
  const heardSinging = soundSeen && at - singingAt < SINGING_MEMORY_MS
  const match = shouldLookForSongs(at) ? songIndex.match(line.text, position) : null
  /*
   * With no gate to say so, a matched song is what says the room is singing.
   *
   * Only where there is no sound report: where there is, the sound votes, and
   * this would be the circular vote that locked the tracker into praise for a
   * whole service.
   *
   * And never when the same words already said something else. Lyrics match a
   * little of anything, so "Father we ask that you would provide for every
   * family" matched a song and voted praise at full weight — against the
   * petition in the very same sentence, which was worth half as much. Every
   * prayer the leader prayed argued that the choir was singing. One utterance
   * votes for one part of the service, and the weight sits under a spoken cue
   * so a real handover always wins.
   */
  const saidSomethingElse =
    petitions.length > 0 || cues.some((c) => c.kind !== 'praise' && c.kind !== 'thanksgiving')
  if (!soundSeen && !saidSomethingElse && match && shouldFollow(match, match.itemId === position?.itemId, false)) {
    const kind = tracker.singingKind()
    if (kind) tracker.observe(kind, 0.6, at)
    /*
     * Before the service has been placed there is no kind to vote for — a
     * choir is a choir whichever of the morning's singing items this is, and
     * which one it is depends on the time of day rather than on the words. So
     * what gets recorded is the bare fact that the room is singing, which is
     * what places it.
     */
    else tracker.observeSinging(at)
  }

  const move = tracker.advance(at, new Date())
  if (move) enterSegment(move.to)

  switch (tracker.state.kind) {
    case 'praise':
    case 'thanksgiving': {
      if (!match || !shouldFollow(match, match.itemId === position?.itemId, heardSinging)) break
      if (match.itemId === position?.itemId && match.slideIndex === position.slideIndex) {
        lastSongAt = at
        break
      }
      showSlide(match.itemId, match.slideIndex)
      break
    }
    case 'prayer': {
      /*
       * The patterns decide whether to ask; the model decides what to say.
       *
       * Calling on every line would spend a request on "amen" and on the
       * leader telling the room to stand. Calling only when a petition was
       * actually heard keeps the requests to the moments that have a point in
       * them.
       */
      if (petitions.length) void phrasePoints(fresh, petitions, at)
      break
    }
    default:
      break
  }

  /*
   * Take the last song slide down once the singing has plainly stopped.
   *
   * Left alone, the final slide of the last song stays on every screen through
   * the announcements — which is exactly the thing an operator is there to
   * prevent, and the most visible way for this to look broken.
   */
  if (position && at - lastSongAt > SONG_IDLE_MS) {
    ctx().services.program?.clearSlide()
    position = null
    publish()
  }
  if (pointClearAt && at > pointClearAt) {
    ctx().services.program?.clearSlide()
    pointClearAt = 0
    publish()
  }
}

/**
 * A scripture reference the detector found.
 *
 * Only used as evidence about where the service is. Putting the verse on the
 * screen is Auto live's job and stays there: the two settings are separate
 * because a church may well want scripture followed without the whole service
 * being run for it.
 *
 * Weighted heavily because it is nearly unambiguous. Somebody reading out a
 * chapter and verse is preaching, and over a recorded service six of them
 * arrived during the sermon and none anywhere else.
 */
const onDetection = (detection: Detection): void => {
  if (!enabled) return
  trace('detection', { kind: detection.kind, ref: detection.ref })
  if (detection.kind !== 'direct') return
  tracker.observe('word', 1, now())
}

/**
 * What the room sounds like, from the voice gate.
 *
 * The only direct measurement of whether people are singing: a physical
 * property of the sound rather than an opinion about the words. It matters
 * because the alternative was circular — the follower matched lyrics against
 * whatever it heard, a little of anything matches something, and every match
 * voted for the segment the app was already in. Over ninety minutes of a real
 * service that lock never broke: it entered praise twenty seconds in and was
 * still in praise at the benediction.
 *
 * Sung audio says praise or thanksgiving depending on which the service has
 * reached; spoken audio says nothing about which segment it is, only that it
 * is not singing, which is enough to let the others win.
 */
const onSound = (sound: { voiced: boolean; speech: boolean; atSeconds?: number }): void => {
  if (!enabled) return
  soundSeen = true
  markServiceTime(sound.atSeconds)
  trace('sound', { voiced: sound.voiced, at: sound.atSeconds })
  if (!sound.voiced) return
  const at = now()
  singingAt = at

  /*
   * Sung audio votes, but not on every window.
   *
   * A window arrives every few seconds, so unthrottled this was five hundred
   * and forty-five of the run's five hundred and eighty-four observations —
   * one kind of evidence drowning every other, including the handovers that
   * were trying to move the service on. Once every half minute says the same
   * thing without shouting it.
   */
  if (at - lastSungVoteAt < SUNG_VOTE_EVERY_MS) return
  lastSungVoteAt = at
  tracker.observeSinging(at)
}

/**
 * Whether songs are worth looking for right now.
 *
 * With the gate reporting, its verdict decides: it measures the sound itself,
 * which is better evidence than anything the words can offer.
 *
 * Without it, the old rule stands. Not every driver hears audio — a cloud or
 * remote recogniser is handed the microphone by the renderer and sends back
 * only text, so no window ever passes through the gate and no report is ever
 * made. Treating that silence as "nobody is singing" would switch song
 * following off entirely for every church that does not transcribe locally.
 */
const shouldLookForSongs = (at: number): boolean => {
  if (soundSeen) return at - singingAt < SINGING_MEMORY_MS
  const kind = tracker.state.kind
  return kind === 'praise' || kind === 'thanksgiving' || tracker.state.index === -1
}

/* -------------------------------------------------------------- module */

const start = async (): Promise<void> => {
  if (enabled) return
  await reload()
  if (!sessions.length) {
    throw new Error('There is no order of service loaded. Import one, or build a schedule first.')
  }
  enabled = true
  startedWallAt = Date.now()
  tracker.watch(TRACE ? (mark) => trace('observe', mark) : null)
  tracker.reset()
  position = null
  recentPoints = []
  singingAt = -Infinity
  lastSungVoteAt = -Infinity
  lastSongAt = -Infinity
  soundSeen = false
  serviceMs = 0
  serviceKnown = false
  votedText = new Map()

  /*
   * Place it now, rather than on the first thing it hears.
   *
   * A service is not always started before it starts. The app gets opened
   * late, or restarted mid-morning, and waiting for whisper to deliver a line
   * before deciding where the service is leaves half a minute of "Listening…"
   * with the screens blank — and, worse, leaves the timer unstarted for an
   * item already half over. The clock is enough to place it on its own, so it
   * does, and the first thing actually heard corrects it if the morning has
   * run away from the sheet.
   */
  const move = tracker.advance(now(), new Date())
  if (move) enterSegment(move.to, goneFrom(sessions[move.to]?.start))
  publish()
}

const stop = (): void => {
  if (!enabled) return
  enabled = false
  position = null
  recentPoints = []
  pointClearAt = 0
  publish()
}

const mod: ServiceModule = {
  name: 'director',

  register(context) {
    ctxRef = context
    tracker = new SegmentTracker([])

    context.handle('director:state', async () => state())

    context.handle('director:start', async () => {
      await start()
      return state()
    })

    context.handle('director:stop', async () => {
      stop()
      return state()
    })

    context.handle('director:use', async (schedule: Id | null, playlist: Id | null) => {
      scheduleId = schedule
      playlistId = playlist
      await reload()
      tracker.reset()
      return state()
    })

    /** Lets the operator take over: jump to a segment by hand. */
    context.handle('director:goToSegment', async (index: number) => {
      const move = tracker.moveTo(index, now(), 'cue')
      if (move) enterSegment(move.to)
      return state()
    })

    context.services.director = {
      state,
      enabled: () => enabled,
      onLine,
      onDetection,
      onSound
    }
  },

  async ready() {
    const transcription = ctxRef?.services.transcription
    unsubscribe = transcription?.onLine?.(onLine) ?? null
    await reload().catch(() => undefined)
  },

  dispose() {
    unsubscribe?.()
    unsubscribe = null
    enabled = false
    ctxRef = null
  }
}

export default mod
