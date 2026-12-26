/**
 * The one true slide renderer.
 *
 * Thumbnails, the editor canvas, the program preview and the audience output all
 * render through this component, so what an operator sees in the grid is exactly
 * what the congregation gets. Everything is laid out in the slide's own units
 * (1920x1080 unless it has a size of its own, shared/sizes.ts) and scaled with a
 * CSS transform, which keeps text metrics identical at every size — the reason a
 * 240px thumbnail and a 4K projector agree.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Autofit, Background, Layer, LayerShadow, LookMove, MotionPieces, MotionStep, QrLayer, Rect, Slide, SlideBoxFit, SlideCanvas, TextLayer, TimerLayer } from '@shared/types'
import { shownLayers } from '@shared/visibility'
import { autoFontSize, placePage, sizeOf, type PagePlace } from '@shared/sizes'
import { ENTRANCE_EASING, ENTRANCE_MS, ENTRANCE_RISE, ENTRANCE_STAGGER_MS, ENTRANCE_ZOOM_FROM } from '@shared/entrance'
import { textLanguage } from '@shared/typesetting'
import { activeScroll, scrollingText } from '@shared/props'
import {
  fieldValue,
  fillMessage,
  formatClock,
  formatTimer,
  liveTokenWidth,
  messageParts,
  type LiveToken
} from '@shared/messages'
import { clockShape, faceLoadsFor, fitFontSize, sameFitInputs } from '@/lib/fit'
import { hms, timerDisplay } from '@/lib/format'
import { nameAbove, useAppTimerNamed, useShownTimer, useTimerWords } from '@/lib/timers'
import { secondsAlone } from '@shared/timers'
import { everySecond } from '@/lib/wallClock'
import { backgroundSizeOf, layeredFit } from '@shared/media-fit'
import { htmlLayerShadowMarkup } from '@shared/html-layer'
import { isGradientFill, isPolygonShape, polygonClip, polygonPoints } from '@shared/shape-geometry'
import {
  FLOAT_TRAVEL,
  WORDS_FADE_MS,
  SHINE_MASK,
  TICK_ANIMATION,
  type MotionBox,
  clipsToBox,
  easeCss,
  entrancesOf,
  exitsOf,
  lookMoveOf,
  loopAnimation,
  motionAnimation,
  motionBoxes,
  motionDepth,
  motionKeyframes,
  originOf,
  pieceCount,
  pieceRanks,
  pieceSteps,
  piecesOf,
  shines,
  splitPieces,
  staggerOf,
  stepVars,
  stepsSpan
} from '@shared/motion'
import { qrDrawing } from '@shared/qr'
import { slideTextCss } from './textCss'
import { ScrollingText } from './ScrollingText'
import { MediaFrame, whenSeen } from './MediaFrame'
import { LiveInput } from './LiveInput'
import { backgroundKey } from './handover'
import { drawnPx, stillBackground, stillPicture, stillVideo, useStills, type Stills } from './posters'
import type { SlideHandover } from './useSlideHandover'
import { useWordTurns } from './useWordTurns'

/** The motion keyframes, in this window's style sheet once (shared/motion.ts): the browser display's are the same text. */
let motionSheetAdded = false
const motionSheet = (): void => {
  if (motionSheetAdded || typeof document === 'undefined' || typeof document.createElement !== 'function' || !document.head) return
  motionSheetAdded = true
  if (typeof document.querySelector === 'function' && document.querySelector('style[data-motion-keyframes]')) return
  const el = document.createElement('style')
  el.setAttribute('data-motion-keyframes', '')
  el.textContent = motionKeyframes()
  document.head.appendChild(el)
}

/** No steps: a layer standing still. */
const NO_STEPS: MotionStep[] = []

const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h

/** Where a layer drawn in a slide box was, for the look-change move: nowhere of its own. */
const IN_BOX: Rect = { x: NaN, y: NaN, w: NaN, h: NaN }

/**
 * A layer in a slide box cut to the box: the box, rounded, in the layer's own
 * terms (px from its edges, `left`, `top`, `w`, `h` being where it is drawn),
 * so whatever moves in it moves behind the box's edges.
 */
const boxClip = (box: SlideBoxFit, left: number, top: number, w: number, h: number, scale: number): string => {
  const x = box.rect.x * scale
  const y = box.rect.y * scale
  const px = (n: number): string => `${Math.round(n * 100) / 100}px`
  return `inset(${px(y - top)} ${px(left + w - (x + box.rect.w * scale))} ${px(top + h - (y + box.rect.h * scale))} ${px(x - left)} round ${px(box.radius * scale)})`
}

/** Names a layer's move to a new look's place, so a second change of look can take it on from where it is. */
const LOOK_MOVE_ID = 'look-move'

/**
 * A layer moved from `was` to `now` (px on the screen), at the pace of the
 * look it moves to. A box goes there by its size and
 * place, so a camera or a picture keeps its fit all the way (a camera is
 * cropped afresh as its box changes shape); words keep their new lines and
 * are scaled from the old box's size, so they never spill out of it on the
 * way. A move already under way is taken on from where the layer is, never
 * from where it was going.
 */
const morph = (box: HTMLElement, was: Rect, now: Rect, words: boolean, move: LookMove): void => {
  if (typeof box.animate !== 'function') return
  const running = typeof box.getAnimations === 'function' ? box.getAnimations().filter((a) => a.id === LOOK_MOVE_ID) : []
  let from = was
  if (running.length > 0) {
    const parent = box.offsetParent as HTMLElement | null
    const r = box.getBoundingClientRect()
    const o = parent?.getBoundingClientRect()
    if (o) from = { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }
    for (const a of running) a.cancel()
  }
  const timing: KeyframeAnimationOptions = { duration: Math.max(1, move.duration), easing: easeCss(move.ease, move.curve), id: LOOK_MOVE_ID }
  if (!words) {
    const px = (r: Rect): Keyframe => ({ left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` })
    box.animate([px(from), px(now)], timing)
    return
  }
  const k = Math.min(from.w / Math.max(1, now.w), from.h / Math.max(1, now.h))
  const dx = from.x + from.w / 2 - (now.x + now.w / 2)
  const dy = from.y + from.h / 2 - (now.y + now.h / 2)
  box.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${k})`, transformOrigin: 'center' },
      { transform: 'none', transformOrigin: 'center' }
    ],
    timing
  )
}

/** A text box's words moving in pieces: the steps that move them, in what pieces, whether it is the exit, and the slide's scale. */
interface PieceMotion {
  steps: MotionStep[]
  pieces: Exclude<MotionPieces, 'box'>
  out: boolean
  scale: number
}

/** The highlighted stretches of a box's words, as [start, end) offsets: the same phrases renderHighlighted colours. */
const highlightRanges = (text: string, highlights: string[] | undefined): Array<[number, number]> => {
  const phrases = (highlights ?? []).filter((h) => typeof h === 'string' && h.trim().length > 1)
  if (phrases.length === 0) return []
  const escaped = phrases
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(escaped.join('|'), 'gi')
  const out: Array<[number, number]> = []
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].length === 0) {
      re.lastIndex++
      continue
    }
    out.push([m.index, m.index + m[0].length])
  }
  return out
}

/**
 * A box's words as pieces that each play the steps, in their places in line
 * (`ranks`, one list a step, by piece from the first of the box) from
 * `first`. Each step is a span of its own around the piece, so a rise and a
 * flicker add up. The gaps between them stay as text, so the words wrap where
 * they would standing still.
 */
function pieceNodes(
  text: string,
  motion: PieceMotion,
  first: number,
  ranks: number[][],
  ranges: Array<[number, number]>,
  color: string
): { nodes: React.ReactNode[]; next: number } {
  let i = first
  const tint = (at: number): string | undefined => (ranges.some(([a, b]) => at >= a && at < b) ? color : undefined)
  const moving = (content: React.ReactNode, at: number, letter: boolean): React.ReactNode => {
    const n = i++
    let node = content
    for (let k = motion.steps.length - 1; k >= 0; k--) {
      const step = motion.steps[k]
      const extra = staggerOf(step, motion.pieces) * (ranks[k]?.[n] ?? n)
      node = (
        <span
          data-motion-piece=""
          style={
            {
              display: 'inline-block',
              whiteSpace: letter ? 'pre' : undefined,
              animation: motionAnimation(step, motion.out, extra),
              transformOrigin: originOf(step),
              color: k === 0 ? tint(at) : undefined,
              ...stepVars(step, motion.scale)
            } as React.CSSProperties
          }
        >
          {node}
        </span>
      )
    }
    return node
  }
  const nodes = splitPieces(text, motion.pieces).map((p, k) => {
    if (p.kind === 'gap') return <React.Fragment key={k}>{p.text}</React.Fragment>
    if (p.letters)
      return (
        <span key={k} style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
          {p.letters.map((l, j) => (
            <React.Fragment key={j}>{moving(l.text, l.at, true)}</React.Fragment>
          ))}
        </span>
      )
    return <React.Fragment key={k}>{moving(p.text, p.at, false)}</React.Fragment>
  })
  return { nodes, next: i }
}

/** A message's words, going into one text box of its theme. */
export interface MessageFill {
  /** The text box they replace; null is the first. */
  layerId: string | null
  /** The words with their fill-ins still in them. */
  text: string
  values: Record<string, string>
}

export interface SlideViewProps {
  slide: Slide
  /** Rendered width in CSS px; height follows the slide's shape, or the frame's. */
  width: number
  /**
   * The screen it is drawn on: the slide is set whole in the middle of it, and
   * nothing of it is drawn past its own edges. Absent, it is drawn at its own shape.
   */
  frame?: SlideCanvas
  /**
   * What the Session timer reads until the timers have been heard from
   * (lib/timers.ts): every timer on a slide turns by itself after that.
   */
  timerSeconds?: number
  timerLabel?: string
  timerActive?: boolean
  /** Resolves a media asset id to a loadable URL. */
  resolveAsset?: (id: string) => string | undefined
  /**
   * Shows a slide with no fill over a checkerboard, so it does not pass for a
   * black one. For thumbnails and previews only: on the program and the
   * outputs the media layer has to show through.
   */
  transparency?: boolean
  /**
   * A thumbnail: videos never play, and are drawn from their poster frame,
   * and pictures drawn small from their thumbnail (posters.ts), the ones the
   * media bin shows. A grid of playing videos is a grid of decoders, and
   * nobody reads a thumbnail by watching it move. A file with no poster holds
   * its first frame, or is drawn itself.
   */
  still?: boolean
  /**
   * Layers come in with their entrances as the slide appears (shared/entrance.ts).
   * The screens' own drawing only: the editor, thumbnails and previews show
   * every layer where it rests.
   */
  entrances?: boolean
  /**
   * Text is fitted, and a still's pictures and videos drawn, only once the
   * slide comes near the visible part of the list it scrolls in (the list's
   * data-fit-root). For long thumbnail lists: a deck of three hundred slides
   * was fitted, box by box, and read every picture, before the first of them
   * could be seen.
   */
  deferFit?: boolean
  /**
   * When this went up, in wall-clock ms: scrolling text moves, in step with
   * every other screen. Absent (thumbnails, the editor) it stands still.
   */
  clock?: number
  /** A message's words, filled into its theme. */
  message?: MessageFill
  /** Editor affordances. */
  selectedLayerId?: string | null
  onSelectLayer?: (id: string) => void
  onLayerPointerDown?: (id: string, e: React.PointerEvent) => void
  showSafeArea?: boolean
  /** Interactive editing of the text layer under the caret. */
  editingLayerId?: string | null
  onEditText?: (id: string, text: string) => void
  className?: string
  style?: React.CSSProperties
  /**
   * The screens' slide changes (handover.ts, useSlideHandover): each layer is
   * drawn as the element it carries on as, and the last slide's layers and
   * background, going, beneath this one's as the elements they were. Every
   * layer and background keeps one shape of element whether it is fading or
   * not: one rebuilt as its fade ended started its video again, opened its
   * camera again, and showed black until the first frame. `fadeIn` and
   * `fadeOut` are the animations they come and go with.
   */
  handover?: { state: SlideHandover; fadeIn: string; fadeOut: string }
  /**
   * Names the look the slide is drawn in (its theme). A layer that stays up as
   * the look changes moves to its new place; one moved by an edit of the slide
   * or its theme is drawn there at once.
   */
  look?: string
  /** How the layers it shares with the last look move to their places in this one (Theme.move); absent, the usual. */
  move?: LookMove | null
  /**
   * The slide is going: each layer plays its exit (shared/motion.ts), and one
   * with none goes with `fade`, or at once without one. The screens keep it
   * drawn until the slowest exit is over.
   */
  leaving?: { fade?: string }
  /**
   * The animation a layer with no entrance of its own comes in with, as its
   * slide appears: a prop whose other layers move by themselves fades these
   * in at the props' fade rather than fading as a whole.
   */
  arriving?: string
  /**
   * Every layer, whatever its Visibility conditions say: the editor's canvas,
   * where a layer that would be hidden on the screens still has to be seen to
   * be edited. Elsewhere a layer shows only while its conditions hold.
   */
  allLayers?: boolean
}

export const bgStyle = (bg: Background, resolveAsset?: (id: string) => string | undefined): React.CSSProperties => {
  /*
   * Nothing at all, so the program's media layer shows through.
   *
   * Two spellings reach here and mean the same thing: a theme writes
   * `type: 'none'`, and a slide has written `solid / transparent` since long
   * before the media layer existed. Honouring only one of them would make the
   * same intent render differently depending on where it was set.
   */
  if (bg.type === 'none' || bg.value === 'transparent') return {}
  if (bg.type === 'solid') return { background: bg.value }
  if (bg.type === 'gradient') return { background: bg.value }
  if (bg.type === 'image') {
    const url = bg.assetId ? resolveAsset?.(bg.assetId) : bg.value
    // Scale + Blur and Custom Fit are elements of their own (see backgroundMedia); black shows past a custom one.
    if (layeredFit(bg.fit)) return { background: '#000' }
    // "fill" is not a background-size; stretched is 100% 100%, and it used to fall back to the image's own size.
    return url
      ? {
          backgroundImage: `url("${url}")`,
          backgroundSize: backgroundSizeOf(bg.fit),
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat'
        }
      : { background: '#000' }
  }
  return { background: '#000' }
}

/**
 * The media a background paints as an element of its own rather than as CSS:
 * a video always, and a picture in Scale + Blur or Custom Fit. Null for
 * everything bgStyle paints by itself.
 */
export const backgroundMedia = (
  bg: Background,
  resolveAsset?: (id: string) => string | undefined
): { kind: 'image' | 'video'; url: string } | null => {
  if (bg.type === 'video') {
    const url = bg.assetId ? resolveAsset?.(bg.assetId) : bg.value
    return url ? { kind: 'video', url } : null
  }
  if (bg.type === 'image' && layeredFit(bg.fit) && bg.value !== 'transparent') {
    const url = bg.assetId ? resolveAsset?.(bg.assetId) : bg.value
    return url ? { kind: 'image', url } : null
  }
  return null
}

/** The time of day, kept current by itself so nothing else re-renders each minute; it turns as the minute does (everySecond). */
const ClockValue: React.FC<{ reserve: boolean }> = ({ reserve }) => {
  const [value, setValue] = useState(() => formatClock(new Date()))
  useEffect(() => everySecond(() => setValue(formatClock(new Date()))), [])
  return <LiveValue token="clock" value={value} reserve={reserve} />
}

/**
 * A value that changes while it is up. In scrolling text it keeps a fixed
 * width (see liveTokenWidth), so the loop's length does not change every
 * time the timer ticks.
 */
const LiveValue: React.FC<{ token: LiveToken; value: string; reserve: boolean }> = ({ token, value, reserve }) => (
  <span
    data-token={token}
    style={
      reserve
        ? {
            display: 'inline-block',
            minWidth: `${liveTokenWidth(token, value)}ch`,
            textAlign: 'center',
            fontVariantNumeric: 'tabular-nums'
          }
        : { fontVariantNumeric: 'tabular-nums' }
    }
  >
    {value}
  </span>
)

/** The Session timer in a message ({Timer}); blank once it has gone. */
const SessionTimerValue: React.FC<{ before: number; reserve: boolean }> = ({ before, reserve }) => {
  const timer = useShownTimer(null)
  return timer === undefined ? null : <LiveValue token="timer" value={formatTimer(timer?.seconds ?? before)} reserve={reserve} />
}

/** A timer a message names ({Timer: Welcome}); blank once it has gone. */
const NamedTimerValue: React.FC<{ name: string; reserve: boolean }> = ({ name, reserve }) => {
  const timer = useAppTimerNamed(name)
  return timer ? <LiveValue token="timer" value={formatTimer(timer.seconds)} reserve={reserve} /> : null
}

/** A message's words with every fill-in filled: typed values as they are, the timer and clock live. */
const MessageBody: React.FC<{
  text: string
  values: Record<string, string>
  timerSeconds: number
  reserve: boolean
}> = ({ text, values, timerSeconds, reserve }) => (
  <>
    {messageParts(text).map((part, i) =>
      part.kind === 'text' ? (
        <React.Fragment key={i}>{part.text}</React.Fragment>
      ) : part.kind === 'field' ? (
        <React.Fragment key={i}>{fieldValue(values, part.name)}</React.Fragment>
      ) : part.timer ? (
        <NamedTimerValue key={i} name={part.timer} reserve={reserve} />
      ) : part.token === 'timer' ? (
        <SessionTimerValue key={i} before={timerSeconds} reserve={reserve} />
      ) : (
        <ClockValue key={i} reserve={reserve} />
      )
    )}
  </>
)

/**
 * Splits text so highlight phrases can be painted in the accent colour without
 * disturbing the surrounding run. Falls back to the plain string when nothing
 * matches, which is the common case.
 */
function renderHighlighted(text: string, highlights: string[] | undefined, color: string): React.ReactNode {
  // A slide sent from elsewhere (the LAN API, an older file) may carry no list at all.
  const phrases = (highlights ?? []).filter((h) => typeof h === 'string' && h.trim().length > 1)
  if (phrases.length === 0) return text

  const escaped = phrases
    .slice()
    .sort((a, b) => b.length - a.length)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(re)
  return parts.map((part, i) =>
    phrases.some((p) => p.toLowerCase() === part.toLowerCase()) ? (
      <span key={i} style={{ color }}>
        {part}
      </span>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  )
}

/** How far ahead of the visible part of a list a deferred box is fitted, in CSS pixels. */
const FIT_AHEAD_PX = 400

/**
 * A box's content size as layout has it — what ResizeObserver reports as
 * `contentRect` — or null when it has none (not rendered).
 */
const contentSize = (el: HTMLElement): { w: number; h: number } | null => {
  const css = getComputedStyle(el)
  const px = (v: string): number => {
    const n = parseFloat(v)
    return Number.isFinite(n) ? n : 0
  }
  let w = parseFloat(css.width)
  let h = parseFloat(css.height)
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null
  if (css.boxSizing === 'border-box') {
    w -= px(css.paddingLeft) + px(css.paddingRight) + px(css.borderLeftWidth) + px(css.borderRightWidth)
    h -= px(css.paddingTop) + px(css.paddingBottom) + px(css.borderTopWidth) + px(css.borderBottomWidth)
  }
  return { w, h }
}

/**
 * Whether a box in a long list is near the visible part of it yet, for one
 * that waits (`wait`): within FIT_AHEAD_PX of the view, and from then on.
 * One already in view is near before its first paint. The list marks itself
 * with data-fit-root; without one there is nothing to wait for. Where it is
 * is read from the thumbnail's frame (data-fit-cell) when it has one, and
 * watched there.
 */
function useNearView(ref: React.RefObject<HTMLElement>, wait: boolean): boolean {
  const [near, setNear] = useState(!wait)
  useLayoutEffect(() => {
    if (near) return
    const outer = ref.current
    if (!outer) return
    const root = outer.closest<HTMLElement>('[data-fit-root]')
    if (!root || typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return
    }
    const cell = outer.closest<HTMLElement>('[data-fit-cell]') ?? outer
    const view = root.getBoundingClientRect()
    const box = cell.getBoundingClientRect()
    if (
      box.bottom >= view.top - FIT_AHEAD_PX &&
      box.top <= view.bottom + FIT_AHEAD_PX &&
      box.right >= view.left - FIT_AHEAD_PX &&
      box.left <= view.right + FIT_AHEAD_PX
    ) {
      setNear(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        setNear(true)
      },
      { root, rootMargin: `${FIT_AHEAD_PX}px` }
    )
    io.observe(cell)
    return () => io.disconnect()
  }, [near, ref])
  return near
}

/**
 * The size text is painted at, once autofit has had its say.
 *
 * Fits by font size, not by transform. A transform is paint-only: the layout
 * box keeps its unscaled size, so CSS alignment goes on positioning the box it
 * measured rather than the glyphs the congregation sees, and the text lands
 * outside its region — which is exactly how scripture came to be clipped on
 * the projector. Changing the size reflows, so what is measured is what is
 * painted.
 *
 * The three modes are the three the inspector offers: `off` paints the
 * authored size, `shrink` only comes down, `both` also goes up to fill the box.
 */
function useAutofit(
  outerRef: React.RefObject<HTMLDivElement>,
  innerRef: React.RefObject<HTMLDivElement>,
  base: number,
  mode: Autofit,
  deps: unknown[],
  family: string,
  /** `defer`: fitted once near the view. `digits`: a clock, fitted for its length rather than each second (fitFontSize). */
  { defer = false, digits = false }: { defer?: boolean; digits?: boolean } = {}
): number {
  const [size, setSize] = useState(base)

  /*
   * Re-fit whenever the box changes size, not only when the slide changes.
   *
   * The fitted size is only correct for the box it was measured in. A window
   * resize, a panel drag, or simply the first layout pass arriving after the
   * effect all leave a stale size behind — and the editor canvas, which is
   * sized by its container rather than by any prop, had no other way to know.
   */
  const [resizes, setResizes] = useState(0)
  /**
   * The content size the last fit was measured in. ResizeObserver reports
   * every box once as it starts watching, at the size it already had, and
   * that refitted every text box a second time — on a deck of three hundred
   * slides, the second half of opening it. A size the fit has already seen
   * is not a resize; any other still refits, the editor canvas's included.
   */
  const fittedAt = useRef<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const outer = outerRef.current
    if (!outer || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.contentRect
      const at = fittedAt.current
      if (box && at && Math.abs(box.width - at.w) < 0.01 && Math.abs(box.height - at.h) < 0.01) return
      /*
       * A box with no size has nothing to fit (fitFontSize leaves it at its
       * base) and shows nothing. Every box of a kept page is at no size while
       * another page shows (App.tsx Freeze), and some of their observers are
       * still watching as it goes: each asked for a fit, and after a media
       * import three hundred ran at once as Presentation came back, all to
       * the sizes the words already had (18 Oct). The size a box comes back
       * at is reported like any other.
       */
      if (box && box.width === 0 && box.height === 0) return
      setResizes((n) => n + 1)
    })
    ro.observe(outer)
    return () => ro.disconnect()
  }, [outerRef])

  // A thumbnail far down a long deck is fitted when it comes near the view, not as the deck opens.
  const near = useNearView(outerRef, defer)

  /*
   * And when a font arrives. A face is fetched the first time something is
   * set in it, so the first fit of a slide in Anton or Playfair Display is
   * measured in the fallback, whose words are a different length: too wide
   * and the real ones are left small, too narrow and they are cut off.
   * Listening from before the first fit, so a quick load is not missed; and
   * only to the box's own font and the Geist it falls back to, so a grid of
   * slides does not all refit for a font none of them uses.
   */
  useLayoutEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    if (!fonts?.addEventListener) return
    const wanted = new Set([family.toLowerCase(), 'geist'])
    const refit = (e: Event): void => {
      const faces = (e as FontFaceSetLoadEvent).fontfaces ?? []
      if (faces.some((f) => wanted.has(f.family.replace(/["']/g, '').trim().toLowerCase()))) setResizes((n) => n + 1)
    }
    fonts.addEventListener('loadingdone', refit)
    return () => fonts.removeEventListener('loadingdone', refit)
  }, [family])

  /*
   * What the last fit was made for. React runs every layout effect again when
   * a kept, hidden screen is shown, and the words are still fitted from
   * before: on a deck of three hundred slides, refitting each was most of the
   * time it took to go back to Presentation (sameFitInputs). A face that
   * arrived while it was hidden still fits it again (faceLoadsFor), and a box
   * resized meanwhile is fitted when its observer, set up again, reports it.
   */
  const lastFit = useRef<unknown[] | null>(null)
  useLayoutEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer || !inner || !near) return
    const inputs = [...deps, resizes, near, base, mode, mode === 'off' ? 0 : faceLoadsFor(family)]
    if (sameFitInputs(lastFit.current, inputs)) return
    lastFit.current = inputs
    if (mode === 'off') {
      inner.style.fontSize = `${base}px`
      // Painted as authored: no anchor shift left behind by an earlier fit.
      inner.style.top = '0px'
      setSize(base)
      fittedAt.current = contentSize(outer)
      return
    }
    setSize(fitFontSize(outer, inner, base, { grow: mode === 'both', digits }))
    fittedAt.current = contentSize(outer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, resizes, near])
  return size
}

/**
 * A text box: standing still, or scrolling when it is set to.
 *
 * `message` puts a message's words in place of the box's own, which is how a
 * message theme's marked box shows the message.
 */
const TextLayerView: React.FC<{
  layer: TextLayer
  scale: number
  /** The size words with none of their own start at, in the slide's units. */
  autoSize: number
  editing: boolean
  onEditText?: (id: string, text: string) => void
  clock?: number
  message?: { text: string; values: Record<string, string> }
  timerSeconds: number
  deferFit?: boolean
  pieces?: PieceMotion
}> = ({ layer, scale, autoSize, editing, onEditText, clock, message, timerSeconds, deferFit, pieces }) => {
  const scroll = editing ? null : activeScroll(layer)
  if (scroll) {
    const words = scrollingText(message ? message.text : layer.text, scroll)
    const body = message ? (
      <MessageBody text={words} values={message.values} timerSeconds={timerSeconds} reserve />
    ) : (
      renderHighlighted(words, layer.highlights, layer.style.highlightColor)
    )
    return <ScrollingText layer={layer} scroll={scroll} scale={scale} autoSize={autoSize} words={words} body={body} clock={clock} />
  }
  return (
    <StillText
      layer={layer}
      scale={scale}
      autoSize={autoSize}
      editing={editing}
      onEditText={onEditText}
      message={message}
      timerSeconds={timerSeconds}
      deferFit={deferFit}
      pieces={editing || message ? undefined : pieces}
    />
  )
}

const StillText: React.FC<{
  layer: TextLayer
  scale: number
  autoSize: number
  editing: boolean
  onEditText?: (id: string, text: string) => void
  message?: { text: string; values: Record<string, string> }
  timerSeconds: number
  deferFit?: boolean
  /** The words moving in pieces (shared/motion.ts). */
  pieces?: PieceMotion
}> = ({ layer: authored, scale, autoSize, editing, onEditText, message, timerSeconds, deferFit, pieces }) => {
  /*
   * A message's words stand in for the box's own. For fitting, the live
   * values count as placeholders of their usual width: the fit follows what
   * was typed, not every tick of the timer. A timer can have hours on it.
   */
  const filled = useTimerWords((timer) => {
    const room = (seconds: number): string => (Math.abs(seconds) >= 3600 ? '00:00:00' : '00:00')
    return message
      ? fillMessage(message.text, message.values, {
          timer: room(timer()?.seconds ?? 0),
          clock: '00:00 AM',
          named: (name) => {
            const seconds = timer(name)?.seconds
            return seconds === undefined ? '' : room(seconds)
          }
        })
      : ''
  })
  const layer: TextLayer = message ? { ...authored, text: filled } : authored
  const boxRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const baseSize = layer.style.fontSize ?? autoSize
  // Everything that changes how much room the words take, so a theme that only makes them bold fits them again.
  const fitted = useAutofit(boxRef, innerRef, baseSize * scale, layer.style.autofit, [
    layer.text,
    layer.rect.w,
    layer.rect.h,
    baseSize,
    layer.style.autofit,
    layer.style.padding,
    layer.style.lineHeight,
    layer.style.fontFamily,
    layer.style.fontWeight,
    layer.style.italic,
    layer.style.letterSpacing,
    layer.style.textTransform,
    layer.style.list,
    layer.style.verticalAlign,
    // Justified lines run to the edge, which the fit measures (inkBounds).
    layer.style.align,
    scale
  ], layer.style.fontFamily, { defer: deferFit })

  const css = slideTextCss(layer.style, scale, layer.text)
  // Tracking is in ems of the type, so it is set where the size is: on the box it was ems of the box's own 12px.
  const tracking = css.letterSpacing
  const typing = editing && !!onEditText

  return (
    <div
      ref={boxRef}
      lang={textLanguage(layer.text)}
      style={{
        ...css,
        letterSpacing: undefined,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        outline: typing ? '1px solid rgba(255,255,255,.45)' : undefined,
        outlineOffset: typing ? -1 : undefined
      }}
    >
      {typing ? (
        /*
         * Typing happens in the box as it is drawn: same size, same place,
         * same line breaks. It was a textarea laid over the box, which always
         * starts at the top and ignores the fitted size, so centred words
         * jumped up and grew the moment editing began.
         */
        <EditableText
          innerRef={innerRef}
          text={layer.text}
          fontSize={fitted}
          letterSpacing={tracking}
          onChange={(text) => onEditText?.(layer.id, text)}
        />
      ) : (
      <div
        ref={innerRef}
        style={{
          fontSize: fitted,
          letterSpacing: tracking,
          whiteSpace: 'pre-wrap',
          textWrap: 'balance',
          /*
           * A word with no break opportunity has to break anyway.
           * Without this, one long word — a compound name, a URL — simply ran
           * off the side of the audience display, because the fit shrinks text
           * but cannot invent a place to wrap it.
           */
          overflowWrap: 'anywhere',
          width: '100%'
        }}
      >
        {message ? (
          <MessageBody text={message.text} values={message.values} timerSeconds={timerSeconds} reserve={false} />
        ) : pieces ? (
          <PiecedText layer={layer} motion={pieces} />
        ) : layer.style.list === 'none'
          ? renderHighlighted(layer.text, layer.highlights, layer.style.highlightColor)
          : (
              <ul
                style={{
                  margin: 0,
                  paddingLeft: '1.4em',
                  listStyleType: layer.style.list === 'bullet' ? 'disc' : 'decimal',
                  textAlign: layer.style.align
                }}
              >
                {layer.text.split('\n').filter(Boolean).map((line, i) => (
                  <li key={i}>{renderHighlighted(line, layer.highlights, layer.style.highlightColor)}</li>
                ))}
              </ul>
            )}
      </div>
      )}
    </div>
  )
}

/** A text box's words in pieces, a list's lines included, numbered on from one line to the next. */
const PiecedText: React.FC<{ layer: TextLayer; motion: PieceMotion }> = ({ layer, motion }) => {
  const color = layer.style.highlightColor
  // Each step's order over every piece of the box, a list's lines and all.
  const n = pieceCount(layer.text, motion.pieces)
  const ranks = motion.steps.map((step) => pieceRanks(n, step.order, layer.text))
  if (layer.style.list === 'none') {
    return <>{pieceNodes(layer.text, motion, 0, ranks, highlightRanges(layer.text, layer.highlights), color).nodes}</>
  }
  let next = 0
  return (
    <ul
      style={{
        margin: 0,
        paddingLeft: '1.4em',
        listStyleType: layer.style.list === 'bullet' ? 'disc' : 'decimal',
        textAlign: layer.style.align
      }}
    >
      {layer.text.split('\n').filter(Boolean).map((line, i) => {
        const drawn = pieceNodes(line, motion, next, ranks, highlightRanges(line, layer.highlights), color)
        next = drawn.next
        return <li key={i}>{drawn.nodes}</li>
      })}
    </ul>
  )
}

/**
 * A countdown or stopwatch, drawn at its authored size unless the layer's own
 * Autofit says otherwise — the same `useAutofit` a text box fits with, so a
 * timer dropped into a small box shrinks instead of spilling out of it.
 */
const TimerLayerView: React.FC<{
  layer: TimerLayer
  scale: number
  timerSeconds: number
  timerLabel?: string
  /** It counts up: zero is its start, not its end. */
  countsUp?: boolean
  still?: boolean
}> = ({ layer, scale, timerSeconds, timerLabel, countsUp, still }) => {
  const overrun = timerSeconds < 0
  // hms() divides out the hours rather than reading them off a Date, which
  // wraps at 24h and never shows a sign — wrong for a long countdown's overrun.
  const value =
    layer.format === 'hms'
      ? `${overrun ? '-' : ''}${hms(timerSeconds)}`
      : layer.format === 's'
        ? secondsAlone(timerSeconds)
        : timerDisplay(timerSeconds)
  const displayed = timerSeconds <= 0 && layer.onEnd === 'hide' && !overrun && !countsUp ? '' : value
  const pulse = layer.pulse === true && !still
  if (pulse) motionSheet()
  // The timer is a text box: its font family and alignment are the Text inspector's, like any other.
  const css = slideTextCss(layer.style, scale)
  const tracking = css.letterSpacing
  const align = layer.style.align
  const shown = layer.showSessionName && !!timerLabel

  const boxRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const baseSize = (layer.style.fontSize ?? 220) * scale
  const fitted = useAutofit(
    boxRef,
    innerRef,
    baseSize,
    layer.style.autofit,
    [
      clockShape(displayed),
      layer.rect.w,
      layer.rect.h,
      baseSize,
      layer.style.autofit,
      layer.style.fontFamily,
      layer.style.fontWeight,
      layer.style.italic,
      layer.style.letterSpacing,
      layer.style.lineHeight,
      shown
    ],
    layer.style.fontFamily,
    { digits: true }
  )

  const crossAlign = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center'

  return (
    <div
      data-timer-blink={overrun && layer.onOverrun === 'blink' ? '' : undefined}
      style={{
        ...css,
        letterSpacing: undefined,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        alignItems: crossAlign,
        fontVariantNumeric: 'tabular-nums',
        color: overrun && layer.onOverrun === 'color' ? '#e5484d' : layer.style.color,
        animation: overrun && layer.onOverrun === 'blink' ? 'pulse 1s infinite' : undefined
      }}
    >
      {shown && (
        <span data-timer-label="" style={{ flex: 'none', fontSize: fitted * 0.18, opacity: 0.7, letterSpacing: tracking }}>
          {timerLabel}
        </span>
      )}
      {/* The box the digits are fitted against — the session name's own line,
          when it is shown, is not part of what autofit is allowed to shrink. */}
      <div
        ref={boxRef}
        style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', flexDirection: 'column', alignItems: crossAlign }}
      >
        <span ref={innerRef} data-timer-digits="" style={{ fontSize: fitted, letterSpacing: tracking }}>
          {/* Each second is a new element, so the pop starts over. Held at rest while it is fitted (motionKeyframes). */}
          {pulse ? (
            <span key={displayed} data-timer-pulse="" style={{ display: 'inline-block', animation: TICK_ANIMATION }}>
              {displayed}
            </span>
          ) : (
            displayed
          )}
        </span>
      </div>
    </div>
  )
}

/** A timer layer on its timer, turning with that timer's second by itself; nothing once the timer has gone. */
const LiveTimerLayer: React.FC<{
  layer: TimerLayer
  scale: number
  timerSeconds: number
  timerLabel?: string
  timerActive: boolean
  still?: boolean
}> = ({ layer, scale, timerSeconds, timerLabel, timerActive, still }) => {
  const timer = useShownTimer(layer.timerId)
  if (timer === undefined || (timer === null && layer.timerId)) return null
  if (layer.hideWhenInactive && !(timer?.running ?? timerActive)) return null
  return (
    <TimerLayerView
      layer={layer}
      scale={scale}
      timerSeconds={timer?.seconds ?? timerSeconds}
      timerLabel={timer ? nameAbove(timer, layer.timerId) : timerLabel}
      countsUp={timer?.mode === 'elapsed'}
      still={still}
    />
  )
}

/**
 * The words of a text box, editable where they stand.
 *
 * Uncontrolled on purpose: React never rewrites the text while it is being
 * typed (that is what moves a caret), it only reads it back. The words are
 * put in once, when editing starts, and the box's fit keeps sizing them as
 * they change, exactly as it does on the screen.
 */
const EditableText: React.FC<{
  innerRef: React.RefObject<HTMLDivElement>
  text: string
  fontSize: number
  letterSpacing?: React.CSSProperties['letterSpacing']
  onChange: (text: string) => void
}> = ({ innerRef, text, fontSize, letterSpacing, onChange }) => {
  const initial = useRef(text)
  useLayoutEffect(() => {
    const el = innerRef.current
    if (!el) return
    el.textContent = initial.current
    el.focus()
    // The caret at the end, where a textarea put it.
    const range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
  }, [innerRef])
  return (
    <div
      ref={innerRef}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      data-editing-text=""
      onInput={(e) => onChange(readEditable(e.currentTarget))}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        fontSize,
        letterSpacing,
        whiteSpace: 'pre-wrap',
        textWrap: 'balance',
        overflowWrap: 'anywhere',
        width: '100%',
        outline: 0,
        cursor: 'text',
        caretColor: 'currentColor',
        // An empty box still has a line to click into.
        minHeight: '1lh'
      }}
    />
  )
}

/**
 * What was typed, as plain text with its line breaks.
 *
 * innerText is what the eye reads, newlines included. A box ending in a line
 * break carries one extra placeholder break the browser adds so the empty
 * last line has height; that one is not the operator's.
 */
const readEditable = (el: HTMLElement): string => {
  const text = el.innerText.replace(/\r\n?/g, '\n')
  const last = el.lastChild
  return last && last.nodeName === 'BR' && text.endsWith('\n') ? text.slice(0, -1) : text
}

/** Where the clock of an SVG's own animations stands in a thumbnail, in seconds: it cannot say when its entrance ends. */
const SVG_STILL_S = 4

/**
 * Holds an HTML layer's animations at one moment they all share: when what
 * plays once is over, and a little under half way round the longest of those
 * that never end. There a marquee has come in, and a light that goes up and
 * down is up.
 */
function holdStill(root: ShadowRoot): void {
  const animations = root.getAnimations()
  if (animations.every((a) => a.playState === 'paused')) return
  const timings = animations.map((a) => a.effect?.getComputedTiming())
  const ends = timings.map((t) => Number(t?.endTime ?? 0))
  const settled = Math.max(0, ...ends.filter(Number.isFinite))
  const round = Math.max(0, ...timings.map((t, i) => (Number.isFinite(ends[i]) ? 0 : Number(t?.duration ?? 0))))
  const at = settled + round * 0.45
  for (const a of animations) {
    a.pause()
    a.currentTime = at
  }
}

/**
 * An HTML layer, drawn in a canvas-sized box scaled with the slide.
 *
 * Its markup sits in a shadow root: its CSS reaches only itself, and the
 * app's own CSS reaches nothing of it, so a stylesheet written for one slide
 * cannot restyle the operator's window or another slide (see html-layer.ts for
 * what is made of the markup and the CSS on the way in). Its pixels are canvas
 * units, scaled like every other layer's: a 96px heading is 96px of a 1920px
 * slide in the thumbnail, the editor and the projector alike, unless its slide
 * was given another size since (HtmlLayer.zoom).
 *
 * In a thumbnail it stands still, as a video does (holdStill): one animated
 * logo's prop card, with nothing on the screens, took a whole core.
 */
export const HtmlLayerView: React.FC<{ html: string; css: string; width: number; height: number; scale: number; zoom?: number; still?: boolean }> = ({
  html,
  css,
  width,
  height,
  scale,
  zoom = 1,
  still = false
}) => {
  const host = useRef<HTMLDivElement>(null)
  const markup = useMemo(() => htmlLayerShadowMarkup({ html, css }), [html, css])
  // Written once per change: React runs this again when a kept, hidden screen is shown, and writing it again restarted the layer.
  const written = useRef<string | null>(null)
  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    if (written.current === markup) return
    root.innerHTML = markup
    written.current = markup
  }, [markup])
  useLayoutEffect(() => {
    const root = host.current?.shadowRoot
    if (!still || !root) return
    const hold = (): void => holdStill(root)
    hold()
    // An SVG's own <animate>, which has a clock of its own: a drawing that has come in, as above.
    for (const svg of root.querySelectorAll('svg')) {
      svg.pauseAnimations()
      svg.setCurrentTime(SVG_STILL_S)
    }
    // A list hidden and shown again starts its animations over.
    root.addEventListener('animationstart', hold)
    return () => root.removeEventListener('animationstart', hold)
  }, [still, markup])
  return (
    <div style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative' }}>
      <div
        ref={host}
        data-html-layer=""
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: width / zoom,
          height: height / zoom,
          transform: `scale(${scale * zoom})`,
          transformOrigin: '0 0'
        }}
      />
    </div>
  )
}

const LayerView: React.FC<{
  layer: Layer
  scale: number
  autoSize: number
  timerSeconds: number
  timerLabel?: string
  timerActive: boolean
  resolveAsset?: (id: string) => string | undefined
  editing: boolean
  onEditText?: (id: string, text: string) => void
  clock?: number
  message?: { text: string; values: Record<string, string> }
  still?: boolean
  /** A still's media: from posters, once near the view. */
  stills?: Stills
  deferFit?: boolean
  /** A text box's words moving in pieces. */
  pieces?: PieceMotion
}> = ({ layer, scale, autoSize, timerSeconds, timerLabel, timerActive, resolveAsset, editing, onEditText, clock, message, still, stills, deferFit, pieces }) => {
  switch (layer.kind) {
    case 'text':
      return (
        <TextLayerView
          layer={layer}
          scale={scale}
          autoSize={autoSize}
          editing={editing}
          onEditText={onEditText}
          clock={clock}
          message={message}
          timerSeconds={timerSeconds}
          deferFit={deferFit}
          pieces={pieces}
        />
      )

    case 'timer':
      return (
        <LiveTimerLayer
          layer={layer}
          scale={scale}
          timerSeconds={timerSeconds}
          timerLabel={timerLabel}
          timerActive={timerActive}
          still={still}
        />
      )

    case 'html':
      return <HtmlLayerView html={layer.html} css={layer.css} width={layer.rect.w} height={layer.rect.h} scale={scale} zoom={layer.zoom} still={still} />

    case 'icon':
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            color: layer.color,
            fontSize: Math.min(layer.rect.w, layer.rect.h) * scale * 0.8,
            lineHeight: 1
          }}
        >
          {layer.glyph}
        </div>
      )

    case 'videoInput':
      // A camera or capture card, live on the screens, previews and in the editor; a placeholder in a thumbnail.
      return (
        <>
          <LiveInput inputId={layer.inputId} fit={layer.fit} radius={layer.radius * scale} crop={layer.crop} />
          <FrameStroke stroke={layer.stroke} radius={layer.radius} scale={scale} />
        </>
      )

    case 'qr':
      return <QrView layer={layer} />

    case 'shape': {
      if (isPolygonShape(layer.shape) && isGradientFill(layer.fill)) {
        // An SVG polygon cannot paint a CSS gradient: the gradient is a box cut to the outline, its stroke drawn over it.
        const sw = layer.stroke && layer.stroke.width > 0 ? layer.stroke.width : 0
        return (
          <div style={{ position: 'relative', width: '100%', height: '100%' }}>
            <div style={{ position: 'absolute', inset: 0, background: layer.fill, clipPath: polygonClip(layer.shape, layer.rect.w, layer.rect.h) }} />
            {sw > 0 && (
              <svg width="100%" height="100%" viewBox={`0 0 ${layer.rect.w} ${layer.rect.h}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, display: 'block', overflow: 'visible' }}>
                <polygon points={polygonPoints(layer.shape, layer.rect.w, layer.rect.h, sw)} fill="none" stroke={layer.stroke?.color} strokeWidth={sw} strokeLinejoin="round" />
              </svg>
            )}
          </div>
        )
      }
      if (isPolygonShape(layer.shape)) {
        // Drawn as a polygon in canvas units so the stroke follows the outline (a clip-path cut it off).
        const sw = layer.stroke && layer.stroke.width > 0 ? layer.stroke.width : 0
        return (
          <svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${layer.rect.w} ${layer.rect.h}`}
            preserveAspectRatio="none"
            style={{ display: 'block', overflow: 'visible' }}
          >
            <polygon
              points={polygonPoints(layer.shape, layer.rect.w, layer.rect.h, sw)}
              fill={layer.fill}
              stroke={sw ? layer.stroke?.color : 'none'}
              strokeWidth={sw || undefined}
              strokeLinejoin="round"
            />
          </svg>
        )
      }
      const radius =
        layer.shape === 'circle' || layer.shape === 'ellipse' ? '50%' : `${layer.radius * scale}px`
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            background: layer.fill,
            borderRadius: radius,
            border: layer.stroke ? `${layer.stroke.width * scale}px solid ${layer.stroke.color}` : undefined
          }}
        />
      )
    }

    case 'image':
    case 'video': {
      const url = layer.assetId ? resolveAsset?.(layer.assetId) : layer.url ?? undefined
      if (!url) {
        return (
          <div
            style={{
              width: '100%',
              height: '100%',
              border: '1px dashed rgba(255,255,255,.5)',
              background: 'repeating-linear-gradient(135deg,rgba(255,255,255,.06) 0 6px,transparent 6px 12px)',
              display: 'grid',
              placeItems: 'center',
              fontFamily: "'Geist Mono', monospace",
              fontSize: 11 * Math.max(scale, 0.5),
              color: '#a1a1a1'
            }}
          >
            {layer.kind === 'image' ? tr('image') : tr('video')}
          </div>
        )
      }
      /*
       * A still (a thumbnail) is drawn from the poster or thumbnail when there
       * is one, and nothing yet while that is asked for or far off in its
       * list; MediaFrame keeps the thumbnails' video rules.
       */
      if (stills && !stills.near) return null
      const px = stills ? drawnPx(layer.rect.w * scale, layer.fit, layer.crop, stills.dpr) : 0
      const src = stills && layer.kind === 'image' ? stillPicture(layer.assetId, url, stills.poster, px) : url
      const poster = stills && layer.kind === 'video' ? stillVideo(layer.assetId, stills.poster) : undefined
      if (!src || poster === false) return null
      return (
        <>
          <MediaFrame
            kind={layer.kind}
            src={src}
            fit={layer.fit}
            crop={layer.crop}
            autoPlay={layer.autoplay}
            loop={layer.loop}
            muted={layer.muted}
            still={still}
            poster={poster}
            radius={layer.radius * scale}
            tag="layer"
          />
          <FrameStroke stroke={layer.stroke} radius={layer.radius} scale={scale} />
        </>
      )
    }

    default:
      return null
  }
}

/** A border drawn over a picture, video or camera, inside its box and round its corners. */
const FrameStroke: React.FC<{ stroke?: { width: number; color: string } | null; radius: number; scale: number }> = ({ stroke, radius, scale }) =>
  stroke && stroke.width > 0 ? (
    <div
      data-frame-stroke=""
      style={{
        position: 'absolute',
        inset: 0,
        border: `${stroke.width * scale}px solid ${stroke.color}`,
        borderRadius: radius * scale,
        pointerEvents: 'none'
      }}
    />
  ) : null

/** A QR code, square in the middle of its box. */
const QrView: React.FC<{ layer: QrLayer }> = ({ layer }) => {
  const qr = qrDrawing(layer.text, layer.margin)
  if (!qr) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', border: '1px dashed rgba(255,255,255,.5)', color: '#a1a1a1', fontSize: 12 }}>
        {tr('QR code')}
      </div>
    )
  }
  return (
    <svg
      data-qr=""
      width="100%"
      height="100%"
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      preserveAspectRatio="xMidYMid meet"
      shapeRendering="crispEdges"
      style={{ display: 'block' }}
    >
      {layer.background && <rect width={qr.size} height={qr.size} fill={layer.background} />}
      <path d={qr.path} fill={layer.color} />
    </svg>
  )
}

/** A drop shadow as a CSS filter, scaled to the slide: it follows whatever the layer paints. */
const shadowFilter = (shadow: LayerShadow | null | undefined, scale: number): string | undefined =>
  shadow ? `drop-shadow(${shadow.x * scale}px ${shadow.y * scale}px ${Math.max(0, shadow.blur) * scale}px ${shadow.color})` : undefined

/** The box a slide's page is drawn in on its screen: all of it, or the part a slide of another shape takes. */
const pageBox = (on: PagePlace, whole: boolean): React.CSSProperties =>
  whole ? { position: 'absolute', inset: 0 } : { position: 'absolute', left: on.x, top: on.y, width: on.w, height: on.h }

/** Whether a page takes the whole of its screen. */
const fills = (on: PagePlace): boolean => on.x < 0.01 && on.y < 0.01

/** What a slide paints behind its layers away from the screens: straight in its box, or in its part of one of another shape. */
const PagePart: React.FC<{ on: PagePlace; whole: boolean; style: React.CSSProperties; children: React.ReactNode }> = ({ on, whole, style, children }) =>
  whole ? <>{children}</> : <div style={{ ...pageBox(on, false), ...style }}>{children}</div>

/** Everything past the slides' own edges cut off: `pages` are the one up and, while it goes, the last one. */
const pageClip = (pages: readonly PagePlace[], width: number, height: number): string | undefined => {
  if (pages.some(fills)) return undefined
  const px = (n: number): string => `${Math.round(Math.max(0, n) * 100) / 100}px`
  const left = Math.min(...pages.map((p) => p.x))
  const top = Math.min(...pages.map((p) => p.y))
  const right = Math.min(...pages.map((p) => width - p.x - p.w))
  const bottom = Math.min(...pages.map((p) => height - p.y - p.h))
  return `inset(${px(top)} ${px(right)} ${px(bottom)} ${px(left)})`
}

/**
 * A background on the screens, in a box of its own: the slide's, or the last
 * slide's beneath it while it goes. Keyed by what it is drawn from
 * (backgroundKey), so the same picture or video is the same element from
 * slide to slide, restyled where it stands.
 *
 * `waiting`, it is held unseen until it can be seen, and `onReady` is told:
 * a video once its first frame is decoded, a picture once it is. A video's
 * box was black until then, and that black faded in over the last background.
 */
const Backdrop: React.FC<{
  bg: Background
  resolveAsset?: (id: string) => string | undefined
  still?: boolean
  /** A still's media: from posters, once near the view; `width` is the slide's, to judge a thumbnail by. */
  stills?: Stills
  width: number
  /** Where its slide is on the screen. */
  on: PagePlace
  animation?: string
  waiting?: boolean
  onReady?: (background: string) => void
}> = ({ bg, resolveAsset, still, stills, width, on, animation, waiting = false, onReady }) => {
  const box = useRef<HTMLDivElement>(null)
  // What is drawn: a still's thumbnail or poster in place of the file. What it is named by stays the file.
  const drawn = stills ? stillBackground(bg, resolveAsset, stills, width) : bg
  const poster = stills && drawn.type === 'video' ? stillVideo(drawn.assetId, stills.poster) : undefined
  const css = useMemo(() => bgStyle(drawn, resolveAsset), [drawn, resolveAsset])
  const media = backgroundMedia(drawn, resolveAsset)
  const picture = drawn.type === 'image' ? (drawn.assetId ? resolveAsset?.(drawn.assetId) : drawn.value) || undefined : undefined
  const named = backgroundKey(bg)
  const holds = bg.autoplay === false
  const kind = bg.type === 'video' || bg.type === 'image' ? bg.type : null

  useEffect(() => {
    const el = box.current
    if (!waiting || !onReady || !el) return
    return whenSeen(el, kind, picture, holds, () => onReady(named))
  }, [waiting, onReady, named, kind, media?.kind, media?.url, picture, holds, poster])

  return (
    <div
      ref={box}
      data-slide-backdrop=""
      style={{ ...pageBox(on, fills(on)), ...css, animation: waiting ? undefined : animation, opacity: waiting ? 0 : undefined }}
    >
      {media && poster !== false && (
        <MediaFrame
          kind={media.kind}
          src={media.url}
          fit={bg.fit}
          crop={bg.crop}
          autoPlay={bg.autoplay !== false}
          loop={bg.loop !== false}
          muted={bg.muted !== false}
          still={still}
          poster={poster}
          style={{ position: 'absolute', inset: 0 }}
          tag="background"
        />
      )}
      {typeof bg.dim === 'number' && bg.dim > 0 && (
        <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${bg.dim})` }} />
      )}
    </div>
  )
}

export const SlideView: React.FC<SlideViewProps> = ({
  slide,
  width,
  frame,
  timerSeconds = 0,
  timerLabel,
  timerActive = false,
  resolveAsset,
  transparency,
  still,
  entrances,
  deferFit,
  selectedLayerId,
  onSelectLayer,
  onLayerPointerDown,
  showSafeArea,
  editingLayerId,
  onEditText,
  clock,
  message,
  className,
  style,
  handover,
  look,
  move,
  leaving,
  arriving,
  allLayers
}) => {
  motionSheet()
  const page = sizeOf(slide)
  const screen = frame ?? page
  const height = width * (screen.height / screen.width)
  // Where the slide is on the screen: all of it, unless it is of another shape.
  const on = placePage(page, { width, height })
  const whole = fills(on)
  const live = handover?.state
  const boxed = handover !== undefined
  const root = useRef<HTMLDivElement>(null)
  /*
   * A prop or message that comes down is this same slide drawn again as it
   * goes (OverlayStack), each layer the same element. A layer whose exit is
   * its entrance played back — a wipe in, a wipe out — then keeps the
   * browser's finished animation of that name, which only takes the new
   * timing and cuts to its end. Each such one plays again from its start.
   */
  const going = Boolean(leaving)
  useLayoutEffect(() => {
    if (!going || !root.current) return
    for (const a of root.current.getAnimations({ subtree: true })) {
      if (a.playState === 'finished' && (a.effect as KeyframeEffect | null)?.getTiming().direction === 'reverse') a.currentTime = 0
    }
  }, [going])
  // A thumbnail far down a long list draws its pictures and videos once it comes near the view, as its words are fitted.
  const near = useNearView(root, Boolean(still && deferFit))
  const stills = useStills(Boolean(still), near)
  // A still's background drawn from its thumbnail, when it has one (posters.ts).
  const own = stills && !boxed ? stillBackground(slide.background, resolveAsset, stills, width) : slide.background
  const background = useMemo((): React.CSSProperties => {
    // On the screens the background is a box of its own (Backdrop).
    if (boxed) return {}
    const css = bgStyle(own, resolveAsset)
    return transparency && Object.keys(css).length === 0 ? { background: 'var(--checker)' } : css
  }, [boxed, own, resolveAsset, transparency])
  // The box a message's words go in: the one named, else the first text box.
  const messageLayerId = message
    ? (slide.layers.find((l) => l.kind === 'text' && l.id === message.layerId) ??
        slide.layers.find((l) => l.kind === 'text'))?.id ?? null
    : null
  /*
   * Elsewhere (thumbnails, the editor) the background is the slide's own CSS
   * and a picture or video as its first child. On the screens it is a keyed
   * list of boxes: the one showing as this slide came up, whole beneath this
   * one's until that has come in over it, then gone; each the same element
   * throughout.
   */
  const mediaBg = handover ? null : backgroundMedia(own, resolveAsset)
  const poster = stills && own.type === 'video' ? stillVideo(own.assetId, stills.poster) : undefined
  const out = live?.outgoing ?? null
  // The last slide may be of another size than this one.
  const outOn = out ? placePage(sizeOf(out.slide), { width, height }) : on
  const backdrop = handover ? (
    [
      out?.backdrop && backgroundKey(out.backdrop) !== backgroundKey(slide.background) ? (
        <Backdrop
          key={backgroundKey(out.backdrop)}
          bg={out.backdrop}
          resolveAsset={resolveAsset}
          still={still}
          stills={stills}
          width={width}
          on={outOn}
          animation={!handover.state.waiting && out.backgroundFades ? handover.fadeOut : undefined}
        />
      ) : null,
      <Backdrop
        key={backgroundKey(slide.background)}
        bg={slide.background}
        resolveAsset={resolveAsset}
        still={still}
        stills={stills}
        width={width}
        on={on}
        animation={handover.state.background ? handover.fadeIn : undefined}
        waiting={handover.state.waiting}
        onReady={handover.state.ready}
      />
    ]
  ) : (
    // Its CSS is the slide's own box, or its part of a screen of another shape.
    <PagePart on={on} whole={whole} style={background}>
      {mediaBg && poster !== false && (
        <MediaFrame
          kind={mediaBg.kind}
          src={mediaBg.url}
          fit={slide.background.fit}
          crop={slide.background.crop}
          autoPlay={slide.background.autoplay !== false}
          loop={slide.background.loop !== false}
          muted={slide.background.muted !== false}
          still={still}
          poster={poster}
          style={{ position: 'absolute', inset: 0 }}
          tag="background"
        />
      )}
      {typeof slide.background.dim === 'number' && slide.background.dim > 0 && (
        <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${slide.background.dim})` }} />
      )}
    </PagePart>
  )

  /*
   * Text boxes that stay up while their words change, whose new words move
   * rather than cut (useWordTurns): each is followed by the element it is
   * drawn as, so a box carried on from slide to slide is the same one.
   */
  const keyOfLayer = (layer: Layer): string => live?.keys.get(layer.id) ?? layer.id
  const wordTurns = useWordTurns(allLayers ? slide.layers : shownLayers(slide.layers), keyOfLayer, Boolean(handover) && !still && Boolean(entrances))

  /**
   * One layer's box. `going` is the last slide's, fading out. On the screens
   * it always has the inner box its entrance or its fade is on: added only
   * while it faded, its picture, video or camera was made again each time the
   * fade began and ended. Inside that, one box for each step of its motion
   * (shared/motion.ts), as many as its entrance or its exit has, whichever is
   * more, so the layer is the same element coming and going.
   */
  const layerBox = (
    layer: Layer,
    order: number,
    key: string,
    fade: string | undefined,
    going: boolean,
    at: number | undefined,
    own: { page: SlideCanvas; on: PagePlace } = { page, on }
  ): React.ReactNode => {
    /*
     * A slide's own layer in its screen's theme's slide box (shared/slide-box.ts)
     * is drawn as on a screen the box's size: its place, its words and
     * everything else at that scale, cut to the box.
     */
    const inBox = layer.inBox ?? null
    const pageScale = own.on.scale
    const scale = inBox ? pageScale * inBox.scale : pageScale
    const left = own.on.x + (inBox ? inBox.x * pageScale : 0) + layer.rect.x * scale
    const top = own.on.y + (inBox ? inBox.y * pageScale : 0) + layer.rect.y * scale
    const autoSize = autoFontSize(inBox ? sizeOf({ size: inBox.page }) : own.page)
    const moves = !still
    // The way it goes: a going layer of the last slide (handover.ts), or any layer of a slide that is leaving.
    const exits = moves && (going || leaving) ? exitsOf(layer) : NO_STEPS
    // Its entrance (shared/motion.ts), else the older kind, back to front one after another as the editor's preview plays them.
    const enters = moves && !going && !leaving && entrances ? entrancesOf(layer) : NO_STEPS
    const enter = !going && !leaving && !layer.motion && entrances && !still && layer.entrance ? layer.entrance : null
    const out = exits.length > 0
    /*
     * A prop's layer with no exit of its own goes with the props' fade as it
     * was left: its entrance kept, finished, so a runner whose tail took it
     * away stays away rather than coming back whole to fade.
     */
    const kept = moves && leaving?.fade && !going && !out && entrances ? entrancesOf(layer) : NO_STEPS
    const played = out ? exits : enters.length > 0 ? enters : kept
    const depth = moves ? motionDepth(layer) : 0
    const boxes = depth > 0 ? motionBoxes(played, layer, out, scale, depth) : []
    const pieced = pieceSteps(played, layer)
    const pieces: PieceMotion | undefined =
      pieced.length > 0 ? { steps: pieced, pieces: piecesOf(pieced[0], layer) as Exclude<MotionPieces, 'box'>, out, scale } : undefined
    let animation: string | undefined
    if (out) animation = undefined
    else if (leaving) animation = leaving.fade
    else if (played.length > 0) animation = undefined
    else if (enter) animation = `layerEnter-${enter} ${ENTRANCE_MS}ms ${ENTRANCE_EASING} ${order * ENTRANCE_STAGGER_MS}ms both`
    else animation = fade
    // A layer with no exit of its own goes at once with its slide when there is no fade to go with.
    const gone = Boolean(leaving) && !out && !leaving?.fade
    const loop = moves && entrances ? layer.motion?.loop : undefined
    const turn = !going && !leaving ? wordTurns.turns.get(key) : undefined
    const turnNo = wordTurns.counts.get(key) ?? 0
    const changes = moves && layer.kind === 'text' && (layer.motion?.change === 'fade' || layer.motion?.change === 'again')
    /*
     * Each turn draws the new words afresh: cross-fading, only the words, so
     * the box around them stays as it is; by exit and entrance, the box's
     * steps too, so its entrance plays again for them.
     */
    const fadeNo = layer.motion?.change === 'fade' ? turnNo : 0
    const againNo = layer.motion?.change === 'again' ? turnNo : 0
    const viewOf = (drawn: Layer, moving: PieceMotion | undefined, copy = false): React.ReactNode => (
      <LayerView
        layer={drawn}
        scale={scale}
        autoSize={autoSize}
        timerSeconds={timerSeconds}
        timerLabel={timerLabel}
        timerActive={timerActive}
        resolveAsset={resolveAsset}
        editing={!copy && !going && editingLayerId === layer.id}
        onEditText={onEditText}
        clock={at}
        message={!going && message && layer.id === messageLayerId ? message : undefined}
        still={still}
        stills={stills}
        deferFit={deferFit}
        pieces={moving}
      />
    )
    /** Steps' boxes around what the layer draws, the first step's outermost. */
    const nest = (list: readonly MotionBox[], inner: React.ReactNode, first = false): React.ReactNode =>
      list.reduceRight<React.ReactNode>(
        (child, box, i) => (
          <div
            data-motion-box={i}
            data-layer-entrance={first && i === 0 && !out && played.length > 0 ? played[0].effect : undefined}
            data-layer-exit={first && i === 0 && out ? played[0].effect : undefined}
            style={{ position: 'absolute', inset: 0, animation: box.animation, transformOrigin: box.origin, ...box.vars } as React.CSSProperties}
          >
            {child}
          </div>
        ),
        inner
      )
    // While it is up: a loop of its own once its entrance is over; a shine is a bright copy seen through a moving band.
    const after = stepsSpan(entrancesOf(layer), layer)
    const looped = (inner: React.ReactNode): React.ReactNode =>
      loop ? (
        <div data-motion-loop={loop.effect} style={{ position: 'absolute', inset: 0, animation: loop.effect === 'shine' ? undefined : loopAnimation(loop, after), '--mo-float': `${FLOAT_TRAVEL * scale}px` } as React.CSSProperties}>
          {inner}
          {loop.effect === 'shine' && shines(layer) && (
            <div
              aria-hidden
              data-motion-shine=""
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                filter: 'brightness(1.9) saturate(1.1)',
                WebkitMaskImage: SHINE_MASK,
                maskImage: SHINE_MASK,
                WebkitMaskSize: '300% 100%',
                maskSize: '300% 100%',
                WebkitMaskRepeat: 'no-repeat',
                maskRepeat: 'no-repeat',
                animation: loopAnimation(loop, after)
              }}
            >
              {viewOf(layer, undefined, true)}
            </div>
          )}
        </div>
      ) : (
        inner
      )
    // New words: cross-fading in over the old, or the box's entrance played again for them.
    const fresh = changes ? (
      <div key={fadeNo} data-words-in="" style={{ position: 'absolute', inset: 0, animation: turn?.mode === 'fade' ? `mo-words-in ${WORDS_FADE_MS}ms linear 0ms 1 normal both` : undefined }}>
        {looped(viewOf(layer, pieces))}
      </div>
    ) : (
      looped(viewOf(layer, pieces))
    )
    // The old words going as the new come.
    let leavingWords: React.ReactNode = null
    if (turn) {
      if (turn.mode === 'fade') {
        leavingWords = (
          <div data-words-out="" style={{ position: 'absolute', inset: 0, animation: `mo-fade ${WORDS_FADE_MS}ms linear 0ms 1 reverse both` }}>
            {viewOf(turn.old, undefined, true)}
          </div>
        )
      } else {
        const goes = exitsOf(turn.old)
        const oldPieced = pieceSteps(goes, turn.old)
        leavingWords =
          goes.length > 0 ? (
            <div data-words-out="" style={{ position: 'absolute', inset: 0 }}>
              {nest(
                motionBoxes(goes, turn.old, true, scale, Math.max(1, motionDepth(turn.old))),
                viewOf(turn.old, oldPieced.length > 0 ? { steps: oldPieced, pieces: piecesOf(oldPieced[0], turn.old) as Exclude<MotionPieces, 'box'>, out: true, scale } : undefined, true)
              )}
            </div>
          ) : null
      }
    }
    const inner = nest(boxes, fresh, true)
    const wrapped = Boolean(handover || animation || depth > 0 || loop || changes)
    const picks = !going && onSelectLayer
    return (
      <div
        key={key}
        data-slide-layer={layer.id}
        onClick={
          picks
            ? (e) => {
                e.stopPropagation()
                onSelectLayer(layer.id)
              }
            : undefined
        }
        onPointerDown={!going && onLayerPointerDown ? (e) => onLayerPointerDown(layer.id, e) : undefined}
        style={{
          position: 'absolute',
          left,
          top,
          width: layer.rect.w * scale,
          height: layer.rect.h * scale,
          opacity: layer.opacity,
          clipPath: inBox ? boxClip(inBox, left - own.on.x, top - own.on.y, layer.rect.w * scale, layer.rect.h * scale, pageScale) : undefined,
          transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
          filter: shadowFilter(layer.shadow, scale),
          visibility: gone ? 'hidden' : undefined,
          // Steps kept inside the box: it comes from behind its edges rather than across them.
          overflow: moves && clipsToBox(layer) ? 'hidden' : undefined,
          outline: !going && selectedLayerId === layer.id ? '1px solid var(--info)' : undefined,
          cursor: picks ? (layer.locked ? 'default' : 'move') : undefined,
          pointerEvents: picks ? 'auto' : 'none',
          // Over the last slide's layers, which come after these in the list.
          zIndex: handover && !going ? 1 : undefined
        }}
      >
        {wrapped ? (
          // Inside the layer, so a fade ends at the layer's own opacity rather than replacing it.
          <div
            data-layer-motion=""
            data-layer-entrance={enter ?? undefined}
            data-layer-fade={!enter && played.length === 0 && fade ? '' : undefined}
            style={
              {
                position: 'absolute',
                inset: 0,
                animation,
                ...(enter ? { '--enter-rise': `${ENTRANCE_RISE * scale}px`, '--enter-zoom': String(ENTRANCE_ZOOM_FROM) } : null)
              } as React.CSSProperties
            }
          >
            {leavingWords}
            <React.Fragment key={againNo}>{inner}</React.Fragment>
          </div>
        ) : (
          inner
        )}
      </div>
    )
  }

  const layers = (allLayers ? slide.layers : shownLayers(slide.layers)).map((layer, order) =>
    layer.visible
      ? layerBox(
          layer,
          order,
          live?.keys.get(layer.id) ?? layer.id,
          live ? (live.fadeIn.has(layer.id) ? handover?.fadeIn : undefined) : arriving,
          false,
          clock
        )
      : null
  )
  /*
   * The last slide's layers that do not carry on, fading out beneath this
   * one's. In the same list, after them, under the keys they were drawn
   * under: each is still the element it was, and no layer that stays moves.
   */
  const goingLayers = Boolean(handover && out && out.layers.size > 0)
  if (handover && out && goingLayers) {
    const own = { page: sizeOf(out.slide), on: outOn }
    for (const layer of shownLayers(out.slide.layers)) {
      if (!layer.visible || !out.layers.has(layer.id)) continue
      layers.push(layerBox(layer, 0, out.keys.get(layer.id) ?? layer.id, handover.fadeOut, true, out.at, own))
    }
  }

  /*
   * On the screens, a layer that stays up as the look around it changes
   * moves to its new place rather than jumping there (handover.ts matches it
   * by name). Each element's place is kept from one drawing to the next; an
   * edit in the same look is drawn where it now is, at once.
   */
  const placed = useRef(new Map<string, Rect>())
  const placedLook = useRef(look)
  const moves = Boolean(handover) && !still && Boolean(entrances)
  useLayoutEffect(() => {
    const before = placed.current
    const after = new Map<string, Rect>()
    const el = root.current
    const restyled = look !== placedLook.current
    placedLook.current = look
    for (const layer of allLayers ? slide.layers : shownLayers(slide.layers)) {
      if (!layer.visible) continue
      const key = live?.keys.get(layer.id) ?? layer.id
      // Its place on the screen: a look of another size has its own.
      const now = { x: on.x + layer.rect.x * on.scale, y: on.y + layer.rect.y * on.scale, w: layer.rect.w * on.scale, h: layer.rect.h * on.scale }
      // A layer in a slide box is placed by the box; it does not move between looks by its own place.
      after.set(key, layer.inBox ? IN_BOX : now)
      const was = before.get(key)
      if (!moves || !restyled || !el || !was || was === IN_BOX || layer.inBox || sameRect(was, now) || layer.rotation) continue
      const box = el.querySelector(`[data-slide-layer="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(layer.id) : layer.id}"]`)
      if (box instanceof HTMLElement) morph(box, was, now, layer.kind === 'text', lookMoveOf(move))
    }
    placed.current = after
  })

  return (
    <div
      ref={root}
      className={className}
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        ...(whole ? background : null),
        clipPath: pageClip(goingLayers || out?.backdrop ? [on, outOn] : [on], width, height),
        // The layers raised over the last slide's are raised within this slide alone.
        isolation: handover ? 'isolate' : undefined,
        ...style
      }}
    >
      {backdrop}

      {showSafeArea && (
        <div style={{ position: 'absolute', inset: '6%', border: '1px dashed rgba(255,255,255,.15)', pointerEvents: 'none' }} />
      )}

      {layers}
    </div>
  )
}

/**
 * Fills its parent, measuring the available width so a slide can be dropped into
 * any flexible box without the caller doing arithmetic.
 */
export const SlideViewAuto: React.FC<Omit<SlideViewProps, 'width'>> = (props) => {
  const shape = props.frame ?? sizeOf(props.slide)
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  // Before the first paint, so a screen switched to shows its tiles at once rather than empty for a frame.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setW(entry.contentRect.width))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  /*
   * The box takes its height from its width in CSS, and nothing drawn inside
   * it reaches the layout around it (`contain: strict`). A list of these
   * within a few pixels of fitting could not settle otherwise: each redraw
   * at a new width laid the list out again, and the browser, laying out a
   * list that only fits with its scrollbar or only overflows without it,
   * flips the scrollbar each time. The tiles redrew at the new width, which
   * laid the list out again — every frame, seen as the message theme
   * editor's list jumping until the pane was widened.
   */
  return (
    <div
      ref={ref}
      data-slide-auto=""
      style={{ width: '100%', position: 'relative', aspectRatio: `${shape.width} / ${shape.height}`, overflow: 'hidden', contain: 'strict' }}
    >
      {w > 0 && <SlideView {...props} width={w} style={{ ...props.style, position: 'absolute', left: 0, top: 0 }} />}
    </div>
  )
}
