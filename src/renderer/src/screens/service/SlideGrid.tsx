/**
 * The slide deck: thumbnail grid or compact list, with drag-reordering,
 * multi-select and the trailing "New slide" tile from the design.
 *
 * The grid never owns slide data — it renders the entries the screen hands it
 * (already filtered) and reports every intent back up, so a filtered view and
 * the real slide order can never drift apart.
 */
import React, { useState } from 'react'
import { useStableCallback } from '@/lib/useStableCallback'
import type { ServiceItem, Slide } from '@shared/types'
import { Button, Empty, cx } from '@/components/ui'
import { SlideCard, slideExcerpt } from './SlideCard'
import { CARD_FRAME, deckSized } from './deckSize'
import { SlideActionBadges } from './slideActions'
import { MEDIA_DRAG, mediaDragIds } from '@/components/media/shared'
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
  onEdit: (index: number) => void
  onSlideContext: (index: number, e: React.MouseEvent) => void
  onBackgroundContext: (e: React.MouseEvent) => void
  onNewSlide: () => void
  onMove: (from: number, to: number) => void
  onClearFilter: () => void
  /** Media dropped onto the deck: one asset, or the dock's selection. Each becomes a slide at the end. */
  onDropMedia?: (assetIds: string[]) => void
  onAddContent: (e: React.MouseEvent) => void
  /** The deck's scroller, where the Size slider sets --deck-k while it is held (ServiceScreen SizeSlider). */
  deckRef?: React.Ref<HTMLDivElement>
}

interface SlideRowProps {
  slide: Slide
  /** Index inside `item.slides`, not inside the filtered view. */
  index: number
  selected: boolean
  live: boolean
  /** Why the program's slide is not on the screens, when this is it. */
  held: string | null
  groupColor?: string
  draggable: boolean
  dragging: boolean
  drop: 'above' | 'below' | null
  onSelect: (index: number, e: React.MouseEvent) => void
  onGoLive: (index: number) => void
  onEdit: (index: number) => void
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
  draggable,
  dragging,
  drop,
  onSelect,
  onGoLive,
  onEdit,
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
    data-slide-index={index}
    data-slide-live={live || undefined}
    data-slide-held={held !== null || undefined}
    title={held !== null ? `Slide ${index + 1} · hidden while ${held}` : undefined}
    className={cx(
      s.listRow,
      selected && s.listRowOn,
      live && s.listRowLive,
      held !== null && s.listRowHeld,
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
    // Enter, E and F2 are the screen's, as on a grid card.
  >
    <span className={s.num}>{String(index + 1).padStart(2, '0')}</span>
    {slide.group ? (
      <span className={s.groupChip} style={{ width: 96 }}>
        <span className={s.groupDot} style={{ background: groupColor ?? 'var(--fg-subtle)' }} />
        {slide.group}
      </span>
    ) : (
      <span style={{ width: 96, color: 'var(--fg-ghost)', fontSize: 11 }}>—</span>
    )}
    <span className={s.listText}>{slideExcerpt(slide)}</span>
    {slide.actions?.length ? <SlideActionBadges actions={slide.actions} inline /> : null}
    <span className={s.listActions}>
      <Button
        variant="golive"
        onClick={(e) => {
          e.stopPropagation()
          if (e.detail < 2) onGoLive(index)
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        Go live
      </Button>
      <Button
        variant="subtle"
        size="xs"
        title="Open in slide editor"
        onClick={(e) => {
          e.stopPropagation()
          onEdit(index)
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        Edit
      </Button>
    </span>
  </div>
)

/** Memoised like the grid's cards: a click redraws the rows whose marks change, not the whole list. */
const SlideRow = React.memo(SlideRowView)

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
  onEdit,
  onSlideContext,
  onBackgroundContext,
  onNewSlide,
  onMove,
  onClearFilter,
  onAddContent,
  onDropMedia,
  deckRef
}) => {
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<{ index: number; after: boolean } | null>(null)
  const [mediaOver, setMediaOver] = useState(false)

  /*
   * A media tile dragged in from the dock.
   *
   * Every other drag in this app starts and ends inside one component, so it
   * can mirror the payload into state. This one crosses components, and
   * Chromium refuses to read dataTransfer.getData() during dragover — only
   * the type list is readable — so the type list is what this tests.
   */
  const carriesMedia = (e: React.DragEvent): boolean =>
    Array.from(e.dataTransfer.types).includes(MEDIA_DRAG)

  const overMedia = (e: React.DragEvent): void => {
    if (!onDropMedia || !carriesMedia(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setMediaOver(true)
  }

  const dropMedia = (e: React.DragEvent): boolean => {
    if (!onDropMedia) return false
    const ids = mediaDragIds(e.dataTransfer.getData(MEDIA_DRAG))
    setMediaOver(false)
    if (ids.length === 0) return false
    e.preventDefault()
    e.stopPropagation()
    onDropMedia(ids)
    return true
  }

  const startDrag = (index: number, e: React.DragEvent): void => {
    if (filtering) {
      e.preventDefault()
      return
    }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(DRAG_TYPE, String(index))
    setDragFrom(index)
  }

  const overDrag = (index: number, e: React.DragEvent, axis: 'x' | 'y'): void => {
    if (dragFrom === null) {
      // A tile from the media dock is a valid drop even though this grid did
      // not start the drag; without this branch it was refused outright.
      overMedia(e)
      return
    }
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = axis === 'x' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2
    setDropAt((prev) => (prev && prev.index === index && prev.after === after ? prev : { index, after }))
  }

  const finishDrag = (index: number, e: React.DragEvent): void => {
    if (dropMedia(e)) return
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

  /*
   * What the cards are handed, one function each for the life of the grid:
   * the cards are memoised, and a new handler on every render of the grid
   * re-rendered every one of them.
   */
  const cardSelect = useStableCallback(onSelect)
  const cardGoLive = useStableCallback(onGoLive)
  const cardEdit = useStableCallback(onEdit)
  const cardContext = useStableCallback(onSlideContext)
  const cardDragStart = useStableCallback(startDrag)
  const cardDragOver = useStableCallback((i: number, e: React.DragEvent) => overDrag(i, e, 'x'))
  const rowDragOver = useStableCallback((i: number, e: React.DragEvent) => overDrag(i, e, 'y'))
  const cardDrop = useStableCallback(finishDrag)
  const cardDragEnd = useStableCallback(endDrag)

  const sideFor = (index: number): 'left' | 'right' | null => {
    if (dragFrom === null || !dropAt || dropAt.index !== index) return null
    return dropAt.after ? 'right' : 'left'
  }

  /* ------------------------------------------------------ empty states */

  if (item.slides.length === 0) {
    return (
      <div
        ref={deckRef}
        className={cx(s.gridWrap, mediaOver && s.gridMediaDrop)}
        data-tour="slides"
        onContextMenu={onBackgroundContext}
        onDragOver={overMedia}
        onDragLeave={() => setMediaOver(false)}
        onDrop={dropMedia}
      >
        <Empty dashed>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <p style={{ margin: 0, maxWidth: 360, lineHeight: 1.6 }} className="pretty">
              No slides yet
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="primary" size="md" onClick={onNewSlide}>
                New slide
              </Button>
              <Button size="md" onClick={onAddContent}>
                + Add content
              </Button>
            </div>
          </div>
        </Empty>
      </div>
    )
  }

  if (entries.length === 0) {
    return (
      <div
        ref={deckRef}
        className={cx(s.gridWrap, mediaOver && s.gridMediaDrop)}
        data-tour="slides"
        onContextMenu={onBackgroundContext}
        onDragOver={overMedia}
        onDragLeave={() => setMediaOver(false)}
        onDrop={dropMedia}
      >
        <Empty dashed>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <p style={{ margin: 0 }}>No matching slides</p>
            <Button size="md" onClick={onClearFilter}>
              Clear filter
            </Button>
          </div>
        </Empty>
      </div>
    )
  }

  /* ------------------------------------------------------------- list */

  if (view === 'list') {
    return (
      <div
        ref={deckRef}
        className={cx(s.gridWrap, mediaOver && s.gridMediaDrop)}
        data-tour="slides"
        onContextMenu={onBackgroundContext}
        onDragOver={overMedia}
        onDragLeave={() => setMediaOver(false)}
        onDrop={dropMedia}
      >
        <div className={s.list}>
          {entries.map(({ slide, index }) => (
            <SlideRow
              key={slide.id}
              slide={slide}
              index={index}
              selected={selection.includes(index)}
              live={liveIndex === index}
              held={heldIndex === index ? heldWhy : null}
              groupColor={groupColorOf(slide.group)}
              draggable={!filtering}
              dragging={dragFrom === index}
              drop={dragFrom !== null && dropAt?.index === index ? (dropAt.after ? 'below' : 'above') : null}
              onSelect={cardSelect}
              onGoLive={cardGoLive}
              onEdit={cardEdit}
              onContext={cardContext}
              onDragStart={cardDragStart}
              onDragOver={rowDragOver}
              onDrop={cardDrop}
              onDragEnd={cardDragEnd}
            />
          ))}
        </div>

        <div style={{ marginTop: 12 }}>
          <Button size="md" onClick={onNewSlide}>
            + New slide
          </Button>
        </div>
      </div>
    )
  }

  /* ------------------------------------------------------------- grid */

  return (
    <div
      ref={deckRef}
      className={cx(s.gridWrap, mediaOver && s.gridMediaDrop)}
      data-tour="slides"
      // The thumbnails fit their text as they near this scroller's view (SlideView deferFit).
      data-fit-root=""
      onContextMenu={onBackgroundContext}
      onDragOver={overMedia}
      onDragLeave={() => setMediaOver(false)}
      onDrop={dropMedia}
    >
      <div className={s.grid}>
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
            draggable={!filtering}
            dropSide={sideFor(index)}
            onSelect={cardSelect}
            onGoLive={cardGoLive}
            onEdit={cardEdit}
            onContext={cardContext}
            onDragStart={cardDragStart}
            onDragOver={cardDragOver}
            onDrop={cardDrop}
            onDragEnd={cardDragEnd}
          />
        ))}

        <button
          type="button"
          className={s.newTile}
          // Sized as a card is, so it follows the Size slider with them.
          style={{ width: deckSized(thumbWidth - CARD_FRAME, CARD_FRAME) }}
          onClick={onNewSlide}
        >
          <span className={s.newTilePlus}>+</span>
          New slide
        </button>
      </div>
    </div>
  )
}

/** Memoised: a timer tick or a push to the program leaves the deck as it was. */
export const SlideGrid = React.memo(SlideGridView)
