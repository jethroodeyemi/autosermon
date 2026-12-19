/**
 * Renders whatever is on the program output.
 *
 * Used three ways: full-screen in the projection window, scaled down in the
 * operator's Program preview, and (in spirit) mirrored by the browser display
 * page served over the LAN. Scripture and notes are laid out through the user's
 * DisplayLayout so the layout editor genuinely drives the output.
 */
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  Background,
  DisplayLayout,
  Id,
  LayoutRegion,
  Output,
  ProgramContent,
  ProgramState,
  Slide,
  SoundLayer,
  Theme,
  Transition,
  Verse
} from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { coerceOutputLayers, soundOutputsOf } from '@shared/props'
import { messageParts } from '@shared/messages'
import { backgroundSizeOf, layeredFit } from '@shared/media-fit'
import { SlideView, backgroundMedia, bgStyle, type SlideViewProps } from './SlideView'
import { HeardOnly, MediaFrame, SilentMedia, SlideSound, whenSeen } from './MediaFrame'
import { LiveInput, VideoInputs } from './LiveInput'
import { OverlayStack, type OverlayPhase } from './OverlayStack'
import { useLeavingSlide } from './useLeavingSlide'
import { noteSlide, readingOf, themeAfter, verseSlide } from '@shared/verse-slide'
import { exitSpan, movesByItself } from '@shared/motion'
import { shownLayers } from '@shared/visibility'
import { backgroundPart, coverKey, slideParts, solidBackground, type SolidPart } from '@shared/cover'
import type { MediaUp } from './handover'
import { stillBackground, stillVideo, useStills, type Stills } from './posters'
import { useMediaHandover } from './useMediaHandover'
import { useSlideHandover } from './useSlideHandover'
import { fitFontSize, regionFontBase } from '@/lib/fit'
import { applyThemeToSlide } from '@/lib/theme'
import { timerDisplay } from '@/lib/format'

export interface ProgramViewProps {
  state: ProgramState
  width: number
  layouts: DisplayLayout[]
  /**
   * Which surface this is painting.
   *
   * Content is decided once for the whole building; how it looks belongs to
   * the output — its own layouts, its own theme, its own blackout, its own
   * timer. Null means
   * the program's own settings, which is what the operator's preview uses
   * when it is not mirroring a particular screen.
   */
  output?: Output | null
  /**
   * Themes available to this window, so an output's theme can be resolved.
   * Omitted where no output theme is in play, which costs nothing.
   */
  themes?: Theme[]
  timerSeconds?: number
  timerLabel?: string
  timerActive?: boolean
  /** "Hide from display" on the Timer screen: the corner countdown stays off every screen. */
  timerHidden?: boolean
  resolveAsset?: (id: string) => string | undefined
  /** Preview mode softens the black and skips the fade, so the operator sees changes instantly. */
  preview?: boolean
  /**
   * Nothing in it plays or opens a camera: videos are drawn from their poster
   * frame (SlideView's `still`). For a picture of a screen that is switched
   * off, or of what comes next, where a decoder each is wasted.
   */
  still?: boolean
  /**
   * The screen whose window this is, in an audience window: each layer's
   * clips make their sound only on the screen the program names for it
   * (ProgramState.soundOutputs). Absent, every clip sounds unless SilentMedia
   * says otherwise.
   */
  soundAs?: Id | null
  /**
   * The screen plugged into a switcher for its graphics (Settings › Stream):
   * told whether a look fills it edge to edge, once its entrances have
   * played, and told it no longer does the moment the content changes, so
   * the switcher can take the picture straight and give it back to the key.
   */
  onCover?: (covered: boolean) => void
  /**
   * On that screen, a camera from the capture device carrying the switcher's
   * program would show the screen inside itself: it is drawn in the
   * screen's background colour, and the switcher's key shows its own picture
   * there instead.
   */
  keyHole?: { device: string; index: number } | null
  className?: string
  style?: React.CSSProperties
}

const trackingOf =(r: LayoutRegion): React.CSSProperties['letterSpacing'] =>
  r.style.letterSpacing ? `${r.style.letterSpacing}em` : undefined

/** Where a region holds its text top to bottom, as FitText's grid aligns it (the layout editor's RegionBox does the same). */
const anchorOf = (r: LayoutRegion): 'start' | 'center' | 'end' =>
  r.style.verticalAlign === 'top' ? 'start' : r.style.verticalAlign === 'bottom' ? 'end' : 'center'

const decorationOf = (r: LayoutRegion): string | undefined =>
  [r.style.underline ? 'underline' : null, r.style.strikethrough ? 'line-through' : null].filter(Boolean).join(' ') ||
  undefined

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
  // Tracking is set on FitText's inner element instead, where the fitted
  // font size actually lands — not here, where ems would be of whatever
  // font size this box inherits.
  // Older layouts may not carry these two; absent is none, as the editor reads it.
  textTransform: r.style.textTransform && r.style.textTransform !== 'none' ? r.style.textTransform : undefined,
  textDecoration: decorationOf(r),
  padding: `${r.style.padding * scale}px`,
  background: r.style.boxBackground ?? undefined,
  borderRadius: r.style.boxBackground && r.style.boxRadius ? r.style.boxRadius * scale : undefined,
  WebkitTextStroke: r.style.stroke ? `${r.style.stroke.width * scale}px ${r.style.stroke.color}` : undefined,
  textShadow: r.style.shadow
    ? `${r.style.shadow.x * scale}px ${r.style.shadow.y * scale}px ${r.style.shadow.blur * scale}px ${r.style.shadow.color}`
    : undefined,
  textWrap: 'balance',
  overflow: 'hidden'
})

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
 *
 * `align` is the region's vertical align. This box fills the region, so the
 * region's own alignment cannot move the text; it has to be this grid's, which
 * is also where fitFontSize reads the anchor it puts the ink against.
 *
 * New words are fitted before the frame that shows them is painted (a layout
 * effect), as a slide's words are (SlideView's useAutofit). Fitted on the next
 * animation frame instead, a verse that followed another verse was painted at
 * the size the last one fitted, cut off or too small, for a frame or two, and
 * the verse at its own size came that much later (17 Dec). A box resized or a
 * face arriving later is still fitted on the next frame.
 */
const FitText: React.FC<{
  children: React.ReactNode
  base: number
  align?: 'start' | 'center' | 'end'
  /** In ems of the fitted size, so it is set on this inner element, not the box around it. */
  letterSpacing?: React.CSSProperties['letterSpacing']
  deps: unknown[]
}> = ({ children, base, align = 'center', letterSpacing, deps }) => {
  const outer = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(base)

  useLayoutEffect(() => {
    const el = outer.current
    const inner = el?.firstElementChild as HTMLElement | null
    if (!el || !inner) return

    let raf = 0
    /** The box the words were last fitted in. */
    let fitted = { w: -1, h: -1 }
    const fit = (): void => {
      if (!el.clientWidth || !el.clientHeight) return

      const best = fitFontSize(el, inner, base)
      fitted = { w: el.clientWidth, h: el.clientHeight }
      setSize(best)
      el.dataset.fit = 'settled'
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      el.dataset.fit = 'pending'
      raf = requestAnimationFrame(fit)
    }

    // Now, before this frame is painted: the new words come up at their own size.
    el.dataset.fit = 'pending'
    fit()

    // Only the container is watched. The content's size is this effect's own
    // output now, so observing it would feed the fit back into itself. The box
    // reported at the size it was just fitted in (as it is first watched) is
    // not a change.
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === fitted.w && el.clientHeight === fitted.h) return
      schedule()
    })
    ro.observe(el)

    // A face landing after the fit changes the metrics it was made in: one these
    // words asked for as they were laid out, or any still on its way.
    const fonts = document.fonts
    const faceLanded = (): void => schedule()
    fonts?.addEventListener?.('loadingdone', faceLanded)

    return () => {
      fonts?.removeEventListener?.('loadingdone', faceLanded)
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, align, ...deps])

  return (
    <div
      ref={outer}
      data-fit="pending"
      style={{
        width: '100%',
        height: '100%',
        display: 'grid',
        alignItems: align,
        justifyItems: 'center',
        overflow: 'hidden'
      }}
    >
      <div style={{ fontSize: size, letterSpacing, width: '100%' }}>{children}</div>
    </div>
  )
}

const ScriptureBody: React.FC<{
  verses: Verse[]
  layout: DisplayLayout
  /** A licensed translation's abbreviation, when no reference is shown to carry it. */
  attribution?: string
}> = ({ verses, layout, attribution }) => (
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
    {attribution && <span style={{ opacity: 0.7, fontSize: '.6em', marginLeft: '.4em' }}>({attribution})</span>}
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

/** The pictures a slide paints: its background's and its picture layers'. */
const pictureUrls = (slide: Slide, resolveAsset?: (id: string) => string | undefined): string[] => {
  const urls: string[] = []
  const bg = slide.background
  if (bg.type === 'image') {
    const url = bg.assetId ? resolveAsset?.(bg.assetId) : bg.value
    if (url) urls.push(url)
  }
  for (const layer of slide.layers) {
    if (layer.kind !== 'image') continue
    const url = layer.assetId ? resolveAsset?.(layer.assetId) : layer.url
    if (url) urls.push(url)
  }
  return urls
}

/** Pictures read and decoded off screen, held so they are not let go. */
const decoded = (urls: string[]): HTMLImageElement[] =>
  urls.map((url) => {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    void img.decode().catch(() => undefined)
    return img
  })

/** How many slides up, the one up now first, keep their pictures decoded besides the next. */
const KEPT_SLIDES = 2

/**
 * The next slide's pictures, read and decoded before it goes live; and the
 * slide up's and the one before it, kept decoded after they come down.
 *
 * A picture was read and decoded only once its slide was on the screen, so
 * on a MacBook a slide's pictures were still arriving as it faded in and the
 * change flickered (8 Oct). Decoded while the slide before it is up, the same
 * picture paints at once. Held until the slide after, so they are not let go.
 *
 * A sermon deck's slide comes back after the verse that took the screen from
 * it, and the preacher goes back one: those pictures had been let go with
 * their slide, and were decoded again as they were painted, a frame or two
 * late (17 Dec, 21 replayed services: 54 of 246 deck slides shown). The last
 * two slides up keep theirs, through verses and clears, until two others
 * have been up.
 */
const usePredecoded = (
  content: ProgramState['content'],
  next: ProgramState['next'],
  theme: Theme | null,
  resolveAsset: ((id: string) => string | undefined) | undefined,
  skip: boolean
): void => {
  const held = useRef<HTMLImageElement[]>([])
  const kept = useRef<Array<{ key: string; images: HTMLImageElement[] }>>([])
  useEffect(() => {
    if (skip || next?.type !== 'slide') return
    held.current = decoded(pictureUrls(applyThemeToSlide(next.slide, theme), resolveAsset))
  }, [next, theme, resolveAsset, skip])
  useEffect(() => {
    // A verse, a note or nothing up leaves the slides' pictures where they are.
    if (skip || content?.type !== 'slide') return
    const urls = pictureUrls(applyThemeToSlide(content.slide, theme), resolveAsset)
    const key = `${content.itemId}:${content.slideIndex}|${urls.join('|')}`
    if (kept.current[0]?.key === key) return
    const again = kept.current.find((k) => k.key === key)
    const up = again ?? { key, images: decoded(urls) }
    kept.current = [up, ...kept.current.filter((k) => k !== again)].slice(0, KEPT_SLIDES)
  }, [content, theme, resolveAsset, skip])
}

/**
 * The pictures of the slide after the next one, read in but not decoded.
 *
 * A deck that skips a slide put it up with its pictures still being read: the
 * slide came up with an empty picture, and the picture a frame or more later
 * (17 Dec: 4 of 246 deck slides shown over 21 replayed services). Read in
 * while the slide two before it is up, the picture is in the window when it
 * goes up and is painted with it. Not decoded, so it costs the file's bytes
 * and not a decoded picture's memory; kept until the slide after it.
 */
const useReadAhead = (
  afterNext: ProgramState['afterNext'],
  theme: Theme | null,
  resolveAsset: ((id: string) => string | undefined) | undefined,
  skip: boolean
): void => {
  const read = useRef<HTMLImageElement[]>([])
  useEffect(() => {
    if (skip || afterNext?.type !== 'slide') return
    read.current = pictureUrls(applyThemeToSlide(afterNext.slide, theme), resolveAsset).map((url) => {
      const img = new Image()
      img.decoding = 'async'
      img.src = url
      return img
    })
  }, [afterNext, theme, resolveAsset, skip])
}

/** A slide with a timer layer on it. */
const timerOn = (slide: Slide | null | undefined): boolean => Boolean(slide?.layers.some((l) => l.kind === 'timer'))

/**
 * Whether the program as this screen paints it shows the timer: its own
 * corner countdown, or a timer on the slide, the screen's theme, a prop or a
 * message.
 */
const showsTimer = ({ state, output, themes }: ProgramViewProps): boolean => {
  if (output ? output.showTimer : state.showTimer) return true
  if (state.content?.type === 'slide' && timerOn(state.content.slide)) return true
  const theme = output?.themeId ? themes?.find((t) => t.id === output.themeId) : undefined
  if (theme?.layers?.some((l) => l.kind === 'timer')) return true
  if (state.props?.some((p) => timerOn(p.slide))) return true
  return Boolean(
    state.messages?.some(
      (m) => timerOn(m.slide) || messageParts(m.text).some((part) => part.kind === 'live' && part.token === 'timer')
    )
  )
}

const TIMER_PROPS = new Set<string>(['timerSeconds', 'timerLabel', 'timerActive', 'timerHidden'])

/**
 * The same picture: every prop the same, the timer's left out while nothing
 * on this screen shows it. A countdown re-renders the desk every second, and
 * with it every picture of a screen, most of which show no timer.
 */
const samePicture = (was: ProgramViewProps, now: ProgramViewProps): boolean => {
  const keys = new Set([...Object.keys(was), ...Object.keys(now)])
  let timer: boolean | null = null
  for (const key of keys) {
    const a = was[key as keyof ProgramViewProps]
    const b = now[key as keyof ProgramViewProps]
    if (Object.is(a, b)) continue
    if (!TIMER_PROPS.has(key)) return false
    timer ??= showsTimer(now)
    if (timer) return false
  }
  return true
}

const ProgramScreen: React.FC<ProgramViewProps> = (props) => {
  // A preview, or a picture inside a stage screen, shows a clip and leaves its sound to the audience's screens.
  const silent = useContext(SilentMedia) || Boolean(props.preview)
  // The video inputs this program can show, opened live here (a still names them); a preview says when one is not connected.
  const inputs = props.state.videoInputs
  // A copy that is only heard opens no camera: a video input's sound is ProgramSound's own.
  const heardOnly = useContext(HeardOnly)
  const live = !props.still && !heardOnly
  const keyColor = props.output?.background ?? '#000'
  const hole = props.keyHole
  const videoInputs = useMemo(
    () => ({
      inputs: inputs ?? [],
      live,
      showMissing: Boolean(props.preview),
      hole: hole?.device ? { device: hole.device, index: hole.index, color: keyColor } : null
    }),
    [inputs, live, props.preview, hole?.device, hole?.index, keyColor]
  )
  return (
    <SilentMedia.Provider value={silent}>
      <VideoInputs.Provider value={videoInputs}>
        <ProgramPicture {...props} />
      </VideoInputs.Provider>
    </SilentMedia.Provider>
  )
}

export const ProgramView = React.memo(ProgramScreen, samePicture)

/** The longest a look's entrances are waited for before the screen says it is filled. */
const SETTLE_MAX_MS = 5000

const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()))

/** Once every entrance and fade on the screen has played (a ticker's endless scroll aside) and the frame after is drawn. */
const settled = async (el: HTMLElement | null): Promise<void> => {
  // A frame first: the change's own animations have begun by then.
  await nextFrame()
  const running = (el?.getAnimations({ subtree: true }) ?? []).filter((a) => {
    const end = a.effect?.getComputedTiming().endTime
    return typeof end === 'number' && Number.isFinite(end)
  })
  await Promise.race([Promise.allSettled(running.map((a) => a.finished)), new Promise((done) => setTimeout(done, SETTLE_MAX_MS))])
  await nextFrame()
}

/**
 * Tells the screen's switcher whether a look fills it: filled once its
 * entrances have played and it is drawn whole; no longer the moment the
 * content changes, before anything has moved, unless what filled it stays
 * where it was (verse to verse: the same panel, new words).
 */
const useCoverReport = (onCover: ((covered: boolean) => void) | undefined, parts: SolidPart[], root: React.RefObject<HTMLElement>): void => {
  const told = useRef<SolidPart[] | null>(null)
  const latest = useRef(parts)
  latest.current = parts
  const key = parts
    .map((p) => p.key)
    .sort()
    .join('\n')
  // A screen going away, or no longer the switcher's, is no longer filled: told before the effect below runs again.
  useLayoutEffect(
    () => () => {
      if (!told.current) return
      told.current = null
      onCover?.(false)
    },
    [onCover]
  )
  useLayoutEffect(() => {
    if (!onCover) return
    const now = latest.current
    const was = told.current
    if (coverKey(now) === null) {
      if (was) {
        told.current = null
        onCover(false)
      }
      return
    }
    if (was) {
      const still = new Set(now.map((p) => p.key))
      if (coverKey(was.filter((p) => still.has(p.key))) !== null) {
        told.current = now
        return
      }
      told.current = null
      onCover(false)
    }
    let gone = false
    void settled(root.current).then(() => {
      if (gone) return
      told.current = now
      onCover(true)
    })
    return () => {
      gone = true
    }
  }, [onCover, key, root])
}

const ProgramPicture: React.FC<ProgramViewProps> = ({
  state,
  width,
  layouts,
  output = null,
  themes,
  timerSeconds = 0,
  timerLabel,
  timerActive = false,
  timerHidden = false,
  resolveAsset,
  preview,
  still = false,
  soundAs,
  onCover,
  keyHole,
  className,
  style
}) => {
  const height = width * (CANVAS.height / CANVAS.width)
  const scale = width / CANVAS.width
  const quiet = useContext(SilentMedia)
  const heardOnly = useContext(HeardOnly)
  /*
   * In an audience window, the screen each layer's clips are heard from. A
   * state that does not say is given the same answer in every window; one
   * that names none for a layer (no open screen paints it) leaves it silent.
   */
  const outputs = state.outputs
  const named = state.soundOutputs
  const sounds = useMemo(
    () => (soundAs === undefined ? null : (named ?? soundOutputsOf(outputs, () => true))),
    [soundAs, named, outputs]
  )
  const stills = useStills(still)
  const content = state.content
  /*
   * The layers this screen paints (Settings › Outputs › Layers). The operator's
   * preview of no particular screen paints all of them.
   */
  const layers = coerceOutputLayers(output?.layers)

  // Key the fade on the content identity so each change re-triggers the animation.
  const contentKey = contentIdentity(content)

  /*
   * One slide to the next, with a fade or a cut: what the two share carries on
   * and only what changes fades (handover.ts). Slide and Zoom move the whole
   * picture, so they still bring the whole slide in.
   */
  const slideTheme = output?.themeId ? (themes?.find((t) => t.id === output.themeId) ?? null) : null
  usePredecoded(content, state.next, slideTheme, resolveAsset, Boolean(preview) || still || heardOnly)
  useReadAhead(state.afterNext, slideTheme, resolveAsset, Boolean(preview) || still || heardOnly)
  /*
   * Verses set in a slide theme (shared/verse-slide.ts): this screen's
   * scripture theme is one of the slide themes rather than a scripture
   * layout. A theme can hand over to another a while into a reading.
   */
  const scriptureId = output?.scriptureLayoutId ?? state.scriptureLayoutId ?? null
  const verseChosen =
    content?.type === 'scripture' && scriptureId ? (themes?.find((t) => t.id === scriptureId) ?? null) : null
  const reading = useReadingStart(content, state.contentAt)
  const handsOverAt = verseChosen?.next && reading ? reading.at + Math.max(0, verseChosen.next.after) * 1000 : null
  useWakeAt(handsOverAt)
  const verseTheme =
    verseChosen && reading ? themeAfter(verseChosen, themes ?? [], (Date.now() - reading.at) / 1000) : verseChosen
  const verseUp = useMemo(
    () => (content?.type === 'scripture' && verseTheme ? applyThemeToSlide(verseSlide(content, verseTheme), verseTheme) : null),
    [content, verseTheme]
  )
  // AI notes the same way: a sermon point as the theme's lower third, under its label.
  const notesId = output?.notesLayoutId ?? state.notesLayoutId ?? null
  const noteTheme = content?.type === 'note' && notesId ? (themes?.find((t) => t.id === notesId) ?? null) : null
  const noteUp = useMemo(
    () => (content?.type === 'note' && noteTheme ? applyThemeToSlide(noteSlide(content.note, noteTheme), noteTheme) : null),
    [content, noteTheme]
  )
  const liveSlide = useMemo(
    () => (content?.type === 'slide' ? applyThemeToSlide(content.slide, slideTheme) : (verseUp ?? noteUp)),
    [content, slideTheme, verseUp, noteUp]
  )
  // The theme it is drawn in: a change of it moves what stays up to its new place (SlideView), at that theme's pace.
  const lookTheme = content?.type === 'slide' ? slideTheme : content?.type === 'scripture' ? verseTheme : content?.type === 'note' ? noteTheme : null
  const look = lookTheme?.id ?? ''
  const kind = state.transition?.kind ?? 'fade'
  const handover = liveSlide !== null && (preview || kind === 'fade' || kind === 'none')
  // A blackout hides the slide rather than taking it down, so lifting it brings back what was there, as it was.
  const hand = useSlideHandover(
    handover && layers.slides ? liveSlide : null,
    contentKey,
    !preview && kind === 'fade',
    state.transition?.duration ?? 0,
    state.contentAt
  )
  /*
   * A slide taken down, or given way to a verse, a note or a message, while
   * its layers play their exits (shared/motion.ts). Not on the operator's
   * previews, which show what is up and nothing else.
   */
  const leavingSlide = useLeavingSlide(
    handover && layers.slides ? liveSlide : null,
    contentKey,
    state.contentAt,
    !preview && !still
  )
  // The media layer as one background gives way to the next, with no black between them (handover.ts).
  const media = useMediaHandover(layers.media ? state.media : null, state.mediaAt, state.mediaPausedAt)
  /*
   * Verse to verse, and note to note: the theme's boxes stay and only the
   * words fade, so a box with a fill no longer dips with every verse. Its
   * boxes come in with the first verse; after that only the words change.
   */
  const lane = handover ? 'slides' : content?.type === 'scripture' || content?.type === 'note' ? `words:${content.type}` : contentKey
  const lastLane = useRef<string | null>(null)
  const sameLane = lastLane.current === lane
  useEffect(() => {
    lastLane.current = lane
  })
  const fadeIn = `programFade ${state.transition?.duration ?? 0}ms ease both`
  const fadeOut = `programFadeOut ${state.transition?.duration ?? 0}ms ease both`

  /**
   * The layout to paint a content family with, most specific first: this
   * output's own choice, then the program-wide default from Settings, then
   * whatever exists for that target. A layout id that no longer resolves falls
   * through rather than blanking the screen.
   */
  const layoutFor = (target: 'scripture' | 'notes'): DisplayLayout | undefined => {
    const scripture = target === 'scripture'
    const wanted = [
      scripture ? output?.scriptureLayoutId : output?.notesLayoutId,
      scripture ? state.scriptureLayoutId : state.notesLayoutId
    ]
    for (const id of wanted) {
      if (!id) continue
      const chosen = layouts.find((l) => l.id === id)
      if (chosen) return chosen
    }
    return layouts.find((l) => l.target === target) ?? layouts[0]
  }

  /*
   * A blackout cuts every screen; an output can also cut itself. What is up
   * is hidden rather than taken down, the way props and messages are, and
   * its sound is off: taken down, a camera was closed and opened again on
   * the lift, black while it warmed up, and a slide's videos started over.
   */
  const blacked = state.blackout || Boolean(output?.blackout)
  const hidden: React.CSSProperties | undefined = blacked ? { visibility: 'hidden' } : undefined
  /** A layer's clips make no sound here: blacked out, or heard from another screen. */
  const silentOn = (layer: SoundLayer): boolean => quiet || blacked || (sounds !== null && sounds[layer] !== soundAs)

  /*
   * On the screen plugged into a switcher for its graphics: what is drawn
   * solid on it (shared/cover.ts), and whether that fills it edge to edge.
   */
  const root = useRef<HTMLDivElement>(null)
  const solid = useMemo((): SolidPart[] => {
    if (!onCover || blacked) return []
    const inputs = state.videoInputs ?? []
    const camera = (inputId: string): boolean => {
      const input = inputs.find((i) => i.id === inputId)
      if (!input) return false
      return !(keyHole?.device && input.device === keyHole.device && (input.deviceIndex ?? 0) === keyHole.index)
    }
    const parts: SolidPart[] = []
    if (layers.videoInput !== false && state.videoInput && camera(state.videoInput.inputId)) {
      parts.push({ key: `input|${state.videoInput.inputId}`, rect: { x: 0, y: 0, w: CANVAS.width, h: CANVAS.height } })
    }
    if (layers.media && state.media && solidBackground(state.media)) parts.push(backgroundPart(state.media, 'media'))
    if (layers.slides && content) parts.push(...slideParts(liveSlide, 'slide', camera))
    if (layers.props) for (const p of state.props ?? []) parts.push(...slideParts(p.slide, `prop:${p.id}`, camera))
    if (layers.messages) for (const m of state.messages ?? []) parts.push(...slideParts(m.slide, `message:${m.id}`, camera))
    return parts
  }, [onCover, blacked, state.videoInputs, state.videoInput, state.media, state.props, state.messages, keyHole, layers.videoInput, layers.media, layers.slides, layers.props, layers.messages, content, liveSlide])
  useCoverReport(onCover, solid, root)

  /**
   * The media layer, beneath every slide.
   *
   * Two layers, the way ProPresenter has them. It is a sibling of the keyed
   * content node rather than a child, because that node is re-keyed on every
   * slide change and React would remount a playing video with it — restarting
   * the background in front of the congregation on every advance.
   *
   * Its own key is the asset alone, so changing the fit or the dim restyles
   * the video instead of reloading it. Another one sent waits unseen above it
   * until it is decoded, and only then does this one go.
   */
  const mediaLayer = (): React.ReactNode => {
    const { up, going, waiting } = media
    if (!up) return null
    return [
      going ? (
        <MediaBox key={going.key} up={going} going resolveAsset={resolveAsset} hidden={blacked} stills={stills} width={width} />
      ) : null,
      <MediaBox
        key={up.key}
        up={up}
        waiting={waiting}
        onReady={media.ready}
        resolveAsset={resolveAsset}
        hidden={blacked}
        stills={stills}
        width={width}
      />
    ]
  }

  /** The video input layer, beneath the media: a camera or capture card, live. */
  const videoInputLayer = (): React.ReactNode => {
    const up = state.videoInput
    if (!up || layers.videoInput === false) return null
    return (
      <div key={up.inputId} data-program-video-input="" style={{ position: 'absolute', inset: 0, ...hidden }}>
        <LiveInput inputId={up.inputId} fit="cover" />
      </div>
    )
  }

  const body = (): React.ReactNode => {
    // Slides covers everything on the slide layer: scripture and notes too.
    if (!content || !layers.slides) return null

    if (content.type === 'slide' || liveSlide) {
      // An output's theme restyles the slide on the way to this screen only; a verse set in a slide theme is one too.
      const slide = liveSlide ?? (content.type === 'slide' ? content.slide : null)
      if (!slide) return null
      return (
        <SlideView
          slide={slide}
          width={width}
          entrances={!preview}
          clock={state.contentAt}
          timerSeconds={timerSeconds}
          timerLabel={timerLabel}
          timerActive={timerActive}
          timerHidden={timerHidden}
          resolveAsset={resolveAsset}
          still={still}
          // What carries on, and the last slide going beneath this one (handover.ts).
          handover={handover ? { state: hand, fadeIn, fadeOut } : undefined}
          look={look}
          move={lookTheme?.move}
        />
      )
    }

    if (content.type === 'scripture') {
      const layout = layoutFor('scripture')
      if (!layout) return null
      const scripture = layout.regions.find((r) => r.kind === 'scripture')
      const reference = layout.regions.find((r) => r.kind === 'reference')
      /*
       * A licensed translation always carries its abbreviation: beside the
       * reference, or after the verses when this layout shows no reference.
       */
      const licensed = content.licensed === true
      const attribution = licensed && !reference?.visible ? content.translation : undefined
      return (
        <>
          {scripture && (
            <div style={regionStyle(scripture, scale)}>
              <FitText
                base={regionFontBase(scripture, height, scale)}
                align={anchorOf(scripture)}
                letterSpacing={trackingOf(scripture)}
                deps={[contentKey, width, layout]}
              >
                <Words key={contentKey} fade={wordsFade}>
                  <ScriptureBody verses={content.verses} layout={layout} attribution={attribution} />
                </Words>
              </FitText>
            </div>
          )}
          {reference && (
            <div style={regionStyle(reference, scale)}>
              <FitText
                base={regionFontBase(reference, height, scale)}
                align={anchorOf(reference)}
                letterSpacing={trackingOf(reference)}
                deps={[contentKey, width, layout]}
              >
                <Words key={contentKey} fade={wordsFade}>
                  {content.ref}
                  {layout.showTranslationName || licensed ? ` (${content.translation})` : ''}
                </Words>
              </FitText>
            </div>
          )}
        </>
      )
    }

    if (content.type === 'note') {
      const layout = layoutFor('notes')
      const region = layout?.regions.find((r) => r.kind === 'note')
      if (!layout || !region) return null
      return (
        <>
          <div style={regionStyle(region, scale)}>
            <FitText
              base={regionFontBase(region, height, scale)}
              align={anchorOf(region)}
              letterSpacing={trackingOf(region)}
              deps={[contentKey, width, layout]}
            >
              <Words key={contentKey} fade={wordsFade}>
                {layout.showNoteType && (
                  <span style={{ opacity: 0.6, marginRight: '.5em', textTransform: 'uppercase', fontSize: '.6em' }}>
                    {content.note.type}
                  </span>
                )}
                {content.note.text}
              </Words>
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

  /*
   * The output theme painting what is up, when it is a verse or an AI note.
   *
   * Its "Fade when content changes" decides whether a change fades on this
   * screen. The program decides how a change arrives — the app's own shows
   * always cut, for speed — and each screen's theme can then turn fading off.
   */
  const themed: DisplayLayout | undefined =
    content?.type === 'scripture'
      ? verseUp
        ? undefined
        : layoutFor('scripture')
      : content?.type === 'note'
        ? noteUp
          ? undefined
          : layoutFor('notes')
        : undefined
  const painted =
    content?.type === 'note' ? (themed?.regions.some((r) => r.kind === 'note') ? themed : undefined) : themed
  const animation =
    preview || (themed && themed.fadeOnChange === false) ? undefined : transitionCss(state.transition)
  // The words of the next verse or note, when the boxes are already up.
  const wordsFade: React.CSSProperties | undefined = sameLane && animation ? { animation: `${animation} both` } : undefined

  /*
   * The theme's background, as a sibling of the keyed content node.
   *
   * Inside that node it was remounted with every verse, which would restart a
   * background video in front of the congregation each time; and it only ever
   * painted colours — a video was black, and the image fit and dim did
   * nothing — so a theme looked right in the editor and wrong on the wall.
   */
  const backdrop = (): React.ReactNode => {
    if (!painted || !layers.slides) return null
    const bg = painted.background
    if (bg.type === 'none' || bg.value === 'transparent') return null
    // A still's picture from its thumbnail, its video from its poster (posters.ts).
    const drawn = stills ? stillBackground(bg, resolveAsset, stills, width) : bg
    const media = drawn.type === 'image' || drawn.type === 'video'
    const url = media && drawn.assetId ? resolveAsset?.(drawn.assetId) : media && drawn !== bg ? drawn.value || undefined : undefined
    return (
      <ThemeBackdrop
        key={`${painted.id}:${bg.type}:${bg.assetId ?? bg.value}`}
        bg={drawn}
        url={url}
        still={still}
        poster={stills && drawn.type === 'video' ? stillVideo(drawn.assetId, stills.poster) : undefined}
        animation={animation}
        hidden={blacked}
      />
    )
  }

  const timerPx = Math.round((state.timerFontSize ?? DEFAULT_TIMER_PX) * (height / CANVAS.height))

  return (
    <div
      ref={root}
      className={className}
      style={{
        position: 'relative',
        width,
        height,
        // The screen's own colour (a livestream's green), wherever nothing covers it: under the media, after a clear, in a blackout.
        background: output?.background ?? '#000',
        overflow: 'hidden',
        ...style
      }}
    >
      {/* Silent while blacked out, as it was when a blackout took it down; and each layer heard from one screen. */}
      <SilentMedia.Provider value={quiet || blacked}>{videoInputLayer()}</SilentMedia.Provider>

      <SilentMedia.Provider value={silentOn('media')}>{mediaLayer()}</SilentMedia.Provider>

      <SilentMedia.Provider value={silentOn('slides')}>
      {/* The media controls' sound for the slide's own video, while no clip is on the media layer. */}
      <SlideSound.Provider value={state.slideSound ?? null}>
        {backdrop()}

        {leavingSlide && (
          <div key={leavingSlide.key} data-program-leaving="" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', ...hidden }}>
            <SlideView
              // Only its layers go: its background went with the clear.
              slide={{ ...leavingSlide.slide, background: { type: 'none', value: '' } }}
              width={width}
              leaving={{}}
              clock={leavingSlide.at}
              timerSeconds={timerSeconds}
              timerLabel={timerLabel}
              timerActive={timerActive}
              timerHidden={timerHidden}
              resolveAsset={resolveAsset}
            />
          </div>
        )}

        <Lane
          key={preview ? undefined : lane}
          // A cleared screen has nothing to bring in.
          entrance={handover || !content ? undefined : animation}
          // While one slide gives way to the next (handover.ts): the last one is still going, or the new background is awaited.
          changing={handover && (hand.outgoing !== null || hand.fadeIn.size > 0 || hand.background || hand.waiting)}
          hidden={blacked}
        >
          {body()}
        </Lane>
      </SlideSound.Provider>
      </SilentMedia.Provider>

      {/*
        Props, then messages, over the slide and under the timer. Siblings of
        the keyed content node, so a slide change does not remount them; hidden
        rather than removed in a blackout, so a ticker picks up where it is.
      */}
      {layers.props && (
        <SilentMedia.Provider value={silentOn('props')}>
          <OverlayStack
            kind="prop"
            entries={state.props ?? []}
            fadeMs={state.propsFadeMs ?? DEFAULT_PROPS_FADE_MS}
            instant={preview}
            hidden={blacked}
            motion={(prop) => overlayMotion(prop.slide)}
            render={(prop, phase) => (
              <SlideView
                slide={prop.slide}
                width={width}
                entrances={!preview}
                {...overlayPhase(phase)}
                clock={prop.at}
                timerSeconds={timerSeconds}
                timerLabel={timerLabel}
                timerActive={timerActive}
                timerHidden={timerHidden}
                resolveAsset={resolveAsset}
                still={still}
              />
            )}
          />
        </SilentMedia.Provider>
      )}
      {layers.messages && (
        <SilentMedia.Provider value={silentOn('messages')}>
          <OverlayStack
            kind="message"
            entries={state.messages ?? []}
            fadeMs={state.propsFadeMs ?? DEFAULT_PROPS_FADE_MS}
            instant={preview}
            hidden={blacked}
            motion={(message) => overlayMotion(message.slide)}
            render={(message, phase) => (
              <SlideView
                slide={message.slide}
                width={width}
                entrances={!preview}
                {...overlayPhase(phase)}
                clock={message.at}
                message={{ layerId: message.textLayerId, text: message.text, values: message.values }}
                timerSeconds={timerSeconds}
                timerLabel={timerLabel}
                timerActive={timerActive}
                timerHidden={timerHidden}
                resolveAsset={resolveAsset}
                still={still}
              />
            )}
          />
        </SilentMedia.Provider>
      )}

      {/*
        The screen's own switch decides, and can say no.
        This used to OR the two, so "Timer on this screen" could only ever add
        a countdown — an operator turning it off for the foyer while the global
        switch was on watched the foyer keep counting. The program-wide setting
        is the default: it is written to every output when it changes, so both
        controls are real and the more specific one wins.
      */}
      {/*
        "Hide from display" on the Timer screen takes it off every screen,
        this one included; it used to reach only the browser display.
      */}
      {(output ? output.showTimer : state.showTimer) && !timerHidden && !blacked && (
        <div
          data-program-timer=""
          style={{
            position: 'absolute',
            right: '4%',
            bottom: '4%',
            display: 'grid',
            justifyItems: 'end',
            gap: Math.round(height * 0.008),
            textShadow: '0 2px 24px rgba(0,0,0,.8)'
          }}
        >
          {/*
            What is being timed, above the time left.
            A countdown alone tells the platform how long is left of something
            it has to work out for itself. The app is running the order of
            service, so it already knows — and on a stage screen the name of
            the item is the more useful half of the two.
          */}
          {timerLabel && (
            <div
              style={{
                fontSize: Math.max(1, Math.round(timerPx * 0.28)),
                fontWeight: 600,
                color: 'rgba(255,255,255,.72)',
                letterSpacing: '.02em',
                maxWidth: width * 0.6,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {timerLabel}
            </div>
          )}
          <div
            className="mono"
            style={{
              // Settings › Outputs › Timer font size, in pixels on a 1080-line screen.
              fontSize: timerPx,
              lineHeight: 1,
              color: timerSeconds < 0 ? '#e5484d' : '#fff',
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {timerDisplay(timerSeconds)}
          </div>
        </div>
      )}
    </div>
  )
}

/** Whether a prop's or message's layers move by themselves, and how long its slowest exit takes. */
const overlayMotion = (slide: Slide): { own: boolean; exitMs: number } => {
  const shown = shownLayers(slide.layers)
  return { own: shown.some(movesByItself), exitMs: exitSpan(shown) }
}

/** A prop or message whose layers move by themselves: those with no entrance or exit of their own come and go at the props' fade. */
const overlayPhase = (phase: OverlayPhase): Pick<SlideViewProps, 'arriving' | 'leaving'> => {
  if (!phase.own) return {}
  const fade = phase.fade > 0 ? phase.fade : 0
  return phase.leaving
    ? { leaving: { fade: fade ? `overlayOut ${fade}ms ease both` : undefined } }
    : { arriving: fade ? `overlayIn ${fade}ms ease both` : undefined }
}

/**
 * When the reading on screen began: the first verse of it, shown after
 * something else or from another chapter. Verses read on through a chapter
 * keep the time the reading began. Null while no verse is up.
 */
function useReadingStart(content: ProgramContent | null, at: number | undefined): { key: string; at: number } | null {
  const held = useRef<{ key: string; at: number } | null>(null)
  if (content?.type !== 'scripture') {
    held.current = null
    return null
  }
  const key = readingOf(content)
  if (held.current?.key !== key) held.current = { key, at: at ?? Date.now() }
  return held.current
}

/** Draws again at a moment, wall-clock ms, so something due then is shown then. */
function useWakeAt(at: number | null): void {
  const [, wake] = useState(0)
  useEffect(() => {
    if (at === null) return
    const wait = at - Date.now()
    if (wait <= 0) return
    const id = window.setTimeout(() => wake((n) => n + 1), wait + 5)
    return () => window.clearTimeout(id)
  }, [at])
}

/** The timer's size when settings have not said, matching the default setting. */
const DEFAULT_TIMER_PX = 150

/** The props fade when settings have not said, matching the default setting. */
const DEFAULT_PROPS_FADE_MS = 600

/**
 * One background on the media layer, in a box of its own: the one up, or the
 * last one, `going`, whole beneath it until the new one can be seen. While it
 * is `waiting` it is held unseen, and `onReady` is told once its picture or
 * its video's first frame is decoded; a video's box was black until then.
 */
const MediaBox: React.FC<{
  up: MediaUp
  going?: boolean
  waiting?: boolean
  onReady?: (key: string) => void
  resolveAsset?: (id: string) => string | undefined
  /** Blacked out: kept, unseen, so a video in it plays on. */
  hidden: boolean
  /** A still screen's media, from posters; `width` is the screen's, to judge a thumbnail by. */
  stills?: Stills
  width: number
}> = ({ up, going = false, waiting = false, onReady, resolveAsset, hidden, stills, width }) => {
  const box = useRef<HTMLDivElement>(null)
  const { key } = up
  // What is drawn: on a still screen its thumbnail or poster in place of the file.
  const media = stills ? stillBackground(up.media, resolveAsset, stills, width) : up.media
  const poster = stills && media.type === 'video' ? stillVideo(media.assetId, stills.poster) : undefined
  // A video, or a picture in Scale + Blur or Custom Fit; any other picture is the div's own CSS background.
  const framed = backgroundMedia(media, resolveAsset)
  const picture = media.type === 'image' ? (media.assetId ? resolveAsset?.(media.assetId) : media.value) || undefined : undefined
  const holds = media.autoplay === false
  const kind = media.type === 'video' || media.type === 'image' ? media.type : null

  useEffect(() => {
    const el = box.current
    if (!waiting || !onReady || !el) return
    return whenSeen(el, kind, picture, holds, () => onReady(key))
  }, [waiting, onReady, key, kind, framed?.kind, framed?.url, picture, holds, poster])

  return (
    <div
      ref={box}
      // The one going is no longer the media layer: whatever reads the layer finds the one up.
      data-program-media={going ? undefined : ''}
      data-program-media-going={going ? '' : undefined}
      data-waiting={waiting ? '' : undefined}
      style={{
        position: 'absolute',
        inset: 0,
        ...bgStyle(media, resolveAsset),
        opacity: waiting ? 0 : undefined,
        // A blackout has to hide this too, or the most visible thing on the screen is the one thing it misses.
        visibility: hidden ? 'hidden' : undefined
      }}
    >
      {framed && poster !== false && (
        <MediaFrame
          kind={framed.kind}
          src={framed.url}
          fit={media.fit}
          crop={media.crop}
          autoPlay={media.autoplay !== false}
          loop={media.loop !== false}
          muted={media.muted !== false}
          still={Boolean(stills)}
          poster={poster}
          style={{ position: 'absolute', inset: 0 }}
          tag="media"
          startedAt={up.at}
          pausedAt={up.pausedAt}
          volume={media.volume}
        />
      )}
      {typeof media.dim === 'number' && media.dim > 0 && (
        <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${media.dim})` }} />
      )}
    </div>
  )
}

/**
 * An output theme's background: colour, gradient, image or video, fitted and
 * dimmed the way the theme editor previews it.
 *
 * Its entrance is fixed when it mounts. The transition changes with every
 * show — a cut for what the app puts up, a fade for the operator's — and
 * letting a later change re-apply the fade would restart it on a background
 * that is already up, flashing it from black mid-service.
 */
const ThemeBackdrop: React.FC<{
  bg: Background
  url: string | undefined
  /** A still screen's: its video drawn from `poster` (false while that is asked for). */
  still: boolean
  poster: string | false | undefined
  animation: string | undefined
  /** Blacked out: kept, unseen, so a video in it plays on. */
  hidden: boolean
}> = ({ bg, url, still, poster, animation, hidden }) => {
  const [entrance] = useState(animation)
  const dim = typeof bg.dim === 'number' && bg.dim > 0 ? Math.min(1, bg.dim) : 0
  // A picture in Scale + Blur or Custom Fit is an element, like a video; otherwise it is this div's background.
  const framed: 'image' | 'video' | null = !url
    ? null
    : bg.type === 'video'
      ? 'video'
      : bg.type === 'image' && layeredFit(bg.fit)
        ? 'image'
        : null
  const fill: React.CSSProperties =
    bg.type === 'image'
      ? url && !framed
        ? {
            backgroundImage: `url("${url}")`,
            backgroundSize: backgroundSizeOf(bg.fit),
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            backgroundColor: '#000'
          }
        : { background: '#000' }
      : bg.type === 'video'
        ? { background: '#000' }
        : { background: bg.value || '#000' }
  return (
    <div
      data-program-backdrop={bg.type}
      style={{ position: 'absolute', inset: 0, ...fill, animation: entrance, visibility: hidden ? 'hidden' : undefined }}
    >
      {framed && url && poster !== false && (
        <MediaFrame
          kind={framed}
          src={url}
          fit={bg.fit}
          crop={bg.crop}
          autoPlay={bg.autoplay !== false}
          loop={bg.loop !== false}
          muted={bg.muted !== false}
          still={still}
          poster={poster}
          style={{ position: 'absolute', inset: 0 }}
          tag="theme"
        />
      )}
      {dim > 0 && <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${dim})` }} />}
    </div>
  )
}

/**
 * The box what is up is painted in, one per lane (all slides, all verses, all
 * notes, or each other thing). Its entrance is fixed when it mounts: a fade
 * that came with a later change in the same lane was otherwise added to a box
 * already showing, and the whole of it came in again from nothing.
 */
const Lane: React.FC<{ entrance: string | undefined; changing: boolean; hidden: boolean; children: React.ReactNode }> = ({
  entrance,
  changing,
  hidden,
  children
}) => {
  const [animation] = useState(entrance)
  return (
    <div
      data-program-content=""
      data-changing={changing ? '' : undefined}
      style={{ position: 'absolute', inset: 0, animation, visibility: hidden ? 'hidden' : undefined }}
    >
      {children}
    </div>
  )
}

/**
 * The words of one verse or note, keyed by it. Its fade is fixed when it
 * mounts: worked out again on every render, the first verse's words were given
 * a fade by the render after (a timer tick, any publish) and came in again.
 */
const Words: React.FC<{ fade: React.CSSProperties | undefined; children: React.ReactNode }> = ({ fade, children }) => {
  const [style] = useState(fade)
  return <span style={style}>{children}</span>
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
