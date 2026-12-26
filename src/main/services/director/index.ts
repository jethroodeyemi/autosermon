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
import { tr } from '../../../shared/i18n'
import { heardInEnglish, setHeardLanguage } from '../bible/spoken'
import type {
  Detection,
  DirectorState,
  Id,
  MainEvent,
  Playlist,
  SegmentKind,
  ServiceItem,
  Session,
  Slide,
  TranscriptLine
} from '@shared/types'
import type { LibrarySnapshot } from '@shared/ipc'
import type { ServiceContext, ServiceModule } from '../../context'
import { onMainEvent } from '../../ipc'
import { log } from '../../log'
import { appendFileSync } from 'node:fs'
import { makeId } from '@shared/defaults'
import { baseLanguage, sermonLanguage } from '@shared/languages'
import { segmentKind, segmentSings } from '@shared/types'
import { servicePlaylist } from '@shared/service-playlist'
import { linkIsSung, linkedIds } from '@shared/session-link'
import {
  SUSTAINED_SINGING_WINDOW_MS,
  minutesSince,
  roomIsSinging,
  songIsOnTheScreens,
  songAtEntry,
  SegmentTracker,
  cueKinds,
  sustainsSinging,
  type SegmentMove
} from './segments'
import {
  SWITCH_VOICED_WINDOW_MS,
  SongEntry,
  SongIndex,
  announcedEntry,
  announcesSong,
  fastMove,
  followsSongUp,
  hookHeld,
  modelHeard,
  newWordsAgree,
  nextListFor,
  pulpitOnly,
  shouldFollow,
  songRuns,
  songUpHolds,
  staleReturn,
  switchesSooner,
  talkedEntry,
  type SongMatch,
  type SongPosition
} from './songs'
import { SongTracker, slideLines, type HeardKey } from './song-tracker'
import { SongFollower, followerStep, keyShares } from './song-follower'
import { keepSongOrder, loadSongOrders, songOrders } from './song-orders'
import { RoomWindows, lyricTriples } from './session-model'
import type { SoundReport } from '../transcription/sound-shape'
import { parseReferences } from '../bible/parser'
import { SongSpotter } from './song-spotter'
import { lyricKeys } from './songs'
import { prayerPoints } from './prayer'
import { followerOf, READ_ON_VERSES, VERSE_FIRST_MS, takesFromVerse, wordsOf, type DeckFollower } from './deck'
import { inAnyOrder, linkedKinds, spokenFrom } from './linked'
import { deckMeaning, stopMeaning } from './meaning'
import { ASK_EVERY_MS, nameSong } from './name-song'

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
  if (!ctxRef) throw new Error(tr('The service director is not running yet.'))
  return ctxRef
}

/* --------------------------------------------------------------- state */

let enabled = false
let scheduleId: Id | null = null
let playlistId: Id | null = null

let sessions: Session[] = []

/**
 * An item with no saved type is read from its name, the way the Schedule page
 * labels it, so what the operator sees there is what the app follows.
 */
const withKind = (session: Session): Session =>
  session.kind ? session : { ...session, kind: segmentKind(session.name) }
/** What each session is by its type or its name, before what it is linked to is looked at (`takeLinks`). */
let ownKinds = new Map<Id, SegmentKind>()
let scheduleName: string | null = null
let playlists: Playlist[] = []
/** The library's items, each as this service takes it: sung, or spoken (linked.ts). */
let items = new Map<Id, ServiceItem>()
let songIndex = new SongIndex([])
/**
 * A song index per playlist or song a session is linked to, besides the
 * service's own, under `songsKey`.
 *
 * Built once at load rather than per line: a service sings from several lists
 * — the opening worship, the thanksgiving set, the closing songs — and
 * rebuilding an index on every heard phrase would put a pass over the
 * morning's lyrics inside the hot path.
 */
let songIndexes = new Map<Id, SongIndex>()
/**
 * By item: the service's list and the next item's together, for an item that
 * names no list and does not sing. See `nextListFor`.
 */
let nextIndexes = new Map<number, SongIndex>()
/** The list the follower searched last, so a change of list clears its place. See `listInPlay`. */
let lastSearched: string | null = null
/** Searched by a session that names no list, when nothing is followed from outside it. */
const NO_SONGS = new SongIndex([])
/** Distinct songs across every index built, for `DirectorState.songCount`. */
let songCount = 0

/**
 * Whether a session that names no playlist follows songs from outside it.
 *
 * Settings → Bible & AI → General → Follow songs outside the session. On, it
 * sings from the service's list, and one that does not sing from the next
 * session's list beside it (`nextListFor`) — which is how every service ran
 * until 18 Oct. Off, the default, a session follows only what it is linked
 * to, or nothing. A slide had gone up in a part of
 * the service it had nothing to do with, and an operator cannot tell from a
 * session's own settings what it will reach for when they say nothing.
 *
 * Read at each build of the indexes, not per line; `builtOutside` is what they
 * were built under, and a change to the setting builds them again.
 */
const outsideSession = (): boolean => ctxRef?.settings().bible.general.followOutsideSession === true
let builtOutside = false
/** The language the songs and slides were last read in: what counts as a word is each language's own. */
const sermonIn = (): string => baseLanguage(sermonLanguage(ctx().settings()))
let builtIn = ''
let tracker = new SegmentTracker([])
/** The presentation the current item is spoken from, followed; see deck.ts, and linked.ts for which it is. */
let deck: DeckFollower | null = null
/** When the item the service is in was entered, by the wall clock. */
let enteredWallAt = -Infinity

let position: SongPosition | null = null
/**
 * The slide the screens last moved off, when, and whether settled words moved
 * them — for the two return blocks in `fastMove` and `staleReturn`.
 */
let left: (SongPosition & { at: number; settled: boolean }) | null = null
/**
 * The song slide the follower last knew to be on the screens, as
 * `itemId|slideIndex`: one it put up, or one it took its place from. See
 * `takeOperatorSong`.
 */
let knownUp: string | null = null
/**
 * The Auto live switch, which the window owns and reports (director:autoLive).
 *
 * It was held on while a service ran; an operator could not take the screens
 * back without stopping the service (8 Oct). Off, the service is still
 * followed — its parts, its timer, the place in a song — but nothing here puts
 * a slide up or takes one down; verses and notes the window holds itself.
 *
 * Off until a service starts, as a fresh window has it: a window loaded again
 * takes the switch from here (DirectorState.autoLive), and one reloaded after a
 * failed start would otherwise come back with Auto live on.
 */
let autoLiveOn = false
/**
 * The line-level follower for the song up (song-follower.ts), wherever the
 * engine times its words (onWords; the NVIDIA engine does): on 7 services'
 * truth it had the sung line on the screens 70% of the sung time where the
 * slide matcher it replaces had 54% (9 Dec 2026). AUTOSERMON_LINE_TRACKER=0
 * leaves songs to the slide matcher; =old uses the word-by-word tracker
 * before it (song-tracker.ts).
 */
const LINE_TRACKER = process.env.AUTOSERMON_LINE_TRACKER !== '0'
const OLD_TRACKER = process.env.AUTOSERMON_LINE_TRACKER === 'old'
/** The follower starts from the orders the room sang each song in before (song-orders.ts); AUTOSERMON_SONG_MEMORY=0 for a replay without. */
const SONG_MEMORY = process.env.AUTOSERMON_SONG_MEMORY !== '0'
/** The song spotter (song-spotter.ts) enters songs on their first words; needs the line follower's words. */
const SPOTTER = LINE_TRACKER && process.env.AUTOSERMON_SPOTTER !== '0'
let lineTracker: SongTracker | SongFollower | null = null
/** Whether the line follower has the song: only once the engine has given words with their times. */
const lineFollowing = (): boolean => LINE_TRACKER && wordsTimed
let lineTicker: ReturnType<typeof setTimeout> | null = null
/** The step of the engine clock (song-follower.ts DT) the line follower was last asked at. */
let lineAsked = -Infinity
/** The engine's clock: the second after the last gate verdict, and the wall time it came. */
let gateSecond = 0
let gateWall = 0
/** What the room sounded like, ten seconds at a time, for the session model; see SegmentTracker.hear. */
const roomWindows = new RoomWindows()
/** Whether the engine gives settled words with their times (the NVIDIA engine does); then lines are not counted again. */
let wordsTimed = false
/** The way the room went through the song being left, kept for the next time it is sung (song-orders.ts). */
const keepOrder = (follower: SongTracker | SongFollower | null): void => {
  if (!SONG_MEMORY || !(follower instanceof SongFollower)) return
  const slides = items.get(follower.itemId)?.slides ?? []
  keepSongOrder(
    follower.itemId,
    follower.order().flatMap((s) => (slides[s] ? [slides[s].id] : []))
  )
}
/** The place in the song is gone, and with it the slide just left. */
const forgetPlace = (): void => {
  keepOrder(lineTracker)
  position = null
  left = null
  lineTracker = null
  if (lineTicker) clearTimeout(lineTicker)
  lineTicker = null
}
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
/** When a heard line was last recognised as a song's own words. */
let lastLyricAt = -Infinity
/** When a heard line last named the song on the screens, for the idle clear. */
let lastSongLyricAt = -Infinity
/** When a heard line last agreed with the song actually on the screens. */
let lastAgreedAt = -Infinity
/**
 * When the room was last heard singing the song on the screens: a settled
 * line's own new words agreed with it, or it went up. See `switchesSooner`.
 */
let lastSungAt = -Infinity
/** When a reference was last read aloud, which is not singing. */
let lastReadingAt = -Infinity
/** When a song was last handed to the room ("help us with this song"), and what the last looked-at line named. See `announcedEntry`. */
let announcedAt = -Infinity
let lastNamed: { itemId: Id; good: boolean } | null = null

/** The rule for when a new song has been heard enough to go up. */
const songEntry = new SongEntry()

/**
 * How long after the last song a set is still considered to be running.
 *
 * Long enough to cover the leader talking between songs, short enough that a
 * sermon half an hour later is not mistaken for a worship set.
 */
const SET_MEMORY_MS = 180_000

/**
 * How long a song stays on the screens with nothing agreeing with it before
 * the app doubts it.
 *
 * A choir stays on a song for minutes and the follower loses the thread for
 * stretches of that, so this cannot be short. But a set moves on, and the bar
 * for entering a different song is deliberately high — three consecutive word
 * pairs, which garbled singing rarely carries — so without this the app can
 * hold a finished song through the whole of the next one.
 */
const SONG_STALE_MS = 45_000

/**
 * Words of the named song that must be in what the model was shown.
 *
 * The model is asked when the local matcher is unsure, so nothing else is left
 * to disagree with it — and asked "which of these" it will pick one. Three of
 * the song's own words is what separates a song the follower was already
 * looking at, held back only by the bar for acting, from a passage of
 * scripture that happens to be read while a set is running.
 */
const MODEL_NEEDS_WORDS = 2
/**
 * And how far clear of a different song the words have to put it.
 *
 * Counting words alone was the wrong test, and refused the case this exists
 * for: "from the rising of the sun to the setting of the same, the Lord's name
 * is to be praised" arrived as "The set being all the same, your name is your
 * name". The model named the song, the follower's own matcher ranked the same
 * song best, and two shared words was one short of a floor of three.
 *
 * What separates that from a passage of scripture read while a set is running
 * is not how many words matched but whether they pick one song out. Zechariah
 * 4:7 read aloud lands weakly on whatever it lands on; a real line of a real
 * song stands clear of the rest of the list.
 */
const MODEL_NEEDS_MARGIN = 5
/**
 * And at least a little of the song's word order.
 *
 * A margin says the words pick one song out of the list, which is only as
 * strong as the list. A church midweek carries two songs, and a prayer about
 * "the glory of your name" stands five clear of the only alternative without
 * resembling either. Two words and a margin let a model name "Shine, Jesus,
 * Shine" over that prayer, and once a song is up the app believes the room is
 * singing — so every scripture reference read in the rest of that prayer was
 * held back from the congregation.
 *
 * Word order is what the whole follower is built on, because vocabulary is
 * what a collision shares and order is what it does not. Asking the model's
 * answer for two consecutive word pairs is far below the three fresh pairs
 * that enter a song unaided, so it still does the job it exists for —
 * confirming a song the matcher could not quite take — while a prayer that
 * merely borrows a song's vocabulary cannot pass.
 */
const MODEL_NEEDS_PAIRS = 2

/**
 * The song's own words a provisional fragment must carry to move the slide.
 *
 * Moving inside a song asks for no word pairs by design — the worst case is
 * the wrong line of the right song, and at one settled line every twenty-five
 * seconds a bar costs more than it saves. Provisional lines arrive a hundred
 * times more often than that, and run unguarded they do not follow a choir,
 * they flicker: one twenty-second stretch of a worship set put up slides 12,
 * 1, 11, 0, 3 and 7 of the same hymn.
 *
 * Two of the song's own words is the least that separates the choir having
 * moved on from the recogniser having changed its mind about the same words.
 */
const PROVISIONAL_MOVE_WORDS = 2

/**
 * How long after a reference is read aloud the song namer stays quiet.
 *
 * Long enough to cover the reading itself and the sentence after it, short
 * enough that a set resuming afterwards is followed as usual.
 */
const READING_QUIET_MS = 30_000

/** How often the printed times are read while the service runs. */
const TICK_MS = 5000
let ticker: ReturnType<typeof setInterval> | null = null
/** A request to phrase a point is in flight. */
let phrasing = false
/** A request to name the song being sung is in flight, and when the last was. */
let naming = false
let lastAskedAt = -Infinity
/**
 * The last few heard paragraphs with their times, so the matcher sees a phrase.
 *
 * One entry per paragraph, replaced as it grows rather than added to. A
 * paragraph arrives sentence by sentence carrying the whole of itself again,
 * so appending filled the window with copies of the newest one — six entries
 * that were three growths of two paragraphs, where the point of keeping six is
 * to see half a minute of singing.
 */
let recentHeard: Array<{ id: Id; at: number; text: string }> = []
/**
 * How much of what was just heard the song matcher is shown.
 *
 * Half a minute is about two lines of a hymn as a choir sings them, and it is
 * what the entry rule was measured against — the driver used to hand over
 * windows that size, and the bar of three consecutive word pairs was set on
 * them.
 */
const MATCH_WINDOW_MS = 30_000
/** When the room last sounded sung, and whether the gate reports at all. */
let singingAt = -Infinity
let lastSungVoteAt = -Infinity
let soundSeen = false
/** The gate's verdicts of the last few seconds, voiced or not, for `switchesSooner`. */
let gateSlices: Array<{ at: number; voiced: boolean }> = []
/** The gate's verdicts over the last minute, for whether the room is really singing (and, `speech`, talking). */
let minuteSlices: Array<{ at: number; voiced: boolean; speech?: boolean }> = []
/**
 * Whether the gate has heard more speech than singing over the last ten
 * seconds, and at least half of them speech.
 *
 * A reference said outright was held as sung on 8 Dec (verse audit) eight
 * times in four services: "John chapter 5 reading from verse 6" twelve seconds
 * late over a minute three quarters voiced, "Luke, chapter 8 … I will read
 * from verse 43" never, while the follower moved the worship song's slide on
 * the words, and "Revelations chapter 3, from verse 1 to 3" while a spoken
 * line counted as a lyric. In every one the gate called most of the seconds
 * before it speech. Sung lines are called voiced 98% of the time.
 */
const SPEAKING_WINDOW_MS = 10_000
const speakingNow = (at: number): boolean => {
  const recent = minuteSlices.filter((s) => at - s.at <= SPEAKING_WINDOW_MS && s.at <= at)
  const speech = recent.filter((s) => s.speech === true && !s.voiced).length
  return speech >= SPEAKING_WINDOW_MS / 2000 && speech >= recent.filter((s) => s.voiced).length
}
/** The share of the gate's verdicts called voiced over the window a switch asks about. */
const voicedShare = (at: number): number => {
  const window = gateSlices.filter((s) => at - s.at <= SWITCH_VOICED_WINDOW_MS)
  return window.length ? window.filter((s) => s.voiced).length / window.length : 0
}
/** How recently the gate must have given a verdict to count as reporting. It gives one a second. */
const GATE_REPORTING_MS = 3_000
/**
 * Whether the voice gate is reporting now.
 *
 * `soundSeen` says only that it ever did. A service that falls back mid-way to
 * a recogniser with no gate stops the verdicts, and the rules that read the
 * gate's silence as speech must not go on reading it that way.
 */
const gateReporting = (at: number): boolean =>
  gateSlices.length > 0 && at - gateSlices[gateSlices.length - 1].at <= GATE_REPORTING_MS
/**
 * When the newest audio behind the line being acted on arrived, on the wall
 * clock.
 *
 * Stamped onto whatever reaches the screens so the distance from the room to
 * the screens is a subtraction of two `Date.now()` values. Three separate
 * inferences — against a caption track, against a paragraph's first word,
 * against a replay's own clock — gave three different answers, one of them
 * negative.
 */
let actingOnHeardAt: number | null = null
/** How long the last thing on the screens took to get there, in ms. */
let shownLagMs: number | null = null
/** Whether the words that put it there had settled. */
let shownSettled: boolean | null = null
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

/**
 * The time of day the service has reached, by its own clock.
 *
 * The printed sheet is read against this rather than against the wall, and the
 * two are the same thing on a Sunday: audio arrives in real time, so a service
 * that began at 08:20 and has run forty minutes is at 09:00 both ways.
 *
 * They stop being the same whenever the audio does not arrive in real time — a
 * recording replayed faster than life, a stalled capture catching up, a stream
 * buffering. The sheet belongs to the service, so it is read on the service's
 * clock; reading it on the wall meant a replay had to be handed a doctored
 * sheet with every printed time divided by the replay speed, which is not the
 * sheet the church would load.
 */
const serviceClock = (): Date => new Date(startedWallAt + now())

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

/**
 * Every input the song follower saw, so its rules can be replayed offline.
 *
 * The provisional path can only be tuned by replaying a service, and a replay
 * costs nineteen minutes and does not repeat: whisper's buffer boundaries fall
 * where the wall clock puts them, so four runs of code that differed hardly at
 * all produced 82, 71, 84 and 102 slide changes. Differences that size swallow
 * every rule worth testing.
 *
 * What does repeat is the line stream. Written down with the two flags the
 * follower consults — whether the service is somewhere songs are looked for,
 * and whether the room is audibly singing — a rule can be scored against a
 * real morning in milliseconds, and against the captions' own account of which
 * line was being sung.
 *
 * Off unless AUTOSERMON_FOLLOW_LOG names a file.
 */
const FOLLOW_LOG = process.env.AUTOSERMON_FOLLOW_LOG ?? ''

const follow = (row: Record<string, unknown>): void => {
  if (!FOLLOW_LOG) return
  try {
    appendFileSync(FOLLOW_LOG, `${JSON.stringify(row)}
`)
  } catch {
    // Diagnostics must never be able to stop a service.
  }
}

/*
 * What the screens actually show, each time it changes, to the second.
 *
 * The app's own moves are not what the congregation saw: a hold runs out, a
 * verse covers a slide, the operator clears. Scored from the moves alone, a
 * deck slide the screens had dropped a minute before was counted as the app
 * showing the wrong slide.
 */
let followedProgram = ''
const followProgram = (): void => {
  const up = ctx().services.program?.state().content ?? null
  const slide = up?.type === 'slide' ? up : null
  const key = `${up?.type ?? 'none'}|${slide?.itemId ?? ''}|${slide?.slideIndex ?? ''}|${up?.type === 'scripture' ? up.ref : ''}`
  if (key === followedProgram) return
  followedProgram = key
  follow({
    k: 'program',
    at: now(),
    type: up?.type ?? 'none',
    ...(slide ? { name: items.get(slide.itemId)?.name ?? slide.itemId, slide: slide.slideIndex } : {}),
    ...(up?.type === 'scripture' ? { ref: up.ref } : {})
  })
}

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
    songCount,
    /*
     * Null, not the church's list, when this item says nothing.
     *
     * The renderer applies the setting; what it needs from here is only
     * whether this item overrode it. An empty list IS an override — nothing
     * goes up by itself during this item — so what counts is that the array
     * is there, not what is in it.
     */
    autoLiveKinds: session?.autoLive ?? null,
    autoLive: autoLiveOn,
    heldByOperator: tracker.heldByOperator,
    presentation: deck
      ? {
          itemId: deck.itemId,
          name: items.get(deck.itemId)?.name ?? '',
          slide: deck.slide,
          slides: items.get(deck.itemId)?.slides.length ?? 0,
          // With its slides left to the operator, a verse one of them quotes goes up as any verse does.
          verses: slidesGoLive() ? deck.verses : []
        }
      : null,
    sessionNames: sessions.map((s) => s.name),
    /*
     * Not the voice gate's verdict, and not the printed sheet either; see
     * `songIsOnTheScreens`. This is what verses and notes are held back on, so
     * it asks whether there are sung words up to protect rather than whether
     * the morning is at a singing point.
     */
    /*
     * How long the last thing on the screens took to get there, from the
     * newest audio behind it arriving. Null where nothing was driven by a
     * heard line.
     */
    shownLagMs,
    shownSettled,
    /*
     * Or the room sustaining singing, with nothing of it up. On 27 Sep the
     * thanksgiving set was sung with the app still in the sermon, no song on
     * the screens to protect, and "glory be to the Lord in the highest" went
     * up as Luke 19:38 — the gate had called 51 of that minute's 60 seconds
     * sung. No minute of the sermon reached 45, and the readings the app got
     * right that morning were said over 17 to 30.
     */
    singingNow: singingNowAt(now())
  }
}

/**
 * A song up and sung lately, or the room sustaining singing — unless the gate
 * hears the room talking now (see speakingNow).
 */
const singingNowAt = (at: number): boolean =>
  !speakingNow(at) &&
  (songIsOnTheScreens(position !== null, Math.min(at - lastSongAt, at - lastLyricAt), SINGING_MEMORY_MS) ||
    sustainsSinging(minuteSlices, at))

/**
 * What the renderer was last told about the singing, so a change reaches it.
 *
 * The screens hold verses and notes back on this flag, and the renderer keeps
 * whatever it was last sent. It is sent only when the service moves on, a
 * slide goes up, or a song is given up on — none of which happen through a
 * sermon. So a service that entered the sermon while the last chorus was still
 * fading kept `true` for half an hour, and every verse the preacher read was
 * refused by a value nothing was left to correct.
 */
let toldSinging: boolean | null = null

const publish = (): void => {
  const now = state()
  toldSinging = now.singingNow
  ctxRef?.emit({ type: 'director:state', state: now })
}

/* -------------------------------------------------------------- loading */

/**
 * Reloads the schedule and playlist the director is running.
 *
 * At boot, on Start, and when a service is chosen. A library change while a
 * service runs re-reads only the songs and the presentation (`refresh`), so an
 * edit to the order of service does not move the part the service is in.
 */
const reload = async (): Promise<void> => {
  const library = ctx().services.library
  if (!library) return
  const snapshot = await library.snapshot()

  /*
   * A schedule that can actually be run, when nobody has named one.
   *
   * One whose every item reads as 'other' and is linked to nothing follows
   * nothing, silently, which is indistinguishable from being broken. The
   * operator's own choice always wins over both.
   */
  const runnable = snapshot.schedules.filter((s) =>
    s.sessions.some((x) => withKind(x).kind !== 'other' || x.playlistId || x.presentationId)
  )
  /*
   * The order of service that is loaded, unless told otherwise.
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
  sessions = (schedule?.sessions ?? []).map(withKind)
  ownKinds = new Map(sessions.map((s) => [s.id, s.kind ?? 'other']))
  playlists = snapshot.playlists
  takeLinks(snapshot.items)
  tracker.setSessions(sessions)

  /*
   * The playlist that schedule belongs to, when nobody has named one.
   *
   * Same failure otherwise: `playlists[0]` is last year's, so the follower
   * spends the morning matching a choir against songs nobody is singing. And
   * with nothing in the service pointing at a list there is none: no song is
   * followed from a list the church did not choose.
   */
  const playlist: Playlist | undefined = playlistId ? listNamed(playlistId) : servicePlaylist(schedule, playlists)
  playlistId = playlist?.id ?? null

  buildIndexes()
  // Lists read afresh for a service chosen afresh: the place in the last one goes (see songsInPlay).
  lastSearched = null

  // The item's presentation may have been edited, or a different one linked.
  const fresh = enabled ? deckFor(tracker.state.index, deck?.itemId) : null
  const place = fresh && deck?.itemId === fresh.itemId ? deck.slide : null
  deck = fresh
  if (deck && place !== null) deck.sync(place, now())
  publish()
}

/**
 * Every item the follower reads: the songs of each list it builds an index
 * from, and the presentation each part is preached from. An edit to anything
 * else in the library rebuilds nothing.
 */
let followedIds = new Set<Id>()

/** Each song once, where it first appears. */
const distinct = (songs: ServiceItem[]): ServiceItem[] => {
  const seen = new Set<Id>()
  return songs.filter((song) => {
    if (seen.has(song.id)) return false
    seen.add(song.id)
    return true
  })
}

const itemOf = (id: Id): ServiceItem | undefined => items.get(id)
const listNamed = (id: Id | null | undefined): Playlist | undefined => (id ? playlists.find((p) => p.id === id) : undefined)

/**
 * The library as this service takes it: each linked item sung or spoken by
 * where it is linked (linked.ts), and a session whose type says nothing, with
 * only songs linked, one that sings. Told again whenever either changes.
 */
const takeLinks = (library: readonly ServiceItem[]): void => {
  items = new Map(library.map((item) => [item.id, item]))
  const own = sessions.map((s): Session => ({ ...s, kind: ownKinds.get(s.id) ?? s.kind }))
  for (const [id, kind] of linkedKinds(own, playlists, itemOf)) items.set(id, { ...items.get(id)!, kind })
  sessions = own.map((s) => (s.kind === 'other' && linkIsSung(s, playlists, itemOf) ? { ...s, kind: 'praise' } : s))
}

/**
 * The songs of `ids`, in their order.
 *
 * Indexing the whole library would be worse than useless: a church has years
 * of songs, most of a Sunday's lyrics appear in several of them, and the
 * follower would spend the morning choosing between six settings of the same
 * chorus. What is linked is the statement of what is being sung today.
 */
const songsAmong = (ids: readonly Id[] | undefined): ServiceItem[] =>
  (ids ?? []).flatMap((id) => {
    const item = items.get(id)
    return item?.kind === 'song' ? [item] : []
  })

/**
 * What a session sings from: its playlist's songs, the one song it is linked
 * to, or both, under a key shared by every session linked to the same. Null
 * with neither.
 */
const songsOf = (session: Session | undefined): { key: string; songs: ServiceItem[] } | null => {
  const list = listNamed(session?.playlistId)
  const alone = songsAmong(session?.presentationId ? [session.presentationId] : [])
  if (!alone.length) return list ? { key: list.id, songs: songsAmong(list.itemIds) } : null
  return { key: [list?.id, alone[0]!.id].filter(Boolean).join('+'), songs: distinct([...songsAmong(list?.itemIds), ...alone]) }
}

/** The song indexes for the service's list and everything its parts are linked to, from `items`. */
const buildIndexes = (): void => {
  const outside = outsideSession()
  builtIn = sermonIn()
  setHeardLanguage(sermonLanguage(ctx().settings()))
  const playlist = listNamed(playlistId)

  /*
   * One for whatever each part of this order of service sings from.
   *
   * What a session is linked to is the church saying what is being sung in
   * that part of the morning, which is a narrower and better answer than the
   * service's list as a whole.
   *
   * All of them, when nothing is followed from outside a session: the
   * service's list is then no fallback, so a session linked to it has its own.
   */
  const linked = sessions.map(songsOf)
  const lists = new Map(linked.flatMap((from) => (from ? [[from.key, from.songs] as const] : [])))
  if (outside && playlistId) lists.delete(playlistId)
  songIndexes = new Map([...lists].map(([key, songs]) => [key, new SongIndex(songs)]))

  /*
   * Before the service is placed, and for an item linked to no songs: the
   * service's list.
   *
   * Without songs from outside a session, it is searched only before the
   * service is placed, and it is every song a session is linked to. Placing it
   * is what a song is heard for then — a recogniser with no voice gate has
   * only a choir's words to say the room is singing — and every song it can
   * find is one of this service's.
   */
  if (outside) songIndex = new SongIndex(songsAmong(playlist?.itemIds))
  else if (songIndexes.size === 1) songIndex = [...songIndexes.values()][0]
  else songIndex = new SongIndex(distinct([...lists.values()].flat()))

  /*
   * And for an item with no songs of its own that does not sing, the next
   * item's beside the service's, when that item sings from some: the room
   * starts them before the sheet gets there. See `nextListFor`. Only with
   * songs from outside a session followed: the next item's are not this one's.
   */
  nextIndexes = new Map()
  if (outside) {
    const named = sessions.map((s, i) => ({ kind: s.kind, playlistId: linked[i]?.key ?? null }))
    sessions.forEach((_, index) => {
      const next = nextListFor(named, index, playlistId) ? linked[index + 1] : null
      if (next) nextIndexes.set(index, new SongIndex(distinct([...songsAmong(playlist?.itemIds), ...next.songs])))
    })
  }

  songCount = new Set([songIndex, ...songIndexes.values()].flatMap((index) => index.songs())).size
  /*
   * The session model counts each window's words that are lines of the
   * morning's songs: the service's list and all its parts are linked to.
   */
  roomWindows.setLyrics(lyricTriples(distinct([...songsAmong(playlist?.itemIds), ...linked.flatMap((from) => from?.songs ?? [])])))
  followedIds = new Set([...(playlist?.itemIds ?? []), ...sessions.flatMap((s) => linkedIds(s, playlists))])
  builtLists = listsKey()
  builtOutside = outside
}

/** What each list the indexes were built from held, in order, and which of it is sung: a playlist saved unchanged rebuilds nothing. */
let builtLists = ''

const listsKey = (): string =>
  [
    ...[playlistId, ...sessions.map((s) => s.playlistId)].flatMap((id) => (id ? [`${id}:${listNamed(id)?.itemIds.join(',') ?? ''}`] : [])),
    ...sessions.map((s) => (songsOf(s)?.songs ?? []).map((song) => song.id).join(','))
  ].join('|')

/* ------------------------------------------------------ library changes */

/*
 * A library change while a service runs.
 *
 * The follower used to keep the items it read at Start for the whole morning.
 * The library replaces an item whenever it is saved, so a typo the operator
 * corrected mid-song came back on the next line the choir sang — the follower
 * renewing its hold on the slide up wrote its old copy back over the corrected
 * one — and a song dragged into the playlist for an unplanned call was never
 * followed, because the index built at Start did not hold it.
 *
 * Read again a moment after the change, so a burst of saves is one re-read:
 * the items, the song indexes and the presentation, and of the order of
 * service only what each item names (`takeAttachments`). The Timer saves the
 * schedule every time a part starts, and re-resolving it from here would move
 * the part the service is in.
 */
const REFRESH_MS = 300
let refreshTimer: ReturnType<typeof setTimeout> | null = null
/** Since the last re-read: whether anything may have changed, whether a playlist or the order of service did, and which items. */
let changedAll = false
let changedLists = false
let changedSessions = false
const changedItems = new Set<Id>()
let unsubscribeLibrary: (() => void) | null = null
let unsubscribeSettings: (() => void) | null = null

/** A re-read a moment from now. Not pushed back by each save after it: one within the moment, however long the burst. */
const queueRefresh = (): void => {
  if (refreshTimer) return
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void refresh().catch((err) => trace('refresh-failed', { err: String(err) }))
  }, REFRESH_MS)
}

const libraryChanged = (event: Extract<MainEvent, { type: 'library:changed' }>): void => {
  // Not running: Start and a service chosen read the library whole.
  if (!enabled) return
  const named = event.collections
  if (!named) changedAll = true
  if (named?.includes('playlists')) changedLists = true
  if (named?.includes('schedules')) changedSessions = true
  if (named?.includes('items')) {
    if (event.itemIds) for (const id of event.itemIds) changedItems.add(id)
    else changedAll = true
  }
  if (!changedAll && !changedLists && !changedSessions && !changedItems.size) return
  queueRefresh()
}

/*
 * Follow songs outside the session switched while the app runs, or the
 * sermon's language.
 *
 * Running, the indexes are built again in the same re-read as a library
 * change, with the place kept where the list in play is the same list. Not
 * running, they are built again as a service chosen builds them, so the
 * header's song count is right before Start.
 */
const settingsChanged = (): void => {
  const moved = builtIn !== '' && sermonIn() !== builtIn
  if (moved) changedAll = true
  if (!moved && outsideSession() === builtOutside) return
  if (enabled) queueRefresh()
  else void reload().catch(() => undefined)
}

const cancelRefresh = (): void => {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = null
  changedAll = false
  changedLists = false
  changedSessions = false
  changedItems.clear()
}

/**
 * What each item is linked to, read again from the order of service as saved:
 * its playlist or presentation, and its Auto live. Nothing else of it — the
 * tracker keeps the items, their order and their times as the service started
 * with them, so an edit cannot move the part it is in.
 *
 * Without this a playlist chosen for the sermon mid-service was followed only
 * after Stop and Start, which is the moment nobody has. Returns whether
 * anything an item is linked to changed.
 */
const takeAttachments = (snapshot: Pick<LibrarySnapshot, 'schedules'>): boolean => {
  const saved = snapshot.schedules.find((s) => s.id === scheduleId)
  if (!saved) return false
  const byId = new Map(saved.sessions.map((s) => [s.id, s]))
  let moved = false
  sessions = sessions.map((session) => {
    const now = byId.get(session.id)
    if (!now) return session
    const playlist = now.playlistId ?? null
    const presentation = now.presentationId ?? null
    const same =
      (session.playlistId ?? null) === playlist &&
      (session.presentationId ?? null) === presentation &&
      JSON.stringify(session.autoLive ?? null) === JSON.stringify(now.autoLive ?? null)
    if (same) return session
    moved = true
    return { ...session, playlistId: playlist, presentationId: presentation, autoLive: now.autoLive }
  })
  return moved
}

/**
 * A place in a song after the song was edited: the same slide, found by its id
 * wherever the edit moved it. Null when the song or that slide has gone.
 */
const placeAfterEdit = <P extends SongPosition>(at: P | null, before: Map<Id, ServiceItem>): P | null => {
  if (!at) return null
  const item = items.get(at.itemId)
  if (!item) return null
  const was = before.get(at.itemId)?.slides[at.slideIndex]
  // A song the follower read after its last look: only the index to go on.
  if (!was) return item.slides[at.slideIndex] ? at : null
  if (item.slides[at.slideIndex]?.id === was.id) return at
  const slideIndex = item.slides.findIndex((slide) => slide.id === was.id)
  return slideIndex < 0 ? null : { ...at, slideIndex }
}

const refresh = async (): Promise<void> => {
  const all = changedAll
  const lists = changedLists
  const schedules = changedSessions
  const changed = [...changedItems]
  cancelRefresh()
  const library = ctxRef?.services.library
  if (!enabled || !library) return
  const snapshot = await library.snapshot()
  if (!enabled) return

  const before = items
  playlists = snapshot.playlists
  // First: what an item is now linked to is what the indexes below are built from.
  const attached = (all || schedules) && takeAttachments(snapshot)
  takeLinks(snapshot.items)
  // The same sheet to the tracker, unless what is linked now says a session sings.
  tracker.setSessions(sessions)
  // A list's songs, something linked to or taken off an item, or Follow songs outside the session switched.
  const listsMoved = ((lists || attached) && listsKey() !== builtLists) || outsideSession() !== builtOutside
  // The song up counts too when it is on no list: one the operator put up from the library.
  const followedEdited = changed.some((id) => followedIds.has(id) || id === position?.itemId)
  if (!all && !attached && !listsMoved && !followedEdited) return

  const searchingBefore = lastSearched
  buildIndexes()
  /*
   * The place in the song is kept: the list is the same list, rebuilt, and an
   * edit to one song — or to the next one in the set — says nothing about where
   * the choir is. It goes only with the song or the slide it was on.
   */
  if (listInPlay().key === searchingBefore) {
    const kept = placeAfterEdit(position, before)
    if (!kept) forgetPlace()
    else position = kept
    left = placeAfterEdit(left, before)
  }

  /*
   * The presentation being followed, when it is the one edited: its place
   * found again the same way. And another linked to this item, or none: that
   * one followed from the start, or nothing.
   */
  const spokenId = spokenIn(tracker.state.index, deck?.itemId)?.id ?? null
  if (all || (deck?.itemId ?? null) !== spokenId || (spokenId && changed.includes(spokenId))) {
    const place = deck?.slide ?? null
    const fresh = deckFor(tracker.state.index, deck?.itemId)
    const kept =
      fresh && place !== null && deck?.itemId === fresh.itemId
        ? placeAfterEdit({ itemId: fresh.itemId, slideIndex: place }, before)
        : null
    deck = fresh
    if (deck && kept) deck.sync(kept.slideIndex, now())
  }
  trace('refresh', { all, lists: listsMoved, attached, items: changed.length, songs: songCount, outside: builtOutside })
  publish()
}

/**
 * The item as the library holds it this moment, and the slide asked for in it.
 *
 * What goes on the screens is read from the library at the moment it goes up,
 * not from the follower's copy: that is re-read a moment after a change, and a
 * hold renewed in that moment would put the slide back as it was before the
 * operator corrected it. Null when an edit has put another slide at that
 * index: the follower's place is in its own copy until the re-read moves it.
 * Null too for an item deleted since: its old copy is not put back up.
 */
const slideNow = (itemId: Id, slideIndex: number): { item: ServiceItem; slide: Slide } | null => {
  const library = ctx().services.library
  const item = library ? library.getItem(itemId) : items.get(itemId)
  const slide = item?.slides[slideIndex]
  if (!item || !slide) return null
  const known = items.get(itemId)?.slides[slideIndex]
  return !known || known.id === slide.id ? { item, slide } : null
}

/* ------------------------------------------------------------- actions */

/**
 * Whether the slides of what is linked go up by themselves here, sung or
 * spoken. Linking them is what asks for it, so they do unless the item's own
 * Auto live list leaves them out (AUTO_LIVE_KINDS 'song').
 *
 * A held slide is a refusal like the screens' (see showSlide): nothing moves,
 * because a position with nothing up holds back verses and notes for singing
 * no screen is showing.
 */
const slidesGoLive = (): boolean => autoLiveOn && sessions[tracker.state.index]?.autoLive?.includes('song') !== false

/** Puts a song slide on the screens. */
/**
 * @param settled whether a line the recogniser has committed to put this up.
 * @param why what put it up, when that is not the ordinary path: 'switch' for
 *   `switchesSooner`. It goes on the follower log's show row, which is how a
 *   replay tells the switch's shows from the rest.
 *
 * A slide moved on provisional text is shown and nothing more. It must not
 * touch `lastSongAt`, which is the clock behind "is the room still singing"
 * and behind a song going stale — those are judgements about the service, and
 * a guess that the next pass may withdraw has no business making them.
 */
/**
 * One line in the app log for every slide the director puts up by itself:
 * what, in which session, and why. The follow log is off unless asked for,
 * so nothing said afterwards what had put a presentation slide up in the
 * middle of a service (18 Oct).
 */
const noteShown = (what: string, name: string, slideIndex: number, why: string | undefined): void => {
  const session = sessions[tracker.state.index]
  log.info(`director: ${what} "${name}" slide ${slideIndex + 1} in ${session ? `"${session.name}"` : 'no session'}${why ? ` (${why})` : ''}`)
}

const showSlide = (itemId: Id, slideIndex: number, settled = true, why?: string): void => {
  /*
   * Entering a song, the line tracker places the room in it from the words of
   * the last few seconds before the first slide goes up, so the slide the
   * words were matched to is not put up only to be replaced a moment later.
   */
  let fresh: SongTracker | SongFollower | null = null
  if (lineFollowing() && lineTracker?.itemId !== itemId) {
    const entering = slideNow(itemId, slideIndex)?.item
    if (entering && items.get(itemId)?.kind === 'song') {
      fresh = newTracker(entering, slideIndex)
      const first = fresh.target(engineNow(), now() - singingAt < STILL_SINGING_MS, slideIndex)
      if (first !== null) slideIndex = first
    }
  }
  const found = slideNow(itemId, slideIndex)
  // A disabled slide goes up only by hand (Slide.disabled).
  if (!found || found.slide.disabled) return
  const { item, slide } = found
  // Held back by this item: the operator puts the slides up, and nothing here moves.
  if (!slidesGoLive()) {
    follow({ k: 'held', at: now(), name: item.name, slide: slideIndex, settled, wall: Date.now() })
    return
  }
  /*
   * A slide the screens refused is a slide that did not happen.
   *
   * Scripture outranks a song slide, so while a verse is up every slide the
   * follower asks for is declined — and this used to record them all anyway.
   * The damage was not the missing slide, which is the rule working: it was
   * that `position` moved, which makes `singingNow` true, which had the
   * renderer hold back the next verses AND the sermon notes for a worship set
   * that was not on any screen; and that `lastSongAt` moved, so the idle
   * clear forty-five seconds later took down the verse the congregation was
   * reading. A refusal now changes nothing at all.
   */
  // Moving to a slide is sending it live, so its actions run; the same slide again only renews its hold (program.ts).
  const shown = ctx().services.program?.show(
    { type: 'slide', itemId, slideIndex, slide },
    { holdMs: holdMs(), rank: 'slide', actions: true }
  )
  if (shown === false) return
  const entered = position?.itemId !== itemId
  // The fit of a song just entered is of its own words: those that entered it, and on.
  if (entered) fitFrom = engineNow() - FIT_ENTRY_SECONDS
  if (position && (position.itemId !== itemId || position.slideIndex !== slideIndex)) {
    left = { ...position, at: now(), settled }
  }
  if (!position || position.itemId !== itemId || position.slideIndex !== slideIndex) slideUpAt = engineNow()
  position = { itemId, slideIndex }
  if (items.get(itemId)?.kind === 'song' && !songsUp.includes(itemId)) songsUp.push(itemId)
  knownUp = `${itemId}|${slideIndex}`
  if (fresh) {
    keepOrder(lineTracker)
    lineTracker = fresh
    if (!lineTicker) tickLine()
  }
  if (settled) lastSongAt = now()
  shownLagMs = actingOnHeardAt === null ? null : Date.now() - actingOnHeardAt
  shownSettled = settled
  /*
   * Its trip from the room, the wall clock, and whether it entered a song, on
   * every row. The service clock steps once per one-second gate slice, and the
   * suite samples the screens every two seconds, so neither can say how long
   * one slide took; a replay reading these can.
   */
  follow({
    k: 'show',
    at: now(),
    name: item.name,
    slide: slideIndex,
    settled,
    entered,
    why,
    lagMs: shownLagMs,
    wall: Date.now()
  })
  noteShown(item.kind, item.name, slideIndex, why)
  publish()
}

/** How often the line tracker is asked which slide the room is on while the engine clock stands (no gate verdict for 1.5 s). */
const LINE_TICK_MS = 250
/** A voiced gate verdict this recent counts as the room still singing, for time to carry the position on. */
const STILL_SINGING_MS = 3000

/** The engine's second now: the gate's last, carried on by the wall clock for at most a second and a half. */
const engineNow = (): number => gateSecond + Math.min(1.5, Math.max(0, (Date.now() - gateWall) / 1000))

/**
 * Asks the line follower again as the engine clock reaches its next step
 * (song-follower.ts DT). Where time alone puts the room changes only at a
 * step, so a slide the look-ahead moves on to goes up as the step falls due.
 * A 250 ms interval started whenever the song was entered asked up to a
 * quarter of a second after it, an eighth on average. A step the clock jumped
 * onto (a gate verdict) and not yet asked is asked at once; while the clock
 * stands (no verdict for 1.5 s) the follower is asked every LINE_TICK_MS.
 */
const tickLine = (): void => {
  if (lineTicker) clearTimeout(lineTicker)
  lineTicker = null
  if (!lineTracker) return
  const step = followerStep()
  const t = engineNow()
  const at = Math.floor(t / step) * step
  const wait = Date.now() - gateWall >= 1500 ? LINE_TICK_MS : at > lineAsked ? 0 : Math.max(1, Math.ceil((at + step - t) * 1000))
  lineTicker = setTimeout(() => {
    lineTicker = null
    steer()
    tickLine()
  }, wait)
}

/** Heard words this many seconds old or newer are handed to a line tracker that starts. */
const RECENT_SECONDS = 8
/** The newest settled words, and the newest reading of the words after them. */
let recentSettled: HeardKey[] = []
let recentGlimpse: HeardKey[] = []

/*
 * Whether the room's words are the song up's at all. Of the last 12 settled lyric
 * words (in 30 s), the share that are words of the song: 0.67 at the median while
 * a song was sung on 7 services' truth, under 0.4 for 8% of it; 0.25 while a
 * song stayed up that nobody sang (another song, one not in the library, the
 * preaching). Under FIT_MIN the follower holds; under it for UNFIT_CLEAR_MS the
 * song comes down, which never happened inside a sung song (0 of 45) and took
 * down one praise session's song that stayed up over ten minutes of another (6 Dec).
 */
const FIT_WORDS = 12
const FIT_LEAST = 8
const FIT_SECONDS = 30
const FIT_MIN = 0.35
const UNFIT_CLEAR_MS = 30_000
let fitWords: HeardKey[] = []
let unfitSince: number | null = null
/**
 * Words before this engine second say nothing of the song up: it was entered
 * then, on words a few seconds old. Counting the talk or the song before it
 * held the follower through a new song's first lines (replayed, h3Kw 63 -> 53%).
 */
const FIT_ENTRY_SECONDS = 6
let fitFrom = -Infinity
const songWords = new Map<Id, Set<string>>()
const wordsOfSong = (itemId: Id): Set<string> => {
  let words = songWords.get(itemId)
  if (!words) {
    words = new Set((items.get(itemId)?.slides ?? []).flatMap((slide) => slideLines(slide).flatMap((line) => lyricKeys(line))))
    songWords.set(itemId, words)
  }
  return words
}
/** The share of the room's newest settled words that are words of `itemId`, or null with too few. */
const fitOf = (itemId: Id): number | null => {
  const heard = fitWords.filter((w) => w.at >= fitFrom)
  if (heard.length < FIT_LEAST) return null
  const words = wordsOfSong(itemId)
  return heard.filter((w) => words.has(w.key)).length / heard.length
}
const songUnfit = (): boolean => {
  if (!position) return false
  const fit = fitOf(position.itemId)
  return fit !== null && fit < FIT_MIN
}

/** A line tracker for song `item` entered at `slideIndex`, told the words of the last few seconds. */
/** How common each lyric word is in the library, for the line follower; worked out again when the library changes. */
let sharesOf = ''
let shares: Map<string, number> | undefined
const libraryShares = (): Map<string, number> => {
  const key = `${builtLists}|${items.size}`
  if (!shares || key !== sharesOf) {
    sharesOf = key
    shares = keyShares([...items.values()].filter((item) => item.kind === 'song'))
  }
  return shares
}

const newTracker = (item: ServiceItem, slideIndex: number): SongTracker | SongFollower => {
  const t = OLD_TRACKER ? new SongTracker(item.id, item.slides, slideIndex) : new SongFollower(item.id, item.slides, slideIndex, libraryShares())
  // How the room sang it at the last services, by slide id, as slides of the song as it is now.
  if (SONG_MEMORY && t instanceof SongFollower) {
    const at = new Map(item.slides.map((s, i) => [s.id, i]))
    t.remember(songOrders(item.id).map((ids) => ids.flatMap((id) => (at.has(id) ? [at.get(id)!] : []))))
  }
  const trace = process.env.AUTOSERMON_TRACKER_TRACE
  if (trace) t.trace = (row) => appendFileSync(trace, `${JSON.stringify({ song: item.name, ...row })}\n`)
  const since = engineNow() - RECENT_SECONDS
  t.settle(recentSettled.filter((w) => w.at >= since))
  t.glimpse(recentGlimpse.filter((w) => w.at >= since))
  return t
}

/**
 * In a part of the service that does not sing, whether the room is singing now:
 * half the gate's verdicts of the last ten seconds voiced. A preacher's speech is
 * called voiced on a second here and there (7-23% through the 6 Dec sermon), and
 * each used to count as singing for three seconds: the spotter switched to the
 * next item's song on the preaching, the follower turned its slides on the
 * preacher's words, and every turn put off the idle clear, so lyrics changed
 * over thirty minutes of the sermon (replayed). A part that sings, or a gate
 * that is not reporting, asks nothing more than before.
 */
const ROOM_SINGING_SHARE = 0.5
const quietPart = (at: number): boolean =>
  !segmentSings(tracker.state.kind) && gateReporting(at) && voicedShare(at) < ROOM_SINGING_SHARE

/**
 * A song whose words the room has not been heard singing in order (three of
 * four, song-follower.ts) for 45 s comes down, in a part that sings as in any
 * other. Single words of it say nothing: the next song, the prayer and the talk
 * share them, and nothing else took a song down inside a praise item (the idle
 * clear waits there for the part to end, and each turn of the follower put it
 * off). Replayed on 8 services (8 Dec): a song up with none of it sung within
 * 20 s 4,379 -> 2,278 s (the operator 949 s on the same services), another song
 * up while a line was sung 6 -> 3% of sung seconds, the sung line up 51 -> 50%.
 * At 60 s 3,021 s; sooner while the gate heard little singing gained nothing more.
 */
const UNSUNG_CLEAR_S = 45
/**
 * A song entered on its first words (spotSong) stays only once the room is
 * heard singing it on: three more of its words in order within PROBATION_S.
 * On 8 services (8 Dec 2026) 26 of 27 songs entered while sung had that within
 * 20 s, and 4 of 14 entered while nobody sang them: song-up time with none of
 * it sung 1,835 -> 1,647 s, song-up time near its singing 3,844 -> 3,795 s.
 */
const PROBATION_S = 20
let onProbation: { itemId: Id; since: number } | null = null
/**
 * The song the room was last found not singing (unsung, probation, unfit, ended) and
 * the engine second it came down. The spotter judges the room's newest 16 s of
 * heard words, and when nothing new is heard those are the words of before:
 * with the song down its entry bar is lower than the switch bar it had cleared
 * all along, so it went straight back up on them (19 services, 17 Dec: A85I a
 * song nobody sang back 1.5 s after the 45 s watch on words heard 38 s before,
 * WMmJ 2.6 s after probation on words 18 s old). It goes up again only on three
 * of its words in order the last of which was sung since, or TAKEN_DOWN_GRACE_S
 * before: a room singing it as it came down brings it straight back.
 */
let takenDown: { itemId: Id; at: number; ended: boolean } | null = null
const TAKEN_DOWN_GRACE_S = 3
const takeDown = (itemId: Id, ended = false): void => {
  takenDown = { itemId, at: engineNow(), ended }
}
/**
 * Whether song `itemId` came down for want of singing and has not been sung
 * since (see `takenDown`). The line matcher, which names songs from the last
 * half minute of words, is held to it only with nothing up after a song ended
 * (ENDED_S): it put an ended song back 0.8 s later (lOOI, 17 Dec). Held after
 * the 45 s watch, probation or unfit as well, and on switches, it kept two
 * wrong entries down but cost one ready line and one right entry (19 services).
 */
const stillDown = (itemId: Id, matcher = false): boolean =>
  SPOTTER &&
  takenDown?.itemId === itemId &&
  (!matcher || takenDown.ended) &&
  !spotter.inOrderSince(itemId, takenDown.at - TAKEN_DOWN_GRACE_S)
/**
 * A song whose last slide is up and was heard sung (three of its own words in
 * order since it went up), with the gate hearing no singing for
 * STILL_SINGING_MS and none of the song's words in order for ENDED_S, has
 * ended: it comes down then, not after UNSUNG_CLEAR_S. Only its last slide,
 * sung: a pause on any other slide is a bridge or a break as often as an end
 * (19 services, 17 Dec: 30 s of quiet on any slide took down 51 songs, 5 of
 * them sung on 4-10 s later, 23 sung lines blank), and the look-ahead may page
 * on to the last slide in a pause the room never sang it in.
 */
const ENDED_S = 15
/** The engine second the slide up went up. */
let slideUpAt = -Infinity
/**
 * The song's last slide with words of its own, or -1. Read from the library's
 * item each time (only once the rest of the ended rule holds), so a song
 * edited during the service is judged as it now is.
 */
const lastSlideOf = (itemId: Id): number => {
  let last = -1
  ;(items.get(itemId)?.slides ?? []).forEach((slide, s) => {
    if (slideLines(slide).some((line) => lyricKeys(line).length)) last = s
  })
  return last
}
const unsungWatch = (): boolean => {
  if (!(lineTracker instanceof SongFollower) || !position) return false
  if (PROBATION_S && onProbation?.itemId === position.itemId) {
    if (lineTracker.lastRunHeard() > onProbation.since + 0.5) onProbation = null
    else if (engineNow() - onProbation.since > PROBATION_S) {
      follow({ k: 'probation', at: now(), name: items.get(position.itemId)?.name ?? position.itemId, wall: Date.now() })
      onProbation = null
      takeDown(position.itemId)
      if (autoLiveOn) ctx().services.program?.clearSlide()
      forgetPlace()
      publish()
      return true
    }
  }
  const unsung = lineTracker.unsungFor(engineNow())
  const ended =
    unsung > ENDED_S &&
    unsung <= UNSUNG_CLEAR_S &&
    now() - singingAt >= STILL_SINGING_MS &&
    position.slideIndex === lastSlideOf(position.itemId) &&
    lineTracker.sangSlide(position.slideIndex, slideUpAt - 3)
  if (unsung <= UNSUNG_CLEAR_S && !ended) return false
  follow({ k: ended ? 'ended' : 'unsung', at: now(), name: items.get(position.itemId)?.name ?? position.itemId, seconds: Math.round(unsung), wall: Date.now() })
  takeDown(position.itemId, ended)
  if (autoLiveOn) ctx().services.program?.clearSlide()
  forgetPlace()
  publish()
  return true
}

/** The slide the line tracker says the room is on, put up if it is not up. */
const steer = (): void => {
  // This step is asked, whatever follows: the ticker waits for the next one.
  lineAsked = Math.floor(engineNow() / followerStep()) * followerStep()
  if (!enabled || !lineTracker || !position || position.itemId !== lineTracker.itemId) return
  if (unsungWatch()) return
  if (quietPart(now()) || songUnfit()) return
  const target = lineTracker.target(engineNow(), now() - singingAt < STILL_SINGING_MS, position.slideIndex)
  if (target === null) return
  showSlide(position.itemId, target, true, 'line')
}

/*
 * Entering a song on its first words (song-spotter.ts): its words in its order,
 * far likelier than chance and than any other song in play. Switching from a
 * song that is up asks for more, because the room's words for the song up
 * still arrive for seconds after it has moved on.
 */
const SPOT_ENTER = { score: 16, margin: 6 }
const SPOT_SWITCH = { score: 24, margin: 10 }
const SPOT_WORDS = 3
const SPOT_DENSITY = 0.6
/**
 * The next song of the order of service not yet sung was the song sung next 41
 * times in 45 (7 services, 8 Dec 2026): it starts this far ahead (a log, like
 * the scores), and two of its words can enter it, once they are in order.
 */
const PLAN_PRIOR = Number(process.env.AUTOSERMON_PLAN_PRIOR ?? 5)
const SPOT_WORDS_PLANNED = Number(process.env.AUTOSERMON_PLAN_WORDS ?? 2)
/*
 * And only once three of its words were heard in its order (song-spotter.ts
 * `inOrder`): of 59 songs entered on 8 services, 27 came while nobody sang and
 * 3 during another song, and those almost never had three in order. With the
 * rule (8 Dec 2026): 12 and 2, the songs being sung 29 -> 27, wrong slides
 * 75 -> 67, unsung 138 -> 116, entries a median 7.2 -> 7.6 s after the first
 * line. Two of a planned song's words in order would enter 2 s sooner, but
 * they came 111 times in the two minutes before such songs (three: 20).
 */
/*
 * No switch while the song up was entered, or heard in its order, in the last
 * SPOT_QUIET_S (the follower's `unsungFor`): a song entered and switched from
 * within seconds was the matcher and the spotter taking turns on the screens.
 * 21 services, team's lists, trimmed truth (9 Dec 2026): spotter switches
 * 34 -> 25, flicker 6 -> 4, slides up with nothing known sung 299 -> 287;
 * the right line up, wrong slides and readiness unchanged.
 */
const SPOT_QUIET_S = 3
/** The songs put up this service, in order. */
let songsUp: Id[] = []
const spotter = new SongSpotter()
let spotterList = ''

/** The spotter's song, put up when the room's newest words are clearly it. */
const spotSong = (keys: HeardKey[], settled: boolean): void => {
  const { key, searching } = listInPlay()
  const list = `${key}|${builtLists}|${items.size}`
  if (list !== spotterList) {
    spotterList = list
    spotter.setSongs(
      searching.songs().flatMap((id) => items.get(id) ?? []),
      items.values()
    )
  }
  spotter.hear(keys, settled)
  if (!position && !segmentSings(tracker.state.kind)) return
  // In a spoken part a song is entered, or switched to, only while the room sings.
  if (quietPart(now())) return
  // The order of service's next song: the first of the list in play not sung yet this service.
  const next = PLAN_PRIOR ? searching.songs().find((id) => !songsUp.includes(id) && id !== position?.itemId) : undefined
  const spot = spotter.best(next ? { itemId: next, prior: PLAN_PRIOR } : null)
  if (!spot) return
  /*
   * The song up is followed already. One put up before it was sung, by hand or
   * as its part was started, is not yet: its first words start the follower,
   * as they would with nothing up. It used to wait for a line to match.
   */
  const upAlready = spot.itemId === position?.itemId
  if (upAlready && lineTracker?.itemId === spot.itemId) return
  const bar = position && !upAlready ? SPOT_SWITCH : SPOT_ENTER
  const least = spot.itemId === next ? SPOT_WORDS_PLANNED : SPOT_WORDS
  if (spot.score < bar.score || spot.margin < bar.margin || spot.words < least || spot.density < SPOT_DENSITY) return
  if (!spot.inOrder) return
  // A song taken down for want of singing comes back only on its words sung since.
  if (stillDown(spot.itemId)) return
  if (position && !upAlready && SPOT_QUIET_S && lineTracker instanceof SongFollower && lineTracker.itemId === position.itemId && lineTracker.unsungFor(engineNow()) < SPOT_QUIET_S) return
  follow({ k: 'spot', at: now(), itemId: spot.itemId, name: items.get(spot.itemId)?.name ?? spot.itemId, slide: spot.slideIndex, score: Math.round(spot.score * 10) / 10, margin: Math.round(spot.margin * 10) / 10, words: spot.words, density: Math.round(spot.density * 100) / 100, inOrder: spot.inOrder, planned: spot.itemId === next, switching: position !== null && !upAlready })
  showSlide(spot.itemId, spot.slideIndex, true, 'spot')
  // Not the operator's song: it is not taken down for a first line that was not one.
  if (!upAlready) onProbation = { itemId: spot.itemId, since: engineNow() }
  if (position?.itemId === spot.itemId) sungNow(now())
}

/**
 * Who is at the microphone: the engine's speaker embedding of each two seconds.
 * A new voice is when a part most often changes hands (session-model.ts).
 */
const onVoice = (atSeconds: number, embedding: Float32Array): void => {
  if (!enabled) return
  roomWindows.voice(atSeconds, embedding)
}

/** What an AudioSet tagger heard in the same two seconds (sound-tags.ts): speech and singing, for the session model. */
const onTags = (atSeconds: number, probs: Float32Array): void => {
  if (!enabled) return
  roomWindows.tags(atSeconds, probs)
}

/** The song up comes down once the room's words have not been its words for UNFIT_CLEAR_MS. */
const unfitWatch = (): void => {
  if (!songUnfit()) {
    unfitSince = null
    return
  }
  const at = now()
  unfitSince ??= at
  if (at - unfitSince < UNFIT_CLEAR_MS) return
  follow({ k: 'unfit', at, name: items.get(position!.itemId)?.name ?? position!.itemId, fit: fitOf(position!.itemId), wall: Date.now() })
  unfitSince = null
  takeDown(position!.itemId)
  if (autoLiveOn) ctx().services.program?.clearSlide()
  forgetPlace()
  publish()
}

/** Heard words with the second each began: settled ones move the line tracker for good, unsettled ones for now. */
const onWords = (words: Array<[string, number]>, settled: boolean): void => {
  if (!enabled) return
  // The session model hears settled words in the windows they were said in, not when their paragraph ends.
  if (settled && words.length) {
    wordsTimed = true
    roomWindows.timedWords(words, parseReferences(heardInEnglish(words.map(([w]) => w).join(' '))).length)
  }
  if (!LINE_TRACKER) return
  const keys = words.flatMap(([text, at]) => lyricKeys(text).map((key) => ({ key, at })))
  if (settled) {
    const to = keys.length ? keys[keys.length - 1].at : -Infinity
    recentSettled = [...recentSettled, ...keys].filter((w) => w.at >= to - RECENT_SECONDS)
    recentGlimpse = recentGlimpse.filter((w) => w.at > to)
    if (keys.length) {
      fitWords = [...fitWords, ...keys].filter((w) => w.at >= to - FIT_SECONDS).slice(-FIT_WORDS)
      unfitWatch()
    }
  } else recentGlimpse = keys
  if (SPOTTER) spotSong(keys, settled)
  if (!lineTracker || !position || position.itemId !== lineTracker.itemId) return
  if (settled) lineTracker.settle(keys)
  else lineTracker.glimpse(keys)
  steer()
}

/* ----------------------------------------------------------- presentations */

/** What item `index` is spoken from (linked.ts), `up` being what it is spoken from now. */
const spokenIn = (index: number, up: Id | null = null): ServiceItem | null => {
  const session = sessions[index]
  return session ? spokenFrom(session, playlists, itemOf, up) : null
}

/** A follower for what item `index` is spoken from, or null with nothing to follow. */
const deckFor = (index: number, up: Id | null = null): DeckFollower | null => {
  const item = spokenIn(index, up)
  if (!item) return null
  const anyOrder = inAnyOrder(sessions[index]!, item)
  // The model that reads meaning reads English; in another language the slides are followed by their words.
  const english = baseLanguage(sermonLanguage(ctx().settings())) === 'en'
  const meaning = anyOrder || !english ? undefined : deckMeaning(ctx())
  meaning?.onKnown(meaningKnown)
  return followerOf(item, { inOrder: !anyOrder, meaning })
}

/**
 * Of a playlist's presentations, the one put up since this part began is the
 * one it is spoken from: the operator's choice, over the one that suited it.
 * A song put up in a part that sings ends one.
 *
 * Read off the screens, as an operator's song is (`takeOperatorSong`).
 */
const takeOperatorDeck = (): void => {
  const index = tracker.state.index
  const session = sessions[index]
  if (!session?.playlistId || session.presentationId) return
  const program = ctx().services.program?.state()
  const up = program?.content
  if (up?.type !== 'slide' || up.itemId === deck?.itemId || (program?.contentAt ?? 0) < enteredWallAt) return
  const taken = spokenIn(index, up.itemId)?.id === up.itemId
  const songOver = deck !== null && segmentSings(session.kind) && items.get(up.itemId)?.kind === 'song'
  if (!taken && !songOver) return
  deck = taken ? deckFor(index, up.itemId) : null
  verseOverDeck = null
  deckKeptAt = -Infinity
  publish()
}

/**
 * The meaning of a turn the deck was waiting on, worked out (deck.ts `meant`):
 * the next slide, if the deck is still where it was, as `followDeck` finds it,
 * and no song is up.
 */
const meaningKnown = (): void => {
  if (!deck) return
  const up = ctx().services.program?.state().content
  if (up?.type === 'slide' && up.itemId === deck.itemId) deck.sync(up.slideIndex, now())
  if (up?.type === 'slide' && items.get(up.itemId)?.kind === 'song') return
  const move = deck.meant(now())
  if (move) showDeckSlide(move.to, move.why)
}

/**
 * The words of a verse the app put up over the followed deck, while it is up
 * and once its time has run out; no words for a song put up over it.
 */
let verseOverDeck: Set<string> | null = null

/**
 * Puts a slide of the followed presentation on the screens.
 *
 * Ranked as a slide, like a song's: a verse the preacher reads outranks it and
 * keeps the screens while it is held, and a refusal changes nothing here —
 * until the preacher has moved on from the verse (deck.ts `takesFromVerse`).
 */
const showDeckSlide = (to: number, why: string): void => {
  if (!deck || !slidesGoLive()) return
  const found = slideNow(deck.itemId, to)
  // Disabled since the deck was read: it goes up only by hand.
  if (!found || found.slide.disabled) return
  const { item, slide } = found
  const program = ctx().services.program
  const content = { type: 'slide' as const, itemId: item.id, slideIndex: to, slide }
  const options = { holdMs: holdMs(), rank: 'slide' as const, actions: true }
  let shown = program?.show(content, options)
  if (shown === false && takesFromVerse(why, Date.now() - (program?.state().contentAt ?? Date.now()))) {
    program?.releaseHold()
    shown = program?.show(content, options)
  }
  if (shown === false) return
  verseOverDeck = null
  deck.moved(to, now(), why)
  deckKeptAt = now()
  /*
   * A slide moved to on what was preached — its words, its point, its verse
   * — says the item is still going. Not a spoken "next" or "go back": on 27
   * Sep a "go back" heard in the Father's Blessing held the sermon open eight
   * more minutes, into the thanksgiving.
   */
  if (why === 'words' || why === 'point' || why === 'verse') tracker.observePreaching(now())
  shownLagMs = actingOnHeardAt === null ? null : Date.now() - actingOnHeardAt
  trace('deck', { name: item.name, to, why })
  follow({ k: 'deck', at: now(), name: item.name, slide: to, why, lagMs: shownLagMs, wall: Date.now() })
  noteShown(item.kind, item.name, to, why)
  publish()
}

/** How often a deck slide still being talked over has its time on the screens renewed. */
const DECK_KEEP_MS = 20_000
let deckKeptAt = -Infinity

/*
 * A deck slide stays up while the speaker is still talking.
 *
 * Everything the app puts up by itself comes down after "Clear after", two
 * minutes by default, as a backstop for a room that has gone quiet. A slide
 * of the sermon is not that: on 27 Sep the operator kept the fifth point up
 * from 11:23 to 11:27 while it was preached, and the app, having put the
 * same slide up, blanked the screens two minutes in. Showing it again renews
 * the hold, as a song slide's is renewed while it is sung; silence still
 * takes it down.
 */
const keepDeckSlide = (at: number): void => {
  const hold = holdMs()
  // Renewed well inside the hold, whatever the church set it to; never, when nothing is ever cleared.
  if (!deck || deck.slide === null || !slidesGoLive() || hold === undefined || at - deckKeptAt < Math.min(DECK_KEEP_MS, hold / 2)) return
  // Talk keeps it up; a choir singing after the announcements does not.
  if (sustainsSinging(minuteSlices, at)) return
  const content = ctx().services.program?.state().content
  if (content?.type !== 'slide' || content.itemId !== deck.itemId || content.slideIndex !== deck.slide) return
  if (ctx().services.program?.show(content, { holdMs: holdMs(), rank: 'slide' }) !== false) deckKeptAt = at
}

/**
 * The deck's slide back on the screens after a verse, once the preacher is
 * back on it (deck.ts `backOnSlide`): over the verse when it has been up long
 * enough to be read. Not over a verse the operator put up, and not after
 * anything else.
 *
 * And at once to screens a verse or a song left empty while the preacher
 * talks on. Waiting for the slide's own words left them empty a minute and
 * more: on 6 May 1 John 1:2 came down after its two minutes and nothing was
 * up for 101 s while the fifth slide was preached, and on 8 Nov a chorus the
 * preacher led before the sermon left nothing up for 92 s after it, the
 * title slide only coming back with the second. A sermon's screens are never
 * empty on the livestreams.
 */
const backToDeck = (at: number): boolean => {
  if (!deck || deck.slide === null || !slidesGoLive()) return false
  const program = ctx().services.program
  const state = program?.state()
  const content = state?.content ?? null
  if (content?.type === 'scripture') {
    if (typeof state?.shownLagMs !== 'number') return false
    verseOverDeck = wordsOf(content.verses.map((v) => v.text).join(' '))
    if (Date.now() - (state.contentAt ?? Date.now()) < VERSE_FIRST_MS) return false
  } else if (content !== null || !verseOverDeck) {
    if (content !== null) verseOverDeck = null
    return false
  }
  if (content === null) {
    if (sustainsSinging(minuteSlices, at)) return false
  } else if (!deck.backOnSlide(at, verseOverDeck)) return false
  const found = slideNow(deck.itemId, deck.slide)
  if (!found) return false
  program?.releaseHold()
  if (program?.show({ type: 'slide', itemId: found.item.id, slideIndex: deck.slide, slide: found.slide }, { holdMs: holdMs(), rank: 'slide' }) === false) return false
  verseOverDeck = null
  deckKeptAt = at
  follow({ k: 'deck-back', at: now(), name: found.item.name, slide: deck.slide, wall: Date.now() })
  publish()
  return true
}

/**
 * Follows the presentation through one line: what the speaker asked for, and
 * — never over singing — what they have gone on to preach.
 *
 * Words are heard as they arrive, not when their paragraph settles. A
 * paragraph can run twenty seconds before it settles, and the operator has
 * the next announcement up as soon as it is begun: over the 27 Sep
 * announcements, replayed from the same recognition, settled words alone put
 * six slides up a median 12 s after the operator and none on time; arriving
 * words put four on time and the others 6-8 s after, with the same four
 * missed and no slide put up that the settled words had not. Each word is
 * heard once, and again when the recogniser puts it right (deck.ts `fresh`).
 */
const followDeck = (line: TranscriptLine, at: number): void => {
  takeOperatorDeck()
  if (!deck) return
  // Wherever the operator, or anything else, has put it since.
  const content = ctx().services.program?.state().content
  if (content?.type === 'slide' && content.itemId === deck.itemId) deck.sync(content.slideIndex, at)
  for (const move of deck.requests(line.id, line.text, at)) {
    // The slides asked for again (deck.ts AGAIN): only when something else is on the screens.
    if (move.why === 'again' && content?.type === 'slide' && content.itemId === deck.itemId && content.slideIndex === move.to) continue
    showDeckSlide(move.to, move.why)
  }
  const fresh = deck.fresh(line.id, line.text)
  /*
   * Not while a song is on the screens: lyrics are not preaching. The room's
   * sound is not the test — on 27 Sep the announcements had music under
   * them, the voice gate heard singing through 81 of their 83 lines, and the
   * follower, told to ignore singing, heard nothing of the announcements at
   * all.
   */
  const up = ctx().services.program?.state().content
  const songUp = up?.type === 'slide' && items.get(up.itemId)?.kind === 'song'
  // A song over the deck's slide: when it comes down, the slide goes back (see `backToDeck`).
  if (songUp && deck.slide !== null) verseOverDeck ??= new Set()
  if (!fresh || songUp) return
  const move = deck.hear(fresh, at)
  if (move) showDeckSlide(move.to, move.why)
  else if (!backToDeck(at)) keepDeckSlide(at)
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
 * How far into an item the morning already is, in seconds since its printed
 * start on the sheet's clock: for an item the sheet's own times chose.
 */
const goneFrom = (start: string | undefined): number => {
  if (!start) return 0
  const [h, m] = start.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0
  // On the sheet's times as the operator last moved them, or an item entered on time reads as late.
  const clock = tracker.sheetClock(serviceClock())
  // Across midnight too: a watchnight item printed 23:50 is ten minutes gone at 00:00.
  const gone = minutesSince(clock, start) * 60 + clock.getSeconds()
  return gone > 0 ? gone : 0
}

/**
 * When the item a move enters began, in ms of the service.
 *
 * Where the move says, for one heard in the room: the session model's belief
 * of when the room began it, which is before the screen moved (the user, 17
 * Dec: the timer was set late and then "adds the new timer on top"). For a
 * move the sheet's own times made, its printed start. Otherwise now.
 */
const beganOn = (move: SegmentMove): number => {
  const at = now()
  if (move.began !== undefined && Number.isFinite(move.began)) return Math.min(move.began, at)
  if (move.reason === 'clock' || move.reason === 'start') return at - goneFrom(sessions[move.to]?.start) * 1000
  return at
}

/**
 * Hands the session model the ten-second windows of the room that are over
 * by `heardTo` (seconds of sound), and moves the service if it now says so.
 */
const hearWindows = (heardTo: number): void => {
  const closed = roomWindows.close(heardTo)
  if (!closed.length) return
  for (const { t, window } of closed) {
    tracker.hear(window, new Date(startedWallAt + t * 1000), t * 1000)
    trace('window', { t, voiced: window.voiced, speech: window.speech, words: window.words, refs: window.refs, shift: window.shift })
    // The whole window as the model heard it, so the session study can learn from the app's own windows (tests/asr/sessions/room.mjs).
    follow({ k: 'window', at: now(), t, voiced: window.voiced, speech: window.speech, flat: window.flat, words: window.words, refs: window.refs, shift: window.shift, text: window.text, lyric: window.lyric, voice: window.voice ?? null, voiceSum: window.voiceSum ? Array.from(window.voiceSum) : null, turn: window.turn ?? null, tags: window.tags ?? null, belief: tracker.belief })
  }
  const move = tracker.advance(now(), serviceClock())
  if (move) enterSegment(move.to, beganOn(move), move.reason)
}

/**
 * The operator moving the service, from the header menu or a session's Start.
 *
 * The strongest evidence there is, and a trace that says 'cue' for it cannot be
 * read. It also holds: see SegmentTracker.held.
 */
const goToSegment = (index: number): void => {
  const move = tracker.moveTo(index, now(), 'operator', serviceClock())
  if (move) enterSegment(move.to, now(), 'operator')
  publish()
}

/** Enters item `index`, which began at `began` (ms of the service): its countdown runs from then. */
const enterSegment = (index: number, began: number, reason?: SegmentMove['reason']): void => {
  const session = sessions[index]
  if (!session) return
  trace('enter', { index, name: session.name, kind: session.kind, reason, began, weights: tracker.weights(now()) })
  /*
   * A verse still held from the sermon would otherwise outrank the choir's
   * first slide and keep it off the screens.
   *
   * Except when it was only the clock that moved. Giving up the claim lets
   * the next AI note overwrite a verse the preacher may still be expounding,
   * and a clock move is the one the app is least sure of — the printed times
   * were the thing that did not match the morning at all on a measured
   * service. Something actually heard, or the operator, still releases it.
   */
  if (reason !== 'clock') ctx().services.program?.releaseHold()
  // Its timer only: what is on the screens is decided below.
  ctx().services.timer?.startSession(session.id, { began: Date.now() - Math.max(0, now() - began) }, { screens: false })
  enteredWallAt = Date.now()

  const kind = session.kind ?? 'other'
  const up = ctx().services.program?.state().content
  const slideUp = up?.type === 'slide' ? up : null
  const song = songAtEntry(
    kind,
    reason,
    slideUp !== null && items.get(slideUp.itemId)?.kind === 'song',
    songIsOnTheScreens(position !== null, Math.min(now() - lastSongAt, now() - lastLyricAt), SINGING_MEMORY_MS)
  )
  /*
   * A song left up that the room is still singing, and that this part sings
   * from too, keeps its place: the room did not stop to start it again. Losing
   * it left the line tracker without the song while it stayed on the screens
   * (29 Nov 2026: 40 s on a slide two behind, from the moment the service
   * was placed in its praise item mid-song).
   */
  const stillSung = songIsOnTheScreens(position !== null, Math.min(now() - lastSongAt, now() - lastLyricAt), SINGING_MEMORY_MS)
  const sameSong = song === 'slide' && stillSung && position !== null && listInPlay().searching.songs().includes(position.itemId)
  if (song !== 'keep' && !sameSong) forgetPlace()
  // Lines that agreed about a song in the last part say nothing about this one.
  songEntry.reset()

  /*
   * Nothing carries over between segments; the previous one's last slide is
   * not what the congregation should be looking at during this one.
   *
   * Except a song, and only a song. Moving into a singing part used to skip
   * the clear entirely, on the reasoning that blanking the screen between two
   * songs of one set is worse than a stale slide — which is true of a slide,
   * and not true of what was actually up. A move out of the sermon is exactly
   * where the last thing shown is a scripture card or a note about the
   * preaching, and the release above has just taken the timer off it, so it
   * sat there pinned over the opening of the worship set with nothing left to
   * take it down. The follower can take minutes to enter a song — this file
   * records a hymn that left the screen blank from 27:09 to 36:09 — so the
   * wait is real.
   *
   * So the exemption is now about what is on the screens rather than which
   * part of the service it is, and a song still being sung when only the
   * clock moved stays up with its place: see `songAtEntry`.
   */
  deck = deckFor(index)
  verseOverDeck = null
  // Except, too, a slide of what this part is spoken from as well: it was up already, and the talk goes on from it.
  const onDeck = deck !== null && slideUp?.itemId === deck.itemId
  // With Auto live off, what is up is the operator's to take down.
  if (song === 'clear' && !onDeck && autoLiveOn) ctx().services.program?.clearSlide()
  if (onDeck) {
    deck!.sync(slideUp!.slideIndex, now())
    // Its hold was given up above.
    deckKeptAt = -Infinity
    keepDeckSlide(now())
  }
  /*
   * The operator starting a part opens it: on the slide it triggers, else the
   * first of what it is linked to. Not over what is up and goes on, the song
   * being sung or this part's own presentation, except for a trigger elsewhere.
   */
  if (reason === 'operator' && !sameSong) {
    const fired = (!onDeck || session.triggerItemId !== deck!.itemId) && ctx().services.timer?.fireHeldTrigger?.(session.id)
    if (!fired && !onDeck) openOn(session)
  }
  publish()
}

/**
 * The first slide of what a part is linked to by itself, on the screens as the
 * operator starts the part.
 *
 * Only then: the clock, or a cue heard early, can reach the sermon while the
 * choir is still singing, and the title slide over the last chorus is worse
 * than waiting for the preacher to begin. Of a playlist, only one with nothing
 * else in it: which of several comes first is for the room to say.
 *
 * A song goes up only in a part that sings (one linked to the offering waits
 * until it is sung), and not over a room singing already: its words say within
 * a line which slide it is on. It is up as one put up by hand is, and followed
 * from its first words.
 */
const openOn = (session: Session): void => {
  const linked = linkedIds(session, playlists)
  const id = session.presentationId ?? (linked.length === 1 ? linked[0]! : null)
  const item = id ? items.get(id) : undefined
  const first = item?.slides.findIndex((slide) => !slide.disabled) ?? -1
  if (!item || first < 0) return
  if (item.id === deck?.itemId) {
    showDeckSlide(first, 'operator')
    return
  }
  const at = now()
  if (item.kind !== 'song' || !segmentSings(session.kind) || !slidesGoLive()) return
  if (gateReporting(at) && voicedShare(at) >= ROOM_SINGING_SHARE) return
  const slide = slideNow(item.id, first)?.slide
  if (!slide || slide.disabled) return
  const content = { type: 'slide' as const, itemId: item.id, slideIndex: first, slide }
  if (ctx().services.program?.show(content, { holdMs: holdMs(), rank: 'slide', actions: true }) === false) return
  noteShown('song', item.name, first, 'operator')
  takeOperatorSong(at)
}

/* -------------------------------------------------------------- hearing */

/**
 * The songs this part of the service is singing from.
 *
 * Those it is linked to when there are any, and the service's otherwise — with
 * the next item's beside them in an item that does not sing (`nextListFor`).
 * Without songs from outside a session (`outsideSession`), an item linked to
 * no songs searches none. A position held in one list means nothing in
 * another, so it is dropped at the boundary rather than pointing the follower
 * at a slide of a song that is not in the list it is now searching.
 */
const songsInPlay = (): SongIndex => {
  const { key, searching } = listInPlay()
  if (key !== lastSearched) {
    lastSearched = key
    /*
     * Unless the song up is in the new list too. Placing the service in its
     * praise item changes the list searched from the service's to the item's,
     * and the song the choir is singing is in both: dropping it there left
     * the line tracker without the song for 40 s while it stayed on the
     * screens (29 Nov 2026, 12:22 in).
     */
    if (!position || !searching.songs().includes(position.itemId)) forgetPlace()
    songEntry.reset()
  }
  return searching
}

/**
 * The list this part sings from, and which list that is.
 *
 * Told apart by the list rather than by its index: a library change rebuilds
 * every index mid-song (`refresh`), and the place in the song is still good.
 */
const listInPlay = (): { key: string; searching: SongIndex } => {
  const index = tracker.state.index
  const named = songsOf(sessions[index])?.key ?? null
  const next = nextIndexes.get(index)
  if (next) return { key: `next:${index}`, searching: next }
  const own = named ? songIndexes.get(named) : undefined
  if (own) return { key: `list:${named}`, searching: own }
  /*
   * The service's list under the list's own key: with songs from outside a
   * session followed it has no index of its own (`buildIndexes`), and keyed
   * apart, switching the setting mid-song lost the place in the song of every
   * session linked to the service's list — which every imported one is.
   */
  if (builtOutside) return { key: playlistId ? `list:${playlistId}` : 'none', searching: songIndex }
  // A session linked to no songs, or to a list no longer in the library: nothing of anyone else's.
  if (sessions[index]) return { key: 'none', searching: NO_SONGS }
  // Not placed yet: every song a session is linked to, under the one list's own key when there is one, so placing keeps the place.
  const lists = [...songIndexes.keys()]
  return { key: lists.length === 1 ? `list:${lists[0]}` : `items:${lists.join('+')}`, searching: songIndex }
}

/** Each song's runs (`songRuns`), kept with the song as the library has it now. */
const runsOfSong = new WeakMap<ServiceItem, Set<string>>()
/** `talkedEntry` over the newest line heard, the half minute the match was read over, and the gate now. */
const enteredWhileTalking = (itemId: Id, newWords: string, heard: string, at: number): boolean => {
  const item = items.get(itemId)
  if (!item) return false
  let runs = runsOfSong.get(item)
  if (!runs) {
    runs = songRuns(item)
    runsOfSong.set(item, runs)
  }
  return talkedEntry(runs, recentHeard.at(-1)?.text ?? newWords, heard, gateReporting(at) ? voicedShare(at) : undefined)
}

/**
 * Put up the line the choir is on, if the evidence carries it.
 *
 * Returns whether the song was taken, which is what tells the caller there is
 * nothing to ask a model about.
 *
 * Entering a song is a different question from moving inside one. Entering
 * asks whether anybody is singing this at all, and the answer is word order: a
 * line of a song the choir is not singing scores as well on the words as a
 * line of one it is, and only a real line carries its words consecutively.
 * `SongEntry` holds that bar. Moving asks only which line of a song already
 * established, where the worst case is the wrong line of the right song. Order
 * cannot be asked for there — singing is what destroys it — and asking anyway
 * is what left the follower entering 1.9 slides per song sung while the choir
 * sang on.
 *
 * Switching from one song to the next is a third question, and
 * `switchesSooner` asks it of a line `SongEntry` refused. A worship set moving
 * on names its next song within seconds, but on two fresh word pairs where
 * entry asks three, and waiting for the third was more than half the time from
 * the choir's first words to the song on the screens. The two GPU runs of s14,
 * replayed with the switch and without it:
 *
 *                                     run A           run B
 *   song changes up sooner            5 of 9          5 of 8     by 5 to 83 s
 *   song changes up later             none            none
 *   another song up where the
 *   captions place one               12.3 -> 7.3%    10.9 -> 6.7%
 *   back to the slide before
 *   inside five seconds                3 -> 4          6 -> 7
 *
 * It switched in no spoken part of six recordings of four services, nor with
 * the sheet held at Praise for a whole service — the Sep 8 condition, an
 * opening prayer inside a Praise item — once it stopped at SONG_STALE_MS. Before
 * that cap, under the held sheet, a burst of music in a prayer switched to
 * another service's song over one that had gone 396 s unagreed. Forty-five
 * seconds is where a quiet song up already becomes the model path's question,
 * so the switch has fifteen to forty-five seconds and the model the rest.
 *
 * The slide is shown again even when it is the one already up. The program
 * clears a slide on its own after `display.autoClearSeconds` — two minutes by
 * default — and never tells the director, which goes on believing that slide
 * is live. Returning early on a match for the slide it thought was showing
 * meant that once the screen had blanked, only a match on a *different* slide
 * could bring anything back: that is the blank screen an operator sees in the
 * middle of a sung set, with the app sure it is already showing what it is
 * not. Showing it again is cheap, restores it if it went, and refreshes the
 * hold so it does not go while the choir is still singing it.
 */
const takeSongLine = (
  match: SongMatch,
  at: number,
  heardSinging: boolean,
  searching: SongIndex,
  newWords: string,
  /** The half minute the match was made over, for `songUpHolds`. */
  heard: string,
  /** The song the looked-at settled line before this one named, for `announcedEntry`. */
  namedBefore: { itemId: Id; good: boolean } | null = null
): boolean => {
  const sameSong = match.itemId === position?.itemId
  const good = shouldFollow(match, sameSong, heardSinging)
  const reporting = gateReporting(at)
  let switched = false
  if (sameSong) {
    if (!good) return false
    // While the gate hears speech, only word order moves the song up or agrees with it. See `followsSongUp`.
    if (!followsSongUp(match, reporting, voicedShare(at))) return false
    /*
     * Whether the room is still singing it is the new words' to say. The match
     * is made over the last half minute, so it goes on naming a song the choir
     * has left, from the lines before; the slide still follows it, which knows
     * the line best, but only a line that is the song itself says it is sung.
     */
    if (newWordsAgree(searching.match(newWords, position), match.itemId)) sungNow(at)
    /*
     * A settled line naming the slide an unsettled move just left is older
     * audio than that move. It agrees with the song, so the song namer is not
     * woken, but it does not pull the screens back.
     */
    if (staleReturn(left, match, at)) {
      lastAgreedAt = at
      return true
    }
  } else if (
    hookHeld(
      searching.pairCount(match.itemId),
      position ? at - lastSungAt : Infinity,
      searching.pairsInSong(newWords, match.itemId),
      reporting ? voicedShare(at) : undefined
    )
  ) {
    // A song that is one short phrase goes up only while it is being sung, over nothing still sung. See `hookHeld`.
    return false
  } else if (!songEntry.observe(match.itemId, at, good, match.fresh, match.cover, match.hits, reporting ? voicedShare(at) : undefined)) {
    // A song just announced, over nothing, on two lines of its own in a row. See `announcedEntry`.
    if (announcedEntry(at - announcedAt, position !== null, match, good, namedBefore, reporting ? voicedShare(at) : undefined)) {
      if (!position && stillDown(match.itemId, true)) return false
      showSlide(match.itemId, match.slideIndex, true, 'announce')
      lastAgreedAt = at
      sungNow(at)
      return true
    }
    // A switch, never an entry: with nothing up only SongEntry puts a song there.
    const singingItem = segmentSings(tracker.state.kind)
    if (
      !position ||
      !switchesSooner(
        match,
        good,
        at - lastSungAt,
        at - lastAgreedAt,
        SONG_STALE_MS,
        singingItem,
        voicedShare(at),
        searching.pairsInSong(newWords, match.itemId)
      )
    ) {
      return false
    }
    switched = true
  } else if (songUpHolds(match, position?.itemId ?? null)) {
    // Over the entry bar, but every word pair of it is the song up's too: it is read inside the song up. See `songUpHolds`.
    const own = searching.match(heard, position, position!.itemId)
    return own !== null && takeSongLine(own, at, heardSinging, searching, newWords, heard, namedBefore)
  } else if (pulpitOnly(match) && !segmentSings(tracker.state.kind)) {
    // The pulpit's words alone, outside an item that sings: a testimony's "praise God". See `pulpitOnly`.
    return false
  }
  // A song nobody sings, named on its common words while the room talks. See `talkedEntry`.
  if (!sameSong && enteredWhileTalking(match.itemId, newWords, heard, at)) return false
  // A song that ended comes back only on its words sung since. See `stillDown`.
  if (!sameSong && !position && stillDown(match.itemId, true)) return false
  // Inside the song up the line tracker chooses the slide; the line still agrees with the song.
  if (lineFollowing() && sameSong && lineTracker?.itemId === match.itemId && position) showSlide(position.itemId, position.slideIndex, true)
  else showSlide(match.itemId, match.slideIndex, true, switched ? 'switch' : undefined)
  lastAgreedAt = at
  if (!sameSong) sungNow(at)
  return true
}

/** The room was heard singing the song on the screens; it also holds a singing item open. */
const sungNow = (at: number): void => {
  lastSungAt = at
  tracker.observeSongSung(at)
}

/**
 * A song slide somebody else put on the screens, taken as the follower's place.
 *
 * The follower only ever learnt where it was from its own shows, so an
 * operator correcting it by clicking the right song left it on the wrong one:
 * the next line that matched the wrong song even a little moved that song
 * straight back over the operator's, on the low bar for moving inside a song
 * already up. A person putting up a slide of a song is the best evidence there
 * is of what the room is singing, so the follower now starts from it — that
 * song, that slide, agreed with now — and follows the singing on from there.
 * What it heard before the click is dropped with the old place, or the half
 * minute of lines that matched the wrong song would carry it back in.
 *
 * Read off the screens rather than told, because a slide reaches them from the
 * grid, the arrow keys, a section key, the phone remote and a sync peer alike.
 * Song items only: a verse or a presentation over a song says nothing about
 * which song is being sung. A slide the follower put up itself, or took
 * already, is not taken again, so moving into a new part of the service still
 * drops the place with the song left up, exactly as before.
 */
const takeOperatorSong = (at: number): void => {
  const up = ctx().services.program?.state().content
  if (up?.type !== 'slide' || items.get(up.itemId)?.kind !== 'song') {
    // The screens moved off it, so the same slide put back is news again.
    knownUp = null
    return
  }
  const key = `${up.itemId}|${up.slideIndex}`
  if (key === knownUp) return
  knownUp = key
  if (position?.itemId === up.itemId && position.slideIndex === up.slideIndex) return
  /*
   * Only where there is a place to correct: the follower is on a song, or the
   * sheet says this part sings. Anywhere else it had none, and taking one
   * would hand the operator's slide to the idle clear in `onLine`, which
   * leaves a song put up by hand in a spoken part alone today.
   */
  if (!position && !segmentSings(tracker.state.kind)) return
  position = { itemId: up.itemId, slideIndex: up.slideIndex }
  if (!songsUp.includes(up.itemId)) songsUp.push(up.itemId)
  left = null
  lastSongAt = at
  lastAgreedAt = at
  lastSungAt = at
  recentHeard = []
  songEntry.reset()
  follow({ k: 'adopt', at, name: items.get(up.itemId)?.name ?? up.itemId, slide: up.slideIndex, wall: Date.now() })
  publish()
}

/**
 * A heard line, dispatched by whatever part of the service this is.
 *
 * Settled lines only. Following a song on the recogniser's provisional text
 * was tried, because during continuous singing a paragraph runs to its
 * twenty-five second cap and the follower was handed a line every twenty-five
 * to thirty-one seconds while the engine answered every one. Measured on a
 * worship set it worked: every song change came fourteen to forty seconds
 * earlier, and no wrong slide.
 *
 * It was measured on nothing else, and that is what was wrong with it. The
 * entry bar it leans on — three consecutive word pairs the song already up
 * cannot explain — is trusted because no line outside a real song has cleared
 * it across twelve recorded services and an off-sheet control, and every one
 * of those is a replay of settled lines. Provisional text was never in that
 * evidence, and it arrives five times as often, so five times as many chances
 * to clear the bar by luck.
 *
 * A prayer meeting collected. Handed a Sunday sheet, the app sat in Praise &
 * Worship while the room prayed — "let your name be glorified in my life",
 * "help us to be the light of the world" — against a library holding "Shine,
 * Jesus, Shine" and "Set Our Hearts On Fire". Replay the settled lines of that
 * prayer and not one enters a song. Live, twenty-eight slides went up; and
 * because a song on the screens is what tells the app the room is singing,
 * all twelve scripture references found in that prayer were held back. A false
 * entry does not merely show a congregation the wrong words, it silences the
 * right ones — which in a teaching service is the whole job.
 *
 * Asking the voice gate instead of the printed sheet was tried next and is not
 * enough: through that prayer the gate still called eight of a hundred and
 * forty-two windows sung, and eight openings is all it takes.
 *
 * So the trade is a latency gain in worship against a correctness loss in
 * teaching, and it is the wrong way round. The song-change delay is worth
 * attacking again — but from the settled side, and measured over the corpus
 * and the control rather than over one morning.
 */
/**
 * A line the recogniser has not settled on, used to move within a song already
 * on the screens — and for nothing else at all.
 *
 * This is where the wait goes. Measured against the caption track of a real
 * service, a word takes a median of 7.1 seconds to reach the director, and the
 * budget closes on the constants: a quarter of a second of capture, half a
 * second waiting for the next pass, a second of inference, four seconds of
 * `COMMIT_LAG_SECONDS`, and a second or so of sentence granularity. Four of
 * those seven are the deliberate wait for whisper to stop revising the end of
 * what it heard.
 *
 * The provisional line costs none of it. It carries the same audio and arrives
 * at head plus one pass — 1.25 to 2.25 seconds after the words were spoken —
 * and until now every one of them was thrown away here.
 *
 * What makes this safe is what it is NOT allowed to do. Provisional following
 * was tried this morning for *entering* a song and reverted, because the bar
 * that admits a new song is trusted on twelve services and an off-sheet
 * control, all of them replays of settled lines. Moving inside a song already
 * up never reaches that bar — `songEntry.observe` is only consulted for a
 * different song — so the worst this can do is show the wrong line of the
 * right song for one pass, which a congregation reads as the words moving
 * early and the operator does not have to touch.
 *
 * So: no cue votes, no petitions, no verse detection, nothing added to
 * `recentHeard`, no `songEntry`, no `lastSongAt`, no `lastLyricAt`, no
 * `lastAgreedAt`. It changes which slide of the current song is showing, and
 * that is all it changes.
 */
const followProvisional = (line: TranscriptLine, at: number): void => {
  // First, because it drops the place when the list being searched changes.
  const searching = songsInPlay()
  takeOperatorSong(at)
  if (!position) return
  if (lineFollowing() && lineTracker?.itemId === position.itemId) return
  if (!shouldLookForSongs(at)) return
  /*
   * The room, not the paper. A sheet that says Praise covers the prayer that
   * opens it, and provisional text is the weaker evidence of the two.
   */
  if (!soundSeen || at - singingAt >= SINGING_MEMORY_MS) return

  /*
   * This paragraph's newest words in place of its settled ones: `line.text` is
   * what has been committed plus the tail, so it already contains everything
   * `recentHeard` holds for this line and more.
   */
  const heard = [...recentHeard.filter((l) => l.id !== line.id).map((l) => l.text), line.text].join(' ')
  const match = searching.match(heard, position)
  if (!match || match.itemId !== position.itemId) return
  if (match.slideIndex === position.slideIndex) return
  /*
   * And a fragment has to be worth acting on.
   *
   * The bar for moving inside a song asks for no word pairs by design, because
   * one line every twenty-five seconds is too few to spend evidence on. At one
   * line a second it is not a bar at all: run that way over a worship set, a
   * single twenty-second stretch put up slides 12, 1, 11, 0, 3 and 7 of the
   * same hymn. Two of the song's own words is the least that distinguishes the
   * choir having moved on from the recogniser having changed its mind.
   */
  if (match.hits < PROVISIONAL_MOVE_WORDS) return
  // One slide forward on order; anywhere else only when the words decide it. See `fastMove`.
  if (
    !fastMove(
      position,
      match,
      left,
      at,
      searching.pairsOnSlide(heard, match.itemId, match.slideIndex),
      searching.pairsOnSlide(heard, position.itemId, position.slideIndex)
    )
  ) {
    return
  }
  if (!shouldFollow(match, true, true)) return
  showSlide(match.itemId, match.slideIndex, false)
}

const onLine = (line: TranscriptLine): void => {
  if (!enabled || !line.text.trim()) return
  actingOnHeardAt = line.heardAt ?? null
  if (FOLLOW_LOG) {
    const at = now()
    follow({
      k: 'line',
      at,
      t: line.t,
      id: line.id,
      final: line.final,
      look: shouldLookForSongs(at),
      sing: soundSeen && at - singingAt < SINGING_MEMORY_MS,
      voiced: voicedShare(at),
      text: line.text,
      heardAt: line.heardAt ?? null,
      wall: Date.now()
    })
  }
  if (!line.final) {
    followDeck(line, now())
    followProvisional(line, now())
    return
  }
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
   * their sermon moved the whole service to the Thanksgiving Celebration nine
   * minutes early, on the strength of one phrase counted twice.
   */
  const previous = votedText.get(line.id) ?? ''
  const fresh = line.text.startsWith(previous) ? line.text.slice(previous.length) : line.text
  votedText.set(line.id, line.text)
  followDeck(line, at)
  if (votedText.size > 200) {
    for (const key of [...votedText.keys()].slice(0, 100)) votedText.delete(key)
  }
  const cues = cueKinds(fresh)
  for (const cue of cues) tracker.observe(cue.kind, cue.weight, at)
  // An engine that times its words has given them already (onWords); otherwise heard by the newest second of sound.
  if (!wordsTimed) roomWindows.words(fresh, parseReferences(heardInEnglish(fresh)).length, soundSeen ? gateSecond : at / 1000)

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
  /*
   * The last few lines, kept so the follower is not judged on one of them.
   *
   * The engine is deliberately shown a short window — about ten seconds — so
   * that a pass costs three seconds rather than twelve and a slide can change
   * while the choir is still on the line. The cost of that is evidence: ten
   * seconds of singing is a dozen words, and entering a song asks for three
   * consecutive word pairs, which a dozen mangled words rarely carry. Shorten
   * the window alone and the app becomes fast at knowing nothing — one whole
   * hymn went by with a blank screen and the transcript half a minute behind.
   *
   * So latency and evidence are separated: the engine keeps its short window,
   * and the matcher is given the last half minute of what it said. Matching
   * more text costs nothing in latency, because `SongIndex.match` reports the
   * position from the END of what it is shown — the newest words — while the
   * bar for acting gets everything the choir has sung recently to clear
   * itself on.
   */
  const searching = songsInPlay()
  // Before this line joins the window: taking the operator's song empties it.
  takeOperatorSong(at)
  recentHeard = [...recentHeard.filter((l) => l.id !== line.id), { id: line.id, at, text: line.text }]
    .filter((l) => at - l.at < MATCH_WINDOW_MS)
    .slice(-6)
  const heardLately = recentHeard.map((l) => l.text).join(' ')
  const looking = shouldLookForSongs(at)
  const match = looking ? searching.match(heardLately, position) : null
  // A song handed to the room, and the song the line before named. See `announcedEntry`.
  if (announcesSong(fresh)) announcedAt = at
  const namedBefore = lastNamed
  if (looking) lastNamed = match ? { itemId: match.itemId, good: shouldFollow(match, false, heardSinging) } : null
  /*
   * Words that are a song's words, whether or not the song goes up.
   *
   * The screens hold notes back while the room is singing, and the app knowing
   * that was made to depend on a song being on the screens or the sheet saying
   * so. Neither covers a congregation singing inside an item the sheet calls
   * preaching, which is what "From The Rising Of The Sun" was: the follower
   * heard it, declined to put it up under the entry rule, and the summariser
   * was handed the lyrics and made a note of them — "The rising of the sun to
   * the setting of" on the screens in the middle of the sermon.
   *
   * Recognising a line as a song's is enough to know better than to summarise
   * it, and it is a much weaker claim than showing that song: the per-line bar
   * asks only that the words be that line, not that the choir has stayed on it
   * long enough to be worth the screens.
   */
  if (match && shouldFollow(match, match.itemId === position?.itemId, true)) lastLyricAt = at
  if (match && position && match.itemId === position.itemId && shouldFollow(match, true, true)) lastSongLyricAt = at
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
    tracker.observeLyrics(at)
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

  const move = tracker.advance(at, serviceClock())
  if (move) enterSegment(move.to, beganOn(move), move.reason)

  /*
   * A song is followed wherever it is sung, not only where the sheet expects.
   *
   * This used to run only inside an item printed as Praise or Thanksgiving,
   * which is where the songs mostly are and not where they always are. Over
   * one recorded service the choir sang "From The Rising Of The Sun" in the
   * middle of the sermon and "You're Too Faithful To Fail Me" at the close;
   * both reached the follower nearly word for word, both would have entered on
   * their first line and moved through three slides, and neither could be
   * shown because of where they fell on the paper. The congregation read
   * nothing, and the summariser made notes out of the lyrics.
   *
   * A printed sheet says what a morning is meant to be, and a choir that sings
   * something extra has not made a mistake. What keeps the sermon safe is the
   * bar for acting, not the label on the item — and the bar is not free. The
   * same replay puts two slides up at the wrong moment, both of them the
   * closing song's own words while the preacher is still quoting its title an
   * hour later: the per-line bar for moving inside a song already up asks no
   * word pairs at all, and the forty-five second clear below cannot fire while
   * the gate keeps calling the preacher voiced. Two wrong slides for two songs
   * a congregation could not otherwise read is the right way round; it is the
   * same-song move bar, not the entry rule, that this exposes.
   */
  followSong: {
    /*
     * A refusal falls through to the model below rather than ending the line.
     *
     * This used to leave the block, so the model was asked only where the
     * matcher had found nothing at all — and a matcher that finds nothing at
     * all is rare. Through a hymn the whole room knew, every line produced a
     * weak match that the entry rule quite correctly refused, and the second
     * opinion that exists for exactly that case was never asked for once.
     */
    if (match && takeSongLine(match, at, heardSinging, searching, fresh, heardLately, namedBefore)) break followSong

    /*
     * Nothing matched, and the room is singing. Ask.
     *
     * Everything above works on sound — consonant skeletons and the order the
     * words came in — and singing is where both go. A model is not brittle in
     * the same way: it can read "Oh, and see my soul, my second God to be" and
     * see the hymn behind it, where a skeleton match has nothing left to
     * match on.
     *
     * So it is asked only for the question the local matcher just failed —
     * which song — and never for which line, because a line has to keep up
     * with a choir and a network round trip cannot. Once it names one, the
     * matcher takes the place inside it and nothing is asked again until the
     * thread is lost.
     */
    /*
     * Only where a set is plainly under way, and only while it is.
     *
     * Asking on every unmatched line would be a request every twenty-five
     * seconds for a whole service — most of them about a sermon — which costs
     * a church money for an answer of "none". A sung set announces itself:
     * either the sheet says so, or the follower had a song up or heard a
     * song's words within the last few minutes. Between songs of a set both
     * hold, which is exactly the gap this is for.
     */
    /*
     * And the room has to have sung something, not just the paper.
     *
     * The sheet alone is enough for the matcher, whose bar is three
     * consecutive word pairs no line outside a real song has cleared across
     * twelve services and a control. It is not enough for the model, which is
     * the weakest evidence in the app: it is asked precisely when the matcher
     * has failed, and asked to choose from a list rather than to say whether
     * anybody is singing at all.
     *
     * A prayer meeting handed a Sunday sheet made the point in sixteen
     * seconds. The first words of the service were "In the name of Jesus that
     * the light by little", the sheet said Praise & Worship, so a model was
     * asked which of two songs this was — and named one. Eight slides
     * followed; and because a song on the screens is what tells the app the
     * room is singing, twelve scripture references found in that prayer were
     * held back from the congregation.
     *
     * So the model waits for the gate to have heard singing at some point,
     * which is a much weaker demand than asking it to be right now: through a
     * worship set the gate called thirty-nine of forty-three windows sung, and
     * through eighty minutes of prayer meeting it never once called a window
     * sung before this fired.
     */
    const sungAloud = soundSeen && singingAt > 0 && at - singingAt < SET_MEMORY_MS
    const inASet =
      sungAloud ||
      at - lastSongAt < SET_MEMORY_MS ||
      at - lastLyricAt < SET_MEMORY_MS
    /*
     * And when what is up has gone stale, even though something is up.
     *
     * Asking only where the screens were empty left the app able to stick on a
     * song the choir had finished. Watched on a real service: the follower
     * entered "I Am More Than A Song" at 39:09 and was still showing its
     * seventh slide two minutes and twenty seconds later, through the whole of
     * the next song and into the one after that. Nothing was wrong with the
     * screens, so nothing asked, and the entry rule alone could not carry the
     * switch — a set moves on faster than three consecutive word pairs arrive.
     *
     * A song nothing has agreed with for this long is not what the room is
     * singing, whatever is on the screens.
     */
    const stale = position !== null && at - lastAgreedAt > SONG_STALE_MS
    // Nor with no songs to choose from: a session that names no list, with Follow songs outside the session off.
    if ((position && !stale) || !inASet || items.size === 0 || !searching.songs().length) break followSong
    /*
     * And only where there is a model to ask.
     *
     * No setting of its own: the app already knows, because the operator
     * either configured a provider under Settings → AI or did not. A church on
     * the free plan has none, so `nameSong` returns null without reaching
     * anything, and everything above this line — which is the whole follower —
     * runs on this machine with no network at all. One that runs Ollama on the
     * desk is as configured as one on a hosted provider; this asks whether
     * there is a model, not whose.
     */
    if (!ctx().services.ai?.configured()) break followSong
    /*
     * And not over a reading.
     *
     * Asked "which of these songs is this", a model answers with one of them,
     * and a passage of scripture read aloud during a worship set is the case
     * it has no way to refuse: the words are reverent, the cadence is a
     * cadence, and nothing in them says "this is not a song". Twice on one
     * recording it named one — over Zechariah 4:7, and over Matthew 21:22 and
     * Mark 11:24 read one after the other — and both went on the screens.
     *
     * Neither a word count nor a margin separates those from a real sung line;
     * both were tried and both let one of the two through. What separates them
     * is something the app already knows and was not asking: a reading raises
     * a reference, and singing does not.
     */
    if (at - lastReadingAt < READING_QUIET_MS) break followSong
    if (naming || at - lastAskedAt < ASK_EVERY_MS) break followSong
    lastAskedAt = at
    naming = true
    const songsToName = searching.songs().map((id) => items.get(id)).filter((i): i is ServiceItem => Boolean(i))
    trace('ask-model', { heard: heardLately.slice(-120), songs: songsToName.length })
    const heard = heardLately
    // What the gate heard as the question went, for `modelHeard`.
    const heardMusic = modelHeard(gateReporting(at), voicedShare(at), segmentSings(tracker.state.kind))
    void nameSong(ctx(), heard, songsToName)
      .then((named) => {
        naming = false
        /*
         * Only if the follower is still lost.
         *
         * The answer comes back seconds later, by which time the local matcher
         * may have found the song itself — and it is the better authority when
         * it has, because it knows the line as well as the song.
         */
        trace('model-said', { named, position: position?.itemId ?? null })
        /*
         * A song already up is only replaced by a different one.
         *
         * Where the matcher has found the song again while the question was in
         * flight, it is the better authority — it knows the line as well as the
         * song — and naming the same song again would only reset it to the top.
         */
        if (!named || !enabled) return
        if (position && (position.itemId === named || at - lastAgreedAt <= SONG_STALE_MS)) return
        // Outside an item that sings, only while the gate heard music. See `modelHeard`.
        if (!heardMusic) {
          trace('model-refused', { named, heardMusic })
          return
        }
        /*
         * And the words have to bear it out.
         *
         * A model asked "which of these songs is this" will answer with one of
         * them, and the app asks precisely when its own matcher is unsure — so
         * an eager answer meets no resistance at all. Watched on a real
         * service: the leader read Zechariah 4:7 aloud, the follower had
         * nothing up, the model was handed "4-7, what does he say? Who are
         * thou mountain before Zerubbabel" and named a song. It went on the
         * screens over a reading.
         *
         * So the model may confirm a song, not invent one. The words it was
         * shown must still pick that song out locally, and carry a few of its
         * own words: enough that the follower would have been looking at it
         * anyway and only the bar for acting stood in the way, which is the
         * whole case this exists for.
         */
        const best = searching.match(heardLately, { itemId: named, slideIndex: 0 })
        const agrees = Boolean(best) && best!.itemId === named
        if (
          !best ||
          !agrees ||
          best.hits < MODEL_NEEDS_WORDS ||
          best.margin < MODEL_NEEDS_MARGIN ||
          best.pairs < MODEL_NEEDS_PAIRS
        ) {
          trace('model-refused', {
            named,
            agrees,
            hits: best?.hits ?? 0,
            margin: best?.margin ?? 0,
            pairs: best?.pairs ?? 0
          })
          return
        }
        showSlide(named, best.slideIndex)
        lastAgreedAt = at
        sungNow(at)
        publish()
      })
      .catch(() => {
        naming = false
      })
  }

  /*
   * Take the last song slide down once the singing has plainly stopped.
   *
   * Left alone, the final slide of the last song stays on every screen through
   * the announcements — which is exactly the thing an operator is there to
   * prevent, and the most visible way for this to look broken.
   */
  /*
   * Not while the room is still singing.
   *
   * The choir sings for eighteen minutes and the app can only read some of it:
   * over one recorded worship set, of thirty-six heard lines three carried
   * enough to enter a song, six to hold one, and twenty-seven nothing usable
   * at all. Matches therefore arrive a couple of minutes apart, and clearing
   * after forty-five seconds threw away the place as well as the slide — so
   * every one of those gaps needed a fresh three-pair line to recover from,
   * and a hymn found at 25:49 left the screen blank from 27:09 to 36:09 while
   * it was still being sung.
   *
   * Singing is the evidence that the set has not ended. While it continues,
   * where the choir was is the best answer available and a blank screen is
   * not a better one. When it stops, the slide goes as it always did.
   */
  /*
   * Still singing, by the sheet as well as by the room.
   *
   * `singingAt` only moves when the gate calls a window *voiced*, and the gate
   * calls this church's choir *speech* about half the time — the measurement
   * is in `shouldLookForSongs` below. So the room alone is not a reliable
   * answer to "has the singing stopped", and an item the order of service says
   * is singing is the other half of it.
   */
  /*
   * Whether the set is still running, asked of the app rather than the gate.
   *
   * This used to ask the voice gate, which calls a praying congregation
   * voiced — so the last slide of the last song stayed up through the prayer
   * after it. Watched on a service: the choir finished at 56:09, the room
   * went to prayer, and that slide was still on the screens two minutes later
   * with nobody singing a word of it.
   *
   * `roomIsSinging` is the same question the screens already hold verses and
   * notes on, and it is answered by what the app itself is doing: an item the
   * sheet calls singing, or a song recently confirmed by the words. Both stop
   * being true when a set ends, and neither moves with the microphone gain.
   *
   * Confirmed by its own words: a line of another song is not the room still
   * singing this one. Any song's words used to count, so outside an item that
   * sings, a song stayed up for as long as the room sang anything the
   * follower could name but not enter — on 2 Oct's s16, with the next item's
   * list searched (`nextListFor`), Oluwa e tobi stayed up over all of Glory Be,
   * whose lines name Glory Be on one word pair. Replayed (song-switch-replay.mjs,
   * IDLE_OWN=0 against the rule) over every follower log kept, 51 of them:
   * no entry changed, and on the seven that changed at all the right song
   * up -26 s, another song up -63 s, a song up in spoken parts -339 s. On s16
   * with each item's own list: 2 Oct, another song up 365 -> 291 s over the
   * thanksgiving; 28 Sep, 117 -> 91 s, the right song unchanged.
   */
  const stillSinging = roomIsSinging(
    tracker.state.kind,
    position !== null,
    Math.min(at - lastSongAt, at - lastSongLyricAt),
    SINGING_MEMORY_MS
  )
  if (position && !stillSinging && at - lastSongAt > SONG_IDLE_MS) {
    if (autoLiveOn) ctx().services.program?.clearSlide()
    forgetPlace()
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
  // Somebody is reading, not singing. `lastReadingAt` is what keeps the song
  // namer off a passage of scripture; see where it is used.
  if (detection.kind === 'direct') lastReadingAt = now()
  if (detection.kind !== 'direct') return
  /*
   * A verse the followed deck quotes is shown as the deck's slide: it is the
   * slide the preacher made for that moment. The renderer leaves the verse
   * itself off the screens for the same reason; see DirectorState.presentation.
   */
  const quoting = deck?.slideQuoting(detection.verses)
  // Not one the screens moved past while it waited (Detection.overtaken).
  if (quoting !== undefined && quoting !== null && quoting !== deck?.slide && !detection.overtaken) showDeckSlide(quoting, 'verse')
  /*
   * And while it is read, words do not move the deck (deck.ts `reading`): the
   * verse named and the few after it, which a preacher reads on into — "1
   * Corinthians 3 from verse 11" was read to verse 13.
   */
  if (deck && detection.verses.length) {
    const last = detection.verses[detection.verses.length - 1]!
    const after =
      ctx().services.bible?.verses(last.translation, {
        book: last.book,
        bookIndex: last.bookIndex,
        chapter: last.chapter,
        verse: last.verse + 1,
        endVerse: last.verse + READ_ON_VERSES
      }) ?? []
    deck.reading([...detection.verses, ...after], now())
  }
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
const onSound = (sound: SoundReport): void => {
  if (!enabled) return
  soundSeen = true
  markServiceTime(sound.atSeconds)
  if (sound.atSeconds !== undefined) {
    const seconds = sound.seconds ?? 1
    gateSecond = sound.atSeconds + seconds
    gateWall = Date.now()
    // The clock is set again: the follower's next step falls due from it.
    if (lineTracker) tickLine()
    roomWindows.sound(sound.atSeconds, seconds, sound.voiced ? 'voiced' : sound.speech ? 'speech' : 'flat', sound.shape ?? null)
    hearWindows(gateSecond)
  }
  trace('sound', { voiced: sound.voiced, at: sound.atSeconds })
  follow({ k: 'sound', at: now(), t: sound.atSeconds ?? null, voiced: sound.voiced, speech: sound.speech ?? null })
  if (FOLLOW_LOG) followProgram()
  // Every verdict, voiced or not: a switch asks what share of them were.
  const sliceAt = now()
  gateSlices = [
    ...gateSlices.filter((s) => sliceAt - s.at <= SWITCH_VOICED_WINDOW_MS),
    { at: sliceAt, voiced: sound.voiced }
  ]
  minuteSlices = [
    ...minuteSlices.filter((s) => sliceAt - s.at <= SUSTAINED_SINGING_WINDOW_MS),
    { at: sliceAt, voiced: sound.voiced, speech: sound.speech }
  ]
  // The screens hold verses on the flag, so a change the talking makes reaches them now, not on the next tick.
  if (toldSinging !== null && singingNowAt(sliceAt) !== toldSinging) publish()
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
   *
   * And only for singing the room keeps up: a prayer over a keyboard is sung
   * a second at a time, all morning. See `sustainsSinging`.
   */
  if (at - lastSungVoteAt < SUNG_VOTE_EVERY_MS) return
  if (!sustainsSinging(minuteSlices, at)) return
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
  /*
   * The sheet counts as well as the room.
   *
   * The gate hears one congregation two ways. Measured over a single service:
   * through the opening worship it called 56 of 60 seconds sung, and through
   * the praise an hour later it called 53 of 60 *speech* — same room, same
   * choir, different microphone gain and a fuller band. Song following was
   * allowed only within twenty seconds of a sung verdict, so it was switched
   * off for half a service and the choir sang to a blank screen.
   *
   * An item the order of service calls Praise or Thanksgiving is the church's
   * own statement that this is singing, and it does not stop being true
   * because the gate mis-hears a loud band. What protects the screens is the
   * bar for acting: a line carrying three consecutive word pairs that no song
   * already up can explain, over a fifth of the line — which no line outside a
   * song actually being sung has cleared across twelve recorded services and a
   * recording of a congregation singing off the sheet entirely.
   *
   * That bar is not the whole story, though, which is why this gate is still
   * here at all.
   *
   * The gate stays, even now the sheet no longer decides what may be shown.
   *
   * Dropping the segment gate in `onLine` was measured against a whole
   * recorded service, replaying its heard lines with the gate's own
   * second-by-second verdicts. The two songs it recovers were sung with the
   * gate wide open — 67% and 46% of their seconds came back *voiced*, and
   * every line that mattered was inside the twenty-second memory — so looking
   * everywhere buys neither of them. What it costs is real: through the
   * sermon the gate still calls an amplified preacher voiced about one second
   * in ten, which is not enough to keep the memory alive but is enough that
   * removing the memory lets a match run on preaching. Three more slides went
   * up at the wrong moment, one of them over a reading of John 11, all three
   * on lines where the room had been quiet for half a minute.
   */
  const kind = tracker.state.kind
  const singingItem = segmentSings(kind) || tracker.state.index === -1
  if (soundSeen) return singingItem || at - singingAt < SINGING_MEMORY_MS
  return singingItem
}

/* -------------------------------------------------------------- module */

const start = async (): Promise<void> => {
  if (enabled) return
  await reload()
  const library = ctx().paths?.library
  if (SONG_MEMORY && library) await loadSongOrders(library)
  if (!sessions.length) {
    throw new Error(tr('There is no order of service loaded. Import one, or build a schedule first.'))
  }
  enabled = true
  // Starting a service turns Auto live on (the header's Start, the assistant's start_service).
  autoLiveOn = true
  if (ticker) clearInterval(ticker)
  ticker = null
  startedWallAt = Date.now()
  tracker.watch(TRACE ? (mark) => trace('observe', mark) : null)
  tracker.reset()
  forgetPlace()
  knownUp = null
  songsUp = []
  verseOverDeck = null
  deckKeptAt = -Infinity
  enteredWallAt = -Infinity
  fitWords = []
  unfitSince = null
  takenDown = null
  fitFrom = -Infinity
  songWords.clear()
  slideUpAt = -Infinity
  singingAt = -Infinity
  lastSungVoteAt = -Infinity
  lastSongAt = -Infinity
  lastLyricAt = -Infinity
  lastSongLyricAt = -Infinity
  lastAgreedAt = -Infinity
  lastSungAt = -Infinity
  lastReadingAt = -Infinity
  announcedAt = -Infinity
  lastNamed = null
  recentHeard = []
  lastAskedAt = -Infinity
  naming = false
  soundSeen = false
  gateSlices = []
  minuteSlices = []
  roomWindows.reset()
  wordsTimed = false
  // Which rules this run follows, so a replay of its log can check it under the same ones.
  follow({
    k: 'start',
    at: 0,
    rules: {
      switch: true,
      spokenFollow: true,
      wholeLineGate: true,
      sungSwitch: true,
      hookHold: true,
      novelSwitch: true,
      announcedEntry: true,
      // The next item's list is searched only with songs from outside a session followed.
      nextList: builtOutside,
      outsideSession: builtOutside,
      idleOwnSong: true,
      heldEntry: true,
      pulpitEntry: true,
      modelGate: true
    },
    wall: Date.now()
  })
  serviceMs = 0
  serviceKnown = false
  votedText = new Map()
  shownSettled = null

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
  const move = tracker.advance(now(), serviceClock())
  if (move) enterSegment(move.to, beganOn(move), move.reason)

  /*
   * A clock the service is run by has to be read even when nobody is talking.
   *
   * Segment changes used to happen only on a heard line, which was fine while
   * the room decided them. Now the sheet does, and a sheet does not wait for
   * somebody to say something: through a quiet minute, an instrumental, or a
   * spell where transcription has stalled, the printed time still arrives.
   */
  ticker = setInterval(() => {
    if (!enabled) return
    const tick = tracker.advance(now(), serviceClock())
    if (tick) enterSegment(tick.to, beganOn(tick), tick.reason)
    // And tell the screens when the singing has stopped, which no other event
    // does: a set ends by going quiet, not by anything happening.
    else if (state().singingNow !== toldSinging) publish()
    // An operator's song slide between lines, so the state names it without waiting for one.
    songsInPlay()
    takeOperatorSong(now())
    takeOperatorDeck()
  }, TICK_MS)
  publish()
}

const stop = (): void => {
  if (!enabled) return
  if (ticker) clearInterval(ticker)
  ticker = null
  enabled = false
  cancelRefresh()
  forgetPlace()
  knownUp = null
  deck = null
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

    context.handle('director:autoLive', async (on: boolean) => {
      const next = on !== false
      if (next === autoLiveOn) return
      autoLiveOn = next
      // Every window, and one loaded again later, shows the switch as it is held here.
      publish()
    })

    context.handle('director:use', async (schedule: Id | null, playlist: Id | null) => {
      scheduleId = schedule
      playlistId = playlist
      /*
       * Reset before reloading, not after: `reload` ends with its own
       * `publish()`, which otherwise went out carrying the OLD tracker's
       * segment and held flag — the reset that followed was never
       * broadcast, only returned to this call's own caller. Every other
       * window (and this one's background store subscription) kept the
       * stale segment until something else happened to publish again.
       */
      tracker.reset()
      await reload()
      return state()
    })

    /** Lets the operator take over: jump to a segment by hand. */
    context.handle('director:goToSegment', async (index: number) => {
      goToSegment(index)
      return state()
    })

    context.handle('director:resume', async () => {
      tracker.resume()
      const move = tracker.advance(now(), serviceClock())
      if (move) enterSegment(move.to, beganOn(move), move.reason)
      publish()
      return state()
    })

    context.services.director = {
      state,
      enabled: () => enabled,
      goToSession: (sessionId: Id) => {
        const index = sessions.findIndex((s) => s.id === sessionId)
        if (!enabled || index < 0) return false
        goToSegment(index)
        return true
      },
      onLine,
      onDetection,
      onSound,
      onVoice,
      onTags,
      onWords
    }
  },

  async ready() {
    const transcription = ctxRef?.services.transcription
    unsubscribe = transcription?.onLine?.(onLine) ?? null
    unsubscribeLibrary ??= onMainEvent((event) => {
      if (event.type === 'library:changed') libraryChanged(event)
    })
    unsubscribeSettings ??= ctxRef?.onSettingsChanged?.(settingsChanged) ?? null
    await reload().catch(() => undefined)
  },

  dispose() {
    // Quitting mid-song keeps the way the room went through it so far.
    if (enabled) keepOrder(lineTracker)
    unsubscribe?.()
    unsubscribe = null
    unsubscribeLibrary?.()
    unsubscribeLibrary = null
    unsubscribeSettings?.()
    unsubscribeSettings = null
    cancelRefresh()
    if (ticker) clearInterval(ticker)
    ticker = null
    if (lineTicker) clearTimeout(lineTicker)
    lineTicker = null
    lineTracker = null
    stopMeaning()
    enabled = false
    ctxRef = null
  }
}

export default mod
