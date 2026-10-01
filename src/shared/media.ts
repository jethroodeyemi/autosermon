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
import type { MediaAsset } from './types'

/** False for a picture the app keeps for an item's slides; see MediaAsset.internal. */
export const isBrowsable = (asset: Pick<MediaAsset, 'internal'>): boolean => asset.internal !== true

/** The media a person can see in the dock, the media window and every picker. */
export const browsableMedia = <T extends Pick<MediaAsset, 'internal'>>(assets: readonly T[]): T[] =>
  assets.filter(isBrowsable)
