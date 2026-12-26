/**
 * One file in the media bin: a tile in the grid, or a row in the list.
 *
 * Memoised on what it draws, so selecting a tile re-renders that tile and the
 * one it took over from, not the shelf; a library refresh, which hands every
 * file back as a new object, re-renders only the files that changed. The
 * handlers it is given are one stable object that reads the dock's latest
 * state, and are passed the file's id rather than the object the tile holds.
 *
 * It never puts a `<video>` on the page: a video shows its poster, made once
 * in the main process (media-previews.ts), and an icon until then.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useState, useSyncExternalStore } from 'react'
import type { Id, MediaAsset } from '@shared/types'
import { assetBackground } from '@shared/media'
import { MEDIA_FIT_LABELS } from '@shared/media-fit'
import { cx } from '@/components/ui'
import { assetUrl, bytes } from '@/components/media/shared'
import { useAssetResolver } from '@/lib/assets'
import { FIT_BADGES, formatDuration, type BinView } from '@/lib/mediaBin'
import { previewSettled, subscribePreviews } from '@/lib/mediaPreviews'
import s from './mediaBin.module.css'

/* --------------------------------------------------------------- icons */

type IconProps = { size?: number }

const Svg: React.FC<React.PropsWithChildren<IconProps & { stroke?: number }>> = ({ size = 14, stroke = 2, children }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {children}
  </svg>
)

export const SidebarIcon: React.FC<IconProps> = (p) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </Svg>
)

export const BackIcon: React.FC<IconProps> = (p) => (
  <Svg {...p} stroke={2.4}>
    <path d="m15 6-6 6 6 6" />
  </Svg>
)

export const ForwardIcon: React.FC<IconProps> = (p) => (
  <Svg {...p} stroke={2.4}>
    <path d="m9 6 6 6-6 6" />
  </Svg>
)

export const GridIcon: React.FC<IconProps> = (p) => (
  <Svg {...p}>
    <rect x="4" y="4" width="7" height="7" rx="1" />
    <rect x="13" y="4" width="7" height="7" rx="1" />
    <rect x="4" y="13" width="7" height="7" rx="1" />
    <rect x="13" y="13" width="7" height="7" rx="1" />
  </Svg>
)

export const ListIcon: React.FC<IconProps> = (p) => (
  <Svg {...p}>
    <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
  </Svg>
)

export const PlusIcon: React.FC<IconProps> = (p) => (
  <Svg {...p} stroke={2.4}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)

/** Every file there is. */
export const AllMediaIcon: React.FC<IconProps> = (p) => (
  <Svg {...p}>
    <rect x="3" y="6" width="14" height="14" rx="2" />
    <path d="M7 3h12a2 2 0 0 1 2 2v12" />
  </Svg>
)

const FilmIcon: React.FC<IconProps> = (p) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
  </Svg>
)

const PictureIcon: React.FC<IconProps> = (p) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="9" cy="10" r="2" />
    <path d="m21 16-5-5-9 9" />
  </Svg>
)

const LoopIcon: React.FC<IconProps> = (p) => (
  <Svg {...p}>
    <path d="M17 2l3 3-3 3" />
    <path d="M4 11V9a4 4 0 0 1 4-4h12" />
    <path d="M7 22l-3-3 3-3" />
    <path d="M20 13v2a4 4 0 0 1-4 4H4" />
  </Svg>
)

/* ------------------------------------------------------------ picture */

/**
 * A file with no picture yet. While its poster is being made, an icon; once
 * the main process has answered without one, a picture still gets the file
 * the screens show — the lighter copy of a huge one, else the original — and
 * a video never gets a decoder.
 */
const NoPicture: React.FC<{ asset: MediaAsset; loading: 'lazy' | 'eager'; given?: boolean }> = ({
  asset,
  loading,
  given = false
}) => {
  const settled = useSyncExternalStore(subscribePreviews, () => previewSettled(asset.id))
  const resolveAsset = useAssetResolver()
  // Settled with no thumbnail, or its thumbnail would not load: the file itself.
  if (asset.kind === 'image' && (settled || given)) {
    return <img src={resolveAsset(asset.id) ?? assetUrl(asset)} alt="" draggable={false} loading={loading} decoding="async" />
  }
  return <span className={s.dockNoPicture}>{asset.kind === 'video' ? <FilmIcon size={16} /> : <PictureIcon size={16} />}</span>
}

/**
 * Lazy on a short shelf, where every tile is in the page and those far off
 * screen need not load yet. A long shelf's page holds only the rows near the
 * screen, and those load at once, so a row scrolled to has its pictures.
 */
const TilePicture: React.FC<{ asset: MediaAsset; eager: boolean }> = ({ asset, eager }) => {
  const loading = eager ? 'eager' : 'lazy'
  /*
   * A thumbnail that will not load is asked for again a few times, a little
   * later each time, then left for the file itself. Its address never
   * changes, so a tile that once got nothing stayed black until a restart.
   */
  const [retry, setRetry] = useState({ thumb: asset.thumb, failures: 0, attempt: 0 })
  const r = retry.thumb === asset.thumb ? retry : { thumb: asset.thumb, failures: 0, attempt: 0 }
  const waiting = r.failures > r.attempt && r.failures <= THUMB_RETRIES
  useEffect(() => {
    if (!waiting) return undefined
    const t = setTimeout(() => setRetry({ ...r, attempt: r.failures }), 400 * r.failures)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, r.thumb, r.failures])
  if (!asset.thumb || r.failures > THUMB_RETRIES) {
    return <NoPicture asset={asset} loading={loading} given={r.failures > THUMB_RETRIES} />
  }
  const src = r.attempt > 0 ? `${asset.thumb}?try=${r.attempt}` : asset.thumb
  return (
    <img
      key={src}
      src={src}
      alt=""
      draggable={false}
      loading={loading}
      decoding="async"
      // Only a file can be there next time; a picture held inline cannot.
      onError={() => setRetry({ ...r, failures: asset.thumb?.startsWith('asset:') ? r.failures + 1 : THUMB_RETRIES + 1 })}
    />
  )
}

/** Times a thumbnail that will not load is asked for again before the tile shows the file instead. */
const THUMB_RETRIES = 3

/* --------------------------------------------------------------- tile */

/** What a tile does, read by the dock at the moment it happens. One stable object. */
export interface TileHandlers {
  click: (id: Id, e: React.MouseEvent) => void
  menu: (id: Id, e: React.MouseEvent) => void
  dragStart: (id: Id, e: React.DragEvent) => void
  dragOver: (id: Id, e: React.DragEvent) => void
  drop: (id: Id, e: React.DragEvent) => void
  dragEnd: () => void
}

export interface MediaBinTileProps {
  asset: MediaAsset
  /** Its place on the shelf, from 1; a filter leaves it as it was. */
  number: number
  view: BinView
  x: number
  y: number
  w: number
  h: number
  selected: boolean
  /** On the media layer and on the screens. */
  live: boolean
  /** On the media layer while the output is off or blacked out. */
  held: boolean
  heldWhy: string
  dragging: boolean
  drop: 'before' | 'after' | null
  /** Its picture loads at once rather than when it nears the screen: a long shelf's tiles, which are only in the page near it. */
  eager?: boolean
  on: TileHandlers
}

const KIND_LABEL: Record<MediaAsset['kind'], string> = { get image() { return tr('Image') }, get video() { return tr('Video') }, get audio() { return tr('Audio') } }
/** The same, inside a line. */
const KIND_WORD: Record<MediaAsset['kind'], string> = { get image() { return tr('image') }, get video() { return tr('video') }, get audio() { return tr('audio') } }

const TileImpl: React.FC<MediaBinTileProps> = ({
  asset: a,
  number,
  view,
  x,
  y,
  w,
  h,
  selected,
  live,
  held,
  heldWhy,
  dragging,
  drop,
  eager = false,
  on
}) => {
  const list = view === 'list'
  const length = a.kind === 'video' ? formatDuration(a.duration) : ''
  const fit = a.fit && a.fit !== 'cover' ? a.fit : null
  const badge = fit ? FIT_BADGES[fit] : undefined
  // Everything the dock sends up loops: the media layer plays a video round until it is taken down.
  const loops = a.kind === 'video' && assetBackground(a).loop === true
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      className={cx(
        s.dockCell,
        s.dockPlaced,
        list && s.dockCellList,
        selected && s.dockCellSelected,
        dragging && s.dockCellDragging,
        drop === 'before' && s.dockCellDropBefore,
        drop === 'after' && s.dockCellDropAfter,
        // The slide grid's marks: solid when the congregation is looking at
        // it, dashed when it is up but not showing.
        live && s.dockCellLive,
        held && s.dockCellHeld
      )}
      style={{ left: x, top: y, width: w, height: h }}
      title={held ? `${a.name} · ${heldWhy}` : `${a.name} · ${KIND_WORD[a.kind]} · ${bytes(a.size)}`}
      data-media-live={live || undefined}
      data-media-held={held || undefined}
      data-dragging={dragging || undefined}
      data-asset-id={a.id}
      data-kind={a.kind}
      draggable
      onDragStart={(e) => on.dragStart(a.id, e)}
      onDragOver={(e) => on.dragOver(a.id, e)}
      onDrop={(e) => on.drop(a.id, e)}
      onDragEnd={on.dragEnd}
      onClick={(e) => on.click(a.id, e)}
      /*
       * No double-click to add a slide. A click puts a background on the
       * media layer, and clicking it twice in a hurry quietly added slides
       * the operator never meant to make; Add as slide and dragging onto the
       * deck are both deliberate.
       */
      onContextMenu={(e) => on.menu(a.id, e)}
    >
      {list ? (
        <>
          <span className={s.dockThumb}>
            <TilePicture asset={a} eager={eager} />
          </span>
          <span className={s.dockIndex}>{number}</span>
          <span className={s.dockName}>{a.name}</span>
          {badge && fit && (
            <span className={s.dockFitInline} title={MEDIA_FIT_LABELS[fit]}>
              {badge}
            </span>
          )}
          <span className={s.dockKind}>{KIND_LABEL[a.kind]}</span>
          <span className={s.dockLength} data-duration={length || undefined}>
            {length}
          </span>
          <span className={s.dockSize}>{bytes(a.size)}</span>
        </>
      ) : (
        <>
          <span className={s.dockThumb}>
            <TilePicture asset={a} eager={eager} />
            {length && (
              <span className={s.dockDuration} data-duration={length}>
                {length}
              </span>
            )}
            {badge && fit && (
              <span className={s.dockFit} title={MEDIA_FIT_LABELS[fit]}>
                {badge}
              </span>
            )}
          </span>
          <span className={s.dockLabel}>
            <span className={s.dockIndex}>{number}</span>
            <span className={s.dockName}>{a.name}</span>
            {loops && (
              <span className={s.dockLoop} title={tr('Loops')}>
                <LoopIcon size={10} />
              </span>
            )}
          </span>
        </>
      )}
    </button>
  )
}

/** The fields a tile draws from; a refresh that changes none of them re-renders nothing. */
const sameAsset = (a: MediaAsset, b: MediaAsset): boolean =>
  a === b ||
  (a.id === b.id &&
    a.name === b.name &&
    a.kind === b.kind &&
    a.file === b.file &&
    a.size === b.size &&
    a.thumb === b.thumb &&
    a.duration === b.duration &&
    a.fit === b.fit)

const sameTile = (p: MediaBinTileProps, n: MediaBinTileProps): boolean =>
  sameAsset(p.asset, n.asset) &&
  p.number === n.number &&
  p.view === n.view &&
  p.x === n.x &&
  p.y === n.y &&
  p.w === n.w &&
  p.h === n.h &&
  p.selected === n.selected &&
  p.live === n.live &&
  p.held === n.held &&
  p.heldWhy === n.heldWhy &&
  p.dragging === n.dragging &&
  p.drop === n.drop &&
  p.eager === n.eager &&
  p.on === n.on

export const MediaBinTile = React.memo(TileImpl, sameTile)
