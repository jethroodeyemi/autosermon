/**
 * A rail row's picture of its slide.
 *
 * Drawn the cheap way thumbnails are (SlideView `still`): a video is its
 * poster, a picture its small copy, and nothing plays. Its words are fitted
 * once it is near the view (`deferFit`, inside the rail's data-fit-root).
 * A row far from the view (rail-view.ts) holds a frame of the same size, so
 * the rail scrolls and measures as if it were drawn.
 */
import React from 'react'
import type { Slide } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { ClockedSlideViewAuto } from './clock'

const FRAME: React.CSSProperties = {
  width: '100%',
  aspectRatio: `${CANVAS.width} / ${CANVAS.height}`
}

export const RailThumb: React.FC<{
  slide: Slide
  /** Near the view: drawn; otherwise a frame of its size. */
  near: boolean
  resolveAsset?: (id: string) => string | undefined
}> = ({ slide, near, resolveAsset }) =>
  near ? (
    <ClockedSlideViewAuto transparency still deferFit slide={slide} resolveAsset={resolveAsset} />
  ) : (
    <div style={FRAME} aria-hidden />
  )
