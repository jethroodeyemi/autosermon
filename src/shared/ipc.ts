/**
 * The complete main <-> renderer surface.
 *
 * `ApiSchema` is the single source of truth: the preload bridge builds
 * `window.autosermon` from these keys, and the main process registers one
 * `ipcMain.handle` per key. Adding a capability means adding a line here and
 * nothing else changes shape.
 */

import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiProviderId,
  AiProviderInfo,
  AiToolResult,
  AutoSermonDocKind,
  BibleBook,
  BibleTranslation,
  Detection,
  DisplayInfo,
  DisplayLayout,
  Folder,
  Id,
  MainEvent,
  MediaAsset,
  Playlist,
  ProgramContent,
  Schedule,
  SearchQuery,
  SearchResult,
  ServiceItem,
  Session,
  Settings,
  Slide,
  TextTemplate,
  Theme,
  TimerMode,
  TranscriptSession,
  TranscriptionMode,
  Verse,
  VerseRef
} from './types'

export interface OpenDialogResult {
  canceled: boolean
  paths: string[]
}

export interface SaveDialogResult {
  canceled: boolean
  path: string | null
}

export interface ImportResult {
  ok: boolean
  kind?: AutoSermonDocKind
  /** Ids of everything created by the import. */
  created: { items: Id[]; playlists: Id[]; themes: Id[]; templates: Id[]; schedules: Id[] }
  error?: string
}

export interface ServerStatus {
  running: boolean
  port: number
  url: string | null
  displayUrl: string | null
  remoteUrl: string | null
  apiUrl: string | null
  addresses: string[]
}

/** What the in-app sign-in form should show next. */
export interface FormStep {
  /** 'done' means signed in; the form just closes. */
  step: 'done' | 'code' | 'password'
  /** Masked address Clerk says it emailed, when it told us. */
  sentTo?: string | null
  /** Which factor the code answers, so the reply goes to the right place. */
  factor?: 'first' | 'second'
}

export interface PermissionState {
  microphone: 'granted' | 'denied' | 'unknown' | 'restricted'
  camera: 'granted' | 'denied' | 'unknown' | 'restricted'
  network: 'granted' | 'denied' | 'unknown'
}

export interface DeviceInfo {
  id: string
  label: string
  kind: 'audioinput' | 'audiooutput' | 'videoinput'
}

export interface LibrarySnapshot {
  items: ServiceItem[]
  playlists: Playlist[]
  folders: Folder[]
  themes: Theme[]
  templates: TextTemplate[]
  schedules: Schedule[]
  layouts: DisplayLayout[]
  media: MediaAsset[]
  deleted: Array<{ id: Id; kind: string; name: string; deletedAt: number; slides: number }>
}

/**
 * Every entry is `(...args) => Promise<result>`. Keys use `domain:action`.
 */
export interface ApiSchema {
  /* ----- app ----- */
  'app:info': () => Promise<{ version: string; platform: string; arch: string; paths: Record<string, string> }>
  'app:quit': () => Promise<void>
  'app:relaunch': () => Promise<void>
  'app:openExternal': (url: string) => Promise<void>
  'app:showItemInFolder': (path: string) => Promise<void>
  'app:openPath': (path: string) => Promise<void>
  'app:checkUpdates': () => Promise<void>
  /** Downloads a found update without installing it, so the operator picks the restart. */
  'app:downloadUpdate': () => Promise<void>
  'app:installUpdate': () => Promise<void>

  /* ----- account ----- */
  'account:state': () => Promise<import('./entitlements').AccountState>
  /** Begins the device-code sign-in and returns what to show the operator. */
  'account:signIn': () => Promise<{ url: string; code: string; expiresIn: number }>
  /**
   * The in-app sign-in form.
   *
   * `account:signIn` above is the browser device-code flow, which suits a
   * shared media-desk machine. These drive Clerk directly so an operator on
   * their own laptop can just type their email. Creating an account is not
   * here on purpose: Clerk requires a browser bot-check for that.
   */
  /**
   * Starts a Stripe checkout for a paid plan and returns its url.
   *
   * The app opens that url in the operator's browser: a desktop app must never
   * be on the path of a card. The plan only becomes real when Stripe's webhook
   * says so, which this app then learns from its own next sync.
   */
  'account:checkout': (plan: string) => Promise<{ url: string }>
  /** The Stripe customer portal, for changing or cancelling an existing plan. */
  'account:billingPortal': () => Promise<{ url: string }>
  'account:formAvailable': () => Promise<boolean>
  'account:formSignIn': (email: string, password: string) => Promise<FormStep>
  'account:formSendCode': (factor: 'first' | 'second') => Promise<FormStep>
  'account:formSubmitCode': (code: string, factor: 'first' | 'second') => Promise<FormStep>
  'account:formBeginReset': (email: string) => Promise<FormStep>
  'account:formSubmitReset': (code: string, password: string) => Promise<FormStep>
  /** Abandons a sign-in that is still polling. */
  'account:cancelSignIn': () => Promise<void>
  'account:signOut': () => Promise<import('./entitlements').AccountState>
  /** Re-reads entitlements from the gateway; returns the local state on failure. */
  'account:refresh': () => Promise<import('./entitlements').AccountState>
  /** Opens the workspace in a browser, on the billing page when asked. */
  'account:openWorkspace': (page?: 'overview' | 'billing' | 'download') => Promise<void>

  /* ----- window ----- */
  'window:minimize': () => Promise<void>
  'window:maximize': () => Promise<void>
  'window:close': () => Promise<void>
  'window:isMaximized': () => Promise<boolean>

  /* ----- settings ----- */
  'settings:get': () => Promise<Settings>
  'settings:patch': (patch: DeepPartial<Settings>) => Promise<Settings>
  'settings:reset': () => Promise<Settings>
  'settings:setSecret': (provider: AiProviderId, key: string) => Promise<void>
  'settings:clearSecret': (provider: AiProviderId) => Promise<void>
  'settings:export': () => Promise<SaveDialogResult>
  /** Imports from `path`, or opens a picker when none is given. */
  'settings:import': (path?: string) => Promise<{ ok: boolean; error?: string }>

  /* ----- library ----- */
  'library:snapshot': () => Promise<LibrarySnapshot>
  'library:saveItem': (item: ServiceItem) => Promise<ServiceItem>
  'library:deleteItem': (id: Id) => Promise<void>
  'library:restoreItem': (id: Id) => Promise<void>
  'library:purgeDeleted': (id?: Id) => Promise<void>
  'library:duplicateItem': (id: Id) => Promise<ServiceItem>
  'library:savePlaylist': (playlist: Playlist) => Promise<Playlist>
  'library:deletePlaylist': (id: Id) => Promise<void>
  'library:saveFolder': (folder: Folder) => Promise<Folder>
  'library:deleteFolder': (id: Id) => Promise<void>
  'library:saveTheme': (theme: Theme) => Promise<Theme>
  'library:deleteTheme': (id: Id) => Promise<void>
  'library:saveTemplate': (template: TextTemplate) => Promise<TextTemplate>
  'library:deleteTemplate': (id: Id) => Promise<void>
  'library:saveSchedule': (schedule: Schedule) => Promise<Schedule>
  'library:deleteSchedule': (id: Id) => Promise<void>
  'library:saveLayout': (layout: DisplayLayout) => Promise<DisplayLayout>
  'library:deleteLayout': (id: Id) => Promise<void>
  'library:search': (q: string) => Promise<
    Array<{ id: Id; kind: string; title: string; sub: string; color: string; slideIndex?: number }>
  >

  /* ----- documents / file formats ----- */
  'doc:export': (kind: AutoSermonDocKind, ids: Id[]) => Promise<SaveDialogResult>
  'doc:import': (paths?: string[]) => Promise<ImportResult>
  'doc:exportSlideImages': (itemId: Id) => Promise<SaveDialogResult>
  'doc:importText': (text: string, templateId: Id | null) => Promise<{ slides: Slide[] }>
  'doc:openDialog': (filters: Array<{ name: string; extensions: string[] }>, multi?: boolean) => Promise<OpenDialogResult>
  'doc:readTextFile': (path: string) => Promise<string>
  'doc:backup': () => Promise<SaveDialogResult>
  /** Restores from `path`, or opens a picker when none is given. */
  'doc:restore': (path?: string) => Promise<ImportResult>

  /* ----- media ----- */
  'media:list': () => Promise<MediaAsset[]>
  'media:import': (paths?: string[]) => Promise<MediaAsset[]>
  'media:delete': (id: Id) => Promise<void>
  'media:url': (id: Id) => Promise<string>
  'media:reveal': (id: Id) => Promise<void>

  /* ----- bible ----- */
  'bible:translations': () => Promise<BibleTranslation[]>
  'bible:catalog': (sourceUrl?: string) => Promise<BibleTranslation[]>
  'bible:install': (id: string) => Promise<BibleTranslation>
  'bible:uninstall': (id: string) => Promise<void>
  'bible:importFile': (paths?: string[]) => Promise<BibleTranslation[]>
  'bible:books': (translation: string) => Promise<BibleBook[]>
  'bible:chapter': (translation: string, book: string, chapter: number) => Promise<Verse[]>
  'bible:verses': (translation: string, ref: VerseRef) => Promise<Verse[]>
  'bible:parseRef': (text: string) => Promise<VerseRef[]>
  'bible:search': (q: SearchQuery) => Promise<SearchResult[]>
  'bible:compare': (ref: string, translations: string[]) => Promise<Record<string, Verse[]>>
  'bible:buildIndex': (translation: string) => Promise<{ ok: boolean; vectors: number }>

  /* ----- transcription ----- */
  'transcribe:start': (mode?: TranscriptionMode) => Promise<void>
  'transcribe:stop': () => Promise<void>
  /** Text or PCM pushed up from the renderer, for drivers that capture there. */
  'transcribe:pushAudio': (chunk: ArrayBuffer, final: boolean) => Promise<void>
  'transcribe:pushText': (text: string, final: boolean) => Promise<void>
  'transcribe:newSession': () => Promise<TranscriptSession>
  'transcribe:sessions': () => Promise<Array<{ id: Id; title: string; startedAt: number; lines: number }>>
  'transcribe:session': (id: Id) => Promise<TranscriptSession | null>
  'transcribe:deleteSession': (id: Id) => Promise<void>
  'transcribe:exportSession': (id: Id, format: 'txt' | 'srt' | 'json') => Promise<SaveDialogResult>
  'transcribe:detect': (text: string) => Promise<Detection[]>
  'transcribe:devices': () => Promise<DeviceInfo[]>
  'transcribe:localModels': () => Promise<Array<{ id: string; name: string; size: number; installed: boolean }>>
  'transcribe:installLocalModel': (id: string) => Promise<{ ok: boolean; error?: string }>

  /* ----- program output ----- */
  'program:show': (content: ProgramContent) => Promise<void>
  'program:clear': () => Promise<void>
  'program:setLive': (live: boolean) => Promise<void>
  'program:blackout': (on: boolean) => Promise<void>
  'program:setDisplay': (displayId: number | null) => Promise<void>
  'program:displays': () => Promise<DisplayInfo[]>
  'program:state': () => Promise<import('./types').ProgramState>
  'program:snapshot': () => Promise<string>

  /* ----- timer ----- */
  /**
   * Applies a timer patch and returns the resulting state, so the caller can
   * see what actually took effect (a target time is normalised, a duration is
   * clamped). The behaviour flags have no key of their own and ride here.
   */
  'timer:set': (
    patch: Partial<{
      mode: TimerMode
      duration: number
      targetTime: string
      hidden: boolean
      autoPlay: boolean
      allowOverrun: boolean
      useDurations: boolean
      triggerOnce: boolean
    }>
  ) => Promise<import('./types').TimerState>
  'timer:start': () => Promise<void>
  'timer:pause': () => Promise<void>
  'timer:reset': () => Promise<void>
  'timer:hide': (hidden: boolean) => Promise<void>
  'timer:startSession': (sessionId: Id) => Promise<void>
  'timer:next': () => Promise<void>
  'timer:setSchedule': (schedule: Schedule) => Promise<void>
  'timer:resetTriggers': () => Promise<void>
  'timer:state': () => Promise<import('./types').TimerState>
  'timer:sessionFromPlaylist': (playlistId: Id) => Promise<Session[]>

  /* ----- recorder ----- */
  'recorder:start': (what: 'video' | 'audio' | 'both') => Promise<void>
  'recorder:stop': (what: 'video' | 'audio' | 'both') => Promise<void>
  'recorder:pause': (what: 'video' | 'audio') => Promise<void>
  /** Renderer streams encoded chunks captured with MediaRecorder. */
  'recorder:writeChunk': (what: 'video' | 'audio', chunk: ArrayBuffer) => Promise<void>
  'recorder:status': () => Promise<import('./types').RecorderStatus>
  'recorder:openFolder': () => Promise<void>
  'recorder:devices': () => Promise<DeviceInfo[]>

  /* ----- ai ----- */
  'ai:providers': () => Promise<AiProviderInfo[]>
  'ai:models': (provider: AiProviderId) => Promise<AiProviderInfo>
  'ai:complete': (req: AiCompletionRequest) => Promise<AiCompletionResponse>
  'ai:cancel': (signalId: string) => Promise<void>
  'ai:assistant': (
    prompt: string,
    context: Record<string, unknown>,
    conversationId: string
  ) => Promise<{ text: string; actions: Array<{ name: string; args: Record<string, unknown> }> }>
  'ai:assistantResult': (conversationId: string, results: AiToolResult[]) => Promise<{ text: string; actions: Array<{ name: string; args: Record<string, unknown> }> }>
  'ai:slidesFromText': (text: string, templateId: Id | null, hint?: string) => Promise<Slide[]>
  'ai:proofread': (text: string) => Promise<{ text: string; changes: string[] }>
  'ai:scheduleFromImage': (path: string) => Promise<Session[]>
  'ai:testProvider': (provider: AiProviderId) => Promise<{ ok: boolean; error?: string; models: number }>

  /* ----- network server ----- */
  'server:start': () => Promise<ServerStatus>
  'server:stop': () => Promise<ServerStatus>
  'server:status': () => Promise<ServerStatus>
  'server:scan': () => Promise<Array<{ name: string; url: string }>>

  /* ----- system ----- */
  'system:permissions': () => Promise<PermissionState>
  'system:requestPermission': (what: 'microphone' | 'camera') => Promise<PermissionState>
  'system:disk': () => Promise<{ free: number; total: number }>
  'system:midiDevices': () => Promise<DeviceInfo[]>
  'system:midiTest': () => Promise<{ ok: boolean; error?: string }>
  'system:clipboardWrite': (text: string) => Promise<void>
  'system:clipboardRead': () => Promise<string>
}

export type ApiKey = keyof ApiSchema

/** The shape exposed on `window.autosermon`. */
export type AutoSermonApi = {
  [K in ApiKey]: ApiSchema[K]
} & {
  /** Subscribe to main-process events; returns an unsubscribe function. */
  on: (handler: (event: MainEvent) => void) => () => void
}

export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

/** Channel used for every request; the key travels in the payload. */
export const IPC_INVOKE = 'autosermon:invoke'
/** Channel used for main -> renderer pushes. */
export const IPC_EVENT = 'autosermon:event'

/** Enumerated so the preload can build the bridge without importing main code. */
export const API_KEYS: ApiKey[] = [
  'app:info', 'app:quit', 'app:relaunch', 'app:openExternal', 'app:showItemInFolder', 'app:openPath',
  'app:checkUpdates', 'app:downloadUpdate', 'app:installUpdate',
  'account:state', 'account:signIn', 'account:cancelSignIn', 'account:signOut', 'account:refresh',
  'account:checkout', 'account:billingPortal',
  'account:formAvailable', 'account:formSignIn', 'account:formSendCode', 'account:formSubmitCode',
  'account:formBeginReset', 'account:formSubmitReset',
  'account:openWorkspace',
  'window:minimize', 'window:maximize', 'window:close', 'window:isMaximized',
  'settings:get', 'settings:patch', 'settings:reset', 'settings:setSecret', 'settings:clearSecret',
  'settings:export', 'settings:import',
  'library:snapshot', 'library:saveItem', 'library:deleteItem', 'library:restoreItem', 'library:purgeDeleted',
  'library:duplicateItem', 'library:savePlaylist', 'library:deletePlaylist', 'library:saveFolder',
  'library:deleteFolder', 'library:saveTheme', 'library:deleteTheme', 'library:saveTemplate',
  'library:deleteTemplate', 'library:saveSchedule', 'library:deleteSchedule', 'library:saveLayout',
  'library:deleteLayout', 'library:search',
  'doc:export', 'doc:import', 'doc:exportSlideImages', 'doc:importText', 'doc:openDialog', 'doc:readTextFile',
  'doc:backup', 'doc:restore',
  'media:list', 'media:import', 'media:delete', 'media:url', 'media:reveal',
  'bible:translations', 'bible:catalog', 'bible:install', 'bible:uninstall', 'bible:importFile', 'bible:books',
  'bible:chapter', 'bible:verses', 'bible:parseRef', 'bible:search', 'bible:compare', 'bible:buildIndex',
  'transcribe:start', 'transcribe:stop', 'transcribe:pushAudio', 'transcribe:pushText', 'transcribe:newSession',
  'transcribe:sessions', 'transcribe:session', 'transcribe:deleteSession', 'transcribe:exportSession',
  'transcribe:detect', 'transcribe:devices', 'transcribe:localModels', 'transcribe:installLocalModel',
  'program:show', 'program:clear', 'program:setLive', 'program:blackout', 'program:setDisplay',
  'program:displays', 'program:state', 'program:snapshot',
  'timer:set', 'timer:start', 'timer:pause', 'timer:reset', 'timer:hide', 'timer:startSession', 'timer:next',
  'timer:setSchedule', 'timer:resetTriggers', 'timer:state', 'timer:sessionFromPlaylist',
  'recorder:start', 'recorder:stop', 'recorder:pause', 'recorder:writeChunk', 'recorder:status',
  'recorder:openFolder', 'recorder:devices',
  'ai:providers', 'ai:models', 'ai:complete', 'ai:cancel', 'ai:assistant', 'ai:assistantResult',
  'ai:slidesFromText', 'ai:proofread', 'ai:scheduleFromImage', 'ai:testProvider',
  'server:start', 'server:stop', 'server:status', 'server:scan',
  'system:permissions', 'system:requestPermission', 'system:disk', 'system:midiDevices', 'system:midiTest',
  'system:clipboardWrite', 'system:clipboardRead'
]
