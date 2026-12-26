/**
 * A verse, or an AI note, on a screen, as a slide for its theme to set.
 *
 * Verses and notes are set in themes, as ProPresenter sets them
 * (shared/scripture-themes.ts): a theme holds anything a slide can, so a
 * screen's verses can have a panel behind them, a camera in a box beside
 * them, the church's logo, lines that draw in. Which of the theme's boxes
 * take the verse and the reference is the look's, per screen
 * (LookScreen.scriptureBoxes, ProPresenter's Verse and Reference); left
 * alone, the verse goes in the theme's Text box and the reference in the box
 * called Reference. A note goes in the Text box, and what it is ("Key point")
 * in the box called Title.
 *
 * A theme can also hand over to another after a while (Theme.next): a verse
 * read out comes up full screen, then moves beside the preacher. That counts
 * from when the reading began on the screen, so the verses read after it stay
 * where they are, and the next reading starts full screen again.
 *
 * Pure: ProgramView draws it, the web display serves it, and the tests read it here.
 */
import { tr } from './i18n'
import { shownRef } from './book-name'
import type {
  AiNote,
  Layer,
  NoteBoxes,
  ProgramContent,
  Slide,
  TextLayer,
  Theme,
  ThemeTextSlot,
  VerseBoxes,
  VerseFormat,
  VerseNumberStyle
} from './types'
import { CANVAS, DEFAULT_TEXT_RECT, defaultTextStyle } from './defaults'
import { resizeTextRect, sizeOf, withSize } from './sizes'
import { MAIN_SLOT_ID, TEXT_NAMES, mainSlot, normalName, roleOf, themeSlots } from './text-slots'

type Scripture = Extract<ProgramContent, { type: 'scripture' }>

/** The longest a theme waits before handing over: past a few minutes the reading is over. */
export const NEXT_THEME_MAX_S = 600

/** How verses read when nothing says otherwise: numbered small and raised, the translation named. */
const FORMAT: Readonly<VerseFormat> = { numbers: 'superscript', translation: true }

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹'
/** A verse number as superscript digits, which every screen font sets small and raised without markup. */
export const superscript = (n: number): string =>
  String(Math.max(0, Math.round(n)))
    .split('')
    .map((d) => SUPERSCRIPT[Number(d)] ?? d)
    .join('')

/** The verses' words, each numbered as Settings › Bible & AI has it: small and raised, in line, or not at all. */
export const verseWords = (verses: Scripture['verses'], numbers: VerseNumberStyle = FORMAT.numbers): string =>
  verses
    .map((v) =>
      numbers === 'hidden' ? v.text : numbers === 'inline' ? `${v.verse} ${v.text}` : `${superscript(v.verse)}\u2009${v.text}`
    )
    .join(' ')

/** The reference as the screen shows it: a licensed translation always names itself. */
export const referenceWords = (
  content: Pick<Scripture, 'ref' | 'translation' | 'licensed'> & Partial<Pick<Scripture, 'verses'>>,
  showTranslation: boolean
): string =>
  `${shownRef(content.ref, content.verses)}${showTranslation || content.licensed ? ` (${content.translation})` : ''}`

/** A box of words for the theme to set, on a slide of the theme's own size. */
const boxIn = (theme: Theme) => (id: string, name: string, text: string, rect: Layer['rect']): TextLayer => ({
  id,
  kind: 'text',
  name,
  rect: resizeTextRect(rect, CANVAS, sizeOf(theme)),
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle(),
  highlights: [],
  linkedKey: null
})

/** One of the theme's boxes by its id; a box the theme no longer has is none. */
const slotById = (slots: readonly ThemeTextSlot[], id: string | null | undefined): ThemeTextSlot | undefined =>
  id ? slots.find((s) => s.id === id) : undefined

/** The box a name says is for this, besides the Text box: called it, else named as one ("Verse ref"). */
const namedFor = (slots: readonly ThemeTextSlot[], name: string, role: 'reference' | 'title'): ThemeTextSlot | undefined => {
  const others = slots.filter((s) => s.id !== MAIN_SLOT_ID)
  return others.find((s) => normalName(s.name) === normalName(name)) ?? others.find((s) => roleOf(s.name) === role)
}

/**
 * Which of a theme's boxes a verse goes in, and its reference: the screen's
 * mapping where it names boxes the theme has, else the Text box and the box
 * called Reference. `reference` is null for none, and undefined when the
 * theme has no box for it, so it goes beneath the words.
 */
export function verseBoxesIn(
  theme: Theme,
  boxes?: VerseBoxes | null
): { verse: ThemeTextSlot; reference: ThemeTextSlot | null | undefined } {
  const slots = themeSlots(theme)
  const verse = slotById(slots, boxes?.verse) ?? slots[0] ?? mainSlot(theme)
  const reference =
    boxes?.reference === null ? null : (slotById(slots, boxes?.reference) ?? namedFor(slots, TEXT_NAMES.reference, 'reference'))
  return { verse, reference }
}

/** Which of a theme's boxes an AI note goes in, and its label; `label` is null for none. */
export function noteBoxesIn(theme: Theme, boxes?: NoteBoxes | null): { note: ThemeTextSlot; label: ThemeTextSlot | null } {
  const slots = themeSlots(theme)
  const note = slotById(slots, boxes?.note) ?? slots[0] ?? mainSlot(theme)
  const label = boxes?.label === null ? null : (slotById(slots, boxes?.label) ?? namedFor(slots, TEXT_NAMES.title, 'title') ?? null)
  return { note, label: label && label.id !== note.id ? label : null }
}

/** Whether a box is seen: one at no opacity is there to map, not to show (a layout's hidden region, shared/scripture-themes.ts). */
const seen = (slot: ThemeTextSlot): boolean => slot.opacity !== 0 && !slot.hidden

/** How a screen sets a verse: which of its theme's boxes, and how verses read. */
export interface VerseOptions {
  boxes?: VerseBoxes | null
  format?: VerseFormat
}

/**
 * The verse as a slide for `theme` to set (lib/theme applyThemeToSlide).
 *
 * Each box is named after the theme's box it goes in, so it takes exactly
 * that one (shared/text-slots.ts matchSlots: names are unique in a theme).
 * Their ids name the verse, so the next verse's words are new words: a theme
 * whose words come in with an entrance plays it for each verse, while its
 * panel and camera stay up. With no box for the reference (the theme has
 * none, or both are mapped to one), it goes under the words; with none at
 * all, a licensed translation still names itself after them.
 */
export function verseSlide(content: Scripture, theme: Theme, options: VerseOptions = {}): Slide {
  const format = options.format ?? FORMAT
  const key = `${content.ref}|${content.translation}`
  const words = verseWords(content.verses, format.numbers)
  const reference = referenceWords(content, format.translation)
  const into = verseBoxesIn(theme, options.boxes)
  const box = boxIn(theme)
  const textBox = box(`scripture:text:${key}`, into.verse.name, words, DEFAULT_TEXT_RECT)
  const own = into.reference && into.reference.id !== into.verse.id ? into.reference : undefined
  let layers: Layer[]
  if (own) {
    const refBox = box(`scripture:reference:${key}`, own.name, reference, {
      x: DEFAULT_TEXT_RECT.x,
      y: DEFAULT_TEXT_RECT.y + DEFAULT_TEXT_RECT.h - 120,
      w: DEFAULT_TEXT_RECT.w,
      h: 120
    })
    const named = content.licensed && !seen(own) ? `${words} (${content.translation})` : words
    layers = [{ ...textBox, text: named }, refBox]
  } else if (into.reference === null) {
    layers = [{ ...textBox, text: content.licensed ? `${words} (${content.translation})` : words }]
  } else {
    layers = [{ ...textBox, text: `${words}\n— ${reference}` }]
  }
  return withSize<Slide>(
    {
      id: `scripture:${key}`,
      kind: 'scripture',
      background: { type: 'none', value: '' },
      transition: { kind: 'none', duration: 0 },
      layers,
      scripture: { ref: content.ref, translation: content.translation }
    },
    theme.size
  )
}

/** What an AI note is, as a theme's Title box shows it over the note: "Key point". */
export const NOTE_LABEL: Record<AiNote['type'], string> = {
  get point() { return tr('Key point') },
  get quote() { return tr('Quote') },
  get application() { return tr('Application') },
  get summary() { return tr('Summary') }
}

/**
 * An AI note as a slide for `theme` to set, as a verse is: the note in the
 * theme's Text box, and what it is ("Key point") in its Title box when the
 * theme has one, or in the boxes the screen's look maps them to. A sermon
 * point comes up as a lower third with its label.
 */
export function noteSlide(note: AiNote, theme: Theme, boxes?: NoteBoxes | null): Slide {
  const into = noteBoxesIn(theme, boxes)
  const box = boxIn(theme)
  const textBox = box(`note:text:${note.id}`, into.note.name, note.text, DEFAULT_TEXT_RECT)
  const label = into.label
    ? box(`note:label:${note.type}`, into.label.name, NOTE_LABEL[note.type] ?? note.type, {
        x: DEFAULT_TEXT_RECT.x,
        y: Math.max(0, DEFAULT_TEXT_RECT.y - 100),
        w: DEFAULT_TEXT_RECT.w,
        h: 90
      })
    : null
  return withSize<Slide>(
    {
      id: `note:${note.id}`,
      kind: 'text',
      background: { type: 'none', value: '' },
      transition: { kind: 'none', duration: 0 },
      layers: label ? [label, textBox] : [textBox]
    },
    theme.size
  )
}

/**
 * Which reading a verse belongs to: its book and chapter. Verses read one
 * after another in a chapter are one reading; another chapter, or verses
 * after something else was shown, start a new one.
 */
export const readingOf = (content: Scripture): string => {
  const v = content.verses[0]
  return v ? `${v.bookIndex}:${v.chapter}|${content.translation}` : `${content.ref}|${content.translation}`
}

/**
 * The theme a verse is set in `seconds` after its reading began: the one
 * chosen, or the one it hands over to once its time is up. One hand-over
 * only, so two themes that name each other cannot go round for ever.
 */
export function themeAfter(chosen: Theme, themes: readonly Theme[], seconds: number): Theme {
  const next = chosen.next
  if (!next || next.themeId === chosen.id) return chosen
  const after = Math.min(NEXT_THEME_MAX_S, Math.max(0, next.after))
  if (seconds < after) return chosen
  return themes.find((t) => t.id === next.themeId) ?? chosen
}
