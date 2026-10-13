/**
 * What the highlighted search result holds, beside the list.
 *
 * As ProPresenter's search shows it: a song or presentation as its words, or
 * as its slides, so the right one is picked before it is opened; a playlist
 * as its running order; a verse as its text. The line a result was found by
 * is marked and brought into view. Open does what Enter does; a slide in the
 * Slides view opens the item there.
 */
import React, { useEffect, useRef, useState } from 'react'
import type { SearchResult } from '@shared/types'
import { useStore } from '@/store'
import { Button, Segmented, cx } from '@/components/ui'
import { SlideView } from '@/components/slide/SlideView'
import { useAssetResolver } from '@/lib/assets'
import { slideText } from '@/screens/service/SlideCard'
import s from './overlays.module.css'

/** The search hit the preview reads; the palette's own shape. */
export interface PreviewHit {
  id: string
  kind: string
  title: string
  sub: string
  slideIndex?: number
  match?: string
}

type View = 'words' | 'slides'
const VIEW_KEY = 'autosermon.palette.view'

const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'slides' ? 'slides' : 'words'
  } catch {
    return 'words'
  }
}

const THUMB = 214

export const PalettePreview: React.FC<{
  hit: PreviewHit | null
  verse: SearchResult | null
  onOpen: (slideIndex?: number) => void
  /** Adds the item to the open playlist, named by `addTo`; absent for what cannot go in one. */
  onAdd?: () => void
  addTo?: string | null
}> = ({ hit, verse, onOpen, onAdd, addTo }) => {
  const items = useStore((st) => st.items)
  const playlists = useStore((st) => st.playlists)
  const resolveAsset = useAssetResolver()
  const [view, setView] = useState<View>(readView)
  const bodyRef = useRef<HTMLDivElement>(null)

  const item = hit && (hit.kind === 'item' || hit.kind === 'slide') ? (items.find((i) => i.id === hit.id) ?? null) : null
  const playlist = hit?.kind === 'playlist' ? (playlists.find((p) => p.id === hit.id) ?? null) : null
  const found = hit?.slideIndex
  const wordless = !!item && item.slides.every((sl) => !slideText(sl).trim())
  // Pictures with no words have nothing to read: their slides are what there is.
  const shown: View = wordless ? 'slides' : view

  /* The line the result was found by, in view. */
  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    body.scrollTop = 0
    if (found === undefined) return
    body.querySelector<HTMLElement>(`[data-preview-slide="${found}"]`)?.scrollIntoView({ block: 'center' })
  }, [hit?.id, found, shown])

  const pick = (next: View): void => {
    setView(next)
    try {
      localStorage.setItem(VIEW_KEY, next)
    } catch {
      /* storage disabled: the view is a convenience */
    }
  }

  if (!hit && !verse) return null

  const head = verse ? verse.verse.ref : item ? item.name : (hit?.title ?? '')
  const sub = verse
    ? verse.verse.translation
    : item
      ? `${item.kind.charAt(0).toUpperCase()}${item.kind.slice(1)} · ${item.slides.length} slide${item.slides.length === 1 ? '' : 's'}`
      : (hit?.sub ?? '')

  return (
    <aside className={s.palPreview} aria-label="Preview" data-palette-preview={item?.id ?? hit?.id ?? verse?.verse.ref}>
      <div className={s.palPreviewHead}>
        <div className={s.palPreviewTitle} title={head}>
          {head}
        </div>
        <div className={s.palSub}>{sub}</div>
      </div>

      <div className={s.palPreviewBody} ref={bodyRef} data-fit-root="">
        {verse && <p className={s.palPreviewPara}>{verse.verse.text}</p>}

        {item &&
          shown === 'words' &&
          item.slides.map((slide, i) => {
            const text = slideText(slide).trim()
            if (!text) return null
            return (
              <p
                key={slide.id}
                data-preview-slide={i}
                data-preview-match={hit?.match && i === found ? '' : undefined}
                className={cx(s.palPreviewPara, hit?.match && i === found && s.palPreviewOn)}
              >
                {text}
              </p>
            )
          })}

        {item && shown === 'slides' && (
          <div className={s.palPreviewGrid}>
            {item.slides.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                data-preview-slide={i}
                data-preview-match={hit?.match && i === found ? '' : undefined}
                className={cx(s.palPreviewThumb, hit?.match && i === found && s.palPreviewOn)}
                title={`Open at slide ${i + 1}`}
                onClick={() => onOpen(i)}
              >
                <SlideView transparency still deferFit slide={slide} width={THUMB} resolveAsset={resolveAsset} />
                <span className={s.palKind}>{String(i + 1).padStart(2, '0')}</span>
              </button>
            ))}
          </div>
        )}

        {playlist &&
          playlist.itemIds.map((id, i) => {
            const entry = items.find((x) => x.id === id)
            return entry ? (
              <div key={`${id}-${i}`} className={s.palPreviewLine}>
                <span>{entry.name}</span>
                <span className={s.palKind}>{entry.kind}</span>
              </div>
            ) : null
          })}
      </div>

      <div className={s.palPreviewFoot}>
        {item && !wordless && (
          <Segmented
            size="xs"
            value={view}
            onChange={pick}
            options={[
              { value: 'words', label: 'Words' },
              { value: 'slides', label: 'Slides' }
            ]}
          />
        )}
        <span className="spacer" />
        {item && onAdd && (
          <Button
            size="sm"
            variant="ghost"
            disabled={!addTo}
            title={addTo ? `Add to “${addTo}”` : 'Open a playlist first'}
            onClick={onAdd}
          >
            Add to playlist
          </Button>
        )}
        <Button size="sm" onClick={() => onOpen(found)}>
          Open
        </Button>
      </div>
    </aside>
  )
}
