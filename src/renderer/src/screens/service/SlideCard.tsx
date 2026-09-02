/**
 * One slide thumbnail in the service grid.
 *
 * The thumbnail itself is a real `SlideView`, so the operator's grid is a
 * pixel-accurate miniature of what the congregation will see. Everything else
 * here is the chrome around it: selection ring, live outline, slide number,
 * song-section chip and the two quick actions from the design.
 */
import React, { useCallback, useRef, useState } from 'react'
import type { Layer, Slide } from '@shared/types'
import { makeId } from '@shared/defaults'
import { SlideView } from '@/components/slide/SlideView'
import { useStore } from '@/store'
import { Button, cx } from '@/components/ui'
import s from './service.module.css'

/* ----------------------------------------------------------- helpers */

/** Every word of text on a slide, used for the filter and list excerpts. */
export const slideText = (slide: Slide): string =>
  slide.layers
    .filter((l): l is Extract<Layer, { kind: 'text' }> => l.kind === 'text')
    .map((l) => l.text)
    .join('\n')
    .trim()

/** A one-line excerpt for the list view and menus. */
export const slideExcerpt = (slide: Slide): string => {
  const text = slideText(slide).replace(/\s+/g, ' ').trim()
  if (text) return text
  if (slide.kind === 'timer') return 'Countdown timer'
  if (slide.kind === 'image' || slide.kind === 'video') return `${slide.kind} slide`
  return slide.title ?? 'Empty slide'
}

/** Deep-copies a slide with fresh ids so it can be pasted or duplicated. */
export const cloneSlide = (slide: Slide): Slide => ({
  ...slide,
  id: makeId(),
  layers: slide.layers.map((l) => ({ ...l, id: makeId() }) as Layer)
})

/**
 * Resolves media asset ids to loadable URLs.
 *
 * `media:url` is asynchronous but `SlideView` needs a synchronous lookup, so
 * this keeps a small per-component cache and fills it in the background; the
 * slide re-renders as soon as a URL lands.
 */
export function useAssetResolver(): (id: string) => string | undefined {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const pending = useRef<Set<string>>(new Set())

  return useCallback(
    (id: string): string | undefined => {
      const known = urls[id]
      if (known) return known
      if (!pending.current.has(id)) {
        pending.current.add(id)
        void window.autosermon['media:url'](id)
          .then((url) => setUrls((prev) => (prev[id] === url ? prev : { ...prev, [id]: url })))
          .catch(() => undefined)
      }
      return undefined
    },
    [urls]
  )
}

/* -------------------------------------------------------------- card */

export interface SlideCardProps {
  slide: Slide
  /** Index inside `item.slides`, not inside the filtered view. */
  index: number
  width: number
  selected: boolean
  live: boolean
  groupColor?: string
  draggable: boolean
  dropSide: 'left' | 'right' | null
  timerSeconds: number
  timerActive: boolean
  resolveAsset: (id: string) => string | undefined
  onSelect: (index: number, e: React.MouseEvent) => void
  onGoLive: (index: number) => void
  onEdit: (index: number) => void
  onContext: (index: number, e: React.MouseEvent) => void
  onDragStart: (index: number, e: React.DragEvent) => void
  onDragOver: (index: number, e: React.DragEvent) => void
  onDrop: (index: number, e: React.DragEvent) => void
  onDragEnd: () => void
}

export const SlideCard: React.FC<SlideCardProps> = ({
  slide,
  index,
  width,
  selected,
  live,
  groupColor,
  draggable,
  dropSide,
  timerSeconds,
  timerActive,
  resolveAsset,
  onSelect,
  onGoLive,
  onEdit,
  onContext,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd
}) => {
  const timerLabel = useStore((st) => st.schedule?.sessions.find((x) => x.id === slide.timerSessionId)?.name)
  const num = String(index + 1).padStart(2, '0')
  const tip = `Slide ${index + 1}${slide.title ? ` · ${slide.title}` : ''} · double-click to go live · right-click for options`

  return (
    <div
      className={cx(s.card, dropSide === 'left' && s.dropLeft, dropSide === 'right' && s.dropRight)}
      style={{ width }}
      title={tip}
      data-slide-index={index}
      data-slide-live={live || undefined}
      tabIndex={0}
      aria-label={`Slide ${index + 1}${slide.group ? `, ${slide.group}` : ''}`}
      aria-current={live ? true : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault()
          onEdit(index)
        }
      }}
      draggable={draggable}
      onDragStart={(e) => onDragStart(index, e)}
      onDragOver={(e) => onDragOver(index, e)}
      onDrop={(e) => onDrop(index, e)}
      onDragEnd={onDragEnd}
      onClick={(e) => onSelect(index, e)}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onGoLive(index)
      }}
      onContextMenu={(e) => onContext(index, e)}
    >
      <div className={cx(s.thumb, selected && s.thumbSelected, live && s.thumbLive)}>
        <SlideView
          slide={slide}
          width={width - 2}
          timerSeconds={timerSeconds}
          timerActive={timerActive}
          timerLabel={timerLabel}
          resolveAsset={resolveAsset}
        />
      </div>

      <div className={s.cardMeta}>
        <span className={s.num}>{num}</span>
        {slide.group && (
          <span className={s.groupChip} title="Song section">
            <span className={s.groupDot} style={{ background: groupColor ?? 'var(--fg-subtle)' }} />
            {slide.group}
          </span>
        )}
        <span className="spacer" />
        <Button
          variant="golive"
          title="Send this slide to the program output"
          onClick={(e) => {
            e.stopPropagation()
            onGoLive(index)
          }}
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
        >
          Edit
        </Button>
      </div>
    </div>
  )
}
