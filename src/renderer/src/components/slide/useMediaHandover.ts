/**
 * A screen's media layer as one background gives way to the next: the old
 * one held whole beneath the new until that can be seen. See handover.ts
 * (changeMedia) for why.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react'
import type { Background } from '@shared/types'
import { NO_MEDIA, changeMedia, mediaSeen, type MediaHandover } from './handover'
import { FRAME_WAIT_MS } from './useSlideHandover'

/**
 * What a background on the media layer is drawn from: the same picture or
 * video refitted or dimmed is the same element, so it is restyled in place
 * rather than loaded again.
 */
const mediaKeyOf = (media: Background | null): string =>
  !media || media.type === 'none' ? '' : `${media.type}|${media.assetId ?? media.value}`

/** `media` is what this screen paints on its media layer, or null; `at` and `pausedAt` are its clock. */
export function useMediaHandover(
  media: Background | null,
  at: number | undefined,
  pausedAt: number | undefined
): MediaHandover & { ready: (key: string) => void } {
  const held = useRef<MediaHandover>(NO_MEDIA)
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const key = mediaKeyOf(media)
  const up = held.current.up
  if (!media || !key) held.current = NO_MEDIA
  else if (!up || up.key !== key || up.media !== media || up.at !== at || up.pausedAt !== pausedAt) {
    held.current = changeMedia(held.current, { key, media, at, pausedAt })
  }

  // Says the background named (its key) can be seen.
  const ready = useCallback((name: string): void => {
    const next = mediaSeen(held.current, name)
    if (next === held.current) return
    held.current = next
    rerender()
  }, [])

  const { waiting } = held.current
  const waitingFor = waiting ? held.current.up?.key : undefined
  useEffect(() => {
    if (!waitingFor) return
    // A file that will not open, or takes too long, is not waited for forever.
    const giveUp = window.setTimeout(() => ready(waitingFor), FRAME_WAIT_MS)
    return () => window.clearTimeout(giveUp)
  }, [waitingFor, ready])

  return { ...held.current, ready }
}
