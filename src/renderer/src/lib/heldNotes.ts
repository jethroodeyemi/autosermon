/**
 * The notes the app will not put on a screen by itself.
 *
 * `AiNote.screenable === false` is the notes engine saying this one reads as
 * cut out of the transcript, or stops mid-clause — the mangling a real service
 * projected as "His shot. Who not thank this barrier? Who made the It's
 * possible." The note still belongs in the operator's panel; what it may not do
 * is reach the room on its own.
 *
 * Shared because three places have to give the same answer about one note: the
 * Detected rail and the AI notes panel mark it, and the slide it becomes
 * carries the mark into the library.
 */
import { tr } from '@shared/i18n'
import type { AiNote, Slide } from '@shared/types'
import { PRESET_BACKGROUNDS, gradientBg, textSlide } from '@shared/defaults'

/** True when the app judged this note unfit for a screen. */
export const heldBack = (note: AiNote): boolean => note.screenable === false

/** What the panels and the slide list call it. */
export const heldBackLabel = () => tr('Held back')

/**
 * A note filed as a slide.
 *
 * Filing is not blocked. The operator is looking at the note when they click,
 * and a mangled line is often worth keeping and fixing in the slide editor.
 * What filing loses is the judgement: the slide sits in the library and next
 * Sunday a click on a running order sends it up, and that click is nobody
 * choosing this text. So the mark travels with it as the slide's title, which
 * is what the slide list shows under the thumbnail.
 */
export const noteSlide = (note: AiNote): Slide =>
  textSlide(note.text, {
    kind: 'scripture',
    background: gradientBg(PRESET_BACKGROUNDS[2]),
    ...(heldBack(note) ? { title: heldBackLabel() } : {})
  })
