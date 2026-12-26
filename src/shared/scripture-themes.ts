/**
 * Verses and AI notes are set in themes, as ProPresenter sets them.
 *
 * Until 1.0.14 they were drawn in layouts of their own (DisplayLayout), each
 * edited in an editor of its own: a box for the words, one for the reference,
 * and a few switches. A theme does all of that and more (a panel behind the
 * verse, a camera beside it, a logo, words that come in), so the two editors
 * were one too many. Every layout is a theme now, with the same id, so every
 * screen, look and setting that named one names its theme; and the look says,
 * per screen, which of the theme's boxes take the verse and the reference
 * (LookScreen.scriptureBoxes), as ProPresenter's Bible panel does.
 *
 * Here: a layout as the theme it becomes (a library's own, as it is read, and
 * the ones that ship), and the theme a screen sets a verse or a note in.
 *
 * Pure: both processes read it, and the tests.
 */
import { appLanguage, tr } from './i18n'
import type {
  DisplayLayout,
  Id,
  LayoutRegion,
  LayoutRegionKind,
  Rect,
  TextStyle,
  Theme,
  ThemeTextSlot,
  VerseFormat
} from './types'
import { CANVAS, defaultLayouts } from './defaults'
import { NOTES_CATEGORY_ID, SCRIPTURE_CATEGORY_ID } from './theme-categories'
import { TEXT_NAMES } from './text-slots'

/** The scripture theme a screen falls back to: the full-screen verse that ships. */
export const DEFAULT_SCRIPTURE_THEME_ID = 'layout-scripture'
/** The AI notes theme a screen falls back to: the note in a bar along the bottom. */
export const DEFAULT_NOTES_THEME_ID = 'layout-notes'

/** How verses read when nothing says otherwise: numbered small and raised, the translation named. */
export const DEFAULT_VERSE_FORMAT: Readonly<VerseFormat> = { numbers: 'superscript', translation: true }

/** The words a scripture theme shows in the editor and its thumbnails. */
export const sampleVerse = (): string => tr(
  '¹⁶ For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'
)
export const sampleReference = (): string => tr('John 3:16 (KJV)')
/** And an AI notes theme. */
export const sampleNote = (): string => tr('Grace is not earned. It is received.')
export const sampleNoteLabel = (): string => tr('Key point')

/*
 * A region with no size of its own was fitted from a share of the screen's
 * height (lib/fit.ts regionFontBase); a theme's box with none starts at the
 * verse's share. The others keep their size as a number.
 */
const FONT_SHARE: Partial<Record<LayoutRegionKind, number>> = { reference: 0.045, note: 0.05 }

const round1 = (n: number): number => Math.round(n * 10) / 10

/** A region's place, a share of the screen, in the canvas units a theme's boxes use. */
export const layoutRectToCanvas = (r: Rect): Rect => ({
  x: round1((r.x / 100) * CANVAS.width),
  y: round1((r.y / 100) * CANVAS.height),
  w: round1((r.w / 100) * CANVAS.width),
  h: round1((r.h / 100) * CANVAS.height)
})

/** A region's style as a theme's box keeps it, drawn the same. */
const boxStyle = (region: LayoutRegion): TextStyle => {
  const s = region.style
  const share = FONT_SHARE[region.kind]
  return {
    ...s,
    fontSize: s.fontSize === null && share ? Math.round(CANVAS.height * share) : s.fontSize,
    /*
     * A layout painted its fill as written, its opacity already in the colour
     * (the layout editor put it there); a theme's box multiplies the colour by
     * its Box opacity (shared/box-fill.ts), so it is 100 here.
     */
    boxOpacity: s.boxBackground ? 100 : s.boxOpacity,
    shadow: s.shadow ? { ...s.shadow } : null,
    stroke: s.stroke ? { ...s.stroke } : null
  }
}

/** Fading when the verse changed is the theme's new words cross-fading now (Animations › New words). */
const wordsMotion = (layout: DisplayLayout): Pick<ThemeTextSlot, 'motion'> =>
  layout.fadeOnChange !== false ? { motion: { change: 'fade' } } : {}

/**
 * The label over an AI note ("Key point"), which a layout showed small and
 * dim before the note's words: a box of its own above the note's.
 */
const labelSlot = (themeId: Id, note: LayoutRegion): ThemeTextSlot => {
  const rect = layoutRectToCanvas(note.rect)
  const h = 64
  const above = rect.y - h - 8
  return {
    id: `${themeId}-title`,
    name: TEXT_NAMES.title,
    style: {
      ...boxStyle(note),
      fontSize: 32,
      fontWeight: 700,
      italic: false,
      letterSpacing: 0.08,
      textTransform: 'uppercase',
      verticalAlign: 'bottom',
      boxBackground: null,
      padding: 0
    },
    rect: above >= 0 ? { x: rect.x, y: round1(above), w: rect.w, h } : { x: rect.x, y: round1(rect.y + rect.h + 8), w: rect.w, h },
    opacity: 0.6,
    sampleText: sampleNoteLabel()
  }
}

/**
 * A layout as the theme it becomes: the same id, name and background, its
 * verse or note region as the theme's Text box, its reference region as a box
 * called Reference, and a note's label (when it showed one) as a box called
 * Title, so a screen's default mapping puts each where it went. A region that
 * was hidden is a box at no opacity, there to map but not seen.
 *
 * What a layout said about how verses read (numbers, the translation's name)
 * is Settings › Bible & AI now, for every screen (verseFormatOf).
 */
export function layoutTheme(layout: DisplayLayout, options: { system?: boolean; now?: number } = {}): Theme {
  const now = options.now ?? Date.now()
  const scripture = layout.target === 'scripture'
  const mainKind: LayoutRegionKind = scripture ? 'scripture' : 'note'
  const main = layout.regions.find((r) => r.kind === mainKind)
  const reference = scripture ? layout.regions.find((r) => r.kind === 'reference') : undefined
  const slots: ThemeTextSlot[] = []
  if (reference) {
    slots.push({
      id: `${layout.id}-reference`,
      name: TEXT_NAMES.reference,
      style: boxStyle(reference),
      rect: layoutRectToCanvas(reference.rect),
      ...(reference.visible === false ? { opacity: 0 } : {}),
      ...wordsMotion(layout),
      sampleText: sampleReference()
    })
  }
  if (!scripture && main && layout.showNoteType) slots.push(labelSlot(layout.id, main))
  const motion = wordsMotion(layout).motion
  return {
    id: layout.id,
    name: layout.name,
    system: options.system === true,
    active: true,
    background: { ...layout.background },
    textStyle: boxStyle(main ?? { kind: mainKind, rect: { x: 6, y: 30, w: 88, h: 40 }, style: { ...defaultLayouts()[0]!.regions[0]!.style }, visible: true }),
    textRect: main ? layoutRectToCanvas(main.rect) : null,
    ...(main && main.visible === false ? { textOpacity: 0 } : {}),
    ...(motion ? { textMotion: motion } : {}),
    textSlots: slots,
    layers: [],
    categoryId: scripture ? SCRIPTURE_CATEGORY_ID : NOTES_CATEGORY_ID,
    sampleText: scripture ? sampleVerse() : sampleNote(),
    createdAt: now,
    updatedAt: now
  }
}

/** How verses read, as a scripture layout had it: the default one's become Settings › Bible & AI's. */
export const verseFormatOf = (layout: Pick<DisplayLayout, 'showVerseNumber' | 'verseNumberStyle' | 'showTranslationName'>): VerseFormat => ({
  numbers: layout.showVerseNumber === false ? 'hidden' : layout.verseNumberStyle,
  translation: layout.showTranslationName !== false
})

/** How verses read on the screens, as Settings › Bible & AI has it; a value it cannot read is as it ships. */
export const verseFormatIn = (settings: unknown): VerseFormat => {
  const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
  const general = record(record(record(settings).bible).general)
  const numbers = general.verseNumbers
  return {
    numbers: numbers === 'superscript' || numbers === 'inline' || numbers === 'hidden' ? numbers : DEFAULT_VERSE_FORMAT.numbers,
    translation: typeof general.showTranslation === 'boolean' ? general.showTranslation : DEFAULT_VERSE_FORMAT.translation
  }
}

/**
 * The scripture and AI notes themes that ship: the layouts that shipped, as
 * themes, filed in Scripture and AI notes. Fixed ids, so a library that has
 * them is not given them twice.
 */
export const builtInScriptureThemes = (now = Date.now()): Theme[] =>
  defaultLayouts().map((layout) => layoutTheme(layout, { system: true, now }))

/** The ids of the scripture and AI notes themes that ship. */
export const SCRIPTURE_THEME_IDS: ReadonlySet<Id> = new Set(defaultLayouts().map((l) => l.id))

let shipped: { language: string; themes: Theme[] } | null = null
/** As they ship, made once a language: what a screen falls back to when its library has none of them. */
const shippedThemes = (): Theme[] => {
  if (shipped?.language !== appLanguage()) shipped = { language: appLanguage(), themes: builtInScriptureThemes(0) }
  return shipped.themes
}

/** The library's themes, as a list or by id (the main process looks one up). */
export type ThemesIn = readonly Theme[] | ((id: Id) => Theme | undefined)

/**
 * The theme a screen sets verses in: the first of `ids` the library has (the
 * screen's own, then the default in Settings › Outputs), else the full-screen
 * verse that ships, as the library has it or as it ships. Never none, so a
 * verse sent to a screen always shows.
 */
export const scriptureThemeOf = (themes: ThemesIn, ...ids: Array<Id | null | undefined>): Theme =>
  firstOf(themes, ids, DEFAULT_SCRIPTURE_THEME_ID)

/** The theme a screen sets AI notes in, the same way. */
export const notesThemeOf = (themes: ThemesIn, ...ids: Array<Id | null | undefined>): Theme =>
  firstOf(themes, ids, DEFAULT_NOTES_THEME_ID)

const firstOf = (themes: ThemesIn, ids: ReadonlyArray<Id | null | undefined>, fallback: Id): Theme => {
  const find = typeof themes === 'function' ? themes : (id: Id) => themes.find((t) => t.id === id)
  for (const id of [...ids, fallback]) {
    if (!id) continue
    const found = find(id)
    if (found) return found
  }
  return shippedThemes().find((t) => t.id === fallback)!
}
