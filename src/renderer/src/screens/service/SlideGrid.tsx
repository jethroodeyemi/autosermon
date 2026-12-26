/**
 * The slide deck: thumbnail grid or compact list, with drag-reordering,
 * multi-select and the trailing "New slide" tile from the design.
 *
 * The grid never owns slide data — it renders the entries the screen hands it
 * (already filtered) and reports every intent back up, so a filtered view and
 * the real slide order can never drift apart.
 *
 * The cards themselves, with their drag, are `SlideBody`: one item's slides.
 * The deck of one item wraps it in its scroller here; a playlist's deck
 * (PlaylistDeck) puts one under each item's bar.
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStableCallback } from '@/lib/useStableCallback'
import type { ServiceItem, Slide } from '@shared/types'
import { goToNextMarks } from '@shared/go-to-next'
import { itemSize } from '@shared/sizes'
import { Button, DisabledIcon, Empty, cx } from '@/components/ui'
import { SlideCard, slideExcerpt } from './SlideCard'
import { CARD_FRAME, deckSized } from './deckSize'
import { DECK_PAD, fittedCardWidth, keepDeckWidth, lastDeckWidth } from './deckSections'
import { SlideActionBadges } from './slideActions'
import { SlideTime } from './goToNext'
import { MEDIA_DRAG, mediaDragIds } from '@/components/media/shared'
import { useFollowLive, useOperatorScroll } from './deckScroll'
import s from './service.module.css'

const DRAG_TYPE = 'application/x-autosermon-slide'

export interface SlideEntry {
  slide: Slide
  /** Index inside `item.slides`. */
  index: number
}

export interface SlideGridProps {
  item: ServiceItem
  entries: SlideEntry[]
  view: 'grid' | 'list'
  thumbWidth: number
  selection: number[]
  liveIndex: number | null
  /** The slide the program holds while nobody can see it, and why they cannot. */
  heldIndex?: number | null
  heldWhy?: string
  /** True while a filter is active — reordering is disabled to avoid surprises. */
  filtering: boolean
  groupColorOf: (group: string | undefined) => string | undefined
  onSelect: (index: number, e: React.MouseEvent) => void
  onGoLive: (index: number) => void
  onSlideContext: (index: number, e: React.MouseEvent) => void
  onBackgroundContext: (e: React.MouseEvent) => void
  onNewSlide: () => void
  onMove: (from: number, to: number) => void
  onClearFilter: () => void
  /** Media dropped onto the deck: one asset, or the dock's selection. Each becomes a slide at the end. */
  onDropMedia?: (assetIds: string[]) => void
  onAddContent: (e: React.MouseEvent) => void
  /** The deck's scroller, where the Size slider sets --deck-k while it is held (ServiceScreen SizeSlider). */
  deckRef?: React.RefObject<HTMLDivElement>
}

/* ------------------------------------------------------- media drops */

/**
 * A media tile dragged in from the dock, onto a deck or one item of it.
 *
 * Every other drag in this app starts and ends inside one component, so it
 * can mirror the payload into state. This one crosses components, and
 * Chromium refuses to read dataTransfer.getData() during dragover — only
 * the type list is readable — so the type list is what this tests.
 */
export interface MediaDrop {
  /** A media tile is held over it: shown as a drop. */
  over: boolean
  onDragOver: (e: React.DragEvent) => void
  onDragLeave: () => void
  /** Takes the drop when it carries media; false when it does not. */
  onDrop: (e: React.DragEvent) => boolean
}

export function useMediaDrop(onDropMedia?: (assetIds: string[]) => void): MediaDrop {
  const [over, setOver] = useState(false)
  const carriesMedia = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes(MEDIA_DRAG)
  const onDragOver = useStableCallback((e: React.DragEvent): void => {
    if (!onDropMedia || !carriesMedia(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setOver(true)
  })
  const onDragLeave = useStableCallback(() => setOver(false))
  const onDrop = useStableCallback((e: React.DragEvent): boolean => {
    if (!onDropMedia) return false
    const ids = mediaDragIds(e.dataTransfer.getData(MEDIA_DRAG))
    setOver(false)
    if (ids.length === 0) return false
    e.preventDefault()
    e.stopPropagation()
    onDropMedia(ids)
    return true
  })
  return { over, onDragOver, onDragLeave, onDrop }
}

/* -------------------------------------------------------------- rows */

interface SlideRowProps {
  slide: Slide
  /** Index inside `item.slides`, not inside the filtered view. */
  index: number
  selected: boolean
  live: boolean
  /** Why the program's slide is not on the screens, when this is it. */
  held: string | null
  groupColor?: string
  /** As on a card: how long it stays up before it goes on by itself, and whether that is to the first slide. */
  goesAfter?: number
  goesToFirst: boolean
  draggable: boolean
  dragging: boolean
  drop: 'above' | 'below' | null
  /** As on a card: false in another item of a playlist's deck. */
  inOpenItem: boolean
  onSelect: (index: number, e: React.MouseEvent) => void
  onGoLive: (index: number) => void
  onContext: (index: number, e: React.MouseEvent) => void
  onDragStart: (index: number, e: React.DragEvent) => void
  onDragOver: (index: number, e: React.DragEvent) => void
  onDrop: (index: number, e: React.DragEvent) => void
  onDragEnd: () => void
}

/** One slide in the list view. */
const SlideRowView: React.FC<SlideRowProps> = ({
  slide,
  index,
  selected,
  live,
  held,
  groupColor,
  goesAfter,
  goesToFirst,
  draggable,
  dragging,
  drop,
  inOpenItem,
  onSelect,
  onGoLive,
  onContext,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}) => (
  <div
    role="button"
    tabIndex={0}
    aria-pressed={selected}
    // Same hooks as the grid card: a slide should be addressable
    // the same way whichever view is showing it.
    data-slide-index={inOpenItem ? index : undefined}
    data-section-slide-index={inOpenItem ? undefined : index}
    data-slide-live={live || undefined}
    data-slide-held={held !== null || undefined}
    data-slide-disabled={slide.disabled || undefined}
    title={held !== null ? `${tr('Slide {n}', { n: index + 1 })} · ${held}` : slide.disabled ? tr('Disabled') : undefined}
    className={cx(
      s.listRow,
      selected && s.listRowOn,
      live && s.listRowLive,
      held !== null && s.listRowHeld,
      slide.disabled && s.listRowOff,
      dragging && s.dragging,
      drop && (drop === 'below' ? s.listDropBelow : s.listDropAbove)
    )}
    draggable={draggable}
    onDragStart={(e) => onDragStart(index, e)}
    onDragOver={(e) => onDragOver(index, e)}
    onDrop={(e) => onDrop(index, e)}
    onDragEnd={onDragEnd}
    onClick={(e) => {
      onSelect(index, e)
      // Same gesture as the grid: a plain click goes live, and
      // the modifiers are reserved for multi-selection. The second
      // click of a double-click only selects, as on a grid card.
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey && e.detail < 2) onGoLive(index)
    }}
    // Not sent live again here either — see the same fix on the grid card.
    onDoubleClick={(e) => e.stopPropagation()}
    onContextMenu={(e) => onContext(index, e)}
    // Enter, E and Ctrl+E are the screen's, as on a grid card.
  >
    <span className={s.num}>{String(index + 1).padStart(2, '0')}</span>
    {slide.group ? (
      <span className={s.groupChip} style={{ width: 96 }}>
        <span className={s.groupDot} style={{ background: groupColor ?? 'var(--fg-subtle)' }} />
        {shownName(slide.group)}
      </span>
    ) : (
      <span style={{ width: 96, color: 'var(--fg-ghost)', fontSize: 11 }}>—</span>
    )}
    <span className={s.listText}>{slideExcerpt(slide)}</span>
    {goesAfter !== undefined && <SlideTime seconds={goesAfter} loops={goesToFirst} up={live || held !== null} />}
    {slide.actions?.length ? <SlideActionBadges actions={slide.actions} inline /> : null}
    {slide.disabled && (
      <span className={s.offMarkInline}>
        <DisabledIcon />
      </span>
    )}
  </div>
)

/** Memoised like the grid's cards: a click redraws the rows whose marks change, not the whole list. */
const SlideRow = React.memo(SlideRowView)

/* -------------------------------------------------------------- body */

export interface SlideBodyProps {
  item: ServiceItem
  entries: SlideEntry[]
  view: 'grid' | 'list'
  thumbWidth: number
  selection: number[]
  liveIndex: number | null
  heldIndex: number | null
  heldWhy: string
  filtering: boolean
  groupColorOf: (group: string | undefined) => string | undefined
  /** False for another item of a playlist's deck: its places are named apart (SlideCard inOpenItem). */
  inOpenItem: boolean
  onSelect: (index: number, e: React.MouseEvent) => void
  onGoLive: (index: number) => void
  onContext: (index: number, e: React.MouseEvent) => void
  onMove: (from: number, to: number) => void
  /** A slide picked up to move, before anything else hears of it: a playlist's deck opens its item. */
  onDragStart?: (index: number) => void
  /** A media tile held over a card, and dropped on one (MediaDrop). */
  onMediaOver: MediaDrop['onDragOver']
  onMediaDrop: MediaDrop['onDrop']
  /** After the last card of the grid: the single item's "New slide" tile. */
  tail?: React.ReactNode
  /**
   * Space standing in for rows of cards not drawn, above and below those that
   * are: a long item of a playlist's deck, scrolled past (cardsToDraw).
   */
  padBefore?: number
  padAfter?: number
}

/** The space for rows of cards not drawn: a line of the grid, or a stretch of the list, to itself. */
const RowsSpacer: React.FC<{ height: number }> = ({ height }) =>
  height > 0 ? <div className={s.rowsSpacer} data-deck-spacer="" aria-hidden style={{ height }} /> : null

/**
 * One item's slides, as cards or rows, reordered by dragging within it.
 *
 * Handlers are made once for the life of the body: the cards are memoised,
 * and a new handler on every render re-rendered every one of them.
 */
const SlideBodyView: React.FC<SlideBodyProps> = ({
  item,
  entries,
  view,
  thumbWidth,
  selection,
  liveIndex,
  heldIndex,
  heldWhy,
  filtering,
  groupColorOf,
  inOpenItem,
  onSelect,
  onGoLive,
  onContext,
  onMove,
  onDragStart,
  onMediaOver,
  onMediaDrop,
  tail,
  padBefore = 0,
  padAfter = 0
}) => {
  // How long each slide stays up, for those that go on by themselves.
  const times = useMemo(() => goToNextMarks(item), [item])
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<{ index: number; after: boolean } | null>(null)

  const startDrag = (index: number, e: React.DragEvent): void => {
    if (filtering) {
      e.preventDefault()
      return
    }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(DRAG_TYPE, String(index))
    setDragFrom(index)
    onDragStart?.(index)
  }

  const overDrag = (index: number, e: React.DragEvent, axis: 'x' | 'y'): void => {
    if (dragFrom === null) {
      // A tile from the media dock is a valid drop even though this body did
      // not start the drag; without this branch it was refused outright. A
      // slide from another item is not: it has nowhere to go here.
      onMediaOver(e)
      return
    }
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = axis === 'x' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2
    setDropAt((prev) => (prev && prev.index === index && prev.after === after ? prev : { index, after }))
  }

  const finishDrag = (index: number, e: React.DragEvent): void => {
    if (onMediaDrop(e)) return
    e.preventDefault()
    const from = dragFrom ?? Number(e.dataTransfer.getData(DRAG_TYPE))
    setDragFrom(null)
    setDropAt(null)
    if (Number.isNaN(from)) return
    const after = dropAt?.index === index ? dropAt.after : false
    let to = after ? index + 1 : index
    if (from < to) to -= 1
    if (to !== from && to >= 0 && to < item.slides.length) onMove(from, to)
  }

  const endDrag = (): void => {
    setDragFrom(null)
    setDropAt(null)
  }

  const cardDragStart = useStableCallback(startDrag)
  const cardDragOver = useStableCallback((i: number, e: React.DragEvent) => overDrag(i, e, 'x'))
  const rowDragOver = useStableCallback((i: number, e: React.DragEvent) => overDrag(i, e, 'y'))
  const cardDrop = useStableCallback(finishDrag)
  const cardDragEnd = useStableCallback(endDrag)

  const sideFor = (index: number): 'left' | 'right' | null => {
    if (dragFrom === null || !dropAt || dropAt.index !== index) return null
    return dropAt.after ? 'right' : 'left'
  }

  if (view === 'list') {
    return (
      <div className={s.list}>
        <RowsSpacer height={padBefore} />
        {entries.map(({ slide, index }) => (
          <SlideRow
            key={slide.id}
            slide={slide}
            index={index}
            selected={selection.includes(index)}
            live={liveIndex === index}
            held={heldIndex === index ? heldWhy : null}
            groupColor={groupColorOf(slide.group)}
            goesAfter={times.get(slide.id)?.seconds}
            goesToFirst={times.get(slide.id)?.loops === true}
            draggable={!filtering}
            dragging={dragFrom === index}
            drop={dragFrom !== null && dropAt?.index === index ? (dropAt.after ? 'below' : 'above') : null}
            inOpenItem={inOpenItem}
            onSelect={onSelect}
            onGoLive={onGoLive}
            onContext={onContext}
            onDragStart={cardDragStart}
            onDragOver={rowDragOver}
            onDrop={cardDrop}
            onDragEnd={cardDragEnd}
          />
        ))}
        <RowsSpacer height={padAfter} />
      </div>
    )
  }

  return (
    <div className={s.grid}>
      <RowsSpacer height={padBefore} />
      {entries.map(({ slide, index }) => (
        <SlideCard
          key={slide.id}
          slide={slide}
          index={index}
          width={thumbWidth}
          selected={selection.includes(index)}
          live={liveIndex === index}
          held={heldIndex === index ? heldWhy : null}
          groupColor={groupColorOf(slide.group)}
          goesAfter={times.get(slide.id)?.seconds}
          goesToFirst={times.get(slide.id)?.loops === true}
          draggable={!filtering}
          dropSide={sideFor(index)}
          inOpenItem={inOpenItem}
          onSelect={onSelect}
          onGoLive={onGoLive}
          onContext={onContext}
          onDragStart={cardDragStart}
          onDragOver={cardDragOver}
          onDrop={cardDrop}
          onDragEnd={cardDragEnd}
        />
      ))}
      <RowsSpacer height={padAfter} />
      {tail}
    </div>
  )
}

/** Memoised: a timer tick, or a click in another item of a playlist's deck, leaves these cards as they were. */
export const SlideBody = React.memo(SlideBodyView)

/* -------------------------------------------------------------- deck */

/**
 * The width the deck's cards wrap in (its scroller less its padding), followed
 * as it changes: null until it has been looked at, 0 when it cannot be (hidden
 * with its page). Starts from the last one measured, so a deck opened again
 * at the same size draws its cards once.
 */
const useDeckWidth = (ref: React.RefObject<HTMLDivElement>): number | null => {
  const [width, setWidth] = useState<number | null>(() => lastDeckWidth() || null)
  // The scroller is a new element when the grid goes between empty and full: the one there now is watched.
  const watched = useRef<{ el: HTMLElement; ro: ResizeObserver } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (watched.current?.el === el) return
    watched.current?.ro.disconnect()
    watched.current = null
    if (!el || typeof ResizeObserver === 'undefined') {
      setWidth((was) => was ?? 0)
      return
    }
    const read = (): void => {
      // Hidden with its page it measures nothing: the cards keep the size they had, or the slider's.
      if (el.clientHeight === 0) {
        setWidth((was) => was ?? 0)
        return
      }
      const next = el.clientWidth - 2 * DECK_PAD
      keepDeckWidth(next)
      setWidth((was) => (was !== null && Math.abs(was - next) < 0.5 ? was : next))
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    watched.current = { el, ro }
  })
  useLayoutEffect(() => () => watched.current?.ro.disconnect(), [])
  return width
}

const SlideGridView: React.FC<SlideGridProps> = ({
  item,
  entries,
  view,
  thumbWidth,
  selection,
  liveIndex,
  heldIndex = null,
  heldWhy = '',
  filtering,
  groupColorOf,
  onSelect,
  onGoLive,
  onSlideContext,
  onBackgroundContext,
  onNewSlide,
  onMove,
  onClearFilter,
  onAddContent,
  onDropMedia,
  deckRef
}) => {
  const media = useMediaDrop(onDropMedia)
  const dropMedia = (e: React.DragEvent): void => {
    media.onDrop(e)
  }

  /*
   * What the cards are handed, one function each for the life of the grid:
   * the cards are memoised, and a new handler on every render of the grid
   * re-rendered every one of them.
   */
  const cardSelect = useStableCallback(onSelect)
  const cardGoLive = useStableCallback(onGoLive)
  const cardContext = useStableCallback(onSlideContext)
  const cardMove = useStableCallback(onMove)

  // The live slide kept in view as it moves on, unless the operator is scrolling the deck themselves.
  const ownRef = useRef<HTMLDivElement>(null)
  const scroller = deckRef ?? ownRef
  // The cards at the slider's size, no wider than the deck (deckSections fittedCardWidth).
  const deckWidth = useDeckWidth(scroller)
  const asked = thumbWidth
  thumbWidth = view === 'grid' && deckWidth ? fittedCardWidth(deckWidth, asked) : asked
  /*
   * Cards wait for the width, measured before the first paint: drawn at the
   * slider's size and again at the row's, a three-hundred-slide sermon drew
   * every thumbnail twice each time it was opened.
   */
  const widthKnown = view !== 'grid' || deckWidth !== null
  const operator = useOperatorScroll(scroller)
  useFollowLive(scroller, liveIndex === null ? null : `[data-slide-index="${liveIndex}"]`, operator)

  const { width: pageWidth, height: pageHeight } = itemSize(item)
  // Made again only when what it shows changes, so the memoised body is not drawn again for it.
  const newTile = useMemo(
    () =>
      view === 'grid' ? (
        <button
          type="button"
          className={s.newTile}
          // Sized as a card is, so it follows the Size slider with them.
          style={{ width: deckSized(thumbWidth - CARD_FRAME, CARD_FRAME), aspectRatio: `${pageWidth} / ${pageHeight}` }}
          onClick={onNewSlide}
        >
          <span className={s.newTilePlus}>+</span>
          {tr('New slide')}
        </button>
      ) : undefined,
    [onNewSlide, pageHeight, pageWidth, thumbWidth, view]
  )

  const wrap = (children: React.ReactNode, fit = false): React.ReactElement => (
    <div
      ref={scroller}
      className={cx(s.gridWrap, media.over && s.gridMediaDrop)}
      data-tour="slides"
      // The thumbnails fit their text as they near this scroller's view (SlideView deferFit).
      data-fit-root={fit ? '' : undefined}
      onContextMenu={onBackgroundContext}
      onDragOver={media.onDragOver}
      onDragLeave={media.onDragLeave}
      onDrop={dropMedia}
    >
      {children}
    </div>
  )

  /* ------------------------------------------------------ empty states */

  if (item.slides.length === 0) {
    return wrap(
      <Empty dashed>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <p style={{ margin: 0, maxWidth: 360, lineHeight: 1.6 }} className="pretty">
            {tr('No slides yet')}
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="primary" size="md" onClick={onNewSlide}>
              {tr('New slide')}
            </Button>
            <Button size="md" onClick={onAddContent}>
              {tr('+ Add content')}
            </Button>
          </div>
        </div>
      </Empty>
    )
  }

  if (entries.length === 0) {
    return wrap(
      <Empty dashed>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <p style={{ margin: 0 }}>{tr('No matching slides')}</p>
          <Button size="md" onClick={onClearFilter}>
            {tr('Clear filter')}
          </Button>
        </div>
      </Empty>
    )
  }

  const body = (
    <SlideBody
      item={item}
      entries={entries}
      view={view}
      thumbWidth={thumbWidth}
      selection={selection}
      liveIndex={liveIndex}
      heldIndex={heldIndex}
      heldWhy={heldWhy}
      filtering={filtering}
      groupColorOf={groupColorOf}
      inOpenItem
      onSelect={cardSelect}
      onGoLive={cardGoLive}
      onContext={cardContext}
      onMove={cardMove}
      onMediaOver={media.onDragOver}
      onMediaDrop={media.onDrop}
      tail={newTile}
    />
  )

  /* ------------------------------------------------------------- list */

  if (view === 'list') {
    return wrap(
      <>
        {body}
        <div style={{ marginTop: 12 }}>
          <Button size="md" onClick={onNewSlide}>
            {tr('+ New slide')}
          </Button>
        </div>
      </>
    )
  }

  /* ------------------------------------------------------------- grid */

  return wrap(widthKnown ? body : null, true)
}

/** Memoised: a timer tick or a push to the program leaves the deck as it was. */
export const SlideGrid = React.memo(SlideGridView)
