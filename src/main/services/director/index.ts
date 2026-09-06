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
let items = new Map<Id, ServiceItem>()
let songIndex = new SongIndex([])
let tracker = new SegmentTracker([])

let position: SongPosition | null = null
let lastSongAt = 0
let recentPoints: Array<{ text: string; at: number }> = []
let pointClearAt = 0
/** A request to phrase a point is in flight. */
let phrasing = false
/** When the room last sounded sung, and whether the gate reports at all. */
let singingAt = 0
let soundSeen = false
let unsubscribe: (() => void) | null = null

const now = (): number => Date.now()

const state = (): DirectorState => {
  const segment = tracker.state
  const session = sessions[segment.index]
  return {
    enabled,
    scheduleId,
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
  const schedule = scheduleId
    ? snapshot.schedules.find((s) => s.id === scheduleId)
    : (runnable[0] ?? snapshot.schedules[0])
  scheduleId = schedule?.id ?? null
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
  ctx().services.program?.show({ type: 'slide', itemId, slideIndex, slide })
  position = { itemId, slideIndex }
  lastSongAt = now()
  pointClearAt = 0
  publish()
}

/** Puts a prayer point on the screens as a note. */
const showPoint = (text: string): void => {
  ctx().services.program?.show({
    type: 'note',
    note: { id: makeId(), text, type: 'point', at: now(), starred: false, shared: true }
  })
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
const enterSegment = (index: number): void => {
  const session = sessions[index]
  if (!session) return
  ctx().services.timer?.startSession(session.id)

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

  // What the words say about which part of the service this is.
  for (const cue of cueKinds(line.text)) tracker.observe(cue.kind, cue.weight, at)

  /*
   * Songs are only looked for while the room is actually singing.
   *
   * Lyrics match a little of anything — a sermon matched the morning's songs
   * often enough to keep voting for praise, which is the segment the follower
   * was already in, which kept it there. The gate's own verdict breaks the
   * circle: it says whether the sound is sung or spoken before any words are
   * recognised, and it is right about it 98% of the time.
   */
  const match = shouldLookForSongs(at) ? songIndex.match(line.text, position) : null
  /*
   * With no gate to say so, a matched song is what says the room is singing.
   *
   * Only where there is no sound report: where there is, the sound votes and
   * this would be the circular vote that locked the tracker into praise for a
   * whole service.
   */
  if (!soundSeen && match && shouldFollow(match, match.itemId === position?.itemId)) {
    tracker.observe(tracker.state.kind === 'thanksgiving' ? 'thanksgiving' : 'praise', 1, at)
  }

  const move = tracker.advance(at, new Date())
  if (move) enterSegment(move.to)

  switch (tracker.state.kind) {
    case 'praise':
    case 'thanksgiving': {
      if (!match || !shouldFollow(match, match.itemId === position?.itemId)) break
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
      const heard = prayerPoints(line.text)
      if (heard.length) void phrasePoints(line.text, heard, at)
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
const onSound = (sound: { voiced: boolean; speech: boolean }): void => {
  if (!enabled) return
  soundSeen = true
  if (!sound.voiced) return
  const at = now()
  singingAt = at
  tracker.observe(tracker.state.kind === 'thanksgiving' ? 'thanksgiving' : 'praise', 0.5, at)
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
  tracker.reset()
  position = null
  recentPoints = []
  singingAt = 0
  soundSeen = false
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
