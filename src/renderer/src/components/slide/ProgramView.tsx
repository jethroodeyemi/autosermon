/**
 * Renders whatever is on the program output.
 *
 * Used three ways: full-screen in the projection window, scaled down in the
 * operator's Program preview, and (in spirit) mirrored by the browser display
 * page served over the LAN. Scripture and notes are laid out through the user's
 * DisplayLayout so the layout editor genuinely drives the output.
 */
import React, { useEffect, useRef, useState } from 'react'
import type { DisplayLayout, LayoutRegion, ProgramContent, ProgramState, Transition, Verse } from '@shared/types'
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

/**
 * Floor and precision of the fit.
 *
 * The floor is 1px, not a readable size: the operator's Program preview is a
 * few hundred pixels wide, and a nine-verse passage there genuinely needs
 * two-point text. An unreadable thumbnail is a thumbnail; a clipped one is a
 * bug. The audience output has the whole projector and never comes near this.
 */
const FIT_MIN_PX = 1
const FIT_STEPS = 12
/** Only float noise, so an accepted size cannot hide a visible pixel of overflow. */
const FIT_EPSILON = 0.01

/**
 * The painted bounds of an element's text, ink included.
 *
 * `scrollHeight` reports line boxes, and ink escapes them: a raised `<sup>`
 * verse number sits above its line box and descenders hang below theirs. The
 * union of the range rectangles is what the audience actually sees.
 */
const inkBounds = (el: HTMLElement): { top: number; bottom: number; left: number; right: number } => {
  const box = el.getBoundingClientRect()
  let top = box.top
  let bottom = box.bottom
  let left = box.left
  let right = box.right
  const range = document.createRange()
  range.selectNodeContents(el)
  for (const r of range.getClientRects()) {
    if (!r.width && !r.height) continue
    top = Math.min(top, r.top)
    bottom = Math.max(bottom, r.bottom)
    left = Math.min(left, r.left)
    right = Math.max(right, r.right)
  }
  return { top, bottom, left, right }
}

/**
 * Sizes its content until it fits, and keeps it fitting.
 *
 * A verse with its last line cut off is worse than no verse at all, so this
 * fits by font size rather than by `transform: scale()`.
 *
 * A transform is paint-only: the element keeps its unscaled layout box. CSS
 * box alignment refuses to push an overflowing item off the start edge, so an
 * unscaled box taller than its container is *not* centred by
 * `place-items: center` — it is pinned to the top and hangs off the bottom.
 * The scale then applies about that box's centre, which is lower than the
 * container's, and the shrunken text lands low. Haggai 2:16 fitted to 418px
 * inside a 424px region and still lost its last line, because it was painted
 * 31px too far down. Changing the font size reflows for real, so the box the
 * aligner centres is the box the congregation sees.
 *
 * The search only ever applies a size it has watched fit, so a bad estimate
 * costs sharpness rather than a line of scripture.
 */
const FitText: React.FC<{
  children: React.ReactNode
  base: number
  deps: unknown[]
}> = ({ children, base, deps }) => {
  const outer = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(base)

  useEffect(() => {
    const el = outer.current
    const inner = el?.firstElementChild as HTMLElement | null
    if (!el || !inner) return

    let raf = 0
    const fit = (): void => {
      if (!el.clientWidth || !el.clientHeight) return

      const fitsAt = (px: number): boolean => {
        inner.style.fontSize = `${px}px`
        // Reading geometry below forces the reflow this measurement needs.
        const box = el.getBoundingClientRect()
        const ink = inkBounds(inner)
        return (
          ink.top >= box.top - FIT_EPSILON &&
          ink.bottom <= box.bottom + FIT_EPSILON &&
          ink.left >= box.left - FIT_EPSILON &&
          ink.right <= box.right + FIT_EPSILON &&
          inner.scrollWidth <= el.clientWidth + 1
        )
      }

      let best = FIT_MIN_PX
      if (fitsAt(base)) {
        best = base
      } else {
        let lo = FIT_MIN_PX
        let hi = base
        for (let i = 0; i < FIT_STEPS && hi - lo > 0.5; i++) {
          const mid = (lo + hi) / 2
          if (fitsAt(mid)) {
            best = mid
            lo = mid
          } else {
            hi = mid
          }
        }
      }
      inner.style.fontSize = `${best}px`
      setSize(best)
      // Marks the fit as done so a test can wait for it instead of guessing at
      // a delay — the fit runs on a rAF and again once fonts resolve.
      el.dataset.fit = 'settled'
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      el.dataset.fit = 'pending'
      raf = requestAnimationFrame(fit)
    }

    schedule()

    // Only the container is watched. The content's size is this effect's own
    // output now, so observing it would feed the fit back into itself.
    const ro = new ResizeObserver(schedule)
    ro.observe(el)

    // A font landing after first paint changes the metrics the fit was built on.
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
  }, [base, ...deps])

  return (
    <div
      ref={outer}
      data-fit="pending"
      style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', overflow: 'hidden' }}
    >
      <div style={{ fontSize: size, width: '100%' }}>{children}</div>
    </div>
  )
}

const ScriptureBody: React.FC<{
  verses: Verse[]
  layout: DisplayLayout
}> = ({ verses, layout }) => (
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
              <FitText base={Math.round(height * 0.075)} deps={[contentKey, width]}>
                <ScriptureBody verses={content.verses} layout={layout} />
              </FitText>
            </div>
          )}
          {reference && (
            <div style={regionStyle(reference, scale)}>
              <FitText base={Math.round(height * 0.045)} deps={[contentKey, width]}>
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
            <FitText base={Math.round(height * 0.05)} deps={[contentKey, width]}>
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
        <FitText base={Math.round(height * 0.08)} deps={[contentKey, width]}>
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
