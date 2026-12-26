/**
 * The LAN server service.
 *
 * Composes the four pieces that are already written — the express app
 * (`http.ts`), the websocket hub (`sockets.ts`), the served pages (`pages.ts`,
 * reached through http.ts) and instance sync (`sync.ts`) — onto one Node HTTP
 * listener, and publishes `status` / `broadcast` for the rest of the app.
 *
 * Design notes:
 *  - `broadcast` is a no-op while the server is off. Program, timer and
 *    recorder all call it on every state change through optional chaining, and
 *    a church without the LAN server switched on must not see errors for it.
 *  - The control surface `http.ts` needs is wider than `ctx.services` declares.
 *    Everything that exists as a cross-service handle is used directly; the
 *    rest (blackout, the timer transport) is driven the same way the operator's
 *    own UI drives it — by asking the operator window to make the IPC call.
 *  - Nothing on this listener is reachable from the internet, and nothing it
 *    serves contains a filesystem path or a secret. See http.ts for the auth.
 */
import { tr } from '../../../shared/i18n'
import { createServer, type Server as HttpServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { app } from 'electron'
import type { ApiKey, ServerStatus } from '../../../shared/ipc'
import type { Id, Output, ProgramState, Theme, TimerState } from '../../../shared/types'
import { notesThemeOf, scriptureThemeOf, verseFormatIn } from '../../../shared/scripture-themes'
import { sizeOf } from '../../../shared/sizes'
import { isAudienceOutput } from '../../../shared/stage'
import { noteBoxesIn, verseBoxesIn } from '../../../shared/verse-slide'
import { coerceOutputLayers } from '../../../shared/props'
import type { ServiceContext, ServiceModule } from '../../context'
import { onMainEvent } from '../../ipc'
import { log } from '../../log'
import { mediaStore } from '../media'
import {
  cookieJar,
  createHttpApp,
  hostOf,
  isListedPeer,
  remoteSessionValid,
  safeEqual,
  sweepUploadLeftovers,
  type Controls,
  type Sessions
} from './http'
import { lanAddresses } from './lan'
import { SocketHub, isChannel, type Caller, type Channel } from './sockets'
import { overlayMoves, themedForDisplay, wordsFade } from './display'
import { StateFrames, type Stamp } from './frames'
import { stepProgram, type StepResult } from './step'
import { SyncManager } from './sync'
import { registerUploads, type StagedUpload } from './uploads'
import { appVersion } from '../../version'

/** A scan probe has to fail fast: a whole /24 is swept in parallel batches. */
const PROBE_TIMEOUT_MS = 700
const PROBE_CONCURRENCY = 48
/** Guard rail so an exotic netmask can never turn a scan into a port sweep. */
const MAX_PROBE_HOSTS = 1024
/** How often open sync connections are reconciled with the settings. */
const SYNC_REFRESH_MS = 15_000
/**
 * How often the browser display is checked against the library's themes and
 * looks while someone is connected: an edit to one publishes nothing, and the
 * page would keep the old look until the next slide. Nothing is sent when
 * nothing changed.
 */
const DISPLAY_REFRESH_MS = 2_000

/* ------------------------------------------------------------------ state */

let ctxRef: ServiceContext | null = null
let httpServer: HttpServer | null = null
let hub: SocketHub | null = null
let sync: SyncManager | null = null
let syncTicker: NodeJS.Timeout | null = null
let displayTicker: NodeJS.Timeout | null = null
let unsubscribeSettings: (() => void) | null = null
let unsubscribeLibrary: (() => void) | null = null
/** The sync settings the open connections were built from. */
let syncShape = ''
/** The API switch as the last status told the pages; the API address in the status depends on it. */
let apiShown: boolean | null = null
/** The last frame put on each state channel, so a republish of the same state is not sent again. */
const frames = new StateFrames()
let listeningPort = 0
/** What the operator was told when the last start failed; cleared by the next try or a stop. */
let startError: string | undefined
let starting: Promise<ServerStatus> | null = null
let stopping: Promise<ServerStatus> | null = null

/** Phones signed in to /remote with the remote PIN: token → the PIN it was given for, and when. Cleared on every start. */
const remoteSessions: Sessions = new Map()
/** The same for the upload page and its PIN. */
const mediaSessions: Sessions = new Map()

const ctxOrThrow = (): ServiceContext => {
  if (!ctxRef) throw new Error(tr('The server service is not registered yet.'))
  return ctxRef
}

const describe = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/* --------------------------------------------------------------- network */

/** Every non-internal IPv4 address this machine answers on, the building's network first (lan.ts). */
const addresses = (): string[] => {
  try {
    return lanAddresses(networkInterfaces())
  } catch (err) {
    log.warn('server: could not enumerate network interfaces', err)
    return []
  }
}

const configuredPort = (): number => {
  const port = ctxRef?.settings().network.port ?? 9876
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : 9876
}

const port = (): number => listeningPort || configuredPort()

const baseUrl = (): string | null => {
  if (!httpServer) return null
  const host = addresses()[0] ?? '127.0.0.1'
  return `http://${host}:${port()}`
}

const status = (): ServerStatus => {
  const url = baseUrl()
  const apiEnabled = ctxRef?.settings().network.api.enabled === true
  return {
    running: httpServer !== null,
    ...(httpServer === null && startError ? { startError } : {}),
    port: port(),
    url,
    displayUrl: url ? `${url}/display` : null,
    remoteUrl: url ? `${url}/remote` : null,
    mediaUrl: url ? `${url}/media` : null,
    apiUrl: url && apiEnabled ? `${url}/api/v1` : null,
    addresses: addresses(),
    sync: sync?.status() ?? {
      mode: ctxRef?.settings().network.syncMode ?? 'off',
      // Nothing is dialling out while the server is stopped, so no peer can
      // be connected — say so rather than leaving the row blank.
      peers: []
    }
  }
}

const publishStatus = (): void => {
  const current = status()
  ctxRef?.emit({ type: 'server:status', running: current.running, url: current.url })
}

/* ----------------------------------------------------------- app controls */

const programState = (): ProgramState | null => {
  try {
    return ctxRef?.services.program?.state() ?? null
  } catch {
    return null
  }
}

const timerState = (): TimerState | null => {
  try {
    return ctxRef?.services.timer?.state() ?? null
  } catch {
    return null
  }
}

/**
 * Blackout and the timer transport exist only as IPC handlers, so the LAN
 * server reaches them the way the operator's own UI does: through the bridge
 * the preload already exposes on the operator window. Nothing new is trusted —
 * the arguments are serialised as JSON and the call goes to the same typed API
 * the renderer calls.
 */
const viaRenderer = async (key: ApiKey, ...args: unknown[]): Promise<void> => {
  const win = ctxRef?.mainWindow()
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
    throw new Error(tr('AutoSermon is not open on the computer.'))
  }
  // U+2028/U+2029 are legal in JSON but terminate a line in JavaScript, so they
  // have to go back in as escape sequences rather than raw characters.
  const literal = JSON.stringify([key, ...args]).replace(
    /[\u2028\u2029]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16)
  )
  const done = await win.webContents.executeJavaScript(
    `(function(a){var api=window.autosermon;` +
      `if(!api||typeof api[a[0]]!=='function')return false;` +
      `return Promise.resolve(api[a[0]].apply(api,a.slice(1))).then(function(){return true})})(${literal})`,
    true
  )
  if (done !== true) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
}

/** How long the operator window has to make a rollover before the press is reported as failed. */
const DESK_STEP_MS = 5_000

/**
 * Has the operator window roll from the end of an item into the one beside it
 * in its open playlist, as its own Next and Previous do there (the renderer
 * sets window.__remoteRoll). A window that is not open, or has no such hook
 * yet, simply rolls nowhere.
 */
const rollOnDesk = async (itemId: Id, delta: 1 | -1): Promise<'done' | 'timeout'> => {
  const win = ctxRef?.mainWindow()
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return 'done'
  // As in viaRenderer: U+2028/U+2029 would end a line of the script.
  const literal = JSON.stringify([itemId, delta]).replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16))
  const call = win.webContents
    .executeJavaScript(
      `(function(a){var f=window.__remoteRoll;if(typeof f!=='function')return false;` +
        `return Promise.resolve(f(a[0],a[1])).then(function(){return true},function(){return false})})(${literal})`
    )
    .then(
      () => 'done' as const,
      () => 'done' as const
    )
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), DESK_STEP_MS)
  })
  try {
    return await Promise.race([call, late])
  } finally {
    clearTimeout(timer)
  }
}

/** Next and Previous for the phone remote and the API; see step.ts. */
const step = (delta: number): Promise<StepResult> => {
  const ctx = ctxOrThrow()
  return stepProgram(delta < 0 ? -1 : 1, {
    program: ctx.services.program ? { state: programState, show: (content, opts) => ctx.services.program?.show(content, opts) } : null,
    item: (id) => ctx.services.library?.getItem(id),
    chapter: async (translation, book, chapter) => ctx.invoke('bible:chapter', translation, book, chapter),
    rollOnDesk
  })
}

const timerOrThrow = (): NonNullable<ServiceContext['services']['timer']> => {
  const timer = ctxOrThrow().services.timer
  if (!timer) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
  return timer
}

const timersOrThrow = (): NonNullable<ServiceContext['services']['timers']> => {
  const timers = ctxOrThrow().services.timers
  if (!timers) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
  return timers
}

const controls: Controls = {
  programState,
  timerState,

  // Actions only when the caller is sending a slide live; a sync peer's mirror passes none.
  show: async (content, opts) => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.show(content, { actions: opts?.actions === true })
  },

  // Every layer, props included: what Clear means on the desk, the remote and the API.
  clear: async () => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.clearAll()
  },

  setProps: async (props) => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.setProps(props)
  },

  setMessages: async (messages) => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.setMessages(messages)
  },

  messages: () => ctxRef?.services.library?.messages() ?? [],

  // The way the desk shows one (program:showMessage): its theme, else the first; the values kept for next time.
  showMessage: async (id, values) => {
    const ctx = ctxOrThrow()
    const program = ctx.services.program
    const library = ctx.services.library
    if (!program || !library) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    const message = library.getMessage(id)
    if (!message) return false
    const theme = library.messageThemeFor(message)
    if (!theme) {
      throw Object.assign(new Error(tr('No message themes. Add one in Settings → Themes.')), {
        status: 409
      })
    }
    library.rememberMessageValues(id, values)
    program.showMessage(message, theme, values)
    return true
  },

  hideMessage: async (id) => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.hideMessage(id)
  },

  clearMessages: async () => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.clearMessages()
  },

  setStageMessage: async (text) => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.setStageMessage(text)
  },

  macros: () => ctxOrThrow().services.library?.macros() ?? [],

  triggerMacro: async (id) => {
    const ctx = ctxOrThrow()
    if (!ctx.services.library?.getMacro(id)) return null
    return ctx.invoke('program:triggerMacro', id)
  },

  showProp: async (id) => {
    const ctx = ctxOrThrow()
    const program = ctx.services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    const prop = ctx.services.library?.getProp(id)
    if (!prop) return false
    program.showProp(prop)
    return true
  },

  hideProp: async (id) => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.hideProp(id)
  },

  clearProps: async () => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.clearProps()
  },

  showMedia: async (media) => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.showMedia(media)
  },

  clearMedia: async () => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.clearMedia()
  },

  mediaTransport: async (command) => {
    await ctxOrThrow().invoke('program:mediaTransport', command)
  },

  mediaLength: (assetId) => {
    const duration = ctxRef?.services.media?.get(assetId)?.duration
    return typeof duration === 'number' && duration > 0 ? duration : undefined
  },

  clearSlide: async () => {
    const program = ctxOrThrow().services.program
    if (!program) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    program.clearSlide()
  },

  blackout: async (on) => {
    if ((programState()?.blackout ?? false) === on) return
    // Direct now that the program service publishes blackout. This used to go
    // through the operator window, which meant the LAN remote could not black
    // the screen while that window was closed.
    const program = ctxRef?.services.program
    if (program) {
      program.blackout(on)
      return
    }
    await viaRenderer('program:blackout', on)
  },

  step,

  /*
   * The timers are driven directly, not through the operator window: the
   * phone remote, the API and a sync follower all use them, and that window
   * can be closed (a Mac keeps running with none). Start, pause and reset
   * without a timer's name go to the one the current session is on.
   */
  timerStart: async (seconds) => {
    const timer = timerOrThrow()
    if (typeof seconds === 'number' && seconds >= 0) {
      timer.set({ mode: 'countdown', duration: Math.round(seconds) })
      timer.reset()
    }
    timer.start()
  },

  timerPause: async () => {
    timerOrThrow().pause()
  },

  timerReset: async (seconds) => {
    const timer = timerOrThrow()
    if (typeof seconds === 'number' && seconds >= 0) timer.set({ mode: 'countdown', duration: Math.round(seconds) })
    timer.reset()
  },

  timerAdopt: async (from) => {
    timersOrThrow().adoptOlder(from)
  },

  timerSession: async (sessionId) => {
    const timer = ctxOrThrow().services.timer
    if (!timer) throw new Error(tr('AutoSermon is still starting. Try again in a moment.'))
    timer.startSession(sessionId)
  },

  timers: () => ctxRef?.services.timers?.states() ?? [],

  timersRun: async (op, id) => {
    timersOrThrow()[op](id)
  },

  timersAdopt: async (from, origin, follow) => {
    timersOrThrow().adopt(from, origin, follow)
  }
}

/* ------------------------------------------------------- display + media */

/** A theme of the library's, by id. */
const themeById = (id: Id): Theme | undefined => ctxRef?.services.library?.getTheme(id)

/**
 * The screen the browser display is mirroring.
 *
 * A browser is a screen like any other, so it takes its theme from one the
 * operator chose. Null — or a screen that has since been removed — falls back
 * to the first one that is switched on, and then to the program defaults.
 *
 * Audience screens only: the browser display paints the slides, and a stage
 * layout or the switcher's picture is not something it can show.
 */
const mirroredOutput = (): Output | null => {
  const settings = ctxRef?.settings()
  const outputs = (ctxRef?.services.program?.state().outputs ?? []).filter(isAudienceOutput)
  const wanted = settings?.display.web.outputId ?? null
  return outputs.find((o) => o.id === wanted) ?? outputs.find((o) => o.enabled) ?? outputs[0] ?? null
}

/**
 * How the browser display paints what is up: as the screen it mirrors does,
 * in that screen's theme and looks (display.ts), with that screen's layers,
 * colour and timer.
 */
const displayConfig = (state: ProgramState | null = programState()): Record<string, unknown> => {
  const settings = ctxRef?.settings()
  const mirror = mirroredOutput()
  const theme = mirror?.themeId ? themeById(mirror.themeId) : undefined
  // The themes verses and notes are set in, as the screens choose them (ProgramView): the screen's own, then the default.
  const verseTheme = scriptureThemeOf(themeById, mirror?.scriptureLayoutId, state?.scriptureLayoutId, settings?.display.scriptureLayoutId)
  const noteTheme = notesThemeOf(themeById, mirror?.notesLayoutId, state?.notesLayoutId, settings?.display.notesLayoutId)
  const format = state?.verseFormat ?? verseFormatIn(settings)
  const verseBoxes = verseBoxesIn(verseTheme, mirror?.scriptureBoxes)
  const noteBoxes = noteBoxesIn(noteTheme, mirror?.notesBoxes)
  return {
    // What is up in the screen's themes (with slideFor, which slide, verse or note it is); absent when the page paints it as it is.
    ...themedForDisplay(
      state?.content,
      theme,
      { scripture: { theme: verseTheme, boxes: mirror?.scriptureBoxes, format }, notes: { theme: noteTheme, boxes: mirror?.notesBoxes } },
      sizeOf(mirror)
    ),
    // How verses read, for a page left open from a version that drew them itself.
    showTranslationName: format.translation,
    showVerseNumber: format.numbers !== 'hidden',
    verseNumberStyle: format.numbers,
    // Whether the scripture theme paints a fill at all. With none, the
    // browser display lets the program's media layer show through, the same
    // way the desktop output does.
    scriptureFill: verseTheme.background.type === 'none' ? 'none' : 'fill',
    showNoteType: noteBoxes.label !== null,
    // Whether a verse or a note fades in as it changes: as its words do on the screens.
    fadeScripture: wordsFade(verseTheme, verseBoxes.verse.id),
    fadeNotes: wordsFade(noteTheme, noteBoxes.note.id),
    /*
     * The name of the screen this page is showing, so an operator opening the
     * URL to check it can tell which one they are looking at — and so a black
     * page can say why it is black instead of looking broken.
     */
    mirroring: mirror?.name ?? '',
    // The layers the mirrored screen paints: a browser follows that screen's routing too.
    layers: coerceOutputLayers(mirror?.layers),
    // Its own colour (a livestream's green), wherever nothing covers it.
    background: mirror?.role === 'stage' ? null : (mirror?.background ?? null),
    // How each prop and message that is up came up, and will go.
    moves: overlayMoves(state),
    /*
     * This computer's clock as the frame left it. Scrolling text keeps time
     * from when a prop went up, by this clock; a phone or a smart TV whose own
     * clock is a few seconds out would otherwise run its ticker out of step
     * with every other screen in the room.
     */
    serverNow: Date.now()
  }
}

/** Files arrive already staged inside the media root and hashed by the upload route; see uploads.ts. */
const registerMedia = (files: StagedUpload[]): Promise<number> =>
  registerUploads(mediaStore(), files, (event) => ctxRef?.emit(event))

/* ------------------------------------------------------------- websocket */

const deviceId = (): string => ctxRef?.settings().account.deviceId ?? 'unknown'

const snapshotFor = (channel: Channel): unknown => {
  if (channel === 'program') {
    const state = programState()
    return { state, display: displayConfig(state) }
  }
  if (channel === 'timer') return { state: timerState() }
  if (channel === 'timers') return { state: ctxRef?.services.timers?.shared() ?? [] }
  const session = ctxRef?.services.transcription?.currentSession() ?? null
  return session
    ? { session: { id: session.id, title: session.title, startedAt: session.startedAt }, lines: session.lines.slice(-50) }
    : { session: null, lines: [] }
}

const allowOrigin = (origin: string | undefined, host: string | undefined): boolean => {
  // Native clients and same-origin page scripts send no Origin header.
  if (!origin) return true
  const allowed = new Set<string>()
  for (const name of ['localhost', '127.0.0.1', ...addresses()]) {
    allowed.add(`http://${name}:${port()}`)
    allowed.add(`https://${name}:${port()}`)
  }
  /*
   * The page's own address, as it was reached: a computer opened by name
   * (booth.local) or by a link-local address is not in the list above, and the
   * pages are served to it. The pages' HTTP side has always accepted this; the
   * socket refusing it left those pages on "Reconnecting".
   */
  return allowed.has(origin) || (host !== undefined && origin === `http://${host}`)
}

/**
 * Whether a connection may read the live transcript.
 *
 * A desk that has turned the control API on has asked for a token, and the
 * transcript is as private as anything that token opens: a caller needs the
 * token (as a bearer header, or `?token=` in the address, for a client that
 * cannot send one), a /remote sign-in, to be this computer, or to be a listed
 * peer. A desk with the API off has nothing set to ask for, which is how
 * Settings → Transcription → Remote reads another desk with no setup.
 */
const allowTranscript = (caller: Caller): boolean => {
  const settings = ctxRef?.settings()
  if (!settings) return false
  const api = settings.network.api
  if (!api.enabled || !api.token) return true
  if (hostOf(caller.ip) === '127.0.0.1') return true
  const bearer = /^Bearer\s+(.+)$/i.exec(String(caller.headers.authorization ?? ''))?.[1]?.trim() ?? ''
  if (bearer && safeEqual(bearer, api.token)) return true
  if (caller.token && safeEqual(caller.token, api.token)) return true
  const session = String(caller.headers['x-autosermon-remote'] ?? '') || cookieJar(caller.headers.cookie)['as_remote']
  if (remoteSessionValid(remoteSessions, session, settings)) return true
  return isListedPeer(caller.ip, settings.network.syncPeers)
}

const broadcast = (channel: string, payload: unknown): void => {
  const active = hub
  // Program/timer/recorder publish on every state change; while the server is
  // off this has to be a silent no-op, never a throw.
  if (!active || !isChannel(channel)) return
  const display = channel === 'program' ? displayConfig((payload ?? null) as ProgramState | null) : undefined
  const data = display ? { state: payload, display } : { state: payload }
  const fresh = (): Stamp => (sync ? sync.stamp(channel) : { origin: deviceId(), at: Date.now() })
  // Program and timer frames that are not news are not sent (frames.ts); the timers service sends
  // only news of its own; the transcript is a stream of lines, not a state, and a repeated line is a repeated line.
  const stamp = channel === 'program' || channel === 'timer' ? frames.stampFor(channel, payload, display, fresh) : fresh()
  if (!stamp) return
  try {
    active.broadcast(channel, data, stamp.origin, stamp.at)
  } catch (err) {
    log.warn(`server: broadcast on "${channel}" failed`, err)
  }
}

/** The program as it is, again: broadcast sends it only when the display's look of it changed. */
const refreshDisplay = (): void => {
  if (!hub) return
  try {
    const state = programState()
    if (state) broadcast('program', state)
  } catch (err) {
    log.warn('server: display refresh failed', err)
  }
}

/* ------------------------------------------------------------ start/stop */

const listen = (server: HttpServer, wanted: number): Promise<number> =>
  new Promise<number>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException): void => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = (): void => {
      server.off('error', onError)
      const address = server.address()
      resolve(typeof address === 'object' && address !== null ? address.port : wanted)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(wanted, '0.0.0.0')
  })

const startServer = async (): Promise<ServerStatus> => {
  const ctx = ctxOrThrow()
  if (httpServer) return status()
  if (starting) return starting

  starting = (async (): Promise<ServerStatus> => {
    startError = undefined
    remoteSessions.clear()
    mediaSessions.clear()
    frames.clear()

    const nextHub = new SocketHub({
      origin: deviceId,
      snapshot: snapshotFor,
      hello: () => ({
        app: 'AutoSermon',
        version: appVersion(),
        device: ctx.settings().account.deviceName,
        display: displayConfig()
      }),
      allowOrigin,
      allowTranscript,
      /*
       * Which sync modes feed other AutoSermons.
       *
       * Master and Peer serve followers. Off serves nobody — it used to serve
       * everybody, so a desk with sync switched off still drove any machine
       * pointed at it. Slave serves nobody either: a follower that also
       * broadcasts is a peer, whatever the setting says, and two of those
       * pointed at each other fight over every slide.
       */
      allowSyncClients: () => {
        const mode = ctx.settings().network.syncMode
        return mode === 'master' || mode === 'peer'
      },
      log: (message) => log.debug(`server: ${message}`)
    })

    const expressApp = createHttpApp({
      ctx,
      version: appVersion(),
      hub: nextHub,
      controls,
      addresses,
      port,
      remoteSessions,
      mediaSessions,
      displayConfig,
      registerMedia,
      playbackFile: (asset) => mediaStore()?.playbackFile(asset) ?? null,
      log: (message) => log.info(`server: ${message}`)
    })

    const server = createServer(expressApp)
    server.keepAliveTimeout = 20_000
    server.headersTimeout = 25_000

    const wanted = configuredPort()
    try {
      listeningPort = await listen(server, wanted)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      nextHub.close()
      // The callback matters: closing a server that never listened emits an
      // 'error' event instead, and by now nothing is listening for one.
      server.close(() => undefined)
      listeningPort = 0
      const message =
        code === 'EADDRINUSE'
          ? tr('Port {port} is already in use. Pick another port in Settings → Network.', { port: wanted })
          : code === 'EACCES'
            ? tr('Port {port} is not allowed. Choose a port above 1024 in Settings → Network.', { port: wanted })
            : tr('Could not start the local server.')
      ctx.toast('error', message)
      startError = message
      log.error(`server: listen on ${wanted} failed: ${describe(err)}`)
      publishStatus()
      throw new Error(message)
    }

    // Once listening, a socket-level error must never reach the process as an
    // unhandled 'error' event and take the service down mid-service.
    server.on('error', (err) => log.error(`server: ${describe(err)}`))

    nextHub.attach(server)
    httpServer = server
    hub = nextHub

    sync = new SyncManager({
      mode: () => ctx.settings().network.syncMode,
      peers: () => ctx.settings().network.syncPeers,
      port: () => port(),
      deviceId,
      controls,
      log: (message) => log.info(`server: ${message}`)
    })
    sync.start()
    const net = ctx.settings().network
    syncShape = `${net.syncMode}|${net.syncPeers.join(',')}`
    // SyncManager re-reads settings on refresh(), and refresh() is a diff of
    // wanted-vs-open connections, so a cheap tick is all it takes for a peer
    // added mid-service to come online without restarting the server.
    syncTicker = setInterval(() => {
      try {
        sync?.refresh()
      } catch (err) {
        log.warn('server: sync refresh failed', err)
      }
    }, SYNC_REFRESH_MS)
    syncTicker.unref?.()
    displayTicker = setInterval(() => {
      if ((hub?.clientCount() ?? 0) > 0) refreshDisplay()
    }, DISPLAY_REFRESH_MS)
    displayTicker.unref?.()
    void sweepUploadLeftovers(ctx.paths.media).then((n) => {
      if (n > 0) log.info(`server: removed ${n} unfinished upload${n === 1 ? '' : 's'} from the media folder`)
    })

    const current = status()
    log.info(`server: listening on ${current.url ?? `port ${listeningPort}`}`)
    publishStatus()
    return current
  })().finally(() => {
    starting = null
  })

  return starting
}

const closeHttp = (server: HttpServer): Promise<void> =>
  new Promise<void>((resolve) => {
    let settled = false
    const done = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    // A projector holding a keep-alive socket must not delay a quit.
    const guard = setTimeout(done, 2000)
    guard.unref?.()
    server.close(() => {
      clearTimeout(guard)
      done()
    })
    server.closeAllConnections?.()
  })

const stopServer = async (): Promise<ServerStatus> => {
  if (stopping) return stopping
  const server = httpServer
  const active = hub
  const manager = sync
  // Stopping on purpose answers a failed start: it is no longer news.
  startError = undefined
  if (!server) {
    publishStatus()
    return status()
  }

  stopping = (async (): Promise<ServerStatus> => {
    httpServer = null
    hub = null
    sync = null
    if (syncTicker) clearInterval(syncTicker)
    syncTicker = null
    if (displayTicker) clearInterval(displayTicker)
    displayTicker = null
    try {
      manager?.stop()
    } catch (err) {
      log.warn('server: sync did not stop cleanly', err)
    }
    try {
      active?.close()
    } catch (err) {
      log.warn('server: socket hub did not close cleanly', err)
    }
    await closeHttp(server)
    listeningPort = 0
    mediaSessions.clear()
    log.info('server: stopped')
    const current = status()
    publishStatus()
    return current
  })().finally(() => {
    stopping = null
  })

  return stopping
}

/* ----------------------------------------------------------------- scan */

interface Found {
  name: string
  url: string
}

const probe = async (host: string, probePort: number): Promise<Found | null> => {
  const url = `http://${host}:${probePort}`
  try {
    const res = await fetch(`${url}/healthz`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: { accept: 'application/json' }
    })
    if (!res.ok) return null
    const body: unknown = await res.json()
    if (typeof body !== 'object' || body === null) return null
    const record = body as Record<string, unknown>
    if (record.app !== 'AutoSermon') return null
    const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : host
    return { name, url }
  } catch {
    // Unreachable, not AutoSermon, or too slow to be useful — all the same
    // answer to the operator.
    return null
  }
}

/** Every host on our own /24s, plus whatever peers are configured by hand. */
const scanTargets = (): Array<{ host: string; port: number }> => {
  const settings = ctxRef?.settings()
  const ports = new Set<number>([configuredPort()])
  if (listeningPort) ports.add(listeningPort)

  const mine = new Set(addresses())
  const targets = new Map<string, { host: string; port: number }>()

  const add = (host: string, target: number): void => {
    const key = `${host}:${target}`
    if (targets.has(key) || targets.size >= MAX_PROBE_HOSTS) return
    targets.set(key, { host, port: target })
  }

  const listed: unknown = settings?.network.syncPeers
  for (const entry of Array.isArray(listed) ? listed : []) {
    // A settings file edited by hand can hold anything; an entry that is not text lists nobody.
    if (typeof entry !== 'string') continue
    const raw = entry.trim()
    if (!raw) continue
    try {
      const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`)
      const peerPort = parsed.port ? Number(parsed.port) : configuredPort()
      if (parsed.hostname) add(parsed.hostname, peerPort)
    } catch {
      // A peer entry that is not a host at all is simply skipped.
    }
  }

  try {
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry.internal) continue
        // Node <18 reported family as the number 4; both shapes are accepted.
        if (entry.family !== 'IPv4' && (entry.family as string | number) !== 4) continue
        // Only a /24 is swept: anything wider would be a port sweep of the
        // whole building, which is not a thing this app should ever do.
        if (entry.netmask !== '255.255.255.0') continue
        const prefix = entry.address.split('.').slice(0, 3).join('.')
        for (let host = 1; host < 255; host++) {
          const address = `${prefix}.${host}`
          if (mine.has(address)) continue
          for (const target of ports) add(address, target)
        }
      }
    }
  } catch (err) {
    log.warn('server: could not enumerate subnets for the scan', err)
  }

  return [...targets.values()]
}

const scan = async (): Promise<Found[]> => {
  const targets = scanTargets()
  if (targets.length === 0) return []

  const found = new Map<string, Found>()
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor++
      if (index >= targets.length) return
      const target = targets[index]
      const hit = await probe(target.host, target.port)
      if (hit && !found.has(hit.url)) found.set(hit.url, hit)
    }
  }

  const workers = Array.from({ length: Math.min(PROBE_CONCURRENCY, targets.length) }, worker)
  await Promise.all(workers)
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/* --------------------------------------------------------------- module */

const mod: ServiceModule = {
  name: 'server',

  register(ctx: ServiceContext): void {
    ctxRef = ctx

    ctx.handle('server:start', async (): Promise<ServerStatus> => {
      try {
        return await startServer()
      } catch (err) {
        // The toast has already gone out; hand the caller the real state back
        // so a failed start does not leave the UI showing a spinner.
        log.error(`server: start failed: ${describe(err)}`)
        if (!httpServer && !startError) startError = tr('Could not start the local server.')
        return status()
      }
    })

    ctx.handle('server:stop', async (): Promise<ServerStatus> => {
      try {
        return await stopServer()
      } catch (err) {
        log.error(`server: stop failed: ${describe(err)}`)
        ctx.toast('error', tr('Could not stop the local server.'))
        return status()
      }
    })

    ctx.handle('server:status', async (): Promise<ServerStatus> => status())

    ctx.handle('server:scan', async (): Promise<Found[]> => {
      try {
        return await scan()
      } catch (err) {
        log.error(`server: scan failed: ${describe(err)}`)
        ctx.toast('error', tr('Could not search the network. Check the network connection.'))
        return []
      }
    })

    /*
     * Sync settings take effect when they are changed, not on the next tick.
     *
     * The 15-second refresh below is a safety net for a peer that came online
     * later; on its own it meant an operator who switched a machine from Slave
     * to Peer during setup watched a dead link for up to a quarter of a minute
     * with nothing on screen to say the change had been read.
     */
    unsubscribeSettings = ctx.onSettingsChanged((next) => {
      const apiOn = next.network.api.enabled === true
      if (apiShown !== null && apiShown !== apiOn) publishStatus()
      apiShown = apiOn
      const shape = `${next.network.syncMode}|${next.network.syncPeers.join(',')}`
      if (shape === syncShape) return
      syncShape = shape
      if (!sync) return
      try {
        sync.refresh()
      } catch (err) {
        log.warn('server: sync refresh failed', err)
      }
      publishStatus()
    })

    /*
     * A theme or look edited while a browser display is open reaches it at
     * once rather than at the next tick. An event that names nothing may be
     * any of them.
     */
    unsubscribeLibrary = onMainEvent((event) => {
      if (event.type !== 'library:changed' || (hub?.clientCount() ?? 0) === 0) return
      const named = event.collections ?? []
      if (named.length === 0 || named.includes('themes')) refreshDisplay()
    })

    apiShown = ctx.settings().network.api.enabled === true
    ctx.services.server = { status, broadcast, refreshDisplay }
  },

  async ready(): Promise<void> {
    if (!ctxRef) return
    /*
     * The Web display switch is remembered, so a web display left on is a
     * server that has to be running — it used to come back switched on with
     * nothing serving it unless "Auto-start server" was on as well. Only on a
     * plan that includes it: without, the page is refused anyway.
     */
    const settings = ctxRef.settings()
    const webDisplay =
      settings.display.web.enabled && (ctxRef.services.account?.gate('webOutput').allowed ?? true)
    if (!settings.network.autoStart && !webDisplay) {
      publishStatus()
      return
    }
    try {
      await startServer()
    } catch (err) {
      // startServer has already toasted and logged; autostart must never stop
      // the app from finishing its boot.
      log.warn(`server: autostart failed: ${describe(err)}`)
    }
  },

  async dispose(): Promise<void> {
    unsubscribeSettings?.()
    unsubscribeSettings = null
    unsubscribeLibrary?.()
    unsubscribeLibrary = null
    try {
      await stopServer()
    } catch (err) {
      log.error(`server: shutdown failed: ${describe(err)}`)
    }
    ctxRef = null
  }
}

export default mod
