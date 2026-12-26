/**
 * What a stage screen shows.
 *
 * A stage screen faces the platform: the people leading the service see the
 * slide now and the one coming, its words, the notes, the clock, the timer and
 * the stage message, arranged by a stage layout. It paints from the same
 * program state as every audience screen, so it can never disagree with what
 * the congregation is reading — it only lays it out differently.
 *
 * A blackout of the audience does not reach it: a stage screen keeps showing
 * the band where they are while the room is dark.
 *
 * Kept cheap: every object is its own memoised component, so the timer's tick
 * repaints the timer, the clock keeps its own time, and text is refitted only
 * when its words or its box change.
 */
import { tr } from '@shared/i18n'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Output, ProgramState, Slide, SlideCanvas, StageLayout, StageObject, TextStyle, Theme, TimerFormat } from '@shared/types'
import { placePage, sizeOf } from '@shared/sizes'
import { textLanguage } from '@shared/typesetting'
import { formatClock } from '@shared/messages'
import {
  STAGE_OBJECT_LABELS,
  contentGroup,
  contentItemName,
  contentNotes,
  contentWords,
  formatStageClock,
  formatStageTimer,
  movingPictures,
  outputObjectView,
  pictureOutputOf,
  stageConditionsHold,
  stageLayoutFor,
  type StageFacts
} from '@shared/stage'
import { faceLoadsFor, fitFontSize, sameFitInputs } from '@/lib/fit'
import { timerDisplay } from '@/lib/format'
import { applyThemeToSlide } from '@/lib/theme'
import { nameAbove, useSessionTimerRuns, useShownTimer, useTimerRuns } from '@/lib/timers'
import { everySecond } from '@/lib/wallClock'
import { SilentMedia } from './MediaFrame'
import { ProgramView } from './ProgramView'
import { SlideView, type SlideViewProps } from './SlideView'
import { textStyleToCss } from './textCss'

export interface StageViewProps {
  /** The layout to paint; null paints the stage black. */
  layout: StageLayout | null
  state: ProgramState
  /** Rendered width in CSS px; height follows 16:9. */
  width: number
  /** The stage screen being painted. Null in an editor or a thumbnail of a layout. */
  output?: Output | null
  /** For the picture of the slide: the audience screen's theme and scripture layout. */
  themes?: Theme[]
  timerSeconds?: number
  timerActive?: boolean
  timerLabel?: string
  resolveAsset?: (id: string) => string | undefined
  /** An item's name by id, for the Item object. */
  itemName?: (id: string) => string | undefined
  /** Skips fades, as the operator's previews do. */
  preview?: boolean
  /** Names what each empty object would show, for designing a layout. */
  placeholders?: boolean
  /** For Output objects: every stage layout, so a stage screen shown in one paints its own. */
  stageLayouts?: StageLayout[]
  /** How many Output objects deep this is; set by the Output object that paints it. */
  depth?: number
  /**
   * Nothing in it plays: its pictures draw videos from their poster frame
   * (ProgramView's `still`). For a picture of a stage screen that is switched off.
   */
  still?: boolean
  /** How many of its pictures play their videos (movingPictures), the rest drawn still. Every one of them when not given. */
  live?: number
  className?: string
  style?: React.CSSProperties
}

/** Where an object sits, in rendered pixels, and its box: turned, faded, bordered, shadowed, rounded. */
const boxStyle = (obj: StageObject, scale: number, on: { x: number; y: number }): React.CSSProperties => ({
  position: 'absolute',
  left: on.x + obj.rect.x * scale,
  top: on.y + obj.rect.y * scale,
  width: obj.rect.w * scale,
  height: obj.rect.h * scale,
  overflow: 'hidden',
  boxSizing: 'border-box',
  transform: obj.rotation ? `rotate(${obj.rotation}deg)` : undefined,
  opacity: typeof obj.opacity === 'number' && obj.opacity < 1 ? Math.max(0, obj.opacity) : undefined,
  border: obj.border && obj.border.width > 0 ? `${obj.border.width * scale}px solid ${obj.border.color}` : undefined,
  boxShadow: obj.boxShadow
    ? `${obj.boxShadow.x * scale}px ${obj.boxShadow.y * scale}px ${obj.boxShadow.blur * scale}px ${obj.boxShadow.color}`
    : undefined,
  borderRadius: obj.radius ? obj.radius * scale : undefined,
  // Words paint their box's fill themselves (textCss); a picture's is behind its frame.
  background: WORDLESS.has(obj.kind) ? (obj.style.boxBackground ?? undefined) : undefined
})

/** Objects with no words of their own. */
const WORDLESS: ReadonlySet<StageObject['kind']> = new Set(['current-slide', 'next-slide', 'output'])

/**
 * Words in a box, sized to fit it.
 *
 * With no size set they fill the box; with one, that size, made smaller when
 * the words would not fit (unless autofit is off). Fitted by font size, as the
 * audience output is (lib/fit.ts), and only when `fitKey` or the box changes —
 * so a clock that ticks without changing its width is never measured again.
 */
const StageText: React.FC<{
  style: TextStyle
  scale: number
  fitKey: string
  color?: string
  mono?: boolean
  dim?: boolean
  /** Flashes the box's background this colour (see StageFlash). */
  flash?: { color: string; delay: number }
  children: React.ReactNode
}> = ({ style, scale, fitKey, color, mono, dim, flash, children }) => {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const auto = style.fontSize === null
  const authored = Math.max(1, (style.fontSize ?? 0) * scale)

  useLayoutEffect(() => {
    const el = outer.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const read = (): void =>
      setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fitInputs = [
    fitKey,
    auto,
    authored,
    style.autofit,
    style.fontFamily,
    style.fontWeight,
    style.italic,
    style.lineHeight,
    style.letterSpacing,
    style.padding,
    style.textTransform,
    mono,
    box.w,
    box.h
  ]
  // A face that has arrived since: measured in the fallback, the words were too wide or too narrow.
  const faces = (): number => (!auto && style.autofit === 'off' ? 0 : faceLoadsFor(style.fontFamily))
  // What the last fit was made for: shown again from a kept, hidden screen, the words are still fitted (sameFitInputs).
  const lastFit = useRef<unknown[] | null>(null)
  useLayoutEffect(() => {
    const el = outer.current
    const text = inner.current
    if (!el || !text) return
    // Counted here as well as while drawing: shown again without being drawn, a face that came meanwhile still counts.
    const inputs = [...fitInputs, faces()]
    if (sameFitInputs(lastFit.current, inputs)) return
    lastFit.current = inputs
    if (!auto && style.autofit === 'off') {
      text.style.fontSize = `${authored}px`
      text.style.top = '0px'
      return
    }
    // No size set: as large as the box allows. A size set: that, or smaller to fit.
    fitFontSize(el, text, auto ? Math.max(1, box.h) : authored, { grow: auto || style.autofit === 'both', digits: mono })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...fitInputs, faces()])

  // A box of words is fitted by them, so its key is what they are, for how their language is set.
  // Tracking is in ems of the type, not of the box: the box's own font size
  // is never set (the fitted size is written straight to `inner.style`), so
  // letter-spacing set here would be ems of whatever the box inherits.
  const { letterSpacing: tracking, ...boxCss } = textStyleToCss(style, scale, fitKey)

  return (
    <div
      ref={outer}
      lang={textLanguage(fitKey)}
      style={{
        ...boxCss,
        ...(mono ? { fontVariantNumeric: 'tabular-nums' } : {}),
        ...(color ? { color } : {}),
        ...(dim ? { opacity: 0.4, fontStyle: 'italic' } : {}),
        ...(flash
          ? ({
              '--stage-flash': flash.color,
              animation: `${FLASH_NAME} ${FLASH_MS}ms ease-in-out ${FLASHES}`,
              animationDelay: `${-flash.delay}ms`
            } as React.CSSProperties)
          : {}),
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}
      data-stage-flash={flash ? '' : undefined}
    >
      <div
        ref={inner}
        style={{
          letterSpacing: tracking,
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          textWrap: 'balance',
          width: '100%'
        }}
      >
        {children}
      </div>
    </div>
  )
}

/*
 * A stage message box's flash, as ProPresenter's "Flash when message shown":
 * the box's background goes to the flash colour and back six times over about
 * three and a half seconds, then rests. A CSS animation started by remounting
 * the box when the message's stamp changes, so nothing in React ticks for it;
 * a window that opens part-way through joins it where it is, and one opening
 * after it has finished does not flash at all.
 */
const FLASH_NAME = 'stageFlash'
const FLASH_MS = 600
const FLASHES = 6
if (typeof document !== 'undefined' && !document.getElementById('stage-flash-css')) {
  const css = document.createElement('style')
  css.id = 'stage-flash-css'
  // Only the middle keyframe names a background: the ends are the box's own.
  css.textContent = `@keyframes ${FLASH_NAME}{50%{background-color:var(--stage-flash)}}`
  document.head.appendChild(css)
}

/** Words that change only when what is up does. */
const WordsBox = React.memo(function WordsBox({
  style,
  scale,
  words,
  placeholder,
  flashColor,
  flashAt = 0
}: {
  style: TextStyle
  scale: number
  words: string
  placeholder?: string
  /** A message box's flash colour, and when the message went up (its stamp). */
  flashColor?: string
  flashAt?: number
}) {
  const shown = words || placeholder || ''
  // How far into the flash this box is when it mounts (it remounts for each new message).
  const since = useMemo(() => (flashAt ? Math.max(0, Date.now() - flashAt) : Infinity), [flashAt])
  const flashing =
    flashColor && words && since < FLASH_MS * FLASHES ? { color: flashColor, delay: since } : undefined
  return (
    <StageText
      key={flashColor ? flashAt : undefined}
      style={style}
      scale={scale}
      fitKey={shown}
      dim={!words && Boolean(placeholder)}
      flash={flashing}
    >
      {shown}
    </StageText>
  )
})

/**
 * The time of day, kept by itself: nothing else repaints when it changes. In
 * this computer's own format unless the object asks for 12 or 24 hours.
 * Changed as the wall clock's second begins (everySecond), not a second
 * after it was put up.
 */
const ClockBox = React.memo(function ClockBox({
  style,
  scale,
  hours,
  seconds
}: {
  style: TextStyle
  scale: number
  hours?: 12 | 24
  seconds?: boolean
}) {
  const read = (): string => (hours || seconds ? formatStageClock(new Date(), { hours, seconds }) : formatClock(new Date()))
  const [now, setNow] = useState(read)
  useEffect(() => {
    setNow(read())
    return everySecond(() => setNow(read()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hours, seconds])
  return (
    <StageText style={style} scale={scale} fitKey={`clock:${now.length}`} mono>
      <span data-stage-clock="">{now}</span>
    </StageText>
  )
})

/**
 * The countdown, with what it is counting down above it: the platform should
 * not have to work out what is running out. The name shows only while a
 * session of the schedule is running, and not at all when the object says so.
 * Coloured once it has run over.
 */
const TimerBox = React.memo(function TimerBox({
  style,
  scale,
  seconds,
  label,
  format,
  overrunColor
}: {
  style: TextStyle
  scale: number
  seconds: number
  label?: string
  format?: TimerFormat
  overrunColor?: string
}) {
  const value = format === 'hms' || format === 's' ? formatStageTimer(seconds, format) : timerDisplay(seconds)
  return (
    <StageText
      style={style}
      scale={scale}
      fitKey={`timer:${value.length}:${label ?? ''}`}
      mono
      color={seconds < 0 ? overrunColor || '#e5484d' : undefined}
    >
      {label ? (
        <span data-stage-timer-label="" style={{ display: 'block', fontSize: '0.3em', opacity: 0.75, fontFamily: 'Geist, sans-serif' }}>
          {label}
        </span>
      ) : null}
      <span data-stage-timer="">{value}</span>
    </StageText>
  )
})

/** The timer an object shows, with the session on it or its own name above it; nothing once it has gone. */
const LiveTimerBox: React.FC<{ obj: StageObject; scale: number; timerSeconds: number; timerLabel?: string }> = ({
  obj,
  scale,
  timerSeconds,
  timerLabel
}) => {
  const id = obj.timer?.timerId
  const timer = useShownTimer(id)
  if (timer === undefined || (timer === null && id)) return null
  return (
    <TimerBox
      style={obj.style}
      scale={scale}
      seconds={timer?.seconds ?? timerSeconds}
      label={obj.timer?.showName === false ? undefined : timer ? nameAbove(timer, id) : timerLabel}
      format={obj.timer?.format}
      overrunColor={obj.timer?.overrunColor}
    />
  )
}

/** The largest frame of a screen's shape inside a box, centred. */
const pictureFrame = (w: number, h: number, screen: SlideCanvas): React.CSSProperties => {
  const pw = Math.max(0, Math.min(w, (h * screen.width) / screen.height))
  const ph = (pw * screen.height) / screen.width
  return { position: 'absolute', left: (w - pw) / 2, top: (h - ph) / 2, width: pw, height: ph, background: '#000' }
}

/** A labelled empty frame, where a picture will be. */
const PicturePlaceholder: React.FC<{ label: string; width: number }> = ({ label, width }) => (
  <div
    style={{
      position: 'absolute',
      inset: 0,
      display: 'grid',
      placeItems: 'center',
      border: '1px dashed rgba(255,255,255,.3)',
      color: 'rgba(255,255,255,.45)',
      fontSize: Math.max(9, Math.round(width * 0.05)),
      fontStyle: 'italic'
    }}
  >
    {label}
  </div>
)

type NextSlideProps = Omit<SlideViewProps, 'slide' | 'still'> & { slide: Slide; theme: Theme | null }

/** What only the countdown reads: a slide without one draws the same picture whatever they are. */
const CLOCK_PROPS = new Set<string>(['timerSeconds', 'timerLabel', 'timerActive'])

/**
 * The same next slide: every prop the same, the clock's left out while
 * neither the slide nor its theme has a timer on it. A stage screen redraws
 * every second for its own timer, and the next slide, themed afresh, was
 * drawn again with it.
 */
const sameNextSlide = (was: NextSlideProps, now: NextSlideProps): boolean => {
  const keys = new Set([...Object.keys(was), ...Object.keys(now)])
  let timer: boolean | null = null
  for (const key of keys) {
    if (Object.is(was[key as keyof NextSlideProps], now[key as keyof NextSlideProps])) continue
    if (!CLOCK_PROPS.has(key)) return false
    timer ??=
      now.slide.layers.some((l) => l.kind === 'timer') || Boolean(now.theme?.layers?.some((l) => l.kind === 'timer'))
    if (timer) return false
  }
  return true
}

/** The next slide as the screen it is from paints it, drawn still as a thumbnail is. */
const NextSlide = React.memo(function NextSlide({ slide, theme, frame, ...rest }: NextSlideProps) {
  const themed = useMemo(() => applyThemeToSlide(slide, theme, frame), [slide, theme, frame])
  return <SlideView {...rest} frame={frame} slide={themed} still />
}, sameNextSlide)

/**
 * Another output, live and as it shows, letterboxed in its box: an audience
 * screen through ProgramView with its own theme and layers; a
 * stage screen through its own stage layout. One level deep at most
 * (outputObjectView), and never the screen being painted.
 */
const OutputBox = React.memo(function OutputBox({
  obj,
  w,
  h,
  host,
  depth,
  state,
  stageLayouts,
  themes,
  timerSeconds,
  timerActive,
  timerLabel,
  resolveAsset,
  itemName,
  preview,
  placeholders,
  still,
  live
}: {
  obj: StageObject
  w: number
  h: number
  host: string | null
  depth: number
  state: ProgramState
  stageLayouts: StageLayout[]
  themes?: Theme[]
  timerSeconds: number
  timerActive: boolean
  timerLabel?: string
  resolveAsset?: (id: string) => string | undefined
  itemName?: (id: string) => string | undefined
  preview?: boolean
  placeholders?: boolean
  still: boolean
  live?: number
}) {
  const view = outputObjectView(obj.outputId, state.outputs, { host, depth })
  if (view.show === 'unset') {
    return placeholders ? <PicturePlaceholder label={STAGE_OBJECT_LABELS.output} width={w} /> : null
  }
  if (view.show === 'missing') return <PicturePlaceholder label={tr('Output not found')} width={w} />

  const output = view.output
  const frame = pictureFrame(w, h, sizeOf(output))
  const fw = Number(frame.width)
  // A screen that is switched off is drawn as it would be, from posters: nobody watches it move.
  const quiet = still || !output.enabled
  // A screen shown inside a screen inside this one, or this one itself: named, not painted.
  if (view.show === 'self' || view.show === 'nested') {
    return (
      <div style={frame} data-stage-output-object={output.id} data-stage-output-nested="">
        <PicturePlaceholder label={output.name} width={fw} />
      </div>
    )
  }
  return (
    <div style={frame} data-stage-output-object={output.id}>
      {view.show === 'audience' ? (
        <ProgramView
          state={state}
          output={output}
          themes={themes}
          width={fw}
          timerSeconds={timerSeconds}
          timerActive={timerActive}
          timerLabel={timerLabel}
          resolveAsset={resolveAsset}
          preview={preview}
          still={quiet}
        />
      ) : (
        <StageView
          layout={stageLayoutFor(stageLayouts, output)}
          state={state}
          output={output}
          themes={themes}
          width={fw}
          timerSeconds={timerSeconds}
          timerActive={timerActive}
          timerLabel={timerLabel}
          resolveAsset={resolveAsset}
          itemName={itemName}
          preview={preview}
          stageLayouts={stageLayouts}
          depth={depth + 1}
          still={quiet}
          live={live}
        />
      )}
      {obj.caption !== false && (
        <span
          data-stage-caption=""
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            padding: '2px 6px',
            background: 'rgba(0,0,0,.62)',
            color: 'rgba(255,255,255,.86)',
            font: `500 ${Math.max(9, Math.round(fw * 0.038))}px/1.4 system-ui, sans-serif`,
            letterSpacing: '.01em',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {output.enabled ? output.name : tr('{name} · off', { name: output.name })}
        </span>
      )}
    </div>
  )
})

/** A stage screen is for the band to read: the pictures in it never play a clip's sound, the audience's screens do. */
export const StageView: React.FC<StageViewProps> = (props) => (
  <SilentMedia.Provider value>
    <StageScreen {...props} />
  </SilentMedia.Provider>
)

const StageScreen: React.FC<StageViewProps> = ({
  layout,
  state,
  width,
  output = null,
  themes,
  timerSeconds = 0,
  timerActive = false,
  timerLabel,
  resolveAsset,
  itemName,
  preview,
  placeholders,
  stageLayouts = [],
  depth = 0,
  still = false,
  live,
  className,
  style
}) => {
  // The screen's own shape, the layout whole in the middle of it; on its own (its editor, its card), the layout's.
  const page = sizeOf(layout)
  const screen = output ? sizeOf(output) : page
  const height = (width * screen.height) / screen.width
  const on = placePage(page, { width, height })
  const scale = on.scale
  const content = state.content
  const next = state.next ?? null

  /*
   * The picture of the slide is an audience screen's picture: the one the
   * object names, else the first that is on (pictureOutputOf), with its theme
   * and layers.
   */
  const pictureFor = (obj: StageObject): { output: Output | null; theme: Theme | null } => {
    const screen = pictureOutputOf(state.outputs, obj.outputId)
    return {
      output: screen ?? null,
      theme: screen?.themeId ? themes?.find((t) => t.id === screen.themeId) ?? null : null
    }
  }
  const pictureState = useMemo(() => ({ ...state, blackout: false }), [state])

  const current = useMemo(() => contentWords(content), [content])
  // The next slide's words, or the next verse with its reference, as current-text reads them.
  const coming = useMemo(() => contentWords(next), [next])
  // The next verse painted as the audience screen would paint it: its theme and layout, nothing else up.
  const nextState = useMemo(
    () =>
      next?.type === 'scripture'
        ? { ...state, content: next, blackout: false, media: null, props: [], messages: [] }
        : null,
    [next, state]
  )
  const notes = useMemo(() => contentNotes(content), [content])
  const group = useMemo(() => contentGroup(content), [content])
  const item = contentItemName(content, (id) => itemName?.(id))
  const message = state.stageMessage?.text ?? ''
  const timerRuns = useTimerRuns()
  const timerRunning = useSessionTimerRuns(timerActive)
  // What "Shown when" reads.
  const facts = useMemo<StageFacts>(
    () => ({ 'current-text': current, 'next-text': coming, notes, message, group, timerRunning, timerRuns }),
    [current, coming, notes, message, group, timerRunning, timerRuns]
  )

  /** What is painted now. Its conditions are a screen's, not the editor's: a layout is designed with everything in view. */
  const objects = (layout?.objects ?? []).filter((obj) => obj.visible && (placeholders || stageConditionsHold(obj.showWhen, facts)))
  const moving = live === undefined ? null : movingPictures(objects, state.outputs, live, { host: output?.id, depth })
  const quiet = (obj: StageObject): boolean => still || (moving !== null && !moving.has(obj.id))
  const label = (obj: StageObject): string | undefined => (placeholders ? STAGE_OBJECT_LABELS[obj.kind] : undefined)

  const body = (obj: StageObject): React.ReactNode => {
    // Inside the border, which takes its width off both sides.
    const edge = obj.border && obj.border.width > 0 ? obj.border.width * scale * 2 : 0
    const w = Math.max(0, obj.rect.w * scale - edge)
    const h = Math.max(0, obj.rect.h * scale - edge)
    switch (obj.kind) {
      case 'current-slide': {
        if (!content && placeholders) return <PicturePlaceholder label={STAGE_OBJECT_LABELS[obj.kind]} width={w} />
        const picture = pictureFor(obj)
        const frame = pictureFrame(w, h, sizeOf(picture.output))
        return (
          <div style={frame} data-stage-picture="current" data-stage-picture-of={picture.output?.id ?? ''}>
            <ProgramView
              state={pictureState}
              output={picture.output}
              themes={themes}
              width={Number(frame.width)}
              timerSeconds={timerSeconds}
              timerActive={timerActive}
              timerLabel={timerLabel}
              resolveAsset={resolveAsset}
              preview={preview}
              still={quiet(obj)}
            />
          </div>
        )
      }
      case 'next-slide': {
        if (!next) return placeholders ? <PicturePlaceholder label={STAGE_OBJECT_LABELS[obj.kind]} width={w} /> : null
        const picture = pictureFor(obj)
        const frame = pictureFrame(w, h, sizeOf(picture.output))
        // Still, as a thumbnail is: its video playing was a second decoder in the stage screen for a clip not up yet.
        return (
          <div style={frame} data-stage-picture="next" data-stage-picture-of={picture.output?.id ?? ''}>
            {next.type === 'scripture' && nextState ? (
              <ProgramView
                state={nextState}
                output={picture.output}
                themes={themes}
                width={Number(frame.width)}
                timerSeconds={timerSeconds}
                timerActive={timerActive}
                timerLabel={timerLabel}
                resolveAsset={resolveAsset}
                preview
                still
              />
            ) : next.type === 'slide' ? (
              <NextSlide
                slide={next.slide}
                theme={picture.theme}
                width={Number(frame.width)}
                frame={sizeOf(picture.output)}
                timerSeconds={timerSeconds}
                timerLabel={timerLabel}
                timerActive={timerActive}
                resolveAsset={resolveAsset}
              />
            ) : null}
          </div>
        )
      }
      case 'current-text':
        return <WordsBox style={obj.style} scale={scale} words={current} placeholder={label(obj)} />
      case 'next-text':
        return <WordsBox style={obj.style} scale={scale} words={coming} placeholder={label(obj)} />
      case 'notes':
        return <WordsBox style={obj.style} scale={scale} words={notes} placeholder={label(obj)} />
      case 'message':
        return (
          <WordsBox
            style={obj.style}
            scale={scale}
            words={message}
            placeholder={label(obj)}
            flashColor={obj.flash?.on ? obj.flash.color : undefined}
            flashAt={state.stageMessage?.at ?? 0}
          />
        )
      case 'item':
        return <WordsBox style={obj.style} scale={scale} words={item} placeholder={label(obj)} />
      case 'group':
        return <WordsBox style={obj.style} scale={scale} words={group} placeholder={label(obj)} />
      case 'text':
        return <WordsBox style={obj.style} scale={scale} words={obj.text ?? ''} placeholder={label(obj)} />
      case 'clock':
        return <ClockBox style={obj.style} scale={scale} hours={obj.clock?.hours} seconds={obj.clock?.seconds} />
      case 'timer':
        return <LiveTimerBox obj={obj} scale={scale} timerSeconds={timerSeconds} timerLabel={timerLabel} />
      case 'output':
        return (
          <OutputBox
            obj={obj}
            w={w}
            h={h}
            host={output?.id ?? null}
            depth={depth}
            state={state}
            stageLayouts={stageLayouts}
            themes={themes}
            timerSeconds={timerSeconds}
            timerActive={timerActive}
            timerLabel={timerLabel}
            resolveAsset={resolveAsset}
            itemName={itemName}
            preview={preview}
            placeholders={placeholders}
            still={quiet(obj)}
            live={live}
          />
        )
      default:
        return null
    }
  }

  return (
    <div
      className={className}
      data-stage-view={layout?.id ?? ''}
      data-stage-output={output?.id}
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        background: layout?.background || '#000',
        ...style
      }}
    >
      {objects.map((obj) => (
        <div key={obj.id} data-stage-object={obj.kind} data-stage-object-id={obj.id} style={boxStyle(obj, scale, on)}>
          {body(obj)}
        </div>
      ))}
    </div>
  )
}

/** Fills its parent's width, for a stage layout dropped into a flexible box. */
export const StageViewAuto: React.FC<Omit<StageViewProps, 'width'>> = (props) => {
  const shape = props.output ? sizeOf(props.output) : sizeOf(props.layout)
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
  // Its height from its width in CSS, not from the stage drawn inside it; see SlideViewAuto.
  return (
    <div
      ref={ref}
      style={{ width: '100%', position: 'relative', lineHeight: 0, aspectRatio: `${shape.width} / ${shape.height}`, overflow: 'hidden', contain: 'strict' }}
    >
      {w > 0 && (
        <div style={{ position: 'absolute', left: 0, top: 0 }}>
          <StageView {...props} width={w} />
        </div>
      )}
    </div>
  )
}
