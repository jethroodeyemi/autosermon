/**
 * Props, scrolling text and per-screen layers: the pure part.
 *
 * Everything here is arithmetic or shape-checking with no DOM and no IPC, so
 * the main process, the renderer and the unit tests all use the one copy. The
 * browser display (server/pages.ts) cannot import it and carries a vanilla-JS
 * port of `scrollPlan`/`scrollOffset`; the unit tests pin both to the same
 * numbers.
 */
import { tr, trx } from './i18n'
import type {
  Id,
  Layer,
  Output,
  OutputLayers,
  ProgramProp,
  Prop,
  ScrollDirection,
  Slide,
  SoundLayer,
  SoundOutputs,
  TextLayer,
  TextScroll,
  TextStyle,
  TimerLayer
} from './types'
import { CANVAS, defaultTextStyle } from './defaults'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const finite = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/* --------------------------------------------------------------- layers */

/** Every layer on: what a screen paints until the operator says otherwise. */
export const ALL_LAYERS: OutputLayers = { videoInput: true, media: true, slides: true, props: true, messages: true }

/**
 * A screen's layers, from whatever was stored.
 *
 * Outputs saved before layers existed carry none, and a hand-edited file can
 * carry anything; only an explicit `false` switches a layer off, so a screen
 * never loses a layer to a missing or mangled value.
 */
export const coerceOutputLayers = (v: unknown): OutputLayers => {
  const o = isRecord(v) ? v : {}
  return {
    videoInput: o.videoInput !== false,
    media: o.media !== false,
    slides: o.slides !== false,
    props: o.props !== false,
    messages: o.messages !== false
  }
}

/** The layers a clip can be on, in the order a screen paints them. */
export const SOUND_LAYERS: readonly SoundLayer[] = ['media', 'slides', 'props', 'messages']

/**
 * The one screen whose videos make their sound, for each layer a clip can be
 * on.
 *
 * Every audience screen plays the same clip through the same speakers, kept
 * only within half a second of the others, so with each making its sound the
 * room heard it two and three times over, a beat apart. One screen sounds
 * each layer: of the switched-on audience screens with a window open (`open`)
 * and not cut on their own that paint it, the first of those painting the
 * most layers, so one screen sounds them all where one can. A layer is
 * sounded only where it is painted: a screen with Media off would leave a
 * clip on the media layer silent. A screen cut alone hands its sound on, as
 * the screens it leaves still show the clip. Null for a layer no screen
 * paints.
 */
export const soundOutputsOf = (
  outputs: readonly Pick<Output, 'id' | 'enabled' | 'role' | 'layers'>[],
  open: (id: Id) => boolean
): SoundOutputs => {
  const best: SoundOutputs = { media: null, slides: null, props: null, messages: null }
  const most: Record<SoundLayer, number> = { media: 0, slides: 0, props: 0, messages: 0 }
  for (const o of outputs) {
    if (!o.enabled || (o.role ?? 'audience') !== 'audience' || !open(o.id)) continue
    const l = coerceOutputLayers(o.layers)
    const painted = SOUND_LAYERS.filter((k) => l[k]).length
    for (const k of SOUND_LAYERS) {
      if (!l[k] || painted <= most[k]) continue
      best[k] = o.id
      most[k] = painted
    }
  }
  return best
}

/* -------------------------------------------------------------- scrolling */

export const SCROLL_SPEED = { min: 10, max: 800 } as const
export const SCROLL_GAP_MAX = 2000
export const FEATHER_MAX = 50

/** A new scrolling text box: a left-running ticker that repeats. */
export const DEFAULT_SCROLL: TextScroll = {
  enabled: true,
  direction: 'left',
  speed: 120,
  start: 'auto',
  featherStart: 0,
  featherEnd: 0,
  repeat: true,
  gap: 200,
  joinLines: true,
  separator: '•'
}

const DIRECTIONS: ScrollDirection[] = ['left', 'right', 'up', 'down']

/** A stored scroll setting forced into shape, or null when there is none. */
export const coerceScroll = (v: unknown): TextScroll | null => {
  if (!isRecord(v)) return null
  const d = DEFAULT_SCROLL
  return {
    enabled: v.enabled === true,
    direction: DIRECTIONS.includes(v.direction as ScrollDirection) ? (v.direction as ScrollDirection) : d.direction,
    speed: clamp(finite(v.speed, d.speed), SCROLL_SPEED.min, SCROLL_SPEED.max),
    start: v.start === 'visible' ? 'visible' : 'auto',
    featherStart: clamp(finite(v.featherStart, 0), 0, FEATHER_MAX),
    featherEnd: clamp(finite(v.featherEnd, 0), 0, FEATHER_MAX),
    repeat: typeof v.repeat === 'boolean' ? v.repeat : d.repeat,
    gap: clamp(finite(v.gap, d.gap), 0, SCROLL_GAP_MAX),
    joinLines: typeof v.joinLines === 'boolean' ? v.joinLines : d.joinLines,
    separator: typeof v.separator === 'string' ? v.separator.slice(0, 8) : d.separator
  }
}

export type ScrollAxis = 'x' | 'y'

export const scrollAxis = (direction: ScrollDirection): ScrollAxis =>
  direction === 'left' || direction === 'right' ? 'x' : 'y'

/** The scroll setting of a layer, when it is a text layer that actually scrolls. */
export const activeScroll = (layer: Layer): TextScroll | null =>
  layer.kind === 'text' && layer.scroll?.enabled ? layer.scroll : null

/**
 * The words a scrolling box shows.
 *
 * ProPresenter's "Replace line returns": a ticker is one line, so a
 * three-line announcement becomes "one • two • three". Only for sideways text;
 * upward text keeps its lines, which is the point of a credit roll.
 */
export const scrollingText = (text: string, scroll: TextScroll | null | undefined): string => {
  if (!scroll?.enabled || scrollAxis(scroll.direction) !== 'x') return text
  // Sideways text is one line whatever happens; without a separator the lines just run on.
  if (!scroll.joinLines) return text.replace(/[ \t]*\r?\n[ \t]*/g, ' ')
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const sep = scroll.separator.trim()
  return lines.join(sep ? ` ${sep} ` : '   ')
}

/**
 * The path scrolling text takes, in canvas units and seconds.
 *
 * Offsets are translations of the track along its axis. The track is anchored
 * at the edge the text leaves from — the left edge for text running left, the
 * right edge for text running right — so an offset of 0 is "in view, from
 * that edge", and text running left moves through negative offsets.
 *
 * Without Repeat the text crosses the whole box and leaves it before coming
 * round again. With Repeat, copies follow one another `gap` apart and the loop
 * is one copy-and-gap long, which is what makes it seamless: at the end of a
 * cycle every copy stands where the one ahead of it began.
 */
export interface ScrollPlan {
  axis: ScrollAxis
  /** Copies of the text in the track. */
  copies: number
  /** Played once before the loop starts; only when a repeating ticker starts off-screen. */
  entrance: { from: number; to: number; seconds: number } | null
  loop: { from: number; to: number; seconds: number }
  /** How far into its cycle the loop already is at the start, in seconds. */
  lead: number
}

export interface ScrollMeasure {
  /** The box's length along the axis. */
  box: number
  /** One copy of the text along the axis. */
  content: number
}

export const scrollPlan = (scroll: TextScroll, measure: ScrollMeasure): ScrollPlan => {
  const axis = scrollAxis(scroll.direction)
  // Toward the negative end for left and up, the positive end for right and down.
  const sign = scroll.direction === 'left' || scroll.direction === 'up' ? -1 : 1
  const v = clamp(finite(scroll.speed, DEFAULT_SCROLL.speed), 1, SCROLL_SPEED.max)
  const box = Math.max(1, finite(measure.box, 1))
  const content = Math.max(1, finite(measure.content, 1))
  const gap = clamp(finite(scroll.gap, 0), 0, SCROLL_GAP_MAX)

  if (scroll.repeat) {
    const unit = content + gap
    return {
      axis,
      copies: Math.ceil(box / unit) + 2,
      entrance: scroll.start === 'auto' ? { from: -sign * box, to: 0, seconds: box / v } : null,
      loop: { from: 0, to: sign * unit, seconds: unit / v },
      lead: 0
    }
  }
  return {
    axis,
    copies: 1,
    entrance: null,
    loop: { from: -sign * box, to: sign * content, seconds: (box + content) / v },
    // "In view" is the point of the crossing where the text has just come fully in.
    lead: scroll.start === 'visible' ? box / v : 0
  }
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** Where the track stands `seconds` after the text went up. */
export const scrollOffset = (plan: ScrollPlan, seconds: number): number => {
  let t = Math.max(0, finite(seconds, 0))
  if (plan.entrance) {
    if (t < plan.entrance.seconds) return lerp(plan.entrance.from, plan.entrance.to, t / plan.entrance.seconds)
    t -= plan.entrance.seconds
  }
  const period = plan.loop.seconds
  if (!(period > 0)) return plan.loop.from
  const phase = (((t + plan.lead) % period) + period) % period
  return lerp(plan.loop.from, plan.loop.to, phase / period)
}

/**
 * The CSS animation timings that play a plan from `elapsed` seconds in.
 *
 * Negative delays start an animation part-way through, which is how a screen
 * that opened late, or a ticker re-mounted after a blackout, lands on the same
 * frame as every other screen instead of starting again.
 */
export const scrollTimings = (
  plan: ScrollPlan,
  elapsed: number
): { entrance: { seconds: number; delay: number } | null; loop: { seconds: number; delay: number } } => {
  const e = Math.max(0, finite(elapsed, 0))
  const entrance = plan.entrance ? { seconds: plan.entrance.seconds, delay: -e } : null
  return {
    entrance,
    loop: { seconds: plan.loop.seconds, delay: (plan.entrance?.seconds ?? 0) - e - plan.lead }
  }
}

/**
 * The fade at each end, as a CSS mask, or undefined when there is none.
 *
 * Opaque in the middle and transparent at the edges, so the text dissolves
 * into the box rather than being cut by it.
 */
export const featherMask = (scroll: TextScroll): string | undefined => {
  const a = clamp(finite(scroll.featherStart, 0), 0, FEATHER_MAX)
  const b = clamp(finite(scroll.featherEnd, 0), 0, FEATHER_MAX)
  if (a <= 0 && b <= 0) return undefined
  const to = scrollAxis(scroll.direction) === 'x' ? 'to right' : 'to bottom'
  return `linear-gradient(${to}, transparent 0%, #000 ${a}%, #000 ${100 - b}%, transparent 100%)`
}

/* -------------------------------------------------------- program props */

/** Whether a prop is on the screens. */
export const isPropUp = (list: readonly ProgramProp[], id: string): boolean => list.some((p) => p.id === id)

/**
 * The stamp for a prop going up now, strictly after every one already up.
 *
 * Activation order is stacking order, and two props shown in the same
 * millisecond must still have an order.
 */
export const nextPropStamp = (list: readonly ProgramProp[], now: number): number =>
  list.reduce((latest, p) => Math.max(latest, p.at + 1), now)

/**
 * Puts a prop up, on top of the others.
 *
 * A prop that is already up stays where it is and keeps its stamp — showing it
 * again must not restart its ticker or move it in the stack — but takes the
 * slide it is given, which is how a saved edit reaches the screens.
 */
export const withPropShown = (
  list: readonly ProgramProp[],
  prop: Pick<Prop, 'id' | 'name' | 'slide'>,
  now: number
): ProgramProp[] =>
  isPropUp(list, prop.id)
    ? list.map((p) => (p.id === prop.id ? { ...p, name: prop.name, slide: prop.slide } : p))
    : [...list, { id: prop.id, name: prop.name, slide: prop.slide, at: nextPropStamp(list, now) }]

export const withPropHidden = (list: readonly ProgramProp[], id: string): ProgramProp[] =>
  list.filter((p) => p.id !== id)

export const withPropToggled = (
  list: readonly ProgramProp[],
  prop: Pick<Prop, 'id' | 'name' | 'slide'>,
  now: number
): ProgramProp[] => (isPropUp(list, prop.id) ? withPropHidden(list, prop.id) : withPropShown(list, prop, now))

/** A prop's slide as it goes to the screens: anything a renderer would trip on is refused. */
export const paintableSlide = (v: unknown): v is Slide =>
  isRecord(v) && isRecord(v.background) && Array.isArray(v.layers)

/** One prop entry from outside (a sync peer), or null when it cannot be painted. */
export const coerceProgramProp = (v: unknown): ProgramProp | null => {
  if (!isRecord(v)) return null
  if (typeof v.id !== 'string' || !v.id || !paintableSlide(v.slide)) return null
  return {
    id: v.id,
    name: typeof v.name === 'string' ? v.name : tr('Prop'),
    slide: v.slide,
    at: finite(v.at, Date.now())
  }
}

/* --------------------------------------------------------------- samples */

const NO_FILL = { type: 'none' as const, value: '' }

const base = (id: string, name: string, rect: Layer['rect']) => ({
  id,
  name,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false
})

const text = (
  id: string,
  name: string,
  rect: Layer['rect'],
  body: string,
  style: Partial<TextStyle>,
  scroll?: TextScroll
): TextLayer => ({
  ...base(id, name, rect),
  kind: 'text',
  text: body,
  style: defaultTextStyle({ autofit: 'off', padding: 0, ...style }),
  highlights: [],
  linkedKey: null,
  ...(scroll ? { scroll } : {})
})

const box = (id: string, name: string, rect: Layer['rect'], fill: string, radius = 0): Layer => ({
  ...base(id, name, rect),
  kind: 'shape',
  shape: radius > 0 ? 'rounded' : 'rectangle',
  fill,
  stroke: null,
  radius
})

const timer = (id: string, name: string, rect: Layer['rect'], style: Partial<TextStyle>): TimerLayer => ({
  ...base(id, name, rect),
  kind: 'timer',
  format: 'ms',
  showSessionName: false,
  hideWhenInactive: false,
  onEnd: 'zero',
  onOverrun: 'color',
  style: defaultTextStyle({ autofit: 'off', padding: 0, ...style })
})

const propSlide = (id: string, layers: Layer[]): Slide => ({
  id: `${id}-slide`,
  kind: 'text',
  background: NO_FILL,
  transition: { kind: 'fade', duration: 600 },
  layers
})

/**
 * The props a new library opens with, all of them editable.
 *
 * Six standard ones, each in its own place and its own type: notices running
 * across the top, a speaker's name and title, a tag in the corner, a
 * countdown, the church's web address, and a title over everything. All on a
 * transparent canvas, since a prop sits over the slide. Laid down whole when
 * there is no props file; a library from before gets the ones it has not
 * seen, once (PROPS_ADDED_IN), and one the church deletes stays deleted.
 *
 * The announcement ticker is ProPresenter's own example: a black bar across
 * the top, a red label and the notices running through it. Placeholder words
 * only — nothing here knows the church's name.
 */
export const sampleProps = (now = Date.now()): Prop[] => {
  const W = CANVAS.width
  const H = CANVAS.height
  const bar = 104
  // Room to spare round the label, so it stays on one line even as a small thumbnail.
  const label = 480
  const stamp = { createdAt: now, updatedAt: now }
  return [
    {
      id: 'prop-announcements',
      name: tr('Announcement ticker'),
      ...stamp,
      slide: propSlide('prop-announcements', [
        box('prop-announcements-bar', tr('Bar'), { x: 0, y: 0, w: W, h: bar }, '#000000'),
        box('prop-announcements-label-box', tr('Label box'), { x: 0, y: 0, w: label, h: bar }, '#d62828'),
        text(
          'prop-announcements-label',
          tr('Label'),
          { x: 0, y: 0, w: label, h: bar },
          tr('Announcements'),
          { fontSize: 38, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.04 }
        ),
        text(
          'prop-announcements-text',
          tr('Scrolling text'),
          { x: label, y: 0, w: W - label, h: bar },
          tr('Welcome to Your church\nMidweek service Wednesday at 7pm\nYouth night Friday at 6pm'),
          { fontSize: 46, fontWeight: 700, textTransform: 'uppercase', align: 'left', padding: 12 },
          { ...DEFAULT_SCROLL, speed: 140, featherStart: 4, featherEnd: 6, gap: 200 }
        )
      ])
    },
    {
      id: 'prop-lower-third',
      name: tr('Lower third'),
      ...stamp,
      slide: propSlide('prop-lower-third', [
        box('prop-lower-third-bar', tr('Bar'), { x: 120, y: 790, w: 1080, h: 180 }, 'rgba(8,12,20,.84)', 18),
        box('prop-lower-third-accent', tr('Accent'), { x: 120, y: 790, w: 12, h: 180 }, '#e5484d'),
        text(
          'prop-lower-third-name',
          tr('Name'),
          { x: 172, y: 806, w: 1000, h: 92 },
          tr('Speaker name'),
          { fontSize: 62, fontWeight: 700, align: 'left', verticalAlign: 'bottom', autofit: 'shrink' }
        ),
        text(
          'prop-lower-third-title',
          'Title',
          { x: 172, y: 900, w: 1000, h: 56 },
          tr('Title or role'),
          { fontSize: 36, fontWeight: 500, color: 'rgba(255,255,255,.78)', align: 'left', verticalAlign: 'top', autofit: 'shrink' }
        )
      ])
    },
    {
      id: 'prop-corner-text',
      name: tr('Corner tag'),
      ...stamp,
      slide: propSlide('prop-corner-text', [
        box('prop-corner-text-box', tr('Box'), { x: W - 420, y: 56, w: 360, h: 84 }, 'rgba(0,0,0,.45)', 16),
        text(
          'prop-corner-text-name',
          tr('Name'),
          { x: W - 420, y: 56, w: 360, h: 84 },
          tr('Your church'),
          { fontSize: 36, fontWeight: 600, autofit: 'shrink', padding: 10 }
        )
      ])
    },
    // The app's timer in a box at the bottom right, under a small label.
    {
      id: 'prop-countdown',
      name: tr('Countdown'),
      ...stamp,
      slide: propSlide('prop-countdown', [
        box('prop-countdown-box', tr('Box'), { x: W - 520, y: H - 220, w: 440, h: 160 }, 'rgba(8,12,20,.84)', 20),
        text('prop-countdown-label', tr('Label'), { x: W - 490, y: H - 206, w: 380, h: 40 }, tr('Starting in'), {
          fontFamily: 'Inter',
          fontSize: 26,
          fontWeight: 600,
          color: 'rgba(255,255,255,.7)',
          textTransform: 'uppercase',
          letterSpacing: 0.14
        }),
        timer('prop-countdown-timer', tr('Timer'), { x: W - 490, y: H - 166, w: 380, h: 96 }, { fontSize: 84, fontWeight: 600 })
      ])
    },
    // Where to find the church online, in a pill at the bottom centre.
    {
      id: 'prop-website',
      name: tr('Website'),
      ...stamp,
      slide: propSlide('prop-website', [
        box('prop-website-pill', tr('Pill'), { x: 610, y: H - 108, w: 700, h: 68 }, 'rgba(0,0,0,.55)', 34),
        text('prop-website-text', tr('Address'), { x: 610, y: H - 108, w: 700, h: 68 }, tr('yourchurch.org  ·  @yourchurch'), {
          fontFamily: 'Inter',
          fontSize: 32,
          fontWeight: 600,
          letterSpacing: 0.02,
          autofit: 'shrink',
          padding: 8
        })
      ])
    },
    // A title over everything: a soft scrim, the title in Playfair Display, a gold rule and a line under it.
    {
      id: 'prop-title-card',
      name: tr('Title card'),
      ...stamp,
      slide: propSlide('prop-title-card', [
        box('prop-title-card-scrim', tr('Scrim'), { x: 0, y: 0, w: W, h: H }, 'rgba(0,0,0,.55)'),
        text('prop-title-card-title', 'Title', { x: 160, y: 330, w: 1600, h: 270 }, tr('Sermon title'), {
          fontFamily: 'Playfair Display',
          fontSize: 120,
          fontWeight: 600,
          lineHeight: 1.1,
          verticalAlign: 'bottom',
          autofit: 'shrink'
        }),
        box('prop-title-card-rule', trx('line', 'Rule'), { x: 900, y: 628, w: 120, h: 4 }, '#f5b942'),
        text('prop-title-card-subtitle', 'Subtitle', { x: 160, y: 660, w: 1600, h: 70 }, tr('Series name'), {
          fontFamily: 'Inter',
          fontSize: 38,
          fontWeight: 500,
          color: 'rgba(255,255,255,.8)',
          textTransform: 'uppercase',
          letterSpacing: 0.12,
          autofit: 'shrink'
        })
      ])
    }
  ]
}

/**
 * The sample props by the props-file version that first shipped them.
 *
 * A library written before that version is given the ones it has never had,
 * once, when it is next opened (library.ts). Once, so a church that deletes
 * one is not handed it again; the first three shipped with the props file.
 */
export const PROPS_ADDED_IN: Readonly<Record<Id, number>> = {
  'prop-countdown': 2,
  'prop-website': 2,
  'prop-title-card': 2
}

/** The names samples first shipped under, where they have been given standard ones. */
export const PROPS_RENAMED: Readonly<Record<Id, string>> = {
  'prop-announcements': 'Announcements bar',
  'prop-corner-text': 'Corner text'
}
