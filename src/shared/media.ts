/**
 * Which media a person browses.
 *
 * Everything in the media store is drawn on a screen somewhere, but not all of
 * it was put there by a person: a PowerPoint import keeps a picture of every
 * slide, a ProPresenter import the flyers and videos its presentations show,
 * and those belong to the slides, not to the dock where a church picks its
 * backgrounds. One definition, used by the main process's listings and by
 * every renderer surface that lists media, so no two can disagree.
 */
import type { Background, MediaAsset } from './types'
import { assetFit } from './media-fit'

/** Where a window loads a media file from: the asset:// protocol the main process serves. */
export const assetSrc = (asset: Pick<MediaAsset, 'file'>): string => `asset://media/${encodeURIComponent(asset.file)}`

/**
 * The program media layer an asset becomes when it is sent to the output.
 *
 * One definition for the media dock's click and a slide's media action, so a
 * background put up either way is the same background. Fitted as the dock's
 * Fit menu says, and Scale to Fill when it says nothing.
 */
export const assetBackground = (asset: Pick<MediaAsset, 'id' | 'kind' | 'file' | 'fit' | 'crop'>): Background => ({
  type: asset.kind === 'video' ? 'video' : 'image',
  value: assetSrc(asset),
  assetId: asset.id,
  ...assetFit(asset, 'cover'),
  loop: true,
  autoplay: true,
  muted: true
})

/** False for a picture the app keeps for an item's slides; see MediaAsset.internal. */
export const isBrowsable = (asset: Pick<MediaAsset, 'internal'>): boolean => asset.internal !== true

/** The media a person can see in the dock, the media window and every picker. */
export const browsableMedia = <T extends Pick<MediaAsset, 'internal'>>(assets: readonly T[]): T[] =>
  assets.filter(isBrowsable)
