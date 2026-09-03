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
  /** Broadcast an event to every renderer (main window, projection, etc). */
  emit: (event: MainEvent) => void
  /** Convenience for user-facing notices. */
  toast: (level: 'info' | 'success' | 'warn' | 'error', message: string) => void
  /** Current settings; always fresh. */
  settings: () => Settings
  /** Persist a settings patch and broadcast the change. */
  patchSettings: (patch: unknown) => Promise<Settings>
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
    getTheme: (id: string) => import('../shared/types').Theme | undefined
    getTemplate: (id: string) => import('../shared/types').TextTemplate | undefined
    getLayout: (id: string) => import('../shared/types').DisplayLayout | undefined
    getSchedule: (id: string) => import('../shared/types').Schedule | undefined
  }
  bible?: {
    parse: (text: string) => import('../shared/types').VerseRef[]
    verses: (translation: string, ref: import('../shared/types').VerseRef) => import('../shared/types').Verse[]
    search: (q: import('../shared/types').SearchQuery) => Promise<import('../shared/types').SearchResult[]>
    installed: () => import('../shared/types').BibleTranslation[]
    /** Semantic match used by paraphrase detection. */
    semantic: (
      text: string,
      translation: string,
      threshold: number,
      limit?: number
    ) => Promise<import('../shared/types').SearchResult[]>
  }
  ai?: {
    complete: (
      req: import('../shared/types').AiCompletionRequest
    ) => Promise<import('../shared/types').AiCompletionResponse>
    /** Resolves the provider/model to use when the caller did not pick one. */
    defaults: () => { provider: import('../shared/types').AiProviderId; model: string }
    configured: () => boolean
  }
  program?: {
    show: (content: import('../shared/types').ProgramContent) => void
    clear: () => void
    state: () => import('../shared/types').ProgramState
    /** Cut the audience display to black without losing what is loaded. */
    blackout: (on: boolean) => void
  }
  timer?: {
    state: () => import('../shared/types').TimerState
    startSession: (id: string) => void
  }
  transcription?: {
    status: () => import('../shared/types').TranscriptionStatus
    currentSession: () => import('../shared/types').TranscriptSession | null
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
    /** Bearer token for gateway calls, or null when signed out. */
    token: () => Promise<string | null>
    /** Base URL of the AutoSermon Cloud gateway. */
    gateway: () => string
  }
  server?: {
    status: () => import('../shared/ipc').ServerStatus
    /** Push a payload to every connected web-display / remote client. */
    broadcast: (channel: string, payload: unknown) => void
  }
}

export interface ServiceModule {
  name: string
  /** Called once at startup, in registration order. */
  register: (ctx: ServiceContext) => void | Promise<void>
  /** Called on app quit; release sockets, timers, child processes. */
  dispose?: () => void | Promise<void>
  /** Called after every service has registered — safe place for cross-wiring. */
  ready?: () => void | Promise<void>
}
