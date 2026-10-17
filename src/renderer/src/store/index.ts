/**
 * Application store.
 *
 * One Zustand store, organised into slices by domain. Screens read narrow
 * selectors; all mutation goes through the actions here so IPC round-trips and
 * optimistic UI stay in one place.
 */
import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { signedOutAccount, type AccountState } from '@shared/entitlements'
import { segmentSings, segmentSpeaks } from '@shared/types'
import { newSlideTheme, themeById, themeItemSlide, themeNewSlides } from '@/lib/theme'
import type {
  AiToolResult,
  AssistantAttachment,
  AssistantConfirm,
  AssistantLogEntry,
  AssistantReply,
  AiNote,
  AiProviderInfo,
  AiReach,
  Background,
  HeardRequest,
  Detection,
  DirectorState,
  DisplayInfo,
  DisplayLayout,
  Folder,
  Id,
  ItemKind,
  LibraryCollection,
  MainEvent,
  MediaAsset,
  Message,
  MessageTheme,
  Playlist,
  PlaylistFolder,
  PlaylistPlace,
  ProgramContent,
  ProgramState,
  Prop,
  ProPresenterProgress,
  RecorderStatus,
  StreamState,
  UpdateStatus,
  Schedule,
  SearchResult,
  SegmentKind,
  ServiceItem,
  Session,
  Settings,
  AutoLiveKind,
  Slide,
  StageLayout,
  TextTemplate,
  Theme,
  TimerState,
  TranscriptLine,
  TranscriptionStatus,
  Verse
} from '@shared/types'
import type {
  DeepPartial,
  ProPresenterSelection,
  ProPresenterSyncResult,
  ServerStatus
} from '@shared/ipc'
import { passageOf } from '@shared/passage'
import { newId } from '@/lib/id'
import { adoptLegacyTimerOptions } from '@/lib/timerOptions'
import { leftTabFrom, type LeftTab, type LibraryView } from '@/lib/librarySidebar'
import { runAssistantCall } from '@/overlays/assistant/windowActions'

const api = (): Window['autosermon'] => window.autosermon

/**
 * How long something the app put on the screens by itself stays there.
 *
 * The same setting the director uses, and for the same reason: what the app
 * chose it should also take back, because nobody is watching to.
 */
/**
 * Whether this kind of thing may go up by itself, here and now.
 *
 * The church's setting, unless the item of the service now running has made
 * its own choice — a testimony is written into slides and put up by hand, and
 * a point drawn out of it landing on the screen halfway through is worse than
 * nothing. An empty list is that choice, so it is honoured rather than being
 * mistaken for an absent one.
 */
const autoLives = (
  settings: Settings | null,
  kind: AutoLiveKind,
  session: AutoLiveKind[] | null
): boolean => (session ?? settings?.bible.general.autoLiveKinds ?? ['verse']).includes(kind)

/**
 * Whether the presentation the service is following quotes this verse.
 *
 * A preacher reading the verse on their own slide wants the slide: the director
 * moves the deck to it, and the verse is not put up over it. On 27 Sep the
 * operator did exactly that for every verse the sermon's slides carried, and
 * the app put each one up as scripture on top of the sermon.
 */
const quotedByDeck = (director: DirectorState | null, detection: Detection): boolean => {
  const quoted = director?.enabled ? director.presentation?.verses : undefined
  if (!quoted?.length) return false
  const keys = new Set(quoted)
  return detection.verses.some((v) => keys.has(`${v.bookIndex}|${v.chapter}|${v.verse}`))
}

const autoHoldMs = (settings: Settings | null): number | undefined => {
  const seconds = settings?.display.autoClearSeconds
  return seconds && seconds > 0 ? seconds * 1000 : undefined
}

/**
 * How long the same reference goes on being the same detection.
 *
 * Long enough to cover a passage being read, restated and returned to, which
 * is how a preacher treats the verse he is on; short enough that coming back
 * to it later in the sermon is a new card, which is the thing the detector's
 * own ten-second window exists to allow.
 */
const REPEAT_DETECTION_MS = 120_000

/**
 * References the app has put on the screens by itself, and when.
 *
 * Auto live is the app deciding, and deciding the same thing twice in a
 * minute adds nothing: the verse is either still up, in which case showing it
 * again changes nothing a congregation can see, or it has come down on its
 * hold and the sermon has moved on. What it does cost is the screen — a verse
 * going live outranks a song slide and holds for its whole clear time.
 *
 * Over a recorded service the preacher read Genesis 18:12, Matthew 14:29-30,
 * Isaiah 59:1 and John 10:10 in the space of a hundred seconds. Matthew
 * 14:29-30 went up as he read it, at 4094s, and its words stayed in the
 * window: the detector raised it again every ten to fifteen seconds for the
 * next minute and a half, and it took the screen twice more, from the passages
 * he had moved on to. A verse shown once is a verse the congregation reads;
 * shown three times it is the loudest thing in the sermon.
 *
 * An operator may still show any of them by hand, and the detector's own
 * shorter window still decides what reaches the panel.
 */
const autoLivedAt = new Map<string, number>()
/** How long the app's own decision to show a reference stands for. */
export const AUTO_LIVE_AGAIN_MS = 120_000

/**
 * Whether the app may put this reference up on its own account now.
 *
 * Exported for the test: everything else about auto live is decided inside a
 * subscription that needs a running app around it.
 */
export const autoLiveIsNew = (ref: string, at: number, decided = autoLivedAt): boolean => {
  const before = decided.get(ref)
  if (before !== undefined && at - before < AUTO_LIVE_AGAIN_MS) return false
  decided.set(ref, at)
  // Nothing outside the window can matter again; a sermon raises hundreds.
  if (decided.size > 200) {
    for (const [key, when] of decided) if (at - when >= AUTO_LIVE_AGAIN_MS) decided.delete(key)
  }
  return true
}

/**
 * The choice the item of the service now running has made, if it made one.
 *
 * The director is asked first because it resolves the order of service itself
 * and reports the item it is in, so nothing here depends on the renderer's own
 * copy being current. With the director off the Timer still knows which item
 * is running, and a church that only runs the clock should get the same
 * behaviour; there the renderer's schedule is the one the Timer was handed.
 */
/** The item of the last slide on the screens, through any verse or note shown since. */
let liveSlideItemId: Id | null = null

/**
 * Library changes heard so far. Boot reads the whole library while the window
 * already listens for changes, and its answer can be older than one that
 * arrived meanwhile (a file opened from outside at launch is imported just
 * then): boot compares this before and after, and reads again if it moved.
 */
let libraryChangesHeard = 0

/**
 * The open item follows a song the app puts up, when the operator was on the one before.
 *
 * Auto moved the screens from one song to the next while the list and the
 * slides stayed on the first, outlined as if it were still up. An operator
 * who has opened something else — the next song, an item to fix — is left
 * where they are; one on the live song, or on nothing, goes with it.
 */
const followLiveItem = (st: AppState, program: ProgramState): Partial<AppState> => {
  const content = program.content
  if (content?.type !== 'slide') return {}
  const before = liveSlideItemId
  liveSlideItemId = content.itemId
  if (content.itemId === before || content.itemId === st.activeItemId) return {}
  if (st.activeItemId !== null && st.activeItemId !== before) return {}
  return { activeItemId: content.itemId, selectedSlideIndex: content.slideIndex }
}

/** What the current item itself says goes up on its own, or null where it says nothing. */
const ownAutoLive = (state: AppState): AutoLiveKind[] | null => {
  const director = state.director
  return director?.enabled
    ? director.autoLiveKinds
    : (state.timer.currentSessionId
        ? state.schedule?.sessions.find((s) => s.id === state.timer.currentSessionId)?.autoLive ?? null
        : null)
}

/** Whether the current item holds everything back only because it is a singing item. See `sessionAutoLive`. */
const singingByDefault = (state: AppState): boolean =>
  !ownAutoLive(state) && segmentSings(state.director?.enabled ? state.director.segmentKind : sessionKindNow(state))

const sessionAutoLive = (state: AppState): AutoLiveKind[] | null => {
  const director = state.director
  const own = ownAutoLive(state)
  if (own) return own
  /*
   * A singing item shows the songs, and nothing else.
   *
   * The screen through a praise session belongs to the words being sung: a
   * verse the preacher has not reached yet, or a point drawn out of a chorus,
   * arrives over the top of the lyrics the congregation is reading. Notes were
   * already held back through singing; scripture was not, and went up anyway.
   *
   * This is the default and not a rule: an item that has said what it allows
   * has said it, and is honoured above — a church that wants its call to
   * worship put up during the singing sets it on that item.
   */
  const kind = director?.enabled ? director.segmentKind : sessionKindNow(state)
  return segmentSings(kind) ? [] : null
}

/** What part of the service the Timer is in, when the director is not running. */
const sessionKindNow = (state: AppState): SegmentKind | null => {
  const id = state.timer.currentSessionId
  if (!id) return null
  return state.schedule?.sessions.find((s) => s.id === id)?.kind ?? null
}

/**
 * What the window tells the assistant about the switches only it holds, each
 * with what the switch governs.
 *
 * Auto live went as a bare `false`, and the model read it as the whole
 * answer: asked to stop verses going up by themselves it said auto live was
 * already off and changed nothing — but which kinds go up is a setting of its
 * own, kept whether the switch is on or off. So a switch never travels
 * without its detail: auto live with its kinds and the running item's own
 * choice, transcription with its state and mode, the recorder with each take.
 */
export const assistantWindowFacts = (state: AppState): Record<string, unknown> => {
  const own = sessionAutoLive(state)
  const director = state.director
  return {
    autoLive: {
      on: state.autoLive,
      kinds: state.settings?.bible.general.autoLiveKinds ?? [],
      ...(own ? { thisPartOfTheService: own } : {})
    },
    transcription: { state: state.transcription.state, mode: state.transcription.mode },
    recording: { video: state.recorder.video.state, audio: state.recorder.audio.state },
    runningService: director?.enabled ? { schedule: director.scheduleName, at: director.segmentName, playlistId: director.playlistId } : null
  }
}

/** A pending change to the timer's type, length or target (AppState.timerDraft). */
export type TimerDraft = Partial<Pick<TimerState, 'mode' | 'duration' | 'targetTime'>>

/** What of a draft the clock does not already have; null when it has it all. */
const pendingDraft = (draft: TimerDraft, timer: TimerState): TimerDraft | null => {
  const next: TimerDraft = { ...draft }
  for (const key of Object.keys(next) as Array<keyof TimerDraft>) {
    if (next[key] === timer[key]) delete next[key]
  }
  return Object.keys(next).length ? next : null
}

export type Screen = 'service' | 'verses' | 'timer' | 'recorder' | 'stream' | 'settings'

/** The tabs of the right column's pane (screens/service/RailPane). */
export type RailTab = 'props' | 'messages' | 'stage' | 'timer' | 'audio'
export const RAIL_TABS: readonly RailTab[] = ['props', 'messages', 'stage', 'timer', 'audio']
const RAIL_TAB_KEY = 'autosermon.rail.tab'
/** The tab this computer last had open, or Props. */
const savedRailTab = (): RailTab => {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(RAIL_TAB_KEY) ?? 'null')
    return RAIL_TABS.includes(saved as RailTab) ? (saved as RailTab) : 'props'
  } catch {
    return 'props'
  }
}
export type { LeftTab, LibraryView }

/*
 * Panel sizes saved here and not yet seen back from the main process.
 *
 * Settings come back whole on every change, from whatever patch caused it. A
 * change sent before a drag but answered after it carried the old sizes, the
 * store took them, and the next screen to mount read them: a pane the
 * operator had just widened opened at its old width. A size stays in force
 * here until main's copy agrees with it.
 */
const pendingPanels = new Map<string, number[]>()

const sameSizes = (a: number[] | undefined, b: number[]): boolean =>
  !!a && a.length === b.length && a.every((v, i) => v === b[i])

/**
 * The incoming settings, keeping every top-level section that has not changed
 * as the object already held.
 *
 * Each change arrives as a whole new settings object, so a component reading
 * one section — the song groups, the panel sizes — re-rendered for a change
 * to any other. Keeping the unchanged sections' identity lets it sit still.
 */
const shareSettings = (prev: Settings | null, next: Settings): Settings => {
  if (!prev) return next
  const out = { ...next } as Record<string, unknown>
  const before = prev as unknown as Record<string, unknown>
  for (const key of Object.keys(out)) {
    const a = before[key]
    const b = out[key]
    if (a === b || typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) continue
    if (JSON.stringify(a) === JSON.stringify(b)) out[key] = a
  }
  return out as unknown as Settings
}

const withPendingPanels = (incoming: Settings): Settings => {
  if (pendingPanels.size === 0) return incoming
  const panels = { ...incoming.panels }
  for (const [groupId, sizes] of pendingPanels) {
    if (sameSizes(incoming.panels?.[groupId], sizes)) pendingPanels.delete(groupId)
    else panels[groupId] = sizes
  }
  return { ...incoming, panels }
}
export type VerseTab = 'chat' | 'bible'
export type DetFilter = 'All' | 'Verses' | 'AI Notes' | 'Starred'

export interface ChatEntry {
  id: Id
  query: string
  results: SearchResult[]
  at: number
  error?: string
  loading?: boolean
}

export interface AssistantMessage {
  id: Id
  role: 'user' | 'assistant'
  text: string
  pending?: boolean
  /** What the assistant did for this reply, each line linking to what it made. */
  log?: AssistantLogEntry[]
  /** Actions waiting on the operator's yes, and the answer once given. */
  confirm?: (AssistantConfirm & { answer?: 'yes' | 'no' }) | null
  /** Files sent with a question. */
  attachments?: AssistantAttachment[]
}

export interface ProPresenterRun {
  running: boolean
  /**
   * The workspace `result` came out of.
   *
   * Kept so a result is only ever shown beside the folder that produced it:
   * pointing the page at a second workspace must not leave the first one's
   * counts sitting under it.
   */
  path: string | null
  progress: ProPresenterProgress | null
  result: ProPresenterSyncResult | null
}

export interface AppState {
  /* ---------------------------------------------------------- boot */
  ready: boolean
  bootError: string | null

  /* ------------------------------------------------------ settings */
  settings: Settings | null

  /* ------------------------------------------------------- library */
  items: ServiceItem[]
  playlists: Playlist[]
  folders: Folder[]
  themes: Theme[]
  templates: TextTemplate[]
  schedules: Schedule[]
  layouts: DisplayLayout[]
  media: MediaAsset[]
  /** Shelves in the media dock; separate from the library's item folders. */
  mediaFolders: Folder[]
  /** Props, messages and the themes messages are shown in. */
  props: Prop[]
  messages: Message[]
  messageThemes: MessageTheme[]
  playlistFolders: PlaylistFolder[]
  /** What stage screens show. */
  stageLayouts: StageLayout[]
  deleted: import('@shared/ipc').LibrarySnapshot['deleted']

  /* ----------------------------------------------- navigation / ui */
  screen: Screen
  leftTab: LeftTab
  /** What the Library tab lists under its folders and playlists. */
  libraryView: LibraryView
  verseTab: VerseTab
  /** The output the Program preview mirrors, or 'all'. Kept here so changing screens does not reset it. */
  programWatching: string
  settingsPage: string
  settingsTab: string | null
  activePlaylistId: Id | null
  activeItemId: Id | null
  selectedSlideIndex: number
  view: 'grid' | 'list'
  thumbWidth: number
  slideFilter: string

  /* -------------------------------------------------------- output */
  program: ProgramState
  displays: DisplayInfo[]
  /** `${itemId}:${slideIndex}` of whatever is live, for the red outline. */
  liveKey: string | null

  /* -------------------------------------------------- transcription */
  transcription: TranscriptionStatus
  transcript: TranscriptLine[]
  detections: Detection[]
  aiNotes: AiNote[]
  /** What the room asked the desk for, and what the app did about it. */
  requests: HeardRequest[]
  detFilter: DetFilter
  autoLive: boolean
  /**
   * What the autonomous director believes and is doing.
   *
   * Mirrored here so the operator's bar repaints from the same push that moves
   * the screens, rather than polling for a state it is already being told.
   */
  director: DirectorState | null
  transcriptQuery: string
  autoScroll: boolean

  /* ------------------------------------------------------- scripture */
  translation: string
  chatEntries: ChatEntry[]
  bibleRef: string
  chapterVerses: Verse[]
  currentVerseIndex: number
  selectedChatVerse: string | null
  bibleSearchLocal: boolean
  updateHistory: boolean

  /* ----------------------------------------------------------- timer */
  timer: TimerState
  /**
   * The timer's type, length or target as the operator is setting them, not
   * yet on the clock: Reset puts them on it (resetTimer).
   *
   * An edit on the Timer screen or the Timer tab went to the screens as it
   * was typed, and a running countdown started again at each keystroke (8
   * Oct). Shared, so both places show the same pending change. The
   * assistant, the phone remote and slide actions still set the clock at once.
   */
  timerDraft: TimerDraft | null
  schedule: Schedule | null

  /* -------------------------------------------------------- recorder */
  recorder: RecorderStatus

  /* ---------------------------------------------------------- stream */
  /** The stream and its switcher, as the main process sends them; null until it has. */
  stream: StreamState | null

  /* --------------------------------------------------------- account */
  account: AccountState

  /* --------------------------------------------- ProPresenter import */
  /**
   * A ProPresenter import in flight, and what the last one did.
   *
   * Here rather than on the Integrations page for two reasons. The progress
   * arrives as a MainEvent, which only the store receives; and the import
   * outlives the page — the church's 3,262 presentations take about three
   * seconds, long enough to click onto Network and back, and page-local state
   * would lose both the bar and the result on the way.
   */
  proPresenter: ProPresenterRun

  /* --------------------------------------------------------- updates */
  update: UpdateStatus

  /* --------------------------------------------------------- overlays */
  searchOpen: boolean
  editorOpen: boolean
  editorItemId: Id | null
  editorThemeId: Id | null
  layoutOpen: boolean
  /**
   * The output the theme editor should open on.
   *
   * Editing a screen from Settings is a shortcut into the same editor with
   * that screen's theme already in view, rather than a different editor.
   */
  layoutOutputId: Id | null
  /**
   * A scripture or AI notes theme the editor is to open on (the header's
   * Themes menu, the assistant), taken once as it opens.
   */
  layoutThemeId: Id | null
  /**
   * Slides waiting for the operator to say where they go.
   *
   * "Add as slide" used to drop them into whatever item happened to be
   * selected, or invent one — so a verse added from the Bible tab during a
   * sermon landed in last week's song and nobody found out until it was on
   * the wall. The picker asks.
   */
  addSlideTo: { slides: Slide[]; label: string; kind?: ItemKind } | null
  assistantOpen: boolean
  /** 'pick' chooses one picture or video for a caller (lib/mediaPick.ts) rather than adding slides. */
  mediaModal: null | 'media' | 'image' | 'video' | 'pick' | 'library'
  translationsModal: boolean
  /** Quick import, open as itself, as New song, or as the AI slide builder. */
  quickImportOpen: boolean | 'song' | 'ai'
  /** Quick timer: a countdown started from any screen (QuickTimerModal). */
  quickTimerOpen: boolean
  /** The tab open in the right column's pane: Props, Messages, Stage or Timer (RailPane). Kept on this computer. */
  railTab: RailTab
  /** A kept draft the editor opening now restores at once, chosen in the recovery window (DraftRecoveryModal). */
  recoverDraftKey: string | null
  /** Recovered changes: the unsaved drafts kept from before, offered back at start (DraftRecoveryModal). */
  draftRecoveryOpen: boolean
  /** A menu-bar command waiting for the screen that carries it out (New playlist, New item). */
  menuRequest: 'playlist:new' | 'item:new' | null
  transcriptHistoryOpen: boolean
  /** `translations`, when given, is what to show instead of [translation, ...starred] — see VerseActions.compare. */
  compareOpen: { ref: string; translations?: string[] } | null
  /** Quick edit target: the slide whose text is being corrected in place. */
  quickEdit: { itemId: Id; slideIndex: number } | null
  shortcutsOpen: boolean
  onboardingOpen: boolean
  tourOpen: boolean
  /** The What's new dialog for the update on offer. */
  updateOpen: boolean
  /** The editor, open on a prop or a message theme rather than an item. */
  overlayEditor: { kind: 'prop' | 'messageTheme'; id: Id } | null
  /** The stage layout editor, open on a layout (null: the first). */
  stageEditor: { layoutId: Id | null; outputId?: Id | null } | null
  /** The editors holding edits not yet saved (hooks/useUnsavedWork.ts): Escape elsewhere leaves them open, and closing the window asks. */
  unsavedWork: string[]

  /* -------------------------------------------------------- assistant */
  assistantMessages: AssistantMessage[]
  assistantBusy: boolean
  assistantConversationId: string
  /** Files attached in the composer, sent with the next question. */
  assistantAttachments: AssistantAttachment[]
  /** The step the assistant is on, while it works. */
  assistantProgress: string | null

  /* --------------------------------------------------------- network */
  server: ServerStatus
  aiProviders: AiProviderInfo[]
  /**
   * Whether the AI provider answered last time anything asked it.
   *
   * Online search, paraphrase detection and AI notes all fall back to the
   * local index when it cannot be reached. That fallback used to be visible
   * only in the log, so an operator with Online selected went on reading
   * offline results believing they were the online ones.
   */
  aiReach: AiReach
}

export interface AppActions {
  boot: () => Promise<void>
  handleEvent: (e: MainEvent) => void
  refreshAccount: () => Promise<void>

  /* settings */
  patchSettings: (patch: DeepPartial<Settings>) => Promise<void>
  savePanelSizes: (groupId: string, sizes: number[]) => void

  /* navigation */
  setScreen: (screen: Screen) => void
  /** 'playlist', the tab folded into Library, still arrives from old callers and opens the open playlist. */
  setLeftTab: (tab: LeftTab) => void
  setLibraryView: (view: LibraryView) => void
  /** The Library tab with a playlist's items listed; `id` also makes it the open playlist. */
  showPlaylist: (id?: Id | null) => void
  setVerseTab: (tab: VerseTab) => void
  /** Opens a tab of the right column's pane: Props, Messages, Stage or Timer. */
  setRailTab: (tab: RailTab) => void
  setProgramWatching: (id: string) => void
  setSettingsPage: (page: string, tab?: string | null) => void
  setActiveItem: (id: Id | null) => void
  /** Opens an item on the Presentation screen with its row in view in the library: its folder, unless the open playlist holds it. */
  revealItem: (id: Id, slideIndex?: number) => void
  setActivePlaylist: (id: Id | null) => void
  selectSlide: (index: number) => void
  setView: (v: 'grid' | 'list') => void
  /**
   * Sizes the deck's thumbnails. `persist: false` while the Size slider is
   * being dragged: the size follows the thumb, and is saved once, on release
   * (`saveThumbWidth`), not at every pixel of the drag.
   */
  setThumbWidth: (w: number, persist?: boolean) => void
  /** Saves the thumbnail size as it is now, if it is not what settings already hold. */
  saveThumbWidth: () => void
  setSlideFilter: (q: string) => void

  /* library */
  /**
   * Refetches the library: all of it, or the collections named (and for
   * items, only `itemIds` when given) — what a `library:changed` names.
   */
  refreshLibrary: (collections?: LibraryCollection[], itemIds?: Id[] | null) => Promise<void>
  saveItem: (item: ServiceItem) => Promise<void>
  /** Resolves to the item as the library stored it, or undefined when there was no such item. */
  updateItem: (id: Id, mutate: (item: ServiceItem) => ServiceItem) => Promise<ServiceItem | undefined>
  deleteItem: (id: Id) => Promise<void>
  /** Several at once, with one reload of the library at the end rather than one each. */
  deleteItems: (ids: Id[]) => Promise<void>
  duplicateItem: (id: Id) => Promise<void>
  /**
   * Makes an item in the default theme (unless `themeId` is given, null
   * meaning none). The `slides` passed are made for it and take that theme.
   */
  createItem: (
    partial?: Partial<ServiceItem> & { playlistId?: Id | null },
    opts?: { activate?: boolean }
  ) => Promise<ServiceItem>
  /** Inserts slides as they are: copies, pasted slides, media. */
  addSlides: (itemId: Id, slides: Slide[], at?: number) => Promise<void>
  /** Inserts slides made for this item, which take its theme. */
  addNewSlides: (itemId: Id, slides: Slide[], at?: number) => Promise<void>
  /**
   * Puts slides where the operator said, making the item if it is new and
   * adding it to the chosen playlist. Returns the item they landed in.
   */
  fileSlides: (
    destination: { folderId: Id; playlistId: Id | null; itemId: Id | null; newItemName: string },
    slides: Slide[],
    kind?: ItemKind
  ) => Promise<ServiceItem>
  updateSlide: (itemId: Id, index: number, mutate: (s: Slide) => Slide) => Promise<void>
  /** Applies one change to several slides in a single write. */
  updateSlides: (itemId: Id, indices: number[], mutate: (s: Slide, index: number) => Slide) => Promise<void>
  removeSlide: (itemId: Id, index: number) => Promise<void>
  moveSlide: (itemId: Id, from: number, to: number) => Promise<void>
  savePlaylist: (p: Playlist) => Promise<void>
  savePlaylistFolder: (f: PlaylistFolder) => Promise<PlaylistFolder>
  deletePlaylistFolder: (id: Id) => Promise<void>
  /** Where playlists and playlist folders sit after a drag. */
  arrangePlaylists: (places: PlaylistPlace[]) => Promise<void>
  deletePlaylist: (id: Id) => Promise<void>
  createPlaylist: (name: string) => Promise<Playlist>
  saveTheme: (t: Theme) => Promise<void>
  /* props and messages */
  saveProp: (p: Prop) => Promise<Prop>
  deleteProp: (id: Id) => Promise<void>
  saveMessage: (m: Message) => Promise<Message>
  deleteMessage: (id: Id) => Promise<void>
  saveMessageTheme: (t: MessageTheme) => Promise<MessageTheme>
  deleteMessageTheme: (id: Id) => Promise<void>
  /* stage layouts */
  saveStageLayout: (l: StageLayout) => Promise<StageLayout>
  deleteStageLayout: (id: Id) => Promise<void>
  duplicateStageLayout: (id: Id) => Promise<StageLayout>
  /** Opens the stage layout editor, on this layout or the first. */
  /** `outputId` is the stage screen it was opened for, when there is one: its Output objects cannot show it. */
  openStageEditor: (layoutId?: Id | null, outputId?: Id | null) => void
  closeStageEditor: () => void
  openOverlayEditor: (kind: 'prop' | 'messageTheme', id: Id) => void
  closeOverlayEditor: () => void
  deleteTheme: (id: Id) => Promise<void>
  applyTheme: (itemId: Id, themeId: Id) => Promise<void>
  saveTemplate: (t: TextTemplate) => Promise<void>
  deleteTemplate: (id: Id) => Promise<void>
  saveLayout: (l: DisplayLayout) => Promise<void>
  saveSchedule: (s: Schedule) => Promise<void>

  /* output */
  goLive: (
    content: ProgramContent,
    key?: string | null,
    opts?: { holdMs?: number; rank?: 'verse' | 'slide' | 'note'; heardAt?: number; settled?: boolean }
  ) => Promise<void>
  goLiveSlide: (itemId: Id, index: number) => Promise<void>
  clearLive: () => Promise<void>
  /** Puts a background on the media layer, under whatever slide is up. */
  showMedia: (media: Background | null) => Promise<void>
  /** Takes one layer down and leaves the other alone. */
  clearMedia: () => Promise<void>
  clearSlide: () => Promise<void>
  clearProps: () => Promise<void>
  clearMessages: () => Promise<void>
  /** The camera or capture card beneath the media. */
  clearVideoInput: () => Promise<void>
  /** The track from the Audio tab. */
  clearAudio: () => Promise<void>
  setAudience: (live: boolean) => Promise<void>
  /** The slide the congregation is on, from the program rather than this window. */
  liveSlideAt: () => { itemId: Id | null; index: number }
  nextSlide: () => Promise<void>
  prevSlide: () => Promise<void>
  /** The Bible screen's next and previous: the verse beside the one up, else the chapter browser's selection. */
  stepVerse: (delta: 1 | -1) => Promise<void>
  /**
   * Moves the chapter browser's selection, on the Bible tab, by `delta`
   * verses (clamped to the chapter). While a verse is on the screens the one
   * selected goes up with it; before then it only selects.
   */
  moveVerse: (delta: number) => void
  setDisplay: (id: number | null) => Promise<void>

  /* transcription */
  toggleTranscription: () => Promise<void>
  newTranscriptSession: () => Promise<void>
  setDetFilter: (f: DetFilter) => void
  setAutoLive: (on: boolean) => void
  starDetection: (id: Id) => void
  setTranscriptQuery: (q: string) => void
  setAutoScroll: (on: boolean) => void

  /* scripture */
  setTranslation: (t: string) => Promise<void>
  /**
   * `force` runs this one search online or offline regardless of the saved
   * default, without changing it — "Try online" on a dry search is a retry,
   * not a switch to flip for every search after.
   */
  runSearch: (query: string, force?: 'offline' | 'online') => Promise<void>
  loadChapter: (ref: string) => Promise<void>
  setBibleRef: (r: string) => void
  setCurrentVerse: (i: number) => void
  setBibleSearchLocal: (local: boolean) => void
  setUpdateHistory: (on: boolean) => void
  clearHistory: () => void
  /** Appends a result set to the Chat tab's search history, unless it repeats the last entry. */
  addToHistory: (query: string, verses: Verse[]) => void

  /* timer */
  refreshTimer: () => Promise<void>
  /** Change the pending type, length or target (timerDraft). */
  editTimer: (patch: TimerDraft) => void
  /** Reset the clock, putting a pending change on it first. */
  resetTimer: () => Promise<void>

  /* overlays */
  setOverlay: (patch: Partial<Pick<AppState,
    | 'searchOpen' | 'editorOpen' | 'layoutOpen' | 'layoutOutputId' | 'layoutThemeId' | 'assistantOpen' | 'mediaModal'
    | 'translationsModal' | 'quickImportOpen' | 'quickTimerOpen' | 'recoverDraftKey' | 'draftRecoveryOpen' | 'transcriptHistoryOpen' | 'compareOpen' | 'quickEdit' | 'menuRequest'
    | 'shortcutsOpen' | 'onboardingOpen' | 'tourOpen' | 'editorItemId' | 'editorThemeId'
    | 'addSlideTo' | 'updateOpen' | 'unsavedWork'>>) => void
  /** Closes every overlay; `keepUnsaved` leaves the slide editor open while it holds edits not yet saved. */
  closeOverlays: (keepUnsaved?: boolean) => void
  openEditor: (itemId?: Id, slideIndex?: number) => void
  openThemeEditor: (themeId: Id) => void

  /* assistant */
  sendAssistant: (prompt: string) => Promise<void>
  /** The operator's answer to a confirmation card. */
  answerAssistant: (messageId: Id, accepted: boolean) => Promise<void>
  /** Stops the assistant mid-task. */
  stopAssistant: () => void
  /** Files given to the assistant by path (the file button, a drop). */
  attachToAssistant: (paths: string[]) => Promise<void>
  removeAssistantAttachment: (id: string) => void
  clearAssistant: () => void

  /* ProPresenter import */
  runProPresenterSync: (path: string, selection: ProPresenterSelection) => Promise<void>
  cancelProPresenterSync: () => Promise<void>

  /* infra */
  refreshServer: () => Promise<void>
  refreshProviders: (fresh?: boolean) => Promise<void>
}

export type Store = AppState & AppActions

const emptyProgram: ProgramState = {
  content: null,
  media: null,
  props: [],
  messages: [],
  videoInput: null,
  audio: null,
  live: false,
  outputs: [],
  displayId: null,
  scriptureLayoutId: null,
  notesLayoutId: null,
  blackout: false,
  showTimer: false,
  transition: { kind: 'fade', duration: 220 }
}

/** A list with this record in place of the one with its id, or added at the end. */
const upsertBy = <T extends { id: Id }>(list: T[], record: T): T[] =>
  list.some((x) => x.id === record.id) ? list.map((x) => (x.id === record.id ? record : x)) : [...list, record]

const emptyTimer: TimerState = {
  mode: 'countdown',
  running: false,
  remaining: 300,
  duration: 300,
  targetTime: '11:00',
  hidden: false,
  currentSessionId: null,
  currentSessionName: null,
  autoPlay: false,
  allowOverrun: false,
  useDurations: false,
  triggerOnce: true,
  overrunPolicy: 'none'
}

const emptyRecorder: RecorderStatus = {
  video: { state: 'idle', elapsed: 0, file: null },
  audio: { state: 'idle', elapsed: 0, file: null },
  diskFree: 0,
  diskTotal: 0
}

/** Every count zero, for an import that never got as far as counting. */
const emptyProPresenterResult: ProPresenterSyncResult = {
  ok: false,
  cancelled: false,
  reason: null,
  itemsCreated: 0,
  itemsUpdated: 0,
  itemsUnchanged: 0,
  slides: 0,
  lines: 0,
  emptyItems: 0,
  unreadable: 0,
  foldersCreated: 0,
  mediaImported: 0,
  mediaBytes: 0,
  mediaSkipped: 0,
  mediaMissing: 0,
  playlistsCreated: 0,
  playlistsUpdated: 0,
  playlistsUnchanged: 0,
  playlistItemsMissing: 0,
  elapsedMs: 0
}

const emptyServer: ServerStatus = {
  running: false,
  port: 9876,
  url: null,
  displayUrl: null,
  remoteUrl: null,
  mediaUrl: null,
  apiUrl: null,
  addresses: [],
  sync: { mode: 'off', peers: [] }
}

export const useStore = create<Store>()(
  subscribeWithSelector((set, get) => ({
    /* ------------------------------------------------------- state */
    ready: false,
    bootError: null,
    settings: null,

    items: [],
    playlists: [],
    folders: [],
    themes: [],
    templates: [],
    schedules: [],
    layouts: [],
    media: [],
    mediaFolders: [],
    props: [],
    messages: [],
    messageThemes: [],
    playlistFolders: [],
    stageLayouts: [],
    deleted: [],

    // Bible, not Service: a service starts with scripture on the screen, and
    // it is the tab an operator reaches for first.
    screen: 'verses',
    leftTab: 'library',
    libraryView: { kind: 'playlist' },
    verseTab: 'bible',
    programWatching: 'all',
    settingsPage: 'account',
    settingsTab: null,
    activePlaylistId: null,
    activeItemId: null,
    selectedSlideIndex: 0,
    view: 'grid',
    thumbWidth: 200,
    slideFilter: '',

    program: emptyProgram,
    displays: [],
    liveKey: null,

    transcription: { state: 'idle', mode: 'local', elapsed: 0, level: 0 },
    transcript: [],
    detections: [],
    aiNotes: [],
    requests: [],
    detFilter: 'All',
    autoLive: false,
    director: null,
    transcriptQuery: '',
    autoScroll: true,

    translation: 'KJV',
    chatEntries: [],
    bibleRef: 'Genesis 1',
    chapterVerses: [],
    currentVerseIndex: 0,
    selectedChatVerse: null,
    bibleSearchLocal: true,
    updateHistory: true,

    timer: emptyTimer,
    timerDraft: null,
    schedule: null,

    recorder: emptyRecorder,

    stream: null,

    account: signedOutAccount(),

    proPresenter: { running: false, path: null, progress: null, result: null },

    update: { state: 'idle' },

    searchOpen: false,
    editorOpen: false,
    editorItemId: null,
    editorThemeId: null,
    layoutOpen: false,
    layoutOutputId: null,
    layoutThemeId: null,
    addSlideTo: null,
    assistantOpen: false,
    mediaModal: null,
    translationsModal: false,
    quickImportOpen: false,
    quickTimerOpen: false,
    recoverDraftKey: null,
    railTab: savedRailTab(),
    setRailTab: (railTab) => {
      set({ railTab })
      try {
        window.localStorage.setItem(RAIL_TAB_KEY, JSON.stringify(railTab))
      } catch {
        /* storage unavailable: the choice lasts until the window closes */
      }
    },
    draftRecoveryOpen: false,
    menuRequest: null,
    transcriptHistoryOpen: false,
    compareOpen: null,
    quickEdit: null,
    shortcutsOpen: false,
    onboardingOpen: false,
    tourOpen: false,
    updateOpen: false,
    overlayEditor: null,
    stageEditor: null,
    unsavedWork: [],

    assistantMessages: [],
    assistantBusy: false,
    assistantConversationId: newId(),
    assistantAttachments: [],
    assistantProgress: null,

    server: emptyServer,
    aiProviders: [],
    aiReach: { ok: null, message: null, at: 0 },

    /* ------------------------------------------------------ actions */

    async boot() {
      const heardBefore = libraryChangesHeard
      try {
        const [settings, snapshot, displays, program, timer, server, account] = await Promise.all([
          api()['settings:get'](),
          api()['library:snapshot'](),
          api()['program:displays'](),
          api()['program:state'](),
          api()['timer:state'](),
          api()['server:status'](),
          api()['account:state']()
        ])
        const firstPlaylist = snapshot.playlists[0] ?? null
        const firstItemId = firstPlaylist?.itemIds[0] ?? snapshot.items[0]?.id ?? null
        set({
          settings,
          items: snapshot.items,
          playlists: snapshot.playlists,
          folders: snapshot.folders,
          themes: snapshot.themes,
          templates: snapshot.templates,
          schedules: snapshot.schedules,
          layouts: snapshot.layouts,
          media: snapshot.media,
          mediaFolders: snapshot.mediaFolders ?? [],
          props: snapshot.props ?? [],
          messages: snapshot.messages ?? [],
          messageThemes: snapshot.messageThemes ?? [],
          stageLayouts: snapshot.stageLayouts ?? [],
          playlistFolders: snapshot.playlistFolders ?? [],
          deleted: snapshot.deleted,
          displays,
          program,
          timer,
          server,
          account,
          schedule: snapshot.schedules[0] ?? null,
          activePlaylistId: firstPlaylist?.id ?? null,
          activeItemId: firstItemId,
          translation: settings.bible.defaultTranslation,
          thumbWidth: settings.ui.thumbWidth,
          view: settings.ui.view,
          bibleSearchLocal: settings.bible.searchMode === 'offline',
          updateHistory: settings.bible.updateHistory,
          bibleRef: settings.bible.lastChapter || 'Genesis 1',
          transcription: { state: 'idle', mode: settings.transcription.mode, elapsed: 0, level: 0 },
          ready: true
        })
        // A change heard while the snapshot was on its way may be newer than it.
        if (libraryChangesHeard !== heardBefore) void get().refreshLibrary()
        // The director holds songs by the switch as this window shows it, a reloaded window included.
        void api()['director:autoLive'](get().autoLive).catch(() => undefined)
        await get().loadChapter(get().bibleRef)
        void api()['stream:state']()
          .then((stream) => set({ stream }))
          .catch(() => undefined)
        void get().refreshProviders()
        void adoptLegacyTimerOptions()
      } catch (err) {
        set({ bootError: err instanceof Error ? err.message : String(err), ready: true })
      }
    },

    handleEvent(e) {
      switch (e.type) {
        case 'transcription:status':
          set({ transcription: e.status })
          break
        case 'transcription:line':
          set((st) => {
            const idx = st.transcript.findIndex((l) => l.id === e.line.id)
            if (idx >= 0) {
              const next = st.transcript.slice()
              next[idx] = e.line
              return { transcript: next }
            }
            return { transcript: [...st.transcript, e.line] }
          })
          break
        case 'transcription:detection':
          /*
           * The same reference again is the same card, not another one.
           *
           * The detector deliberately forgets a reference after ten seconds so
           * a preacher who returns to a verse gets it again — but a preacher
           * who stays on one, reading it and coming back to it over a couple
           * of minutes, produced a column of identical cards. Two Isaiah 46:1
           * at 100% and the same quote, one under the other, and the operator
           * scrolling past copies to find what else had been heard.
           *
           * So a repeat refreshes the card already at the top: its time, its
           * words and the best confidence either reading had, keeping the id
           * so nothing downstream treats it as new, and keeping whether the
           * operator had starred or seen it.
           */
          set((st) => {
            /*
             * Anywhere in the recent window, not only at the top.
             *
             * Matching the newest card alone looked sufficient and was not:
             * tier 2 runs asynchronously over a rolling window of lines, so
             * something else lands between two readings of the same verse
             * often enough. Then there were two Habakkuk 2:4 with one card
             * between them, which is the same redundancy a row apart.
             */
            const was = st.detections.findIndex(
              (d) => d.ref === e.detection.ref && e.detection.at - d.at < REPEAT_DETECTION_MS
            )
            if (was < 0) return { detections: [e.detection, ...st.detections].slice(0, 500) }
            /*
             * On the reference alone, not on which tier found it.
             *
             * One sentence can raise the same verse twice — "again in Habakkuk
             * 2:4, the just shall live by his faith" is a reference tier 1
             * parses and, in the same breath, wording tier 2 recognises. So a
             * repeat keeps whichever reading is the stronger claim: a
             * reference the preacher said outranks a resemblance the app
             * noticed.
             */
            const before = st.detections[was]
            const direct = before.kind === 'direct' ? before : e.detection
            const merged: Detection = {
              ...e.detection,
              id: before.id,
              kind: before.kind === 'direct' ? before.kind : e.detection.kind,
              verses: direct.verses.length ? direct.verses : e.detection.verses,
              starred: before.starred,
              read: before.read,
              confidence: Math.max(before.confidence, e.detection.confidence)
            }
            return { detections: [merged, ...st.detections.filter((_, i) => i !== was)] }
          })
          /*
           * A new card is mirrored into the Chat tab's search history, on every
           * screen. This used to run in the Detected panel, so it only worked
           * while the Bible screen was open; a church that works from Slides
           * during the sermon found the history empty afterwards.
           */
          if (get().detections[0]?.id === e.detection.id && get().settings?.bible.general.addDetectedToHistory) {
            get().addToHistory(e.detection.ref, e.detection.verses)
          }
          /*
           * Auto live sends a reference out; it does not send out a guess.
           *
           * A direct detection is a chapter and verse the preacher said, and
           * putting it up is what the setting is for. A paraphrase is the
           * app's opinion that some wording resembles a verse, and over a
           * recorded service most of the ones that reached the screen were
           * wrong — Exodus 32:29 from the words "every mountain", John 1:10
           * from a closing "praise the Lord". They still reach the panel,
           * where the operator can look at one before showing it; they no
           * longer reach the congregation on their own.
           */
          /*
           * A reference the preacher read goes out; a guess has to be sure.
           *
           * Over a recorded service most of the paraphrases that reached the
           * screen were wrong — Exodus 32:29 from the words "every mountain",
           * John 1:10 from a closing "praise the Lord" — and they scored in
           * the middle seventies while the one that belonged there scored 94.
           * The bar is deliberately high rather than tuned to catch as many as
           * possible: what it protects is the congregation, and a paraphrase
           * under it is still in the panel to be chosen by hand.
           */
          const bar = get().settings?.bible.general.autoLiveThreshold ?? 85
          const sure = e.detection.kind === 'direct' || e.detection.confidence >= bar
          /*
           * Not over the singing, whatever part of the service this is.
           *
           * A verse outranks a song slide, so one going live in the middle of
           * a sung set takes the screen and holds it for the whole clear time
           * — and every song slide the director tries to show in those two
           * minutes is refused silently while it goes on believing it is
           * following the choir. Notes were already guarded this way; verses
           * were not, and went up over the singing thirteen times across six
           * recorded services.
           *
           * The item's own setting still decides where it has one: a church
           * that wants its call to worship up during the singing says so on
           * that item.
           */
          const singingNow = get().director?.enabled === true && get().director?.singingNow === true
          /*
           * Except a reference said outright in a part of the service that is
           * not sung. A keyboard under a prayer counts as singing to the gate,
           * and s08's "Psalm 150 verse 6, Psalm 150, verse 6", said twice in
           * its prayer session, never reached the screens. A paraphrase or a
           * quote there is still held: those are what lyrics look like.
           */
          const saidOutright = e.detection.kind === 'direct' && !segmentSings(get().director?.segmentKind)
          /*
           * And a reference said outright inside a singing item while nothing
           * is being sung goes by the church's own setting, not the singing
           * item's default of nothing. An item set to Nothing is still obeyed;
           * this is for one that says nothing. The sheet's times are the app's
           * least certain evidence: on s01 (3 Oct) the clock moved into the
           * Thanksgiving Celebration at 81:20 with sixteen minutes of sermon
           * left, and Proverbs 14:12, read out at 81:37, was held as if it
           * were sung. And a midweek sheet's twenty-minute praise row is
           * prayed and read through: on s15 "In Isaiah chapter 60, verse 1, he
           * said, Arise, shine" and "Isaiah chapter 60, the fourth verse" were
           * found and held. Both runs had set their singing items to Nothing;
           * a church that has not would have lost the same verses to the
           * default. `singingNow` is still what protects a song on the
           * screens, and a paraphrase or a quote is still held there: those
           * are what lyrics look like.
           */
          const overNothing = e.detection.kind === 'direct' && !singingNow && singingByDefault(get())
          if (
            get().autoLive &&
            sure &&
            (!singingNow || saidOutright) &&
            e.detection.verses.length &&
            // A chapter heard without its verse is held for the operator (Detection.chapterOpening).
            !e.detection.chapterOpening &&
            autoLives(get().settings, 'verse', overNothing ? null : sessionAutoLive(get())) &&
            // Nor one the presentation being followed quotes: that goes up as its slide.
            !quotedByDeck(get().director, e.detection) &&
            // And not one the app has already put up on its own. See above.
            autoLiveIsNew(e.detection.ref, e.detection.at)
          ) {
            /*
             * Auto live is the app deciding, so the verse comes down again on
             * its own. Left up it stayed through everything that followed —
             * the preacher moved on, the choir came up, and Romans 8 was still
             * on the livestream.
             */
            void get().goLive(
              {
                type: 'scripture',
                verses: e.detection.verses,
                ref: e.detection.ref,
                // The version of the words, which is the one in use when they were found.
                translation: e.detection.verses[0]?.translation || get().translation
              },
              null,
              {
                holdMs: autoHoldMs(get().settings),
                rank: 'verse',
                heardAt: e.detection.heardAt,
                settled: e.detection.settled
              }
            ).then(() => {
              // "…when sent live" is true of Auto live too, not only of a click.
              if (get().settings?.bible.general.addDetectedToChatOnGoLive) {
                get().addToHistory(e.detection.ref, e.detection.verses)
              }
            })
          }
          break
        case 'transcription:version': {
          /*
           * The preacher named the version they are reading from, and it is
           * now the one in use (the setting has already changed in main).
           *
           * Recent cards follow it, so the one clicked next goes up in the
           * words being read. And with Auto live on, the verse on screen
           * follows too — in place, keeping when it goes up and comes down;
           * with Auto live off the screen is the operator's, and stays as it is.
           */
          const id = e.id
          const recent = get().detections.filter((d) => e.at - d.at < REPEAT_DETECTION_MS && d.verses.length)
          void Promise.all(
            recent.map(async (d) => {
              const verses = await api()['bible:verses'](id, passageOf(d.verses)).catch(() => [] as Verse[])
              return verses.length === d.verses.length ? { id: d.id, verses } : null
            })
          ).then((found) => {
            const next = new Map(found.filter((f): f is { id: string; verses: Verse[] } => f !== null).map((f) => [f.id, f.verses]))
            if (next.size === 0) return
            set((st) => ({
              detections: st.detections.map((d) => (next.has(d.id) ? { ...d, verses: next.get(d.id)! } : d))
            }))
          })
          const live = get().program.content
          const singingNow = get().director?.enabled === true && get().director?.singingNow === true
          if (get().autoLive && !singingNow && live?.type === 'scripture' && live.translation !== id) {
            void api()['program:retranslate'](id)
          }
          break
        }
        case 'transcription:request':
          /*
           * Every request writes a line, including the ones that changed
           * nothing. Six acknowledgements in fifteen recorded services are
           * the only sign anybody ever knew a request had landed; this rail
           * is the feedback the room and the desk otherwise do without.
           */
          set((st) => ({ requests: [e.request, ...st.requests].slice(0, 60) }))
          break
        case 'transcription:note':
          set((st) => ({ aiNotes: [e.note, ...st.aiNotes].slice(0, 300) }))
          /*
           * The written note is what goes on the screens, not the sentence it
           * was written from.
           *
           * The director used to pick a petition out of the heard line and, with
           * no model to phrase it, show it word for word — so a congregation
           * read "If we ask for nation this money" off four screens while this
           * very note, from the same words, read "Ask big from God this
           * morning; ask and He will give you". A church chooses which kinds it
           * wants; scripture still outranks all of them.
           */
          /*
           * Never over a song.
           *
           * The summariser reads whatever it is given, and during praise that
           * is lyrics — so it wrote "Point: Parmasai parmasai parmasai" and
           * the app put it on the screens. Over a real service twenty-one of
           * the fifty-eight notes that went live were made of song words. In a
           * singing item the screen belongs to the words being sung, and if
           * the follower has not found the song then a blank screen is the
           * honest answer rather than a paraphrase of a chorus.
           */
          /*
           * And only where somebody is speaking.
           *
           * "Not singing" let every note through the announcements, the
           * offering and the closing — one recorded service put eighty-three
           * notes on the screens and read two passages. What the summariser is
           * given during those is a rota and a car park request. The part's
           * own kind is the answer, and it is a field the operator can set on
           * any item the app guessed wrong about.
           *
           * With no order of service running there is nothing to ask, so what
           * is found is still offered.
           */
          const running = get().director?.enabled === true
          /*
           * And never while the room is actually singing.
           *
           * The item's kind is what the sheet says; this is what the room is
           * doing, and they part company whenever a service runs over. A
           * worship set past its printed end is still singing while the sheet
           * has moved to the prayer session — and a prayer item lets notes
           * through, so the summariser was handed lyrics and put "You take the
           * honor, I just wanna say you'll get the glor." on the screens.
           */
          const speaking =
            !running || (segmentSpeaks(get().director?.segmentKind) && get().director?.singingNow !== true)
          if (
            get().autoLive &&
            speaking &&
            // A note the app is not confident reads as a sentence stays in the
            // panel for the operator. See `AiNote.screenable`.
            e.note.screenable !== false &&
            autoLives(get().settings, e.note.type, sessionAutoLive(get()))
          ) {
            void get().goLive({ type: 'note', note: { ...e.note, shared: true } }, null, {
              holdMs: autoHoldMs(get().settings),
              rank: 'note'
            })
          }
          break
        case 'program:state':
          set({ program: e.state, ...followLiveItem(get(), e.state) })
          break
        case 'director:state':
          set({ director: e.state })
          break
        case 'timer:state':
          // Set on the clock some other way (the assistant, a quick timer): no longer waiting for Reset.
          set((st) => ({ timer: e.state, timerDraft: st.timerDraft && pendingDraft(st.timerDraft, e.state) }))
          break
        case 'displays:changed':
          set({ displays: e.displays })
          break
        case 'settings:changed':
          // A few settings are mirrored into the store so hot paths do not
          // reach through `settings` on every render. They have to be
          // re-derived here, or a change made anywhere but their own setter
          // (the Settings screen, an import, another window) leaves the UI
          // showing the old value.
          set({
            settings: shareSettings(get().settings, withPendingPanels(e.settings)),
            thumbWidth: e.settings.ui.thumbWidth,
            view: e.settings.ui.view,
            // The chosen translation is mirrored here too, so a change made
            // anywhere but this screen's own selector — the Settings page, an
            // import, a spoken "put that in KJV" — moves the selector with it.
            translation: e.settings.bible.defaultTranslation,
            bibleSearchLocal: e.settings.bible.searchMode === 'offline',
            updateHistory: e.settings.bible.updateHistory
          })
          break
        case 'ai:reach':
          set({ aiReach: e.reach })
          break
        case 'assistant:stream':
          // What the assistant is doing now, under its reply while it works.
          if (e.id === get().assistantConversationId && get().assistantBusy && (e.step || e.delta)) {
            set({ assistantProgress: e.step || e.delta })
          }
          break
        case 'library:changed':
          libraryChangesHeard += 1
          void get().refreshLibrary(e.collections, e.itemIds)
          break
        case 'server:status':
          void get().refreshServer()
          break
        case 'stream:state':
          set({ stream: e.state })
          break
        case 'recorder:status':
          set({ recorder: e.status })
          break
        case 'propresenter:progress':
          /*
           * Only while an import this window started is still running.
           *
           * The sync pushes its closing `done` event and then returns, and
           * nothing orders an event push against an invoke reply — so the
           * last event can land after the result is already on screen. Without
           * the guard the bar comes back under the finished counts and stays
           * there.
           */
          set((st) => (st.proPresenter.running ? { proPresenter: { ...st.proPresenter, progress: e.progress } } : {}))
          break
        case 'update:status':
          set({ update: e.status })
          break
        case 'account:changed': {
          const was = get().account
          set({ account: e.account })
          // AutoSermon Cloud is a usable provider only while signed in on an
          // active plan, so the provider list changes with the account.
          if (was.signedIn !== e.account.signedIn || was.active !== e.account.active) {
            void get().refreshProviders()
          }
          break
        }
        default:
          break
      }
    },

    async refreshAccount() {
      try {
        set({ account: await api()['account:refresh']() })
      } catch {
        // A gateway that cannot be reached leaves the cached entitlements in
        // place; the operator keeps the plan they had.
      }
    },

    /* ----------------------------------------------------- settings */

    async patchSettings(patch) {
      const settings = await api()['settings:patch'](patch)
      set({ settings: shareSettings(get().settings, settings) })
    },

    savePanelSizes(groupId, sizes) {
      const cur = get().settings
      if (!cur) return
      pendingPanels.set(groupId, sizes)
      const panels = { ...cur.panels, [groupId]: sizes }
      set({ settings: { ...cur, panels } })
      void api()['settings:patch']({ panels })
    },

    /* --------------------------------------------------- navigation */

    setScreen: (screen) => set({ screen, searchOpen: false }),
    setLeftTab: (tab) => set(leftTabFrom(tab)),
    setLibraryView: (libraryView) => set({ libraryView }),
    showPlaylist: (id) => {
      // Only a different playlist is opened: re-opening the open one would
      // put the selected item back to its first.
      if (id && id !== get().activePlaylistId) get().setActivePlaylist(id)
      set({ leftTab: 'library', libraryView: { kind: 'playlist' } })
    },
    setVerseTab: (verseTab) => set({ verseTab }),
    setProgramWatching: (programWatching) => set({ programWatching }),
    setSettingsPage: (settingsPage, settingsTab = null) => set({ settingsPage, settingsTab, screen: 'settings' }),
    setActiveItem: (activeItemId) => set({ activeItemId, selectedSlideIndex: 0 }),
    /*
     * An item found by search was opened with its slides, and its row was
     * nowhere in the library: the list showed the open playlist or another
     * folder, so it could not be right-clicked to add it to a playlist (12 Oct).
     * The library now shows where it is, and LibrarySidebar scrolls to it.
     */
    revealItem: (id, slideIndex = 0) => {
      const st = get()
      const item = st.items.find((i) => i.id === id)
      if (!item) return
      const playlist = st.playlists.find((p) => p.id === st.activePlaylistId)
      const listed = st.libraryView.kind === 'playlist' ? !!playlist?.itemIds.includes(id) : st.libraryView.kind === 'folder' && st.libraryView.id === item.folderId
      set({
        screen: 'service',
        searchOpen: false,
        activeItemId: id,
        selectedSlideIndex: Math.max(0, Math.min(item.slides.length - 1, slideIndex)),
        ...leftTabFrom('library'),
        ...(!listed && item.folderId ? { libraryView: { kind: 'folder', id: item.folderId } as const } : {})
      })
    },
    setActivePlaylist: (activePlaylistId) => {
      const pl = get().playlists.find((p) => p.id === activePlaylistId)
      set({
        activePlaylistId,
        activeItemId: pl?.itemIds[0] ?? null,
        selectedSlideIndex: 0,
        // Opening a playlist lists its running order in the Library tab.
        ...(pl ? { libraryView: { kind: 'playlist' } as const } : {})
      })
    },
    selectSlide: (selectedSlideIndex) => set({ selectedSlideIndex }),
    setView: (view) => {
      set({ view })
      void get().patchSettings({ ui: { view } })
    },
    setThumbWidth: (thumbWidth, persist = true) => {
      set({ thumbWidth })
      if (persist) void api()['settings:patch']({ ui: { thumbWidth } })
    },
    saveThumbWidth: () => {
      const { thumbWidth, settings } = get()
      if (settings && settings.ui.thumbWidth === thumbWidth) return
      void api()['settings:patch']({ ui: { thumbWidth } })
    },
    setSlideFilter: (slideFilter) => set({ slideFilter }),

    /* ------------------------------------------------------ library */

    async refreshLibrary(collections, itemIds) {
      if (collections) {
        if (collections.length === 0) return
        const got = await api()['library:parts'](collections, itemIds ?? null)
        const st = get()
        const next: Partial<AppState> = {}
        if (got.items) next.items = got.items
        else if (got.itemOrder && got.changedItems) {
          /*
           * The library's order, with the items that changed replaced and the
           * rest kept as the objects already held — so the item open on the
           * deck, and everything drawn from it, stays as it is when another
           * song is saved.
           */
          const changed = new Map(got.changedItems.map((item) => [item.id, item]))
          const held = new Map(st.items.map((item) => [item.id, item]))
          const items: ServiceItem[] = []
          for (const id of got.itemOrder) {
            const item = changed.get(id) ?? held.get(id)
            // Out of step with the main process: fetch everything rather than guess.
            if (!item) return get().refreshLibrary()
            items.push(item)
          }
          const same = items.length === st.items.length && items.every((item, i) => item === st.items[i])
          if (!same) next.items = items
        }
        if (got.playlists) next.playlists = got.playlists
        if (got.folders) next.folders = got.folders
        if (got.themes) next.themes = got.themes
        if (got.templates) next.templates = got.templates
        if (got.layouts) next.layouts = got.layouts
        if (got.media) next.media = got.media
        if (got.mediaFolders) next.mediaFolders = got.mediaFolders
        if (got.props) next.props = got.props
        if (got.messages) next.messages = got.messages
        if (got.messageThemes) next.messageThemes = got.messageThemes
        if (got.stageLayouts) next.stageLayouts = got.stageLayouts
        if (got.playlistFolders) next.playlistFolders = got.playlistFolders
        if (got.deleted) next.deleted = got.deleted
        if (got.schedules) {
          next.schedules = got.schedules
          // The loaded schedule follows its library copy, as on a full refresh below.
          const loaded = st.schedule
          next.schedule = loaded ? (got.schedules.find((x) => x.id === loaded.id) ?? loaded) : null
        }
        set(next)
        return
      }
      const snapshot = await api()['library:snapshot']()
      const loaded = get().schedule
      set({
        items: snapshot.items,
        playlists: snapshot.playlists,
        folders: snapshot.folders,
        themes: snapshot.themes,
        templates: snapshot.templates,
        schedules: snapshot.schedules,
        layouts: snapshot.layouts,
        media: snapshot.media,
        mediaFolders: snapshot.mediaFolders ?? [],
        props: snapshot.props ?? [],
        messages: snapshot.messages ?? [],
        messageThemes: snapshot.messageThemes ?? [],
        stageLayouts: snapshot.stageLayouts ?? [],
        playlistFolders: snapshot.playlistFolders ?? [],
        deleted: snapshot.deleted,
        /*
         * The loaded schedule follows its library copy: the timer writes an
         * adjustment or a fired trigger back there, from whichever screen
         * started the session, and the Timer screen has to show it — and
         * must not save its older copy over it on the next edit.
         */
        schedule: loaded ? (snapshot.schedules.find((x) => x.id === loaded.id) ?? loaded) : null
      })
    },

    async saveItem(item) {
      const saved = await api()['library:saveItem'](item)
      set((st) => ({
        items: st.items.some((i) => i.id === saved.id)
          ? st.items.map((i) => (i.id === saved.id ? saved : i))
          : [...st.items, saved]
      }))
    },

    async updateItem(id, mutate) {
      const item = get().items.find((i) => i.id === id)
      if (!item) return
      const next = { ...mutate(item), updatedAt: Date.now() }
      set((st) => ({ items: st.items.map((i) => (i.id === id ? next : i)) }))
      return api()['library:saveItem'](next)
    },

    async deleteItem(id) {
      await api()['library:deleteItem'](id)
      set((st) => {
        const items = st.items.filter((i) => i.id !== id)
        const playlists = st.playlists.map((p) => ({ ...p, itemIds: p.itemIds.filter((x) => x !== id) }))
        return {
          items,
          playlists,
          activeItemId: st.activeItemId === id ? items[0]?.id ?? null : st.activeItemId
        }
      })
      void get().refreshLibrary()
    },

    async deleteItems(ids) {
      const gone = new Set<Id>()
      try {
        // One after another: each is its own entry in Recovery, and the library writes them in turn.
        for (const id of ids) {
          await api()['library:deleteItem'](id)
          gone.add(id)
        }
      } finally {
        set((st) => {
          const items = st.items.filter((i) => !gone.has(i.id))
          const playlists = st.playlists.map((p) => (p.itemIds.some((x) => gone.has(x)) ? { ...p, itemIds: p.itemIds.filter((x) => !gone.has(x)) } : p))
          return { items, playlists, activeItemId: st.activeItemId && gone.has(st.activeItemId) ? items[0]?.id ?? null : st.activeItemId }
        })
        void get().refreshLibrary()
      }
    },

    async duplicateItem(id) {
      const copy = await api()['library:duplicateItem'](id)
      set((st) => ({ items: [...st.items, copy] }))
      const pid = get().activePlaylistId
      if (pid) {
        const pl = get().playlists.find((p) => p.id === pid)
        if (pl) {
          const at = pl.itemIds.indexOf(id)
          const itemIds = pl.itemIds.slice()
          itemIds.splice(at < 0 ? itemIds.length : at + 1, 0, copy.id)
          await get().savePlaylist({ ...pl, itemIds })
        }
      }
    },

    async createItem(partial, opts) {
      const now = Date.now()
      /*
       * The default theme, unless the caller names one — and worn, not just
       * recorded. The id alone used to be stamped on the item while its slides
       * kept the factory gradient, so a church that chose its look in setup
       * never saw it on anything it made. A default whose theme has since been
       * deleted is no theme at all.
       */
      const theme = themeById(
        get().themes,
        partial?.themeId !== undefined ? partial.themeId : get().settings?.ui.defaultThemeId
      )
      const item: ServiceItem = {
        id: newId(),
        kind: 'presentation',
        name: 'Untitled item',
        color: '#8b9cf5',
        slides: [],
        tags: [],
        arrangement: null,
        folderId: null,
        createdAt: now,
        updatedAt: now,
        ...partial,
        themeId: theme?.id ?? null
      }
      item.slides = themeNewSlides(item.slides ?? [], theme)
      delete (item as Partial<ServiceItem> & { playlistId?: Id | null }).playlistId
      const saved = await api()['library:saveItem'](item)
      /*
       * Opens the new item on the deck unless the caller says otherwise.
       *
       * A background helper — "Add to quick outputs" making its container the
       * first time, the media dialog filing a stray drop — wants the library
       * entry and nothing else: switching the deck to it moved the operator
       * away from whatever they were running mid-service, for an item they
       * never asked to see.
       */
      const activate = opts?.activate !== false
      set((st) => ({
        items: [...st.items, saved],
        ...(activate ? { activeItemId: saved.id, selectedSlideIndex: 0 } : {})
      }))
      /*
       * Into the active playlist unless the caller says otherwise.
       *
       * A caller that asked the operator where the item goes passes
       * `playlistId` — including null, which means "the library only". Left
       * undefined, the old behaviour stands: whatever running order is open
       * gets it, which is what the quick paths in the slide grid want.
       */
      const pid = partial?.playlistId === undefined ? get().activePlaylistId : partial.playlistId
      const pl = pid ? get().playlists.find((p) => p.id === pid) : null
      if (pl) await get().savePlaylist({ ...pl, itemIds: [...pl.itemIds, saved.id] })
      return saved
    },

    async fileSlides(destination, slides, kind) {
      const { folderId, playlistId, itemId, newItemName } = destination
      let target = itemId ? get().items.find((i) => i.id === itemId) : undefined
      if (!target) {
        target = await get().createItem({
          name: newItemName,
          kind: kind ?? 'presentation',
          folderId,
          playlistId,
          color: kind === 'scripture' ? '#46a758' : '#8b9cf5'
        })
      } else if (playlistId) {
        // An existing item the operator also wants in this running order.
        const pl = get().playlists.find((p) => p.id === playlistId)
        if (pl && !pl.itemIds.includes(target.id)) {
          await get().savePlaylist({ ...pl, itemIds: [...pl.itemIds, target.id] })
        }
      }
      // A verse, a note or a transcript line made into a slide: made for this item.
      await get().addNewSlides(target.id, slides)
      const found = get().items.find((i) => i.id === target.id)
      return found ?? target
    },

    async addSlides(itemId, slides, at) {
      await get().updateItem(itemId, (item) => {
        const next = item.slides.slice()
        next.splice(at ?? next.length, 0, ...slides)
        return { ...item, slides: next }
      })
    },

    async addNewSlides(itemId, slides, at) {
      // The theme is read inside the write, so it is the item's as saved, not as last rendered.
      await get().updateItem(itemId, (item) => {
        const next = item.slides.slice()
        const theme = newSlideTheme(item.themeId, get().settings?.ui.defaultThemeId, (id) => themeById(get().themes, id))
        next.splice(at ?? next.length, 0, ...themeNewSlides(slides, theme))
        return { ...item, slides: next }
      })
    },

    async updateSlide(itemId, index, mutate) {
      await get().updateSlides(itemId, [index], mutate)
    },

    /**
     * Applies the same change to several slides in one write.
     *
     * Doing this as N separate updateSlide calls would mean N saves and N
     * re-renders, and each one reads the item fresh — so a caller looping over
     * a selection could race itself and lose changes.
     */
    async updateSlides(itemId, indices, mutate) {
      const wanted = new Set(indices)
      if (wanted.size === 0) return
      await get().updateItem(itemId, (item) => {
        const slides = item.slides.slice()
        let changed = false
        for (const index of wanted) {
          if (!slides[index]) continue
          slides[index] = mutate(slides[index], index)
          changed = true
        }
        return changed ? { ...item, slides } : item
      })
    },

    async removeSlide(itemId, index) {
      await get().updateItem(itemId, (item) => ({
        ...item,
        slides: item.slides.filter((_, i) => i !== index)
      }))
      set((st) => ({ selectedSlideIndex: Math.max(0, Math.min(st.selectedSlideIndex, index - 1)) }))
    },

    async moveSlide(itemId, from, to) {
      await get().updateItem(itemId, (item) => {
        const slides = item.slides.slice()
        const [moved] = slides.splice(from, 1)
        if (!moved) return item
        slides.splice(to, 0, moved)
        return { ...item, slides }
      })
      set({ selectedSlideIndex: to })
    },

    async savePlaylistFolder(folder) {
      const saved = await api()['library:savePlaylistFolder'](folder)
      set((st) => ({ playlistFolders: upsertBy(st.playlistFolders, saved) }))
      return saved
    },

    async deletePlaylistFolder(id) {
      await api()['library:deletePlaylistFolder'](id)
      await get().refreshLibrary()
    },

    /*
     * Shown where it was dropped at once; the library writes it and the next
     * change it announces carries the same order back.
     */
    async arrangePlaylists(places) {
      const at = new Map(places.map((p) => [`${p.kind}:${p.id}`, p]))
      set((st) => ({
        playlists: st.playlists.map((p) => {
          const place = at.get(`playlist:${p.id}`)
          if (!place) return p
          const { folderId: _was, ...rest } = p
          return { ...rest, ...(place.parentId ? { folderId: place.parentId } : {}), position: place.position }
        }),
        playlistFolders: st.playlistFolders.map((f) => {
          const place = at.get(`folder:${f.id}`)
          return place ? { ...f, parentId: place.parentId, position: place.position } : f
        })
      }))
      await api()['library:arrangePlaylists'](places)
    },

    async savePlaylist(p) {
      const saved = await api()['library:savePlaylist'](p)
      set((st) => ({
        playlists: st.playlists.some((x) => x.id === saved.id)
          ? st.playlists.map((x) => (x.id === saved.id ? saved : x))
          : [...st.playlists, saved]
      }))
    },

    async deletePlaylist(id) {
      await api()['library:deletePlaylist'](id)
      set((st) => {
        const playlists = st.playlists.filter((p) => p.id !== id)
        const wasActive = st.activePlaylistId === id
        /*
         * No guess at which playlist takes its place.
         *
         * Jumping to whatever is first in the list put the sidebar on a
         * stranger's running order while the deck kept showing the item that
         * had been open — list and deck disagreeing about what service was
         * on. "Nothing chosen" is honest; the deck is left exactly as it was,
         * since the item it shows was never deleted, only this playlist's
         * reference to it.
         */
        return { playlists, ...(wasActive ? { activePlaylistId: null } : {}) }
      })
    },

    async createPlaylist(name) {
      const now = Date.now()
      const pl: Playlist = { id: newId(), name, itemIds: [], createdAt: now, updatedAt: now }
      const saved = await api()['library:savePlaylist'](pl)
      /*
       * Shown in the sidebar, but the deck is left alone.
       *
       * This used to also null the active item to match the new playlist's
       * empty running order — blanking the deck of whatever was on it, live
       * service or not, for a playlist that has nothing to put there yet. The
       * running order below follows the new playlist, as an operator about to
       * fill it wants; the stage keeps showing whatever it was showing.
       */
      set((st) => ({
        playlists: [...st.playlists, saved],
        activePlaylistId: saved.id,
        libraryView: { kind: 'playlist' }
      }))
      return saved
    },

    async saveTheme(t) {
      const saved = await api()['library:saveTheme'](t)
      set((st) => ({
        themes: st.themes.some((x) => x.id === saved.id)
          ? st.themes.map((x) => (x.id === saved.id ? saved : x))
          : [...st.themes, saved]
      }))
    },

    async deleteTheme(id) {
      await api()['library:deleteTheme'](id)
      set((st) => ({ themes: st.themes.filter((t) => t.id !== id) }))
    },

    /* --------------------------------------------- props and messages */

    async saveProp(p) {
      const saved = await api()['props:save'](p)
      set((st) => ({ props: upsertBy(st.props, saved) }))
      return saved
    },

    async deleteProp(id) {
      await api()['props:delete'](id)
      set((st) => ({ props: st.props.filter((p) => p.id !== id) }))
    },

    async saveMessage(m) {
      const saved = await api()['messages:save'](m)
      set((st) => ({ messages: upsertBy(st.messages, saved) }))
      return saved
    },

    async deleteMessage(id) {
      await api()['messages:delete'](id)
      set((st) => ({ messages: st.messages.filter((m) => m.id !== id) }))
    },

    async saveMessageTheme(t) {
      const saved = await api()['messages:saveTheme'](t)
      set((st) => ({ messageThemes: upsertBy(st.messageThemes, saved) }))
      return saved
    },

    async deleteMessageTheme(id) {
      await api()['messages:deleteTheme'](id)
      set((st) => ({ messageThemes: st.messageThemes.filter((t) => t.id !== id) }))
    },

    openOverlayEditor: (kind, id) => set({ overlayEditor: { kind, id } }),
    closeOverlayEditor: () => set({ overlayEditor: null }),

    async saveStageLayout(l) {
      const saved = await api()['library:saveStageLayout'](l)
      set((st) => ({ stageLayouts: upsertBy(st.stageLayouts, saved) }))
      return saved
    },

    async deleteStageLayout(id) {
      await api()['library:deleteStageLayout'](id)
      set((st) => ({ stageLayouts: st.stageLayouts.filter((l) => l.id !== id) }))
    },

    async duplicateStageLayout(id) {
      const copy = await api()['library:duplicateStageLayout'](id)
      set((st) => ({ stageLayouts: upsertBy(st.stageLayouts, copy) }))
      return copy
    },

    openStageEditor: (layoutId = null, outputId = null) => set({ stageEditor: { layoutId, outputId } }),
    closeStageEditor: () => set({ stageEditor: null }),

    async applyTheme(itemId, themeId) {
      const theme = get().themes.find((t) => t.id === themeId)
      if (!theme) return
      // Its layers and text position too, not only the background and style.
      await get().updateItem(itemId, (item) => ({
        ...item,
        themeId,
        slides: item.slides.map((sl) => themeItemSlide(sl, theme))
      }))
    },

    async saveTemplate(t) {
      const saved = await api()['library:saveTemplate'](t)
      set((st) => ({
        templates: st.templates.some((x) => x.id === saved.id)
          ? st.templates.map((x) => (x.id === saved.id ? saved : x))
          : [...st.templates, saved]
      }))
    },

    async deleteTemplate(id) {
      await api()['library:deleteTemplate'](id)
      set((st) => ({ templates: st.templates.filter((t) => t.id !== id) }))
    },

    async saveLayout(l) {
      const saved = await api()['library:saveLayout'](l)
      set((st) => ({
        layouts: st.layouts.some((x) => x.id === saved.id)
          ? st.layouts.map((x) => (x.id === saved.id ? saved : x))
          : [...st.layouts, saved]
      }))
    },

    async saveSchedule(sch) {
      const saved = await api()['library:saveSchedule'](sch)
      set((st) => ({
        schedule: saved,
        schedules: st.schedules.some((x) => x.id === saved.id)
          ? st.schedules.map((x) => (x.id === saved.id ? saved : x))
          : [...st.schedules, saved]
      }))
      await api()['timer:setSchedule'](saved)
    },

    /* ------------------------------------------------------- output */

    async goLive(content, key, opts) {
      await api()['program:show'](content, opts)
      set({ liveKey: key ?? null })
    },

    async goLiveSlide(itemId, index) {
      const item = get().items.find((i) => i.id === itemId)
      const slide = item?.slides[index]
      if (!item || !slide) return
      await get().goLive({ type: 'slide', itemId, slideIndex: index, slide }, `${itemId}:${index}`)
      set({ activeItemId: itemId, selectedSlideIndex: index })
    },

    async clearLive() {
      await api()['program:clear']()
      set({ liveKey: null })
    },

    async showMedia(media) {
      await api()['program:showMedia'](media)
    },

    async clearMedia() {
      await api()['program:clearMedia']()
    },

    async clearSlide() {
      await api()['program:clearSlide']()
      // Only the slide layer went down, so only the slide pointer is stale.
      set({ liveKey: null })
    },

    async clearProps() {
      await api()['program:clearProps']()
    },

    async clearMessages() {
      await api()['program:clearMessages']()
    },

    async clearVideoInput() {
      await api()['program:clearVideoInput']()
    },

    async clearAudio() {
      await api()['program:clearAudio']()
    },

    async setAudience(live) {
      await api()['program:setLive'](live)
    },

    /*
     * Where the congregation actually is, not where this window last put them.
     *
     * `liveKey` records what THIS renderer sent. The program also advances
     * from elsewhere — auto-live detection, the LAN remote, a sync peer, a
     * click in another window — and none of that touches it, so the next arrow
     * press stepped on from a stale index and jumped the congregation back to
     * a slide they had already left. The live program content is the truth.
     */
    liveSlideAt() {
      const { program, liveKey, activeItemId, selectedSlideIndex } = get()
      const content = program.content
      if (content?.type === 'slide') return { itemId: content.itemId, index: content.slideIndex }
      if (liveKey) {
        const [itemId, index] = liveKey.split(':')
        return { itemId, index: Number(index) }
      }
      return { itemId: activeItemId, index: selectedSlideIndex }
    },

    async nextSlide() {
      const { itemId, index: cur } = get().liveSlideAt()
      const item = get().items.find((i) => i.id === itemId)
      if (!item) return
      if (cur + 1 < item.slides.length) return get().goLiveSlide(item.id, cur + 1)
      // Roll onto the next item in the playlist.
      const pl = get().playlists.find((p) => p.id === get().activePlaylistId)
      if (!pl) return
      const next = pl.itemIds[pl.itemIds.indexOf(item.id) + 1]
      if (next) await get().goLiveSlide(next, 0)
    },

    async prevSlide() {
      const { itemId, index: cur } = get().liveSlideAt()
      const item = get().items.find((i) => i.id === itemId)
      if (!item) return
      if (cur - 1 >= 0) return get().goLiveSlide(item.id, cur - 1)
      const pl = get().playlists.find((p) => p.id === get().activePlaylistId)
      if (!pl) return
      const prev = pl.itemIds[pl.itemIds.indexOf(item.id) - 1]
      const prevItem = get().items.find((i) => i.id === prev)
      if (prevItem) await get().goLiveSlide(prevItem.id, Math.max(0, prevItem.slides.length - 1))
    },

    /*
     * On the Bible screen the arrows and the next and previous slide keys are
     * the verses'. They stepped the presentation's slides there, so an operator
     * moving through a chapter put the sermon's next slide up instead (12 Oct).
     * With a verse up, the one beside it goes up, into the next or previous
     * chapter at the ends, as "next verse" does when spoken. With none up,
     * the chapter browser's selection moves, and nothing goes up.
     */
    async stepVerse(delta) {
      const up = get().program.content
      if (up?.type !== 'scripture' || up.verses.length === 0) {
        get().moveVerse(delta)
        return
      }
      const anchor = delta > 0 ? up.verses[up.verses.length - 1]! : up.verses[0]!
      const translation = up.translation || anchor.translation || get().translation
      /*
       * The Bible store clamps a chapter past the book's last to the last, so
       * the chapter after Matthew 28 came back as Matthew 28, and → on 28:20
       * put 28:1 up. A chapter that comes back as another is the end of the
       * book, and the verse up stays. The neighbour is looked for in the whole
       * chapter, so a verse the translation leaves out is stepped over.
       */
      const chapter = async (n: number): Promise<Verse[]> => {
        if (n < 1) return []
        const verses = await api()['bible:chapter'](translation, anchor.book, n).catch(() => [] as Verse[])
        return verses.filter((v) => v.chapter === n)
      }
      const here = await chapter(anchor.chapter)
      let next =
        delta > 0
          ? here.filter((v) => v.verse > anchor.verse).slice(0, 1)
          : here.filter((v) => v.verse < anchor.verse).slice(-1)
      if (next.length === 0) {
        next = delta > 0 ? (await chapter(anchor.chapter + 1)).slice(0, 1) : (await chapter(anchor.chapter - 1)).slice(-1)
      }
      if (next.length === 0) return
      await get().goLive({ type: 'scripture', verses: next, ref: next[0]!.ref, translation: next[0]!.translation || translation }, null)
    },

    moveVerse(delta) {
      const { verseTab, chapterVerses, currentVerseIndex, program, translation } = get()
      if (verseTab !== 'bible' || chapterVerses.length === 0) return
      const next = Math.max(0, Math.min(chapterVerses.length - 1, currentVerseIndex + delta))
      set({ currentVerseIndex: next })
      /*
       * Walking the chapter with a verse up changes the verse up, as
       * ProPresenter's Bible does: an arrow, then Enter, for every verse of a
       * reading was a key too many (12 Oct). With nothing up it stays a
       * selection, so looking ahead before the service puts nothing on screen.
       */
      const verse = chapterVerses[next]
      if (next === currentVerseIndex || !verse || program.content?.type !== 'scripture') return
      if (program.content.verses.length === 1 && program.content.verses[0]!.ref === verse.ref) return
      void get()
        .goLive({ type: 'scripture', verses: [verse], ref: verse.ref, translation: verse.translation || translation }, null)
        .catch(() => undefined)
    },

    async setDisplay(id) {
      await api()['program:setDisplay'](id)
    },

    /* ------------------------------------------------ transcription */

    async toggleTranscription() {
      const st = get().transcription.state
      if (st === 'listening' || st === 'starting') await api()['transcribe:stop']()
      else await api()['transcribe:start']()
    },

    async newTranscriptSession() {
      await api()['transcribe:newSession']()
      set({ transcript: [], detections: [], aiNotes: [], requests: [] })
    },

    setDetFilter: (detFilter) => set({ detFilter }),
    /*
     * Auto live, on or off, whether or not the app is running the service.
     *
     * It was held on while a service ran, so the only way to take the screens
     * back was to stop the service (8 Oct). Off, the service is still followed
     * but nothing goes up by itself: verses and notes are held here, and the
     * director, told of it, holds songs and the followed presentation.
     */
    setAutoLive: (autoLive) => {
      set({ autoLive })
      void api()['director:autoLive'](autoLive).catch(() => undefined)
    },
    starDetection: (id) =>
      set((st) => ({
        detections: st.detections.map((d) => (d.id === id ? { ...d, starred: !d.starred } : d))
      })),
    setTranscriptQuery: (transcriptQuery) => set({ transcriptQuery }),
    setAutoScroll: (autoScroll) => set({ autoScroll }),

    /* ---------------------------------------------------- scripture */

    async setTranslation(t) {
      set({ translation: t })
      await get().patchSettings({ bible: { defaultTranslation: t } })
      await get().loadChapter(get().bibleRef)
    },

    async runSearch(query, force) {
      const q = query.trim()
      if (!q) return
      const id = newId()
      set((st) => ({ chatEntries: [...st.chatEntries, { id, query: q, results: [], at: Date.now(), loading: true }] }))
      try {
        const local = force ? force === 'offline' : get().bibleSearchLocal
        const results = await api()['bible:search']({
          text: q,
          translation: get().translation,
          mode: local ? 'text' : 'ai',
          threshold: get().settings?.bible.threshold ?? 80,
          limit: 40
        })
        set((st) => ({
          chatEntries: st.chatEntries.map((e) => (e.id === id ? { ...e, results, loading: false } : e))
        }))
      } catch (err) {
        set((st) => ({
          chatEntries: st.chatEntries.map((e) =>
            e.id === id ? { ...e, loading: false, error: err instanceof Error ? err.message : String(err) } : e
          )
        }))
      }
    },

    async loadChapter(ref) {
      try {
        const refs = await api()['bible:parseRef'](ref)
        const parsed = refs[0]
        if (!parsed) return
        const verses = await api()['bible:chapter'](get().translation, parsed.book, parsed.chapter)
        set({
          chapterVerses: verses,
          bibleRef: ref,
          currentVerseIndex: parsed.verse ? Math.max(0, parsed.verse - 1) : 0
        })
        /*
         * Where the operator got to is worth keeping. The browser reopens
         * here next launch rather than on a chapter chosen at build time.
         */
        if (ref !== get().settings?.bible.lastChapter) {
          void get().patchSettings({ bible: { lastChapter: ref } })
        }
      } catch {
        /* leave the previous chapter in place on a bad reference */
      }
    },

    setBibleRef: (bibleRef) => set({ bibleRef }),
    setCurrentVerse: (currentVerseIndex) => set({ currentVerseIndex }),
    /*
     * Online/offline is a setting, so setting it has to write it down.
     *
     * This used to change the store alone. The Bible and Chat tabs flipped
     * their own copy while Settings › Bible & AI went on saying the opposite —
     * and the next `settings:changed` re-derived the field and put the toggle
     * back where it had been. Settings wrote both, which is why it looked
     * one-way rather than broken.
     */
    setBibleSearchLocal: (bibleSearchLocal) => {
      set({ bibleSearchLocal })
      void get().patchSettings({ bible: { searchMode: bibleSearchLocal ? 'offline' : 'online' } })
    },
    setUpdateHistory: (updateHistory) => {
      set({ updateHistory })
      void get().patchSettings({ bible: { updateHistory } })
    },
    clearHistory: () => set({ chatEntries: [] }),
    addToHistory: (query, verses) => {
      if (verses.length === 0) return
      set((st) => {
        const last = st.chatEntries[st.chatEntries.length - 1]
        if (last && last.query === query && !last.loading) return st
        const results = verses.map((verse) => ({ verse, score: 100, highlights: [], matchedBy: 'reference' as const }))
        return { chatEntries: [...st.chatEntries, { id: newId(), query, results, at: Date.now() }] }
      })
    },

    /* -------------------------------------------------------- timer */

    async refreshTimer() {
      set({ timer: await api()['timer:state']() })
    },

    editTimer: (patch) => set((st) => ({ timerDraft: pendingDraft({ ...st.timerDraft, ...patch }, st.timer) })),

    async resetTimer() {
      const draft = get().timerDraft
      if (draft) await api()['timer:set'](draft)
      await api()['timer:reset']()
      set({ timerDraft: null })
      await get().refreshTimer()
    },

    /* ----------------------------------------------------- overlays */

    setOverlay: (patch) => set(patch as Partial<AppState>),

    closeOverlays: (keepUnsaved) =>
      set((st) => ({
        searchOpen: false,
        layoutOpen: false,
        mediaModal: null,
        translationsModal: false,
        quickImportOpen: false,
        quickTimerOpen: false,
        draftRecoveryOpen: false,
        transcriptHistoryOpen: false,
        compareOpen: null,
        quickEdit: null,
        shortcutsOpen: false,
        updateOpen: false,
        /*
         * With `keepUnsaved` the slide editor holding edits not yet saved stays:
         * Escape on the palette above it, or the assistant closing windows, took
         * its drafts with it. It leaves by its own question ("Discard unsaved changes?").
         */
        ...(keepUnsaved === true && st.editorOpen && st.unsavedWork.includes('slide-editor')
          ? {}
          : { editorOpen: false, editorThemeId: null })
      })),

    openEditor: (itemId, slideIndex) =>
      set((st) => ({
        editorOpen: true,
        editorItemId: itemId ?? st.activeItemId,
        editorThemeId: null,
        selectedSlideIndex: slideIndex ?? st.selectedSlideIndex
      })),

    openThemeEditor: (themeId) => set({ editorOpen: true, editorThemeId: themeId, editorItemId: null }),

    /* ---------------------------------------------------- assistant */

    async sendAssistant(prompt) {
      const attachments = get().assistantAttachments.filter((a) => !a.error)
      const userMsg: AssistantMessage = { id: newId(), role: 'user', text: prompt, ...(attachments.length ? { attachments } : {}) }
      const pendingId = newId()
      assistantStopped = false
      set((st) => ({
        assistantMessages: [...st.assistantMessages, userMsg, { id: pendingId, role: 'assistant', text: '', pending: true }],
        assistantBusy: true,
        assistantProgress: null,
        assistantAttachments: []
      }))
      const st = get()
      const conversationId = st.assistantConversationId
      try {
        const item = st.items.find((i) => i.id === st.activeItemId)
        const context = {
          screen: st.screen,
          ...(st.screen === 'settings' ? { settingsPage: st.settingsPage } : {}),
          activeItem: item ? { id: item.id, name: item.name, slides: item.slides.length } : null,
          selectedSlideIndex: st.selectedSlideIndex,
          openPlaylist: (() => {
            const pl = st.playlists.find((p) => p.id === st.activePlaylistId)
            return pl ? { id: pl.id, name: pl.name } : null
          })(),
          translation: st.translation,
          timerSchedule: st.schedule ? { id: st.schedule.id, name: st.schedule.name } : null,
          ...assistantWindowFacts(st),
          transcriptTail: st.transcript.slice(-6).map((l) => l.text),
          attachments: attachments.map((a) => a.id)
        }
        const res = await api()['ai:assistant'](prompt, context, conversationId)
        // A secret typed into the question is not kept on screen either.
        if (res.redacted) {
          set((s2) => ({ assistantMessages: s2.assistantMessages.map((m) => (m.id === userMsg.id ? { ...m, text: res.redacted as string } : m)) }))
        }
        await followAssistant(conversationId, pendingId, res)
      } catch (err) {
        set((s2) => ({
          assistantMessages: s2.assistantMessages.map((m) =>
            m.id === pendingId
              ? { ...m, pending: false, text: `Could not reach the assistant. ${err instanceof Error ? err.message : ''}`.trim() }
              : m
          ),
          assistantBusy: false,
          assistantProgress: null
        }))
      }
    },

    async answerAssistant(messageId, accepted) {
      const message = get().assistantMessages.find((m) => m.id === messageId)
      const card = message?.confirm
      if (!card || card.answer || get().assistantBusy) return
      const conversationId = get().assistantConversationId
      const pendingId = newId()
      assistantStopped = false
      set((st) => ({
        assistantMessages: [
          ...st.assistantMessages.map((m) => (m.id === messageId ? { ...m, confirm: { ...card, answer: accepted ? ('yes' as const) : ('no' as const) } } : m)),
          { id: pendingId, role: 'assistant' as const, text: '', pending: true }
        ],
        assistantBusy: true,
        assistantProgress: null
      }))
      try {
        const res = await api()['ai:assistantConfirm'](conversationId, card.id, accepted)
        await followAssistant(conversationId, pendingId, res)
      } catch (err) {
        set((s2) => ({
          assistantMessages: s2.assistantMessages.map((m) =>
            m.id === pendingId ? { ...m, pending: false, text: `Could not reach the assistant. ${err instanceof Error ? err.message : ''}`.trim() } : m
          ),
          assistantBusy: false,
          assistantProgress: null
        }))
      }
    },

    stopAssistant() {
      if (!get().assistantBusy) return
      assistantStopped = true
      set({ assistantProgress: 'Stopping…' })
      void api()['ai:assistantStop'](get().assistantConversationId).catch(() => undefined)
    },

    async attachToAssistant(paths) {
      const wanted = paths.filter((p) => typeof p === 'string' && p)
      if (!wanted.length) return
      const added = await api()['ai:assistantAttach'](get().assistantConversationId, wanted)
      set((st) => ({ assistantAttachments: [...st.assistantAttachments, ...added] }))
    },

    removeAssistantAttachment: (id) => set((st) => ({ assistantAttachments: st.assistantAttachments.filter((a) => a.id !== id) })),

    clearAssistant: () => set({ assistantMessages: [], assistantConversationId: newId(), assistantAttachments: [], assistantProgress: null }),

    /* ------------------------------------------- ProPresenter import */

    async runProPresenterSync(path, selection) {
      // A second Import while one is running would leave two syncs writing the
      // same library and one Stop button between them.
      if (get().proPresenter.running) return
      // The previous run's bar and counts go first. The sync coalesces its
      // progress to about eight events a second, so without this the page
      // shows the last import's totals for the first 120 ms of this one.
      set({ proPresenter: { running: true, path, progress: null, result: null } })
      try {
        const result = await api()['propresenter:sync'](path, selection)
        set({ proPresenter: { running: false, path, progress: null, result } })
      } catch (err) {
        set({
          proPresenter: {
            running: false,
            path,
            progress: null,
            result: {
              ...emptyProPresenterResult,
              reason: err instanceof Error ? err.message : String(err)
            }
          }
        })
      }
    },

    async cancelProPresenterSync() {
      await api()['propresenter:cancelSync']()
    },

    /* -------------------------------------------------------- infra */

    async refreshServer() {
      set({ server: await api()['server:status']() })
    },

    async refreshProviders(fresh) {
      try {
        const [providers, reach] = await Promise.all([api()['ai:providers'](fresh === true), api()['ai:reach']()])
        set({ aiProviders: providers, aiReach: reach })
      } catch {
        set({ aiProviders: [] })
      }
    }
  }))
)

/** Set by Stop: the window runs no more of the assistant's calls and asks it nothing more. */
let assistantStopped = false

/** More legs than any request needs; a loop that reaches it is stopped rather than left running. */
const MAX_ASSISTANT_LEGS = 40

/**
 * Follows an assistant reply to its end.
 *
 * A reply either answers, holds actions for the operator's yes, or hands the
 * window calls only it can make (devices, recording, navigation). Those are
 * carried out here, their results go back, and the assistant carries on —
 * until it answers or asks. Every step lands in the reply's log as it
 * happens, so the operator watches the work rather than a spinner.
 */
async function followAssistant(conversationId: string, messageId: Id, first: AssistantReply): Promise<void> {
  const patch = (fn: (m: AssistantMessage) => AssistantMessage): void =>
    useStore.setState((st) => ({ assistantMessages: st.assistantMessages.map((m) => (m.id === messageId ? fn(m) : m)) }))
  let res = first
  for (let leg = 0; leg < MAX_ASSISTANT_LEGS; leg++) {
    const calls = res.actions ?? []
    const waiting = calls.some((c) => c.id)
    patch((m) => ({
      ...m,
      text: res.text || m.text,
      log: [...(m.log ?? []), ...(res.log ?? [])],
      ...(res.confirm ? { confirm: res.confirm } : {})
    }))
    const results: AiToolResult[] = []
    for (const call of calls) {
      if (assistantStopped && call.id) {
        results.push({ id: call.id, name: call.name, ok: false, error: 'Stopped by the operator.' })
        continue
      }
      const outcome = await runAssistantCall(call)
      if (call.id) results.push({ id: call.id, name: call.name, ok: outcome.ok, result: outcome.result, error: outcome.error })
    }
    if (!waiting || res.confirm) break
    if (useStore.getState().assistantConversationId !== conversationId) return
    res = await window.autosermon['ai:assistantResult'](conversationId, results)
  }
  // A reply that is only a confirmation card needs no words: the card asks.
  patch((m) => ({ ...m, pending: false, text: m.text || (m.confirm ? '' : assistantStopped ? 'Stopped.' : 'Done.') }))
  useStore.setState({ assistantBusy: false, assistantProgress: null })
}

/* ------------------------------------------------------- selectors */

export const useActiveItem = (): ServiceItem | null => {
  const id = useStore((s) => s.activeItemId)
  const items = useStore((s) => s.items)
  return items.find((i) => i.id === id) ?? null
}

export const useActivePlaylistItems = (): ServiceItem[] => {
  const pid = useStore((s) => s.activePlaylistId)
  const playlists = useStore((s) => s.playlists)
  const items = useStore((s) => s.items)
  const pl = playlists.find((p) => p.id === pid)
  if (!pl) return items
  return pl.itemIds.map((id) => items.find((i) => i.id === id)).filter((x): x is ServiceItem => !!x)
}
