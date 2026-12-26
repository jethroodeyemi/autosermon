/**
 * One slide thumbnail in the service grid.
 *
 * The thumbnail itself is a real `SlideView`, so the operator's grid is a
 * pixel-accurate miniature of what the congregation will see. Everything else
 * here is the chrome around it: selection ring, live outline, slide number,
 * song-section chip and the two quick actions from the design.
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React from 'react'
import type { Layer, Slide } from '@shared/types'
import { makeId } from '@shared/defaults'
import { sizeOf } from '@shared/sizes'
import { folded } from '@shared/words'
import { SlideView } from '@/components/slide/SlideView'
import { copiedLayerId } from '@/lib/theme'
import { useAssetResolver } from '@/lib/assets'
import { cx, DisabledIcon } from '@/components/ui'
import { SlideActionBadges } from './slideActions'
import { SlideTime } from './goToNext'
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

/** Whether the deck's filter, `q` folded (shared/words.ts), shows a slide: its words, its name or its group. */
export const slideMatches = (slide: Slide, q: string): boolean =>
  folded(slideText(slide)).includes(q) ||
  folded(slide.title ?? '').includes(q) ||
  folded(shownName(slide.group ?? '')).includes(q)

/** The name shown under a slide's thumbnail: its own label, else its group's, else Timer for a timer slide; none otherwise. */
export const slideName = (slide: Slide): string => slide.title?.trim() || shownName(slide.group ?? '') || (slide.kind === 'timer' ? tr('Timer') : '')

/** A one-line excerpt for the list view and menus. */
export const slideExcerpt = (slide: Slide): string => {
  const text = slideText(slide).replace(/\s+/g, ' ').trim()
  if (text) return text
  if (slide.kind === 'timer') return tr('Countdown timer')
  if (slide.kind === 'image') return tr('image slide')
  if (slide.kind === 'video') return tr('video slide')
  return slide.title ?? tr('Empty slide')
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
  /** How long it stays up before it goes on by itself, in seconds; absent while it stays (shared/go-to-next.ts). */
  goesAfter?: number
  /** It goes on to the first slide. */
  goesToFirst?: boolean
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
  onContext: (index: number, e: React.MouseEvent) => void
  onDragStart: (index: number, e: React.DragEvent) => void
  onDragOver: (index: number, e: React.DragEvent) => void
  onDrop: (index: number, e: React.DragEvent) => void
  onDragEnd: () => void
}

/** True when a slide draws the countdown, the only thing on a thumbnail that changes by itself. */
/**
 * The thumbnail itself.
 *
 * Its own asset resolver, so a picture arriving repaints the cards that draw
 * it and no others. A timer on a slide reads its own clock (lib/timers.ts),
 * so a running one redraws its own digits and nothing else.
 */
const ThumbView: React.FC<{ slide: Slide; width: number }> = ({ slide, width }) => {
  const resolveAsset = useAssetResolver()
  return <SlideView transparency still deferFit slide={slide} width={width} resolveAsset={resolveAsset} />
}

/**
 * Memoised apart from the card: a card is drawn again when its marks change
 * (selected, live, the item it is in opened), and the picture inside it is
 * the same picture. A playlist's deck re-marks every card of two items when
 * the operator moves from one to the next.
 */
const Thumb = React.memo(ThumbView)

const SlideCardView: React.FC<SlideCardProps> = ({
  slide,
  index,
  width,
  selected,
  live,
  held = null,
  groupColor,
  goesAfter,
  goesToFirst = false,
  draggable,
  dropSide,
  inOpenItem = true,
  onSelect,
  onGoLive,
  onContext,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}) => {
  const num = String(index + 1).padStart(2, '0')
  const name = slideName(slide)
  const off = Boolean(slide.disabled)
  const tip = held
    ? [tr('Slide {n}', { n: index + 1 }), name, held].filter(Boolean).join(' · ')
    : [name, off ? tr('Disabled') : ''].filter(Boolean).join(' · ') || undefined
  // The picture inside the frame, in the slide's own shape.
  const picture = width - CARD_FRAME
  const size = sizeOf(slide)
  const pictureHeight = picture * (size.height / size.width)

  return (
    <div
      className={cx(s.card, dropSide === 'left' && s.dropLeft, dropSide === 'right' && s.dropRight)}
      style={{ width: deckSized(picture, CARD_FRAME) }}
      title={tip}
      data-slide-index={inOpenItem ? index : undefined}
      data-section-slide-index={inOpenItem ? undefined : index}
      data-slide-live={live || undefined}
      data-slide-held={held ? true : undefined}
      data-slide-disabled={off || undefined}
      tabIndex={0}
      aria-label={[tr('Slide {n}', { n: index + 1 }), shownName(slide.group ?? ''), off ? tr('disabled') : ''].filter(Boolean).join(', ')}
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
        className={cx(s.thumb, selected && s.thumbSelected, live && s.thumbLive, held && s.thumbHeld, off && s.thumbOff)}
        // The frame the thumbnail's text fit watches to know when it is near view (SlideView deferFit).
        data-fit-cell=""
      >
        {/* Its own size, so a card scrolled far from view is skipped whole (service.module.css .thumbBody). */}
        <div className={s.thumbBody} style={{ width: deckSized(picture), height: deckSized(pictureHeight) }}>
          <Thumb slide={slide} width={picture} />
        </div>
        {slide.actions?.length ? <SlideActionBadges actions={slide.actions} /> : null}
        {off && (
          <span className={s.offMark}>
            <DisabledIcon />
          </span>
        )}
      </div>

      {/* As ProPresenter's: the slide's number and its name, in its group's colour. A click puts it up; Edit slide is on its menu and E. */}
      <div className={s.cardMeta}>
        <span className={s.num}>{num}</span>
        {name && (
          <span className={s.groupChip} data-slide-name="">
            {slide.group && <span className={s.groupDot} style={{ background: groupColor ?? 'var(--fg-subtle)' }} />}
            <span className={s.slideName}>{name}</span>
          </span>
        )}
        {goesAfter !== undefined && <SlideTime seconds={goesAfter} loops={goesToFirst} up={live || held !== null} />}
      </div>
    </div>
  )
}

/** Memoised: a card redraws when its slide, its marks or its size change — not when the deck does. */
export const SlideCard = React.memo(SlideCardView)
