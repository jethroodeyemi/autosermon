/**
 * Media files as slides: from a tile's menu in the media dock, or dropped on
 * the deck.
 */
import { tr, trn } from '@shared/i18n'
import { useCallback } from 'react'
import type { Id, MediaAsset } from '@shared/types'
import { slideForAsset } from '@/components/media/shared'
import { useToast } from '@/components/ui'
import { useStore } from '@/store'

/**
 * Adds a slide per file, in the order given, at the end of a presentation: the
 * open one, unless another is named. With none open there is nothing to add
 * to, so it says so rather than inventing one behind the operator's back (see
 * DestinationDialog for why that guess is the wrong one).
 *
 * The library is read at the click, not followed: the dock would draw again
 * at every change to it, for a slide it rarely adds.
 */
export function useAddMediaSlides(): (assets: MediaAsset[], to?: Id) => void {
  const { push } = useToast()
  return useCallback(
    (assets, to) => {
      if (assets.length === 0) return
      const { items, activeItemId, ready, addSlides } = useStore.getState()
      const item = items.find((i) => i.id === (to ?? activeItemId))
      if (!item) {
        push('warn', ready ? tr('Open a presentation first.') : tr('The library is still loading. Try again in a moment.'))
        return
      }
      void addSlides(item.id, assets.map(slideForAsset))
      push('success', assets.length === 1 ? tr('“{name}” added as a slide.', { name: assets[0].name }) : trn(assets.length, 'Added {n} slide.', 'Added {n} slides.'))
    },
    [push]
  )
}
