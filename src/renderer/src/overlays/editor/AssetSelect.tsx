/**
 * A picture or a video from the media library, as the inspectors pick one.
 *
 * Memoised on the library and the choice: a library of thousands is a list
 * of thousands of options, and the inspector draws again on every frame of a
 * drag on the canvas.
 */
import React, { useMemo } from 'react'
import type { MediaAsset } from '@shared/types'
import { isBrowsable } from '@shared/media'
import { Select } from '@/components/ui'
import s from './editor.module.css'

export interface AssetSelectProps {
  media: MediaAsset[]
  /** 'media' offers pictures and videos together, as one Media layer or background takes either. */
  kind: 'image' | 'video' | 'media'
  /** The file chosen now. It is offered even when it is a deck's own picture, which the library does not list. */
  value: string | null
  title: string
  /** Said in place of the list when there is nothing to pick. */
  empty: string
  /** Keeps its identity (useStableCallback), or the list is drawn again with every edit. */
  onPick: (assetId: string) => void
}

const AssetSelectView: React.FC<AssetSelectProps> = ({ media, kind, value, title, empty, onPick }) => {
  const options = useMemo(
    () =>
      media
        .filter((m) => (kind === 'media' ? m.kind === 'image' || m.kind === 'video' : m.kind === kind) && (isBrowsable(m) || m.id === value))
        .map((a) => ({ value: a.id, label: a.name })),
    [media, kind, value]
  )
  if (options.length === 0) return <p className={s.note}>{empty}</p>
  return <Select value={value ?? ''} title={title} onChange={(e) => onPick(e.target.value)} options={options} />
}

export const AssetSelect = React.memo(AssetSelectView)
