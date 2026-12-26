/**
 * Canonical defaults and factory helpers.
 *
 * Both processes construct domain objects from here so a slide created by the
 * AI service in main is byte-identical in shape to one created by the editor.
 */
import { appLanguage, tr, trx } from './i18n'
import type {
  Background,
  DisplayLayout,
  LayoutRegion,
  LayoutRegionKind,
  OverlayTransition,
  Rect,
  Schedule,
  SegmentKind,
  Session,
  Settings,
  ShapeLayer,
  Slide,
  StageLayout,
  StageObject,
  StageObjectKind,
  TextStyle,
  TextTemplate,
  Theme,
  ThemeTextSlot
} from './types'
import { SCHEDULE_VERSION } from './types'
import { CLOUD_TRANSCRIPTION_LIVE } from './cloud'
import { defaultStreamSettings } from './stream'

export const CANVAS = { width: 1920, height: 1080 } as const

/** How a prop or a message comes up until another way is chosen: ProPresenter's own default. */
export const DEFAULT_OVERLAY_TRANSITION: OverlayTransition = { kind: 'fade', duration: 600, side: 'bottom' }

export const PRESET_BACKGROUNDS = [
  'radial-gradient(ellipse at 30% 30%,#0b2a52,#020617 70%)',
  'radial-gradient(ellipse at 30% 30%,#4a1020,#0a0204 70%)',
  'radial-gradient(ellipse at 30% 30%,#0b3b2c,#02110c 70%)',
  'radial-gradient(ellipse at 30% 30%,#3d2a08,#0d0902 70%)',
  'radial-gradient(ellipse at 30% 30%,#2a2a2a,#050505 70%)'
]

export const SONG_GROUPS: Array<[string, string, string]> = [
  ['Verse', '#3b82f6', 'V'],
  ['Verse 1', '#3b82f6', '1'],
  ['Verse 2', '#3b82f6', '2'],
  ['Verse 3', '#3b82f6', '3'],
  ['Verse 4', '#3b82f6', '4'],
  ['Chorus', '#e0407a', 'C'],
  ['Chorus 1', '#e0407a', 'Off'],
  ['Chorus 2', '#e0407a', 'Off'],
  ['Bridge', '#8b5cf6', 'B'],
  ['Bridge 1', '#8b5cf6', 'Off'],
  ['Pre-Chorus', '#d946ef', 'P'],
  ['Tag', '#f97316', 'T'],
  ['Intro', '#eab308', 'I'],
  ['Ending', '#eab308', 'E'],
  ['Outro', '#eab308', 'O'],
  ['Interlude', '#22c55e', 'Off'],
  ['Vamp', '#22c55e', 'Off'],
  ['Turnaround', '#22c55e', 'Off']
]

/** The color highlighted words take until another is chosen: the amber of a verse's reference. */
export const HIGHLIGHT_COLOR = '#f0a24b'
/** What it was up to 1.0.15, which every text box saved then carries whether or not it highlights a word. */
export const HIGHLIGHT_COLOR_WAS = '#8b9cf5'

export const defaultTextStyle = (over: Partial<TextStyle> = {}): TextStyle => ({
  fontFamily: 'Geist',
  fontSize: null,
  fontWeight: 600,
  italic: false,
  underline: false,
  strikethrough: false,
  color: '#ffffff',
  align: 'center',
  verticalAlign: 'middle',
  lineHeight: 1.2,
  letterSpacing: 0,
  textTransform: 'none',
  list: 'none',
  autofit: 'shrink',
  padding: 4,
  boxBackground: null,
  boxOpacity: 72,
  stroke: null,
  shadow: null,
  highlightColor: HIGHLIGHT_COLOR,
  ...over
})

export const solidBg = (value = '#000000'): Background => ({ type: 'solid', value })
export const gradientBg = (value: string): Background => ({ type: 'gradient', value })
/** No fill: whatever is on the media layer, or the screen's own black, shows through. */
export const noFill = (): Background => ({ type: 'none', value: '' })

let counter = 0
/** Deterministic-enough id: time + counter + entropy. Safe in both processes. */
export const makeId = (): string =>
  `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 8)}`

/**
 * A slide of words, with no fill unless one is given.
 *
 * It used to default to the first preset's dark blue gradient, and every
 * slide made without a theme wore it — 3,220 imported ProPresenter songs among
 * them, which in ProPresenter have no background at all. A theme, when an item
 * has one, still gives its slides their background.
 *
 * Its text box is called Text, the name every theme's main box has
 * (shared/text-slots.ts): it used to be named after its own first line, so no
 * two slides' boxes shared a name a theme could style them by.
 */
/** Where a new slide's words sit: the frame less a margin, centred. */
export const DEFAULT_TEXT_RECT: Readonly<Rect> = { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 }

export const textSlide = (text: string, over: Partial<Slide> = {}): Slide => ({
  id: makeId(),
  kind: 'text',
  background: noFill(),
  transition: { kind: 'fade', duration: 220 },
  layers: [
    {
      id: makeId(),
      kind: 'text',
      name: 'Text',
      rect: { ...DEFAULT_TEXT_RECT },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text,
      style: defaultTextStyle(),
      highlights: [],
      linkedKey: null
    }
  ],
  ...over
})

export const blankSlide = (bgIndex = 0): Slide =>
  textSlide('', { background: gradientBg(PRESET_BACKGROUNDS[bgIndex % PRESET_BACKGROUNDS.length]) })

export const timerSlide = (over: Partial<Slide> = {}): Slide => ({
  id: makeId(),
  kind: 'timer',
  title: tr('Countdown'),
  background: gradientBg('linear-gradient(135deg,#0f2440 0%,#4a2a1e 45%,#8a5a2e 60%,#141a33 100%)'),
  transition: { kind: 'fade', duration: 220 },
  layers: [
    {
      id: makeId(),
      kind: 'timer',
      name: tr('Timer'),
      rect: { x: 240, y: 340, w: CANVAS.width - 480, h: 400 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      format: 'ms',
      showSessionName: false,
      hideWhenInactive: false,
      onEnd: 'zero',
      onOverrun: 'color',
      style: defaultTextStyle({ fontFamily: 'Geist Mono', fontSize: 220 })
    }
  ],
  ...over
})

/* ------------------------------------------------------------ themes */

/** A plain bar or rule a theme stamps above every slide, by a fixed id. */
const themeShape = (id: string, name: string, rect: Rect, fill: string): ShapeLayer => ({
  id,
  kind: 'shape',
  name,
  rect,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  shape: 'rectangle',
  fill,
  stroke: null,
  radius: 0
})

/** Languages whose capitals carry no accents. */
const PLAIN_CAPITALS: ReadonlySet<string> = new Set(['en', 'id', 'tl', 'sw'])

/**
 * How far apart tight lines are in the app's language. Without accents they
 * can all but touch; an accent on a capital reaches into the line above, and
 * Vietnamese puts one on top of another.
 */
const tightLines = (plain: number, accented: number, stacked: number): number =>
  appLanguage() === 'vi' ? stacked : PLAIN_CAPITALS.has(appLanguage()) ? plain : accented

/**
 * The themes that ship with the app.
 *
 * Six starters, each its own idea rather than a colour: words over the media
 * as they are, a lower third, heavy condensed capitals, a serif, a card, a
 * gradient. A church picks the nearest and makes it its own. They are for
 * screens as much as for items: a livestream wears Lower third and an
 * audience screen Clean, and the colour behind a screen (the livestream's
 * keying green) is the screen's own, never its theme's. The platform's
 * screens are stage screens, laid out by a stage layout, with no slide theme.
 *
 * A theme's layers are stamped above the slide's own, so a bar meant to sit
 * behind the words is the text box's background, never a layer; the layers
 * here only ever sit beside the words.
 *
 * Each has a Title box beside its words (shared/text-slots.ts): a slide's
 * text box named Title, or named as one ("points-title", "Title 1"), takes
 * it, and one with no title is left as it was.
 */
export const builtInThemes = (): Theme[] => {
  const now = Date.now()
  // The id is the theme's in every language; the name is only shown.
  const mk = (
    key: string,
    name: string,
    bg: Background,
    sample: string,
    style: Partial<TextStyle> = {},
    over: Partial<Pick<Theme, 'textRect' | 'layers' | 'textSlots'>> = {}
  ): Theme => ({
    id: `theme-${key}`,
    name,
    system: true,
    active: true,
    background: bg,
    textStyle: defaultTextStyle(style),
    layers: [],
    sampleText: sample,
    createdAt: now,
    updatedAt: now,
    ...over
  })
  const title = (theme: string, sample: string, rect: Rect, style: Partial<TextStyle>): ThemeTextSlot[] => [
    { id: `theme-${theme}-title`, name: 'Title', style: defaultTextStyle({ autofit: 'shrink', ...style }), rect, sampleText: sample }
  ]
  return [
    /*
     * Clean: the words and nothing else.
     *
     * No fill, so whatever is on the media layer shows; white, bold and
     * centred, with a soft shadow that keeps them legible over a bright
     * picture. It names no place of its own: applied to slides, the words go
     * where a new slide has them (theming placingTheme); as a screen's look,
     * they stay where each slide has them.
     */
    mk(
      'clean',
      trx('theme', 'Clean'),
      noFill(),
      tr('Amazing grace, how sweet the sound\nThat saved a wretch like me'),
      {
        fontWeight: 700,
        lineHeight: 1.15,
        letterSpacing: -0.01,
        shadow: { x: 0, y: 4, blur: 28, color: 'rgba(0,0,0,.65)' }
      },
      {
        textSlots: title('clean', tr('Amazing Grace'), { x: 96, y: 48, w: 1728, h: 120 }, {
          fontSize: 64,
          fontWeight: 700,
          letterSpacing: 0.02,
          textTransform: 'uppercase',
          shadow: { x: 0, y: 4, blur: 28, color: 'rgba(0,0,0,.65)' }
        })
      }
    ),

    /*
     * Lower third: the words in a dark bar near the bottom, over video.
     *
     * The bar is the text box's own background, translucent in its colour
     * rather than its opacity so the words on it stay solid. A gold edge on
     * its left is the theme's one layer, inside the bar's padding.
     */
    mk(
      'lower-third',
      tr('Lower third'),
      noFill(),
      tr('When peace like a river attendeth my way\nWhen sorrows like sea billows roll'),
      {
        fontFamily: 'Inter',
        fontSize: 64,
        align: 'left',
        lineHeight: 1.2,
        padding: 48,
        boxBackground: 'rgba(10,12,18,.8)',
        boxOpacity: 100
      },
      {
        textRect: { x: 96, y: 684, w: 1728, h: 348 },
        layers: [themeShape('lower-third-edge', tr('Accent'), { x: 96, y: 684, w: 12, h: 348 }, '#f5b942')],
        // Just above the bar, in its accent's gold.
        textSlots: title('lower-third', tr('It Is Well'), { x: 96, y: 596, w: 1728, h: 80 }, {
          fontFamily: 'Inter',
          fontSize: 44,
          fontWeight: 700,
          align: 'left',
          color: '#f5b942',
          shadow: { x: 0, y: 2, blur: 12, color: 'rgba(0,0,0,.6)' }
        })
      }
    ),

    /*
     * Bold: heavy condensed capitals, set left and tight, under a short red
     * bar. The words hang from the top of their box, so the bar is always
     * just above the first line.
     */
    mk(
      'bold',
      trx('theme', 'Bold'),
      solidBg('#101012'),
      tr('Holy, holy, holy\nLord God Almighty'),
      {
        fontFamily: 'Anton',
        // Anton has one weight; asking for more makes the browser smear a fake bold.
        fontWeight: 400,
        fontSize: 150,
        align: 'left',
        verticalAlign: 'top',
        lineHeight: tightLines(1.04, 1.2, 1.35),
        letterSpacing: 0.01,
        textTransform: 'uppercase'
      },
      {
        textRect: { x: 150, y: 290, w: 1620, h: 660 },
        layers: [themeShape('bold-bar', tr('Accent'), { x: 154, y: 220, w: 200, h: 18 }, '#ff4f2e')],
        // Above the red bar, in its red.
        textSlots: title('bold', tr('Holy, Holy, Holy'), { x: 150, y: 96, w: 1620, h: 110 }, {
          fontFamily: 'Anton',
          fontWeight: 400,
          fontSize: 64,
          align: 'left',
          verticalAlign: 'bottom',
          letterSpacing: 0.02,
          textTransform: 'uppercase',
          color: '#ff4f2e'
        })
      }
    ),

    /*
     * Serif: Playfair Display in a warm off-white on a deep, muted brown,
     * loosely spaced, between two fine rules.
     */
    mk(
      'serif',
      tr('Serif'),
      gradientBg('radial-gradient(ellipse at 50% 40%,#30261f 0%,#16110d 75%)'),
      tr('Be Thou my vision,\nO Lord of my heart'),
      {
        fontFamily: 'Playfair Display',
        fontWeight: 500,
        fontSize: 96,
        color: '#f2e8d5',
        lineHeight: 1.35,
        letterSpacing: 0.01
      },
      {
        textRect: { x: 240, y: 230, w: 1440, h: 620 },
        layers: [
          themeShape('serif-rule-top', trx('line', 'Rule'), { x: 900, y: 172, w: 120, h: 3 }, 'rgba(242,232,213,.55)'),
          themeShape('serif-rule-bottom', trx('line', 'Rule'), { x: 900, y: 905, w: 120, h: 3 }, 'rgba(242,232,213,.55)')
        ],
        // Above the top rule, small, spaced capitals.
        textSlots: title('serif', tr('Be Thou My Vision'), { x: 240, y: 70, w: 1440, h: 84 }, {
          fontFamily: 'Playfair Display',
          fontWeight: 500,
          fontSize: 40,
          color: 'rgba(242,232,213,.8)',
          letterSpacing: 0.18,
          textTransform: 'uppercase'
        })
      }
    ),

    /*
     * Boxed: dark words on a light card in the middle of the screen. No fill
     * around it, so the card sits on whatever picture is behind.
     */
    mk(
      'boxed',
      tr('Boxed'),
      noFill(),
      tr('Praise God, from whom all blessings flow\nPraise Him, all creatures here below'),
      {
        fontFamily: 'Inter',
        fontSize: 64,
        color: '#15171c',
        lineHeight: 1.25,
        padding: 60,
        boxBackground: 'rgba(255,255,255,.94)',
        boxOpacity: 100
      },
      // Wide enough that a line of a hymn stays one line, and tall enough for four, at full size.
      {
        textRect: { x: 210, y: 320, w: 1500, h: 440 },
        // On a smaller card of its own, just above the words.
        textSlots: title('boxed', tr('Doxology'), { x: 210, y: 200, w: 1500, h: 100 }, {
          fontFamily: 'Inter',
          fontSize: 48,
          fontWeight: 700,
          color: '#ffffff',
          shadow: { x: 0, y: 3, blur: 18, color: 'rgba(0,0,0,.55)' }
        })
      }
    ),

    /*
     * Gradient: a bright sunrise behind dark, heavy, tightly set type. The
     * colours stay light enough at every point for the dark words to read.
     */
    mk(
      'gradient',
      tr('Gradient'),
      gradientBg('linear-gradient(120deg,#ffb347 0%,#ff6f61 50%,#e0457b 100%)'),
      tr('Joyful, joyful, we adore Thee\nGod of glory, Lord of love'),
      {
        fontWeight: 800,
        fontSize: 120,
        color: '#1d0a12',
        lineHeight: tightLines(1.08, 1.08, 1.2),
        letterSpacing: -0.02
      },
      {
        textRect: { x: 140, y: 140, w: 1640, h: 800 },
        textSlots: title('gradient', tr('Joyful, Joyful'), { x: 140, y: 36, w: 1640, h: 96 }, {
          fontWeight: 800,
          fontSize: 52,
          color: '#1d0a12',
          letterSpacing: 0.04,
          textTransform: 'uppercase'
        })
      }
    )
  ]
}

/* --------------------------------------------------------- templates */

export const builtInTemplates = (): TextTemplate[] => {
  const now = Date.now()
  const mk = (
    key: string,
    name: string,
    color: string,
    over: Partial<TextTemplate> = {}
  ): TextTemplate => ({
    id: `tpl-${key}`,
    name,
    initials: [...name].slice(0, 2).join(''),
    color,
    processing: 'simple',
    simpleSplit: 'paragraph',
    everyN: 2,
    regex: '^(Verse|Chorus|Bridge)\\s*\\d*',
    javascript: '// return an array of slide strings\nexport default (text) => text.split(/\\n\\s*\\n/)',
    aiPrompt:
      'Split the text into presentation slides.\n- Use “highlights” for dates, times, place names, proper nouns, scripture references, and numbers — each phrase must appear exactly as in that slide’s body text.\n- Slide count is driven by length: long sources yield more slides; never merge unrelated paragraphs into one slide.',
    // Empty means "follow the operator's default provider". Pinning a
    // shipped template to Cloud would ignore a church's own configured key
    // and silently fall back to paragraph splitting on the Free plan.
    aiProvider: '',
    aiModel: '',
    layouts: [1, 2],
    scripture: { autoLoad: false, translation: 'KJV', verseNumbers: 'superscript' },
    createdAt: now,
    updatedAt: now,
    ...over
  })
  return [
    mk('announcement', tr('Announcement'), '#4f46e5'),
    mk('sermon-notes', tr('Sermon Notes'), '#059669', { processing: 'ai' }),
    mk('prayer-points', tr('Prayer Points'), '#2563eb', { simpleSplit: 'line' }),
    mk('reading-slides', tr('Reading Slides'), '#d97706', { simpleSplit: 'sentence' }),
    mk('lyrics-import', tr('Lyrics Import'), '#0891b2', { processing: 'regex' })
  ]
}

/* ----------------------------------------------------------- layouts */

/**
 * The scripture and AI notes themes that ship with the app.
 *
 * Like the slide themes, each is its own idea rather than a colour: the
 * verse full screen, in a bar along the bottom, above the midline, set left
 * in a serif, or small and high. None has a fill, so whatever is on the media
 * layer shows behind the words; a screen that needs a colour behind them (a
 * livestream's keying green) has it as the screen's own background.
 *
 * The first of each kind is what a screen shows when nothing else is chosen,
 * and what Settings starts on: the full-screen verse, and the note in a bar
 * along the bottom.
 */
export const defaultLayouts = (): DisplayLayout[] => {
  const region = (kind: LayoutRegionKind, rect: Rect, style: Partial<TextStyle> = {}): LayoutRegion => ({
    kind,
    rect,
    style: defaultTextStyle({ fontSize: null, autofit: 'shrink', ...style }),
    visible: true
  })
  const scripture = (
    id: string,
    name: string,
    regions: LayoutRegion[],
    over: Partial<DisplayLayout> = {}
  ): DisplayLayout => ({
    id,
    name,
    target: 'scripture',
    preset: 'custom',
    background: noFill(),
    regions,
    showTranslationName: true,
    showVerseNumber: true,
    verseNumberStyle: 'superscript',
    fadeOnChange: true,
    showNoteType: false,
    ...over
  })
  const notes = (id: string, name: string, note: LayoutRegion, over: Partial<DisplayLayout> = {}): DisplayLayout => ({
    id,
    name,
    target: 'notes',
    preset: 'custom',
    background: noFill(),
    regions: [note],
    showTranslationName: false,
    showVerseNumber: false,
    verseNumberStyle: 'hidden',
    fadeOnChange: true,
    showNoteType: false,
    ...over
  })
  const amber = '#f0a24b'
  const shadow = { x: 0, y: 3, blur: 16, color: 'rgba(0,0,0,.7)' }
  // Light or thin type over a bright picture needs more than the usual shadow to hold.
  const deep = { x: 0, y: 2, blur: 20, color: 'rgba(0,0,0,.8)' }
  const warm = '#f2e8d5'

  return [
    // Full screen: the verse large in the middle, the reference beneath in amber.
    scripture(
      'layout-scripture',
      tr('Full screen'),
      [
        region('scripture', { x: 6, y: 30, w: 88, h: 40 }),
        region('reference', { x: 6, y: 72, w: 88, h: 11 }, { color: amber })
      ],
      { preset: 'full' }
    ),

    // Lower third: a short point in a dark bar along the bottom.
    notes(
      'layout-notes',
      tr('Lower third'),
      region('note', { x: 6, y: 72, w: 88, h: 18 }, { boxBackground: 'rgba(2,6,23,.72)' }),
      { preset: 'lower' }
    ),

    /*
     * Lower third: the verse in a translucent bar along the bottom, over the
     * picture, with its reference on a gold tab above the bar's left end.
     */
    scripture('layout-scripture-lower-third', tr('Lower third'), [
      region(
        'scripture',
        { x: 5, y: 67, w: 90, h: 26 },
        {
          fontFamily: 'Inter',
          fontSize: 54,
          align: 'left',
          lineHeight: 1.25,
          padding: 40,
          boxBackground: 'rgba(10,12,18,.8)'
        }
      ),
      region(
        'reference',
        { x: 5, y: 60, w: 30, h: 7 },
        {
          fontFamily: 'Inter',
          fontWeight: 700,
          fontSize: 34,
          color: '#15110a',
          align: 'left',
          letterSpacing: 0.02,
          padding: 16,
          boxBackground: '#f5b942'
        }
      )
    ]),

    /*
     * Upper half: above the midline, where the back of a standing room can
     * still see it, bold and shadowed to hold up over the picture.
     */
    scripture('layout-scripture-upper-half', tr('Upper half'), [
      region('scripture', { x: 6, y: 8, w: 88, h: 30 }, { fontWeight: 700, lineHeight: 1.15, shadow }),
      region('reference', { x: 6, y: 39, w: 88, h: 8 }, { color: amber, shadow })
    ]),

    /*
     * Left aligned: an editorial page. The reference first, small and widely
     * spaced in muted gold, then the verse set left in Playfair Display.
     */
    scripture('layout-scripture-left', tr('Left aligned'), [
      region(
        'reference',
        { x: 8, y: 15, w: 60, h: 7 },
        {
          fontFamily: 'Inter',
          fontWeight: 700,
          fontSize: 40,
          color: '#e3c27f',
          align: 'left',
          verticalAlign: 'bottom',
          letterSpacing: 0.14,
          shadow: deep
        }
      ),
      region(
        'scripture',
        { x: 8, y: 24, w: 74, h: 62 },
        {
          fontFamily: 'Playfair Display',
          fontWeight: 500,
          fontSize: 76,
          color: warm,
          align: 'left',
          verticalAlign: 'top',
          lineHeight: 1.35,
          shadow: deep
        }
      )
    ]),

    /*
     * Minimal: small, high and quiet, for a verse that should not take over
     * the screen — the worship goes on underneath it. No verse numbers.
     */
    scripture(
      'layout-scripture-minimal',
      tr('Minimal'),
      [
        region(
          'scripture',
          { x: 16, y: 5, w: 68, h: 17 },
          { fontFamily: 'Inter', fontWeight: 500, fontSize: 46, color: 'rgba(255,255,255,.94)', lineHeight: 1.3, shadow: deep }
        ),
        region(
          'reference',
          { x: 16, y: 22.5, w: 68, h: 5.5 },
          { fontFamily: 'Inter', fontWeight: 600, fontSize: 30, color: 'rgba(255,255,255,.78)', letterSpacing: 0.06, shadow: deep }
        )
      ],
      { showVerseNumber: false, verseNumberStyle: 'hidden' }
    ),

    // Full screen: the point as a headline, large and bold in the middle.
    notes(
      'layout-notes-full-screen',
      tr('Full screen'),
      region(
        'note',
        { x: 8, y: 26, w: 84, h: 48 },
        {
          fontWeight: 700,
          fontSize: 96,
          lineHeight: 1.12,
          letterSpacing: -0.01,
          shadow: { x: 0, y: 4, blur: 24, color: 'rgba(0,0,0,.6)' }
        }
      )
    ),

    // Upper half: above the midline, as the scripture theme of the same name.
    notes(
      'layout-notes-upper-half',
      tr('Upper half'),
      region('note', { x: 6, y: 10, w: 88, h: 30 }, { fontWeight: 700, lineHeight: 1.15, shadow })
    ),

    // Quote: the point as a pull quote, in Playfair Display italic.
    notes(
      'layout-notes-quote',
      tr('Quote'),
      region(
        'note',
        { x: 14, y: 28, w: 72, h: 44 },
        {
          fontFamily: 'Playfair Display',
          fontWeight: 500,
          italic: true,
          fontSize: 80,
          color: warm,
          lineHeight: 1.3,
          shadow: deep
        }
      )
    )
  ]
}

/* ------------------------------------------------------ stage layouts */

/** The style a stage object starts with: white, filling its box. */
export const stageTextStyle = (over: Partial<TextStyle> = {}): TextStyle =>
  defaultTextStyle({ fontSize: null, autofit: 'both', lineHeight: 1.15, padding: 8, ...over })

/**
 * The stage layouts that ship with the app, first one the default.
 *
 * What a stage screen shows before anyone designs one: the words now and
 * next with the clock, the timer and the stage message; the pictures; the
 * words alone; a countdown. Fixed ids, so a library that already has them is
 * not given them twice.
 */
export const defaultStageLayouts = (): StageLayout[] => {
  const now = Date.now()
  const obj = (
    id: string,
    kind: StageObjectKind,
    rect: Rect,
    style: Partial<TextStyle> = {},
    text?: string
  ): StageObject => ({
    id,
    kind,
    rect,
    style: stageTextStyle(style),
    ...(text === undefined ? {} : { text }),
    // A message box flashes when a message goes up, so the platform notices it.
    ...(kind === 'message' ? { flash: { on: true, color: '#e5484d' } } : {}),
    visible: true
  })
  const mono = { fontFamily: 'Geist Mono', fontWeight: 500 }
  const layout = (id: string, name: string, objects: StageObject[]): StageLayout => ({
    id,
    name,
    system: true,
    background: '#000000',
    objects,
    createdAt: now,
    updatedAt: now
  })
  return [
    layout('stage-current-next', tr('Current & next'), [
      obj('stage-current-next-now', 'current-text', { x: 60, y: 40, w: 1800, h: 560 }),
      obj('stage-current-next-next', 'next-text', { x: 60, y: 620, w: 1800, h: 260 }, { color: '#f5c542', fontWeight: 500 }),
      obj('stage-current-next-clock', 'clock', { x: 60, y: 910, w: 440, h: 130 }, { ...mono, align: 'left', color: '#d4d4d4' }),
      obj('stage-current-next-message', 'message', { x: 540, y: 910, w: 840, h: 130 }, { color: '#ff6b6b' }),
      obj('stage-current-next-timer', 'timer', { x: 1420, y: 910, w: 440, h: 130 }, { ...mono, align: 'right' })
    ]),
    layout('stage-pictures', tr('Pictures'), [
      obj('stage-pictures-now-label', 'text', { x: 40, y: 10, w: 600, h: 50 }, { align: 'left', color: '#a1a1a1', fontWeight: 500 }, trx('slide', 'Current')),
      obj('stage-pictures-now', 'current-slide', { x: 40, y: 64, w: 1140, h: 641 }),
      obj('stage-pictures-next-label', 'text', { x: 1220, y: 10, w: 600, h: 50 }, { align: 'left', color: '#a1a1a1', fontWeight: 500 }, trx('slide', 'Next')),
      obj('stage-pictures-next', 'next-slide', { x: 1220, y: 64, w: 660, h: 371 }),
      obj('stage-pictures-timer', 'timer', { x: 1220, y: 470, w: 660, h: 235 }, mono),
      obj('stage-pictures-message', 'message', { x: 40, y: 760, w: 1840, h: 280 }, { color: '#ff6b6b' })
    ]),
    layout('stage-words', tr('Words only'), [
      obj('stage-words-now', 'current-text', { x: 60, y: 60, w: 1800, h: 960 })
    ]),
    layout('stage-countdown', tr('Countdown'), [
      obj('stage-countdown-clock', 'clock', { x: 60, y: 40, w: 1800, h: 140 }, { ...mono, color: '#a1a1a1' }),
      obj('stage-countdown-timer', 'timer', { x: 60, y: 200, w: 1800, h: 560 }, mono),
      obj('stage-countdown-message', 'message', { x: 60, y: 800, w: 1800, h: 240 }, { color: '#ff6b6b' })
    ])
  ]
}

/**
 * The fills the built-ins that now ship with none were shipped with, by id,
 * and the version of their collection's file that cleared them.
 *
 * The default scripture and AI notes themes ship with no fill since 30 Sep
 * 2026, so a background from the media dock shows behind them. A library
 * written before then still holds these; it clears one only while it is
 * exactly this (library.ts), so a church that chose its own keeps it. The
 * notes theme came a version after the scripture one, so a library already
 * past the first is not asked again about it. The screen themes that were
 * here too no longer ship at all (RETIRED_THEMES, RETIRED_LAYOUTS).
 */
export const SHIPPED_FILLS: Readonly<Record<string, { fill: Background; clearedIn: number }>> = {
  'layout-scripture': { fill: gradientBg(PRESET_BACKGROUNDS[4]), clearedIn: 2 },
  'layout-notes': { fill: solidBg('#000000'), clearedIn: 3 }
}

/**
 * Built-ins that no longer ship, by id (1 Oct 2026).
 *
 * `starter`: the five starter themes 1.0 shipped, which differed only in
 * colour; six that differ in kind replaced them. `screen`: the Stage and Back
 * screen themes, from before the platform's screens were stage screens with a
 * stage layout. `replaced`: the Livestream and Audience themes, which a
 * starter does the same as (THEME_SUCCESSORS); the livestream's green is the
 * screen's own colour now. A library that has them loses them once
 * (library.ts), except one the church is using or has restyled, which it
 * keeps as its own.
 */
export const RETIRED_THEMES: Readonly<Record<string, 'starter' | 'screen' | 'replaced'>> = {
  'theme-gradient-colors': 'starter',
  'theme-colors': 'starter',
  'theme-starter-pack': 'starter',
  'theme-midnight': 'starter',
  'theme-forest': 'starter',
  'theme-stage': 'screen',
  'theme-back-screen': 'screen',
  'theme-livestream': 'replaced',
  'theme-audience': 'replaced'
}

/** The theme that takes over from each retired screen theme, for whatever wore or named it. */
export const THEME_SUCCESSORS: Readonly<Record<string, string>> = {
  'theme-livestream': 'theme-lower-third',
  'theme-audience': 'theme-clean'
}

/**
 * The scripture and AI notes themes that were named after a screen, each
 * with the shipped one that takes over from it: the livestream's bar becomes
 * Lower third, the audience's upper half Upper half, the platform screens'
 * full frame Full screen.
 */
export const LAYOUT_SUCCESSORS: Readonly<Record<string, string>> = {
  'layout-livestream-scripture': 'layout-scripture-lower-third',
  'layout-livestream-notes': 'layout-notes',
  'layout-audience-scripture': 'layout-scripture-upper-half',
  'layout-audience-notes': 'layout-notes-upper-half',
  'layout-stage-scripture': 'layout-scripture',
  'layout-stage-notes': 'layout-notes-full-screen',
  'layout-back-scripture': 'layout-scripture',
  'layout-back-notes': 'layout-notes-full-screen'
}

/** Every scripture and AI notes theme that no longer ships. */
export const RETIRED_LAYOUTS: readonly string[] = Object.keys(LAYOUT_SUCCESSORS)

/**
 * The names the default scripture and AI notes themes shipped with before
 * they were named for what they look like, so a library still calling them
 * that is moved to the new names once (library.ts) and one a church renamed
 * keeps its name.
 */
export const RENAMED_LAYOUTS: Readonly<Record<string, string>> = {
  'layout-scripture': 'Scripture',
  'layout-notes': 'AI notes'
}

/* ---------------------------------------------------------- schedule */

export const sampleSchedule = (): Schedule => {
  const now = Date.now()
  // Each says its kind: a name is only read for one in English.
  const mk = (kind: SegmentKind, name: string, start: string, mins: number, minister = ''): Session => ({
    id: makeId(),
    name,
    start,
    duration: mins * 60,
    minister,
    triggerItemId: null,
    triggerSlideIndex: null,
    triggered: false,
    kind
  })
  return {
    id: 'schedule-default',
    name: tr('Sunday morning'),
    sessions: [
      mk('prayer', tr('Opening Prayer'), '10:30', 2),
      mk('praise', tr('Worship & Praise'), '10:32', 13, tr('Worship team')),
      mk('praise', tr('Call to Worship (Psalm 3)'), '10:45', 3),
      mk('welcome', tr('Announcements'), '10:48', 5),
      mk('word', tr('Sermon'), '10:53', 35, tr('Pastor')),
      mk('closing', tr('Closing'), '11:28', 5)
    ],
    createdAt: now,
    updatedAt: now,
    version: SCHEDULE_VERSION
  }
}

/* ----------------------------------------------------- sample sermon */

/** The sample sermon's name; the sample schedule's Sermon item is pointed at it. */
export const sampleSermonName = (): string => tr('Sample Sermon')

/*
 * Each slide's title, words and notes.
 *
 * Notes are what the preacher says over the slide, and they are what
 * presentation-follow listens for (director/deck.ts): preach what the next
 * slide's notes say and the deck moves on; read a verse a slide's notes cite
 * and it goes to that slide. The points are titled "1. …" and announced
 * "number two", which the follower also moves on. The scripture is the King
 * James text, which anyone may show.
 */
const SERMON: Array<{ title: string; text: string; notes: string }> = [
  {
    get title() { return tr('The Lord Is My Shepherd') },
    get text() { return tr('The Lord Is My Shepherd\nPsalm 23') },
    get notes() { return tr(
      'Please turn with me in your Bibles to Psalm 23. This morning we are looking at one of the best known passages in all of Scripture, a psalm many of us learned as children: the Lord is my shepherd.'
    ) }
  },
  {
    get title() { return tr('Psalm 23:1-3') },
    get text() { return tr(
      'The LORD is my shepherd; I shall not want.\nHe maketh me to lie down in green pastures:\nhe leadeth me beside the still waters.\nHe restoreth my soul.\n\nPsalm 23:1-3 (KJV)'
    ) },
    get notes() { return tr(
      'Let us read Psalm 23:1-3 together. The Lord is my shepherd; I shall not want. He maketh me to lie down in green pastures: he leadeth me beside the still waters. He restoreth my soul.'
    ) }
  },
  {
    get title() { return tr('1. He provides') },
    get text() { return tr('1. He provides\nI shall not want') },
    get notes() { return tr(
      'Number one: the shepherd provides. David says I shall not want. A shepherd knows where the grass is and where the water is, and he leads his sheep to it. Whatever you are lacking this week, your shepherd already knows what you need.'
    ) }
  },
  {
    get title() { return tr('2. He restores') },
    get text() { return tr('2. He restores\nHe restoreth my soul') },
    get notes() { return tr(
      'Number two: the shepherd restores. Some of us walked in this morning tired and worn down. A good shepherd does not drive tired sheep harder. He makes them lie down in green pastures and gives them rest, and then he restores their soul.'
    ) }
  },
  {
    get title() { return tr('3. He walks with us') },
    get text() { return tr('3. He walks with us\nThou art with me') },
    get notes() { return tr(
      'Number three: the shepherd walks with us. Yea, though I walk through the valley of the shadow of death, I will fear no evil, for thou art with me. Notice that the valley does not disappear. What changes is who is walking through it with you.'
    ) }
  },
  {
    get title() { return tr('Closing') },
    get text() { return tr(
      'Surely goodness and mercy shall follow me\nall the days of my life:\nand I will dwell in the house of the LORD for ever.\n\nPsalm 23:6 (KJV)'
    ) },
    get notes() { return tr(
      'As we close, hold on to Psalm 23:6. Surely goodness and mercy shall follow me all the days of my life, and I will dwell in the house of the Lord for ever. Would you stand with me as we pray.'
    ) }
  }
]

/**
 * The sample sermon's slides, with no fill of their own so the media layer
 * shows through, like the other seeded slides.
 */
export const sampleSermonSlides = (): Slide[] =>
  SERMON.map(({ title, text, notes }) => textSlide(text, { title, notes, background: { type: 'none', value: '' } }))

/* ---------------------------------------------------------- settings */

export const DEFAULT_HOTKEYS: Settings['hotkeys'] = {
  /** Slide-control voice commands. Off by default: they act on the live output. */
  voiceSlideControl: { key: '', enabled: false },
  toggleAutoTrigger: { key: 'A', enabled: true },
  toggleTranscription: { key: 'Shift+T', enabled: true },
  toggleRecording: { key: 'Shift+R', enabled: true },
  /*
   * The clears on ProPresenter's function keys (the user, 13 Dec): F1 Clear
   * All, F2 Slide, F3 Media, F4 Props, F5 Audio, F6 Messages, as Renewed
   * Vision lists them. A function key types nothing, so they work while the
   * operator is typing in a box, where the Shift+letter keys they replace
   * typed the letter (settings migration 5 moves the old keys, untouched).
   * One key per layer, so the verse comes down without the background.
   */
  clearOutput: { key: 'F1', enabled: true },
  clearSlideLayer: { key: 'F2', enabled: true },
  clearMediaLayer: { key: 'F3', enabled: true },
  clearPropsLayer: { key: 'F4', enabled: true },
  clearAudioLayer: { key: 'F5', enabled: true },
  clearMessagesLayer: { key: 'F6', enabled: true },
  // ProPresenter has no video input layer to clear; V for the video input beneath the media.
  clearVideoInputLayer: { key: 'Shift+V', enabled: true },
  stageGoNext: { key: 'Shift+N', enabled: true },
  toggleStageTimer: { key: 'Shift+S', enabled: true },
  quickTimer: { key: 'Shift+Space', enabled: true },
  quickImport: { key: 'Shift+I', enabled: true },
  slideSearch: { key: 'Mod+K', enabled: true },
  openAssistant: { key: 'Shift+A', enabled: true },
  nextSlide: { key: 'Space', enabled: true },
  prevSlide: { key: 'Backspace', enabled: true },
  openSettings: { key: 'Mod+,', enabled: true }
}

/**
 * The Presentation deck's Size slider (Settings ui.thumbWidth): its left end,
 * and the width it saves at its right end, which is one slide across however
 * wide the deck is. Between them a card is drawn at the width asked for, no
 * wider than the deck (deckSections fittedCardWidth).
 */
export const DECK_SIZES = { min: 180, fill: 4000 } as const

/** The reflow editor's two sizes (Settings ui.reflowTextSize and ui.reflowThumbWidth): their sliders' ends, and where they start. */
export const REFLOW_SIZES = {
  textSize: { min: 12, max: 36, default: 16 },
  thumbWidth: { min: 120, max: 420, default: 200 }
} as const

export const defaultSettings = (over: Partial<Settings> = {}): Settings => ({
  version: 9,
  appLanguage: 'system',
  libraryLanguage: '',
  account: {
    deviceName: 'This computer',
    deviceId: makeId(),
    checkIn: true,
    errorReports: false
  },
  transcription: {
    mode: 'local',
    cloudProvider: CLOUD_TRANSCRIPTION_LIVE ? 'autosermon' : 'openai',
    localModel: 'nvidia-nemotron-parakeet',
    modelSpeed: {},
    localBinary: '',
    remoteUrl: '',
    language: '',
    askLanguage: false,
    microphoneId: 'default',
    noiseReduction: false,
    keepHistory: true,
    historyDays: 90,
    /*
     * One, because a beam buys nothing on a window this short.
     *
     * Five was chosen when the engine was shown twenty or thirty seconds at a
     * time. It is now shown seven, which is about twenty-five tokens, and
     * there is little for a beam to explore in that. Scored against Gemini
     * over two sung and two spoken minutes of a real service, mean word error
     * came to 34.1% at beam 1, 38.4% at 2, 43.9% at 3 and 39.2% at 5 — not a
     * trend, which is itself the finding: the spread between beams is noise
     * and none of them is better than the cheapest.
     *
     * And the cheapest is materially cheaper: 0.10 times real time against
     * 0.12 at five, on top of the model being four times faster than the one
     * this was measured with before.
     */
    beamSize: 1
  },
  bible: {
    defaultTranslation: 'KJV',
    language: 'en',
    starred: ['KJV'],
    /*
     * A fresh install opens at the start of the book, not at somebody's
     * favourite verse. This used to be hard-coded to John 3 in the store and
     * never written down, so every launch — on a machine that had been used
     * for months — reopened on the same chapter nobody had asked for.
     */
    lastChapter: 'Genesis 1',
    searchMode: 'offline',
    updateHistory: true,
    threshold: 80,
    paraphrase: {
      enabled: true,
      /*
       * Measured, not chosen. At 60 a forty-minute exposition of Psalm 119
       * raised twenty-four passages, eighteen of them nowhere near the one
       * being preached — Job 22, Ezekiel 38, two from 2 Samuel. The count
       * falls off a cliff between 70 and 75 while the passages actually under
       * discussion survive: at 75 the same sermon raised six, four of them in
       * Psalm 119. Above 80 the real ones start going too.
       *
       * It matters more than a tidier panel: with Auto live on, a paraphrase
       * at this confidence goes straight to the congregation.
       */
      threshold: 75
    },
    aiNotes: {
      enabled: false,
      /*
       * A note is written, not cut out.
       *
       * This used to ask for "concise, quotable notes" and to "prefer the
       * speaker's own wording", which is an instruction to lift a run of words
       * out of the transcript — and the transcript arrives mid-sentence with
       * the recogniser's mistakes in it. What reached the congregation was
       * fragments: "A legacy of souls won through the course of the work we
       * do." Asked over twelve recorded services, that wording lifted 30 of 42
       * notes verbatim; asking for a sentence lifted 4 of 42.
       */
      guidance:
        'Capture the teaching as it unfolds. One idea per note, written as a complete sentence in plain English. Skip filler, greetings and repetition.'
    },
    general: {
      followNamedVersion: true,
      followReading: true,
      /*
       * High on purpose. Below this a paraphrase still reaches the panel for
       * the operator to look at; above it, the app is sure enough to put it in
       * front of the congregation on its own.
       */
      autoLiveThreshold: 85,
      /*
       * The verses as they are read. The slides a session is linked to go up
       * without a word here. The AI notes (points, applications, quotes,
       * summaries) are offered and off until a church turns them on: what the
       * app writes by itself goes up only when it has been asked to (7 Oct).
       */
      autoLiveKinds: ['verse'],
      /*
       * A session follows what it names and nothing else (18 Oct). A settings
       * file from before this has no value, and reads as off too.
       */
      followOutsideSession: false,
      /*
       * As the shipped Full screen scripture layout had them, which most
       * screens showed verses in until verses were set in themes (1.0.14).
       */
      verseNumbers: 'superscript',
      showTranslation: true
    }
  },
  display: {
    displayId: null,
    web: { enabled: false, outputId: null },
    /*
     * Two minutes: long enough that a verse is still up while it is being
     * expounded, short enough that it is not still up during the next thing.
     */
    autoClearSeconds: 120,
    outputOnLaunch: true,
    // Videos larger than 1080p play from a 1080p copy: a 4K file on two screens stalls the graphics card.
    videoPlayback: 'auto',
    scriptureLayoutId: 'layout-scripture',
    notesLayoutId: 'layout-notes',
    // Created on first use from whatever the display settings point at, so a
    // fresh install still goes live in one click.
    outputs: [],
    // The first look is made from the screens as they are, the first time the program runs.
    looks: [],
    liveLookId: null,
    // Silent until the operator turns a clip's sound on; then every clip after it has sound too.
    mediaSound: { muted: true, volume: 1 },
    stageMessage: { text: '' }
  },
  inputs: { video: [], audio: [] },
  songs: {
    hotkeysEnabled: true,
    groups: SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== 'Off' }))
  },
  props: { transition: { ...DEFAULT_OVERLAY_TRANSITION } },
  messages: { transition: { ...DEFAULT_OVERLAY_TRANSITION } },
  voice: {
    /*
     * Suggest, until a church has watched it.
     *
     * The rules were written against fifteen recorded services and measured
     * on all of them, but no recording says what the operator did about any
     * request — so the app writes what it would have done and leaves the
     * screens alone until somebody turns it up.
     */
    requests: { mode: 'suggest' }
  },
  recovery: { retentionDays: 60 },
  integrations: { proPresenter: false, proPresenterFolder: '' },
  recorder: {
    where: 'app',
    outputFolder: '',
    videoBitrate: 6_000_000,
    audioOnlyEnabled: false
  },
  stream: defaultStreamSettings(),
  network: {
    port: 9876,
    autoStart: false,
    remoteMedia: { enabled: false, pin: '' },
    remote: { pin: '' },
    syncMode: 'off',
    syncPeers: [],
    api: { enabled: false, token: '' }
  },
  features: { slides: true, timer: true, bible: true, live: true },
  midi: { inputId: '', bindings: [] },
  hotkeys: DEFAULT_HOTKEYS,
  ai: {
    // No provider until the church connects one of its own: Cloud is not live.
    defaultProvider: '',
    providers: {
      cloud: { hasKey: false },
      openai: { hasKey: false, defaultModel: 'gpt-4o-mini' },
      anthropic: { hasKey: false, defaultModel: 'claude-sonnet-5' },
      gemini: { hasKey: false, defaultModel: 'gemini-flash-latest' },
      groq: { hasKey: false, defaultModel: 'llama-3.3-70b-versatile' },
      ollama: { hasKey: false, baseUrl: 'http://127.0.0.1:11434', defaultModel: 'llama3.1' }
    },
    assistantEnabled: true
  },
  panels: {},
  ui: {
    theme: 'dark',
    thumbWidth: 200,
    view: 'grid',
    onboardingDone: false,
    tourDone: false,
    defaultThemeId: null,
    reflowTextSize: REFLOW_SIZES.textSize.default,
    reflowThumbWidth: REFLOW_SIZES.thumbWidth.default,
    programWatching: 'all',
    lastOpen: { playlistId: null, itemId: null, entry: null, screen: 'verses' },
    addTo: { folderId: null, songFolderId: null, playlistId: null, openPlaylistId: null },
    quickImport: { templates: {}, dest: null, kind: null },
    powerPointImport: null
  },
  ...over
})
