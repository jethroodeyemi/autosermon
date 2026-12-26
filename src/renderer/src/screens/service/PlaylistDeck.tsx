/**
 * A playlist's deck: every item of the open running order in one scroll, as
 * ProPresenter shows a playlist. Each item is a bar with its name over its
 * slides; a heading of the order is a line of its own. Scrolling from the
 * last slide of one song goes straight on into the next, where the deck of
 * one item made the operator click each row in turn.
 *
 * The open item is still the one the toolbar, the deck's keys and the
 * selection act on. It is the item the operator chose to work in: opened
 * from its row, its bar or a slide clicked in it, or put up. Scrolling
 * chooses nothing. The item scrolled into (readingOnScroll says which, and
 * when) is highlighted in the library, and that is all (the store's
 * deckReading): the toolbar, Next, the section keys and the cued first slide
 * stay with the open item, so reading ahead never changes what they act on
 * or what goes up. Only the open item's cards carry data-slide-index; another
 * item's carry data-section-slide-index, so whatever finds "the open item's
 * slide N" finds that one card and not one of every item.
 *
 * Only the items near the view are drawn (deckSections.ts). The open item is
 * always drawn, wherever it is scrolled, so its cards are there to click,
 * focus and follow.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Id, Playlist, ServiceItem } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { itemSize } from '@shared/sizes'
import { Button, Empty, cx } from '@/components/ui'
import { useStableCallback } from '@/lib/useStableCallback'
import { SlideBody, useMediaDrop, type SlideEntry } from './SlideGrid'
import { slideMatches } from './SlideCard'
import { entryKeys } from './orderEdits'
import type { RowRange } from './listWindow'
import {
  BAND_STEP,
  DECK_PAD,
  DRAW_AHEAD,
  cardsPerRow,
  cardsToDraw,
  drawnRuns,
  fittedCardWidth,
  keepDeckWidth,
  lastDeckWidth,
  rowsHeight,
  guessUnits,
  readingOnScroll,
  sectionHeight,
  shapedUnits,
  sectionOffsets,
  sectionsToDraw,
  spySection,
  type DeckUnits
} from './deckSections'
import { useFollowLive, useOperatorScroll } from './deckScroll'
import s from './service.module.css'

/** What a section hands back: which entry of the running order, its item, and the rest. */
export interface DeckHandlers {
  /** The operator is working in this entry now: its bar clicked, a slide dragged. */
  onOpen: (entry: number, item: ServiceItem) => void
  /** The operator has scrolled into this entry (readingOnScroll): highlight it in the library, and open nothing. */
  onScrolledTo: (entry: number, item: ServiceItem) => void
  onSelect: (entry: number, item: ServiceItem, index: number, e: React.MouseEvent) => void
  onGoLive: (entry: number, item: ServiceItem, index: number) => void
  onSlideContext: (entry: number, item: ServiceItem, index: number, e: React.MouseEvent) => void
  /** A right-click on the space around an item's slides. */
  onSectionContext: (entry: number, item: ServiceItem, e: React.MouseEvent) => void
  /** The item's own menu: its bar right-clicked, or its ··· button. */
  onItemMenu: (entry: number, item: ServiceItem, e: React.MouseEvent) => void
  onMove: (entry: number, item: ServiceItem, from: number, to: number) => void
  onDropMedia: (entry: number, item: ServiceItem, assetIds: string[]) => void
  /** The open item's New slide: its tile, the line under its list, or its empty state's button. */
  onNewSlide: (entry: number, item: ServiceItem) => void
  /** The open item's empty state's "+ Add content". */
  onAddContent: (entry: number, item: ServiceItem, e: React.MouseEvent) => void
}

/** A slide of the deck that is marked: on the screens, or held by the program while they are dark. */
export interface DeckMark {
  itemId: Id
  index: number
  /**
   * The copy it is in: its entry in the running order (the store's liveCopy),
   * -1 when the order does not hold it. A song the order holds twice is marked
   * in the copy it went up from, not in the copy open.
   */
  entry: number
}

export interface PlaylistDeckProps {
  playlist: Playlist
  itemById: ReadonlyMap<Id, ServiceItem>
  /** The filter as typed, trimmed and lowercased; '' when there is none. */
  filter: string
  view: 'grid' | 'list'
  thumbWidth: number
  /** The open item's entry in the running order. */
  openEntry: number
  /**
   * The entry the operator has scrolled into to read, when it is not the open
   * item's (the store's deckReading); null while they are in the open item.
   */
  reading: number | null
  /** The open item's selected slides. */
  selection: number[]
  live: DeckMark | null
  held: DeckMark | null
  heldWhy: string
  groupColorOf: (group: string | undefined) => string | undefined
  /** Bumped when the open item is to be scrolled to (the store's deckReveal). */
  reveal: number
  handlers: DeckHandlers
  onBackgroundContext: (e: React.MouseEvent) => void
  onClearFilter: () => void
  deckRef: React.RefObject<HTMLDivElement>
}

/** One entry of the running order, as the deck shows it. */
interface Section {
  entry: number
  /** Its React key: the same song twice in the order is two keys (entryKeys). */
  key: string
  /** Null for a heading. */
  item: ServiceItem | null
  name: string
  /** The slides it shows: those the filter leaves. */
  entries: SlideEntry[]
}

const NONE: number[] = []

/* ------------------------------------------------------------ an item */

interface DeckSectionProps {
  sectionKey: string
  entry: number
  item: ServiceItem
  entries: SlideEntry[]
  view: 'grid' | 'list'
  thumbWidth: number
  open: boolean
  selection: number[]
  liveIndex: number | null
  heldIndex: number | null
  heldWhy: string
  filtering: boolean
  groupColorOf: (group: string | undefined) => string | undefined
  handlers: DeckHandlers
  /** Measures the section as it is drawn (PlaylistDeck's ResizeObserver). */
  watch: (key: string, el: HTMLElement | null) => void
  /** The cards drawn, by their place in `entries`, and the space for the rows above and below them. */
  from: number
  to: number
  padBefore: number
  padAfter: number
}

/**
 * An item of the running order: its bar, then its slides.
 *
 * Its handlers are bound to its entry once, for its life, so its cards keep
 * theirs and a click elsewhere in the deck draws none of them again.
 */
const DeckSectionView: React.FC<DeckSectionProps> = ({
  sectionKey,
  entry,
  item,
  entries,
  view,
  thumbWidth,
  open,
  selection,
  liveIndex,
  heldIndex,
  heldWhy,
  filtering,
  groupColorOf,
  handlers: h,
  watch,
  from,
  to,
  padBefore,
  padAfter
}) => {
  const drawn = useMemo(() => (from === 0 && to === entries.length ? entries : entries.slice(from, to)), [entries, from, to])
  const select = useStableCallback((i: number, e: React.MouseEvent) => h.onSelect(entry, item, i, e))
  const goLive = useStableCallback((i: number) => h.onGoLive(entry, item, i))
  const context = useStableCallback((i: number, e: React.MouseEvent) => h.onSlideContext(entry, item, i, e))
  const move = useStableCallback((from: number, to: number) => h.onMove(entry, item, from, to))
  // A slide picked up to move is in the item being worked in, which is drawn however far the deck scrolls.
  const dragStart = useStableCallback(() => h.onOpen(entry, item))
  const newSlide = useStableCallback(() => h.onNewSlide(entry, item))
  const media = useMediaDrop(useStableCallback((ids: string[]) => h.onDropMedia(entry, item, ids)))
  /*
   * Media held over this item is this item's to take: the deck around it
   * would outline itself too, and keep the outline after the drop, which it
   * never hears of.
   */
  const mediaOver = (e: React.DragEvent): void => {
    media.onDragOver(e)
    if (e.defaultPrevented) e.stopPropagation()
  }
  const ref = useCallback((el: HTMLDivElement | null) => watch(sectionKey, el), [sectionKey, watch])

  return (
    <div
      ref={ref}
      className={cx(s.section, open && s.sectionOpen, media.over && s.sectionMediaDrop)}
      data-section-entry={entry}
      data-item-id={item.id}
      data-section-open={open || undefined}
      onDragOver={mediaOver}
      onDragLeave={media.onDragLeave}
      onDrop={(e) => void media.onDrop(e)}
      onContextMenu={(e) => h.onSectionContext(entry, item, e)}
    >
      {/* The bar is the item: clicked, it is the one the toolbar acts on; right-clicked, its menu. */}
      <div
        className={s.sectionBar}
        data-section-bar=""
        onClick={() => h.onOpen(entry, item)}
        onContextMenu={(e) => h.onItemMenu(entry, item, e)}
      >
        <span className={s.sectionName}>{item.name}</span>
        <span className="spacer" />
        {/*
          New slide on the bar, where ProPresenter keeps an item's tools: the
          deck of one item's tile after the last card would stand between one
          item's slides and the next item's bar.
        */}
        <Button
          icon
          variant="subtle"
          size="xs"
          title={tr('New slide')}
          aria-label={tr('New slide')}
          onClick={(e) => {
            e.stopPropagation()
            newSlide()
          }}
        >
          +
        </Button>
        <Button
          icon
          variant="subtle"
          size="xs"
          title={tr('Presentation options')}
          aria-label={tr('Presentation options')}
          onClick={(e) => {
            e.stopPropagation()
            h.onItemMenu(entry, item, e)
          }}
        >
          ···
        </Button>
      </div>
      {entries.length > 0 ? (
        <SlideBody
          item={item}
          entries={drawn}
          padBefore={padBefore}
          padAfter={padAfter}
          view={view}
          thumbWidth={thumbWidth}
          selection={selection}
          liveIndex={liveIndex}
          heldIndex={heldIndex}
          heldWhy={heldWhy}
          filtering={filtering}
          groupColorOf={groupColorOf}
          inOpenItem={open}
          onSelect={select}
          onGoLive={goLive}
          onContext={context}
          onMove={move}
          onDragStart={dragStart}
          onMediaOver={media.onDragOver}
          onMediaDrop={media.onDrop}
        />
      ) : (
        // An empty item says so; the open one offers what the deck of one item does, on the same line.
        <div className={s.sectionEmpty}>
          {tr('No slides yet')}
          {open && (
            <>
              <Button variant="primary" onClick={newSlide}>
                {tr('New slide')}
              </Button>
              <Button onClick={(e) => h.onAddContent(entry, item, e)}>{tr('+ Add content')}</Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Memoised: the deck draws again for a click, a scroll or a song going up; an item it leaves alone is not. */
const DeckSection = React.memo(DeckSectionView)

/** A heading of the running order: a line, with nothing to click. */
const DeckHeading = React.memo(function DeckHeading({ entry, name }: { entry: number; name: string }) {
  return (
    <div className={s.sectionHeading} data-section-entry={entry} data-section-heading="">
      {name}
    </div>
  )
})

/* ------------------------------------------------------------ the deck */

/** The height of an item's slides over their width. */
const ratioOf = (item: ServiceItem | null | undefined): number => {
  const { width, height } = item ? itemSize(item) : CANVAS
  return height / width
}

const PlaylistDeckView: React.FC<PlaylistDeckProps> = ({
  playlist,
  itemById,
  filter,
  view,
  thumbWidth,
  openEntry,
  reading,
  selection,
  live,
  held,
  heldWhy,
  groupColorOf,
  reveal,
  handlers,
  onBackgroundContext,
  onClearFilter,
  deckRef
}) => {
  /*
   * Each item's slides as the filter leaves them, kept while the item and the
   * filter are what they were: the same list each time, so the memoised
   * sections of items nobody touched are not drawn again.
   */
  const shownOf = useRef(new WeakMap<ServiceItem, { filter: string; entries: SlideEntry[] }>())
  const sections = useMemo((): Section[] => {
    const seps = new Map((playlist.separators ?? []).map((sep) => [sep.id, sep]))
    const keys = entryKeys(playlist.itemIds)
    const out: Section[] = []
    playlist.itemIds.forEach((id, entry) => {
      const key = keys[entry]!
      const sep = seps.get(id)
      if (sep) {
        // A filtered deck shows the slides that match, and nothing between them.
        if (!filter) out.push({ entry, key, item: null, name: sep.name, entries: [] })
        return
      }
      const item = itemById.get(id)
      if (!item) return
      let shown = shownOf.current.get(item)
      if (!shown || shown.filter !== filter) {
        const all = item.slides.map((slide, index) => ({ slide, index }))
        shown = { filter, entries: filter ? all.filter(({ slide }) => slideMatches(slide, filter)) : all }
        shownOf.current.set(item, shown)
      }
      if (filter && shown.entries.length === 0) return
      out.push({ entry, key, item, name: item.name, entries: shown.entries })
    })
    return out
  }, [playlist, itemById, filter])

  const openAt = sections.findIndex((sec) => sec.entry === openEntry)
  /*
   * The item the operator is reading: the one they scrolled into, else the
   * open one. Away in another, they are not taken back to the live slide.
   */
  const readAt = reading === null || reading === openEntry ? openAt : sections.findIndex((sec) => sec.entry === reading)
  const away = readAt >= 0 && readAt !== openAt

  /* ------------------------------------------------------- the layout */

  // The width the cards wrap in, and the height of the view; null until the deck is in the page.
  const [box, setBox] = useState<{ width: number; height: number } | null>(null)
  const measureBox = useCallback((): void => {
    const el = deckRef.current
    // Hidden with its page (App.tsx Freeze) it measures nothing: the layout stays as it was.
    if (!el || el.clientHeight === 0) return
    const width = el.clientWidth - 2 * DECK_PAD
    const height = el.clientHeight
    keepDeckWidth(width)
    setBox((was) => (was && Math.abs(was.width - width) < 0.5 && was.height === height ? was : { width, height }))
  }, [deckRef])

  // What a card and a list row measure, read from those drawn; guessed from the size until then.
  const [measuredUnits, setUnits] = useState<(DeckUnits & { thumbWidth: number }) | null>(null)
  const perRow = box ? cardsPerRow(box.width, thumbWidth) : 1
  // At the size asked for, no wider than the deck (deckSections fittedCardWidth).
  // Before the deck is measured, the width the last one was: the open item is drawn once, not again at the row's width.
  const across = box?.width ?? lastDeckWidth()
  const cardWidth = view === 'grid' ? fittedCardWidth(across, thumbWidth) : thumbWidth
  const guessed = useMemo(() => guessUnits(cardWidth), [cardWidth])
  const units = measuredUnits && measuredUnits.thumbWidth === cardWidth ? measuredUnits : guessed
  /** Each item's slides, their height over their width: a card is drawn in its slide's shape. */
  const ratios = useMemo(() => sections.map((sec) => ratioOf(sec.item)), [sections])
  const layout = `${view}:${cardWidth}:${perRow}`

  /*
   * Each drawn item's height as it came out, by its key, for the layout it was
   * measured in. An item drawn is placed by what it measures; one never drawn
   * by what its cards make it.
   */
  const measured = useRef(new Map<string, { layout: string; itemId: Id; count: number; height: number }>())
  const [measures, setMeasures] = useState(0)
  const heights = useMemo(
    () =>
      sections.map((sec, i) => {
        const count = sec.entries.length
        const was = measured.current.get(sec.key)
        if (sec.item && was && was.layout === layout && was.itemId === sec.item.id && was.count === count) return was.height
        return sectionHeight({ kind: sec.item ? 'item' : 'heading', count }, view, perRow, shapedUnits(units, cardWidth, ratios[i]!))
      }),
    // `measures` counts the changes to `measured`, which is read here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, ratios, view, perRow, units, layout, measures]
  )
  const offsets = useMemo(() => sectionOffsets(heights), [heights])

  // Read by the scroll and resize handlers and the observer, which outlive the render that made them.
  const now = useRef({ sections, offsets, heights, layout, view, thumbWidth: cardWidth, openAt, readAt })
  now.current = { sections, offsets, heights, layout, view, thumbWidth: cardWidth, openAt, readAt }

  /* --------------------------------------------- the items drawn */

  const [range, setRange] = useState<RowRange>({ start: 0, end: 0 })
  // Where the deck is scrolled, to the nearest BAND_STEP: the long items not open draw the rows near it (cardsToDraw).
  const [band, setBand] = useState({ top: 0, height: 0 })
  /*
   * How far beyond the view is drawn. Nothing beyond it as the deck opens, so
   * opening draws the cards on screen and no more; the rest either side a
   * frame later, ready for a scroll.
   */
  const [ahead, setAhead] = useState(0)
  const aheadNow = useRef(ahead)
  aheadNow.current = ahead
  useEffect(() => {
    if (ahead > 0) return
    const frame = requestAnimationFrame(() => setAhead(DRAW_AHEAD))
    return () => cancelAnimationFrame(frame)
  }, [ahead])
  const sync = useCallback((): void => {
    const el = deckRef.current
    if (!el || el.clientHeight === 0) return
    const top = el.scrollTop - DECK_PAD
    const height = el.clientHeight
    setRange((cur) => sectionsToDraw(cur, now.current.offsets, top, height, aheadNow.current))
    setBand((cur) => (Math.abs(cur.top - top) < BAND_STEP && cur.height === height ? cur : { top, height }))
  }, [deckRef])

  /*
   * Each drawn item measured as it lays out. An item that came out another
   * height than it was placed at moves those under it; the scroll keeps what
   * the operator is looking at where it was (the browser's scroll anchoring).
   */
  const watched = useRef(new Map<Element, string>())
  const observer = useRef<ResizeObserver | null>(null)
  const onResized = useCallback(
    (found: ResizeObserverEntry[]): void => {
      const el = deckRef.current
      // Not while hidden, and not while the Size slider is held: the cards are scaled then, not laid out.
      if (!el || el.clientHeight === 0 || el.hasAttribute('data-sizing')) return
      const { sections: secs, heights: hs, layout: at, view: v, thumbWidth: tw } = now.current
      let changed = false
      for (const one of found) {
        const key = watched.current.get(one.target)
        const i = key === undefined ? -1 : secs.findIndex((sec) => sec.key === key)
        const sec = secs[i]
        if (!sec?.item) continue
        const height = one.borderBoxSize?.[0]?.blockSize ?? (one.target as HTMLElement).offsetHeight
        if (height <= 0) continue
        if (Math.abs(height - hs[i]!) > 0.5) {
          measured.current.set(sec.key, { layout: at, itemId: sec.item.id, count: sec.entries.length, height })
          changed = true
        }
        // One card or row, for every item not drawn yet. To the fraction: a long item is seventy rows of them.
        const card = one.target.querySelector<HTMLElement>('[data-slide-index], [data-section-slide-index]')
        const size = card?.getBoundingClientRect().height ?? 0
        if (size > 0) {
          const field = v === 'grid' ? 'card' : 'row'
          setUnits((was) => {
            const base = was && was.thumbWidth === tw ? was : { ...guessUnits(tw), thumbWidth: tw }
            // As a 16:9 card would be: another item's slides may be of another shape.
            const usual = v === 'grid' ? size - (shapedUnits(base, tw, ratioOf(sec.item)).card - base.card) : size
            return base === was && Math.abs(base[field] - usual) < 0.5 ? was : { ...base, [field]: usual }
          })
        }
      }
      if (changed) setMeasures((n) => n + 1)
    },
    [deckRef]
  )
  const watch = useCallback(
    (key: string, el: HTMLElement | null): void => {
      if (typeof ResizeObserver === 'undefined') return
      observer.current ??= new ResizeObserver(onResized)
      for (const [was, k] of watched.current) {
        if (k !== key || was === el) continue
        observer.current.unobserve(was)
        watched.current.delete(was)
      }
      if (el && !watched.current.has(el)) {
        watched.current.set(el, key)
        observer.current.observe(el)
      }
    },
    [onResized]
  )
  useEffect(() => () => observer.current?.disconnect(), [])

  /* ------------------------------------------- scrolling to an item */

  const operator = useOperatorScroll(deckRef)
  /** The item the operator was in at the last scroll, by place (spySection). */
  const lastSpy = useRef(-1)
  /** Where the deck was last scrolled to while it showed. */
  const leftAt = useRef(0)
  /** Puts right where the last scroll to an item lands; replaced by the next one. */
  const landing = useRef<(() => void) | null>(null)
  useEffect(() => () => landing.current?.(), [])
  const spyNow = (el: HTMLElement): number =>
    spySection(now.current.offsets, el.scrollTop - DECK_PAD, el.clientHeight, (i) => !!now.current.sections[i]?.item)

  /*
   * Brings an item's bar to the top of the view. Smoothly from near; from far,
   * a jump to a view away first, so the items between are not each drawn on
   * the way past.
   */
  const scrollToSection = useCallback(
    (at: number, smooth: boolean): void => {
      const el = deckRef.current
      const { offsets: offs, sections: secs } = now.current
      if (!el || at < 0 || at >= secs.length || el.clientHeight === 0) return
      operator.settle()
      landing.current?.()
      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      const to = Math.min(max, at === 0 ? 0 : offs[at]! + DECK_PAD)
      if (!smooth) {
        el.scrollTop = to
        leftAt.current = el.scrollTop
        sync()
        lastSpy.current = spyNow(el)
        return
      }
      if (Math.abs(to - el.scrollTop) < 1) return
      if (Math.abs(to - el.scrollTop) > 2 * el.clientHeight) {
        el.scrollTop = to > el.scrollTop ? to - el.clientHeight : to + el.clientHeight
        sync()
      }
      el.scrollTo({ top: to, behavior: 'smooth' })
      /*
       * Where it landed, put right: an item above it drawn on the way may
       * have measured other than it was placed at. Not when the operator has
       * taken the scroll over since, and not after another scroll of the app's.
       */
      const entry = secs[at]!.entry
      const done = (): void => {
        el.removeEventListener('scrollend', settle)
        window.clearTimeout(expiry)
        landing.current = null
      }
      const settle = (): void => {
        done()
        const bar = el.querySelector<HTMLElement>(`[data-section-entry="${entry}"]`)
        if (!bar || at === 0 || operator.busy()) return
        const by = bar.getBoundingClientRect().top - el.getBoundingClientRect().top
        if (Math.abs(by) > 1 && el.scrollTop + by <= el.scrollHeight - el.clientHeight) el.scrollTop += by
      }
      const expiry = window.setTimeout(done, 2000)
      el.addEventListener('scrollend', settle)
      landing.current = done
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deckRef, operator, sync]
  )

  /*
   * Laid out before the first paint: measured, scrolled to the open item, and
   * the items around it drawn. The deck opening on a playlist shows the item
   * opened, not the top of the order.
   */
  useLayoutEffect(() => {
    measureBox()
  }, [measureBox])
  const placed = useRef(false)
  useLayoutEffect(() => {
    if (!box || placed.current) return
    placed.current = true
    scrollToSection(openAt, false)
    // Only once: from here on the deck goes where it is told (reveal) and where the live slide goes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box])
  /*
   * Shown again after another page (App.tsx Freeze, which runs this again):
   * where the operator left it, should the browser not have kept the scroll
   * of a deck it hid.
   */
  useLayoutEffect(() => {
    const el = deckRef.current
    if (el && placed.current && el.clientHeight > 0 && Math.abs(el.scrollTop - leftAt.current) > 1) el.scrollTop = leftAt.current
  }, [deckRef])
  useLayoutEffect(() => {
    if (box) sync()
  }, [box, offsets, ahead, sync])
  useEffect(() => {
    const el = deckRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const watchDeck = new ResizeObserver(() => {
      measureBox()
      sync()
    })
    watchDeck.observe(el)
    return () => watchDeck.disconnect()
  }, [deckRef, measureBox, sync])

  // An item opened by name — its row clicked, search, the assistant — scrolled to, its bar at the top.
  const revealed = useRef(reveal)
  useEffect(() => {
    if (reveal === revealed.current) return
    revealed.current = reveal
    scrollToSection(openAt, true)
  }, [reveal, openAt, scrollToSection])

  /*
   * The operator's scroll into another item highlights it in the library
   * (readingOnScroll says when, onScrolledTo does it), and back into the open
   * one puts the highlight back. It opens nothing and chooses nothing to put up.
   */
  const onScroll = (): void => {
    sync()
    const el = deckRef.current
    if (!el || el.clientHeight === 0) return
    leftAt.current = el.scrollTop
    const { offsets: offs, sections: secs, readAt: at } = now.current
    const { spy, reading: into } = readingOnScroll(offs, el.scrollTop - DECK_PAD, el.clientHeight, (i) => !!secs[i]?.item, {
      spy: lastSpy.current,
      reading: at,
      byOperator: operator.busy()
    })
    lastSpy.current = spy
    const sec = into === null ? undefined : secs[into]
    if (sec?.item) handlers.onScrolledTo(sec.entry, sec.item)
  }

  /*
   * The live slide followed as it moves, while it is in the copy open here.
   * The store moves the open item with a song the voice, the remote or the
   * director puts up, when the operator was on the one before, though they
   * had scrolled on from it to read another (followLiveItem), so the deck
   * follows those too; it stays on an item the operator chose to work in. Not
   * in the draw that sends the deck to an item by name, not while the
   * operator scrolls, and not while they read another item: the voice moving
   * on a slide in the song up does not take them back from the next one.
   */
  useFollowLive(
    deckRef,
    live && openAt >= 0 && live.entry === openEntry ? `[data-section-entry="${openEntry}"] [data-slide-index="${live.index}"]` : null,
    operator,
    { told: reveal, cancel: () => landing.current?.(), away }
  )

  /* ------------------------------------------------------- drops */

  // Media dropped between the items: onto the open one, as on the deck of one item.
  const media = useMediaDrop(
    useStableCallback((ids: string[]) => {
      const open = now.current.sections[now.current.openAt]
      if (open?.item) handlers.onDropMedia(open.entry, open.item, ids)
    })
  )

  /* ------------------------------------------------------- drawing */

  const filtering = filter.length > 0
  /** The slide marked in an entry: in the copy it went up from, of an item the order holds twice. */
  const markIn = (mark: DeckMark | null, sec: Section): number | null =>
    mark && sec.item && sec.item.id === mark.itemId && sec.entry === mark.entry ? mark.index : null

  const drawSection = (i: number): React.ReactNode => {
    const sec = sections[i]!
    if (!sec.item) return <DeckHeading key={sec.key} entry={sec.entry} name={sec.name} />
    const open = i === openAt
    const count = sec.entries.length
    const own = shapedUnits(units, cardWidth, ratios[i]!)
    /*
     * The open item whole, as the deck of one item draws it: every card of it
     * there to click, focus and follow, wherever the deck is scrolled. Another
     * item by the rows near the view.
     */
    const cards = open
      ? { start: 0, end: count }
      : cardsToDraw(count, view, perRow, own, offsets[i]!, band.top, band.height, ahead + BAND_STEP)
    // Whole rows either side: cardsToDraw starts a range at the start of a row.
    const per = view === 'grid' ? perRow : 1
    const rows = Math.ceil(count / per)
    const padBefore = rowsHeight(Math.floor(cards.start / per), view, own)
    const padAfter = rowsHeight(rows - Math.ceil(Math.min(cards.end, count) / per), view, own)
    return (
      <DeckSection
        key={sec.key}
        sectionKey={sec.key}
        entry={sec.entry}
        item={sec.item}
        entries={sec.entries}
        view={view}
        thumbWidth={cardWidth}
        open={open}
        selection={open ? selection : NONE}
        liveIndex={markIn(live, sec)}
        heldIndex={markIn(held, sec)}
        heldWhy={heldWhy}
        filtering={filtering}
        groupColorOf={groupColorOf}
        handlers={handlers}
        watch={watch}
        from={cards.start}
        to={cards.end}
        padBefore={padBefore}
        padAfter={padAfter}
      />
    )
  }

  const parts: React.ReactNode[] = []
  const spacer = (from: number, to: number): React.ReactNode => (
    <div key={`gap:${from}`} className={s.deckSpacer} data-deck-spacer="" aria-hidden style={{ height: offsets[to]! - offsets[from]! }} />
  )
  // Before it is measured, only the open item: the rest are placed once there is a width to wrap them in.
  const runs = box ? drawnRuns(sections.length, range, openAt >= 0 ? [openAt] : []) : openAt >= 0 ? [[openAt, openAt + 1] as [number, number]] : []
  let at = 0
  for (const [from, to] of runs) {
    if (from > at) parts.push(spacer(at, from))
    for (let i = from; i < to; i++) parts.push(drawSection(i))
    at = to
  }
  if (sections.length > at) parts.push(spacer(at, sections.length))

  return (
    <div
      ref={deckRef}
      className={cx(s.gridWrap, media.over && s.gridMediaDrop)}
      data-tour="slides"
      data-deck="playlist"
      // The thumbnails fit their text as they near this scroller's view (SlideView deferFit).
      data-fit-root=""
      onScroll={onScroll}
      onContextMenu={onBackgroundContext}
      onDragOver={media.onDragOver}
      onDragLeave={media.onDragLeave}
      // A drop an item took never reaches here; the outline goes with it all the same.
      onDropCapture={media.onDragLeave}
      onDrop={(e) => void media.onDrop(e)}
    >
      {sections.length === 0 ? (
        <Empty dashed>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <p style={{ margin: 0 }}>{tr('No matching slides')}</p>
            <Button size="md" onClick={onClearFilter}>
              {tr('Clear filter')}
            </Button>
          </div>
        </Empty>
      ) : (
        <div className={s.sections}>{parts}</div>
      )}
    </div>
  )
}

/** Memoised: a timer tick or a push to the program that marks nothing here leaves the deck as it was. */
export const PlaylistDeck = React.memo(PlaylistDeckView)
