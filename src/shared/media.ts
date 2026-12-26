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
import { tr } from './i18n'
import type { Background, MediaAsset, MediaUse } from './types'
import { assetFit } from './media-fit'

/** Where a window loads a media file from: the asset:// protocol the main process serves. */
export const assetSrc = (asset: Pick<MediaAsset, 'file'>): string => `asset://media/${encodeURIComponent(asset.file)}`

/**
 * The media id an asset:// address is for, or null for any other address.
 *
 * A file is named for its id (`<id>.<ext>`), and so is a video's playback
 * copy (`playback/<id>-<height>.mp4`, main/services/media-playback.ts): two
 * addresses with the same id are the same picture, at another size.
 */
export const assetIdOf = (url: string): string | null => {
  if (!url.startsWith('asset://media/')) return null
  let last = url.slice(url.lastIndexOf('/') + 1)
  try {
    last = decodeURIComponent(last)
  } catch {
    return null
  }
  last = last.slice(last.lastIndexOf('/') + 1)
  return /^([0-9a-f]{32})(?:[.-]|$)/.exec(last)?.[1] ?? null
}

/**
 * The program media layer an asset becomes when it is sent to the output.
 *
 * One definition for the media dock's click and a slide's media action, so a
 * background put up either way is the same background. Fitted as the dock's
 * Fit menu says, and Scale to Fill when it says nothing. No sound of its own:
 * the program gives a video the sound the media controls were last set to
 * (Settings display.mediaSound), which every clip used to lose.
 */
export const assetBackground = (asset: Pick<MediaAsset, 'id' | 'kind' | 'file' | 'fit' | 'crop'>): Background => ({
  type: asset.kind === 'video' ? 'video' : 'image',
  value: assetSrc(asset),
  assetId: asset.id,
  ...assetFit(asset, 'cover'),
  loop: true,
  autoplay: true
})

const useName = ({ kind, name }: MediaUse): string => {
  switch (kind) {
    case 'presentation':
      return `“${name}”`
    case 'recovery':
      return tr('“{name}” (Recovery)', { name })
    case 'theme':
      return tr('theme “{name}”', { name })
    case 'prop':
      return tr('prop “{name}”', { name })
    case 'message theme':
      return tr('message theme “{name}”', { name })
    case 'macro':
      return tr('macro “{name}”', { name })
    case 'timer':
      return tr('timer “{name}”', { name })
  }
}

/** The first names of a list, in a line, and how many more there are. */
export const namesText = (names: readonly string[], most = 2): string => {
  // Never "and 1 more": there is room to name it.
  const named = names.slice(0, names.length === most + 1 ? names.length : most)
  const more = names.length - named.length
  if (more > 0) return tr('{names} and {count} more', { names: named.join(', '), count: more })
  return named.length > 1 ? tr('{names} and {last}', { names: named.slice(0, -1).join(', '), last: named[named.length - 1]! }) : (named[0] ?? '')
}

/** What uses some media, in a line: “Welcome”, theme “Blue” and 3 more. */
export const usersText = (by: readonly MediaUse[], most = 2): string => namesText(by.map(useName), most)

/** False for a picture the app keeps for an item's slides; see MediaAsset.internal. */
export const isBrowsable = (asset: Pick<MediaAsset, 'internal'>): boolean => asset.internal !== true

/** The media a person can see in the dock, the media window and every picker. */
export const browsableMedia = <T extends Pick<MediaAsset, 'internal'>>(assets: readonly T[]): T[] =>
  assets.filter(isBrowsable)
