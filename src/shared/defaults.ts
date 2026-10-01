/**
 * Canonical defaults and factory helpers.
 *
 * Both processes construct domain objects from here so a slide created by the
 * AI service in main is byte-identical in shape to one created by the editor.
 */
import type {
  Background,
  DisplayLayout,
  Rect,
  Schedule,
  Session,
  Settings,
  Slide,
  TextStyle,
  TextTemplate,
  Theme
} from './types'
import { segmentKind } from './types'
import { CLOUD_TRANSCRIPTION_LIVE } from './cloud'

export const CANVAS = { width: 1920, height: 1080 } as const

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
  highlightColor: '#8b9cf5',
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
 */
export const textSlide = (text: string, over: Partial<Slide> = {}): Slide => ({
  id: makeId(),
  kind: 'text',
  background: noFill(),
  transition: { kind: 'fade', duration: 220 },
  layers: [
    {
      id: makeId(),
      kind: 'text',
      name: text.split('\n')[0]?.slice(0, 40) || 'Text',
      rect: { x: 96, y: 108, w: CANVAS.width - 192, h: CANVAS.height - 216 },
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
  title: 'Countdown',
  background: gradientBg('linear-gradient(135deg,#0f2440 0%,#4a2a1e 45%,#8a5a2e 60%,#141a33 100%)'),
  transition: { kind: 'fade', duration: 220 },
  layers: [
    {
      id: makeId(),
      kind: 'timer',
      name: 'Timer',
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

export const builtInThemes = (): Theme[] => {
  const now = Date.now()
  const mk = (name: string, bg: Background, sample: string, style: Partial<TextStyle> = {}): Theme => ({
    id: `theme-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    system: true,
    active: true,
    background: bg,
    textStyle: defaultTextStyle(style),
    layers: [],
    sampleText: sample,
    createdAt: now,
    updatedAt: now
  })
  const screen = (
    name: string,
    bg: Background,
    rect: Rect,
    sample: string,
    style: Partial<TextStyle> = {}
  ): Theme => ({ ...mk(name, bg, sample, style), textRect: rect })

  return [
    mk('Gradient Colors', gradientBg(PRESET_BACKGROUNDS[1]), 'This is a line of text'),
    mk('Colors', solidBg('#f59e0b'), 'Jesus Is Risen', { color: '#1a1a1a' }),
    mk('Starter pack', solidBg('#111111'), 'This is line one'),
    mk('Midnight', gradientBg(PRESET_BACKGROUNDS[0]), 'Peace be with you'),
    mk('Forest', gradientBg(PRESET_BACKGROUNDS[2]), 'Be still and know'),

    /*
     * The four screens a church actually has.
     *
     * One moment of the service reaches all four and belongs in a different
     * place on each, which is why these differ mostly in where the words go.
     */

    /*
     * Stage: read by whoever is leading, from the platform, at an angle.
     * Full frame and the largest type of the four, because it is the screen
     * furthest from the person who most needs to read it.
     */
    screen(
      'Stage',
      noFill(),
      { x: 80, y: 90, w: CANVAS.width - 160, h: CANVAS.height - 260 },
      'Sing hallelujah oh my soul will sing',
      { fontWeight: 700, lineHeight: 1.15 }
    ),

    /*
     * Back screen: the same look, facing the other way.
     *
     * Its own theme rather than a shared one, because these are two screens in
     * two places and a church will eventually want the back one dimmer or
     * larger. Until it does, they match.
     */
    screen(
      'Back screen',
      noFill(),
      { x: 80, y: 90, w: CANVAS.width - 160, h: CANVAS.height - 260 },
      'Sing hallelujah oh my soul will sing',
      { fontWeight: 700, lineHeight: 1.15 }
    ),

    /*
     * Livestream: a green field with a lower third on it.
     *
     * The background is the broadcast chroma green rather than pure #00FF00,
     * which cameras oversaturate and keyers then tear holes in. Nothing but
     * the lower third may be drawn, because everything else on this screen is
     * about to be replaced by the camera feed — and the bar behind the words
     * is the text box's own background rather than a layer, since a theme's
     * layers are stamped above the slide and a bar there would cover the words
     * it exists to sit behind.
     */
    screen(
      'Livestream',
      solidBg('#00b140'),
      { x: 120, y: 726, w: CANVAS.width - 240, h: 250 },
      'Sing hallelujah oh my soul will sing',
      {
        align: 'left',
        verticalAlign: 'middle',
        fontSize: 60,
        autofit: 'shrink',
        padding: 36,
        boxBackground: 'rgba(8,12,20,.82)',
        /*
         * The bar is translucent; the words are not.
         *
         * Box opacity fades the whole box, glyphs included, so at 72% the
         * green field shows straight through the lyrics and the lower third
         * comes out mint. The transparency belongs in the bar's own colour,
         * where it softens the background without touching what is written on
         * it — which on a keyed stream is the only part that survives.
         */
        boxOpacity: 100,
        shadow: { x: 0, y: 2, blur: 18, color: 'rgba(0,0,0,.9)' }
      }
    ),

    /*
     * Audience: the upper half.
     *
     * A congregation stands, and the bottom of a screen at the front of a room
     * is behind the heads in front of you. Keeping the words above the
     * midline is the difference between a screen everybody can read and one
     * only the front row can.
     */
    screen(
      'Audience',
      noFill(),
      { x: 100, y: 70, w: CANVAS.width - 200, h: Math.round(CANVAS.height / 2) - 90 },
      'Sing hallelujah oh my soul will sing',
      { fontWeight: 700, verticalAlign: 'middle' }
    )
  ]
}

/* --------------------------------------------------------- templates */

export const builtInTemplates = (): TextTemplate[] => {
  const now = Date.now()
  const mk = (
    name: string,
    initials: string,
    color: string,
    over: Partial<TextTemplate> = {}
  ): TextTemplate => ({
    id: `tpl-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    initials,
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
    mk('Announcement', 'An', '#4f46e5'),
    mk('Sermon Notes', 'Se', '#059669', { processing: 'ai' }),
    mk('Prayer Points', 'Pr', '#2563eb', { simpleSplit: 'line' }),
    mk('Reading Slides', 'Re', '#d97706', { simpleSplit: 'sentence' }),
    mk('Lyrics Import', 'Ly', '#0891b2', { processing: 'regex' })
  ]
}

/* ----------------------------------------------------------- layouts */

export const defaultLayouts = (): DisplayLayout[] => {
  const scriptureStyle = defaultTextStyle({ fontSize: null, autofit: 'shrink' })
  const refStyle = defaultTextStyle({ color: '#f0a24b', fontSize: null, autofit: 'shrink' })
  return [
    {
      id: 'layout-scripture',
      name: 'Scripture',
      target: 'scripture',
      preset: 'full',
      background: noFill(),
      regions: [
        { kind: 'scripture', rect: { x: 6, y: 30, w: 88, h: 40 }, style: scriptureStyle, visible: true },
        { kind: 'reference', rect: { x: 6, y: 72, w: 88, h: 11 }, style: refStyle, visible: true }
      ],
      showTranslationName: true,
      showVerseNumber: true,
      verseNumberStyle: 'superscript',
      fadeOnChange: true,
      showNoteType: false
    },
    {
      id: 'layout-notes',
      name: 'AI notes',
      target: 'notes',
      preset: 'lower',
      background: noFill(),
      regions: [
        {
          kind: 'note',
          rect: { x: 6, y: 72, w: 88, h: 18 },
          style: defaultTextStyle({ fontSize: null, autofit: 'shrink', boxBackground: 'rgba(2,6,23,.72)' }),
          visible: true
        }
      ],
      showTranslationName: false,
      showVerseNumber: false,
      verseNumberStyle: 'hidden',
      fadeOnChange: true,
      showNoteType: false
    },

    /*
     * One layout per screen per content family.
     *
     * Scripture and notes do not go through a theme — they are laid out by
     * regions rather than drawn as a slide — so each of the four screens needs
     * its own pair, placed to match the theme of the same name. Without them
     * a verse would land in the middle of the livestream's green field and be
     * keyed away with it.
     */
    ...screenLayouts()
  ]
}

/** The scripture and notes layouts belonging to the four built-in screens. */
const screenLayouts = (): DisplayLayout[] => {
  const body = (over: Partial<TextStyle> = {}): TextStyle =>
    defaultTextStyle({ fontSize: null, autofit: 'shrink', ...over })
  const ref = (over: Partial<TextStyle> = {}): TextStyle =>
    defaultTextStyle({ color: '#f0a24b', fontSize: null, autofit: 'shrink', ...over })

  const pair = (
    key: string,
    name: string,
    scripture: Rect,
    reference: Rect,
    note: Rect,
    style: Partial<TextStyle> = {},
    background: Background = noFill()
  ): DisplayLayout[] => [
    {
      id: `layout-${key}-scripture`,
      name: `${name} scripture`,
      target: 'scripture',
      preset: 'custom',
      background,
      regions: [
        { kind: 'scripture', rect: scripture, style: body(style), visible: true },
        { kind: 'reference', rect: reference, style: ref(style), visible: true }
      ],
      showTranslationName: true,
      showVerseNumber: true,
      verseNumberStyle: 'superscript',
      fadeOnChange: true,
      showNoteType: false
    },
    {
      id: `layout-${key}-notes`,
      name: `${name} notes`,
      target: 'notes',
      preset: 'custom',
      background,
      regions: [{ kind: 'note', rect: note, style: body(style), visible: true }],
      showTranslationName: false,
      showVerseNumber: false,
      verseNumberStyle: 'hidden',
      fadeOnChange: true,
      showNoteType: false
    }
  ]

  return [
    // Stage and back screen: the whole frame, as their themes do.
    ...pair(
      'stage',
      'Stage',
      { x: 6, y: 16, w: 88, h: 56 },
      { x: 6, y: 76, w: 88, h: 10 },
      { x: 6, y: 30, w: 88, h: 40 }
    ),
    ...pair(
      'back',
      'Back screen',
      { x: 6, y: 16, w: 88, h: 56 },
      { x: 6, y: 76, w: 88, h: 10 },
      { x: 6, y: 30, w: 88, h: 40 }
    ),
    /*
     * Livestream: the lower third, and nothing above it.
     *
     * The background stays the same chroma green the theme uses. A verse
     * painted over the whole frame would key out along with it, so the words
     * sit in a bar of their own and the rest of the picture is left for the
     * camera.
     */
    ...pair(
      'livestream',
      'Livestream',
      { x: 6, y: 67, w: 88, h: 20 },
      { x: 6, y: 87, w: 88, h: 7 },
      { x: 6, y: 72, w: 88, h: 16 },
      { align: 'left', padding: 24, boxBackground: 'rgba(8,12,20,.82)' },
      // Keyed out downstream: the one screen whose themes keep their fill.
      solidBg('#00b140')
    ),
    // Audience: above the midline, where the back of the room can see it.
    ...pair(
      'audience',
      'Audience',
      { x: 6, y: 8, w: 88, h: 30 },
      { x: 6, y: 39, w: 88, h: 8 },
      { x: 6, y: 10, w: 88, h: 30 }
    )
  ]
}

/**
 * The fills the built-ins that now ship with none were shipped with, by id,
 * and the version of their collection's file that cleared them.
 *
 * Every scripture and AI notes theme but the livestream's, and the Stage, Back
 * screen and Audience slide themes, ship with no fill since 30 Sep 2026, so a
 * background from the media dock shows behind them. A library written before
 * then still holds these; it clears one only while it is exactly this
 * (library.ts), so a church that chose its own keeps it. The notes themes came
 * a version after the scripture ones, so a library already past the first is
 * not asked again about those.
 */
export const SHIPPED_FILLS: Readonly<Record<string, { fill: Background; clearedIn: number }>> = {
  'theme-stage': { fill: solidBg('#000000'), clearedIn: 2 },
  'theme-back-screen': { fill: solidBg('#000000'), clearedIn: 2 },
  'theme-audience': { fill: gradientBg(PRESET_BACKGROUNDS[0]), clearedIn: 2 },
  'layout-scripture': { fill: gradientBg(PRESET_BACKGROUNDS[4]), clearedIn: 2 },
  'layout-stage-scripture': { fill: solidBg('#000000'), clearedIn: 2 },
  'layout-back-scripture': { fill: solidBg('#000000'), clearedIn: 2 },
  'layout-audience-scripture': { fill: gradientBg(PRESET_BACKGROUNDS[4]), clearedIn: 2 },
  'layout-notes': { fill: solidBg('#000000'), clearedIn: 3 },
  'layout-stage-notes': { fill: solidBg('#000000'), clearedIn: 3 },
  'layout-back-notes': { fill: solidBg('#000000'), clearedIn: 3 },
  'layout-audience-notes': { fill: gradientBg(PRESET_BACKGROUNDS[4]), clearedIn: 3 }
}

/* ---------------------------------------------------------- schedule */

export const sampleSchedule = (): Schedule => {
  const now = Date.now()
  const mk = (name: string, start: string, mins: number, minister = ''): Session => ({
    id: makeId(),
    name,
    start,
    duration: mins * 60,
    minister,
    triggerItemId: null,
    triggerSlideIndex: null,
    triggered: false,
    kind: segmentKind(name)
  })
  return {
    id: 'schedule-default',
    name: 'Sunday morning',
    sessions: [
      mk('Opening Prayer', '10:30', 2),
      mk('Worship & Praise', '10:32', 13, 'Worship team'),
      mk('Call to Worship (Psalm 3)', '10:45', 3),
      mk('Announcements', '10:48', 5),
      mk('Sermon', '10:53', 35, 'Pastor'),
      mk('Closing', '11:28', 5)
    ],
    createdAt: now,
    updatedAt: now
  }
}

/* ----------------------------------------------------- sample sermon */

/** The sample sermon's name; the sample schedule's Sermon item is pointed at it. */
export const SAMPLE_SERMON = 'Sample Sermon'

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
    title: 'The Lord Is My Shepherd',
    text: 'The Lord Is My Shepherd\nPsalm 23',
    notes:
      'Please turn with me in your Bibles to Psalm 23. This morning we are looking at one of the best known ' +
      'passages in all of Scripture, a psalm many of us learned as children: the Lord is my shepherd.'
  },
  {
    title: 'Psalm 23:1-3',
    text:
      'The LORD is my shepherd; I shall not want.\n' +
      'He maketh me to lie down in green pastures:\nhe leadeth me beside the still waters.\n' +
      'He restoreth my soul.\n\nPsalm 23:1-3 (KJV)',
    notes:
      'Let us read Psalm 23:1-3 together. The Lord is my shepherd; I shall not want. He maketh me to lie down ' +
      'in green pastures: he leadeth me beside the still waters. He restoreth my soul.'
  },
  {
    title: '1. He provides',
    text: '1. He provides\nI shall not want',
    notes:
      'Number one: the shepherd provides. David says I shall not want. A shepherd knows where the grass is and ' +
      'where the water is, and he leads his sheep to it. Whatever you are lacking this week, your shepherd ' +
      'already knows what you need.'
  },
  {
    title: '2. He restores',
    text: '2. He restores\nHe restoreth my soul',
    notes:
      'Number two: the shepherd restores. Some of us walked in this morning tired and worn down. A good ' +
      'shepherd does not drive tired sheep harder. He makes them lie down in green pastures and gives them ' +
      'rest, and then he restores their soul.'
  },
  {
    title: '3. He walks with us',
    text: '3. He walks with us\nThou art with me',
    notes:
      'Number three: the shepherd walks with us. Yea, though I walk through the valley of the shadow of death, ' +
      'I will fear no evil, for thou art with me. Notice that the valley does not disappear. What changes is ' +
      'who is walking through it with you.'
  },
  {
    title: 'Closing',
    text:
      'Surely goodness and mercy shall follow me\nall the days of my life:\n' +
      'and I will dwell in the house of the LORD for ever.\n\nPsalm 23:6 (KJV)',
    notes:
      'As we close, hold on to Psalm 23:6. Surely goodness and mercy shall follow me all the days of my life, ' +
      'and I will dwell in the house of the Lord for ever. Would you stand with me as we pray.'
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
  clearOutput: { key: 'Shift+X', enabled: true },
  /*
   * One key per layer, beside the one that clears both.
   *
   * C for the content layer and M for the media layer, so an operator can
   * take the verse down without losing the background they set up before the
   * service — which is the whole point of having two layers.
   */
  clearSlideLayer: { key: 'Shift+C', enabled: true },
  clearMediaLayer: { key: 'Shift+M', enabled: true },
  // P for the props layer, the third of the three.
  clearPropsLayer: { key: 'Shift+P', enabled: true },
  // E for mEssages: M is already the media layer's.
  clearMessagesLayer: { key: 'Shift+E', enabled: true },
  stageGoNext: { key: 'Shift+N', enabled: true },
  toggleStageTimer: { key: 'Shift+S', enabled: true },
  quickTimer: { key: 'Shift+Space', enabled: true },
  quickImport: { key: 'Shift+I', enabled: true },
  slideSearch: { key: 'Mod+K', enabled: true },
  openAssistant: { key: 'Shift+A', enabled: true },
  nextSlide: { key: 'Space', enabled: true },
  prevSlide: { key: 'Backspace', enabled: true },
  blackout: { key: 'Shift+B', enabled: true },
  openSettings: { key: 'Mod+,', enabled: true }
}

export const defaultSettings = (over: Partial<Settings> = {}): Settings => ({
  version: 4,
  account: {
    deviceName: 'This computer',
    deviceId: makeId()
  },
  transcription: {
    mode: 'local',
    cloudProvider: CLOUD_TRANSCRIPTION_LIVE ? 'autosermon' : 'openai',
    localModel: 'nvidia-nemotron-parakeet',
    modelSpeed: {},
    localBinary: '',
    remoteUrl: '',
    language: 'en',
    microphoneId: 'default',
    noiseReduction: false,
    sampleRate: 48000,
    keepHistory: true,
    historyDays: 90,
    silenceTimeout: 8,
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
      // Online by default: the local index is lexical and cannot recognise a
      // real paraphrase. With no provider configured this degrades to the
      // local match rather than failing.
      mode: 'online',
      model: 'fast',
      strict: true,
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
      threshold: 75,
      minChunkWords: 6,
      maxChunkWords: 0,
      priorChunks: 3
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
      followNewDetections: false,
      addDetectedToHistory: true,
      addDetectedToChatOnGoLive: true,
      followLiveInBibleTab: true,
      openBibleOnGoLive: true,
      goLiveOnEnter: true,
      hoverPreview: true,
      directColor: '#22c55e',
      paraphraseColor: '#f97316',
      /*
       * High on purpose. Below this a paraphrase still reaches the panel for
       * the operator to look at; above it, the app is sure enough to put it in
       * front of the congregation on its own.
       */
      autoLiveThreshold: 85,
      /*
       * Everything short enough to read off a screen at a glance. "summary" is
       * a recap of several minutes and belongs in the panel, not in front of a
       * congregation, so it is offered but not on.
       */
      autoLiveKinds: ['verse', 'point', 'application', 'quote']
    }
  },
  display: {
    displayId: null,
    web: { enabled: false, port: 9876, outputId: null },
    timer: { show: false, fontSize: 150 },
    /*
     * Two minutes: long enough that a verse is still up while it is being
     * expounded, short enough that it is not still up during the next thing.
     */
    autoClearSeconds: 120,
    scriptureLayoutId: 'layout-scripture',
    notesLayoutId: 'layout-notes',
    // Created on first use from whatever the display settings point at, so a
    // fresh install still goes live in one click.
    outputs: []
  },
  songs: {
    hotkeysEnabled: true,
    onlyWhenLyricDeck: true,
    groups: SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== 'Off' }))
  },
  // ProPresenter's default prop transition.
  props: { fadeMs: 600 },
  voice: {
    /*
     * Suggest, until a church has watched it.
     *
     * The rules were written against fifteen recorded services and measured
     * on all of them, but no recording says what the operator did about any
     * request — so the app writes what it would have done and leaves the
     * screens alone until somebody turns it up. Take-down and following a
     * bare "verse 7" stay off even then; both are measured as unsafe or
     * unevidenced, and both are listed in Settings with the reason.
     */
    requests: {
      mode: 'suggest',
      scripture: true,
      deck: true,
      translation: true,
      holdTimer: true,
      takeDown: false,
      followReader: false,
      song: 'suggest',
      deskWords: ['media', 'technical', 'graphics'],
      holdRenewals: 3
    }
  },
  recovery: { retentionDays: 60 },
  integrations: { proPresenter: false, proPresenterFolder: '' },
  recorder: {
    cameraId: 'default',
    videoAudioId: 'default',
    audioId: 'default',
    outputFolder: '',
    naming: 'session-timestamp',
    videoBitrate: 6_000_000,
    audioOnlyEnabled: false
  },
  network: {
    port: 9876,
    autoStart: false,
    remoteMedia: { enabled: false, pin: '' },
    remote: { pin: '' },
    syncMode: 'off',
    syncPeers: [],
    api: { enabled: false, token: '' }
  },
  features: { slides: true, timer: true, bible: true, recorder: true },
  midi: { deviceId: '', channel: 1, note: 60, velocity: 127, inputId: '', bindings: [] },
  hotkeys: DEFAULT_HOTKEYS,
  ai: {
    // No provider until the church connects one of its own: Cloud is not live.
    defaultProvider: '',
    defaultModel: '',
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
  version_channel: 'main',
  panels: {},
  ui: { theme: 'dark', thumbWidth: 200, view: 'grid', onboardingDone: false, tourDone: false, defaultThemeId: null },
  ...over
})
