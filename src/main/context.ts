/**
 * Service contract for the main process.
 *
 * Every service module exports a `register(ctx)` function. It receives the
 * shared context, registers its IPC handlers via `ctx.handle`, and returns an
 * object with any lifecycle hooks the app needs. Services never import each
 * other's internals — they talk through `ctx.services` (populated in
 * dependency order by `src/main/index.ts`) and `ctx.emit`.
 */
import type { BrowserWindow } from 'electron'
import type { ApiKey, ApiSchema } from '../shared/ipc'
import type { MainEvent, Settings } from '../shared/types'

export interface AppPaths {
  /** userData root. */
  root: string
  /** Library documents: items, playlists, themes, templates, schedules. */
  library: string
  /** Imported images/videos/audio. */
  media: string
  /** Installed Bible translations + search indexes. */
  bibles: string
  /** Transcript session history. */
  transcripts: string
  /** Video/audio recordings. */
  recordings: string
  /** Soft-deleted items awaiting purge. */
  trash: string
  /** Downloaded local ASR models. */
  models: string
  /** Crash/debug logs. */
  logs: string
  /** settings.json */
  settingsFile: string
}

export type Handler<K extends ApiKey> = (
  ...args: Parameters<ApiSchema[K]>
) => ReturnType<ApiSchema[K]>

export interface ServiceContext {
  paths: AppPaths
  /** Register the single implementation for an API key. */
  handle: <K extends ApiKey>(key: K, handler: Handler<K>) => void
  /**
   * Call a registered handler in-process, as a renderer's invoke would.
   * Rejects when nothing registered the key.
   */
  invoke: <K extends ApiKey>(key: K, ...args: Parameters<ApiSchema[K]>) => ReturnType<ApiSchema[K]>
  /** Broadcast an event to every renderer (main window, projection, etc). */
  emit: (event: MainEvent) => void
  /** Convenience for user-facing notices. */
  toast: (level: 'info' | 'success' | 'warn' | 'error', message: string) => void
  /** Current settings; always fresh. */
  settings: () => Settings
  /** Persist a settings patch and broadcast the change. */
  patchSettings: (patch: unknown) => Promise<Settings>
  /**
   * Called whenever settings change, from wherever. A service that mirrors a
   * setting into state it pushes elsewhere needs this: without it the change
   * sits in settings until some unrelated action happens to push again.
   * Returns an unsubscribe.
   */
  onSettingsChanged: (listener: (settings: Settings) => void) => () => void
  /** The operator window, once created. */
  mainWindow: () => BrowserWindow | null
  /** The audience output window, when open. */
  projectionWindow: () => BrowserWindow | null
  /** Cross-service handles, filled in as services register. */
  services: Services
}

/**
 * Narrow, intentional cross-service surface. Add a method here only when one
 * service genuinely needs to call another.
 */
export interface Services {
  library?: {
    snapshot: () => Promise<import('../shared/ipc').LibrarySnapshot>
    getItem: (id: string) => import('../shared/types').ServiceItem | undefined
    saveItem: (item: import('../shared/types').ServiceItem) => Promise<import('../shared/types').ServiceItem>
    /**
     * Folders and playlists, for a service that files what it imports.
     *
     * The ProPresenter import needs both: one folder per ProPresenter library
     * and one playlist per ProPresenter playlist. Without these it could only
     * add items, which land in whatever folder `settleFolders` picks for their
     * kind — 3,219 songs in one heap, and the church's eight service orders
     * left behind.
     */
    saveFolder: (folder: import('../shared/types').Folder) => Promise<import('../shared/types').Folder>
    savePlaylist: (
      playlist: import('../shared/types').Playlist
    ) => Promise<import('../shared/types').Playlist>
    getTheme: (id: string) => import('../shared/types').Theme | undefined
    getTemplate: (id: string) => import('../shared/types').TextTemplate | undefined
    getSchedule: (id: string) => import('../shared/types').Schedule | undefined
    getProp: (id: string) => import('../shared/types').Prop | undefined
    getMessage: (id: string) => import('../shared/types').Message | undefined
    /** A stage layout by id: a slide's stage action skips one that has been deleted. */
    getStageLayout: (id: string) => import('../shared/types').StageLayout | undefined
    /** A macro by id: running one, or a slide's Macro action. */
    getMacro: (id: string) => import('../shared/types').Macro | undefined
    /** What the app wrote in the library itself, in another language: the same made in the two (starter-words.ts). */
    putInOtherWords: (was: import('./services/library').StarterLibrary, is: import('./services/library').StarterLibrary) => void
    /** Every macro, in the library's order: startup runs them, the LAN API lists them. */
    macros: () => import('../shared/types').Macro[]
    /** The timers, in the library's order; their clocks are `timers`. */
    timers: () => import('../shared/types').AppTimer[]
    /** Saves a timer, new or edited, under a name no other has; its clock takes the change up as `timers.refresh` says. */
    saveTimer: (timer: import('../shared/types').AppTimer) => import('../shared/types').AppTimer
    /** The collections the Macros tab lists them in: the LAN API names each macro's. */
    macroCollections: () => import('../shared/types').MacroCollection[]
    /** Every message, in the library's order: the LAN API and the phone page list them. */
    messages: () => import('../shared/types').Message[]
    /** The theme a message is shown in: its own, else the first there is. */
    messageThemeFor: (message: import('../shared/types').Message) => import('../shared/types').MessageTheme | undefined
    /** Remembers the values last typed for a message's fill-ins. */
    rememberMessageValues: (id: string, values: Record<string, string>) => void
    saveSchedule: (
      schedule: import('../shared/types').Schedule
    ) => Promise<import('../shared/types').Schedule>
    /** Everything that can hold a media id, Recovery included: a used picture from a leftover one. */
    assetHolders: () => import('./services/media-use').AssetHolders
    /**
     * Whether every collection read cleanly from an items file on disk. When
     * not, a picture only a parked or missing file uses would look unused.
     */
    intact: () => boolean
    /**
     * Media the library's kept copies use: the one made before a restore,
     * which holds no media of its own, and a file set aside as unreadable.
     */
    usedInCopies: () => Promise<Set<import('../shared/types').Id>>
    /**
     * Media ids of items that have left Recovery for good since last asked;
     * the media store removes the internal ones nothing else uses.
     */
    takePurgedAssets: () => import('../shared/types').Id[]
  }
  bible?: {
    parse: (text: string) => import('../shared/types').VerseRef[]
    /** A reference a person typed: books may be abbreviated ("ez 3", "Songs 2"). */
    parseTyped: (text: string) => import('../shared/types').VerseRef[]
    /** The references in text a person wrote, in the app's language or the sermon's ("Jn 3:16", "Joh 3,16"). */
    parseWritten: (text: string) => import('../shared/types').VerseRef[]
    verses: (translation: string, ref: import('../shared/types').VerseRef) => import('../shared/types').Verse[]
    /** A reference as people read it: its book named as the translation (the default one) names it. */
    refShown?: (ref: import('../shared/types').VerseRef, translation?: string) => string
    /**
     * Whether the translation a request resolves to was bought under a
     * publisher's licence: served a passage at a time over the LAN, never
     * whole, and shown with its abbreviation on every output.
     */
    isLicensed: (translation: string) => boolean
    /**
     * The verse after this one in a translation, from memory only: undefined
     * while the translation is not read in (`warm` it, then ask again), null
     * when there is none — the end of the Bible, or not installed.
     */
    verseAfter?: (
      translation: string,
      at: { bookIndex: number; chapter: number; verse: number }
    ) => import('../shared/types').Verse | null | undefined
    /** Reads a translation into memory without blocking; false when it cannot be. */
    warm?: (translation: string) => Promise<boolean>
    search: (q: import('../shared/types').SearchQuery) => Promise<import('../shared/types').SearchResult[]>
    installed: () => import('../shared/types').BibleTranslation[]
    /** Semantic match used by paraphrase detection. */
    semantic: (
      text: string,
      translation: string,
      threshold: number,
      limit?: number
    ) => Promise<import('../shared/types').SearchResult[]>
    /**
     * Gets paraphrase detection's vector indexes ready: the version in use
     * first, then the other installed ones. Called when transcription starts,
     * not at launch — a church that only presents never needs them in memory.
     */
    warmParaphrase?: () => void
  }
  ai?: {
    complete: (
      req: import('../shared/types').AiCompletionRequest
    ) => Promise<import('../shared/types').AiCompletionResponse>
    /** Resolves the provider/model to use when the caller did not pick one. */
    defaults: () => { provider: import('../shared/types').AiProviderId; model: string }
    configured: () => boolean
    /** Whether the provider answered last time it was asked. */
    reach: () => import('../shared/types').AiReach
    /**
     * Builds slides from text with a template's full settings — its layouts
     * and its scripture rules — which the plain text splitter cannot do.
     */
    slidesFromText: (
      text: string,
      templateId: import('../shared/types').Id | null,
      hint?: string,
      /** A template as the editor has it, unsaved; used in place of the one the id names. */
      draft?: import('../shared/types').TextTemplate
    ) => Promise<import('../shared/types').Slide[]>
    /**
     * Reads an order of service that no parser could.
     *
     * Returns an empty list rather than throwing when there is no provider or
     * the provider fails: it sits behind an exact parser, and a failure here
     * is not the caller's failure.
     */
    scheduleFromText: (text: string) => Promise<import('../shared/types').Session[]>
    /**
     * Asks the provider's image model about one picture and returns its
     * answer as text (JSON when a schema is given). Throws when there is no
     * provider, or it has no model that can see.
     */
    see: (req: { system: string; prompt: string; jpegBase64: string; json?: Record<string, unknown>; maxTokens?: number }) => Promise<string>
  }
  media?: {
    /** One asset by id, internal ones included; undefined when it is not in the library. */
    get: (id: import('../shared/types').Id) => import('../shared/types').MediaAsset | undefined
    /**
     * An asset's thumbnail as bytes, for sending it somewhere an asset:// address
     * cannot be read (an AI model, a remote client); null when it has none.
     * `asset.thumb` itself is an address to show it from, not the picture.
     */
    thumbBytes: (id: import('../shared/types').Id) => Promise<{ mime: string; bytes: Buffer } | null>
    /**
     * The same importer the file picker uses: hashing, dedupe and thumbnails.
     * `internal` keeps what it adds out of every media list, for the pictures
     * an item's slides show; see media.ts's ImportOptions.
     */
    importPaths: (
      paths: string[],
      options?: { internal?: boolean }
    ) => Promise<import('../shared/types').MediaAsset[]>
    /** Creates or renames a shelf, so an importer can file what it brings in. */
    saveFolder: (folder: import('../shared/types').Folder) => import('../shared/types').Folder
    update: (
      id: import('../shared/types').Id,
      patch: Partial<import('../shared/types').MediaAsset>
    ) => import('../shared/types').MediaAsset | undefined
    flush: () => Promise<void>
    /** Keeps these out of every media list; for a document's PowerPoint pictures. */
    markInternal: (ids: Iterable<import('../shared/types').Id>) => number
    /** Deletes the internal pictures among `candidates` that nothing uses any more; says how many went. */
    sweepInternal: (candidates: Iterable<import('../shared/types').Id>) => Promise<number>
    /**
     * Whether files were added since this was last asked (or the media service
     * announced them itself): a library announcement then names 'media' too,
     * so the windows read an import's new slide pictures with its items.
     */
    takeGained?: () => boolean
    /**
     * A video's length in seconds: the library's, else read from its file's
     * header, for a clip whose preview has not been made; null when neither says.
     */
    lengthOf?: (id: import('../shared/types').Id) => Promise<number | null>
  }
  program?: {
    /**
     * `holdMs` takes it down again on its own; see `program:show`.
     *
     * False means a higher-ranked claim held the screen and nothing changed.
     * A caller that records what it showed has to read it: the director did
     * not, and believed itself to be following a choir through slides that a
     * scripture card was refusing one after another.
     *
     * `actions` runs a slide's actions with it: for whatever sends a slide
     * live, never for a repaint or a sync peer's mirror (see program.ts).
     */
    show: (
      content: import('../shared/types').ProgramContent,
      opts?: import('./services/program').ShowOptions
    ) => boolean
    /**
     * The slide and the media, leaving the props up.
     *
     * What the app clears by itself — a voice command, a request from the
     * room — goes through here, and nothing automatic takes a prop down.
     */
    clear: () => void
    /** Everything: slide, media and props. What Clear, F1 (Clear All), the LAN API and a sync peer mean. */
    clearAll: () => void
    /** The media layer beneath the slide: set it, or clear either half. */
    showMedia: (media: unknown) => void
    clearMedia: () => void
    clearSlide: () => void
    /** The props layer above the slide. */
    showProp: (prop: import('../shared/types').Prop) => void
    hideProp: (id: string) => void
    clearProps: () => void
    /** A saved prop that is up takes its new slide; one that is not up is left alone. */
    refreshProp: (prop: import('../shared/types').Prop) => void
    /** Replaces the whole layer, for a sync peer mirroring another desk; entries no screen can paint are dropped. */
    setProps: (props: unknown) => void
    /** The messages layer above the props, the same way round. */
    showMessage: (
      message: import('../shared/types').Message,
      theme: import('../shared/types').MessageTheme,
      values: Record<string, string>
    ) => void
    hideMessage: (id: string) => void
    clearMessages: () => void
    /** A saved message, or a saved theme's messages, that are up take the saved version. */
    refreshMessage: (
      message: import('../shared/types').Message,
      theme: import('../shared/types').MessageTheme
    ) => void
    setMessages: (messages: unknown) => void
    /**
     * Gives up the app's claim on the screen without clearing it.
     *
     * Used when the service moves to a new part of itself: whatever the last
     * part put up has no standing in this one, so the next thing shown — the
     * choir's first slide, say — must not be refused by a verse from the
     * sermon that has not timed out yet.
     */
    releaseHold: () => void
    /** The last show that went up, counted, and whether the operator asked for it (no rank) or the app did. */
    lastShow?: () => { seq: number; byOperator: boolean }
    state: () => import('../shared/types').ProgramState
    /** Cut the audience display to black without losing what is loaded. */
    blackout: (on: boolean) => void
    /** The stage message: shown with words, taken down with null. */
    setStageMessage: (text: string | null) => void
    /** Switches one stage screen to a layout, or every stage screen with a null output. */
    setStageLayout: (outputId: string | null, layoutId: string) => void
    /** Runs a macro, as a click on it does; says how many of its actions ran. */
    triggerMacro: (id: string) => number
    /** Does one action a slide or a macro can have, as a timer's action does; `by` names who asked in the log. */
    runAction: (action: import('../shared/types').SlideActionDraft, by: string) => number
  }
  timer?: {
    state: () => import('../shared/types').TimerState
    /**
     * Run a schedule item as a countdown to when it is meant to end.
     *
     * `timing.began` (epoch ms) is when the item really began, if not now: the
     * director recognises a part some seconds after the room began it, and an
     * item that began at twenty past nine and is picked up at twenty-five past
     * has ten minutes left, not fifteen. An item with a printed time ends at
     * its printed end whenever it is started (src/shared/session-times.ts).
     */
    startSession: (id: string, timing?: { began?: number }, options?: { screens?: boolean }) => void
    /** Puts up the slide the session just started triggers, for the director when the operator started it; false with none to fire. */
    fireHeldTrigger: (id: string) => boolean
    /**
     * The transport, for whatever names no timer (a shortcut, the phone page,
     * an older slide action): it drives the timer the current session is on,
     * else the Session timer, else the first there is. `next` starts the next
     * session; with `screens: false`, without its trigger slide or clear, as
     * `startSession` does.
     */
    start: () => void
    pause: () => void
    reset: () => void
    next: (options?: { screens?: boolean }) => void
    /** That timer's settings and the schedule's switches, as `timer:set` takes them; the LAN API drives the timer through this. */
    set: (patch: Partial<import('../shared/types').TimerState> & Record<string, unknown>) => import('../shared/types').TimerState
    /** A timer's clock moved: whoever shows the transport's timer hears of it. */
    clockMoved: () => void
    /** The time of the session on a timer has run out: what starts the next (auto play), or null when nothing does. */
    sessionOver: (sessionId: string) => (() => void) | null
    /** Whether the loaded schedule has this session. */
    hasSession: (id: string) => boolean
    /** The running schedule item's name, or null when nothing is running. */
    currentSessionName: () => string | null
    /** The order of service that is loaded, which is the one being run. */
    scheduleId: () => string | null
    /** The loaded one, with what the app wrote in it itself put in other words (starter-words.ts). */
    putInOtherWords?: (was: readonly import('../shared/types').Schedule[], is: readonly import('../shared/types').Schedule[]) => void
  }
  /** The timers' clocks (AppTimer). Start, pause and reset throw for a timer that has gone. */
  timers?: {
    /** Where every timer stands, in the library's order. */
    states: () => import('../shared/types').AppTimerState[]
    /** The same as other computers are told, with any another desk is running that this library does not have. */
    shared: () => import('../shared/types').SharedTimerState[]
    has: (id: string) => boolean
    /** The length and the time of day a timer's clock was last set to: an edit since then waits for Reset. */
    setTo: (id: string) => { duration: number; targetTime: string } | undefined
    start: (id: string) => void
    pause: (id: string) => void
    reset: (id: string) => void
    /** Puts a timer's settings on its clock now, running or not, where an edit to one that runs waits for Reset. */
    retime: (id: string) => void
    /**
     * Runs a session of the schedule on a timer: a countdown to the session's
     * end, or up from when it began. The timer it was on before is released.
     */
    runSession: (id: string, session: import('../shared/types').TimerSession, began?: number) => void
    /** Takes the session off whatever timer it is on, which goes back to its own setting. */
    releaseSession: (sessionId: string) => void
    /** The schedule is over: the timer its last session is on stops, a countdown at zero. */
    finishSession: (sessionId: string) => void
    /** The session was renamed: the name above the timer follows. */
    renameSession: (sessionId: string, name: string) => void
    /** The library's timers changed: takes up new ones, edits and deletions. */
    refresh: () => void
    /** Becomes the clocks another desk is running (sync). `origin` is that desk's device id. */
    adopt: (states: unknown, origin: string, follow?: boolean) => void
    /** Becomes the one clock a desk from before there were several is running, as the Session timer. */
    adoptOlder: (from: import('../shared/types').TimerState) => void
  }
  transcription?: {
    status: () => import('../shared/types').TranscriptionStatus
    currentSession: () => import('../shared/types').TranscriptSession | null
    /**
     * The requests heard from the room in the session open now, newest first,
     * as the renderer's rail lists them: for a window loaded again mid-service.
     */
    requests?: () => import('../shared/types').HeardRequest[]
    /** A stored session by id, the current one included; null when there is none. */
    session?: (id: string) => Promise<import('../shared/types').TranscriptSession | null>
    /**
     * Every line as it is heard, for anything that has to react in the room.
     *
     * The renderer gets the same lines as events, but a service that acts on
     * them cannot go through the renderer to do it: that adds a round trip to
     * every slide change and stops working the moment the operator window is
     * minimised. Returns an unsubscribe.
     */
    onLine: (listener: (line: import('../shared/types').TranscriptLine) => void) => () => void
  }
  director?: {
    state: () => import('../shared/types').DirectorState
    enabled: () => boolean
    /** Moves a running service to this item as the operator would; false when none is running. */
    goToSession: (sessionId: string) => boolean
    onLine: (line: import('../shared/types').TranscriptLine) => void
    onDetection: (detection: import('../shared/types').Detection) => void
    /** Whether the last window of audio was sung or spoken, from the voice gate. */
    onSound: (sound: import('./services/transcription/sound-shape').SoundReport) => void
    /** Heard words with the second (engine clock) each began; settled or a newer unsettled reading. */
    onWords?: (words: Array<[string, number]>, settled: boolean) => void
    /** The speaker embedding of the two seconds of sound from `atSeconds` (engine clock): who is at the microphone. */
    onVoice?: (atSeconds: number, embedding: Float32Array) => void
    /** What an AudioSet tagger heard in the same two seconds: the probabilities of sound-tags.ts TAG_LABELS. */
    onTags?: (atSeconds: number, probs: Float32Array) => void
  }
  account?: {
    state: () => import('../shared/entitlements').AccountState
    /** Advisory gate; the gateway re-checks before spending anything. */
    gate: (
      feature: import('../shared/entitlements').FeatureId,
      metered?: 'credits' | 'minutes'
    ) => import('../shared/entitlements').GateResult
    /** Records local consumption so quota holds while offline. */
    meter: (metered: 'credits' | 'minutes', amount: number) => void
    /** Whether an AI request may go to AutoSermon Cloud; advisory, like `gate`. */
    cloudGate: (feature?: import('../shared/entitlements').FeatureId) => import('../shared/entitlements').GateResult
    /** Takes the gateway's own count of AI credits used, after it metered a request. */
    syncCredits: (used: number) => void
    /** Bearer token for gateway calls, or null when signed out. */
    token: () => Promise<string | null>
    /** Base URL of the AutoSermon Cloud gateway. */
    gateway: () => string
    /**
     * Called when the gateway signs this computer out — revoked in the
     * workspace, or a session it will no longer refresh — but not when the
     * operator signs out here. Returns an unsubscribe.
     */
    onRevoked: (listener: () => void) => () => void
  }
  server?: {
    status: () => import('../shared/ipc').ServerStatus
    /** Push a payload to every connected web-display / remote client. */
    broadcast: (channel: string, payload: unknown) => void
    /**
     * Sends the browser display how it paints now, for a change it cannot see
     * coming: a theme or a look edited in the library. Nothing goes when
     * nothing changed for it.
     */
    refreshDisplay?: () => void
  }
}

export interface ServiceModule {
  name: string
  /** Called once at startup, in registration order. */
  register: (ctx: ServiceContext) => void | Promise<void>
  /** Called on app quit; release sockets, timers, child processes. */
  dispose?: () => void | Promise<void>
  /** How long quitting waits for `dispose`, when it needs longer than the usual few seconds. */
  disposeTimeoutMs?: number
  /** Called after every service has registered — safe place for cross-wiring. */
  ready?: () => void | Promise<void>
  /** The app is in another language: what this keeps ready for the windows is to be said again. */
  languageChanged?: () => void
}
