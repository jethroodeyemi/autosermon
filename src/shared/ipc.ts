/**
 * The complete main <-> renderer surface.
 *
 * `ApiSchema` is the single source of truth: the preload bridge builds
 * `window.autosermon` from these keys, and the main process registers one
 * `ipcMain.handle` per key. Adding a capability means adding a line here and
 * nothing else changes shape.
 */

import type { AppMenuItem, EditCommand } from './chrome'
import type {
  EditorDraftRecord,
  MediaTransport,
  AiCompletionRequest,
  AiCompletionResponse,
  AiProviderId,
  AiProviderInfo,
  AiReach,
  Background,
  AiToolResult,
  AssistantAttachment,
  AssistantReply,
  AutoSermonDocKind,
  BibleBook,
  BibleBuyResult,
  BibleTranslation,
  Detection,
  DisplayInfo,
  Folder,
  Id,
  LibraryCollection,
  MainEvent,
  MediaAsset,
  MediaDeletion,
  MediaUses,
  UnusedMedia,
  Message,
  MessageTheme,
  Playlist,
  ProgramContent,
  Prop,
  Schedule,
  SearchQuery,
  SearchResult,
  ServiceItem,
  Session,
  Settings,
  Slide,
  StageLayout,
  TextTemplate,
  Theme,
  ThemeCategory,
  TranscriptSession,
  TranscriptionMode,
  Verse,
  VerseRef
, TranscriptExportFormat } from './types'

export interface OpenDialogResult {
  canceled: boolean
  paths: string[]
}

export interface SaveDialogResult {
  canceled: boolean
  path: string | null
}

/** See `app:resume`. */
export interface WindowResume {
  /**
   * The operator window has started before in this run of the app. Its
   * switches are then the main process's to give back, not a fresh window's.
   */
  again: boolean
  /** The transcript being heard, with the cards and notes it raised; null when none is open. */
  session: TranscriptSession | null
  /** The requests heard from the room in it, newest first. */
  requests: import('./types').HeardRequest[]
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
  /** While stopped: why the last start failed, as the operator was told; absent otherwise. */
  startError?: string
  port: number
  url: string | null
  displayUrl: string | null
  remoteUrl: string | null
  /**
   * The media uploader page, which is NOT the transport remote.
   *
   * Settings and the media modal both showed `remoteUrl` as the "upload
   * page", so a volunteer handed the link landed on blackout and
   * slide-advance buttons with no upload form — and on a page the media PIN
   * does not gate.
   */
  mediaUrl: string | null
  apiUrl: string | null
  addresses: string[]
  /**
   * Whether the other AutoSermons are actually following.
   *
   * `SyncManager` has always known this and nothing ever asked it, so the
   * settings page listed peer addresses with no way to tell a working link
   * from a typo — the one thing an operator needs to check before a service.
   */
  sync: {
    mode: 'off' | 'master' | 'slave' | 'peer'
    /** `entry` is the address as typed in settings; `url` is what it resolved to. */
    peers: Array<{ url: string; entry: string; connected: boolean; refused?: boolean }>
  }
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

/** Still or motion, the two kinds of stock media the shelf offers. */
export type StockKind = 'image' | 'video'

/**
 * One result from the stock shelf.
 *
 * `thumb` is a data URI rather than a URL: the renderer's CSP allows no
 * outbound https at all, and loosening it so a picture grid can reach the open
 * internet is not a trade worth making.
 */
export interface StockResult {
  /** The source's own identifier, passed back to save it. */
  id: string
  title: string
  kind: StockKind
  thumb?: string
  width?: number
  height?: number
  bytes?: number
  /** Seconds, motion only. */
  duration?: number
  author: string
  licence: string
  /** The page this came from, so an operator can check it themselves. */
  pageUrl: string
}

/**
 * What a media tile is drawn from, made once in the main process: a video's
 * poster frame and length, or a thumbnail for a picture that had none. A field
 * left out could not be made.
 */
export interface MediaPreview {
  id: string
  thumb?: string
  /** Seconds, video only. */
  duration?: number
}

/** Where Local mode's speech engine is, and where it came from. */
export interface LocalEngineInfo {
  /** What the engine is actually running on, from its own greeting. */
  backend: 'cuda' | 'vulkan' | 'metal' | 'cpu'
  path: string | null
  /**
   * Where it came from. `installed` means AutoSermon downloaded it; `bundled`
   * means the build shipped with one. Telling a downloaded engine that it was
   * shipped would take away the operator's ability to reason about what is on
   * their machine.
   */
  source: 'chosen' | 'env' | 'installed' | 'bundled' | null
  /** The operator named a file that is no longer readable. */
  missingChosen: boolean
  /**
   * Whether a resident `whisper-server` sits beside the command line tool.
   *
   * With one, a window costs about a quarter of what it does when the model is
   * loaded afresh every time, and words can appear while somebody is still
   * speaking. An engine installed before AutoSermon started keeping it has
   * only the command line tool, and still works — slower.
   */
  resident: boolean
}

export interface LibrarySnapshot {
  items: ServiceItem[]
  playlists: Playlist[]
  folders: Folder[]
  themes: Theme[]
  templates: TextTemplate[]
  schedules: Schedule[]
  /** The categories themes are filed in, in the order the menus list them. */
  themeCategories: ThemeCategory[]
  media: MediaAsset[]
  /** Shelves in the media dock. */
  mediaFolders: Folder[]
  /** Props: what sits above the slides. */
  props: Prop[]
  /** Messages, and the themes they are shown in. */
  messages: Message[]
  messageThemes: MessageTheme[]
  /** What stage screens show. */
  stageLayouts: StageLayout[]
  /** Macros, and the collections they are in. */
  macros: import('./types').Macro[]
  macroCollections: import('./types').MacroCollection[]
  /** The timers; their clocks are `timers:states`. */
  timers: import('./types').AppTimer[]
  /** Folders of playlists. */
  playlistFolders: import('./types').PlaylistFolder[]
  /**
   * Recovery: deleted items, and deleted playlists, schedules and folders
   * (`kind` 'playlist' / 'schedule' / 'folder', with `count` items or sessions).
   */
  deleted: Array<{ id: Id; kind: string; name: string; deletedAt: number; slides: number; count?: number }>
}

/**
 * Some of the library, after a change that named what it touched
 * (`library:changed` with `collections`).
 *
 * The whole snapshot is tens of megabytes for a church with a few thousand
 * songs, and every window used to fetch all of it for a renamed message or a
 * moved picture. Items come as the ones that changed plus the order of all of
 * them, so a window keeps the item objects it already holds for the rest.
 */
export interface LibraryParts extends Partial<LibrarySnapshot> {
  /** Every item id, in the library's order; with `changedItems` instead of `items`. */
  itemOrder?: Id[]
  /** The items named as changed that still exist. One in `itemOrder` that is not here is unchanged. */
  changedItems?: ServiceItem[]
}

/** What an audience window paints with, and nothing else: not the songs' slides. */
export interface LibraryLooks {
  /** Slide themes, and the ones verses and AI notes are set in: the same kind of theme. */
  themes: Theme[]
  stageLayouts: StageLayout[]
  /** id → name, for a stage screen's item name. */
  itemNames: Record<Id, string>
}

/* ------------------------------------------------- ProPresenter import */

/** One library folder in a ProPresenter workspace. */
export interface ProPresenterLibraryScan {
  name: string
  presentations: number
}

/**
 * One media folder, counted twice on purpose.
 *
 * `files`/`bytes` is everything under it; `media`/`mediaBytes` is the subset
 * AutoSermon can actually show. The church's Media folder is 3,534 files and
 * 19,399,703,893 bytes, so the number that decides whether somebody clicks
 * import has to be on screen before they do.
 */
export interface ProPresenterMediaScan {
  name: string
  files: number
  bytes: number
  media: number
  mediaBytes: number
}

export interface ProPresenterPlaylistScan {
  name: string
  items: number
}

/**
 * What a folder turned out to hold.
 *
 * `ok` false with a `reason` is the answer for a folder that is not a
 * ProPresenter workspace — including the two wrong folders people pick, which
 * are named in the reason rather than being reported as an empty workspace.
 */
export interface ProPresenterScan {
  path: string
  ok: boolean
  reason: string | null
  libraries: ProPresenterLibraryScan[]
  mediaFolders: ProPresenterMediaScan[]
  playlists: ProPresenterPlaylistScan[]
}

/** What to bring in. Names match `ProPresenterScan`; anything unnamed is left. */
export interface ProPresenterSelection {
  libraries: string[]
  mediaFolders: string[]
  playlists: boolean
}

export interface ProPresenterSyncResult {
  ok: boolean
  /** The caller pressed stop; what had been imported by then is kept. */
  cancelled: boolean
  /** Why nothing happened, when nothing did. */
  reason: string | null
  itemsCreated: number
  itemsUpdated: number
  /** Already in the library, same words: not written. */
  itemsUnchanged: number
  /**
   * What was read, not what was written.
   *
   * `slides`, `lines`, `emptyItems` and `unreadable` describe the workspace as
   * it stands, so a second sync of the church's library still reports its
   * 34,599 slides and 35 empty songs while reporting nothing created or
   * updated. Which of those were actually written is the created/updated count
   * above it.
   */
  slides: number
  lines: number
  /**
   * Items that came out with no slides at all — a song whose words are inside
   * an imported picture. They are created rather than skipped so they show in
   * the library as needing attention instead of quietly not being there.
   */
  emptyItems: number
  /** Files that did not read as a presentation. */
  unreadable: number
  foldersCreated: number
  mediaImported: number
  mediaBytes: number
  /** Already in the media library, by name and size. */
  mediaSkipped: number
  /** Pictures a non-song presentation names that are not in the workspace. */
  mediaMissing: number
  playlistsCreated: number
  playlistsUpdated: number
  playlistsUnchanged: number
  /** Playlist entries whose presentation was not among the imported ones. */
  playlistItemsMissing: number
  elapsedMs: number
}

/**
 * Every entry is `(...args) => Promise<result>`. Keys use `domain:action`.
 */
export interface ApiSchema {
  /* ----- app ----- */
  'app:info': () => Promise<{
    version: string
    platform: string
    arch: string
    /** Installed from the Microsoft Store, which updates it. */
    store: boolean
    paths: Record<string, string>
  }>
  'app:quit': () => Promise<void>
  /** An editor says whether it holds edits not yet saved: closing the window, or Exit, asks the renderer first. */
  'app:setUnsaved': (on: boolean) => Promise<void>
  /** An editor's unsaved draft, written as it changes so a crash does not lose it. */
  'editor:keepDraft': (draft: EditorDraftRecord) => Promise<void>
  /** Takes a draft away: it was saved, or discarded. */
  'editor:dropDraft': (key: string) => Promise<void>
  /** The drafts kept, newest first. */
  'editor:drafts': () => Promise<EditorDraftRecord[]>
  /**
   * What the operator window takes up when its page loads: the service as the
   * main process holds it, for a window loaded again after a crash or Reload.
   */
  'app:resume': () => Promise<WindowResume>
  'app:relaunch': () => Promise<void>
  'app:openExternal': (url: string) => Promise<void>
  'app:showItemInFolder': (path: string) => Promise<void>
  'app:openPath': (path: string) => Promise<void>
  /** The application menu, for the title bar that draws it on Windows and Linux (TitleBar.tsx). */
  'app:menu': () => Promise<AppMenuItem[]>
  /** Runs the menu entry at `path`, exactly as choosing it from the system menu would. */
  'app:menuClick': (path: number[]) => Promise<void>
  /** An Edit command on the field that has the focus: the window's own undo, cut, paste and the rest. */
  'app:edit': (command: EditCommand) => Promise<void>
  'app:checkUpdates': () => Promise<void>
  /** Downloads a found update without installing it, so the operator picks the restart. */
  'app:downloadUpdate': () => Promise<void>
  'app:installUpdate': () => Promise<void>
  /** An error a window caught, for the error report (services/error-report.ts); kept only as its scrubbed message and code locations. */
  'app:reportError': (report: { where: 'operator' | 'output' | 'stream'; message: string; stack?: string }) => Promise<void>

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
  /**
   * Renames this computer: in settings, and in the workspace's device list
   * when signed in. `synced` is false when the workspace could not be told.
   */
  'account:renameDevice': (name: string) => Promise<{ name: string; synced: boolean }>

  /* ----- window ----- */
  'window:minimize': () => Promise<void>
  'window:maximize': () => Promise<void>
  'window:close': () => Promise<void>
  'window:isMaximized': () => Promise<boolean>
  /** Whether the operator window is in full screen, where a Mac hides its window buttons. */
  'window:isFullScreen': () => Promise<boolean>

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
  /** The named collections; for items, only `itemIds` and the order when they are given. */
  'library:parts': (collections: LibraryCollection[], itemIds?: Id[] | null) => Promise<LibraryParts>
  /**
   * Themes, stage layouts and item names: what an output window needs.
   * `names` false sends no item names (an audience window shows none); a list
   * sends only those items' names. Left out, every item's name comes.
   */
  'library:looks': (opts?: { names?: boolean | Id[] }) => Promise<LibraryLooks>
  'library:saveItem': (item: ServiceItem) => Promise<ServiceItem>
  /** Several items in one save and one announcement; resolves with them as stored, in the order sent. */
  'library:saveItems': (items: ServiceItem[]) => Promise<ServiceItem[]>
  'library:deleteItem': (id: Id) => Promise<void>
  'library:restoreItem': (id: Id) => Promise<void>
  'library:purgeDeleted': (id?: Id) => Promise<void>
  'library:duplicateItem': (id: Id) => Promise<ServiceItem>
  /** A folder's copy beside it, with copies of everything in it: the folders made, the copy first, and the presentations. */
  'library:duplicateFolder': (id: Id) => Promise<{ folders: Folder[]; items: Id[] }>
  'library:savePlaylist': (playlist: Playlist) => Promise<Playlist>
  'library:deletePlaylist': (id: Id) => Promise<void>
  'library:saveFolder': (folder: Folder) => Promise<Folder>
  'library:deleteFolder': (id: Id) => Promise<void>
  'library:savePlaylistFolder': (folder: import('./types').PlaylistFolder) => Promise<import('./types').PlaylistFolder>
  /** A playlist folder's copy beside it, with copies of the folders and playlists in it: the folders made, the copy first, and the playlists. */
  'library:duplicatePlaylistFolder': (id: Id) => Promise<{ folders: import('./types').PlaylistFolder[]; playlists: Id[] }>
  /** A playlist folder and the folders in it go; the playlists in them go to Recovery, each its own entry. */
  'library:deletePlaylistFolder': (id: Id) => Promise<void>
  /** Where playlists and playlist folders now sit, after a drag: each one's folder and place in it. */
  'library:arrangePlaylists': (places: import('./types').PlaylistPlace[]) => Promise<void>
  'library:saveTheme': (theme: Theme) => Promise<Theme>
  'library:deleteTheme': (id: Id) => Promise<void>
  'library:saveTemplate': (template: TextTemplate) => Promise<TextTemplate>
  'library:deleteTemplate': (id: Id) => Promise<void>
  'library:saveSchedule': (schedule: Schedule) => Promise<Schedule>
  'library:deleteSchedule': (id: Id) => Promise<void>
  /** Makes or renames a category themes are filed in (Settings › Themes). */
  'library:saveThemeCategory': (category: ThemeCategory) => Promise<ThemeCategory>
  /** Deletes a category; its themes go back to where they started (System, or My themes). System and My themes stay. */
  'library:deleteThemeCategory': (id: Id) => Promise<void>
  /* Stage layouts: what a stage screen shows. */
  'library:saveStageLayout': (layout: StageLayout) => Promise<StageLayout>
  /** Deletes a layout of the church's own; a shipped one is refused. Stage screens on it take the first. */
  'library:deleteStageLayout': (id: Id) => Promise<void>
  /** A copy of the church's own, named "… copy". */
  'library:duplicateStageLayout': (id: Id) => Promise<StageLayout>
  /* Macros, stored with the library. */
  /** Saves a macro. A new one goes into `collectionId`, or the first collection. */
  'macros:save': (macro: import('./types').Macro, collectionId?: Id) => Promise<import('./types').Macro>
  /** Deletes a macro, out of every collection. A slide or macro that ran it skips it, as it skips a deleted prop. */
  'macros:delete': (id: Id) => Promise<void>
  /**
   * Every collection at once, as the window has changed them (new, renamed,
   * deleted, a macro added or moved, a new order). Returned as kept: never
   * none, every macro in at least one (shared/macros.ts).
   */
  'macros:saveCollections': (collections: import('./types').MacroCollection[]) => Promise<import('./types').MacroCollection[]>
  /* Props, stored with the library. */
  'props:list': () => Promise<Prop[]>
  /** Saves a prop; one that is on the screens shows the saved version there. */
  'props:save': (prop: Prop) => Promise<Prop>
  /** Deletes a prop, taking it off the screens first. */
  'props:delete': (id: Id) => Promise<void>
  /* Messages and message themes, stored with the library. */
  /** Saves a message; one that is up shows the saved words there. */
  'messages:save': (message: Message) => Promise<Message>
  /** Deletes a message, taking it off the screens first. */
  'messages:delete': (id: Id) => Promise<void>
  /** Saves a message theme; messages up in it take the new look. */
  'messages:saveTheme': (theme: MessageTheme) => Promise<MessageTheme>
  'messages:deleteTheme': (id: Id) => Promise<void>
  'library:search': (q: string) => Promise<
    Array<{ id: Id; kind: string; title: string; sub: string; color: string; slideIndex?: number; scheduleId?: Id; match?: string }>
  >

  /* ----- documents / file formats ----- */
  'doc:export': (kind: AutoSermonDocKind, ids: Id[]) => Promise<SaveDialogResult>
  /**
   * A whole service from the documents a church sends before it.
   *
   * Reads the run sheet and the choir's song sheets together, so each service
   * comes out as a schedule and a playlist whose items are in the order they
   * will be needed. Importing the same files one at a time gives a schedule
   * pointing at nothing and a pile of unfiled songs.
   */
  'service:import': (
    paths?: string[],
    options?: { linesPerSlide?: number }
  ) => Promise<{ ok: boolean; created: ImportResult['created']; warnings: string[] }>
  /**
   * `folderId` is where the items it makes go; left out, or gone since, they
   * are filed by what they are. `powerPoint` is how a PowerPoint file comes
   * in; left out, as the last one did.
   */
  'doc:import': (
    paths?: string[],
    into?: { folderId?: Id; powerPoint?: import('./import-files').PowerPointImport }
  ) => Promise<ImportResult>
  /** Whether PowerPoint is on this computer, to draw a deck's slides as it shows them. */
  'doc:hasPowerPoint': () => Promise<boolean>
  /** Whether what these text files hold is mostly lyrics, for the folder the import window offers. */
  'doc:textIsLyrics': (paths: string[]) => Promise<boolean>
  'doc:exportSlideImages': (itemId: Id) => Promise<SaveDialogResult>
  /**
   * `draft` is a template as the editor has it, unsaved, used in place of the
   * one `templateId` names; `warning` says why a template could not be followed.
   * With no template, `linesPerSlide` cuts each block into slides of that many
   * lines (1-12); left out, a slide is a whole blank-line separated block.
   */
  'doc:importText': (
    text: string,
    templateId: Id | null,
    draft?: TextTemplate | null,
    options?: { linesPerSlide?: number }
  ) => Promise<{ slides: Slide[]; warning?: string }>
  /** `true` for several files; `{ directory: true }` for a folder picker. */
  'doc:openDialog': (
    filters: Array<{ name: string; extensions: string[] }>,
    multi?: boolean | { multi?: boolean; directory?: boolean }
  ) => Promise<OpenDialogResult>
  'doc:readTextFile': (path: string) => Promise<string>
  /**
   * `media: false` leaves the media files out: a file of a few megabytes, for
   * a computer that already has them. It still lists them, so a restore can
   * name any that are missing.
   */
  'doc:backup': (options?: { media?: boolean }) => Promise<SaveDialogResult>
  /** Restores from `path`, or opens a picker when none is given. */
  'doc:restore': (path?: string) => Promise<ImportResult>

  /* ----- ProPresenter import ----- */
  /** What is in a workspace folder, without opening a presentation. */
  'propresenter:scan': (path: string) => Promise<ProPresenterScan>
  /** Folder picker plus a scan of whatever came back; null if cancelled. */
  'propresenter:pickWorkspace': () => Promise<ProPresenterScan | null>
  /**
   * Imports the chosen libraries, media folders and playlists.
   *
   * Reports progress as `propresenter:progress` while it runs. Safe to run
   * again: a presentation already imported and unchanged is not written.
   */
  'propresenter:sync': (
    path: string,
    selection: ProPresenterSelection
  ) => Promise<ProPresenterSyncResult>
  /** Stops the running import; what it has already imported stays. */
  'propresenter:cancelSync': () => Promise<void>

  /* ----- media ----- */
  /** The media a person browses: internal pictures (an imported presentation's slides) are left out. */
  'media:list': () => Promise<MediaAsset[]>
  /** Every asset's URL by id, internal ones included: what a slide is painted from. */
  'media:urls': () => Promise<Record<Id, string>>
  /**
   * Files into the media library: the ones named, or those picked in a file
   * dialog. `forSlides`: added for a slide, a deck or a theme rather than to
   * the media dock, so they are kept internal (MediaAsset.internal) and never
   * listed there; a file already in the dock stays in it.
   */
  'media:import': (paths?: string[], options?: { forSlides?: boolean }) => Promise<MediaAsset[]>
  /** What uses these files, by name: what Delete says before it asks how. */
  'media:uses': (ids: Id[]) => Promise<MediaUses>
  /**
   * One file, or a selection, out of the media library in one write: the cue
   * alone or the file too (MediaDeletion). Resolves with the files the
   * Recycle Bin would not take, which are left as they were. Throws when some
   * are on the screens or playing; the rest have gone by then.
   */
  'media:delete': (id: Id | Id[], how: MediaDeletion) => Promise<{ refused: Id[] }>
  /** The files nothing uses and no list shows: what Clean Up Media offers to remove. */
  'media:unused': () => Promise<UnusedMedia>
  /**
   * Moves unused files to the Recycle Bin, together in one folder; or deletes
   * them for good. Each is asked about again first, so one that has come to be
   * used since is left alone. `refused` when the bin would not take them.
   */
  'media:cleanUp': (ids: Id[], permanently?: boolean) => Promise<{ files: number; bytes: number; refused: boolean }>
  'media:url': (id: Id) => Promise<string>
  /** Renames an asset or moves it to another shelf. */
  'media:update': (id: Id, patch: Partial<MediaAsset>) => Promise<MediaAsset | null>
  /** Files a selection onto one shelf; null is Unfiled. */
  'media:move': (ids: Id[], folderId: Id | null) => Promise<void>
  /**
   * Writes the manual order of one shelf, in the order given, filing each
   * file onto `folderId`. Absent keeps every file on its own shelf: the order
   * of All media.
   */
  'media:reorder': (ids: Id[], folderId?: Id | null) => Promise<void>
  /** Creates or renames a media shelf. */
  'media:saveFolder': (folder: Folder) => Promise<Folder>
  /** Removes a shelf; what was on it moves up rather than vanishing. */
  'media:deleteFolder': (id: Id) => Promise<void>
  /**
   * Posters and lengths for the tiles on screen, made once and kept with the
   * file; see main/services/media-previews.ts. Answers when they are made.
   */
  'media:previews': (ids: Id[]) => Promise<MediaPreview[]>
  /** Searches the stock library. Throws with a readable reason when offline. */
  'stock:search': (kind: StockKind, query: string) => Promise<StockResult[]>
  /** Downloads one result into the church's own media library. */
  'stock:save': (
    result: StockResult,
    folderId: string | null
  ) => Promise<{ ok: boolean; id?: Id; error?: string }>
  'media:reveal': (id: Id) => Promise<void>

  /* ----- bible ----- */
  'bible:translations': () => Promise<BibleTranslation[]>
  'bible:catalog': (sourceUrl?: string) => Promise<BibleTranslation[]>
  'bible:install': (id: string) => Promise<BibleTranslation>
  /**
   * Opens Stripe Checkout for a licensed translation in the operator's
   * browser. `signIn` when this computer needs an account first; the
   * purchase itself shows up in the next `bible:catalog`.
   */
  'bible:buy': (id: string) => Promise<BibleBuyResult>
  'bible:uninstall': (id: string) => Promise<void>
  'bible:importFile': (paths?: string[]) => Promise<BibleTranslation[]>
  'bible:books': (translation: string) => Promise<BibleBook[]>
  'bible:chapter': (translation: string, book: string, chapter: number) => Promise<Verse[]>
  'bible:verses': (translation: string, ref: VerseRef) => Promise<Verse[]>
  'bible:parseRef': (text: string) => Promise<VerseRef[]>
  'bible:search': (q: SearchQuery) => Promise<SearchResult[]>
  'bible:compare': (ref: string, translations: string[]) => Promise<Record<string, Verse[]>>
  'bible:buildIndex': (translation: string) => Promise<{ ok: boolean; vectors: number }>
  /** Writes the detected-verses text the Bible screen built to a file the operator chooses. */
  'bible:exportDetections': (text: string) => Promise<SaveDialogResult>

  /* ----- transcription ----- */
  'transcribe:start': (mode?: TranscriptionMode) => Promise<void>
  'transcribe:stop': () => Promise<void>
  /** Text or PCM pushed up from the renderer, for drivers that capture there. */
  'transcribe:pushAudio': (chunk: ArrayBuffer, final: boolean) => Promise<void>
  'transcribe:pushText': (text: string, final: boolean) => Promise<void>
  /** Put back what a request from the room replaced, while it is undoable. */
  'transcribe:requestUndo': (id: Id) => Promise<boolean>
  /** Carry out a request the app only offered. */
  'transcribe:requestAccept': (id: Id) => Promise<boolean>
  'transcribe:newSession': () => Promise<TranscriptSession>
  'transcribe:sessions': () => Promise<Array<{ id: Id; title: string; startedAt: number; lines: number }>>
  'transcribe:session': (id: Id) => Promise<TranscriptSession | null>
  /** `live`: this was the session being transcribed into, which a fresh one now replaces. */
  'transcribe:deleteSession': (id: Id) => Promise<{ live: boolean }>
  'transcribe:exportSession': (id: Id, format: TranscriptExportFormat) => Promise<SaveDialogResult>
  'transcribe:detect': (text: string) => Promise<Detection[]>
  'transcribe:devices': () => Promise<DeviceInfo[]>
  'transcribe:localModels': () => Promise<
    Array<{
      id: string
      name: string
      /** What it is good at, fixed: 'fast', 'accurate', 'fast, accurate', 'fastest'. */
      tag: string
      size: number
      installed: boolean
      /** Whether this computer should use it, which is a different question. */
      recommended: boolean
      /** The model Local mode runs; a language NVIDIA's pair cannot hear puts a Whisper model here. */
      active: boolean
      /** Installed and not in use, so Remove is offered. */
      removable: boolean
      /** This computer has fewer processor threads than the model needs to keep up. */
      needsFasterComputer?: boolean
    }>
  >
  /** Deletes an installed model's files. Refused for the model in use. */
  'transcribe:removeLocalModel': (id: string) => Promise<{ ok: boolean; error?: string }>
  /** Connects to a Remote address exactly as Remote mode will. */
  'transcribe:testRemote': (url: string) => Promise<{ ok: boolean; ms?: number; error?: string }>
  /**
   * The whisper.cpp program Local mode would run, and where it came from.
   *
   * AutoSermon downloads the models but does not ship the engine, so this is
   * the half of Local mode the operator has to supply.
   */
  'transcribe:localEngine': () => Promise<LocalEngineInfo>
  /**
   * What graphics hardware this computer has, and whether an accelerated
   * engine is worth downloading for it.
   *
   * A guess until an engine has actually run: ggml loads its backends
   * dynamically and says nothing when one fails, so a machine that looks
   * capable may still be transcribing on its cores.
   */
  'transcribe:gpu': () => Promise<{
    vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'none'
    name: string | null
    driver: number | null
    accelerable: boolean
    reason: string
  }>
  /** Opens a file picker for a whisper.cpp program and remembers the choice. */
  'transcribe:chooseLocalEngine': () => Promise<LocalEngineInfo & { error?: string }>
  /** Forgets the chosen engine, falling back to whatever the build provides. */
  'transcribe:clearLocalEngine': () => Promise<LocalEngineInfo>
  /** Downloads a whisper.cpp build for this platform, where one is published. */
  'transcribe:installLocalEngine': (opts?: { replace?: boolean }) => Promise<{ ok: boolean; error?: string }>
  /** Whether this platform has a published build to download at all. */
  'transcribe:engineInstallable': () => Promise<boolean>
  'transcribe:installLocalModel': (id: string) => Promise<{ ok: boolean; error?: string }>
  /** The status as main holds it, with any automatic model install, for a window that opened after the last event. */
  'transcribe:status': () => Promise<import('./types').TranscriptionStatus>
  /** Installs the model Local mode will run, the way a new install does by itself (Retry). */
  'transcribe:setupModel': () => Promise<void>
  /**
   * Times a model over one window of audio on this computer.
   *
   * The picker offers Medium as "most accurate" with nothing to say whether
   * this machine can run it live, and one that cannot drops most of the audio
   * — which reads as a bad model rather than a slow one.
   */
  'transcribe:benchmarkModel': (
    id: string
  ) => Promise<{ ok: boolean; ms?: number; seconds?: number; ratio?: number; error?: string }>

  /* ----- program output ----- */
  /**
   * Put something on the screens.
   *
   * `holdMs` is for content the app chose by itself — a verse it heard, a
   * prayer point it wrote, a song slide it followed — which comes down again
   * after that long unless something replaces it first. Anything an operator
   * put up passes nothing and stays until they say otherwise.
   *
   * `rank` says what it is, so that scripture cannot be pushed off the screen
   * by a point written half a sentence later. Only another verse, an
   * operator, or the hold running out takes a verse down.
   *
   * `heardAt` is when the words that raised it were heard, for something the
   * app put up from the room; the program measures its trip to the screens
   * from there and reports it as `shownLagMs`.
   *
   * A slide sent this way is sent live, so its actions run with it; `actions:
   * false` shows it without them.
   */
  'program:show': (
    content: ProgramContent,
    opts?: { holdMs?: number; rank?: 'verse' | 'slide' | 'note'; heardAt?: number; settled?: boolean; actions?: boolean }
  ) => Promise<void>
  'program:clear': () => Promise<void>
  /** Puts a video input (Settings → Inputs) on the video input layer, beneath the media. */
  'program:showVideoInput': (inputId: Id) => Promise<void>
  'program:clearVideoInput': () => Promise<void>
  /** Plays an audio file on the audio layer; `queue` is what plays after it, in order (it among them). */
  'program:playAudio': (assetId: Id, queue?: Id[]) => Promise<void>
  'program:audioTransport': (command: import('./types').AudioTransport) => Promise<void>
  'program:clearAudio': () => Promise<void>
  /**
   * The scripture on screen, in another installed version, keeping when it
   * went up and when it comes down. False when nothing changed.
   */
  'program:retranslate': (translation: string) => Promise<boolean>
  /** Puts a background on the media layer, or clears it when given null. */
  'program:showMedia': (media: Background | null) => Promise<void>
  /** Takes the media layer down, leaving whatever slide is up. */
  'program:clearMedia': () => Promise<void>
  /** Plays, pauses, seeks, loops or sets the sound of the video on the media layer, on every screen. */
  'program:mediaTransport': (command: MediaTransport) => Promise<void>
  /** Takes the slide down, leaving the media layer up. */
  'program:clearSlide': () => Promise<void>
  /**
   * The props layer, above the slide.
   *
   * By id: the main process reads the prop from the library, so what goes on
   * the screens is what is saved. Showing one that is up leaves it where it is.
   */
  'program:showProp': (id: Id) => Promise<void>
  'program:hideProp': (id: Id) => Promise<void>
  /** Shows the prop, or hides it if it is up; resolves to whether it is up now. */
  'program:toggleProp': (id: Id) => Promise<boolean>
  /** Takes every prop down, leaving the slide and the media. */
  'program:clearProps': () => Promise<void>
  /**
   * Runs a macro's actions, in its order, as one change to the screens.
   * Resolves to how many ran: one whose prop, input or file has gone is
   * skipped. Rejects when there is no such macro.
   */
  'program:triggerMacro': (id: Id) => Promise<number>
  /**
   * The macros marked Trigger on Startup, run once per launch: the operator
   * window asks once it is up, so a recording one of them starts has a window
   * to record in. Later calls run nothing. Resolves to how many ran.
   */
  'program:runStartupMacros': () => Promise<number>
  /**
   * The messages layer, above the props.
   *
   * By id, with the values typed for its fill-ins; the main process reads the
   * message and its theme from the library, remembers the values on the
   * message, and dismisses it on its own when it has a time limit.
   */
  'program:showMessage': (id: Id, values?: Record<string, string>) => Promise<void>
  'program:hideMessage': (id: Id) => Promise<void>
  /** Shows the message, or hides it if it is up; resolves to whether it is up now. */
  'program:toggleMessage': (id: Id, values?: Record<string, string>) => Promise<boolean>
  'program:clearMessages': () => Promise<void>
  /** The audience screens on or off: the header's Audience button. */
  'program:setLive': (live: boolean) => Promise<void>
  /** The stage screens on or off: the header's Stage button. */
  'program:setStageLive': (on: boolean) => Promise<void>
  'program:blackout': (on: boolean) => Promise<void>
  /** The stage message on every stage screen; null takes it down. */
  'program:stageMessage': (text: string | null) => Promise<void>
  /** Switches a stage screen to a layout; a null output switches every stage screen. */
  'program:stageLayout': (outputId: Id | null, layoutId: Id) => Promise<void>
  'program:setDisplay': (displayId: number | null) => Promise<void>
  /**
   * Managing the audience surfaces.
   *
   * A church may drive a main projector, a stage display and a foyer screen at
   * once. Content is decided once; each output decides how to paint it, so
   * these only ever change appearance and placement.
   */
  'program:outputs': () => Promise<import('./types').Output[]>
  'program:addOutput': (
    name: string,
    displayId: number | null,
    options?: {
      windowed?: boolean
      id?: string
      /** A placeholder's size. */
      size?: import('./types').SlideCanvas
      /** The part of the monitor it uses; absent, the first one free. */
      target?: import('./types').ScreenTarget | null
    }
  ) => Promise<import('./types').Output>
  'program:removeOutput': (id: string) => Promise<void>
  'program:updateOutput': (
    id: string,
    patch: Partial<import('./types').Output>
  ) => Promise<import('./types').Output>
  /** Creates or repairs the stage / back / livestream / audience rig in one go. */
  'program:setupScreens': () => Promise<import('./types').Output[]>
  'program:displays': () => Promise<DisplayInfo[]>
  /** Each monitor shows its number, colour and name for a few seconds; resolves to how many did. */
  'program:identifyScreens': () => Promise<number>
  'program:state': () => Promise<import('./types').ProgramState>
  'program:snapshot': () => Promise<string>
  /** The saved looks and the one the screens are in; made from the screens the first time. */
  'program:looks': () => Promise<{ looks: import('./types').Look[]; liveLookId: Id }>
  /** Every audience screen into a saved look. */
  'program:applyLook': (id: Id) => Promise<{ looks: import('./types').Look[]; liveLookId: Id }>
  /** A look added or replaced; the live one saved goes onto the screens at once. */
  'program:saveLook': (look: import('./types').Look) => Promise<import('./types').Look>
  /** A new look made from the screens as they are now. */
  'program:newLook': (name?: string) => Promise<import('./types').Look>
  /** A look thrown away; the last one cannot be, and the live one gives way to the first left. */
  'program:removeLook': (id: Id) => Promise<import('./types').Look[]>

  /* ------------------------------------------------- autonomous direction */

  'director:state': () => Promise<import('./types').DirectorState>
  /** Hands the service over to the app; throws when no order of service is loaded. */
  'director:start': () => Promise<import('./types').DirectorState>
  'director:stop': () => Promise<import('./types').DirectorState>
  /** The Auto live switch: off, a running service puts nothing up and takes nothing down by itself. */
  'director:autoLive': (on: boolean) => Promise<void>
  /** Chooses the order of service and the playlist to run. */
  'director:use': (
    scheduleId: string | null,
    playlistId: string | null
  ) => Promise<import('./types').DirectorState>
  /** The operator overriding where in the service the app thinks it is. */
  'director:goToSegment': (index: number) => Promise<import('./types').DirectorState>
  /** Hands a service the operator moved by hand back to the clock and the room. */
  'director:resume': () => Promise<import('./types').DirectorState>

  /* ----- timers ----- */
  /**
   * Saves a timer, new or edited. No two share a name (a second Welcome is
   * Welcome 2), and a renamed one is renamed in the messages that show it.
   */
  'timers:save': (timer: import('./types').AppTimer) => Promise<import('./types').AppTimer>
  /** Slides, messages, sessions and actions that name it are left; it reads as gone in them. */
  'timers:delete': (id: Id) => Promise<void>
  /** Where every timer stands; `timers:state` events follow. */
  'timers:states': () => Promise<import('./types').AppTimerState[]>
  'timers:start': (id: Id) => Promise<void>
  'timers:pause': (id: Id) => Promise<void>
  'timers:reset': (id: Id) => Promise<void>

  /* ----- the schedule, and the timer it is on ----- */
  /**
   * Sets the schedule's switches, and the timer a control that names none
   * drives (TimerState). Returns the resulting state, so the caller can see
   * what actually took effect (a target time is normalised, a duration is
   * clamped). Only mode, duration or targetTime set that timer's clock again.
   */
  'timer:set': (
    patch: Partial<{
      mode: import('./types').AppTimerMode
      duration: number
      targetTime: string
      autoPlay: boolean
      allowOverrun: boolean
      useDurations: boolean
      triggerOnce: boolean
      overrunPolicy: import('./types').OverrunPolicy
    }>
  ) => Promise<import('./types').TimerState>
  'timer:start': () => Promise<void>
  'timer:pause': () => Promise<void>
  'timer:reset': () => Promise<void>
  'timer:startSession': (sessionId: Id) => Promise<void>
  'timer:next': () => Promise<void>
  'timer:setSchedule': (schedule: Schedule) => Promise<void>
  'timer:resetTriggers': () => Promise<void>
  'timer:state': () => Promise<import('./types').TimerState>
  /**
   * The schedule another AutoSermon computer has loaded, fetched by the main
   * process (the renderer may only connect to this computer). `error` is the
   * sentence to show; both null means that computer has none loaded.
   */
  'timer:scheduleFromPeer': (
    url: string,
    name?: string
  ) => Promise<{ schedule: Schedule | null; error: string | null }>

  /* ----- recorder ----- */
  /**
   * Records the switcher's program (the Live page): this computer to a file,
   * with an audio-only one beside it when that is on, or an ATEM to its own
   * disk, as Settings → Live says.
   */
  'recorder:start': () => Promise<import('./types').RecorderStatus>
  'recorder:stop': () => Promise<import('./types').RecorderStatus>
  /** Pauses the recording, or carries on with one that is paused. */
  'recorder:pause': () => Promise<import('./types').RecorderStatus>
  /** From the stream window: a piece of take `take`, in order. */
  'recorder:writeChunk': (take: number, what: 'video' | 'audio', chunk: ArrayBuffer) => Promise<void>
  'recorder:status': () => Promise<import('./types').RecorderStatus>
  'recorder:openFolder': () => Promise<void>

  /* Stream (services/stream): this computer's switcher and encoder, or an ATEM's. */
  /** The stream as it is now. */
  'stream:state': () => Promise<import('./types').StreamState>
  /** Keeps the stream key, encrypted. It is never sent back to a window. */
  'stream:setKey': (key: string) => Promise<void>
  'stream:clearKey': () => Promise<void>
  /** Starts sending, from this computer or the ATEM as the settings say; the encoder is downloaded first if needed. */
  'stream:start': () => Promise<import('./types').StreamState>
  'stream:stop': () => Promise<import('./types').StreamState>
  /** Downloads the encoder now, rather than at the first stream. */
  'stream:installEncoder': () => Promise<import('./types').StreamState>
  /** Puts a source on Preview, on whichever switcher is in use. */
  'stream:preview': (source: import('./types').StreamSourceKey) => Promise<void>
  /** Cuts a source straight to air. */
  'stream:program': (source: import('./types').StreamSourceKey) => Promise<void>
  /** Preview to air: at once, or with the transition. */
  'stream:cut': () => Promise<void>
  'stream:transition': () => Promise<void>
  /** Takes what automatic switching suggests. */
  'stream:take': () => Promise<void>
  /** One press on the switcher's panel, this computer's or an ATEM's (shared/switcher.ts). */
  'stream:command': (command: import('./switcher').SwitcherCommand) => Promise<void>
  'stream:setAutoMode': (mode: import('./types').AutoSwitchSettings['mode']) => Promise<void>
  /** The screen plugged into the ATEM for its graphics: whether a look fills it edge to edge now, and where its cameras are, as shares of it; `still` when what filled it goes on filling it. */
  'stream:graphicsCover': (outputId: string, covered: boolean, cameras?: import('./types').Rect[], still?: boolean) => Promise<void>
  /** For the stream window: the person detector's runtime and model, downloaded the first time. */
  'stream:visionFiles': () => Promise<{ loader: string; wasm: ArrayBuffer; model: ArrayBuffer }>
  /** The video inputs this window shows now, under a name it gives itself: Auto framing follows only inputs shown somewhere. */
  'inputs:showing': (surface: string, inputIds: Id[]) => Promise<void>
  /** The video inputs shown in any window now. */
  'inputs:inUse': () => Promise<Id[]>
  /** Where Auto framing aims each input it follows, from the operator window, passed to every window. */
  'inputs:framing': (frames: Record<Id, import('./types').FrameTarget | null>) => Promise<void>
  /** The Live page is open (or not): its cameras, meters and suggestions need the stream window running. */
  'stream:watch': (open: boolean) => Promise<void>
  /** From the stream window: a piece of the recording for this run. */
  'stream:engineChunk': (generation: number, chunk: ArrayBuffer) => Promise<void>
  /** From the stream window: the devices it opened, and whether it is recording. */
  'stream:engineStatus': (status: import('./types').StreamEngineStatus) => Promise<void>
  /** From the stream window: people and movement on each source. */
  'stream:engineSignals': (signals: Record<string, { people: number | null; motion: number }>) => Promise<void>
  /** From the stream window: a still of every source together, labelled, for the online vision model. */
  'stream:engineFrame': (frame: { image: string; tiles: Array<{ source: string; label: string }> }) => Promise<void>
  /** From the stream window: the audio mixer's meters. Answers whether the Live page is open to show them. */
  'stream:engineLevels': (levels: import('./switcher').SwitcherLevels) => Promise<boolean>
  /** Connects to an ATEM switcher (the saved address when none is given). */
  'atem:connect': (address?: string) => Promise<import('./switcher').SwitcherView>
  'atem:disconnect': () => Promise<import('./switcher').SwitcherView>

  /* ----- ai ----- */
  /** `fresh` asks every connected provider for its models again, past the five-minute cache. */
  'ai:providers': (fresh?: boolean) => Promise<AiProviderInfo[]>
  'ai:models': (provider: AiProviderId) => Promise<AiProviderInfo>
  'ai:complete': (req: AiCompletionRequest) => Promise<AiCompletionResponse>
  'ai:cancel': (signalId: string) => Promise<void>
  /** Whether the AI provider answered last time it was asked. */
  'ai:reach': () => Promise<AiReach>
  'ai:assistant': (prompt: string, context: Record<string, unknown>, conversationId: string) => Promise<AssistantReply>
  /** What the window did with the calls the last reply handed it; the assistant carries on from there. */
  'ai:assistantResult': (conversationId: string, results: AiToolResult[]) => Promise<AssistantReply>
  /** The operator's answer to a confirmation card: the held actions run, or the assistant is told no. */
  'ai:assistantConfirm': (conversationId: string, confirmationId: string, accepted: boolean) => Promise<AssistantReply>
  /**
   * Files given to the assistant: media is imported into the media library the
   * way the media window imports it; documents and presentations are kept for
   * an import the operator asks for. Returns what the drawer shows for each.
   */
  'ai:assistantAttach': (conversationId: string, paths: string[]) => Promise<AssistantAttachment[]>
  /** Stops the assistant's work in this conversation: the request in flight, and any step after it. */
  'ai:assistantStop': (conversationId: string) => Promise<void>
  'ai:slidesFromText': (text: string, templateId: Id | null, hint?: string) => Promise<Slide[]>
  /** Pro: a recap deck built from the service's own points and verses. */
  'ai:recapSlides': (sessionId?: Id) => Promise<Slide[]>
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
  /**
   * Where a dropped file lives on disk.
   *
   * Synchronous and local, not an IPC call. Electron removed `File.path`, so
   * this is how a drag from the desktop reaches an importer that works in
   * paths — and the media importer does, because it copies the original file
   * rather than re-encoding whatever the renderer happened to read. Returns
   * '' for anything with no path.
   */
  pathForFile: (file: File) => string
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
  'app:info', 'app:quit', 'app:setUnsaved', 'editor:keepDraft', 'editor:dropDraft', 'editor:drafts', 'app:resume', 'app:relaunch', 'app:openExternal', 'app:showItemInFolder', 'app:openPath', 'app:menu', 'app:menuClick', 'app:edit',
  'app:checkUpdates', 'app:downloadUpdate', 'app:installUpdate', 'app:reportError',
  'account:state', 'account:signIn', 'account:cancelSignIn', 'account:signOut', 'account:refresh',
  'account:checkout', 'account:billingPortal',
  'account:formAvailable', 'account:formSignIn', 'account:formSendCode', 'account:formSubmitCode',
  'account:formBeginReset', 'account:formSubmitReset',
  'account:openWorkspace', 'account:renameDevice',
  'window:minimize', 'window:maximize', 'window:close', 'window:isMaximized', 'window:isFullScreen',
  'settings:get', 'settings:patch', 'settings:reset', 'settings:setSecret', 'settings:clearSecret',
  'settings:export', 'settings:import',
  'service:import',
  'library:snapshot', 'library:parts', 'library:looks', 'library:saveItem', 'library:saveItems', 'library:deleteItem', 'library:restoreItem', 'library:purgeDeleted',
  'library:duplicateItem', 'library:duplicateFolder', 'library:duplicatePlaylistFolder', 'library:savePlaylist', 'library:deletePlaylist', 'library:saveFolder',
  'library:deleteFolder', 'library:savePlaylistFolder', 'library:deletePlaylistFolder', 'library:arrangePlaylists', 'library:saveTheme', 'library:deleteTheme', 'library:saveTemplate',
  'library:deleteTemplate', 'library:saveSchedule', 'library:deleteSchedule', 'library:saveThemeCategory',
  'library:deleteThemeCategory', 'library:search',
  'library:saveStageLayout', 'library:deleteStageLayout', 'library:duplicateStageLayout',
  'macros:save', 'macros:delete', 'macros:saveCollections',
  'props:list', 'props:save', 'props:delete',
  'messages:save', 'messages:delete', 'messages:saveTheme', 'messages:deleteTheme',
  'doc:export', 'doc:import', 'doc:hasPowerPoint', 'doc:textIsLyrics', 'doc:exportSlideImages', 'doc:importText', 'doc:openDialog', 'doc:readTextFile',
  'doc:backup', 'doc:restore',
  'propresenter:scan', 'propresenter:pickWorkspace', 'propresenter:sync', 'propresenter:cancelSync',
  'media:list', 'media:urls', 'media:import', 'media:uses', 'media:delete', 'media:unused', 'media:cleanUp', 'media:url', 'media:reveal',
  'media:update', 'media:move', 'media:reorder', 'media:saveFolder', 'media:deleteFolder', 'media:previews',
  'stock:search', 'stock:save',
  'bible:translations', 'bible:catalog', 'bible:install', 'bible:uninstall', 'bible:importFile', 'bible:books',
  'bible:chapter', 'bible:verses', 'bible:parseRef', 'bible:search', 'bible:compare', 'bible:buildIndex',
  'bible:exportDetections',
  'bible:buy',
  'transcribe:start', 'transcribe:stop', 'transcribe:pushAudio', 'transcribe:pushText', 'transcribe:newSession',
  'transcribe:requestUndo', 'transcribe:requestAccept',
  'transcribe:sessions', 'transcribe:session', 'transcribe:deleteSession', 'transcribe:exportSession',
  'transcribe:detect', 'transcribe:devices', 'transcribe:localModels', 'transcribe:installLocalModel',
  'transcribe:benchmarkModel',
  'transcribe:localEngine', 'transcribe:gpu', 'transcribe:chooseLocalEngine', 'transcribe:clearLocalEngine',
  'transcribe:installLocalEngine', 'transcribe:engineInstallable',
  'transcribe:removeLocalModel', 'transcribe:testRemote', 'transcribe:status', 'transcribe:setupModel',
  'program:show', 'program:clear', 'program:showVideoInput', 'program:clearVideoInput', 'program:playAudio', 'program:audioTransport', 'program:clearAudio', 'program:retranslate', 'program:showMedia', 'program:clearMedia', 'program:mediaTransport', 'program:clearSlide', 'program:setLive', 'program:setStageLive', 'program:blackout', 'program:setDisplay',
  'program:stageMessage', 'program:stageLayout',
  'program:showProp', 'program:hideProp', 'program:toggleProp', 'program:clearProps', 'program:triggerMacro', 'program:runStartupMacros',
  'program:showMessage', 'program:hideMessage', 'program:toggleMessage', 'program:clearMessages',
  'program:outputs', 'program:addOutput', 'program:removeOutput', 'program:updateOutput', 'program:setupScreens',
  'program:displays', 'program:identifyScreens', 'program:state', 'program:snapshot',
  'program:looks', 'program:applyLook', 'program:saveLook', 'program:newLook', 'program:removeLook',
  'director:state', 'director:start', 'director:stop', 'director:autoLive', 'director:use', 'director:goToSegment', 'director:resume',
  'timers:save', 'timers:delete', 'timers:states', 'timers:start', 'timers:pause', 'timers:reset',
  'timer:set', 'timer:start', 'timer:pause', 'timer:reset', 'timer:startSession', 'timer:next',
  'timer:setSchedule', 'timer:resetTriggers', 'timer:state', 'timer:scheduleFromPeer',
  'recorder:start', 'recorder:stop', 'recorder:pause', 'recorder:writeChunk', 'recorder:status',
  'recorder:openFolder',
  'stream:state', 'stream:setKey', 'stream:clearKey', 'stream:start', 'stream:stop', 'stream:installEncoder',
  'stream:preview', 'stream:program', 'stream:cut', 'stream:transition', 'stream:take', 'stream:command',
  'stream:setAutoMode', 'stream:graphicsCover', 'stream:watch', 'stream:visionFiles', 'inputs:showing', 'inputs:inUse', 'inputs:framing', 'stream:engineChunk', 'stream:engineStatus', 'stream:engineSignals', 'stream:engineFrame', 'stream:engineLevels',
  'atem:connect', 'atem:disconnect',
  'ai:providers', 'ai:models', 'ai:complete', 'ai:cancel', 'ai:reach', 'ai:assistant', 'ai:assistantResult',
  'ai:assistantConfirm', 'ai:assistantAttach', 'ai:assistantStop',
  'ai:slidesFromText', 'ai:recapSlides', 'ai:proofread', 'ai:scheduleFromImage', 'ai:testProvider',
  'server:start', 'server:stop', 'server:status', 'server:scan',
  'system:permissions', 'system:requestPermission', 'system:disk',
  'system:clipboardWrite', 'system:clipboardRead'
]
