/**
 * One slide thumbnail in the service grid.
 *
 * The thumbnail itself is a real `SlideView`, so the operator's grid is a
 * pixel-accurate miniature of what the congregation will see. Everything else
 * here is the chrome around it: selection ring, live outline, slide number,
 * song-section chip and the two quick actions from the design.
 */
import React from 'react'
import type { Layer, Slide } from '@shared/types'
import { CANVAS, makeId } from '@shared/defaults'
import { SlideView } from '@/components/slide/SlideView'
import { copiedLayerId } from '@/lib/theme'
import { useAssetResolver } from '@/lib/assets'
import { useStore } from '@/store'
import { Button, cx } from '@/components/ui'
import { SlideActionBadges } from './slideActions'
import { CARD_FRAME, deckSized } from './deckSize'
import s from './service.module.css'

/* ----------------------------------------------------------- helpers */

/** Every word of text on a slide, used for the filter and list excerpts. */
export const slideText = (slide: Slide): string =>
  slide.layers
    .filter((l): l is Extract<Layer, { kind: 'text' }> => l.kind === 'text')
    .map((l) => l.text)
    .join('\n')
    .trim()

/** Whether the deck's filter, `q` lowercased, shows a slide: its words, its name or its group. */
export const slideMatches = (slide: Slide, q: string): boolean =>
  slideText(slide).toLowerCase().includes(q) ||
  (slide.title ?? '').toLowerCase().includes(q) ||
  (slide.group ?? '').toLowerCase().includes(q)

/** A one-line excerpt for the list view and menus. */
export const slideExcerpt = (slide: Slide): string => {
  const text = slideText(slide).replace(/\s+/g, ' ').trim()
  if (text) return text
  if (slide.kind === 'timer') return 'Countdown timer'
  if (slide.kind === 'image' || slide.kind === 'video') return `${slide.kind} slide`
  return slide.title ?? 'Empty slide'
}

/**
 * Deep-copies a slide with fresh ids so it can be pasted or duplicated. A
 * theme's stamped layers keep theirs, so the next theme applied replaces them.
 * Its actions come with it, each a copy of its own.
 */
export const cloneSlide = (slide: Slide): Slide => ({
  ...slide,
  id: makeId(),
  layers: slide.layers.map((l) => ({ ...l, id: copiedLayerId(l, makeId) }) as Layer),
  ...(slide.actions ? { actions: slide.actions.map((a) => ({ ...a, id: makeId() })) } : {})
})

/** Re-exported so the service screens keep their existing import. */
export { useAssetResolver } from '@/lib/assets'

/* -------------------------------------------------------------- card */

export interface SlideCardProps {
  slide: Slide
  /** Index inside `item.slides`, not inside the filtered view. */
  index: number
  width: number
  selected: boolean
  live: boolean
  /** Why the program's slide is not on the screens, when this is it. */
  held?: string | null
  groupColor?: string
  draggable: boolean
  dropSide: 'left' | 'right' | null
  /**
   * False for a card of another item in a playlist's deck (PlaylistDeck). Its
   * place is then named data-section-slide-index, so `[data-slide-index]`
   * still finds the open item's cards and only those, as it did when the deck
   * showed one item.
   */
  inOpenItem?: boolean
  onSelect: (index: number, e: React.MouseEvent) => void
  onGoLive: (index: number) => void
  onEdit: (index: number) => void
  onContext: (index: number, e: React.MouseEvent) => void
  onDragStart: (index: number, e: React.DragEvent) => void
  onDragOver: (index: number, e: React.DragEvent) => void
  onDrop: (index: number, e: React.DragEvent) => void
  onDragEnd: () => void
}

/** True when a slide draws the countdown, the only thing on a thumbnail that changes by itself. */
const drawsTimer = (slide: Slide): boolean => slide.layers.some((l) => l.kind === 'timer')

/**
 * The thumbnail itself.
 *
 * Its own asset resolver, so a picture arriving repaints the cards that draw
 * it and no others; and the clock read only by a slide that shows one, so a
 * running timer redraws the timer slides instead of the whole deck.
 */
const ThumbView: React.FC<{ slide: Slide; width: number }> = ({ slide, width }) => {
  const resolveAsset = useAssetResolver()
  if (drawsTimer(slide)) return <TimedThumb slide={slide} width={width} resolveAsset={resolveAsset} />
  return <SlideView transparency still deferFit slide={slide} width={width} resolveAsset={resolveAsset} />
}

/**
 * Memoised apart from the card: a card is drawn again when its marks change
 * (selected, live, the item it is in opened), and the picture inside it is
 * the same picture. A playlist's deck re-marks every card of two items when
 * the operator moves from one to the next.
 */
const Thumb = React.memo(ThumbView)

const TimedThumb: React.FC<{ slide: Slide; width: number; resolveAsset: (id: string) => string | undefined }> = ({
  slide,
  width,
  resolveAsset
}) => {
  const timerSeconds = useStore((st) => st.timer?.remaining ?? 0)
  const timerActive = useStore((st) => st.timer?.running ?? false)
  // The session running now, as the screens show it, so the thumbnail matches them.
  const timerLabel = useStore((st) => st.timer?.currentSessionName ?? undefined)
  return (
    <SlideView
      transparency
      still
      deferFit
      slide={slide}
      width={width}
      timerSeconds={timerSeconds}
      timerActive={timerActive}
      timerLabel={timerLabel}
      resolveAsset={resolveAsset}
    />
  )
}

const SlideCardView: React.FC<SlideCardProps> = ({
  slide,
  index,
  width,
  selected,
  live,
  held = null,
  groupColor,
  draggable,
  dropSide,
  inOpenItem = true,
  onSelect,
  onGoLive,
  onEdit,
  onContext,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}) => {
  const num = String(index + 1).padStart(2, '0')
  const tip = held
    ? `Slide ${index + 1}${slide.title ? ` · ${slide.title}` : ''} · hidden while ${held}`
    : slide.title
  // The picture inside the frame, at the canvas's shape.
  const picture = width - CARD_FRAME
  const pictureHeight = picture * (CANVAS.height / CANVAS.width)

  return (
    <div
      className={cx(s.card, dropSide === 'left' && s.dropLeft, dropSide === 'right' && s.dropRight)}
      style={{ width: deckSized(picture, CARD_FRAME) }}
      title={tip}
      data-slide-index={inOpenItem ? index : undefined}
      data-section-slide-index={inOpenItem ? undefined : index}
      data-slide-live={live || undefined}
      data-slide-held={held ? true : undefined}
      tabIndex={0}
      aria-label={`Slide ${index + 1}${slide.group ? `, ${slide.group}` : ''}`}
      aria-current={live ? true : undefined}
      // No key handling of its own: Enter, E and Ctrl+E are the screen's (ServiceScreen onKeyDown).
      draggable={draggable}
      onDragStart={(e) => onDragStart(index, e)}
      onDragOver={(e) => onDragOver(index, e)}
      onDrop={(e) => onDrop(index, e)}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        onSelect(index, e)
        // There is no preview stage, so a plain click IS the go-live gesture.
        // Ctrl/Cmd and Shift are held back for building a multi-selection —
        // sending a slide to the congregation while the operator is only
        // trying to select a range would be the worst possible surprise.
        // The second click of a double-click (detail 2) only selects: sent
        // again, the slide's actions ran twice, a timer skipping a session.
        if (!e.shiftKey && !e.metaKey && !e.ctrlKey && e.detail < 2) onGoLive(index)
      }}
      /*
       * Stopped here, not sent live again: going live on the dblclick as well
       * sent a slide with a "next session" or "clear" action again for one
       * double-click, skipping a session.
       */
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => onContext(index, e)}
    >
      <div
        className={cx(s.thumb, selected && s.thumbSelected, live && s.thumbLive, held && s.thumbHeld)}
        // The frame the thumbnail's text fit watches to know when it is near view (SlideView deferFit).
        data-fit-cell=""
      >
        {/* Its own size, so a card scrolled far from view is skipped whole (service.module.css .thumbBody). */}
        <div className={s.thumbBody} style={{ width: deckSized(picture), height: deckSized(pictureHeight) }}>
          <Thumb slide={slide} width={picture} />
        </div>
        {slide.actions?.length ? <SlideActionBadges actions={slide.actions} /> : null}
      </div>

      <div className={s.cardMeta}>
        <span className={s.num}>{num}</span>
        {slide.group && (
          <span className={s.groupChip}>
            <span className={s.groupDot} style={{ background: groupColor ?? 'var(--fg-subtle)' }} />
            {slide.group}
          </span>
        )}
        <span className="spacer" />
        <Button
          variant="golive"
          onClick={(e) => {
            e.stopPropagation()
            // Once for a double-click, as the card itself.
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
      </div>
    </div>
  )
}

/** Memoised: a card redraws when its slide, its marks or its size change — not when the deck does. */
export const SlideCard = React.memo(SlideCardView)
