/**
 * Live transcription service.
 *
 * Owns the current TranscriptSession, the paragraph/line bookkeeping, the
 * status heartbeat and the wiring between the mode drivers, the verse-detection
 * pipeline, AI notes and voice commands. Audio capture stays in the renderer;
 * this service only ever receives text or PCM that the renderer pushes.
 */
import { tr } from '../../../shared/i18n'
import { makeId } from '../../../shared/defaults'
import { baseLanguage, sermonLanguage } from '../../../shared/languages'
import { plainStops, spaced, unspaced } from '../../../shared/words'
import { heardInEnglish, mayBecome, setHeardLanguage, withoutJoins } from '../bible/spoken'
import { detectGpu } from './gpu'
import { createDetector, normaliseNumberWords, type Detector } from './detect'
import { createNotes, type NotesEngine } from './notes'
import { createSessionStore, type SessionStore } from './sessions'
import { e2eOpenDialog, openDialogRequest } from '../library'
import { asAsked } from './asked'
import { createVoiceCommands, type VoiceCommands } from './voice'
import { createRequests, type AskedWords, type Requests } from './requests'
import { createReadingFollower, type ReadingFollower } from './reading'
import { createVersionFollower, type VersionFollower } from './version-named'
import { dialog } from 'electron'
import { appendFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { TARGET_RATE, anyLocalModelRunnable, benchmarkLocalModel, createDriver, installLocalModel, listLocalModels, removeLocalModel, engineInstallable, installLocalEngine, localEngine, localModelRunnable, localModelToRun, pcm16Rms, testRemote, type DriverHost, type TranscriptionDriver, recommendedLocalModel, resolveModelId } from './modes'
import { createModelSetup, type ModelSetupController } from './auto-model'
import { QUIT_TIMEOUT_MS, endEngines } from './nvidia/engines'
import { log } from '../../log'
import { MAX_PARAGRAPH_SECONDS, endsParagraph } from './paragraphs'
import type { ServiceContext, ServiceModule } from '../../context'
import type {
  AiNote,
  Detection,
  Id,
  TranscriptLine,
  TranscriptSession,
  TranscriptionMode,
  TranscriptionState,
  TranscriptionStatus,
  TranscriptExportFormat
} from '../../../shared/types'

/* ------------------------------------------------------------------ state */

let ctxRef: ServiceContext | null = null
let store: SessionStore | null = null
let detector: Detector | null = null
let notes: NotesEngine | null = null
let voice: VoiceCommands | null = null
let requests: Requests | null = null
/** The reading followed on the screens a verse at a time (reading.ts). */
let reading: ReadingFollower | null = null
let versions: VersionFollower | null = null
/** The paragraph the request layer answered, so voice.ts leaves it alone. */
let requestLine: string | null = null

let driver: TranscriptionDriver | null = null
let session: TranscriptSession | null = null
let status: TranscriptionStatus = { state: 'idle', mode: 'local', elapsed: 0, level: 0 }
/** The speech model a new install fetches by itself (auto-model.ts). */
let modelSetup: ModelSetupController | null = null
let unsubscribeLanguage: (() => void) | null = null
/**
 * A Start waiting for that download, and which one: Stop, or a later Start in
 * another mode, moves the ticket on and the waiting one then does nothing.
 */
let waitingToStart = false
let startTicket = 0

let ticker: NodeJS.Timeout | null = null
let activeLine: TranscriptLine | null = null
/** Text of the active paragraph that the ASR has already finalised. */
let committed = ''
let lastActivityAt = 0
/**
 * Where this run's audio clock sits on the session's clock.
 *
 * A driver counts seconds from the moment it started receiving audio, and a
 * session can span several start/stop cycles, so the two only agree on the
 * first run. Without this an operator who stopped and restarted had the second
 * run's lines stamped from zero again, on top of the first run's.
 */
let audioBaseSeconds = 0
/** Audio time of the last line, for deciding where a paragraph ends. */
let lastAudioSeconds: number | null = null
/** Audio time the open paragraph began, so a long one can be ended. */
let activeLineAt: number | null = null
let lastAudioAt = 0
let lastResultAt = 0
let meter = 0

const ctxOrThrow = (): ServiceContext => {
  if (!ctxRef) throw new Error(tr('Transcription service is not registered yet.'))
  return ctxRef
}

/* --------------------------------------------------------------- sessions */

const pad2 = (value: number): string => String(value).padStart(2, '0')

const sessionTitle = (at: Date): string =>
  tr('Service {date}', {
    date: `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${pad2(at.getHours())}:${pad2(at.getMinutes())}`
  })

const blankSession = (): TranscriptSession => {
  const now = new Date()
  return {
    id: makeId(),
    startedAt: now.getTime(),
    endedAt: null,
    lines: [],
    detections: [],
    notes: [],
    title: sessionTitle(now)
  }
}

const resetLineState = (): void => {
  activeLine = null
  committed = ''
  lastActivityAt = 0
  audioBaseSeconds = 0
  lastAudioSeconds = null
  activeLineAt = null
}

const ensureSession = (): TranscriptSession => {
  if (!session) {
    session = blankSession()
    detector?.reset()
    recentFinals = []
    notes?.reset()
    reading?.reset()
    requests?.reset()
    requestLine = null
    resetLineState()
    store?.save(session)
  }
  return session
}

/* ----------------------------------------------------------------- status */

const currentLevel = (): number => {
  const now = Date.now()
  if (now - lastAudioAt < 1500) return Math.min(1, meter)
  // Browser and remote modes never send PCM, so the meter falls back to a
  // coarse "words are arriving" indicator rather than sitting dead at zero.
  if (driver && !driver.wantsAudio && now - lastResultAt < 1500) return 0.4
  return 0
}

const elapsedSeconds = (): number => (session ? Math.max(0, (Date.now() - session.startedAt) / 1000) : 0)

const publishStatus = (): void => {
  const ctx = ctxRef
  if (!ctx) return
  status = { ...status, elapsed: Math.round(elapsedSeconds()), level: currentLevel() }
  // Carried on every status, because `start` and `stop` replace the object whole.
  const setup = modelSetup?.current() ?? null
  if (setup) status.setup = setup
  else delete status.setup
  ctx.emit({ type: 'transcription:status', status })
}

const setState = (state: TranscriptionState, message?: string): void => {
  status = { ...status, state, message }
  publishStatus()
}

/**
 * Cloud-minute metering.
 *
 * Only AutoSermon Cloud draws on the subscription — a church using its own
 * OpenAI key is spending its own money. Minutes are reported as they are
 * consumed rather than only at stop, so a three-hour service is still counted
 * if the machine is closed on the lectern without stopping cleanly.
 */
let billableFrom = 0
let meteredSeconds = 0

const meterCloudMinutes = (final = false): void => {
  if (!billableFrom) return
  const used = Math.max(0, (Date.now() - billableFrom) / 1000)
  const owed = used - meteredSeconds
  // Report in whole minutes while running; settle the remainder at the end.
  if (!final && owed < 60) return
  if (owed <= 0) return
  meteredSeconds = used
  ctxRef?.services.account?.meter('minutes', owed / 60)
}

const startTicker = (): void => {
  if (ticker) return
  ticker = setInterval(() => {
    meter *= 0.7
    meterCloudMinutes()
    publishStatus()
  }, 1000)
}

const stopTicker = (): void => {
  if (!ticker) return
  clearInterval(ticker)
  ticker = null
}

/* ------------------------------------------------------------------ lines */

/**
 * Services in this process that act on what is heard.
 *
 * Separate from the renderer event, and ahead of it: the director changes
 * slides off these lines, and going out through IPC and back would put a round
 * trip between the choir reaching a line and the line appearing.
 */
const lineListeners = new Set<(line: TranscriptLine) => void>()

/**
 * Recently settled text, so a reference split across a pause is still seen
 * whole. Cleared with the session.
 */
let recentFinals: Array<{ id: string; at: number; text: string }> = []
/**
 * How much of it the detector is shown.
 *
 * Counted in paragraphs as well as in seconds, because the detector is fed
 * once per paragraph and a paragraph ends at a pause: half a minute of wall
 * clock turned out to hold exactly one of them, which is the thing that was
 * already failing. Three is enough for a citation to survive the pause in the
 * middle of it, and ninety seconds stops a reference being raised long after
 * anybody said it.
 */
const DETECT_WINDOW_MS = 90_000
const DETECT_PARAGRAPHS = 3

/**
 * The same trace file the director writes, for the half of the path it cannot
 * see. A detection that never arrives looks identical from the director to one
 * that was never made, and the difference is the whole diagnosis.
 */
const TRACE_FILE = process.env.AUTOSERMON_DIRECTOR_LOG ?? ''
const trace = (what: string, detail: unknown): void => {
  if (!TRACE_FILE) return
  try {
    appendFileSync(TRACE_FILE, `${JSON.stringify({ what, detail })}
`)
  } catch {
    /* tracing must never stop a service */
  }
}

const emitLine = (line: TranscriptLine): void => {
  const copy: TranscriptLine = { ...line }
  for (const listener of lineListeners) {
    try {
      listener(copy)
    } catch (err) {
      // A listener that throws must not stop the transcript being written.
      log.warn('transcription: a line listener failed', err)
    }
  }
  ctxRef?.emit({ type: 'transcription:line', line: copy })
}

/**
 * Words as everything that listens for a reference, a request or a quotation
 * reads them: a reference said in the service's own language in English, and
 * Chinese and Japanese with their words apart (bible/spoken.ts,
 * shared/words.ts). An English service's words come back as they are.
 */
const asRead = (text: string): string => {
  setHeardLanguage(ctxRef ? sermonLanguage(ctxRef.settings()) : undefined)
  return spaced(plainStops(heardInEnglish(text)))
}

/**
 * Words as the rules for what the room asks for read them: "¿podemos tener
 * Romanos 8?" as "can we have Romans 8" (asked.ts).
 */
const asRequested = (text: string): string => {
  setHeardLanguage(ctxRef ? sermonLanguage(ctxRef.settings()) : undefined)
  return asAsked(text)
}

const sameWords = (text: string): string => withoutJoins(text).replace(/\s+/g, '')
/** The same of a sentence from those rules, which has lost its capitals and stops. */
const bareWords = (text: string): string =>
  normaliseNumberWords(withoutJoins(text)).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')

const heardLately = (): string[] => [...recentFinals.map((l) => l.text), ...(activeLine ? [activeLine.text] : [])]

/**
 * What was said, for words that came back from `asRead`: "Juan capítulo tres,
 * versículo dieciséis", not the English it was read as. The fewest sentences
 * of the last few paragraphs that hold it. `readAs` and `same` are how the
 * words were read and how two of them are compared.
 */
const asSaid = (read: string, paragraphs = heardLately(), readAs = asRead, same = sameWords): string => {
  const shown = unspaced(withoutJoins(read))
  if (!read || paragraphs.every((text) => readAs(text) === text)) return shown
  const wanted = same(read)
  const sentences = paragraphs.flatMap((text) => text.split(/(?<=[.!?…])\s+|(?<=[。！？])/).filter(Boolean))
  for (let count = 1; count <= Math.min(6, sentences.length); count += 1) {
    for (let from = sentences.length - count; from >= 0; from -= 1) {
      const said = sentences.slice(from, from + count).join(' ')
      if (same(readAs(said)).includes(wanted)) return said
    }
  }
  // Longer than that: all that was heard.
  const whole = paragraphs.join(' ')
  return same(readAs(whole)).includes(wanted) ? whole : shown
}

/**
 * A paragraph the recogniser has settled on, handed to everything that reads.
 *
 * One entry per paragraph, replaced as that paragraph grows rather than added
 * to. A paragraph arrives sentence by sentence and each arrival carries the
 * whole of it again, so appending meant the detector's three paragraphs were
 * three copies of the same one — the window it was given to find a citation
 * split across a pause was spent on the sentence it already had.
 */
const scanParagraph = (id: string, paragraph: string, added: string, heardAt?: number): void => {
  const text = paragraph.replace(/\s+/g, ' ').trim()
  if (!text) return
  const at = Date.now()
  const kept = recentFinals.filter((l) => l.id !== id)
  recentFinals = [...kept, { id, at, text }]
    .filter((l) => at - l.at < DETECT_WINDOW_MS)
    .slice(-DETECT_PARAGRAPHS)
  const forDetector = asRead(recentFinals.map((l) => l.text).join(' '))
  const fresh = added.replace(/\s+/g, ' ').trim()
  /*
   * A version named in these words first, so a reference in the same breath
   * — "John 3:16 in the New Living Translation" — comes out in it.
   */
  if (fresh) versions?.observe(text, fresh)
  trace('feed-detector', { text: forDetector.slice(-90), has: Boolean(detector) })
  detector?.onFinalLine(forDetector, heardAt)
  const shows = showsNow()
  // The reading up followed on, before the requests read "next verse" out of the same words.
  reading?.hear(id, asRead(text), true, heardAt)
  /*
   * And what the room asked the desk for, out of the same window.
   *
   * Settled words only, and only the ones that have just arrived: the
   * paragraph is handed over again every time it grows, and a request read
   * twice moves the screens twice. See requests/grammar.ts.
   */
  const asked: AskedWords = {
    window: asRequested(recentFinals.map((l) => l.text).join(' ')),
    fresh: asRequested(fresh),
    said: (heard) => asSaid(heard, heardLately(), asRequested, bareWords)
  }
  if (requests?.observe(id, forDetector, asRead(fresh), heardAt, asked)) requestLine = id
  movedOn(shows)
  if (fresh) notes?.push(fresh)
}

/** What the screens last showed, by its number (program lastShow). */
const showsNow = (): number | undefined => ctxRef?.services.program?.lastShow?.().seq

/**
 * The screens moved since `shows` on the words just heard, by the reading
 * followed on, a request or a voice command: a verse the detector holds for
 * the words after it is older than what is up (Detector.screensMoved). Only
 * these, which act on the words at once in this process; Auto live acts on
 * the detector's own verses, a moment later, in the window.
 */
const movedOn = (shows: number | undefined): void => {
  if (shows !== undefined && showsNow() !== shows) detector?.screensMoved()
}

/**
 * The paragraph is closed, because a pause ended it or the session did.
 *
 * What is closed here is the transcript the operator keeps and the line the
 * director acts on, so it is also the line the verse detector reads. Feeding
 * the detector only from the driver's own final results left a gap between
 * the two: a paragraph whose last words were still provisional when the pause
 * came was stamped final, written down, shown, and voted on by the director,
 * and no part of it was ever scanned for scripture. Over fifteen minutes of a
 * real sermon that was forty-two paragraphs, one of which was the preacher
 * saying "Matthew 19:23" and turning to it.
 */
const finaliseActiveLine = (): void => {
  if (!activeLine || activeLine.final) return
  activeLine.final = true
  emitLine(activeLine)
  if (session) store?.save(session)
  scanParagraph(activeLine.id, activeLine.text, activeLine.text.slice(committed.length), activeLine.heardAt)
}

/** Everything a driver recognises lands here — interim and final alike. */
const handleResult = (text: string, final: boolean, atSeconds?: number, heardAt?: number, ahead = false, quiet?: number): void => {
  const ctx = ctxRef
  if (!ctx) return
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return

  const current = ensureSession()
  const now = Date.now()
  const at = atSeconds === undefined ? undefined : audioBaseSeconds + atSeconds

  /*
   * A long enough gap ends the paragraph and starts a new line id.
   *
   * The gap is measured in the audio when the driver can say where it was,
   * and only otherwise by the clock. Arrival times measure the recogniser's
   * cadence, not the preacher's: a driver that batches every three seconds
   * never appears to pause, so everything ran together into one unbounded
   * paragraph, while one that batched every twelve seconds broke the
   * paragraph on every window whether or not anyone had stopped speaking.
   */
  const gap =
    at !== undefined && lastAudioSeconds !== null
      ? at - lastAudioSeconds
      : lastActivityAt
        ? (now - lastActivityAt) / 1000
        : 0
  /*
   * A provisional result may open a paragraph, but never moves the clock the
   * gap is measured against unless it does.
   *
   * They arrive several times a second by design. Letting one advance that
   * clock meant the gap was never longer than the interval between them, and
   * the whole service ran into one unbroken paragraph. Forbidding them from
   * breaking at all was worse in a different way: the first guess at a new
   * sentence was appended to the paragraph before it, so the break landed
   * after words that belonged on the other side of it.
   */
  /*
   * And a paragraph that has run for this long is ended regardless.
   *
   * Somebody reading a passage aloud never leaves a gap long enough to break
   * on, so a continuous minute arrived as one unreadable block. Twenty-five
   * seconds is about as much as fits on screen and about as far back as an
   * operator scrolls to find something.
   */
  const overlong = activeLine !== null && at !== undefined && at - (activeLineAt ?? at) > MAX_PARAGRAPH_SECONDS
  /*
   * Unless the provisional text runs ahead of the finals (see DriverHost).
   *
   * Then it holds sentences whose settled reading has not arrived yet, so it
   * may not end a paragraph, and a final may not end one before anything has
   * been committed to it — the provisional words in it are that final's own.
   * When a final does end one, the provisional words are dropped rather than
   * written down: every one of them is still to come as a final, and would
   * otherwise be in the transcript twice, once on each side of the break.
   */
  const breaking = endsParagraph({
    open: activeLine !== null,
    final,
    ahead,
    committed,
    overlong,
    gap,
    measured: at !== undefined || Boolean(lastActivityAt)
  })
  if (breaking) {
    if (ahead && activeLine && !activeLine.final) activeLine.text = committed
    finaliseActiveLine()
    activeLine = {
      id: makeId(),
      // When the driver knows when the audio was spoken, that is the time;
      // otherwise the only clock available is the one that just ticked.
      t:
        at !== undefined
          ? Math.round(at * 100) / 100
          : Math.round(((now - current.startedAt) / 1000) * 100) / 100,
      text: '',
      final: false
    }
    committed = ''
    activeLineAt = at ?? null
    current.lines.push(activeLine)
  }

  lastResultAt = now
  if (final || breaking) {
    lastActivityAt = now
    if (at !== undefined) lastAudioSeconds = at
  }

  // The block above either found a line open or opened one.
  const line = activeLine
  if (!line) return

  if (final) {
    committed = committed ? `${committed} ${clean}` : clean
    line.text = committed
    line.final = true
  } else {
    // Interim results reuse the same id so the renderer replaces, not appends.
    line.text = committed ? `${committed} ${clean}` : clean
    line.final = false
  }

  /*
   * When the newest audio behind this line arrived, on the wall clock.
   *
   * `t` is the first word of a paragraph that may run twenty-five seconds, so
   * it says nothing about how far behind the room the app is. This does, and
   * it is the only version of the question with no clock to calibrate: both
   * ends are `Date.now()`.
   */
  if (heardAt !== undefined) line.heardAt = heardAt

  emitLine(line)
  store?.save(current)
  /*
   * And to another AutoSermon in Remote mode, through this computer's /ws hub.
   *
   * The recogniser's own result rather than the paragraph, so the other side
   * paragraphs and detects exactly as it would for any streaming recogniser.
   * After the line is out, and a no-op while the server is off.
   */
  ctx.services.server?.broadcast('transcript', { text: clean, final, ahead })

  if (!final) {
    /*
     * A citation the preacher has finished saying does not wait to settle.
     *
     * He names the passage and then reads it, so the verse has to be up before
     * he is a sentence in. Settling costs `COMMIT_LAG_SECONDS` on top of the
     * pass, and over a measured worship set that is the whole gap between the
     * two paths — a slide moved on unsettled words in 0.95 seconds and
     * everything settled took 1.67.
     *
     * The paragraph so far, not the fragment this pass added, for the same
     * reason the settled path reads the paragraph: "In Ezekiel 37" and "verse
     * 1" arrive in different windows and neither is a reference on its own.
     * `onProvisionalLine` raises only a reference carrying its own verse, and
     * the dedupe ring means the settled reading of the same words a few
     * seconds later says nothing new.
     */
    if (clean) trace('feed-unsettled', { text: line.text.slice(-90), quiet })
    if (clean) detector?.onProvisionalLine(asRead(line.text), line.heardAt, quiet, mayBecome(line.text))
    /*
     * And the reading up followed on the same words: a verse is read in a few
     * seconds, and waiting for them to settle put each one up as the reader
     * finished it.
     */
    if (clean) {
      const shows = showsNow()
      reading?.hear(line.id, asRead(line.text), false, line.heardAt)
      movedOn(shows)
    }
    return
  }
  /*
   * Voice commands consume the line so a command is not treated as content —
   * unless the request layer has already acted on this paragraph, in which
   * case the room has been answered once and must not be answered twice.
   */
  const shows = showsNow()
  if (requestLine !== line.id && voice?.handle(asRequested(clean))) {
    movedOn(shows)
    return
  }
  /*
   * The paragraph so far, not the words this pass happened to add.
   *
   * The engine is shown a short window now — seven seconds, so that a pass
   * costs three and a slide can change while the choir is still on the line —
   * and a spoken reference does not fit in one. "In Ezekiel 37 verse 1, the
   * Bible says" arrives as "In Ezekiel 37" and then "verse 1, the Bible says",
   * and tier 1 parsing each fragment alone sees a chapter and then a number.
   * Watched on a real service: every reference in a prayer session was in the
   * transcript, plainly, and not one detection was raised.
   *
   * `committed` is what the recogniser has settled on for this paragraph, so
   * the sentence is whole by the time it matters. Re-reading it as it grows
   * costs nothing: the detector already refuses a reference it raised a moment
   * ago.
   */
  /*
   * A rolling half minute, across paragraphs as well as within one.
   *
   * Feeding the paragraph was not enough. A paragraph ends at a pause, and
   * with the engine on a seven-second window pauses are frequent: "we take the
   * first example in the book of Genesis, right?" ended one and "the heavens
   * and earth" began the next, so "Genesis 1 verse 1" fell between them and
   * was never in any single thing the detector was shown. Nineteen sentences
   * fed and not one reference raised, with the words plainly in the
   * transcript.
   *
   * The detector already refuses a reference it raised a moment ago, so the
   * overlap costs nothing. Half a minute is what a spoken citation and the
   * sentence carrying it fit inside.
   */
  scanParagraph(line.id, committed || clean, clean, line.heardAt)
}

const onDetection = (found: Detection): void => {
  const ctx = ctxRef
  const said = asSaid(found.sourceText)
  const detection = said === found.sourceText ? found : { ...found, sourceText: said }
  trace('detector-said', { ref: detection.ref, kind: detection.kind })
  if (!ctx) return
  // The session keeps every detection, whatever the search-history switch says:
  // that switch is about the Chat tab, and the recap and the export read these.
  if (session) {
    session.detections.push(detection)
    store?.save(session)
  }
  // A reference read aloud says the service is in the sermon; the director
  // uses that to place itself, and never to put anything on a screen.
  ctx.services.director?.onDetection(detection)
  ctx.emit({ type: 'transcription:detection', detection })
}

/**
 * Where a summary starting now puts its notes: the session open now.
 *
 * A note that comes back after "+ New session" is still saved with the
 * service it was made from, and is not shown in the panel the new one has
 * just cleared.
 */
const noteSink = (): ((note: AiNote) => void) => {
  const target = session
  return (note) => {
    if (!target) return
    target.notes.push(note)
    store?.save(target)
    if (target === session) ctxRef?.emit({ type: 'transcription:note', note })
  }
}

/* ---------------------------------------------------------------- control */

const driverHost = (): DriverHost => ({
  ctx: ctxOrThrow(),
  emitLine: handleResult,
  setState: (state, message) => setState(state, message),
  /*
   * Straight to the director, not through the renderer.
   *
   * This arrives every few seconds and is worth nothing to the operator's
   * screen; it exists so the service director can tell a room that is singing
   * from a room that is talking without having to guess it from the words.
   */
  onSound: (sound) => ctxRef?.services.director?.onSound(sound),
  // Likewise: the song follower's timed words, and who is at the microphone.
  onWords: (words, settled) => ctxRef?.services.director?.onWords?.(words, settled),
  onVoice: (atSeconds, embedding) => ctxRef?.services.director?.onVoice?.(atSeconds, embedding),
  onTags: (atSeconds, probs) => ctxRef?.services.director?.onTags?.(atSeconds, probs)
})

const stopDriver = async (opts?: { quitting?: boolean }): Promise<void> => {
  const active = driver
  driver = null
  if (!active) return
  try {
    await active.stop(opts)
  } catch {
    /* teardown is best effort */
  }
}

/** Forgets a Start that was waiting for the speech model, leaving the download running. */
const cancelWaiting = (): void => {
  if (!waitingToStart) return
  waitingToStart = false
  startTicket += 1
  modelSetup?.setWaiting(false)
}

/** The language the running engine was started in, which it keeps until it stops. */
let drivenIn = ''
/** A list stepped through with the arrow keys comes to rest before the engine is started again for it. */
const LANGUAGE_SETTLES_MS = 1_000
let languageTimer: NodeJS.Timeout | null = null

/** Starts the engine again, in the same session, once the sermon is in another language than it is listening for. */
const followLanguage = (): void => {
  if (languageTimer) clearTimeout(languageTimer)
  languageTimer = setTimeout(() => {
    languageTimer = null
    const running = driver
    if (!running || !ctxRef || status.state !== 'listening' || baseLanguage(sermonLanguage(ctxRef.settings())) === drivenIn) return
    log.info(`transcription: the sermon is in another language than ${drivenIn}; starting the engine again`)
    finaliseActiveLine()
    void stopDriver()
      .then(() => start(running.mode))
      // Published and said by start.
      .catch(() => undefined)
  }, LANGUAGE_SETTLES_MS)
}

const start = async (mode?: TranscriptionMode): Promise<void> => {
  const ctx = ctxOrThrow()
  const target = mode ?? ctx.settings().transcription.mode
  // Paraphrase detection's indexes are read in now, not at launch (bible/index.ts).
  ctx.services.bible?.warmParaphrase?.()

  if (waitingToStart) {
    if (target === 'local') return
    cancelWaiting()
  }

  if (driver && (status.state === 'listening' || status.state === 'starting')) {
    if (driver.mode === target) return
    await stopDriver()
  }

  /*
   * The speech model is still downloading, on a computer that had none.
   *
   * Refusing would be telling a new church to install something that is
   * already arriving, so the Start is kept and carried out when it lands —
   * and returns now, because Auto is awaiting it before it can begin the
   * service. After a failed download, pressing Start tries it again.
   */
  // Not where another model can hear this language meanwhile.
  const settingUp = target === 'local' && !driver && modelSetup?.current()
  const download = settingUp && !(await localModelRunnable(ctx, await localModelToRun(ctx))) ? (modelSetup?.pending() ?? null) : null
  if (download) {
    const ticket = ++startTicket
    waitingToStart = true
    modelSetup?.setWaiting(true)
    status = { state: 'starting', mode: target, elapsed: Math.round(elapsedSeconds()), level: 0 }
    publishStatus()
    ctx.toast('info', tr('Transcription starts when the speech model has downloaded.'))
    void download.then(async (ok) => {
      if (ticket !== startTicket) return
      waitingToStart = false
      modelSetup?.setWaiting(false)
      if (!ok) {
        // The panel shows the failure with Retry; the toast is for whoever pressed Start.
        status = { state: 'idle', mode: target, elapsed: Math.round(elapsedSeconds()), level: 0 }
        publishStatus()
        ctx.toast('error', modelSetup?.current()?.message ?? tr('Could not download the speech model.'))
        return
      }
      // A failure here has already been published and said; nobody is awaiting this call.
      await start(target).catch(() => undefined)
    })
    return
  }

  ensureSession()
  status = { state: 'starting', mode: target, elapsed: Math.round(elapsedSeconds()), level: 0 }
  publishStatus()

  try {
    drivenIn = baseLanguage(sermonLanguage(ctx.settings()))
    const next = await createDriver(target, driverHost())
    await next.start()
    driver = next
    // The fallback ladder may have handed back a different engine; the status
    // must name the one actually running.
    status = { ...status, mode: next.mode }
    billableFrom =
      next.mode === 'cloud' && ctx.settings().transcription.cloudProvider === 'autosermon' ? Date.now() : 0
    meteredSeconds = 0
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await stopDriver()
    status = { state: 'error', mode: target, message, elapsed: Math.round(elapsedSeconds()), level: 0 }
    publishStatus()
    ctx.toast('error', message)
    throw new Error(message)
  }

  meter = 0
  lastAudioAt = 0
  lastResultAt = Date.now()
  /*
   * The driver's audio clock restarts at zero, so record where that zero sits
   * on this session's timeline before any line arrives.
   */
  audioBaseSeconds = Math.max(0, elapsedSeconds())
  lastAudioSeconds = null
  startTicker()
  if (status.state !== 'error') setState('listening')
}

const stop = async (): Promise<void> => {
  // Nothing has started yet: a Start waiting for the speech model is only forgotten.
  if (waitingToStart && !driver) {
    cancelWaiting()
    status = { state: 'idle', mode: status.mode, elapsed: Math.round(elapsedSeconds()), level: 0 }
    publishStatus()
    return
  }
  if (!driver && status.state === 'idle') return
  setState('stopping')
  stopTicker()
  await stopDriver()
  meterCloudMinutes(true)
  billableFrom = 0
  finaliseActiveLine()
  /*
   * The last minute's notes are asked for and not waited on.
   *
   * A summary is a model round trip — seconds, or a minute with the internet
   * down — and Stop showed "Stopping" for all of it, with Auto's own Stop
   * behind it. What comes back is saved with this session whenever it lands
   * (noteSink).
   */
  void notes?.flush()
  if (session) {
    session.endedAt = Date.now()
    store?.save(session)
  }
  await store?.flush()
  meter = 0
  status = { state: 'idle', mode: status.mode, elapsed: Math.round(elapsedSeconds()), level: 0 }
  publishStatus()
}

/* --------------------------------------------------------------- module */

const mod: ServiceModule = {
  name: 'transcription',
  // A read under way is waited for at quit (nvidia/engines.ts), and the transcript saved after it.
  disposeTimeoutMs: QUIT_TIMEOUT_MS + 3000,

  register(ctx: ServiceContext): void {
    ctxRef = ctx
    store = createSessionStore(ctx, () => session)
    detector = createDetector(ctx, onDetection)
    notes = createNotes(ctx, noteSink)
    voice = createVoiceCommands(ctx)
    reading = createReadingFollower(ctx)
    requests = createRequests(ctx, reading)
    versions = createVersionFollower(ctx)
    modelSetup = createModelSetup(ctx, publishStatus)
    unsubscribeLanguage = ctx.onSettingsChanged(followLanguage)
    status = { state: 'idle', mode: ctx.settings().transcription.mode, elapsed: 0, level: 0 }

    ctx.handle('transcribe:start', async (mode?: TranscriptionMode): Promise<void> => {
      await start(mode)
    })

    /*
     * For a window that opened after the last status went out: the renderer
     * starts from "idle" and would otherwise not know a download was under way
     * until its next percent.
     */
    ctx.handle('transcribe:status', async (): Promise<TranscriptionStatus> => {
      publishStatus()
      return status
    })

    // Retry, from the panel or Settings; the progress arrives with the status.
    ctx.handle('transcribe:setupModel', async (): Promise<void> => {
      void modelSetup?.run()
    })

    ctx.handle('transcribe:stop', async (): Promise<void> => {
      await stop()
    })

    ctx.handle('transcribe:requestUndo', async (id: Id): Promise<boolean> => requests?.undo(id) === true)

    ctx.handle('transcribe:requestAccept', async (id: Id): Promise<boolean> => requests?.accept(id) === true)

    ctx.handle('transcribe:pushAudio', async (chunk: ArrayBuffer, final: boolean): Promise<void> => {
      const pcm = toBuffer(chunk as unknown)
      if (!pcm || !pcm.length) return
      // Level metering runs even in browser mode, where no driver wants audio.
      meter = Math.max(pcm16Rms(pcm), meter)
      lastAudioAt = Date.now()
      if (!driver?.wantsAudio) return
      /*
       * What arrives here is already 16 kHz mono PCM: that is the contract of
       * `transcribe:pushAudio`, and the renderer downsamples to it before
       * every push.
       *
       * This used to resample again, from the microphone's own rate, so
       * already-16 kHz audio was decimated 3:1 and every driver heard the
       * sermon at three times speed. Nothing reported it: the level meter is
       * computed above this line, so the operator watched a healthy signal
       * produce an empty transcript.
       */
      try {
        driver.pushAudio(pcm, final)
      } catch (err) {
        setState('listening', err instanceof Error ? err.message : String(err))
      }
    })

    ctx.handle('transcribe:pushText', async (text: string, final: boolean): Promise<void> => {
      if (!driver) return // nothing is listening; the renderer is ahead of us
      try {
        driver.pushText(text, final)
      } catch (err) {
        setState('listening', err instanceof Error ? err.message : String(err))
      }
    })

    ctx.handle('transcribe:newSession', async (): Promise<TranscriptSession> => {
      finaliseActiveLine()
      if (session) {
        session.endedAt = Date.now()
        store?.save(session)
      }
      // Not waited on, as at Stop: a late summary still goes to the session it was made from.
      void notes?.flush()
      await store?.flush()
      session = null
      const next = ensureSession()
      publishStatus()
      return next
    })

    ctx.handle('transcribe:sessions', async () => (store ? store.list() : []))

    ctx.handle('transcribe:session', async (id: Id): Promise<TranscriptSession | null> =>
      store ? store.get(id) : null
    )

    ctx.handle('transcribe:deleteSession', async (id: Id): Promise<{ live: boolean }> => {
      const live = session?.id === id
      if (live) {
        /*
         * Not `stop()`: deleting the transcript open right now used to also
         * end live transcription, silently, mid-service — the confirm
         * dialog never said a word about it, and the only sign was a
         * microphone that had gone quiet. A fresh session, the same one
         * "+ New session" starts, keeps listening; there is nothing left to
         * write the one just deleted anyway.
         */
        session = null
        ensureSession()
        publishStatus()
        ctx.toast('info', tr('Started a new transcript.'))
      }
      await store?.remove(id)
      return { live }
    })

    ctx.handle('transcribe:exportSession', async (id: Id, format: TranscriptExportFormat) => {
      /*
       * The service summary is the Pro tier's advanced export.
       *
       * Gated here rather than only in the UI: the plan is what was paid for,
       * and everything in this process runs on the operator's machine.
       */
      if (format === 'summary') {
        const verdict = ctx.services.account?.gate('advancedExport')
        if (verdict && !verdict.allowed) {
          ctx.toast('info', verdict.message)
          return { canceled: true, path: null }
        }
      }
      await store?.flush()
      return store ? store.exportSession(id, format) : { canceled: true, path: null }
    })

    ctx.handle('transcribe:detect', async (text: string): Promise<Detection[]> => {
      if (!detector) return []
      try {
        const found = await detector.detectNow(asRead(text))
        return found.map((d) => ({ ...d, sourceText: asSaid(d.sourceText, [text]) }))
      } catch (err) {
        ctx.toast('error', tr('Detection failed: {reason}', { reason: err instanceof Error ? err.message : String(err) }))
        return []
      }
    })

    // The renderer enumerates real devices through navigator.mediaDevices; main
    // has no access, so an empty list is the honest answer.
    ctx.handle('transcribe:devices', async () => [])

    // A failure is left to reach the page, which says so with a Retry; an empty list reads as "no models for this computer".
    ctx.handle('transcribe:localModels', async () => listLocalModels(ctx, driver?.modelId ?? null))

    ctx.handle('transcribe:removeLocalModel', async (id: string) => {
      const result = await removeLocalModel(ctx, id, driver?.modelId ?? null)
      // Removing the last model is a choice, and the app must not undo it at the next launch.
      if (result.ok && !(await anyLocalModelRunnable(ctx))) await modelSetup?.declined()
      return result
    })

    ctx.handle('transcribe:testRemote', async (url: string) => testRemote(typeof url === 'string' ? url : ''))

    ctx.handle('transcribe:gpu', async () => detectGpu())

    ctx.handle('transcribe:installLocalModel', async (id: string) => {
      const result = await installLocalModel(ctx, id)
      await modelSetup?.refresh()
      return result
    })

    /*
     * Measured once and remembered, because it costs a few seconds of CPU and
     * the answer does not change until the hardware does.
     */
    ctx.handle('transcribe:benchmarkModel', async (id: string) => {
      const result = await benchmarkLocalModel(ctx, id)
      if (!result.ok) return { ok: false, error: result.error }
      const current = ctx.settings().transcription.modelSpeed ?? {}
      await ctx.patchSettings({
        transcription: { modelSpeed: { ...current, [id]: result.speed } }
      })
      return { ok: true, ms: result.speed.ms, seconds: result.speed.seconds, ratio: result.speed.ratio }
    })

    /*
     * The engine, which is the half of Local mode AutoSermon does not ship.
     *
     * The models download from here; the whisper.cpp program that reads them
     * does not, so Settings has to be able to say whether there is one and
     * let the operator point at the copy they already have. Without this the
     * page showed an installed model marked "In use" while starting Local
     * failed every time with advice that page could not act on.
     */
    ctx.handle('transcribe:localEngine', async () => localEngine(ctx))

    ctx.handle('transcribe:chooseLocalEngine', async () => {
      const win = ctx.mainWindow()
      const options = {
        title: tr('Locate the speech engine'),
        properties: ['openFile' as const],
        filters:
          process.platform === 'win32'
            ? [{ name: tr('Programs'), extensions: ['exe'] }]
            : [{ name: tr('All files'), extensions: ['*'] }]
      }
      // Under E2E the answer is the one a spec hands in, and what was asked is kept (see e2eOpenDialog).
      const stub = process.env.AUTOSERMON_E2E === '1' ? e2eOpenDialog({ ...openDialogRequest(false), title: options.title }) : null
      const result = stub
        ? { canceled: stub.canceled, filePaths: stub.paths }
        : win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options)
      const file = result.filePaths[0]
      if (result.canceled || !file) return { ...(await localEngine(ctx)), error: 'Cancelled' }

      try {
        const info = await stat(file)
        if (!info.isFile() || info.size === 0) {
          return { ...(await localEngine(ctx)), error: tr('That file is not a program.') }
        }
      } catch {
        return { ...(await localEngine(ctx)), error: tr('That file could not be read.') }
      }

      await ctx.patchSettings({ transcription: { localBinary: file } })
      await modelSetup?.refresh()
      return localEngine(ctx)
    })

    ctx.handle('transcribe:installLocalEngine', async (opts?: { replace?: boolean }) => {
      const result = await installLocalEngine(ctx, (await detectGpu()).accelerable, opts?.replace === true)
      await modelSetup?.refresh()
      return result
    })

    ctx.handle('transcribe:engineInstallable', async () => engineInstallable())

    ctx.handle('transcribe:clearLocalEngine', async () => {
      await ctx.patchSettings({ transcription: { localBinary: '' } })
      return localEngine(ctx)
    })

    ctx.services.transcription = {
      status: () => status,
      currentSession: () => session,
      // The open session's: a new one resets the request layer (ensureSession).
      requests: () => requests?.heard() ?? [],
      // The live one as it stands, not as last written: the store's copy trails it by a debounce.
      session: async (id) => (session?.id === id ? session : store ? store.get(id) : null),
      onLine: (listener) => {
        lineListeners.add(listener)
        return () => lineListeners.delete(listener)
      }
    }
  },

  async ready(): Promise<void> {
    // Retention runs once settings are guaranteed to be loaded.
    await store?.init()
    /*
     * A machine that has never chosen a model starts on the one it can hold.
     *
     * The shipped default is Base, chosen when every window was three seconds
     * and had to be quick. It misses names. On a laptop with the memory and
     * cores for Medium there is no reason to start there — but a church that
     * has already picked a model, or installed one, has made its choice and
     * is left alone.
     */
    const ctx = ctxRef
    if (ctx) {
      const current = ctx.settings().transcription.localModel
      /*
       * An install from before the English-only models were dropped is moved
       * to the multilingual build of the same size, once, here — rather than
       * left pointing at an id that no longer exists and finding out on a
       * Sunday morning.
       */
      const renamed = resolveModelId(current)
      if (renamed !== current) await ctx.patchSettings({ transcription: { localModel: renamed } })

      const installed = await listLocalModels(ctx).catch(() => [])
      const nothingInstalled = installed.every((m) => !m.installed)
      if (nothingInstalled) {
        // For English: another language's model takes its place as that language is spoken (localModelWanted).
        const wanted = recommendedLocalModel(ctx.settings().transcription.modelSpeed)
        if (wanted !== renamed) await ctx.patchSettings({ transcription: { localModel: wanted } })
      }
    }
    // And fetches that model by itself, now or once setup is finished (auto-model.ts).
    modelSetup?.arm()
  },

  async dispose(): Promise<void> {
    cancelWaiting()
    unsubscribeLanguage?.()
    unsubscribeLanguage = null
    if (languageTimer) clearTimeout(languageTimer)
    languageTimer = null
    modelSetup?.dispose()
    stopTicker()
    await stopDriver({ quitting: true })
    // Any engine a stop let go still reading is ended the safe way before the app goes.
    await endEngines()
    finaliseActiveLine()
    if (session) session.endedAt = session.endedAt ?? Date.now()
    if (session) store?.save(session)
    notes?.dispose()
    await store?.flush()
    store?.dispose()
  }
}

/** IPC hands us an ArrayBuffer, but structured clone may deliver a view. */
const toBuffer = (chunk: unknown): Buffer | null => {
  if (!chunk) return null
  if (Buffer.isBuffer(chunk)) return chunk
  if (chunk instanceof ArrayBuffer) return Buffer.from(chunk)
  if (ArrayBuffer.isView(chunk)) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  }
  const bag = chunk as { data?: unknown }
  if (Array.isArray(bag.data)) return Buffer.from(bag.data as number[])
  return null
}

export default mod
