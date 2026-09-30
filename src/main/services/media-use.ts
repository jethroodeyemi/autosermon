/**
 * What uses which media, and which media is a PowerPoint deck's own.
 *
 * Pure functions over plain records, so the rules that decide what disappears
 * from the dock — and, worse, what gets deleted from disk — can be tested
 * without a media store or a library behind them.
 *
 * Two questions:
 *
 *  - Is anything still using this picture? A slide, a theme, a layout, a
 *    prop, a message theme, an item waiting in Recovery, or the screens right
 *    now. A deck's pictures are removed only when the answer is no.
 *  - Is this picture one a PowerPoint import made? Imports before 30 Sep 2026
 *    filed them on a "PowerPoint/<deck>" shelf as ordinary media, and they
 *    flooded the dock. `powerPointPictures` finds them again for the one-time
 *    migration in media.ts, and for documents written before the flag.
 */
import type {
  Background,
  DisplayLayout,
  Folder,
  Id,
  MediaAsset,
  MessageTheme,
  ProgramState,
  Prop,
  ServiceItem,
  Slide,
  Theme
} from '@shared/types'

/** The tag a PowerPoint import puts on its item (pptx-import.ts). */
export const POWERPOINT_TAG = 'powerpoint'

/** The root shelf imports before the flag filed a deck's pictures under. */
export const POWERPOINT_SHELF = 'PowerPoint'

/**
 * Everything in the library that can hold a media id.
 *
 * `items` includes the items waiting in Recovery: an item that can be put
 * back must come back with its pictures.
 */
export interface AssetHolders {
  items: ServiceItem[]
  themes: Theme[]
  layouts: DisplayLayout[]
  props: Prop[]
  messageThemes: MessageTheme[]
}

const addBackground = (bg: Background | null | undefined, into: Set<Id>): void => {
  if (bg?.assetId) into.add(bg.assetId)
}

const addSlide = (slide: Slide | null | undefined, into: Set<Id>): void => {
  if (!slide) return
  addBackground(slide.background, into)
  for (const layer of slide.layers ?? []) {
    if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) into.add(layer.assetId)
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
  for (const item of holders.items) for (const slide of item.slides) addSlide(slide, out)
  for (const theme of holders.themes) {
    addBackground(theme.background, out)
    for (const layer of theme.layers ?? []) {
      if ((layer.kind === 'image' || layer.kind === 'video') && layer.assetId) out.add(layer.assetId)
    }
  }
  for (const layout of holders.layouts) addBackground(layout.background, out)
  for (const prop of holders.props) addSlide(prop.slide, out)
  for (const theme of holders.messageThemes) addSlide(theme.slide, out)
  return out
}

/**
 * The media ids on the screens right now.
 *
 * A slide stays up after its item is deleted — the program holds its own copy
 * — so a picture still being shown is never swept out from under the
 * congregation.
 */
export const assetsOnScreen = (state: Pick<ProgramState, 'content' | 'media' | 'props' | 'messages'> | null | undefined): Set<Id> => {
  const out = new Set<Id>()
  if (!state) return out
  if (state.content?.type === 'slide') addSlide(state.content.slide, out)
  addBackground(state.media, out)
  for (const prop of state.props ?? []) addSlide(prop.slide, out)
  for (const message of state.messages ?? []) addSlide(message.slide, out)
  return out
}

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

/** How long a PowerPoint import can take, from its first picture to the item: PowerPoint drawing forty slides, then reading them. */
const IMPORT_WINDOW_MS = 60 * 60 * 1000

/** Whether a name is one the importer gives a deck's picture: "<deck> — slide 3.png", "<deck> background.png", "<deck> image1.png". */
const namedForDeck = (name: string, decks: Iterable<string>): boolean => {
  for (const deck of decks) {
    if (deck && name.startsWith(`${deck} `)) return true
  }
  return false
}

export interface PowerPointMigration {
  /** Assets to mark internal. */
  internal: Set<Id>
  /** PowerPoint shelves left holding nothing a person would browse, to remove. */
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
): PowerPointMigration => {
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
    const madeByImport = users.some(
      (item) => asset.createdAt <= item.createdAt && asset.createdAt >= item.createdAt - IMPORT_WINDOW_MS
    )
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
