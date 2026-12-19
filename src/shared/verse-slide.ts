/**
 * A verse on a screen whose verses are set in a slide theme, as a slide.
 *
 * A screen's scripture theme is usually a scripture layout (Settings ›
 * Outputs), a box for the words and one for the reference. A slide theme
 * holds anything a slide can: a camera in a box beside the verse, a panel
 * behind it, the church's logo, lines that draw in. So a screen can set its
 * verses in one, as ProPresenter sets them in a theme: the words go in the
 * theme's Text box and the reference in its Reference box, and everything
 * else the theme carries comes with them.
 *
 * A theme can also hand over to another after a while (Theme.next): a verse
 * read out comes up full screen, then moves beside the preacher. That counts
 * from when the reading began on the screen, so the verses read after it stay
 * where they are, and the next reading starts full screen again.
 *
 * Pure: ProgramView draws it, and the tests read it here.
 */
import type { AiNote, Layer, ProgramContent, Slide, TextLayer, Theme } from './types'
import { DEFAULT_TEXT_RECT, defaultTextStyle } from './defaults'
import { MAIN_SLOT_ID, TEXT_NAMES, matchSlots } from './text-slots'

type Scripture = Extract<ProgramContent, { type: 'scripture' }>

/** The longest a theme waits before handing over: past a few minutes the reading is over. */
export const NEXT_THEME_MAX_S = 600

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹'
/** A verse number as superscript digits, which every screen font sets small and raised without markup. */
export const superscript = (n: number): string =>
  String(Math.max(0, Math.round(n)))
    .split('')
    .map((d) => SUPERSCRIPT[Number(d)] ?? d)
    .join('')

/** The verses' words; each numbered when there is more than one. */
export const verseWords = (verses: Scripture['verses']): string => {
  if (verses.length <= 1) return verses[0]?.text ?? ''
  return verses.map((v) => `${superscript(v.verse)}\u2009${v.text}`).join(' ')
}

/** The reference as the screen shows it: a licensed translation always names itself. */
export const referenceWords = (content: Pick<Scripture, 'ref' | 'translation' | 'licensed'>, showTranslation: boolean): string =>
  `${content.ref}${showTranslation || content.licensed ? ` (${content.translation})` : ''}`

const box = (id: string, name: string, text: string, rect: Layer['rect']): TextLayer => ({
  id,
  kind: 'text',
  name,
  rect: { ...rect },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle(),
  highlights: [],
  linkedKey: null
})

/**
 * The verse as a slide for `theme` to set (lib/theme applyThemeToSlide).
 *
 * Its boxes are named Text and Reference, and their ids name the verse, so
 * the next verse's words are new words: a theme whose words come in with an
 * entrance plays it for each verse, while its panel and camera stay up.
 * Without a Reference box in the theme, the reference goes under the words,
 * so a licensed translation is never shown without its name.
 */
export function verseSlide(content: Scripture, theme: Theme, showTranslation = false): Slide {
  const key = `${content.ref}|${content.translation}`
  const words = verseWords(content.verses)
  const reference = referenceWords(content, showTranslation)
  const refBox = box(`scripture:reference:${key}`, TEXT_NAMES.reference, reference, {
    x: DEFAULT_TEXT_RECT.x,
    y: DEFAULT_TEXT_RECT.y + DEFAULT_TEXT_RECT.h - 120,
    w: DEFAULT_TEXT_RECT.w,
    h: 120
  })
  const textBox = box(`scripture:text:${key}`, TEXT_NAMES.text, words, DEFAULT_TEXT_RECT)
  // Whether the theme has a box of its own for the reference: else it would only be styled as the words, wherever it fell.
  const owned = matchSlots([textBox, refBox], theme).get(refBox.id)
  const ownBox = owned !== undefined && owned.slot.id !== MAIN_SLOT_ID
  const layers: Layer[] = ownBox ? [textBox, refBox] : [{ ...textBox, text: `${words}\n— ${reference}` }]
  return {
    id: `scripture:${key}`,
    kind: 'scripture',
    background: { type: 'none', value: '' },
    transition: { kind: 'none', duration: 0 },
    layers,
    scripture: { ref: content.ref, translation: content.translation }
  }
}

/** What an AI note is, as a theme's Title box shows it over the note: "Key point". */
export const NOTE_LABEL: Record<AiNote['type'], string> = {
  point: 'Key point',
  quote: 'Quote',
  application: 'Application',
  summary: 'Summary'
}

/**
 * An AI note as a slide for `theme` to set, as a verse is: the note in the
 * theme's Text box, and what it is ("Key point") in its Title box when the
 * theme has one. A sermon point comes up as a lower third with its label.
 */
export function noteSlide(note: AiNote, theme: Theme): Slide {
  const textBox = box(`note:text:${note.id}`, TEXT_NAMES.text, note.text, DEFAULT_TEXT_RECT)
  const labelBox = box(`note:label:${note.type}`, TEXT_NAMES.title, NOTE_LABEL[note.type] ?? note.type, {
    x: DEFAULT_TEXT_RECT.x,
    y: Math.max(0, DEFAULT_TEXT_RECT.y - 100),
    w: DEFAULT_TEXT_RECT.w,
    h: 90
  })
  const owned = matchSlots([textBox, labelBox], theme).get(labelBox.id)
  const ownBox = owned !== undefined && owned.slot.id !== MAIN_SLOT_ID
  return {
    id: `note:${note.id}`,
    kind: 'text',
    background: { type: 'none', value: '' },
    transition: { kind: 'none', duration: 0 },
    layers: ownBox ? [labelBox, textBox] : [textBox]
  }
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
