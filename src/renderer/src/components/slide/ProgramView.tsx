/**
 * Renders whatever is on the program output.
 *
 * Used three ways: full-screen in the projection window, scaled down in the
 * operator's Program preview, and (in spirit) mirrored by the browser display
 * page served over the LAN. Scripture and notes are laid out through the user's
 * DisplayLayout so the layout editor genuinely drives the output.
 */
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Background,
  DisplayLayout,
  LayoutRegion,
  Output,
  ProgramContent,
  ProgramState,
  Slide,
  Theme,
  Transition,
  Verse
} from '@shared/types'
import { CANVAS } from '@shared/defaults'
import { coerceOutputLayers } from '@shared/props'
import { backgroundSizeOf, layeredFit } from '@shared/media-fit'
import { SlideView, backgroundMedia, bgStyle } from './SlideView'
import { MediaFrame, SilentMedia } from './MediaFrame'
import { LiveInput, VideoInputs } from './LiveInput'
import { OverlayStack } from './OverlayStack'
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
  className?: string
  style?: React.CSSProperties
}

const trackingOf = (r: LayoutRegion): React.CSSProperties['letterSpacing'] =>
  r.style.letterSpacing ? `${r.style.letterSpacing}em` : undefined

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
 */
const FitText: React.FC<{
  children: React.ReactNode
  base: number
  /** In ems of the fitted size, so it is set on this inner element, not the box around it. */
  letterSpacing?: React.CSSProperties['letterSpacing']
  deps: unknown[]
}> = ({ children, base, letterSpacing, deps }) => {
  const outer = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(base)

  useEffect(() => {
    const el = outer.current
    const inner = el?.firstElementChild as HTMLElement | null
    if (!el || !inner) return

    let raf = 0
    const fit = (): void => {
      if (!el.clientWidth || !el.clientHeight) return

      const best = fitFontSize(el, inner, base)
      setSize(best)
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

/** A preview, or a picture inside a stage screen, shows a clip and leaves its sound to the audience's screens. */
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

/**
 * The next slide's pictures, read and decoded before it goes live.
 *
 * A picture was read and decoded only once its slide was on the screen, so
 * on a MacBook a slide's pictures were still arriving as it faded in and the
 * change flickered (8 Oct). Decoded while the slide before it is up, the same
 * picture paints at once. Held until the slide after, so they are not let go.
 */
const usePredecoded = (
  next: ProgramState['next'],
  theme: Theme | null,
  resolveAsset: ((id: string) => string | undefined) | undefined,
  skip: boolean
): void => {
  const held = useRef<HTMLImageElement[]>([])
  useEffect(() => {
    if (skip || next?.type !== 'slide') return
    held.current = pictureUrls(applyThemeToSlide(next.slide, theme), resolveAsset).map((url) => {
      const img = new Image()
      img.decoding = 'async'
      img.src = url
      void img.decode().catch(() => undefined)
      return img
    })
  }, [next, theme, resolveAsset, skip])
}

export const ProgramView: React.FC<ProgramViewProps> = (props) => {
  const silent = useContext(SilentMedia) || Boolean(props.preview)
  // The video inputs this program can show, opened live here; a preview says when one is not connected.
  const inputs = props.state.videoInputs
  const videoInputs = useMemo(() => ({ inputs: inputs ?? [], live: true, showMissing: Boolean(props.preview) }), [inputs, props.preview])
  return (
    <SilentMedia.Provider value={silent}>
      <VideoInputs.Provider value={videoInputs}>
        <ProgramPicture {...props} />
      </VideoInputs.Provider>
    </SilentMedia.Provider>
  )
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
  className,
  style
}) => {
  const height = width * (CANVAS.height / CANVAS.width)
  const scale = width / CANVAS.width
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
  usePredecoded(state.next, slideTheme, resolveAsset, Boolean(preview))
  const liveSlide = useMemo(
    () => (content?.type === 'slide' ? applyThemeToSlide(content.slide, slideTheme) : null),
    [content, slideTheme]
  )
  const kind = state.transition?.kind ?? 'fade'
  const handover = content?.type === 'slide' && (preview || kind === 'fade' || kind === 'none')
  const hand = useSlideHandover(
    handover && layers.slides && !state.blackout && !output?.blackout ? liveSlide : null,
    contentKey,
    !preview && kind === 'fade',
    state.transition?.duration ?? 0
  )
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

  /**
   * The media layer, beneath every slide.
   *
   * Two layers, the way ProPresenter has them. It is a sibling of the keyed
   * content node rather than a child, because that node is re-keyed on every
   * slide change and React would remount a playing video with it — restarting
   * the background in front of the congregation on every advance.
   *
   * Its own key is the asset alone, so changing the fit or the dim restyles
   * the video instead of reloading it.
   */
  /** The video input layer, beneath the media: a camera or capture card, live. */
  const videoInputLayer = (): React.ReactNode => {
    const up = state.videoInput
    if (!up || state.blackout || output?.blackout || layers.videoInput === false) return null
    return (
      <div key={up.inputId} data-program-video-input="" style={{ position: 'absolute', inset: 0 }}>
        <LiveInput inputId={up.inputId} fit="cover" />
      </div>
    )
  }

  const mediaLayer = (): React.ReactNode => {
    const media = state.media
    // The same guard body() uses: a blackout has to cut this too, or the
    // most visible thing on the screen is the one thing blackout misses.
    if (!media || media.type === 'none' || state.blackout || output?.blackout || !layers.media) return null

    // A video, or a picture in Scale + Blur or Custom Fit; any other picture is the div's own CSS background.
    const framed = backgroundMedia(media, resolveAsset)
    return (
      <div
        key={media.assetId ?? media.value}
        data-program-media=""
        style={{ position: 'absolute', inset: 0, ...bgStyle(media, resolveAsset) }}
      >
        {framed && (
          <MediaFrame
            kind={framed.kind}
            src={framed.url}
            fit={media.fit}
            crop={media.crop}
            autoPlay={media.autoplay !== false}
            loop={media.loop !== false}
            muted={media.muted !== false}
            style={{ position: 'absolute', inset: 0 }}
            tag="media"
            startedAt={state.mediaAt}
            pausedAt={state.mediaPausedAt}
            volume={media.volume}
          />
        )}
        {typeof media.dim === 'number' && media.dim > 0 && (
          <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${media.dim})` }} />
        )}
      </div>
    )
  }

  const body = (): React.ReactNode => {
    // The program's blackout cuts every screen; an output can also cut itself.
    // Slides covers everything on the slide layer: scripture and notes too.
    if (state.blackout || output?.blackout || !content || !layers.slides) return null

    if (content.type === 'slide') {
      // An output's theme restyles the slide on the way to this screen only.
      const slide = liveSlide ?? content.slide
      const out = handover ? hand.outgoing : null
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
          layerKey={handover ? (l) => hand.keys.get(l.id) ?? l.id : undefined}
          layerAnimation={handover && hand.fadeIn.size > 0 ? (l) => (hand.fadeIn.has(l.id) ? fadeIn : undefined) : undefined}
          backgroundAnimation={handover && hand.background ? fadeIn : undefined}
          underlay={
            out && out.layers.size > 0 ? (
              // The last slide's layers that do not carry on, going beneath this one's.
              <SlideView
                slide={{ ...out.slide, background: { type: 'none', value: '' }, layers: out.slide.layers.filter((l) => out.layers.has(l.id)) }}
                width={width}
                clock={state.contentAt}
                timerSeconds={timerSeconds}
                timerLabel={timerLabel}
                timerActive={timerActive}
                timerHidden={timerHidden}
                resolveAsset={resolveAsset}
                layerAnimation={() => fadeOut}
                style={{ position: 'absolute', left: 0, top: 0 }}
              />
            ) : undefined
          }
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
                letterSpacing={trackingOf(scripture)}
                deps={[contentKey, width, layout]}
              >
                <span key={contentKey} style={wordsFade}>
                  <ScriptureBody verses={content.verses} layout={layout} attribution={attribution} />
                </span>
              </FitText>
            </div>
          )}
          {reference && (
            <div style={regionStyle(reference, scale)}>
              <FitText
                base={regionFontBase(reference, height, scale)}
                letterSpacing={trackingOf(reference)}
                deps={[contentKey, width, layout]}
              >
                <span key={contentKey} style={wordsFade}>
                  {content.ref}
                  {layout.showTranslationName || licensed ? ` (${content.translation})` : ''}
                </span>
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
              letterSpacing={trackingOf(region)}
              deps={[contentKey, width, layout]}
            >
              <span key={contentKey} style={wordsFade}>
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

  const blacked = state.blackout || Boolean(output?.blackout)

  /*
   * The output theme painting what is up, when it is a verse or an AI note.
   *
   * Its "Fade when content changes" decides whether a change fades on this
   * screen. The program decides how a change arrives — the app's own shows
   * always cut, for speed — and each screen's theme can then turn fading off.
   */
  const themed: DisplayLayout | undefined =
    content?.type === 'scripture'
      ? layoutFor('scripture')
      : content?.type === 'note'
        ? layoutFor('notes')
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
    if (blacked || !painted || !layers.slides) return null
    const bg = painted.background
    if (bg.type === 'none' || bg.value === 'transparent') return null
    const url = (bg.type === 'image' || bg.type === 'video') && bg.assetId ? resolveAsset?.(bg.assetId) : undefined
    return (
      <ThemeBackdrop key={`${painted.id}:${bg.type}:${bg.assetId ?? bg.value}`} bg={bg} url={url} animation={animation} />
    )
  }

  const timerPx = Math.round((state.timerFontSize ?? DEFAULT_TIMER_PX) * (height / CANVAS.height))

  return (
    <div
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
      {videoInputLayer()}

      {mediaLayer()}

      {backdrop()}

      {/* The last slide's background, whole beneath the next one's until that has faded in over it. */}
      {handover && hand.outgoing?.background && (
        <SlideView
          slide={{ ...hand.outgoing.slide, layers: [] }}
          width={width}
          resolveAsset={resolveAsset}
          style={{ position: 'absolute', left: 0, top: 0, animation: hand.outgoing.backgroundFades ? fadeOut : undefined }}
        />
      )}

      <div
        key={preview ? undefined : lane}
        data-program-content=""
        // While one slide gives way to the next (handover.ts): the last one is still fading out.
        data-changing={handover && (hand.outgoing || hand.fadeIn.size > 0 || hand.background) ? '' : undefined}
        style={{
          position: 'absolute',
          inset: 0,
          // A cleared screen has nothing to bring in.
          animation: handover || !content ? undefined : animation
        }}
      >
        {body()}
      </div>

      {/*
        Props, then messages, over the slide and under the timer. Siblings of
        the keyed content node, so a slide change does not remount them; hidden
        rather than removed in a blackout, so a ticker picks up where it is.
      */}
      {layers.props && (
        <OverlayStack
          kind="prop"
          entries={state.props ?? []}
          fadeMs={state.propsFadeMs ?? DEFAULT_PROPS_FADE_MS}
          instant={preview}
          hidden={blacked}
          render={(prop) => (
            <SlideView
              slide={prop.slide}
              width={width}
              entrances={!preview}
              clock={prop.at}
              timerSeconds={timerSeconds}
              timerLabel={timerLabel}
              timerActive={timerActive}
              timerHidden={timerHidden}
              resolveAsset={resolveAsset}
            />
          )}
        />
      )}
      {layers.messages && (
        <OverlayStack
          kind="message"
          entries={state.messages ?? []}
          fadeMs={state.propsFadeMs ?? DEFAULT_PROPS_FADE_MS}
          instant={preview}
          hidden={blacked}
          render={(message) => (
            <SlideView
              slide={message.slide}
              width={width}
              entrances={!preview}
              clock={message.at}
              message={{ layerId: message.textLayerId, text: message.text, values: message.values }}
              timerSeconds={timerSeconds}
              timerLabel={timerLabel}
              timerActive={timerActive}
              timerHidden={timerHidden}
              resolveAsset={resolveAsset}
            />
          )}
        />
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

/** The timer's size when settings have not said, matching the default setting. */
const DEFAULT_TIMER_PX = 150

/** The props fade when settings have not said, matching the default setting. */
const DEFAULT_PROPS_FADE_MS = 600

/**
 * An output theme's background: colour, gradient, image or video, fitted and
 * dimmed the way the theme editor previews it.
 *
 * Its entrance is fixed when it mounts. The transition changes with every
 * show — a cut for what the app puts up, a fade for the operator's — and
 * letting a later change re-apply the fade would restart it on a background
 * that is already up, flashing it from black mid-service.
 */
const ThemeBackdrop: React.FC<{ bg: Background; url: string | undefined; animation: string | undefined }> = ({
  bg,
  url,
  animation
}) => {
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
    <div data-program-backdrop={bg.type} style={{ position: 'absolute', inset: 0, ...fill, animation: entrance }}>
      {framed && url && (
        <MediaFrame
          kind={framed}
          src={url}
          fit={bg.fit}
          crop={bg.crop}
          autoPlay={bg.autoplay !== false}
          loop={bg.loop !== false}
          muted={bg.muted !== false}
          style={{ position: 'absolute', inset: 0 }}
          tag="theme"
        />
      )}
      {dim > 0 && <div style={{ position: 'absolute', inset: 0, background: `rgba(0,0,0,${dim})` }} />}
    </div>
  )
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
