/**
 * A slide kept on a screen after it is taken down, while its layers play
 * their exits (shared/motion.ts): a lower third cleared slides away rather
 * than vanishing, and a verse that replaces a lyric does not cut it off.
 *
 * Only the layers with an exit are drawn as it goes; the rest went with the
 * clear, as they always have. Whatever comes up next is up at once over it:
 * an exit never holds the next thing back.
 */
import { useEffect, useState } from 'react'
import type { Slide } from '@shared/types'
import { anyExit, exitSpan } from '@shared/motion'
import { shownLayers } from '@shared/visibility'

export interface LeavingSlide {
  slide: Slide
  /** When it went up, for its scrolling text. */
  at: number | undefined
  /** Names this going, so a second clear of the same slide plays again. */
  key: string
}

/**
 * `slide` is the slide on the screen now, or null when there is none (a
 * clear, or a verse, note or message in its place); `key` names it. Returns
 * the last one while it goes.
 */
export function useLeavingSlide(slide: Slide | null, key: string, at: number | undefined, enabled: boolean): LeavingSlide | null {
  const [held, setHeld] = useState<{ slide: Slide; key: string; at: number | undefined } | null>(null)
  const [leaving, setLeaving] = useState<(LeavingSlide & { ms: number }) | null>(null)

  /*
   * Worked out while rendering rather than in an effect, so the frame the
   * slide comes down in already has it going: in an effect it was missing
   * for a frame and then came back, a blink before every exit.
   */
  if (slide ? held?.slide !== slide || held.key !== key : held !== null) {
    if (!slide && held && enabled) {
      const layers = shownLayers(held.slide.layers).filter((l) => l.visible !== false)
      if (anyExit(layers)) setLeaving({ slide: held.slide, at: held.at, key: `${held.key}@${Date.now()}`, ms: exitSpan(layers) })
    }
    setHeld(slide ? { slide, key, at } : null)
  }

  useEffect(() => {
    if (!leaving) return
    const id = window.setTimeout(() => setLeaving((cur) => (cur === leaving ? null : cur)), leaving.ms + 60)
    return () => window.clearTimeout(id)
  }, [leaving])

  return leaving
}
