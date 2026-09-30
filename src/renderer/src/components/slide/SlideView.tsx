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
import type { Autofit, Background, Layer, Slide, TextLayer } from '@shared/types'
import { CANVAS } from '@shared/defaults'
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
import { timerDisplay } from '@/lib/format'
import { textStyleToCss } from './textCss'
import { ScrollingText } from './ScrollingText'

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
  /** Resolves a media asset id to a loadable URL. */
  resolveAsset?: (id: string) => string | undefined
  /**
   * Shows a slide with no fill over a checkerboard, so it does not pass for a
   * black one. For thumbnails and previews only: on the program and the
   * outputs the media layer has to show through.
   */
  transparency?: boolean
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
    // "fill" is not a background-size; stretched is 100% 100%, and it used to fall back to the image's own size.
    const size = bg.fit === 'contain' ? 'contain' : bg.fit === 'fill' ? '100% 100%' : 'cover'
    return url
      ? { backgroundImage: `url("${url}")`, backgroundSize: size, backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }
      : { background: '#000' }
  }
  return { background: '#000' }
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
  reserve: boolean
}> = ({ text, values, timerSeconds, reserve }) => (
  <>
    {messageParts(text).map((part, i) =>
      part.kind === 'text' ? (
        <React.Fragment key={i}>{part.text}</React.Fragment>
      ) : part.kind === 'field' ? (
        <React.Fragment key={i}>{fieldValue(values, part.name)}</React.Fragment>
      ) : part.token === 'timer' ? (
        <LiveValue key={i} token="timer" value={formatTimer(timerSeconds)} reserve={reserve} />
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
  deps: unknown[]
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
  useLayoutEffect(() => {
    const outer = outerRef.current
    if (!outer || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setResizes((n) => n + 1))
    ro.observe(outer)
    return () => ro.disconnect()
  }, [outerRef])

  useLayoutEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer || !inner) return
    if (mode === 'off') {
      inner.style.fontSize = `${base}px`
      // Painted as authored: no anchor shift left behind by an earlier fit.
      inner.style.top = '0px'
      setSize(base)
      return
    }
    setSize(fitFontSize(outer, inner, base, { grow: mode === 'both' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, resizes])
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
}> = ({ layer, scale, editing, onEditText, clock, message, timerSeconds }) => {
  const scroll = editing ? null : activeScroll(layer)
  if (scroll) {
    const words = scrollingText(message ? message.text : layer.text, scroll)
    const body = message ? (
      <MessageBody text={words} values={message.values} timerSeconds={timerSeconds} reserve />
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
}> = ({ layer: authored, scale, editing, onEditText, message, timerSeconds }) => {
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
  ])

  const css = textStyleToCss(layer.style, scale)

  if (editing && onEditText) {
    return (
      <textarea
        autoFocus
        value={layer.text}
        onChange={(e) => onEditText(layer.id, e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          ...css,
          width: '100%',
          height: '100%',
          border: '1px solid rgba(255,255,255,.45)',
          background: 'rgba(0,0,0,.25)',
          resize: 'none',
          outline: 0,
          fontSize: baseSize * scale,
          display: 'block'
        }}
      />
    )
  }

  return (
    <div
      ref={boxRef}
      style={{
        ...css,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        opacity: layer.style.boxBackground ? layer.style.boxOpacity / 100 : undefined
      }}
    >
      <div
        ref={innerRef}
        style={{
          fontSize: fitted,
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
    </div>
  )
}

const LayerView: React.FC<{
  layer: Layer
  scale: number
  timerSeconds: number
  timerLabel?: string
  timerActive: boolean
  resolveAsset?: (id: string) => string | undefined
  editing: boolean
  onEditText?: (id: string, text: string) => void
  clock?: number
  message?: { text: string; values: Record<string, string> }
}> = ({ layer, scale, timerSeconds, timerLabel, timerActive, resolveAsset, editing, onEditText, clock, message }) => {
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
        />
      )

    case 'timer': {
      if (layer.hideWhenInactive && !timerActive) return null
      const overrun = timerSeconds < 0
      const value =
        layer.format === 'hms'
          ? new Date(Math.abs(timerSeconds) * 1000).toISOString().slice(11, 19)
          : timerDisplay(timerSeconds)
      const css = textStyleToCss(layer.style, scale)
      return (
        <div
          style={{
            ...css,
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            fontFamily: "'Geist Mono', monospace",
            fontVariantNumeric: 'tabular-nums',
            color: overrun && layer.onOverrun === 'color' ? '#e5484d' : layer.style.color,
            animation: overrun && layer.onOverrun === 'blink' ? 'pulse 1s infinite' : undefined
          }}
        >
          {layer.showSessionName && timerLabel && (
            <span style={{ fontSize: (layer.style.fontSize ?? 220) * scale * 0.18, opacity: 0.7 }}>{timerLabel}</span>
          )}
          <span style={{ fontSize: (layer.style.fontSize ?? 220) * scale }}>
            {timerSeconds <= 0 && layer.onEnd === 'hide' && !overrun ? '' : value}
          </span>
        </div>
      )
    }

    case 'html':
      return (
        <div
          style={{ width: '100%', height: '100%', overflow: 'hidden' }}
          // The HTML layer is authored by the operator in their own app; this is
          // the documented purpose of the layer type.
          dangerouslySetInnerHTML={{ __html: `<style>${layer.css}</style>${layer.html}` }}
        />
      )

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

    case 'shape': {
      const radius =
        layer.shape === 'circle' || layer.shape === 'ellipse' ? '50%' : `${layer.radius * scale}px`
      if (layer.shape === 'triangle' || layer.shape === 'star' || layer.shape === 'arrow') {
        const clip =
          layer.shape === 'triangle'
            ? 'polygon(50% 0%, 100% 100%, 0% 100%)'
            : layer.shape === 'arrow'
              ? 'polygon(0% 30%, 60% 30%, 60% 0%, 100% 50%, 60% 100%, 60% 70%, 0% 70%)'
              : 'polygon(50% 0%,61% 35%,98% 35%,68% 57%,79% 91%,50% 70%,21% 91%,32% 57%,2% 35%,39% 35%)'
        return <div style={{ width: '100%', height: '100%', background: layer.fill, clipPath: clip }} />
      }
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
      const common: React.CSSProperties = {
        width: '100%',
        height: '100%',
        objectFit: layer.fit,
        borderRadius: layer.radius * scale
      }
      return layer.kind === 'image' ? (
        <img src={url} alt="" style={common} draggable={false} />
      ) : (
        <video src={url} style={common} autoPlay={layer.autoplay} loop={layer.loop} muted={layer.muted} playsInline />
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
  resolveAsset,
  transparency,
  selectedLayerId,
  onSelectLayer,
  onLayerPointerDown,
  showSafeArea,
  editingLayerId,
  onEditText,
  clock,
  message,
  className,
  style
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
  const videoBg =
    slide.background.type === 'video'
      ? slide.background.assetId
        ? resolveAsset?.(slide.background.assetId)
        : slide.background.value
      : undefined

  return (
    <div
      className={className}
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        ...background,
        ...style
      }}
    >
      {videoBg && (
        <video
          src={videoBg}
          autoPlay={slide.background.autoplay !== false}
          loop={slide.background.loop !== false}
          muted={slide.background.muted !== false}
          playsInline
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: slide.background.fit ?? 'cover' }}
        />
      )}
      {typeof slide.background.dim === 'number' && slide.background.dim > 0 && (
        <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${slide.background.dim})` }} />
      )}

      {showSafeArea && (
        <div style={{ position: 'absolute', inset: '6%', border: '1px dashed rgba(255,255,255,.15)', pointerEvents: 'none' }} />
      )}

      {slide.layers
        .filter((l) => l.visible)
        .map((layer) => (
          <div
            key={layer.id}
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
            <LayerView
              layer={layer}
              scale={scale}
              timerSeconds={timerSeconds}
              timerLabel={timerLabel}
              timerActive={timerActive}
              resolveAsset={resolveAsset}
              editing={editingLayerId === layer.id}
              onEditText={onEditText}
              clock={clock}
              message={message && layer.id === messageLayerId ? message : undefined}
            />
          </div>
        ))}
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
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setW(entry.contentRect.width))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={ref} style={{ width: '100%', position: 'relative' }}>
      {w > 0 && <SlideView {...props} width={w} />}
    </div>
  )
}
