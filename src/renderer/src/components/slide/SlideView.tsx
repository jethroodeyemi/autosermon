/**
 * The one true slide renderer.
 *
 * Thumbnails, the editor canvas, the program preview and the audience output all
 * render through this component, so what an operator sees in the grid is exactly
 * what the congregation gets. Everything is laid out in canvas units (1920x1080
 * by default) and scaled with a CSS transform, which keeps text metrics identical
 * at every size — the reason a 240px thumbnail and a 4K projector agree.
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Autofit, Background, Layer, Slide, TextLayer, TimerLayer } from '@shared/types'
import { shownLayers } from '@shared/visibility'
import { CANVAS } from '@shared/defaults'
import { ENTRANCE_EASING, ENTRANCE_MS, ENTRANCE_RISE, ENTRANCE_STAGGER_MS, ENTRANCE_ZOOM_FROM } from '@shared/entrance'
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
import { fitFontSize } from '@/lib/fit'
import { hms, timerDisplay } from '@/lib/format'
import { backgroundSizeOf, layeredFit } from '@shared/media-fit'
import { htmlLayerShadowMarkup } from '@shared/html-layer'
import { isPolygonShape, polygonPoints } from '@shared/shape-geometry'
import { slideTextCss } from './textCss'
import { ScrollingText } from './ScrollingText'
import { MediaFrame } from './MediaFrame'
import { LiveInput } from './LiveInput'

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
  /** Rendered width in CSS px; height follows the canvas aspect ratio. */
  width: number
  /** Live timer seconds, so timer layers tick in previews and on stage. */
  timerSeconds?: number
  timerLabel?: string
  timerActive?: boolean
  /** The Timer screen's own "Hide from display": a timer layer and a {Timer} token both honour it, the way the corner timer does. */
  timerHidden?: boolean
  /** Resolves a media asset id to a loadable URL. */
  resolveAsset?: (id: string) => string | undefined
  /**
   * Shows a slide with no fill over a checkerboard, so it does not pass for a
   * black one. For thumbnails and previews only: on the program and the
   * outputs the media layer has to show through.
   */
  transparency?: boolean
  /**
   * Videos hold their first frame instead of playing. For thumbnails: a grid
   * of playing videos is a grid of decoders, and nobody reads a thumbnail by
   * watching it move.
   */
  still?: boolean
  /**
   * Layers come in with their entrances as the slide appears (shared/entrance.ts).
   * The screens' own drawing only: the editor, thumbnails and previews show
   * every layer where it rests.
   */
  entrances?: boolean
  /**
   * Text is fitted only once the slide comes near the visible part of the
   * list it scrolls in. For long thumbnail lists: a deck of three hundred
   * slides was fitted, box by box, before the first of them could be seen.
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
   * The screens' slide changes (handover.ts): the element each layer is drawn
   * as, so a layer that carries on from the last slide is the same element;
   * the animation a layer fades in with; the background's, when it fades in
   * over the last one; and the last slide's layers fading out, drawn between
   * the background and this slide's layers.
   */
  layerKey?: (layer: Layer) => string
  layerAnimation?: (layer: Layer) => string | undefined
  backgroundAnimation?: string
  underlay?: React.ReactNode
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

/** The time of day, kept current by itself so nothing else re-renders each minute. */
const ClockValue: React.FC<{ reserve: boolean }> = ({ reserve }) => {
  const [value, setValue] = useState(() => formatClock(new Date()))
  useEffect(() => {
    const id = window.setInterval(() => setValue(formatClock(new Date())), 1000)
    return () => window.clearInterval(id)
  }, [])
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

/** A message's words with every fill-in filled: typed values as they are, the timer and clock live. */
const MessageBody: React.FC<{
  text: string
  values: Record<string, string>
  timerSeconds: number
  timerHidden?: boolean
  reserve: boolean
}> = ({ text, values, timerSeconds, timerHidden, reserve }) => (
  <>
    {messageParts(text).map((part, i) =>
      part.kind === 'text' ? (
        <React.Fragment key={i}>{part.text}</React.Fragment>
      ) : part.kind === 'field' ? (
        <React.Fragment key={i}>{fieldValue(values, part.name)}</React.Fragment>
      ) : part.token === 'timer' ? (
        timerHidden ? null : <LiveValue key={i} token="timer" value={formatTimer(timerSeconds)} reserve={reserve} />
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
function renderHighlighted(text: string, highlights: string[], color: string): React.ReactNode {
  const phrases = highlights.filter((h) => h.trim().length > 1)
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
  defer = false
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
      setResizes((n) => n + 1)
    })
    ro.observe(outer)
    return () => ro.disconnect()
  }, [outerRef])

  /*
   * Near the visible part of its list yet (`defer`). A thumbnail far down a
   * long deck is fitted when it comes within FIT_AHEAD_PX of the view, not
   * as the deck opens; one already in view is fitted before its first paint.
   * The list marks itself with data-fit-root; without one there is nothing to
   * wait for. Where it is is read from the thumbnail's frame (data-fit-cell)
   * when it has one, and watched there.
   */
  const [near, setNear] = useState(!defer)
  useLayoutEffect(() => {
    if (near) return
    const outer = outerRef.current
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
  }, [near, outerRef])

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

  useLayoutEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer || !inner || !near) return
    if (mode === 'off') {
      inner.style.fontSize = `${base}px`
      // Painted as authored: no anchor shift left behind by an earlier fit.
      inner.style.top = '0px'
      setSize(base)
      fittedAt.current = contentSize(outer)
      return
    }
    setSize(fitFontSize(outer, inner, base, { grow: mode === 'both' }))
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
  editing: boolean
  onEditText?: (id: string, text: string) => void
  clock?: number
  message?: { text: string; values: Record<string, string> }
  timerSeconds: number
  timerHidden?: boolean
  deferFit?: boolean
}> = ({ layer, scale, editing, onEditText, clock, message, timerSeconds, timerHidden, deferFit }) => {
  const scroll = editing ? null : activeScroll(layer)
  if (scroll) {
    const words = scrollingText(message ? message.text : layer.text, scroll)
    const body = message ? (
      <MessageBody text={words} values={message.values} timerSeconds={timerSeconds} timerHidden={timerHidden} reserve />
    ) : (
      renderHighlighted(words, layer.highlights, layer.style.highlightColor)
    )
    return <ScrollingText layer={layer} scroll={scroll} scale={scale} body={body} clock={clock} />
  }
  return (
    <StillText
      layer={layer}
      scale={scale}
      editing={editing}
      onEditText={onEditText}
      message={message}
      timerSeconds={timerSeconds}
      timerHidden={timerHidden}
      deferFit={deferFit}
    />
  )
}

const StillText: React.FC<{
  layer: TextLayer
  scale: number
  editing: boolean
  onEditText?: (id: string, text: string) => void
  message?: { text: string; values: Record<string, string> }
  timerSeconds: number
  timerHidden?: boolean
  deferFit?: boolean
}> = ({ layer: authored, scale, editing, onEditText, message, timerSeconds, timerHidden, deferFit }) => {
  /*
   * A message's words stand in for the box's own. For fitting, the live
   * values count as placeholders of their usual width: the fit follows what
   * was typed, not every tick of the timer.
   */
  const layer: TextLayer = message
    ? { ...authored, text: fillMessage(message.text, message.values, { timer: '00:00', clock: '00:00 AM' }) }
    : authored
  const boxRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const baseSize = layer.style.fontSize ?? Math.round(CANVAS.height * 0.075)
  const fitted = useAutofit(boxRef, innerRef, baseSize * scale, layer.style.autofit, [
    layer.text,
    layer.rect.w,
    layer.rect.h,
    baseSize,
    layer.style.autofit,
    layer.style.padding,
    layer.style.lineHeight,
    layer.style.fontFamily,
    scale
  ], layer.style.fontFamily, deferFit)

  const css = slideTextCss(layer.style, scale)
  // Tracking is in ems of the type, so it is set where the size is: on the box it was ems of the box's own 12px.
  const tracking = css.letterSpacing
  const typing = editing && !!onEditText

  return (
    <div
      ref={boxRef}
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
          <MessageBody text={message.text} values={message.values} timerSeconds={timerSeconds} timerHidden={timerHidden} reserve={false} />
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
}> = ({ layer, scale, timerSeconds, timerLabel }) => {
  const overrun = timerSeconds < 0
  // hms() divides out the hours rather than reading them off a Date, which
  // wraps at 24h and never shows a sign — wrong for a long countdown's overrun.
  const value = layer.format === 'hms' ? `${overrun ? '-' : ''}${hms(timerSeconds)}` : timerDisplay(timerSeconds)
  const displayed = timerSeconds <= 0 && layer.onEnd === 'hide' && !overrun ? '' : value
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
    [displayed, layer.rect.w, layer.rect.h, baseSize, layer.style.autofit, layer.style.fontFamily, shown],
    layer.style.fontFamily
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
          {displayed}
        </span>
      </div>
    </div>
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

/**
 * An HTML layer, drawn in a canvas-sized box scaled with the slide.
 *
 * Its markup sits in a shadow root: its CSS reaches only itself, and the
 * app's own CSS reaches nothing of it, so a stylesheet written for one slide
 * cannot restyle the operator's window or another slide (see html-layer.ts for
 * what is made of the markup and the CSS on the way in). Its pixels are canvas
 * units, scaled like every other layer's: a 96px heading is 96px of a 1920px
 * slide in the thumbnail, the editor and the projector alike.
 */
export const HtmlLayerView: React.FC<{ html: string; css: string; width: number; height: number; scale: number }> = ({
  html,
  css,
  width,
  height,
  scale
}) => {
  const host = useRef<HTMLDivElement>(null)
  const markup = useMemo(() => htmlLayerShadowMarkup({ html, css }), [html, css])
  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    root.innerHTML = markup
  }, [markup])
  return (
    <div style={{ width: '100%', height: '100%', overflow: 'hidden', position: 'relative' }}>
      <div
        ref={host}
        data-html-layer=""
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width,
          height,
          transform: `scale(${scale})`,
          transformOrigin: '0 0'
        }}
      />
    </div>
  )
}

const LayerView: React.FC<{
  layer: Layer
  scale: number
  timerSeconds: number
  timerLabel?: string
  timerActive: boolean
  timerHidden?: boolean
  resolveAsset?: (id: string) => string | undefined
  editing: boolean
  onEditText?: (id: string, text: string) => void
  clock?: number
  message?: { text: string; values: Record<string, string> }
  still?: boolean
  deferFit?: boolean
}> = ({ layer, scale, timerSeconds, timerLabel, timerActive, timerHidden, resolveAsset, editing, onEditText, clock, message, still, deferFit }) => {
  switch (layer.kind) {
    case 'text':
      return (
        <TextLayerView
          layer={layer}
          scale={scale}
          editing={editing}
          onEditText={onEditText}
          clock={clock}
          message={message}
          timerSeconds={timerSeconds}
          timerHidden={timerHidden}
          deferFit={deferFit}
        />
      )

    case 'timer': {
      // The Timer screen's "Hide from display" removes the layer entirely,
      // the way it already removes the corner timer — not a blank box.
      if (timerHidden) return null
      if (layer.hideWhenInactive && !timerActive) return null
      return (
        <TimerLayerView layer={layer} scale={scale} timerSeconds={timerSeconds} timerLabel={timerLabel} />
      )
    }

    case 'html':
      return <HtmlLayerView html={layer.html} css={layer.css} width={layer.rect.w} height={layer.rect.h} scale={scale} />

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
      return <LiveInput inputId={layer.inputId} fit={layer.fit} radius={layer.radius * scale} />

    case 'shape': {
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
            {layer.kind === 'image' ? 'image' : 'video'}
          </div>
        )
      }
      // A still (a thumbnail) holds the first frame: MediaFrame keeps the thumbnails' video rules.
      return (
        <MediaFrame
          kind={layer.kind}
          src={url}
          fit={layer.fit}
          crop={layer.crop}
          autoPlay={layer.autoplay}
          loop={layer.loop}
          muted={layer.muted}
          still={still}
          radius={layer.radius * scale}
          tag="layer"
        />
      )
    }

    default:
      return null
  }
}

export const SlideView: React.FC<SlideViewProps> = ({
  slide,
  width,
  timerSeconds = 0,
  timerLabel,
  timerActive = false,
  timerHidden = false,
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
  layerKey,
  layerAnimation,
  backgroundAnimation,
  underlay,
  allLayers
}) => {
  const scale = width / CANVAS.width
  const height = width * (CANVAS.height / CANVAS.width)
  const background = useMemo((): React.CSSProperties => {
    const own = bgStyle(slide.background, resolveAsset)
    return transparency && Object.keys(own).length === 0 ? { background: 'var(--checker)' } : own
  }, [slide.background, resolveAsset, transparency])
  // The box a message's words go in: the one named, else the first text box.
  const messageLayerId = message
    ? (slide.layers.find((l) => l.kind === 'text' && l.id === message.layerId) ??
        slide.layers.find((l) => l.kind === 'text'))?.id ?? null
    : null
  const mediaBg = backgroundMedia(slide.background, resolveAsset)
  const backdrop = (
    <>
      {mediaBg && (
        <MediaFrame
          kind={mediaBg.kind}
          src={mediaBg.url}
          fit={slide.background.fit}
          crop={slide.background.crop}
          autoPlay={slide.background.autoplay !== false}
          loop={slide.background.loop !== false}
          muted={slide.background.muted !== false}
          still={still}
          style={{ position: 'absolute', inset: 0 }}
          tag="background"
        />
      )}
      {typeof slide.background.dim === 'number' && slide.background.dim > 0 && (
        <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${slide.background.dim})` }} />
      )}
    </>
  )

  return (
    <div
      className={className}
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        // Fading in, the background is drawn in a box of its own, over the last slide's.
        ...(backgroundAnimation ? {} : background),
        ...style
      }}
    >
      {backgroundAnimation ? (
        <div data-slide-backdrop="" style={{ position: 'absolute', inset: 0, ...background, animation: backgroundAnimation }}>
          {backdrop}
        </div>
      ) : (
        backdrop
      )}
      {underlay}

      {showSafeArea && (
        <div style={{ position: 'absolute', inset: '6%', border: '1px dashed rgba(255,255,255,.15)', pointerEvents: 'none' }} />
      )}

      {(allLayers ? slide.layers : shownLayers(slide.layers)).map((layer, order) => {
        if (!layer.visible) return null
        // Back to front, one after another, as the editor's preview plays them.
        const enter = entrances && !still && layer.entrance ? layer.entrance : null
        // A layer with an entrance makes that entrance; otherwise it fades in as the slide changes.
        const fade = enter ? undefined : layerAnimation?.(layer)
        const view = (
          <LayerView
            layer={layer}
            scale={scale}
            timerSeconds={timerSeconds}
            timerLabel={timerLabel}
            timerActive={timerActive}
            timerHidden={timerHidden}
            resolveAsset={resolveAsset}
            editing={editingLayerId === layer.id}
            onEditText={onEditText}
            clock={clock}
            message={message && layer.id === messageLayerId ? message : undefined}
            still={still}
            deferFit={deferFit}
          />
        )
        return (
          <div
            key={layerKey?.(layer) ?? layer.id}
            data-slide-layer={layer.id}
            onClick={
              onSelectLayer
                ? (e) => {
                    e.stopPropagation()
                    onSelectLayer(layer.id)
                  }
                : undefined
            }
            onPointerDown={onLayerPointerDown ? (e) => onLayerPointerDown(layer.id, e) : undefined}
            style={{
              position: 'absolute',
              left: layer.rect.x * scale,
              top: layer.rect.y * scale,
              width: layer.rect.w * scale,
              height: layer.rect.h * scale,
              opacity: layer.opacity,
              transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
              outline: selectedLayerId === layer.id ? '1px solid #8b9cf5' : undefined,
              cursor: onSelectLayer ? (layer.locked ? 'default' : 'move') : undefined,
              pointerEvents: onSelectLayer ? 'auto' : 'none'
            }}
          >
            {enter ? (
              <div
                data-layer-entrance={enter}
                style={
                  {
                    position: 'absolute',
                    inset: 0,
                    animation: `layerEnter-${enter} ${ENTRANCE_MS}ms ${ENTRANCE_EASING} ${order * ENTRANCE_STAGGER_MS}ms both`,
                    '--enter-rise': `${ENTRANCE_RISE * scale}px`,
                    '--enter-zoom': String(ENTRANCE_ZOOM_FROM)
                  } as React.CSSProperties
                }
              >
                {view}
              </div>
            ) : fade ? (
              // Inside the layer, so the fade ends at the layer's own opacity rather than replacing it.
              <div data-layer-fade="" style={{ position: 'absolute', inset: 0, animation: fade }}>
                {view}
              </div>
            ) : (
              view
            )}
          </div>
        )
      })}
    </div>
  )
}

/**
 * Fills its parent, measuring the available width so a slide can be dropped into
 * any flexible box without the caller doing arithmetic.
 */
export const SlideViewAuto: React.FC<Omit<SlideViewProps, 'width'>> = (props) => {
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
      style={{ width: '100%', position: 'relative', aspectRatio: `${CANVAS.width} / ${CANVAS.height}`, overflow: 'hidden', contain: 'strict' }}
    >
      {w > 0 && <SlideView {...props} width={w} style={{ ...props.style, position: 'absolute', left: 0, top: 0 }} />}
    </div>
  )
}
