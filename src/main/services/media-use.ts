/**
 * What uses which media, and which media is an imported presentation's own.
 *
 * Pure functions over plain records, so the rules that decide what disappears
 * from the dock — and, worse, what gets deleted from disk — can be tested
 * without a media store or a library behind them.
 *
 * Three questions:
 *
 *  - Is anything still using this file? A slide, a theme, a prop, a message
 *    theme, what a slide, a macro or a timer puts up or plays, an item
 *    waiting in Recovery, or the screens right now. A deck's pictures are
 *    removed, and Clean Up Media offers a file, only when the answer is no.
 *  - Is this picture one a PowerPoint import made? Imports before 30 Sep 2026
 *    filed them on a "PowerPoint/<deck>" shelf as ordinary media, and they
 *    flooded the dock. `powerPointPictures` finds them again for the one-time
 *    migration in media.ts, and for documents written before the flag.
 *  - Is it one a ProPresenter sync brought in for a presentation's slides?
 *    1.0.1 filed those on a shelf named after the presentation's library —
 *    Announcements, Countdowns — and the owner found about 150 of them in the
 *    dock. `proPresenterPictures` finds them for the migration after it.
 */
import type {
  AppTimer,
  Background,
  Folder,
  Id,
  Macro,
  MediaAsset,
  MediaUse,
  MediaUses,
  MessageTheme,
  ProgramState,
  Prop,
  ServiceItem,
  Slide,
  SlideActionDraft,
  Theme,
  TimerCueAction
} from '@shared/types'

/** The tag a PowerPoint import puts on its item (pptx-import.ts). */
export const POWERPOINT_TAG = 'powerpoint'

/** The root shelf imports before the flag filed a deck's pictures under. */
export const POWERPOINT_SHELF = 'PowerPoint'

/**
 * How a synced ProPresenter item's origin tag starts:
 * `propresenter:<key>:<rev>`, see propresenter-sync.ts, which reads it from
 * here so the two cannot drift apart.
 */
export const PROPRESENTER_ORIGIN = 'propresenter:'

/** Whether a ProPresenter workspace sync made this item. */
export const fromProPresenter = (item: Pick<ServiceItem, 'tags'>): boolean =>
  item.tags.some((tag) => tag.startsWith(PROPRESENTER_ORIGIN))

/**
 * Everything in the library that can hold a media id.
 *
 * `items` includes the items waiting in Recovery: an item that can be put
 * back must come back with its pictures.
 */
export interface AssetHolders {
  items: ServiceItem[]
  /** Which of `items` are waiting in Recovery. */
  recovery?: ReadonlySet<Id>
  /** Slide themes, and the ones verses and AI notes are set in. */
  themes: Theme[]
  props: Prop[]
  messageThemes: MessageTheme[]
  /** What a macro does can put a file on the media layer, or play one. */
  macros: Macro[]
  /** And so can what a timer does at a moment. */
  timers: AppTimer[]
}

const addBackground = (bg: Background | null | undefined, into: Set<Id>): void => {
  if (bg?.assetId) into.add(bg.assetId)
}

/** The file an action puts on the media layer, or plays: a slide's, a macro's, a timer's. */
const addAction = (action: SlideActionDraft | TimerCueAction | null | undefined, into: Set<Id>): void => {
  if (action && (action.kind === 'media' || action.kind === 'audio') && action.assetId) into.add(action.assetId)
}

const addSlide = (slide: Slide | null | undefined, into: Set<Id>): void => {
  if (!slide) return
  addBackground(slide.background, into)
  for (const layer of slide.layers ?? []) {
    if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) into.add(layer.assetId)
  }
  for (const action of slide.actions ?? []) addAction(action, into)
}

const addTheme = (theme: Theme, into: Set<Id>): void => {
  addBackground(theme.background, into)
  for (const layer of theme.layers ?? []) {
    if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) into.add(layer.assetId)
  }
}

/** Each thing that can use media, by name, with a way to add the ids it uses: the one walk both questions below are asked of. */
const eachHolder = function* (holders: AssetHolders): Generator<{ use: MediaUse; add: (into: Set<Id>) => void }> {
  for (const item of holders.items) {
    yield {
      use: { kind: holders.recovery?.has(item.id) ? 'recovery' : 'presentation', name: item.name },
      add: (into) => item.slides.forEach((slide) => addSlide(slide, into))
    }
  }
  for (const theme of holders.themes) yield { use: { kind: 'theme', name: theme.name }, add: (into) => addTheme(theme, into) }
  for (const prop of holders.props) yield { use: { kind: 'prop', name: prop.name }, add: (into) => addSlide(prop.slide, into) }
  for (const theme of holders.messageThemes) {
    yield { use: { kind: 'message theme', name: theme.name }, add: (into) => addSlide(theme.slide, into) }
  }
  for (const macro of holders.macros) {
    yield { use: { kind: 'macro', name: macro.name }, add: (into) => (macro.actions ?? []).forEach((action) => addAction(action, into)) }
  }
  for (const timer of holders.timers) {
    yield { use: { kind: 'timer', name: timer.name }, add: (into) => (timer.cues ?? []).forEach((cue) => addAction(cue.action, into)) }
  }
}

/** The media ids one item's slides use. */
export const itemAssets = (item: ServiceItem): Set<Id> => {
  const out = new Set<Id>()
  for (const slide of item.slides) addSlide(slide, out)
  return out
}

/** Every media id anything in the library uses. */
export const assetsInUse = (holders: AssetHolders): Set<Id> => {
  const out = new Set<Id>()
  for (const { add } of eachHolder(holders)) add(out)
  return out
}

/** Which of `ids` something in the library uses, and what does, by name: what Delete says before a file goes. */
export const mediaUses = (holders: AssetHolders, ids: Iterable<Id>): MediaUses => {
  const asked = new Set(ids)
  const used = new Set<Id>()
  const by: MediaUse[] = []
  for (const { use, add } of eachHolder(holders)) {
    const its = new Set<Id>()
    add(its)
    const shared = [...its].filter((id) => asked.has(id))
    if (shared.length === 0) continue
    for (const id of shared) used.add(id)
    by.push(use)
  }
  return { used: [...asked].filter((id) => used.has(id)), by }
}

/**
 * The media ids on the screens right now.
 *
 * A slide stays up after its item is deleted — the program holds its own copy
 * — so a picture still being shown is never swept out from under the
 * congregation. The audio layer's track and the ones queued after it are
 * counted too: Next plays them.
 */
export const assetsOnScreen = (state: Pick<ProgramState, 'content' | 'media' | 'props' | 'messages' | 'audio'> | null | undefined): Set<Id> => {
  const out = new Set<Id>()
  if (!state) return out
  if (state.content?.type === 'slide') addSlide(state.content.slide, out)
  addBackground(state.media, out)
  for (const prop of state.props ?? []) addSlide(prop.slide, out)
  for (const message of state.messages ?? []) addSlide(message.slide, out)
  if (state.audio?.assetId) out.add(state.audio.assetId)
  for (const id of state.audio?.queue ?? []) out.add(id)
  return out
}

/**
 * What a person may not delete now: what the screens show and the track
 * playing. Not the tracks queued after it, which Next skips when they go.
 */
export const assetsShowing = (state: Pick<ProgramState, 'content' | 'media' | 'props' | 'messages' | 'audio'> | null | undefined): Set<Id> =>
  assetsOnScreen(state && { ...state, audio: state.audio && { ...state.audio, queue: [] } })

/**
 * The internal assets nothing uses any more, which may be deleted.
 *
 * Only ever internal ones: a file a person put in the library is theirs to
 * delete, used or not. `candidates` narrows the sweep to the pictures of
 * what was just removed; without it every internal asset is considered.
 */
export const unusedInternal = (
  assets: readonly MediaAsset[],
  inUse: ReadonlySet<Id>,
  candidates?: Iterable<Id>
): MediaAsset[] => {
  const only = candidates ? new Set(candidates) : null
  return assets.filter((a) => a.internal === true && !inUse.has(a.id) && (!only || only.has(a.id)))
}

/** The "PowerPoint" root shelves and every shelf under them. */
export const powerPointShelves = (folders: readonly Folder[]): Set<Id> => {
  const tree = new Set<Id>(folders.filter((f) => f.parentId === null && f.name === POWERPOINT_SHELF).map((f) => f.id))
  // Breadth-first down the tree; bounded by the folder count, so a cycle cannot hang it.
  for (let pass = 0; pass < folders.length; pass += 1) {
    let grew = false
    for (const f of folders) {
      if (!tree.has(f.id) && f.parentId && tree.has(f.parentId)) {
        tree.add(f.id)
        grew = true
      }
    }
    if (!grew) break
  }
  return tree
}

/**
 * How long an import can take, from its first picture to the item:
 * PowerPoint drawing forty slides, then reading them; a ProPresenter sync
 * reading every presentation, and the words on every flyer, before it saves
 * the first item.
 */
const IMPORT_WINDOW_MS = 60 * 60 * 1000

/** Whether a picture was made in the import that saved an item at `at`. */
const madeDuring = (asset: MediaAsset, at: number): boolean =>
  asset.createdAt <= at && asset.createdAt >= at - IMPORT_WINDOW_MS

/** Whether a name is one the importer gives a deck's picture: "<deck> — slide 3.png", "<deck> background.png", "<deck> image1.png". */
const namedForDeck = (name: string, decks: Iterable<string>): boolean => {
  for (const deck of decks) {
    if (deck && name.startsWith(`${deck} `)) return true
  }
  return false
}

export interface PictureMigration {
  /** Assets to mark internal. */
  internal: Set<Id>
  /** The importer's shelves left holding nothing a person would browse, to remove. */
  emptyShelves: Set<Id>
}

/**
 * Finds the pictures earlier PowerPoint imports left as ordinary media.
 *
 * A picture is a deck's own when either
 *  - it sits on a "PowerPoint" shelf (or one under it) and is named the way
 *    the importer names a deck's pictures, after a deck shelf or a
 *    PowerPoint item; or
 *  - only PowerPoint items use it, it is on no shelf of the church's own, and
 *    it is named after one of them or was made while one was being imported.
 *    That catches the pictures of a church that tidied the PowerPoint shelves
 *    away, which moved them to the root.
 *
 * The names matter. The importer handed back a church's own file when a deck
 * held the same bytes, and filed it on the deck's shelf; that file keeps its
 * own name and stays in the dock. So does anything a church put on a
 * PowerPoint shelf, filed on one of its own, or added to a deck from its own
 * media.
 */
export const powerPointPictures = (
  assets: readonly MediaAsset[],
  folders: readonly Folder[],
  holders: AssetHolders
): PictureMigration => {
  const shelves = powerPointShelves(folders)
  const pptItems = holders.items.filter((i) => i.tags.includes(POWERPOINT_TAG))

  // Who uses each asset: PowerPoint items, and whether anything else does.
  const usedByPpt = new Map<Id, ServiceItem[]>()
  for (const item of pptItems) {
    for (const id of itemAssets(item)) {
      const list = usedByPpt.get(id)
      if (list) list.push(item)
      else usedByPpt.set(id, [item])
    }
  }
  const usedElsewhere = assetsInUse({ ...holders, items: holders.items.filter((i) => !i.tags.includes(POWERPOINT_TAG)) })

  const deckNames = new Set<string>([
    ...folders.filter((f) => shelves.has(f.id) && f.parentId !== null).map((f) => f.name),
    ...pptItems.map((i) => i.name)
  ])

  const known = new Set(folders.map((f) => f.id))
  const internal = new Set<Id>()
  for (const asset of assets) {
    if (asset.internal) continue
    const onShelf = asset.folderId ? shelves.has(asset.folderId) : false
    if (onShelf && namedForDeck(asset.name, deckNames)) {
      internal.add(asset.id)
      continue
    }
    // Filed on a shelf of the church's own: a picture someone chose to keep.
    const ownShelf = !!asset.folderId && known.has(asset.folderId) && !onShelf
    const users = usedByPpt.get(asset.id)
    if (!users || ownShelf || usedElsewhere.has(asset.id)) continue
    const madeByImport = users.some((item) => madeDuring(asset, item.createdAt))
    if (madeByImport || namedForDeck(asset.name, users.map((i) => i.name))) internal.add(asset.id)
  }

  // A shelf goes when nothing browsable is left on it or on any shelf under it.
  const browsableOn = new Set<Id>()
  for (const asset of assets) {
    if (asset.internal || internal.has(asset.id) || !asset.folderId) continue
    browsableOn.add(asset.folderId)
  }
  const parentOf = new Map(folders.map((f) => [f.id, f.parentId]))
  const occupied = new Set<Id>()
  for (const id of browsableOn) {
    let cursor: Id | null | undefined = id
    const seen = new Set<Id>()
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor)
      occupied.add(cursor)
      cursor = parentOf.get(cursor) ?? null
    }
  }
  const emptyShelves = new Set<Id>([...shelves].filter((id) => !occupied.has(id)))
  return { internal, emptyShelves }
}

const nameKey = (name: string): string => name.trim().toLowerCase()

/**
 * Finds the pictures earlier ProPresenter syncs left as ordinary media.
 *
 * 1.0.1 imported every picture and video a presentation outside Songs shows,
 * and filed it on a top-level shelf named after the presentation's library.
 * The sync files each item in a folder of that same name, so the libraries
 * are the folders synced presentations sit in, and those shelves are the
 * importer's.
 *
 * A picture is a presentation's own when all of these hold:
 *  - synced presentations use it (in Recovery too), and nothing else does:
 *    no other item, no song, theme, layout, prop or message theme;
 *  - it is on no shelf, or on one of the importer's. Anything on a shelf of
 *    the church's own stays, and that includes a media bin's shelf, where
 *    the sync files what a person chose to copy;
 *  - it was made in the import that created one of them. The sync handed
 *    back a church's own file when a presentation held the same bytes, and
 *    moved it onto the library's shelf; a file that was in the library
 *    before stays in the dock.
 *
 * Each rule leaves a picture visible when unsure. One a later sync brought
 * in when it updated a presentation stays: it looks just like a picture a
 * church added to the dock and put on that presentation the same hour. So
 * does a picture no presentation uses any more: nothing says whose it was.
 * An importer's shelf goes only when this took something off it and it holds
 * nothing browsable, and no shelf under it.
 */
export const proPresenterPictures = (
  assets: readonly MediaAsset[],
  shelves: readonly Folder[],
  libraryFolders: readonly Folder[],
  holders: AssetHolders
): PictureMigration => {
  const synced = new Set(holders.items.filter((item) => item.kind !== 'song' && fromProPresenter(item)))

  const usedBy = new Map<Id, ServiceItem[]>()
  for (const item of synced) {
    for (const id of itemAssets(item)) {
      const list = usedBy.get(id)
      if (list) list.push(item)
      else usedBy.set(id, [item])
    }
  }
  const usedElsewhere = assetsInUse({ ...holders, items: holders.items.filter((item) => !synced.has(item)) })

  const folderNames = new Map(libraryFolders.map((f) => [f.id, nameKey(f.name)]))
  const libraries = new Set<string>()
  for (const item of synced) {
    const name = item.folderId ? folderNames.get(item.folderId) : undefined
    if (name) libraries.add(name)
  }
  const importers = new Set(shelves.filter((f) => f.parentId === null && libraries.has(nameKey(f.name))).map((f) => f.id))
  const known = new Set(shelves.map((f) => f.id))

  const internal = new Set<Id>()
  for (const asset of assets) {
    if (asset.internal) continue
    const users = usedBy.get(asset.id)
    if (!users || usedElsewhere.has(asset.id)) continue
    if (asset.folderId && known.has(asset.folderId) && !importers.has(asset.folderId)) continue
    if (users.some((item) => madeDuring(asset, item.createdAt))) internal.add(asset.id)
  }

  const emptied = new Set<Id>()
  const kept = new Set<Id>()
  for (const asset of assets) {
    if (!asset.folderId) continue
    if (internal.has(asset.id)) {
      if (importers.has(asset.folderId)) emptied.add(asset.folderId)
    } else if (!asset.internal) {
      kept.add(asset.folderId)
    }
  }
  for (const f of shelves) if (f.parentId) kept.add(f.parentId)
  return { internal, emptyShelves: new Set([...emptied].filter((id) => !kept.has(id))) }
}

/**
 * The pictures a document brought in that only its PowerPoint items use.
 *
 * For documents written before the flag: every asset they carry arrives as
 * ordinary media. `fresh` is what the import added to this library — a file
 * already here keeps whatever it was.
 */
export const powerPointOnly = (fresh: Iterable<Id>, items: readonly ServiceItem[], holders: AssetHolders): Set<Id> => {
  const ppt = new Set<Id>()
  for (const item of items) {
    if (item.tags.includes(POWERPOINT_TAG)) for (const id of itemAssets(item)) ppt.add(id)
  }
  const elsewhere = assetsInUse({ ...holders, items: holders.items.filter((i) => !i.tags.includes(POWERPOINT_TAG)) })
  const out = new Set<Id>()
  for (const id of fresh) if (ppt.has(id) && !elsewhere.has(id)) out.add(id)
  return out
}
