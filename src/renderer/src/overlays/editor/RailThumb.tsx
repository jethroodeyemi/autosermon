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
import type { Slide, SlideCanvas } from '@shared/types'
import { sizeOf } from '@shared/sizes'
import { SlideViewAuto } from '@/components/slide/SlideView'

const frameOf = (slide: Slide, frame?: SlideCanvas): React.CSSProperties => {
  const { width, height } = frame ?? sizeOf(slide)
  return { width: '100%', aspectRatio: `${width} / ${height}` }
}

export const RailThumb: React.FC<{
  slide: Slide
  /** Near the view: drawn; otherwise a frame of its size. */
  near: boolean
  /** What it is drawn on; the slide's own shape when absent. */
  frame?: SlideCanvas
  resolveAsset?: (id: string) => string | undefined
}> = ({ slide, near, frame, resolveAsset }) =>
  near ? (
    <SlideViewAuto transparency still deferFit frame={frame} slide={slide} resolveAsset={resolveAsset} />
  ) : (
    <div style={frameOf(slide, frame)} aria-hidden />
  )
