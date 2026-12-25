/**
 * The Animations menu's own preview: the slide drawn small, as the screens
 * draw it, playing its layers' entrances or exits. The menu covers much of
 * the canvas, so a change is played here as it is made.
 */
import React, { useLayoutEffect, useMemo, useState } from 'react'
import type { Slide } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { sizeOf } from '@shared/sizes'
import { ENTRANCE_MS, ENTRANCE_STAGGER_MS } from '@shared/entrance'
import { entrancesOf, exitSpan, stepsSpan } from '@shared/motion'
import { SlideViewAuto } from '@/components/slide/SlideView'
import { SilentMedia } from '@/components/slide/MediaFrame'
import { VideoInputs } from '@/components/slide/LiveInput'
import { useStore } from '@/store'
import s from './editor.module.css'

export type PlayMode = 'in' | 'out'

const tall = (slide: Slide): boolean => {
  const { width, height } = sizeOf(slide)
  return width / height < CANVAS.width / CANVAS.height
}

/** A Play asked for: what it plays, and a count that changes with each one. */
export interface MotionPlay {
  mode: PlayMode
  token: number
}

/** How long a Play lasts: the slowest shown layer's entrance, or its exit. */
export const playSpan = (slide: Slide, mode: PlayMode): number => {
  const shown = slide.layers.filter((l) => l.visible !== false)
  if (mode === 'out') return exitSpan(shown)
  return shown.reduce((most, l, i) => {
    const steps = entrancesOf(l)
    if (steps.length) return Math.max(most, stepsSpan(steps, l))
    return l.entrance && !l.motion ? Math.max(most, ENTRANCE_MS + i * ENTRANCE_STAGGER_MS) : most
  }, 0)
}

/** The class that plays a slide's transition as it comes up, or none for a cut. */
export const transitionClass = (slide: Slide | null | undefined): string | undefined => {
  switch (slide?.transition.kind) {
    case 'fade':
      return s.transFade
    case 'slide':
      return s.transSlide
    case 'zoom':
      return s.transZoom
    default:
      return undefined
  }
}

/**
 * Plays `play` once each time its token changes, then shows the slide at
 * rest. A slide's transition plays with its entrances; a theme's or a prop's
 * editor has none to play (`transitions` false).
 */
export const MotionPreview: React.FC<{
  slide: Slide | null
  play: MotionPlay
  transitions: boolean
  resolveAsset: (id: string) => string | undefined
}> = ({ slide, play, transitions, resolveAsset }) => {
  // Cameras as named boxes: the motion is what is being looked at, and the canvas already has them open.
  const inputList = useStore((st) => st.settings?.inputs?.video)
  const inputs = useMemo(() => ({ inputs: inputList ?? [], live: false }), [inputList])
  const [playing, setPlaying] = useState<PlayMode | null>(null)
  // Before the paint, so the slide at rest does not flash up ahead of its entrances.
  useLayoutEffect(() => {
    if (!play.token || !slide) return
    setPlaying(play.mode)
    const id = window.setTimeout(() => setPlaying(null), playSpan(slide, play.mode) + 250)
    return () => {
      window.clearTimeout(id)
      setPlaying(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play.token])

  return (
    <div className={s.motionPreview} data-motion-preview={playing ?? 'rest'} aria-hidden>
      {slide && (
        <div
          key={play.token}
          className={playing === 'in' && transitions ? transitionClass(slide) : undefined}
          style={{ '--trans-ms': `${slide.transition.duration}ms` } as React.CSSProperties}
        >
          <SilentMedia.Provider value>
            <VideoInputs.Provider value={inputs}>
              <SlideViewAuto
                transparency
                allLayers
                // A tall page is shown whole in a wide frame, not at three times its height.
                frame={tall(slide) ? CANVAS : undefined}
                slide={slide}
                resolveAsset={resolveAsset}
                entrances={playing === 'in'}
                leaving={playing === 'out' ? {} : undefined}
              />
            </VideoInputs.Provider>
          </SilentMedia.Provider>
        </div>
      )}
    </div>
  )
}
