/**
 * Test fixture: livestream looks made from a made-up brand (a lyrics bar, a
 * verse full screen that moves beside a camera, a key point, and a name tag,
 * welcome, giving card with a QR code, logo and title), for the specs and
 * unit tests that need real themes and props with motion in and out.
 *
 * Not part of the app: a church makes its own looks in the theme editor.
 */
import type {
  Layer,
  LayerMotion,
  MotionStep,
  Prop,
  QrLayer,
  Rect,
  ShapeLayer,
  Slide,
  TextLayer,
  TextStyle,
  Theme,
  ThemeTextSlot,
  VideoInputLayer
} from '../../src/shared/types'
import { defaultTextStyle } from '../../src/shared/defaults'

/** A made-up church's colours, fonts and details. */
export interface Brand {
  name: string
  primary: string
  accent: string
  text: string
  headingFont: string
  bodyFont: string
  logoAssetId: string | null
  givingTitle: string
  givingText: string
  givingLink: string
}

export const dummyBrand = (over: Partial<Brand> = {}): Brand => ({
  name: 'Your church',
  primary: '#14213d',
  accent: '#fca311',
  text: '#ffffff',
  headingFont: 'Anton',
  bodyFont: 'Inter',
  logoAssetId: null,
  givingTitle: 'Give',
  givingText: 'Bank name\nAccount 000 000 0000\nyourchurch.org/give',
  givingLink: 'https://yourchurch.org/give',
  ...over
})

/** The looks' ids: the same every time they are made, so a second making changes the first. */
export const BROADCAST = {
  lyrics: 'broadcast-lyrics',
  verse: 'broadcast-verse',
  beside: 'broadcast-verse-beside',
  point: 'broadcast-point',
  name: 'broadcast-name',
  welcome: 'broadcast-welcome',
  giving: 'broadcast-giving',
  logo: 'broadcast-logo',
  title: 'broadcast-title'
} as const

/** How long a verse stays full screen before it moves beside the camera. */
export const VERSE_FULL_S = 8


/* ------------------------------------------------------------- colour */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

const rgbOf = (hex: string): [number, number, number] | null => {
  if (!HEX.test(hex.trim())) return null
  let h = hex.trim().slice(1)
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

/** A colour seen through: the brand's hex at this opacity; any other colour as it is. */
export const alpha = (color: string, a: number): string => {
  const rgb = rgbOf(color)
  return rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.round(a * 100) / 100})` : color
}

/** The colour darker (toward black by `by`, 0–1): the far end of a panel's gradient. */
export const darker = (color: string, by: number): string => {
  const rgb = rgbOf(color)
  if (!rgb) return color
  const f = 1 - Math.min(1, Math.max(0, by))
  return `#${rgb.map((c) => Math.round(c * f).toString(16).padStart(2, '0')).join('')}`
}

/* ------------------------------------------------------------- motion */

const step = (effect: MotionStep['effect'], duration: number, delay = 0, extra: Partial<MotionStep> = {}): MotionStep => ({
  effect,
  delay,
  duration,
  ease: 'smooth',
  ...extra
})
const moves = (enter: MotionStep, exit: MotionStep): LayerMotion => ({ in: [enter], out: [exit] })

/* ------------------------------------------------------------- layers */

const at = (id: string, name: string, rect: Rect) => ({ id, name, rect, rotation: 0, opacity: 1, visible: true, locked: false })

const shape = (id: string, name: string, rect: Rect, fill: string, motion: LayerMotion, radius = 0): ShapeLayer => ({
  ...at(id, name, rect),
  kind: 'shape',
  shape: radius > 0 ? 'rounded' : 'rectangle',
  fill,
  stroke: null,
  radius,
  motion
})

const words = (id: string, name: string, rect: Rect, text: string, style: Partial<TextStyle>, motion: LayerMotion): TextLayer => ({
  ...at(id, name, rect),
  kind: 'text',
  text,
  style: defaultTextStyle({ padding: 0, ...style }),
  highlights: [],
  linkedKey: null,
  motion
})

const slideOf = (id: string, layers: Layer[]): Slide => ({
  id: `${id}-slide`,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'none', duration: 0 },
  layers
})

const slot = (id: string, name: string, rect: Rect, style: Partial<TextStyle>, sampleText: string, motion: LayerMotion): ThemeTextSlot => ({
  id,
  name,
  rect,
  style: defaultTextStyle({ padding: 0, autofit: 'shrink', ...style }),
  sampleText,
  motion
})

/* -------------------------------------------------------------- looks */

/**
 * The broadcast looks in this brand.
 *
 * `cameraInputId` is the camera the verse-beside-the-camera look shows (the
 * first in Settings › Inputs); without one its box waits for one to be picked.
 */
export function broadcastLooks(brand: Brand, cameraInputId: string | null, now = Date.now()): { themes: Theme[]; props: Prop[] } {
  const { primary, accent, text: ink, headingFont, bodyFont } = brand
  const panel = `linear-gradient(135deg, ${primary} 0%, ${darker(primary, 0.45)} 100%)`
  const heading: Partial<TextStyle> = { fontFamily: headingFont, fontWeight: headingFont === 'Anton' ? 400 : 800, textTransform: 'uppercase', color: ink }
  const body: Partial<TextStyle> = { fontFamily: bodyFont, color: ink }
  const stamp = { createdAt: now, updatedAt: now }
  const theme = (id: string, name: string, over: Partial<Theme>): Theme => ({
    id,
    name,
    system: false,
    active: true,
    background: { type: 'none', value: '' },
    textStyle: defaultTextStyle(body),
    textRect: null,
    layers: [],
    sampleText: 'Words',
    ...stamp,
    ...over
  })

  /*
   * Lyrics: a bar across the bottom that wipes in once and stays, and each
   * line rising into it. The bar is the theme's, so it carries on from line
   * to line; the words are the slide's, so each line plays its entrance.
   */
  const lyrics = theme(BROADCAST.lyrics, 'Broadcast lyrics', {
    textStyle: defaultTextStyle({ ...body, fontSize: 58, fontWeight: 700, lineHeight: 1.15, autofit: 'shrink', padding: 0 }),
    textRect: { x: 160, y: 846, w: 1600, h: 168 },
    textMotion: moves(step('rise', 450, 150, { pieces: 'line', stagger: 120 }), step('fade', 200)),
    layers: [
      shape('broadcast-lyrics-bar', 'Bar', { x: 0, y: 830, w: 1920, h: 200 }, alpha(primary, 0.9), moves(step('wipe', 500, 0, { side: 'left' }), step('wipe', 350, 0, { side: 'left' }))),
      shape('broadcast-lyrics-edge', 'Accent', { x: 0, y: 824, w: 1920, h: 6 }, accent, moves(step('grow', 600, 150, { side: 'left' }), step('fade', 250)))
    ],
    sampleText: 'Your words go here\nLine two of the lyric'
  })

  /*
   * A verse full screen as it is read, its words a word at a time and the
   * reference under a gold rule; after a while it moves beside the camera
   * (Theme.next). The panel and the rule have the same names there, so they
   * move into their new places rather than going and coming again.
   */
  const reference = (rect: Rect, align: TextStyle['align']): ThemeTextSlot =>
    slot('broadcast-reference', 'Reference', rect, { ...heading, fontSize: 46, letterSpacing: 0.06, color: accent, align }, 'John 3:16', moves(step('slide', 450, 350, { side: 'bottom' }), step('fade', 200)))
  const verseWords = moves(step('rise', 450, 200, { pieces: 'word', stagger: 22 }), step('fade', 250))
  const verse = theme(BROADCAST.verse, 'Broadcast verse', {
    textStyle: defaultTextStyle({ ...body, fontSize: 72, fontWeight: 600, lineHeight: 1.25, autofit: 'shrink', padding: 0 }),
    textRect: { x: 200, y: 170, w: 1520, h: 590 },
    textMotion: verseWords,
    textSlots: [reference({ x: 200, y: 830, w: 1520, h: 90 }, 'center')],
    layers: [
      shape('broadcast-verse-panel', 'Panel', { x: 0, y: 0, w: 1920, h: 1080 }, panel, moves(step('fade', 450), step('fade', 300))),
      shape('broadcast-verse-rule', 'Rule', { x: 860, y: 796, w: 200, h: 6 }, accent, moves(step('grow', 500, 300, { side: 'center' }), step('fade', 200)))
    ],
    next: { themeId: BROADCAST.beside, after: VERSE_FULL_S },
    sampleText: 'For God so loved the world, that he gave his only begotten Son'
  })
  const camera: VideoInputLayer = {
    ...at('broadcast-verse-camera', 'Camera', { x: 0, y: 0, w: 1056, h: 1080 }),
    kind: 'videoInput',
    inputId: cameraInputId,
    fit: 'cover',
    radius: 0,
    motion: moves(step('wipe', 600, 0, { side: 'left' }), step('fade', 300))
  }
  const beside = theme(BROADCAST.beside, 'Broadcast verse beside camera', {
    textStyle: defaultTextStyle({ ...body, fontSize: 56, fontWeight: 600, lineHeight: 1.25, align: 'left', autofit: 'shrink', padding: 0 }),
    textRect: { x: 1128, y: 140, w: 720, h: 640 },
    textMotion: verseWords,
    textSlots: [reference({ x: 1128, y: 850, w: 720, h: 80 }, 'left')],
    layers: [
      camera,
      shape('broadcast-beside-panel', 'Panel', { x: 1056, y: 0, w: 864, h: 1080 }, panel, moves(step('slide', 500, 0, { side: 'right' }), step('slide', 350, 0, { side: 'right' }))),
      shape('broadcast-beside-rule', 'Rule', { x: 1128, y: 816, w: 160, h: 6 }, accent, moves(step('grow', 500, 300, { side: 'left' }), step('fade', 200)))
    ],
    sampleText: 'For God so loved the world, that he gave his only begotten Son'
  })

  /*
   * A sermon point: the words in a bar, under a label in the accent ("Key
   * point", or the point's number). An AI note set in it shows its kind as
   * the label; the label stays up from point to point and the words change.
   */
  const point = theme(BROADCAST.point, 'Broadcast key point', {
    textStyle: defaultTextStyle({ ...heading, fontSize: 56, lineHeight: 1.1, align: 'left', autofit: 'shrink', padding: 0 }),
    textRect: { x: 172, y: 812, w: 1580, h: 156 },
    textMotion: moves(step('rise', 450, 250, { pieces: 'word', stagger: 50 }), step('fade', 200)),
    textSlots: [
      slot('broadcast-point-label', 'Title', { x: 140, y: 740, w: 340, h: 60 }, { ...heading, fontSize: 30, letterSpacing: 0.1, color: primary }, 'Key point', moves(step('fade', 300, 300), step('fade', 200)))
    ],
    layers: [
      shape('broadcast-point-bar', 'Bar', { x: 120, y: 800, w: 1680, h: 180 }, alpha(primary, 0.92), moves(step('wipe', 500, 0, { side: 'left' }), step('wipe', 350, 0, { side: 'left' }))),
      shape('broadcast-point-label-box', 'Label box', { x: 120, y: 740, w: 380, h: 60 }, accent, moves(step('slide', 400, 100, { side: 'left' }), step('fade', 200)))
    ],
    sampleText: 'Faith responds to challenges'
  })

  /* Props: put up by hand, over whatever is on the screen. */
  const prop = (id: string, name: string, layers: Layer[]): Prop => ({ id, name, ...stamp, slide: slideOf(id, layers) })
  const wipe = moves(step('wipe', 500, 0, { side: 'left' }), step('wipe', 350, 0, { side: 'left' }))

  const nameTag = prop(BROADCAST.name, 'Broadcast name', [
    shape('broadcast-name-bar', 'Bar', { x: 120, y: 820, w: 900, h: 150 }, alpha(primary, 0.94), wipe),
    shape('broadcast-name-accent', 'Accent', { x: 120, y: 820, w: 10, h: 150 }, accent, moves(step('grow', 400, 150, { side: 'bottom' }), step('fade', 200))),
    words('broadcast-name-name', 'Name', { x: 164, y: 832, w: 830, h: 76 }, 'Speaker name', { ...heading, fontSize: 54, align: 'left', verticalAlign: 'bottom', autofit: 'shrink' }, moves(step('rise', 450, 200), step('fade', 200))),
    words('broadcast-name-role', 'Role', { x: 164, y: 908, w: 830, h: 48 }, 'Title or role', { ...body, fontSize: 32, color: alpha(ink, 0.82), align: 'left', verticalAlign: 'top', autofit: 'shrink' }, moves(step('rise', 450, 320), step('fade', 200)))
  ])

  const welcome = prop(BROADCAST.welcome, 'Broadcast welcome', [
    shape('broadcast-welcome-box', 'Box', { x: 80, y: 70, w: 640, h: 128 }, alpha(primary, 0.92), moves(step('slide', 500, 0, { side: 'left' }), step('slide', 350, 0, { side: 'left' }))),
    shape('broadcast-welcome-accent', 'Accent', { x: 80, y: 70, w: 640, h: 6 }, accent, moves(step('grow', 500, 200, { side: 'left' }), step('fade', 200))),
    words('broadcast-welcome-label', 'Label', { x: 112, y: 88, w: 580, h: 40 }, 'Welcome to', { ...body, fontSize: 26, fontWeight: 700, color: accent, textTransform: 'uppercase', letterSpacing: 0.12, align: 'left' }, moves(step('rise', 400, 150), step('fade', 200))),
    words('broadcast-welcome-name', 'Name', { x: 112, y: 128, w: 580, h: 58 }, brand.name, { ...heading, fontSize: 44, align: 'left', autofit: 'shrink' }, moves(step('rise', 400, 250), step('fade', 200)))
  ])

  const qr: QrLayer = {
    ...at('broadcast-giving-qr', 'QR code', { x: 1340, y: 540, w: 300, h: 300 }),
    kind: 'qr',
    text: brand.givingLink,
    color: '#000000',
    background: '#ffffff',
    margin: 2,
    motion: moves(step('pop', 500, 400), step('fade', 200))
  }
  const giving = prop(BROADCAST.giving, 'Broadcast giving', [
    shape('broadcast-giving-panel', 'Panel', { x: 1180, y: 150, w: 620, h: 780 }, alpha(primary, 0.95), moves(step('slide', 550, 0, { side: 'right' }), step('slide', 400, 0, { side: 'right' })), 16),
    words('broadcast-giving-title', 'Title', { x: 1230, y: 190, w: 520, h: 96 }, brand.givingTitle, { ...heading, fontSize: 68, color: accent, align: 'left', autofit: 'shrink' }, moves(step('rise', 450, 150), step('fade', 200))),
    words('broadcast-giving-details', 'Details', { x: 1230, y: 300, w: 520, h: 210 }, brand.givingText, { ...body, fontSize: 32, lineHeight: 1.35, align: 'left', verticalAlign: 'top', autofit: 'shrink' }, moves(step('rise', 450, 250, { pieces: 'line', stagger: 100 }), step('fade', 200))),
    qr,
    words('broadcast-giving-scan', 'Scan', { x: 1230, y: 856, w: 520, h: 48 }, 'Scan to give', { ...body, fontSize: 26, fontWeight: 600, color: alpha(ink, 0.85) }, moves(step('fade', 400, 550), step('fade', 200)))
  ])

  const logoMotion = moves(step('fade', 600), step('fade', 400))
  const logo = prop(BROADCAST.logo, 'Broadcast logo', [
    brand.logoAssetId
      ? {
          ...at('broadcast-logo-image', 'Logo', { x: 1600, y: 56, w: 260, h: 130 }),
          kind: 'image',
          assetId: brand.logoAssetId,
          url: null,
          fit: 'contain',
          loop: false,
          autoplay: false,
          muted: true,
          radius: 0,
          opacity: 0.92,
          motion: logoMotion
        }
      : words('broadcast-logo-name', 'Name', { x: 1360, y: 64, w: 500, h: 72 }, brand.name, { ...heading, fontSize: 36, align: 'right', autofit: 'shrink', shadow: { x: 0, y: 2, blur: 12, color: 'rgba(0,0,0,.5)' } }, logoMotion)
  ])

  /* A title over everything, its letters popping in one after another. */
  const title = prop(BROADCAST.title, 'Broadcast title', [
    shape('broadcast-title-panel', 'Panel', { x: 0, y: 0, w: 1920, h: 1080 }, panel, moves(step('fade', 500), step('fade', 400))),
    words('broadcast-title-title', 'Title', { x: 160, y: 360, w: 1600, h: 260 }, 'Sermon title', { ...heading, fontSize: 170, letterSpacing: 0.04, autofit: 'shrink' }, moves(step('pop', 450, 200, { pieces: 'letter', stagger: 45 }), step('fade', 300))),
    shape('broadcast-title-rule', 'Rule', { x: 860, y: 650, w: 200, h: 8 }, accent, moves(step('grow', 500, 700, { side: 'center' }), step('fade', 200))),
    words('broadcast-title-subtitle', 'Subtitle', { x: 160, y: 690, w: 1600, h: 70 }, 'Series name', { ...body, fontSize: 40, fontWeight: 600, letterSpacing: 0.2, textTransform: 'uppercase', color: alpha(ink, 0.85) }, moves(step('rise', 450, 900), step('fade', 200)))
  ])

  return { themes: [lyrics, verse, beside, point], props: [nameTag, welcome, giving, logo, title] }
}
