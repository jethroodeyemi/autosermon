/**
 * The media pieces the dock and the media modal both need.
 *
 * They used to live only inside MediaModal, so the docked library would have
 * been a second copy of the same thumbnail rules, the same slide factory and
 * the same asset URL — and the two would have drifted the first time either
 * changed. One definition, two surfaces.
 */
import { makeId } from '@shared/defaults'
import { assetBackground } from '@shared/media'
import { assetFit } from '@shared/media-fit'
import type { Background, Id, MediaAsset, MediaCrop, MediaFit, Slide } from '@shared/types'

export type MediaKind = 'image' | 'video'

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp']
// What Chromium plays; the importer refuses AVI, MKV and the rest (main/services/media.ts).
export const VIDEO_EXT = ['mp4', 'mov', 'webm', 'm4v']
// The Audio tab's files (main/services/media.ts AUDIO_EXTENSIONS).
export const AUDIO_EXT = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'flac']

/**
 * Drag payload for media inside the app. See SlideGrid for the convention.
 *
 * The data is the asset ids, one per line: a drag from the dock carries the
 * whole selection when the tile picked up is part of one.
 */
export const MEDIA_DRAG = 'application/x-autosermon-media'

/** The asset ids a MEDIA_DRAG payload carries, in order. */
export const mediaDragIds = (data: string): string[] =>
  data
    .split(/\r?\n/)
    .map((id) => id.trim())
    .filter(Boolean)

/** Media files are served to the renderer over the asset:// protocol. */
export const assetUrl = (a: MediaAsset): string => `asset://media/${encodeURIComponent(a.file)}`

/** A whole slide whose background is this asset: Scale to Fill unless it says otherwise. */
export const mediaSlide = (
  kind: MediaKind,
  name: string,
  assetId: Id | undefined,
  url: string | undefined,
  fitted: { fit: MediaFit; crop?: MediaCrop } = { fit: 'cover' }
): Slide => ({
  id: makeId(),
  kind,
  title: name,
  background: {
    type: kind,
    value: url ?? '',
    assetId,
    ...fitted,
    loop: true,
    autoplay: true,
    // A clip made into a slide of its own is played, so heard: it was silent until "Play sound" was found.
    muted: kind !== 'video'
  },
  layers: [],
  transition: { kind: 'fade', duration: 220 }
})

/** The slide an asset becomes when it is dropped onto a deck, fitted as the dock says. */
export const slideForAsset = (asset: MediaAsset): Slide =>
  mediaSlide(asset.kind === 'video' ? 'video' : 'image', asset.name, asset.id, assetUrl(asset), assetFit(asset, 'cover'))

const UNITS = ['B', 'KB', 'MB', 'GB']

/** Human file size, matching what the media modal has always shown. */
export const bytes = (n: number): string => {
  let value = n
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${UNITS[unit]}`
}

/** The program media layer this asset becomes when it is sent to the output; a slide's media action makes the same one. */
export const backgroundForAsset = (asset: MediaAsset): Background => assetBackground(asset)
