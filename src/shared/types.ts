/**
 * AutoSermon shared domain model.
 *
 * Everything in this file is structural data that crosses the main <-> renderer
 * boundary, gets persisted to disk, or is serialised into one of the AutoSermon
 * file formats. Keep it free of runtime imports so it can be consumed from the
 * main process, the preload bridge, the renderer and the projection window.
 */

import { tr } from './i18n'
import { partInAnyLanguage, partInAppLanguage } from './service-names'
import type { AudioMix, CameraControl, PipPosition, SwitcherLevels, SwitcherPanel, SwitcherStyle, SwitcherView } from './switcher'

/* ------------------------------------------------------------------ ids */

export type Id = string

/* -------------------------------------------------------------- slides */

export type SlideKind = 'text' | 'timer' | 'image' | 'video' | 'scripture' | 'blank'

export type LayerKind = 'text' | 'timer' | 'html' | 'icon' | 'shape' | 'image' | 'video' | 'videoInput' | 'qr'

export type TextAlign = 'left' | 'center' | 'right' | 'justify'
export type VerticalAlign = 'top' | 'middle' | 'bottom'
export type TextTransform = 'none' | 'uppercase' | 'lowercase' | 'capitalize'
export type ListStyle = 'none' | 'bullet' | 'number'
export type Autofit = 'off' | 'both' | 'shrink'
/**
 * How a picture or video sits in its frame, as ProPresenter names them:
 * `contain` Scale to Fit, `cover` Scale to Fill, `fill` Stretch to Fill,
 * `blur` Scale + Blur (fitted, over a blurred fill of itself, so the bars are
 * the picture rather than black), `custom` Custom Fit (sized and placed by
 * `crop`).
 */
export type MediaFit = 'contain' | 'cover' | 'fill' | 'blur' | 'custom'

/** Custom Fit: the media's size and place in its frame. */
export interface MediaCrop {
  /** 1 is the size Scale to Fit gives it; 2 is twice that. */
  scale: number
  /** Its centre's offset from the frame's centre, in percent of the frame's width and height. */
  x: number
  y: number
}

/** A background is either a flat colour, a CSS gradient, or a media file. */
export interface Background {
  /**
   * `none` paints nothing at all, letting whatever is behind show through.
   *
   * That is what makes the program's media layer visible: a scripture theme
   * with a solid fill covers it completely, so a theme has to be able to say
   * "no fill" the way a slide already can.
   */
  type: 'none' | 'solid' | 'gradient' | 'image' | 'video'
  /** CSS colour or gradient string; used when type is solid/gradient. */
  value: string
  /** Media library asset id; used when type is image/video. */
  assetId?: Id
  fit?: MediaFit
  /** With `fit: 'custom'`. */
  crop?: MediaCrop
  /** Video only. */
  loop?: boolean
  autoplay?: boolean
  muted?: boolean
  /** 0..1 dim overlay painted above the background. */
  dim?: number
  /** 0..1, how loud a video with its sound on plays; absent is full. Set from the media controls. */
  volume?: number
}

export interface TextStyle {
  fontFamily: string
  /** null = autofit decides. */
  fontSize: number | null
  fontWeight: number
  italic: boolean
  underline: boolean
  strikethrough: boolean
  color: string
  align: TextAlign
  verticalAlign: VerticalAlign
  lineHeight: number
  letterSpacing: number
  textTransform: TextTransform
  list: ListStyle
  autofit: Autofit
  padding: number
  /** Text-box background behind the glyphs. */
  boxBackground: string | null
  boxOpacity: number
  /** The background's corner radius, canvas px; absent or 0 for square corners. */
  boxRadius?: number
  stroke: { width: number; color: string } | null
  shadow: { x: number; y: number; blur: number; color: string } | null
  /** Colour applied to `highlights` ranges. */
  highlightColor: string
}

/** Rect in canvas units (canvas is `SlideCanvas.width` x `SlideCanvas.height`). */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface LayerBase {
  id: Id
  kind: LayerKind
  name: string
  rect: Rect
  rotation: number
  opacity: number
  visible: boolean
  locked: boolean
  /** How it comes onto the screens as its slide appears (shared/entrance.ts); none when absent. */
  entrance?: 'fade' | 'rise' | 'zoom'
  /**
   * Its entrance and exit, with their own timing (shared/motion.ts). Set, it
   * is what the screens play, in place of `entrance`.
   */
  motion?: LayerMotion
  /** A drop shadow that follows its outline: a box, a shape, a picture's own edges. */
  shadow?: LayerShadow | null
  /** Shown on the screens only while these hold (shared/visibility.ts); absent is always. */
  showWhen?: LayerShowWhen | null
  /**
   * In a theme: each slide's own pictures and videos, its background picture
   * or video among them, and the text boxes the theme leaves where they are,
   * are drawn scaled to fit inside this layer, as a slide beside a camera
   * (shared/slide-box.ts). A theme's first such layer is the one; on a slide
   * or a prop it does nothing.
   */
  slideBox?: boolean
  /**
   * One of a slide's own layers set in its screen's theme's slide box: drawn
   * at the box's size and cut to it (shared/slide-box.ts). Made as the slide
   * is painted, never saved.
   */
  inBox?: SlideBoxFit | null
}

/** Where a slide is drawn in its theme's slide box (shared/slide-box.ts). */
export interface SlideBoxFit {
  /** The box, in canvas units: what is drawn in it is cut to it, its corners rounded by `radius`. */
  rect: Rect
  radius: number
  /** The slide's whole canvas, scaled by this, its top-left corner at x, y in canvas units. */
  scale: number
  x: number
  y: number
  /** The slide's own size, when it is not 1920 x 1080. */
  page?: SlideCanvas
}

/** How a layer moves (shared/motion.ts): the effect of one step of its entrance or exit. */
export type MotionEffect = 'fade' | 'rise' | 'drop' | 'slide' | 'wipe' | 'grow' | 'zoom' | 'scale' | 'pop' | 'turn' | 'blur' | 'flicker'
/** Where a slide, wipe or grow comes in from or leaves by; for a zoom, scale, pop or turn, the point it is about. */
export type MotionSide = 'left' | 'right' | 'top' | 'bottom' | 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
/** A text box's words moved whole, or one line, word or letter after another. */
export type MotionPieces = 'box' | 'line' | 'word' | 'letter'
/** Which pieces go first: from the first, from the last, in no order, or from the middle out. */
export type MotionOrder = 'forward' | 'backward' | 'random' | 'middle'
/** The curve a step moves on; custom is the step's own `curve`. */
export type MotionEase = 'smooth' | 'snappy' | 'gentle' | 'swift' | 'bounce' | 'linear' | 'custom'

/** One effect of an entrance or exit. A layer's steps play together, each on its own clock. */
export interface MotionStep {
  effect: MotionEffect
  /** Slide, wipe, grow: where it comes from. Zoom, scale, pop, turn: the point it is about. Absent is the usual for the effect. */
  side?: MotionSide
  /** Text boxes: the words in pieces, one after another. Absent is the box whole. */
  pieces?: MotionPieces
  /** Which pieces go first; absent is from the first. */
  order?: MotionOrder
  /** Milliseconds from one piece to the next; absent takes the usual for the pieces. */
  stagger?: number
  /** Milliseconds after its slide comes up, or after it starts to go. */
  delay: number
  /** Milliseconds it takes (each piece, for pieces). */
  duration: number
  ease: MotionEase
  /** For a custom ease: cubic-bezier(x1, y1, x2, y2). */
  curve?: [number, number, number, number]
  /** Slide, rise, drop: how far it travels, in slide units. Absent: its own size for a slide, a short way for a rise or drop. */
  distance?: number
  /** Zoom, scale, pop: the size it starts at, 1 being its own (0.7 is 70%). */
  size?: number
  /** Turn: the angle it starts at, in degrees clockwise (negative turns it from the left). */
  angle?: number
  /** Wipe: a soft edge rather than a hard one. */
  soft?: boolean
  /** Wipe: the tail follows the edge this many milliseconds behind, so it runs across and is gone (a line that runs round a box). */
  trail?: number
  /** Kept inside its own box: it comes from behind the box's edge rather than crossing it. */
  clip?: boolean
}

/** How a text box that stays up from slide to slide takes its new words. */
export type MotionChange = 'cut' | 'fade' | 'again'

/** Moving while it is up, over and over. */
export type MotionLoopEffect = 'pulse' | 'float' | 'spin' | 'breathe' | 'shine'
export interface MotionLoop {
  effect: MotionLoopEffect
  /** Milliseconds for one round. */
  period: number
}

/** A layer's entrance and exit, and how it moves while it is up. Each part may be absent: it is simply there, or simply gone. */
export interface LayerMotion {
  /** Its entrance: the effects played together as its slide comes up. */
  in?: MotionStep[]
  /** Its exit: the effects played together, backwards, as it goes. */
  out?: MotionStep[]
  /** Text boxes that stay up: new words cut in (absent), cross-fade, or leave by the exit as the new ones come by the entrance. */
  change?: MotionChange
  /** Comes in again with every slide, rather than staying up from one slide to the next. */
  again?: boolean
  /** Moves while it is up, once its entrance is over. */
  loop?: MotionLoop
}

/** How the layers two looks share move from one place to the other as a screen changes look (Theme.move). */
export interface LookMove {
  duration: number
  ease: MotionEase
  curve?: [number, number, number, number]
}

/** A drop shadow, in canvas units: its offset, its blur and its colour. */
export interface LayerShadow {
  x: number
  y: number
  blur: number
  color: string
}

/** A layer's Visibility in the Layer tab, as ProPresenter's: all of the conditions, or any of them. */
export interface LayerShowWhen {
  match: 'all' | 'any'
  conditions: LayerCondition[]
}

/** One condition: a text box on the slide, by name, has words or has none. */
export interface LayerCondition {
  box: string
  test: 'has-text' | 'no-text'
}

export interface TextLayer extends LayerBase {
  kind: 'text'
  text: string
  style: TextStyle
  /** Phrases inside `text` rendered in the highlight colour. */
  highlights: string[]
  /** When set, this text box mirrors the same-named box on every slide. */
  linkedKey: string | null
  /** Moves the text through its box, ticker fashion. Absent or off: it stands still. */
  scroll?: TextScroll | null
  /** Hidden by the theme on the slide, not by hand: the next theme that shows its box shows it again. */
  themeHidden?: boolean
}

export type ScrollDirection = 'left' | 'right' | 'up' | 'down'

/**
 * Text that travels through its box, the way ProPresenter's scrolling text
 * does: a news ticker, a credit roll, a line that crawls across the bottom.
 *
 * Rendered as a CSS transform animation whose clock starts when the slide or
 * prop went up (src/shared/props.ts works out the path), so every screen shows
 * the same place in it and nothing restarts it but a new start.
 */
export interface TextScroll {
  enabled: boolean
  /** The way the text travels. */
  direction: ScrollDirection
  /** Canvas pixels per second (the canvas is 1920 wide). */
  speed: number
  /** 'auto' starts just outside the box and scrolls in; 'visible' starts in view. */
  start: 'auto' | 'visible'
  /**
   * Fades at the two ends of the box, each a percentage of its length: the
   * left and right ends for sideways text, the top and bottom for upward.
   */
  featherStart: number
  featherEnd: number
  /** Another copy follows each one, `gap` canvas pixels behind, so it never runs dry. */
  repeat: boolean
  gap: number
  /** Sideways text only: the lines join into one, with `separator` between them. */
  joinLines: boolean
  separator: string
}

/** How a timer reads: `ms` is 5:00 (1:05:00 past the hour), `hms` always 0:05:00, `s` the seconds alone, 300. */
export type TimerFormat = 'ms' | 'hms' | 's'

export interface TimerLayer extends LayerBase {
  kind: 'timer'
  /** The timer it shows (AppTimer); absent is the Session timer. */
  timerId?: Id | null
  format: TimerFormat
  /** Its name above the time: the session's, or the timer's own. */
  showSessionName: boolean
  hideWhenInactive: boolean
  onEnd: 'zero' | 'hide'
  onOverrun: 'color' | 'blink'
  /** The digits pop as each second comes, for a countdown the room counts along with. */
  pulse?: boolean
  style: TextStyle
}

export interface HtmlLayer extends LayerBase {
  kind: 'html'
  html: string
  css: string
  /** Drawn this many times its own pixels: a slide given another size keeps its look (shared/sizes.ts). Absent is 1. */
  zoom?: number
}

export interface IconLayer extends LayerBase {
  kind: 'icon'
  glyph: string
  color: string
}

export type ShapeName = 'rectangle' | 'rounded' | 'circle' | 'ellipse' | 'triangle' | 'star' | 'arrow' | 'parallelogram'

export interface ShapeLayer extends LayerBase {
  kind: 'shape'
  shape: ShapeName
  fill: string
  stroke: { width: number; color: string } | null
  radius: number
}

export interface MediaLayer extends LayerBase {
  kind: 'image' | 'video'
  assetId: Id | null
  /** Remote URL when the media came from the web rather than the library. */
  url: string | null
  fit: MediaFit
  /** With `fit: 'custom'`. */
  crop?: MediaCrop
  loop: boolean
  autoplay: boolean
  muted: boolean
  radius: number
  /** A border round the frame. */
  stroke?: { width: number; color: string } | null
}

/**
 * A camera or capture card shown live in a box on a slide, theme, prop or
 * message theme: the preacher in a corner of the lyrics, a lower third over
 * the camera (12 Oct). The input is one of Settings → Inputs.
 */
export interface VideoInputLayer extends LayerBase {
  kind: 'videoInput'
  /** The video input it shows; null until one is picked. */
  inputId: Id | null
  fit: 'contain' | 'cover' | 'fill'
  radius: number
  /** A border round the box. */
  stroke?: { width: number; color: string } | null
  /**
   * The picture zoomed and moved in its box, to frame the preacher: 1 is the
   * fit's own size. Absent is the fit as it is.
   */
  crop?: MediaCrop
}

/**
 * A QR code: a giving page, a sign-up form, the church's website, read by a
 * phone pointed at the stream or the screen.
 */
export interface QrLayer extends LayerBase {
  kind: 'qr'
  /** What a phone reads from it: a link, or any words. */
  text: string
  color: string
  /** The square it sits on; null is none (the colour must then stand out from what is behind). */
  background: string | null
  /** The clear border round the code, in modules (squares); 1 or 2 is plenty on a coloured square. */
  margin: number
}

export type Layer = TextLayer | TimerLayer | HtmlLayer | IconLayer | ShapeLayer | MediaLayer | VideoInputLayer | QrLayer

/** A size in pixels: a slide's, a theme's, a stage layout's, a screen's (shared/sizes.ts). */
export interface SlideCanvas {
  width: number
  height: number
}

export type TransitionKind = 'none' | 'fade' | 'slide' | 'zoom'

export interface Transition {
  kind: TransitionKind
  /** milliseconds */
  duration: number
}

export type OverlayTransitionKind = TransitionKind | 'wipe' | 'blur'
export type TransitionSide = 'left' | 'right' | 'top' | 'bottom'

/** How props, or messages, come up over the slide and go (shared/overlay-transition.ts). */
export interface OverlayTransition {
  kind: OverlayTransitionKind
  /** milliseconds */
  duration: number
  /** Where a slide or a wipe comes from. */
  side: TransitionSide
}

export interface Slide {
  id: Id
  kind: SlideKind
  /** Its size, that of the presentation, prop or message theme it belongs to. Absent is 1920 x 1080. */
  size?: SlideCanvas
  /** Optional short label shown under the thumbnail. */
  title?: string
  /** Song section ("Verse 1", "Chorus"), drives the group colour + hotkeys. */
  group?: string
  background: Background
  layers: Layer[]
  transition: Transition
  notes?: string
  /** Scripture provenance when this slide was built from a verse. */
  scripture?: { ref: string; translation: string }
  /**
   * A timer session bound to the slide. Nothing sets or acts on it any more
   * (the slide menu's Timer only relabelled the thumbnail); kept so files that
   * carry it still read.
   */
  timerSessionId?: Id | null
  /** What else happens when this slide goes live, in order. */
  actions?: SlideAction[]
  /**
   * Next, Previous and automatic following pass over it, and the stage
   * screens do not show it as the next slide. A click still puts it up.
   */
  disabled?: boolean
  /**
   * Goes on to the next slide by itself this many seconds after it goes up,
   * once its video has played through (shared/go-to-next.ts): its own time in
   * place of its presentation's, or null to stay up. Absent, the
   * presentation's.
   */
  goToNext?: number | null
  /**
   * Its design is its own, as that of a PowerPoint slide brought in to edit
   * is: a screen's theme draws it whole, as it does a picture of a slide,
   * and leaves its words and its background as they were made
   * (shared/slide-box.ts). Giving the presentation a theme ends it.
   */
  ownLook?: boolean
}

/**
 * Something a slide does when it goes live, as ProPresenter's slide actions
 * do: clear a layer, put up a background, show or hide a prop or a message,
 * drive the timer, change what the stage screens show.
 *
 * They run when the slide is sent live (a click, a hotkey, the remote, Next),
 * not when the same content is merely repainted or mirrored from another desk.
 */
export type SlideAction =
  | { id: Id; kind: 'clear'; target: 'all' | 'slide' | 'media' | 'props' | 'messages' | 'videoInput' | 'audio' }
  /** Puts a library picture or video on the media layer. */
  | { id: Id; kind: 'media'; assetId: Id }
  | { id: Id; kind: 'prop'; propId: Id; show: boolean }
  | { id: Id; kind: 'message'; messageId: Id; show: boolean }
  /** The timer `timerId` names; without one, the schedule's (TimerState). Next is the schedule's, and a session started is too. */
  | { id: Id; kind: 'timer'; op: 'start' | 'pause' | 'reset' | 'next'; sessionId?: Id | null; timerId?: Id | null }
  /** Stage screens: one (or every one, with null) switches to a layout. */
  | { id: Id; kind: 'stage-layout'; outputId: Id | null; layoutId: Id }
  /** The stage message: shown with `text`, taken down with null. */
  | { id: Id; kind: 'stage-message'; text: string | null }
  /** Every audience screen switches to a look: its layers and its themes. */
  | { id: Id; kind: 'look'; lookId: Id }
  /** Runs a macro: its actions, in its order, as a click on it in the Macros tab does. */
  | { id: Id; kind: 'macro'; macroId: Id }
  /** Puts a video input (Settings → Inputs) on the video input layer. */
  | { id: Id; kind: 'video-input'; inputId: Id }
  /** Plays an audio file from the media library on the audio layer, from the start. */
  | { id: Id; kind: 'audio'; assetId: Id }
  /** Capture: the live stream or a recording (the Live page), started or stopped. */
  | { id: Id; kind: 'capture'; target: 'stream' | 'recording'; op: 'start' | 'stop' }
  /**
   * The Live page's switcher, this computer's or an ATEM: a source cut to
   * air or put on Preview, and Preview taken with the transition (`auto`);
   * the transition's style; a key (`index` from 0) or a downstream key on or
   * off, and picture in picture at a position or off (null); a layout of the
   * super source; a media player; a sound on, off or following its camera;
   * the program faded to black (`on`) or back up; or on an ATEM one of its
   * own macros. What each presses: shared/switcher-actions.ts.
   */
  | { id: Id; kind: 'switcher'; op: 'cut' | 'preview'; source: string }
  | { id: Id; kind: 'switcher'; op: 'auto' }
  | { id: Id; kind: 'switcher'; op: 'style'; style: SwitcherStyle }
  | { id: Id; kind: 'switcher'; op: 'key' | 'dsk'; index: number; on: boolean }
  | { id: Id; kind: 'switcher'; op: 'pip'; position: PipPosition | null }
  | { id: Id; kind: 'switcher'; op: 'super'; layout: string }
  | { id: Id; kind: 'switcher'; op: 'player'; index: number; do: 'play' | 'pause' | 'restart' }
  | { id: Id; kind: 'switcher'; op: 'audio'; channel: string; mix: AudioMix }
  | { id: Id; kind: 'switcher'; op: 'macro'; index: number }
  | { id: Id; kind: 'switcher'; op: 'black'; on: boolean }

/** An action before it has an id: what a menu entry makes, and what a timer does at a moment (TimerCue). */
export type SlideActionDraft = SlideAction extends infer A ? (A extends SlideAction ? Omit<A, 'id'> : never) : never

/**
 * Which of a theme's text boxes a verse goes in, as ProPresenter's Bible
 * panel maps them: Verse and Reference. Each names a box by its id among the
 * theme's (shared/text-slots.ts themeSlots: "main" for its Text box, a named
 * box's own id otherwise). A box the theme no longer has counts as absent.
 */
export interface VerseBoxes {
  /** Absent: the theme's Text box. */
  verse?: Id
  /** Absent: the box called Reference (or one whose name says it is one), else beneath the words; null shows none. */
  reference?: Id | null
}

/** Which of a theme's text boxes an AI note goes in: the note, and its label ("Key point"). */
export interface NoteBoxes {
  /** Absent: the theme's Text box. */
  note?: Id
  /** Absent: the box called Title (or one whose name says it is one), else none; null shows none. */
  label?: Id | null
}

/** What one audience screen shows in a look. */
export interface LookScreen {
  layers: OutputLayers
  /** The slide theme: words set in this look's style; null leaves slides as designed. */
  themeId: Id | null
  /**
   * The theme verses are set in; null is the default in Settings › Outputs.
   * A theme's id: verses had layouts of their own until 1.0.14, and each
   * became a theme with the same id, so the name stays.
   */
  scriptureLayoutId: Id | null
  /** Which of that theme's boxes take the verse and the reference; absent or null, the ones named for them. */
  scriptureBoxes?: VerseBoxes | null
  /** The theme AI notes are set in; null is the default. A theme's id, as scriptureLayoutId. */
  notesLayoutId: Id | null
  /** Which of that theme's boxes take the note and its label. */
  notesBoxes?: NoteBoxes | null
}

/**
 * A look: what every audience screen shows, saved under a name to switch to
 * in one go, as ProPresenter's Looks are. Screens are keyed by output id; a
 * screen a look does not name keeps what it has.
 */
export interface Look {
  id: Id
  name: string
  screens: Record<Id, LookScreen>
}

/* ------------------------------------------------- library / service items */

/**
 * What an item is to Auto and to the library's filing. An operator is not
 * asked: a song and a presentation are told apart by the words (lyrics.ts).
 */
export type ItemKind = 'song' | 'presentation' | 'scripture' | 'media' | 'assets'

export interface ServiceItem {
  id: Id
  kind: ItemKind
  /** The kind was told from the words, so it is told again as they change. Absent for a song known to be one. */
  kindFrom?: 'words'
  name: string
  /** Accent dot colour in the sidebar. */
  color: string
  artist?: string
  copyright?: string
  ccli?: string
  themeId?: Id | null
  /** The size of its slides (shared/sizes.ts). Absent is 1920 x 1080. */
  size?: SlideCanvas
  slides: Slide[]
  /** Arrangement: slide ids in playback order; null = natural order. */
  arrangement?: Id[] | null
  /**
   * Go to next timer: every slide without a time of its own goes on to the
   * next after `seconds` (null, only those with one), and `loop` goes on from
   * the last to the first.
   */
  goToNext?: { seconds: number | null; loop: boolean }
  folderId?: Id | null
  tags: string[]
  createdAt: number
  updatedAt: number
}

/**
 * A heading an operator put into a running order.
 *
 * Named whatever the church calls that part of its morning. It is not derived
 * from anything: a playlist that belongs to an imported order of service also
 * shows that order's session names, which suits a church that imports one and
 * is no use at all to a church that does not.
 */
export interface PlaylistSeparator {
  id: Id
  name: string
}

export interface Playlist {
  id: Id
  name: string
  /**
   * The running order: ids of ServiceItems, and of this playlist's own
   * separators, in the order they appear.
   *
   * One list rather than two, so a heading reorders, drags and gets removed
   * by exactly the machinery that already moves songs about.
   */
  itemIds: Id[]
  /** The headings referred to above, by id. */
  separators?: PlaylistSeparator[]
  date?: string
  notes?: string
  /** The playlist folder it is in; absent or null is the top of the list. */
  folderId?: Id | null
  /** Its place among the playlists and folders beside it, lowest first; absent keeps the order it was made in. */
  position?: number
  createdAt: number
  updatedAt: number
}

/**
 * A folder of playlists, as ProPresenter has them: a year's Sundays, the
 * youth services. Playlists and folders sit in the order they are dragged
 * into, where library folders are A to Z (12 Oct).
 */
export interface PlaylistFolder {
  id: Id
  name: string
  parentId: Id | null
  position?: number
}

/** Where a playlist or playlist folder goes when one is dragged: its folder and its place there. */
export interface PlaylistPlace {
  id: Id
  kind: 'playlist' | 'folder'
  parentId: Id | null
  position: number
}

export interface Folder {
  id: Id
  name: string
  parentId: Id | null
}

/* ---------------------------------------------------------------- props */

/**
 * Something that sits above the slides until it is taken down: a lower third,
 * an announcements ticker, the church's name in a corner.
 *
 * ProPresenter's props. One slide each, usually with no fill so the slide and
 * the media show through beneath it, and shown and hidden on its own layer so a
 * slide change never touches it.
 */
export interface Prop {
  id: Id
  name: string
  slide: Slide
  createdAt: number
  updatedAt: number
}

/* --------------------------------------------------------------- macros */

/**
 * Actions run together at one click, as ProPresenter's macros are: the
 * service's start (the welcome prop, the timer, the stream), the sermon's (the
 * speaker's name, the stage screens on notes). They are the actions a slide
 * can carry; a slide can run a macro, and a macro another.
 */
export interface Macro {
  id: Id
  name: string
  /** The tile's colour, #rrggbb. */
  color: string
  /** The tile's picture: one of MACRO_ICONS (shared/macros.ts). */
  icon: string
  /** What it does, in order. */
  actions: SlideAction[]
  /** Runs each time the app opens (Trigger on Startup). */
  startup: boolean
  createdAt: number
  updatedAt: number
}

/** Macros under a name, in an order of their own; a macro can be in several, and is always in one. */
export interface MacroCollection {
  id: Id
  name: string
  macroIds: Id[]
}

/** A prop on the screens. */
export interface ProgramProp {
  /** The prop's id in the library. */
  id: Id
  name: string
  /** Its slide as it was when it went up, or when it was last saved while up. */
  slide: Slide
  /** Wall-clock time it went up: its fade and any scrolling text keep time from here. */
  at: number
}

/* ------------------------------------------------------------- messages */

/**
 * A line of text put up over everything else for a while: a car with its
 * lights on, a parent wanted in the nursery, what is up next.
 *
 * ProPresenter's messages. The words are the message's own; how they look is
 * a message theme's. `{Name}` in the text is a fill-in the operator types
 * before showing it, `{Timer}` is the time left on the app's timer and
 * `{Clock}` the time of day, both kept current on the screens.
 */
export interface Message {
  id: Id
  name: string
  text: string
  themeId: Id | null
  /** 'manual' stays up until taken down; a number of seconds takes itself down. */
  dismiss: 'manual' | number
  /** The last value typed for each fill-in, offered again next time. */
  values: Record<string, string>
  /** Listed on the /messages phone page, behind the remote PIN. Off unless set. */
  phonePage?: boolean
  createdAt: number
  updatedAt: number
}

/** How a message looks: a slide design with one text box the words go in. */
export interface MessageTheme {
  id: Id
  name: string
  slide: Slide
  /** The text box the message's words replace; null means the first text box. */
  textLayerId: Id | null
  createdAt: number
  updatedAt: number
}

/** A message on the screens, with a copy of its theme so a screen needs nothing else. */
export interface ProgramMessage {
  /** The message's id in the library. */
  id: Id
  name: string
  /** The words with their fill-ins still in them; screens fill the live ones as they paint. */
  text: string
  values: Record<string, string>
  slide: Slide
  textLayerId: Id | null
  /** Wall-clock time it went up. */
  at: number
  /** Wall-clock time it takes itself down, or null for one that waits to be taken down. */
  until: number | null
}

/* --------------------------------------------------------------- themes */

export interface Theme {
  id: Id
  name: string
  system: boolean
  /** Shown in the Theme picker menus. */
  active: boolean
  /** The size it is laid out for (shared/sizes.ts). Absent is 1920 x 1080. */
  size?: SlideCanvas
  background: Background
  /**
   * The theme's main text box, named Text (shared/text-slots.ts): its style,
   * and below its place, opacity, turn and entrance and sample words. A slide's
   * text box that matches none of the theme's other boxes takes this one.
   */
  textStyle: TextStyle
  /**
   * Where the text sits, in canvas units, or null to leave it where authored.
   *
   * The same slide belongs in a different part of every screen it reaches. A
   * livestream keys out its background and needs the words in a lower third; an
   * audience screen with people standing in front of it needs them in the upper
   * half; a stage screen wants the whole frame. That is one slide shown three
   * ways, not three slides, so placement belongs to the screen's theme
   * alongside everything else about how it looks.
   */
  textRect?: Rect | null
  /** The words' opacity, 0–1, or absent to leave each slide's own. */
  textOpacity?: number
  /** The words' turn, degrees clockwise, or absent to leave each slide's own. */
  textRotation?: number
  /** How the words come on as a slide appears (shared/entrance.ts), or absent to leave each slide's own. */
  textEntrance?: 'fade' | 'rise' | 'zoom'
  /** How the words come and go (shared/motion.ts), or absent to leave each slide's own. */
  textMotion?: LayerMotion
  /** The main box's name when it has been renamed; absent, Text. */
  textName?: string
  /** The main box is hidden: slides' words that take it are not shown. */
  textHidden?: boolean
  /** The main box is locked in the editor. */
  textLocked?: boolean
  /** The main box was deleted: words that match no other box take the first of `textSlots`, or keep their own look when there is none. */
  textRemoved?: boolean
  /**
   * The theme's other text boxes, by name: a Title, a Reference, or the
   * names a church's own slides use ("points-title"). A slide's text box of
   * the same name, or one whose name says it is the same kind, takes it.
   */
  textSlots?: ThemeTextSlot[]
  /** Optional extra layers stamped onto each slide (logos, lower thirds). */
  layers: Layer[]
  /**
   * The theme's pieces back to front, as the editor's layer list has them:
   * "text:main" for its main box, "text:<slot id>" for a named box,
   * "layer:<layer id>" for another layer. Absent, its other layers lie under
   * its boxes, and so under a slide's words and pictures; set when one is put
   * in front of a box (a logo meant to stay on top). See shared/text-slots.ts.
   */
  stack?: string[]
  /**
   * For verses (shared/verse-slide.ts): after this many seconds of a reading,
   * the screen sets it in another theme — up full screen as it is read out,
   * then beside the preacher. Absent, it stays in this one.
   */
  next?: { themeId: Id; after: number } | null
  /**
   * As a screen changes to this look from another while something is up (the
   * squeeze from full screen to beside the preacher), the layers the two
   * share by name move to their places here at this pace. Absent, the usual.
   */
  move?: LookMove | null
  /**
   * The category it is filed in (ThemeCategory, Settings › Themes). Absent,
   * or one since deleted: System for a theme that ships, My themes for any
   * other (shared/theme-categories.ts).
   */
  categoryId?: Id | null
  sampleText: string
  createdAt: number
  updatedAt: number
}

/**
 * A category themes are filed in, as the church sorts them: every theme menu
 * lists the categories, then the themes in each.
 */
export interface ThemeCategory {
  id: Id
  name: string
  /** System and My themes: what the themes that ship, and new ones, fall back to. Renamed, never deleted. */
  system?: boolean
  createdAt: number
  updatedAt: number
}

/** One of a theme's named text boxes beside its main one (shared/text-slots.ts). */
export interface ThemeTextSlot {
  id: Id
  /** What a slide's text box is matched by: its name, with case and spacing ignored. */
  name: string
  style: TextStyle
  /** Where the words go, or null to leave each slide's box where it is. */
  rect: Rect | null
  /** Opacity 0–1, turn in degrees and entrance, each absent to leave the slide's own. */
  opacity?: number
  rotation?: number
  entrance?: 'fade' | 'rise' | 'zoom'
  motion?: LayerMotion
  /** Hidden: slides' boxes that take it are not shown. */
  hidden?: boolean
  /** Locked in the editor. */
  locked?: boolean
  /** The words the theme editor and previews show in it. */
  sampleText: string
}

/* ------------------------------------------------------------ scripture */

export interface BibleTranslation {
  /** Uppercase abbreviation, e.g. "KJV". */
  id: string
  name: string
  language: string
  /** true once the verse payload exists on disk. */
  installed: boolean
  /** Bytes on disk. */
  size?: number
  /** Where it came from. `licensed`: bought in the store, under its publisher's licence. */
  source: 'builtin' | 'download' | 'import' | 'thirdparty' | 'licensed'
  copyright?: string
  starred?: boolean
  /**
   * Sold under a publisher's licence: stored encrypted, never exported,
   * shared as a file, synced or served whole, and shown with its abbreviation.
   */
  licensed?: boolean
  publisher?: string
  /** For a translation the store sells: what this account can do with it. */
  store?: BibleStoreOffer
}

/**
 * The store's word on one licensed translation.
 *
 * `buy`: on sale, not owned. `owned`: bought by this account, so it can be
 * installed. `unavailable`: not on sale (no licence yet). `unreachable`: the
 * store could not be asked.
 */
export interface BibleStoreOffer {
  state: 'buy' | 'owned' | 'unavailable' | 'unreachable'
  /** Minor units (cents), with `currency`, when on sale. */
  price?: number
  currency?: string
  /** Computers the licence covers, when it sets a limit. */
  deviceLimit?: number
}

/** What `bible:buy` did: opened checkout, or needs a signed-in account first. */
export interface BibleBuyResult {
  ok: boolean
  signIn?: boolean
  error?: string
}

export interface BibleBook {
  /** Canonical index, 1-66 for the protestant canon. */
  index: number
  name: string
  /** Its name in the translation's language, where that is not the English one. */
  localName?: string
  abbr: string
  testament: 'OT' | 'NT'
  chapters: number
  /** Verse count per chapter, 1-indexed by position. */
  verseCounts: number[]
}

export interface VerseRef {
  book: string
  bookIndex: number
  chapter: number
  verse: number
  /** Set when the reference spans a range, e.g. Romans 8:1-4. */
  endVerse?: number
  endChapter?: number
  /**
   * The verse given was past the end of the chapter, and `verse` is its last.
   *
   * Clamping is right for somebody typing "John 3:40". It is wrong for
   * speech: the recogniser wrote "Psalms 107 107" for a preacher turning to
   * Psalm 107, and on both GPU runs of s14 Psalm 107:43 went up while he read
   * verse 29. The detector reads this and puts up nothing rather than a verse
   * nobody said.
   */
  pastTheEnd?: boolean
  /**
   * The range given ended before it began, "verse 23 to 21", and `verse` is
   * its first number alone. One of the two was misheard and nothing says
   * which: on 28 Jun the woman with the issue of blood, Matthew 9:20-21, came
   * back as "verse 23 to 21", and 9:23 went up over the 9:20 the unsettled
   * words had right. The detector puts up nothing from it.
   */
  backwards?: boolean
  /**
   * The book was read from a short form or the start of its name ("ez 3",
   * "Songs 2"), by parseTypedReference only. The chapter browser writes the
   * book out then, and keeps a name it knows as it was typed ("Psalm 23").
   */
  shortForm?: boolean
}

export interface Verse {
  /** Always with the book's English name; shown by shared/book-name.ts shownRef. */
  ref: string
  bookIndex: number
  book: string
  /** The book's name in the translation's language, where that is not the English one. */
  localBook?: string
  chapter: number
  verse: number
  text: string
  translation: string
}

export type DetectionKind = 'direct' | 'paraphrase' | 'note'

export interface Detection {
  id: Id
  kind: DetectionKind
  /** Formatted reference, e.g. "John 3:16". */
  ref: string
  verses: Verse[]
  /** 0..100 */
  confidence: number
  /** Transcript text that triggered the detection. */
  sourceText: string
  at: number
  starred: boolean
  read: boolean
  /** Set once the detection has been pushed to the program output. */
  wentLive: boolean
  /**
   * When the newest audio behind the words that raised it arrived, on the wall
   * clock: where a verse's trip from the room to the screens starts.
   *
   * The director stamps song slides this way. A verse put up on its own went
   * up carrying whatever the last song slide had measured, so the number the
   * preacher asked for — up within a second of saying it — was never measured.
   */
  heardAt?: number
  /** False when it was raised from words the recogniser had not yet settled. */
  settled?: boolean
  /**
   * Settled, and named in the words that just settled: said now, not the
   * settling of a reference the unsettled words raised already, nor the
   * window's earlier paragraphs read again. Auto live lets it go back up over
   * the verses shown since, as it does an unsettled naming (see autoLiveIsNew).
   */
  saidNow?: boolean
  /**
   * The operator starred this verse from a search; the transcript never
   * raised it.
   *
   * It shares the feed so a starred verse is one keystroke away during the
   * sermon, but it is not a detection: it has no confidence, no heard text,
   * and it must not appear under Verses, which is a record of what the
   * speaker actually said.
   */
  manual?: boolean
  /**
   * Only a book and chapter were heard ("turn to Judges four"), and this is
   * its first verse, the place to start.
   *
   * Shown in the panel for the operator to send, and never sent by Auto live:
   * the verse the preacher means is usually the next thing said, and the top
   * of the chapter going up first was the wrong verse on the screens (8 Oct).
   */
  chapterOpening?: boolean
  /**
   * A paraphrase or quotation of a verse in no chapter named aloud in the last
   * two minutes: scripture said in passing, in a prayer, a testimony or the
   * notices, which nobody asked to see.
   *
   * Shown in the panel for the operator to send, and never sent by Auto live.
   * Over 19 services checked by hand (8 Dec night), 60 of the 71 paraphrases
   * Auto live put up were of this kind ("he that winneth souls is wise" in the
   * notices, "let the words of my mouth" in a prayer) and the operators' own
   * screens showed none of them; the 11 that were being read were all in a
   * chapter named shortly before.
   */
  outsidePassage?: boolean
  /**
   * Held for the words after it, a verse number they might have grown, and
   * the screens moved while it waited: a request from the room, the reading
   * followed on, a voice command, each on words as new as its own or newer.
   *
   * Shown in the panel, and never sent by Auto live. On 12 Dec "Go on to
   * verse 9" was done at once by the room's request, the 9 held for the words
   * after it was let go by "Go back one verse", and it went up over the verse
   * 8 those words had just put up (spec 173).
   */
  overtaken?: boolean
}

export interface AiNote {
  id: Id
  text: string
  type: 'point' | 'quote' | 'application' | 'summary'
  at: number
  starred: boolean
  shared: boolean
  /**
   * Whether this may go on the screens without an operator saying so.
   *
   * A note written out of a mangled transcript is worse than a blank wall —
   * "His shot. Who not thank this barrier?" was projected to a congregation —
   * but it is not worthless to the operator, who can read it beside the
   * transcript and decide. So a note that reads as cut out of the transcript
   * rather than written, or that stops mid-clause, still reaches the panel and
   * no longer reaches the room on its own. Absent means yes, so nothing that
   * was written before this decides differently.
   */
  screenable?: boolean
}

export interface SearchQuery {
  text: string
  translation: string
  /** Semantic/AI search vs plain text search. */
  mode: 'auto' | 'text' | 'ai'
  threshold: number
  limit?: number
}

export interface SearchResult {
  verse: Verse
  score: number
  /** Character ranges in verse.text worth highlighting. */
  highlights: Array<[number, number]>
  matchedBy: 'reference' | 'text' | 'semantic'
}

/* ----------------------------------------------------------- transcript */

export interface TranscriptLine {
  id: Id
  /** Seconds since session start, of the line's FIRST word. */
  t: number
  text: string
  /** false while the ASR is still refining this line. */
  final: boolean
  confidence?: number
  speaker?: string
  /**
   * Wall clock at which the newest audio behind this line arrived.
   *
   * `t` is where a line begins, and a line runs to twenty-five seconds, so it
   * says nothing about how far behind the room the app is. This does, and it
   * is the only form of the question with nothing to calibrate: the distance
   * from the room to the screens is `Date.now()` minus this, both ends on the
   * same clock.
   */
  heardAt?: number
}

/**
 * What a transcript can be exported as.
 *
 * `summary` is the Pro tier's advanced export: the outline, the scripture and
 * the transcript as one filed document rather than a wall of speech.
 */
export type TranscriptExportFormat = 'txt' | 'srt' | 'json' | 'summary'

export interface TranscriptSession {
  id: Id
  startedAt: number
  endedAt: number | null
  lines: TranscriptLine[]
  detections: Detection[]
  notes: AiNote[]
  title: string
}

/**
 * How speech is recognised.
 *
 * There is no 'browser' mode. Chromium exposes the Web Speech API, but the
 * service behind it needs Google API keys that Electron does not ship, so it
 * fails instantly with a network error on every machine. It used to be the
 * default and the last-resort fallback, which meant a fresh install could not
 * transcribe at all.
 */
export type TranscriptionMode = 'cloud' | 'local' | 'remote'

export type TranscriptionState = 'idle' | 'starting' | 'listening' | 'error' | 'stopping'

export interface TranscriptionStatus {
  state: TranscriptionState
  mode: TranscriptionMode
  /** Provider-facing detail, surfaced in the UI when state is 'error'. */
  message?: string
  /** Seconds elapsed in the current session. */
  elapsed: number
  /** Input level 0..1 for the meter. */
  level: number
  /** The speech model being installed without being asked for; absent when there is nothing to say. */
  setup?: ModelSetup
}

/**
 * The speech model a new install downloads by itself (transcription/auto-model.ts).
 *
 * 'manual' is where part of it cannot be downloaded — a Mac's whisper engine
 * comes from Homebrew — and `message` says what the operator has to do.
 */
export interface ModelSetup {
  state: 'downloading' | 'failed' | 'manual'
  /** The model's id, and its name as Settings shows it. */
  model: string
  name: string
  /** 0..100 while downloading. */
  percent: number
  /** Why it failed, or what is left to do. */
  message?: string
  /** A press of Start is waiting for this download, and starts when it lands. */
  startsAfter?: boolean
}

/* ------------------------------------------------------------ timer */

/** What a timer counts: down for a length, down to a time of day, or up from zero. */
export type AppTimerMode = 'countdown' | 'countto' | 'elapsed'

/** What a timer does by itself: sends a slide live as a click on it does, or any action a slide or a macro has. */
export type TimerCueAction = { kind: 'slide'; itemId: Id; slideId: Id } | SlideActionDraft

/** A moment a timer acts at. */
export interface TimerCue {
  id: Id
  /** Whole seconds left on a countdown; seconds gone on a timer counting up. */
  at: number
  /** Null until one is chosen: nothing happens then. */
  action: TimerCueAction | null
}

/**
 * A timer, as ProPresenter's are: a name, a type and a clock of its own.
 * There can be any number. Slides, props, messages, stage layouts, slide
 * actions, macros and a schedule's sessions name one by its id.
 *
 * A library starts with one, called Session timer (SESSION_TIMER_ID). It is a
 * timer like the others; its id is what anything that names no timer means,
 * as everything did while there was only the one.
 */
export interface AppTimer {
  id: Id
  name: string
  mode: AppTimerMode
  /** Seconds, for a countdown. */
  duration: number
  /** "HH:MM", for a countdown to a time: the next time the clock reads it. */
  targetTime: string
  /** On past zero, below it; off, it stops there. */
  allowOverrun: boolean
  cues: TimerCue[]
  createdAt: number
  updatedAt: number
}

/** Something that uses a media file. Recovery is a deleted presentation that can still be put back. */
export interface MediaUse {
  kind: 'presentation' | 'recovery' | 'theme' | 'prop' | 'message theme' | 'macro' | 'timer'
  name: string
}

/** What uses some media files: asked before they are deleted. */
export interface MediaUses {
  /** Those of the files asked about that something uses. */
  used: Id[]
  /** What uses them, each once. */
  by: MediaUse[]
}

/**
 * How a media file is deleted, as ProPresenter's media bin asks: the cue
 * alone, which takes it off the lists and leaves it to what uses it; the file
 * too, to the Recycle Bin; or the file for good, for one the bin cannot take.
 */
export type MediaDeletion = 'cue' | 'file' | 'permanently'

/** The files Clean Up Media can remove: nothing uses them, and no list shows them. */
export interface UnusedMedia {
  ids: Id[]
  /** Those of them the library used before a restore replaced it: the copy kept from then has no media of its own. */
  beforeRestore: Id[]
}

/** The session of the schedule a timer is running. */
export interface TimerSession {
  id: Id
  name: string
  /** Epoch ms: when it is meant to end, which a countdown runs to. */
  end: number
  /** Its planned length in seconds. */
  length: number
}

/** Where a timer stands. */
export interface AppTimerState {
  id: Id
  name: string
  mode: AppTimerMode
  running: boolean
  /** Whole seconds as shown: left, below zero while it overruns, or, counting up, gone. */
  seconds: number
  /** Its type, length or time was changed after it was set: Reset takes the change up. */
  pending?: boolean
  /** The session running on it; Reset puts the timer back to its own setting. */
  session?: TimerSession
}

/** The same as it goes to other computers: the browser display, and a desk following this one (sync). */
export interface SharedTimerState extends AppTimerState {
  /** Where it stands between two seconds, so a clock taken from it is not up to a second out. */
  value: number
  /** The length and the time of day it was set to, for a desk whose own timer is set to others. */
  duration?: number
  targetTime?: string
  /**
   * When someone last started, paused or reset it. Two desks compare these:
   * the later one is the clock. Absent, nobody has, and there is nothing to
   * follow. Compared only with each other, never with a computer's clock.
   */
  moved?: number
  /** Who did: the desk that sent it, or another it has it from. */
  by?: 'desk' | 'sync'
}

/**
 * What the app does during a stretch of the service.
 *
 * A run sheet says "Praise & Worship", "Prayer Session", "The WORD". Those are
 * not just labels: they decide what the app listens for and what it does with
 * what it hears — follow the choir through a playlist, catch prayer points,
 * put up the scripture being preached. Everything else is 'other', which is
 * timed and shown but drives nothing on its own.
 */
export type SegmentKind =
  | 'praise'
  | 'prayer'
  | 'word'
  | 'thanksgiving'
  | 'reading'
  | 'communion'
  | 'testimony'
  | 'welcome'
  | 'offering'
  | 'specials'
  | 'closing'
  | 'other'

/**
 * Every kind, in the order an operator should be offered them.
 *
 * Singing first, then the spoken parts the app listens to, then the ones it
 * only times.
 */
export const SEGMENT_KINDS: readonly SegmentKind[] = [
  'praise',
  'thanksgiving',
  'word',
  'prayer',
  'reading',
  'communion',
  'testimony',
  'welcome',
  'offering',
  'specials',
  'closing',
  'other'
]

/** What an operator is shown for each kind. */
export const SEGMENT_KIND_NAMES: Record<SegmentKind, string> = {
  get praise() { return tr('Songs') },
  get thanksgiving() { return tr('Songs') },
  get word() { return tr('Sermon') },
  get prayer() { return tr('Prayer') },
  get reading() { return tr('Scripture reading') },
  get communion() { return tr('Communion') },
  get testimony() { return tr('Other') },
  get welcome() { return tr('Announcements') },
  get offering() { return tr('Offering') },
  get specials() { return tr('Other') },
  get closing() { return tr('Closing') },
  get other() { return tr('Other') }
}

/**
 * The types an operator chooses from: the parts nearly every church's order
 * of service has, under the names most of them use.
 *
 * The kinds behind them are finer, because the app was built running one
 * church's services and its director tells a thanksgiving set from the
 * opening worship by what is said at the handover. Those finer kinds still
 * come from a session's name (segmentKind) and are kept on sessions that
 * have them; they are shown, and offered, as the type they belong under.
 */
export const OFFERED_SEGMENT_KINDS: readonly SegmentKind[] = [
  'praise',
  'word',
  'prayer',
  'reading',
  'communion',
  'welcome',
  'offering',
  'closing',
  'other'
]

/** The offered type a kind is shown as. */
export const offeredKind = (kind: SegmentKind): SegmentKind =>
  kind === 'thanksgiving' ? 'praise' : kind === 'testimony' || kind === 'specials' ? 'other' : kind

/**
 * Whether the app follows the choir through a playlist here.
 *
 * Asked in six places and written out longhand in all of them, which is why a
 * service item called "Choir Ministration" was never looked at for songs: the
 * name did not say "praise", so it was filed as 'other' and the follower never
 * ran. The kind is the answer, not the name — and it is one function now, so a
 * new singing kind reaches every caller at once.
 */
export const segmentSings = (kind: SegmentKind | null | undefined): boolean =>
  kind === 'praise' || kind === 'thanksgiving'

/**
 * What goes up by itself during an item that has not said.
 *
 * The slides of what it is linked to always do. A singing item shows them and
 * nothing else: a verse or a point arriving over the lyrics the congregation
 * is reading is held back (store/index.ts sessionAutoLive). Any other item
 * shows what the church's setting allows as well.
 */
export const inheritedAutoLive = (
  kind: SegmentKind | null | undefined,
  church: readonly AutoLiveKind[]
): AutoLiveKind[] => ['song', ...(segmentSings(kind) ? [] : church.filter((k) => k !== 'song'))]

/**
 * Which kind an item's name means, in the order the tests have to run.
 *
 * Order matters more than it looks. "Closing Prayers, Pastoral Blessing,
 * Benediction & Closing Songs" contains both "prayer" and "songs", and it is
 * the close of the service; "Worker's Prayer Meeting" contains "prayer" and is
 * not the prayer session the app should be following. The specific patterns
 * therefore come before the general ones.
 *
 * The list grew against real run sheets. Over a hundred and forty-five session
 * names taken from twelve recorded services, it disagreed with what the
 * segment actually turned out to be on fifty-seven of them, and the misses
 * were not obscure: "Choir Ministration" fell through to 'other', so the
 * follower never looked for a song through the whole of it, and a dozen names
 * beginning "Teaching on", "Q&A" and "Panel Discussion" were not recognised as
 * preaching, so nothing listened for the scripture in them.
 *
 * A name will always be able to defeat this — which is why the kind is a field
 * an operator can set, and this only supplies the first guess.
 */
const KINDS: Array<[RegExp, SegmentKind]> = [
  [/\bclosing\b|\bbenediction\b|\bpastoral blessing\b|\bdismissal\b|\bgrace\b/i, 'closing'],
  [/\bcommunion\b|\blord'?s supper\b|\bbreaking of bread\b|\beucharist\b/i, 'communion'],
  [
    /\bbible reading\b|\bscripture reading\b|\bresponsive reading\b|\bmemory verse\b|\btext(?:s)? for (?:the|today)\b/i,
    'reading'
  ],
  /*
   * A prayer that mentions singing is still a prayer.
   *
   * "Prayer of Thanksgiving", "Thanksgiving Prayer", "Congregational Prayer"
   * — thanksgiving and congregational are both singing words, and singing
   * kinds are the ones the follower hunts songs through. Reading them as
   * singing would put slides up in the middle of a prayer; reading a sung
   * item as prayer only means its songs are not followed. A wrong slide in
   * front of a praying congregation is the worse of the two, so prayer is
   * tested first and the closing is tested before that.
   */
  [
    /\bprayer\b|\bintercession\b|\baltar call\b|\bsupplication\b|\bdeclarations?\b|\bprophetic\b|\banointing\b/i,
    'prayer'
  ],
  [/\bthanksgiving\b|\bofferings? (?:and|&) thanksgiving\b/i, 'thanksgiving'],
  // "Ministration" on its own is a choir or a soloist; ministering the word is
  // preaching, and has to be tested before the singing rule claims the word.
  [/\bministration of the word\b|\bword ministration\b/i, 'word'],
  /*
   * A fundraiser, a sale or a report is somebody talking, whatever it is for:
   * "Festival of Praise Clothing Fundraiser" (1 Nov 2026) is a presenter
   * selling the festival's merchandise, and read as singing it pulled the
   * order of service into it on the first song of the family specials.
   */
  [/\bfundrais\w*\b|\bsales?\b|\bmerch\w*\b|\bclothing\b|\breports?\b|\bupdates?\b/i, 'other'],
  /* Singing, however the sheet names it. */
  [
    /\bpraise\s*(?:&|and)?\s*worship\b|\bworship\b|\bpraise\b|\bsongs?\b|\bhymns?\b|\bchoir\b|\bministration\b|\bcongregational\b|\bsinging\b|\bchoruses?\b/i,
    'praise'
  ],
  [
    /\bsermon\b|\bthe word\b|\bmessage\b|\bpreach\w*\b|\bexhortation\b|\bbible study\b|\bteaching\b|\bseminar\b|\bworkshop\b|\bq\s*&\s*a\b|\bquestions? and answers?\b|\bpanel\b|\bdiscussion\b|\blesson\b|\bdevotional\b/i,
    'word'
  ],
  [
    /\bprayer\b|\bintercession\b|\baltar call\b|\bsupplication\b|\bdeclarations?\b|\bprophetic\b|\banointing\b/i,
    'prayer'
  ],
  [/\btestimon\w*\b/i, 'testimony'],
  [/\bwelcom\w*\b|\bannouncement\w*\b|\bgreeting\b|\brecognition\b|\bintroduction\b|\bopening remarks?\b/i, 'welcome'],
  [/\boffering\b|\btithe\b|\bcollection\b/i, 'offering'],
  [
    /\bdedication\b|\bbirthday\b|\bmarriage\b|\bspecials?\b|\bchild naming\b|\bsend[\s-]?off\b|\bfarewell\b|\banniversar\w+\b/i,
    'specials'
  ],
  // "Word" with nothing else to go by ("Youth Word"). A word of welcome was taken above.
  [/\bword\b/i, 'word']
]

/**
 * What part of the service an item's name describes: in the app's language, in
 * English, or in any other the app is in, since the sheet of a church with two
 * languages is read by one app.
 */
export const segmentKind = (name: string): SegmentKind => {
  const own = partInAppLanguage(name)
  if (own) return own
  for (const [pattern, kind] of KINDS) if (pattern.test(name)) return kind
  return partInAnyLanguage(name) ?? 'other'
}

/**
 * Whether scripture and notes are worth listening for here.
 *
 * Preaching and prayer both quote scripture, and so do a reading, communion
 * and a testimony. The parts that are only timed — welcome, offering, a
 * birthday — are not on this list, and neither is singing, which has the
 * playlist instead.
 */
export const segmentSpeaks = (kind: SegmentKind | null | undefined): boolean =>
  kind === 'word' ||
  kind === 'prayer' ||
  kind === 'reading' ||
  kind === 'communion' ||
  kind === 'testimony'

export interface Session {
  id: Id
  name: string
  /** "10:30" 24h clock start, optional. */
  start?: string
  /** Seconds. */
  duration: number
  /**
   * What the app should be doing here, from the item's name.
   *
   * Absent on schedules built before the app understood segments, and on any
   * the operator typed by hand; those are treated as 'other'.
   */
  kind?: SegmentKind
  minister?: string
  /** The presentation, and the slide of it, sent live when the session starts. */
  triggerItemId?: Id | null
  triggerSlideIndex?: number | null
  triggered: boolean
  notes?: string
  /**
   * What may go live by itself during this item.
   *
   * Absent means the church's own setting decides, which is what nearly every
   * item wants. An empty list is a real and different answer — nothing goes up
   * by itself here — and is why this is a list rather than a set of switches:
   * a testimony is written into slides and put up by hand, and a point drawn
   * out of it landing on the screen mid-sentence is worse than nothing.
   */
  autoLive?: AutoLiveKind[]
  /**
   * What this part of the service is linked to, and Auto follows in it: a
   * playlist, or one presentation (session-link.ts). One of the two is set; a
   * schedule from before 22 Dec 2026 can have both.
   *
   * What is sung is followed line by line, what is spoken as the speaker says
   * "next slide" or goes on to the next slide's words and notes. A service
   * does not sing one list all morning, and a follower given all of its songs
   * at once is choosing between six settings of the same chorus: what is
   * linked is the church saying what is on now.
   *
   * With neither, nothing is followed here, unless Follow songs outside the
   * session is on.
   */
  playlistId?: Id | null
  /** One presentation, sung or spoken. */
  presentationId?: Id | null
}

export interface Schedule {
  id: Id
  name: string
  sessions: Session[]
  /**
   * The timer its sessions run on, one after another: a countdown runs to
   * each one's end, one counting up starts with it. Absent is the Session
   * timer (SESSION_TIMER_ID); null is none.
   */
  timerId?: Id | null
  createdAt: number
  updatedAt: number
  /**
   * What the sessions' fields mean, as SCHEDULE_VERSION. Required, so a
   * schedule built anywhere says it is current: one read without it is from
   * before the last change and is brought forward (formats.ts coerceSchedule).
   */
  version: number
}

/**
 * The version a schedule written now carries.
 *
 * 2: Songs joined Auto live. A session's own list said nothing about songs,
 * which went up whatever it said; a list from before keeps them, and
 * "Nothing" (an empty list) stays nothing.
 *
 * 3: Songs became Slides, a linked presentation's as well as a song's. Its
 * slides went up in a talk whatever the list said, and keep going up.
 */
export const SCHEDULE_VERSION = 3

export type OverrunPolicy = 'none' | 'compress' | 'shift'

/**
 * The schedule as it runs, and the timer the transport drives: the one the
 * current session is on, else the Session timer, else the first there is
 * (main/services/timer.ts). Every timer by itself is an AppTimerState.
 */
export interface TimerState {
  /** Which timer that is; null when there are none. Absent from an older desk, which had only the one. */
  timerId?: Id | null
  mode: AppTimerMode
  running: boolean
  /** Seconds remaining, negative once overrunning; counting up, seconds gone. */
  remaining: number
  /** Configured duration in seconds; while a session runs on it, the session's. */
  duration: number
  /** Target wall-clock time for 'countto' mode, "HH:MM". */
  targetTime: string
  /**
   * The exact instant (epoch ms) a 'countto' clock runs to, which may be past.
   * A session counts to its end this way: to the second, and never moved on to
   * tomorrow as a time of day set on a timer is. Absent from an older desk.
   */
  targetAt?: number | null
  /** The session running on that timer, by name: what a screen writes above it. */
  label?: string | null
  currentSessionId: Id | null
  /**
   * The current session's name, whatever timer it is on, or none.
   *
   * Carried with the state rather than looked up from the schedule, because
   * the windows that show it do not all hold the schedule.
   */
  currentSessionName: string | null
  autoPlay: boolean
  allowOverrun: boolean
  useDurations: boolean
  triggerOnce: boolean
  overrunPolicy: OverrunPolicy
}

/* --------------------------------------------------------------- media */

export interface MediaAsset {
  id: Id
  name: string
  kind: 'image' | 'video' | 'audio'
  /** Path relative to the media library root. */
  file: string
  mime: string
  size: number
  width?: number
  height?: number
  /** Seconds, video only: read with its poster, once (main/services/media-previews.ts). */
  duration?: number
  /**
   * Where a picture's thumbnail, or a video's poster frame, is shown from: an
   * <img src> for any window, an asset:// address of a small JPEG (a data URL
   * in an index of 1.0.7 or earlier). Main-process code wanting the bytes asks
   * ctx.services.media.thumbBytes.
   */
  thumb?: string
  tags: string[]
  createdAt: number
  /**
   * The media folder this asset is filed in; null or absent means the root
   * shelf. Unlike a library item, media does not have to live in a folder —
   * a church with forty backgrounds and no filing system still has a working
   * media dock.
   */
  folderId?: Id | null
  /**
   * Who made it and under what licence, for media that came from elsewhere.
   *
   * Most open licences require attribution, and an operator who saved a
   * picture six months ago cannot be expected to remember where it came from
   * — so it is stored with the file rather than shown once and lost.
   */
  credit?: string
  /**
   * Manual position in the dock.
   *
   * Absent means "never moved", which sorts by newest-first as it always has.
   * The index file is written in list() order, so a drag is durable.
   */
  order?: number
  /**
   * A picture the app keeps for an item's slides rather than one a person
   * chose: each slide PowerPoint drew, the pictures inside a deck, and the
   * pictures and videos a ProPresenter presentation's slides show.
   *
   * It stays in the store because the slides are drawn from it, and it is
   * left out of every list a person browses — the media dock, the media
   * window, the pickers, the LAN API. Media is for backgrounds a church put
   * there itself, and forty slide pictures per deck buried them. Removed with
   * the last item that uses it (see media-use.ts). Absent means ordinary media.
   */
  internal?: boolean
  /**
   * How it fits the screen on the media layer and on slides made from it,
   * chosen in the media dock's Fit menu. Absent is Scale to Fill, which is
   * what media has always gone up with.
   */
  fit?: MediaFit
  /** With `fit: 'custom'`. */
  crop?: MediaCrop
  /**
   * A video's lighter copy, which the screens play instead of the file
   * (main/services/media-playback.ts). `file` null means the video was
   * measured and is no larger than `target`: it plays as it is. Made again
   * when the setting asks for another size.
   */
  playback?: { file: string | null; target: number; width: number; height: number }
}

/* -------------------------------------------------------------- output */

export type OutputTargetKind = 'display' | 'window' | 'web'

export interface DisplayInfo {
  id: number
  label: string
  /** Where it sits among the monitors, in the system's own units: its pixels, less its scaling. */
  bounds: { x: number; y: number; width: number; height: number }
  /** Its picture, in pixels. */
  size: SlideCanvas
  primary: boolean
  scaleFactor: number
  /** The screen AutoSermon's own window is on: not where the congregation should look. */
  operator?: boolean
}

/**
 * One audience-facing surface.
 *
 * A church rarely has just one screen: a main projector, a stage display
 * facing the platform, a foyer television. They show the same moment of the
 * service but rarely the same way — the stage wants a timer and large type,
 * the foyer wants the lower third. So the content is decided once and each
 * output decides how to paint it.
 */
export interface Output {
  id: Id
  /** Operator's name for it — "Main screen", "Stage", "Foyer". */
  name: string
  /**
   * The monitor this output is bound to, or null to let the app pick one.
   *
   * Null means "not pinned", exactly as it does in Settings › Display — the
   * display is resolved at go-live. It does NOT mean a floating window; that
   * is `windowed`, which the two used to share and which made "No output
   * display" turn the congregation's projector into a 1280x720 window.
   */
  displayId: number | null
  /**
   * A placeholder: a window the operator places, with no monitor behind it.
   *
   * What it shows is decided by the look given to it, exactly as a real screen
   * is — a gallery of the other screens, a stage view, anything. There is no
   * separate kind of output for those; a placeholder is simply one that no
   * display backs.
   */
  windowed: boolean
  /** Off keeps the output configured without lighting it up. */
  enabled: boolean
  /**
   * The theme verses are set in here, and the one AI notes are; null takes
   * the default in Settings › Outputs. Themes' ids (named for the layouts
   * they were until 1.0.14, which became themes with the same ids).
   */
  scriptureLayoutId: Id | null
  notesLayoutId: Id | null
  /** Which of the scripture theme's boxes take the verse and the reference (the look's Verse and Reference). */
  scriptureBoxes?: VerseBoxes | null
  /** Which of the AI notes theme's boxes take the note and its label. */
  notesBoxes?: NoteBoxes | null
  /** Theme applied to slide content here. null leaves the slide as authored. */
  themeId: Id | null
  /**
   * Which of the program's layers this screen paints.
   *
   * ProPresenter's Looks: a livestream wants the lower third and not the
   * background video, a stage screen wants the words and not the props.
   * Everything is on unless the operator turns it off.
   */
  layers: OutputLayers
  /**
   * Who looks at it. An audience screen paints the program (media, slide,
   * props, messages) through its theme. A stage screen faces the platform and
   * paints its stage layout instead: the slide now and next, notes, the clock,
   * the timer, the stage message. A Live screen paints the switcher's picture
   * (the Live page) and goes on and off with the audience screens. Absent is
   * audience.
   */
  role?: OutputRole
  /**
   * What a Live screen shows: 'program', 'preview', 'multiview', 'clean' (the
   * program without its downstream keys) or one of the switcher's sources.
   * Absent is the program.
   */
  liveSource?: StreamSourceKey
  /** A stage screen's layout; null or absent takes the first one. */
  stageLayoutId?: Id | null
  /**
   * The screen's own colour: what it shows wherever nothing covers it —
   * behind the media, after a clear, in a blackout. A livestream's chroma
   * green belongs here, not in a theme, so every theme stays usable on every
   * screen. Absent or null is black.
   */
  background?: string | null
  /**
   * The monitor it was last on, by its name and size: how the screen is known
   * again when that monitor comes back, even under another display id. Null
   * for a placeholder, or a screen not yet on a monitor.
   */
  monitor?: { label: string; width: number; height: number; /** Where it sat in the system's arrangement of monitors. */ x?: number; y?: number } | null
  /**
   * Its picture's size in pixels (shared/sizes.ts): its monitor's, less what
   * `target` leaves out, kept while that monitor is away; a placeholder's is
   * the one chosen for it. Absent is 1920 x 1080.
   */
  size?: SlideCanvas
  /**
   * The part of its monitor it uses, for a video splitter or an LED processor
   * that cuts one picture up: other outputs can use the rest. Absent is all.
   */
  target?: ScreenTarget | null
}

/** How a monitor is cut up between outputs, as ProPresenter's Output Target. */
export type ScreenSplit = '2x1' | '3x1' | '2x2'

/** One part of a cut-up monitor, counted from the left and then down; or any rectangle of it, in its pixels. */
export type ScreenTarget = { split: ScreenSplit; part: number } | { split: 'custom'; rect: Rect }

export type OutputRole = 'audience' | 'stage' | 'live'

/** What a stage layout can hold, as ProPresenter's stage objects. */
export type StageObjectKind =
  /** A picture of the slide on the audience screens now. */
  | 'current-slide'
  /** A picture of the slide that comes next. */
  | 'next-slide'
  /** The words of the slide now, as plain text. */
  | 'current-text'
  /** The words of the slide that comes next. */
  | 'next-text'
  /** The notes on the slide now. */
  | 'notes'
  | 'clock'
  | 'timer'
  /** The stage message. */
  | 'message'
  /** The name of the item that is up. */
  | 'item'
  /** The group of the slide now: Verse 1, Chorus. */
  | 'group'
  /** Fixed words typed into the layout. */
  | 'text'
  /**
   * Another output, live, as it shows: a layout of these is a multiview the
   * operator arranges, rather than the fixed grid of All outputs.
   */
  | 'output'

export interface StageObject {
  id: Id
  kind: StageObjectKind
  /** In the layout's own units. */
  rect: Rect
  style: TextStyle
  /** The words of a `text` object; the others ignore it. */
  text?: string
  /**
   * The output an `output` object shows; null until one is picked. For a
   * `current-slide` or `next-slide` picture, the audience screen whose theme
   * and look it is drawn in; absent is the first one that is on.
   */
  outputId?: Id | null
  /** An `output` object's name tag in its corner. Absent is on. */
  caption?: boolean
  visible: boolean
  /*
   * The box itself, as ProPresenter's Shape tab has it. All optional, so a
   * layout saved before them reads as it always did: upright, opaque, no
   * border, no shadow, square corners, always shown.
   */
  /** Degrees, clockwise. */
  rotation?: number
  /** 0..1. */
  opacity?: number
  /** A line round the box, in canvas units. */
  border?: { width: number; color: string } | null
  /** A shadow behind the box (the words' own shadow is `style.shadow`), in canvas units. */
  boxShadow?: { x: number; y: number; blur: number; color: string } | null
  /** Corner radius, in canvas units. */
  radius?: number
  /** Shown only while these hold; absent is always. */
  showWhen?: StageShowWhen | null
  /** A clock's format; absent is this computer's own. */
  clock?: { hours?: 12 | 24; seconds?: boolean }
  /** Which timer (absent is the Session timer), and how it reads. */
  timer?: { timerId?: Id | null; format?: TimerFormat; showName?: boolean; overrunColor?: string }
  /** A stage message box flashes this colour a few times when a message goes up or changes. Absent is off. */
  flash?: { on: boolean; color: string }
}

/** What a stage object's visibility reads: the words of what is up and coming, the notes, the stage message, the group, the timer. */
export type StageConditionSource = 'current-text' | 'next-text' | 'notes' | 'message' | 'group' | 'timer'

/** Words have text or not; the timer is running or not. */
export type StageConditionTest = 'has-text' | 'no-text' | 'running' | 'stopped'

export interface StageCondition {
  source: StageConditionSource
  test: StageConditionTest
  /** With `timer`: which one; absent is the Session timer. */
  timerId?: Id | null
}

/** "Object is shown when all (or any) of the following conditions are met." */
export interface StageShowWhen {
  match: 'all' | 'any'
  conditions: StageCondition[]
}

/** What a stage screen shows, arranged like a slide. */
export interface StageLayout {
  id: Id
  name: string
  /** Shipped with the app. */
  system?: boolean
  /** The size it is laid out for (shared/sizes.ts). Absent is 1920 x 1080. */
  size?: SlideCanvas
  /** CSS colour behind everything. */
  background: string
  objects: StageObject[]
  createdAt: number
  updatedAt: number
}

/** The program layers, bottom to top. Slides covers scripture and AI notes as well. */
export interface OutputLayers {
  /** The video input layer, beneath the media; absent is shown. */
  videoInput?: boolean
  media: boolean
  slides: boolean
  props: boolean
  messages: boolean
}

/** What the Audio tab's controls ask of the track on the audio layer. */
export type AudioTransport =
  | { action: 'play' | 'pause' | 'next' | 'previous' | 'ended' }
  | { action: 'seek'; seconds: number }
  | { action: 'volume'; level: number }
  | { action: 'repeat'; on: boolean }

/** The audio layer: a track from the Audio tab playing on this computer, and what plays after it. */
export interface ProgramAudio {
  assetId: Id
  /** The tracks in play order, this one among them: Next and Previous move through them. */
  queue: Id[]
  /** Wall-clock time it would have started had it never paused; with `pausedAt` it is held there. */
  startedAt: number
  /** Seconds in where it stands paused; absent while it plays. */
  pausedAt?: number
  /** 0..1. */
  volume: number
  /** At the end of the queue, round again. */
  repeat: boolean
}

/** What the audience is currently seeing. */
/** What the media controls ask of the video on the media layer. */
export type MediaTransport =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'toggle' }
  | { action: 'restart' }
  | { action: 'seek'; seconds: number }
  | { action: 'skip'; seconds: number }
  | { action: 'loop'; on: boolean }
  | { action: 'sound'; on: boolean }
  | { action: 'volume'; level: number }

export interface ProgramState {
  /** null when output is cleared. */
  content: ProgramContent | null
  /**
   * The media layer, underneath everything.
   *
   * Two layers, the way ProPresenter has them: media below, slide above. A
   * background sent from the media dock stays up while slides come and go on
   * top of it, and either layer can be cleared without touching the other.
   *
   * Media that belongs to a slide is NOT this — it travels with the slide and
   * counts as the slide layer, which is why `ProgramContent` is untouched.
   */
  media: Background | null
  /**
   * The props layer, above the slide, in the order they went up: a later one
   * paints over an earlier one.
   *
   * Nothing the app does by itself takes one down — not a slide change, not an
   * automatic clear, not a request from the room. Only Clear, Clear props, or
   * hiding it.
   */
  props: ProgramProp[]
  /**
   * The messages layer, above the props, in the order they went up.
   *
   * Like props, nothing automatic takes one down — except a message's own
   * "after N seconds", which is the operator's choice made in advance.
   */
  messages: ProgramMessage[]
  /**
   * The video input layer, beneath the media: a camera or capture card shown
   * live (Settings → Inputs), as ProPresenter's Video Input layer. Clear and
   * Clear video input take it down; nothing automatic does.
   */
  videoInput: { inputId: Id; at: number } | null
  /**
   * The audio layer, above the messages: music from the Audio tab, played on
   * this computer rather than on the screens. Clear and Clear audio stop it.
   */
  audio: ProgramAudio | null
  /** The video inputs (Settings → Inputs), mirrored so every screen can open the one it shows. */
  videoInputs?: VideoInput[]
  /**
   * The screen plugged into an ATEM for its graphics (Settings → Live),
   * and the capture device carrying that switcher's program, '' if none is
   * named. That screen says when a look fills it; a camera from that device
   * would show the screen inside itself there, so it is drawn in the
   * screen's background colour, and the switcher's own picture shows
   * through the key.
   */
  switcherFeed?: { outputId: Id; programDevice: string; programDeviceIndex: number } | null
  /** How the props and the messages come up and go; mirrored from settings. */
  propsTransition?: OverlayTransition
  messagesTransition?: OverlayTransition
  /** Wall-clock time the slide layer's content went up, for scrolling text on a slide. */
  contentAt?: number
  /** Wall-clock time the slide that is up goes on to the next by itself (Go to next timer); absent while it stays. */
  nextAt?: number
  /**
   * Wall-clock time the media layer's background went up; the same one sent
   * again keeps it. A video drawn later — the operator's preview after a page
   * change, a screen turned on mid-song — joins at this point instead of
   * starting over.
   */
  mediaAt?: number
  /**
   * Seconds into the media layer's video where it stands paused (the media
   * controls beside the program); absent while it plays. Every screen holds
   * that frame.
   */
  mediaPausedAt?: number
  /**
   * The sound of the videos on the slide that is up, as the media controls
   * set it while no clip is on the media layer: a video placed on a slide
   * was heard only if its "Play sound" box had been ticked in the editor.
   * Cleared when the slide changes; absent, each video keeps its own.
   */
  slideSound?: { muted: boolean; volume: number } | null
  /** The audience screens on (the header's Audience button). */
  live: boolean
  /** The stage screens on (the header's Stage button), apart from the audience screens, as in ProPresenter. */
  stageLive: boolean
  /**
   * Every configured surface.
   *
   * Content, `live` and `transition` are decided once and shared: the whole
   * building is looking at the same moment of the service. Everything about
   * how it looks belongs to the output.
   */
  outputs: Output[]
  /**
   * The primary output's display.
   *
   * Kept because the LAN pages, the remote and the sync peers all speak in
   * terms of one screen. It mirrors outputs[0] rather than being a second
   * source of truth.
   */
  displayId: number | null
  /**
   * The scripture and AI notes themes Settings › Outputs picks, mirrored here.
   *
   * They are the default every output paints with; an output that names its
   * own overrides them. Mirrored onto the program rather than read from
   * settings by each renderer, so the audience window needs nothing but this
   * one state push to paint correctly.
   */
  scriptureLayoutId: Id | null
  notesLayoutId: Id | null
  /** How verses read on every screen (Settings › Bible & AI), mirrored like the themes above. */
  verseFormat?: VerseFormat
  /** Every audience screen black, with what is up kept: the LAN API's POST /output/blackout. The app has no control of its own for it. */
  blackout: boolean
  transition: Transition
  /**
   * How long what is up now took to reach the screens from the room, in ms,
   * when the app put it up from something it heard; null for anything else.
   *
   * The director reports its own song slides. A verse goes up from the
   * renderer, so this is the only place its trip can be read.
   */
  shownLagMs?: number | null
  /** Whether it came from settled words, when it came from any. */
  shownSettled?: boolean | null
  /**
   * The stage message: words for the people on the platform, shown in the
   * message box of every stage layout and nowhere else. Null when none is up.
   */
  stageMessage?: { text: string; at: number } | null
  /**
   * What comes after what is up, for stage screens: the next slide of the
   * item, or the verse after a passage (same translation). Set by the program
   * service; null when nothing follows, and for a note or a message.
   */
  next?: Extract<ProgramContent, { type: 'slide' | 'scripture' }> | null
  /**
   * The slide after `next` in the item, while a slide is up: the screens read
   * its pictures in (without decoding them) so a deck that skips one paints
   * its picture with it. Set by the program service; null otherwise.
   */
  afterNext?: Extract<ProgramContent, { type: 'slide' }> | null
  /**
   * For each layer a clip can be on, the one audience screen whose videos
   * there make their sound (shared/props.ts soundOutputsOf); null when no
   * open screen paints it. Every screen plays the clip, a beat apart from the
   * others, through the same speakers.
   */
  soundOutputs?: SoundOutputs
  /**
   * No audience screen is open, so a clip's sound comes from this computer
   * instead (the main window's ProgramSound): an operator can try a video and
   * its level with the screens off. A screen that is open but cut is still
   * open, and its clips stay quiet.
   */
  deskSound?: boolean
}

/** The layers of a screen whose clips can make a sound, each heard from one screen (ProgramState.soundOutputs). */
export type SoundLayer = 'media' | 'slides' | 'props' | 'messages'
export type SoundOutputs = Record<SoundLayer, Id | null>

/* ------------------------------------------------- autonomous direction */

/**
 * What the app believes is happening in the service, and what it is doing.
 *
 * Everything here is observation rather than instruction: the operator screen
 * shows it so a person can see at a glance whether the app has the service
 * right, and step in when it does not.
 */
export interface DirectorState {
  enabled: boolean
  scheduleId: Id | null
  /**
   * The order of service it will run, named, and how many items it has.
   *
   * Reported rather than looked up by the caller: the renderer keeps its own
   * copy of the loaded schedule and that copy can be behind, which is how the
   * header came to offer to run a service that was no longer loaded.
   */
  scheduleName: string | null
  segmentCount: number
  playlistId: Id | null
  /** Index into the schedule's sessions; -1 before the service starts. */
  segmentIndex: number
  segmentName: string | null
  segmentKind: SegmentKind
  /** How sure it is of the segment, 0..100. */
  confidence: number
  /** The song being followed, when one is. */
  songId: Id | null
  slideIndex: number | null
  /** Songs it can recognise, across every list the service's items follow. */
  songCount: number
  /**
   * What the item now running allows on the screens by itself, or null to
   * leave it to the church's setting.
   *
   * Reported rather than looked up, for the reason `scheduleName` is: the
   * renderer's copy of the order of service can be behind the one the director
   * resolved, and this decides what a congregation reads.
   */
  autoLiveKinds: AutoLiveKind[] | null
  /**
   * The Auto live switch as the director holds it. A window loaded again
   * part-way through a service (after a crash) takes it from here rather than
   * starting with it off. Absent from a director that does not report it.
   */
  autoLive?: boolean
  /**
   * The operator moved the service by hand and it is staying there: neither the
   * clock nor what is heard moves it until they move it again or hand it back.
   */
  heldByOperator: boolean
  /**
   * The presentation this part of the service is spoken from, and where in it
   * the follower is; null when what it is linked to is sung, or nothing.
   */
  presentation: {
    itemId: Id
    name: string
    slide: number | null
    slides: number
    /** The verses its slides quote, as "book|chapter|verse": read out, they are shown as its slide. */
    verses: string[]
  } | null
  /**
   * The running order as the director resolved it, in order.
   *
   * The renderer has its own copy of a schedule and the two can be different
   * things: the director keeps the order of service it started on, because
   * re-resolving mid-service would move the service under the operator, while
   * the Schedule page shows whatever has been loaded since. The header was naming its
   * item from one and listing its items from the other, so it read "Praise and
   * Worship" above a list that had no such item — and jumping to the fifth
   * item of the list moved the director to the fifth item of a different
   * service.
   */
  sessionNames: string[]
  /**
   * Whether the room is singing right now, as the voice gate hears it.
   *
   * Not the same question as whether this is a singing item, and the
   * difference is what goes on the screens: a worship set that runs past its
   * printed end is still singing while the sheet has moved on to the prayer,
   * and a prayer item lets notes through — so the summariser was handed
   * lyrics and put "You take the honor, I just wanna say you'll get the glor."
   * in front of the congregation.
   */
  singingNow: boolean
  /** Milliseconds from the newest audio arriving to this reaching the screens. */
  shownLagMs?: number | null
  /**
   * Whether the words that moved the screens had settled.
   *
   * The two paths cost very different amounts — an unsettled line reaches the
   * screens in about a second, a settled one in three to seven — so a single
   * median over both says nothing about either. Reported so a run can be read
   * as two distributions rather than one smeared one.
   */
  shownSettled?: boolean | null
}

/**
 * The stage message's words kept between launches. One shown by itself near
 * the end of a timer ("Time up") is an action of that timer (AppTimer.cues);
 * until 21 Dec it was a setting here, `auto`, which a library from before
 * hands on to its Session timer (shared/timers.ts sessionTimerFrom).
 */
export interface StageMessageSettings {
  /** What is typed in the Stage tab's box, shown or not: it was empty after every restart (user, Nov 2026). */
  text: string
}

export type ProgramContent =
  | { type: 'slide'; itemId: Id; slideIndex: number; slide: Slide }
  | {
      type: 'scripture'
      verses: Verse[]
      ref: string
      translation: string
      /**
       * Set by the program service, never by a caller: the translation is
       * licensed, so every output shows its abbreviation with the reference
       * whatever the layout's "Show translation name" says.
       */
      licensed?: boolean
      /**
       * The passage being read, when it is shown a verse at a time (Bible →
       * Follow the reading): "Romans 8:28-39" while 8:29 is up. The verses
       * are where the reader is in it.
       */
      reading?: VerseRef
      /**
       * The verse up is where the reading follower took the screens, the
       * reader heard reading it (transcription/reading.ts), not a verse put up
       * for a reference named. See `takesReadingBack`.
       */
      followed?: boolean
    }
  | { type: 'note'; note: AiNote }
  | { type: 'message'; text: string }

/* ----------------------------------------------------- verses on screen */

/** Verse numbers before each verse: small and raised, in line with the words, or none. */
export type VerseNumberStyle = 'superscript' | 'inline' | 'hidden'

/** How a verse reads on the screens, whatever theme it is set in (Settings › Bible & AI). */
export interface VerseFormat {
  numbers: VerseNumberStyle
  /** The translation's abbreviation after the reference: "John 3:16 (KJV)". A licensed one always shows it. */
  translation: boolean
}

/* ----------------------------------------- display layouts (before 1.0.14) */

/*
 * The scripture and AI notes layouts verses and notes were drawn in before
 * 1.0.14, each edited in an editor of its own. They are general themes now,
 * set up per screen in the look (LookScreen.scriptureBoxes). These types are
 * kept to read what a library, a backup or an .aslayout file of then holds,
 * which becomes a theme as it is read (shared/scripture-themes.ts).
 */

export type LayoutRegionKind = 'scripture' | 'reference' | 'note' | 'timer' | 'message'

export interface LayoutRegion {
  kind: LayoutRegionKind
  /** Percentages of the canvas, 0..100. */
  rect: Rect
  style: TextStyle
  visible: boolean
}

export interface DisplayLayout {
  id: Id
  name: string
  /** Which content family this layout drives. */
  target: 'scripture' | 'notes'
  preset: 'lower' | 'full' | 'custom'
  background: Background
  regions: LayoutRegion[]
  showTranslationName: boolean
  showVerseNumber: boolean
  verseNumberStyle: 'superscript' | 'inline' | 'hidden'
  fadeOnChange: boolean
  showNoteType: boolean
}

/* ------------------------------------------------------------- templates */

export type TemplateProcessing = 'simple' | 'regex' | 'javascript' | 'ai'
export type SimpleSplit = 'line' | 'paragraph' | 'sentence' | 'everyN'

export interface TextTemplate {
  id: Id
  name: string
  initials: string
  color: string
  glyph?: string
  processing: TemplateProcessing
  simpleSplit: SimpleSplit
  everyN: number
  regex: string
  javascript: string
  aiPrompt: string
  /** Empty follows the operator's default provider; a value pins this template. */
  aiProvider: AiProviderId | ''
  aiModel: string
  /** Layout variants (1..6 boxes) the template may emit. */
  layouts: number[]
  scripture: {
    autoLoad: boolean
    translation: string
    verseNumbers: 'superscript' | 'inline' | 'hidden'
  }
  createdAt: number
  updatedAt: number
}

/** Something a MIDI message can do. */
export type MidiAction =
  | 'nextSlide'
  | 'prevSlide'
  | 'clearOutput'
  | 'clearSlideLayer'
  | 'clearMediaLayer'
  | 'clearPropsLayer'
  | 'clearMessagesLayer'
  | 'clearVideoInputLayer'
  | 'clearAudioLayer'
  | 'timerStart'
  | 'timerPause'
  | 'timerReset'
  | 'stageGoNext'
  | 'toggleTranscription'

export interface MidiBinding {
  id: Id
  /** A note-on, or a control change. */
  kind: 'note' | 'cc'
  /** 1-16, or 0 for "any channel". */
  channel: number
  /** Note number or controller number, 0-127. */
  number: number
  action: MidiAction
}

/* ---------------------------------------------------------------- AI */

export type AiProviderId = 'cloud' | 'openai' | 'anthropic' | 'gemini' | 'groq' | 'ollama'

export interface AiModelInfo {
  id: string
  name: string
  /** Rough capability hints used to pick sensible defaults. */
  vision?: boolean
  embedding?: boolean
  contextWindow?: number
}

export interface AiProviderInfo {
  id: AiProviderId
  name: string
  /** Whether a usable key/endpoint is configured. */
  configured: boolean
  /** Populated after a successful models fetch. */
  models: AiModelInfo[]
  error?: string
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** Assistant tool calls, or the id being responded to for role 'tool'. */
  toolCalls?: AiToolCall[]
  toolCallId?: string
  name?: string
  /**
   * How much of `content`, from its start, is the same on every request of a
   * conversation. A provider that caches prompts by their opening (Anthropic)
   * keeps that much; the others read the content as it is.
   */
  stablePrefix?: number
  /** An assistant reply as the provider sent it; see AiCompletionResponse.verbatim. */
  verbatim?: AiVerbatim
}

/**
 * A reply exactly as the provider sent it, for a provider that wants it back
 * unchanged while the conversation carries on: Anthropic's, whose thinking a
 * model that thinks needs again on the next round of a tool call. Unread by
 * anything else.
 */
export interface AiVerbatim {
  provider: AiProviderId
  content: unknown[]
}

export interface AiToolCall {
  id: string
  name: string
  args: Record<string, unknown>
  /**
   * What the provider attached to the call and wants back with it, unread by
   * anything else: Gemini 3's thought signature, without which it refuses the
   * next turn of a conversation that called a function.
   */
  signature?: string
}

/* ------------------------------------------------------------ the assistant */

/**
 * What an assistant action can do, which decides whether the operator is asked.
 *
 * `live` changes what the screens show; `destructive` deletes or overwrites
 * data; `external` leaves the app (a browser, a folder).
 */
export type AssistantRisk = 'read' | 'change' | 'live' | 'destructive' | 'external'

/** Something the drawer can open for the operator: what an action made or changed. */
export type AssistantTarget =
  | { kind: 'item'; id: Id; slide?: number }
  | { kind: 'editor'; id: Id; slide?: number }
  | { kind: 'prop'; id: Id }
  | { kind: 'messageTheme'; id: Id }
  | { kind: 'theme'; id: Id }
  | { kind: 'stageLayout'; id: Id; outputId?: Id | null }
  | { kind: 'layout'; outputId?: Id | null; id?: Id }
  | { kind: 'playlist'; id: Id }
  | { kind: 'folder'; id: Id }
  | { kind: 'schedule'; id?: Id }
  | { kind: 'screen'; screen: 'service' | 'verses' | 'timer' | 'live' | 'settings' }
  /** A tab of the right column of the Presentation and Bible screens. */
  | { kind: 'rail'; tab: 'audio' | 'messages' | 'props' | 'stage' | 'timer' | 'macros' }
  | { kind: 'settings'; page: string; tab?: string | null }
  | { kind: 'media' }
  | { kind: 'file'; path: string }

export interface AssistantLink {
  label: string
  target: AssistantTarget
}

/** One thing the assistant did, for the log under its reply. */
export interface AssistantLogEntry {
  action: string
  summary: string
  ok: boolean
  risk: AssistantRisk
  link?: AssistantLink
}

/** Actions waiting on the operator's yes, shown as one Confirm/Cancel card. */
export interface AssistantConfirm {
  id: string
  /** One line per action, in the order they will run. */
  items: Array<{ action: string; summary: string; risk: AssistantRisk }>
}

/** A file given to the assistant in the drawer. */
export interface AssistantAttachment {
  id: string
  name: string
  kind: 'image' | 'video' | 'audio' | 'document' | 'presentation' | 'other'
  /** Media, once imported into the media library. */
  assetId?: Id
  width?: number
  height?: number
  /** Seconds, for video and audio. */
  duration?: number
  thumb?: string
  /** Why it could not be taken. */
  error?: string
}

/** A call for the window to run. With an id, its result goes back through `ai:assistantResult`. */
export interface AssistantUiCall {
  id?: string
  name: string
  args: Record<string, unknown>
}

export interface AssistantReply {
  text: string
  actions: AssistantUiCall[]
  /** What was done since the last reply. */
  log?: AssistantLogEntry[]
  /** Actions held for the operator's yes; answered through `ai:assistantConfirm`. */
  confirm?: AssistantConfirm | null
  /** The question as it was kept, when a secret had to be taken out of it. */
  redacted?: string
}

export interface AiToolResult {
  id: string
  name: string
  ok: boolean
  result?: unknown
  error?: string
}

export interface AiCompletionRequest {
  provider: AiProviderId
  model: string
  messages: AiMessage[]
  temperature?: number
  maxTokens?: number
  /** JSON schema the response must satisfy. */
  json?: Record<string, unknown>
  tools?: Array<{ name: string; description: string; parameters: Record<string, unknown> }>
  signalId?: string
  /** The plan feature this request serves, which AutoSermon Cloud also checks. */
  feature?: import('./entitlements').FeatureId
}

export interface AiCompletionResponse {
  text: string
  toolCalls: AiToolCall[]
  usage?: { input: number; output: number }
  model: string
  provider: AiProviderId
  /** AutoSermon Cloud only: credits this request cost, and the window's total after it. */
  credits?: { charged: number; used: number }
  /** The reply as sent, when the provider wants it back that way (Anthropic's thinking). */
  verbatim?: AiVerbatim
}

/* ------------------------------------------------------------- settings */

export interface AiProviderConfig {
  /** Stored encrypted via Electron safeStorage; never returned to the renderer. */
  hasKey: boolean
  baseUrl?: string
  defaultModel?: string
}

/** Something the app may put on the screens without being asked. */
export type AutoLiveKind = 'song' | 'verse' | 'point' | 'application' | 'quote' | 'summary'

/**
 * What Auto live may send, in the order a service meets them.
 *
 * "Verse" is listed with the rest because a church may not want even that
 * going out by itself, but it does not behave like the rest: nothing below it
 * can take its place on the screen.
 *
 * Shared rather than owned by the settings page, because a session may now
 * make the same choice for itself and the two lists must not drift.
 */
export const AUTO_LIVE_KINDS: ReadonlyArray<{ kind: AutoLiveKind; label: string; hint: string }> = [
  { kind: 'song', get label() { return tr('Slides') }, get hint() { return tr('Slides of the linked presentation') } },
  { kind: 'verse', get label() { return tr('Verses') }, get hint() { return tr('Scripture read or paraphrased') } },
  { kind: 'point', get label() { return tr('Points') }, get hint() { return tr('Main points') } },
  { kind: 'application', get label() { return tr('Applications') }, get hint() { return tr('Action points') } },
  { kind: 'quote', get label() { return tr('Quotes') }, get hint() { return tr('Notable quotes') } },
  { kind: 'summary', get label() { return tr('Summaries') }, get hint() { return tr('Recaps of the last few minutes') } }
]

/**
 * The ones Settings offers for every session. Slides are not among them:
 * linking a presentation or a playlist to a session is what sends them, and
 * that session's own list can leave them out.
 */
export const AUTO_LIVE_SETTING_KINDS = AUTO_LIVE_KINDS.filter(({ kind }) => kind !== 'song')

/**
 * How far the app may go when the room asks it for something.
 *
 * `off` never listens. `suggest` decides and writes what it would have done,
 * and touches nothing. `act` carries it out, with every act undoable for a
 * minute and the whole layer dropping back to `suggest` after three undos in
 * two minutes.
 */
export type RequestMode = 'off' | 'suggest' | 'act'

/* ------------------------------------------------------------------ stream */

/**
 * A picture the switcher on the Live page can cut to (shared/switcher.ts). On
 * this computer: `cam:<id>` a video input (Settings → Inputs), `slides` what
 * the audience's first screen shows, `media:1` a media player, `super` the
 * super source, `color:1`, `bars` and `black`; a key can also take
 * `screen:<id>`, another screen on a clear background. On an ATEM: `atem:<n>`,
 * its input by number.
 *
 * A rule may also name a source by its part, so the same rules work with
 * either switcher and whatever cameras there are: `@lead` the lead camera,
 * `@media` the media feed, `@cameras` every camera but those two.
 */
export type StreamSourceKey = string

export type VideoInputResolution = 'auto' | '720' | '1080' | '2160'

/**
 * A camera or capture card the screens can show live: on the Video input
 * layer, beneath the media, or in a slide's Video input layer.
 */
export interface VideoInput {
  id: Id
  name: string
  /** The system's name for the device. Device ids differ from one window to the next; names do not. */
  device: string
  /** Which of the devices with that name, from 0, for two identical cameras; absent is the first. */
  deviceIndex?: number
  /** The size asked of the device; 'auto' takes what it gives. */
  resolution: VideoInputResolution
  frameRate: 30 | 60
  /** The audio input its sound comes from, played through this computer while it is up; none when null. */
  audioInputId: Id | null
  /** Shown flipped, as a mirror. */
  mirror: boolean
  /**
   * Zoomed in, panned and tilted, or following the person, everywhere it
   * shows (shared/framing.ts); absent is the whole picture.
   */
  framing?: VideoInputFraming
  /** Its picture corrected by this computer (the Live page's camera controls); absent is as it comes. */
  picture?: VideoInputPicture
  /** What is set on the camera itself, for a camera that lets a computer set it; absent leaves it as it is. */
  camera?: VideoInputCamera
}

/** A picture's levels, each 0 to 1 with 0.5 as it comes. */
export interface VideoInputPicture {
  gain: number
  black: number
  contrast: number
  saturation: number
}

/** A camera's own settings, each 0 to 1 of the range it has, or left to the camera. */
export type VideoInputCamera = Partial<Record<'focus' | 'shutter' | 'whiteBalance', { value: number; auto: boolean }>>

/** A video input's framing (Settings → Inputs): a camera's digital zoom, pan and tilt, and Auto framing. */
export interface VideoInputFraming {
  /** 1 is the whole picture; 2 shows the middle half of it, across and down; up to FRAMING_ZOOM_MAX. */
  zoom: number
  /** The middle of what shows, 0 to 1 across the picture (its pan) and down it (its tilt). */
  x: number
  y: number
  /** Auto framing: keeps the person in the middle of the picture as they move, at this zoom. */
  follow: boolean
}

/** Where a video input's picture is framed: the middle of what shows, 0 to 1 across and down, and the zoom. */
export interface FrameTarget {
  x: number
  y: number
  zoom: number
}

/** A sound input: a capture card's sound, or a line from the desk. */
export interface AudioInput {
  id: Id
  name: string
  device: string
  /** Which of the devices with that name, from 0; absent is the first. */
  deviceIndex?: number
}

/** What the app does that a rule can cut on. */
export type StreamAppEvent = 'scripture' | 'song' | 'slides' | 'media' | 'clear'

/**
 * One automatic-switching rule. The first rule that wants a source wins; with
 * none wanting one, the lead camera is on.
 *
 * - cover: nobody on `watch` for `afterSeconds`, cut to `to` (the slides, a
 *   wide shot); back once someone has been there `backSeconds`.
 * - activity: movement with people in it on one of `sources` for
 *   `afterSeconds`, cut to it, for at most `maxSeconds`.
 * - event: when the app does `event`, cut to `to` for `holdSeconds`.
 */
export type SwitchRule =
  | {
      id: Id
      enabled: boolean
      kind: 'cover'
      watch: StreamSourceKey
      to: StreamSourceKey
      afterSeconds: number
      backSeconds: number
    }
  | {
      id: Id
      enabled: boolean
      kind: 'activity'
      sources: StreamSourceKey[]
      level: 'low' | 'medium' | 'high'
      afterSeconds: number
      maxSeconds: number
    }
  | { id: Id; enabled: boolean; kind: 'event'; event: StreamAppEvent; to: StreamSourceKey; holdSeconds: number }

export interface AutoSwitchSettings {
  /** Assist puts the choice on Preview for the operator to take; Auto takes it. */
  mode: 'off' | 'assist' | 'auto'
  /** Offline finds people and movement on this computer; online asks an AI model every few seconds. */
  vision: 'offline' | 'online'
  /** The camera the stream comes home to. */
  lead: StreamSourceKey | null
  /** The slides: `slides` on this computer, or the ATEM input the computer feeds. */
  media: StreamSourceKey | null
  /** Seconds a shot stays up at least. */
  minShotSeconds: number
  /** Seconds automatic switching waits after the operator cuts by hand. */
  manualHoldSeconds: number
  /** Auto mode: a cut, or the switcher's transition. */
  transition: 'cut' | 'auto'
  rules: SwitchRule[]
}

export interface StreamSettings {
  /** Who makes the picture: this computer from its own cameras, or an ATEM switcher. */
  switcher: 'app' | 'atem'
  /** Who sends it: this computer, or the ATEM's own streaming (Mini Pro and up). */
  sender: 'app' | 'atem'
  /** Where it goes. The stream key is kept encrypted with the other keys, never here. */
  service: 'youtube' | 'custom'
  /** Whether a stream key is stored: read from the key store, never from a patch. */
  hasKey: boolean
  /** The RTMP or RTMPS server for a custom service; YouTube's is built in. */
  serverUrl: string
  resolution: '720p' | '1080p'
  fps: 30 | 60
  /** Video bitrate, kbit/s. */
  videoKbps: number
  /** This computer's switcher as it is set: its keys, transitions, media players and audio. */
  panel: SwitcherPanel
  /** The cameras and microphone plugged in were added to Settings → Inputs: once, as the Live page first opens with none. */
  inputsAdded: boolean
  atem: {
    /** IP address or host name. */
    address: string
    /** The capture device showing the ATEM's multiview: its USB webcam, or a capture card. */
    multiviewDevice: string
    /** Which of the devices with that name, from 0; absent is the first. */
    multiviewDeviceIndex?: number
    /** The capture device carrying the ATEM's program, for streaming it from this computer. */
    programDevice: string
    /** Which of the devices with that name, from 0; absent is the first. */
    programDeviceIndex?: number
    /** The audio input its sound comes in on with it (Settings → Inputs); null for none. */
    programAudio: Id | null
    /** The screen plugged into the switcher for its graphics, keyed on its background colour; null for none. */
    graphicsOutputId: Id | null
    /** The switcher input that screen comes in on; null until chosen. */
    graphicsInput: number | null
    /**
     * While a look fills that screen (a verse full screen, a title), the
     * program cuts to its input, and back as it goes: the picture straight,
     * not through the key. Only while the switcher keys that input on air.
     */
    cutToGraphics: boolean
  }
  auto: AutoSwitchSettings
}

/** What the stream window says of itself. */
export interface StreamEngineStatus {
  /** Its page is loaded and listening. */
  ready: boolean
  /** Each device it opened, by system name. */
  devices: Record<string, 'ok' | 'missing' | 'failed'>
  error: string | null
  /** Whether this computer can record H.264 itself; without it the encoder makes it, at a cost. */
  h264: boolean
  /** The stream's run it is encoding, or null. */
  recording: number | null
  /** What each camera it has open lets a computer set on it, by source. */
  cameras: Record<StreamSourceKey, CameraControl[]>
}

/** The stream as it is now, sent to every window as it changes. */
export interface StreamState {
  /** The stream this computer sends. An ATEM's own is in `switcher.streaming`. */
  status: 'idle' | 'starting' | 'live' | 'reconnecting' | 'stopping'
  error: string | null
  startedAt: number | null
  /** What the encoder reports while sending. */
  health: { kbps: number; fps: number; speed: number; reconnects: number } | null
  /**
   * What the stream window records, numbered so a reconnect starts a fresh
   * recording rather than continuing one the new connection never saw the
   * start of. Null when nothing is being sent.
   */
  run: { generation: number; width: number; height: number; fps: number; videoKbps: number } | null
  /** The encoder, downloaded the first time someone streams. */
  ffmpeg: { state: 'missing' | 'installing' | 'ready' | 'failed'; percent: number; error: string | null }
  /** The switcher: this computer's, or the ATEM's (settings.stream.switcher). */
  switcher: SwitcherView
  /** What the stream window reports of itself. */
  engine: StreamEngineStatus
  auto: {
    mode: AutoSwitchSettings['mode']
    /** What the rules want on air, and why; null when it is already on. */
    suggestion: { source: StreamSourceKey; reason: string } | null
    /** Why the change wanted is not made: a manual cut, the shot too young, or a full-screen look on the graphics input. */
    held: 'manual' | 'shot' | 'graphics' | null
    /** People and movement on each source, as last measured. */
    signals: Record<StreamSourceKey, { people: number | null; motion: number }>
    vision: { state: 'off' | 'starting' | 'running' | 'failed'; error: string | null }
    /** The changes it made or offered lately, newest first. */
    log: Array<{ at: number; source: StreamSourceKey; reason: string; taken: boolean }>
  }
}

/** A request the app heard, and what it did about it. For the operator. */
export interface HeardRequest {
  id: Id
  at: number
  /** The words that asked, verbatim. */
  heard: string
  /** Which rule read it, for the operator and for support. */
  rule: string
  decision: 'acted' | 'offered' | 'declined'
  /** What it did, or would do: "Zechariah 4:7", "next slide", "GNT". */
  action: string
  target: string
  /** Why nothing happened, when nothing did. */
  why?: string
  /** Wall-clock deadline for undoing it, when it acted. */
  undoUntil?: number
}

export interface Settings {
  version: number
  /** What the app itself is in: a code of APP_LANGUAGES (shared/i18n.ts), or 'system', the computer's own language. */
  appLanguage: string
  /** The language of what the app put in the library itself (shared/starter-words.ts); '' for a library from before 1.0.19, which is English. */
  libraryLanguage: string
  /**
   * This machine's identity, not the account's.
   *
   * Who is signed in, on what plan, and whether it is active all live in the
   * account service and are read from the store. Mirroring them here produced
   * a copy nothing ever wrote, so the Transcription page told a paying,
   * signed-in operator that AutoSermon Cloud was Disconnected.
   */
  account: {
    deviceName: string
    deviceId: string
    /**
     * The daily anonymous check-in (services/checkin.ts): this id, the
     * version, the operating system and where it was installed from, so the
     * copies in use are counted whether or not anyone signs in. On unless
     * turned off in Settings › Account.
     */
    checkIn: boolean
    /**
     * Error reports (services/error-report.ts): the errors the app logged, cut
     * down to their messages and code locations, sent within the hour. Off
     * unless turned on in Settings › Account.
     */
    errorReports: boolean
  }
  transcription: {
    mode: TranscriptionMode
    cloudProvider: 'autosermon' | 'openai' | 'groq' | 'gemini'
    localModel: string
    /**
     * How fast each local model measured on this computer, keyed by model id.
     *
     * Per machine rather than per model, because that is the question — a
     * model that runs live on the desk in the office may not on the one in the
     * booth. Empty until something is measured.
     */
    modelSpeed: Record<string, { ms: number; ratio: number; measuredAt: number }>
    /**
     * Path to a whisper.cpp executable for Local mode.
     *
     * AutoSermon downloads the speech MODELS but does not ship the engine that
     * runs them, so Local mode needs an executable from somewhere. Empty means
     * "look next to the models", which is where a bundled build would live.
     */
    localBinary: string
    remoteUrl: string
    /** Of SERVICE_LANGUAGES; '' until one is chosen, when it is the app's (sermonLanguage). */
    language: string
    /** The app has been put in a language the sermons are not in, and the church is still to be asked which they are. */
    askLanguage: boolean
    microphoneId: string
    noiseReduction: boolean
    keepHistory: boolean
    historyDays: number
    /**
     * How many candidate transcriptions the local model keeps while decoding.
     *
     * One is what the old driver used and is what "greedy" means: take the
     * likeliest next word every time. Five re-reads the sentence as a whole
     * and costs about a fifth more time on a large model, nothing on a small
     * one. It was the difference between "for his mess and your forever" and
     * "for His mercy endureth forever".
     */
    beamSize: number
  }
  bible: {
    defaultTranslation: string
    /** The sermon language the default was last put in (main/services/bible/index.ts followLanguage). */
    language: string
    starred: string[]
    /** The chapter the browser reopens on, so it resumes where work stopped. */
    lastChapter: string
    searchMode: 'online' | 'offline'
    /** Keep past searches in the Chat tab rather than only the latest. */
    updateHistory: boolean
    /** How close a search result must be, 0–100 (the Search tab's Threshold). */
    threshold: number
    paraphrase: { enabled: boolean; threshold: number }
    aiNotes: { enabled: boolean; guidance: string }
    general: {
      /**
       * A version the preacher names ("in the New Living Translation"), when
       * it is installed, becomes the one in use; with Auto live on, the verse
       * on screen follows it.
       */
      followNamedVersion: boolean
      /**
       * A passage goes up a verse at a time and moves on as it is read.
       *
       * "Romans 8 from verse 28 to 39" put twelve verses in one box, in type
       * too small to read from the back (8 Dec 2026). On, the first verse goes
       * up and the app follows the reader — the next verse as they reach it,
       * "next verse", "go on to verse 31", a verse they skip to, a verse or
       * two read past the end — while Auto live is on (bible/read-along.ts).
       * Off, a passage goes up whole, as an operator's own choice always does.
       */
      followReading: boolean
      /**
       * How sure a paraphrase must be before Auto live sends it out.
       *
       * A reference the preacher read aloud is a fact and goes up regardless;
       * this governs the other kind, where the app is judging that some
       * wording resembles a verse. Confidence does not separate the good
       * guesses from the bad across the whole range — over a recorded service
       * the genuine ones scored 94, 79, 76 and 75 and the wrong ones 78, 77
       * and 75 — so this is not a dial for catching more of them. It is a dial
       * for being sure about the few that do go out: set high, most genuine
       * matches stay in the panel and the ones that reach the congregation are
       * right. At 85 over that service, exactly one paraphrase went live and
       * it belonged there.
       */
      autoLiveThreshold: number
      /**
       * What the app is allowed to put on the screens by itself.
       *
       * A church decides what a congregation should be reading. Some want the
       * verse and nothing else; some want the preacher's points as well. The
       * kinds are the ones the notes come in as, plus "verse" for scripture.
       *
       * Scripture outranks every one of them and cannot be pushed off the
       * screen by a point — only by another verse, or by its own time running
       * out. A verse is the one thing on a screen that a congregation may be
       * reading along with, and replacing it with an aside two seconds later
       * is the single most disruptive thing an automatic system can do.
       */
      autoLiveKinds: AutoLiveKind[]
      /**
       * Whether a session with no playlist of its own follows songs from
       * outside it while Auto runs the service: the service's playlist, and
       * in a session that does not sing, the next session's list as well.
       *
       * Off by default, and for a settings file that has never said (18 Oct).
       * A session then follows only what it names — its playlist and its
       * presentation — and one that names neither puts no song up. Verses
       * and notes are not songs and go up as they did. On is how every
       * service ran before.
       */
      followOutsideSession: boolean
      /**
       * Verse numbers on the screens, before each verse shown, in whatever
       * theme it is set in. Each scripture layout had its own until 1.0.14;
       * ProPresenter keeps these with the Bible, and so do we now.
       */
      verseNumbers: VerseNumberStyle
      /** The translation after the reference on the screens; a licensed one always shows it. */
      showTranslation: boolean
    }
  }
  display: {
    displayId: number | null
    web: {
      enabled: boolean
      /**
       * The screen the browser display mirrors, for its theme.
       *
       * Null means the first one that is switched on. A browser is a screen
       * like any other, so it should be able to look like a chosen one rather
       * than fall back to a program-wide default nobody set.
       */
      outputId: Id | null
    }
    /**
     * Seconds an unchanged slide the app put up stays before it clears itself.
     *
     * Only ever applies to what the app chose by itself — a verse it heard, a
     * prayer point it wrote, a song slide it followed. What an operator puts
     * up is their decision and stays until they change it. Zero switches it
     * off, for a church that would rather the last thing shown stayed.
     */
    autoClearSeconds: number
    /**
     * Output on as AutoSermon opens, when a switched-on screen is on a monitor
     * other than the operator's own (or is a placeholder): the screens are
     * ready when the operator is (12 Oct). Never over the only screen there is.
     */
    outputOnLaunch: boolean
    /**
     * The largest video the screens play: a video bigger than this plays from
     * a copy made at this size (main/services/media-playback.ts). 'auto' is
     * 1080p; 'original' plays every file as it is.
     */
    videoPlayback: 'auto' | '720' | 'original'
    /**
     * The themes verses and AI notes are set in on a screen whose look names
     * none (Settings › Outputs › Default themes). Themes' ids: verses had
     * layouts of their own until 1.0.14, which became themes with the same ids.
     */
    scriptureLayoutId: Id | null
    notesLayoutId: Id | null
    /** The audience surfaces. Empty until the first one is created. */
    outputs: Output[]
    /** Saved looks: each audience screen's layers and themes, switched in one go. Never empty once the program has run. */
    looks: Look[]
    /** The look the screens are in; a change to a screen's layers or themes changes it too. */
    liveLookId: Id | null
    /**
     * The sound a video from the library goes up on the media layer with: what
     * the media controls were last set to, so turning the sound on once is not
     * undone by the next clip (user, Nov 2026).
     */
    mediaSound: { muted: boolean; volume: number }
    /** The Stage tab's message box. */
    stageMessage: StageMessageSettings
  }
  songs: {
    hotkeysEnabled: boolean
    groups: Array<{ name: string; color: string; key: string; enabled: boolean }>
  }
  props: {
    /** How a prop comes up and goes (the Props tab's Transition). */
    transition: OverlayTransition
  }
  messages: {
    /** How a message comes up and goes (the Messages tab's Transition). */
    transition: OverlayTransition
  }
  voice: {
    /**
     * What the app does when the room asks it for something.
     *
     * Fifteen recorded services were read end to end for this: 83 requests
     * among 23,288 utterances, about one every sixteen minutes, and almost
     * all of them aimed at the desk — "media, can you please give us
     * Zechariah chapter 4", "next verse please", "bring it back, please".
     *
     * `suggest` is the default because nothing in those recordings says what
     * the operator actually did about each one. The app writes what it would
     * have done and changes nothing, so a church can watch a month of
     * Sundays before letting it touch the screens.
     */
    requests: { mode: RequestMode }
  }
  recovery: { retentionDays: number }
  integrations: {
    proPresenter: boolean
    /**
     * The folder ProPresenter watches for AutoSermon's text output.
     *
     * In settings rather than this computer's local storage, because the main
     * process is what writes the files and it cannot read the renderer's
     * storage — which is why the integration did nothing at all.
     */
    proPresenterFolder: string
  }
  recorder: {
    /** Who records: this computer, or the ATEM onto the disk plugged into it. */
    where: 'app' | 'atem'
    outputFolder: string
    videoBitrate: number
    audioOnlyEnabled: boolean
  }
  stream: StreamSettings
  /** The cameras, capture cards and sound inputs the screens can take live (Settings → Inputs). */
  inputs: { video: VideoInput[]; audio: AudioInput[] }
  network: {
    port: number
    autoStart: boolean
    remoteMedia: { enabled: boolean; pin: string }
    /**
     * The phone remote at /remote. It clears and blacks out the screens, so it
     * opens only with this PIN; with none set it stays locked.
     */
    remote: { pin: string }
    syncMode: 'off' | 'master' | 'slave' | 'peer'
    syncPeers: string[]
    api: { enabled: boolean; token: string }
  }
  features: { slides: boolean; timer: boolean; bible: boolean; live: boolean }
  midi: {
    /** The input listened to for bindings; empty means every input. */
    inputId: string
    /**
     * What a note or controller does when it arrives.
     *
     * The page has always said it maps MIDI to AutoSermon's actions; this is
     * the mapping. A lighting desk or a foot pedal sends a note, and the
     * service acts on it exactly as if the operator had pressed the key.
     */
    bindings: MidiBinding[]
  }
  hotkeys: Record<string, { key: string; enabled: boolean }>
  ai: {
    /** '' is "none chosen": the first connected provider is used, and none until one is. */
    defaultProvider: AiProviderId | ''
    providers: Record<AiProviderId, AiProviderConfig>
    assistantEnabled: boolean
  }
  /** Persisted panel sizes, keyed by panel group id. */
  panels: Record<string, number[]>
  ui: {
    theme: 'dark' | 'light'
    thumbWidth: number
    view: 'grid' | 'list'
    onboardingDone: boolean
    /** The interactive walkthrough has been completed or skipped. */
    tourDone: boolean
    /**
     * Theme stamped on new presentations, chosen during onboarding.
     *
     * Null means "no theme", which is what a fresh item used to always get.
     */
    defaultThemeId: Id | null
    /** The reflow editor's Text size: its words' size in the list, in pixels. */
    reflowTextSize: number
    /** The reflow editor's Size: its thumbnails' width, in pixels. */
    reflowThumbWidth: number
    /** The screen the desk's program preview shows: 'all', or one output's id. */
    programWatching: string
    /** What the desk had open, to open it again at the next launch. */
    lastOpen: {
      playlistId: Id | null
      itemId: Id | null
      /** The item's place in that playlist's running order: an item can be in it twice. */
      entry: number | null
      /** The desk's page: 'verses', 'service' or 'timer'. */
      screen: string
    }
    /**
     * Where Add content filed things last, offered again the next time and
     * after a restart: the folder (a song's apart from the rest) and the
     * playlist. '' is "No playlist" chosen; null, never chosen. The playlist
     * is offered only while the same playlist is open as when it was chosen:
     * opening next week's playlist offers that one instead.
     */
    addTo: {
      folderId: Id | null
      songFolderId: Id | null
      playlistId: Id | '' | null
      openPlaylistId: Id | null
    }
    /**
     * Import text's choices from the last import, offered again: the template
     * for each kind of text (a song's, any other text, the AI builder; '' is
     * "No template" chosen, null or absent never chosen), whether the text
     * went into the open item or a new one, and which kind a new one was: its
     * template is the one shown before any text is in. Null is never chosen.
     * `lines` is Lines per slide for each kind of text, with no template (0 is
     * "No limit"; absent, never chosen).
     */
    quickImport: {
      templates: Partial<Record<'text' | 'song' | 'ai', Id | '' | null>>
      dest: 'active' | 'new' | null
      kind: 'presentation' | 'song' | null
      lines?: Partial<Record<'text' | 'song' | 'ai', number>>
    }
    /** How a PowerPoint file was last imported, offered again and used where nothing is asked. Null, never chosen: images. */
    powerPointImport: import('./import-files').PowerPointImport | null
  }
}

/**
 * Whether the AI provider actually answered last time it was asked.
 *
 * Online search, paraphrase detection and AI notes all fall back to the local
 * index when the provider cannot be reached, and that fallback was silent —
 * the operator kept the Online switch on, kept getting results, and had no
 * way to know they were the offline ones. This is what makes it visible.
 */
export interface AiReach {
  /** Null until something has actually tried. */
  ok: boolean | null
  /** Why it failed, in the provider's own words. */
  message: string | null
  /** When the last attempt finished. */
  at: number
}

/* ------------------------------------------------- ProPresenter import */

export type ProPresenterPhase = 'presentations' | 'media' | 'playlists' | 'done'

/**
 * How far a ProPresenter import has got.
 *
 * The church's workspace holds 3,262 presentations and 3,534 media files, and
 * an import of it is long enough that a window with nothing moving in it looks
 * hung. `name` is what is being worked on right now — a presentation, a media
 * file, a service — and is empty at the start and end of a phase.
 *
 * These do not arrive one per file. See PROGRESS_MS in propresenter-sync.ts:
 * 3,262 events in the second it takes to read the songs would be a frozen
 * window, so they are coalesced to about eight a second.
 */
export interface ProPresenterProgress {
  phase: ProPresenterPhase
  done: number
  total: number
  name: string
}

/* ----------------------------------------------------------- app events */

/** Events pushed from the main process to renderers. */
/** A part of the library a change can name: its collections, and the media index. */
export type LibraryCollection =
  | 'items'
  | 'playlists'
  | 'folders'
  | 'themes'
  | 'themeCategories'
  | 'templates'
  | 'schedules'
  | 'props'
  | 'messages'
  | 'messageThemes'
  | 'playlistFolders'
  | 'stageLayouts'
  | 'macros'
  | 'macroCollections'
  | 'timers'
  | 'trash'
  | 'media'

export type MainEvent =
  | { type: 'transcription:status'; status: TranscriptionStatus }
  | { type: 'transcription:line'; line: TranscriptLine }
  | { type: 'transcription:detection'; detection: Detection }
  | { type: 'transcription:note'; note: AiNote }
  /** Something the room asked the desk for, and what the app did about it. */
  | { type: 'transcription:request'; request: HeardRequest }
  /** The preacher named an installed version, and it is now the one in use (version-named.ts). */
  | { type: 'transcription:version'; id: string; said: string; at: number }
  | { type: 'program:state'; state: ProgramState }
  | { type: 'director:state'; state: DirectorState }
  | { type: 'timer:state'; state: TimerState }
  /** Where every timer of the operator's own stands, in the library's order. */
  | { type: 'timers:state'; states: AppTimerState[] }
  | { type: 'displays:changed'; displays: DisplayInfo[] }
  /**
   * The library changed. `collections` names what, when the sender knows;
   * for items, `itemIds` names which ones (null: any of them). Without
   * `collections` anything may have changed.
   */
  | { type: 'library:changed'; collections?: LibraryCollection[]; itemIds?: Id[] | null }
  | { type: 'settings:changed'; settings: Settings }
  /** The app is in another language, and these are its texts. */
  | { type: 'language:changed'; code: string; messages: import('./i18n').Messages }
  | { type: 'server:status'; running: boolean; url: string | null }
  | { type: 'recorder:status'; status: RecorderStatus }
  | { type: 'stream:state'; state: StreamState }
  /** The audio mixer's meters, many times a second, to the operator's window while the Live page is open. */
  | { type: 'stream:levels'; levels: SwitcherLevels }
  | { type: 'update:status'; status: UpdateStatus }
  | { type: 'propresenter:progress'; progress: ProPresenterProgress }
  | { type: 'account:changed'; account: import('./entitlements').AccountState }
  /** Device-code sign-in finished, one way or the other. */
  | { type: 'account:signInResult'; ok: boolean; message?: string }
  | { type: 'toast'; level: 'info' | 'success' | 'warn' | 'error'; message: string }
  /**
   * The assistant at work: `delta` is what the model said between steps,
   * `step` one action it has just carried out, `done` the end of a leg.
   */
  | { type: 'assistant:stream'; id: string; delta: string; done: boolean; step?: string }
  | { type: 'menu:action'; action: string }
  | { type: 'ai:reach'; reach: AiReach }
  /** The video inputs shown anywhere now: Auto framing follows only these (main/services/framing.ts). */
  | { type: 'inputs:inUse'; inputIds: Id[] }
  /** Where Auto framing aims each input it follows, from the operator window (renderer/src/framing); null is let go. */
  | { type: 'inputs:framing'; frames: Record<Id, FrameTarget | null> }

export interface RecorderStatus {
  video: { state: 'idle' | 'recording' | 'paused'; elapsed: number; file: string | null }
  audio: { state: 'idle' | 'recording' | 'paused'; elapsed: number; file: string | null }
  diskFree: number
  diskTotal: number
}

/**
 * An editor's unsaved draft, kept on disk while it is edited (main/services/app.ts).
 *
 * A window that crashes, or an app that ends before it is saved (a power cut),
 * leaves it there; the next start offers it back (DraftRecovery). Saving and
 * Discard take it away.
 */
export interface EditorDraftRecord {
  /** `<kind>:<id>`: what it is a draft of. */
  key: string
  kind: 'item' | 'theme' | 'prop' | 'messageTheme'
  id: Id
  /** Its name as the draft had it, for the list it is offered back in. */
  name: string
  /** The editor's document (overlays/editor/drafts.ts EditorDoc). */
  doc: unknown
  /** When it last changed, ms. */
  at: number
  /** Left for later in the recovery window: the editor still offers it, and a start does not ask again. */
  later?: boolean
}

export interface UpdateStatus {
  /** `installing`: the restart has been asked for and the app is about to close for the installer. */
  state: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'
  version?: string
  percent?: number
  message?: string
  /** What the release says is new, as plain text: one change a line. */
  notes?: string
  /** When the release was published, ISO 8601. */
  releaseDate?: string
  /**
   * Set on a release the quiet check at launch found: the window opens its
   * What's new dialog by itself (hooks/useUpdateAtLaunch.ts). A check asked
   * for leaves it out, its answer shown where it was asked.
   */
  atLaunch?: boolean
  /**
   * Set when this install cannot put the new version in place itself (a Mac
   * build without an Apple Developer ID signature): where the operator
   * downloads it instead.
   */
  download?: string
}

/* ------------------------------------------------------- file formats */

/**
 * Every AutoSermon document is a zip container with a `manifest.json` at the
 * root. `kind` selects the payload schema; `app`/`format` allow forward
 * compatible readers.
 */
export interface DocumentManifest {
  app: 'AutoSermon'
  format: number
  kind: AutoSermonDocKind
  version: string
  createdAt: number
  /** Set for documents exported from a signed-in account. */
  author?: string
  /**
   * Media files bundled alongside the payload.
   *
   * `internal` is the asset's own flag (see MediaAsset), written true or
   * false for every file. Absent means a document from before the flag, whose
   * PowerPoint pictures the importer has to recognise for itself.
   */
  assets: Array<{ id: Id; file: string; mime: string; size: number; internal?: boolean }>
}

export type AutoSermonDocKind =
  | 'service' // .assvc  — playlist + every item + media
  | 'item' // .asitem — one song/presentation
  | 'theme' // .astheme
  | 'template' // .astpl
  | 'schedule' // .assched
  | 'layout' // .aslayout
  | 'bible' // .asbible
  | 'backup' // .asbak   — whole library

export interface ServiceDocument {
  playlist: Playlist
  items: ServiceItem[]
  themes: Theme[]
  schedule?: Schedule
}

export interface ItemDocument {
  item: ServiceItem
  themes: Theme[]
}

export interface BibleDocument {
  translation: BibleTranslation
  books: BibleBook[]
  /** Flat verse rows, ordered canonically; `to` is the last verse of a text that holds several. */
  verses: Array<{ b: number; c: number; v: number; t: string; to?: number }>
}
