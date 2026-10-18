/**
 * The countdown, for the editor's slides that draw one.
 *
 * Read by the slide that shows it rather than by the editor around it, so a
 * running timer redraws the timer slides, on the canvas and in the rail, and
 * leaves every other thumbnail, the inspector and the layer list alone. It
 * used to be read at the top of the editor, which drew the whole of it again
 * once a second for as long as a countdown ran: most of a service.
 */
import React from 'react'
import type { Slide } from '@shared/types'
import { SlideView, SlideViewAuto, type SlideViewProps } from '@/components/slide/SlideView'
import { useStore } from '@/store'

/** True when a slide draws the countdown, the one thing on it that changes by itself. */
export const drawsTimer = (slide: Slide | null | undefined): boolean =>
  Boolean(slide?.layers.some((l) => l.kind === 'timer'))

export interface SlideClock {
  timerSeconds: number
  timerActive: boolean
  /** The session running now, as the screens show it. */
  timerLabel?: string
}

/** The countdown as the screens show it, for a slide that draws one; a slide without one reads nothing that changes. */
export function useSlideClock(slide: Slide | null | undefined): SlideClock {
  const on = drawsTimer(slide)
  const timerSeconds = useStore((st) => (on ? (st.timer?.remaining ?? 0) : 0))
  const timerActive = useStore((st) => (on ? (st.timer?.running ?? false) : false))
  const timerLabel = useStore((st) => (on ? (st.timer?.currentSessionName ?? undefined) : undefined))
  return { timerSeconds, timerActive, timerLabel }
}

type Unclocked<P> = Omit<P, 'timerSeconds' | 'timerLabel' | 'timerActive'>

/** SlideView with the countdown read for it. */
export const ClockedSlideView: React.FC<Unclocked<SlideViewProps>> = (props) => {
  const clock = useSlideClock(props.slide)
  return <SlideView {...props} {...clock} />
}

/** SlideViewAuto with the countdown read for it. */
export const ClockedSlideViewAuto: React.FC<Unclocked<Omit<SlideViewProps, 'width'>>> = (props) => {
  const clock = useSlideClock(props.slide)
  return <SlideViewAuto {...props} {...clock} />
}
