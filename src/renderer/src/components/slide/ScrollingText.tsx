/**
 * A text box whose words travel through it: a ticker, a crawl, a credit roll.
 *
 * The movement is a CSS transform animation, so the compositor runs it and no
 * JavaScript touches a frame. Its clock is the moment the slide or prop went
 * up, not the moment this component mounted: the animation is started with a
 * negative delay equal to the time already gone, which puts a screen that
 * opened late, a tile in the multiview and the operator's preview all on the
 * same frame — and means a re-render, a new slide beneath a prop or a blackout
 * lifting cannot send the ticker back to its start.
 *
 * The one thing that restarts it is its geometry changing: a different box,
 * different words, a different speed. The animation is then rebuilt from the
 * same clock, so it lands where the text would have been anyway.
 */
import React, { useLayoutEffect, useRef, useState } from 'react'
import type { TextLayer, TextScroll } from '@shared/types'
import { textLanguage } from '@shared/typesetting'
import { featherMask, scrollAxis, scrollPlan, scrollTimings, type ScrollAxis, type ScrollPlan } from '@shared/props'
import { slideTextCss } from './textCss'

export interface ScrollingTextProps {
  layer: TextLayer
  scroll: TextScroll
  /** Canvas unit -> rendered pixel. */
  scale: number
  /** The words, already made into one line for sideways text (see scrollingText), and as they are drawn. */
  words: string
  body: React.ReactNode
  /** The size words with none of their own start at, in the slide's units. */
  autoSize: number
  /**
   * When the text went up, in wall-clock ms. With it the text moves; without
   * it — a thumbnail, the editor — it stands where it first comes into view.
   */
  clock?: number
}

/** Up to three decimals: enough that a loop closes on the same sub-pixel it opened on. */
const px = (n: number): string => `${Number(n.toFixed(3))}px`

const move = (axis: ScrollAxis, v: number): string =>
  axis === 'x' ? `translate3d(${px(v)},0,0)` : `translate3d(0,${px(v)},0)`

/** A keyframes name that is its own content, so identical paths share one rule. */
const frames = (axis: ScrollAxis, from: number, to: number): { name: string; css: string } => {
  const name = `asScroll${axis}_${from.toFixed(2)}_${to.toFixed(2)}`.replace(/-/g, 'm').replace(/\./g, 'p')
  return { name, css: `@keyframes ${name}{from{transform:${move(axis, from)}}to{transform:${move(axis, to)}}}` }
}

/** A sideways ticker with no size of its own fills its box's height with one line. */
const ownSize = (layer: TextLayer, axis: ScrollAxis, autoSize: number): number =>
  axis === 'x' ? Math.max(8, ((layer.rect.h - 2 * layer.style.padding) / Math.max(0.5, layer.style.lineHeight)) * 0.9) : autoSize

const V_ALIGN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const

export const ScrollingText: React.FC<ScrollingTextProps> = ({ layer, scroll, scale, autoSize, words, body, clock }) => {
  const axis = scrollAxis(scroll.direction)
  const st = layer.style
  const pad = st.padding * scale
  const fontSize = (st.fontSize ?? ownSize(layer, axis, autoSize)) * scale
  const gapPx = Math.max(0, scroll.gap) * scale

  /*
   * One copy's length, measured off-stage.
   *
   * A ResizeObserver rather than one measurement, because the font often
   * lands after the first paint and changes it. Its content box is layout
   * size, unaffected by the layer's rotation.
   */
  const measureRef = useRef<HTMLDivElement>(null)
  const [contentPx, setContentPx] = useState(0)
  useLayoutEffect(() => {
    const el = measureRef.current
    if (!el) return
    const take = (v: number): void => setContentPx((prev) => (Math.abs(prev - v) < 0.01 ? prev : v))
    take(axis === 'x' ? el.offsetWidth : el.offsetHeight)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) take(axis === 'x' ? entry.contentRect.width : entry.contentRect.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [axis])

  const plan: ScrollPlan | null =
    contentPx > 0
      ? scrollPlan(scroll, { box: axis === 'x' ? layer.rect.w : layer.rect.h, content: contentPx / scale })
      : null
  const copies = plan?.copies ?? 1
  const mask = featherMask(scroll)
  const reverse = scroll.direction === 'right' || scroll.direction === 'down'

  const track: React.CSSProperties =
    axis === 'x'
      ? {
          position: 'absolute',
          top: pad,
          bottom: pad,
          [reverse ? 'right' : 'left']: 0,
          display: 'flex',
          flexDirection: reverse ? 'row-reverse' : 'row',
          alignItems: V_ALIGN[st.verticalAlign] ?? 'center',
          gap: gapPx,
          willChange: clock !== undefined ? 'transform' : undefined
        }
      : {
          position: 'absolute',
          left: pad,
          right: pad,
          [reverse ? 'bottom' : 'top']: 0,
          display: 'flex',
          flexDirection: reverse ? 'column-reverse' : 'column',
          gap: gapPx,
          willChange: clock !== undefined ? 'transform' : undefined
        }

  /*
   * Every copy exactly one measured length long, so a loop of one copy and
   * one gap is exactly the distance between two copies and the seam cannot
   * show, whatever sub-pixel the text itself came out at.
   */
  const copyStyle: React.CSSProperties =
    axis === 'x'
      ? { flex: 'none', width: contentPx || undefined, whiteSpace: 'pre' }
      : { flex: 'none', height: contentPx || undefined, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', textAlign: st.align }

  const list = Array.from({ length: copies }, (_, i) => (
    <div key={i} data-scroll-copy={i} style={copyStyle}>
      {body}
    </div>
  ))

  return (
    <div
      data-scroll={scroll.direction}
      lang={textLanguage(words)}
      style={{
        ...slideTextCss(st, scale, words),
        padding: 0,
        width: '100%',
        height: '100%',
        position: 'relative',
        overflow: 'hidden',
        fontSize
      }}
    >
      {/* Off-stage: one copy, laid out the way a copy on the track is. */}
      <div
        ref={measureRef}
        aria-hidden
        style={
          axis === 'x'
            ? { position: 'absolute', left: 0, top: 0, width: 'max-content', whiteSpace: 'pre', visibility: 'hidden' }
            : {
                position: 'absolute',
                left: pad,
                right: pad,
                top: 0,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                textAlign: st.align,
                visibility: 'hidden'
              }
        }
      >
        {body}
      </div>

      {/* The feathered window the words travel through: the whole box along the way they move. */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          overflow: 'hidden',
          WebkitMaskImage: mask,
          maskImage: mask
        }}
      >
        {plan && clock !== undefined ? (
          <ScrollMotion
            key={`${clock}|${JSON.stringify(plan)}|${scale}`}
            plan={plan}
            clock={clock}
            scale={scale}
            track={track}
          >
            {list}
          </ScrollMotion>
        ) : (
          <div data-scroll-track="" style={track}>
            {list}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * The moving part, keyed on the path it plays.
 *
 * The timings are worked out once, when it mounts, from the clock: a
 * re-render hands React the same style string and the running animation is
 * left alone.
 */
const ScrollMotion: React.FC<{
  plan: ScrollPlan
  clock: number
  scale: number
  track: React.CSSProperties
  children: React.ReactNode
}> = ({ plan, clock, scale, track, children }) => {
  const [timing] = useState(() => scrollTimings(plan, (Date.now() - clock) / 1000))
  const loop = frames(plan.axis, plan.loop.from * scale, plan.loop.to * scale)
  const entrance = plan.entrance ? frames(plan.axis, plan.entrance.from * scale, plan.entrance.to * scale) : null
  const seconds = (n: number): string => `${Number(n.toFixed(4))}s`

  return (
    <>
      <style>{`${loop.css}${entrance ? entrance.css : ''}`}</style>
      <div
        data-scroll-entrance=""
        style={{
          position: 'absolute',
          inset: 0,
          animation:
            entrance && timing.entrance
              ? `${entrance.name} ${seconds(timing.entrance.seconds)} linear ${seconds(timing.entrance.delay)} 1 both`
              : undefined
        }}
      >
        <div
          data-scroll-track=""
          style={{
            ...track,
            animation: `${loop.name} ${seconds(timing.loop.seconds)} linear ${seconds(timing.loop.delay)} infinite both`
          }}
        >
          {children}
        </div>
      </div>
    </>
  )
}
