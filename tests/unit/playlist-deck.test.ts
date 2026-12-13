/**
 * A playlist's deck: every item of the running order in one scroll, as
 * ProPresenter shows a playlist (PlaylistDeck.tsx, deckSections.ts).
 *
 * What is pinned here:
 *
 *  - each entry's height, from its cards and how many fit in a row, so items
 *    never drawn still have their place;
 *  - only the items near the view are drawn, and a scroll of a few pixels
 *    draws nothing again — a Sunday of fifteen songs and a sermon of three
 *    hundred slides draws a few items, not all of them;
 *  - which item the operator is in as they scroll: the one whose bar has
 *    reached the top, headings passed over, the last at the very end;
 *  - a scroll moves the item being read only when it is the operator's, and
 *    only as it carries them into another item or loses the one they were
 *    in: a click low in the view is not taken back by the next turn of the
 *    wheel, and the app following the live slide moves nothing;
 *  - where the deck shows the open item: among the playlist, or on its own
 *    when it was opened from a folder or the playlist does not hold it;
 *  - the store's side of it: a folder's row shows its item alone until
 *    another is opened, opening by name asks the deck to scroll and the
 *    deck's own opening does not, and a copy named by its entry is that copy;
 *  - an item the deck was scrolled to is highlighted in the library and
 *    nothing else: the open item, its slide, Next, the first slide cued and
 *    the copy on the screens stay as they were; a choice — a row, a slide, a
 *    slide put up — takes the highlight back, as do a delete and another
 *    playlist; and the open item follows a song put up from elsewhere when
 *    the operator had only scrolled on from the one before.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Playlist, ProgramContent, ServiceItem, Slide } from '../../src/shared/types'
import { DECK_SIZES } from '../../src/shared/defaults'
import {
  BAR_HEIGHT,
  DRAW_AHEAD,
  EMPTY_HEIGHT,
  GRID_GAP,
  HEADING_HEIGHT,
  ROW_BLOCK,
  SECTION_GAP,
  cardsPerRow,
  cardsToDraw,
  drawnRuns,
  fittedCardWidth,
  rowsHeight,
  guessUnits,
  nearestScroll,
  readingOnScroll,
  sectionHeight,
  sectionInView,
  sectionOffsets,
  sectionsToDraw,
  spySection,
  type DeckUnits,
  type SectionShape
} from '../../src/renderer/src/screens/service/deckSections'
import { deckEntry, liveEntryIn } from '../../src/renderer/src/lib/runningOrder'
import { useStore } from '../../src/renderer/src/store'

const UNITS: DeckUnits = { card: 140, row: 33 }

/** A Sunday as the deck lays it out: songs of 10 to 40 slides, two headings, a sermon of 300 in the middle. */
const SUNDAY: SectionShape[] = [
  { kind: 'heading', count: 0 },
  ...[12, 30, 18, 40, 22, 10, 36].map((count) => ({ kind: 'item' as const, count })),
  { kind: 'heading', count: 0 },
  { kind: 'item', count: 300 },
  ...[16, 28, 14, 34, 20, 26, 11, 38].map((count) => ({ kind: 'item' as const, count }))
]
const PER_ROW = 4
const heightsOf = (shapes: SectionShape[], view: 'grid' | 'list' = 'grid'): number[] =>
  shapes.map((shape) => sectionHeight(shape, view, PER_ROW, UNITS))
const isItemIn = (shapes: SectionShape[]) => (i: number): boolean => shapes[i]?.kind === 'item'

describe('how tall each entry is', () => {
  it('fits as many cards in a row as the width takes, and always one', () => {
    expect(cardsPerRow(800, 200)).toBe(3)
    expect(cardsPerRow(840, 200)).toBe(4)
    expect(cardsPerRow(100, 200)).toBe(1)
  })

  it('guesses a card from its width: a 16:9 picture in its frame, and the line under it', () => {
    expect(guessUnits(200).card).toBe(Math.round((198 * 9) / 16) + 2 + 5 + 22)
  })

  it('makes an item its bar, its rows of cards and the space after it', () => {
    expect(sectionHeight({ kind: 'item', count: 10 }, 'grid', 4, UNITS)).toBe(BAR_HEIGHT + 3 * 140 + 2 * GRID_GAP + SECTION_GAP)
    expect(sectionHeight({ kind: 'item', count: 8 }, 'grid', 4, UNITS)).toBe(BAR_HEIGHT + 2 * 140 + GRID_GAP + SECTION_GAP)
    expect(sectionHeight({ kind: 'item', count: 10 }, 'list', 4, UNITS)).toBe(BAR_HEIGHT + 10 * 33 + 1 + SECTION_GAP)
  })

  it('gives an empty item one line, and a heading its own line', () => {
    expect(sectionHeight({ kind: 'item', count: 0 }, 'grid', 4, UNITS)).toBe(BAR_HEIGHT + EMPTY_HEIGHT + SECTION_GAP)
    expect(sectionHeight({ kind: 'heading', count: 0 }, 'grid', 4, UNITS)).toBe(HEADING_HEIGHT)
  })

  it('places each entry under the one before', () => {
    expect(sectionOffsets([10, 20, 30])).toEqual([0, 10, 30, 60])
  })
})

describe('the items drawn', () => {
  const offsets = sectionOffsets(heightsOf(SUNDAY))
  const count = SUNDAY.length
  /** The cards a range puts in the page. */
  const cardsIn = (start: number, end: number): number => SUNDAY.slice(start, end).reduce((n, s) => n + s.count, 0)
  const total = cardsIn(0, count)

  it('draws the items in view and a little either side, not the whole Sunday', () => {
    const at = sectionsToDraw({ start: 0, end: 0 }, offsets, 0, 700)
    expect(at.start).toBe(0)
    expect(offsets[at.end - 1]!).toBeLessThanOrEqual(700 + DRAW_AHEAD)
    expect(at.end).toBeLessThan(count)
    // Under a fifth of the cards: the first few songs, not the sermon below them.
    expect(cardsIn(at.start, at.end)).toBeLessThan(total / 5)
  })

  it('keeps what it drew while a scroll stays within it, and draws again once it does not', () => {
    const first = sectionsToDraw({ start: 0, end: 0 }, offsets, 0, 700)
    expect(sectionsToDraw(first, offsets, 120, 700)).toBe(first)
    const far = sectionsToDraw(first, offsets, offsets[12]!, 700)
    expect(far).not.toBe(first)
    expect(far.start).toBeGreaterThan(first.end - 1)
  })

  it('keeps the open item in the page wherever the deck is scrolled', () => {
    expect(drawnRuns(count, { start: 1, end: 4 }, [12])).toEqual([
      [1, 4],
      [12, 13]
    ])
    expect(drawnRuns(count, { start: 1, end: 4 }, [3])).toEqual([[1, 4]])
  })

  it('draws a few rows of a long item it is not open on, and a short one whole', () => {
    // The sermon (300 cards, 75 rows of 4) at the top of the view: its first rows and a block more.
    const at = offsets[9]!
    const sermon = cardsToDraw(300, 'grid', PER_ROW, UNITS, at, at, 700)
    expect(sermon.start).toBe(0)
    expect(sermon.end % PER_ROW).toBe(0)
    expect(sermon.end).toBeLessThan(80)
    // Scrolled half way down it: rows from the middle, starting at a whole row.
    const mid = cardsToDraw(300, 'grid', PER_ROW, UNITS, at, at + 37 * (UNITS.card + GRID_GAP), 700)
    expect(mid.start).toBeGreaterThan(80)
    expect(mid.start % (PER_ROW * ROW_BLOCK)).toBe(0)
    expect(mid.end - mid.start).toBeLessThan(80)
    // Far below it, nothing of it; a song of up to WHOLE_UP_TO cards is drawn whole wherever it is.
    expect(cardsToDraw(300, 'grid', PER_ROW, UNITS, at, at + 100_000, 700)).toEqual({ start: 300, end: 300 })
    expect(cardsToDraw(40, 'grid', PER_ROW, UNITS, at, at + 100_000, 700)).toEqual({ start: 0, end: 40 })
  })

  it('stands the rows not drawn in for exactly the rows they are', () => {
    // Rows above, the gap after them, then the rows drawn: the same place the drawn rows had.
    const full = sectionHeight({ kind: 'item', count: 300 }, 'grid', PER_ROW, UNITS)
    const drawn = { start: 40, end: 80 }
    const rows = 300 / PER_ROW
    const before = rowsHeight(drawn.start / PER_ROW, 'grid', UNITS)
    const after = rowsHeight(rows - drawn.end / PER_ROW, 'grid', UNITS)
    const shown = rowsHeight((drawn.end - drawn.start) / PER_ROW, 'grid', UNITS)
    expect(BAR_HEIGHT + before + GRID_GAP + shown + GRID_GAP + after + SECTION_GAP).toBe(full)
    expect(rowsHeight(3, 'list', UNITS)).toBe(99)
  })

  /** The cards drawn with `open` whole and the deck scrolled to `top`, `ahead` pixels beyond the view. */
  const drawnAt = (open: number, top: number, ahead: number, height = 700): number => {
    const range = sectionsToDraw({ start: 0, end: 0 }, offsets, top, height, ahead)
    let cards = 0
    for (const [from, to] of drawnRuns(count, range, [open])) {
      for (let i = from; i < to; i++) {
        const shape = SUNDAY[i]!
        if (shape.kind !== 'item') continue
        const c = i === open ? { start: 0, end: shape.count } : cardsToDraw(shape.count, 'grid', PER_ROW, UNITS, offsets[i]!, top, height, ahead + 200)
        cards += Math.max(0, Math.min(c.end, shape.count) - c.start)
      }
    }
    return cards
  }

  it('opens a Sunday by the cards in view, about as many as one song alone, and fills in either side after', () => {
    // The song just after the sermon is open, scrolled to its bar: the sermon's last rows, the song whole, the next songs.
    const open = 10
    const opening = drawnAt(open, offsets[open]!, 0)
    const settled = drawnAt(open, offsets[open]!, DRAW_AHEAD)
    // The sermon itself open, at its top.
    const sermon = drawnAt(9, offsets[9]!, 0)
    console.info(
      `[deck] a song of ${SUNDAY[open]!.count} beside the sermon: ${opening} cards as it opens, ${settled} a frame later, of ${total}; the sermon open: ${sermon}`
    )
    expect(opening).toBeLessThan(SUNDAY[open]!.count * 3)
    expect(settled).toBeLessThan(total / 6)
    // Without the sermon's rows windowed it would have been all 300 of them.
    expect(settled).toBeLessThan(300 / 2)
    // The sermon open is the sermon whole, as the deck of one item draws it, and little more.
    expect(sermon).toBeLessThan(300 + 40)
  })

  it('works out a Sunday quickly enough to do on every scroll', () => {
    // Two hundred entries, laid out and windowed at every pixel of a long scroll.
    const shapes = Array.from({ length: 200 }, (_, i): SectionShape => (i % 9 === 0 ? { kind: 'heading', count: 0 } : { kind: 'item', count: 10 + (i % 31) }))
    const t0 = performance.now()
    const offs = sectionOffsets(heightsOf(shapes))
    let range = { start: 0, end: 0 }
    let redraws = 0
    const end = offs[offs.length - 1]!
    for (let top = 0; top < end; top += 4) {
      const next = sectionsToDraw(range, offs, top, 700)
      if (next !== range) redraws += 1
      range = next
      spySection(offs, top, 700, isItemIn(shapes))
    }
    const ms = performance.now() - t0
    const steps = Math.ceil(end / 4)
    console.info(`[deck] ${steps} scroll steps over 200 entries in ${ms.toFixed(1)} ms; redrawn ${redraws} times`)
    expect(ms).toBeLessThan(250)
    // Drawn again every few hundred pixels, not on every step.
    expect(redraws).toBeLessThan(steps / 20)
  })
})

describe('which item the operator is in', () => {
  const offsets = sectionOffsets(heightsOf(SUNDAY))
  const isItem = isItemIn(SUNDAY)
  const height = 700

  it('is the first item at the top, past a heading above it', () => {
    expect(spySection(offsets, -12, height, isItem)).toBe(1)
    expect(spySection(offsets, 0, height, isItem)).toBe(1)
  })

  it('is the item whose bar has reached the top of the view', () => {
    expect(spySection(offsets, offsets[3]!, height, isItem)).toBe(3)
    expect(spySection(offsets, offsets[3]! - 2, height, isItem)).toBe(2)
    expect(spySection(offsets, offsets[3]! + 50, height, isItem)).toBe(3)
  })

  it('passes over a heading, as Next does: the item above it is still the one being read', () => {
    // Entry 8 is a heading, between song 7 and the sermon at 9.
    expect(spySection(offsets, offsets[8]! + 5, height, isItem)).toBe(7)
    expect(spySection(offsets, offsets[9]!, height, isItem)).toBe(9)
  })

  it('is the last item whose bar shows, at the very end where the last can never reach the top', () => {
    const end = offsets[SUNDAY.length]!
    expect(spySection(offsets, end - height, height, isItem)).toBe(SUNDAY.length - 1)
  })

  it('is nothing in a deck of headings alone', () => {
    const shapes: SectionShape[] = [
      { kind: 'heading', count: 0 },
      { kind: 'heading', count: 0 }
    ]
    expect(spySection(sectionOffsets(heightsOf(shapes)), 0, height, isItemIn(shapes))).toBe(-1)
  })

  it('says whether an entry shows at all, leaving out the space after it', () => {
    expect(sectionInView(offsets, 1, 0, height)).toBe(true)
    expect(sectionInView(offsets, 1, offsets[2]! - SECTION_GAP + 1, height)).toBe(false)
    expect(sectionInView(offsets, 12, 0, height)).toBe(false)
  })
})

describe('which item a scroll carries the operator into', () => {
  const offsets = sectionOffsets(heightsOf(SUNDAY))
  const isItem = isItemIn(SUNDAY)
  const height = 700

  it('is the item the operator scrolls into, as its bar reaches the top', () => {
    const was = { spy: 2, reading: 2, byOperator: true }
    expect(readingOnScroll(offsets, offsets[3]!, height, isItem, was)).toEqual({ spy: 3, reading: 3 })
  })

  it('is none for a scroll of the app’s own, which keeps where it is for the next', () => {
    const was = { spy: 2, reading: 5, byOperator: false }
    expect(readingOnScroll(offsets, offsets[3]!, height, isItem, was)).toEqual({ spy: 3, reading: null })
  })

  it('stays the item clicked low in the view while the wheel turns within the item above it', () => {
    // The first song fills the top of the view; the operator clicked in the second, under it.
    const top = offsets[1]! + 100
    const was = { spy: 1, reading: 2, byOperator: true }
    expect(sectionInView(offsets, 2, top + 60, height)).toBe(true)
    expect(readingOnScroll(offsets, top + 60, height, isItem, was)).toEqual({ spy: 1, reading: null })
  })

  it('is the item in view once the one being read has left it, though no bar crossed the top', () => {
    // The sermon is being read; the operator scrolls back up into song 7 until the sermon is gone below.
    const top = offsets[7]!
    expect(sectionInView(offsets, 9, top, height)).toBe(false)
    expect(readingOnScroll(offsets, top, height, isItem, { spy: 7, reading: 9, byOperator: true })).toEqual({ spy: 7, reading: 7 })
  })

  it('is none when the operator is already in the item being read', () => {
    expect(readingOnScroll(offsets, offsets[4]!, height, isItem, { spy: 3, reading: 4, byOperator: true })).toEqual({ spy: 4, reading: null })
  })
})

describe('bringing a card into view', () => {
  it('moves the least it can, as scrollIntoView nearest does', () => {
    expect(nearestScroll(100, 200, 600)).toBeNull()
    expect(nearestScroll(-40, 60, 600)).toBe(-52)
    expect(nearestScroll(560, 700, 600)).toBe(112)
    // Taller than the view: from its top.
    expect(nearestScroll(-40, 900, 600)).toBe(-52)
  })
})

/* -------------------------------------------------- the store's side */

const slide = (id: string): Slide =>
  ({ id, kind: 'text', background: { type: 'color', color: '#000' }, layers: [], transition: { type: 'cut', duration: 0 } }) as unknown as Slide
const item = (id: string, slides: number): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#fff',
  slides: Array.from({ length: slides }, (_, i) => slide(`${id}-${i}`)),
  tags: [],
  createdAt: 1,
  updatedAt: 1
})
const playlist = (id: string, itemIds: string[]): Playlist => ({ id, name: id, itemIds, separators: [{ id: 'h1', name: 'Worship' }] }) as Playlist

describe('where the deck shows the open item', () => {
  const order = playlist('p', ['h1', 'zop', 'wim', 'zop'])

  it('is its entry in the open playlist, the copy it was opened from', () => {
    expect(deckEntry(order, 'zop', null, null)).toBe(1)
    expect(deckEntry(order, 'zop', 3, null)).toBe(3)
    expect(deckEntry(order, 'wim', null, null)).toBe(2)
  })

  it('is on its own when it came from a folder, the playlist does not hold it, or none is open', () => {
    expect(deckEntry(order, 'zop', 1, 'zop')).toBe(-1)
    expect(deckEntry(order, 'loose', null, null)).toBe(-1)
    expect(deckEntry(null, 'zop', null, null)).toBe(-1)
    // Another item shown alone a moment ago says nothing about this one.
    expect(deckEntry(order, 'wim', 2, 'zop')).toBe(2)
  })
})

describe('opening items for the deck', () => {
  let shown: string[] = []
  const report = (content: ProgramContent | null): void =>
    useStore.getState().handleEvent({ type: 'program:state', state: { ...useStore.getState().program, content } })

  beforeEach(() => {
    shown = []
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: {
        'program:show': async (content: ProgramContent) => {
          if (content.type === 'slide') shown.push(`${content.itemId}:${content.slideIndex}`)
          report(content)
        },
        'program:clearSlide': async () => report(null),
        'library:saveItem': async (it: ServiceItem) => it,
        'library:savePlaylist': async (pl: Playlist) => pl
      }
    }
    report(null)
    useStore.setState({
      items: [item('zop', 3), item('wim', 2), item('loose', 2)],
      playlists: [playlist('p', ['h1', 'zop', 'wim', 'zop']), playlist('q', ['h1', 'zop', 'wim', 'zop', 'loose'])],
      activePlaylistId: 'p',
      activeItemId: null,
      activeEntry: null,
      shownAlone: null,
      deckReveal: 0,
      deckReading: null,
      cued: false,
      selectedSlideIndex: 0,
      liveCopy: null,
      liveKey: null,
      libraryView: { kind: 'playlist' }
    })
  })

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('asks the deck to scroll to an item opened by name, and not to one the deck opened itself', () => {
    useStore.getState().setActiveItem('wim', 2)
    expect(useStore.getState()).toMatchObject({ activeItemId: 'wim', activeEntry: 2, deckReveal: 1 })
    useStore.getState().setActiveItem('zop', 3, 'deck')
    expect(useStore.getState()).toMatchObject({ activeItemId: 'zop', activeEntry: 3, deckReveal: 1 })
  })

  it('shows an item opened from a folder on its own until another is opened, however that is', async () => {
    useStore.getState().setActiveItem('zop', null, 'folder')
    expect(useStore.getState().shownAlone).toBe('zop')
    // Next rolling on from its last slide opens the next song of the playlist: shown among the rest.
    await useStore.getState().goLiveSlide('zop', 2)
    await useStore.getState().nextSlide()
    expect(shown).toEqual(['zop:2', 'wim:0'])
    expect(useStore.getState()).toMatchObject({ activeItemId: 'wim', shownAlone: null })
  })

  it('takes the open row clicked again back into the playlist, or out of it, keeping the slide', () => {
    useStore.getState().setActiveItem('zop', null, 'folder')
    useStore.getState().selectSlide(2)
    useStore.getState().showOpenItem(false)
    expect(useStore.getState()).toMatchObject({ shownAlone: null, selectedSlideIndex: 2, deckReveal: 2 })
    useStore.getState().showOpenItem(true)
    expect(useStore.getState()).toMatchObject({ shownAlone: 'zop', selectedSlideIndex: 2 })
  })

  it('opens the copy named by its entry, and the first copy for a place that is not that item', () => {
    useStore.getState().revealItem('zop', 1, 3)
    expect(useStore.getState()).toMatchObject({ activeItemId: 'zop', activeEntry: 3, selectedSlideIndex: 1, deckReveal: 1 })
    useStore.getState().revealItem('zop', 0, 2)
    expect(useStore.getState().activeEntry).toBeNull()
  })

  it('opens a new item once it is in the running order, at its place there', async () => {
    const opened: Array<[string | null, boolean]> = []
    const off = useStore.subscribe((st) => {
      const pl = st.playlists.find((p) => p.id === 'p')
      opened.push([st.activeItemId, !!st.activeItemId && !!pl?.itemIds.includes(st.activeItemId)])
    })
    const made = await useStore.getState().createItem({ name: 'Fresh' })
    off()
    expect(useStore.getState()).toMatchObject({ activeItemId: made.id, activeEntry: 4, shownAlone: null })
    // Never open while the playlist did not hold it yet: the deck would show it alone for a moment.
    expect(opened.filter(([id]) => id === made.id).every(([, inOrder]) => inOrder)).toBe(true)
  })
})

describe('an item the deck was scrolled to', () => {
  let shown: string[] = []
  const slideOf = (id: string, index: number): ProgramContent =>
    ({ type: 'slide', itemId: id, slideIndex: index, slide: slide(`${id}-${index}`) }) as ProgramContent
  const report = (content: ProgramContent | null): void =>
    useStore.getState().handleEvent({ type: 'program:state', state: { ...useStore.getState().program, content } })
  const st = (): ReturnType<typeof useStore.getState> => useStore.getState()

  beforeEach(() => {
    shown = []
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: {
        'program:show': async (content: ProgramContent) => {
          if (content.type === 'slide') shown.push(`${content.itemId}:${content.slideIndex}`)
          report(content)
        },
        'program:clearSlide': async () => report(null),
        'library:deleteItem': async () => undefined,
        'library:deletePlaylist': async () => undefined
      }
    }
    report(null)
    // The order open: heading, zop, wim, zop again, loose. Another, and an item neither holds.
    useStore.setState({
      items: [item('zop', 3), item('wim', 2), item('loose', 2), item('stray', 1)],
      playlists: [playlist('q', ['h1', 'zop', 'wim', 'zop', 'loose']), playlist('r', ['wim', 'loose'])],
      activePlaylistId: 'q',
      activeItemId: null,
      activeEntry: null,
      shownAlone: null,
      deckReveal: 0,
      deckReading: null,
      cued: false,
      selectedSlideIndex: 0,
      liveCopy: null,
      liveKey: null,
      libraryView: { kind: 'playlist' }
    })
  })

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('is highlighted in the library, and the item open, its slide and the deck stay as they were', () => {
    st().setActiveItem('zop', 1)
    st().selectSlide(2)
    st().setDeckReading(2)
    expect(st()).toMatchObject({ activeItemId: 'zop', activeEntry: 1, selectedSlideIndex: 2, cued: true, deckReveal: 1, deckReading: 2 })
    // On to another, and back into the open item: the highlight is the open item's again, its slide as it was.
    st().setDeckReading(4)
    st().setDeckReading(null)
    expect(st()).toMatchObject({ activeItemId: 'zop', activeEntry: 1, selectedSlideIndex: 2, cued: true, deckReveal: 1, deckReading: null })
  })

  it('leaves Next stepping on from the copy on the screens, not the copy scrolled to', async () => {
    // The second zop's last slide is up; the operator scrolls back up to read wim.
    await st().goLiveSlide('zop', 2, 3)
    st().setDeckReading(2)
    // Marked in the copy it went up from, in the deck and the library.
    expect(liveEntryIn(st().playlists[0], 'zop', st().liveCopy)).toBe(3)
    await st().nextSlide()
    expect(shown).toEqual(['zop:2', 'loose:0'])
    // The same scrolled to the first copy of the song that is up.
    await st().goLiveSlide('zop', 2, 3)
    st().setDeckReading(1)
    await st().nextSlide()
    expect(shown.slice(-2)).toEqual(['zop:2', 'loose:0'])
  })

  it('leaves the slide cued on the item open: Next puts it up, not the first of the one scrolled to', async () => {
    st().setActiveItem('wim', 2)
    st().setDeckReading(4)
    await st().nextSlide()
    expect(shown).toEqual(['wim:0'])
    // The slide put up is a choice: the highlight is back on the open item.
    expect(st()).toMatchObject({ activeItemId: 'wim', activeEntry: 2, deckReading: null })
  })

  it('goes on after Clear from the slide that was up, not from the item scrolled to', async () => {
    await st().goLiveSlide('zop', 1, 1)
    await st().clearSlide()
    st().setDeckReading(2)
    await st().nextSlide()
    expect(shown).toEqual(['zop:1', 'zop:2'])
  })

  it('gives the highlight back to the open item once the operator chooses one', async () => {
    const reads = (): number | null => st().deckReading
    st().setActiveItem('zop', 1)
    // Its row clicked again.
    st().setDeckReading(2)
    st().showOpenItem(false)
    expect(reads()).toBeNull()
    // Another row, or a slide clicked in another item of the deck.
    st().setDeckReading(2)
    st().setActiveItem('wim', 2)
    expect(reads()).toBeNull()
    st().setDeckReading(4)
    st().setActiveItem('loose', 4, 'deck')
    expect(st()).toMatchObject({ activeItemId: 'loose', activeEntry: 4, deckReading: null })
    // Found by search or the assistant.
    st().setDeckReading(2)
    st().revealItem('zop', 0, 3)
    expect(reads()).toBeNull()
    // A slide put up.
    st().setDeckReading(2)
    await st().goLiveSlide('zop', 0, 3)
    expect(reads()).toBeNull()
  })

  it('gives the highlight back when the running order changes under it', async () => {
    st().setActiveItem('zop', 1)
    // An item the open playlist does not hold, deleted: the entries are where they were.
    st().setDeckReading(4)
    await st().deleteItem('stray')
    expect(st().deckReading).toBe(4)
    // One it holds: the entries after it have moved.
    await st().deleteItem('wim')
    expect(st()).toMatchObject({ activeItemId: 'zop', deckReading: null })
    // Another playlist opened, or this one deleted.
    st().setDeckReading(3)
    st().setActivePlaylist('r')
    expect(st().deckReading).toBeNull()
    st().setDeckReading(1)
    await st().deletePlaylist('r')
    expect(st().deckReading).toBeNull()
  })

  it('follows a song the voice puts up when the operator had only scrolled on from the one up', async () => {
    await st().goLiveSlide('zop', 0, 1)
    st().setDeckReading(2)
    // Put up from elsewhere: the director, the voice, the remote.
    report(slideOf('loose', 0))
    expect(st()).toMatchObject({ activeItemId: 'loose', activeEntry: null, deckReading: null, cued: false })
    expect(liveEntryIn(st().playlists[0], 'loose', st().liveCopy)).toBe(4)
  })

  it('stays on an item the operator chose to work in when a song is put up from elsewhere', async () => {
    await st().goLiveSlide('zop', 0, 1)
    st().setActiveItem('wim', 2)
    st().setDeckReading(4)
    report(slideOf('loose', 0))
    expect(st()).toMatchObject({ activeItemId: 'wim', activeEntry: 2, deckReading: 4 })
  })

  it('stays on the item scrolled to while the song up moves on, and Next is that song’s', async () => {
    await st().goLiveSlide('zop', 0, 1)
    st().setDeckReading(4)
    report(slideOf('zop', 1))
    expect(st()).toMatchObject({ activeItemId: 'zop', activeEntry: 1, deckReading: 4 })
    await st().nextSlide()
    expect(shown).toEqual(['zop:0', 'zop:2'])
  })
})

/*
 * Cards were drawn at the Size slider's width and left a row's spare room at
 * its right (user, Nov 2026). Widened to share the row, their size moved only
 * when the number across did, and one card filled the deck a quarter of the
 * way along the slider (user, 9 Dec 2026). They are drawn at the slider's size
 * now, a row starting at the left, its spare room at its right (the same day).
 */
describe('cards follow the slider, a row starting at the left', () => {
  it('draws a card at every size the slider asks for, no wider than the deck', () => {
    const sizes = new Set<number>()
    for (let asked = DECK_SIZES.min; asked <= 1000; asked++) sizes.add(fittedCardWidth(1000, asked))
    expect(sizes.size, 'a size for every step of the slider, not one for each number across').toBe(1000 - DECK_SIZES.min + 1)
    expect(fittedCardWidth(1000, 300)).toBe(300)
    expect(fittedCardWidth(500, 800)).toBe(500)
  })

  it('draws one card the deck’s width at the slider’s right end, however wide the deck', () => {
    for (const width of [400, 1280, 2400]) expect(fittedCardWidth(width, DECK_SIZES.fill)).toBe(width)
  })

  it('draws a card a size it could be before the deck is measured', () => {
    expect(fittedCardWidth(0, 300)).toBe(300)
    expect(fittedCardWidth(0, DECK_SIZES.fill)).toBeLessThanOrEqual(1200)
  })

  it('fits as many in a row as the size allows at the grid’s gap, the rest of the row left empty at its right', () => {
    for (const width of [400, 777, 1000, 1280, 1919]) {
      for (const asked of [180, 233, 260, 333, 420, 800]) {
        const card = fittedCardWidth(width, asked)
        const n = cardsPerRow(width, card)
        expect(n * card + (n - 1) * GRID_GAP, `${width} at ${asked}`).toBeLessThanOrEqual(width)
        // One more would not fit: what is left at the right is less than a card.
        expect(width - (n * card + (n - 1) * GRID_GAP), `${width} at ${asked}`).toBeLessThan(card + GRID_GAP)
      }
    }
  })
})
