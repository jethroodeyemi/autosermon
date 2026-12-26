/**
 * The reflow editor's right pane: the slides the words make, as thumbnails,
 * drawn from the draft as it is typed.
 *
 * Drawn the cheap way the deck and the editor's rail draw theirs (RailThumb:
 * SlideView `still`, words fitted once near the view), and only those near
 * the view draw at all (editor/rail-view.ts); the rest hold a frame of the
 * same size. A tile is drawn again only when its own slide changes, so a
 * keystroke redraws one thumbnail. The slide being typed in is outlined and
 * kept in view; a click takes the list of words to that slide.
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useMemo, useRef } from 'react'
import type { Slide } from '@shared/types'
import { cx } from '@/components/ui'
import { useAssetResolver } from '@/lib/assets'
import { RailThumb } from '../editor/RailThumb'
import { useRail } from '../editor/rail-view'
import s from './reflow.module.css'

export interface ReflowThumbsProps {
  slides: Slide[]
  /** The slide being typed in. */
  currentId: string | null
  groupColorOf: (group: string | undefined) => string | undefined
  /** Keeps its identity (useStableCallback). */
  onPick: (index: number) => void
}

interface TileProps {
  slide: Slide
  index: number
  selected: boolean
  near: boolean
  groupColor?: string
  onPick: (index: number) => void
}

const TileView: React.FC<TileProps> = ({ slide, index, selected, near, groupColor, onPick }) => {
  // Its own resolver, so a picture arriving repaints the tiles that draw it and no others.
  const resolveAsset = useAssetResolver()
  const label = slide.title || shownName(slide.group ?? '')
  return (
    <button
      type="button"
      className={cx(s.tile, selected && s.tileOn)}
      data-reflow-thumb={slide.id}
      data-selected={selected || undefined}
      aria-label={tr('Go to slide {number}', { number: index + 1 })}
      aria-current={selected || undefined}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onPick(index)}
    >
      {/* The frame the thumbnail's text fit watches to know when it is near view (SlideView deferFit). */}
      <span className={s.tileFrame} data-fit-cell="">
        <RailThumb slide={slide} near={near} resolveAsset={resolveAsset} />
      </span>
      <span className={s.tileMeta} style={slide.group ? { borderLeftColor: groupColor ?? 'var(--fg-ghost)' } : undefined}>
        <span className={s.tileNum}>{index + 1}</span>
        <span className="truncate">{label}</span>
      </span>
    </button>
  )
}

/** Memoised: a tile is drawn again when its slide, its place or its outline change. */
const Tile = React.memo(TileView)

const ReflowThumbsView: React.FC<ReflowThumbsProps> = ({ slides, currentId, groupColorOf, onPick }) => {
  const gridRef = useRef<HTMLDivElement>(null)
  const order = useMemo(() => slides.map((sl) => sl.id).join('\n'), [slides])
  const isNear = useRail(gridRef, 'data-reflow-thumb', currentId, order)
  return (
    <div
      ref={gridRef}
      className={s.thumbs}
      data-reflow-thumbs=""
      // The thumbnails fit their text as they near this scroller's view (SlideView deferFit).
      data-fit-root=""
    >
      {slides.map((slide, i) => (
        <Tile
          key={slide.id}
          slide={slide}
          index={i}
          selected={slide.id === currentId}
          near={isNear(slide.id)}
          groupColor={groupColorOf(slide.group)}
          onPick={onPick}
        />
      ))}
    </div>
  )
}

/** Memoised: typing redraws the tile of the slide typed in, not the pane. */
export const ReflowThumbs = React.memo(ReflowThumbsView)
