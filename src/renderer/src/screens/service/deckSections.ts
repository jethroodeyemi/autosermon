/**
 * The deck of a whole playlist, as ProPresenter shows one: every item of the
 * running order in one scroll, each under a bar with its name, a heading as a
 * line of its own. These are its rules that need no screen.
 *
 * A Sunday's order is fifteen songs of ten to forty slides, with a sermon of
 * three hundred among them, and drawing every card of all of them was three
 * times the work of the longest item alone. Only the items near the view are
 * drawn; spacers stand in for the rest at the height each would be, so the
 * scroll bar and every item's place are as they would be with all of it drawn.
 * The heights are worked out from the cards' size and how many fit in a row,
 * and an item drawn is measured, so one that came out another height is
 * placed by what it really is.
 *
 * Which item the operator is reading, as they scroll, is decided here too
 * (`spySection`, `readingOnScroll`), so it can be tested.
 */
import { rowAt, type RowRange } from './listWindow'

/** The deck's own padding (.gridWrap): its list starts this far down the scroll. */
export const DECK_PAD = 12
/** The gap between cards in a row and between rows (.grid). */
export const GRID_GAP = 10
/** An item's bar with the space under it (.sectionBar). */
export const BAR_HEIGHT = 38
/** A heading's line with its space (.sectionHeading). */
export const HEADING_HEIGHT = 34
/** The space after an item's slides, before the next bar (.section). */
export const SECTION_GAP = 18
/** The line an item with no slides shows in their place (.sectionEmpty). */
export const EMPTY_HEIGHT = 32
/** How far beyond the view items are drawn, above and below: a quick scroll shows no blanks. */
export const DRAW_AHEAD = 600

/** One entry of the running order, as the deck lays it out. */
export interface SectionShape {
  kind: 'item' | 'heading'
  /** The slides it shows (those the filter leaves); none for a heading. */
  count: number
}

/** What the deck's cards measure, read from cards on screen, guessed until there are some. */
export interface DeckUnits {
  /** A grid card: its picture, frame and the line under it. */
  card: number
  /** A row of the list view, its border included. */
  row: number
}

/** The usual slide's height over its width. */
const WIDE = 9 / 16

/** The cards' size before any has been measured: a picture at 16:9 under a 2 px frame, and a 22 px line under it. */
export const guessUnits = (thumbWidth: number): DeckUnits => ({
  card: Math.round(((thumbWidth - 2) * 9) / 16) + 2 + 5 + 22,
  row: 33
})

/**
 * The cards' size for an item of another shape: `units` are those of 16:9
 * cards `cardWidth` wide, and `ratio` is the height of its slides over their
 * width.
 */
export const shapedUnits = (units: DeckUnits, cardWidth: number, ratio: number): DeckUnits =>
  Math.abs(ratio - WIDE) < 0.001 ? units : { ...units, card: units.card + (ratio - WIDE) * (cardWidth - 2) }

/** How many cards of `cardWidth` fit across `width`, at the grid's gap: always at least one. */
export const cardsPerRow = (width: number, cardWidth: number, gap = GRID_GAP): number =>
  Math.max(1, Math.floor((width + gap) / (cardWidth + gap)))

/**
 * The width a deck last measured its cards' room at: the next deck starts
 * there, and rarely draws twice. The Size slider follows it too, as its right
 * end (subscribeDeckWidth).
 */
let deckWidthSeen = 0
const deckWidthListeners = new Set<() => void>()
export const lastDeckWidth = (): number => deckWidthSeen
export const keepDeckWidth = (width: number): void => {
  if (!(width > 0) || width === deckWidthSeen) return
  deckWidthSeen = width
  for (const heard of deckWidthListeners) heard()
}
export const subscribeDeckWidth = (heard: () => void): (() => void) => {
  deckWidthListeners.add(heard)
  return () => void deckWidthListeners.delete(heard)
}

/** The narrowest a card is drawn, however narrow the deck. */
const MIN_CARD = 80

/** A card's width before the deck has been measured: the slider's right end is no size to guess at. */
const UNMEASURED_MAX = 1200

/**
 * The width each card is drawn at: the Size slider's, no wider than the deck.
 *
 * Cards were drawn as many as fit at the slider's size, widened to share the
 * row (user, Nov 2026: "why don't the slides on that row expand to fill the
 * row"). Their size then moved only when the number in a row did, 4, 3, 2, 1
 * across, and one card filled the deck a quarter of the way along the slider
 * (user, 9 Dec 2026: "shouldn't the sizing be more fluid"). Drawn at the
 * slider's size, a row starts at the left and keeps the grid's gap, and what
 * is left over is at its right: spread between the cards it read as gaps
 * opening up as the slider moved (user, the same day: "why not align them
 * left so all the extra space is to the right"). The slider's right end
 * (DECK_SIZES.fill) is one card the deck's width.
 */
export const fittedCardWidth = (width: number, asked: number): number => {
  if (!(width > 0)) return Math.min(asked, UNMEASURED_MAX)
  return Math.max(MIN_CARD, Math.min(Math.round(asked), Math.floor(width)))
}

/**
 * How tall one entry is in the deck, the space after it included.
 *
 * A grid item is its bar, then rows of cards; the list view is a framed list
 * of rows (1 px of frame above and below, the last row with no line under
 * it). An item with nothing to show keeps one line saying so.
 */
export const sectionHeight = (
  shape: SectionShape,
  view: 'grid' | 'list',
  perRow: number,
  units: DeckUnits
): number => {
  if (shape.kind === 'heading') return HEADING_HEIGHT
  if (shape.count === 0) return BAR_HEIGHT + EMPTY_HEIGHT + SECTION_GAP
  if (view === 'list') return BAR_HEIGHT + shape.count * units.row + 1 + SECTION_GAP
  const rows = Math.ceil(shape.count / Math.max(1, perRow))
  return BAR_HEIGHT + rows * units.card + (rows - 1) * GRID_GAP + SECTION_GAP
}

/**
 * Where each entry starts from the top of the deck's list, given each one's
 * height. One more than there are entries: the last is where the list ends.
 */
export const sectionOffsets = (heights: readonly number[]): number[] => {
  const out = new Array<number>(heights.length + 1)
  out[0] = 0
  for (let i = 0; i < heights.length; i++) out[i + 1] = out[i]! + heights[i]!
  return out
}

/**
 * The entries to draw for a deck scrolled `top` pixels and `height` tall: those
 * in view and `ahead` pixels either side.
 *
 * The ones already drawn are kept while they still cover that with half of
 * `ahead` to spare, so a scroll draws again every few hundred pixels rather
 * than on every one. `current` itself comes back when nothing needs to change.
 */
export const sectionsToDraw = (
  current: RowRange,
  offsets: readonly number[],
  top: number,
  height: number,
  ahead = DRAW_AHEAD
): RowRange => {
  const count = offsets.length - 1
  if (count <= 0) return current.start === 0 && current.end === 0 ? current : { start: 0, end: 0 }
  const need = { start: rowAt(offsets, Math.max(0, top - ahead / 2)), end: rowAt(offsets, top + height + ahead / 2) + 1 }
  const want = { start: rowAt(offsets, Math.max(0, top - ahead)), end: rowAt(offsets, top + height + ahead) + 1 }
  const covered = current.start <= need.start && current.end >= need.end
  // A range left far wider than it needs (the deck was cut down, or drawn before it was measured) is drawn again to fit.
  const fits = current.end <= count && current.start >= want.start && current.end <= want.end
  if (covered && fits) return current
  return want
}

/**
 * Which entry the operator is in, scrolled `top` pixels down a deck `height`
 * tall: the last item whose bar has reached the top of the view. Scrolled to
 * the very end, where the items under the last full one can never reach the
 * top, it is the last item whose bar shows. Headings are passed over, as they
 * are by Next. -1 when the deck holds no item.
 *
 * `isItem(i)` says whether entry `i` is an item.
 */
export const spySection = (
  offsets: readonly number[],
  top: number,
  height: number,
  isItem: (index: number) => boolean
): number => {
  const count = offsets.length - 1
  if (count <= 0) return -1
  const end = offsets[count]!
  const atEnd = top + height >= end - 1
  // A bar a pixel past the top has reached it: a deck scrolled to an item puts its bar at the top exactly.
  const line = atEnd ? top + height - BAR_HEIGHT : top + 1
  let at = rowAt(offsets, Math.max(0, line))
  while (at >= 0 && !isItem(at)) at--
  if (at >= 0) return at
  // Above the first item: a heading at the top of the order belongs to the item under it.
  for (let i = 0; i < count; i++) if (isItem(i)) return i
  return -1
}

/** Whether any of entry `index` shows in a deck scrolled `top` pixels down and `height` tall. */
export const sectionInView = (offsets: readonly number[], index: number, top: number, height: number): boolean => {
  if (index < 0 || index >= offsets.length - 1) return false
  // Its space after it is not it.
  return offsets[index]! < top + height && offsets[index + 1]! - SECTION_GAP > top
}

/** Up to this many cards an item not open is drawn whole: drawing only some of its rows saves nothing worth having. */
export const WHOLE_UP_TO = 48
/** A long item's rows are drawn this many at a time, so a scroll draws it again every few rows, not every one. */
export const ROW_BLOCK = 6
/** How far the deck scrolls before it works out again which of a long item's cards to draw. */
export const BAND_STEP = 200

/** The cards of an item to draw, by their place in what it shows: from `start` up to `end`. */
export interface CardRange {
  start: number
  end: number
}

/**
 * Which of a long item's cards to draw, for a deck scrolled `top` pixels and
 * `height` tall: the rows in view and `ahead` pixels either side, in blocks of
 * rows. The sermon of three hundred slides next to the song being run is a
 * few rows of it, not three hundred cards. An item of up to WHOLE_UP_TO cards
 * is drawn whole. `sectionTop` is where the item starts in the deck.
 */
export const cardsToDraw = (
  count: number,
  view: 'grid' | 'list',
  perRow: number,
  units: DeckUnits,
  sectionTop: number,
  top: number,
  height: number,
  ahead = DRAW_AHEAD
): CardRange => {
  if (count <= WHOLE_UP_TO) return { start: 0, end: count }
  const per = view === 'grid' ? Math.max(1, perRow) : 1
  const pitch = view === 'grid' ? units.card + GRID_GAP : units.row
  const rows = Math.ceil(count / per)
  const first = sectionTop + BAR_HEIGHT
  const from = Math.floor((top - ahead - first) / pitch)
  const to = Math.floor((top + height + ahead - first) / pitch)
  const startRow = Math.min(rows, Math.max(0, Math.floor(from / ROW_BLOCK) * ROW_BLOCK))
  const endRow = Math.min(rows, Math.max(startRow, (Math.floor(to / ROW_BLOCK) + 1) * ROW_BLOCK))
  return { start: startRow * per, end: Math.min(count, endRow * per) }
}

/** How tall `rows` rows of cards are, as the space that stands in for them: no gap after the last. */
export const rowsHeight = (rows: number, view: 'grid' | 'list', units: DeckUnits): number => {
  if (rows <= 0) return 0
  return view === 'grid' ? rows * units.card + (rows - 1) * GRID_GAP : rows * units.row
}

/** The deck as the last scroll left it, and who is scrolling it now. */
export interface ScrollState {
  /** spySection at the last scroll, whoever made it. */
  spy: number
  /**
   * The place of the item the operator is reading: the one they last scrolled
   * into, else the open item; -1 when it is not in the deck.
   */
  reading: number
  /** The operator is scrolling (deckScroll.ts useOperatorScroll), not the app. */
  byOperator: boolean
}

/**
 * The item a scroll of the deck has carried the operator into, to read, as an
 * entry's place, or null for no change; and spySection now, to keep for the
 * next scroll. The library highlights that item; it opens nothing.
 *
 * Only the operator's own scroll moves it, and then only when it has carried
 * them into another item — its bar has reached the top of the view — or the
 * item they were in has left the view altogether. Between those, the item
 * they clicked in stays the one they are in: one clicked low in the view,
 * under the bar of the item above, is not taken from them by the next turn of
 * the wheel. A scroll of the app's own (following the live slide, going to an
 * item opened from its row) moves nothing, so it never fights the item it
 * went to.
 */
export const readingOnScroll = (
  offsets: readonly number[],
  top: number,
  height: number,
  isItem: (index: number) => boolean,
  was: ScrollState
): { spy: number; reading: number | null } => {
  const spy = spySection(offsets, top, height, isItem)
  if (spy < 0 || !was.byOperator || spy === was.reading) return { spy, reading: null }
  const lost = was.reading < 0 || !sectionInView(offsets, was.reading, top, height)
  return { spy, reading: spy !== was.spy || lost ? spy : null }
}

/** The room left between a card brought into view and the deck's edge: its padding. */
export const REVEAL_MARGIN = 12

/**
 * How far to scroll so a box `boxTop` to `boxBottom` pixels from the top of a
 * view `height` tall is in it, moving as little as possible, as
 * scrollIntoView({ block: 'nearest' }) does; null when it already is. A box
 * taller than the view shows from its top.
 */
export const nearestScroll = (boxTop: number, boxBottom: number, height: number, margin = REVEAL_MARGIN): number | null => {
  if (boxTop >= margin && boxBottom <= height - margin) return null
  if (boxTop < margin || boxBottom - boxTop > height - 2 * margin) return boxTop - margin
  return boxBottom - height + margin
}

/**
 * The entries to put in the page, in order, as runs: the range, and each
 * pinned entry outside it (the open item, so its cards are always there to
 * click, focus and find). Runs that touch are made one.
 */
export { drawnRuns } from './listWindow'
