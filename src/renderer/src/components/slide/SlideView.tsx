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
import type { Background, Layer, Slide, TextStyle } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { timerDisplay } from '@/lib/format'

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

const bgStyle = (bg: Background, resolveAsset?: (id: string) => string | undefined): React.CSSProperties => {
  if (bg.type === 'solid') return { background: bg.value }
  if (bg.type === 'gradient') return { background: bg.value }
  if (bg.type === 'image') {
    const url = bg.assetId ? resolveAsset?.(bg.assetId) : bg.value
    return url
      ? { backgroundImage: `url("${url}")`, backgroundSize: bg.fit ?? 'cover', backgroundPosition: 'center' }
      : { background: '#000' }
  }
  return { background: '#000' }
}

const textStyleToCss = (st: TextStyle, scale: number): React.CSSProperties => ({
  fontFamily: st.fontFamily === 'Geist Mono' ? "'Geist Mono', monospace" : `${st.fontFamily}, Geist, sans-serif`,
  fontWeight: st.fontWeight,
  fontStyle: st.italic ? 'italic' : 'normal',
  textDecoration: [st.underline && 'underline', st.strikethrough && 'line-through'].filter(Boolean).join(' ') || 'none',
  color: st.color,
  textAlign: st.align,
  lineHeight: st.lineHeight,
  letterSpacing: st.letterSpacing ? `${st.letterSpacing}em` : undefined,
  textTransform: st.textTransform === 'none' ? undefined : st.textTransform,
  padding: st.padding * scale,
  justifyContent: st.verticalAlign === 'top' ? 'flex-start' : st.verticalAlign === 'bottom' ? 'flex-end' : 'center',
  background: st.boxBackground ?? undefined,
  WebkitTextStroke: st.stroke ? `${st.stroke.width * scale}px ${st.stroke.color}` : undefined,
  textShadow: st.shadow
    ? `${st.shadow.x * scale}px ${st.shadow.y * scale}px ${st.shadow.blur * scale}px ${st.shadow.color}`
    : undefined
})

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
 * Shrink-to-fit. Text is laid out at its natural size, then scaled down until it
 * fits its box. Runs in a layout effect so there is no visible reflow.
 */
function useAutofit(
  ref: React.RefObject<HTMLDivElement>,
  enabled: boolean,
  deps: unknown[]
): number {
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    if (!enabled) {
      setScale(1)
      return
    }
    const el = ref.current
    if (!el) return
    const inner = el.firstElementChild as HTMLElement | null
    if (!inner) return
    inner.style.transform = 'scale(1)'
    const available = { w: el.clientWidth, h: el.clientHeight }
    const needed = { w: inner.scrollWidth, h: inner.scrollHeight }
    if (needed.w === 0 || needed.h === 0 || available.w === 0) return
    const next = Math.min(1, available.w / needed.w, available.h / needed.h)
    setScale(Number.isFinite(next) && next > 0 ? next : 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return scale
}

const TextLayerView: React.FC<{
  layer: Extract<Layer, { kind: 'text' }>
  scale: number
  editing: boolean
  onEditText?: (id: string, text: string) => void
}> = ({ layer, scale, editing, onEditText }) => {
  const boxRef = useRef<HTMLDivElement>(null)
  const baseSize = layer.style.fontSize ?? Math.round(CANVAS.height * 0.075)
  const fit = useAutofit(boxRef, layer.style.autofit !== 'off', [
    layer.text,
    layer.rect.w,
    layer.rect.h,
    baseSize,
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
        style={{
          fontSize: baseSize * scale,
          transform: `scale(${fit})`,
          transformOrigin:
            `${layer.style.align === 'left' ? 'left' : layer.style.align === 'right' ? 'right' : 'center'} ` +
            `${layer.style.verticalAlign === 'top' ? 'top' : layer.style.verticalAlign === 'bottom' ? 'bottom' : 'center'}`,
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
        {layer.style.list === 'none'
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
}> = ({ layer, scale, timerSeconds, timerLabel, timerActive, resolveAsset, editing, onEditText }) => {
  switch (layer.kind) {
    case 'text':
      return <TextLayerView layer={layer} scale={scale} editing={editing} onEditText={onEditText} />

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
  selectedLayerId,
  onSelectLayer,
  onLayerPointerDown,
  showSafeArea,
  editingLayerId,
  onEditText,
  className,
  style
}) => {
  const scale = width / CANVAS.width
  const height = width * (CANVAS.height / CANVAS.width)
  const background = useMemo(() => bgStyle(slide.background, resolveAsset), [slide.background, resolveAsset])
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
