/**
 * Application store.
 *
 * One Zustand store, organised into slices by domain. Screens read narrow
 * selectors; all mutation goes through the actions here so IPC round-trips and
 * optimistic UI stay in one place.
 */
import { appLanguage, tr } from '@shared/i18n'
import { create, type StoreApi } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { signedOutAccount, type AccountState } from '@shared/entitlements'
import { segmentSings, segmentSpeaks } from '@shared/types'
import { itemSize, slidesInSize, withSize } from '@shared/sizes'
import { speak } from '@/lib/language'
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
  AppTimer,
  Background,
  HeardRequest,
  Detection,
  DirectorState,
  DisplayInfo,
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
  Macro,
  MacroCollection,
  TextTemplate,
  Theme,
  ThemeCategory,
  TimerState,
  TranscriptLine,
  TranscriptionStatus,
  Verse
} from '@shared/types'
import type {
  DeepPartial,
  LibraryParts,
  ProPresenterSelection,
  ProPresenterSyncResult,
  ServerStatus,
  WindowResume
} from '@shared/ipc'
import { passageOf, takesReadingBack } from '@shared/passage'
import { stepSlide } from '@shared/stage'
import { newId } from '@/lib/id'
import { leavingPage } from '@/lib/leavingPage'
import { adoptLegacyTimerOptions } from '@/lib/timerOptions'
import { leftTabFrom, shownList, type LeftTab, type LibraryView } from '@/lib/librarySidebar'
import { entryAt, firstItemOf, itemLookup, stepEntry } from '@/lib/runningOrder'
import { savesUnderWay } from '@/lib/savesUnderWay'
import { shareItem, shareItems, shareList, shareRecord } from '@/lib/share'
import { slideIndexIn } from '@/lib/live'
import { runAssistantCall } from '@/overlays/assistant/windowActions'
import { primePosters } from '@/components/slide/posters'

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
/** How soon after a verse another verse of its chapter must replace it for that to be a revised number (see autoLiveIsNew). */
export const AUTO_LIVE_REVISED_MS = 5_000
/** The app's latest decision, and the verses that have already come back once, per set of decisions. */
const decisionOrder = new WeakMap<Map<string, number>, { last: { ref: string; at: number } | null; returned: Set<string> }>()
const refChapter = (ref: string): string => (ref.split(':')[0] ?? '').trim().toLowerCase()

/**
 * Whether the app may put this reference up on its own account now.
 *
 * Exported for the test: everything else about auto live is decided inside a
 * subscription that needs a running app around it.
 */
export const autoLiveIsNew = (ref: string, at: number, decided = autoLivedAt, saidAgain = false): boolean => {
  const order = decisionOrder.get(decided) ?? { last: null, returned: new Set<string>() }
  decisionOrder.set(decided, order)
  const before = decided.get(ref)
  /*
   * Except a reference the words just heard name again, after the app has put
   * up another since: the preacher has gone back to it.
   *
   * `saidAgain` is the unsettled words' detection, which is raised only for
   * what the newest words name, never for a reference the settled paragraphs
   * still hold. On 8 Dec (verse audit) "we will go first to Matthew 17, 20",
   * "today our focus is going to be on Daniel chapter three verse twenty
   * five" and "Isaiah chapter 1, verse 19, like I said" were each refused as
   * decided already, and the screens kept the verse that had followed them.
   * The settled words' re-raise of a passage being read stays refused, which
   * is what this rule was made for (Matthew 14:29-30 below).
   *
   * Or a settled one named in the words that just settled (Detection.saidNow).
   * On 19 Jul (verse audit, 9 Dec) the texts were listed, "1 Corinthians 3:11,
   * Psalm 11:3, Matthew 7:24 to 27", and then read one by one under their
   * names; the second naming of each came only in the settled words, and was
   * refused while Matthew 7 stood on the screens.
   */
  const returnedTo = saidAgain && order.last !== null && order.last.ref !== ref
  if (before !== undefined && at - before < AUTO_LIVE_AGAIN_MS && !returnedTo) {
    /*
     * Except a verse another verse of its chapter replaced within seconds,
     * said again: its number was being revised, not the sermon moving on.
     *
     * On 29 Nov the preacher said "Psalm eighteen from verse four. Psalm 18
     * from verse 44." The unsettled words heard forty four and put 18:44 up,
     * the settled words read four a second later and put 18:4 up, and when he
     * said 44 again it was refused as decided already: the screens kept 18:4
     * while the church read 18:44. Once: the verse it displaced cannot come
     * back the same way, so two readings of one number cannot take turns.
     */
    const last = order.last
    const revised =
      last !== null &&
      last.ref !== ref &&
      !order.returned.has(ref) &&
      refChapter(last.ref) === refChapter(ref) &&
      last.at - before <= AUTO_LIVE_REVISED_MS
    if (!revised) return false
    order.returned.add(ref)
    order.returned.add(last.ref)
  }
  decided.set(ref, at)
  order.last = { ref, at }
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
 * copy being current. With the director off the schedule still knows which
 * item is running, and a church that only runs the clock should get the same
 * behaviour; there the renderer's schedule is the one that was loaded.
 */
/** The item of the last slide on the screens, through any verse or note shown since. */
let liveSlideItemId: Id | null = null

/**
 * Library changes heard before the library first arrived.
 *
 * Boot reads the library while the window already listens for changes, and
 * its answer can be older than one that arrived meanwhile (a file opened from
 * outside at launch is imported just then). Reading each change as it came
 * would fetch items before there were any to keep, which is the whole library
 * again; so they are gathered here and read once, after boot's own answer.
 */
const heardEarly = { all: false, collections: new Set<LibraryCollection>(), itemIds: new Set<Id>(), anyItem: false }

const hearEarly = (collections?: LibraryCollection[], itemIds?: Id[] | null): void => {
  if (!collections) {
    heardEarly.all = true
    return
  }
  for (const c of collections) heardEarly.collections.add(c)
  if (!collections.includes('items')) return
  if (itemIds) for (const id of itemIds) heardEarly.itemIds.add(id)
  else heardEarly.anyItem = true
}

/** Reads, once, whatever was heard before the library arrived, and forgets it. */
const readHeardEarly = (refresh: (collections?: LibraryCollection[], itemIds?: Id[] | null) => Promise<void>): void => {
  const { all, collections, itemIds, anyItem } = heardEarly
  heardEarly.all = false
  heardEarly.collections = new Set()
  heardEarly.itemIds = new Set()
  heardEarly.anyItem = false
  if (all) void refresh()
  else if (collections.size > 0) void refresh([...collections], anyItem ? null : [...itemIds])
}

/** The saves of items that are on show before the library has them: updateItem's and updateItems'. */
const itemSaves = savesUnderWay()

/** What refreshLibrary is passed to make the media read itself, rather than join one (sharedMediaRead). */
const MEDIA_READ: LibraryCollection[] = ['media']

/** The media read on its way to main, and the one waiting behind it that later asks share. */
let mediaReading: Promise<void> | null = null
let mediaQueued: Promise<void> | null = null

/*
 * Every media change announces ['media'], and Fit or a move on a selection is
 * one change per file: a hundred files read the whole media list a hundred
 * times. A read asked for while one is on its way waits for it, and everything
 * asked meanwhile shares that one. It is sent after each of them asked, so a
 * caller that awaits it after its own change sees that change; one already on
 * its way is never shared, since it may have left before the change was made.
 */
const sharedMediaRead = (read: () => Promise<void>): Promise<void> => {
  if (mediaQueued) return mediaQueued
  const ahead = mediaReading
  mediaQueued = (async () => {
    // At least a microtask: asks made in the same task share this read too.
    await (ahead ? ahead.catch(() => undefined) : Promise.resolve())
    // Only one waits at a time, so the one waiting is this; asks from now on wait behind it.
    mediaReading = mediaQueued
    mediaQueued = null
    try {
      await read()
    } finally {
      mediaReading = null
    }
  })()
  return mediaQueued
}

/** The library's lists other than the items, as the store and main's replies both name them. */
const LIBRARY_LISTS = [
  'playlists',
  'folders',
  'themes',
  'themeCategories',
  'templates',
  'schedules',
  'media',
  'mediaFolders',
  'props',
  'messages',
  'messageThemes',
  'stageLayouts',
  'macros',
  'macroCollections',
  'timers',
  'playlistFolders',
  'deleted'
] as const

/**
 * What main sent of the lists other than the items, as the changes to make:
 * only a list that changed, and in it every record that did not kept as the
 * object already held, so what is drawn from it is not drawn again.
 */
const adoptedLists = (st: AppState, got: Partial<Pick<AppState, (typeof LIBRARY_LISTS)[number]>>): Partial<AppState> => {
  const next: Partial<AppState> = {}
  const into = next as Record<string, unknown>
  for (const key of LIBRARY_LISTS) {
    const incoming = got[key] as Array<{ id: Id }> | undefined
    if (!incoming) continue
    const kept = shareList(st[key] as Array<{ id: Id }>, incoming)
    if (kept !== st[key]) into[key] = kept
  }
  /*
   * The loaded schedule follows its library copy: the timer writes an
   * adjustment or a fired trigger back there, from whichever screen started
   * the session, and the Schedule screen has to show it — and must not save its
   * older copy over it on the next edit.
   */
  const loaded = st.schedule
  if (got.schedules && loaded) {
    const copy = shareRecord(loaded, (next.schedules ?? st.schedules).find((x) => x.id === loaded.id) ?? loaded)
    if (copy !== loaded) next.schedule = copy
  }
  return next
}

/** One frame painted, or a tenth of a second where frames are not being drawn (a minimised window). */
const afterPaint = (): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => resolve()
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(done, 0))
    setTimeout(done, 100)
  })

/**
 * The library the window is drawn with at start: everything but the items
 * and the media, which are most of its weight and follow (`readItems`).
 * 'items' with no ids brings only their order.
 */
const SHELL_PARTS: LibraryCollection[] = [
  'items',
  'playlists',
  'folders',
  'themes',
  'themeCategories',
  'templates',
  'schedules',
  'props',
  'messages',
  'messageThemes',
  'stageLayouts',
  'macros',
  'macroCollections',
  'timers',
  'playlistFolders',
  'trash'
]

/** Items asked for in one request at start. */
const ITEMS_PER_READ = 250

/**
 * Every item, in the library's order, read in pieces. The whole library in
 * one answer — about 28 MB for 3,000 songs — was one long task here, and a
 * click made meanwhile waited for it; each piece is a task of its own.
 */
const readItems = async (order: readonly Id[]): Promise<ServiceItem[]> => {
  const reads: Array<Promise<LibraryParts>> = []
  for (let i = 0; i < order.length; i += ITEMS_PER_READ) {
    reads.push(api()['library:parts'](['items'], order.slice(i, i + ITEMS_PER_READ)))
  }
  const byId = new Map<Id, ServiceItem>()
  for (const part of await Promise.all(reads)) for (const item of part.changedItems ?? []) byId.set(item.id, item)
  // One deleted meanwhile is left out; one added meanwhile comes with its own change, read once these are in.
  return order.flatMap((id) => byId.get(id) ?? [])
}

/** While the boot reads the items and the media: settles once it has them, or has given up on them. */
let itemsComing: Promise<unknown> | null = null

/**
 * The boot under way. React's strict mode runs the window's first effect
 * twice in development, and the second boot read the library again and was
 * answered by main as a window started again, Auto live and all. A call made
 * while one runs shares it.
 */
let booting: Promise<void> | null = null

/**
 * The browse position goes into settings a moment after it stops moving.
 *
 * Each chapter opened was a settings write, and every write goes to every
 * window and every phone; following a reading verse by verse into the next
 * chapters wrote on the live path, just after each verse went up.
 */
const LAST_CHAPTER_SAVE_MS = 1500
let lastChapterTimer: ReturnType<typeof setTimeout> | null = null
/** The reference waiting to be written, or null when nothing is. */
let lastChapterPending: string | null = null
/** The last one this window wrote, to tell its own change from one made elsewhere. */
let lastChapterWritten: string | null = null

const dropLastChapter = (): void => {
  if (lastChapterTimer) clearTimeout(lastChapterTimer)
  lastChapterTimer = null
  lastChapterPending = null
}

/** Writes the browse position now, if one is waiting: when it settles, and as the window goes. */
const saveLastChapter = (): void => {
  const ref = lastChapterPending
  dropLastChapter()
  const st = useStore.getState()
  if (ref === null || ref === st.settings?.bible.lastChapter) return
  lastChapterWritten = ref
  void st.patchSettings({ bible: { lastChapter: ref } }).catch(() => undefined)
}

/**
 * A position written from elsewhere while one waits here — the assistant, a
 * restored backup — is the newer of the two, and the one waiting is let go.
 */
const heardLastChapter = (ref: string, before: string | undefined): void => {
  if (lastChapterPending !== null && ref !== before && ref !== lastChapterWritten) dropLastChapter()
}

/**
 * A typed reference with its book written out: "ez 3:5" read as Ezra is
 * "Ezra 3:5". The chapter and verse stay as typed.
 */
export const withBookName = (typed: string, book: string): string => {
  const m = /^\s*((?:[1-5]\.?\s*)?\p{L}[\p{L}\p{M}\s.'’-]*?)\s*(\d[\s\S]*)?$/u.exec(typed.replace(/[ªº°]/g, '. ').normalize('NFKC'))
  if (!m) return typed.trim()
  if (!m[2]) return book
  if (/^[\d\s:.–-]+$|:.*,/.test(m[2])) return `${book} ${m[2].trim()}`
  // Written another way in another language: "3장 16절", "3,16-18".
  const [chapter, verse, end] = m[2].match(/\d+/g) ?? []
  return `${book} ${chapter}${verse ? `:${verse}` : ''}${end ? `-${end}` : ''}`
}

/** The pages the desk opens on again. Settings is not one: it is visited, not worked in. */
const REOPENED_SCREENS: ReadonlySet<Screen> = new Set<Screen>(['verses', 'service', 'timer'])

/** The page open at the last close, if it is one the desk opens on and its feature is on. */
const lastScreenOf = (settings: Settings): Screen => {
  const page = settings.ui.lastOpen?.screen as Screen | undefined
  if (!page || !REOPENED_SCREENS.has(page)) return 'verses'
  if (page === 'timer' && settings.features?.timer === false) return 'verses'
  return page
}

/** The item open at the last close, where it still is: in that playlist at that place, else anywhere in it. */
const lastItemOf = (
  playlist: Playlist | undefined,
  items: readonly ServiceItem[],
  last: Settings['ui']['lastOpen'] | undefined
): { id: Id; at: number | undefined } | null => {
  const id = last?.itemId
  if (!id || !items.some((i) => i.id === id)) return null
  if (playlist) {
    if (typeof last.entry === 'number' && playlist.itemIds[last.entry] === id) return { id, at: last.entry }
    const at = playlist.itemIds.indexOf(id)
    if (at >= 0) return { id, at }
  }
  // Opened from a library folder: it opens again on its own.
  return { id, at: undefined }
}

const keepLastChapter = (ref: string): void => {
  lastChapterPending = ref
  if (lastChapterTimer) clearTimeout(lastChapterTimer)
  lastChapterTimer = setTimeout(saveLastChapter, LAST_CHAPTER_SAVE_MS)
  // Closing the window, or the app, still writes one not yet written. The same listener added again is not added twice.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', saveLastChapter)
  }
}

/** Chapters asked for so far: one that comes back after a later one was asked for is not shown. */
let chapterLoads = 0
/** A chapter asked for and not yet shown, as it was asked for; null when the one shown is the last asked for. */
let chapterWanted: { ref: string; opts?: { keepVerse?: number } } | null = null

/**
 * The open chapter read again in the translation now chosen, the selection
 * on the verse it was on. It went back to the verse last looked up, or to
 * verse 1, and the next arrow press put that verse's neighbour up.
 *
 * A chapter still on its way — the live verse followed into another, as a
 * preacher names the version he reads it in — is the one read again, or
 * the browser went back to the chapter it was leaving.
 */
const chapterInTranslation = (st: Store): Promise<void> => {
  // With the verse it was asked to keep: following the live verse puts the cursor on its number.
  if (chapterWanted !== null) return st.loadChapter(chapterWanted.ref, chapterWanted.opts)
  const kept = st.chapterVerses[st.currentVerseIndex]?.verse
  return st.loadChapter(st.bibleRef, kept === undefined ? undefined : { keepVerse: kept })
}

/**
 * The Auto live switch, kept in this window's session storage too, which a
 * page loaded again in the same window still has. A window brought back after
 * a crash reads it where the director does not report the switch itself.
 */
const AUTO_LIVE_KEY = 'autosermon.autoLive'

const keepAutoLive = (on: boolean): void => {
  try {
    sessionStorage.setItem(AUTO_LIVE_KEY, on ? '1' : '0')
  } catch {
    /* no storage here: the director's own copy, or the service, decides */
  }
}

const keptAutoLive = (): boolean | null => {
  try {
    const kept = sessionStorage.getItem(AUTO_LIVE_KEY)
    return kept === '1' ? true : kept === '0' ? false : null
  } catch {
    return null
  }
}

/**
 * Auto live for an operator window started again mid-run: as the director
 * holds it, else as this window had it, else off. A Mac window closed and
 * opened again from the Dock has no copy of its own, and guessing on from a
 * running service put songs and verses up against an operator who had
 * switched it off.
 */
export const resumedAutoLive = (director: DirectorState | null, kept: boolean | null = keptAutoLive()): boolean => {
  if (typeof director?.autoLive === 'boolean') return director.autoLive
  return kept ?? false
}

/**
 * The service so far, as main holds it, for a window started part-way
 * through: the transcript, the cards and notes it raised, the requests heard.
 * What reached the window while it waited for them is laid over the top; a
 * fresh start, with nothing heard yet, changes nothing.
 */
export const resumedService = (resume: WindowResume | null, st: AppState): Partial<AppState> => {
  const session = resume?.session ?? null
  const requests = resume?.requests ?? []
  const next: Partial<AppState> = {}
  if (session) {
    const transcript = session.lines.slice()
    const at = new Map(transcript.map((line, i) => [line.id, i]))
    for (const line of st.transcript) {
      const i = at.get(line.id)
      if (i === undefined) transcript.push(line)
      else transcript[i] = line
    }
    // Folded in as they were heard, so repeats make the same cards they made live.
    let detections: Detection[] = []
    for (const d of session.detections) detections = withDetection(detections, d)
    for (let i = st.detections.length - 1; i >= 0; i--) detections = withDetection(detections, st.detections[i]!)
    const noted = new Set(st.aiNotes.map((n) => n.id))
    const notes = session.notes.filter((n) => !noted.has(n.id)).reverse()
    next.transcript = transcript
    next.detections = detections
    next.aiNotes = [...st.aiNotes, ...notes].slice(0, 300)
  }
  if (requests.length > 0) {
    const heard = new Set(st.requests.map((r) => r.id))
    next.requests = [...st.requests, ...requests.filter((r) => !heard.has(r.id))].slice(0, 60)
  }
  return next
}

/**
 * A detection folded into the panel's cards: a repeat of a recent reference
 * refreshes the card it repeats rather than adding another. See the
 * `transcription:detection` case below for why.
 */
const withDetection = (detections: Detection[], detection: Detection): Detection[] => {
  const was = detections.findIndex((d) => d.ref === detection.ref && detection.at - d.at < REPEAT_DETECTION_MS)
  if (was < 0) return [detection, ...detections].slice(0, 500)
  const before = detections[was]!
  const direct = before.kind === 'direct' ? before : detection
  const merged: Detection = {
    ...detection,
    id: before.id,
    kind: before.kind === 'direct' ? before.kind : detection.kind,
    verses: direct.verses.length ? direct.verses : detection.verses,
    starred: before.starred,
    read: before.read,
    confidence: Math.max(before.confidence, detection.confidence)
  }
  return [merged, ...detections.filter((_, i) => i !== was)]
}

/**
 * The open item's selected slide, while the item has been opened and nothing
 * is up on the slide layer: Next puts that slide up, not the one after it. A
 * song just opened went up from its second slide, its first verse skipped.
 * A disabled one is passed over for the next that is not.
 */
const cuedSlide = (st: AppState): { itemId: Id; index: number } | null => {
  if (!st.cued || !st.activeItemId || st.program.content?.type === 'slide') return null
  const item = st.items.find((i) => i.id === st.activeItemId)
  if (!item?.slides[st.selectedSlideIndex]) return null
  const index = stepSlide(item.slides, st.selectedSlideIndex - 1, 1)
  return index < 0 ? null : { itemId: item.id, index }
}

/**
 * Which copy of `itemId` in the running order a slide of it is, when none is
 * named: the copy on the screens while one of its slides is up there, else the
 * copy open, else the copy last up, else the first (null). The copy up comes
 * first: with the song's other copy opened since it went up, Next stepped on
 * from that copy instead of the one the room was watching.
 */
const copyOf = (st: AppState, itemId: Id): number | null => {
  const up = st.program.content?.type === 'slide' && st.program.content.itemId === itemId
  if (up && st.liveCopy?.itemId === itemId) return st.liveCopy.entry
  if (st.activeItemId === itemId) return st.activeEntry
  return st.liveCopy?.itemId === itemId ? st.liveCopy.entry : null
}

/**
 * The item after or before `itemId` in the open playlist, and where it is,
 * past headings and items with nothing to show; null at either end. Next and
 * Previous stayed on a heading, doing nothing. An item the playlist does not
 * hold has no neighbours, as in ProPresenter: one opened from a folder rolled
 * onto the first song of the running order.
 */
const besideInPlaylist = (st: AppState, itemId: Id, dir: 1 | -1): { item: ServiceItem; at: number } | null => {
  const playlist = st.playlists.find((p) => p.id === st.activePlaylistId)
  if (!playlist) return null
  const at = entryAt(playlist, itemId, copyOf(st, itemId))
  return at < 0 ? null : stepEntry(playlist, itemLookup(st.items), at, dir)
}

/**
 * What opens when the open item is deleted: the next entry of the list it is
 * shown in, else the one before, else nothing. The first item of the whole
 * library had nothing to do with the playlist or folder being worked in, and
 * the list did not show it.
 */
const openAfterDelete = (st: AppState, gone: ReadonlySet<Id>): Id | null => {
  const open = st.activeItemId
  if (!open) return null
  const playlist = st.playlists.find((p) => p.id === st.activePlaylistId) ?? null
  const shown = shownList(st.libraryView, playlist, st.folders)
  const lookup = itemLookup(st.items)
  const list =
    shown.kind === 'playlist'
      ? shown.playlist.itemIds.filter((id) => lookup(id) !== undefined)
      : shown.kind === 'folder'
        ? st.items.filter((i) => i.folderId === shown.folder.id).map((i) => i.id)
        : []
  const at = list.indexOf(open)
  if (at < 0) return null
  for (let i = at + 1; i < list.length; i++) if (!gone.has(list[i]!)) return list[i]!
  for (let i = at - 1; i >= 0; i--) if (!gone.has(list[i]!)) return list[i]!
  return null
}

/**
 * The library with `gone` deleted, as main has just done: out of the items and
 * the playlists that held them. A playlist that held none is kept as it was.
 * `before` is the store as it was when the delete was asked for, so the item
 * opened in place of a deleted one is still found by where that one was.
 */
const withoutItems = (st: AppState, gone: ReadonlySet<Id>, before: AppState): Partial<AppState> => {
  const items = st.items.filter((i) => !gone.has(i.id))
  const playlists = st.playlists.map((p) =>
    p.itemIds.some((x) => gone.has(x)) ? { ...p, itemIds: p.itemIds.filter((x) => !gone.has(x)) } : p
  )
  // Entries gone from the open running order: the one the deck was scrolled to may be another now, so the highlight goes back to the open item.
  const shifted = st.playlists.some((p) => p.id === st.activePlaylistId && p.itemIds.some((x) => gone.has(x)))
  const reading: Partial<AppState> = shifted ? { deckReading: null } : {}
  if (!st.activeItemId || !gone.has(st.activeItemId)) return { items, playlists, ...reading }
  const after = st.activeItemId === before.activeItemId ? openAfterDelete(before, gone) : null
  const open = after && items.some((i) => i.id === after) ? after : null
  return { items, playlists, activeItemId: open, activeEntry: null, cued: true, selectedSlideIndex: 0, deckReading: null }
}

/**
 * The open item follows a song the app puts up, when the operator was on the one before.
 *
 * Auto moved the screens from one song to the next while the list and the
 * slides stayed on the first, outlined as if it were still up. An operator
 * who has opened something else — the next song, an item to fix — is left
 * where they are; one on the live song, or on nothing, goes with it. One who
 * has only scrolled a playlist's deck on from the live song, to read another,
 * is still on it and goes with it too: the deck follows the voice and the
 * director as it would have without the scroll, and the library's highlight
 * comes back from the song being read (`deckReading`).
 */
const followLiveItem = (st: AppState, program: ProgramState): Partial<AppState> => {
  const content = program.content
  if (content?.type !== 'slide') return {}
  const before = liveSlideItemId
  liveSlideItemId = content.itemId
  /*
   * Which copy is up, for a song the running order holds twice: the one it
   * went up from here, kept while the song stays up; from elsewhere, the copy
   * open when it is this song, else the first.
   */
  const copy: Partial<AppState> =
    st.liveCopy?.itemId === content.itemId
      ? {}
      : { liveCopy: { itemId: content.itemId, entry: st.activeItemId === content.itemId ? st.activeEntry : null } }
  if (content.itemId === st.activeItemId) {
    // One of its slides went up, from here or from elsewhere: Next steps on from it now.
    const was = st.program.content
    const wentUp = was?.type !== 'slide' || was.itemId !== content.itemId || was.slideIndex !== content.slideIndex
    return st.cued && wentUp ? { ...copy, cued: false } : copy
  }
  if (content.itemId === before) return copy
  if (st.activeItemId !== null && st.activeItemId !== before) return copy
  const slides = st.items.find((i) => i.id === content.itemId)?.slides
  return {
    ...copy,
    activeItemId: content.itemId,
    selectedSlideIndex: slideIndexIn(content, slides) ?? content.slideIndex,
    activeEntry: st.liveCopy?.itemId === content.itemId ? st.liveCopy.entry : null,
    cued: false,
    deckReading: null
  }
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

/** The session running, when the director is not. */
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
  const own = ownAutoLive(state) ?? (singingByDefault(state) ? ['song'] : null)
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

export type Screen = 'service' | 'verses' | 'timer' | 'live' | 'settings'

/** The tabs of the right column's pane (screens/service/RailPane). */
export type RailTab = 'props' | 'messages' | 'stage' | 'timer' | 'audio' | 'macros'
export const RAIL_TABS: readonly RailTab[] = ['audio', 'messages', 'props', 'stage', 'timer', 'macros']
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
  let same = Object.keys(before).length === Object.keys(out).length
  for (const key of Object.keys(out)) {
    const a = before[key]
    const b = out[key]
    if (a !== b && typeof a === 'object' && a !== null && typeof b === 'object' && b !== null && JSON.stringify(a) === JSON.stringify(b)) {
      out[key] = a
    }
    if (out[key] !== a) same = false
  }
  // Nothing changed at all — a write of what was there, or the answer to one already heard — is the object held.
  return same ? prev : (out as unknown as Settings)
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

/** Searches the Chat tab keeps: the most it shows. */
const CHAT_HISTORY_KEPT = 100

/**
 * The search history with `entry` added: the newest hundred, or only it with
 * Update history off. A long service mirrored every card into it and it grew
 * without end, and with the setting off it went on keeping every search from
 * a card or the palette where only the last is shown.
 */
const keptHistory = (st: AppState, entry: ChatEntry): ChatEntry[] =>
  st.updateHistory ? [...st.chatEntries, entry].slice(-CHAT_HISTORY_KEPT) : [entry]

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
  /**
   * The window can be drawn: settings, the screens and the small parts of the
   * library are in. The items and the media follow (`ready`); the Bible
   * screen, the header and the menus do not wait for them.
   */
  shellReady: boolean
  /** Everything is in, the items and the media included. */
  ready: boolean
  bootError: string | null

  /* ------------------------------------------------------ settings */
  settings: Settings | null

  /* ------------------------------------------------------- library */
  items: ServiceItem[]
  playlists: Playlist[]
  folders: Folder[]
  themes: Theme[]
  /** The categories themes are filed in, in the order every theme menu lists them (shared/theme-categories.ts). */
  themeCategories: ThemeCategory[]
  templates: TextTemplate[]
  schedules: Schedule[]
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
  /** Macros (the rail's Macros tab), and the collections they are listed in. */
  macros: Macro[]
  macroCollections: MacroCollection[]
  /** The timers. What each reads is in lib/timers.ts. */
  timers: AppTimer[]
  deleted: import('@shared/ipc').LibrarySnapshot['deleted']

  /* ----------------------------------------------- navigation / ui */
  /** The language the pages are drawn in: they are drawn anew when it changes (App). */
  language: string
  screen: Screen
  leftTab: LeftTab
  /** What the Library tab lists under its folders and playlists. */
  libraryView: LibraryView
  verseTab: VerseTab
  /** The output the Program preview mirrors, or 'all'. Kept here so changing screens does not reset it. */
  programWatching: string
  settingsPage: string
  settingsTab: string | null
  /** A text import template to open in its editor on Settings → Templates; the page takes it and clears it. */
  templateEditId: Id | null
  activePlaylistId: Id | null
  activeItemId: Id | null
  /**
   * Where the open item sits in the open playlist's running order, when the
   * row it was opened from is known. A running order can hold an item twice,
   * and Next steps on from the copy the operator is on, not the first.
   */
  activeEntry: number | null
  /**
   * The item opened from a library folder, which the deck shows on its own as
   * ProPresenter shows a library presentation, though the open playlist holds
   * it too. Opened any other way, an item in the open playlist is shown among
   * the rest of it (PlaylistDeck). Gone as soon as another item is opened.
   */
  shownAlone: Id | null
  /**
   * Counts the times an item is opened by name — its row clicked, the
   * assistant, search, an import — for a playlist's deck to scroll to it. The
   * deck opening an item itself (clicked in) does not count: the operator is
   * already looking at it.
   */
  deckReveal: number
  /**
   * The entry of the open playlist the operator has scrolled the deck into, to
   * read it, when it is not the open item's. The library highlights its row,
   * and that is all scrolling does: the open item, the toolbar, the selection,
   * Next, the cued slide and the section keys stay with the item the operator
   * chose. Null once they choose again — a row, a slide, an item's bar, a
   * slide put up — or scroll back into the open item, and when the playlist
   * changes under it.
   */
  deckReading: number | null
  /**
   * The open item was opened and none of its slides has gone up since: Next
   * puts its selected slide up rather than the one after (`cuedSlide`).
   */
  cued: boolean
  selectedSlideIndex: number
  /**
   * Which copy of the song on the screens it went up from: its entry in the
   * open running order, for a song the order holds twice. Next and Previous
   * step on from it, and the deck and the library mark it, whatever has been
   * opened since. Null for the first copy, when it is not known (put up from
   * elsewhere).
   */
  liveCopy: { itemId: Id; entry: number | null } | null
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
  /** The schedule as it runs, and the timer the session is on. */
  timer: TimerState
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
  /** Import text, or the same window as the AI slide builder. */
  quickImportOpen: boolean | 'ai'
  /** The files picked to import, while the import dialog asks about them. */
  importPaths: string[] | null
  /** Quick timer: a countdown started from any screen (QuickTimerModal). */
  quickTimerOpen: boolean
  /** File → Back Up…, asking whether the media files go in (BackUpModal). */
  backupOpen: boolean
  /** The tab open in the right column's pane: Props, Messages, Stage or Timer (RailPane). Kept on this computer. */
  railTab: RailTab
  /** A kept draft the editor opening now restores at once, chosen in the recovery window (DraftRecoveryModal). */
  recoverDraftKey: string | null
  /** Recovered changes: the unsaved drafts kept from before, offered back at start (DraftRecoveryModal). */
  draftRecoveryOpen: boolean
  /** A menu-bar command waiting for the screen that carries it out (New playlist, New presentation). */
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
  /** The reflow editor, open on an item at a slide: every slide's words in one list (overlays/reflow). */
  reflow: { itemId: Id; slide: number } | null
  /** The stage layout editor, open on a layout (null: the first). */
  stageEditor: { layoutId: Id | null; outputId?: Id | null } | null
  /** The editors holding edits not yet saved (hooks/useUnsavedWork.ts): closing the window, or the assistant closing the windows, saves them first. */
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
  /** Opens Settings → Templates with that text import template in its editor. */
  openTemplateEditor: (id: Id) => void
  /**
   * `entry` is the row's place in the open playlist's running order, for an
   * item it holds more than once. `from` is where it was opened: a library
   * folder's row shows it on its own (`shownAlone`); the deck itself, clicked
   * in, leaves the deck where it is (`deckReveal`).
   */
  setActiveItem: (id: Id | null, entry?: number | null, from?: 'folder' | 'deck') => void
  /**
   * The open item's row clicked again: on its own for a folder's row, else back
   * in its place in the playlist's deck, scrolled to. The slide it is on stays,
   * and the library's highlight comes back to it from an item only scrolled to.
   */
  showOpenItem: (alone: boolean) => void
  /** The deck scrolled into another entry of the open playlist, or back into the open item (null): see `deckReading`. */
  setDeckReading: (entry: number | null) => void
  /**
   * Opens an item on the Presentation screen with its row in view in the
   * library: its folder, unless the open playlist holds it. `entry` names the
   * copy, for an item the running order holds twice.
   */
  revealItem: (id: Id, slideIndex?: number, entry?: number | null) => void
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
  /**
   * updateItem for several items: one store update and one save for all of
   * them. An item `mutate` hands back as it was given is left alone, not
   * written. Resolves to the items as the library stored them.
   */
  updateItems: (ids: readonly Id[], mutate: (item: ServiceItem) => ServiceItem) => Promise<ServiceItem[]>
  deleteItem: (id: Id) => Promise<void>
  /** Several at once, with one reload of the library at the end rather than one each. */
  deleteItems: (ids: Id[]) => Promise<void>
  /** A presentation's copy after it in the library, and in `playlistId` after the entry it was made from. */
  duplicateItem: (id: Id, at?: { playlistId: Id; entry: number | null }) => Promise<ServiceItem>
  /** A folder's copy beside it, with copies of everything in it; resolves with how many presentations. */
  duplicateFolder: (id: Id) => Promise<{ folder: Folder; items: number }>
  /** A playlist folder's copy beside it, with copies of the playlists in it. */
  duplicatePlaylistFolder: (id: Id) => Promise<{ folder: PlaylistFolder; playlists: number }>
  /**
   * Makes an item in the default theme (unless `themeId` is given, null
   * meaning none). The `slides` passed are made for it and take that theme.
   */
  createItem: (partial?: Partial<ServiceItem> & { playlistId?: Id | null }) => Promise<ServiceItem>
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
  /* macros */
  /** Saved; a new one goes into `collectionId`, or the first collection. */
  saveMacro: (m: Macro, collectionId?: Id) => Promise<Macro>
  deleteMacro: (id: Id) => Promise<void>
  saveMacroCollections: (list: MacroCollection[]) => Promise<MacroCollection[]>
  /** Runs a macro's actions now; the number run. */
  triggerMacro: (id: Id) => Promise<number>
  /* timers */
  saveTimer: (t: AppTimer) => Promise<AppTimer>
  deleteTimer: (id: Id) => Promise<void>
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
  /** Makes or renames a category themes are filed in; resolves with it as stored. */
  saveThemeCategory: (c: ThemeCategory) => Promise<ThemeCategory>
  /** Deletes a category; its themes go back to System or My themes. */
  deleteThemeCategory: (id: Id) => Promise<void>
  saveSchedule: (s: Schedule) => Promise<void>

  /* output */
  goLive: (
    content: ProgramContent,
    key?: string | null,
    opts?: { holdMs?: number; rank?: 'verse' | 'slide' | 'note'; heardAt?: number; settled?: boolean }
  ) => Promise<void>
  /** `entry` is the item's place in the open playlist's running order, where it is known. */
  goLiveSlide: (itemId: Id, index: number, entry?: number | null) => Promise<void>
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
  /** The stage screens on or off, apart from the audience screens (the header's Stage button). */
  setStage: (on: boolean) => Promise<void>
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
  /**
   * Opens a chapter in the browser. `keepVerse` puts the selection on that
   * verse number instead of the one the reference names: the same chapter
   * read again in another translation stays where the operator was.
   */
  loadChapter: (ref: string, opts?: { keepVerse?: number }) => Promise<void>
  setBibleRef: (r: string) => void
  setCurrentVerse: (i: number) => void
  setBibleSearchLocal: (local: boolean) => void
  setUpdateHistory: (on: boolean) => void
  clearHistory: () => void
  /** Appends a result set to the Chat tab's search history, unless it repeats the last entry. */
  addToHistory: (query: string, verses: Verse[]) => void

  /* timer */
  refreshTimer: () => Promise<void>

  /* overlays */
  setOverlay: (patch: Partial<Pick<AppState,
    | 'searchOpen' | 'editorOpen' | 'assistantOpen' | 'mediaModal'
    | 'translationsModal' | 'quickImportOpen' | 'importPaths' | 'quickTimerOpen' | 'backupOpen' | 'recoverDraftKey' | 'draftRecoveryOpen' | 'transcriptHistoryOpen' | 'compareOpen' | 'quickEdit' | 'menuRequest'
    | 'shortcutsOpen' | 'onboardingOpen' | 'tourOpen' | 'editorItemId' | 'editorThemeId'
    | 'addSlideTo' | 'updateOpen' | 'unsavedWork' | 'reflow'>>) => void
  /** Closes every overlay; `keepUnsaved` leaves the slide, theme or reflow editor open while it holds edits not yet saved. */
  /** Closes every window over the page. `keep` leaves the slide, theme and reflow editors open: all of them, or those holding edits not saved. */
  closeOverlays: (keep?: 'editors' | 'unsaved') => void
  openEditor: (itemId?: Id, slideIndex?: number) => void
  openThemeEditor: (themeId: Id) => void
  /** Opens the reflow editor on an item (the open one by default), at a slide. */
  openReflowEditor: (itemId?: Id, slideIndex?: number) => void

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
  /** The app is in another language: what the main process says and this window holds is asked for again, and the pages drawn anew. */
  takeLanguage: (code: string) => Promise<void>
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
  stageLive: false,
  outputs: [],
  displayId: null,
  scriptureLayoutId: null,
  notesLayoutId: null,
  blackout: false,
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

/*
 * In two steps. The window is drawn once the settings, the screens and
 * the small parts of the library are in (shellReady); the items and the
 * media, most of the library by weight, follow in pieces (ready). The
 * header and the Bible screen the app opens on waited for every song
 * before, which on a library of 3,000 was seconds of a spinner.
 */
const bootWindow = async (set: StoreApi<Store>['setState'], get: StoreApi<Store>['getState']): Promise<void> => {
  // What the window held before anything was read, to tell a status heard meanwhile from none.
  const statusBefore = get().transcription
  let order: Id[] = []
  try {
    const [settings, shell, displays, program, timer, server, account, director, status, resume] = await Promise.all([
      api()['settings:get'](),
      api()['library:parts'](SHELL_PARTS, []),
      api()['program:displays'](),
      api()['program:state'](),
      api()['timer:state'](),
      api()['server:status'](),
      api()['account:state'](),
      // The running service, for a window started again part-way through it. None of these stops a start.
      api()['director:state']().catch(() => null),
      api()['transcribe:status']().catch(() => null),
      api()['app:resume']().catch(() => null)
    ])
    order = shell.itemOrder ?? []
    // What arrived while these were on their way is newer than them.
    const heard = get()
    const directorNow = heard.director ?? director
    const schedules = shell.schedules ?? []
    set({
      settings,
      playlists: shell.playlists ?? [],
      folders: shell.folders ?? [],
      themes: shell.themes ?? [],
      templates: shell.templates ?? [],
      schedules,
      themeCategories: shell.themeCategories ?? [],
      props: shell.props ?? [],
      messages: shell.messages ?? [],
      messageThemes: shell.messageThemes ?? [],
      stageLayouts: shell.stageLayouts ?? [],
      macros: shell.macros ?? [],
      macroCollections: shell.macroCollections ?? [],
      timers: shell.timers ?? [],
      playlistFolders: shell.playlistFolders ?? [],
      deleted: shell.deleted ?? [],
      displays,
      program,
      timer,
      server,
      account,
      // The order of service the timer has loaded, which is the one being run: the first in the library was shown instead.
      schedule: schedules.find((sc) => sc.id === directorNow?.scheduleId) ?? schedules[0] ?? null,
      // The playlist and page open at the last close, as ProPresenter reopens them.
      activePlaylistId: (shell.playlists ?? []).find((p) => p.id === settings.ui.lastOpen?.playlistId)?.id ?? shell.playlists?.[0]?.id ?? null,
      screen: lastScreenOf(settings),
      translation: settings.bible.defaultTranslation,
      thumbWidth: settings.ui.thumbWidth,
      view: settings.ui.view,
      programWatching: settings.ui.programWatching || 'all',
      bibleSearchLocal: settings.bible.searchMode === 'offline',
      updateHistory: settings.bible.updateHistory,
      bibleRef: settings.bible.lastChapter || 'Genesis 1',
      transcription:
        heard.transcription !== statusBefore
          ? heard.transcription
          : status ?? { state: 'idle', mode: settings.transcription.mode, elapsed: 0, level: 0 },
      director: directorNow,
      /*
       * A fresh window starts with Auto live off. One started again — a
       * crashed window brought back, Reload — takes up the switch the
       * running service has: off, the director went on following the
       * sermon with nothing reaching the screens, and nothing said why.
       */
      autoLive: resume?.again ? resumedAutoLive(directorNow) : heard.autoLive,
      ...resumedService(resume, heard),
      shellReady: true
    })
    // Macros set to run at startup: once a launch, however many windows ask (main keeps count).
    void api()['program:runStartupMacros']().catch(() => undefined)
    keepAutoLive(get().autoLive)
    // The director holds songs by the switch as this window shows it, a window started again included.
    void api()['director:autoLive'](get().autoLive).catch(() => undefined)
    void api()['stream:state']()
      .then((stream) => set({ stream }))
      .catch(() => undefined)
    void get().refreshProviders()
    void adoptLegacyTimerOptions()
  } catch (err) {
    set({ bootError: err instanceof Error ? err.message : String(err), shellReady: true, ready: true })
    return
  }

  // The chapter the Bible screen opens on is asked for ahead of the songs, and the window drawn before they come.
  const chapter = get().loadChapter(get().bibleRef)
  const coming = afterPaint().then(() => Promise.all([api()['library:parts'](['media']), readItems(order)]))
  itemsComing = coming.catch(() => undefined)
  try {
    const [media, items] = await coming
    const st = get()
    // The item open at the last close, else the first song of the running order past any heading, unless one was opened meanwhile.
    const first =
      lastItemOf(st.playlists.find((p) => p.id === st.activePlaylistId), items, st.settings?.ui.lastOpen) ??
      firstItemOf(st.playlists.find((p) => p.id === st.activePlaylistId), itemLookup(items))
    set({
      items,
      media: media.media ?? [],
      mediaFolders: media.mediaFolders ?? [],
      ...(st.activeItemId === null
        ? { activeItemId: first?.id ?? items[0]?.id ?? null, activeEntry: first?.at ?? null, cued: true, selectedSlideIndex: 0 }
        : {}),
      ready: true
    })
  } catch (err) {
    set({ bootError: err instanceof Error ? err.message : String(err), ready: true })
    return
  } finally {
    itemsComing = null
  }
  // A change heard while the library was on its way may be newer than it.
  readHeardEarly(get().refreshLibrary)
  await chapter
}

export const useStore = create<Store>()(
  subscribeWithSelector((set, get) => ({
    /* ------------------------------------------------------- state */
    shellReady: false,
    ready: false,
    bootError: null,
    settings: null,

    items: [],
    playlists: [],
    folders: [],
    themes: [],
    templates: [],
    schedules: [],
    themeCategories: [],
    media: [],
    mediaFolders: [],
    props: [],
    messages: [],
    messageThemes: [],
    playlistFolders: [],
    stageLayouts: [],
    macros: [],
    macroCollections: [],
    timers: [],
    deleted: [],

    language: appLanguage(),
    // Bible, not Service: a service starts with scripture on the screen, and
    // it is the tab an operator reaches for first.
    screen: 'verses',
    leftTab: 'library',
    libraryView: { kind: 'playlist' },
    verseTab: 'bible',
    programWatching: 'all',
    settingsPage: 'account',
    settingsTab: null,
    templateEditId: null,
    activePlaylistId: null,
    activeItemId: null,
    activeEntry: null,
    shownAlone: null,
    deckReveal: 0,
    deckReading: null,
    cued: false,
    selectedSlideIndex: 0,
    liveCopy: null,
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
    reflow: null,
    addSlideTo: null,
    assistantOpen: false,
    mediaModal: null,
    translationsModal: false,
    quickImportOpen: false,
    importPaths: null,
    quickTimerOpen: false,
    backupOpen: false,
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

    /** Reads everything the window is drawn from (`bootWindow`), one boot at a time. */
    boot() {
      if (!booting) booting = bootWindow(set, get).finally(() => (booting = null))
      return booting
    },

    handleEvent(e) {
      switch (e.type) {
        case 'transcription:status':
          set({ transcription: e.status })
          break
        case 'transcription:line':
          set((st) => {
            // Looked for from the end: the line refined is almost always the last, and a sermon is thousands.
            let idx = -1
            for (let i = st.transcript.length - 1; i >= 0; i--) {
              if (st.transcript[i]!.id === e.line.id) {
                idx = i
                break
              }
            }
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
          /*
           * Anywhere in the recent window, not only at the top.
           *
           * Matching the newest card alone looked sufficient and was not:
           * tier 2 runs asynchronously over a rolling window of lines, so
           * something else lands between two readings of the same verse
           * often enough. Then there were two Habakkuk 2:4 with one card
           * between them, which is the same redundancy a row apart.
           *
           * And on the reference alone, not on which tier found it. One
           * sentence can raise the same verse twice — "again in Habakkuk 2:4,
           * the just shall live by his faith" is a reference tier 1 parses
           * and, in the same breath, wording tier 2 recognises. So a repeat
           * keeps whichever reading is the stronger claim: a reference the
           * preacher said outranks a resemblance the app noticed.
           */
          set((st) => ({ detections: withDetection(st.detections, e.detection) }))
          /*
           * A new card is mirrored into the Chat tab's search history, on every
           * screen. This used to run in the Detected panel, so it only worked
           * while the Bible screen was open; a church that works from Slides
           * during the sermon found the history empty afterwards.
           */
          if (get().detections[0]?.id === e.detection.id) {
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
            // So is scripture quoted in passing, outside the passage in hand (Detection.outsidePassage).
            !e.detection.outsidePassage &&
            // And a verse held for the words after it while the screens moved on them (Detection.overtaken).
            !e.detection.overtaken &&
            autoLives(get().settings, 'verse', overNothing ? null : sessionAutoLive(get())) &&
            // Nor one the presentation being followed quotes: that goes up as its slide.
            !quotedByDeck(get().director, e.detection) &&
            // Nor the passage being read raised again, back from the verse the reader was followed to (takesReadingBack).
            !takesReadingBack(e.detection, get().program.content) &&
            // And not one the app has already put up on its own, unless the words just heard went back to it. See above.
            autoLiveIsNew(e.detection.ref, e.detection.at, undefined, e.detection.settled === false || e.detection.saidNow === true)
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
            ).then(() => get().addToHistory(e.detection.ref, e.detection.verses))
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
          set({ timer: e.state })
          break
        case 'displays:changed':
          set({ displays: e.displays })
          break
        case 'language:changed':
          speak(e)
          void get().takeLanguage(e.code)
          break
        case 'settings:changed': {
          // A few settings are mirrored into the store so hot paths do not
          // reach through `settings` on every render. They have to be
          // re-derived here, or a change made anywhere but their own setter
          // (the Settings screen, an import, another window) leaves the UI
          // showing the old value.
          const retranslated = get().settings !== null && e.settings.bible.defaultTranslation !== get().translation
          heardLastChapter(e.settings.bible.lastChapter, get().settings?.bible.lastChapter)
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
          /*
           * The chapter browser follows it into the new translation. The
           * header said the new one while the rows, and a click or an arrow
           * press on them, stayed in the old: a version named from the pulpit
           * put the next verse up in the one it had just left. The selector's
           * own change set the translation first, so it is not read twice.
           */
          if (retranslated) void chapterInTranslation(get())
          break
        }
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
          if (!get().ready) hearEarly(e.collections, e.itemIds)
          else void get().refreshLibrary(e.collections, e.itemIds)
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
      /*
       * Main announces the change before it answers, so it is usually in
       * already; adopting the same settings again drew everything that reads
       * them a second time.
       */
      const shared = shareSettings(get().settings, withPendingPanels(settings))
      if (shared !== get().settings) set({ settings: shared })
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

    setScreen: (screen) => {
      if (screen !== get().screen) leavingPage()
      set({ screen, searchOpen: false })
    },
    setLeftTab: (tab) => set(leftTabFrom(tab)),
    setLibraryView: (libraryView) => set({ libraryView }),
    showPlaylist: (id) => {
      // Only a different playlist is opened: re-opening the open one would
      // put the selected item back to its first.
      if (id && id !== get().activePlaylistId) get().setActivePlaylist(id)
      set({ leftTab: 'library', libraryView: { kind: 'playlist' } })
    },
    setVerseTab: (verseTab) => set({ verseTab }),
    setProgramWatching: (programWatching) => {
      set({ programWatching })
      // Kept for the next launch, as the look beside it is.
      if (get().settings?.ui.programWatching !== programWatching) void get().patchSettings({ ui: { programWatching } })
    },
    setSettingsPage: (settingsPage, settingsTab = null) => {
      if (get().screen !== 'settings') leavingPage()
      set({ settingsPage, settingsTab, screen: 'settings' })
    },
    openTemplateEditor: (templateEditId) => {
      if (get().screen !== 'settings') leavingPage()
      set({ settingsPage: 'templates', settingsTab: null, screen: 'settings', templateEditId })
    },
    setActiveItem: (activeItemId, entry = null, from) =>
      set((st) => ({
        activeItemId,
        activeEntry: entry,
        cued: true,
        selectedSlideIndex: 0,
        shownAlone: from === 'folder' ? activeItemId : null,
        deckReading: null,
        ...(from === 'deck' ? {} : { deckReveal: st.deckReveal + 1 })
      })),
    showOpenItem: (alone) =>
      set((st) =>
        st.activeItemId === null
          ? {}
          : alone
            ? { shownAlone: st.activeItemId, deckReading: null }
            : { shownAlone: null, deckReading: null, deckReveal: st.deckReveal + 1 }
      ),
    setDeckReading: (deckReading) => {
      if (get().deckReading !== deckReading) set({ deckReading })
    },
    /*
     * An item found by search was opened with its slides, and its row was
     * nowhere in the library: the list showed the open playlist or another
     * folder, so it could not be right-clicked to add it to a playlist (12 Oct).
     * The library now shows where it is, and LibrarySidebar scrolls to it.
     */
    revealItem: (id, slideIndex = 0, entry = null) => {
      const st = get()
      const item = st.items.find((i) => i.id === id)
      if (!item) {
        // Found by search while the songs were still on their way: opened once they are in.
        const coming = itemsComing
        if (coming) void coming.then(() => get().items.some((i) => i.id === id) && get().revealItem(id, slideIndex, entry))
        return
      }
      const playlist = st.playlists.find((p) => p.id === st.activePlaylistId)
      const listed = st.libraryView.kind === 'playlist' ? !!playlist?.itemIds.includes(id) : st.libraryView.kind === 'folder' && st.libraryView.id === item.folderId
      set({
        screen: 'service',
        searchOpen: false,
        activeItemId: id,
        // Only a copy the running order really has there; any other is the first copy, as before.
        activeEntry: entry !== null && playlist?.itemIds[entry] === id ? entry : null,
        shownAlone: null,
        deckReveal: st.deckReveal + 1,
        deckReading: null,
        cued: true,
        selectedSlideIndex: Math.max(0, Math.min(item.slides.length - 1, slideIndex)),
        ...leftTabFrom('library'),
        ...(!listed && item.folderId ? { libraryView: { kind: 'folder', id: item.folderId } as const } : {})
      })
    },
    setActivePlaylist: (activePlaylistId) => {
      const st = get()
      const pl = st.playlists.find((p) => p.id === activePlaylistId)
      // A heading at the top is nothing to open: the first song under it is.
      const first = firstItemOf(pl, itemLookup(st.items))
      set({
        activePlaylistId,
        activeItemId: first?.id ?? null,
        activeEntry: first?.at ?? null,
        shownAlone: null,
        deckReveal: st.deckReveal + 1,
        deckReading: null,
        cued: true,
        selectedSlideIndex: 0,
        // Another running order: the copy last up was a place in this one, not that.
        liveCopy: st.liveCopy && { itemId: st.liveCopy.itemId, entry: null },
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
      /*
       * While the boot is reading the items, a refresh of them waits for it:
       * none is held yet to keep, and it would read every song a second time.
       */
      if (itemsComing && (!collections || collections.includes('items'))) await itemsComing
      if (collections) {
        if (collections.length === 0) return
        // The media alone, as every media change asks for it: one read for a burst of them.
        if (collections !== MEDIA_READ && collections.length === 1 && collections[0] === 'media') {
          return sharedMediaRead(() => get().refreshLibrary(MEDIA_READ))
        }
        const besideSaves = itemSaves.asking()
        const got = await api()['library:parts'](collections, itemIds ?? null)
        const st = get()
        const next = adoptedLists(st, got)
        if (got.items) {
          const items = shareItems(st.items, besideSaves(st.items, got.items))
          if (items !== st.items) next.items = items
        } else if (got.itemOrder && got.changedItems) {
          /*
           * The library's order, with the items that changed replaced and the
           * rest kept as the objects already held — so the item open on the
           * deck, and everything drawn from it, stays as it is when another
           * song is saved. A changed item keeps the slides that did not change.
           */
          const changed = new Map(besideSaves(st.items, got.changedItems).map((item) => [item.id, item]))
          const held = new Map(st.items.map((item) => [item.id, item]))
          const items: ServiceItem[] = []
          for (const id of got.itemOrder) {
            const theirs = changed.get(id)
            const item = theirs ? shareItem(held.get(id), theirs) : held.get(id)
            // Out of step with the main process: fetch everything rather than guess.
            if (!item) return get().refreshLibrary()
            items.push(item)
          }
          const same = items.length === st.items.length && items.every((item, i) => item === st.items[i])
          if (!same) next.items = items
        }
        if (Object.keys(next).length > 0) set(next)
        return
      }
      const besideSaves = itemSaves.asking()
      const snapshot = await api()['library:snapshot']()
      const st = get()
      const next = adoptedLists(st, {
        ...snapshot,
        mediaFolders: snapshot.mediaFolders ?? [],
        props: snapshot.props ?? [],
        messages: snapshot.messages ?? [],
        messageThemes: snapshot.messageThemes ?? [],
        stageLayouts: snapshot.stageLayouts ?? [],
        macros: snapshot.macros ?? [],
        macroCollections: snapshot.macroCollections ?? [],
        timers: snapshot.timers ?? [],
        playlistFolders: snapshot.playlistFolders ?? []
      })
      const items = shareItems(st.items, besideSaves(st.items, snapshot.items))
      if (items !== st.items) next.items = items
      if (Object.keys(next).length > 0) set(next)
    },

    async saveItem(item) {
      const saved = await api()['library:saveItem'](item)
      set((st) => {
        const at = st.items.findIndex((i) => i.id === saved.id)
        if (at < 0) return { items: [...st.items, saved] }
        // Main's copy, with what did not change kept as held: only the cards that changed draw again.
        const kept = shareItem(st.items[at], saved)
        if (kept === st.items[at]) return {}
        const items = st.items.slice()
        items[at] = kept
        return { items }
      })
    },

    async updateItem(id, mutate) {
      const item = get().items.find((i) => i.id === id)
      if (!item) return
      const next = { ...mutate(item), updatedAt: Date.now() }
      set((st) => ({ items: st.items.map((i) => (i.id === id ? next : i)) }))
      const answered = itemSaves.begin([id])
      try {
        return await api()['library:saveItem'](next)
      } catch (err) {
        // Shown before it is written: one the library could not take is taken back, unless it has changed again since.
        set((st) => ({ items: st.items.map((i) => (i === next ? item : i)) }))
        answered()
        // The library tells of no save here, and someone else's change may have been passed over meanwhile.
        void get().refreshLibrary(['items'], [id]).catch(() => undefined)
        throw err
      } finally {
        answered()
      }
    },

    async updateItems(ids, mutate) {
      const byId = new Map(get().items.map((i) => [i.id, i]))
      const stamp = Date.now()
      const next = new Map<Id, ServiceItem>()
      for (const id of new Set(ids)) {
        const item = byId.get(id)
        if (!item) continue
        const changed = mutate(item)
        if (changed !== item) next.set(id, { ...changed, updatedAt: stamp })
      }
      if (next.size === 0) return []
      set((st) => ({ items: st.items.map((i) => next.get(i.id) ?? i) }))
      const answered = itemSaves.begin(next.keys())
      try {
        return await api()['library:saveItems']([...next.values()])
      } catch (err) {
        set((st) => ({ items: st.items.map((i) => (next.get(i.id) === i ? byId.get(i.id)! : i)) }))
        answered()
        void get().refreshLibrary(['items'], [...next.keys()]).catch(() => undefined)
        throw err
      } finally {
        answered()
      }
    },

    /*
     * Shown gone at once. Main announces what the delete changed — the items,
     * the playlists that held it, Recovery — a moment later, and that brings
     * the rest; reading the whole library again here sent every song across
     * a second time and drew every row and card again.
     */
    async deleteItem(id) {
      const before = get()
      await api()['library:deleteItem'](id)
      set((st) => withoutItems(st, new Set([id]), before))
    },

    async deleteItems(ids) {
      /*
       * Sent together rather than each after the last came back: main takes
       * them in the order sent, each its own entry in Recovery as before, and
       * hundreds picked at once are one wait rather than one per row.
       */
      const before = get()
      const sent = await Promise.allSettled(ids.map((id) => api()['library:deleteItem'](id)))
      const gone = new Set(ids.filter((_, i) => sent[i]!.status === 'fulfilled'))
      if (gone.size > 0) set((st) => withoutItems(st, gone, before))
      const failed = sent.find((r): r is PromiseRejectedResult => r.status === 'rejected')
      if (failed) throw failed.reason
    },

    async duplicateItem(id, at) {
      const copy = await api()['library:duplicateItem'](id)
      // Main's announcement of the copy may have brought it in already; where it goes in the list is main's to say.
      set((st) => {
        if (st.items.some((i) => i.id === copy.id)) return {}
        const items = st.items.slice()
        items.splice(items.findIndex((i) => i.id === id) + 1 || items.length, 0, copy)
        return { items }
      })
      /*
       * In a playlist only when it was made in one. It used to go in the open
       * playlist whichever list it was made from, so a copy made in a library
       * folder landed at the end of the service.
       */
      const playlist = at && get().playlists.find((p) => p.id === at.playlistId)
      if (playlist) {
        const from = entryAt(playlist, id, at.entry)
        const itemIds = playlist.itemIds.slice()
        itemIds.splice(from < 0 ? itemIds.length : from + 1, 0, copy.id)
        await get().savePlaylist({ ...playlist, itemIds })
      }
      return copy
    },

    async duplicateFolder(id) {
      const { folders, items } = await api()['library:duplicateFolder'](id)
      await get().refreshLibrary(['folders', 'items'], items)
      return { folder: folders[0]!, items: items.length }
    },

    async duplicatePlaylistFolder(id) {
      const { folders, playlists } = await api()['library:duplicatePlaylistFolder'](id)
      await get().refreshLibrary(['playlistFolders', 'playlists'])
      return { folder: folders[0]!, playlists: playlists.length }
    },

    async createItem(partial) {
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
      const made: ServiceItem = {
        id: newId(),
        kind: 'presentation',
        name: tr('Untitled presentation'),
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
      const size = itemSize(made)
      const item = withSize({ ...made, slides: themeNewSlides(slidesInSize(made.slides, size), theme) }, size)
      delete (item as Partial<ServiceItem> & { playlistId?: Id | null }).playlistId
      const saved = await api()['library:saveItem'](item)
      set((st) => ({ items: [...st.items, saved] }))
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
      try {
        if (pl) await get().savePlaylist({ ...pl, itemIds: [...pl.itemIds, saved.id] })
      } finally {
        /*
         * Opened once it is in the running order, at its place there. Opened
         * first, the deck showed it on its own for a moment and then among
         * the rest of the playlist.
         */
        set((st) => ({
          activeItemId: saved.id,
          activeEntry: pl && pl.id === st.activePlaylistId ? pl.itemIds.length : null,
          shownAlone: null,
          deckReveal: st.deckReveal + 1,
          deckReading: null,
          selectedSlideIndex: 0
        }))
      }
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
        // In the presentation's size, whatever they were made in.
        next.splice(at ?? next.length, 0, ...slidesInSize(slides, itemSize(item)))
        return { ...item, slides: next }
      })
    },

    async addNewSlides(itemId, slides, at) {
      // The theme is read inside the write, so it is the item's as saved, not as last rendered.
      await get().updateItem(itemId, (item) => {
        const next = item.slides.slice()
        const theme = newSlideTheme(item.themeId, get().settings?.ui.defaultThemeId, (id) => themeById(get().themes, id))
        next.splice(at ?? next.length, 0, ...themeNewSlides(slidesInSize(slides, itemSize(item)), theme))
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
      // What it held went with it: the folders, their playlists, and Recovery's list.
      await get().refreshLibrary(['playlistFolders', 'playlists', 'trash'])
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
        return { playlists, ...(wasActive ? { activePlaylistId: null, deckReading: null } : {}) }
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
        deckReading: null,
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

    async saveMacro(m, collectionId) {
      const saved = await api()['macros:save'](m, collectionId)
      set((st) => ({ macros: upsertBy(st.macros, saved) }))
      return saved
    },

    async deleteMacro(id) {
      await api()['macros:delete'](id)
      set((st) => ({ macros: st.macros.filter((m) => m.id !== id) }))
    },

    async saveMacroCollections(list) {
      const saved = await api()['macros:saveCollections'](list)
      set({ macroCollections: saved })
      return saved
    },

    triggerMacro: (id) => api()['program:triggerMacro'](id),

    async saveTimer(t) {
      const saved = await api()['timers:save'](t)
      set((st) => ({ timers: upsertBy(st.timers, saved) }))
      return saved
    },

    async deleteTimer(id) {
      await api()['timers:delete'](id)
      set((st) => ({ timers: st.timers.filter((t) => t.id !== id) }))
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

    async saveThemeCategory(c) {
      const saved = await api()['library:saveThemeCategory'](c)
      set((st) => ({
        themeCategories: st.themeCategories.some((x) => x.id === saved.id)
          ? st.themeCategories.map((x) => (x.id === saved.id ? saved : x))
          : [...st.themeCategories, saved]
      }))
      return saved
    },

    async deleteThemeCategory(id) {
      await api()['library:deleteThemeCategory'](id)
      // Its themes go back where they started, as main has them: none keeps the id.
      set((st) => ({
        themeCategories: st.themeCategories.filter((c) => c.id !== id),
        themes: st.themes.some((t) => t.categoryId === id)
          ? st.themes.map((t) => {
              if (t.categoryId !== id) return t
              const { categoryId: _gone, ...rest } = t
              return rest
            })
          : st.themes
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

    async goLiveSlide(itemId, index, entry) {
      // Asked for while the songs were still on their way (search, the assistant): put up once they are in.
      if (itemsComing && !get().items.some((i) => i.id === itemId)) await itemsComing
      const item = get().items.find((i) => i.id === itemId)
      const slide = item?.slides[index]
      if (!item || !slide) return
      /*
       * Which copy, read before it goes up: once it is up, the copy up is this
       * one, whichever it was. Kept before the program answers, so the screens'
       * news of it finds the copy already known and marks no other for a frame.
       *
       * A slide put up is chosen: the library's highlight comes back from an
       * item the deck was only scrolled to. Before the program answers too, so
       * the deck, no longer kept on the item being read, follows the slide.
       */
      const copy = entry !== undefined ? entry : copyOf(get(), itemId)
      set({ liveCopy: { itemId, entry: copy }, deckReading: null })
      await get().goLive({ type: 'slide', itemId, slideIndex: index, slide }, `${itemId}:${index}`)
      set({
        activeItemId: itemId,
        activeEntry: copy,
        cued: false,
        selectedSlideIndex: index
      })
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

    async setStage(on) {
      await api()['program:setStageLive'](on)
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
      const { program, liveKey, activeItemId, selectedSlideIndex, items } = get()
      const content = program.content
      if (content?.type === 'slide') {
        // By the slide's id: a step from the remote or the voice is a place in the song's arrangement.
        const slides = items.find((i) => i.id === content.itemId)?.slides
        return { itemId: content.itemId, index: slideIndexIn(content, slides) ?? content.slideIndex }
      }
      if (liveKey) {
        const [itemId, index] = liveKey.split(':')
        return { itemId, index: Number(index) }
      }
      return { itemId: activeItemId, index: selectedSlideIndex }
    },

    async nextSlide() {
      const st = get()
      // An item just opened, with nothing up: its selected slide is the first to show.
      const cued = cuedSlide(st)
      if (cued) return get().goLiveSlide(cued.itemId, cued.index)
      const { itemId, index: cur } = st.liveSlideAt()
      const item = st.items.find((i) => i.id === itemId)
      if (!item) return
      const on = stepSlide(item.slides, cur, 1)
      if (on >= 0) return get().goLiveSlide(item.id, on)
      // Roll onto the next item in the playlist.
      const next = besideInPlaylist(st, item.id, 1)
      if (next) await get().goLiveSlide(next.item.id, stepSlide(next.item.slides, -1, 1), next.at)
    },

    async prevSlide() {
      const st = get()
      // Nothing of the item just opened has been up, so there is nothing to go back to.
      if (cuedSlide(st)) return
      const { itemId, index: cur } = st.liveSlideAt()
      const item = st.items.find((i) => i.id === itemId)
      if (!item) return
      const back = stepSlide(item.slides, cur, -1)
      if (back >= 0) return get().goLiveSlide(item.id, back)
      const prev = besideInPlaylist(st, item.id, -1)
      if (prev) await get().goLiveSlide(prev.item.id, stepSlide(prev.item.slides, prev.item.slides.length, -1), prev.at)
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
      // What went up by itself was decided on words that are gone with it.
      autoLivedAt.clear()
      decisionOrder.delete(autoLivedAt)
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
      keepAutoLive(autoLive)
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
      await chapterInTranslation(get())
    },

    async runSearch(query, force) {
      const q = query.trim()
      if (!q) return
      const id = newId()
      set((st) => ({ chatEntries: keptHistory(st, { id, query: q, results: [], at: Date.now(), loading: true }) }))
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

    async loadChapter(typed, opts) {
      const load = ++chapterLoads
      chapterWanted = { ref: typed, opts }
      try {
        const refs = await api()['bible:parseRef'](typed)
        const parsed = refs[0]
        if (!parsed) return
        // "ez 3" was read as Ezra 3: the box, the browse columns and the next launch say so. "Psalm 23" stays as typed.
        const ref = parsed.shortForm ? withBookName(typed, parsed.book) : typed
        const verses = await api()['bible:chapter'](get().translation, parsed.book, parsed.chapter)
        // A later chapter was asked for while this one was read: that one is shown.
        if (load !== chapterLoads) return
        /*
         * The verse kept, else the one the reference names, found by its
         * number rather than its place: a translation that leaves verses out
         * put the cursor past the one asked for. Where it leaves out that one
         * too, the next.
         */
        const wanted = opts?.keepVerse ?? parsed.verse
        const at = wanted ? verses.findIndex((v) => v.verse >= wanted) : 0
        const currentVerseIndex = at >= 0 ? at : Math.max(0, verses.length - 1)
        set({ chapterVerses: verses, bibleRef: ref, currentVerseIndex })
        /*
         * Where the operator got to is worth keeping. The browser reopens
         * here next launch rather than on a chapter chosen at build time.
         * Written once it settles (keepLastChapter), not for every chapter
         * passed on the way.
         */
        if (ref !== get().settings?.bible.lastChapter || lastChapterPending !== null) keepLastChapter(ref)
      } catch {
        /* leave the previous chapter in place on a bad reference */
      } finally {
        if (load === chapterLoads) chapterWanted = null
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
        return { chatEntries: keptHistory(st, { id: newId(), query, results, at: Date.now() }) }
      })
    },

    /* -------------------------------------------------------- timer */

    async refreshTimer() {
      set({ timer: await api()['timer:state']() })
    },

    /* ----------------------------------------------------- overlays */

    setOverlay: (patch) => set(patch as Partial<AppState>),

    closeOverlays: (keep) =>
      set((st) => ({
        searchOpen: false,
        mediaModal: null,
        translationsModal: false,
        quickImportOpen: false,
        importPaths: null,
        quickTimerOpen: false,
        backupOpen: false,
        draftRecoveryOpen: false,
        transcriptHistoryOpen: false,
        compareOpen: null,
        quickEdit: null,
        shortcutsOpen: false,
        updateOpen: false,
        /*
         * Escape closes what is on top, so an editor under the palette stays:
         * it answers its own Escape, which saves it first. The assistant
         * closing the windows leaves one whose edits could not be saved.
         */
        ...(keep === 'editors' || (keep === 'unsaved' && st.unsavedWork.includes('slide-editor')) ? {} : { editorOpen: false, editorThemeId: null }),
        ...(keep === 'editors' || (keep === 'unsaved' && st.unsavedWork.includes('reflow-editor')) ? {} : { reflow: null })
      })),

    openEditor: (itemId, slideIndex) =>
      set((st) => ({
        editorOpen: true,
        editorItemId: itemId ?? st.activeItemId,
        editorThemeId: null,
        selectedSlideIndex: slideIndex ?? st.selectedSlideIndex
      })),

    openThemeEditor: (themeId) => set({ editorOpen: true, editorThemeId: themeId, editorItemId: null }),

    openReflowEditor: (itemId, slideIndex) =>
      set((st) => {
        const id = itemId ?? st.activeItemId
        // The open item's selected slide when none is named; another item's first.
        const slide = slideIndex ?? (id === st.activeItemId ? st.selectedSlideIndex : 0)
        return id ? { reflow: { itemId: id, slide } } : {}
      }),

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
          // Which copy of the open item, in a running order holding it twice; for the actions, not the model.
          openEntry: st.activeEntry,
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
              ? { ...m, pending: false, text: tr('Could not reach the assistant. {reason}', { reason: err instanceof Error ? err.message : '' }).trim() }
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
            m.id === pendingId ? { ...m, pending: false, text: tr('Could not reach the assistant. {reason}', { reason: err instanceof Error ? err.message : '' }).trim() } : m
          ),
          assistantBusy: false,
          assistantProgress: null
        }))
      }
    },

    stopAssistant() {
      if (!get().assistantBusy) return
      assistantStopped = true
      set({ assistantProgress: tr('Stopping…') })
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

    async takeLanguage(code) {
      const held = await Promise.all([
        api()['program:displays']().then((displays) => ({ displays })),
        api()['program:state']().then((program) => ({ program })),
        api()['account:state']().then((account) => ({ account })),
        api()['director:state']().then((director) => ({ director })),
        api()['transcribe:status']().then((transcription) => ({ transcription })),
        api()['stream:state']().then((stream) => ({ stream })),
        get().refreshServer(),
        get().refreshProviders()
      ].map((asked: Promise<Partial<Store> | void>) => asked.catch(() => undefined)))
      set(Object.assign({ language: code }, ...held) as Partial<Store>)
    },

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

declare global {
  interface Window {
    /**
     * The phone remote's and the API's Next and Previous at the end of an
     * item (main's server, rollOnDesk): on into the item beside it in the open
     * playlist, as Next and Previous here do. False when there is none.
     */
    __remoteRoll?: (itemId: Id, delta: 1 | -1) => Promise<unknown>
  }
}

// The thumbnails the media list already has are what still slides draw from, with no request for them.
useStore.subscribe((st) => st.media, (media) => primePosters(media))

/*
 * What the desk has open, kept for the next launch a moment after it changes
 * (Settings ui.lastOpen): it opened on the first playlist's first item and on
 * the Bible page every time (user, Nov 2026: "as much to persist as possible").
 */
let lastOpenTimer: ReturnType<typeof setTimeout> | null = null
useStore.subscribe(
  (st) => [st.ready, st.activePlaylistId, st.activeItemId, st.activeEntry, st.screen] as const,
  ([ready, playlistId, itemId, entry, screen]) => {
    if (!ready) return
    if (lastOpenTimer) clearTimeout(lastOpenTimer)
    lastOpenTimer = setTimeout(() => {
      lastOpenTimer = null
      const st = useStore.getState()
      const was = st.settings?.ui.lastOpen
      // Settings is a place to visit, not the page to open on.
      const page = REOPENED_SCREENS.has(screen) ? screen : (was?.screen ?? 'verses')
      if (was && was.playlistId === playlistId && was.itemId === itemId && was.entry === entry && was.screen === page) return
      void st.patchSettings({ ui: { lastOpen: { playlistId, itemId, entry, screen: page } } })
    }, 800)
  },
  { equalityFn: (a, b) => a.every((v, i) => v === b[i]) }
)

/*
 * An item shown on its own stops being so once another item is opened,
 * however that happens: Next rolling on, the director, a delete. Left set, the
 * same item opened later from the running order came up on its own again.
 */
useStore.subscribe(
  (st) => st.activeItemId,
  (id) => {
    const alone = useStore.getState().shownAlone
    if (alone !== null && alone !== id) useStore.setState({ shownAlone: null })
  }
)

/** What `window.__remoteRoll` does: whether anything went up. */
export const remoteRoll = async (itemId: Id, delta: 1 | -1): Promise<boolean> => {
  if (itemsComing) await itemsComing
  const st = useStore.getState()
  const next = besideInPlaylist(st, itemId, delta)
  if (!next) return false
  const { slides } = next.item
  await st.goLiveSlide(next.item.id, stepSlide(slides, delta > 0 ? -1 : slides.length, delta), next.at)
  return true
}

if (typeof window !== 'undefined') window.__remoteRoll = remoteRoll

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
  patch((m) => ({ ...m, pending: false, text: m.text || (m.confirm ? '' : assistantStopped ? tr('Stopped.') : tr('Done.')) }))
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
