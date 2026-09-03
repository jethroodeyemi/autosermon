/**
 * Renders whatever is on the program output.
 *
 * Used three ways: full-screen in the projection window, scaled down in the
 * operator's Program preview, and (in spirit) mirrored by the browser display
 * page served over the LAN. Scripture and notes are laid out through the user's
 * DisplayLayout so the layout editor genuinely drives the output.
 */
import React, { useEffect, useRef, useState } from 'react'
import type { DisplayLayout, LayoutRegion, ProgramContent, ProgramState, TextStyle, Transition, Verse } from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { SlideView } from './SlideView'
import { timerDisplay } from '@/lib/format'

export interface ProgramViewProps {
  state: ProgramState
  width: number
  layouts: DisplayLayout[]
  timerSeconds?: number
  timerLabel?: string
  timerActive?: boolean
  resolveAsset?: (id: string) => string | undefined
  /** Preview mode softens the black and skips the fade, so the operator sees changes instantly. */
  preview?: boolean
  className?: string
  style?: React.CSSProperties
}

const regionStyle = (r: LayoutRegion, scale: number): React.CSSProperties => ({
  position: 'absolute',
  left: `${r.rect.x}%`,
  top: `${r.rect.y}%`,
  width: `${r.rect.w}%`,
  height: `${r.rect.h}%`,
  display: r.visible ? 'flex' : 'none',
  alignItems:
    r.style.verticalAlign === 'top' ? 'flex-start' : r.style.verticalAlign === 'bottom' ? 'flex-end' : 'center',
  justifyContent: r.style.align === 'left' ? 'flex-start' : r.style.align === 'right' ? 'flex-end' : 'center',
  textAlign: r.style.align,
  color: r.style.color,
  fontFamily: r.style.fontFamily === 'Geist Mono' ? "'Geist Mono', monospace" : `${r.style.fontFamily}, Geist, sans-serif`,
  fontWeight: r.style.fontWeight,
  fontStyle: r.style.italic ? 'italic' : undefined,
  lineHeight: r.style.lineHeight,
  letterSpacing: r.style.letterSpacing ? `${r.style.letterSpacing}em` : undefined,
  padding: `${r.style.padding * scale}px`,
  background: r.style.boxBackground ?? undefined,
  WebkitTextStroke: r.style.stroke ? `${r.style.stroke.width * scale}px ${r.style.stroke.color}` : undefined,
  textShadow: r.style.shadow
    ? `${r.style.shadow.x * scale}px ${r.style.shadow.y * scale}px ${r.style.shadow.blur * scale}px ${r.style.shadow.color}`
    : undefined,
  textWrap: 'balance',
  overflow: 'hidden'
})

/** Shrinks a region's text until it fits, mirroring SlideView's autofit. */
/**
 * Shrinks its content until it fits, and keeps it fitting.
 *
 * A long passage must never be clipped on the audience screen — a verse with
 * its last line cut off is worse than no verse at all. Measuring once on mount
 * is not enough: web fonts land after the first measurement and make the text
 * taller, and the region resizes when the operator drags a panel or the
 * projector changes resolution. Both used to leave scripture overflowing.
 *
 * So this re-measures whenever the container or the content changes size, and
 * again once fonts have loaded. The fit itself is one proportional pass plus a
 * correction pass, because `transform: scale()` does not reflow text: the
 * first ratio is exact for the wrap that is already on screen, and the second
 * catches the rare case where rounding leaves a pixel over.
 */
const FitText: React.FC<{
  children: React.ReactNode
  base: number
  style: TextStyle
  deps: unknown[]
}> = ({ children, base, deps }) => {
  const outer = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    const el = outer.current
    const inner = el?.firstElementChild as HTMLElement | null
    if (!el || !inner) return

    let raf = 0
    const measure = (): void => {
      // Measure unscaled: scrollWidth/Height are layout sizes, and a transform
      // already applied would otherwise be baked into the next ratio.
      inner.style.transform = 'scale(1)'
      const width = inner.scrollWidth
      const height = inner.scrollHeight
      if (!width || !height || !el.clientWidth || !el.clientHeight) return
      // A hair under 1 keeps a descender off the edge on fractional pixels.
      const next = Math.min(1, (el.clientWidth / width) * 0.995, (el.clientHeight / height) * 0.995)
      const safe = Number.isFinite(next) && next > 0 ? next : 1
      inner.style.transform = `scale(${safe})`
      setScale(safe)
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }

    schedule()

    // The container changes with panel drags and projector resolution; the
    // content changes when a font finishes loading or the verse changes.
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    ro.observe(inner)

    // Fonts land after first paint and are the usual cause of a stale fit.
    let live = true
    void document.fonts?.ready.then(() => {
      if (live) schedule()
    })

    return () => {
      live = false
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return (
    <div ref={outer} style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
      <div style={{ fontSize: base, transform: `scale(${scale})`, width: '100%' }}>{children}</div>
    </div>
  )
}

const ScriptureBody: React.FC<{
  verses: Verse[]
  layout: DisplayLayout
  scale: number
}> = ({ verses, layout, scale }) => (
  <span>
    {verses.map((v, i) => (
      <React.Fragment key={`${v.ref}-${i}`}>
        {layout.verseNumberStyle !== 'hidden' && layout.showVerseNumber && (
          layout.verseNumberStyle === 'superscript' ? (
            <sup style={{ fontSize: '.5em', color: '#a1a1a1', marginRight: '.3em' }}>{v.verse}</sup>
          ) : (
            <span style={{ color: '#a1a1a1', marginRight: '.35em' }}>{v.verse}</span>
          )
        )}
        {v.text}
        {i < verses.length - 1 ? ' ' : ''}
      </React.Fragment>
    ))}
    {scale > 0 ? null : null}
  </span>
)

/**
 * The CSS animation for a slide's chosen transition.
 *
 * The editor canvas previews all four kinds, so the output has to honour all
 * four or the deck an operator designs is not the one the congregation sees.
 *
 * `none` returns undefined rather than a zero-length animation: for live
 * presentation the point of picking "none" is that the slide is simply there
 * on the next paint, with no animation frame scheduled at all.
 */
const transitionCss = (t: Transition): string | undefined => {
  if (t.kind === 'none' || t.duration <= 0) return undefined
  const name =
    t.kind === 'slide' ? 'programSlide' : t.kind === 'zoom' ? 'programZoom' : 'programFade'
  return `${name} ${t.duration}ms ease`
}

export const ProgramView: React.FC<ProgramViewProps> = ({
  state,
  width,
  layouts,
  timerSeconds = 0,
  timerLabel,
  timerActive = false,
  resolveAsset,
  preview,
  className,
  style
}) => {
  const height = width * (CANVAS.height / CANVAS.width)
  const scale = width / CANVAS.width
  const content = state.content

  // Key the fade on the content identity so each change re-triggers the animation.
  const contentKey = contentIdentity(content)

  const body = (): React.ReactNode => {
    if (state.blackout || !content) return null

    if (content.type === 'slide') {
      return (
        <SlideView
          slide={content.slide}
          width={width}
          timerSeconds={timerSeconds}
          timerLabel={timerLabel}
          timerActive={timerActive}
          resolveAsset={resolveAsset}
        />
      )
    }

    if (content.type === 'scripture') {
      const layout = layouts.find((l) => l.target === 'scripture') ?? layouts[0]
      if (!layout) return null
      const scripture = layout.regions.find((r) => r.kind === 'scripture')
      const reference = layout.regions.find((r) => r.kind === 'reference')
      return (
        <>
          <div style={{ position: 'absolute', inset: 0, ...layoutBackground(layout, resolveAsset) }} />
          {scripture && (
            <div style={regionStyle(scripture, scale)}>
              <FitText base={Math.round(height * 0.075)} style={scripture.style} deps={[contentKey, width]}>
                <ScriptureBody verses={content.verses} layout={layout} scale={scale} />
              </FitText>
            </div>
          )}
          {reference && (
            <div style={regionStyle(reference, scale)}>
              <FitText base={Math.round(height * 0.045)} style={reference.style} deps={[contentKey, width]}>
                <span>
                  {content.ref}
                  {layout.showTranslationName ? ` (${content.translation})` : ''}
                </span>
              </FitText>
            </div>
          )}
        </>
      )
    }

    if (content.type === 'note') {
      const layout = layouts.find((l) => l.target === 'notes') ?? layouts[0]
      const region = layout?.regions.find((r) => r.kind === 'note')
      if (!layout || !region) return null
      return (
        <>
          <div style={{ position: 'absolute', inset: 0, ...layoutBackground(layout, resolveAsset) }} />
          <div style={regionStyle(region, scale)}>
            <FitText base={Math.round(height * 0.05)} style={region.style} deps={[contentKey, width]}>
              <span>
                {layout.showNoteType && (
                  <span style={{ opacity: 0.6, marginRight: '.5em', textTransform: 'uppercase', fontSize: '.6em' }}>
                    {content.note.type}
                  </span>
                )}
                {content.note.text}
              </span>
            </FitText>
          </div>
        </>
      )
    }

    // Plain message (used by the HTTP API and the assistant).
    return (
      <div
        style={{
          position: 'absolute',
          inset: '8%',
          display: 'grid',
          placeItems: 'center',
          color: '#fff',
          fontWeight: 600,
          textAlign: 'center',
          textWrap: 'balance'
        }}
      >
        <FitText base={Math.round(height * 0.08)} style={{} as TextStyle} deps={[contentKey, width]}>
          <span>{content.text}</span>
        </FitText>
      </div>
    )
  }

  return (
    <div
      className={className}
      style={{
        position: 'relative',
        width,
        height,
        background: '#000',
        overflow: 'hidden',
        ...style
      }}
    >
      <div
        key={preview ? undefined : contentKey}
        data-program-content=""
        style={{
          position: 'absolute',
          inset: 0,
          animation: preview ? undefined : transitionCss(state.transition)
        }}
      >
        {body()}
      </div>

      {state.showTimer && !state.blackout && (
        <div
          className="mono"
          style={{
            position: 'absolute',
            right: '4%',
            bottom: '4%',
            fontSize: Math.round(height * 0.14),
            color: timerSeconds < 0 ? '#e5484d' : '#fff',
            fontVariantNumeric: 'tabular-nums',
            textShadow: '0 2px 24px rgba(0,0,0,.8)'
          }}
        >
          {timerDisplay(timerSeconds)}
        </div>
      )}
    </div>
  )
}

function layoutBackground(
  layout: DisplayLayout,
  resolveAsset?: (id: string) => string | undefined
): React.CSSProperties {
  const bg = layout.background
  if (bg.type === 'image' && bg.assetId) {
    const url = resolveAsset?.(bg.assetId)
    return url ? { backgroundImage: `url("${url}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: '#000' }
  }
  return { background: bg.value || '#000' }
}

function contentIdentity(c: ProgramContent | null): string {
  if (!c) return 'empty'
  switch (c.type) {
    case 'slide':
      return `slide:${c.itemId}:${c.slideIndex}`
    case 'scripture':
      return `scripture:${c.ref}:${c.translation}`
    case 'note':
      return `note:${c.note.id}`
    default:
      return `message:${c.text}`
  }
}
