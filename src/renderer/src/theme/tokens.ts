/**
 * Design tokens, lifted verbatim from the AutoSermon design canvas.
 *
 * The palette is the Vercel/Geist dark scale: pure black ground, near-white
 * foreground, and a small set of neutral hairlines. Nothing in the app should
 * hard-code a hex that is not in this file.
 */

export const color = {
  /** Page ground. */
  bg: '#000000',
  /** Raised surfaces: cards, menus, inputs, popovers. */
  surface: '#0a0a0a',
  /** Canvas / editor ground, one step below surface. */
  sunken: '#050505',
  /** Hover fill for rows and ghost buttons. */
  hover: '#1a1a1a',
  /** Selected row fill in nav lists. */
  selected: '#111111',
  /** The faintest hover, for rows in long lists (toggle rows, detected verses). */
  hoverSubtle: '#0f0f0f',

  /** Panel and section borders. */
  border: '#1f1f1f',
  /** Control borders (buttons, inputs, cards). */
  borderStrong: '#262626',
  /** Hairline between rows inside a card. */
  borderSubtle: '#141414',
  /** Border on hover. */
  borderHover: '#3a3a3a',
  /** Focused input border. */
  borderFocus: '#555555',
  /** An outline that has to show on its own: a radio, a screen's icon, a row under the pointer. */
  borderMid: '#333333',

  /** Primary text. */
  fg: '#ededed',
  /** Secondary text. */
  fgMuted: '#a1a1a1',
  /** Tertiary text, labels, placeholders. */
  fgSubtle: '#666666',
  /** Quaternary — disabled, dividers in text. */
  fgFaint: '#555555',
  /** Lowest — inactive icons. */
  fgGhost: '#444444',
  /** A step past fg: a link under the pointer. */
  fgStrong: '#ffffff',
  /** The header's screens that are not open. */
  navFg: '#888888',

  /** Inverted surface for primary buttons. */
  inverted: '#ededed',
  invertedHover: '#cccccc',
  invertedFg: '#000000',

  /* semantic */
  danger: '#e5484d',
  success: '#46a758',
  warning: '#f0a24b',
  info: '#8b9cf5',
  accent: '#7c3aed',

  /** The account button's disc. */
  avatar: 'linear-gradient(135deg, #333, #111)',
  /** Behind a dialog: the window dimmed. */
  scrim: 'rgba(0,0,0,.6)',

  /** Direct scripture reference. */
  scriptureDirect: '#22c55e',
  /** Paraphrase reference. */
  scriptureParaphrase: '#f97316'
} as const

/**
 * The light theme's values, where they differ from `color` and `shadow`
 * (global.css, :root[data-theme='light']).
 *
 * Pulled darker than a mirror of the dark ramp: grey on white reads fainter
 * than the same step on black. fgSubtle and up are at least 4.5:1 on every
 * ground (hover and selected included), fgFaint at least 3:1, fgGhost 3:1 on
 * bg and surface. The status colours are the deeper shades of the same hues,
 * readable as text on white and under white text as fills.
 */
export const lightColor = {
  bg: '#ffffff',
  surface: '#fafafa',
  sunken: '#f5f5f5',
  hover: '#e8e8e8',
  selected: '#ededed',
  hoverSubtle: '#f2f2f2',
  border: '#e0e0e0',
  borderStrong: '#cccccc',
  borderSubtle: '#ebebeb',
  borderHover: '#a3a3a3',
  borderFocus: '#737373',
  borderMid: '#a3a3a3',
  fg: '#171717',
  fgMuted: '#525252',
  fgSubtle: '#666666',
  fgFaint: '#7a7a7a',
  fgGhost: '#8f8f8f',
  fgStrong: '#000000',
  navFg: '#5c5c5c',
  inverted: '#171717',
  invertedHover: '#404040',
  invertedFg: '#ffffff',
  danger: '#ce2c31',
  success: '#2a7e3b',
  warning: '#ad5700',
  info: '#4c5fd5',
  avatar: 'linear-gradient(135deg, #f2f2f2, #dcdcdc)',
  scrim: 'rgba(0,0,0,.4)'
} as const

/** Song section colours, from the design's GROUPS table. */
export const groupColor: Record<string, string> = {
  Verse: '#3b82f6',
  'Verse 1': '#3b82f6',
  'Verse 2': '#3b82f6',
  'Verse 3': '#3b82f6',
  'Verse 4': '#3b82f6',
  Chorus: '#e0407a',
  'Chorus 1': '#e0407a',
  'Chorus 2': '#e0407a',
  Bridge: '#8b5cf6',
  'Bridge 1': '#8b5cf6',
  'Pre-Chorus': '#d946ef',
  Tag: '#f97316',
  Intro: '#eab308',
  Ending: '#eab308',
  Outro: '#eab308',
  Interlude: '#22c55e',
  Vamp: '#22c55e',
  Turnaround: '#22c55e'
}

export const GROUPS: Array<[string, string]> = Object.entries(groupColor) as Array<[string, string]>

/** Default slide background presets. */
export const PRESETS = [
  'radial-gradient(ellipse at 30% 30%,#0b2a52,#020617 70%)',
  'radial-gradient(ellipse at 30% 30%,#4a1020,#0a0204 70%)',
  'radial-gradient(ellipse at 30% 30%,#0b3b2c,#02110c 70%)',
  'radial-gradient(ellipse at 30% 30%,#3d2a08,#0d0902 70%)',
  'radial-gradient(ellipse at 30% 30%,#2a2a2a,#050505 70%)'
] as const

export const font = {
  sans: "Geist, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  mono: "'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
} as const

/** Type ramp — every size in the design maps to one of these. */
export const text = {
  /** Uppercase section labels. */
  label: { size: 11, weight: 500, spacing: '.06em', transform: 'uppercase' as const },
  xs: { size: 11, weight: 400 },
  sm: { size: 12, weight: 400 },
  base: { size: 13, weight: 400 },
  md: { size: 14, weight: 600 },
  lg: { size: 15, weight: 600 },
  xl: { size: 16, weight: 600 },
  title: { size: 18, weight: 600 },
  page: { size: 20, weight: 600 }
} as const

export const radius = {
  sm: 4,
  md: 5,
  base: 6,
  lg: 8,
  xl: 10,
  modal: 12,
  pill: 99
} as const

export const size = {
  header: 48,
  screenHeader: 52,
  toolbar: 44,
  sectionHeader: 56,
  row: 48,
  control: 30,
  controlSm: 28,
  controlXs: 26,
  controlXxs: 22,
  input: 34,
  inputLg: 36
} as const

export const shadow = {
  menu: '0 12px 40px rgba(0,0,0,.6)',
  modal: '0 24px 80px rgba(0,0,0,.7)',
  drawer: '-20px 0 60px rgba(0,0,0,.5)',
  canvas: '0 30px 80px rgba(0,0,0,.6)'
} as const

/** The light theme's: black at the dark theme's strength muddies a white window. */
export const lightShadow = {
  menu: '0 8px 28px rgba(0,0,0,.12), 0 1px 3px rgba(0,0,0,.06)',
  modal: '0 24px 64px rgba(0,0,0,.18), 0 2px 8px rgba(0,0,0,.06)',
  drawer: '-16px 0 48px rgba(0,0,0,.12)',
  canvas: '0 18px 50px rgba(0,0,0,.16)'
} as const

export const z = {
  base: 0,
  sticky: 20,
  popover: 60,
  overlay: 70,
  modal: 80,
  modalTop: 85,
  contextMenu: 90,
  toast: 100
} as const

export const motion = {
  fast: '.12s',
  base: '.15s',
  slow: '.25s',
  slide: '.3s'
} as const

/** Toggle-switch geometry used everywhere in the design. */
export const toggle = {
  width: 28,
  height: 16,
  knob: 10,
  knobOn: 14,
  knobOff: 2
} as const
