/**
 * Next and Previous from the phone remote and the API.
 *
 * They do what the desk's own Next and Previous do, as far as each case can
 * be done from here:
 *
 *  - a slide steps through its item in playback order, the song's
 *    arrangement included, past slides that are disabled;
 *  - at either end of the item it rolls into the next item of the playlist
 *    open on the desk, or onto the last slide of the one before. Only the
 *    operator window knows which playlist is open, so it makes that step;
 *  - a verse steps to the verse beside the passage up, into the next or
 *    previous chapter at the ends, as the Bible screen's keys do.
 *
 * Anything else that is up (a note, a message, nothing) is left alone and the
 * caller is told why, rather than having Next move something else.
 */
import { tr } from '../../../shared/i18n'
import type { Id, ProgramContent, ProgramState, ServiceItem, Verse } from '../../../shared/types'
import { playbackOrder, slidePosition, stepSlide } from '../../../shared/stage'

export interface StepResult {
  ok: boolean
  error?: string
  /** The slide that went up. */
  itemId?: Id
  slideIndex?: number
  /** The verse that went up. */
  ref?: string
}

export interface StepDeps {
  program: { state: () => ProgramState | null; show: (content: ProgramContent, opts?: { actions?: boolean }) => unknown } | null
  item: (id: Id) => ServiceItem | undefined
  /** One chapter of a translation, as the Bible screen reads it; empty when it cannot be read. */
  chapter: (translation: string, book: string, chapter: number) => Promise<Verse[]>
  /**
   * Asks the operator window to roll from the end of this item into the one
   * beside it in its open playlist. Resolves once it has (or has nothing to
   * roll into); 'timeout' when the window did not answer in time.
   */
  rollOnDesk: (itemId: Id, delta: 1 | -1) => Promise<'done' | 'timeout'>
}

const starting = (): string => tr('AutoSermon is still starting. Try again in a moment.')

/**
 * The verse beside the passage up: the one after its last verse, or before
 * its first. The Bible store clamps a chapter past the book's last to the
 * last, so only the verses of the chapter asked for count: a chapter that
 * comes back as another is the end of the book.
 */
export const verseBeside = async (
  up: Extract<ProgramContent, { type: 'scripture' }>,
  delta: 1 | -1,
  chapterOf: StepDeps['chapter']
): Promise<Verse | null> => {
  const anchor = delta > 0 ? up.verses[up.verses.length - 1] : up.verses[0]
  if (!anchor) return null
  const translation = up.translation || anchor.translation
  const chapter = async (n: number): Promise<Verse[]> => {
    if (n < 1) return []
    const verses = await chapterOf(translation, anchor.book, n).catch(() => [] as Verse[])
    return verses.filter((v) => v.chapter === n)
  }
  const here = await chapter(anchor.chapter)
  const beside =
    delta > 0 ? here.find((v) => v.verse > anchor.verse) : here.filter((v) => v.verse < anchor.verse).slice(-1)[0]
  if (beside) return beside
  const next = delta > 0 ? (await chapter(anchor.chapter + 1))[0] : (await chapter(anchor.chapter - 1)).slice(-1)[0]
  return next ?? null
}

export const stepProgram = async (delta: 1 | -1, deps: StepDeps): Promise<StepResult> => {
  const program = deps.program
  if (!program) return { ok: false, error: starting() }

  const content = program.state()?.content
  if (!content) return { ok: false, error: tr('No slide is showing.') }

  if (content.type === 'scripture') {
    const verse = await verseBeside(content, delta, deps.chapter)
    if (!verse) return { ok: false, error: delta > 0 ? tr('Already on the last verse.') : tr('Already on the first verse.') }
    program.show({ type: 'scripture', verses: [verse], ref: verse.ref, translation: verse.translation || content.translation })
    return { ok: true, ref: verse.ref }
  }

  if (content.type !== 'slide') return { ok: false, error: tr('Next and Previous work only on slides and verses.') }

  const item = deps.item(content.itemId)
  if (!item) return { ok: false, error: tr('That presentation is no longer in the library.') }

  /*
   * The slide that is up is found by its own id in the playback order, not by
   * its index: the desk numbers slides by the item's list and the phone by the
   * arrangement, so with a song order set the index alone stepped to the wrong
   * slide (or to the same one).
   */
  const slides = playbackOrder(item)
  const here = slidePosition(item, content)
  if (here < 0) return { ok: false, error: tr('That slide is no longer in the presentation.') }
  const index = stepSlide(slides, here, delta)
  if (index >= 0) {
    // Next and Previous from the API and the phone remote send the slide live, actions and all.
    program.show({ type: 'slide', itemId: content.itemId, slideIndex: index, slide: slides[index]! }, { actions: true })
    return { ok: true, itemId: content.itemId, slideIndex: index }
  }

  /*
   * Off the end of the item: the desk rolls into the playlist, and the
   * program says whether anything went up. Read from the program rather than
   * taken from the window's answer, so a roll that put a slide up and then
   * failed is still reported as the step it was.
   */
  const answer = await deps.rollOnDesk(content.itemId, delta)
  const now = program.state()?.content
  if (now?.type === 'slide' && (now.itemId !== content.itemId || now.slide.id !== content.slide.id)) {
    // The desk numbers the slide by the item's list; the reply numbers it as /output/slide does, by playback order.
    const at = slidePosition(deps.item(now.itemId), now)
    return { ok: true, itemId: now.itemId, slideIndex: at >= 0 ? at : now.slideIndex }
  }
  if (answer === 'timeout') return { ok: false, error: tr('AutoSermon did not answer. Try again.') }
  return { ok: false, error: delta > 0 ? tr('Already on the last slide.') : tr('Already on the first slide.') }
}
