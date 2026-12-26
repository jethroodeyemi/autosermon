/**
 * Left rail for a prop, a message theme or a slide theme: every one of its
 * kind, so the editor moves between them without closing.
 *
 * Each row is a live thumbnail of the entry as it stands in the editor, its
 * draft where it has one, and its name. The one being edited is marked and
 * kept in view; one with unsaved changes carries a dot until Save. A
 * right-click opens the entry's own menu, open or not. Themes come under
 * their categories' names, as every theme menu lists them.
 */
import { tr } from '@shared/i18n'
import { shownName } from '@/lib/shownName'
import React, { useMemo, useRef, useState } from 'react'
import type { Slide } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { useAssetResolver } from '@/lib/assets'
import { useStableCallback } from '@/lib/useStableCallback'
import { cx, Spinner } from '@/components/ui'
import { RailThumb } from './RailThumb'
import { useRail } from './rail-view'
import s from './editor.module.css'

/** What a dragged layer row carries (LayerList), so an entry in the rail can take a copy. */
export const LAYERS_DRAG = 'application/x-autosermon-layers'

export interface EntryRow {
  id: string
  name: string
  slide: Slide
  dirty: boolean
  /** The category it is filed in (a theme's): its name heads the entries in it. */
  group?: string
}

export interface EntryListProps {
  /** The kind, plural: "Props". */
  heading: string
  entries: EntryRow[]
  currentId: string
  /** "New prop", for the add button; absent, there is none. */
  addLabel?: string
  adding?: boolean
  onSelect: (id: string) => void
  /** Right-click: the entry's own menu, whether or not it is the one open. */
  onContextMenu?: (id: string, e: React.MouseEvent) => void
  onAdd?: () => void
  /** Layers of the entry being edited, dropped on another: copies go there. */
  onDropLayers?: (id: string, layerIds: string[]) => void
}

interface EntryRowProps {
  id: string
  name: string
  slide: Slide
  dirty: boolean
  on: boolean
  /** A dragged layer is over this entry. */
  dropOn: boolean
  /** Near the view, so its slide is drawn. */
  near: boolean
  /** Takes dropped layers (it is not the one open, and the editor takes copies). */
  takesLayers: boolean
  hasMenu: boolean
  resolveAsset: (id: string) => string | undefined
  /* The handlers keep their identity (useStableCallback), and take the entry's id. */
  onSelect: (id: string) => void
  onContextMenu: (id: string, e: React.MouseEvent) => void
  /** A dragged layer came over this entry, or left it. */
  onDropOn: (id: string, over: boolean) => void
  onDropLayers: (id: string, layerIds: string[]) => void
}

const EntryRowView: React.FC<EntryRowProps> = ({
  id,
  name,
  slide,
  dirty,
  on,
  dropOn,
  near,
  takesLayers,
  hasMenu,
  resolveAsset,
  onSelect,
  onContextMenu,
  onDropOn,
  onDropLayers
}) => (
  <button
    type="button"
    className={cx(s.slideRow, s.entryRow, on && s.slideRowOn)}
    data-editor-entry={id}
    data-dirty={dirty || undefined}
    data-drop-target={dropOn || undefined}
    aria-current={on || undefined}
    aria-label={name}
    title={name}
    onClick={() => onSelect(id)}
    onContextMenu={hasMenu ? (e) => onContextMenu(id, e) : undefined}
    onDragOver={(e) => {
      if (!takesLayers || !e.dataTransfer.types.includes(LAYERS_DRAG)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      onDropOn(id, true)
    }}
    onDragLeave={() => onDropOn(id, false)}
    onDrop={(e) => {
      onDropOn(id, false)
      const raw = e.dataTransfer.getData(LAYERS_DRAG)
      if (!raw || !takesLayers) return
      e.preventDefault()
      try {
        onDropLayers(id, JSON.parse(raw) as string[])
      } catch {
        // Not ours.
      }
    }}
  >
    <span className={s.slideRowLabel}>
      <span className="truncate">{name}</span>
      {dirty && <span className={s.entryDirty} title={tr('Unsaved changes')} />}
    </span>
    {/* The frame the thumbnail's text fit watches to know when it is near view (SlideView deferFit). */}
    <span className={cx(s.thumb, s.entryThumb, on && s.thumbOn)} data-fit-cell="">
      <RailThumb slide={slide} frame={CANVAS} near={near} resolveAsset={resolveAsset} />
    </span>
  </button>
)

/** Memoised: an entry is drawn again when its own draft, name or marks change, not with every edit to another. */
const EntryRowItem = React.memo(EntryRowView)

const EntryListView: React.FC<EntryListProps> = ({
  heading,
  entries,
  currentId,
  addLabel,
  adding,
  onSelect,
  onContextMenu,
  onAdd,
  onDropLayers
}) => {
  const resolveAsset = useAssetResolver()
  /** The entry a dragged layer is over. */
  const [dropOn, setDropOn] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const order = useMemo(() => entries.map((e) => e.id).join('\n'), [entries])
  // The entry being edited is in view: centred when the editor opens, and scrolled to the nearest edge after that.
  const isNear = useRail(scroller, 'data-editor-entry', currentId, order)

  const select = useStableCallback((id: string) => onSelect(id))
  const menu = useStableCallback((id: string, e: React.MouseEvent) => onContextMenu?.(id, e))
  // Leaving one entry clears the mark only if it is still that entry's.
  const markDrop = useStableCallback((id: string, over: boolean) =>
    setDropOn((cur) => (over ? id : cur === id ? null : cur))
  )
  const dropLayers = useStableCallback((id: string, ids: string[]) => onDropLayers?.(id, ids))

  return (
    <>
      <div className={s.sectionHead} style={{ padding: '12px 12px 0' }}>
        <span className={s.secLabel}>
          {heading} ({entries.length})
        </span>
        {onAdd && addLabel && (
          <button
            type="button"
            className={s.miniBtn}
            disabled={adding}
            title={addLabel}
            aria-label={addLabel}
            onClick={onAdd}
            style={{ fontSize: 14 }}
          >
            {adding ? <Spinner /> : '+'}
          </button>
        )}
      </div>

      <div
        ref={scroller}
        className={s.slidesScroll}
        data-editor-entries
        // The thumbnails fit their text as they near this scroller's view (SlideView deferFit).
        data-fit-root=""
      >
        {entries.map((entry, i) => {
          const on = entry.id === currentId
          const heads = entry.group !== undefined && entry.group !== entries[i - 1]?.group
          return (
            <React.Fragment key={entry.id}>
              {heads && (
                <div className={s.entryGroup} data-editor-group={entry.group} title={shownName(entry.group ?? '')}>
                  {shownName(entry.group ?? '')}
                </div>
              )}
              <EntryRowItem
                id={entry.id}
                name={entry.name}
                slide={entry.slide}
                dirty={entry.dirty}
                on={on}
                dropOn={dropOn === entry.id}
                near={isNear(entry.id)}
                takesLayers={!on && Boolean(onDropLayers)}
                hasMenu={Boolean(onContextMenu)}
                resolveAsset={resolveAsset}
                onSelect={select}
                onContextMenu={menu}
                onDropOn={markDrop}
                onDropLayers={dropLayers}
              />
            </React.Fragment>
          )
        })}
      </div>
    </>
  )
}

/** Memoised, as the slide rail is. */
export const EntryList = React.memo(EntryListView)
